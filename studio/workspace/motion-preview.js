import { el, clamp, canvasPalette } from "../episodes/ui.js";
import { dimensions, drawEpisode } from "../episodes/layout.js";
import { sourceFrame } from "../episodes/cut.js";
import { sampleTitle, spatialHandles } from "../episodes/motion.js";

// Overlay handles in CSS pixels. The picture itself is drawn at delivery
// resolution with the same renderer used for export and MCP previews.
export function makeMotionPreview(ctx, model) {
  const { channel, signal } = ctx;
  const colors = canvasPalette();
  const { width, height } = dimensions(channel);
  const video = el("video");
  video.preload = "auto";
  video.playsInline = true;
  video.muted = true;
  const picture = Object.assign(el("canvas"), { width, height });
  const image = picture.getContext("2d", { alpha: false });
  const path = el("canvas", "motion-lab-plot motion-path"),
    curve = el("canvas", "motion-lab-plot motion-lab-curve");
  path.setAttribute("aria-label", "Title motion path");
  curve.setAttribute("aria-label", "Cubic Bézier easing");
  const size = 400,
    ratio = 2;
  for (const canvas of [path, curve]) {
    canvas.width = size * ratio;
    canvas.height = size * ratio;
    canvas.getContext("2d").setTransform(ratio, 0, 0, ratio, 0, 0);
  }
  const w = Math.min(size - 30, ((size - 30) * width) / height),
    h = (w * height) / width;
  const box = { x: (size - w) / 2, y: (size - h) / 2 };
  let source = -1,
    drag = null;
  const world = (x, y) => [box.x + x * w, box.y + y * h];
  const chart = (x, y) => [31 + x * 346, 369 - y * 346];
  const local = (canvas, event) => {
    const rect = canvas.getBoundingClientRect();
    return [
      ((event.clientX - rect.left) * size) / rect.width,
      ((event.clientY - rect.top) * size) / rect.height,
    ];
  };
  function line(c, a, b, color, width = 1) {
    c.strokeStyle = color;
    c.lineWidth = width;
    c.beginPath();
    c.moveTo(...a);
    c.lineTo(...b);
    c.stroke();
  }
  function dot(c, p, r, color) {
    c.fillStyle = color;
    c.beginPath();
    c.arc(...p, r, 0, 2 * Math.PI);
    c.fill();
    c.strokeStyle = colors.shell;
    c.lineWidth = 1.5;
    c.stroke();
  }
  function plate(c) {
    c.fillStyle = colors.shell;
    c.fillRect(0, 0, size, size);
    c.font = "10px Mono,monospace";
    c.textAlign = "left";
    c.fillStyle = colors.dim;
  }
  function renderPath() {
    if (signal.aborted) return;
    const c = path.getContext("2d");
    const { keys, index, preview, output } = model;
    const ep = ctx.episode;
    const frame = sourceFrame(ep, channel, preview);
    if (frame >= 0 && source !== frame) {
      source = frame;
      if (video.readyState >= 1) video.currentTime = (source + 0.1) / 30;
    }
    const variant = { ...output, keys };
    plate(c);
    if (video.readyState >= 2 && frame >= 0) {
      drawEpisode(
        image,
        video,
        { ...ep, outputs: { ...ep.outputs, [channel]: variant } },
        channel,
        frame,
      );
      c.drawImage(picture, box.x, box.y, w, h);
    } else if (frame < 0) c.fillText("Outside the cut", box.x + 8, box.y + 24);
    c.lineWidth = 1;
    c.strokeStyle = colors.strong;
    c.strokeRect(box.x, box.y, w, h);
    if (!keys.length) return;
    const key = keys[index],
      next = keys[index + 1];
    // Paths are geometric. The clock along them is represented separately.
    c.save();
    c.shadowColor = "#000";
    c.shadowBlur = 4;
    for (let i = 0; i < keys.length - 1; i++) {
      const a = keys[i],
        b = keys[i + 1];
      c.beginPath();
      c.moveTo(...world(a.x, a.y));
      if (a.path)
        c.bezierCurveTo(
          ...world(...a.path),
          ...world(a.path[2], a.path[3]),
          ...world(b.x, b.y),
        );
      else c.lineTo(...world(b.x, b.y));
      c.strokeStyle = i === index ? colors.link : colors.focus + "bc";
      c.lineWidth = i === index ? 2 : 1.2;
      c.stroke();
    }
    if (key?.path && next) {
      const a = world(...key.path),
        b = world(key.path[2], key.path[3]);
      line(c, world(key.x, key.y), a, colors.link, 1.3);
      line(c, world(next.x, next.y), b, colors.link, 1.3);
      dot(c, a, 4.6, colors.link);
      dot(c, b, 4.6, colors.link);
    }
    for (const [i, p] of keys.entries()) {
      const pt = world(p.x, p.y);
      dot(c, pt, i === index ? 5.8 : 4.2, i === index ? "#ffdb91" : "#fafaff");
    }
    const now = sampleTitle(variant, preview);
    c.beginPath();
    c.strokeStyle = "#ffdb91";
    c.lineWidth = 1.7;
    c.arc(...world(now.x, now.y), 9, 0, Math.PI * 2);
    c.stroke();
    c.restore();
  }
  function renderCurve() {
    const c = curve.getContext("2d");
    const { keys, index, preview } = model;
    plate(c);
    for (let i = 0; i <= 10; i++) {
      const col = i % 5 === 0 ? colors.border : colors.rule;
      line(c, chart(0, i / 10), chart(1, i / 10), col);
      line(c, chart(i / 10, 0), chart(i / 10, 1), col);
    }
    c.fillText("100%", 4, 16);
    c.fillText("0", 15, 373);
    c.fillText("Time", 187, 390);
    c.fillText("100%", 350, 390);
    const a = keys[index],
      b = keys[index + 1];
    const points = a?.curve ?? [0, 0, 1, 1];
    const p0 = chart(0, 0),
      p1 = chart(...points),
      p2 = chart(points[2], points[3]),
      p3 = chart(1, 1);
    c.setLineDash([3, 5]);
    line(c, p0, p3, colors.strong);
    c.setLineDash([]);
    c.save();
    c.strokeStyle = b ? colors.focus : colors.strong;
    c.lineWidth = 2.6;
    c.beginPath();
    c.moveTo(...p0);
    c.bezierCurveTo(...p1, ...p2, ...p3);
    if (b) {
      c.shadowColor = colors.blue + "47";
      c.shadowBlur = 9;
    }
    c.stroke();
    c.restore();
    if (!a || !b) {
      c.fillStyle = colors.label;
      c.textAlign = "center";
      c.font = "12px Geist,sans-serif";
      c.fillText(
        a ? "Select a key with a following key" : "Add two keys to edit easing",
        200,
        80,
      );
      return;
    }
    line(c, p0, p1, colors.blue, 1.5);
    line(c, p2, p3, colors.blue, 1.5);
    dot(c, p0, 4, "#fff");
    dot(c, p3, 4, "#fff");
    dot(c, p1, 7, colors.link);
    dot(c, p2, 7, colors.link);
    if (preview >= a.frame && preview <= b.frame) {
      const t = (preview - a.frame) / (b.frame - a.frame);
      const pos = chart(t, model.ease(t));
      line(c, chart(t, 0), pos, "#ffca7099");
      dot(c, pos, 4.5, "#ffda82");
    }
  }
  function paint() {
    renderPath();
    renderCurve();
    model.onFrame?.(model.preview);
    const text = model.readout;
    if (text) {
      const p = sampleTitle(
        { ...model.output, keys: model.keys },
        model.preview,
      );
      text.textContent =
        "X " +
        p.x.toFixed(3) +
        "  Y " +
        p.y.toFixed(3) +
        "  ·  " +
        Math.round(p.opacity * 100) +
        "% opacity  ·  " +
        p.scale.toFixed(2) +
        "×";
    }
  }
  video.onloadedmetadata = () => {
    if (source >= 0) video.currentTime = (source + 0.1) / 30;
  };
  video.onloadeddata = video.onseeked = renderPath;
  video.src = "/api/episodes/" + ctx.episode.id + "/source.mp4";
  function begin(canvas, event) {
    if (drag || event.button !== 0 || model.busy) return;
    const { index, keys } = model;
    const p = local(canvas, event),
      here = keys[index],
      next = keys[index + 1];
    const hits = [];
    function hit(kind, i, position) {
      const distance = Math.hypot(position[0] - p[0], position[1] - p[1]);
      if (distance <= 14) hits.push({ kind, i, distance });
    }
    if (canvas === curve) {
      if (!model.editable || !here || !next) return;
      hit("ease", 0, chart(...here.curve));
      hit("ease", 2, chart(here.curve[2], here.curve[3]));
    } else {
      if (here?.path && next) {
        hit("handle", 0, world(...here.path));
        hit("handle", 2, world(here.path[2], here.path[3]));
      }
      keys.forEach((key, i) => hit("key", i, world(key.x, key.y)));
    }
    const match = hits.sort((a, b) => a.distance - b.distance)[0];
    if (!match) return;
    if (match.kind === "key") {
      model.index = match.i;
      model.preview = keys[match.i].frame;
      if (!model.editable) {
        model.draw();
        return;
      }
    }
    drag = {
      ...match,
      canvas,
      id: event.pointerId,
      start: p,
      initial: structuredClone(keys),
      changed: false,
    };
    canvas.setPointerCapture(event.pointerId);
    paint();
  }
  function move(event) {
    if (!drag || drag.id !== event.pointerId) return;
    const { canvas, i, start, kind } = drag;
    const [x, y] = local(canvas, event);
    const key = model.keys[model.index];
    const dx = x - start[0],
      dy = y - start[1];
    if (!drag.changed && Math.hypot(dx, dy) < 1.5) return;
    drag.changed = true;
    const norm = (n) => Math.round(clamp(n, 0, 1) * 1000) / 1000;
    if (kind === "ease") {
      const a = norm((x - 31) / 346),
        b = norm((369 - y) / 346);
      key.curve[i] =
        i === 0 ? Math.min(a, key.curve[2]) : Math.max(a, key.curve[0]);
      key.curve[i + 1] = b;
    } else if (kind === "handle") {
      key.path[i] = norm((x - box.x) / w);
      key.path[i + 1] = norm((y - box.y) / h);
    } else {
      model.keys = structuredClone(drag.initial);
      const point = drag.initial[i];
      model.move(i, { x: norm(point.x + dx / w), y: norm(point.y + dy / h) });
    }
    paint();
  }
  function end(cancel) {
    if (!drag) return;
    const last = drag;
    drag = null;
    if (last.canvas.hasPointerCapture(last.id))
      last.canvas.releasePointerCapture(last.id);
    if (cancel) model.keys = last.initial;
    else if (last.changed) model.record(last.initial);
    model.draw();
  }
  for (const canvas of [path, curve]) {
    canvas.onpointerdown = (e) => begin(canvas, e);
    canvas.onpointermove = move;
    canvas.onpointerup = () => end(false);
    canvas.onpointercancel = canvas.onlostpointercapture = () => end(true);
  }
  document.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape" && drag) {
        event.preventDefault();
        event.stopPropagation();
        end(true);
      }
    },
    { signal, capture: true },
  );
  signal.addEventListener(
    "abort",
    () => {
      video.onseeked = video.onloadedmetadata = video.onloadeddata = null;
      video.removeAttribute("src");
      video.load();
    },
    { once: true },
  );
  return { path, curve, paint };
}
