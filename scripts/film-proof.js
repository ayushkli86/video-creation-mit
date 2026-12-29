// Build deliverables from actual MCP drafts. Compare the studio at every cut
// against the new H.264 file, including the first and final decoded frames.
// Usage: node scripts/film-proof.js <output-directory> [film ...]
//        node scripts/film-proof.js <output-directory> --hook <film>
//        node scripts/film-proof.js <output-directory> --director [--seconds=8|12|15] [skill ...]
//        node scripts/film-proof.js <output-directory> --lesson <master.mp4> [--cleared-voice <recording.wav>]
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  createWriteStream,
  mkdirSync,
  mkdtempSync,
  copyFileSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { launchBrowser } from "./browser.js";
import { studio } from "./test-server.js";
import { compareWithFile } from "./compare-video.js";
import { proveDirection } from "./proof-director.js";
import { directions } from "../studio/episodes/director-skills.js";
import { tryOpening } from "./proof-opening.js";
import { films } from "../studio/episodes/films.js";
import { encodeEpisode } from "../src/episodes/encode.js";
import { inspectDelivery } from "../src/episodes/quality.js";
import { toSrt } from "../studio/episodes/captions.js";

const [folder, ...ids] = process.argv.slice(2);
const destination = resolve(folder ?? "exports/films");
const director = ids[0] === "--director";
const seconds =
  director && ids[1]?.startsWith("--seconds=")
    ? Number(ids.splice(1, 1)[0].slice(10))
    : 8;
if (![8, 12, 15].includes(seconds)) throw Error("Choose 8, 12 or 15 seconds.");
const hook = ids[0] === "--hook";
if (hook && ids.length !== 2)
  throw Error("Choose one film for the opening comparison.");
const lesson = ids[0] === "--lesson";
if (
  lesson &&
  ids.length !== 2 &&
  !(ids.length === 4 && ids[2] === "--cleared-voice")
)
  throw Error(
    "Provide the master of the film essay and optionally a cleared voice recording.",
  );
const narration = lesson && ids[3];
const selected = director
  ? ids.length > 1
    ? ids.slice(1)
    : Object.keys(directions)
  : lesson
    ? [narration ? "corte-circular-voz" : "corte-circular"]
    : hook
      ? [ids[1]]
      : ids.length
        ? ids
        : Object.keys(films);
if (!lesson)
  for (const id of selected)
    assert.ok(
      Object.hasOwn(director ? directions : films, id),
      "Unknown film: " + id,
    );
