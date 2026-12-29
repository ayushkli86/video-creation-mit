import { test } from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { describeRecording, prepareMedia } from "../src/episodes/media.js";

function work(t) {
  const dir = mkdtempSync(join(tmpdir(), "episode-media-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function ffmpeg(args) {
  execFileSync("ffmpeg", ["-v", "error", "-y", ...args], { stdio: "pipe" });
}

function probe(file) {
  return JSON.parse(
    execFileSync(
      "ffprobe",
      [
        "-v",
        "error",
        "-count_frames",
        "-show_format",
        "-show_streams",
        "-of",
        "json",
        file,
      ],
      { encoding: "utf8" },
    ),
  );
}

function pcm(file) {
  return execFileSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-i",
      file,
      "-map",
      "0:a:0",
      "-ac",
      "1",
      "-ar",
      "8000",
      "-f",
      "f32le",
      "-",
    ],
    { maxBuffer: 8 << 20 },
  );
}

function peak(buf, start, end, rate = 8000) {
  const n = Math.floor(buf.length / 4);
  let max = 0;
  for (
    let i = Math.max(0, Math.floor(start * rate));
    i < Math.min(n, Math.floor(end * rate));
    i++
  ) {
    const value = Math.abs(buf.readFloatLE(i * 4));
    if (value > max) max = value;
  }
  return max;
}

function clip(
  dir,
  name,
  {
    size = "320x240",
    rate = 30,
    duration = 1,
    audio = true,
    rotate = 0,
    sar = "",
    extraIn = [],
  } = {},
) {
  const file = join(dir, name);
  const args = [
    "-f",
    "lavfi",
    "-i",
    `testsrc=size=${size}:rate=${rate}:duration=${duration}`,
  ];
  if (audio)
    args.push(
      "-f",
      "lavfi",
      "-i",
      `sine=frequency=440:sample_rate=48000:duration=${duration}`,
    );
  args.push(...extraIn, "-c:v", "libx264", "-pix_fmt", "yuv420p");
  if (sar) args.push("-vf", "setsar=" + sar);
  if (audio) args.push("-c:a", "aac", "-shortest");
  else args.push("-an");
  args.push(file);
  ffmpeg(args);
  if (!rotate) return file;
  const rotated = join(dir, "rot-" + name);
  ffmpeg([
    "-display_rotation",
    String(rotate),
    "-i",
    file,
    "-c",
    "copy",
    rotated,
  ]);
  return rotated;
}

test("prepareMedia writes a 30 fps proxy, poster, peaks and keeps audio", async (t) => {
  const root = work(t);
  const input = clip(root, "take.mp4", { duration: 1, rate: 24 });
  const before = statSync(input);
  const staging = mkdtempSync(join(root, "stage-"));
  const result = await prepareMedia(input, staging);
  assert.equal(statSync(input).size, before.size);
  const details = await describeRecording(input);
  assert.equal(details.orientation, "landscape");
  assert.equal(details.bytes, before.size);
  assert.equal(details.averageFps, 24);
  assert.equal(details.audio.sampleRate, 48000);
  assert.equal(details.codec, "h264");
  assert.equal(JSON.stringify(details).includes(input), false);
  assert.equal(existsSync(join(staging, "source.mp4")), true);
  assert.equal(existsSync(join(staging, "poster.jpg")), true);
  assert.deepEqual(Object.keys(result).sort(), [
    "frames",
    "hasAudio",
    "height",
    "peaks",
    "width",
  ]);
  assert.equal(result.width, 320);
  assert.equal(result.height, 240);
  assert.equal(result.frames, 30);
  assert.equal(result.hasAudio, true);
  assert.ok(result.peaks.length > 0 && result.peaks.length <= 2048);
  assert.ok(result.peaks.every((peak) => peak >= 0 && peak <= 1));
  assert.ok(result.peaks.some((peak) => peak > 0.05));
  const info = probe(join(staging, "source.mp4"));
  const video = info.streams.find((stream) => stream.codec_type === "video");
  const audio = info.streams.find((stream) => stream.codec_type === "audio");
  assert.equal(video.codec_name, "h264");
  assert.equal(video.avg_frame_rate, "30/1");
  assert.equal(Number(video.nb_read_frames), 30);
  assert.equal(video.sample_aspect_ratio, "1:1");
  assert.equal(audio.codec_name, "aac");
  assert.ok(Math.abs(Number(audio.duration) - 1) < 0.08);
  const poster = readFileSync(join(staging, "poster.jpg"));
  assert.equal(poster[0], 0xff);
  assert.equal(poster[1], 0xd8);
});

