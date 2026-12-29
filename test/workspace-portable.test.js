import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  createWriteStream,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough, Writable } from "node:stream";
import { buffer } from "node:stream/consumers";
import { fromBufferPromise } from "yauzl";
import { ZipFile } from "yazl";

const temp = mkdtempSync(join(tmpdir(), "vc-portable-"));
const data = join(temp, "data");
const previous = process.env.VC_DATA;
process.env.VC_DATA = data;
after(() => {
  if (previous === undefined) delete process.env.VC_DATA;
  else process.env.VC_DATA = previous;
  rmSync(temp, { recursive: true, force: true });
});

const {
  createEpisode,
  editEpisode,
  episodeDir,
  listEpisodes,
  readEpisode,
  restoreEpisode,
} = await import("../src/episodes/store.js");
assert.equal((await import("../src/state.js")).home, data);
const { prepareMedia } = await import("../src/episodes/media.js");
const { rememberMedia, recoverMedia } =
  await import("../src/episodes/recover.js");
const { acceptProposal, dismissProposal, listProposals, proposeTitle } =
  await import("../src/episodes/proposals.js");
const { packProject, unpackProject } =
  await import("../src/workspace/portable.js");

const id = randomUUID();
const dir = episodeDir(id);
const archive = join(temp, "project.zip");
const media = ["original.mov", "poster.jpg", "source.mp4", ".media.json"];
const hash = (data) => createHash("sha256").update(data).digest("hex");
const json = (value) => Buffer.from(JSON.stringify(value));
let saved, files;

function sharedSnapshot(episode) {
  const clean = structuredClone(episode);
  for (const output of Object.values(clean.outputs)) delete output.approval;
  return clean;
}

async function entries(path) {
  const zip = await fromBufferPromise(readFileSync(path));
  const result = {};
  for await (const entry of zip.eachEntry())
    result[entry.fileName] = await buffer(
      await zip.openReadStreamPromise(entry),
    );
  zip.close();
  return result;
}

before(async () => {
  mkdirSync(dir);
  const input = join(dir, "original.mov");
  execFileSync("ffmpeg", [
    "-v",
    "error",
    "-nostdin",
    "-f",
    "lavfi",
    "-i",
    "testsrc=s=128x72:r=24:d=0.5",
    "-f",
    "lavfi",
    "-i",
    "sine=f=512:r=48000:d=0.5",
    "-pix_fmt",
    "yuv420p",
    "-c:v",
    "libx264",
    "-c:a",
    "aac",
    input,
  ]);
  const source = { name: "Study.mov", ...(await prepareMedia(input, dir)) };
  rememberMedia(id);
  createEpisode(id, "Study", source, [{ start: 0, end: 12, text: "One" }]);
  const proposal = {
    channel: "x",
    changes: { title: "Short" },
    reason: "Shorten",
    limit: 15,
  };
  proposeTitle(id, 0, proposal);
  editEpisode(id, 0, [
    { type: "cut", starts: [0, 1, 2], opening: 1, end: 14 },
    {
      type: "edit",
      channel: "instagram",
      changes: { title: "Loop", post: "Details" },
    },
    { type: "captions", cues: [{ start: 1, end: 12, text: "Two" }] },
  ]);
  saved = editEpisode(
    id,
    1,
    [{ type: "approve", channel: "instagram", approved: true }],
    { human: true, actorId: "private-reviewer" },
  );
  const retired = proposeTitle(id, 2, {
    ...proposal,
    reason: "Private discarded draft",
  });
  dismissProposal(id, retired.id);
  proposeTitle(id, 2, { ...proposal, changes: { title: "Small" } });
  writeFileSync(join(dir, "private.txt"), "PRIVATE-SENTINEL");
  mkdirSync(join(dir, "exports"));
  writeFileSync(join(dir, "exports", "jobs.json"), "PRIVATE-SENTINEL");
  await packProject(id, saved.revision, createWriteStream(archive));
  files = await entries(archive);
});

