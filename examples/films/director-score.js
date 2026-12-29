// Original stereo cues for Video Director. The picture chooses the accents.
// Times passed to instruments are source frames, including fractional beats.
import { instruments } from "./sound.js";
import { directorPlan } from "../../studio/episodes/director.js";
import { directorTracks } from "../../studio/episodes/scores.js";

const { sin, PI, exp, min } = Math;
const tau = 2 * PI;

function orbit({ start: [a, b, c, d], end, s }) {
  // The same ascending fifth moves from a ratcheting knob to a glistening
  // slice, a needle drop and an open, slowly decaying field of overtones.
  const { contact, tap, pad, key, kick, bass, air, sweep, voice, rand } = s;
  for (let i = 0; i < 16; i++) {
    const u = i / 16;
    contact(
      a + 1 + (b - a - 4) * (u * 0.65 + u * u * 0.35),
      0.12 + 0.053 * u,
      -0.45 + u * 0.88,
      0.58 + 0.55 * u,
    );
  }
  pad(a, [38, 50, 57, 62, 65], b - a + 12, 0.054);
  key(0, 62, 1.4, 0.225, -0.16, 0.52, 0.52);
  key(b * 0.57, 69, 1.05, 0.17, 0.24, 0.68, 0.38);
  kick(0, 0.52, 48);
  sweep(b, 10, 0.18);
  // A short spray with a descending series of resonances.
  air(
    b,
    0.38,
    0.55,
    0.12,
    11800,
    1700,
    (t) => exp(-5 * t) * min(1, t * 45),
    0.34,
  );
  tap(b, 0.29, -0.07, 1.15);
  for (let i = 0; i < 22; i++) {
    const freq = 460 + rand() * 820;
    voice(
      b + rand() * (c - b) * 0.89,
      0.12,
      0.028 + rand() * 0.039,
      rand() * 1.36 - 0.68,
      (t) =>
        min(1, t * 800) *
        exp(-45 * t) *
        sin(tau * freq * (t + 0.006 * (1 - exp(-88 * t)))),
      0.41,
    );
  }
  pad(b, [43, 50, 55, 59, 64], c - b + 10, 0.044);
  key(b, 67, 1.2, 0.22, 0.21, 0.76);
  key(b + (c - b) * 0.56, 74, 0.81, 0.145, -0.31);
  contact(c, 0.31, -0.23, 0.7);
  for (let i = 0; i < 16; i++)
    tap(
      c + rand() * (d - c),
      0.018 + rand() * 0.023,
      0.7 * rand() - 0.35,
      0.34 + rand(),
    );
  air(
    c,
    (d - c) / 30,
    0.056,
    0,
    10820,
    3720,
    (t) => 0.5 + 0.5 * sin(t * tau * 2),
    0.16,
  );
  for (const [i, n] of [41, 48, 53, 48].entries()) {
    const t = c + ((d - c) * i) / 4;
    kick(t, 0.49, 55);
    bass(t, n, 0.4, 0.32, 0.28);
    s.hat(t + (d - c) / 8, 0.15, 0.13, i % 2 ? -0.23 : 0.25);
    if (i === 1 || i === 3) s.clap(t, 0.17);
  }
  sweep(d, Math.min(25, (d - c) / 2), 0.27);
  kick(d, 0.71, 47);
  bass(d, 38, 1.71, 0.32, 0.13);
  pad(d - 5, [38, 45, 50, 57, 64, 69], end - d + 8, 0.089, 0.51);
  for (const [i, n] of [62, 69, 74, 76, 81].entries())
    key(
      d + i * (end - d) * 0.09,
      n,
      1.68,
      0.22 - i * 0.02,
      (i - 2) * 0.21,
      0.43,
      0.67,
    );
  air(
    d,
    (end - d) / 30,
    0.135,
    0,
    1186,
    220,
    (t) => min(1, 7 * t) * (1 - t) ** 2,
    0.35,
    1.3,
  );
  return s.finish(0.788, 0.46);
}

