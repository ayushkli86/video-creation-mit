import { execFileSync } from "node:child_process";
import { films } from "../../studio/episodes/films.js";

// A single request for all four independent shots. The thumbnail comes from
// the middle of its source interval, never the beginning of the whole clip.
export function filmStrip(clip, source, file) {
  const { cues } = films[clip];
  const selection = cues
    .map(({ start, end }) => "eq(n," + Math.floor((start + end) / 2) + ")")
    .join("+");
  execFileSync("ffmpeg", [
    "-nostdin",
    "-v",
    "error",
    "-i",
    source,
    "-frames:v",
    "1",
    "-vf",
    "select='" +
      selection +
      "',scale=320:320:flags=lanczos,tile=" +
      cues.length +
      "x1",
    "-q:v",
    "2",
    "-y",
    file,
  ]);
}