test("streams a versioned project and restores editable snapshots, media, approvals and variants under a fresh id", async () => {
  assert.deepEqual(Object.keys(files).sort(), [
    "captions/instagram.srt",
    "captions/tiktok.srt",
    "captions/x.srt",
    "captions/youtube.srt",
    "fonts/ibm-plex-mono-OFL.txt",
    "fonts/ibm-plex-mono.woff2",
    "fonts/space-grotesk-OFL.txt",
    "fonts/space-grotesk.woff2",
    "manifest.json",
    "original.mov",
    "poster.jpg",
    "revision-0/episode.json",
    "revision-1/episode.json",
    "revision-2/episode.json",
    "source.mp4",
    "variants.json",
    "workspace.json",
  ]);
  const manifest = JSON.parse(files["manifest.json"]);
  assert.equal(manifest.version, 2);
  assert.match(
    files["captions/tiktok.srt"].toString(),
    /00:00:00,000 --> 00:00:00,367\nTwo/,
  );
  assert.match(
    files["fonts/ibm-plex-mono-OFL.txt"].toString(),
    /Open Font License/i,
  );
  assert.equal(
    files["fonts/space-grotesk.woff2"].toString("ascii", 0, 4),
    "wOF2",
  );
  assert.deepEqual(
    manifest.media,
    JSON.parse(readFileSync(join(dir, ".media.json"))),
  );
  assert.equal(manifest.history.length, 3);
  assert.equal(saved.outputs.instagram.approval.by, "private-reviewer");
  assert.doesNotMatch(
    Object.values(files).join(""),
    /PRIVATE-SENTINEL|private-reviewer|Private discarded draft/,
  );
  assert.ok(!Object.values(files).some((entry) => entry.includes(temp)));

  const imported = await unpackProject(archive);
  assert.notEqual(imported.id, id);
  assert.deepEqual(imported, { ...sharedSnapshot(saved), id: imported.id });
  for (let i = 0; i <= saved.revision; i++) {
    assert.deepEqual(readEpisode(imported.id, i), {
      ...sharedSnapshot(readEpisode(id, i)),
      id: imported.id,
    });
  }
  const restored = episodeDir(imported.id);
  for (const name of media)
    assert.deepEqual(
      readFileSync(join(restored, name)),
      readFileSync(join(dir, name)),
    );
  assert.deepEqual(await recoverMedia(imported.id, imported.revision), {
    restored: [],
  });
  assert.throws(
    () =>
      editEpisode(imported.id, 2, [
        {
          type: "edit",
          channel: "instagram",
          changes: { title: "Do not replace" },
        },
      ]),
    /approved/,
  );

  const variants = listProposals(imported.id);
  assert.equal(variants.length, 2);
  assert.ok(variants.every((v) => v.episodeId === imported.id));
  const fresh = variants.find((v) => v.revision === 2);
  const next = acceptProposal(imported.id, 2, fresh.id);
  assert.equal(next.outputs.x.title, "Small");
  assert.deepEqual(
    next.outputs.instagram,
    sharedSnapshot(saved).outputs.instagram,
  );
  assert.equal(restoreEpisode(imported.id, 3, 0).revision, 4);
  assert.deepEqual(readEpisode(id), saved);
  assert.equal(listProposals(id).length, 2);
});

async function rewrite(changes = {}, extra = [], options = {}) {
  const zip = new ZipFile();
  const output = buffer(zip.outputStream);
  for (const [name, data] of [
    ...Object.entries({ ...files, ...changes }),
    ...extra,
  ]) {
    if (data) zip.addBuffer(data, name, options[name]);
  }
  zip.end();
  return await output;
}

async function rejects(content) {
  const before = readdirSync(join(data, "episodes"));
  const file = join(temp, "bad.zip");
  writeFileSync(file, content);
  await assert.rejects(unpackProject(file), /Invalid|damaged/);
  assert.deepEqual(readdirSync(join(data, "episodes")), before);
  assert.deepEqual(readEpisode(id), saved);
  for (const name of media.slice(0, 3))
    assert.deepEqual(readFileSync(join(dir, name)), files[name]);
}

