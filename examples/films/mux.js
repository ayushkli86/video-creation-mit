// Join a finished CG plate to its mastered score, preserving the original
// 30 fps presentation timestamps. Make a separate text-free library still.
import { execFileSync } from "node:child_process";
import { renameSync, mkdtempSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { filmStrip } from "./thumbs.js";
import { films } from "../../studio/episodes/films.js";

const [clip, plateDir, scoreDir = plateDir] = process.argv.slice(2);
if (!Object.hasOwn(films, clip) || !plateDir)
  throw Error("Provide a film ID and source directory.");
const root = fileURLToPath(new URL("../", import.meta.url));
const dir = mkdtempSync(join(root, clip + ".mp4.build-"));
const mp4 = join(dir, clip + ".mp4"),
  poster = join(dir, clip + ".jpg");
try {
  execFileSync("ffmpeg", [
    "-v",
    "error",
    "-nostdin",
    "-i",
    join(plateDir, clip + ".mp4"),
    "-i",
    join(scoreDir, clip + ".wav"),
    "-map",
    "0:v:0",
    "-map",
    "1:a:0",
    "-map_metadata",
    "-1",
    "-c:v",
    "copy",
    "-c:a",
    "aac",
    "-b:a",
    "224k",
    "-movflags",
    "+faststart",
    "-n",
    mp4,
  ]);
  const { streams } = JSON.parse(
    execFileSync("ffprobe", [
      "-v",
      "error",
      "-show_streams",
      "-of",
      "json",
      mp4,
    ]),
  );
  const [video, audio] = streams;
  if (
    video.codec_name !== "h264" ||
    video.width !== 1920 ||
    video.height !== 1920 ||
    video.avg_frame_rate !== "30/1" ||
    Number(video.nb_frames) !== 240 ||
    audio.codec_name !== "aac" ||
    audio.channels !== 2 ||
    Number(audio.sample_rate) !== 48000 ||
    Math.abs(Number(audio.duration) - 8) > 0.002
  )
    throw Error(
      "The plate must have 240 square full-resolution frames and 8 seconds of stereo audio.",
    );
  execFileSync("ffmpeg", [
    "-v",
    "error",
    "-nostdin",
    "-ss",
    (films[clip].cover / 30).toFixed(7),
    "-i",
    mp4,
    "-frames:v",
    "1",
    "-vf",
    "scale=900:900:flags=lanczos",
    "-q:v",
    "2",
    "-n",
    poster,
  ]);
  const strip = join(dir, clip + "-shots.jpg");
  filmStrip(clip, mp4, strip);
  renameSync(strip, join(root, clip + "-shots.jpg"));
  renameSync(poster, join(root, clip + ".jpg"));
  renameSync(mp4, join(root, clip + ".mp4"));
} finally {
  rmSync(dir, { recursive: true, force: true });
}
