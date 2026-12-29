// Joint editing in Studio: a person approves and protects, an agent edits one
// title through MCP, and each delivery layer is checked on its own.
// Imported by parity.smoke.js. See docs/parity.md for the contract.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { studio } from "./test-server.js";
import { launchBrowser } from "./browser.js";
import { compareWithFile, maxBlockDifference, seek } from "./compare-video.js";
import { encodeEpisode } from "../src/episodes/encode.js";

// Tolerances are part of the contract. Luma values are 8-bit, limited range,
// averaged over 2x2 output pixels. A block is 16x16 output pixels.
const LIMITS = {
  // Both entry points must composite identical pixels before compression.
  previewLevels: 0,
  // Uncompressed frame against its decoded H.264 frame.
  encode: { mean: 2, block: 12 },
  // Two decoded deliveries of a frame that was not edited.
  stable: { mean: 1, block: 8 },
  // A moved title must change at least one block this much.
  changedBlock: 24,
  // Per output frame and channel, delivered AAC against a reference AAC made
  // from the expected cut with the same settings. Comparing lossy audio with
  // uncompressed samples would confuse codec noise with a defect.
  audioSnrDb: 60,
  // Worst 16x16 RGB block between the monitor and the delivered frame. Chrome
  // and FFmpeg convert color and rasterize differently.
  screenBlock: 48,
};

const CHANNELS = ["instagram", "tiktok", "youtube", "x"];
const OTHERS = CHANNELS.slice(1);
const SOURCE_FRAMES = 255;
const FRAMES = 240;
const RATE = 48000;
const SPF = RATE / 30;
// Removing [30,45) is written out here so the engine's clock is not the oracle.
const sourceOf = (n) => (n < 30 ? n : n + 15);
const moved = (n) => n >= 1 && n < 27;
const POINTS = [0, 1, 18, 26, 27, 29, 30, 44, 45, 59, 60, 239];

const linear = [0, 0, 1, 1];
const titleKeys = (middle) =>
  [
    [0, 0.18],
    [18, middle],
    [27, 0.26],
    [36, 0.22],
  ].map(([frame, y]) => ({
    frame,
    x: 0.5,
    y,
    opacity: 1,
    scale: 1,
    curve: linear,
  }));

const CUES = [
  { start: 3, end: 50, text: "Keep the first cut." },
  { start: 60, end: 96, text: "Then hold the result." },
  { start: 120, end: 150, text: "Protected ending." },
];
// Cue one crosses the removed pause and stays a single subtitle.
const SRT = [
  "1\n00:00:00,100 --> 00:00:01,167\nKeep the first cut.",
  "2\n00:00:01,500 --> 00:00:02,700\nThen hold the result.",
  "3\n00:00:03,500 --> 00:00:04,500\nProtected ending.",
]
  .join("\n\n")
  .concat("\n");

const sha = (data) => createHash("sha256").update(data).digest("hex");
const ffmpeg = (args) =>
  execFileSync("ffmpeg", ["-nostdin", "-v", "error", "-y", ...args], {
    maxBuffer: 32 << 20,
  });

// A 3:4 take with an 8-bit frame number burned in as large cells, and two
// continuous chirps so a slipped or missing interval cannot sound the same.
function recording(dir) {
  const canvas = createCanvas(480, 640),
    ctx = canvas.getContext("2d");
  for (let n = 0; n < SOURCE_FRAMES; n++) {
    ctx.fillStyle = "#1b2133";
    ctx.fillRect(0, 0, 480, 640);
    ctx.fillStyle = "#c9d2f5";
    ctx.font = "20px sans-serif";
    ctx.fillText("Synthetic take", 172, 300);
    ctx.fillStyle = "#e0a13a";
    ctx.fillRect(100 + (n % 70) * 4, 340, 24, 24);
    for (let bit = 0; bit < 8; bit++) {
      ctx.fillStyle = (n >> bit) & 1 ? "#ffffff" : "#000000";
      ctx.fillRect(80 + bit * 40, 420, 40, 40);
    }
    writeFileSync(
      join(dir, "take-" + n + ".png"),
      canvas.toBuffer("image/png"),
    );
  }
  const path = join(dir, "take.mp4");
  ffmpeg([
    "-framerate",
    "30",
    "-i",
    join(dir, "take-%d.png"),
    "-f",
    "lavfi",
    "-i",
    "aevalsrc=0.4*sin(2*PI*(300*t+30*t*t))|0.4*sin(2*PI*(500*t+20*t*t))" +
      ":s=48000:d=8.5",
    "-c:v",
    "libx264",
    "-crf",
    "16",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    "-frames:v",
    String(SOURCE_FRAMES),
    path,
  ]);
  return readFileSync(path);
}

