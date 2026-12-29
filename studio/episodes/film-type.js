// An overlay must be seekable on the original frame clock. No dependence on
// cue index, siblings or previous frames: an edit outside a locked span must
// never change its pixels. Coordinates below are in full HD backing pixels.
import { sceneStyle, typeSpec } from "./looks.js";

const clamp = (v, min = 0, max = 1) => Math.min(max, Math.max(min, v));
const enter = (t) => 1 - (1 - clamp(t)) ** 4;
const tau = Math.PI * 2;

function split(ctx, text, limit) {
  const lines = [];
  let line = "";
  for (const word of text.trim().split(/\s+/)) {
    const next = line ? line + " " + word : word;
    if (ctx.measureText(next).width <= limit) {
      line = next;
      continue;
    }
    if (line) lines.push(line);
    line = word;
    if (ctx.measureText(word).width > limit) {
      line = "";
      for (const char of word) {
        if (line && ctx.measureText(line + char).width > limit) {
          lines.push(line);
          line = "";
        }
        line += char;
      }
    }
  }
  if (line) lines.push(line);
  return lines;
}

// Fit against the same large, fixed measurement size even on a thumbnail.
// Prefer a whole long word on one line to a single dangling letter.
export function filmLines(
  ctx,
  text,
  face,
  maxSize,
  width,
  height,
  tolerance = 0,
) {
  ctx.font = typeSpec(face, 100);
  const words = text.trim().split(/\s+/);
  const longest = Math.max(
    1,
    ...words.map((word) => ctx.measureText(word).width),
  );
  const lead = face === "Anton" ? 1.18 : 1.13;
  let size = Math.min(
    maxSize,
    Math.max(Math.min(maxSize, 54), (100 * width) / longest),
  );
  // A small reduction is gentler than orphaning the last word of a heading.
  const unbroken =
    (100 * width) / Math.max(1, ctx.measureText(words.join(" ")).width);
  if (unbroken > size * 0.88) size = Math.min(size, unbroken * 0.995);
  let lines;
  for (;;) {
    lines = split(ctx, text, (100 * width) / size + tolerance);
    if (lines.length * size * lead <= height || size <= 9) break;
    size *= 0.935;
  }
  const lineHeight = size * lead;
  ctx.font = typeSpec(face, size);
  const widths = lines.map((str) => ctx.measureText(str).width);
  return {
    lines,
    widths,
    width: Math.max(0, ...widths),
    height: lineHeight * lines.length,
    lineHeight,
    size,
    baseline: size * (face === "Anton" ? 0.43 : 0.33),
  };
}

function dot(c, x, y, r) {
  c.beginPath();
  c.arc(x, y, r, 0, tau);
  c.fill();
}
function shade({ c, w, h, style }, side) {
  const alpha = style.backgroundOpacity;
  if (!alpha) return;
  const vertical = side !== "left";
  const a = side === "bottom" ? h : 0;
  const g = vertical
    ? c.createLinearGradient(0, a, 0, (side === "bottom" ? 0.48 : 0.45) * h)
    : c.createLinearGradient(0, 0, w * 0.575, 0);
  for (const [x, k] of [
    [0, 1],
    [0.38, 0.86],
    [0.69, 0.44],
    [1, 0],
  ]) {
    const opacity = Math.round(255 * alpha * k)
      .toString(16)
      .padStart(2, "0");
    g.addColorStop(x, style.backing + opacity);
  }
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);
}

function block(state, spec, draw) {
  const { c, style, cue, pace } = state;
  const box = filmLines(
    c,
    spec.text ?? cue.text,
    style.font,
    spec.size,
    spec.width,
    spec.height,
    // Avoid a rounding-only orphan on an exact fit. Keep older film layouts pixel-stable.
    state.directed ? 1e-6 : 0,
  );
  const y = spec.center - box.height / 2;
  // Share the actual rotated and scaled line box with the editor. This is
  // geometry only. Selection rings and handles never enter the render.
  const transform = c.getTransform();
  const x = spec.left ?? spec.cx - box.width / 2;
  const pad = Math.min(19, box.size * 0.11);
  const corners = [x - pad, x + box.width + pad].flatMap((px) =>
    [y - pad, y + box.height + pad].map((py) => ({
      x: transform.a * px + transform.c * py + transform.e,
      y: transform.b * px + transform.d * py + transform.f,
    })),
  );
  const xs = corners.map((p) => p.x),
    ys = corners.map((p) => p.y);
  state.bounds = {
    x: Math.min(...xs),
    y: Math.min(...ys),
    width: Math.max(...xs) - Math.min(...xs),
    height: Math.max(...ys) - Math.min(...ys),
  };
  for (const [i, line] of box.lines.entries()) {
    const width = box.widths[i];
    const x = spec.left ?? spec.cx - width / 2;
    const stagger = i / Math.max(1, box.lines.length - 1);
    const t = enter((pace - stagger * 0.24) / 0.76);
    const cy = y + (i + 0.5) * box.lineHeight;
    c.save();
    c.translate(x, cy);
    c.fillStyle = style.color;
    draw(line, box, t, width, i);
    c.restore();
  }
  return { ...box, top: y, bottom: y + box.height };
}

