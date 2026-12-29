import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { films } from "../studio/episodes/films.js";
import { studyIds } from "../studio/episodes/studies.js";

for (const name of studyIds) {
  // Horizon and the full films have separately composed covers.
  if (name === "horizon" || Object.hasOwn(films, name)) continue;
  const path = fileURLToPath(new URL(name, import.meta.url));
  execFileSync("ffmpeg", [
    "-nostdin",
    "-v",
    "error",
    "-y",
    "-i",
    path + ".mp4",
    "-vf",
    "scale=720:-1,crop=720:480",
    "-frames:v",
    "1",
    "-q:v",
    "3",
    path + ".jpg",
  ]);
}