test("rejects incomplete or inconsistent history, including rehashed malformed snapshots", async () => {
  // Verify that rebuilding a ZIP without altering any entry is a valid control.
  const control = join(temp, "repacked.zip");
  writeFileSync(control, await rewrite());
  const restored = await unpackProject(control);
  assert.deepEqual(restored, { ...sharedSnapshot(saved), id: restored.id });
  const name = "revision-1/episode.json";
  await rejects(await rewrite({ [name]: null }));
  await rejects(await rewrite({ [name]: files["revision-2/episode.json"] }));
  for (const change of [
    { id: randomUUID() },
    { revision: 3 },
    { source: { ...saved.source, frames: 14 } },
    { grants: ["publish"] },
    { end: 18000 },
  ]) {
    const manifest = JSON.parse(files["manifest.json"]);
    const changed = json({ ...JSON.parse(files[name]), ...change });
    manifest.history[1] = hash(changed);
    await rejects(
      await rewrite({ [name]: changed, "manifest.json": json(manifest) }),
    );
  }
  const manifest = JSON.parse(files["manifest.json"]);
  await rejects(
    await rewrite({ "manifest.json": json({ ...manifest, version: 3 }) }),
  );
  await rejects(
    await rewrite({
      "manifest.json": json({
        ...manifest,
        history: manifest.history.slice(1),
      }),
    }),
  );
});

test("rejects unrelated files, duplicate names, links, traversal, truncated ZIPs and inflated metadata", async () => {
  await rejects(await rewrite({}, [["accounts.json", json({})]]));
  await rejects(await rewrite({}, [["manifest.json", files["manifest.json"]]]));
  await rejects(await rewrite({}, [], { "poster.jpg": { mode: 0o120777 } }));
  const raw = readFileSync(archive);
  await rejects(raw.subarray(0, -30));
  const badCrc = Buffer.from(raw);
  badCrc[badCrc.indexOf(files["poster.jpg"]) + 4] ^= 1;
  await rejects(badCrc);
  const wrongLocalName = Buffer.from(raw);
  wrongLocalName.write("source.mp4", raw.indexOf("poster.jpg"), "ascii");
  await rejects(wrongLocalName);
  const unsafe = Buffer.from(raw);
  for (const index of [
    unsafe.indexOf("poster.jpg"),
    unsafe.lastIndexOf("poster.jpg"),
  ])
    unsafe.write("../bad.jpg", index, "ascii");
  await rejects(unsafe);
  await rejects(
    await rewrite({ "revision-0/episode.json": Buffer.alloc(5_000_001) }),
  );
});

test("rejects damaged media even with fresh ZIP CRCs and recomputed manifest hashes", async () => {
  for (const [name, key] of [
    ["original.mov", "originalSha256"],
    ["poster.jpg", "posterSha256"],
    ["source.mp4", "sourceSha256"],
  ]) {
    const changed = Buffer.from("not media");
    await rejects(await rewrite({ [name]: changed }));
    const manifest = JSON.parse(files["manifest.json"]);
    manifest.media[key] = hash(changed);
    await rejects(
      await rewrite({ [name]: changed, "manifest.json": json(manifest) }),
    );
  }
});

test("guards stale exports, disconnected clients, changed originals, and linked recovery records", async () => {
  await assert.rejects(packProject(id, 0, new PassThrough()), {
    httpStatus: 409,
  });
  await assert.rejects(
    packProject(
      id,
      2,
      new Writable({
        write(chunk, encoding, done) {
          done(Error("Disconnected"));
        },
      }),
    ),
    /Disconnected/,
  );
  const copy = await unpackProject(archive);
  const local = episodeDir(copy.id);
  writeFileSync(join(local, "original.mov"), "damaged");
  const sink = new Writable({
    write(chunk, encoding, done) {
      done();
    },
  });
  await assert.rejects(packProject(copy.id, 2, sink), /integrity/);
  unlinkSync(join(local, ".media.json"));
  symlinkSync(join(dir, ".media.json"), join(local, ".media.json"));
  await assert.rejects(packProject(copy.id, 2, new PassThrough()), /private/);
  assert.equal(listEpisodes().filter((ep) => ep.id === id).length, 1);
});

