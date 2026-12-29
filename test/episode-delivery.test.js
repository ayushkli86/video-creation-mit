import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const captionsFile = join(root, "studio/episodes/captions.js");
const deliveryFile = join(root, "src/episodes/delivery.js");

const FIXTURE_CAPTIONS = `export function toSrt(cues, start, end) {
  if (!cues?.length) return "";
  const stamp = (frames) => {
    const ms = Math.max(0, Math.round((frames * 1000) / 30));
    const h = String(Math.floor(ms / 3600000)).padStart(2, "0");
    const m = String(Math.floor((ms % 3600000) / 60000)).padStart(2, "0");
    const s = String(Math.floor((ms % 60000) / 1000)).padStart(2, "0");
    const milli = String(ms % 1000).padStart(3, "0");
    return h + ":" + m + ":" + s + "," + milli;
  };
  let n = 1, out = "";
  for (const cue of cues) {
    const a = Math.max(cue.start, start), b = Math.min(cue.end, end);
    if (b <= a) continue;
    out += n++ + "\\n" + stamp(a - start) + " --> " + stamp(b - start) + "\\n" + cue.text + "\\n\\n";
  }
  return out;
}
`;

function output(post, captions = true) {
  return {
    title: "Example",
    post,
    titleFrames: 90,
    x: 0.5,
    y: 0.24,
    fit: "cover",
    focusX: 0.5,
    focusY: 0.5,
    captions,
    approved: false,
  };
}

function episode(overrides = {}) {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    revision: 3,
    name: "Sample",
    source: {
      name: "sample.mp4",
      width: 1280,
      height: 720,
      frames: 120,
      hasAudio: false,
      peaks: [0, 0.8],
    },
    starts: [0, 30, 60],
    opening: 1,
    end: 90,
    cues: [
      { start: 0, end: 20, text: "Before" },
      { start: 30, end: 75, text: "Hello café" },
      { start: 80, end: 100, text: "After" },
    ],
    outputs: {
      tiktok: output("TikTok copy"),
      youtube: output("YouTube copy"),
      x: output("X copy"),
      instagram: output("Instagram copy", false),
    },
    ...overrides,
  };
}

function clip(dir, frames) {
  const video = join(dir, "video.mp4");
  execFileSync("ffmpeg", [
    "-y",
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=c=blue:s=64x64:r=30",
    "-frames:v",
    String(frames),
    "-pix_fmt",
    "yuv420p",
    "-c:v",
    "libx264",
    video,
  ]);
  return video;
}

