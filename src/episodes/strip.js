import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { lstatSync, renameSync, rmSync } from "node:fs";
import { episodeDir, readEpisode } from "./store.js";

const run = promisify(execFile);
const running = new Map();

export async function filmstrip(id) {
  const dir = episodeDir(id);
  const target = join(dir, "strip.jpg");
  const existing = lstatSync(target, { throwIfNoEntry: false });
  if (existing) {
    if (!existing.isFile() || existing.nlink !== 1)
      throw Error("Invalid strip image.");
    return target;
  }
  if (running.has(id)) return running.get(id);
  const { source } = readEpisode(id);
  const temp = join(dir, ".film-" + randomUUID() + ".jpg");
  async function generate() {
    try {
      // Reduce to sixteen small frames before tiling. Pad very short clips.
      const filter =
        "fps=480/" +
        source.frames +
        ":start_time=0:round=up," +
        "scale=80:44:force_original_aspect_ratio=increase,crop=80:44,setsar=1," +
        "tpad=stop_mode=clone:stop=16,tile=16x1";
      await run(
        "ffmpeg",
        [
          "-nostdin",
          "-v",
          "error",
          "-protocol_whitelist",
          "file",
          "-i",
          join(dir, "source.mp4"),
          "-an",
          "-vf",
          filter,
          "-frames:v",
          "1",
          "-q:v",
          "3",
          temp,
        ],
        { timeout: 120_000 },
      );
      renameSync(temp, target);
      return target;
    } catch {
      return join(dir, "poster.jpg");
    } finally {
      running.delete(id);
      rmSync(temp, { force: true });
    }
  }
  const task = generate();
  running.set(id, task);
  return task;
}