test("silent MOV stays silent and returns empty peaks", async (t) => {
  const root = work(t);
  const input = clip(root, "silent.mov", { audio: false, duration: 0.5 });
  const staging = mkdtempSync(join(root, "stage-"));
  const result = await prepareMedia(input, staging);
  assert.equal(result.hasAudio, false);
  assert.deepEqual(result.peaks, []);
  assert.equal(result.frames, 15);
  const info = probe(join(staging, "source.mp4"));
  assert.equal(
    info.streams.some((stream) => stream.codec_type === "audio"),
    false,
  );
});

test("rotation, square pixels and 1920 long-edge cap are applied", async (t) => {
  const root = work(t);
  const rotated = clip(root, "phone.mp4", {
    size: "640x360",
    duration: 0.4,
    audio: false,
    rotate: 90,
  });
  const rotatedOut = await prepareMedia(rotated, mkdtempSync(join(root, "r-")));
  assert.equal(rotatedOut.width, 360);
  assert.equal(rotatedOut.height, 640);
  const info = await describeRecording(rotated);
  assert.deepEqual(
    [info.orientation, info.displayWidth, info.displayHeight, info.rotation],
    ["portrait", 360, 640, 90],
  );
  assert.equal(info.audio, null);

  const wide = clip(root, "wide.mp4", {
    size: "2000x1000",
    duration: 0.2,
    audio: false,
  });
  const wideOut = await prepareMedia(wide, mkdtempSync(join(root, "w-")));
  assert.equal(wideOut.width, 1920);
  assert.equal(wideOut.height, 960);

  const anamorphic = clip(root, "sar.mp4", {
    size: "720x576",
    rate: 25,
    duration: 0.4,
    audio: false,
    sar: "16/15",
  });
  const sarOut = await prepareMedia(anamorphic, mkdtempSync(join(root, "s-")));
  assert.equal(sarOut.width, 768);
  assert.equal(sarOut.height, 576);

  const odd = join(root, "odd.mp4");
  ffmpeg([
    "-f",
    "lavfi",
    "-i",
    "testsrc=size=321x241:rate=30:duration=0.2",
    "-c:v",
    "mpeg4",
    odd,
  ]);
  const oddOut = await prepareMedia(odd, mkdtempSync(join(root, "o-")));
  assert.equal(oddOut.width, 320);
  assert.equal(oddOut.height, 240);
});

test("uses the first real video and audio streams", async (t) => {
  const root = work(t);
  const pictured = join(root, "cover.mp4");
  ffmpeg([
    "-f",
    "lavfi",
    "-i",
    "testsrc=size=320x240:rate=30:duration=0.4",
    "-f",
    "lavfi",
    "-i",
    "color=red:s=32x32:d=0.1",
    "-map",
    "0:v",
    "-map",
    "1:v",
    "-c:v:0",
    "libx264",
    "-pix_fmt:v:0",
    "yuv420p",
    "-c:v:1",
    "mjpeg",
    "-disposition:v:1",
    "attached_pic",
    pictured,
  ]);
  const picturedOut = await prepareMedia(
    pictured,
    mkdtempSync(join(root, "p-")),
  );
  assert.equal(picturedOut.width, 320);
  assert.equal(picturedOut.height, 240);
  assert.equal(picturedOut.frames, 12);
  assert.equal(picturedOut.hasAudio, false);

  const audioFirst = join(root, "audio-first.mp4");
  ffmpeg([
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:sample_rate=48000:duration=0.4",
    "-f",
    "lavfi",
    "-i",
    "testsrc=size=320x240:rate=30:duration=0.4",
    "-map",
    "0:a",
    "-map",
    "1:v",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    audioFirst,
  ]);
  const audioFirstOut = await prepareMedia(
    audioFirst,
    mkdtempSync(join(root, "a-")),
  );
  assert.equal(audioFirstOut.hasAudio, true);
  assert.equal(audioFirstOut.frames, 12);
  assert.ok(audioFirstOut.peaks.some((peak) => peak > 0.05));
});

