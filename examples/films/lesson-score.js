// Twelve bars at 120 BPM. Use the same metrical grid as the picture edit.
// A picked interval becomes an arpeggio and returns as the closing sting.
import { instruments } from "./sound.js";
export function lessonScore() {
  const {
    kick,
    bass,
    key,
    hat,
    clap,
    tap,
    sweep,
    air,
    string,
    pad,
    analog,
    contact,
    rand,
    voice,
    finish,
  } = instruments(551, 24);
  const { sin, PI, exp } = Math;
  const tau = PI * 2;
  const chords = [
    [38, 57, 62, 65, 69],
    [34, 53, 57, 62, 65],
    [41, 57, 60, 65, 72],
    [36, 55, 60, 64, 67],
    [38, 57, 62, 65, 69],
    [34, 53, 57, 62, 65],
    [41, 57, 60, 65, 72],
    [36, 55, 60, 64, 67],
    [31, 53, 58, 62, 69],
    [34, 53, 57, 62, 65],
    [36, 55, 60, 64, 67],
    [38, 54, 57, 62, 69],
  ];
  for (const [i, chord] of chords.entries()) {
    const f = i * 60,
      root = chord[0];
    const groove = (i >= 2 && i <= 5) || i === 8 || i === 9 || i === 10;
    pad(
      f - 7,
      [root + 12, ...chord.slice(1)],
      i === 11 ? 67 : 82,
      i === 7 ? 0.034 : 0.047,
      0.51,
    );
    if (i === 7) continue;
    if (groove) {
      for (const [j, dt] of [0, 15, 30, 45].entries()) {
        kick(f + dt, 0.74 + 0.036 * (j % 2), 52.6);
        if (j % 2) clap(f + dt, 0.26);
        hat(f + dt + 7.5, 0.115 + rand() * 0.064, 0.106 + 0.065 * rand(), 0.32);
        if (i > 4 || j > 2) hat(f + dt + 11.5, 0.056, 0.055, -0.42);
      }
      bass(f, root, 0.55, 0.49, 0.43);
      bass(f + 22.5, root + 12, 0.18, 0.27, 0.39);
      bass(f + 33.75, root, 0.37, 0.45, 0.37);
      bass(f + 48.75, root + 7, 0.31, 0.34, 0.22);
      const pattern = [1, 3, 2, 4, 2, 3, 1, 3];
      for (const [j, tone] of pattern.entries()) {
        const at = f + j * 7.5;
        if (at >= 360 && at < 450) continue;
        if (j === 0 || j === 4 || j === 6) {
          analog(
            at,
            chord[tone],
            0.31,
            0.153,
            j % 3 === 0 ? -0.26 : 0.26,
            0.76,
            0.53,
          );
        } else {
          key(
            at,
            chord[tone] + (i % 2 ? 12 : 0),
            0.64,
            0.133,
            j % 3 === 0 ? 0.34 : -0.34,
            0.62,
            0.44,
          );
        }
      }
    } else {
      kick(f, 0.63, 49.5);
      bass(f, root, 0.93, 0.46, 0.086);
      if (i === 0 || i === 1) {
        for (const [j, dt] of [0, 7.5, 18.75, 30, 45].entries()) {
          const note = chord[[4, 2, 3, 1, 2][j]];
          key(
            f + dt,
            note + (j % 3 === 2 ? 12 : 0),
            1.04,
            0.162,
            (j - 2) * 0.21,
            0.68,
            0.59,
          );
        }
      }
    }
  }
  for (let i = 0; i < 17; i++)
    contact(4 + i * 1.98, 0.16 + i * 0.004, -0.4 + 0.047 * i, 0.52 + 0.061 * i);
  for (const f of [
    45, 105, 135, 165, 240, 300, 390, 450, 540, 570, 600, 630, 660,
  ])
    sweep(
      f,
      [45, 105, 390, 540].includes(f) ? 15 : 8,
      f === 390 ? 0.078 : 0.13,
    );
  for (const pan of [-0.54, 0.54]) {
    air(40, 2.1, 0.146, pan, 1373, 241, (t) => sin(PI * t) ** 2, 0.66, 1.3);
    air(
      389,
      2.65,
      0.145,
      pan,
      573,
      149,
      (t) => sin(PI * t) ** 1.32,
      0.66,
      1.34,
    );
    air(389, 2.48, 0.06, pan, 4157, 1218, (t) => sin(PI * t) ** 1.62, 0.39, 1);
  }
  for (const f of [
    45, 105, 165, 191, 240, 267, 300, 315, 330, 348, 360, 367.5, 375, 382.5,
    481, 495, 540, 570, 600, 630, 660,
  ]) {
    contact(f, 0.361, rand() * 0.57 - 0.28, 0.81 + 0.32 * rand());
    tap(f, 0.097, rand() * 0.58 - 0.29, f === 481 ? 1.67 : 1.04);
  }
  for (const [i, n] of [62, 69, 76].entries())
    key(192 + i * 1.873, n, 1.43, 0.101, 0.21 * (i - 1), 0.23, 0.86);
  for (const [i, n] of [65, 72, 77].entries())
    key(267 + i * 1.212, n, 1.14, 0.108, 0.26 * (1 - i), 0.41, 0.7);
  for (const [i, x] of [360, 367.5, 375, 382.5].entries()) {
    if (i > 0) kick(x, 0.73, 50 + 5 * i);
    analog(x, [65, 69, 74, 79][i], 0.22, 0.179, 0.41 - i * 0.25, 1.33, 0.44);
  }
  // Release the percussion at the pool, leaving a little room tone.
  for (const [i, n] of [48, 55, 60, 64, 67, 74].entries())
    string(390 + 1.23 * i, n, 2.26, 0.152, 0.172 * (i - 2));
  for (const [i, n] of [62, 65, 69, 72, 76].entries())
    key(451 + i * 7.5, n, 1, 0.153, 0.18 * i - 0.35, 0.42, 0.71);
  for (const [i, n] of [62, 65, 69, 76, 77, 81].entries())
    key(570 + i * 15, n, 1.4, 0.121, i % 2 ? 0.41 : -0.41, 0.65, 0.49);
  for (const [i, n] of [50, 57, 62, 66, 69, 76].entries()) {
    key(660 + 1.44 * i, n, 2, 0.14, 0.164 * i - 0.44, 0.22, 0.85);
    if (i === 2 || i === 4) {
      const hz = 440 * 2 ** ((n - 69) / 12);
      voice(
        660 + i,
        1.7,
        0.06,
        (i - 3) * 0.51,
        (t, len) =>
          sin(tau * hz * t + 0.18 * sin(18 * t)) * sin((PI * t) / len) ** 1.63,
        0.43,
      );
    }
  }
  voice(
    660,
    1.96,
    0.29,
    0,
    (t) =>
      sin(tau * (51 * t + 3.3 * (1 - exp(-11 * t)))) *
      exp(-2.87 * t) *
      Math.min(1, 111 * t),
    0.31,
  );
  return finish(0.823, 0.62);
}
