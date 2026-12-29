// Rebuild the synthetic test footage and the artwork in the README.
import { createCanvas } from "@napi-rs/canvas";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
const W = 640,
  H = 480,
  TAU = Math.PI * 2;
const canvas = createCanvas(W, H),
  pen = canvas.getContext("2d");
const card = createCanvas(1280, 640),
  ctx = card.getContext("2d");
const mint = "#9bffcf",
  coral = "#ff927d";
function shot(n, revised) {
  const phase = (n * TAU) / 24;
  const variant = revised && n >= 96 && n < 120;
  const mode = Math.floor(n / 48);
  pen.fillStyle = "#0c1015";
  pen.fillRect(0, 0, W, H);
  for (let i = 0; i < 92; i++) {
    const u = (i / 92) * TAU;
    const hue = (variant ? 5 : 155) + 22 * Math.cos(u);
    pen.strokeStyle =
      "hsla(" + hue + ",96%," + (62 + 16 * Math.sin(u + phase)) + "%,0.76)";
    pen.lineWidth = 1.65;
    pen.beginPath();
    for (let j = 0; j <= 180; j++) {
      const t = (TAU * j) / 180,
        k = variant ? 3 : 2;
      const twist = u + k * t + phase;
      const radius =
        150 + 44 * Math.cos(twist) + 25 * Math.cos(k * t - phase + mode);
      const x = radius * Math.cos(t);
      const y = radius * Math.sin(t);
      const z = 62 * Math.sin(twist) + 55 * Math.sin(k * t + phase + mode);
      const tilt = 0.88 + 0.26 * Math.sin(phase);
      const v = y * Math.cos(tilt) - z * Math.sin(tilt);
      const d = 880 / (900 + y * Math.sin(tilt) + z * Math.cos(tilt));
      const angle = variant ? 0.49 : -0.5;
      pen.lineTo(
        W / 2 + (x * Math.cos(angle) - v * Math.sin(angle)) * d,
        H / 2 + (x * Math.sin(angle) + v * Math.cos(angle)) * d,
      );
    }
    pen.closePath();
    pen.stroke();
  }
}
function label(text, x, y, size, color, weight = "bold") {
  ctx.fillStyle = color;
  ctx.font = weight + " " + size + "px Arial, sans-serif";
  ctx.fillText(text, x, y);
}
function artwork(n) {
  ctx.fillStyle = "#0c1015";
  ctx.fillRect(0, 0, 1280, 640);
  for (let i = 0; i < 2; i++) {
    shot(n, i);
    ctx.drawImage(canvas, 640 * i, 74);
    const color = i ? coral : mint;
    ctx.fillStyle = color;
    ctx.fillRect(42 + i * 640, 38, 12, 12);
    label(
      i ? "B    /    REVISION" : "A    /    ORIGINAL",
      70 + i * 640,
      54,
      23,
      color,
    );
  }
  ctx.fillStyle = "#2e333a";
  ctx.fillRect(639, 32, 2, 490);
  ctx.fillRect(42, 550, 1196, 10);
  ctx.fillStyle = coral;
  ctx.fillRect(42 + 1196 * 0.4, 550, 1196 * 0.1, 10);
  ctx.fillStyle = "white";
  ctx.fillRect(42 + (1196 * n) / 240, 542, 3, 26);
  label("video-creation", 42, 608, 31, "#eef5f3");
  label("04.000 – 05.000 s", 527, 606, 23, "#e8eded");
  label("24 / 240 frames changed", 946, 606, 23, coral);
}
async function encode(w, h, fps, frames, options, file) {
  const child = spawn(
    "ffmpeg",
    [
      "-v",
      "error",
      "-y",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgba",
      "-s",
      w + "x" + h,
      "-r",
      String(fps),
      "-i",
      "-",
      ...options,
      file,
    ],
    { stdio: ["pipe", "ignore", "inherit"] },
  );
  const done = once(child, "close");
  for (const data of frames) {
    if (!child.stdin.write(data)) await once(child.stdin, "drain");
  }
  child.stdin.end();
  if ((await done)[0] !== 0) throw Error("Encoding failed for " + file);
}
function* footage(revised) {
  for (let n = 0; n < 240; n++) {
    shot(n, revised);
    yield canvas.data();
  }
}
function* reel() {
  for (let n = 96; n < 120; n++) {
    artwork(n);
    if (n === 100) writeFileSync("docs/social.png", card.toBuffer("image/png"));
    yield card.data();
  }
}
for (const variant of ["a", "b"]) {
  await encode(
    W,
    H,
    24,
    footage(variant === "b"),
    [
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-vf",
      "scale=320:240:flags=lanczos",
      "-g",
      "24",
      "-sc_threshold",
      "0",
      "-bf",
      "0",
      "-threads",
      "1",
      "-qp",
      "24",
      "-movflags",
      "+faststart",
    ],
    "examples/" + variant + ".mp4",
  );
}
await encode(
  1280,
  640,
  12,
  reel(),
  [
    "-filter_complex",
    "scale=832:-1:flags=lanczos,split[a][b];[a]palettegen[p];[b][p]paletteuse=dither=bayer",
    "-loop",
    "0",
  ],
  "docs/demo.gif",
);
function* showcase() {
  for (let loop = 0; loop < 4; loop++) yield* reel();
}
await encode(
  1280,
  640,
  12,
  showcase(),
  [
    "-r",
    "24",
    "-pix_fmt",
    "yuv420p",
    "-c:v",
    "libx264",
    "-crf",
    "15",
    "-movflags",
    "+faststart",
  ],
  "docs/launch.mp4",
);
