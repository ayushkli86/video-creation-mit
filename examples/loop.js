// Rebuild the eight-second, fully synthetic episode. No user media or models.
import { createCanvas } from "@napi-rs/canvas";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const size = 960,
  half = size / 2,
  tau = Math.PI * 2;
const canvas = createCanvas(size, size),
  ctx = canvas.getContext("2d");
const { sin, cos } = Math;
const target = fileURLToPath(new URL("./loop.mp4", import.meta.url));
const dir = mkdtempSync(target + ".build-");
const output = join(dir, "video.mp4");
const audio = join(dir, "synth.raw");
const background = createCanvas(size, size),
  b = background.getContext("2d");
const glow = b.createRadialGradient(550, 442, 90, 480, 455, 650);
glow.addColorStop(0, "#224477");
glow.addColorStop(0.42, "#123056");
glow.addColorStop(0.82, "#091d33");
glow.addColorStop(1, "#041221");
b.fillStyle = glow;
b.fillRect(0, 0, size, size);
let seed = 338;
function noise() {
  seed = (1664525 * seed + 1013904223) >>> 0;
  return seed / 2 ** 32;
}
for (let k = 0; k < 1100; k++) {
  b.fillStyle = "rgba(215,237,255," + (0.04 + noise() * 0.34) + ")";
  const width = noise() * 1.8;
  b.fillRect(noise() * size, noise() * size, width, width);
}
function pose(t, a) {
  const twist = 3 * t + 0.5 * sin(a),
    r = 148 + 60 * cos(twist);
  const x = r * cos(2 * t + a),
    y = r * sin(2 * t + a),
    z = 82 * sin(twist);
  const tilt = 0.42 * sin(2 * a + 0.55),
    u = y * cos(tilt) - z * sin(tilt),
    v = z * cos(tilt) + y * sin(tilt);
  const perspective = 1220 / (1220 - v);
  return [half + x * perspective, half + u * perspective, v, perspective];
}
function paint(frame) {
  const a = (frame / 240) * tau;
  ctx.drawImage(background, 0, 0);
  const rings = [];
  for (let i = 0; i < 408; i++) {
    const t = (i / 408) * tau;
    const [x, y, z, s] = pose(t, a),
      [x2, y2, z2] = pose(t + 0.002, a);
    const angle = Math.atan2(y2 - y, x2 - x);
    const foreshorten = Math.abs(z2 - z) / Math.hypot(z2 - z, x2 - x, y2 - y);
    rings.push({ x, y, z, s, t, angle, foreshorten });
  }
  rings.sort((a, b) => a.z - b.z);
  for (const { x, y, z, s, t, angle, foreshorten } of rings) {
    const r = (41 + 6 * sin(5 * t + 2 * a)) * s;
    const stretch = 0.045 + foreshorten * 0.955;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    const intensity = (z + 160) / 290;
    const axis = sin(angle + 0.67),
      edge = cos(angle + 0.67);
    const light = ctx.createLinearGradient(
      -r * edge,
      -r * axis,
      r * edge,
      r * axis,
    );
    const copper = [
      "#61201e",
      "#c94123",
      "#ff8d38",
      "#ffd28a",
      "#fff2cb",
      "#ffae54",
      "#ff6e2b",
      "#ee4626",
      "#971c20",
      "#481a2d",
      "#ff8050",
    ];
    const ice = [
      "#112949",
      "#25769a",
      "#31c3d6",
      "#93fff3",
      "#e6ffff",
      "#9effec",
      "#5cbade",
      "#3e829e",
      "#123655",
      "#132339",
      "#56e8e8",
    ];
    const palette = cos(3 * t + a) > 0.68 ? ice : copper;
    const points = [0, 0.12, 0.19, 0.24, 0.31, 0.36, 0.48, 0.66, 0.85, 0.96, 1];
    points.forEach((value, i) => light.addColorStop(value, palette[i]));
    ctx.beginPath();
    ctx.ellipse(0, 0, r * stretch, r, 0, 0, tau);
    ctx.fillStyle = light;
    ctx.fill();
    ctx.lineWidth = 1.1;
    ctx.strokeStyle = "rgba(50,9,16,.47)";
    ctx.stroke();
    ctx.fillStyle =
      "rgba(3,10,26," +
      Math.min(0.6, Math.max(0, 0.51 - 0.6 * intensity)) +
      ")";
    ctx.fill();
    ctx.restore();
  }
}
function score() {
  const sr = 48000,
    pcm = Buffer.alloc(8 * sr * 2);
  const progression = [
    [45, 52, 60, 64, 71],
    [41, 48, 57, 60, 64],
    [48, 55, 59, 62, 67],
    [43, 50, 59, 62, 69],
  ];
  const hz = (n) => 440 * 2 ** ((n - 69) / 12);
  for (let i = 0; i < 8 * sr; i++) {
    const time = i / sr,
      beat = time % 0.5,
      bar = time % 2;
    const chord = progression[Math.floor(time / 2)];
    const pulse = time % 0.25,
      pluck = chord[[2, 4, 3, 1, 3, 4, 2, 3][Math.floor(bar * 4)]];
    let tone =
      0.25 *
      sin(tau * hz(chord[0]) * bar) *
      Math.exp(-1.5 * bar) *
      Math.min(1, bar * 45);
    tone +=
      0.24 *
      sin(tau * hz(pluck) * pulse + 0.65 * sin(2 * tau * hz(pluck) * pulse)) *
      Math.exp(-12 * pulse) *
      Math.min(1, pulse * 160);
    tone +=
      0.38 *
      sin(tau * (49 * beat + 2.6 * (1 - Math.exp(-45 * beat)))) *
      Math.exp(-14 * beat);
    tone += 0.06 * (noise() * 2 - 1) * Math.exp(-85 * pulse);
    pcm.writeInt16LE(
      Math.round(30000 * tone * Math.min(1, (8 - time) * 24)),
      i * 2,
    );
  }
  return pcm;
}
try {
  writeFileSync(audio, score());
  const child = spawn(
    "ffmpeg",
    [
      "-nostdin",
      "-v",
      "error",
      "-y",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgba",
      "-s",
      size + "x" + size,
      "-r",
      "30",
      "-i",
      "pipe:0",
      "-f",
      "s16le",
      "-ar",
      "48000",
      "-ac",
      "1",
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
      "-color_range",
      "tv",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-b:a",
      "128k",
      "-movflags",
      "+faststart",
      output,
    ],
    { stdio: ["pipe", "ignore", "inherit"] },
  );
  const done = once(child, "close");
  for (let f = 0; f < 240; f++) {
    paint(f);
    if (!child.stdin.write(Buffer.from(canvas.data())))
      await once(child.stdin, "drain");
  }
  child.stdin.end();
  if ((await done)[0] !== 0) throw Error("Sample encoding failed.");
  renameSync(output, target);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
