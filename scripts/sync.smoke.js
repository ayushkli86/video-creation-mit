// Optional private-pilot acceptance check. Not part of the default suite.
// Run: node --test scripts/sync.smoke.js
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { ranges } from "../src/compare.js";
import { prepareMedia } from "../src/episodes/media.js";
import { encodeEpisode } from "../src/episodes/encode.js";

const FPS = 30;
const FRAMES = 750;
const RATE = 48000;
const PULSES = [
  { name: "start", frame: 3 },
  { name: "near-3s", frame: 93 },
  { name: "midpoint", frame: 375 },
  { name: "closing", frame: 744 },
];
const PULSE_FRAMES = 3;

function ffmpeg(args) {
  execFileSync("ffmpeg", ["-nostdin", "-v", "error", "-y", ...args], {
    stdio: "pipe",
  });
}

function probe(file) {
  return JSON.parse(
    execFileSync(
      "ffprobe",
      [
        "-v",
        "error",
        "-count_frames",
        "-show_streams",
        "-show_format",
        "-of",
        "json",
        file,
      ],
      { encoding: "utf8" },
    ),
  );
}

function output(overrides = {}) {
  return {
    title: "Pilot title",
    post: "Keep the audio.",
    titleFrames: 90,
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

function episode(source, extra = {}) {
  const base = output();
  return {
    id: "11111111-1111-4111-8111-111111111111",
    revision: 0,
    name: "Sync pilot",
    source,
    starts: [0, 90, 180],
    opening: 0,
    end: FRAMES,
    cues: [{ start: 0, end: 90, text: "Hold the opening." }],
    outputs: {
      tiktok: { ...base },
      youtube: { ...base },
      x: { ...base },
      instagram: { ...base },
    },
    ...extra,
  };
}

function pulseEnable() {
  return PULSES.map(
    (pulse) =>
      "between(n\\," +
      pulse.frame +
      "\\," +
      (pulse.frame + PULSE_FRAMES - 1) +
      ")",
  ).join("+");
}

function toneEnable() {
  return PULSES.map((pulse) => {
    const start = (pulse.frame / FPS).toFixed(6);
    const end = ((pulse.frame + PULSE_FRAMES) / FPS).toFixed(6);
    return "between(t\\," + start + "\\," + end + ")";
  }).join("+");
}

function makeTake(file) {
  ffmpeg([
    "-f",
    "lavfi",
    "-i",
    "color=c=0x101218:s=640x360:r=" + FPS,
    "-f",
    "lavfi",
    "-i",
    "aevalsrc=0.7*sin(2*PI*1000*t)*gt(" +
      toneEnable() +
      "\\,0):s=" +
      RATE +
      ":d=" +
      FRAMES / FPS,
    "-vf",
    "drawbox=x=0:y=0:w=iw:h=ih:color=white:t=fill:enable='" +
      pulseEnable() +
      "'",
    "-frames:v",
    String(FRAMES),
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "18",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-ar",
    String(RATE),
    "-shortest",
    file,
  ]);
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
      "-map",
      "0:a:0",
      "-ac",
      "1",
      "-ar",
      String(RATE),
      "-f",
      "f32le",
      "pipe:1",
    ],
    { maxBuffer: 16 << 20 },
  );
}

async function frameMeans(file) {
  const child = spawn(
    "ffmpeg",
    [
      "-nostdin",
      "-v",
      "error",
      "-i",
      file,
      "-vf",
      "scale=32:32,format=gray",
      "-f",
      "rawvideo",
      "pipe:1",
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  const means = [];
  let pending = Buffer.alloc(0);
  const frameBytes = 32 * 32;
  const done = new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) =>
      code === 0 ? resolve() : reject(Error("Could not decode video.")),
    );
  });
  for await (const chunk of child.stdout) {
    pending = Buffer.concat([pending, chunk]);
    while (pending.length >= frameBytes) {
      let sum = 0;
      for (let i = 0; i < frameBytes; i++) sum += pending[i];
      means.push(sum / frameBytes);
      pending = pending.subarray(frameBytes);
    }
  }
  await done;
  return means;
}

function videoOnsets(means) {
  const peak = Math.max(...means);
  const floor = Math.min(...means);
  const threshold = floor + (peak - floor) * 0.45;
  const hits = [];
  let on = false;
  for (let i = 0; i < means.length; i++) {
    if (!on && means[i] >= threshold) {
      hits.push(i);
      on = true;
    } else if (on && means[i] < threshold) on = false;
  }
  return hits;
}