mkdirSync(destination, { recursive: true });
const dir = mkdtempSync(join(tmpdir(), "vc-proof-"));
process.env.VC_DATA = dir;
const client = new Client({ name: "local-film-proof", version: "1.0" });
let browser, server;
async function call(name, args = {}) {
  const result = await client.callTool({ name, arguments: args });
  assert.ok(!result.isError, result.content[0].text);
  return result.content[0];
}
function audioPackets(file) {
  return execFileSync("ffmpeg", [
    "-v",
    "error",
    "-nostdin",
    "-i",
    file,
    "-map",
    "0:a:0",
    "-c:a",
    "copy",
    "-f",
    "hash",
    "-",
  ])
    .toString()
    .trim();
}
function inspect(file, frameCount) {
  const streams = JSON.parse(
    execFileSync("ffprobe", [
      "-v",
      "error",
      "-show_streams",
      "-of",
      "json",
      file,
    ]),
  ).streams;
  assert.equal(streams.length, 2);
  const [v, a] = streams;
  assert.equal(a.channels, 2);
  assert.equal(v.color_space, "bt709");
  assert.equal(Number(v.duration), frameCount / 30);
  assert.ok(Math.abs(Number(a.duration) - frameCount / 30) < 0.01);
  const stats = execFileSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-nostdin",
      "-i",
      file,
      "-map",
      "0:a:0",
      "-ac",
      "2",
      "-ar",
      "48000",
      "-f",
      "s16le",
      "-",
    ],
    { maxBuffer: 8 << 20 },
  );
  let peak = 0,
    sum = 0;
  for (let i = 0; i < stats.length; i += 2) {
    const sample = stats.readInt16LE(i) / 32768;
    peak = Math.max(peak, Math.abs(sample));
    sum += sample ** 2;
  }
  assert.ok(peak > 0.15 && peak < 1, "Missing or clipped audio");
  return {
    width: v.width,
    height: v.height,
    frames: Number(v.nb_frames),
    audio: {
      sampleRate: Number(a.sample_rate),
      channels: a.channels,
      peakDbFS: +(20 * Math.log10(peak)).toFixed(2),
      rmsDbFS: +(10 * Math.log10((2 * sum) / stats.length)).toFixed(2),
    },
  };
}
async function importLesson(file) {
  // Always load stateful modules after isolating VC_DATA. Verify the archive
  // by rendering a fresh import instead of the in-memory object used to pack it.
  const { project, cuts, frameCount } =
    await import("../examples/films/lesson.js");
  const { ingest } = await import("../src/episodes/ingest.js");
  const { packProject, unpackProject } =
    await import("../src/workspace/portable.js");
  const { home } = await import("../src/state.js");
  assert.equal(home, dir);
  let original = await ingest(
    "Corte circular.mp4",
    (target) => copyFileSync(file, target),
    project,
    { preserveMaster: true },
  );
  if (narration) {
    // Explicit, local production input. The public editor requires consent
    // for every recording. Reuse its real route and mix, then reopen the ZIP.
    const voice = execFileSync(
      "ffmpeg",
      [
        "-nostdin",
        "-v",
        "error",
        "-protocol_whitelist",
        "file",
        "-i",
        narration,
        "-vn",
        "-ac",
        "1",
        "-ar",
        "48000",
        "-f",
        "s16le",
        "-",
      ],
      { maxBuffer: 3 << 20 },
    );
    const response = await fetch(
      server.url +
        "/api/episodes/" +
        original.id +
        "/voiceover?" +
        new URLSearchParams({
          revision: original.revision,
          bed: "duck",
          level: "-12",
          start: "0",
          rights: "confirmed",
        }),
      {
        method: "POST",
        headers: { origin: server.url, "x-studio": "1" },
        body: voice,
      },
    );
    const mixed = await response.json();
    assert.ok(response.ok, mixed.error);
    assert.deepEqual(mixed.cues, original.cues);
    assert.deepEqual(mixed.outputs, original.outputs);
    original = mixed;
  }
  const archive = join(dir, selected[0] + ".zip");
  await packProject(original.id, original.revision, createWriteStream(archive));
  const ep = await unpackProject(archive);
  assert.notEqual(ep.id, original.id);
  assert.deepEqual(ep.outputs, original.outputs);
  assert.deepEqual(ep.cues, original.cues);
  return { ep, cuts, frameCount, archive };
}

