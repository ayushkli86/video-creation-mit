import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  copyFileSync,
  existsSync,
  lstatSync,
  readFileSync,
  realpathSync,
  statSync,
} from "node:fs";
import { join, resolve } from "node:path";

const execFileAsync = promisify(execFile);
const FPS = 30;
const MAX_SECONDS = 600;
const MAX_FRAMES = 18000;
const MAX_EDGE = 1920;
const MAX_INPUT_EDGE = 8192;
const MAX_PEAKS = 2048;
const VF =
  "setpts=PTS-STARTPTS,scale=iw*sar:ih,setsar=1,scale='min(iw,1920)':'min(ih,1920)':force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1,fps=30,format=yuv420p";

async function run(
  cmd,
  args,
  { timeout, maxBuffer = 8 << 20, encoding = "utf8" } = {},
) {
  try {
    return await execFileAsync(cmd, args, {
      timeout,
      maxBuffer,
      encoding,
      windowsHide: true,
    });
  } catch (err) {
    if (err.code === "ENOENT")
      throw Error("Install FFmpeg 7+ with ffprobe on PATH.");
    if (err.killed) throw Error(cmd + " timed out.");
    const detail = err.stderr && String(err.stderr).trim();
    throw Error(detail || err.message || cmd + " failed");
  }
}

function probeArgs(path, extra = []) {
  return [
    "-v",
    "error",
    "-protocol_whitelist",
    "file",
    ...extra,
    "-show_format",
    "-show_streams",
    "-of",
    "json",
    path,
  ];
}

async function probe(path, extra, timeout) {
  const { stdout } = await run("ffprobe", probeArgs(path, extra), { timeout });
  return JSON.parse(stdout);
}

function brandOf(format) {
  return String(format?.tags?.major_brand || "")
    .trim()
    .toLowerCase();
}

function isMp4OrMov(format) {
  const name = String(format?.format_name || "");
  if (!name.split(",").some((part) => part === "mov" || part === "mp4"))
    return false;
  const brand = brandOf(format);
  if (!brand) return true;
  if (/^(3g|mj2|mjp2)/.test(brand)) return false;
  return true;
}

function durationOf(video, format) {
  const videoDuration = Number(video.duration);
  if (Number.isFinite(videoDuration) && videoDuration > 0) return videoDuration;
  const formatDuration = Number(format.duration);
  if (Number.isFinite(formatDuration) && formatDuration > 0)
    return formatDuration;
  return NaN;
}

function startSeconds(value) {
  const time = Number(value);
  return Number.isFinite(time) ? time : 0;
}

function filterSeconds(value) {
  return (Math.round(value * 1e6) / 1e6).toFixed(6);
}

function sampleAspect(video) {
  const match = /^(\d+):(\d+)$/.exec(String(video.sample_aspect_ratio || ""));
  if (!match) return 1;
  const num = Number(match[1]);
  const den = Number(match[2]);
  return num > 0 && den > 0 ? num / den : 1;
}

function audioFilter(video, format, duration) {
  const parts = [];
  const lead =
    startSeconds(video.start_time) - startSeconds(format?.start_time);
  if (lead > 0)
    parts.push("atrim=start=" + filterSeconds(lead), "asetpts=PTS-STARTPTS");
  parts.push(
    "aresample=async=1:first_pts=0",
    "apad=whole_dur=" + filterSeconds(duration),
    "atrim=end=" + filterSeconds(duration),
    "asetpts=PTS-STARTPTS",
  );
  return parts.join(",");
}

function firstVideo(streams) {
  return streams.find(
    (stream) =>
      stream.codec_type === "video" && !stream.disposition?.attached_pic,
  );
}

function firstAudio(streams) {
  return streams.find((stream) => stream.codec_type === "audio");
}

function peaksFromPcm(buf, frames) {
  const n = Math.min(MAX_PEAKS, Math.max(1, frames));
  const peaks = Array.from({ length: n }, () => 0);
  const samples = Math.floor(buf.length / 4);
  if (!samples) return peaks;
  for (let i = 0; i < samples; i++) {
    const value = Math.min(1, Math.abs(buf.readFloatLE(i * 4)));
    const bucket = Math.min(n - 1, Math.floor((i * n) / samples));
    if (value > peaks[bucket]) peaks[bucket] = value;
  }
  return peaks.map((peak) => Math.round(peak * 1e4) / 1e4);
}

function assertStaging(dir) {
  if (typeof dir !== "string" || !dir)
    throw Error("Staging directory is required.");
  const path = resolve(dir);
  if (!existsSync(path) || !statSync(path).isDirectory())
    throw Error("Staging directory must exist.");
  return path;
}