test("carries only local editorial data, anonymizes actors and requires fresh rights review", async (t) => {
  const { openWorkspace } = await import("../src/workspace/db.js");
  const db = openWorkspace(data);
  t.after(() => db.close());
  const actor = { id: "PRIVATE-SENTINEL", role: "owner" };
  const ctx = { db, episode: saved, actor, now: "2026-01-01T10:00:00.000Z" };
  const { handle: ideas } = await import("../src/workspace/ideas.js");
  const { handle: notes } = await import("../src/workspace/notes.js");
  const { handle: copy } = await import("../src/workspace/copy.js");
  const { handle: rights } = await import("../src/workspace/rights.js");
  const read = { action: "read", input: {} };
  await ideas({
    ...ctx,
    action: "create",
    input: { version: 0, title: "Test a storyboard" },
  });
  await notes({
    ...ctx,
    action: "create",
    input: {
      version: 0,
      x: 0.3,
      y: 0.2,
      channel: "x",
      start: 5,
      end: 9,
      text: "Lift the title",
    },
  });
  const worksheet = await copy({ ...ctx, ...read });
  const { drafts, proof, selected } = worksheet;
  drafts.youtube.title = "Local draft";
  await copy({
    ...ctx,
    action: "save",
    input: { version: 0, drafts, proof, selected },
  });
  const register = await rights({
    ...ctx,
    action: "add",
    input: {
      version: 0,
      label: "Studio recording",
      kind: "source",
      permission: "owned",
      provenance: "Captured locally",
      reference: "Release A",
      scope: ["youtube"],
    },
  });
  await rights({
    ...ctx,
    action: "review",
    input: {
      version: 1,
      id: register.items[0].id,
      decision: "verified",
    },
  });
  await rights({
    ...ctx,
    action: "clear",
    input: { version: 2, confirm: true },
  });
  const localBrand = {
    profileId: randomUUID(),
    override: {
      name: "Study brand",
      logo: "",
      tone: "Clear",
      colors: ["#cccccc"],
      font: "Mono",
      terms: ["Loop"],
      banned: [],
      userPath: "/Users/PRIVATE-SENTINEL",
    },
    providerKey: "PRIVATE-SENTINEL",
  };
  db.write("brand", id, 0, localBrand);
  db.write("brand", "global", 0, { profiles: [{ name: "PRIVATE-SENTINEL" }] });
  for (const section of [
    "accounts",
    "invites",
    "calendar",
    "activity",
    "ai",
    "settings",
  ])
    db.write(section, id, 0, { actions: ["PRIVATE-SENTINEL"] });
  const path = join(temp, "workspace.zip");
  await packProject(id, saved.revision, createWriteStream(path), db);
  const allFiles = await entries(path);
  const projected = JSON.parse(allFiles["workspace.json"]);
  assert.deepEqual(Object.keys(projected).sort(), [
    "brand",
    "copy",
    "ideas",
    "notes",
    "rights",
  ]);
  assert.doesNotMatch(
    Object.values(allFiles).join(""),
    /PRIVATE-SENTINEL|userPath|providerKey/,
  );
  const episode = await unpackProject(path, db);
  const imported = { ...ctx, ...read, episode };
  assert.deepEqual(episode, { ...sharedSnapshot(saved), id: episode.id });
  assert.equal((await ideas(imported)).active.title, "Test a storyboard");
  assert.equal((await notes(imported)).notes[0].text, "Lift the title");
  assert.equal((await copy(imported)).drafts.youtube.title, "Local draft");
  assert.equal((await copy(imported)).flags.stale, false);
  assert.equal((await rights(imported)).items[0].reference, "Release A");
  assert.equal((await rights(imported)).cleared, false);
  assert.equal((await rights({ ...ctx, ...read })).cleared, true);
  assert.equal(db.read("brand", episode.id).value.override.font, "Mono");
  assert.equal(db.read("calendar", episode.id).version, 0);
  assert.equal(db.read("brand", "global").version, 1);
  assert.deepEqual(db.read("brand", id).value, localBrand);

  const before = readdirSync(join(data, "episodes"));
  const previous = db.history();
  const failCommit = {
    ...db,
    transaction: (fn) =>
      db.transaction(() => {
        fn();
        throw Error("Commit failed");
      }),
  };
  await assert.rejects(unpackProject(path, failCommit));
  assert.deepEqual(db.history(), previous);
  assert.deepEqual(readdirSync(join(data, "episodes")), before);
});

