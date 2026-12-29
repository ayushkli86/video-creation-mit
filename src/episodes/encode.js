import { cropAt } from "../../studio/episodes/crops.js";
import { filmFonts } from "./film-fonts.js";
import { animatedScene } from "../../studio/episodes/looks.js";
import { createCanvas, GlobalFonts, ImageData } from "@napi-rs/canvas";
import { spawn, execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  dimensions,
  drawOverlay,
  drawBackground,
} from "../../studio/episodes/layout.js";

import { activeWord } from "../../studio/episodes/words.js";
import {
  cutCues,
  duration as cutDuration,
  keptSpans,
  outputFrame,
} from "../../studio/episodes/cut.js";
const execFileAsync = promisify(execFile);
const FPS = 30;
const MAX_FRAMES = 18000;
const root = fileURLToPath(new URL("../../", import.meta.url));

GlobalFonts.registerFromPath(
  join(
    root,
    "node_modules/@fontsource/space-grotesk/files/space-grotesk-latin-700-normal.woff2",
  ),
  "Studio",
);

GlobalFonts.registerFromPath(
  join(
    root,
    "node_modules/@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-400-normal.woff2",
  ),
  "Mono",
);

for (const [family, , file] of filmFonts)
  GlobalFonts.registerFromPath(join(root, "node_modules", file), family);

// A one-frame MCP preview must take the same compositing path as the encoder.
// Each render owns its overlay so a second export cannot reuse the wrong cut.
function framePainter(episode, channel, size) {
  const output = episode.outputs[channel];
  const overlay = createCanvas(size.width, size.height);
  const overlayCtx = overlay.getContext("2d");
  let cacheKey = null;
  return (ctx, image, abs) => {
    drawBackground(ctx, image, cropAt(output, abs));
    const key = overlayKey(episode, channel, abs);
    if (key !== cacheKey) {
      cacheKey = key;
      overlayCtx.clearRect(0, 0, size.width, size.height);
      if (key !== "|") drawOverlay(overlayCtx, episode, channel, abs);
    }
    if (key !== "|") ctx.drawImage(overlay, 0, 0);
  };
}

export async function previewEpisode(episode, channel, sourcePath, frame) {
  const size = dimensions(channel);
  const source = await probe(sourcePath);
  const index = frameIndex(frame, source.frames);
  const pixels = await decodeFrames(sourcePath, index, 1, source, {});
  const image = canvasFromRgba(pixels, source.width, source.height);
  const canvas = createCanvas(size.width, size.height);
  framePainter(episode, channel, size)(canvas.getContext("2d"), image, index);
  return canvas.toBuffer("image/png");
}