test("delayed audio is leading silence on a zero-based timeline", async (t) => {
  const root = work(t);
  const input = join(root, "offset.mp4");
  ffmpeg([
    "-f",
    "lavfi",
    "-i",
    "testsrc=size=320x240:rate=30:duration=1",
    "-itsoffset",
    "0.2",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=880:sample_rate=48000:duration=0.8",
    "-map",
    "0:v",
    "-map",
    "1:a",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    input,
  ]);
  const staging = mkdtempSync(join(root, "stage-"));
  const result = await prepareMedia(input, staging);
  assert.equal(result.hasAudio, true);
  const proxy = join(staging, "source.mp4");
  const out = probe(proxy);
  const video = out.streams.find((stream) => stream.codec_type === "video");
  const audio = out.streams.find((stream) => stream.codec_type === "audio");
  assert.ok(Math.abs(Number(video.start_time) || 0) < 1 / 30);
  assert.ok(Math.abs(Number(audio.start_time) || 0) < 1 / 30);
  assert.ok(Math.abs(Number(audio.duration) - result.frames / 30) < 1 / 30);
  const samples = pcm(proxy);
  assert.ok(peak(samples, 0, 0.12) < 0.02);
  assert.ok(peak(samples, 0.22, 0.4) > 0.05);
  assert.ok(peak(samples, 0.9, 0.99) > 0.05);
  assert.ok(result.peaks[0] < 0.02);
  assert.ok(result.peaks.some((value) => value > 0.05));
});

test("pads short audio and trims long audio to the video within one frame", async (t) => {
  const root = work(t);
  const short = join(root, "short.mp4");
  ffmpeg([
    "-f",
    "lavfi",
    "-i",
    "testsrc=size=320x240:rate=30:duration=1",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:sample_rate=48000:duration=0.5",
    "-map",
    "0:v",
    "-map",
    "1:a",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    short,
  ]);
  const shortStage = mkdtempSync(join(root, "s2-"));
  const padded = await prepareMedia(short, shortStage);
  const paddedInfo = probe(join(shortStage, "source.mp4"));
  const paddedAudio = paddedInfo.streams.find(
    (stream) => stream.codec_type === "audio",
  );
  assert.equal(padded.frames, 30);
  assert.ok(Math.abs(Number(paddedAudio.duration) - 1) < 1 / 30);
  const shortPcm = pcm(join(shortStage, "source.mp4"));
  assert.ok(peak(shortPcm, 0, 0.1) > 0.05);
  assert.ok(peak(shortPcm, 0.7, 0.95) < 0.02);

  const long = join(root, "long-audio.mp4");
  ffmpeg([
    "-f",
    "lavfi",
    "-i",
    "testsrc=size=320x240:rate=30:duration=1",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:sample_rate=48000:duration=1.4",
    "-map",
    "0:v",
    "-map",
    "1:a",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    long,
  ]);
  const longStage = mkdtempSync(join(root, "long-"));
  const trimmed = await prepareMedia(long, longStage);
  const longInfo = probe(join(longStage, "source.mp4"));
  const longAudio = longInfo.streams.find(
    (stream) => stream.codec_type === "audio",
  );
  assert.equal(trimmed.frames, 30);
  assert.ok(Math.abs(Number(longAudio.duration) - 1) < 1 / 30);
  const longPcm = pcm(join(longStage, "source.mp4"));
  assert.ok(peak(longPcm, 0, 0.1) > 0.05);
  assert.ok(peak(longPcm, 0.9, 0.99) > 0.05);
});