function product(s) {
  const { c, wide, pace, age, tail, style } = s;
  shade(s, wide ? "left" : "top");
  const x = wide ? 166 : 104;
  const b = block(
    s,
    {
      width: wide ? 562 : 775,
      height: wide ? 361 : 294,
      left: x,
      center: wide ? 564 : 357,
      size: wide ? 122 : 142,
    },
    (line, b, t) => {
      c.beginPath();
      c.rect(-14, -b.lineHeight * 0.59, 940, b.lineHeight * 1.2);
      c.clip();
      c.translate(0, b.lineHeight * (0.135 * (1 - t) - 0.061 * tail));
      c.globalAlpha = 0.88 + 0.12 * t;
      c.fillText(line, 0, b.baseline);
    },
  );
  // Echo the physical sampler's VU meter. Its bars land after the type.
  c.translate(x, b.top - 35);
  for (let i = 0; i < 16; i++) {
    const power = (1 - Math.cos((i + age / 2) * 0.71)) * 0.5;
    const high = 8 + enter(1.48 * pace - i * 0.034) * (9 + power * 29);
    c.fillStyle = i < 3 ? "#ff5628" : style.color;
    c.fillRect(i * 12, -high / 2, 6, high);
  }
}

function drink(s) {
  const { c, wide, style, pace, tail, age } = s;
  shade(
    {
      ...s,
      style: { ...style, backgroundOpacity: style.backgroundOpacity * 0.43 },
    },
    wide ? "left" : "top",
  );
  const cx = wide ? 461 : 500,
    cy = wide ? 507 : 339;
  c.translate(cx, cy);
  const t = clamp(pressure(1.23 * pace), -0.36, 1.1);
  c.rotate(-0.083 - 0.121 * (1 - t) + 0.014 * tail);
  const k = 0.74 + 0.26 * t;
  c.scale(k, k * (1 + 0.09 * (1 - t)));
  const box = block(
    s,
    {
      width: wide ? 536 : 745,
      height: wide ? 354 : 338,
      cx: 0,
      center: 0,
      size: wide ? 175 : 205,
    },
    (line, b, p) => {
      c.translate(0, (1 - p) * b.size * 0.12);
      c.lineJoin = "round";
      c.lineWidth = Math.max(2, b.size * 0.113);
      c.strokeStyle = style.backing;
      c.globalAlpha = style.backgroundOpacity;
      c.fillStyle = style.backing;
      const d = b.size * 0.08;
      c.strokeText(line, 0, b.baseline);
      c.strokeText(line, 0, b.baseline + d);
      c.fillText(line, 0, b.baseline + d);
      c.globalAlpha = 1;
      c.fillStyle = style.color;
      c.fillText(line, 0, b.baseline);
    },
  );
  c.fillStyle = style.color;
  const spread = box.width / 2 + 20;
  for (const side of [-1, 1]) {
    const x = side * spread;
    for (let i = 0; i < 3; i++) {
      const a = i - 0.83;
      const beat = enter(pace * 1.42 - 0.12 * i);
      const r = 10 + beat * (35 + 6 * Math.cos(age * 0.085 + i));
      c.save();
      c.translate(x + side * Math.cos(a) * r, Math.sin(a) * r);
      c.rotate(side * a);
      c.beginPath();
      c.ellipse(0, 0, Math.max(1, beat * (i === 1 ? 17 : 11)), 4.8, 0, 0, tau);
      c.fill();
      c.restore();
    }
  }
}
function pressure(t) {
  const u = clamp(t);
  return 1 + (u - 1) ** 2 * (2.62 * (u - 1) + 1.62);
}