function assertInput(input) {
  if (typeof input !== "string" || !input)
    throw Error("Input path is required.");
  let path;
  try {
    path = realpathSync(input);
  } catch {
    throw Error("Input file is missing.");
  }
  if (!lstatSync(path).isFile()) throw Error("Input must be a local file.");
  if (statSync(path).size < 1) throw Error("Input file is missing.");
  return path;
}

// Expose capture characteristics only. Camera, location, tags and paths stay private.
export async function describeRecording(input) {
  const path = assertInput(input);
  const { streams = [], format } = await probe(path, ["-f", "mov"], 20000);
  const video = firstVideo(streams),
    audio = firstAudio(streams);
  if (!video || !isMp4OrMov(format))
    throw Error("Unable to read the original video track.");
  const angle = Number(
    video.side_data_list?.find((row) => row.rotation != null)?.rotation ??
      video.tags?.rotate ??
      0,
  );
  const rotation = Number.isFinite(angle) ? ((angle % 360) + 360) % 360 : 0;
  let width = Math.round(video.width * sampleAspect(video)),
    height = video.height;
  if (rotation === 90 || rotation === 270) [width, height] = [height, width];
  const [num, den] = String(video.avg_frame_rate ?? "")
    .split("/")
    .map(Number);
  const rate = num > 0 && den > 0 ? Number((num / den).toFixed(3)) : null;
  const seconds = durationOf(video, format);
  return {
    width: video.width,
    height: video.height,
    rotation,
    displayWidth: width,
    displayHeight: height,
    orientation:
      width === height ? "square" : width > height ? "landscape" : "portrait",
    duration: Number.isFinite(seconds) ? Number(seconds.toFixed(5)) : null,
    averageFps: rate,
    codec: video.codec_name ?? null,
    audio: audio
      ? {
          codec: audio.codec_name ?? null,
          sampleRate: Number(audio.sample_rate) || null,
          channels: audio.channels ?? null,
        }
      : null,
    bytes: statSync(path).size,
  };
}

// A provider may return audio even when a silent take was requested.
// Strip it before hashing so recovery and project transfer stay silent too.
export async function keepVideoOnly(input, output) {
  await run(
    "ffmpeg",
    [
      "-v",
      "error",
      "-nostdin",
      "-xerror",
      "-protocol_whitelist",
      "file",
      "-f",
      "mov",
      "-i",
      assertInput(input),
      "-map",
      "0:V:0",
      "-c:v",
      "copy",
      "-an",
      "-map_metadata",
      "-1",
      "-map_chapters",
      "-1",
      "-n",
      output,
    ],
    { timeout: 60000 },
  );
}

