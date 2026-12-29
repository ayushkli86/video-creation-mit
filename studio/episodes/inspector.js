import { cropAt, focusPatch, shotAt } from "./crops.js";
import { addLookOptions, looks, sceneStyle, typefaces } from "./looks.js";
import {
  bounds,
  keptSpans,
  duration,
  outputFrame,
  sourceFrame,
} from "./cut.js";
import {
  sampleTitle,
  sampleCurve,
  positionAt,
  insertKey,
  scaleAt,
} from "./motion.js";
import {
  $,
  seconds,
  startOf,
  notify,
  clamp,
  report,
  icon,
  projectName,
} from "./ui.js";
import { dimensions } from "./layout.js";
import { chooseFocus } from "./reframe.js";

export function inspector({ player, getEpisode, getChannel, commit, canEdit }) {
  addLookOptions($("presentation"));
  $("font").replaceChildren(
    ...Object.entries(typefaces).map(([id, font]) => new Option(font.name, id)),
  );
  const output = () => getEpisode().outputs[getChannel()];
  const dirty = new Set();
  function edit(changes) {
    return commit([{ type: "edit", channel: getChannel(), changes }]);
  }
  function preview(changes) {
    const ep = getEpisode(),
      key = getChannel();
    player.preview({
      ...ep,
      outputs: { ...ep.outputs, [key]: { ...ep.outputs[key], ...changes } },
    });
  }
  function assign(id, value) {
    const field = $(id);
    if (!dirty.has(id) && field.value !== String(value)) field.value = value;
  }
  function size(scale) {
    const percent = Math.round(100 * scale);
    assign("title-scale", percent);
    $("scale-label").textContent = percent + "%";
    $("title-scale").setAttribute("aria-valuetext", percent + " percent");
  }
  function move(coords, save, patch = coords) {
    if (coords.scale != null) size(coords.scale);
    for (const axis of ["x", "y"])
      assign("pos-" + axis, Number((coords[axis] * 100).toFixed(1)));
    if (save) edit(patch);
  }
  let lastSegment;
  function showCurve(out, rel) {
    const keys = out.keys ?? [];
    const index = Math.max(
      0,
      Math.min(
        keys.length - 2,
        keys.findLastIndex((k) => k.frame <= rel),
      ),
    );
    const a = keys[index],
      b = keys[index + 1];
    if (lastSegment !== a || !a) {
      lastSegment = a;
      const [x1, y1, x2, y2] = a && b ? a.curve : [0, 0, 1, 1];
      $("ease-line").setAttribute(
        "d",
        "M4 29 C" +
          [4 + x1 * 48, 29 - y1 * 24, 4 + x2 * 48, 29 - y2 * 24, 52, 5].join(
            " ",
          ),
      );
      $("path-count").textContent =
        keys.length +
        (keys.length === 1 ? " key" : " keys") +
        (b ? " · f" + a.frame + " – " + b.frame : "");
    }
    const progress = b ? clamp((rel - a.frame) / (b.frame - a.frame), 0, 1) : 0;
    $("ease-marker").setAttribute("cx", 4 + 48 * progress);
    $("ease-marker").setAttribute(
      "cy",
      29 - 24 * (b ? sampleCurve(a.curve, progress) : 0),
    );
  }
  let targets = [];
  function keyTarget(step) {
    return step < 0
      ? targets.findLast((f) => f < player.frame)
      : targets.find((f) => f > player.frame);
  }
  for (const [id, step] of [
    ["previous-title-key", -1],
    ["next-title-key", 1],
  ]) {
    $(id).onclick = () => {
      const f = keyTarget(step);
      if (f != null) player.seek(f);
    };
  }
  let lastScope;
  function framing(frame) {
    const ep = getEpisode(),
      key = getChannel(),
      out = output();
    const scene = shotAt(ep, key, frame);
    const allowed = scene && out.fit === "cover";
    const source = ep.id + "-" + key;
    if (lastScope !== source) {
      lastScope = source;
      $("crop-scope").value =
        Object.hasOwn(looks, out.presentation) || out.shotCrops?.length
          ? "shot"
          : "all";
    }
    $("crop-range").hidden = !allowed;
    $("crop-scope").disabled = !canEdit() || !allowed;
    const here = cropAt(out, frame);
    if (scene) {
      const opt = $("crop-scope").options[0];
      const label = "Scene · " + scene.start + "–" + (scene.end - 1);
      if (opt.textContent !== label) opt.textContent = label;
    }
    for (const axis of ["x", "y"]) {
      const id = "focus-" + axis;
      assign(id, Math.round(here["focus" + axis.toUpperCase()] * 100));
      $(axis + "-label").textContent = $(id).value + "%";
    }
  }
  function focus(key, value, save) {
    player.pause();
    const out = output(),
      frame = player.frame;
    const scene =
      out.fit === "cover" && $("crop-scope").value === "shot"
        ? shotAt(getEpisode(), getChannel(), frame)
        : null;
    const here = cropAt(out, frame);
    try {
      if (save && here[key] === value && !out.shotCrops?.length) return;
      const changes =
        !scene && ($("crop-scope").value === "shot" || $("crop-range").hidden)
          ? { [key]: value }
          : focusPatch(
              out,
              { focusX: here.focusX, focusY: here.focusY, [key]: value },
              scene,
            );
      if (save) edit(changes);
      else preview(changes);
    } catch (error) {
      if (save) {
        draw();
        player.preview(getEpisode());
        report(error);
      }
    }
  }
  function position(frame) {
    const ep = getEpisode();
    if (!ep || player.dragging) return;
    const out = output(),
      rel = outputFrame(ep, getChannel(), frame);
    framing(frame);
    if (out.keys?.length) move(sampleTitle(out, rel), false);
    else size(1);
    $("title-scale").disabled =
      !canEdit() || rel < 0 || rel >= out.titleFrames || !out.title.trim();
    $("previous-title-key").disabled = keyTarget(-1) == null;
    $("next-title-key").disabled = keyTarget(1) == null;
    showCurve(out, rel);
    for (const axis of ["x", "y"])
      $("pos-" + axis).disabled =
        !canEdit() ||
        Boolean(out.keys?.length && (rel < 0 || rel >= out.titleFrames));
    $("keyframe").disabled = !canEdit() || rel < 0 || rel >= out.titleFrames;
    const here = out.keys?.some((k) => k.frame === rel) ?? false;
    if ($("keyframe").getAttribute("aria-pressed") !== String(here))
      icon($("keyframe"), here ? "diamond-minus" : "diamond-plus").setAttribute(
        "aria-pressed",
        String(here),
      );
    $("keyframe").title = here
      ? "Remove title key at frame " + rel
      : "Add title key at the playhead";
  }
  function trim(start, end) {
    const ep = getEpisode(),
      starts = [...ep.starts];
    if (output().range) {
      if (
        !Number.isInteger(start) ||
        !Number.isInteger(end) ||
        start < 0 ||
        start >= end ||
        end > ep.source.frames
      ) {
        notify("Use a positive interval within the recording.", true);
        draw();
        return;
      }
      if (start === output().range.start && end === output().range.end) return;
      return edit({ range: { start, end } });
    }
    starts[ep.opening] = start;
    if (
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < 0 ||
      end > ep.source.frames ||
      Math.max(...starts) >= end
    ) {
      notify(
        "Choose whole frames. Out must follow all three openings and stay inside the recording.",
        true,
      );
      draw();
      return;
    }
    if (start === startOf(ep) && end === ep.end) return;
    return commit([{ type: "cut", starts, end }]);
  }

  function draw() {
    const ep = getEpisode(),
      out = output();
    targets = (out.keys ?? [])
      .filter((k) => k.frame < out.titleFrames)
      .map((k) => sourceFrame(ep, getChannel(), k.frame))
      .filter((f) => f >= 0);
    assign("episode-name", ep.name);
    if ($("episode-name").title !== ep.name) {
      $("episode-name").title = ep.name;
      $("episode-label").replaceChildren(projectName(ep.name, "episode-title"));
    }
    const { start, end } = bounds(ep, getChannel());
    assign("in", start);
    assign("out", end);
    $("in").max = end - 1;
    $("out").min = out.range ? start + 1 : Math.max(...ep.starts) + 1;
    $("out").max = ep.source.frames;
    $("own-cut").setAttribute("aria-pressed", String(Boolean(out.range)));
    $("own-cut").title = out.range
      ? "Use the shared trim again"
      : "Trim this destination independently";
    $("scope-label").textContent = out.range ? "Independent" : "Shared cut";
    $("source-info").textContent =
      seconds(duration(ep, getChannel())) +
      " · 30 fps · " +
      (ep.source.hasAudio ? "Audio" : "Silent");
    $("source-info").title =
      ep.source.name + " · " + ep.source.width + " × " + ep.source.height;
    for (const node of document.querySelectorAll("[data-opening]")) {
      const index = Number(node.dataset.opening);
      node.setAttribute(
        "aria-pressed",
        String(
          out.range
            ? out.range.start === ep.starts[index]
            : index === ep.opening,
        ),
      );
      node.disabled =
        !canEdit() || Boolean(out.range && ep.starts[index] >= out.range.end);
      node.textContent = "ABC"[index] + " " + seconds(ep.starts[index]);
      node.title =
        (out.range ? "Start this destination" : "Start linked versions") +
        " at source frame " +
        ep.starts[index];
    }
    for (const node of document.querySelectorAll("[data-fit]"))
      node.setAttribute("aria-pressed", String(out.fit === node.dataset.fit));
    assign("title", out.title);
    assign("post", out.post);
    assign("length", out.titleFrames);
    move(out, false);
    position(player.frame);
    const style = out.style ?? {
      font: "Studio",
      color: "#ffffff",
      backing: "#080a10",
    };
    assign("font", style.font);
    assign("ink", style.color);
    assign("backing", style.backing);
    assign(
      "plate-opacity",
      Math.round((style.backgroundOpacity ?? 0.74) * 100),
    );
    $("lock-count").textContent = String(
      ep.protections?.[getChannel()]?.length ?? 0,
    );
    $("skips-count").textContent = String(ep.skips?.length ?? 0);
    $("seek-title").disabled = !out.title.trim() || !out.titleFrames;
    $("choose-focus").disabled = !canEdit();
    const size = dimensions(getChannel());
    const wide = ep.source.width / ep.source.height > size.width / size.height;
    const same =
      ep.source.width * size.height === size.width * ep.source.height;
    const horizontal = out.fit === "cover" ? wide : !wide;
    for (const axis of ["x", "y"]) {
      const id = "focus-" + axis;
      $(id).disabled = !canEdit() || same || (axis === "x") !== horizontal;
    }
    framing(player.frame);
    $("show-captions").checked = out.captions;
    $("presentation").value = out.presentation ?? "captions";
    $("presentation").disabled = !canEdit() || !out.captions;
    const wordsAvailable = ep.cues.some((c) => c.words?.length);
    $("presentation").querySelector('[value="words"]').disabled =
      !wordsAvailable;
    $("presentation").title = wordsAvailable
      ? "Choose how to display timed text."
      : "Use local transcription to enable word highlighting.";
  }

  function bind(id, read, save, live) {
    const node = $(id);
    node.oninput = () => {
      dirty.add(id);
      $("saved").textContent = "Editing…";
      const value = read(node);
      if (value != null) live?.(value);
    };
    node.onchange = () => {
      dirty.delete(id);
      const value = read(node);
      if (value != null) save(value);
      else {
        notify("Enter a value within the allowed range.", true);
        draw();
        player.preview(getEpisode());
      }
      if (!dirty.size && $("saved").textContent === "Editing…")
        $("saved").textContent = "Saved · r" + getEpisode().revision;
    };
    node.onblur = () => {
      // Browsers skip change if a user types and then returns to the saved value.
      if (dirty.delete(id) && !dirty.size) {
        $("saved").textContent = "Saved · r" + getEpisode().revision;
        player.preview(getEpisode());
      }
    };
    node.onkeydown = (event) => {
      if (event.key === "Escape") {
        dirty.delete(id);
        draw();
        player.preview(getEpisode());
        $("saved").textContent = "Saved · r" + getEpisode().revision;
        event.preventDefault();
        node.blur();
      } else if (
        event.key === "Enter" &&
        (node.tagName !== "TEXTAREA" || event.metaKey || event.ctrlKey)
      ) {
        event.preventDefault();
        node.blur();
      }
    };
  }
  const number = (input) =>
    input.value !== "" && input.validity.valid ? input.valueAsNumber : null;
  const percent = (input) =>
    number(input) === null ? null : clamp(input.valueAsNumber / 100, 0, 1);
  const fields = {
    title: ["title", (node) => node.value],
    post: ["post", (node) => node.value],
    length: ["titleFrames", number],
    "pos-x": ["x", percent],
    "pos-y": ["y", percent],
    "focus-x": ["focusX", percent],
    "focus-y": ["focusY", percent],
  };
  for (const [id, [key, read]] of Object.entries(fields)) {
    bind(
      id,
      read,
      (value) => {
        if (key.startsWith("focus")) return focus(key, value, true);
        if ((key === "x" || key === "y") && output().keys?.length) {
          try {
            edit(
              positionAt(
                output(),
                outputFrame(getEpisode(), getChannel(), player.frame),
                { [key]: value },
              ),
            );
          } catch (error) {
            draw();
            player.preview(getEpisode());
            report(error);
          }
        } else if (output()[key] !== value) edit({ [key]: value });
      },
      (value) => {
        if (key.startsWith("focus")) {
          $(id.at(-1) + "-label").textContent = Math.round(value * 100) + "%";
          return focus(key, value, false);
        }
        if ((key === "x" || key === "y") && output().keys?.length) {
          try {
            preview(
              positionAt(
                output(),
                outputFrame(getEpisode(), getChannel(), player.frame),
                { [key]: value },
              ),
            );
          } catch {
            /* Validate the final value on change. */
          }
        } else if (key !== "post") preview({ [key]: value });
      },
    );
  }
  bind(
    "episode-name",
    (node) => node.value.trim() || null,
    (name) => {
      if (name !== getEpisode().name) commit([{ type: "rename", name }]);
    },
  );
  bind("in", number, (start) => {
    trim(start, bounds(getEpisode(), getChannel()).end);
    player.seek(start);
  });
  bind("out", number, (end) => {
    trim(bounds(getEpisode(), getChannel()).start, end);
    player.seek(end - 1);
  });
  document.querySelectorAll("[data-fit]").forEach(
    (node) =>
      (node.onclick = () => {
        if (node.dataset.fit !== output().fit) edit({ fit: node.dataset.fit });
      }),
  );
  document.querySelectorAll("[data-opening]").forEach(
    (node) =>
      (node.onclick = () => {
        const opening = Number(node.dataset.opening),
          ep = getEpisode();
        player.seek(ep.starts[opening]);
        if (output().range) trim(ep.starts[opening], output().range.end);
        else if (opening !== ep.opening) commit([{ type: "cut", opening }]);
      }),
  );
  $("choose-focus").onclick = () => {
    player.pause();
    chooseFocus({
      scope: $("crop-scope").value,
      episode: getEpisode(),
      channel: getChannel(),
      frame: player.frame,
      video: $("source"),
      commit,
    });
  };
  $("own-cut").onclick = () =>
    edit({ range: output().range ? null : bounds(getEpisode(), getChannel()) });
  $("seek-title").onclick = () =>
    player.seek(keptSpans(getEpisode(), getChannel())[0].start);
  $("keyframe").onclick = () => {
    const out = output(),
      frame = outputFrame(getEpisode(), getChannel(), player.frame);
    const keys = out.keys ?? [];
    if (frame < 0 || frame >= out.titleFrames) return;
    if (keys.some((k) => k.frame === frame))
      return edit({ keys: keys.filter((k) => k.frame !== frame) });
    if (keys.length >= 120)
      return notify("Remove a title key before adding more.", true);
    edit({ keys: insertKey(out, frame) });
  };
  const resize = (value) =>
    scaleAt(
      output(),
      outputFrame(getEpisode(), getChannel(), player.frame),
      value,
    );
  $("title-scale").onpointerdown = () => player.pause();
  bind(
    "title-scale",
    (node) => node.valueAsNumber / 100,
    (value) => {
      try {
        const rel = outputFrame(getEpisode(), getChannel(), player.frame);
        if (sampleTitle(output(), rel).scale !== value) edit(resize(value));
        else player.preview(getEpisode());
      } catch (error) {
        draw();
        player.preview(getEpisode());
        report(error);
      }
    },
    (value) => {
      player.pause();
      try {
        preview(resize(value));
        size(value);
      } catch {
        /* Validate the final value on change. */
      }
    },
  );
  const readStyle = () => ({
    font: $("font").value,
    color: $("ink").value,
    backing: $("backing").value,
    backgroundOpacity: $("plate-opacity").valueAsNumber / 100,
  });
  for (const name of ["ink", "backing", "font", "plate-opacity"]) {
    $(name).oninput = () => preview({ style: readStyle() });
    $(name).onchange = () => edit({ style: readStyle() });
  }
  $("presentation").onchange = (event) => {
    const presentation = event.target.value;
    const preset = Object.hasOwn(looks, presentation);
    // Keep an author's custom colors and typeface on a layout-only change.
    const current = output();
    const autoStyle = sceneStyle(current.presentation);
    const untouched =
      !current.style ||
      Object.entries(autoStyle).every(([k, v]) => v === current.style[k]);
    edit({
      presentation,
      ...(untouched &&
        (preset || Object.hasOwn(looks, current.presentation)) && {
          style:
            preset || presentation === "cards"
              ? sceneStyle(presentation)
              : {
                  font: "Studio",
                  color: "#ffffff",
                  backing: "#080a10",
                  backgroundOpacity: 0.74,
                },
        }),
    });
  };
  $("show-captions").onchange = (event) =>
    edit({ captions: event.target.checked });
  return {
    draw,
    move,
    trim,
    position,
    get dirty() {
      return Boolean(dirty.size);
    },
  };
}
