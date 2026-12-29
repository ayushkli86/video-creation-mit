import { test, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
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
  transcriptionAvailable,
  transcribe,
} from "../src/episodes/transcribe.js";

const SRT = `1
00:00:00,000 --> 00:00:01,000
Hello from whisper
`;

const FAKE = `#!/usr/bin/env node
const { readFileSync, writeFileSync } = require("node:fs");

function arg(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : null;
}

const mode = process.env.FAKE_WHISPER_MODE || "ok";
const log = process.env.FAKE_WHISPER_LOG;
const mark = process.env.FAKE_WHISPER_MARK;
if (log) writeFileSync(log, JSON.stringify(process.argv.slice(2)));
if (mode === "hang") {
  if (mark) writeFileSync(mark, "started");
  setInterval(() => {}, 1000);
} else if (mode === "fail") {
  console.error("fake whisper failed");
  process.exit(2);
} else {
  const wav = arg("-f");
  const model = arg("-m");
  const prefix = arg("-of");
  if (!process.argv.includes("-osrt") || !wav || !model || !prefix) {
    console.error("missing whisper args");
    process.exit(1);
  }
  const buf = readFileSync(wav);
  if (buf.toString("ascii", 0, 4) !== "RIFF" || buf.readUInt16LE(22) !== 1) {
    console.error("expected mono wav");
    process.exit(1);
  }
  if (mode === "nosrt") process.exit(0);
  const srt = prefix + ".srt";
  if (mode === "bad") writeFileSync(srt, "not captions");
  else if (mode === "empty") writeFileSync(srt, "");
  else writeFileSync(srt, process.env.FAKE_WHISPER_SRT || ${JSON.stringify(SRT)});
}
`;

let dir, source, silent, spaced, bin, model, log, mark;
const saved = {
  bin: process.env.VC_WHISPER_BIN,
  model: process.env.VC_WHISPER_MODEL,
  mode: process.env.FAKE_WHISPER_MODE,
  log: process.env.FAKE_WHISPER_LOG,
  mark: process.env.FAKE_WHISPER_MARK,
  srt: process.env.FAKE_WHISPER_SRT,
};