export async function prepareMedia(
  input,
  dir,
  { preserveMaster = false } = {},
) {
  const sourcePath = assertInput(input);
  const staging = assertStaging(dir);
  const probed = await probe(sourcePath, [], 20000);
  if (!isMp4OrMov(probed.format)) throw Error("MP4/MOV only.");
  const video = firstVideo(probed.streams || []);
  if (!video) throw Error("Missing video stream.");
  const width = Number(video.width);
  const height = Number(video.height);
  if (!(width > 0 && height > 0)) throw Error("Invalid video dimensions.");
  const sar = sampleAspect(video);
  const displayW = width * sar;
  const displayH = height;
  if (!(Math.min(width, height, displayW, displayH) >= 2))
    throw Error("Invalid video dimensions.");
  if (Math.max(width, height, displayW, displayH) > MAX_INPUT_EDGE)
    throw Error("Video dimensions exceed 8192.");
  const duration = durationOf(video, probed.format);
  if (!Number.isFinite(duration) || duration <= 0)
    throw Error("Unknown video duration.");
  if (duration > MAX_SECONDS) throw Error("Video longer than 600 seconds.");
  const audio = firstAudio(probed.streams || []);
  const proxy = join(staging, "source.mp4");
  const poster = join(staging, "poster.jpg");
  const convert = [
    "-v",
    "error",
    "-nostdin",
    "-xerror",
    "-protocol_whitelist",
    "file",
    "-f",
    "mov",
    "-i",
    sourcePath,
    "-map",
    "0:" + video.index,
  ];
  if (audio) convert.push("-map", "0:" + audio.index);
  convert.push(
    "-vf",
    VF,
    // Unknown YUV matrices otherwise decode differently in Chrome and FFmpeg.
    // Retain a tagged source matrix and make the common SD/HD fallback explicit.
    "-colorspace",
    video.color_space && video.color_space !== "unknown"
      ? video.color_space
      : width > 720 || height > 576
        ? "bt709"
        : "smpte170m",
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "18",
    "-pix_fmt",
    "yuv420p",
    "-r",
    String(FPS),
    "-fps_mode",
    "cfr",
  );
  if (audio)
    convert.push(
      "-af",
      audioFilter(video, probed.format, duration),
      "-c:a",
      "aac",
      "-b:a",
      "160k",
      "-ar",
      "48000",
    );
  else convert.push("-an");
  convert.push(
    "-t",
    filterSeconds(Math.min(MAX_SECONDS, duration)),
    "-movflags",
    "+faststart",
    "-y",
    proxy,
  );
  // Bundled films, assembled shots and audio-only remixes use a studio master.
  // Never infer trust from user-supplied names, extensions or media tags.
  if (
    preserveMaster &&
    probed.streams.length === (audio ? 2 : 1) &&
    video.index === 0 &&
    Math.max(width, height) <= MAX_EDGE &&
    width % 2 === 0 &&
    height % 2 === 0 &&
    sar === 1 &&
    video.codec_name === "h264" &&
    video.pix_fmt === "yuv420p" &&
    video.color_space &&
    video.color_space !== "unknown" &&
    Math.abs(duration * FPS - Number(video.nb_frames)) < 0.001 &&
    video.r_frame_rate === "30/1" &&
    video.avg_frame_rate === "30/1" &&
    startSeconds(video.start_time) === 0 &&
    (!audio ||
      (audio.index === 1 &&
        audio.codec_name === "aac" &&
        audio.channels === 2 &&
        Number(audio.sample_rate) === 48000 &&
        startSeconds(audio.start_time) === 0))
  )
    copyFileSync(sourcePath, proxy);
  else await run("ffmpeg", convert, { timeout: 900000 });
  await run(
    "ffmpeg",
    [
      "-v",
      "error",
      "-nostdin",
      "-i",
      proxy,
      "-frames:v",
      "1",
      "-q:v",
      "2",
      "-y",
      poster,
    ],
    { timeout: 30000 },
  );
  const jpeg = readFileSync(poster);
  if (jpeg.length < 4 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8)
    throw Error("Poster JPEG was not written.");
  const counted = await probe(proxy, ["-count_frames", "-f", "mov"], 180000);
  const outVideo = firstVideo(counted.streams || []);
  const outAudio = firstAudio(counted.streams || []);
  if (!outVideo) throw Error("Proxy is missing video.");
  const frames = Number(outVideo.nb_read_frames || outVideo.nb_frames);
  if (!Number.isInteger(frames) || frames < 1 || frames > MAX_FRAMES)
    throw Error("Invalid proxy frame count.");
  const outW = Number(outVideo.width);
  const outH = Number(outVideo.height);
  if (
    !(outW > 0 && outH > 0) ||
    outW % 2 ||
    outH % 2 ||
    Math.max(outW, outH) > MAX_EDGE
  )
    throw Error("Invalid proxy dimensions.");
  if (String(outVideo.avg_frame_rate) !== "30/1")
    throw Error("Proxy is not 30 fps.");
  if (
    outVideo.sample_aspect_ratio &&
    outVideo.sample_aspect_ratio !== "1:1" &&
    outVideo.sample_aspect_ratio !== "0:1"
  )
    throw Error("Proxy pixels are not square.");
  const hasAudio = Boolean(audio);
  if (hasAudio !== Boolean(outAudio))
    throw Error("Proxy audio does not match the source.");
  if (outAudio) {
    const videoSeconds = frames / FPS;
    const audioSeconds = Number(outAudio.duration);
    const outOffset =
      startSeconds(outAudio.start_time) - startSeconds(outVideo.start_time);
    if (
      !Number.isFinite(audioSeconds) ||
      Math.abs(audioSeconds - videoSeconds) > 1 / FPS + 0.02
    )
      throw Error("Proxy audio is out of sync.");
    if (Math.abs(outOffset) > 1 / FPS)
      throw Error("Proxy audio is out of sync.");
  }
  let peaks = [];
  if (outAudio) {
    const { stdout } = await run(
      "ffmpeg",
      [
        "-v",
        "error",
        "-nostdin",
        "-i",
        proxy,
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
      { timeout: 180000, maxBuffer: 32 << 20, encoding: "buffer" },
    );
    peaks = peaksFromPcm(stdout, frames);
    if (
      peaks.length > MAX_PEAKS ||
      peaks.some((peak) => !(peak >= 0 && peak <= 1))
    )
      throw Error("Invalid waveform peaks.");
  }
  return { width: outW, height: outH, frames, hasAudio, peaks };
}
