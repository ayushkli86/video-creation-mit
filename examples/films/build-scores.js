// Rebuild each separately mastered arrangement locally.
import { execFileSync } from "node:child_process";
import { mkdtempSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { directorTracks } from "../../studio/episodes/scores.js";
const tmp = mkdtempSync(join("examples", ".scores-"));
try {
  for (const [id, { file, seconds }] of Object.entries(directorTracks)) {
    execFileSync(process.execPath, ["examples/films/score.js", id, tmp], {
      stdio: "inherit",
    });
    const output = join(tmp, file);
    execFileSync("ffmpeg", [
      "-v",
      "error",
      "-nostdin",
      "-i",
      join(tmp, id + ".wav"),
      "-af",
      "alimiter=limit=0.65:attack=4:release=90:level=false:latency=true",
      "-c:a",
      "aac",
      "-aac_coder",
      "fast",
      "-b:a",
      "224k",
      "-movflags",
      "+faststart",
      output,
    ]);
    const [track] = JSON.parse(
      execFileSync("ffprobe", [
        "-v",
        "error",
        "-show_streams",
        "-of",
        "json",
        output,
      ]),
    ).streams;
    if (
      track.codec_name !== "aac" ||
      track.channels !== 2 ||
      Number(track.duration) !== seconds ||
      track.sample_rate !== "48000"
    )
      throw Error("Unexpected soundtrack duration or format for " + id);
    renameSync(output, join("examples", file));
  }
} finally {
  rmSync(tmp, { force: true, recursive: true });
}
