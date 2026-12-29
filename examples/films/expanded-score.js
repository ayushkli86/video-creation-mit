// Re-perform the six library scores on a longer shot clock. Move the
// *events*, keeping pitch, drum transients, strums and reverb in real time.
import { instruments } from "./sound.js";
import { films } from "../../studio/episodes/films.js";

export function expandedScore(seed, film, seconds) {
  const synth = instruments(seed, seconds),
    scale = seconds / 8;
  const cues = films[film].cues;
  let next = 0;
  const grid = cues.map(({ start, end }, i) => {
    const from = next;
    next =
      i === cues.length - 1
        ? seconds * 30
        : from + Math.round((end - start) * scale);
    return { start, end, from, rate: (next - from) / (end - start) };
  });
  const at = (f) => {
    const cue = grid.find(({ end }) => f < end) ?? grid.at(-1);
    return cue.from + (f - cue.start) * cue.rate;
  };
  const play = { ...synth };
  for (const name of [
    "kick",
    "hat",
    "clap",
    "contact",
    "tap",
    "string",
    "analog",
    "key",
    "bass",
    "voice",
    "air",
    "sweep",
    "pad",
  ]) {
    play[name] = (from, ...args) => {
      if (name === "pad") args[1] = at(from + args[1]) - at(from);
      else if (name === "sweep") args[0] *= Math.sqrt(scale);
      else if (name === "air" && args[0] > 0.6) args[0] *= scale;
      else if (name === "voice" && args[0] > 1) args[0] *= scale;
      else if (name === "bass") args[1] *= Math.sqrt(scale);
      return synth[name](at(from), ...args);
    };
  }
  // Fill the slower bars without repeating a package opening, an eclipse
  // reveal or a pointer click that happens only once in the actual footage.
  if (["pulso", "modo", "cutroom", "citrica"].includes(film)) {
    for (let i = 0; i < 16; i++) {
      const beat = 15 * i;
      if ((film === "citrica" && beat < 45) || (film === "pulso" && i === 10))
        continue;
      if (i === 15 && film !== "pulso") break;
      play.hat(beat + 3.75, 0.078, 0.073, i % 2 ? 0.28 : -0.3);
      if (seconds === 15)
        play.hat(beat + 11.25, 0.091, 0.084, i % 2 ? -0.25 : 0.16);
      if (film === "pulso" && i > 1) play.kick(beat + 7.5, 0.51, 49);
      if (film === "modo" && i % 2 === 1)
        play.tap(beat + 11.25, 0.14, -0.27, 0.68);
      if (film === "citrica" && i % 2 === 1)
        play.hat(beat + 11.25, 0.103, 0.08, -0.32);
      if (film === "cutroom" && i > 2 && i % 2 === 1)
        play.key(
          beat + 11.25,
          [74, 71, 69, 76][i >> 2],
          0.54,
          0.06,
          0.36,
          0.19,
        );
    }
  } else if (film === "patio") {
    for (const [i, n] of [68, 66, 61, 64].entries()) {
      synth.string(grid[i].from + 31, n, 0.98, 0.131, i % 2 ? 0.29 : -0.24);
      synth.string(grid[i].from + 39, n - 12, 1.63, 0.19, i % 2 ? -0.2 : 0.3);
    }
  } else if (film === "eclipse") {
    for (const [i, n] of [62, 57, 58, 66].entries())
      synth.key(
        grid[i].from + 27,
        n + 12,
        1.91,
        0.068,
        i % 2 ? 0.33 : -0.26,
        0.32,
        0.82,
      );
  }
  return play;
}
