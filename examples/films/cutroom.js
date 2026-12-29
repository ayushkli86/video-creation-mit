// An eight-second walkthrough. Every interface part and all 67 play frames
// come from the live studio (capture.js). Coordinates refer to the open matte.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadImage } from "@napi-rs/canvas";

const { sin, cos, PI, exp } = Math;
const sat = (n) => Math.max(0, Math.min(1, n));
const step = (x, start, end) => sat((x - start) / (end - start));
const smooth = (x, a, b) => 0.5 - 0.5 * cos(PI * step(x, a, b));
const settle = (x, a, b) => 1 - (1 - step(x, a, b)) ** 4;
const mix = (a, b, t) => a + (b - a) * t;
const tap = (n, at) => exp(-((n - at) ** 2) / 5);
let assets, layout;
const sprites = new Map();
async function asset(key) {
  if (sprites.has(key)) return sprites.get(key);
  const img = await loadImage(join(assets, key + ".png"));
  if (!key.startsWith("orbit") && !key.startsWith("bar")) sprites.set(key, img);
  return img;
}
function box(c, x, y, w, h, r) {
  c.beginPath();
  c.roundRect(x, y, w, h, r);
}
function halo(c, x, y, r, color) {
  const gradient = c.createRadialGradient(x, y, 0, x, y, r);
  gradient.addColorStop(0, color);
  gradient.addColorStop(1, color.slice(0, 7) + "00");
  c.fillStyle = gradient;
  c.fillRect(x - r, y - r, 2 * r, 2 * r);
}
// A fan of polished optical fibres. Each path is projected separately so the
// illuminated folds travel at different speeds in front of the deep field.
function field(c, f) {
  c.fillStyle = "#080c21";
  c.fillRect(0, 0, 1920, 1920);
  const t = f / 68;
  halo(c, 1620 + 200 * cos(t), 670, 1260, "#153f8ddd");
  halo(c, 458 + 310 * sin(t), 1440, 1290, "#251884de");
  c.save();
  c.translate(980, 968);
  c.rotate(-0.43 - 0.151 * sin(t * 0.71));
  for (let k = 0; k < 3; k++) {
    const flip = k === 1 ? -1 : 1;
    const phase = t * 0.74 + k * 1.52;
    c.save();
    c.scale(flip, flip);
    if (k === 2) c.translate(50, 396);
    const bend = 200 * sin(phase),
      lift = 220 * cos(t * 0.71 + k);
    const count = k === 2 ? 93 : 185;
    c.globalCompositeOperation = "screen";
    for (let i = 0; i < count; i++) {
      const d = i / (count - 1),
        a = d * 1.817 + phase;
      const cut = sin(d * PI) ** 1.4;
      const light =
        exp(-(((d - 0.18 - 0.09 * sin(phase)) * 14) ** 2)) +
        0.42 * exp(-(((d - 0.76 - 0.145 * cos(phase)) * 18) ** 2));
      const b = exp(-(((d - 0.511) * 7) ** 2));
      const opacity =
        (k === 2 ? 0.37 : 1) *
        (0.46 * light + 0.35 * b + 0.15 * cut + (i % 21 === 0 ? 0.34 : 0.009));
      c.globalAlpha = opacity;
      c.strokeStyle =
        light > 0.76
          ? "#91ffef"
          : b > 0.7
            ? "#a096ff"
            : d < 0.5
              ? "#287fc9"
              : "#4d45ba";
      c.lineWidth = light > 0.6 ? 2.45 : 1.55;
      c.beginPath();
      c.moveTo(-1800, 1270 - 520 * d + lift);
      c.bezierCurveTo(
        -721 + 320 * d,
        164 + 792 * d + bend,
        55 + 453 * d,
        1630 - 1214 * d + lift,
        721 + 370 * sin(a),
        160 + 121 * d + bend,
      );
      c.bezierCurveTo(
        1070 - 85 * d,
        -220 + lift - 362 * d,
        1380 - 200 * d,
        220 - 818 * d,
        1910,
        -240 - 780 * d,
      );
      c.stroke();
    }
    c.restore();
  }
  c.restore();
  halo(c, 1570, 1350 + 214 * sin(t), 570, "#32c3f945");
  halo(c, 755 + 305 * sin(t), 555 + 243 * cos(t * 0.88), 670, "#239cff4f");
}
function panel(c, w, h, r = 39, ink = "#0b0c0e") {
  c.save();
  c.shadowColor = "#020313c7";
  c.shadowBlur = 66;
  c.shadowOffsetY = 35;
  c.fillStyle = ink;
  box(c, -w / 2, -h / 2, w, h, r);
  c.fill();
  c.restore();
  const edge = c.createLinearGradient(-w / 2, -h / 2, w / 2, h / 2);
  edge.addColorStop(0, "#cdfaffaa");
  edge.addColorStop(0.15, "#dadfff44");
  edge.addColorStop(0.6, "#cedbff22");
  edge.addColorStop(1, "#acc2ff77");
  c.strokeStyle = edge;
  c.lineWidth = 2.2;
  c.stroke();
}
function image(c, img, x, y, w, r = 0, h = (w * img.height) / img.width) {
  c.save();
  box(c, x - w / 2, y - h / 2, w, h, r);
  c.clip();
  c.drawImage(img, x - w / 2, y - h / 2, w, h);
  c.restore();
}
function mouse(c, x, y, f, at, scale = 1) {
  const t = step(f, at, at + 15);
  c.save();
  c.translate(x, y);
  c.scale(scale, scale);
  if (t > 0 && t < 1) {
    const R = 20 + 92 * (1 - (1 - t) ** 3);
    c.strokeStyle = "#77ffdb";
    c.fillStyle = "#52eac4";
    c.lineWidth = 6 * (1 - t);
    c.beginPath();
    c.arc(0, 0, R, 0, PI * 2);
    c.globalAlpha = 0.22 * (1 - t);
    c.fill();
    c.globalAlpha = 0.92 * (1 - t);
    c.stroke();
  }
  c.globalAlpha = 1;
  c.rotate(-0.24);
  const k = 1 - 0.19 * tap(f, at);
  c.scale(k, k);
  c.beginPath();
  c.moveTo(-0.5, 2);
  c.quadraticCurveTo(0, -2, 4, 0);
  c.lineTo(59, 50);
  c.quadraticCurveTo(62, 54, 55, 55);
  c.lineTo(33, 56);
  c.lineTo(18, 75);
  c.quadraticCurveTo(15, 79, 13, 74);
  c.closePath();
  c.lineWidth = 5;
  c.lineJoin = "round";
  c.strokeStyle = "#101524";
  c.shadowColor = "#020412a6";
  c.shadowBlur = 13;
  c.shadowOffsetY = 6;
  c.stroke();
  c.fillStyle = "#ffffff";
  c.fill();
  c.restore();
}
// Enlarge the live input independently of its surrounding chrome. The whole
// underlying line, including the browser's selection, comes from the capture.
function focusLine(c, img, top, sample, weight, caret) {
  if (weight <= 0) return;
  c.save();
  c.globalAlpha = weight;
  c.translate(0, top);
  const k = 0.82 + 0.18 * weight;
  c.scale(k, k);
  panel(c, 897, 165, 31, "#1b1d1e");
  c.strokeStyle = "#86f7d8";
  c.lineWidth = 2.2;
  box(c, -448, -82, 896, 164, 31);
  c.stroke();
  c.drawImage(img, 17, sample, 430, 68, -407, -64, 812, 128);
  if (caret !== undefined) {
    c.fillStyle = "#77ffdc";
    c.fillRect(-407 + ((caret - 17) * 812) / 430, -46, 5.4, 92);
  }
  c.restore();
}
async function compose(c, f) {
  const n = Math.min(16, Math.max(1, Math.floor((f - 3) / 2.63) + 1));
  const open = settle(f, 0, 29),
    leave = step(f, 51, 59) ** 2;
  c.translate(1187 - 16 * open, 993 + 62 * (1 - open) - 230 * leave);
  c.rotate(-0.056 + 0.046 * open);
  const z = 0.907 + 0.058 * open + 0.024 * sin(f * 0.04) - 0.074 * leave;
  c.scale(z, z);
  panel(c, 886, 625, 49, "#0b0c0c");
  image(c, await asset("wordmark"), -218, -236, 330);
  const source = await asset("write" + n);
  image(c, source, 0, -5, 818, 39);
  focusLine(c, source, -100, 48, 1 * (1 - smooth(f, 44, 52)), layout.carets[n]);
  const x = -201,
    y = 227;
  const pulse = 1 - 0.04 * tap(f, 56);
  image(c, await asset("start"), x, y, 409 * pulse, 23);
  if (f > 26) {
    const m = smooth(f, 27, 53);
    mouse(
      c,
      510 - 622 * m,
      460 - 229 * m - 133 * sin(m * PI),
      f,
      56,
      smooth(f, 26, 34),
    );
  }
}
async function choose(c, f) {
  const arrive = settle(f, 57, 72),
    glide = smooth(f, 62, 86),
    shift = settle(f, 88, 103);
  const target = f < 88 ? "select" : "horizon";
  const lift = step(f, 112, 119) ** 2;
  c.translate(1176, 961 + 92 * (1 - arrive) - 196 * lift);
  const z = 0.98 - 0.074 * (1 - arrive) - 0.023 * tap(f, 88);
  c.scale(z, z);
  c.rotate(0.028 * (1 - arrive) - 0.035 * lift);
  c.save();
  c.translate(-6 - 85 * (1 - shift), -143 + 8 * shift);
  c.rotate(-0.08 * (1 - shift) + 0.02 * shift);
  panel(c, 368, 632, 34, "#141517");
  image(c, await asset(target + "Preview"), 0, 0, 338, 22);
  c.restore();

  c.save();
  c.translate(0, 255 + 12 * (1 - shift));
  panel(c, 888, 328, 40, "#151718");
  const grid = await asset(target);
  const width = 1245,
    h = (width * grid.height) / grid.width;
  const start = mix(-410, 410 - width, glide);
  c.save();
  box(c, -411, -140, 822, 280, 17);
  c.clip();
  image(c, grid, start + width / 2, 0, width, 0, h);
  c.restore();
  const x = start + width * layout.target[0],
    y = (layout.target[1] - 0.5) * h;
  const sweep = smooth(f, 57, 86);
  mouse(
    c,
    mix(-305, x, sweep),
    mix(161, y, sweep) - 81 * sin(sweep * PI),
    f,
    88,
    0.95 * (1 - smooth(f, 102, 115)),
  );
  c.restore();
}
async function rewrite(c, f) {
  const t = settle(f, 119, 135),
    lift = step(f, 165, 173) ** 2;
  const n = Math.floor(6 * step(f, 142, 155));
  const changing = n > 0;
  const copy = changing ? "edit" + n : f >= 133 ? "highlight" : "line";
  const pic = changing ? "text" + n : "horizonPreview";
  c.translate(1177, 976);
  c.save();
  c.translate(20 * (1 - t), -139 + 100 * lift);
  c.rotate(0.028 * (1 - t));
  panel(c, 366, 631, 34, "#141517");
  image(c, await asset(pic), 0, 0, 338, 22);
  c.restore();
  c.save();
  c.translate(0, 228 + 103 * (1 - t) + 415 * lift);
  c.rotate(0.045 * (1 - t));
  const z = 0.946 + 0.025 * t;
  c.scale(z, z);
  panel(c, 885, 389, 41, "#141617");
  const line = await asset(copy);
  image(c, line, 0, 0, 809, 3);
  focusLine(c, line, -5, 112, settle(f, 119, 128) * (1 - smooth(f, 161, 171)));
  const m = smooth(f, 119, 133);
  const mx = mix(210, -270, m),
    my = mix(187, 3, m) - 76 * sin(PI * m);
  mouse(c, mx, my, f, 133, 0.93 * (1 - smooth(f, 134, 144)));
  c.restore();
}
async function play(c, f) {
  const age = f - 173;
  const zoom = smooth(age, 7, 48);
  const monitor = await asset("monitor");
  const orbit = await asset("orbit" + age);
  c.translate(1178 + 19 * (1 - zoom), 968 - 10 * zoom);
  const w = 691 + 39 * settle(age, 0, 13);
  const h = (w * monitor.height) / monitor.width;
  const [x, y, sw, sh] = layout.screen;
  const [px, py, pw, ph] = layout.play;
  const [bx, by, bw, bh] = layout.bar;
  c.save();
  c.globalAlpha = 1 - smooth(age, 7, 17);
  const k = 1 + 0.09 * zoom;
  c.scale(k, k);
  panel(c, w + 2, h + 2, 29);
  image(c, monitor, 0, 0, w, 27);
  if (age < 18) {
    image(
      c,
      await asset("bar" + age),
      w * (bx + bw / 2 - 0.5),
      h * (by + bh / 2 - 0.5),
      bw * w,
      0,
      bh * h,
    );
    mouse(
      c,
      w * (px + pw / 2 - 0.5),
      h * (py + ph / 2 - 0.5),
      age,
      0,
      0.91 * (1 - smooth(age, 1, 13)),
    );
  }
  c.restore();
  c.save();
  const target = 1102 + 18 * step(age, 36, 66);
  const width = mix(w * sw + 1, target, zoom),
    height = mix(h * sh + 1, (target * 16) / 9, zoom);
  const cx = w * (x + sw / 2 - 0.5) * (1 - zoom),
    cy = h * (y + sh / 2 - 0.5) * (1 - zoom);
  c.translate(cx, cy);
  const r = (13 + 29 * zoom) * (1 - smooth(age, 31, 45));
  if (zoom > 0) panel(c, width + 3, height + 3, r + 2);
  image(c, orbit, 0, 0, width, r, height);
  c.restore();
}
export async function draw(c, f, directory) {
  if (assets !== directory) {
    assets = directory;
    sprites.clear();
    layout = JSON.parse(readFileSync(join(assets, "layout.json")));
  }
  c.imageSmoothingQuality = "high";
  field(c, f);
  c.save();
  if (f < 57) await compose(c, f);
  else if (f < 119) await choose(c, f);
  else if (f < 173) await rewrite(c, f);
  else await play(c, f);
  c.restore();
}
