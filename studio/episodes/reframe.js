import { cropAt, shotAt, focusPatch, cropDifferences } from "./crops.js";
import {
  el,
  canvasPalette,
  button,
  networks,
  logo,
  clamp,
  actions,
  modal,
  close,
  notify,
  timecode,
} from "./ui.js";
import { drawEpisode, dimensions, sourceRect } from "./layout.js";
import { intersectsLock } from "./review.js";
import { outputFrame } from "./cut.js";

// Project the crop back onto the entire source, in source proportions.
export function cropWindow(source, channel, output) {
  const { width, height } = dimensions(channel);
  const rect = sourceRect(source.width, source.height, width, height, {
    ...output,
    fit: "cover",
  });
  return {
    x: -rect.x / rect.width,
    y: -rect.y / rect.height,
    width: width / rect.width,
    height: height / rect.height,
  };
}
export function framingFor(source, channel, output, point) {
  const { width, height } = cropWindow(source, channel, output);
  const place = (value, fraction, previous) =>
    fraction >= 1 - 1e-8
      ? previous
      : clamp((value - fraction / 2) / (1 - fraction), 0, 1);
  return {
    fit: "cover",
    focusX: place(point.x, width, output.focusX),
    focusY: place(point.y, height, output.focusY),
  };
}

export function chooseFocus({
  episode,
  channel,
  frame,
  video,
  commit,
  scope = "all",
}) {
  if (video.readyState < 2 || video.seeking)
    return notify("Wait for the picture to load.", true);
  const { source, outputs } = episode;
  const colors = canvasPalette();
  const original = el("canvas"),
    monitor = el("canvas"),
    image = el("canvas");
  for (const canvas of [original, image]) {
    canvas.width = source.width;
    canvas.height = source.height;
  }
  image.getContext("2d").drawImage(video, 0, 0);
  original.tabIndex = 0;
  original.setAttribute(
    "aria-label",
    "Choose a source point. Arrow keys move the target.",
  );
  monitor.setAttribute("aria-label", "Reframed preview");
  const ctx = original.getContext("2d"),
    preview = monitor.getContext("2d");
  const wanted = new Set([channel]);
  const scene = shotAt(episode, channel, frame);
  const choose = el("select");
  choose.setAttribute("aria-label", "Apply framing to");
  const overrides = Object.values(outputs).some((out) => out.shotCrops?.length);
  if (!scene && overrides)
    choose.add(
      new Option("Default framing · keep individual crops", "default"),
    );
  if (scene)
    choose.add(
      new Option(
        "Current scene · " +
          timecode(scene.start) +
          " – " +
          timecode(scene.end - 1),
        "shot",
      ),
    );
  choose.add(new Option("Entire video", "all"));
  choose.value = scene ? scope : overrides ? "default" : "all";
  choose.onchange = paint;
  const location = el("label", "crop-scope", "Apply framing to", choose);
  location.hidden = !scene && !overrides;
  const active = cropAt(outputs[channel], frame),
    initial = cropWindow(source, channel, active);
  const point = {
    x: initial.x + initial.width / 2,
    y: initial.y + initial.height / 2,
  };
  let watching = channel,
    drag = null,
    operations = [];
  const coordinates = el("span", "micro");
  const screenName = el("span", "micro");
  const targets = el("div", "focus-outputs");
  const apply = button(
    "Apply framing",
    () => {
      if (!operations.length) return;
      const edits = operations;
      close();
      commit(edits);
    },
    "primary",
    "check",
  );
  const controls = Object.keys(networks).map((key) => {
    const pick = el("input");
    pick.type = "checkbox";
    pick.onchange = () => {
      if (pick.checked) wanted.add(key);
      else wanted.delete(key);
      paint();
    };
    pick.setAttribute("aria-label", "Apply to " + networks[key]);
    const see = button(
      networks[key],
      () => {
        watching = key;
        paint();
      },
      "focus-destination",
    );
    see.prepend(logo(el("i"), key));
    const status = el("span", "micro");
    const row = el("div", "focus-output", pick, see, status);
    targets.append(row);
    return { key, pick, see, status };
  });
  const panels = el(
    "div",
    "focus-grid",
    el(
      "div",
      "focus-col",
      el(
        "div",
        "row",
        el("strong", "", "Source · " + timecode(frame)),
        coordinates,
      ),
      el("div", "focus-source", original),
    ),
    el("div", "focus-col", screenName, el("div", "focus-monitor", monitor)),
  );
  function paint() {
    const projected = { ...episode, outputs: { ...outputs } };
    operations = [];
    for (const { key, pick, see, status } of controls) {
      const out = outputs[key];
      const here = cropAt(out, frame);
      const next = framingFor(source, key, here, point);
      const changedPoint =
        Math.abs(here.focusX - next.focusX) > 1e-6 ||
        Math.abs(here.focusY - next.focusY) > 1e-6;
      // Opening the dialog alone must not flatten existing per-shot crops.
      let changes = {};
      try {
        if (changedPoint || out.fit !== next.fit)
          changes =
            choose.value === "default"
              ? next
              : focusPatch(out, next, choose.value === "shot" ? scene : null);
      } catch (error) {
        pick.disabled = true;
        pick.checked = false;
        see.setAttribute("aria-pressed", String(watching === key));
        status.textContent = "Crop limit";
        status.title = error.message;
        continue;
      }
      status.removeAttribute("title");
      projected.outputs[key] = { ...out, ...changes };
      const changed =
        out.fit !== next.fit ||
        cropDifferences(out, projected.outputs[key], [
          { start: 0, end: source.frames },
        ]).length > 0;
      const locked = changed && intersectsLock(episode, projected, key);
      const outside = outputFrame(episode, key, frame) < 0;
      pick.disabled = locked || !changed;
      pick.checked = wanted.has(key) && !pick.disabled;
      see.setAttribute("aria-pressed", String(watching === key));
      status.textContent = locked
        ? "Protected"
        : !changed
          ? "Unchanged"
          : out.approved
            ? "Approved"
            : outside
              ? "Outside cut"
              : key === "x"
                ? "16:9"
                : "9:16";
      if (pick.checked)
        operations.push({ type: "edit", channel: key, changes });
    }
    const { width: w, height: h } = source;
    const rect = cropWindow(
      source,
      watching,
      cropAt(projected.outputs[watching], frame),
    );
    const box = [rect.x * w, rect.y * h, rect.width * w, rect.height * h];
    ctx.drawImage(image, 0, 0);
    ctx.save();
    ctx.fillStyle = colors.black + "ad";
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.rect(...box);
    ctx.fill("evenodd");
    const ratio = w / Math.max(1, original.getBoundingClientRect().width);
    ctx.lineWidth = 1.5 * ratio;
    ctx.strokeStyle = colors.focus;
    ctx.strokeRect(...box);
    ctx.translate(point.x * w, point.y * h);
    ctx.scale(ratio, ratio);
    ctx.strokeStyle = "#fff";
    ctx.shadowColor = "#000";
    ctx.shadowBlur = 6;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, 10, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = colors.link;
    ctx.beginPath();
    ctx.arc(0, 0, 3.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    const size = dimensions(watching);
    if (monitor.width !== size.width) {
      monitor.width = size.width;
      monitor.height = size.height;
    }
    drawEpisode(preview, image, projected, watching, frame);
    coordinates.textContent =
      Math.round(point.x * 100) + "%, " + Math.round(point.y * 100) + "%";
    screenName.textContent =
      networks[watching] +
      (outputFrame(episode, watching, frame) < 0
        ? " · Outside cut"
        : " · Preview");
    apply.disabled = !operations.length;
    apply.textContent =
      "Apply to " +
      operations.length +
      " version" +
      (operations.length === 1 ? "" : "s");
  }
  function position(event) {
    const bounds = original.getBoundingClientRect();
    point.x = clamp((event.clientX - bounds.left) / bounds.width, 0, 1);
    point.y = clamp((event.clientY - bounds.top) / bounds.height, 0, 1);
    paint();
  }
  original.onpointerdown = (event) => {
    if (event.button !== 0 || drag !== null) return;
    drag = event.pointerId;
    original.setPointerCapture(drag);
    position(event);
  };
  original.onpointermove = (event) => {
    if (event.pointerId === drag) position(event);
  };
  original.onlostpointercapture =
    original.onpointercancel =
    original.onpointerup =
      () => (drag = null);
  original.onkeydown = (event) => {
    const direction = {
      ArrowUp: [0, -1],
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowDown: [0, 1],
    }[event.key];
    if (!direction) return;
    event.preventDefault();
    const step = event.shiftKey ? 0.1 : 0.01;
    point.x = clamp(point.x + step * direction[0], 0, 1);
    point.y = clamp(point.y + step * direction[1], 0, 1);
    paint();
  };
  modal(
    "Frame a subject",
    panels,
    location,
    el(
      "p",
      "hint",
      "Drag the point onto a subject. Click a network to preview its framing. Entire video replaces individual scene crops.",
    ),
    targets,
    actions(
      button(
        "Center",
        () => {
          point.x = point.y = 0.5;
          paint();
        },
        "quiet",
        "locate-fixed",
      ),
      button("Cancel", close, "surface"),
      apply,
    ),
  );
  const observer = new ResizeObserver(paint);
  observer.observe(original);
  document
    .getElementById("dialog")
    .addEventListener("close", () => observer.disconnect(), { once: true });
  paint();
}