// Average 2x2 pixels of a luma plane.
function halve(luma, width, height) {
  const out = Buffer.allocUnsafe((width / 2) * (height / 2));
  for (let y = 0, i = 0; y < height; y += 2)
    for (let x = 0; x < width; x += 2) {
      const n = y * width + x;
      out[i++] =
        (luma[n] + luma[n + 1] + luma[n + width] + luma[n + width + 1] + 2) >>
        2;
    }
  return out;
}

// The encoder converts RGBA to BT.709 limited range. Apply the same matrix.
function lumaOf(rgba) {
  const out = Buffer.allocUnsafe(rgba.length / 4);
  const scale = 219 / 255;
  for (let i = 0, n = 0; n < out.length; i += 4, n++)
    out[n] = Math.round(
      16 +
        scale *
          (0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2]),
    );
  return out;
}

function dimensionsOf(file) {
  const { streams } = JSON.parse(
    execFileSync("ffprobe", [
      "-v",
      "error",
      "-select_streams",
      "v:0",
      "-show_entries",
      "stream=width,height",
      "-of",
      "json",
      file,
    ]),
  );
  return streams[0];
}

// The stored Y plane of each frame, with no range or matrix conversion.
async function decoded(file) {
  const { width, height } = dimensionsOf(file);
  const child = spawn(
    "ffmpeg",
    [
      "-nostdin",
      "-v",
      "error",
      "-i",
      file,
      "-map",
      "0:v:0",
      "-vf",
      "extractplanes=y",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "gray",
      "pipe:1",
    ],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
  const done = new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", resolve);
  });
  const frame = Buffer.allocUnsafe(width * height),
    planes = [];
  let filled = 0;
  for await (const chunk of child.stdout)
    for (let at = 0; at < chunk.length;) {
      const copied = chunk.copy(frame, filled, at);
      filled += copied;
      at += copied;
      if (filled === frame.length) {
        planes.push(halve(frame, width, height));
        filled = 0;
      }
    }
  assert.equal(await done, 0, "Could not decode " + file);
  return { planes, width: width / 2 };
}

function frameError(left, right, width) {
  assert.equal(left.length, right.length);
  const height = left.length / width;
  let total = 0,
    block = 0;
  for (let top = 0; top < height; top += 8)
    for (let x = 0; x < width; x += 8) {
      let sum = 0,
        count = 0;
      for (let y = top; y < Math.min(height, top + 8); y++)
        for (
          let i = y * width + x;
          i < y * width + Math.min(width, x + 8);
          i++
        ) {
          sum += Math.abs(left[i] - right[i]);
          count++;
        }
      total += sum;
      block = Math.max(block, sum / count);
    }
  return { mean: total / left.length, block };
}

const errors = (left, right) => {
  assert.equal(left.planes.length, right.planes.length);
  return left.planes.map((plane, i) =>
    frameError(plane, right.planes[i], left.width),
  );
};
function maxLevels(left, right) {
  assert.equal(left.length, right.length);
  let max = 0;
  for (let i = 0; i < left.length; i++)
    max = Math.max(max, Math.abs(left[i] - right[i]));
  return max;
}
const within = (row, limit) =>
  row.mean <= limit.mean && row.block <= limit.block;
