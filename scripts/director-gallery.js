// Render the second opening from the saved private drafts. Compare every
// decoded frame and the entire audio stream before offering the A/B switch.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { skillNames } from "../studio/episodes/director-skills.js";
import { toSrt } from "../studio/episodes/captions.js";
import { lengths } from "../studio/episodes/scores.js";

const dir = resolve(process.argv[2] ?? "exports/director");
const resume = process.argv[3] === "--resume";
const root = mkdtempSync(join(tmpdir(), "vc-gallery-"));
process.env.VC_DATA = root;
const names = {
  match: ["Corte por forma", "Sigue la silueta entre materiales.", 1],
  product: ["Producto", "Un gesto explica el mecanismo.", 3],
  food: ["Comida y bebida", "Del sonido de la anilla a la lata.", 3],
  poster: ["Cartel musical", "La información entra a ritmo de vinilo.", 2],
  spaces: ["Arquitectura", "La luz conduce la mirada por el patio.", 0],
  explain: ["Divulgación", "De la pregunta a la explicación del eclipse.", 1],
  demo: ["Demo de software", "Un clic y su resultado en pantalla.", 1],
  type: [
    "Tipografía cinética",
    "El texto marca el pulso incluso en silencio.",
    1,
  ],
  data: [
    "Un dato",
    "La duración de la propia película se convierte en una cifra.",
    3,
  ],
};
const ffmpeg = (file, args) =>
  execFileSync("ffmpeg", ["-nostdin", "-v", "error", "-i", file, ...args], {
    encoding: "utf8",
  });
function read(file) {
  const audio = ffmpeg(file, [
    "-map",
    "0:a:0",
    "-c:a",
    "copy",
    "-f",
    "hash",
    "-",
  ]).trim();
  const frames = ffmpeg(file, ["-map", "0:v:0", "-f", "framehash", "-"])
    .split(/\r?\n/)
    .filter((line) => /^\d/.test(line));
  return { audio, frames };
}
function verify(a, b, end, total) {
  const before = read(a),
    after = read(b);
  assert.equal(before.audio, after.audio, "A/B soundtrack drift");
  assert.equal(before.frames.length, total);
  assert.equal(after.frames.length, total);
  const changes = before.frames
    .map((row, i) => (row === after.frames[i] ? null : i))
    .filter((n) => n != null);
  assert.ok(
    changes.length > 0 && changes.at(-1) < end,
    "Unexpected change beyond the opening in " + b,
  );
  return {
    frames: total,
    changedFrames: changes.length,
    identicalTail: total - end,
    identicalAudio: true,
  };
}
const samples = [];
try {
  const { home } = await import("../src/state.js");
  assert.equal(root, home);
  const { unpackProject } = await import("../src/workspace/portable.js");
  const { readEpisode } = await import("../src/episodes/store.js");
  const { encodeEpisode } = await import("../src/episodes/encode.js");
  for (const id of skillNames)
    for (const seconds of lengths) {
      const key = seconds === 8 ? id : id + "-" + seconds + "s";
      const base = join(dir, key);
      if (!existsSync(base + ".zip") || !existsSync(base + "-proof.json"))
        continue;
      const ep = await unpackProject(base + ".zip");
      const alt = readEpisode(ep.id, ep.revision - 1);
      const [opening, ...rest] = ep.cues;
      const proof = JSON.parse(readFileSync(base + "-proof.json", "utf8"));
      assert.deepEqual(rest, alt.cues.slice(1));
      assert.deepEqual(alt.outputs, ep.outputs);
      assert.equal(ep.source.frames, seconds * 30);
      assert.equal(proof.film, id);
      assert.equal(proof.opening.before, alt.cues[0].text);
      assert.equal(proof.opening.after, opening.text);
      const [name, idea, pick] = names[id];
      const sample = {
        id,
        key,
        seconds,
        name,
        idea,
        opening: opening.text,
        other: alt.cues[0].text,
        end: opening.end,
      };
      console.log("Comparing", key);
      for (const [shape, channel] of [
        ["9x16", "instagram"],
        ["16x9", "x"],
      ]) {
        const stem = base + "-" + shape;
        const a = stem + ".mp4",
          b = stem + "-b.mp4";
        if (!resume || !existsSync(b))
          await encodeEpisode(
            alt,
            channel,
            join(root, "episodes", ep.id, "source.mp4"),
            b,
          );
        const report = verify(a, b, opening.end, ep.source.frames);
        const cue = ep.cues[pick];
        if (!resume || !existsSync(stem + "-gallery.jpg"))
          ffmpeg(a, [
            "-ss",
            String(Math.floor((cue.start + cue.end) / 2) / 30),
            "-frames:v",
            "1",
            "-q:v",
            "2",
            "-y",
            stem + "-gallery.jpg",
          ]);
        console.log(
          shape,
          report.identicalTail,
          "identical frames after the cut",
        );
        sample[shape] = report;
      }
      if (!resume || !existsSync(base + "-b.srt"))
        writeFileSync(base + "-b.srt", toSrt(alt.cues, 0, ep.source.frames));
      samples.push(sample);
      rmSync(join(root, "episodes", ep.id), { recursive: true, force: true });
    }
  assert.ok(samples.length, "Run the Director proofs first.");
  const template = readFileSync(
    new URL("./director-gallery.html", import.meta.url),
    "utf8",
  );
  writeFileSync(
    join(dir, "comparison.json"),
    JSON.stringify(samples, null, 2) + "\n",
  );
  writeFileSync(
    join(dir, "index.html"),
    template.replace(/\/\*SAMPLES\*\/\s*\[\]/, () =>
      JSON.stringify(samples).replaceAll("<", "\\u003c"),
    ),
  );
  console.log("Gallery", join(dir, "index.html"));
} finally {
  rmSync(root, { recursive: true, force: true });
}