function audioOnsets(buf) {
  const hop = Math.round(RATE * 0.005);
  const samples = Math.floor(buf.length / 4);
  const env = [];
  for (let i = 0; i < samples; i += hop) {
    let sum = 0;
    let count = 0;
    for (let j = i; j < Math.min(samples, i + hop); j++) {
      const value = buf.readFloatLE(j * 4);
      sum += value * value;
      count++;
    }
    env.push(Math.sqrt(sum / count));
  }
  const peak = Math.max(...env);
  const threshold = Math.max(0.04, peak * 0.25);
  const hits = [];
  let on = false;
  for (let i = 0; i < env.length; i++) {
    if (!on && env[i] >= threshold) {
      hits.push((i * hop) / RATE);
      on = true;
    } else if (on && env[i] < threshold * 0.5) on = false;
  }
  return hits;
}

function expectedPulses(start, end) {
  return PULSES.filter(
    (pulse) => pulse.frame >= start && pulse.frame < end,
  ).map((pulse) => ({ ...pulse, frame: pulse.frame - start }));
}

function align(videoHits, audioHits, expected) {
  assert.equal(videoHits.length, expected.length, "video pulse count");
  assert.equal(audioHits.length, expected.length, "audio pulse count");
  const rows = expected.map((pulse, i) => {
    const videoSec = videoHits[i] / FPS;
    const audioSec = audioHits[i];
    const driftFrames = Math.abs(videoSec - audioSec) * FPS;
    const videoError = Math.abs(videoHits[i] - pulse.frame);
    const audioError = Math.abs(audioSec * FPS - pulse.frame);
    return {
      name: pulse.name,
      expected: pulse.frame,
      video: videoHits[i],
      audio: +audioSec.toFixed(4),
      driftFrames: +driftFrames.toFixed(3),
      videoError,
      audioError: +audioError.toFixed(3),
    };
  });
  const worst = Math.max(...rows.map((row) => row.driftFrames));
  return { rows, worst };
}

function inspectExport(file, frames) {
  const info = probe(file);
  const video = info.streams.find((stream) => stream.codec_type === "video");
  const audio = info.streams.find((stream) => stream.codec_type === "audio");
  assert.equal(video.codec_name, "h264");
  assert.equal(video.width, 1080);
  assert.equal(video.height, 1920);
  assert.equal(video.avg_frame_rate, "30/1");
  assert.equal(Number(video.nb_read_frames || video.nb_frames), frames);
  assert.ok(audio, "export is missing audio");
  assert.equal(audio.codec_name, "aac");
  assert.equal(audio.sample_rate, String(RATE));
  assert.ok(Number(audio.channels) >= 1);
  return { video, audio, duration: Number(info.format.duration) };
}