export async function encodeEpisode(
  episode,
  channel,
  sourcePath,
  outputPath,
  { signal, onProgress, observeFrame, onCover } = {},
) {
  signal?.throwIfAborted();
  const size = dimensions(channel);
  const output = episode?.outputs?.[channel];
  if (!output) throw Error("Unknown channel");
  const source = await probe(sourcePath, signal);
  const spans = keptSpans(episode, channel);
  const start = spans[0]?.start,
    end = spans.at(-1)?.end;
  if (
    !Number.isSafeInteger(start) ||
    start < 0 ||
    !Number.isSafeInteger(end) ||
    end <= start ||
    end > source.frames
  )
    throw Error("Invalid trim.");
  const decodedFrames = end - start;
  const duration = cutDuration(episode, channel);
  if (duration > MAX_FRAMES) throw Error("Cut is too long.");
  const dest = resolve(String(outputPath || ""));
  if (!outputPath || !dirname(dest)) throw Error("Invalid output path.");
  const tmp = dest + "." + randomUUID() + ".tmp.mp4";
  const progress = typeof onProgress === "function" ? onProgress : null;
  progress?.(0);

  const seek = await useSeek(sourcePath, start, source, signal);
  signal?.throwIfAborted();
  const shots = exportShots(episode, channel, duration);
  const decoder = spawnFfmpeg(
    decodeArgs(sourcePath, start, decodedFrames, seek),
    ["ignore", "pipe", "pipe"],
    signal,
  );
  const decoded = closed(decoder);
  decoder.stdout.on("error", () => {});

  const canvas = createCanvas(size.width, size.height);
  const ctx = canvas.getContext("2d");
  const paint = framePainter(episode, channel, size);
  const image = createCanvas(source.width, source.height);
  const imageCtx = image.getContext("2d");
  const frameBytes = source.width * source.height * 4;
  let scratch, encoder, encoded;

  try {
    if (shots.length > 1)
      scratch = mkdtempSync(join(dirname(tmp), ".vc-shots-"));
    // Keep decode timestamps continuous across a one- or two-frame fragment
    // left by a trim. Longer parts use the same B-frame delay throughout.
    const short = scratch && shots.some(({ start, end }) => end - start < 3);
    let n = 0,
      index = start,
      part = 0;
    for await (const rgba of frames(
      decoder.stdout,
      frameBytes,
      decodedFrames,
      signal,
    )) {
      signal?.throwIfAborted();
      const abs = index++;
      if (outputFrame(episode, channel, abs) < 0) continue;
      if (!encoder) {
        const path = scratch ? join(scratch, part + ".mp4") : tmp;
        const length = shots[part].end - shots[part].start;
        encoder = spawnFfmpeg(
          encodeArgs(
            sourcePath,
            path,
            size,
            spans,
            length,
            !scratch && source.hasAudio,
            short,
          ),
          ["pipe", "ignore", "pipe"],
          signal,
        );
        encoded = closed(encoder);
        encoder.stdin.on("error", () => {});
      }
      putRgba(imageCtx, rgba, source.width, source.height);
      paint(ctx, image, abs);
      // Capture the first retained frame before H.264 lookahead. A later
      // edit can change the compression of frame 0, even when its pixels
      // are identical. The stand-alone cover should remain reproducible.
      if (n === 0 && onCover) onCover(canvas.toBuffer("image/jpeg", 95));
      const buf = canvas.data();
      // Optional synchronous read of the exact pre-encode frame for parity tests.
      // The buffer belongs to this canvas and is reused on the next draw.
      observeFrame?.(abs, buf);
      // Do not reuse the canvas until the pipe has consumed this frame.
      // One completion callback per write avoids retaining a promise for
      // every past frame until the encoder closes.
      await new Promise((resolve, reject) => {
        encoder.stdin.write(buf, (error) => {
          if (error)
            reject(
              Error(encoder.stderrText() || "Encoder stopped", {
                cause: error,
              }),
            );
          else resolve();
        });
      });
      n++;
      progress?.(n / duration);
      if (n === shots[part].end) {
        encoder.stdin.end();
        await checkEncoding(encoder, encoded, signal);
        encoder = null;
        part++;
      }
    }
    if (n !== duration || part !== shots.length)
      throw Error("Source ended before the cut finished.");
    const decodeStatus = await decoded;
    signal?.throwIfAborted();
    if (decodeStatus.spawnError?.code === "ENOENT")
      throw Error("Install FFmpeg 7+ with ffprobe on PATH.");
    if (decodeStatus.code !== 0)
      throw Error(decoder.stderrText() || "FFmpeg decode failed.");
    if (scratch) {
      encoder = spawnFfmpeg(
        joinShotArgs(scratch, shots, tmp, sourcePath, source, spans),
        ["ignore", "ignore", "pipe"],
        signal,
      );
      encoded = closed(encoder);
      await checkEncoding(encoder, encoded, signal);
    }
    renameSync(tmp, dest);
  } catch (error) {
    if (signal?.aborted) signal.throwIfAborted();
    throw error;
  } finally {
    stop(decoder);
    if (encoder) stop(encoder);
    await Promise.allSettled([decoded, encoded]);
    if (scratch) rmSync(scratch, { recursive: true, force: true });
    if (existsSync(tmp)) unlinkSync(tmp);
  }
}

// A keyframe alone does not reset x264's lookahead and rate control. Bound
// each encoder to one library shot, using the immutable source recipe (at most
// 20 scenes) so a caption edit cannot move an encoding boundary. Recordings
// without a recipe keep their continuous encode.
function exportShots(episode, channel, duration) {
  const scenes = episode.source?.assembly?.scenes;
  if (!scenes?.length) return [{ start: 0, end: duration }];
  let end = 0;
  const cuts = scenes.map((shot) => {
    const start = end;
    end += shot.duration;
    return { start, end };
  });
  return cutCues({ ...episode, cues: cuts }, channel);
}