function music(s) {
  const { c, wide, style, age, pace, tail, cue } = s;
  const cx = wide ? 480 : 508,
    cy = wide ? 516 : 356;
  c.translate(cx, cy);
  c.rotate(-0.061 + (1 - enter(pace)) * 0.095);
  const b = block(
    s,
    {
      width: wide ? 587 : 764,
      height: wide ? 583 : 391,
      cx: 0,
      center: 0,
      size: wide ? 251 : 256,
      text: cue.text.toUpperCase(),
    },
    (line, b, t, width, i) => {
      const shift = (i % 2 ? 1 : -1) * (wide ? 23 : 27) * (1 - t);
      c.translate(shift, 0);
      const pad = b.size * 0.093;
      c.globalAlpha = style.backgroundOpacity;
      c.fillStyle = style.backing;
      const x = -pad,
        y = -b.lineHeight * 0.509;
      c.fillRect(x, y, width + pad * 2, b.lineHeight * 1.02);
      c.beginPath();
      c.rect(x, y, width + pad * 2, b.lineHeight * 1.02);
      c.clip();
      c.globalAlpha = 1;
      c.fillStyle = style.color;
      // A slotted roller: individual strips reveal the same typeset line.
      if (pace >= 1 || width <= 0) {
        c.fillText(line, 0, b.baseline);
        return;
      }
      const slots = Math.max(
        2,
        Math.min(9, Math.ceil(width / (b.size * 0.73))),
      );
      for (let j = 0; j < slots; j++) {
        const ease = enter(1.52 * pace - (0.52 * j) / slots);
        const dx = (width * j) / slots,
          end = (width * (j + 1)) / slots;
        c.save();
        c.beginPath();
        c.rect(
          j === 0 ? -pad : dx,
          y,
          end - dx + (j === 0 || j === slots - 1 ? pad : 0) + 0.65,
          b.lineHeight * 1.03,
        );
        c.clip();
        c.fillText(
          line,
          0,
          b.baseline +
            ((j + i) % 2 ? -1 : 1) *
              b.size *
              (1 - ease) *
              0.083 *
              Math.sin(Math.PI * pace),
        );
        c.restore();
      }
    },
  );
  const beat = 1 - (age % 15) / 15;
  c.fillStyle = style.color;
  c.translate(Math.min(325, b.width * 0.44), b.top + 7);
  c.rotate((1 - beat) * 0.24 + tail * 0.54);
  for (let k = 0; k < 8; k++) {
    const r = 38 + beat ** 3 * 9;
    c.fillRect(-6, -r, 12, 2 * r);
    c.rotate(Math.PI / 8);
  }
}
function architecture(s) {
  const { c, wide, pace, tail, style } = s;
  shade(s, "bottom");
  const cx = wide ? 960 : 508;
  const box = block(
    s,
    {
      width: wide ? 1170 : 765,
      height: wide ? 258 : 331,
      cx,
      center: wide ? 795 : 1353,
      size: wide ? 133 : 147,
    },
    (line, b, t, width) => {
      c.globalAlpha = 0.87 + 0.13 * t;
      c.translate(width * 0.5, b.baseline + (1 - t) * 13 - tail * 6);
      c.scale(0.975 + 0.025 * t, 1);
      c.fillText(line, -width * 0.5, 0);
    },
  );
  const a = enter(pace);
  c.translate(cx, box.top - 39);
  c.lineWidth = 2.2;
  c.strokeStyle = style.color;
  c.beginPath();
  c.arc(0, 0, 21, Math.PI, Math.PI * (1 + a));
  c.stroke();
  c.fillStyle = style.color;
  c.fillRect(-77 * a, 0, 154 * a, 2);
  c.fillRect(-36 * a, 7, 72 * a, 2);
}

function science(s) {
  const { c, wide, style, pace, tail } = s;
  shade(s, wide ? "left" : "bottom");
  const x = wide ? 182 : 105;
  const box = block(
    s,
    {
      width: wide ? 599 : 717,
      height: wide ? 418 : 309,
      left: x,
      center: wide ? 545 : 1397,
      size: wide ? 103 : 104,
    },
    (line, b, t) => {
      c.globalAlpha = 0.86 + 0.14 * t;
      c.translate(-18 * (1 - t), 16 * (1 - t) - tail * 4);
      c.fillText(line, 0, b.baseline);
    },
  );
  const r = 16,
    k = enter(pace);
  c.translate(x + r, box.top - 48);
  c.fillStyle = style.color;
  c.lineWidth = 1.8;
  c.strokeStyle = style.color;
  c.beginPath();
  c.arc(0, 0, r, 0, tau);
  c.stroke();
  c.beginPath();
  c.arc(0, 0, r, 0, tau);
  c.clip();
  c.fillStyle = "#ffb951";
  dot(c, 0, 0, r);
  c.fillStyle = style.backing;
  dot(c, 30 - 24 * k, -3, 15);
}