const worst = (rows) => ({
  mean: +Math.max(0, ...rows.map((r) => r.mean)).toFixed(3),
  block: +Math.max(0, ...rows.map((r) => r.block)).toFixed(3),
});
function assertWithin(rows, limit, label) {
  const bad = rows.flatMap((row, frame) =>
    within(row, limit) ? [] : [{ frame, ...row }],
  );
  assert.deepEqual(bad.slice(0, 5), [], label);
}

function frameNumber({ planes, width }, n) {
  // Cell centres of the vertical 1080x1920 cover crop, at half resolution.
  let value = 0;
  for (let bit = 0; bit < 8; bit++)
    if (planes[n][660 * width + 60 + 60 * bit] > 128) value |= 1 << bit;
  return value;
}

// Interleaved stereo float samples.
function pcm(file) {
  const bytes = ffmpeg([
    "-i",
    file,
    "-map",
    "0:a:0",
    "-ac",
    "2",
    "-ar",
    String(RATE),
    "-f",
    "f32le",
    "pipe:1",
  ]);
  return new Float32Array(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  );
}

// The audible proxy with source seconds [1, 1.5) removed.
const cutAudio = (source) => {
  const out = new Float32Array(FRAMES * SPF * 2);
  out.set(source.subarray(0, 30 * SPF * 2));
  out.set(source.subarray(45 * SPF * 2, SOURCE_FRAMES * SPF * 2), 30 * SPF * 2);
  return out;
};

// Encode samples with the delivery's AAC settings, outside the engine.
function encodeAac(dir, name, samples) {
  const raw = join(dir, name + ".f32"),
    path = join(dir, name + ".m4a");
  writeFileSync(raw, Buffer.from(samples.buffer));
  ffmpeg([
    "-f",
    "f32le",
    "-ar",
    String(RATE),
    "-ac",
    "2",
    "-i",
    raw,
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    path,
  ]);
  return pcm(path);
}

// Signal to error ratio for every output frame, per channel. Report the worse.
function audioCheck(actual, expected) {
  assert.ok(actual.length >= expected.length, "Audio ended early.");
  const snr = [];
  for (let start = 0; start < expected.length; start += SPF * 2) {
    let lowest = Infinity;
    for (let channel = 0; channel < 2; channel++) {
      let signal = 0,
        noise = 0;
      for (let i = start + channel; i < start + SPF * 2; i += 2) {
        signal += expected[i] ** 2;
        noise += (actual[i] - expected[i]) ** 2;
      }
      lowest = Math.min(lowest, 10 * Math.log10(signal / (noise || 1e-20)));
    }
    snr.push(lowest);
  }
  return {
    lowest: +Math.min(...snr).toFixed(2),
    failed: snr.flatMap((v, frame) => (v < LIMITS.audioSnrDb ? [frame] : [])),
  };
}

async function imageData(png) {
  const image = await loadImage(png);
  const canvas = createCanvas(image.width, image.height);
  canvas.getContext("2d").drawImage(image, 0, 0);
  return { data: canvas.data(), width: image.width, height: image.height };
}

// The canvas on screen against one delivered frame, in the worst 16x16 block.
// A frame-wide average hides a moved title; a local measure does not.
async function screenError(page, file, frame) {
  await seek(page, sourceOf(frame), SOURCE_FRAMES);
  const png = await page
    .locator("#viewer")
    .evaluate((canvas) => canvas.toDataURL().split(",")[1]);
  const { data, width, height } = await imageData(Buffer.from(png, "base64"));
  const rgb = ffmpeg([
    "-i",
    file,
    "-vf",
    "select=eq(n\\," + frame + ")",
    "-frames:v",
    "1",
    "-pix_fmt",
    "rgb24",
    "-f",
    "rawvideo",
    "pipe:1",
  ]);
  assert.equal(rgb.length, width * height * 3);
  return maxBlockDifference(data, rgb, width);
}