async function checkEncoding(child, done, signal) {
  const status = await done;
  signal?.throwIfAborted();
  if (status.spawnError?.code === "ENOENT")
    throw Error("Install FFmpeg 7+ with ffprobe on PATH.");
  if (status.code !== 0)
    throw Error(child.stderrText() || "FFmpeg encode failed.");
}

function overlayKey(episode, channel, frame) {
  const output = episode.outputs[channel];
  const relative = outputFrame(episode, channel, frame);
  const inCut = relative >= 0;
  const titleOn =
    inCut &&
    output.title &&
    output.titleFrames > 0 &&
    relative >= 0 &&
    relative < output.titleFrames;
  const cue =
    inCut && output.captions
      ? episode.cues.find((c) => frame >= c.start && frame < c.end)
      : null;
  const word =
    output.presentation === "words" ? "|w" + activeWord(cue, frame) : "";
  return (
    word +
    (titleOn ? (output.keys?.length ? "t" + relative : "t") : "") +
    "|" +
    (cue?.text || "") +
    (cue && animatedScene(output.presentation) ? "|" + frame : "")
  );
}

function frameIndex(frame, frames) {
  if (!Number.isSafeInteger(frame) || frame < 0 || frame >= frames)
    throw Error("Frame outside source.");
  return frame;
}

function inputPath(path) {
  if (typeof path !== "string" || !path) throw Error("Invalid source path.");
  return resolve(path);
}

async function probe(path, signal) {
  const input = inputPath(path);
  let stdout;
  try {
    ({ stdout } = await execFileAsync(
      "ffprobe",
      [
        "-v",
        "error",
        "-protocol_whitelist",
        "file",
        "-show_streams",
        "-show_format",
        "-of",
        "json",
        input,
      ],
      { timeout: 30000, maxBuffer: 2_000_000, signal },
    ));
  } catch (error) {
    if (error.code === "ENOENT")
      throw Error("Install FFmpeg 7+ with ffprobe on PATH.");
    if (signal?.aborted || error.name === "AbortError") throw error;
    throw Error(error.stderr?.trim() || "Could not probe source.");
  }
  const info = JSON.parse(stdout);
  const video = info.streams?.find((s) => s.codec_type === "video");
  if (!video?.width || !video?.height) throw Error("Missing video stream.");
  const frames = frameCount(video, info.format || {});
  if (!(frames > 0) || frames > MAX_FRAMES)
    throw Error("Source frame count is invalid.");
  const startTime = Number(video.start_time || 0);
  const audio = info.streams.find((s) => s.codec_type === "audio");
  return {
    width: video.width,
    height: video.height,
    frames,
    hasAudio: Boolean(audio),
    fullScore:
      audio?.codec_name === "aac" &&
      audio.profile === "LC" &&
      audio.channels === 2 &&
      Number(audio.sample_rate) === 48000 &&
      Number(audio.start_time) === 0 &&
      audio.time_base === "1/48000" &&
      Number(audio.duration_ts) === frames * (48000 / FPS),
    cfr:
      video.avg_frame_rate === "30/1" &&
      video.r_frame_rate === "30/1" &&
      Number.isFinite(startTime) &&
      Math.abs(startTime) < 0.001,
  };
}

function frameCount(stream, format) {
  const listed = Number(stream.nb_frames);
  if (Number.isSafeInteger(listed) && listed > 0) return listed;
  const rate = String(stream.avg_frame_rate || stream.r_frame_rate || "30/1");
  const [num, den] = rate.split("/").map(Number);
  const fps = den ? num / den : FPS;
  const duration = Number(stream.duration || format.duration);
  const frames = Math.round(duration * (fps || FPS));
  return Number.isSafeInteger(frames) ? frames : 0;
}