function software(s) {
  const { c, wide, pace, style, tail, age } = s;
  shade(s, wide ? "left" : "top");
  const left = wide ? 166 : 103;
  const box = block(
    s,
    {
      width: wide ? 563 : 738,
      height: wide ? 415 : 299,
      left,
      center: wide ? 550 : 345,
      size: wide ? 123 : 121,
    },
    (line, b, t, width, i) => {
      const x = 29 * (1 - t);
      c.fillText(line, x, b.baseline - 5 * tail);
      if (i + 1 === b.lines.length) {
        c.fillStyle = "#73f5ce";
        c.globalAlpha = age % 26 < 17 ? 1 : 0.25;
        c.fillRect(
          x + width + 13,
          -b.size * 0.414,
          Math.max(3, b.size * 0.056),
          b.size * 0.86,
        );
      }
    },
  );
  c.fillStyle = style.color;
  c.globalAlpha = 0.8;
  c.fillRect(left, box.top - 30, 102 * enter(pace), 3);
}

// A mechanical aperture holds the eye on the registered centre. The
// underlying shot is untouched when the creator switches off the overlay.
function iris(s) {
  const { c, w, h, style, age, wide, pace, tail } = s;
  const x = w / 2,
    y = h / 2;
  const size = wide ? 367 : 421;
  const radius = size * (0.85 + 0.15 * enter(pace) - 0.055 * tail);
  c.save();
  c.translate(x, y);
  c.fillStyle = style.backing;
  c.globalAlpha = style.backgroundOpacity;
  c.beginPath();
  c.rect(-x, -y, w, h);
  c.arc(0, 0, radius, 0, tau);
  c.fill("evenodd");
  c.rotate(age * 0.011);
  c.strokeStyle = style.color;
  c.lineWidth = 2;
  for (let i = 0; i < 96; i++) {
    c.globalAlpha = i % 8 ? 0.36 : 0.85;
    c.beginPath();
    c.moveTo(radius + 10, 0);
    c.lineTo(radius + (i % 8 ? 18 : 34), 0);
    c.stroke();
    c.rotate(tau / 96);
  }
  c.fillStyle = "#ff672d";
  c.globalAlpha = 1;
  dot(c, radius + 24, 0, 10);
  dot(c, -radius - 24, 0, 10);
  c.restore();
  // Keep the text outside the circle in portrait. In widescreen a full
  // width bottom shade supports the line over the edge of the aperture.
  if (wide)
    shade(
      {
        ...s,
        style: { ...style, backgroundOpacity: style.backgroundOpacity * 0.92 },
      },
      "bottom",
    );
  block(
    s,
    {
      width: wide ? 1370 : 758,
      height: wide ? 180 : 164,
      cx: wide ? 960 : 509,
      center: wide ? 868 : 1475,
      size: wide ? 132 : 136,
    },
    (line, b, t, width) => {
      c.translate(width / 2, b.baseline + 16 * (1 - t) - tail * 5);
      c.scale(0.965 + 0.035 * t, 1);
      c.fillText(line, -width / 2, 0);
    },
  );
}

// Successive outline impressions retract into the solid type on the beat.
// Every line remains readable at the cut, including on a still first frame.
function kinetic(s) {
  const { c, wide, style, w, h, pace, tail, age } = s;
  c.fillStyle = style.backing;
  c.globalAlpha = style.backgroundOpacity;
  c.fillRect(0, 0, w, h);
  c.globalAlpha = 1;
  const cx = wide ? 960 : 505;
  const y = wide ? 536 : 901;
  const phase = (age % 15) / 15;
  const impulse = Math.exp(-7 * phase) * Math.sin(phase * Math.PI * 2);
  const b = block(
    s,
    {
      width: wide ? 1430 : 732,
      height: wide ? 625 : 830,
      cx,
      center: y,
      size: wide ? 353 : 300,
    },
    (line, b, t, width, i) => {
      const dir = i % 2 ? -1 : 1;
      const over = 1 - t;
      c.translate(width / 2 + dir * (19 * over + impulse * 5), b.baseline);
      c.scale(1 - 0.03 * over, 1 - 0.1 * over + 0.025 * impulse - 0.052 * tail);
      c.lineJoin = "round";
      c.lineWidth = Math.max(1.7, b.size * 0.011);
      c.strokeStyle = style.color;
      for (let k = 3; k > 0; k--) {
        const ghost = (over + tail) * k;
        if (ghost < 0.016) continue;
        c.globalAlpha = (0.52 - 0.12 * k) * (over + tail);
        c.strokeText(
          line,
          -width / 2 - dir * ghost * 9,
          -ghost * b.size * 0.075,
        );
      }
      c.globalAlpha = 1;
      c.fillText(line, -width / 2, 0);
    },
  );
  const ext = b.width / 2;
  const r = 17 + impulse * 6;
  c.fillStyle = "#ff5628";
  c.translate(cx + ext - r, b.top - 51);
  c.rotate((1 - enter(pace)) * Math.PI * 0.73 + age * 0.016);
  for (let i = 0; i < 6; i++) {
    c.fillRect(-3, -r * 1.7, 6, 3.4 * r);
    c.rotate(Math.PI / 6);
  }
}

