import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createCanvas,
  GlobalFonts,
  ImageData,
  loadImage,
} from "@napi-rs/canvas";
import { encodeEpisode, previewEpisode } from "../src/episodes/encode.js";
import {
  dimensions,
  drawEpisode,
  titleBounds,
} from "../studio/episodes/layout.js";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
GlobalFonts.registerFromPath(
  join(
    root,
    "node_modules/@fontsource/space-grotesk/files/space-grotesk-latin-700-normal.woff2",
  ),
  "Studio",
);

function output(overrides = {}) {
  return {
    title: "Example",
    post: "",
    titleFrames: 3,
    x: 0.5,
    y: 0.24,
    fit: "cover",
    focusX: 0.5,
    focusY: 0.5,
    captions: true,
    approved: false,
    ...overrides,
  };
}

function episode(overrides = {}) {
  const base = output();
  return {
    id: "11111111-1111-4111-8111-111111111111",
    revision: 0,
    name: "Sample",
    source: {
      name: "sample.mp4",
      width: 320,
      height: 180,
      frames: 12,
      hasAudio: true,
      peaks: [0, 0.8],
    },
    starts: [0, 3, 6],
    opening: 1,
    end: 9,
    cues: [
      { start: 0, end: 4, text: "Before" },
      { start: 3, end: 7, text: "Hello" },
      { start: 7, end: 12, text: "After" },
    ],
    outputs: {
      tiktok: { ...base },
      youtube: { ...base },
      x: { ...base },
      instagram: { ...base },
    },
    ...overrides,
  };
}

