// Compare the real browser at source time against encoded video at delivery time.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createCanvas } from "@napi-rs/canvas";
import { createHash } from "node:crypto";
import { studio } from "./test-server.js";
import { launchBrowser } from "./browser.js";
import { compareWithFile } from "./compare-video.js";
import { encodeEpisode } from "../src/episodes/encode.js";
import { duration, sourceFrame } from "../studio/episodes/cut.js";
import "./parity-joint.js";

const ffmpeg = (args) =>
  execFileSync("ffmpeg", ["-nostdin", "-v", "error", "-y", ...args], {
    maxBuffer: 24 << 20,
  });

// No cameras, microphones, network or private media. Include fine UI text,
// a moving pointer and an illustrated speaker. Use system speech when available.
function tutorial(dir, t) {
  const w = 640,
    h = 360,
    c = createCanvas(w, h),
    ctx = c.getContext("2d");
  const source = join(dir, "capture.mp4");
  let audio = [
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:sample_rate=48000:duration=1.6",
  ];
  if (process.platform === "darwin") {
    const voice = join(dir, "speech.aiff");
    try {
      execFileSync("say", ["-o", voice, "-r", "210", "Select the second cut."]);
      audio = ["-i", voice];
      t.diagnostic(
        "Generated a short spoken instruction with the operating system voice.",
      );
    } catch {
      t.diagnostic("Using the tone fallback for the tutorial.");
    }
  }
  for (let n = 0; n < 96; n++) {
    ctx.fillStyle = "#151622";
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#27283c";
    ctx.fillRect(0, 0, w, 36);
    ctx.fillStyle = "#e1e4fd";
    ctx.font = "12px sans-serif";
    ctx.fillText("Project   /   Sequences     /     Take 02", 152, 23);
    ctx.fillStyle = "#9294b1";
    ctx.font = "10px sans-serif";
    ctx.fillText(
      "Current frame   " + String(n).padStart(3, "0") + "    ·    30 fps",
      231,
      322,
    );
    for (let i = 0; i < 6; i++) {
      ctx.fillStyle = i === 1 ? "#7162dd" : "#35364e";
      ctx.fillRect(174 + i * 47, 245, 43, 16);
      ctx.fillStyle = "#fff";
      ctx.fillText("0" + (i + 1), 188 + i * 47, 257);
    }
    const x = 310 + Math.sin(n / 18) * 24;
    function ellipse(x, y, rx, ry, color) {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.ellipse(x, y, rx, ry, 0, 0, 2 * Math.PI);
      ctx.fill();
    }
    ellipse(x, 194, 71, 29, "#6b68d3");
    ellipse(x, 135, 49, 56, "#261d33");
    ellipse(x, 143, 41, 46, "#dda88a");
    ellipse(x - 13, 137, 3.8, 5, "#151721");
    ellipse(x + 13, 137, 3.8, 5, "#151721");
    ellipse(
      x,
      164,
      9,
      n > 5 && n < 60 ? Math.abs(Math.sin(n * 0.4)) * 6 + 1 : 1,
      "#612942",
    );
    ctx.fillStyle = "#71eee5";
    ctx.fillRect(114 + n * 3.2, 232, 3, 44);
    writeFileSync(join(dir, "ui-" + n + ".png"), c.toBuffer("image/png"));
  }
  ffmpeg([
    "-framerate",
    "30",
    "-i",
    join(dir, "ui-%d.png"),
    ...audio,
    "-af",
    "apad,atrim=end=3.2",
    "-c:a",
    "aac",
    "-ar",
    "48000",
    "-ac",
    "2",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-g",
    "30",
    "-t",
    "3.2",
    source,
  ]);
  return readFileSync(source);
}

const digest = (data) => createHash("sha256").update(data).digest("hex");
const decoded = (path) =>
  ffmpeg([
    "-i",
    path,
    "-an",
    "-vf",
    "scale=180:320",
    "-pix_fmt",
    "gray",
    "-f",
    "rawvideo",
    "pipe:1",
  ]);