function measure(s) {
  const { c, style, wide, pace, age, tail, cue } = s;
  shade(s, wide ? "left" : "bottom");
  const x = wide ? 188 : 117;
  const numeric = cue.text.match(/^([-+−]?\d[\d.,:%]{0,5})\s+([^\n]{1,24})$/u);
  const number =
    numeric &&
    block(
      s,
      {
        text: numeric[1],
        width: wide ? 1170 : 730,
        height: wide ? 403 : 431,
        left: x,
        center: wide ? 454 : 1056,
        size: wide ? 355 : 375,
      },
      (line, b, t) => {
        c.translate(0, 20 * (1 - t));
        c.fillText(line, 0, b.baseline);
      },
    );
  const n = block(
    s,
    {
      text: numeric ? numeric[2] : cue.text,
      width: wide ? 1120 : 764,
      height: numeric ? (wide ? 223 : 260) : wide ? 490 : 540,
      left: x,
      center: numeric ? (wide ? 752 : 1386) : wide ? 561 : 1180,
      size: numeric ? 111 : wide ? 214 : 192,
    },
    (line, b, t, width) => {
      c.translate(0, (1 - t) * 23 - tail * 8);
      // Reveal the edges of a figure through a moving highlight, without
      // counting through false values or separating the unit from the copy.
      c.fillStyle = style.color;
      c.fillText(line, 0, b.baseline);
      if (t < 1) {
        c.beginPath();
        c.rect(t * (width + 85) - 85, -b.size, 85, b.size * 2);
        c.clip();
        c.fillStyle = "#ffffff";
        c.fillText(line, 0, b.baseline);
      }
    },
  );
  const full = Math.min(wide ? 990 : 714, Math.max(345, n.width));
  const progress = age / Math.max(1, cue.end - cue.start - 1);
  if (number) {
    const { x: x0, y: y0, width, height } = s.bounds;
    const k = c.canvas.height / s.h;
    const top = number.top * k;
    s.bounds = {
      x: x0,
      y: top,
      width: Math.max(width, number.width * k),
      height: y0 + height - top,
    };
  }
  c.translate(x, (number || n).top - 71);
  c.fillStyle = style.color;
  for (let i = 0; i <= 30; i++) {
    const k = enter(1.65 * pace - i / 45);
    const tick = i % 5 ? 11 : 33;
    c.globalAlpha = i / 30 <= progress ? 0.98 : 0.42;
    c.fillRect((i * full) / 30, (-tick * k) / 2, 3, tick * k + 2);
  }
  c.globalAlpha = 1;
  c.fillRect(0, 30, full * progress, 4);
  dot(c, full * progress, 32, 8);
}

const painters = {
  iris,
  kinetic,
  measure,
  product,
  food: drink,
  music,
  architecture,
  science,
  software,
};

export function paintFilmType(c, channel, cue, frame, output) {
  const mode = output.presentation;
  const wide = channel === "x";
  const w = wide ? 1920 : 1080,
    h = wide ? 1080 : 1920;
  const age = frame - cue.start,
    duration = cue.end - cue.start;
  const landing =
    mode === "architecture"
      ? 22
      : mode === "music" || mode === "kinetic"
        ? 9
        : 14;
  const pace = clamp(age / Math.max(1, Math.min(landing, duration * 0.3)));
  const tail =
    clamp(
      1 - (duration - 1 - age) / Math.max(1, Math.min(6, duration * 0.18)),
    ) ** 3;
  const style = { ...sceneStyle(mode), ...output.style };
  c.save();
  c.scale(c.canvas.width / w, c.canvas.height / h);
  c.textAlign = "left";
  c.textBaseline = "alphabetic";
  const state = {
    c,
    wide,
    w,
    h,
    cue,
    age,
    pace,
    tail,
    style,
    directed: ["iris", "measure", "kinetic"].includes(mode),
  };
  painters[mode](state);
  c.restore();
  return state.bounds;
}
