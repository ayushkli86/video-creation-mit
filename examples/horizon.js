// Orbital dawn, an original 8-second motion study. Compute two independent
// noise layers in surface space, then ray-project them onto a spherical globe.
// Distances below are screen pixels at 1080p. No photographs or downloaded maps.
import { createCanvas } from "@napi-rs/canvas";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const { sin, cos, exp, min, max, pow, sqrt, PI, abs, floor } = Math;
const W = 1920,
  H = 1080,
  TAU = 2 * PI,
  R = 2440,
  cx = 1940,
  cy = R + 309;
const canvas = createCanvas(W, H),
  ctx = canvas.getContext("2d");
const px = ctx.createImageData(W, H),
  data = px.data;
const root = fileURLToPath(new URL("./", import.meta.url));
const clip = (v) => max(0, min(1, v));
let seed = 978546;
function rnd() {
  return (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
}
const random = Float32Array.from({ length: 512 * 512 }, rnd);
function noise(x, y) {
  const u = floor(x),
    v = floor(y);
  let t = x - u,
    s = y - v;
  t *= t * (3 - 2 * t);
  s *= s * (3 - 2 * s);
  const a = (v & 511) * 512,
    b = ((v + 1) & 511) * 512,
    i = u & 511,
    j = (u + 1) & 511;
  return (
    (random[a + i] * (1 - t) + random[a + j] * t) * (1 - s) +
    (random[b + i] * (1 - t) + random[b + j] * t) * s
  );
}
function clouds(x, y, octaves, ratio = 0.56) {
  let amp = 1,
    sum = 0,
    total = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise(x, y);
    total += amp;
    amp *= ratio;
    [x, y] = [1.6 * x + 1.23 * y + 5.33, 1.6 * y - 1.23 * x + 6.11];
  }
  return sum / total;
}
const texW = 2720,
  texH = 2176;
const air = new Float32Array(texW * texH),
  town = new Float32Array(air.length);
function ground() {
  for (let y = 0; y < texH; y++)
    for (let x = 0; x < texW; x++) {
      const u = x / 240,
        v = y / 280;
      const px =
        u + 1.65 * noise(v + 14, u + 0.7) + 0.27 * noise(4 * u + 16, 4 * v);
      const py =
        v + 1.5 * noise(v + 32, u + 4) + 0.48 * noise(3 * u + 12, 3 * v);
      const n = clouds(px, py, 8, 0.64);
      const m = clouds(u * 4, v * 4, 5, 0.64);
      const c = clip((n * 0.72 + m * 0.28 - 0.395) * 5.2);
      const rough = clouds(u * 17, v * 17, 4, 0.65);
      const k = x + y * texW;
      air[k] = clip(c * 0.81 + rough * 0.52 - 0.19) * clip(0.3 + 1.7 * c);
      const city = pow(
        clip((m + noise(u * 0.9, v * 0.9) * 0.3 - 0.52) * 3.58),
        6,
      );
      town[k] =
        city *
        pow(clip(1.42 * rough - 0.23), 4) *
        (0.11 + 2.6 * pow(rnd(), 6)) *
        (1 - air[k] * 0.78);
    }
  // Diffuse a small part of each light cluster into nearby cloud.
  for (let y = 1; y < texH - 1; y++)
    for (let x = 1; x < texW - 1; x++) {
      const i = x + y * texW;
      town[i] =
        town[i] * 0.78 +
        0.1 * (town[i - 1] + town[i + 1] + town[i - texW] + town[i + texW]);
    }
}
function sample(tex, x, y) {
  const i = floor(x),
    j = floor(y),
    k = i + j * texW;
  const u = x - i,
    v = y - j;
  return (
    ((1 - u) * tex[k] + u * tex[k + 1]) * (1 - v) +
    ((1 - u) * tex[k + texW] + u * tex[k + texW + 1]) * v
  );
}
const field = new Float32Array(W * H);
function space() {
  for (let i = 0; i < 4800; i++) {
    const x = (2 + rnd() * (W - 4)) | 0,
      y = (2 + rnd() * (H - 4)) | 0;
    const strength = pow(rnd(), 8) * 175 + 12;
    const radius = pow(rnd(), 10) + 0.46;
    for (let v = -2; v <= 2; v++)
      for (let u = -2; u <= 2; u++)
        field[(y + v) * W + x + u] +=
          strength * exp(-(u * u + v * v) / (radius * radius));
  }
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const nebula = clouds(x / 300, y / 150, 6, 0.68);
      field[y * W + x] +=
        pow(nebula, 4) * 38 * exp(-abs(0.215 * x - y + 16) / 120);
    }
}

const surface = new Float32Array(W * H * 3);
for (let y = 0; y < H; y++)
  for (let x = 0; x < W; x++) {
    const p = (x + y * W) * 3,
      dx = x - cx,
      dy = cy - y;
    const radial = sqrt(dx * dx + dy * dy);
    surface[p] = R - radial;
    if (radial < R) {
      surface[p + 1] = R * Math.atan2(dx, dy) + 2580;
      surface[p + 2] = R * Math.acos(radial / R);
    }
  }
