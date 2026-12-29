// An open-matte film essay. Lettering is timed separately by the studio.
// Each cut is independent, so the director can audition a single frame.
import { loadImage, GlobalFonts } from "@napi-rs/canvas";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { sceneStyle } from "../../studio/episodes/looks.js";
import { record } from "./pulso.js";
import { totality, firmament } from "./eclipse.js";
import { readShots } from "./read.js";

const { sin, PI, max, min } = Math;
const tau = 2 * PI,
  x = 1178,
  y = 992;
const clamp = (t) => max(0, min(1, t));
const ease = (t) => clamp(t) ** 3 * (10 + clamp(t) * (-15 + clamp(t) * 6));
const mix = (a, b, t) => a + (b - a) * t;
const mint = "#81ffda",
  white = "#edf9f7",
  ink = "#080b10",
  orange = "#ff6137";
const logo = await loadImage(
  Buffer.from(
    readFileSync(
      new URL("../../studio/episodes/mark.svg", import.meta.url),
      "utf8",
    ).replace('width="36" height="36"', 'width="640" height="640"'),
  ),
);
GlobalFonts.registerFromPath(
  fileURLToPath(
    new URL(
      "../../node_modules/@fontsource/space-grotesk/files/space-grotesk-latin-700-normal.woff2",
      import.meta.url,
    ),
  ),
  "Studio",
);

export const frameCount = 720;
const name = "De un dial a un eclipse";
const lines = [
  [0, 45, "¿Qué une un dial"],
  [45, 105, "y un eclipse?"],
  [105, 165, "Un match cut."],
  [165, 240, "Alinea los centros."],
  [240, 300, "Iguala el tamaño."],
  [300, 390, "Corta al ritmo."],
  [390, 450, "Deja un respiro."],
  [450, 540, "Mira al centro."],
];
export const project = {
  name,
  cues: lines.map(([start, end, text]) => ({ start, end, text })),
  edits: ["tiktok", "youtube", "instagram", "x"].map((channel) => ({
    type: "edit",
    channel,
    changes: {
      title: name,
      titleFrames: 0,
      captions: true,
      presentation: "product",
      style: sceneStyle("product"),
      fit: "cover",
      focusX: channel === "x" ? 0.5 : 0.76,
      focusY: 0.5,
      ...(channel !== "x" && {
        shotCrops: [
          { start: 390, end: 450, focusX: 0.55, focusY: 0.5 },
          { start: 540, end: 720, focusX: 0.5, focusY: 0.5 },
        ],
      }),
      post: "¿Qué une un dial y un eclipse? Un corte por semejanza. Alinea los centros, iguala el tamaño y corta al ritmo. Seis escenas de Video Creation en 24 segundos.",
    },
  })),
};

// Source timecodes and cut timecodes are both integer frames at 30 fps.
const shots = [
  [0, "modo", 5],
  [45, "eclipse", 173],
  [105, "pulso", 56],
  [135],
  [165],
  [191],
  [210],
  [240],
  [267],
  [300, "modo", 57],
  [315, "modo", 83],
  [330, "modo", 114],
  [348, "pulso", 85],
  [360, "modo", 60],
  [368, "pulso", 106],
  [375, "citrica", 9],
  [383, "modo", 127],
  [390, "patio", 176],
  [450, "cutroom", 57],
  [495, "cutroom", 173],
  [540, "dial", 0],
  [570, "orange", 0],
  [600],
  [630],
  [660],
];
export const cuts = shots.map((row) => row[0]);
export function request(f) {
  const [cut, id, offset] = shots.findLast(([start]) => start <= f);
  return id ? [id, offset + f - cut] : null;
}
export function inputs(frames, size, dir) {
  return readShots(frames.map(request), size, dir);
}

function disk(c, x, y, r, color) {
  c.fillStyle = color;
  c.beginPath();
  c.arc(x, y, r, 0, tau);
  c.fill();
}
function circle(c, x, y, r, color, width = 2, from = 0, to = tau) {
  c.strokeStyle = color;
  c.lineWidth = width;
  c.beginPath();
  c.arc(x, y, r, from, to);
  c.stroke();
}
function glow(c, x, y, r, rgb, intensity) {
  const g = c.createRadialGradient(x, y, 0, x, y, r);
  for (const [p, a] of [
    [0, 1],
    [0.28, 0.72],
    [0.64, 0.26],
    [1, 0],
  ])
    g.addColorStop(p, "rgba(" + rgb + "," + a * intensity + ")");
  c.fillStyle = g;
  c.fillRect(x - r, y - r, 2 * r, 2 * r);
}
function surface(c, f, cx, cy, energy = 1) {
  c.fillStyle = ink;
  c.fillRect(0, 0, 1920, 1920);
  glow(c, cx + 189 * sin(f * 0.018), cy, 1050, "51,96,138", 0.32 * energy);
  glow(c, cx - 72, cy + 74, 598, "84,202,162", 0.22 * energy);
  c.fillStyle = "rgba(164,202,219,.21)";
  const offset = (f * 0.516) % 42;
  for (let i = 0; i < 1920; i += 42)
    for (let j = 0; j < 1920; j += 42) {
      const dx = ((i - cx) ** 2 + (j - cy) ** 2) / 860000;
      if (dx < 1.6) c.fillRect(i + offset, j, 2, 2);
    }
  c.save();
  c.translate(cx, cy);
  for (let i = 0; i < 9; i++) {
    const ri = 434 + (i + ((f / 39) % 1)) * 65;
    c.lineWidth = 1.5;
    c.globalAlpha = 0.135 * sin(((i + ((f / 39) % 1)) * PI) / 9);
    circle(c, 0, 0, ri, "#93cec7", 1.3);
  }
  c.restore();
}