function decodeArgs(path, start, count, seek) {
  const args = ["-protocol_whitelist", "file,pipe"];
  const convert = ",scale=flags=bilinear+accurate_rnd+full_chroma_int";
  if (seek) args.push("-ss", (start / FPS).toFixed(9), "-accurate_seek");
  args.push(
    "-i",
    inputPath(path),
    "-an",
    "-vf",
    seek
      ? "setpts=PTS-STARTPTS,fps=" + FPS + convert
      : "trim=start_frame=" +
          start +
          ":end_frame=" +
          (start + count) +
          ",setpts=PTS-STARTPTS,fps=" +
          FPS +
          convert,
    "-frames:v",
    String(count),
    "-f",
    "rawvideo",
    "-pix_fmt",
    "rgba",
    "pipe:1",
  );
  return args;
}

async function useSeek(path, start, source, signal) {
  if (!(start > 0) || !source.cfr) return false;
  try {
    const { stderr } = await execFileAsync(
      "ffmpeg",
      [
        "-nostdin",
        "-hide_banner",
        "-v",
        "info",
        "-copyts",
        "-ss",
        (start / FPS).toFixed(9),
        "-accurate_seek",
        "-protocol_whitelist",
        "file",
        "-i",
        inputPath(path),
        "-an",
        "-frames:v",
        "1",
        "-vf",
        "showinfo",
        "-f",
        "null",
        "-",
      ],
      { timeout: 30000, maxBuffer: 2_000_000, signal, encoding: "utf8" },
    );
    const match = /pts_time:\s*([0-9.]+)/.exec(stderr || "");
    return Boolean(match) && Math.abs(Number(match[1]) - start / FPS) <= 0.001;
  } catch (error) {
    if (error.code === "ENOENT")
      throw Error("Install FFmpeg 7+ with ffprobe on PATH.");
    if (signal?.aborted || error.name === "AbortError") throw error;
    return false;
  }
}

function audioFilter(spans) {
  const trim = ({ start, end }) =>
    "atrim=start=" +
    (start / FPS).toFixed(9) +
    ":end=" +
    (end / FPS).toFixed(9) +
    ",asetpts=PTS-STARTPTS";
  const source = "[1:a:0]aresample=async=1:first_pts=0,";
  if (spans.length === 1) return source + trim(spans[0]) + "[a]";
  const labels = (prefix) =>
    spans.map((_, i) => "[" + prefix + i + "]").join("");
  return (
    source +
    "asplit=" +
    spans.length +
    labels("in") +
    ";" +
    spans
      .map((span, i) => "[in" + i + "]" + trim(span) + "[out" + i + "]")
      .join(";") +
    ";" +
    labels("out") +
    "concat=n=" +
    spans.length +
    ":v=0:a=1[a]"
  );
}

function encodeArgs(sourcePath, tmp, size, spans, duration, hasAudio, short) {
  const args = [
    "-y",
    "-f",
    "rawvideo",
    "-pix_fmt",
    "rgba",
    "-s",
    size.width + "x" + size.height,
    "-r",
    String(FPS),
    "-protocol_whitelist",
    "file,pipe",
    "-i",
    "pipe:0",
  ];
  mapAudio(args, sourcePath, spans, hasAudio);
  if (short) args.push("-bf", "0");
  args.push(
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "16",
    "-vf",
    "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p",
    "-colorspace",
    "bt709",
    "-color_range",
    "tv",
    "-pix_fmt",
    "yuv420p",
    "-frames:v",
    String(duration),
    "-movflags",
    "+faststart",
    tmp,
  );
  return args;
}

function mapAudio(args, sourcePath, spans, hasAudio) {
  if (hasAudio) {
    args.push(
      "-protocol_whitelist",
      "file",
      "-i",
      inputPath(sourcePath),
      "-filter_complex",
      audioFilter(spans),
      "-map",
      "0:v:0",
      "-map",
      "[a]",
      "-c:a",
      "aac",
      "-b:a",
      "192k",
    );
  } else args.push("-an");
}