function workdir(t) {
  const dir = mkdtempSync(join(tmpdir(), "episode encode "));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const RAW = { stdio: "pipe", maxBuffer: 16 * 1024 * 1024 };

function ffmpeg(args) {
  execFileSync("ffmpeg", ["-nostdin", "-v", "error", "-y", ...args], {
    stdio: "pipe",
  });
}

function probe(file) {
  return JSON.parse(
    execFileSync(
      "ffprobe",
      ["-v", "error", "-show_streams", "-show_format", "-of", "json", file],
      { encoding: "utf8" },
    ),
  );
}

function makeSource(dir, { audio = true, name = "source clip.mp4" } = {}) {
  const file = join(dir, name);
  const silent = join(dir, "silent-" + name.replace(/[^\w.-]+/g, "_"));
  ffmpeg([
    "-f",
    "lavfi",
    "-i",
    "color=c=black:s=320x180:r=30",
    "-vf",
    "geq=r='min(255,N*20)':g='40':b='80'",
    "-frames:v",
    "12",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-crf",
    "0",
    "-an",
    silent,
  ]);
  if (!audio) {
    ffmpeg(["-i", silent, "-c", "copy", file]);
    return file;
  }
  ffmpeg([
    "-i",
    silent,
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:sample_rate=48000:duration=0.4",
    "-c:v",
    "copy",
    "-c:a",
    "aac",
    "-shortest",
    file,
  ]);
  return file;
}

function rawFrame(file, index) {
  return execFileSync(
    "ffmpeg",
    [
      "-nostdin",
      "-v",
      "error",
      "-i",
      file,
      "-vf",
      "trim=start_frame=" +
        index +
        ":end_frame=" +
        (index + 1) +
        ",setpts=PTS-STARTPTS",
      "-frames:v",
      "1",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgba",
      "pipe:1",
    ],
    RAW,
  );
}

function pngRaw(png) {
  return execFileSync(
    "ffmpeg",
    [
      "-nostdin",
      "-v",
      "error",
      "-i",
      "pipe:0",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgba",
      "pipe:1",
    ],
    { ...RAW, input: png },
  );
}

function meanAbs(a, b) {
  const n = Math.min(a.length, b.length);
  let sum = 0;
  for (let i = 0; i < n; i++) sum += Math.abs(a[i] - b[i]);
  return sum / n;
}

function pcm(file) {
  return execFileSync(
    "ffmpeg",
    [
      "-nostdin",
      "-v",
      "error",
      "-i",
      file,
      "-ac",
      "1",
      "-ar",
      "48000",
      "-f",
      "f32le",
      "pipe:1",
    ],
    RAW,
  );
}

function firstAudible(buf, threshold = 0.02) {
  for (let i = 0; i < buf.length / 4; i++)
    if (Math.abs(buf.readFloatLE(i * 4)) > threshold) return i / 48000;
  return Infinity;
}

function toneHz(buf, startSec, durSec) {
  const start = Math.floor(startSec * 48000);
  const end = Math.min(buf.length / 4, Math.floor((startSec + durSec) * 48000));
  let crosses = 0;
  let prev = 0;
  for (let i = start; i < end; i++) {
    const value = buf.readFloatLE(i * 4);
    if (prev <= 0 && value > 0) crosses++;
    prev = value;
  }
  return crosses / ((end - start) / 48000);
}

function colorClip(dir, name, { frames, rate = 30, audio = "tone" } = {}) {
  const silent = join(dir, "silent-" + name);
  ffmpeg([
    "-f",
    "lavfi",
    "-i",
    "color=c=black:s=320x180:r=" + rate,
    "-vf",
    "geq=r='mod(N*7,256)':g='mod(N*13,256)':b='mod(N*29,256)'",
    "-frames:v",
    String(frames),
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-crf",
    "0",
    "-an",
    silent,
  ]);
  if (audio === "none") return silent;
  const file = join(dir, name);
  if (audio === "delay") {
    ffmpeg([
      "-i",
      silent,
      "-itsoffset",
      "0.2",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=880:sample_rate=48000:duration=" + (frames / rate - 0.2),
      "-map",
      "0:v",
      "-map",
      "1:a",
      "-c:v",
      "copy",
      "-c:a",
      "aac",
      "-ar",
      "48000",
      file,
    ]);
    return file;
  }
  const seconds = frames / rate;
  ffmpeg([
    "-i",
    silent,
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:sample_rate=48000:duration=" + seconds / 2,
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=1760:sample_rate=48000:duration=" + seconds / 2,
    "-filter_complex",
    "[1:a][2:a]concat=n=2:v=0:a=1[a]",
    "-map",
    "0:v",
    "-map",
    "[a]",
    "-c:v",
    "copy",
    "-c:a",
    "aac",
    "-ar",
    "48000",
    "-shortest",
    file,
  ]);
  return file;
}

async function assertPreviewMatch(ep, channel, source, frame, width, height) {
  const raw = rawFrame(source, frame);
  const image = createCanvas(320, 180);
  image
    .getContext("2d")
    .putImageData(new ImageData(new Uint8ClampedArray(raw), 320, 180), 0, 0);
  const expected = createCanvas(width, height);
  drawEpisode(expected.getContext("2d"), image, ep, channel, frame);
  assert.ok(
    meanAbs(
      pngRaw(await previewEpisode(ep, channel, source, frame)),
      expected.data(),
    ) < 1.5,
  );
}

function pixel(buf, width, x, y) {
  const i = (y * width + x) * 4;
  return [buf[i], buf[i + 1], buf[i + 2], buf[i + 3]];
}

test("previewEpisode matches layout.drawEpisode for an absolute source frame", async (t) => {
  const dir = workdir(t);
  const source = makeSource(dir, { audio: false });
  const ep = episode();
  const png = await previewEpisode(ep, "tiktok", source, 3);
  const preview = await loadImage(png);
  assert.equal(preview.width, 1080);
  assert.equal(preview.height, 1920);

  const raw = rawFrame(source, 3);
  const image = createCanvas(320, 180);
  image
    .getContext("2d")
    .putImageData(new ImageData(new Uint8ClampedArray(raw), 320, 180), 0, 0);
  const expected = createCanvas(1080, 1920);
  drawEpisode(expected.getContext("2d"), image, ep, "tiktok", 3);
  assert.ok(meanAbs(pngRaw(png), expected.data()) < 1.5);
});

test("preview hides the title on [start+titleFrames, end) and keeps contain letterbox", async (t) => {
  const dir = workdir(t);
  const source = makeSource(dir, { audio: false });
  const ep = episode();
  ep.outputs.instagram = output({
    title: "Hold title",
    titleFrames: 3,
    captions: false,
    fit: "contain",
    focusY: 0,
  });
  const on = await loadImage(await previewEpisode(ep, "instagram", source, 3));
  const off = await loadImage(await previewEpisode(ep, "instagram", source, 6));
  const canvas = createCanvas(1080, 1920);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(on, 0, 0);
  const box = titleBounds(ctx, ep, "instagram");
  const onInk = ctx.getImageData(box.x, box.y, box.width, box.height).data;
  ctx.drawImage(off, 0, 0);
  const offInk = ctx.getImageData(box.x, box.y, box.width, box.height).data;
  let onWhite = 0,
    offWhite = 0;
  for (let i = 0; i < onInk.length; i += 4) {
    if (onInk[i] > 220 && onInk[i + 1] > 220 && onInk[i + 2] > 220) onWhite++;
    if (offInk[i] > 220 && offInk[i + 1] > 220 && offInk[i + 2] > 220)
      offWhite++;
  }
  assert.ok(onWhite > 20);
  assert.equal(offWhite, 0);
  const letter = pixel(
    pngRaw(await previewEpisode(ep, "instagram", source, 6)),
    1080,
    540,
    1900,
  );
  assert.ok(Math.abs(letter[0] - 8) <= 2);
  assert.ok(Math.abs(letter[1] - 10) <= 2);
  assert.ok(Math.abs(letter[2] - 16) <= 2);
});

test("encodeEpisode writes 1080p H.264, trims [start,end) and keeps AAC", async (t) => {
  const dir = workdir(t);
  const source = makeSource(dir, { audio: true });
  const dest = join(dir, "tik tok.mp4");
  const seen = [];
  const ep = episode();
  await encodeEpisode(ep, "tiktok", source, dest, {
    onProgress: (p) => seen.push(p),
  });
  const info = probe(dest);
  const video = info.streams.find((s) => s.codec_type === "video");
  const audio = info.streams.find((s) => s.codec_type === "audio");
  assert.equal(video.codec_name, "h264");
  assert.equal(video.width, 1080);
  assert.equal(video.height, 1920);
  assert.equal(video.avg_frame_rate, "30/1");
  assert.equal(Number(video.nb_frames), 6);
  assert.equal(audio.codec_name, "aac");
  assert.ok(Math.abs(Number(info.format.duration) - 6 / 30) < 0.08);
  assert.ok(seen[0] === 0);
  assert.equal(seen.at(-1), 1);
  for (let i = 1; i < seen.length; i++) assert.ok(seen[i] >= seen[i - 1]);

  const first = rawFrame(dest, 0);
  const preview = pngRaw(await previewEpisode(ep, "tiktok", source, 3));
  assert.ok(meanAbs(first, preview) < 12);

  const last = rawFrame(dest, 5);
  const previewLast = pngRaw(await previewEpisode(ep, "tiktok", source, 8));
  assert.ok(meanAbs(last, previewLast) < 12);
  assert.ok(pixel(first, 1080, 40, 960)[0] < pixel(last, 1080, 40, 960)[0] + 5);
});

test("X export is 1920x1080 and silent sources stay silent", async (t) => {
  const dir = workdir(t);
  const source = makeSource(dir, { audio: false });
  const dest = join(dir, "x.mp4");
  await encodeEpisode(
    episode({ source: { ...episode().source, hasAudio: false } }),
    "x",
    source,
    dest,
  );
  const info = probe(dest);
  const video = info.streams.find((s) => s.codec_type === "video");
  assert.deepEqual(dimensions("x"), { width: 1920, height: 1080 });
  assert.equal(video.width, 1920);
  assert.equal(video.height, 1080);
  assert.equal(Number(video.nb_frames), 6);
  assert.equal(
    info.streams.some((s) => s.codec_type === "audio"),
    false,
  );
});

test("paths with spaces and shell metacharacters are not interpolated", async (t) => {
  const dir = workdir(t);
  const source = makeSource(dir, {
    audio: false,
    name: "clip;touch pwned.mp4",
  });
  const dest = join(dir, "out file.mp4");
  await encodeEpisode(episode(), "youtube", source, dest);
  assert.equal(existsSync(dest), true);
  assert.equal(existsSync(join(dir, "pwned")), false);
  assert.equal(existsSync(join(process.cwd(), "pwned")), false);
});

test("abort and failure leave no partial MP4 and keep a previous output", async (t) => {
  const dir = workdir(t);
  const source = makeSource(dir, { audio: false });
  const dest = join(dir, "keep.mp4");
  writeFileSync(dest, "previous");
  const controller = new AbortController();
  const pending = encodeEpisode(episode(), "tiktok", source, dest, {
    signal: controller.signal,
    onProgress(p) {
      if (p > 0) controller.abort();
    },
  });
  await assert.rejects(pending);
  assert.equal(readFileSync(dest, "utf8"), "previous");
  assert.deepEqual(
    readdirSync(dir).filter((name) => name.includes(".tmp.mp4")),
    [],
  );

  await assert.rejects(() =>
    encodeEpisode(episode(), "tiktok", join(dir, "missing.mp4"), dest),
  );
  assert.equal(readFileSync(dest, "utf8"), "previous");
});

test("preview rejects frames outside the source", async (t) => {
  const dir = workdir(t);
  const source = makeSource(dir, { audio: false });
  await assert.rejects(() => previewEpisode(episode(), "tiktok", source, 12));
  await assert.rejects(() => previewEpisode(episode(), "reels", source, 0));
});

test("8s mid-source cut keeps first/middle/last frames and 48 kHz AAC alignment", async (t) => {
  const dir = workdir(t);
  const source = colorClip(dir, "take-8s.mp4", { frames: 240 });
  const infoIn = probe(source);
  assert.equal(
    infoIn.streams.find((s) => s.codec_type === "audio").sample_rate,
    "48000",
  );
  const ep = episode({
    source: {
      name: "take-8s.mp4",
      width: 320,
      height: 180,
      frames: 240,
      hasAudio: true,
      peaks: [0, 0.8],
    },
    starts: [0, 90, 150],
    opening: 1,
    end: 180,
    cues: [
      { start: 90, end: 120, text: "Hello" },
      { start: 120, end: 180, text: "After" },
    ],
  });
  ep.outputs.tiktok = output({ titleFrames: 15 });
  const dest = join(dir, "mid cut.mp4");
  await encodeEpisode(ep, "tiktok", source, dest);
  const info = probe(dest);
  const video = info.streams.find((s) => s.codec_type === "video");
  const audio = info.streams.find((s) => s.codec_type === "audio");
  assert.equal(Number(video.nb_frames), 90);
  assert.equal(audio.codec_name, "aac");
  assert.equal(audio.sample_rate, "48000");
  assert.ok(Math.abs(Number(info.format.duration) - 3) < 0.08);

  for (const [outFrame, abs] of [
    [0, 90],
    [45, 135],
    [89, 179],
  ]) {
    const exported = rawFrame(dest, outFrame);
    const preview = pngRaw(await previewEpisode(ep, "tiktok", source, abs));
    assert.ok(meanAbs(exported, preview) < 12);
  }

  const samples = pcm(dest);
  assert.ok(toneHz(samples, 0.25, 0.4) < 800);
  assert.ok(toneHz(samples, 1.5, 0.4) > 1400);

  await assertPreviewMatch(ep, "tiktok", source, 239, 1080, 1920);
});

function shotEdit() {
  const ep = episode({
    opening: 0,
    end: 66,
    cues: [
      { start: 0, end: 19, text: "First" },
      { start: 19, end: 45, text: "Middle" },
      { start: 45, end: 66, text: "Last" },
    ],
  });
  ep.source.frames = 66;
  ep.source.assembly = {
    scenes: ep.cues.map(({ start, end }, i) => ({
      duration: end - start,
      visual: "modo",
      offset: i * 30,
      sound: true,
      framing: "fill",
    })),
  };
  ep.outputs.x = output({ titleFrames: 0, presentation: "software" });
  return ep;
}

function frameHashes(file) {
  return execFileSync(
    "ffmpeg",
    [
      "-nostdin",
      "-v",
      "error",
      "-i",
      file,
      "-map",
      "0:v:0",
      "-f",
      "framemd5",
      "-",
    ],
    { encoding: "utf8" },
  )
    .trim()
    .split("\n")
    .filter((row) => !row.startsWith("#"))
    .map((row) => row.split(",").at(-1).trim());
}

function assertShotClock(file, count, keys) {
  const frames = JSON.parse(
    execFileSync("ffprobe", [
      "-v",
      "error",
      "-select_streams",
      "v:0",
      "-show_entries",
      "frame=pts_time,key_frame",
      "-of",
      "json",
      file,
    ]),
  ).frames;
  assert.equal(frames.length, count);
  for (const [i, frame] of frames.entries()) {
    assert.ok(Math.abs(Number(frame.pts_time) - i / 30) < 0.00001);
    if (keys.includes(i)) assert.equal(frame.key_frame, 1);
  }
}

test("editing the middle library shot preserves every decoded frame on either side and the complete audio", async (t) => {
  const dir = workdir(t);
  const source = join(dir, "source with spaces.mp4");
  ffmpeg([
    "-f",
    "lavfi",
    "-i",
    "testsrc2=s=320x180:r=30:duration=2.2",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=537:sample_rate=48000:duration=2.2",
    "-c:v",
    "libx264",
    "-c:a",
    "aac",
    "-pix_fmt",
    "yuv420p",
    source,
  ]);
  const ep = shotEdit();
  ep.outputs.x.range = { start: 1, end: 64 };
  ep.skips = [
    { start: 12, end: 15 },
    { start: 26, end: 33 },
  ];
  const a = join(dir, "A.mp4"),
    b = join(dir, "B.mp4");
  await encodeEpisode(ep, "x", source, a);
  ep.cues[1].text = "Otro texto.";
  await encodeEpisode(ep, "x", source, b);
  for (const file of [a, b]) {
    assertShotClock(file, 53, [0, 15, 34]);
    const [video, audio] = probe(file).streams;
    assert.equal(video.avg_frame_rate, "30/1");
    assert.ok(Math.abs(Number(audio.duration) - 53 / 30) < 0.001);
  }
  const before = frameHashes(a),
    after = frameHashes(b);
  assert.deepEqual(
    before.map((h, i) => h !== after[i]),
    before.map((_, i) => i >= 15 && i < 34),
  );
  assert.deepEqual(pcm(a), pcm(b));
  // Aborting after the first shot has finished must also clear closed files.
  const original = readFileSync(a);
  const controller = new AbortController();
  await assert.rejects(
    encodeEpisode(ep, "x", source, a, {
      signal: controller.signal,
      onProgress: (progress) => {
        if (progress > 0.42) controller.abort();
      },
    }),
    /abort/i,
  );
  assert.ok(original.equals(readFileSync(a)));
  assert.deepEqual(readdirSync(dir).sort(), [
    "A.mp4",
    "B.mp4",
    "source with spaces.mp4",
  ]);
});

test("one-frame edges and a skipped library shot keep exact timestamps in a silent cut", async (t) => {
  const dir = workdir(t);
  const source = colorClip(dir, "short edges.mp4", {
    frames: 66,
    audio: "none",
  });
  const ep = shotEdit();
  ep.source.hasAudio = false;
  ep.outputs.x.range = { start: 18, end: 47 };
  const file = join(dir, "trim.mp4");
  await encodeEpisode(ep, "x", source, file);
  assertShotClock(file, 29, [0, 1, 27]);
  assert.equal(probe(file).streams.length, 1);
  ep.skips = [{ start: 19, end: 45 }];
  await encodeEpisode(ep, "x", source, file);
  assertShotClock(file, 3, [0, 1]);
  assert.equal(probe(file).streams.length, 1);
});

test("delayed audio keeps leading silence instead of collapsing to t0", async (t) => {
  const dir = workdir(t);
  const source = colorClip(dir, "delayed.mp4", { frames: 60, audio: "delay" });
  const delayed = probe(source).streams.find((s) => s.codec_type === "audio");
  assert.ok(Number(delayed.start_time) > 0.1);
  const ep = episode({
    source: {
      name: "delayed.mp4",
      width: 320,
      height: 180,
      frames: 60,
      hasAudio: true,
      peaks: [0, 0.8],
    },
    starts: [0, 0, 0],
    opening: 0,
    end: 45,
    cues: [],
  });
  ep.outputs.tiktok = output({ title: "", titleFrames: 0, captions: false });
  const dest = join(dir, "delayed-out.mp4");
  await encodeEpisode(ep, "tiktok", source, dest);
  const info = probe(dest);
  const audio = info.streams.find((s) => s.codec_type === "audio");
  assert.ok(Math.abs(Number(audio.duration) - 1.5) < 0.08);
  const start = firstAudible(pcm(dest));
  assert.ok(start > 0.15);
  assert.ok(start < 0.28);
});

test("24 fps preview keeps counted source frames", async (t) => {
  const dir = workdir(t);
  const source = colorClip(dir, "take-24.mp4", {
    frames: 48,
    rate: 24,
    audio: "none",
  });
  const ep = episode({
    source: {
      name: "take-24.mp4",
      width: 320,
      height: 180,
      frames: 48,
      hasAudio: false,
      peaks: [],
    },
    starts: [0, 12, 24],
    opening: 2,
    end: 36,
    cues: [],
  });
  await assertPreviewMatch(ep, "tiktok", source, 24, 1080, 1920);
});

test("abort during a longer export leaves no partial MP4", async (t) => {
  const dir = workdir(t);
  const source = colorClip(dir, "abort-8s.mp4", { frames: 240, audio: "none" });
  const dest = join(dir, "keep-long.mp4");
  writeFileSync(dest, "previous");
  const controller = new AbortController();
  const ep = episode({
    source: {
      name: "abort-8s.mp4",
      width: 320,
      height: 180,
      frames: 240,
      hasAudio: false,
      peaks: [],
    },
    starts: [90, 90, 90],
    opening: 0,
    end: 210,
    cues: [],
  });
  const pending = encodeEpisode(ep, "tiktok", source, dest, {
    signal: controller.signal,
    onProgress(p) {
      if (p > 0.05) controller.abort();
    },
  });
  await assert.rejects(pending);
  assert.equal(readFileSync(dest, "utf8"), "previous");
  assert.deepEqual(
    readdirSync(dir).filter((name) => name.includes(".tmp.mp4")),
    [],
  );
});