function restoreEnv() {
  for (const [key, value] of [
    ["VC_WHISPER_BIN", saved.bin],
    ["VC_WHISPER_MODEL", saved.model],
    ["FAKE_WHISPER_MODE", saved.mode],
    ["FAKE_WHISPER_LOG", saved.log],
    ["FAKE_WHISPER_MARK", saved.mark],
    ["FAKE_WHISPER_SRT", saved.srt],
  ]) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

function useFake() {
  process.env.VC_WHISPER_BIN = bin;
  process.env.VC_WHISPER_MODEL = model;
  process.env.FAKE_WHISPER_LOG = log;
  process.env.FAKE_WHISPER_MARK = mark;
  delete process.env.FAKE_WHISPER_MODE;
  delete process.env.FAKE_WHISPER_SRT;
}

function leftovers() {
  return readdirSync(tmpdir()).filter((name) =>
    name.startsWith("vc-transcribe-"),
  );
}

before(() => {
  dir = mkdtempSync(join(tmpdir(), "vc episode transcribe-"));
  source = join(dir, "take.mp4");
  silent = join(dir, "silent.mp4");
  spaced = join(dir, "take with spaces.mp4");
  bin = join(dir, "fake-whisper-cli");
  model = join(dir, "ggml-fake.bin");
  log = join(dir, "argv.json");
  mark = join(dir, "started");
  writeFileSync(bin, FAKE);
  chmodSync(bin, 0o755);
  writeFileSync(model, "fake-model");
  execFileSync("ffmpeg", [
    "-y",
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=c=black:s=160x120:r=30:d=1",
    "-f",
    "lavfi",
    "-i",
    "sine=f=440:d=1",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-shortest",
    source,
  ]);
  execFileSync("ffmpeg", [
    "-y",
    "-v",
    "error",
    "-i",
    source,
    "-c",
    "copy",
    spaced,
  ]);
  execFileSync("ffmpeg", [
    "-y",
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=c=black:s=160x120:r=30:d=1",
    "-an",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    silent,
  ]);
});

after(() => {
  restoreEnv();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(() => {
  restoreEnv();
  delete process.env.VC_WHISPER_BIN;
  delete process.env.VC_WHISPER_MODEL;
});

afterEach(() => restoreEnv());

test("unavailable without a local executable and model", () => {
  assert.equal(transcriptionAvailable(), false);
  process.env.VC_WHISPER_BIN = bin;
  assert.equal(transcriptionAvailable(), false);
  process.env.VC_WHISPER_MODEL = join(dir, "missing.bin");
  assert.equal(transcriptionAvailable(), false);
  process.env.VC_WHISPER_BIN = join(dir, "missing-whisper");
  process.env.VC_WHISPER_MODEL = model;
  assert.equal(transcriptionAvailable(), false);
});

test("available with a local executable and model file", () => {
  useFake();
  assert.equal(transcriptionAvailable(), true);
});

test("transcribe returns parseCaptions cues from local whisper SRT", async () => {
  useFake();
  const before = leftovers();
  const cues = await transcribe(source, 30);
  assert.deepEqual(cues, [{ start: 0, end: 30, text: "Hello from whisper" }]);
  const args = JSON.parse(readFileSync(log, "utf8"));
  assert.equal(args[args.indexOf("-m") + 1], model);
  assert.ok(args.includes("-osrt"));
  assert.ok(args.includes("-f"));
  assert.ok(args.includes("-of"));
  assert.equal(args.includes("-l"), false);
  assert.deepEqual(
    leftovers().filter((name) => !before.includes(name)),
    [],
  );
});

test("passes language and accepts a source path with spaces", async () => {
  useFake();
  const cues = await transcribe(spaced, 30, { language: "ES" });
  assert.equal(cues[0].text, "Hello from whisper");
  const args = JSON.parse(readFileSync(log, "utf8"));
  assert.equal(args[args.indexOf("-l") + 1], "es");
});

test("empty whisper output becomes no cues", async () => {
  useFake();
  process.env.FAKE_WHISPER_MODE = "empty";
  assert.deepEqual(await transcribe(source, 30), []);
});

test("unavailable transcription asks for manual captions", async () => {
  await assert.rejects(() => transcribe(source, 30), /manually/);
  process.env.VC_WHISPER_BIN = bin;
  await assert.rejects(() => transcribe(source, 30), /VC_WHISPER_MODEL/);
});

test("rejects missing sources, bad frames, language and remote paths", async () => {
  useFake();
  await assert.rejects(() => transcribe(join(dir, "nope.mp4"), 30), /missing/);
  await assert.rejects(() => transcribe(source, 0), /Frame count/);
  await assert.rejects(() => transcribe(source, 18001), /Frame count/);
  await assert.rejects(() => transcribe(source, 30.5), /Frame count/);
  await assert.rejects(
    () => transcribe(source, 30, { language: "en; rm -rf" }),
    /Language/,
  );
  await assert.rejects(
    () => transcribe("https://example.com/take.mp4", 30),
    /local source/,
  );
});

test("silent video, whisper failure and invalid SRT stay recoverable", async () => {
  useFake();
  const before = leftovers();
  await assert.rejects(() => transcribe(silent, 30), /manually/);
  process.env.FAKE_WHISPER_MODE = "fail";
  await assert.rejects(() => transcribe(source, 30), /fake whisper failed/);
  process.env.FAKE_WHISPER_MODE = "bad";
  await assert.rejects(() => transcribe(source, 30), /parse transcription/);
  process.env.FAKE_WHISPER_MODE = "nosrt";
  await assert.rejects(() => transcribe(source, 30), /did not write captions/);
  assert.deepEqual(
    leftovers().filter((name) => !before.includes(name)),
    [],
  );
});

test("honors abort before and during whisper", async () => {
  useFake();
  const stopped = new AbortController();
  stopped.abort();
  await assert.rejects(
    () => transcribe(source, 30, { signal: stopped.signal }),
    /abort/i,
  );
  process.env.FAKE_WHISPER_MODE = "hang";
  const before = leftovers();
  const live = new AbortController();
  const pending = transcribe(source, 30, { signal: live.signal });
  const start = Date.now();
  while (!existsSync(mark) && Date.now() - start < 5000)
    await new Promise((r) => setTimeout(r, 20));
  assert.equal(existsSync(mark), true);
  live.abort();
  await assert.rejects(() => pending, /abort/i);
  rmSync(mark, { force: true });
  assert.deepEqual(
    leftovers().filter((name) => !before.includes(name)),
    [],
  );
});
test("subword alignment preserves accents, punctuation and clock gaps, falling back on unreliable timestamps", async () => {
  const { alignTranscript } = await import("../src/episodes/transcribe.js");
  const { correctCue, activeWord } =
    await import("../studio/episodes/words.js");
  const cues = [{ start: 0, end: 90, text: "Una grabación." }];
  const tokens = [
    ["[_BEG_]", 0, 0],
    [" Una", 0, 250],
    [" grab", 320, 490],
    ["ación", 490, 790],
    [".", 790, 790],
    ["[_TT_10]", 800, 800],
  ].map(([text, from, to]) => ({ text, offsets: { from, to } }));
  const report = { transcription: [{ tokens }] };
  const [aligned] = alignTranscript(cues, report);
  assert.deepEqual(aligned.words, [
    { text: "Una", start: 0, end: 8 },
    { text: "grabación.", start: 10, end: 24 },
  ]);
  assert.equal(activeWord(aligned, 8), -1);
  assert.equal(activeWord(aligned, 14), 1);
  assert.equal(
    correctCue(aligned, { ...cues[0], text: "Una toma." }).words[1].text,
    "toma.",
  );
  assert(!correctCue(aligned, { ...cues[0], text: "Otra nueva toma." }).words);
  tokens[2].offsets.from = 100;
  assert.deepEqual(alignTranscript(cues, report), cues);
  tokens[2].text = " invented";
  assert.deepEqual(alignTranscript(cues, report), cues);
  assert.deepEqual(alignTranscript(cues, null), cues);
});