test(
  "25s Instagram export keeps H.264, AAC and pulse sync within one frame",
  { timeout: 120_000 },
  async (t) => {
    const started = Date.now();
    const data = mkdtempSync(join(tmpdir(), "vc-sync-"));
    process.env.VC_DATA = data;
    t.after(() => rmSync(data, { recursive: true, force: true }));

    const take = join(data, "take.mp4");
    makeTake(take);
    const staging = join(data, "stage");
    mkdirSync(staging);
    const prepared = await prepareMedia(take, staging);
    assert.equal(prepared.frames, FRAMES);
    assert.equal(prepared.hasAudio, true);
    const proxy = join(staging, "source.mp4");
    const source = {
      name: "take.mp4",
      width: prepared.width,
      height: prepared.height,
      frames: prepared.frames,
      hasAudio: prepared.hasAudio,
      peaks: prepared.peaks,
    };

    const full = episode(source);
    const dest = join(data, "instagram.mp4");
    const fingerprint = (frames) => (index, rgba) => {
      assert.equal(index, frames.length);
      frames.push(createHash("sha256").update(rgba).digest("hex"));
    };
    const reference = [],
      variant = [];
    await encodeEpisode(full, "instagram", proxy, dest, {
      observeFrame: fingerprint(reference),
    });
    const exported = inspectExport(dest, FRAMES);
    const samples = pcm(dest);
    assert.ok(samples.length / 4 > RATE * 24.9);
    const means = await frameMeans(dest);
    assert.equal(means.length, FRAMES);
    const fullAlign = align(videoOnsets(means), audioOnsets(samples), PULSES);
    t.diagnostic(
      "full " +
        JSON.stringify({
          codec: exported.video.codec_name,
          width: exported.video.width,
          height: exported.video.height,
          frames: FRAMES,
          audio: exported.audio.codec_name,
          duration: exported.duration,
          pulses: fullAlign.rows,
          worstDriftFrames: fullAlign.worst,
        }),
    );
    assert.ok(
      fullAlign.worst <= 1,
      "full export drift " + fullAlign.worst + " frames",
    );
    for (const row of fullAlign.rows) {
      assert.ok(row.videoError <= 1, row.name + " video at " + row.video);
      assert.ok(row.audioError <= 1, row.name + " audio at " + row.audio);
    }

    const cutStart = 90;
    const cutEnd = 180;
    const cut = episode(source, {
      starts: [0, 90, 120],
      opening: 1,
      end: cutEnd,
    });
    const cutPath = join(data, "cut.mp4");
    await encodeEpisode(cut, "instagram", proxy, cutPath);
    inspectExport(cutPath, cutEnd - cutStart);
    const cutAlign = align(
      videoOnsets(await frameMeans(cutPath)),
      audioOnsets(pcm(cutPath)),
      expectedPulses(cutStart, cutEnd),
    );
    t.diagnostic(
      "cut " +
        JSON.stringify({
          start: cutStart,
          end: cutEnd,
          pulses: cutAlign.rows,
          worstDriftFrames: cutAlign.worst,
        }),
    );
    assert.ok(
      cutAlign.worst <= 1,
      "cut export drift " + cutAlign.worst + " frames",
    );

    // A channel-specific trim across removed pauses. Confirm actual frames
    // and audio onsets near each join, including the last retained pulse.
    const short = structuredClone(full);
    short.outputs.instagram.range = { start: 2, end: 748 };
    short.skips = [
      { start: 8, end: 88 },
      { start: 99, end: 371 },
      { start: 384, end: 737 },
    ];
    short.outputs.instagram.keys = [
      {
        frame: 0,
        x: 0.25,
        y: 0.25,
        scale: 0.7,
        opacity: 0.8,
        curve: [0.2, 0.1, 0.4, 1],
      },
      {
        frame: 28,
        x: 0.6,
        y: 0.45,
        scale: 1.15,
        opacity: 1,
        curve: [0, 0, 1, 1],
      },
    ];
    const retained = [
      ...[2, 3, 4, 5, 6, 7],
      ...Array.from({ length: 11 }, (_, i) => i + 88),
      ...Array.from({ length: 13 }, (_, i) => i + 371),
      ...Array.from({ length: 11 }, (_, i) => i + 737),
    ];
    const shortPath = join(data, "skips.mp4");
    const observed = [];
    await encodeEpisode(short, "instagram", proxy, shortPath, {
      observeFrame: (frame) => observed.push(frame),
    });
    assert.deepEqual(observed, retained);
    inspectExport(shortPath, retained.length);
    const joined = align(
      videoOnsets(await frameMeans(shortPath)),
      audioOnsets(pcm(shortPath)),
      PULSES.map((p) => ({ ...p, frame: retained.indexOf(p.frame) })),
    );
    t.diagnostic(
      "Selected trim, three removed pauses and animated title " +
        JSON.stringify(joined),
    );
    assert.ok(joined.worst <= 1);
    for (const row of joined.rows)
      assert.ok(row.videoError <= 1 && row.audioError <= 1);

    const moved = structuredClone(full);
    moved.outputs.instagram.y = 0.16;
    const movedPath = join(data, "cut-title.mp4");
    await encodeEpisode(moved, "instagram", proxy, movedPath, {
      observeFrame: fingerprint(variant),
    });
    inspectExport(movedPath, FRAMES);
    assert.equal(reference.length, FRAMES);
    const actual = ranges(reference, variant);
    assert.deepEqual(actual, [{ start: 0, end: 90 }]);
    t.diagnostic(
      "All 750 uncoded frames compared. Changed source ranges " +
        JSON.stringify(actual),
    );
    const before = samples;
    const after = pcm(movedPath);
    const identical = before.equals(after);
    t.diagnostic(
      "title-move pcm identical=" +
        identical +
        " bytes=" +
        before.length +
        " elapsedMs=" +
        (Date.now() - started),
    );
    assert.equal(identical, true, "opening title move changed the audio PCM");
  },
);