async function load(t) {
  if (existsSync(captionsFile)) {
    const captions = await import(pathToFileURL(captionsFile).href);
    const delivery = await import(pathToFileURL(deliveryFile).href);
    return { packageDelivery: delivery.packageDelivery, toSrt: captions.toSrt };
  }
  const dir = mkdtempSync(join(tmpdir(), "vc-delivery-fixture-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "src/episodes"), { recursive: true });
  mkdirSync(join(dir, "studio/episodes"), { recursive: true });
  copyFileSync(deliveryFile, join(dir, "src/episodes/delivery.js"));
  writeFileSync(join(dir, "studio/episodes/captions.js"), FIXTURE_CAPTIONS);
  const captions = await import(
    pathToFileURL(join(dir, "studio/episodes/captions.js")).href
  );
  const delivery = await import(
    pathToFileURL(join(dir, "src/episodes/delivery.js")).href
  );
  return { packageDelivery: delivery.packageDelivery, toSrt: captions.toSrt };
}

function workdir(t) {
  const dir = mkdtempSync(join(tmpdir(), "vc-delivery-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("packages cover, captions, post and manifest without host paths", async (t) => {
  const { packageDelivery, toSrt } = await load(t);
  const dir = workdir(t);
  const video = clip(dir, 12);
  const ep = episode();
  const files = await packageDelivery(ep, "instagram", video, dir);
  assert.deepEqual(files, [
    "video.mp4",
    "cover.jpg",
    "captions.srt",
    "post.txt",
    "manifest.json",
  ]);
  for (const name of files) assert.equal(existsSync(join(dir, name)), true);
  const cover = readFileSync(join(dir, "cover.jpg"));
  assert.equal(cover[0], 0xff);
  assert.equal(cover[1], 0xd8);
  assert.equal(readFileSync(join(dir, "post.txt"), "utf8"), "Instagram copy");
  assert.equal(
    readFileSync(join(dir, "captions.srt"), "utf8"),
    toSrt(ep.cues, 30, 90),
  );
  const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  assert.equal(manifest.revision, 3);
  assert.equal(manifest.channel, "instagram");
  assert.deepEqual(manifest.trim, { start: 30, end: 90, frames: 60, fps: 30 });
  assert.equal(manifest.output.title, "Example");
  assert.equal(manifest.output.post, "Instagram copy");
  assert.equal(manifest.output.captions, false);
  assert.equal(manifest.output.approved, false);
  for (const name of files.slice(0, 4))
    assert.equal(
      manifest.evidence.sha256[name],
      createHash("sha256")
        .update(readFileSync(join(dir, name)))
        .digest("hex"),
    );
  assert.equal(manifest.evidence.approval, null);
  const packed = JSON.stringify(manifest);
  assert.equal(packed.includes(dir), false);
  assert.equal(packed.includes(video), false);
  assert.equal(/\/Users\/|\/home\/|\\\\/.test(packed), false);
});

test("the receipt maps protected source frames through removed pauses and leaves the reviewer private", async (t) => {
  const { packageDelivery } = await load(t);
  const dir = workdir(t);
  const video = clip(dir, 50);
  const ep = episode({
    skips: [{ start: 40, end: 50 }],
    protections: {
      x: [
        { start: 38, end: 54 },
        { start: 66, end: 70 },
      ],
    },
  });
  const at = "2026-03-16T08:30:00.000Z";
  Object.assign(ep.outputs.x, {
    approved: true,
    approval: { by: "private-name", revision: 2, at },
  });
  await packageDelivery(ep, "x", video, dir);
  const manifest = readFileSync(join(dir, "manifest.json"), "utf8");
  assert.doesNotMatch(manifest, /private-name/);
  const proof = JSON.parse(manifest).evidence;
  assert.deepEqual(proof.approval, { revision: 2, at });
  assert.deepEqual(proof.protectedFrames, [
    { source: [38, 40], output: [8, 10] },
    { source: [50, 54], output: [10, 14] },
    { source: [66, 70], output: [26, 30] },
  ]);
  const verify = join(root, "scripts", "verify-delivery.js");
  const expected = createHash("sha256").update(manifest).digest("hex");
  assert.match(
    execFileSync(process.execPath, [verify, dir, expected], {
      encoding: "utf8",
    }),
    /match the manifest/,
  );
  writeFileSync(join(dir, "post.txt"), "substitute");
  assert.throws(
    () =>
      execFileSync(process.execPath, [verify, dir, expected], {
        stdio: "pipe",
      }),
    /post.txt differs/,
  );
});

test("writes each channel post and keeps SRT when burnt-in captions are off", async (t) => {
  const { packageDelivery, toSrt } = await load(t);
  const ep = episode();
  for (const channel of ["tiktok", "youtube", "x", "instagram"]) {
    const dir = workdir(t);
    const video = clip(dir, 8);
    await packageDelivery(ep, channel, video, dir);
    assert.equal(
      readFileSync(join(dir, "post.txt"), "utf8"),
      ep.outputs[channel].post,
    );
    assert.equal(
      readFileSync(join(dir, "captions.srt"), "utf8"),
      toSrt(ep.cues, 30, 90),
    );
  }
});

test("accepts empty captions and a single-frame video", async (t) => {
  const { packageDelivery, toSrt } = await load(t);
  const dir = workdir(t);
  const video = clip(dir, 1);
  const ep = episode({ cues: [], opening: 0, end: 1, starts: [0, 0, 0] });
  await packageDelivery(ep, "tiktok", video, dir);
  assert.equal(
    readFileSync(join(dir, "captions.srt"), "utf8"),
    toSrt([], 0, 1),
  );
  assert.equal(readFileSync(join(dir, "captions.srt"), "utf8"), "");
  const cover = readFileSync(join(dir, "cover.jpg"));
  assert.equal(cover[0], 0xff);
  assert.equal(cover[1], 0xd8);
});