test("rejects rehashed grants, credentials, local paths and invalid variant bases on import", async () => {
  for (const value of [
    { calendar: { jobs: [] } },
    { brand: { profileId: null, override: null, publish: true } },
    {
      rights: {
        items: [],
        cleared: true,
        clearedBy: "Someone",
        clearedAt: null,
      },
    },
  ]) {
    const data = json(value);
    const manifest = {
      ...JSON.parse(files["manifest.json"]),
      workspace: hash(data),
    };
    await rejects(
      await rewrite({
        "workspace.json": data,
        "manifest.json": json(manifest),
      }),
    );
  }
  for (const patch of [
    { reason: "Bearer PRIVATE-SENTINEL" },
    { reason: "/Users/PRIVATE-SENTINEL/clip.mp4" },
    { episodeId: randomUUID() },
    { revision: 3 },
    { changes: { approved: true } },
  ]) {
    const data = json([{ ...JSON.parse(files["variants.json"])[0], ...patch }]);
    const manifest = {
      ...JSON.parse(files["manifest.json"]),
      variants: hash(data),
    };
    await rejects(
      await rewrite({ "variants.json": data, "manifest.json": json(manifest) }),
    );
  }
});

test("a second transfer keeps cuts, motion keys and protected intervals editable offline", async () => {
  const local = await unpackProject(archive);
  const channel = "youtube";
  const edit = {
    type: "edit",
    channel,
    changes: {
      title: "Updated offline",
      style: { font: "Mono", color: "#cccccc", backing: "#101010" },
      keys: [
        {
          frame: 2,
          x: 0.4,
          y: 0.3,
          opacity: 1,
          scale: 1.1,
          curve: [0.2, 0.3, 0.6, 0.7],
        },
      ],
      range: { start: 2, end: 12 },
    },
  };
  editEpisode(local.id, local.revision, [edit]);
  const locked = editEpisode(
    local.id,
    local.revision + 1,
    [{ type: "protect", channel, ranges: [{ start: 2, end: 6 }] }],
    { human: true },
  );
  const path = join(temp, "again.zip");
  await packProject(local.id, locked.revision, createWriteStream(path));
  const remote = await unpackProject(path);
  assert.notEqual(remote.id, id);
  assert.notEqual(remote.id, local.id);
  assert.deepEqual(remote, { ...locked, id: remote.id });
  assert.throws(
    () =>
      editEpisode(
        remote.id,
        remote.revision,
        [{ type: "edit", channel, changes: { title: "Overwrite" } }],
        {
          human: true,
        },
      ),
    /protect/i,
  );
  const next = editEpisode(remote.id, remote.revision, [
    { type: "edit", channel: "tiktok", changes: { post: "Final pass" } },
  ]);
  assert.deepEqual(
    next.outputs.instagram,
    sharedSnapshot(saved).outputs.instagram,
  );
  assert.deepEqual(readEpisode(local.id), locked);
  assert.deepEqual(readEpisode(id), saved);
});

