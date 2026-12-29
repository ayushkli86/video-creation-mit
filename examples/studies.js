// Two original eight-second films with synthesized scores. All distances and
// note events are periodic so the viewer can loop a study without a reset.
import { createCanvas } from "@napi-rs/canvas";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const { sin, cos, exp, PI, pow, abs } = Math;
const tau = 2 * PI,
  w = 1080,
  rate = 48000,
  frames = 240;
const film = createCanvas(w, w),
  ctx = film.getContext("2d");
const blank = () => createCanvas(w, w);
function random(seed) {
  return () =>
    (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
}
function stops(gradient, pairs) {
  for (const [at, color] of pairs) gradient.addColorStop(at, color);
  return gradient;
}
function scatter(c, x, y, radius, start, end) {
  c.fillStyle = stops(c.createRadialGradient(x, y, 0, x, y, radius), [
    [0, start],
    [1, end],
  ]);
  c.fillRect(x - radius, y - radius, 2 * radius, 2 * radius);
}

function dawn() {
  const sky = blank(),
    c = sky.getContext("2d"),
    rand = random(1357);
  c.fillStyle = stops(c.createLinearGradient(0, 0, 0, w), [
    [0, "#391225"],
    [0.14, "#7f2332"],
    [0.33, "#df4023"],
    [0.49, "#ff7b32"],
    [0.69, "#ffd879"],
    [1, "#e24631"],
  ]);
  c.fillRect(0, 0, w, w);
  scatter(c, 553, 516, 602, "#ffcb71cc", "#ff781000");
  scatter(c, 572, 531, 315, "#ffce65fc", "#ff854400");
  c.globalAlpha = 0.6;
  for (let i = 0; i < 380; i++) {
    c.fillStyle = "rgba(255,244,198," + (0.2 + rand() * 0.45) + ")";
    c.beginPath();
    c.arc(w * rand(), 550 * rand(), 0.1 + 1.4 * rand() ** 4, 0, tau);
    c.fill();
  }
  c.globalAlpha = 1;
  const clouds = blank(),
    veil = clouds.getContext("2d");
  for (let i = 0; i < 320; i++) {
    const x = rand() * w,
      y = 240 + rand() * 384 + sin(x / 134) * 32;
    const span = 90 + rand() * 300;
    veil.fillStyle = stops(
      veil.createLinearGradient(x - span, y, x + span, y),
      [
        [0, "#ffe2b800"],
        [0.5, "#ffd4850d"],
        [1, "#ffe19100"],
      ],
    );
    veil.fillRect(x - span, y, 2 * span, rand() ** 3 * 3 + 0.4);
  }
  const ridge = (position, height, offset, color, trees) => {
    const layer = createCanvas(w + 200, w),
      d = layer.getContext("2d");
    let values = [];
    const harmonics = Array.from({ length: 11 }, (_, i) => [
      pow(1.95, i) / 112,
      rand() * tau,
      pow(0.545, i) * 14,
    ]);
    for (let i = -100; i <= w + 100; i++) {
      const detail = harmonics.reduce(
        (sum, [f, p, a]) => sum + sin(i * f + p) * a,
        0,
      );
      const valley = cos((i - 560 + offset) * 0.005) * height;
      const y = position + valley + 6 * sin(i * 0.034) + detail + rand() * 1.7;
      values.push(y);
    }
    d.fillStyle = color;
    d.beginPath();
    d.moveTo(0, w);
    for (let i = 0; i < values.length; i++) d.lineTo(i, values[i]);
    d.lineTo(w + 200, w);
    d.closePath();
    d.fill();
    if (trees) {
      for (let i = 0; i < w + 200; i += 1 + rand() * 3) {
        const y = values[Math.floor(i)] + 3;
        const h = 4 + trees * rand() ** 2;
        d.beginPath();
        d.moveTo(i, y - h);
        d.lineTo(i - h * 0.15, y + 1);
        d.lineTo(i + h * 0.16, y + 1);
        d.closePath();
        d.fill();
      }
    }
    return layer;
  };
  const peaks = [
    ridge(544, 36, -140, "#f99253", 0),
    ridge(568, 42, 110, "#f26b39", 0),
    ridge(584, 58, -20, "#d74926", 0),
    ridge(632, 69, 105, "#b72e1e", 0),
    ridge(662, 86, -124, "#8a2020", 4),
    ridge(701, 101, 142, "#58131d", 9),
    ridge(768, 111, -57, "#330d1a", 18),
    ridge(835, 126, 37, "#1b0c14", 42),
    ridge(915, 101, 130, "#0f0b12", 64),
  ];
  const texture = blank(),
    grain = texture.getContext("2d"),
    pixels = grain.createImageData(w, w);
  for (let i = 0; i < pixels.data.length; i += 4) {
    const white = rand() > 0.5 ? 0 : 255;
    pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = white;
    pixels.data[i + 3] = rand() * 14;
  }
  grain.putImageData(pixels, 0, 0);
  return (t) => {
    ctx.drawImage(sky, 0, 0);
    const sx = 558 + sin(t) * 5,
      sy = 495 + cos(t) * 23,
      r = 135 + 4 * sin(t);
    scatter(ctx, sx, sy, r * 1.6, "#fff381fb", "#ffaf2200");
    ctx.fillStyle = stops(ctx.createLinearGradient(0, sy - r, 0, sy + r), [
      [0, "#fffee0"],
      [0.54, "#ffef9d"],
      [1, "#ff9b48"],
    ]);
    ctx.beginPath();
    ctx.arc(sx, sy, r, 0, tau);
    ctx.fill();
    ctx.drawImage(clouds, sin(t + 0.84) * 34, 0);
    peaks.forEach((layer, i) => {
      ctx.drawImage(
        layer,
        -100 + (i + 1) ** 1.85 * sin(t) * 0.75,
        -i * 1.45 * (1 - cos(t)),
      );
      if (i === 2 || i === 4)
        scatter(
          ctx,
          558,
          624,
          266,
          i === 2 ? "#ffd05585" : "#ff8b353d",
          "#fa6b1800",
        );
    });
    ctx.strokeStyle = "#33171d";
    ctx.lineWidth = 2;
    ctx.lineCap = "round";
    for (let i = 0; i < 8; i++) {
      const x = 450 + 105 * sin(t + 0.27 * i) + 24 * sin(i * 7.7),
        y = 463 + 19 * cos(t * 2 + 0.7 * i) + 20 * sin(i * 17);
      const a = 3 + sin(i * 15) * 2.1,
        h = cos(t * 6 + i) * 0.75;
      ctx.beginPath();
      ctx.moveTo(x - a * 1.55, y - h * a);
      ctx.quadraticCurveTo(x - a * 0.62, y - h * a, x, y + 1);
      ctx.quadraticCurveTo(x + a * 0.7, y - h * a, x + 1.42 * a, y - h * a);
      ctx.stroke();
    }
    ctx.drawImage(texture, 0, 0);
  };
}
function frequency() {
  const ink = blank(),
    base = ink.getContext("2d");
  base.fillStyle = "#030609";
  base.fillRect(0, 0, w, w);
  scatter(base, 350, 506, 600, "#075654b8", "#02111400");
  scatter(base, 880, 666, 468, "#00776596", "#00161a00");
  const haze = blank(),
    light = haze.getContext("2d");
  const glow = createCanvas(270, 270),
    filter = glow.getContext("2d");
  const spectrum = stops(light.createLinearGradient(0, 0, w, 0), [
    [0, "#2cead0"],
    [0.22, "#ccfff4"],
    [0.35, "#54ffe2"],
    [0.59, "#03d2a4"],
    [0.8, "#ddffef"],
    [1, "#08bebe"],
  ]);
  return (t) => {
    ctx.drawImage(ink, 0, 0);
    light.clearRect(0, 0, w, w);
    light.globalCompositeOperation = "lighter";
    light.strokeStyle = spectrum;
    for (let i = 0; i < 145; i++) {
      const v = i / 144,
        m = (v - 0.5) * 2;
      const phase = t + v * 1.1;
      light.beginPath();
      for (let x = -15; x <= w + 18; x += 4) {
        const u = (x - w * 0.5) / w;
        const wave = sin(
          7.6 * u + phase * 0.97 + 0.08 * cos(t) - 0.44 + 0.03 * t,
        );
        const fold = cos(11 * u - 2 * t + 1.6 * v);
        const tilt = sin(t - 3.1 * u);
        const y =
          w *
          (0.5 +
            0.09 * m +
            0.122 * wave +
            0.15 * m * fold +
            0.041 * cos(phase + 18 * u) +
            0.084 * tilt * (1 - m * m));
        if (x === -15) light.moveTo(x, y);
        else light.lineTo(x, y);
      }
      light.lineWidth = i % 13 === 0 ? 1.9 : 0.98;
      light.globalAlpha =
        0.12 + 0.43 * pow(abs(m), 2) + 0.18 * pow(sin(v * 6 + t), 4);
      light.stroke();
    }
    filter.clearRect(0, 0, 270, 270);
    filter.drawImage(haze, 0, 0, 270, 270);
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = 0.38;
    ctx.filter = "blur(22px)";
    ctx.drawImage(glow, 0, 0, w, w);
    ctx.filter = "none";
    ctx.globalAlpha = 0.91;
    ctx.drawImage(haze, 0, 0);
    ctx.restore();
  };
}

function score(name) {
  const audio = Buffer.alloc(rate * 8 * 4);
  const day = name === "daybreak";
  const chord = day
    ? [110, 165, 220, 277.125, 329.625, 415.25]
    : [65.375, 98, 130.75, 155.5, 196, 261.625];
  for (let n = 0; n < rate * 8; n++) {
    const s = n / rate;
    for (let ear = 0; ear < 2; ear++) {
      let sample = 0;
      chord.forEach((f, i) => {
        const env = 0.16 + 0.64 * pow(sin((PI * s) / 8 + i * 0.6), 2);
        sample +=
          sin(tau * f * s + 0.1 * sin(tau * 0.25 * s + i + ear * 0.64)) *
          env *
          0.13;
      });
      const step = day ? 2 : 0.5,
        beat = s % step,
        index = Math.floor(s / step);
      const note = chord[(index * 5 + 4) % chord.length] * 2;
      sample +=
        0.22 *
        sin(
          tau * note * beat + 1.3 * sin(tau * 2 * note * beat) * exp(-9 * beat),
        ) *
        exp(-(day ? 2.8 : 8) * beat) *
        Math.min(1, beat * 60);
      const pulse = s % 0.5;
      if (!day)
        sample +=
          0.36 *
          sin(tau * (49 * pulse + 2.8 * (1 - exp(-40 * pulse)))) *
          exp(-16 * pulse);
      const envelope = Math.min(1, s * 40, (8 - s) * 12);
      audio.writeInt16LE(
        Math.round(26500 * Math.tanh(sample) * envelope),
        4 * n + 2 * ear,
      );
    }
  }
  return audio;
}

for (const [name, make] of Object.entries({ daybreak: dawn, frequency })) {
  const draw = make();
  const target = fileURLToPath(new URL("./" + name + ".mp4", import.meta.url));
  const dir = mkdtempSync(target + ".build-");
  try {
    const audio = join(dir, "synth.raw"),
      video = join(dir, "video.mp4");
    writeFileSync(audio, score(name));
    const child = spawn(
      "ffmpeg",
      [
        "-nostdin",
        "-v",
        "error",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgba",
        "-s",
        w + "x" + w,
        "-r",
        "30",
        "-i",
        "pipe:0",
        "-f",
        "s16le",
        "-ar",
        String(rate),
        "-ac",
        "2",
        "-i",
        audio,
        "-c:v",
        "libx264",
        "-preset",
        "fast",
        "-crf",
        "20",
        "-g",
        "30",
        "-vf",
        "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p",
        "-colorspace",
        "bt709",
        "-color_primaries",
        "bt709",
        "-color_trc",
        "bt709",
        "-color_range",
        "tv",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-b:a",
        "160k",
        "-movflags",
        "+faststart",
        video,
      ],
      { stdio: ["pipe", "ignore", "inherit"] },
    );
    const done = once(child, "close");
    for (let n = 0; n < frames; n++) {
      draw((tau * n) / frames);
      if (!child.stdin.write(Buffer.from(film.data())))
        await once(child.stdin, "drain");
    }
    child.stdin.end();
    if ((await done)[0] !== 0) throw Error("Could not encode " + name);
    renameSync(video, target);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
