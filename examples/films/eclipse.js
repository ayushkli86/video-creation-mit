// A time-compressed, non-scale illustration. No observational footage.
// Coastline rings in tenths of degrees from Natural Earth 1:110m Land,
// public domain, https://www.naturalearthdata.com/downloads/110m-physical-vectors/110m-land/
import { createCanvas } from "@napi-rs/canvas";
import { readFileSync } from "node:fs";

const { sin, cos, sqrt, abs, atan2, asin, floor, exp, PI, max, min, pow } =
  Math;
const tau = 2 * PI;
const clamp = (t) => min(1, max(0, t));
const ease = (t) => clamp(t) ** 2 * (3 - 2 * clamp(t));
let seed = 797;
const random = () =>
  (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
function disc(c, x, y, r, fill) {
  c.beginPath();
  c.arc(x, y, r, 0, tau);
  c.fillStyle = fill;
  c.fill();
}
function glow(c, x, y, r, ramp) {
  const g = c.createRadialGradient(x, y, 0, x, y, r);
  for (const [stop, color] of ramp) g.addColorStop(stop, color);
  disc(c, x, y, r, g);
}
function texture(size, render) {
  const plane = createCanvas(size, size),
    ctx = plane.getContext("2d");
  ctx.translate(size * 0.5, size * 0.5);
  render(ctx, size * 0.5);
  return plane;
}
function stamp(c, source, x, y, r, rot = 0) {
  c.save();
  c.translate(x, y);
  c.rotate(rot);
  c.drawImage(source, -r, -r, r * 2, r * 2);
  c.restore();
}
const noise = Float32Array.from({ length: 65536 }, random);
function n(x, y) {
  const ix = floor(x),
    iy = floor(y);
  const a = ease(x - ix),
    b = ease(y - iy);
  const X = ix & 255,
    Y = (iy & 255) << 8,
    dx = (ix + 1) & 255,
    dy = ((iy + 1) & 255) << 8;
  return (
    (noise[X | Y] * (1 - a) + noise[dx | Y] * a) * (1 - b) +
    (noise[X | dy] * (1 - a) + noise[dx | dy] * a) * b
  );
}
function fog(x, y) {
  let oct = 0;
  for (let i = 0, k = 0.54; i < 6; i++, k *= 0.51) {
    oct += k * n(x, y);
    const v = x * 1.65 + y * 1.29;
    y = y * 1.65 - x * 1.29;
    x = v;
  }
  return oct;
}
const stars = texture(2032, (c, r) => {
  c.fillStyle = "#03060f";
  c.fillRect(-r, -r, 2 * r, 2 * r);
  for (let i = 0; i < 950; i++) {
    const x = (random() - 0.5) * r * 2,
      y = x * 0.37 + (0.5 - random()) * r;
    glow(c, x, y, random() * 268, [
      [0, "#3260b508"],
      [1, "#11224e00"],
    ]);
  }
  for (let i = 0; i < 3700; i++) {
    const x = (random() - 0.5) * 2 * r,
      y = (random() - 0.5) * 2 * r;
    const t = random();
    c.globalAlpha = 0.13 + 0.63 * random();
    disc(
      c,
      x,
      y,
      0.26 + t ** 7 * 1.59,
      ["#7586af", "#eddbbf", "#c5defe", "#ffffff"][i % 4],
    );
    if (t > 0.978)
      glow(c, x, y, 16, [
        [0, "#c6e7ff71"],
        [0.4, "#618be823"],
        [1, "#0c52ff00"],
      ]);
  }
});
const photosphere = texture(1120, (c, r) => {
  const raw = c.createImageData(2 * r, 2 * r);
  for (let y = -r; y < r; y++)
    for (let x = -r; x < r; x++) {
      const d = (x * x + y * y) / (r * r);
      if (d > 1) continue;
      const depth = sqrt(1 - d),
        u = x / 106,
        v = y / 106;
      const relief = fog(u + 12, v - 42);
      const line = fog(u * 7 + 6 * relief, v * 5 + 4 * relief);
      const small = fog(u * 20 + 3 * line, v * 20 - 2 * line);
      const s = clamp(
        0.24 * depth +
          0.17 +
          0.49 * relief +
          0.32 * (line - 0.5) +
          0.66 * (small - 0.5) +
          0.22 * (random() - 0.5),
      );
      const k = 4 * ((y + r) * 2 * r + x + r);
      raw.data[k] = 220 + 63 * s;
      raw.data[k + 1] = 48 + 146 * s;
      raw.data[k + 2] = 2 + 76 * s ** 2;
      raw.data[k + 3] = 255;
    }
  c.putImageData(raw, 0, 0);
  glow(c, 0, 0, r, [
    [0, "#fff3845f"],
    [0.8, "#ffbe1705"],
    [0.98, "#ff482102"],
    [1, "#fffbc291"],
  ]);
});

const lunar = texture(950, (c, r) => {
  const b = c.createLinearGradient(-r, 0, r, -r / 3);
  b.addColorStop(0, "#eee4bc");
  b.addColorStop(0.24, "#b6aca1");
  b.addColorStop(0.52, "#635e5d");
  b.addColorStop(0.62, "#242632");
  b.addColorStop(1, "#060a16");
  disc(c, 0, 0, r - 1, b);
  c.clip();
  for (let i = 0; i < 4220; i++) {
    const x = (random() - 0.5) * 2 * r,
      y = (random() - 0.5) * 2 * r;
    const rad = random() ** 9 * 43 + random() * 11;
    c.globalAlpha = random() * 0.48;
    disc(c, x, y, rad, "#1d202856");
    disc(c, x + 2, y, rad * 0.91, "#f7f5e826");
    disc(c, x + 1, y, rad * 0.81, "#080e185a");
  }
  c.globalAlpha = 1;
  glow(c, 0, 0, r, [
    [0, "#00052019"],
    [0.82, "#13141323"],
    [1, "#0d162a66"],
  ]);
});
const land = createCanvas(1800, 900);
const mask = land.getContext("2d");
mask.fillStyle = "#fff";
const rings = JSON.parse(readFileSync(new URL("./land.json", import.meta.url)));
for (const ring of rings) {
  mask.beginPath();
  for (const [x, y] of ring) mask.lineTo(900 + x / 2, 450 - y / 2);
  mask.closePath();
  mask.fill();
}
const map = mask.getImageData(0, 0, 1800, 900).data;
function globe() {
  const R = 367,
    plane = createCanvas(2 * R, 2 * R),
    c = plane.getContext("2d");
  const data = c.createImageData(R * 2, R * 2),
    o = data.data;
  for (let j = 0; j < R * 2; j++)
    for (let i = 0; i < R * 2; i++) {
      const x = (i - R) / R,
        y = (j - R) / R,
        r = x * x + y * y;
      if (r > 1) continue;
      const z = sqrt(1 - r),
        lon = atan2(x, z) + 0.196,
        lat = asin(y);
      const u = floor((lon / tau + 0.5) * 1800),
        v = floor((lat / PI + 0.5) * 900);
      const ground = map[4 * (u + 1800 * v) + 3] / 255;
      const d = clamp(0.48 - 1.11 * x + 0.09 * z),
        edge = pow(1 - z, 3) * 0.95;
      const hue = fog(lon * 4, lat * 4 + 77);
      const sand = clamp(0.96 - abs(lat + 0.39) * 2.21 + (hue - 0.5) * 2.4);
      const cloud = ease(
        (fog(lon * 10 + hue * 3.94, lat * 18 + 1.6 * hue) - 0.51) * 5,
      );
      const rgba = [
        12 + ground * (41 + 119 * sand),
        41 + ground * (36 + 60 * sand) + hue * 15,
        88 + ground * (-27 + 21 * sand) + hue * 34,
      ];
      const off = 4 * (i + j * 2 * R);
      for (let k = 0; k < 3; k++) {
        const channel = (rgba[k] * (1 - cloud * 0.79) + cloud * 172) * d;
        o[off + k] =
          channel +
          [106, 193, 245][k] * edge * (0.5 + 0.5 * d) +
          [4, 10, 22][k];
      }
      o[off + 3] = 255;
    }
  c.putImageData(data, 0, 0);
  return plane;
}
const earth = globe();
const corona = texture(2420, (c, r) => {
  // Polar streamers, narrow magnetic loops and warm prominences. The coronal
  // light is a separate exposure from the solar disc.
  const R = 480;
  glow(c, 0, 0, r, [
    [0, "#ff5e0000"],
    [0.365, "#ffb63d40"],
    [0.399, "#ffe7b0fa"],
    [0.412, "#fff6cab8"],
    [0.443, "#e8e5ee6a"],
    [0.54, "#91b8ff32"],
    [0.77, "#93a9de13"],
    [1, "#36448300"],
  ]);
  c.globalCompositeOperation = "lighter";
  for (let i = 0; i < 26000; i++) {
    const a = random() * tau;
    const energy = n(cos(a) * 9 + 28, sin(a) * 9 + 75);
    const reach =
      R * (0.08 + random() ** 3 * (0.41 + abs(cos(a - 0.3)) * 0.75) * energy);
    c.save();
    c.rotate(a);
    c.strokeStyle = ["#ffb95714", "#c7dcff0f", "#ffede819"][i % 3];
    c.lineWidth = 0.21 + random() * 1.23;
    c.beginPath();
    c.moveTo(R - 2, 0);
    c.quadraticCurveTo(
      R + reach * 0.49,
      reach * 0.18 * sin(a * 8),
      R + reach,
      reach * (0.32 * sin(a * 3) + 0.19 * (random() - 0.5)),
    );
    c.stroke();
    c.restore();
  }
  for (let i = 0; i < 1280; i++) {
    const a = random() * tau;
    c.save();
    c.rotate(a);
    c.strokeStyle = "#ff520a57";
    c.lineWidth = random() * 2 + 0.35;
    const length = 3 + pow(n(cos(a) * 17, sin(a) * 17), 5) * 120;
    c.beginPath();
    c.moveTo(R, 0);
    c.bezierCurveTo(R + length, -9, R + length, 28, R, 35);
    c.stroke();
    c.restore();
  }
});
function light(c, x, y, energy) {
  c.save();
  c.globalCompositeOperation = "lighter";
  c.globalAlpha = energy;
  glow(c, x, y, 439, [
    [0, "#ffffff"],
    [0.044, "#fffbd9fc"],
    [0.123, "#ffccaac6"],
    [0.317, "#ff833953"],
    [0.58, "#ff71041b"],
    [1, "#e4360200"],
  ]);
  c.translate(x, y);
  for (const [angle, squash, alpha] of [
    [0, 0.01, 0.46],
    [0.07, 0.037, 0.39],
    [-0.483, 0.052, 0.25],
    [1.5, 0.1, 0.42],
  ]) {
    c.save();
    c.rotate(angle);
    c.scale(1, squash);
    c.globalAlpha = energy * alpha;
    glow(c, 0, 0, 672, [
      [0, "#ffffff"],
      [0.13, "#fffdda"],
      [1, "#f7ac5100"],
    ]);
    c.restore();
  }
  c.restore();
}

export function totality(c, f, opening) {
  const t = opening ? f / 55 : (f - 173) / 66;
  const r = opening ? 406 + 134 * (1 - t) ** 2 : 340 + 54 * t;
  const x = 1176 + sin(t * 0.72) * 25,
    y = opening ? 900 + 21 * t : 882 - 19 * t;
  const crescent = opening
    ? 0.72 - 0.64 * ease(t)
    : 0.161 * (1 - ease(t * 2.7));
  const angle = opening ? -0.64 : -0.53;
  c.save();
  c.translate(x, y);
  const energy = opening ? 0.57 : 1;
  c.globalAlpha = energy;
  stamp(c, corona, 0, 0, r * (1210 / 480), -0.063 + t * 0.13);
  c.globalAlpha = 1;
  stamp(c, photosphere, 0, 0, r, t * 0.28);
  const cx = -cos(angle) * r * crescent,
    cy = -sin(angle) * r * crescent;
  disc(c, cx, cy, r * 1.005, "#02040a");
  glow(c, cx, cy, r, [
    [0, "#0f121623"],
    [0.85, "#00000023"],
    [1, "#17151f74"],
  ]);
  const ring = opening ? 0.42 + 0.42 * t : clamp(1.13 - t * 2.7);
  light(c, r * cos(angle), r * sin(angle), ring);
  c.restore();
}

function diagram(c, f) {
  const t = clamp((f - 55) / 61),
    pull = clamp((f - 116) / 56);
  const q = 1 - (1 - pull) ** 4;
  const offset = (1 - ease(t)) * -209;
  c.save();
  c.translate(1224 + 41 * (1 - q), 882 + 49 * (1 - q));
  c.rotate(0.42 + 0.15 * (1 - t) - q * 0.038);
  const zoom = 1.32 - 0.09 * t - 0.33 * q;
  c.scale(zoom, zoom);
  c.strokeStyle = "#86b2cd56";
  c.lineWidth = 1.35;
  c.setLineDash([6, 9]);
  c.beginPath();
  c.arc(317, 0, 317, PI * 0.49, PI * 1.52);
  c.stroke();
  c.setLineDash([]);
  const sunX = -390,
    earthX = 317,
    rs = 169,
    rm = 78,
    re = 192;
  const moonX = earthX - sqrt(earthX ** 2 - offset ** 2);
  const axis = atan2(offset, moonX - sunX);
  c.save();
  c.translate(moonX, offset);
  c.rotate(axis);
  const distance = Math.hypot(moonX - sunX, offset);
  const length = (rm * distance) / (rs - rm);
  const outer = rm + (length * (rs + rm)) / distance;
  const warm = c.createLinearGradient(-distance, 0, length, 0);
  warm.addColorStop(0, "#fc9e4735");
  warm.addColorStop(0.58, "#fbbb621a");
  warm.addColorStop(1, "#ff9b2802");
  const sector = (x, r0, x2, r1, fill, stroke) => {
    c.beginPath();
    c.moveTo(x, -r0);
    c.lineTo(x2, -r1);
    c.lineTo(x2, r1);
    c.lineTo(x, r0);
    c.closePath();
    c.fillStyle = fill;
    c.fill();
    if (stroke) {
      c.strokeStyle = stroke;
      c.lineWidth = 1.36;
      c.stroke();
    }
  };
  sector(-distance, rs, 0, rm, warm, "#eeb879ab");
  c.restore();
  // Composite the cone behind the planet. Intersect the centre ray with
  // its illuminated limb to locate the shadow on the surface.
  c.save();
  c.translate(moonX, offset);
  c.rotate(axis);
  sector(0, rm, length, outer, "#080d2524");
  sector(0, rm, length, 0, "#030714bc", "#e0ecffae");
  c.restore();
  glow(c, earthX, 0, re * 1.39, [
    [0, "#15336900"],
    [0.7, "#72d5fffa"],
    [0.73, "#47bdffb7"],
    [0.82, "#1479f533"],
    [1, "#1f47fe00"],
  ]);
  stamp(c, earth, earthX, 0, re, -0.31 + 0.075 * t + 0.123 * pull);
  const delta = earthX - moonX;
  const depth = delta * cos(axis) - offset * sin(axis);
  const perp = -offset * cos(axis) - delta * sin(axis);
  if (abs(perp) < re) {
    const d = depth - sqrt(re ** 2 - perp ** 2);
    const u = moonX + cos(axis) * d,
      v = offset + sin(axis) * d;
    c.save();
    c.beginPath();
    c.arc(earthX, 0, re, 0, tau);
    c.clip();
    glow(c, u + 24, v, 125, [
      [0, "#020410ff"],
      [0.285, "#020410fc"],
      [0.392, "#060b22bf"],
      [1, "#0a0c1a00"],
    ]);
    c.restore();
  }
  stamp(c, corona, sunX, 0, rs * 2.52, t * 0.048);
  stamp(c, photosphere, sunX, 0, rs, 0.127 * t);
  glow(c, sunX, 0, rs * 1.52, [
    [0, "#ffe37e35"],
    [0.644, "#ffa65f5c"],
    [1, "#ff740000"],
  ]);
  stamp(c, lunar, moonX, offset, rm, axis);
  if (q > 0.4) {
    c.globalAlpha = ease((q - 0.4) * 2.5);
    c.strokeStyle = "#fdbd68";
    c.lineWidth = 2.2;
    const pulse = 85 + (1 - pow(1 - pull, 2)) * 20;
    c.beginPath();
    c.arc(earthX - re + 12, 0, pulse, 0, tau);
    c.stroke();
    c.beginPath();
    c.moveTo(earthX - re + 12, pulse);
    c.lineTo(earthX - re + 12, pulse + 42);
    c.lineTo(earthX - re - 62, pulse + 82);
    c.stroke();
    disc(c, earthX - re - 62, pulse + 82, 5, "#fdbd68");
  }
  c.restore();
}

export function firmament(c, f) {
  stamp(c, stars, 960 + f * 0.115, 960, 1048, 0.021 * sin(f * 0.009));
}

export function draw(c, f) {
  firmament(c, f);
  if (f < 55 || f >= 173) totality(c, f, f < 55);
  else diagram(c, f);
}