test("keeps the first and last audio samples in sync with the video", async (t) => {
  const root = work(t);
  const input = join(root, "ends.mp4");
  ffmpeg([
    "-f",
    "lavfi",
    "-i",
    "testsrc=size=320x240:rate=30:duration=1",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=880:sample_rate=48000:duration=1",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:sample_rate=48000:duration=1",
    "-filter_complex",
    "[1:a]volume=enable='gte(t,0.08)':volume=0[a1];[2:a]volume=enable='lt(t,0.92)':volume=0[a2];[a1][a2]amix=inputs=2:normalize=0[a]",
    "-map",
    "0:v",
    "-map",
    "[a]",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    input,
  ]);
  const staging = mkdtempSync(join(root, "stage-"));
  const result = await prepareMedia(input, staging);
  assert.equal(result.frames, 30);
  const samples = pcm(join(staging, "source.mp4"));
  assert.ok(peak(samples, 0, 0.08) > 0.05);
  assert.ok(peak(samples, 0.2, 0.8) < 0.02);
  assert.ok(peak(samples, 0.92, 1) > 0.05);
});

test("rejects invalid, silent-of-video, overlong and non MP4/MOV material", async (t) => {
  const root = work(t);
  const staging = mkdtempSync(join(root, "stage-"));
  await assert.rejects(
    () => prepareMedia(join(root, "missing.mp4"), staging),
    /missing/,
  );
  await assert.rejects(() => prepareMedia(root, staging), /local file/);
  const fifo = join(root, "pipe.mp4");
  execFileSync("mkfifo", [fifo]);
  await assert.rejects(() => prepareMedia(fifo, staging), /local file/);
  const empty = join(root, "empty.mp4");
  writeFileSync(empty, "");
  await assert.rejects(() => prepareMedia(empty, staging), /missing/);
  const hugeSar = join(root, "hugesar.mp4");
  ffmpeg([
    "-f",
    "lavfi",
    "-i",
    "testsrc=size=320x240:rate=30:duration=0.2",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-vf",
    "setsar=32/1",
    hugeSar,
  ]);
  await assert.rejects(() => prepareMedia(hugeSar, staging), /8192|dimensions/);
  const junk = join(root, "junk.mp4");
  writeFileSync(junk, "not a video");
  await assert.rejects(
    () => prepareMedia(junk, staging),
    /Invalid data|failed|MP4\/MOV|video/i,
  );
  const mkv = join(root, "clip.mkv");
  ffmpeg([
    "-f",
    "lavfi",
    "-i",
    "testsrc=size=160x120:rate=15:duration=0.2",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    mkv,
  ]);
  await assert.rejects(() => prepareMedia(mkv, staging), /MP4\/MOV/);
  const gp = join(root, "clip.3gp");
  ffmpeg([
    "-f",
    "lavfi",
    "-i",
    "testsrc=size=160x120:rate=15:duration=0.2",
    "-c:v",
    "mpeg4",
    "-f",
    "3gp",
    gp,
  ]);
  await assert.rejects(() => prepareMedia(gp, staging), /MP4\/MOV/);
  const audioOnly = join(root, "voice.mp4");
  ffmpeg([
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:duration=0.3",
    "-c:a",
    "aac",
    audioOnly,
  ]);
  await assert.rejects(() => prepareMedia(audioOnly, staging), /video/);
  const long = join(root, "long.mp4");
  ffmpeg([
    "-f",
    "lavfi",
    "-i",
    "color=c=black:s=16x16:r=1",
    "-t",
    "601",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    long,
  ]);
  await assert.rejects(() => prepareMedia(long, staging), /600 seconds/);
  await assert.rejects(
    () =>
      prepareMedia(
        clip(root, "ok.mp4", { duration: 0.2, audio: false }),
        join(root, "no-dir"),
      ),
    /Staging directory/,
  );
});
