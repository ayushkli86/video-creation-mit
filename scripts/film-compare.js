// Check the actual decoded movies independently of the in-editor revision
// review. The output shows A on the left and B on the right, changed frames only.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { compare } from "../src/compare.js";
import { films } from "../studio/episodes/films.js";

const [folder = "exports/films", ...ids] = process.argv.slice(2);
const root = resolve(folder);
const destination = join(root, "comparisons");
const selected = ids.length ? ids : Object.keys(films);
for (const id of selected)
  assert.ok(Object.hasOwn(films, id), "Unknown film: " + id);

function audio(file) {
  return execFileSync("ffmpeg", [
    "-v",
    "error",
    "-nostdin",
    "-protocol_whitelist",
    "file",
    "-i",
    file,
    "-map",
    "0:a:0",
    "-c",
    "copy",
    "-f",
    "hash",
    "-",
  ])
    .toString()
    .trim();
}

const temp = mkdtempSync(join(tmpdir(), "vc-film-compare-"));
try {
  mkdirSync(destination, { recursive: true });
  for (const id of selected) {
    const opening = films[id].cues[0];
    for (const shape of ["9x16", "16x9"]) {
      const key = id + "-" + shape;
      const before = join(root, key + ".mp4");
      const after = join(root, id + "-b-" + shape + ".mp4");
      const sound = audio(before);
      assert.equal(sound, audio(after), key + " audio changed");
      const { dir, report } = compare(before, after, temp);
      const [width, height] = shape === "9x16" ? [1080, 1920] : [1920, 1080];
      assert.deepEqual(
        [report.width, report.height, report.fps, report.total],
        [width, height, "30/1", 240],
      );
      assert.deepEqual(
        report.ranges.map(({ start, end }) => [start, end]),
        [[opening.start, opening.end]],
        key + " changed outside the expected opening or dropped a frame",
      );
      copyFileSync(join(dir, "changes.mp4"), join(destination, key + ".mp4"));
      writeFileSync(
        join(destination, key + ".json"),
        JSON.stringify({ ...report, matchingAudio: sound }, null, 2) + "\n",
      );
      console.log(
        key,
        report.changed,
        "changed frames,",
        report.unchanged,
        "identical frames, identical audio",
      );
    }
  }
} finally {
  rmSync(temp, { recursive: true, force: true });
}
