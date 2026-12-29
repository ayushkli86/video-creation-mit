// Originals for the local film library and one continuous editorial mix.
import { instruments } from "./sound.js";
import { directorScores } from "./director-score.js";
import { directorTracks } from "../../studio/episodes/scores.js";
import { expandedScore } from "./expanded-score.js";
import { lessonScore } from "./lesson-score.js";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync, rmSync, renameSync } from "node:fs";
import { join } from "node:path";
const { sin, PI, exp } = Math,
  tau = 2 * PI;
const scores = {
  ...directorScores,
  lesson: lessonScore,
  modo(make = instruments) {
    const { contact, hat, kick, clap, bass, pad, key, analog, sweep, finish } =
      make(23);
    // Velocity, stereo position and brightness follow the sweep of the knob.
    for (let i = 0; i < 20; i++)
      contact(
        6 + 1.84 * i,
        0.126 + (0.103 * i) / 20,
        -0.26 + (0.54 * i) / 20,
        0.55 + 0.03 * i,
      );
    for (let i = 0; i < 32; i++) {
      const t = 7.5 * i;
      if (i % 2 === 0 && (i < 26 || i === 28 || i === 30)) kick(t, 0.66, 56);
      if (i % 4 === 2 && i > 4) clap(t, 0.243);
      if (i % 2 === 1) hat(t, 0.129 + i * 0.002, i > 14 ? 0.149 : 0.08, 0.25);
      if (i >= 7 && i <= 14)
        contact(t, 0.381, ((i % 4) - 1.5) * 0.24, 0.81 + (i % 4) * 0.13);
      if (i >= 14 && i % 4 !== 2)
        analog(
          t,
          [61, 68, 71, 64, 68, 73, 71, 68][i % 8],
          0.42,
          0.171 + (i % 3) * 0.046,
          ((i % 5) - 2) * 0.17,
          0.82,
          0.59,
        );
    }
    for (let i = 0; i < 4; i++) {
      const root = [37, 33, 40, 35][i];
      bass(i * 60, root, 0.44, 0.414, 0.61);
      bass(i * 60 + 22.5, root + 12, 0.18, 0.31, 0.52);
      bass(i * 60 + 33.75, root, 0.313, 0.44, 0.33);
      bass(i * 60 + 48.75, root + 7, 0.24, 0.307, 0.36);
    }
    pad(90, [49, 56, 59, 64], 61, 0.047);
    pad(145, [47, 54, 59, 63, 68], 102, 0.064);
    for (const f of [53, 105, 150]) sweep(f, 10, 0.153);
    key(150, 76, 1.4, 0.173, -0.22, 0.393);
    key(210, 73, 1.26, 0.163, 0.21, 0.8);
    return finish(0.77, 0.347);
  },
  pulso(make = instruments) {
    const {
      kick,
      clap,
      bass,
      hat,
      analog,
      pad,
      sweep,
      voice,
      noise,
      rand,
      tap,
      finish,
    } = make(11);
    for (let i = 0; i < 16; i++) {
      const t = i * 15;
      if (i !== 10) kick(t, 0.936, 48.9);
      if (i % 2 === 1) clap(t, 0.459);
      if (i >= 3 && i < 10) {
        const pitch = [55, 53, 60, 55, 62, 60, 53][i - 3];
        analog(t + 10.91, pitch, 0.181, 0.18, 0.18, 2.4, 0.31);
      }
      hat(t + 7.5, 0.272, i % 4 === 1 ? 0.193 : 0.145, -0.31);
      if (i > 2) hat(t + 11.85, 0.136, 0.083, 0.46);
      if (i > 5 && i !== 10) hat(t + 3.75, 0.081, 0.078, 0.18);
    }
    for (let j = 0; j < 4; j++) {
      const root = [31, 31, 34, 29][j];
      for (const [t, h, d, v] of [
        [0, 0, 0.42, 0.49],
        [7.5, 12, 0.21, 0.32],
        [18.75, 0, 0.27, 0.54],
        [26.25, 7, 0.16, 0.41],
        [33.75, 10, 0.23, 0.47],
        [41.25, 12, 0.141, 0.35],
        [52.5, 0, 0.22, 0.46],
      ]) {
        if (j === 2 && t > 23) continue;
        bass(j * 60 + t, root + h, d, v, 0.98);
      }
      for (const t of j % 2
        ? [3.75, 22.5, 33.75, 48.75]
        : [7.5, 26.25, 41.25]) {
        if (j === 2 && t > 30) continue;
        for (const [i, n] of [24, 31, 34, 39].entries())
          analog(
            j * 60 + t,
            root + n,
            0.266,
            0.168,
            (i - 1.5) * 0.32,
            1.16,
            0.41,
          );
      }
    }
    for (let i = 0; i < 280; i++) {
      const start = rand() * 240;
      voice(
        start,
        0.018,
        0.02 * rand(),
        rand() * 2 - 1,
        (t) => noise() * exp(-365 * t),
        0,
      );
    }
    for (const f of [45, 105, 165]) sweep(f, 16, 0.22);
    tap(59, 0.35, 0.27, 1.74);
    pad(133, [55, 58, 62, 69], 43, 0.085);
    // Brief turntable brake before the sleeve comes out.
    voice(
      146,
      0.621,
      0.28,
      0,
      (t, len) => sin(tau * (173 * t - 117 * t * t)) * sin((PI * t) / len),
      0.39,
    );
    for (let i = 0; i < 8; i++)
      hat(150 + 1.875 * i, 0.093 + i * 0.028, 0.097, i % 2 ? -0.31 : 0.31);
    return finish(0.72, 0.24);
  },
  citrica(make = instruments) {
    const {
      clap,
      bass,
      hat,
      key,
      string,
      tap,
      air,
      voice,
      rand,
      kick,
      sweep,
      finish,
    } = make(35);
    // Pull-ring snap, gas release, then a cluster of tuned rising bubbles.
    tap(15, 0.15, 0, 1.16);
    tap(20, 0.56, 0.05, 1.67);
    tap(20.21, 0.41, -0.09, 0.63);
    air(20.1, 0.051, 0.451, 0.05, 14703, 1126, (t) => exp(-2 * t), 0.42);
    for (const p of [-0.42, 0.42])
      air(
        20.7,
        0.967,
        0.377,
        p,
        13327,
        2267,
        (t) => exp(-4.64 * t) * Math.min(t * 71, 1),
        0.16,
      );
    for (let j = 0; j < 174; j++) {
      const pitch = 372 + rand() ** 1.45 * 3300;
      const t = rand() ** 2;
      voice(
        22 + t * 63,
        0.059,
        0.013 + rand() * 0.067,
        rand() * 1.28 - 0.64,
        (t, len) =>
          sin(tau * pitch * (t + 2.25 * t * t)) *
          exp(-79 * t) *
          Math.min(1, t * 2411),
        0.27,
      );
    }
    for (const [i, note] of [76, 79, 83, 86].entries())
      key(3.75 * i, note, 0.65, 0.16, (i - 2) * 0.26, 0.86);
    for (let j = 0; j < 3; j++) {
      const f = 45 + j * 60;
      const chord = [
        [50, 57, 61, 66],
        [47, 54, 57, 62],
        [43, 50, 59, 62],
      ][j];
      for (let k = 0; k < 4; k++) {
        if (k !== 2) kick(f + k * 15, 0.54, 62);
        hat(f + 7.5 + k * 15, 0.169, 0.149, k % 2 ? 0.27 : -0.27);
        if (k % 2 === 1) clap(f + k * 15, 0.19);
      }
      for (const t of [0, 18.75, 26.25, 41.25]) {
        for (const [i, step] of chord.entries())
          string(
            f + t + i * 0.421,
            step,
            t === 0 ? 0.81 : 0.27,
            0.227,
            0.28 * (i - 1.5),
          );
      }
      bass(f, chord[0] - 12, 0.68, 0.39, 0.18);
      bass(f + 26.25, chord[0] - 5, 0.42, 0.34, 0.2);
      bass(f + 45, chord[0], 0.34, 0.27, 0.24);
    }
    for (const [i, step] of [74, 78, 79, 81, 78, 76, 71, 74].entries())
      key(112.5 + i * 11.25, step, 0.56, 0.142, i % 2 ? 0.37 : -0.37, 0.72);
    for (const f of [45, 98, 150]) sweep(f, 7, 0.149);
    for (const [i, step] of [54, 57, 62, 66, 74].entries())
      string(214 + i * 0.64, step, 1.12, 0.19, 0.16 * i - 0.35);
    return finish(0.77, 0.4);
  },
  patio(make = instruments) {
    const { air, string, key, voice, rand, pad, finish } = make(71);
    for (const pan of [-0.76, 0.76]) {
      air(
        0,
        8,
        0.081,
        pan,
        1523,
        143,
        (t) =>
          (0.62 + 0.23 * sin(t * tau * 2.9 + pan) + 0.111 * sin(7 * tau * t)) *
          Math.min(32 * t, 1),
      );
      air(
        0,
        8,
        0.024,
        -pan,
        8810,
        1212,
        (t) => 0.5 + 0.2 * Math.cos(t * tau * 2.3 + pan),
      );
    }
    for (let j = 0; j < 53; j++) {
      const h = 376 + rand() * 970;
      voice(
        rand() * 234,
        0.137,
        0.008 + rand() * 0.031,
        rand() * 1.34 - 0.67,
        (t, len) =>
          sin(tau * h * (t + 1.35 * t * t)) *
          exp(-34 * t) *
          Math.min(1, t * 513),
        0.55,
      );
    }
    for (const f of [25, 31, 120, 128]) {
      voice(
        f,
        0.217,
        0.024,
        f < 55 ? -0.68 : 0.48,
        (t, len) =>
          sin(tau * (2290 * t + 133 * t * t + 12 * sin(22 * t))) *
          sin((PI * t) / len) ** 2,
        0.66,
      );
    }
    const chords = [
      [45, 52, 56, 61, 64],
      [42, 49, 57, 61, 66],
      [38, 50, 54, 57, 61],
      [40, 52, 56, 59, 64],
    ];
    for (let j = 0; j < chords.length; j++) {
      const base = [0, 63, 117, 168][j],
        notes = chords[j];
      for (let i = 0; i < 5; i++) {
        string(
          base + i * (i < 2 ? 0.972 : 1.04),
          notes[i],
          2.7,
          0.198,
          (i - 2) * 0.195,
        );
      }
      string(base + 23, notes[4], 1.4, 0.196, 0.146);
      string(base + 33, notes[2], 1.3, 0.235, 0.034);
      string(base + 46, notes[3], 1.22, 0.161, -0.181);
      pad(base - 3, [notes[0], notes[3], notes[2]], 88, 0.031, 0.48);
    }
    key(121, 76, 1.72, 0.066, 0.36, 0.25);
    key(169, 73, 2.1, 0.093, -0.31, 0.41);
    return finish(0.859, 0.61);
  },
  eclipse(make = instruments) {
    const { pad, voice, air, sweep, key, bass, finish } = make(53);
    pad(-18, [38, 45, 50, 53, 60], 96, 0.076);
    pad(46, [34, 41, 46, 53, 57], 94, 0.07);
    pad(95, [31, 38, 46, 50, 53], 99, 0.067);
    pad(161, [38, 45, 50, 54, 57, 64, 69], 102, 0.083, 0.77);
    bass(0, 26, 2, 0.299, 0.033);
    bass(116, 31, 1.17, 0.23, 0.035);
    bass(173, 26, 2.58, 0.44, 0.047);
    for (const p of [-0.73, 0.73]) {
      air(
        0,
        8,
        0.136,
        p,
        1002,
        227,
        (t) => 0.44 + 0.35 * sin(t * tau * 1.9 + p),
        0.76,
      );
      voice(
        72,
        3.44,
        0.053,
        p,
        (t, len) =>
          sin(tau * (197 * t + 51 * t * t) + 0.21 * sin(t * 34)) *
          sin((PI * t) / len) ** 2,
        0.81,
      );
    }
    for (const [f, h] of [
      [4, 74],
      [53, 69],
      [82, 65],
      [116, 62],
      [144, 69],
      [172, 78],
      [193, 81],
    ]) {
      key(f, h, 1.9, 0.076, f % 2 ? -0.37 : 0.37, 0.17, 0.98);
    }
    for (const f of [55, 116, 173]) sweep(f, 28, 0.081);
    for (const [j, hz] of [293.66, 369.99, 439.96, 586.9].entries()) {
      voice(
        170 + j * 1.05,
        2.3,
        0.064,
        (j - 1.4) * 0.39,
        (t, len) =>
          (sin(tau * hz * t + 0.18 * sin(22 * t)) +
            0.48 * sin(tau * hz * 1.007 * t) +
            0.21 * sin(tau * hz * 1.997 * t)) *
          sin((PI * t) / len) ** 1.39,
        0.93,
      );
    }
    voice(
      173,
      1.74,
      0.36,
      0,
      (t) =>
        sin(tau * (52 * t + 2.95 * (1 - exp(-11 * t)))) *
        exp(-2.87 * t) *
        Math.min(1, 94 * t),
      0.31,
    );
    return finish(0.916, 0.71);
  },
  cutroom(make = instruments) {
    const { contact, rand, key, kick, hat, sweep, bass, pad, finish } =
      make(96);
    for (let i = 0; i < 16; i++)
      contact(
        3 + i * 2.63,
        0.181 + rand() * 0.211,
        (rand() - 0.5) * 0.5,
        0.56 + rand() * 0.58,
      );
    for (const f of [57, 88, 119, 145, 173]) {
      contact(f, 0.494, 0.05, 1.29);
      contact(f + 2, 0.384, 0.17, 0.55);
    }
    for (const f of [57, 119, 173]) sweep(f, 9, 0.132);
    for (let i = 0; i < 4; i++) {
      const root = [40, 36, 33, 38][i];
      const chord = [root + 12, root + 19, root + 22, root + 29];
      pad(i * 60 - 3, chord, 74, 0.066);
      bass(i * 60, root, 0.63, 0.346);
      bass(i * 60 + 37.5, root + 7, 0.364, 0.247);
      for (const [j, step] of [0, 2, 1, 3, 2, 3].entries()) {
        key(
          i * 60 + [0, 7.5, 15, 26.25, 37.5, 45][j],
          chord[step] + 12,
          0.421,
          0.093,
          step * 0.24 - 0.36,
          0.41,
          0.38,
        );
      }
      for (let k = 0; k < 4; k++) {
        if (i > 0 || k === 0) kick(i * 60 + k * 15, 0.42, 58);
        if (i > 0) hat(i * 60 + k * 15 + 7.5, 0.146, 0.1);
      }
    }
    return finish(0.76, 0.481);
  },
};