test("the archive alone can restore a silent MP4 with just its initial revision", async () => {
  const localId = randomUUID();
  const localDir = episodeDir(localId);
  mkdirSync(localDir);
  const input = join(localDir, "original.mp4");
  execFileSync("ffmpeg", [
    "-v",
    "error",
    "-nostdin",
    "-f",
    "lavfi",
    "-i",
    "color=orange:s=96x64:r=30:d=0.3",
    "-an",
    "-c:v",
    "libx264",
    input,
  ]);
  const source = {
    name: "Orange.mp4",
    ...(await prepareMedia(input, localDir)),
  };
  rememberMedia(localId);
  const initial = createEpisode(localId, "Orange", source);
  const path = join(temp, "silent.zip");
  await packProject(localId, 0, createWriteStream(path));
  rmSync(localDir, { recursive: true });
  const result = await unpackProject(path);
  assert.notEqual(result.id, localId);
  assert.deepEqual(result, { ...initial, id: result.id });
  assert.equal(result.source.hasAudio, false);
  assert.deepEqual(await recoverMedia(result.id, 0), { restored: [] });
});
test("only the chosen brand travels, stays editable and never changes the receiving studio's defaults", async (t) => {
  const { openWorkspace } = await import("../src/workspace/db.js");
  const { handle: brand } = await import("../src/workspace/brand.js");
  const { inspectProject } = await import("../src/workspace/portable.js");
  const source = openWorkspace(join(temp, "brand-source")),
    target = openWorkspace(join(temp, "brand-target"));
  t.after(() => {
    source.close();
    target.close();
  });
  const actor = { id: "owner-1", role: "owner" },
    now = "2026-01-01T10:00:00.000Z";
  const run = (db, episode, action = "read", input = {}) =>
    brand({ db, episode, action, input, actor, now });
  const original = await run(source, saved, "create", {
    version: 0,
    episodeVersion: 0,
    name: "Chosen kit",
  });
  await run(source, saved, "create", { version: 1, name: "Not shared" });
  const other = await run(target, saved, "create", {
    version: 0,
    name: "Receiving default",
  });
  assert.deepEqual(inspectProject(source, id, saved.revision).included, [
    "brand",
  ]);
  const zip = join(temp, "linked-kit.zip");
  await packProject(id, saved.revision, createWriteStream(zip), source);
  const text = (await entries(zip))["workspace.json"].toString();
  assert.match(text, /Chosen kit/);
  assert.doesNotMatch(text, /Not shared|owner-1/);
  const copy = await unpackProject(zip, target);
  const state = await run(target, copy);
  assert.equal(state.resolved.name, "Chosen kit");
  assert.notEqual(state.profileId, original.profileId);
  assert.equal(state.activeId, other.activeId);
  const fields = {
    ...state.override,
    version: state.version,
    episodeVersion: state.episodeVersion,
    id: state.profileId,
    tone: "Edited",
  };
  const changed = await run(target, copy, "save", {
    ...fields,
    scope: "episode",
  });
  assert.equal(changed.resolved.tone, "Edited");
  await assert.rejects(
    run(target, copy, "save", {
      ...fields,
      scope: "future",
      episodeVersion: changed.episodeVersion,
    }),
    /Unknown brand/,
  );
  assert.equal((await run(target, saved)).resolved.name, "Receiving default");
});
test("legacy v1 archives remain readable, while v2 rejects replaced fonts and mismatched subtitle timing", async () => {
  const { resources, ...legacy } = JSON.parse(files["manifest.json"]);
  const removed = Object.fromEntries(
    Object.keys(resources).map((name) => [name, null]),
  );
  const path = join(temp, "legacy-v1.zip");
  writeFileSync(
    path,
    await rewrite({
      ...removed,
      "manifest.json": json({ ...legacy, version: 1 }),
    }),
  );
  const restored = await unpackProject(path);
  assert.deepEqual(restored, { ...sharedSnapshot(saved), id: restored.id });
  for (const name of ["fonts/space-grotesk.woff2", "captions/instagram.srt"]) {
    const changed = Buffer.from("Replaced");
    const manifest = {
      ...legacy,
      resources: { ...resources, [name]: hash(changed) },
    };
    await rejects(
      await rewrite({ [name]: changed, "manifest.json": json(manifest) }),
    );
  }
});