// Compensate for a small camera push in the original solar shot. Both the
// lunar silhouette and the record label stay on the same axis through the wipe.
function solarDisc(c, f, r, ox = x, oy = y) {
  const t = (f - 173) / 66;
  const k = r / (340 + 54 * t);
  firmament(c, f);
  c.save();
  c.translate(ox, oy);
  c.scale(k, k);
  c.translate(-1176 - sin(t * 0.72) * 25, -882 + 19 * t);
  totality(c, f, false);
  c.restore();
}
function aperture(c, cx, cy, r, f, alpha = 1) {
  c.save();
  c.globalAlpha = alpha;
  c.translate(cx, cy);
  for (let i = 0; i < 120; i++) {
    const h = i % 10 === 0 ? 22 : i % 5 === 0 ? 15 : 7;
    c.rotate(tau / 120);
    const turn = (i + 120 - f * 0.63) % 120;
    c.fillStyle = turn < 22 ? mint : i % 10 ? "#9acbbd8c" : white;
    c.fillRect(-1.35, -r - h, 2.7, h);
  }
  c.restore();
}
function ticks(c, cx, cy, f, alignment) {
  c.save();
  c.translate(cx, cy);
  const a = ease((f - 165) / 11);
  const b = 1 - ease((f - 224) / 14);
  c.globalAlpha = a * b;
  c.lineWidth = 2;
  for (let i = 0; i < 4; i++) {
    c.rotate(PI / 2);
    c.strokeStyle = "#b0ffe2bb";
    c.setLineDash([12, 10]);
    c.beginPath();
    c.moveTo(52, 0);
    c.lineTo(455, 0);
    c.stroke();
    c.setLineDash([]);
    c.fillStyle = mint;
    c.fillRect(15, -2.5, 26, 5);
    c.beginPath();
    c.moveTo(421, -10);
    c.lineTo(405, 0);
    c.lineTo(421, 10);
    c.closePath();
    c.fill();
  }
  circle(c, 0, 0, 57 - 31 * alignment, alignment > 0.94 ? mint : white, 3);
  disk(c, 0, 0, 6, mint);
  c.restore();
}
function guides(c, f) {
  const progress = ease((f - 166) / 25);
  const cx = x - 336 * (1 - progress),
    cy = y + 188 * (1 - progress);
  const grow = ease((f - 241) / 26);
  const r = 384;
  // The axis is visible during both steps. The first shot demonstrates an
  // offset without moving the target, the second is a live split comparison.
  surface(c, f, x, y);
  if (f < 240) {
    record(c, cx, cy, r, f);
    aperture(c, x, y, r + 29, f, ease((f - 166) / 14));
    ticks(c, x, y, f, progress);
    if (f < 191) {
      circle(c, cx, cy, 28, white, 3);
      disk(c, cx, cy, 7, white);
    } else {
      const k = ease((f - 191) / 18);
      circle(c, x, y, r + 9 + 84 * k, "rgba(129,255,218," + (1 - k) + ")", 6);
    }
    const wipe = ease((f - 210) / 27);
    if (wipe > 0) {
      const wall = mix(1930, x, wipe);
      c.save();
      c.beginPath();
      c.rect(wall, 0, 1921 - wall, 1920);
      c.clip();
      solarDisc(c, 195 + f - 210, r * 0.58);
      c.restore();
      boundary(c, wall, wipe);
    }
  } else {
    record(c, x, y, r, f);
    const wall = x - 1200 * ease((f - 277) / 21);
    c.save();
    c.beginPath();
    c.rect(wall, 0, 1920 - wall, 1920);
    c.clip();
    solarDisc(c, 193 + (f - 240) * 0.725, r * (0.58 + 0.42 * grow));
    c.restore();
    const show = 1 - ease((f - 276) / 12);
    aperture(c, x, y, r + 29, f, show);
    if (f >= 267) {
      const k = ease((f - 267) / 15);
      circle(c, x, y, r + 11 + 42 * k, "rgba(129,255,218," + (1 - k) + ")", 5);
    }
    boundary(c, wall, show);
  }
}
function boundary(c, wall, amount) {
  c.save();
  c.globalAlpha = amount;
  c.fillStyle = mint;
  c.fillRect(wall - 2.5, y - 501, 5, 1002);
  for (const sign of [-1, 1]) {
    const yy = y + sign * 462;
    disk(c, wall, yy, 21, ink);
    circle(c, wall, yy, 21, mint, 3);
    c.fillRect(wall - 7, yy - 3, 14, 6);
  }
  c.restore();
}
function ident(c, f) {
  const age = f - 660;
  const pop = 1 - (1 - clamp(age / 19)) ** 4;
  const fade = ease((age - 4) / 18);
  const energy = 1 - ease(age / 48);
  const r = 405 + 19 * energy;
  surface(c, f, 960, 960, 0.8);
  c.save();
  c.translate(960, 960);
  c.rotate(0.86 * energy);
  aperture(c, 0, 0, r, f, 0.72);
  for (let i = 0; i < 34; i++) {
    const sweep = tau * (0.67 - 0.46 * pop);
    circle(
      c,
      0,
      0,
      r - 12 - i * 1.6,
      "rgba(53,255,194," + 0.27 / (i + 1) + ")",
      4,
      tau - sweep,
      tau,
    );
  }
  circle(c, 0, 0, r - 6, "#86cfbd77", 1.3);
  circle(c, 0, 0, r - 6, mint, 4, 0, 0.127 + pop * tau * 0.84);
  for (let i = 0; i < 16; i++) {
    c.rotate(tau / 16);
    c.fillStyle = i === 0 ? orange : white;
    const h = (i === 0 ? 69 : 35) * energy + 9;
    c.fillRect(-3, -r + 15, 6, h);
  }
  c.restore();
  c.save();
  c.translate(960, 960);
  c.translate(0, -51 * fade);
  c.scale(0.75 + pop * 0.25, 0.75 + pop * 0.25);
  c.rotate(-0.29 * (1 - pop));
  const size = 262 + 43 * energy;
  c.drawImage(logo, -size / 2, -size / 2, size, size);
  c.restore();
  c.textAlign = "center";
  c.textBaseline = "alphabetic";
  c.font = "700 74px Studio";
  c.fillStyle = white;
  c.globalAlpha = fade;
  c.fillText("Video Creation", 960, 1110 + 22 * (1 - fade));
  c.globalAlpha = 1;
}
function plate(c, image, zoom = 1, cx = 960, cy = 960, tx = 960, ty = 960) {
  const edge = 1920 * zoom;
  const left = max(1920 - edge, min(0, tx - cx * zoom));
  const top = max(1920 - edge, min(0, ty - cy * zoom));
  c.drawImage(image, left, top, edge, edge);
}
function ring(c, f) {
  const cx = f >= 600 ? 960 : x,
    cy = f >= 600 ? 960 : y;
  surface(c, f, cx, cy);
  const entry = f < 165 ? 1 - ease((f - 135) / 29) : 0;
  // Concentric grooves in the negative space keep the rotation legible even
  // on a paused or muted social feed.
  c.save();
  c.translate(cx, cy);
  c.rotate(f * 0.021);
  for (let i = 0; i < 63; i++) {
    const radius = 428 + i * 12.7;
    const a = sin(i / 19) * 0.36;
    circle(
      c,
      0,
      0,
      radius,
      "rgba(137,255,218," + 0.75 / (i * 0.13 + 1) + ")",
      1.6,
      a,
      a + 3.46,
    );
    circle(
      c,
      0,
      0,
      radius,
      "rgba(255,119,76," + 0.68 / (i * 0.14 + 1) + ")",
      1.6,
      a + 3.72,
      a + 5.23,
    );
  }
  c.restore();
  record(c, cx, cy, 384 + 124 * entry, f);
}
export function draw(c, f, dir, image) {
  c.imageSmoothingQuality = "high";
  if (f >= 660) return ident(c, f);
  if (f >= 630)
    return solarDisc(
      c,
      183 + f - 630,
      384 + 11 * ease((f - 630) / 29),
      960,
      960,
    );
  if (f >= 600 && f < 630) return ring(c, f);
  if (f >= 165 && f < 300) return guides(c, f);
  if (f >= 135 && f < 165) return ring(c, f);
  if (f < 45) {
    const k = (f + 5) / 53;
    return plate(
      c,
      image,
      1.128 - 0.066 * k,
      1160 + 10 * k,
      891 - 40 * k,
      x,
      y,
    );
  }
  if (f >= 45 && f < 105) {
    const t = (f - 45) / 66;
    return plate(
      c,
      image,
      1.141 + 0.048 * t,
      1176 + sin(t * 0.72) * 25,
      882 - 19 * t,
      x,
      y,
    );
  }
  return plate(c, image);
}
