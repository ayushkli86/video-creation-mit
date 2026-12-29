// Camera-ready packaging for the fictional Cítrica soda. These textures are
// printed onto model geometry, never onto the final video.
import { createCanvas, GlobalFonts } from "@napi-rs/canvas";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const dir = process.argv[2];
const path = fileURLToPath(
  new URL("../../node_modules/@fontsource/", import.meta.url),
);
for (const [file, alias] of [
  ["fraunces/files/fraunces-latin-900-italic", "Zest"],
  ["space-grotesk/files/space-grotesk-latin-700-normal", "Grotesk"],
  ["ibm-plex-mono/files/ibm-plex-mono-latin-400-normal", "Mono"],
])
  GlobalFonts.registerFromPath(join(path, file + ".woff2"), alias);
const label = createCanvas(3600, 2400);
const ctx = label.getContext("2d");
const tau = Math.PI * 2;
const cream = "#fff7d8",
  tomato = "#e33209",
  orange = "#ff7614",
  yellow = "#ffc23d";
let seed = 237;
const rand = () =>
  (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
function circle(c, x, y, r, color) {
  c.fillStyle = color;
  c.beginPath();
  c.arc(x, y, r, 0, tau);
  c.fill();
}
function print(str, y, size, col = cream, family = "Grotesk", maxWidth = 1080) {
  ctx.fillStyle = col;
  ctx.font = size + "px " + family;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const length = ctx.measureText(str).width;
  ctx.save();
  ctx.scale(Math.min(1, maxWidth / length), 1);
  ctx.fillText(str, 0, y);
  ctx.restore();
}
ctx.fillStyle = tomato;
ctx.fillRect(0, 0, 3600, 2400);
ctx.translate(1800, 0);
for (let i = 0; i < 38; i++) {
  const a = (tau * i) / 38,
    b = a + tau / 76;
  ctx.beginPath();
  ctx.moveTo(0, 1480);
  for (const u of [a, b])
    ctx.lineTo(4000 * Math.cos(u), 1480 + 4000 * Math.sin(u));
  ctx.fillStyle = "#f44506";
  ctx.fill();
}
for (let i = 0; i < 6; i++) {
  ctx.beginPath();
  ctx.moveTo(-1800, 2380);
  for (let x = -1800; x <= 1800; x += 5) {
    const y =
      1620 +
      170 * Math.sin((x * tau) / 1800 - 0.92) +
      i * 93 +
      55 * Math.cos((x * tau) / 3600 + 0.49 * i);
    ctx.lineTo(x, y);
  }
  ctx.lineTo(1800, 2400);
  ctx.lineTo(-1800, 2400);
  ctx.closePath();
  ctx.fillStyle = [cream, yellow, orange, tomato, "#a71d0d", tomato][i];
  ctx.fill();
}
ctx.save();
ctx.translate(0, 765);
ctx.rotate(-0.119);
print("Cítrica", 16, 431, "#972611", "Zest", 1415);
print("Cítrica", 0, 431, cream, "Zest", 1415);
ctx.restore();
print("N A R A N J A    R O J A", 1046, 53, cream);
print("A G U A    C O N    G A S", 326, 37, cream);
print("3 3 0    m l", 2153, 44, cream, "Mono");
circle(ctx, 0, 1480, 282, "#aa200d");
circle(ctx, 0, 1470, 275, cream);
circle(ctx, 0, 1470, 244, orange);
circle(ctx, 0, 1470, 219, cream);
ctx.save();
ctx.translate(0, 1470);
for (let i = 0; i < 9; i++) {
  ctx.rotate(tau / 9);
  ctx.beginPath();
  ctx.arc(0, 0, 206, 0.04, tau / 9 - 0.04);
  ctx.lineTo(15, 6);
  ctx.closePath();
  ctx.fillStyle = i % 2 ? "#f05018" : "#fd7226";
  ctx.fill();
}
for (let s of [-1, 1]) {
  ctx.save();
  ctx.translate(157, -204);
  ctx.scale(0.83, 0.83);
  ctx.rotate(s === 1 ? 0.4 : -0.65);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(53, -160, 231, -139);
  ctx.quadraticCurveTo(180, 10, 0, 0);
  ctx.fillStyle = s === 1 ? "#294c33" : "#137045";
  ctx.fill();
  ctx.restore();
}
ctx.restore();
for (const side of [-1110, 1110]) {
  ctx.save();
  ctx.translate(side, 0);
  ctx.rotate(-0.06);
  for (let i = 0; i < 6; i++)
    print(
      ["REFRESCO", "DE NARANJA", "ROJA", "•", "CON GAS", "330 ml"][i],
      645 + i * 94,
      67,
      cream,
      "Grotesk",
      408,
    );
  ctx.restore();
}
writeFileSync(join(dir, "paper.png"), label.toBuffer("image/png"));

// Cross-section of a blood orange. Membranes separate wedges of individual
// juice vesicles. Slightly irregular arcs keep the flesh from reading as a dial.
const flesh = createCanvas(1600, 1600),
  c = flesh.getContext("2d");
c.translate(800, 800);
circle(c, 0, 0, 1210, "#ec5015");
circle(c, 0, 0, 793, "#ff9820");
circle(c, 0, 0, 769, "#ffdf86");
circle(c, 0, 0, 740, "#ffeab1");
for (let i = 0; i < 5300; i++) {
  const a = tau * rand(),
    r = 721 + rand() * 67;
  circle(
    c,
    r * Math.cos(a),
    r * Math.sin(a),
    1 + rand() * 9,
    ["#ffac34", "#ffe68d", "#fff1d0", "#ffc04e"][i % 4],
  );
}
const edges = Array.from(
  { length: 11 },
  (_, i) => ((i + rand() * 0.26) * tau) / 11,
);
edges.push(edges[0] + tau);
for (let i = 0; i < 11; i++) {
  const start = edges[i],
    arc = edges[i + 1] - start;
  c.save();
  c.rotate(start);
  c.beginPath();
  c.moveTo(48, 17);
  c.quadraticCurveTo(440, 4, 670, 14);
  c.quadraticCurveTo(728, 18, 722, 76);
  c.arc(0, 0, 726, 0.105, arc - 0.09);
  c.quadraticCurveTo(
    699 * Math.cos(arc),
    688 * Math.sin(arc),
    656 * Math.cos(arc),
    636 * Math.sin(arc),
  );
  c.lineTo(60 * Math.cos(arc), 51 * Math.sin(arc));
  c.closePath();
  c.clip();
  const gradient = c.createRadialGradient(0, 0, 0, 0, 0, 747);
  gradient.addColorStop(0, "#ffbe40");
  gradient.addColorStop(0.4, "#e5400e");
  gradient.addColorStop(0.82, "#ec5510");
  gradient.addColorStop(1, "#ffaa20");
  c.fillStyle = gradient;
  c.fillRect(-800, -800, 1600, 1600);
  for (let j = 0; j < 3200; j++) {
    const a = rand() * arc,
      r = Math.sqrt(rand()) * 762,
      w = rand() * 11 + 1,
      l = w * (rand() * 3 + 1);
    c.save();
    c.rotate(a);
    c.translate(r, 0);
    c.rotate((rand() - 0.5) * 0.51);
    c.beginPath();
    c.ellipse(0, 0, l, w, 0, 0, tau);
    c.fillStyle =
      [
        "#ffb32a",
        "#f5710e",
        "#ffc465",
        "#ff8c09",
        "#db2105",
        "#ff5a0b",
        "#c21a13",
      ][Math.floor(rand() * 7)] + "aa";
    c.fill();
    c.strokeStyle = "#f7983e7e";
    c.lineWidth = 1.6;
    c.stroke();
    if (rand() > 0.15) {
      c.beginPath();
      c.ellipse(0, 0, l - 1, w - 0.7, 0, Math.PI, Math.PI * 1.72);
      c.strokeStyle = "#fff7a4aa";
      c.lineWidth = 0.5 + rand() * 1.7;
      c.stroke();
    }
    c.restore();
  }
  c.restore();
}
for (let i = 0; i < 232; i++) {
  const a = tau * rand(),
    r = rand() * 59;
  circle(
    c,
    r * Math.cos(a),
    r * Math.sin(a),
    2 + rand() * 11,
    i % 2 ? "#ffe09c" : "#fff7dd",
  );
}
writeFileSync(join(dir, "pulp.png"), flesh.toBuffer("image/png"));