function letterpress({ start, end, s }) {
  const { kick, clap, tap, bass, hat, contact, analog, sweep, pad } = s;
  // A pair of weighted mechanical contacts follows the staggered entrance
  // of each line. Keep the final beat empty so the picture has a full stop.
  for (let i = 0; i < 4; i++) {
    const from = start[i],
      length = (start[i + 1] ?? end) - from;
    const steps = Math.max(2, Math.round(length / 15)),
      step = length / steps;
    const root = [38, 34, 41, 36][i];
    contact(from, 0.34, -0.16, 0.83);
    contact(from + 3, 0.22, 0.36, 1.42);
    for (let n = 0; n < steps; n++) {
      if (i === 3 && n > steps - 3) break;
      const t = from + n * step;
      kick(t, n === 0 ? 0.8 : 0.59, 52);
      if (n % 2) clap(t, 0.245);
      hat(t + step * 0.5, 0.135, 0.102, n % 2 ? -0.19 : 0.28);
      if (n % 3 === 2) hat(t + step * 0.75, 0.065, 0.046, -0.25);
      bass(t, root + (n % 4 === 2 ? 12 : 0), (step / 30) * 0.7, 0.436, 0.43);
      if (n % 2 === 0) bass(t + step * 0.76, root + 7, 0.101, 0.26, 0.45);
      tap(t + step * 0.25, 0.123, -0.25 + 0.46 * (n % 2), 1.31);
      const note = root + 24 + [0, 7, 10, 7, 12][n % 5];
      analog(t + step * 0.5, note, 0.218, 0.173, 0.24, 0.92, 0.35);
    }
    pad(from, [root + 12, root + 19, root + 24, root + 31], length + 4, 0.032);
    if (i < 3) sweep(from + length, 8, 0.13);
  }
  s.key(start[3], 72, 1.3, 0.145, -0.2, 0.5, 0.5);
  return s.finish(0.686, 0.395);
}

function counting({ start, end, s }) {
  // The thirty divisions on the ruler group into five ticks per second.
  // A different voicing on each number makes the unit and total distinct.
  const { key, pad, contact, hat, kick, bass, tap, sweep } = s;
  const voicings = [
    [45, 52, 59, 64],
    [41, 48, 55, 60],
    [36, 43, 50, 55],
    [43, 50, 57, 62],
  ];
  for (let i = 0; i < 4; i++) {
    const f = start[i],
      length = (start[i + 1] ?? end) - f,
      chord = voicings[i];
    const groups = Math.max(2, Math.round(length / 15));
    pad(f, chord, length + 6, 0.052);
    bass(f, chord[0] - 12, 0.81, 0.36, 0.19);
    for (let j = 0; j < groups; j++) {
      if (i === 3 && j === groups - 1) break;
      const at = f + (j * length) / groups;
      if (j % 2 === 0) kick(at, 0.46, 61);
      else tap(at, 0.185, -0.08, 0.88);
      const note = chord[[2, 1, 3, 2, 1, 3][j % 6]];
      key(
        at,
        note + 12,
        1.05,
        0.21 - j * 0.008,
        (j % 2 ? 1 : -1) * 0.27,
        0.39,
        0.45,
      );
      if (j % 2) hat(at + (length / groups) * 0.5, 0.102, 0.069, 0.17);
    }
    for (let d = 0; d < length - (i === 3 ? 18 : 0); d += 6) {
      contact(
        f + d,
        d % 30 === 0 ? 0.18 : 0.064,
        -0.29 + (d / length) * 0.57,
        d % 30 === 0 ? 1.39 : 1.04,
      );
    }
    if (i < 3) sweep(f + length, 7, 0.065);
  }
  key(start[3] + 3, 79, 1.54, 0.136, 0.36, 0.43, 0.58);
  return s.finish(0.756, 0.43);
}

export const directorScores = Object.fromEntries(
  Object.entries(directorTracks)
    .filter(([, track]) => !track.film)
    .map(([id, { skill, seconds }]) => {
      const build = () => {
        const plan = directorPlan({ skill, seconds });
        const s = instruments(213 + seconds, seconds);
        return { match: orbit, type: letterpress, data: counting }[skill]({
          s,
          start: plan.board.map((row) => row.start),
          end: plan.frames,
        });
      };
      return [id, build];
    }),
);