function errors(first, second) {
  assert.equal(first.length, second.length);
  const bytes = 180 * 320,
    mae = [];
  for (let start = 0; start < first.length; start += bytes) {
    let delta = 0;
    for (let i = start; i < start + bytes; i++)
      delta += Math.abs(first[i] - second[i]);
    mae.push(delta / bytes);
  }
  return mae;
}
test(
  "Signal and a narrated tutorial match the monitor through trims and skipped intervals",
  { timeout: 180000 },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "vc-parity-"));
    const server = await studio(dir);
    const browser = await launchBrowser();
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
    });
    t.after(async () => {
      await browser.close();
      await server.stop();
      rmSync(dir, { recursive: true, force: true });
    });
    const errorsInPage = [];
    page.on("pageerror", (error) => errorsInPage.push(error.message));
    const post = async (path, payload) => {
      const video = Buffer.isBuffer(payload);
      const res = await fetch(server.url + "/api/episodes/" + path, {
        method: "POST",
        headers: {
          "x-studio": "1",
          "content-type": video ? "video/mp4" : "application/json",
        },
        body: video ? payload : JSON.stringify(payload),
      });
      assert.ok(res.ok, await res.clone().text());
      return res.json();
    };
    const open = async (ep) => {
      await page.goto(server.url + "/episodes#" + ep.id);
      await page.reload();
      await page.waitForFunction(({ name, revision }) => {
        const source = document.getElementById("source");
        return (
          source.readyState >= 2 &&
          !source.seeking &&
          document.getElementById("media-state").hidden &&
          document.getElementById("episode-name").value === name &&
          document.getElementById("saved").textContent ===
            "Saved · r" + revision
        );
      }, ep);
      await page.evaluate(() => document.fonts.ready);
    };
    async function render(ep, name) {
      const path = join(dir, name + ".mp4");
      const reference = [];
      await encodeEpisode(
        ep,
        "instagram",
        join(dir, "episodes", ep.id, "source.mp4"),
        path,
        {
          observeFrame(index, data) {
            assert.equal(index, sourceFrame(ep, "instagram", reference.length));
            reference.push(digest(data));
          },
        },
      );
      assert.equal(reference.length, duration(ep, "instagram"));
      return { path, reference };
    }
    const signal = await post("sample?clip=signal", {});
    await open(signal);
    assert.equal(signal.source.frames, 240);
    const study = await render(signal, "study");
    await compareWithFile(
      page,
      readFileSync(study.path),
      [0, 18, 36, 79, 85, 89, 90, 120, 239],
      dir,
      "instagram",
      t,
    );

    const raw = await post("import?name=tutorial.mp4", tutorial(dir, t));
    assert.equal(raw.source.frames, 96);
    const tutorialEdit = await post(raw.id + "/edit", {
      revision: raw.revision,
      operations: [
        {
          type: "cut",
          starts: [4, 14, 24],
          opening: 0,
          end: 92,
          skips: [
            { start: 22, end: 29 },
            { start: 63, end: 72 },
          ],
        },
        {
          type: "captions",
          cues: [
            {
              text: "Select the second cut.",
              start: 5,
              end: 53,
              words: [
                { start: 5, end: 13, text: "Select" },
                { start: 13, end: 20, text: "the" },
                { start: 29, end: 42, text: "second" },
                { start: 43, end: 53, text: "cut." },
              ],
            },
            { text: "Inspect at full resolution.", start: 54, end: 91 },
          ],
        },
        {
          type: "edit",
          channel: "instagram",
          changes: {
            title: "Take 02",
            y: 0.095,
            titleFrames: 30,
            focusX: 0.46,
            captions: true,
            presentation: "words",
          },
        },
      ],
    });
    await open(tutorialEdit);
    const a = await render(tutorialEdit, "ref");
    await compareWithFile(
      page,
      readFileSync(a.path),
      [0, 1, 8, 9, 17, 18, 29, 30, 36, 51, 52, 70, 71],
      dir,
      "instagram",
      t,
      72,
      {
        frames: 96,
        at: (f) => sourceFrame(tutorialEdit, "instagram", f),
      },
    );
    const control = await render(tutorialEdit, "repeat");
    const variant = structuredClone(tutorialEdit);
    variant.outputs.instagram.y = 0.25;
    const moved = await render(variant, "shifted");
    assert.deepEqual(a.reference, control.reference);
    for (let i = 0; i < 72; i++)
      assert.equal(
        a.reference[i] !== moved.reference[i],
        i < 30,
        "Raw frame " + i,
      );
    const rgb = decoded(a.path);
    const baseline = Math.max(...errors(rgb, decoded(control.path)));
    const threshold = baseline + 0.2;
    const diff = errors(rgb, decoded(moved.path));
    assert.equal(diff.length, 72);
    assert.ok(
      diff.slice(0, 30).every((v) => v > threshold),
      "A moved title escaped the calibrated threshold.",
    );
    t.diagnostic(
      "Two control renders (180×320 luma), maximum error " +
        baseline.toFixed(3) +
        ". All 30 moved frames exceeded " +
        threshold.toFixed(3) +
        ". All 42 subsequent raw frames were identical.",
    );
    assert.deepEqual(errorsInPage, []);
  },
);