// Only generated, relative filenames enter ffconcat. Explicit durations avoid
// accumulating MP4 millisecond rounding. Copy the closed video segments and
// keep the score continuous to avoid AAC padding at each shot.
function joinShotArgs(scratch, shots, tmp, sourcePath, source, spans) {
  const list = join(scratch, "shots.ffconcat");
  const rows = shots.map(
    ({ start, end }, i) =>
      "file " + i + ".mp4\nduration " + ((end - start) / FPS).toFixed(9) + "\n",
  );
  writeFileSync(list, "ffconcat version 1.0\n" + rows.join(""), { flag: "wx" });
  const args = [
    "-y",
    "-protocol_whitelist",
    "file",
    "-f",
    "concat",
    "-safe",
    "1",
    "-i",
    list,
  ];
  // A second lossy encode of a full studio mix can clip a transient.
  // Remux the original packets only for an exact, uncut master. Any
  // extraction or skip still goes through the sample-accurate trim.
  if (
    source.cfr &&
    source.fullScore &&
    spans.length === 1 &&
    spans[0].start === 0 &&
    spans[0].end === source.frames
  ) {
    args.push(
      "-protocol_whitelist",
      "file",
      "-i",
      inputPath(sourcePath),
      "-map",
      "0:v:0",
      "-map",
      "1:a:0",
      "-c:a",
      "copy",
    );
  } else mapAudio(args, sourcePath, spans, source.hasAudio);
  args.push("-c:v", "copy", "-movflags", "+faststart", tmp);
  return args;
}

async function decodeFrames(path, start, count, source, { signal }) {
  const seek = await useSeek(path, start, source, signal);
  const child = spawnFfmpeg(
    decodeArgs(path, start, count, seek),
    ["ignore", "pipe", "pipe"],
    signal,
  );
  const done = closed(child);
  const frameBytes = source.width * source.height * 4;
  try {
    const collected = [];
    for await (const rgba of frames(child.stdout, frameBytes, count, signal))
      collected.push(Buffer.from(rgba));
    const status = await done;
    signal?.throwIfAborted();
    if (status.spawnError?.code === "ENOENT")
      throw Error("Install FFmpeg 7+ with ffprobe on PATH.");
    if (status.code !== 0)
      throw Error(child.stderrText() || "FFmpeg decode failed.");
    if (collected.length !== count)
      throw Error("Could not decode the requested frame.");
    return collected[0];
  } finally {
    stop(child);
    await Promise.allSettled([done]);
  }
}

function canvasFromRgba(rgba, width, height) {
  const canvas = createCanvas(width, height);
  putRgba(canvas.getContext("2d"), rgba, width, height);
  return canvas;
}

function putRgba(ctx, rgba, width, height) {
  const pixels =
    rgba instanceof Uint8ClampedArray
      ? rgba
      : new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, rgba.byteLength);
  ctx.putImageData(new ImageData(pixels, width, height), 0, 0);
}

function spawnFfmpeg(args, stdio, signal) {
  const child = spawn(
    "ffmpeg",
    ["-nostdin", "-v", "error", "-hide_banner", ...args],
    {
      stdio,
      signal,
    },
  );
  let err = "";
  child.stderr?.setEncoding("utf8");
  child.stderr?.on("data", (chunk) => {
    err = (err + chunk).slice(-4000);
  });
  child.stderrText = () => err.trim();
  // AbortSignal makes spawn emit AbortError; keep the listener so it is not unhandled.
  child.on("error", () => {});
  return child;
}

function closed(child) {
  // events.once(close) rejects when spawn emits AbortError, which would skip waiting for exit.
  return new Promise((resolve) => {
    let spawnError;
    child.once("error", (error) => {
      spawnError = error;
    });
    child.once("close", (code, signal) =>
      resolve({ code, signal, spawnError }),
    );
  });
}

function stop(child) {
  child.stdin?.destroy();
  child.stdout?.destroy();
  if (child.exitCode === null && child.signalCode === null)
    child.kill("SIGKILL");
}

async function* frames(stream, frameBytes, count, signal) {
  const frame = Buffer.allocUnsafe(frameBytes);
  let filled = 0;
  let n = 0;
  for await (const chunk of stream) {
    signal?.throwIfAborted();
    let offset = 0;
    while (offset < chunk.length && n < count) {
      const take = Math.min(frameBytes - filled, chunk.length - offset);
      chunk.copy(frame, filled, offset, offset + take);
      filled += take;
      offset += take;
      if (filled === frameBytes) {
        yield Buffer.from(frame);
        filled = 0;
        n++;
      }
    }
    if (n >= count) break;
  }
}
