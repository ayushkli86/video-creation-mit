import { createCanvas, loadImage, GlobalFonts } from "@napi-rs/canvas";
import { root, home, imagePath } from "./state.js";
import { draw, W, H, FPS } from "../studio/core.js";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import { requireMediaSpace } from "./workspace/capacity.js";
GlobalFonts.registerFromPath(
  join(
    root,
    "node_modules/@fontsource/space-grotesk/files/space-grotesk-latin-700-normal.woff2",
  ),
  "Studio",
);
export async function paint(p, f, canvas = createCanvas(W, H)) {
  if (f < 0 || f >= p.frames) throw Error("Frame outside timeline.");
  const images = Object.create(null);
  for (const l of p.layers)
    if (l.kind === "video" && l.visible && f >= l.start && f < l.end)
      images[l.id] = await loadImage(imagePath(l, f));
  draw(canvas.getContext("2d"), p, f, images);
  return canvas;
}
export async function render(p) {
  await requireMediaSpace(home);
  const canvas = createCanvas(W, H),
    dir = join(home, "exports");
  mkdirSync(dir, { recursive: true });
  const name = "edit-" + p.revision + "-" + randomUUID().slice(0, 8) + ".mp4";
  const child = spawn(
    "ffmpeg",
    [
      "-v",
      "error",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgba",
      "-s",
      W + "x" + H,
      "-r",
      String(FPS),
      "-i",
      "-",
      "-an",
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "16",
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
      join(dir, name),
    ],
    { stdio: ["pipe", "ignore", "inherit"] },
  );
  const finished = once(child, "close");
  finished.catch(() => {});
  child.stdin.on("error", () => {});
  try {
    for (let f = 0; f < p.frames; f++) {
      await paint(p, f, canvas);
      const buf = Buffer.from(canvas.data());
      if (!child.stdin.write(buf))
        await Promise.race([
          once(child.stdin, "drain"),
          finished.then(() => {
            throw Error("Encoder stopped");
          }),
        ]);
    }
    child.stdin.end();
    if ((await finished)[0] !== 0) throw Error("FFmpeg export failed.");
    await requireMediaSpace(home);
    return name;
  } catch (error) {
    rmSync(join(dir, name), { force: true });
    throw error;
  } finally {
    if (child.exitCode === null) child.kill();
  }
}
