import { after, afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const temp = mkdtempSync(join(tmpdir(), "vc-recover-"));
const data = join(temp, "data");
const root = join(data, "episodes");
const originalEnv = process.env.VC_DATA;
process.env.VC_DATA = data;
after(() => {
  if (originalEnv === undefined) delete process.env.VC_DATA;
  else process.env.VC_DATA = originalEnv;
  rmSync(temp, { recursive: true, force: true });
});
afterEach(() => rmSync(root, { force: true, recursive: true }));

const { rememberMedia, recoverMedia, relinkMedia, mediaState } =
  await import("../src/episodes/recover.js");
const { createEpisode, editEpisode, episodeDir, readEpisode } =
  await import("../src/episodes/store.js");
const { prepareMedia } = await import("../src/episodes/media.js");
assert.equal((await import("../src/state.js")).home, data);

function ffmpeg(args) {
  execFileSync("ffmpeg", ["-nostdin", "-v", "error", "-y", ...args], {
    stdio: "pipe",
  });
}

function clip(path, { audio = true, duration = 0.4 } = {}) {
  const args = [
    "-f",
    "lavfi",
    "-i",
    `testsrc=size=320x240:rate=30:duration=${duration}`,
  ];
  if (audio)
    args.push(
      "-f",
      "lavfi",
      "-i",
      `sine=frequency=440:sample_rate=48000:duration=${duration}`,
    );
  args.push("-c:v", "libx264", "-pix_fmt", "yuv420p");
  if (audio) args.push("-c:a", "aac", "-shortest");
  else args.push("-an");
  args.push(path);
  ffmpeg(args);
}

function sha256(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function history(dir) {
  return readdirSync(dir)
    .filter((name) => name.startsWith("revision-"))
    .sort()
    .map((name) => [
      name,
      readFileSync(join(dir, name, "episode.json"), "utf8"),
    ]);
}

async function imported({ ext = "mp4", audio = true } = {}) {
  const id = randomUUID();
  const dir = episodeDir(id);
  mkdirSync(dir);
  const original = join(dir, "original." + ext);
  clip(original, { audio });
  const prepared = await prepareMedia(original, dir);
  rememberMedia(id);
  const episode = createEpisode(id, "Demo", {
    name: "take." + ext,
    ...prepared,
  });
  return { id, dir, original, episode, prepared };
}

test("rememberMedia stores a private integrity record without touching episode JSON", async () => {
  const { id, dir, original, episode } = await imported();
  const recordPath = join(dir, ".media.json");
  const record = JSON.parse(readFileSync(recordPath, "utf8"));
  assert.deepEqual(Object.keys(record).sort(), [
    "original",
    "originalSha256",
    "posterSha256",
    "sourceSha256",
  ]);
  assert.equal(record.original, "original.mp4");
  assert.equal(record.originalSha256, sha256(original));
  assert.equal(record.sourceSha256, sha256(join(dir, "source.mp4")));
  assert.equal(record.posterSha256, sha256(join(dir, "poster.jpg")));
  assert.deepEqual(readEpisode(id), episode);
  assert.throws(() => rememberMedia(id));
});

test("restores a missing proxy or poster from the original and leaves history unchanged", async () => {
  const { id, dir, original, episode } = await imported();
  const before = history(dir);
  const originalBytes = readFileSync(original);
  const proxy = readFileSync(join(dir, "source.mp4"));
  const poster = readFileSync(join(dir, "poster.jpg"));

  unlinkSync(join(dir, "source.mp4"));
  const proxyOnly = await recoverMedia(id, 0);
  assert.deepEqual(proxyOnly, { restored: ["source.mp4"] });
  assert.deepEqual(readFileSync(join(dir, "source.mp4")), proxy);
  assert.deepEqual(readFileSync(join(dir, "poster.jpg")), poster);

  unlinkSync(join(dir, "poster.jpg"));
  const posterOnly = await recoverMedia(id, 0);
  assert.deepEqual(posterOnly, { restored: ["poster.jpg"] });
  assert.deepEqual(readFileSync(join(dir, "poster.jpg")), poster);
  assert.deepEqual(readFileSync(join(dir, "source.mp4")), proxy);

  unlinkSync(join(dir, "source.mp4"));
  unlinkSync(join(dir, "poster.jpg"));
  const both = await recoverMedia(id, 0);
  assert.deepEqual(both, { restored: ["source.mp4", "poster.jpg"] });
  assert.deepEqual(readFileSync(join(dir, "source.mp4")), proxy);
  assert.deepEqual(readFileSync(join(dir, "poster.jpg")), poster);
  assert.deepEqual(readFileSync(original), originalBytes);
  assert.deepEqual(readEpisode(id), episode);
  assert.deepEqual(history(dir), before);
  assert.equal(existsSync(join(dir, ".recover.lock")), false);
  assert.equal(
    readdirSync(dir).some((name) => name.startsWith(".recover-")),
    false,
  );
});

test("silent MOV originals recover and a complete episode restores nothing", async () => {
  const { id, dir } = await imported({ ext: "mov", audio: false });
  const poster = readFileSync(join(dir, "poster.jpg"));
  unlinkSync(join(dir, "poster.jpg"));
  assert.deepEqual(await recoverMedia(id, 0), { restored: ["poster.jpg"] });
  assert.deepEqual(readFileSync(join(dir, "poster.jpg")), poster);
  assert.deepEqual(await recoverMedia(id, 0), { restored: [] });
});

test("rejects invalid ids, stale revisions, missing records and changed media", async () => {
  const { id, dir, original } = await imported();
  for (const bad of ["..", id.toUpperCase(), id + "/..", null]) {
    await assert.rejects(() => recoverMedia(bad, 0));
    assert.throws(() => rememberMedia(bad));
  }
  for (const revision of ["0", -1, 0.5, null])
    await assert.rejects(() => recoverMedia(id, revision));

  editEpisode(id, 0, [{ type: "rename", name: "Renamed" }]);
  await assert.rejects(
    () => recoverMedia(id, 0),
    (error) => error.httpStatus === 409,
  );
  assert.equal(readEpisode(id).revision, 1);

  unlinkSync(join(dir, "source.mp4"));
  const recordPath = join(dir, ".media.json");
  const record = readFileSync(recordPath);
  unlinkSync(recordPath);
  await assert.rejects(
    () => recoverMedia(id, 1),
    /integrity record is missing/,
  );
  assert.equal(existsSync(join(dir, "source.mp4")), false);
  writeFileSync(recordPath, record);

  const other = join(temp, "other.mp4");
  clip(other, { duration: 0.5 });
  const saved = readFileSync(original);
  writeFileSync(original, readFileSync(other));
  await assert.rejects(() => recoverMedia(id, 1), /integrity record/);
  assert.equal(existsSync(join(dir, "source.mp4")), false);
  writeFileSync(original, saved);
  unlinkSync(original);
  await assert.rejects(() => recoverMedia(id, 1), /original recording/);
  assert.equal(existsSync(join(dir, "source.mp4")), false);
});

test("does not overwrite existing assets or accept mismatched proxies", async () => {
  const first = await imported();
  const second = await imported({ audio: false });
  const kept = readFileSync(join(first.dir, "poster.jpg"));
  unlinkSync(join(first.dir, "source.mp4"));
  const mismatched = readFileSync(join(second.dir, "source.mp4"));
  writeFileSync(join(first.dir, "source.mp4"), mismatched);
  await assert.rejects(() => recoverMedia(first.id, 0), /integrity record/);
  assert.deepEqual(readFileSync(join(first.dir, "source.mp4")), mismatched);
  assert.deepEqual(readFileSync(join(first.dir, "poster.jpg")), kept);

  writeFileSync(join(first.dir, "source.mp4"), mismatched);
  unlinkSync(join(first.dir, "poster.jpg"));
  await assert.rejects(() => recoverMedia(first.id, 0), /integrity record/);
  assert.equal(existsSync(join(first.dir, "poster.jpg")), false);
});

test("fails safe on symlinks, hard links and concurrent recovery", async () => {
  const { id, dir } = await imported();
  unlinkSync(join(dir, "source.mp4"));
  const outside = join(temp, "outside.mp4");
  clip(outside);
  symlinkSync(outside, join(dir, "source.mp4"));
  await assert.rejects(() => recoverMedia(id, 0));
  unlinkSync(join(dir, "source.mp4"));

  const recordPath = join(dir, ".media.json");
  const record = readFileSync(recordPath);
  unlinkSync(recordPath);
  symlinkSync(join(temp, "foreign.json"), recordPath);
  writeFileSync(join(temp, "foreign.json"), record);
  await assert.rejects(() => recoverMedia(id, 0));
  unlinkSync(recordPath);
  writeFileSync(recordPath, record);

  linkSync(join(dir, "poster.jpg"), join(temp, "poster-link.jpg"));
  await assert.rejects(() => recoverMedia(id, 0));
  unlinkSync(join(temp, "poster-link.jpg"));

  writeFileSync(join(dir, ".recover.lock"), "", { flag: "wx" });
  await assert.rejects(
    () => recoverMedia(id, 0),
    (error) => error.httpStatus === 409,
  );
  unlinkSync(join(dir, ".recover.lock"));
  assert.deepEqual(await recoverMedia(id, 0), { restored: ["source.mp4"] });
});
test("relink accepts only the original bytes at the current revision, then repairs proxies without replacing work", async () => {
  const { id, dir, original } = await imported({ ext: "mov" });
  const revised = editEpisode(
    id,
    0,
    [{ type: "approve", channel: "youtube", approved: true }],
    { human: true },
  );
  const candidate = join(temp, "candidate.mp4");
  const data = readFileSync(original);
  writeFileSync(candidate, data);
  await assert.rejects(relinkMedia(id, 1, candidate), /already present/);
  unlinkSync(original);
  unlinkSync(join(dir, "source.mp4"));
  assert.deepEqual(mediaState(id), {
    original: false,
    proxy: false,
    poster: true,
  });
  await assert.rejects(
    relinkMedia(id, 0, candidate),
    (e) => e.httpStatus === 409,
  );
  writeFileSync(candidate, "another file");
  await assert.rejects(relinkMedia(id, 1, candidate), /exact file/);
  assert(!existsSync(original));
  writeFileSync(candidate, data);
  assert.deepEqual(await relinkMedia(id, 1, candidate), {
    restored: ["original.mov", "source.mp4"],
  });
  assert.deepEqual(readFileSync(original), data);
  assert.deepEqual(readEpisode(id), revised);
  assert.deepEqual(mediaState(id), {
    original: true,
    proxy: true,
    poster: true,
  });
});
