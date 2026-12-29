import { execFile } from "node:child_process";
import {
  accessSync,
  constants,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, isAbsolute, join, resolve } from "node:path";
import { promisify } from "node:util";
import { validWords } from "../../studio/episodes/words.js";
import { parseCaptions } from "../../studio/episodes/captions.js";

const execFileAsync = promisify(execFile);
const MAX_FRAMES = 18000;
const MAX_SRT = 2_000_000;
const MANUAL = " Add captions manually.";
const LANG = /^(auto|[a-z]{2,3})$/i;

function fail(message) {
  throw Error(message + MANUAL);
}

function isFile(path) {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function canRead(path) {
  try {
    accessSync(path, constants.R_OK);
    return isFile(path);
  } catch {
    return false;
  }
}

function canExec(path) {
  try {
    accessSync(path, constants.X_OK);
    return isFile(path);
  } catch {
    return false;
  }
}

function resolveBin(name) {
  if (typeof name !== "string" || !name.trim()) return null;
  const value = name.trim();
  if (value.includes("/") || value.includes("\\") || isAbsolute(value)) {
    const path = resolve(value);
    return canExec(path) ? path : null;
  }
  for (const dir of (process.env.PATH || "").split(delimiter)) {
    if (!dir) continue;
    const path = join(dir, value);
    if (canExec(path)) return path;
  }
  return null;
}

function whisperBin() {
  return resolveBin(process.env.VC_WHISPER_BIN || "whisper-cli");
}

function modelPath() {
  const model = process.env.VC_WHISPER_MODEL;
  if (typeof model !== "string" || !model.trim()) return null;
  const path = resolve(model.trim());
  return canRead(path) ? path : null;
}

function aborted(err, signal) {
  return Boolean(
    signal?.aborted || err?.name === "AbortError" || err?.code === "ABORT_ERR",
  );
}

async function run(file, args, { signal, timeout, cwd } = {}) {
  try {
    return await execFileAsync(file, args, {
      encoding: "utf8",
      maxBuffer: 4 * 1024 * 1024,
      timeout,
      signal,
      cwd,
      windowsHide: true,
    });
  } catch (err) {
    if (aborted(err, signal)) fail("Transcription aborted.");
    if (err.killed) fail(file + " timed out.");
    if (err.code === "ENOENT") fail(file + " was not found.");
    const detail = String(err.stderr || err.message || file + " failed")
      .trim()
      .slice(0, 400);
    fail(detail || file + " failed.");
  }
}

export function transcriptionAvailable() {
  return Boolean(whisperBin() && modelPath());
}

export async function transcribe(
  sourcePath,
  frames,
  { language, signal } = {},
) {
  if (signal != null && !(signal instanceof AbortSignal))
    fail("Abort signal is invalid.");
  if (signal?.aborted) fail("Transcription aborted.");
  if (typeof sourcePath !== "string" || !sourcePath.trim())
    fail("Provide a local source video path.");
  if (sourcePath.includes("://")) fail("Provide a local source video path.");
  const source = resolve(sourcePath);
  if (!isFile(source)) fail("Source video is missing.");
  if (!Number.isInteger(frames) || frames < 1 || frames > MAX_FRAMES)
    fail("Frame count must be an integer from 1 to 18000.");
  if (language != null && language !== "") {
    if (typeof language !== "string" || !LANG.test(language))
      fail("Language must be auto or a short language code.");
  }
  const bin = whisperBin();
  const model = modelPath();
  if (!bin || !model) {
    if (!bin && !model)
      fail(
        "Local transcription is unavailable: whisper-cli and VC_WHISPER_MODEL were not found.",
      );
    if (!bin)
      fail(
        "Local transcription is unavailable: whisper executable was not found.",
      );
    fail(
      "Local transcription is unavailable: VC_WHISPER_MODEL is missing or not a file.",
    );
  }
  if (!resolveBin("ffmpeg")) fail("Install FFmpeg 7+ with ffprobe on PATH.");
  const dir = mkdtempSync(join(tmpdir(), "vc-transcribe-"));
  try {
    const wav = join(dir, "audio.wav");
    const prefix = join(dir, "captions");
    await run(
      "ffmpeg",
      [
        "-v",
        "error",
        "-nostdin",
        "-protocol_whitelist",
        "file",
        "-i",
        source,
        "-vn",
        "-ac",
        "1",
        "-ar",
        "16000",
        "-c:a",
        "pcm_s16le",
        "-y",
        wav,
      ],
      { signal, timeout: 120000 },
    );
    if (!isFile(wav) || statSync(wav).size < 44)
      fail("Source audio could not be extracted.");
    const args = [
      "-m",
      model,
      "-f",
      wav,
      "-osrt",
      "-ojf",
      "-of",
      prefix,
      "-np",
      "-ml",
      "42",
      "-sow",
    ];
    if (language) args.push("-l", String(language).toLowerCase());
    await run(bin, args, {
      signal,
      timeout: 30 * 60 * 1000,
      cwd: dir,
    });
    const srt = prefix + ".srt";
    if (!existsSync(srt) || !isFile(srt))
      fail("whisper-cli did not write captions.");
    if (statSync(srt).size > MAX_SRT) fail("Caption output is too large.");
    try {
      const cues = parseCaptions(readFileSync(srt, "utf8"), frames);
      const full = prefix + ".json";
      if (isFile(full) && statSync(full).size <= 16 * 1024 * 1024) {
        try {
          return alignTranscript(cues, JSON.parse(readFileSync(full, "utf8")));
        } catch {
          /* SRT remains usable. */
        }
      }
      return cues;
    } catch (err) {
      fail("Could not parse transcription captions: " + err.message);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
// whisper.cpp emits subword tokens, including zero-length punctuation and
// control markers. Group by lexical boundaries, then verify against the SRT.
// A model that provides incomplete timing still yields editable subtitles.
export function alignTranscript(cues, report) {
  const segments = report?.transcription;
  if (!Array.isArray(segments)) return cues;
  return cues.map((cue, i) => {
    const segment = segments[i];
    if (!Array.isArray(segment?.tokens)) return cue;
    const words = [];
    for (const token of segment.tokens) {
      const text = token?.text;
      if (typeof text !== "string" || !text.trim() || /^\[_.*\]$/.test(text))
        continue;
      const { from, to } = token.offsets ?? {};
      if (
        !Number.isFinite(from) ||
        !Number.isFinite(to) ||
        from < 0 ||
        to < from
      )
        return cue;
      const start = Math.max(cue.start, Math.round(from * 0.03));
      const end = Math.min(cue.end, Math.round(to * 0.03));
      if (/^\s/.test(text) || !words.length)
        words.push({ start, end, text: text.trim() });
      else {
        const word = words.at(-1);
        word.text += text.trim();
        word.end = Math.max(word.end, end);
      }
    }
    const next = { ...cue, words };
    // A very short syllable can quantize to a single frame boundary.
    for (const [i, word] of words.entries()) {
      if (
        word.start === word.end &&
        word.start < (words[i + 1]?.start ?? cue.end)
      )
        word.end++;
    }
    return validWords(next) ? next : cue;
  });
}
