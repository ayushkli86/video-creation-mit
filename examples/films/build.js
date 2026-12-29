// Optional offline production tools. The finished films are bundled with the
// editor. Rebuilding the CG sources can take hours on a laptop.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { films } from "../../studio/episodes/films.js";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dir = fileURLToPath(new URL("./", import.meta.url));
const mac = "/Applications/Blender.app/Contents/MacOS/Blender";
const blender = process.env.BLENDER || (existsSync(mac) ? mac : "blender");
const run = (bin, args) =>
  execFileSync(bin, args, { cwd: root, stdio: "inherit" });
const node = (script, ...args) =>
  run(process.execPath, [join(dir, script), ...args]);
const samples = { modo: 20, citrica: 18, patio: 22, dial: 18, orange: 18 };
const shoot = (id, scratch) =>
  run(blender, [
    "-b",
    "--factory-startup",
    "--python-exit-code",
    "1",
    "-P",
    join(dir, "shoot.py"),
    "--",
    id,
    scratch,
    "all",
    "1920",
    String(samples[id]),
  ]);

function essay(scratch) {
  for (const id of Object.keys(films))
    if (!existsSync(join(root, "examples", id + ".mp4")))
      throw Error("Build " + id + " before rendering the essay.");
  shoot("dial", scratch);
  shoot("orange", scratch);
  node("plates.js", "lesson", scratch);
  const target = join(scratch, "lesson-master.mp4");
  run("ffmpeg", [
    "-nostdin",
    "-v",
    "error",
    "-i",
    join(scratch, "lesson.mp4"),
    "-i",
    join(scratch, "lesson.wav"),
    "-map",
    "0:v:0",
    "-map",
    "1:a:0",
    "-c:v",
    "copy",
    "-c:a",
    "aac",
    "-b:a",
    "224k",
    "-movflags",
    "+faststart",
    "-n",
    target,
  ]);
  run(process.execPath, [
    "scripts/film-proof.js",
    resolve(process.env.VC_FILM_OUTPUT ?? "exports/films"),
    "--lesson",
    target,
  ]);
}
const ids =
  process.argv.length > 2 ? process.argv.slice(2) : Object.keys(films);
for (const id of ids)
  if (!Object.hasOwn(films, id) && id !== "lesson")
    throw Error("Choose " + Object.keys(films).join(", ") + " or lesson.");
for (const id of ids) {
  const scratch = mkdtempSync(join(tmpdir(), "vc-" + id + "-"));
  try {
    node("score.js", id, scratch);
    if (id === "lesson") {
      essay(scratch);
      continue;
    }
    if (id === "cutroom") node("capture.js", scratch);
    if (Object.hasOwn(samples, id)) shoot(id, scratch);
    else node("plates.js", id, scratch);
    node("mux.js", id, scratch);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