// The cut and the lock, written out on both clocks.
const KEPT = [
  { source: [0, 30], output: [0, 30] },
  { source: [45, SOURCE_FRAMES], output: [30, FRAMES] },
];
const LOCKED = [{ source: [75, SOURCE_FRAMES], output: [60, FRAMES] }];
const fileSha = (path) => sha(readFileSync(path));

// The manifest's evidence must describe the files that sit next to it.
function checkEvidence(files, { take, proxy, locked, approval }) {
  const { evidence } = files.manifest;
  for (const [name, hash] of Object.entries(evidence.sha256))
    assert.equal(hash, fileSha(join(files.dir, name)), "Evidence for " + name);
  assert.deepEqual(Object.keys(evidence.sha256), [
    "video.mp4",
    "cover.jpg",
    "captions.srt",
    "post.txt",
  ]);
  assert.equal(evidence.sourceSha256, fileSha(proxy));
  assert.equal(evidence.originalSha256, sha(take));
  assert.deepEqual(evidence.kept, KEPT);
  assert.deepEqual(evidence.protectedFrames, locked ? LOCKED : []);
  assert.deepEqual(
    evidence.approval,
    approval ? { revision: approval.revision, at: approval.at } : null,
  );
}

// Everything except the file fingerprints, which follow the encoded bytes.
const described = ({ manifest: { evidence, ...rest } }) => rest;

const delivery = (dir) => ({
  dir,
  video: join(dir, "video.mp4"),
  cover: join(dir, "cover.jpg"),
  srt: readFileSync(join(dir, "captions.srt"), "utf8"),
  post: readFileSync(join(dir, "post.txt"), "utf8"),
  manifest: JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")),
});