function draw(t) {
  const fx = 1420 + 43 * sin(t),
    dy = 5 - 14 * cos(t);
  const fy = cy - sqrt(R * R - (fx - cx) ** 2) - dy;
  const shift = 53 * sin(t),
    travel = 48 + 42 * sin(t + 0.6);
  const sun = 0.3 + 0.7 * clip((dy + 13) / 20);
  let grain = 539;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const index = y * W + x,
        k = index * 3;
      const d = surface[k],
        dx = x - fx,
        dy = y - fy;
      const r2 = dx * dx + dy * dy;
      const r = sqrt(r2),
        az = abs(dx);
      const side = exp(-az / 420),
        bright = exp(-az / 170);
      const glow = sun * exp(-r / 138);
      let red = 1,
        green = 3,
        blue = 7;
      if (d < 0) {
        const star = field[index] * (1 - glow);
        const fog = (0.33 + side) * exp(d / 118),
          limb = (0.19 + side) * exp(d / 23);
        const rim = (0.34 + side) * exp(d / 3.5);
        red += star * 0.78 + fog * 1.1 + limb * 6 + rim * 82;
        green += star * 0.87 + fog * 9 + limb * 74 + rim * 163;
        blue += star + fog * 29 + limb * 148 + rim * 218;
      } else {
        const u = surface[k + 1] + shift,
          v = surface[k + 2] + travel;
        const a = sample(air, u, v),
          b = sample(air, u - 1.35, v - 2.8);
        const edge = max(0, (a - b) * 1.32);
        const cl = pow(a, 1.44) * 0.81 + edge * 0.94;
        const haze = exp(-d / 48),
          sunlight = exp(-d / 142);
        const angle = (0.12 + side * 0.88) * sunlight;
        const ocean =
          exp(-abs(dx - 0.22 * d) / max(50, 102 + 0.2 * d)) * sunlight;
        const lights = sample(town, u + 9, v + 4) * clip(d / 55) * 3.55;
        const water = ocean * (1 - 0.83 * a) * sun;
        const tint = (0.36 + side * 0.88) * haze;
        const lit = cl * angle * (1 - 0.55 * haze);
        red = 2 + lights * 226 + tint * 10 + water * 78 + lit * 114 + 4 * a;
        green = 5 + lights * 132 + tint * 77 + water * 112 + lit * 180 + 10 * a;
        blue = 11 + lights * 65 + tint * 155 + water * 135 + lit * 197 + 19 * a;
        const crest = exp(-d / 5) * (0.21 + side);
        red += crest * 65;
        green += crest * 118;
        blue += crest * 145;
      }
      const line = exp(-abs(d) / 16) * bright;
      const beam = sun * exp(-abs(dy + dx * 0.008) / 1.9 - az / 244);
      const aura = exp(-r / 32) * sun;
      const core = clip((20 - r) * 0.18) * sun;
      red += glow * 134 + line * 108 + aura * 342 + core * 218 + beam * 84;
      green += glow * 131 + line * 91 + aura * 251 + core * 215 + beam * 76;
      blue += glow * 101 + line * 49 + aura * 179 + core * 244 + beam * 72;
      const vignette =
        0.98 -
        0.32 * pow(abs((x - 1200) / 1300), 2) -
        0.14 * pow(abs((y - 450) / 665), 2);
      const n = (grain = Math.imul(grain, 16807) >>> 0) / 4294967296;
      const grainValue = (n - 0.5) * 3.1;
      const offset = 4 * index;
      data[offset] = red * vignette + grainValue;
      data[offset + 1] = green * vignette + grainValue;
      data[offset + 2] = blue * vignette + grainValue;
      data[offset + 3] = 255;
    }
  }
  ctx.putImageData(px, 0, 0);
}
ground();
space();
draw(0.24 * TAU);
writeFileSync(join(root, "horizon.jpg"), canvas.toBuffer("image/jpeg", 95));
function score() {
  const sr = 48000;
  const pcm = Buffer.alloc(sr * 8 * 4);
  const chord = [55, 82.5, 110, 164.875, 207.625, 293.625, 493.875];
  for (let n = 0; n < sr * 8; n++) {
    const t = n / sr;
    for (let ear = 0; ear < 2; ear++) {
      let total = 0;
      chord.forEach((f, i) => {
        const phase = TAU * t * f + sin((t * TAU) / 4 + 0.37 * ear + i) * 0.3;
        const tide = 0.65 + 0.35 * sin((t * TAU) / 8 + 0.54 * i);
        const amplitude = (i < 3 ? 0.128 : 0.096) * tide;
        total += amplitude * (sin(phase) + 0.23 * sin(2 * phase + ear * 0.73));
      });
      const time = t % 2;
      total +=
        0.115 *
        exp(-2.2 * time) *
        sin(TAU * chord[6 - (floor(t / 2) % 3)] * time) *
        min(1, time * 58);
      pcm.writeInt16LE(
        26600 * Math.tanh(total) * min(1, t * 55, (8 - t) * 24),
        4 * n + 2 * ear,
      );
    }
  }
  return pcm;
}
async function encode() {
  const target = join(root, "horizon.mp4");
  const dir = mkdtempSync(target + ".build-");
  try {
    const audio = join(dir, "synth.raw"),
      output = join(dir, "render.mp4");
    writeFileSync(audio, score());
    const ff = spawn(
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
        W + "x" + H,
        "-r",
        "30",
        "-i",
        "pipe:0",
        "-f",
        "s16le",
        "-ar",
        "48000",
        "-ac",
        "2",
        "-i",
        audio,
        "-c:v",
        "libx264",
        "-preset",
        "medium",
        "-crf",
        "19",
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
        output,
      ],
      { stdio: ["pipe", "ignore", "inherit"] },
    );
    const done = once(ff, "close");
    for (let n = 0; n < 240; n++) {
      if (n) draw((0.24 + n / 240) * TAU);
      if (!ff.stdin.write(Buffer.from(data))) await once(ff.stdin, "drain");
    }
    ff.stdin.end();
    if ((await done)[0] !== 0) throw Error("Horizon encoding failed.");
    renameSync(output, target);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
if (!process.argv.includes("--poster")) await encode();
