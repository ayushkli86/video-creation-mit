// Pulso. An original two-colour club poster, record, deck and printed sleeve.
import { createCanvas } from "@napi-rs/canvas";

const tau = Math.PI * 2;
const { floor, cos, sin, pow } = Math;
const ink = "#101110",
  paper = "#f4efda",
  red = "#ff461e",
  lime = "#dfff30";
let seed = 4059;
const random = () =>
  (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
function circle(c, x, y, r, color, width = 0) {
  c.beginPath();
  c.arc(x, y, r, 0, tau);
  if (width) {
    c.strokeStyle = color;
    c.lineWidth = width;
    c.stroke();
  } else {
    c.fillStyle = color;
    c.fill();
  }
}
function rect(c, x, y, w, h, color, r = 0) {
  c.fillStyle = color;
  if (r) {
    c.beginPath();
    c.roundRect(x, y, w, h, r);
    c.fill();
  } else c.fillRect(x, y, w, h);
}
function flare(c, x, y, r, spikes, color, inner = 0.6) {
  c.beginPath();
  for (let i = 0; i < spikes * 2; i++) {
    const a = (tau * i) / (2 * spikes),
      length = i % 2 ? r : r * inner;
    c.lineTo(x + length * cos(a), y + length * sin(a));
  }
  c.closePath();
  c.fillStyle = color;
  c.fill();
}
function icon(c, x, y, scale, color) {
  c.save();
  c.translate(x, y);
  c.rotate(-0.27);
  c.scale(scale, scale);
  for (let i = 0; i < 8; i++) {
    c.rotate(tau / 8);
    c.beginPath();
    c.moveTo(0, -14);
    c.bezierCurveTo(62, -55, 19, -115, -17, -100);
    c.bezierCurveTo(14, -91, -35, -42, 0, -14);
    c.fillStyle = color;
    c.fill();
  }
  c.restore();
}
const noise = createCanvas(960, 960);
const n = noise.getContext("2d"),
  px = n.createImageData(960, 960);
for (let i = 0; i < px.data.length; i += 4) {
  const b = random() > 0.37 ? 0 : 255;
  px.data[i] = px.data[i + 1] = px.data[i + 2] = b;
  px.data[i + 3] = floor(27 * random() ** 3);
}
n.putImageData(px, 0, 0);
for (let i = 0; i < 3900; i++) {
  const x = random() * 960,
    y = random() * 960;
  rect(
    n,
    x,
    y,
    1 + random() ** 6 * 5,
    0.25 + random(),
    i % 4 ? "#04060433" : "#fff7ee44",
  );
}

const vinyl = createCanvas(1344, 1344);
const v = vinyl.getContext("2d");
v.translate(672, 672);
circle(v, 0, 0, 667, "#080908");
const tone = v.createConicGradient(0.21, 0, 0);
for (let i = 0; i < 2; i++) {
  for (const [t, color] of [
    [0, "#080909"],
    [0.12, "#1f1f22"],
    [0.27, "#494a45"],
    [0.33, "#272824"],
    [0.53, "#0a0b0c"],
    [0.83, "#141317"],
    [1, "#080909"],
  ])
    tone.addColorStop((i + t) / 2, color);
}
circle(v, 0, 0, 658, tone);
for (let i = 0; i < 151; i++) {
  const r = 227 + i * 2.813;
  const light = i % 17 < 2;
  circle(
    v,
    0,
    0,
    r,
    light ? "#faffed50" : i % 3 ? "#080909b5" : "#e6e9d636",
    light ? 1.87 : 1.04,
  );
}
for (const r of [223, 278, 363, 495, 603, 650, 661]) {
  circle(v, 0, 0, r, "#090a0b", r === 223 ? 5.8 : 3.1);
  circle(v, 0, 0, r + 2, "#f1f5ff62", 1.3);
}
for (let i = 0; i < 950; i++) {
  const a = random() * tau;
  v.beginPath();
  v.arc(0, 0, 232 + random() * 403, a, a + random() ** 2 * 0.23);
  v.lineWidth = 0.2 + random();
  v.strokeStyle = "#f1f3dc28";
  v.stroke();
}
export function record(c, x, y, r, f, color = red, mark = ink) {
  c.save();
  c.translate(x, y);
  c.scale(r / 667, r / 667);
  c.save();
  c.shadowColor = "#04030086";
  c.shadowOffsetX = 12;
  c.shadowOffsetY = 28;
  c.shadowBlur = 23;
  circle(c, 0, 0, 662, ink);
  c.restore();
  c.save();
  c.rotate(0.041 * sin(f * 0.056));
  c.drawImage(vinyl, -672, -672);
  c.restore();
  // 45 rpm. The highlights are fixed to the lights, the label turns with the spindle.
  c.rotate((tau * f) / 40);
  circle(c, 0, 0, 204, color);
  circle(c, 0, 0, 193, mark, 3.8);
  circle(c, 0, 0, 170, mark, 1.8);
  for (let i = 0; i < 44; i++) {
    c.rotate(tau / 44);
    rect(c, -2, 172, 3, i % 4 ? 7 : 16, mark);
  }
  icon(c, 0, 0, 1.53, mark);
  circle(c, 0, 0, 25, color);
  circle(c, 0, 0, 14.4, ink);
  circle(c, -1, -1, 9.3, paper);
  c.restore();
}

function deck(c, f, u, beat) {
  c.save();
  c.translate(1174, 1064);
  c.rotate(-0.224 + 0.091 * u);
  const a = 0.87 + 0.24 * u + 0.013 * beat;
  c.scale(a, a);
  rect(c, -782, -623, 1564, 1254, ink, 65);
  rect(c, -774, -632, 1548, 1230, paper, 63);
  rect(c, -744, -603, 1488, 1168, ink, 54);
  rect(c, -737, -596, 1474, 1154, red, 48);
  for (const x of [-686, 678]) {
    for (const y of [-540, 506]) {
      circle(c, x, y, 16, ink);
      circle(c, x, y, 10, paper);
      rect(c, x - 2, y - 9, 4, 18, ink);
    }
  }
  circle(c, -111, -18, 564, ink);
  circle(c, -111, -18, 544, paper, 2);
  c.save();
  c.translate(-111, -18);
  c.rotate(f * 0.16);
  for (let i = 0; i < 116; i++) {
    c.rotate(tau / 116);
    rect(c, -8, -550, 12, 16, paper);
  }
  c.restore();
  for (let i = 0; i < 32; i++)
    rect(c, 570, 99 + i * 10, i % 4 === 0 ? 36 : 20, 3.8, ink);
  rect(c, 623, 82, 12, 336, ink);
  rect(c, 579, 175 + u * 137, 100, 51, ink, 7);
  rect(c, 583, 198 + u * 137, 92, 5, paper);
  rect(c, -661, 409, 122, 89, ink, 12);
  rect(c, -647, 422, 94, 58, beat > 0.4 ? lime : paper, 4);
  record(c, -111, -18, 516, f, lime);
  circle(c, 532, -349, 158, ink);
  circle(c, 532, -349, 136, red);
  circle(c, 532, -349, 119, ink);
  c.translate(532, -349);
  c.rotate(0.05 + 0.56 * (1 - (1 - Math.min(1, u * 2.2)) ** 3) + 0.062 * u);
  for (const [width, color] of [
    [46, ink],
    [30, paper],
    [7, "#77796c"],
  ]) {
    c.strokeStyle = color;
    c.lineWidth = width;
    c.lineCap = "round";
    c.beginPath();
    c.moveTo(0, -144);
    c.lineTo(0, 370);
    c.bezierCurveTo(0, 511, 119, 491, 121, 589);
    c.lineTo(121, 648);
    c.stroke();
  }
  rect(c, -51, -188, 102, 131, ink, 23);
  for (let i = 0; i < 6; i++) rect(c, -47, -169 + i * 16, 94, 4, paper);
  rect(c, 76, 571, 90, 159, ink, 12);
  rect(c, 87, 581, 68, 124, red, 8);
  rect(c, 113, 708, 13, 35, paper);
  circle(c, 0, 0, 56, paper);
  circle(c, 0, 0, 27, ink);
  c.restore();
}
function burst(c, f, u, beat) {
  rect(c, 0, 0, 1920, 1920, ink);
  const x = 1183 + 49 * sin(u * 6),
    y = 1003;
  c.save();
  c.translate(x, y);
  c.rotate(u * 0.46);
  const count = 21 + floor(u * 4) * 3;
  for (let i = 0; i < count; i++) {
    c.rotate(tau / count);
    c.beginPath();
    c.moveTo(0, 0);
    c.lineTo(-117, 1720);
    c.lineTo(91, 1720);
    c.fillStyle = i % 2 ? paper : lime;
    c.fill();
  }
  c.restore();
  // Offset-print rosettes move in dotted time against the 45 rpm label.
  for (let i = 4; i >= 0; i--) {
    const r = 155 + i * 94 + 50 * beat;
    c.save();
    c.translate(x, y);
    c.rotate(0.018 * f * (i % 2 ? 1 : -1));
    flare(
      c,
      0,
      0,
      r,
      18,
      [ink, red, ink, lime, red][i],
      0.76 + 0.06 * sin(f * 0.14 + i),
    );
    c.restore();
  }
  record(c, x, y, 220 + 90 * (1 - u), f, paper, ink);
}
function sleeve(c, f, u, beat) {
  const eased = 1 - (1 - u) ** 5;
  c.save();
  c.translate(1128 + 93 * (1 - eased), 1101);
  c.rotate(-0.29 + 0.106 * eased + 0.065 * u);
  const size = 827;
  record(c, 287 * eased, -143 * eased, 402, f, lime);
  c.shadowColor = "#05110666";
  c.shadowOffsetX = 13;
  c.shadowOffsetY = 35;
  c.shadowBlur = 32;
  c.translate(-119 * eased, 33);
  rect(c, -size / 2, -size / 2, size, size, paper);
  c.shadowColor = "transparent";
  rect(c, -size / 2 + 16, -size / 2 + 16, size - 32, size - 32, ink);
  rect(c, -size / 2 + 21, -size / 2 + 21, size - 42, size - 42, red);
  c.save();
  c.beginPath();
  c.rect(-size / 2 + 25, -size / 2 + 25, size - 50, size - 50);
  c.clip();
  c.rotate(0.52 * eased + 0.08 * beat);
  for (let k = 0; k < 11; k++) {
    const r = 460 - 26 * k;
    c.beginPath();
    for (let i = 0; i <= 200; i++) {
      const a = (i / 200) * tau;
      const t = r * (0.86 + 0.234 * sin(a * 7 + 0.32 * k + u * 1.77));
      c.lineTo(t * cos(a), t * sin(a));
    }
    c.closePath();
    c.strokeStyle = ink;
    c.lineWidth = 9.6;
    c.stroke();
  }
  c.restore();
  circle(c, 0, 0, 181, ink);
  circle(c, 0, 0, 168, lime);
  icon(c, 0, 0, 1.492, ink);
  rect(c, -387, -387, 94, 98, paper);
  c.save();
  c.translate(-340, -336);
  c.rotate(0.5 * u);
  flare(c, 0, 0, 40, 9, ink, 0.47);
  c.restore();
  rect(c, 177, 308, 210, 79, paper);
  for (let x = 187; x < 377; x += 7)
    rect(c, x, 317, ((x * 31) % 11) * 0.4 + 1, 60, ink);
  c.restore();
}
export function draw(c, f) {
  const beat = pow(1 - (f % 15) / 15, 4);
  const base = f < 45 ? lime : f < 105 ? paper : f < 165 ? ink : lime;
  rect(c, 0, 0, 1920, 1920, base);
  if (f < 45) {
    const u = f / 45;
    c.save();
    c.translate(1226, 1090);
    c.rotate(0.6 * u - 0.3);
    for (let k = 0; k < 36; k++) {
      const r = 618 + k * 31 + (f % 15) * 1.77;
      c.beginPath();
      for (let i = 0; i <= 226; i++) {
        const a = (tau * i) / 226,
          t = r * (0.96 + 0.092 * Math.cos(a * 7 + u * 2 + k * 0.07));
        c.lineTo(t * cos(a), t * sin(a));
      }
      c.closePath();
      c.strokeStyle = ink;
      c.lineWidth = 6.9 + 3.46 * sin(k * 0.5);
      c.stroke();
    }
    c.restore();
    const r = 482 + 211 * (1 - u) ** 3 + beat * 27;
    record(c, 1215, 1084, r, f, red, ink);
    c.save();
    c.translate(1540, 862);
    c.rotate(-0.39 + u * 1.2);
    flare(c, 0, 0, 125 + 18 * beat, 17, paper, 0.67);
    circle(c, 0, 0, 67, red);
    circle(c, 0, 0, 46, ink, 6);
    circle(c, 0, 0, 14, ink);
    c.restore();
  } else if (f < 105) {
    for (let i = 0; i < 35; i++) {
      c.save();
      c.translate(260, 1050);
      c.rotate(0.0061 * f + (tau * i) / 35);
      rect(c, 110, 0, 1990, 20, ink);
      c.restore();
    }
    deck(c, f, (f - 45) / 60, beat);
  } else if (f < 165) burst(c, f, (f - 105) / 60, beat);
  else {
    c.save();
    c.rotate(-0.22);
    for (let i = 0; i < 17; i++) {
      const x = -1300 + i * 231 + f * 2.7;
      rect(c, x, 0, 100, 2480, i % 3 === 0 ? red : paper);
    }
    c.restore();
    sleeve(c, f, (f - 165) / 75, beat);
  }
  c.save();
  c.globalAlpha = 0.77;
  c.drawImage(noise, -8, -8, 1940, 1940);
  c.restore();
}
