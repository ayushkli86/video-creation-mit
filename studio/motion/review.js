import { draw, frameOpacity, sample } from "../core.js";
import { loadSources } from "./sources.js";
import { $, isLive } from "./ui.js";

// Compare the renderer inputs at a common source frame. A change behind an
// opaque layer can still be marked. The two previews let the reviewer verify it.
function pictureSettings(layer, f) {
  const v = sample(layer, f);
  const fields = [v.kind, v.x, v.y, v.scale, v.rotation, frameOpacity(v, f)];
  if (v.kind !== "video") fields.push(v.color);
  if (v.kind === "video") fields.push(v.asset, f - v.start + v.offset);
  if (v.kind === "wave") fields.push(v.speed, v.twist, f - v.start + v.offset);
  if (v.kind === "text") fields.push(v.text, v.size);
  if (v.kind === "device")
    fields.push(
      v.size,
      v.tiltX,
      v.tiltY,
      v.progress,
      v.face,
      v.goal,
      v.trackColor,
      v.text,
      v.metric,
      v.high,
      v.low,
      [...v.hiddenParts].sort(),
    );
  if (v.kind === "shade") fields.push(v.size);
  if (v.kind === "disc") fields.push(v.size, !!v.soft);
  if (v.kind === "rectangle")
    fields.push(v.size, v.width ?? 2 * v.size, !!v.soft);
  return JSON.stringify(fields);
}

export function changedRanges(before, after) {
  const count = Math.max(before.frames, after.frames);
  const shared = new Map();
  for (const layer of before.layers) {
    const other = after.layers.find((l) => l.id === layer.id);
    if (other && JSON.stringify(layer) === JSON.stringify(other))
      shared.set(layer, other);
  }
  const visible = (p, f) => p.layers.filter((l) => l.visible && isLive(l, f));
  const result = [];
  for (let f = 0; f < count; f++) {
    const a = visible(before, f),
      b = visible(after, f);
    if (
      f < before.frames &&
      f < after.frames &&
      before.background === after.background &&
      a.length === b.length &&
      a.every(
        (l, i) =>
          shared.get(l) === b[i] ||
          pictureSettings(l, f) === pictureSettings(b[i], f),
      )
    )
      continue;
    if (result.at(-1)?.end === f) result.at(-1).end++;
    else result.push({ start: f, end: f + 1 });
  }
  return result;
}