try {
  server = await studio(dir);
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ["src/mcp.js"],
      env: { VC_DATA: dir, PATH: process.env.PATH },
    }),
  );
  const list = JSON.parse((await call("list_film_templates")).text);
  assert.equal(list.fps, 30);
  browser = await launchBrowser();
  const page = await browser.newPage({
    viewport: { width: lesson ? 2048 : 1440, height: 940 },
    reducedMotion: "reduce",
  });
  page.setDefaultTimeout(15000);
  const unexpected = [];
  page.on("pageerror", (e) => unexpected.push(e.message));
  page.on("request", (r) => {
    if (!r.url().startsWith(server.url + "/") && !r.url().startsWith("data:"))
      unexpected.push(r.url());
  });
  for (const film of selected) {
    const template = list.films.find((t) => t.film === film);
    const key = hook
      ? film + "-b"
      : director && seconds !== 8
        ? film + "-" + seconds + "s"
        : film;
    const edit = director
      ? await proveDirection(call, film, dir, seconds)
      : lesson
        ? await importLesson(ids[1])
        : hook
          ? await tryOpening(call, template, dir)
          : null;
    assert.ok(template || edit);
    const ep =
      edit?.ep ??
      JSON.parse((await call("create_episode_from_film", { film })).text);
    const { id, revision } = ep;
    const source = join(dir, "episodes", id, "source.mp4");
    const count = edit?.frameCount ?? 240;
    assert.equal(ep.source.frames, count);
    const side =
      director &&
      !directions[film].shots.some(([, id]) => Object.hasOwn(films, id))
        ? 1080
        : 1920;
    assert.equal(ep.source.width, side);
    assert.equal(ep.source.height, side);
    if (narration) {
      const pictures = (p) =>
        execFileSync("ffmpeg", [
          "-nostdin",
          "-v",
          "error",
          "-i",
          p,
          "-map",
          "0:v:0",
          "-c",
          "copy",
          "-f",
          "hash",
          "-",
        ]).toString();
      assert.equal(
        pictures(source),
        pictures(ids[1]),
        "Voiceover must keep the original video stream.",
      );
    } else if (!director)
      assert.ok(
        readFileSync(source).equals(
          readFileSync(lesson ? ids[1] : "examples/" + film + ".mp4"),
        ),
        "Unexpected recompression of " + film,
      );
    const proof = { film, name: ep.name, opening: edit?.opening, channels: {} };
    const markers = [0, count / 2, count - 1];
    const checks = new Set(markers);
    for (const cue of edit?.ep.cues ?? template.cues) {
      checks.add(cue.start);
      checks.add(cue.end - 1);
      checks.add(cue.start + 3);
      checks.add(Math.floor((cue.start + cue.end - 1) / 2));
    }
    for (const cut of edit?.cuts ?? []) {
      checks.add(cut);
      if (cut > 0) checks.add(cut - 1);
    }
    const frames = [...checks].sort((a, b) => a - b);
    for (const channel of ["instagram", "x"]) {
      const file = join(dir, "render.mp4"),
        stem = key + (channel === "x" ? "-16x9" : "-9x16");
      console.log("Rendering", stem);
      await page.goto(server.url + "/episodes?channel=" + channel + "#" + id);
      await page.waitForFunction(({ name, revision }) => {
        const video = document.getElementById("source");
        return (
          video.readyState >= 2 &&
          !video.seeking &&
          document.getElementById("media-state").hidden &&
          document.getElementById("episode-name").value === name &&
          document.getElementById("saved").textContent ===
            "Saved · r" + revision
        );
      }, ep);
      await page.evaluate(() => document.fonts.ready);
      for (const frame of markers) {
        const preview = await call("preview_episode_frame", {
          id,
          revision,
          channel,
          frame,
        });
        assert.equal(preview.mimeType, "image/png");
        assert.ok(preview.data.length > 10000);
      }
      await encodeEpisode(ep, channel, source, file);
      const measured = inspect(file, count);
      if (director) {
        assert.equal(
          audioPackets(file),
          audioPackets(source),
          "The complete score should survive export without re-encoding.",
        );
        measured.quality = await inspectDelivery(ep, channel, file);
        assert.equal(measured.quality.pace.issueCount, 0);
        assert.equal(measured.quality.media?.issueCount, 0);
        assert.ok(measured.quality.media.audio.truePeakDb <= -1);
        assert.ok(Math.abs(measured.quality.media.audio.lufs + 15) < 1);
      }
      const metrics = await compareWithFile(
        page,
        readFileSync(file),
        frames,
        dir,
        channel,
        { diagnostic: console.log },
        count,
      );
      assert.deepEqual(unexpected, []);
      const maxError = Math.max(...metrics.map((row) => row.mean));
      proof.channels[channel] = { ...measured, metrics, maxError };
      copyFileSync(file, join(destination, stem + ".mp4"));
      execFileSync("ffmpeg", [
        "-v",
        "error",
        "-nostdin",
        "-ss",
        (
          (director
            ? Math.floor((ep.cues[0].start + ep.cues[0].end) / 2)
            : lesson
              ? 267
              : hook
                ? Math.floor(template.cues[0].end / 2)
                : films[film].cover) / 30
        ).toFixed(7),
        "-i",
        file,
        "-frames:v",
        "1",
        "-q:v",
        "2",
        "-y",
        join(destination, stem + ".jpg"),
      ]);
      console.log(
        "Verified",
        stem,
        metrics.length,
        "frames, peak",
        measured.audio.peakDbFS,
        "dBFS, worst RGB MAE",
        maxError,
      );
      rmSync(file);
      rmSync(join(dir, channel + ".mp4"));
    }
    if (edit) copyFileSync(edit.archive, join(destination, key + ".zip"));
    writeFileSync(join(destination, key + ".srt"), toSrt(ep.cues, 0, count));
    writeFileSync(
      join(destination, key + "-proof.json"),
      JSON.stringify(proof, null, 2) + "\n",
    );
    rmSync(join(dir, "episodes", id), { recursive: true, force: true });
  }
} finally {
  await browser?.close();
  await client.close();
  await server?.stop();
  rmSync(dir, { recursive: true, force: true });
}
