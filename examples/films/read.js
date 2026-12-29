// Read exactly the frames used by an editorial cut. Each request is a pair
// [film ID, source frame] or null for a generated shot. One decoder is held
// for a run of consecutive frames and the canvas is reused on the next read.
import { createCanvas, ImageData } from "@napi-rs/canvas";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { films } from "../../studio/episodes/films.js";

export async function* readShots(requests, size, dir) {
  const edge = Math.min(size, 1920);
  const canvas = createCanvas(edge, edge);
  const c = canvas.getContext("2d");
  const frame = new Uint8ClampedArray(edge * edge * 4);
  const image = new ImageData(frame, edge, edge);
  for (let i = 0; i < requests.length;) {
    if (requests[i] == null) {
      i++;
      yield null;
      continue;
    }
    const [film, start] = requests[i];
    let count = 1;
    while (
      requests[i + count]?.[0] === film &&
      requests[i + count][1] === start + count
    )
      count++;
    const insert = ["dial", "orange"].includes(film);
    if (
      (!insert && !Object.hasOwn(films, film)) ||
      start < 0 ||
      start + count > (insert ? 30 : 240)
    )
      throw Error("Unknown shot for " + film + " at " + start + ".");
    const file = insert
      ? join(dir, film + ".mp4")
      : fileURLToPath(new URL("../" + film + ".mp4", import.meta.url));
    const decoder = spawn(
      "ffmpeg",
      [
        "-nostdin",
        "-v",
        "error",
        "-threads",
        "3",
        "-ss",
        (start / 30).toFixed(7),
        "-i",
        file,
        "-map",
        "0:v:0",
        "-frames:v",
        String(count),
        "-vf",
        "scale=" + edge + ":" + edge + ":flags=lanczos",
        "-pix_fmt",
        "rgba",
        "-f",
        "rawvideo",
        "pipe:1",
      ],
      { stdio: ["ignore", "pipe", "inherit"] },
    );
    const done = once(decoder, "close");
    try {
      let filled = 0,
        n = 0;
      for await (const bytes of decoder.stdout) {
        for (let off = 0; off < bytes.length;) {
          const len = Math.min(frame.length - filled, bytes.length - off);
          frame.set(bytes.subarray(off, off + len), filled);
          filled += len;
          off += len;
          if (filled === frame.length) {
            c.putImageData(image, 0, 0);
            yield canvas;
            n++;
            filled = 0;
          }
        }
      }
      if ((await done)[0] !== 0 || n !== count)
        throw Error("Incomplete shot for " + film + ".");
      i += count;
    } finally {
      if (decoder.exitCode == null) decoder.kill();
      await Promise.allSettled([done]);
    }
  }
}