export function reviewRevisions({ read, modal, api, commit }) {
  const { p, frame, editable } = read();
  modal("Compare revisions", $("#revision-template").innerHTML);
  const review = $("#review"),
    number = $("#review-number"),
    restore = $("#review-restore");
  const scrub = $("#review-time"),
    interval = $("#review-interval"),
    summary = $("#review-summary");
  const back = $("#review-older"),
    forward = $("#review-newer");
  const figures = [...review.querySelectorAll("figure")];
  const jumps = [...review.querySelectorAll(".review-jumps button")];
  const caption = $("#review-caption");
  let previous,
    ranges = [],
    request = 0,
    painting = 0,
    armed = false;
  number.max = p.revision - 1;
  restore.hidden = !editable;
  $("#review-exit").onclick = () => $("#dialog").close();
  $("#dialog").onkeydown = (event) => {
    if (event.target.matches("input, select, textarea")) return;
    const step =
      event.key === "ArrowRight" || event.key === "ArrowUp"
        ? 1
        : event.key === "ArrowLeft" || event.key === "ArrowDown"
          ? -1
          : 0;
    if (step) {
      event.preventDefault();
      show(clampFrame(scrub.valueAsNumber + step));
    } else if (event.key === "Home") {
      event.preventDefault();
      show(0);
    } else if (event.key === "End") {
      event.preventDefault();
      show(scrub.maxAsNumber);
    }
  };
  function clampFrame(n) {
    return Math.max(0, Math.min(scrub.maxAsNumber, n));
  }

  function labelRestore(confirm = false) {
    armed = confirm;
    caption.textContent = confirm
      ? "The whole scene will be copied into r" +
        (p.revision + 1) +
        ". Both versions stay available."
      : "Blue marks frames with changed render settings.";
    if (previous)
      restore.textContent =
        (confirm ? "Confirm restore r" : "Restore r") + previous.revision;
  }

  async function show(f) {
    const version = ++painting;
    scrub.value = f;
    $("#review-frame").textContent = "Frame " + f;
    const i = ranges.findIndex(({ start, end }) => f >= start && f < end);
    if (i !== -1) interval.selectedIndex = i;
    await Promise.all(
      [previous, p].map(async (scene, i) => {
        const area = figures[i],
          canvas = area.querySelector("canvas"),
          notice = area.querySelector("span");
        const unavailable = (message) => {
          canvas.style.visibility = "hidden";
          notice.hidden = false;
          notice.textContent = message;
        };
        if (f >= scene.frames) return unavailable("Outside this revision");
        try {
          const sources = await loadSources(scene.layers, f);
          if (version !== painting || !canvas.isConnected) return;
          draw(canvas.getContext("2d"), scene, f, sources);
          notice.hidden = true;
          canvas.style.visibility = "visible";
          canvas.dataset.frame = f;
        } catch {
          if (version === painting) unavailable("Missing source frame");
        }
      }),
    );
  }
  const jump = (index) => {
    const range = ranges[interval.selectedIndex];
    if (!range) return;
    const { start, end } = range;
    show([start, Math.floor((start + end - 1) / 2), end - 1][index]);
  };
  jumps.forEach((button, i) => (button.onclick = () => jump(i)));
  interval.onchange = () => jump(1);
  scrub.oninput = () => show(scrub.valueAsNumber);
  async function load(n) {
    if (!Number.isSafeInteger(n) || n < 0 || n >= p.revision) {
      number.value = previous?.revision ?? p.revision - 1;
      return;
    }
    const token = ++request;
    ++painting;
    number.value = n;
    back.disabled = n === 0;
    forward.disabled = n === p.revision - 1;
    restore.disabled = true;
    summary.textContent = "Loading r" + n + "…";
    labelRestore();
    review.classList.add("loading");
    try {
      const saved = await api("/timeline?revision=" + n);
      if (token !== request || !review.isConnected) return;
      if (saved.revision !== n || saved.scene !== p.scene)
        throw Error("Revision mismatch");
      previous = saved;
      ranges = changedRanges(previous, p);
      const total = Math.max(p.frames, previous.frames);
      scrub.max = total - 1;
      figures.forEach((fig, i) => {
        const scene = i ? p : previous;
        fig.querySelector("figcaption").textContent =
          (i ? "Current · " : "") + "r" + scene.revision + " · " + scene.name;
      });
      const length = ranges.reduce((n, r) => n + r.end - r.start, 0);
      summary.textContent = length
        ? length + " of " + total + " frames changed"
        : "Same render settings";
      const strip = $(".review-ranges");
      strip.replaceChildren();
      interval.replaceChildren();
      for (const { start, end } of ranges) {
        const mark = document.createElement("i");
        mark.style.left = (100 * start) / total + "%";
        mark.style.width = (100 * (end - start)) / total + "%";
        strip.append(mark);
        interval.add(
          new Option(
            start === end - 1
              ? "Frame " + start
              : "Frames " + start + "–" + (end - 1),
          ),
        );
      }
      interval.hidden = $(".review-jumps").hidden = !ranges.length;
      labelRestore();
      review.classList.remove("loading");
      restore.disabled = !editable;
      if (ranges.length) jump(1);
      else show(Math.min(frame, total - 1));
    } catch {
      if (token === request) {
        summary.textContent = "Revision r" + n + " is unavailable";
        caption.textContent = "Choose another revision.";
      }
    }
  }
  back.onclick = () => load(number.valueAsNumber - 1);
  forward.onclick = () => load(number.valueAsNumber + 1);
  number.onchange = () => load(number.valueAsNumber);
  restore.onclick = () => {
    if (!editable || restore.disabled || !previous || read().busy) return;
    if (!armed) return labelRestore(true);
    $("#dialog").close();
    commit("/undo", { revision: p.revision, from: previous.revision });
  };
  load(p.revision - 1);
}