for (const [id, { film, seconds }] of Object.entries(directorTracks)) {
  if (film)
    scores[id] = () =>
      scores[film]((seed) => expandedScore(seed, film, seconds));
}

const [id, dir] = process.argv.slice(2);
if (!dir || !Object.hasOwn(scores, id))
  throw Error("Choose one film and a scratch directory.");
mkdirSync(dir, { recursive: true });
const pcm = join(dir, id + ".f32"),
  wav = join(dir, id + ".wav");
const run = (args) => {
  const result = spawnSync(
    "ffmpeg",
    [
      "-nostdin",
      "-hide_banner",
      "-y",
      "-f",
      "f32le",
      "-ar",
      "48000",
      "-ac",
      "2",
      "-i",
      pcm,
      ...args,
    ],
    { encoding: "utf8" },
  );
  if (result.status !== 0) throw Error(result.stderr);
  return result.stderr;
};
try {
  const raw = scores[id]();
  const samples = raw.length / 8;
  writeFileSync(pcm, raw);
  const sonic = "loudnorm=I=-15:TP=-1.8:LRA=8";
  const first = run(["-af", sonic + ":print_format=json", "-f", "null", "-"]);
  const measured = JSON.parse(
    first.slice(first.lastIndexOf("{"), first.lastIndexOf("}") + 1),
  );
  const filter =
    sonic +
    ":measured_I=" +
    measured.input_i +
    ":measured_TP=" +
    measured.input_tp +
    ":measured_LRA=" +
    measured.input_lra +
    ":measured_thresh=" +
    measured.input_thresh +
    ":offset=" +
    measured.target_offset +
    ":linear=true,aresample=48000,apad=whole_len=" +
    samples +
    ",atrim=end_sample=" +
    samples;
  run(["-af", filter, "-c:a", "pcm_s24le", wav + ".part.wav"]);
  renameSync(wav + ".part.wav", wav);
  console.log(id, measured.input_i, "LUFS before mastering");
} finally {
  rmSync(pcm, { force: true });
}
