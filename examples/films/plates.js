// Render a square open matte, ready for both native 1080p crops. Scene modules
// receive absolute frame numbers so test shots don't require a preceding run.
import { createCanvas } from "@napi-rs/canvas";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [clip, directory, selection = "all", edge = "1920"] =
  process.argv.slice(2);
if (!["pulso", "eclipse", "cutroom", "lesson"].includes(clip) || !directory)
  throw Error(
    "Specify a film (pulso, eclipse, cutroom, lesson) and an output directory.",
  );
const size = Number(edge);
const { draw, frameCount = 240, inputs } = await import("./" + clip + ".js");
const canvas = createCanvas(size, size),
  c = canvas.getContext("2d");
mkdirSync(directory, { recursive: true });
const full = selection === "all";
const frames = full
  ? Array.from({ length: frameCount }, (_, i) => i)
  : selection.split(",").map(Number);
if (frames.some((f) => !Number.isInteger(f) || f < 0 || f >= frameCount))
  throw Error("Invalid source frame.");
const images = inputs?.(frames, size, directory);
const temp = join(directory, clip + ".part.mp4");
const encoder =
  full &&
  spawn(
    "ffmpeg",
    [
      "-nostdin",
      "-v",
      "error",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgba",
      "-s",
      size + "x" + size,
      "-framerate",
      "30",
      "-i",
      "-",
      "-an",
      "-c:v",
      "libx264",
      "-preset",
      "medium",
      "-crf",
      clip === "pulso" ? "20" : clip === "eclipse" ? "15" : "16",
      "-g",
      "30",
      "-vf",
      "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p",
      "-colorspace",
      "bt709",
      "-color_trc",
      "bt709",
      "-color_primaries",
      "bt709",
      "-threads",
      "4",
      "-movflags",
      "+faststart",
      "-y",
      temp,
    ],
    { stdio: ["pipe", "ignore", "inherit"] },
  );
const done = encoder && once(encoder, "close");
try {
  for (const f of frames) {
    c.save();
    c.scale(size / 1920, size / 1920);
    await draw(
      c,
      f,
      directory,
      images ? (await images.next()).value : undefined,
    );
    c.restore();
    if (encoder) {
      // Frame memory belongs to the canvas. Wait until the pipe has consumed it.
      await new Promise((resolve, reject) =>
        encoder.stdin.write(canvas.data(), (e) => (e ? reject(e) : resolve())),
      );
      if (f % 30 === 0) console.log(clip, "frame", f);
    } else
      writeFileSync(
        join(directory, String(f).padStart(3, "0") + ".png"),
        canvas.toBuffer("image/png"),
      );
  }
} finally {
  await images?.return();
  if (encoder) {
    encoder.stdin.end();
    if ((await done)[0] !== 0) throw Error("FFmpeg failed.");
  }
}
if (encoder) renameSync(temp, join(directory, clip + ".mp4"));