test(
  "A title edit by an agent keeps the approved and protected parts of a Studio cut",
  { timeout: 600000 },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "vc-joint-"));
    let server, browser, client;
    t.after(async () => {
      await browser?.close();
      await client?.close();
      await server?.stop();
      rmSync(dir, { recursive: true, force: true });
    });
    const data = join(dir, "data");
    mkdirSync(data, { mode: 0o700 });
    server = await studio(data);
    client = new Client({ name: "joint-parity", version: "1.0" });
    // A separate MCP process on the same temporary data, without credentials.
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: ["src/mcp.js"],
        env: {
          ...Object.fromEntries(
            Object.entries(process.env).filter(
              ([key]) =>
                !key.startsWith("VC_") &&
                !/(API_KEY|PASSWORD|TOKEN|SECRET)/i.test(key),
            ),
          ),
          VC_DATA: data,
        },
      }),
    );

    // The person uses the browser API. The agent only uses MCP.
    const person = async (path, payload) => {
      const video = Buffer.isBuffer(payload);
      const res = await fetch(server.url + "/api/episodes/" + path, {
        ...(payload && {
          method: "POST",
          headers: {
            "x-studio": "1",
            "content-type": video ? "video/mp4" : "application/json",
          },
          body: video ? payload : JSON.stringify(payload),
        }),
      });
      assert.ok(res.ok, await res.clone().text());
      return res.json();
    };
    const call = (name, args) =>
      client.callTool({ name, arguments: args }, undefined, {
        timeout: 300000,
      });
    const agent = async (name, args) => {
      const result = await call(name, args);
      assert.ok(!result.isError, result.content[0].text);
      return JSON.parse(result.content[0].text);
    };
    const refused = async (name, args, reason) => {
      const result = await call(name, args);
      assert.equal(result.isError, true, "Expected a refusal: " + reason);
      assert.match(result.content[0].text, reason);
    };
    const preview = async (ep, frame) => {
      const result = await call("preview_episode_frame", {
        id: ep.id,
        revision: ep.revision,
        channel: "instagram",
        frame: sourceOf(frame),
      });
      assert.ok(!result.isError, result.content[0].text);
      const image = await imageData(
        Buffer.from(result.content[0].data, "base64"),
      );
      assert.equal(image.width, 1080, "The preview was downscaled.");
      return image.data;
    };
    let previewLevels = 0;
    const matchesEncoder = (pixels, frame, render) => {
      const levels = maxLevels(pixels, render.samples.get(frame));
      previewLevels = Math.max(previewLevels, levels);
      assert.ok(
        levels <= LIMITS.previewLevels,
        "Preview differs from the encoder by " + levels + " at output " + frame,
      );
    };

    const take = recording(dir);
    const setup = async () => {
      let ep = await person("import?name=joint.mp4", take);
      assert.equal(ep.source.frames, SOURCE_FRAMES);
      assert.equal(ep.source.hasAudio, true);
      ep = await person(ep.id + "/edit", {
        revision: ep.revision,
        operations: [
          {
            type: "cut",
            starts: [0, 60, 90],
            opening: 0,
            end: SOURCE_FRAMES,
            skips: [{ start: 30, end: 45 }],
          },
          { type: "captions", cues: CUES },
          ...CHANNELS.map((channel) => ({
            type: "edit",
            channel,
            changes: { title: "Joint edit", post: "Synthetic check." },
          })),
          {
            type: "edit",
            channel: "instagram",
            changes: {
              titleFrames: 45,
              y: 0.18,
              keys: titleKeys(0.22),
            },
          },
        ],
      });
      return ep;
    };

    let ep = await setup();
    ep = await person(ep.id + "/edit", {
      revision: ep.revision,
      operations: OTHERS.map((channel) => ({
        type: "approve",
        channel,
        approved: true,
      })),
    });
    const approvedRevision = ep.revision;
    ep = await person(ep.id + "/edit", {
      revision: ep.revision,
      operations: [
        {
          type: "protect",
          channel: "instagram",
          ranges: [{ start: 75, end: SOURCE_FRAMES }],
        },
      ],
    });
    const before = ep;
    const proxy = (id) => join(data, "episodes", id, "source.mp4");

    // Fingerprint every uncompressed frame from the delivery encoder.
    let renders = 0;
    const raw = async (episode, channel, { planes = false } = {}) => {
      const path = join(dir, "raw-" + renders++ + ".mp4");
      const hashes = [],
        samples = new Map(),
        luma = [];
      await encodeEpisode(episode, channel, proxy(episode.id), path, {
        observeFrame(index, rgba) {
          assert.equal(index, sourceOf(hashes.length));
          if (planes && POINTS.includes(hashes.length))
            samples.set(hashes.length, Buffer.from(rgba));
          hashes.push(sha(rgba));
          if (planes) luma.push(halve(lumaOf(rgba), 1080, 1920));
        },
      });
      assert.equal(hashes.length, FRAMES);
      return { hashes, samples, picture: { planes: luma, width: 540 } };
    };
    const exported = async (episode, channel) => {
      const result = await agent("export_episode", {
        id: episode.id,
        revision: episode.revision,
        channel,
      });
      return { ...delivery(result.dir), approved: result.approved };
    };

    const a = await exported(before, "instagram");
    const repeat = await exported(before, "instagram");
    const rawA = await raw(before, "instagram", { planes: true });
    const rawRepeat = await raw(before, "instagram");
    assert.deepEqual(rawRepeat.hashes, rawA.hashes, "Control render changed.");
    const othersA = {};
    for (const channel of OTHERS)
      othersA[channel] = {
        files: await exported(before, channel),
        raw: await raw(before, channel),
      };
    const previewsA = [];
    for (const frame of POINTS) {
      const pixels = await preview(before, frame);
      matchesEncoder(pixels, frame, rawA);
      previewsA.push(sha(pixels));
    }

    browser = await launchBrowser();
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
    });
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    const monitor = async (episode, file, frames, name) => {
      await page.goto(server.url + "/episodes#" + episode.id);
      await page.reload();
      await page.waitForFunction(({ revision }) => {
        const source = document.getElementById("source");
        return (
          source.readyState >= 2 &&
          !source.seeking &&
          document.getElementById("media-state").hidden &&
          document.getElementById("saved").textContent ===
            "Saved · r" + revision
        );
      }, episode);
      await page.evaluate(() => document.fonts.ready);
      const folder = join(dir, name);
      mkdirSync(folder);
      const metrics = await compareWithFile(
        page,
        readFileSync(file),
        frames,
        folder,
        "instagram",
        t,
        FRAMES,
        { frames: SOURCE_FRAMES, at: sourceOf },
      );
      return metrics.map(({ block }) => block);
    };
    const screenA = await monitor(before, a.video, POINTS, "monitor-a");
    for (const block of screenA) assert.ok(block <= LIMITS.screenBlock);

    // Refusals leave the saved revision untouched.
    const edit = (revision, operations) => ({
      id: before.id,
      revision,
      operations,
    });
    const instagram = (changes) => ({
      type: "edit",
      channel: "instagram",
      changes,
    });
    await refused(
      "edit_episode",
      edit(approvedRevision, [instagram({ keys: titleKeys(0.36) })]),
      /Episode changed/,
    );
    await refused(
      "edit_episode",
      edit(before.revision, [
        {
          type: "captions",
          cues: [{ ...CUES[0], text: "Changed." }, ...CUES.slice(1)],
        },
      ]),
      /tiktok version is approved/,
    );
    const oneFrame = {
      shotCrops: [{ start: 75, end: 76, focusX: 0, focusY: 0.5 }],
    };
    for (const changes of [oneFrame, { titleFrames: 70 }])
      await refused(
        "edit_episode",
        edit(before.revision, [instagram(changes)]),
        /protected interval on instagram/,
      );
    await refused(
      "edit_episode",
      edit(before.revision, [
        { type: "approve", channel: "instagram", approved: true },
      ]),
      /Invalid|validation/i,
    );
    assert.deepEqual(await person(before.id), before);

    await agent(
      "edit_episode",
      edit(before.revision, [instagram({ keys: titleKeys(0.36) })]),
    );
    const after = await person(before.id);
    assert.equal(after.revision, before.revision + 1);
    for (const channel of OTHERS) {
      assert.deepEqual(after.outputs[channel], before.outputs[channel]);
      assert.equal(after.outputs[channel].approved, true);
    }
    const review = await agent("compare_episode", {
      id: after.id,
      channel: "instagram",
      revision: after.revision,
      from: before.revision,
    });
    assert.deepEqual(
      {
        ranges: review.ranges,
        fields: review.fields,
        transitions: review.transitions,
        audio: review.audioChanged,
        duration: review.durationChanged,
        frames: [review.beforeFrames, review.afterFrames],
      },
      {
        ranges: [{ start: 1, end: 27 }],
        fields: ["motion"],
        transitions: [],
        audio: false,
        duration: false,
        frames: [FRAMES, FRAMES],
      },
    );

    const b = await exported(after, "instagram");
    const rawB = await raw(after, "instagram", { planes: true });
    const differing = (left, right) =>
      left.flatMap((hash, n) => (hash === right[n] ? [] : [n]));
    const expectedMoved = Array.from({ length: 26 }, (_, i) => i + 1);
    assert.deepEqual(differing(rawA.hashes, rawB.hashes), expectedMoved);
    for (const [i, frame] of POINTS.entries()) {
      const next = await preview(after, frame);
      matchesEncoder(next, frame, rawB);
      assert.equal(sha(next) !== previewsA[i], moved(frame), "Output " + frame);
    }
    const screenB = await monitor(after, b.video, POINTS, "monitor-b");
    for (const block of screenB) assert.ok(block <= LIMITS.screenBlock);
    // Positive control: the monitor of B must not pass for the A delivery.
    const wrong = await screenError(page, a.video, 18);
    assert.ok(wrong > LIMITS.screenBlock, "The wrong delivery passed " + wrong);

    // Decoded pictures.
    const picture = {
      a: await decoded(a.video),
      repeat: await decoded(repeat.video),
      b: await decoded(b.video),
    };
    for (const video of Object.values(picture)) {
      assert.equal(video.planes.length, FRAMES);
      for (let n = 0; n < FRAMES; n++)
        assert.equal(frameNumber(video, n), sourceOf(n), "Output " + n);
    }
    const encodeA = errors(rawA.picture, picture.a);
    const encodeB = errors(rawB.picture, picture.b);
    assertWithin(encodeA, LIMITS.encode, "A does not match its raw frames.");
    assertWithin(encodeB, LIMITS.encode, "B does not match its raw frames.");
    // Positive control: a one-frame slip must exceed the encoding tolerance.
    for (const n of [0, 29, 30, 74, 238])
      assert.equal(
        within(
          frameError(
            rawA.picture.planes[n + 1],
            picture.a.planes[n],
            picture.a.width,
          ),
          LIMITS.encode,
        ),
        false,
        "A slipped frame passed at " + n,
      );
    const control = errors(picture.a, picture.repeat);
    assertWithin(control, LIMITS.stable, "Repeating A was not stable.");
    const edited = errors(picture.a, picture.b);
    assertWithin(
      edited.filter((_, n) => !moved(n)),
      LIMITS.stable,
      "An unedited decoded frame changed too much.",
    );
    for (const n of expectedMoved)
      assert.ok(
        edited[n].block >= LIMITS.changedBlock,
        "The moved title was not detected at output " + n,
      );
    const table = edited.map((row, n) => ({
      output: n,
      source: sourceOf(n),
      rawChanged: rawA.hashes[n] !== rawB.hashes[n],
      encodeA: worst([encodeA[n]]),
      control: worst([control[n]]),
      edited: worst([row]),
    }));

    // Audio. A title edit must not touch it.
    const cutSamples = cutAudio(pcm(proxy(before.id)));
    const expected = encodeAac(dir, "expected", cutSamples);
    const sound = {
      a: pcm(a.video),
      repeat: pcm(repeat.video),
      b: pcm(b.video),
    };
    assert.equal(sound.a.length, expected.length);
    assert.equal(sha(sound.repeat), sha(sound.a), "Repeat audio changed.");
    assert.equal(
      sha(sound.b),
      sha(sound.a),
      "The title edit changed the audio.",
    );
    const audio = audioCheck(sound.a, expected);
    assert.deepEqual(audio.failed, [], "Delivered audio differs from the cut.");
    const from = 2 * RATE;
    const silence = (samples) =>
      samples.slice().fill(0, from * 2, (from + 1600) * 2);
    assert.deepEqual(audioCheck(silence(sound.a), expected).failed, [60]);
    // The same defect before a real lossy encode.
    const caught = audioCheck(
      encodeAac(dir, "silenced", silence(cutSamples)),
      expected,
    ).failed;
    assert.ok(caught.includes(60), "The silenced interval passed.");
    assert.ok(!caught.includes(29), "Audio before the defect failed " + caught);
    // Audio that ignores the removed pause must fail after output second one.
    const uncut = audioCheck(
      encodeAac(
        dir,
        "uncut",
        pcm(proxy(before.id)).slice(0, cutSamples.length),
      ),
      expected,
    ).failed;
    assert.ok(uncut.includes(30) && uncut.includes(239));

    // Text files and cover.
    for (const files of [a, repeat, b]) {
      assert.equal(files.srt, SRT);
      assert.equal(files.post, "Synthetic check.");
      assert.equal(files.approved, false);
    }
    for (const [files, locked] of [
      [a, true],
      [repeat, true],
      [b, true],
    ])
      checkEvidence(files, { take, proxy: proxy(before.id), locked });
    assert.deepEqual(described(repeat), described(a));
    assert.deepEqual(a.manifest.trim, {
      start: 0,
      end: SOURCE_FRAMES,
      frames: FRAMES,
      fps: 30,
      spans: [
        { start: 0, end: 30 },
        { start: 45, end: SOURCE_FRAMES },
      ],
    });
    const expectedManifest = structuredClone(described(a));
    expectedManifest.revision = after.revision;
    expectedManifest.output.keys = titleKeys(0.36);
    assert.deepEqual(described(b), expectedManifest);
    // Comparing digests avoids building multi-megabyte assertion diffs.
    const cover = async (files) => sha((await imageData(files.cover)).data);
    assert.equal(await cover(b), await cover(a));

    // The three approved destinations.
    const others = {};
    for (const channel of OTHERS) {
      const first = othersA[channel];
      const files = await exported(after, channel);
      const again = await raw(after, channel);
      assert.deepEqual(again.hashes, first.raw.hashes, channel + " raw frames");
      const rows = errors(
        await decoded(first.files.video),
        await decoded(files.video),
      );
      assertWithin(rows, LIMITS.stable, channel + " decoded frames");
      assert.equal(files.approved, true);
      assert.equal(files.srt, SRT);
      assert.equal(files.post, first.files.post);
      assert.deepEqual(described(files), {
        ...described(first.files),
        revision: after.revision,
      });
      // The later export keeps the approval the person gave.
      const approval = after.outputs[channel].approval;
      assert.equal(approval.revision, approvedRevision);
      for (const delivered of [first.files, files])
        checkEvidence(delivered, {
          take,
          proxy: proxy(before.id),
          locked: false,
          approval,
        });
      assert.equal(await cover(files), await cover(first.files));
      assert.equal(
        sha(pcm(files.video)),
        sha(pcm(first.files.video)),
        channel + " audio changed",
      );
      others[channel] = worst(rows);
    }

    // Unprotected copy: alter source frame 75 and require output 60 to show it.
    const copy = await setup();
    const copyBefore = await exported(copy, "instagram");
    const copyRaw = await raw(copy, "instagram");
    await agent("edit_episode", {
      id: copy.id,
      revision: copy.revision,
      operations: [instagram(oneFrame)],
    });
    const altered = await person(copy.id);
    const alteredReview = await agent("compare_episode", {
      id: copy.id,
      channel: "instagram",
      revision: altered.revision,
      from: copy.revision,
    });
    assert.deepEqual(alteredReview.ranges, [{ start: 75, end: 76 }]);
    assert.deepEqual(alteredReview.fields, ["crop"]);
    const alteredRaw = await raw(altered, "instagram");
    assert.deepEqual(differing(copyRaw.hashes, alteredRaw.hashes), [60]);
    assert.notEqual(
      sha(await preview(altered, 60)),
      sha(await preview(copy, 60)),
    );
    const alteredRows = errors(
      await decoded(copyBefore.video),
      await decoded((await exported(altered, "instagram")).video),
    );
    assert.ok(alteredRows[60].block >= LIMITS.changedBlock);
    assertWithin(
      alteredRows.filter((_, n) => n !== 60),
      LIMITS.stable,
      "The one-frame alteration leaked into other decoded frames.",
    );
    assert.deepEqual(pageErrors, []);

    const summary = {
      limits: LIMITS,
      rawFramesChanged: "[1,27)",
      previewLevels,
      encodeA: worst(encodeA),
      encodeB: worst(encodeB),
      repeatA: worst(control),
      unedited: worst(edited.filter((_, n) => !moved(n))),
      weakestMovedBlock: +Math.min(
        ...expectedMoved.map((n) => edited[n].block),
      ).toFixed(2),
      others,
      lowestAudioSnrDb: audio.lowest,
      silencedEncodeFailedFrames: caught.length,
      screen: {
        matched: Math.max(...screenA, ...screenB),
        wrongDelivery: wrong,
      },
      alteredFrame60: worst([alteredRows[60]]),
    };
    t.diagnostic("Joint edit parity " + JSON.stringify(summary));
    // Optional per-frame record. The temporary project is always removed.
    if (process.env.PARITY_REPORT)
      writeFileSync(
        process.env.PARITY_REPORT,
        JSON.stringify({ ...summary, frames: table }, null, 2) + "\n",
      );
  },
);
