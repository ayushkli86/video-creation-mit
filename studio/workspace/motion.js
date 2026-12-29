import { el, button, clamp, networks, timecode } from "../episodes/ui.js";
import { outputFrame, duration } from "../episodes/cut.js";
import {
  validateKeys,
  sampleCurve,
  insertKey,
  moveKey,
  spatialHandles,
  MAX_TITLE_FRAME,
} from "../episodes/motion.js";
import { makeMotionPreview } from "./motion-preview.js";

const field = (label, control) => el("label", "ws-field", label, control);
const presets = {
  Linear: [0, 0, 1, 1],
  "Ease in": [0.42, 0, 1, 1],
  "Ease out": [0, 0, 0.58, 1],
  "Ease both": [0.42, 0, 0.58, 1],
};
const undoChord = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘Z" : "Ctrl+Z";

export async function mount(host, ctx) {
  host.classList.add("motion-lab");
  const editable = ctx.role !== "reviewer";
  const output = ctx.episode.outputs[ctx.channel];
  const last = Math.max(
    0,
    Math.min(output.titleFrames, duration(ctx.episode, ctx.channel)) - 1,
  );
  const playhead = clamp(
    outputFrame(ctx.episode, ctx.channel, ctx.frame),
    0,
    last,
  );
  const undo = [],
    redo = [];
  let saved = structuredClone(output.keys ?? []);
  let tick = 0;
  const model = {
    output,
    keys: structuredClone(saved),
    preview: playhead,
    index: -1,
    editable,
    busy: false,
    ease: (t) => sampleCurve(model.keys[model.index].curve, t),
    move: (index, coords) => moveKey(model.keys, index, coords),
    record(initial) {
      if (JSON.stringify(initial) === JSON.stringify(model.keys)) return;
      undo.push(initial);
      if (undo.length > 80) undo.shift();
      redo.length = 0;
    },
    draw,
  };
  function nearest() {
    model.index = model.keys.findLastIndex((k) => k.frame <= model.preview);
    if (model.index < 0 && model.keys.length) model.index = 0;
  }
  nearest();
  const view = makeMotionPreview(ctx, model);
  const dirty = () => JSON.stringify(saved) !== JSON.stringify(model.keys);
  const stop = () => {
    cancelAnimationFrame(tick);
    tick = 0;
  };
  ctx.signal.addEventListener("abort", stop, { once: true });
  function change(update) {
    if (!editable || model.busy) return;
    const initial = structuredClone(model.keys);
    try {
      update();
      model.record(initial);
      draw();
    } catch (error) {
      model.keys = initial;
      ctx.notify(error.message, true);
    }
  }
  function setPreview(frame) {
    model.preview = clamp(Math.round(frame), 0, MAX_TITLE_FRAME);
    nearest();
    draw();
  }
  function step(from, to) {
    if (!from.length || model.busy) return;
    to.push(model.keys);
    model.keys = from.pop();
    nearest();
    draw();
  }
  function number(label, value, min, max, step, apply, enabled = true) {
    const input = el("input");
    Object.assign(input, {
      type: "number",
      min,
      max,
      step,
      required: true,
      disabled: !enabled || model.busy,
    });
    input.value = String(Number(value.toFixed(5)));
    input.onchange = () => {
      if (!input.value || !Number.isFinite(input.valueAsNumber)) {
        draw();
        return;
      }
      const n = clamp(input.valueAsNumber, min, max);
      apply(step === 1 ? Math.round(n) : n);
    };
    return field(label, input);
  }
  async function save(propose) {
    if (!editable || model.busy || !dirty()) return;
    model.busy = true;
    draw();
    try {
      const keys = validateKeys(model.keys);
      if (propose) {
        await ctx.propose(
          { keys },
          "Review the edited motion path and easing.",
        );
        return;
      }
      const result = await ctx.edit([
        { type: "edit", channel: ctx.channel, changes: { keys } },
      ]);
      if (!result || ctx.signal.aborted) return;
      saved = structuredClone(result.outputs[ctx.channel].keys);
      model.keys = structuredClone(saved);
      undo.length = redo.length = 0;
      ctx.notify("Title motion saved in revision " + result.revision + ".");
    } catch (error) {
      ctx.notify(error.message, true);
    } finally {
      model.busy = false;
      draw();
    }
  }
  function intervalOf(keys, index) {
    const key = keys[index],
      next = keys[index + 1];
    if (!key) return "No key selected";
    if (!next)
      return "Key f" + key.frame + " · last key, no following interval";
    return (
      "Key f" +
      key.frame +
      " · interval [" +
      key.frame +
      ", " +
      next.frame +
      ")"
    );
  }
  function ruler(keys, index, preview) {
    const track = el("div", "motion-ruler");
    track.tabIndex = 0;
    track.setAttribute("role", "slider");
    track.setAttribute("aria-label", "Title frame ruler");
    track.setAttribute("aria-valuemin", "0");
    track.setAttribute("aria-valuemax", String(last));
    track.setAttribute("aria-valuenow", String(Math.min(preview, last)));
    track.setAttribute(
      "aria-valuetext",
      "Title frame " + preview + " · " + timecode(preview),
    );
    const span = Math.max(last, 1);
    const lane = el("div", "motion-ruler-lane");
    const head = el("i", "motion-ruler-playhead");
    head.style.left = (Math.min(preview, last) / span) * 100 + "%";
    lane.append(head);
    keys.forEach((point, i) => {
      const mark = button(
        "",
        () => setPreview(point.frame),
        "motion-ruler-key",
      );
      mark.style.left = (point.frame / span) * 100 + "%";
      mark.setAttribute("aria-pressed", String(index === i));
      mark.setAttribute("aria-label", "Select key at frame " + point.frame);
      mark.title = "Key f" + point.frame;
      lane.append(mark);
    });
    const ticks = el("div", "motion-ruler-ticks");
    ticks.append(
      el("span", "", "f0"),
      el("span", "", "f" + Math.round(last / 2)),
      el("span", "", "f" + last),
    );
    track.append(lane, ticks);
    track.onclick = (event) => {
      if (event.target.closest("button")) return;
      const box = lane.getBoundingClientRect();
      const t = clamp((event.clientX - box.left) / box.width, 0, 1);
      setPreview(Math.round(t * last));
    };
    track.onkeydown = (event) => {
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        setPreview(preview - 1);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        setPreview(Math.min(last, preview + 1));
      } else if (event.key === "Home") {
        event.preventDefault();
        setPreview(0);
      } else if (event.key === "End") {
        event.preventDefault();
        setPreview(last);
      }
    };
    return track;
  }
  function draw() {
    if (ctx.signal.aborted) return;
    stop();
    const showGuide = host.querySelector(".motion-guide")?.open;
    const focus = document.activeElement;
    const restoreFocus = focus?.closest(".motion-ruler")
      ? ".motion-ruler"
      : focus?.matches(".motion-controls input[type=range]")
        ? ".motion-controls input[type=range]"
        : focus?.matches(".motion-lab-key")
          ? '.motion-lab-key[aria-pressed="true"]'
          : null;
    const { keys, index, preview, busy } = model;
    const key = keys[index],
      next = keys[index + 1],
      canChange = editable && !busy;
    const modified = dirty();
    ctx.setDirty?.(modified);
    const dest = networks[ctx.channel] || ctx.channel;
    const toolbar = el("div", "motion-actions ws-row");
    const action = (text, run, kind, enabled, glyph) => {
      const b = button(text, run, kind, glyph);
      b.title = text;
      b.disabled = !enabled || busy;
      toolbar.append(b);
      return b;
    };
    if (editable) {
      action("Undo", () => step(undo, redo), "quiet", undo.length, "undo-2");
      action("Redo", () => step(redo, undo), "quiet", redo.length, "redo-2");
      action(
        "Reset",
        () =>
          change(() => {
            model.keys = structuredClone(saved);
            nearest();
          }),
        "quiet",
        modified,
        "rotate-ccw",
      );
      toolbar.append(el("span", "space"));
      action("Compare", () => save(true), "surface", modified, "columns-2");
      action(
        busy ? "Saving…" : "Apply",
        () => save(false),
        "primary",
        modified,
        "check",
      );
    } else toolbar.append(el("span", "ws-note", "Review mode"));
    const frameReadout = el("span", "motion-status-frame");
    const status = el(
      "div",
      "motion-status",
      frameReadout,
      el("span", "motion-status-select", intervalOf(keys, index)),
      el(
        "span",
        modified ? "motion-status-dirty" : "ws-note",
        modified ? "Unsaved keys" : "Saved keys",
      ),
    );
    const scrub = el("input");
    Object.assign(scrub, {
      type: "range",
      min: 0,
      max: last,
      value: Math.min(preview, last),
      step: 1,
    });
    scrub.setAttribute("aria-label", "Scrub title motion");
    const play = button(
      "",
      () => {
        if (tick) {
          stop();
          draw();
          return;
        }
        const start = performance.now(),
          from = model.preview >= last ? 0 : model.preview;
        play.setAttribute("aria-label", "Stop motion preview");
        play.style.setProperty("--icon", "url(/icons/pause.svg)");
        const animate = (now) => {
          const f = Math.min(last, from + Math.floor((now - start) * 0.03));
          if (f !== model.preview) {
            model.preview = f;
            scrub.value = f;
            view.paint();
          }
          if (f === last) {
            nearest();
            draw();
          } else tick = requestAnimationFrame(animate);
        };
        tick = requestAnimationFrame(animate);
      },
      "square surface",
      "play",
    );
    play.setAttribute("aria-label", "Play title motion");
    play.disabled = last === 0;
    scrub.oninput = () => {
      stop();
      model.preview = scrub.valueAsNumber;
      view.paint();
    };
    scrub.onchange = () => {
      nearest();
      draw();
    };
    const controls = el(
      "div",
      "motion-controls ws-row",
      play,
      scrub,
      number("Frame", preview, 0, Math.max(last, preview), 1, setPreview),
      button("Playhead", () => setPreview(playhead), "quiet", "locate-fixed"),
    );
    if (editable) {
      const add = button(
        "Add key",
        () =>
          change(() => {
            model.keys = insertKey({ ...output, keys }, preview);
            nearest();
          }),
        "surface",
        "diamond-plus",
      );
      add.disabled =
        busy ||
        preview > last ||
        keys.some((k) => k.frame === preview) ||
        !output.titleFrames;
      const remove = button(
        "Delete key",
        () =>
          change(() => {
            keys.splice(index, 1);
            nearest();
          }),
        "quiet",
      );
      remove.disabled = busy || !key;
      controls.append(add, remove);
    }
    const keyList = el("div", "motion-lab-keys");
    keys.forEach((point, i) => {
      const row = button(
        "f" + point.frame,
        () => setPreview(point.frame),
        "motion-lab-key",
        "diamond",
      );
      row.setAttribute("aria-pressed", String(index === i));
      row.title = "Select frame " + point.frame;
      keyList.append(row);
    });
    if (!keys.length)
      keyList.append(
        el(
          "p",
          "ws-note",
          "Add one key here, then move to another frame and add a second key.",
        ),
      );
    const info = el("div", "motion-lab-readout");
    model.readout = info;
    const fields = el("div", "motion-lab-fields");
    if (key) {
      fields.append(
        number(
          "Key frame",
          key.frame,
          0,
          Math.max(last, key.frame),
          1,
          (value) =>
            change(() => {
              if (keys.some((k, i) => i !== index && k.frame === value))
                throw Error("Another key already uses that frame.");
              key.frame = value;
              keys.sort((a, b) => a.frame - b.frame);
              model.preview = value;
              nearest();
            }),
          canChange,
        ),
      );
      for (const [name, label, min, max] of [
        ["x", "X", 0, 1],
        ["y", "Y", 0, 1],
        ["opacity", "Opacity", 0, 1],
        ["scale", "Scale", 0.25, 2],
      ]) {
        fields.append(
          number(
            label,
            key[name],
            min,
            max,
            0.001,
            (v) =>
              change(() => {
                if (name === "x" || name === "y")
                  model.move(index, { [name]: v });
                else key[name] = v;
              }),
            canChange,
          ),
        );
      }
    }
    const left = el(
      "div",
      "ws-stack motion-chart",
      el("h3", "", "Position"),
      el("p", "ws-note", "Drag a key or a blue handle."),
      view.path,
    );
    const right = el(
      "div",
      "ws-stack motion-chart",
      el("h3", "", "Easing"),
      el(
        "p",
        "ws-note",
        next
          ? "Motion from f" + key.frame + " to f" + next.frame
          : "Select a key that has a following key to edit easing.",
      ),
      view.curve,
    );
    if (key && next) {
      const toggles = el("div", "ws-row");
      for (const [label, isCurve] of [
        ["Straight", false],
        ["Bézier", true],
      ]) {
        const toggle = button(
          label,
          () =>
            change(() => {
              if (!isCurve) delete key.path;
              else if (!key.path) {
                key.path = spatialHandles(key, next);
                if (Math.hypot(next.x - key.x, next.y - key.y) < 0.2) {
                  key.path[0] = clamp(key.x - 0.16, 0, 1);
                  key.path[2] = clamp(next.x + 0.16, 0, 1);
                }
              }
            }),
          "surface",
        );
        toggle.disabled = !canChange;
        toggle.setAttribute(
          "aria-pressed",
          String(Boolean(key.path) === isCurve),
        );
        toggles.append(toggle);
      }
      left.append(toggles);
      const choices = el("div", "ws-row motion-presets");
      for (const [label, points] of Object.entries(presets)) {
        const preset = button(
          label,
          () => change(() => (key.curve = points.slice())),
          "surface",
        );
        preset.setAttribute(
          "aria-pressed",
          String(points.every((n, i) => n === key.curve[i])),
        );
        preset.disabled = !canChange;
        choices.append(preset);
      }
      right.append(choices);
      for (const [prop, side] of [
        ["path", left],
        ["curve", right],
      ]) {
        if (!key[prop]) continue;
        const handles = el("div", "motion-lab-fields handles");
        for (const [i, label] of ["X1", "Y1", "X2", "Y2"].entries()) {
          handles.append(
            number(
              label,
              key[prop][i],
              0,
              1,
              0.001,
              (v) =>
                change(() => {
                  if (prop === "curve" && i === 0)
                    v = Math.min(key.curve[2], v);
                  if (prop === "curve" && i === 2)
                    v = Math.max(key.curve[0], v);
                  key[prop][i] = v;
                }),
              canChange,
            ),
          );
        }
        side.append(handles);
      }
    }
    const inspect = el(
      "div",
      "motion-inspect",
      el("h3", "", key ? "Selected key f" + key.frame : "No key selected"),
      fields,
    );
    const tip =
      preview > last
        ? "This key is outside the visible title. Increase the title duration in Edit."
        : !output.title.trim() || !output.titleFrames
          ? "Set a title and its duration in Edit before animating."
          : "Values run from 0 to 1. Each curve controls the segment to the next key.";
    const consequence = el(
      "p",
      "motion-consequence",
      editable
        ? "Compare creates a proposal. Apply saves a new revision for " +
            dest +
            "."
        : "Review mode. Keys stay as saved on " + dest + ".",
    );
    const help = el(
      "dl",
      "motion-help",
      el("dt", "", "Drag"),
      el("dd", "", "Move a key or cyan handle. Escape restores the start."),
      el("dt", "", "Ruler"),
      el("dd", "", "Click a frame, or focus the ruler and use arrows."),
      el("dt", "", undoChord),
      el("dd", "", "Undo the last key edit. Shift+" + undoChord + " redoes."),
    );
    const track = ruler(keys, index, preview);
    const head = track.querySelector(".motion-ruler-playhead");
    const frameInput = controls.querySelector("input[type=number]");
    model.onFrame = (frame) => {
      const current = Math.min(frame, last);
      frameReadout.textContent = "f" + frame + " · " + timecode(frame);
      head.style.left = (100 * current) / Math.max(last, 1) + "%";
      track.setAttribute("aria-valuenow", current);
      track.setAttribute(
        "aria-valuetext",
        "Title frame " + current + " · " + timecode(current),
      );
      if (frameInput !== document.activeElement) frameInput.value = frame;
    };
    const manual = el(
      "details",
      "motion-guide",
      el("summary", "", "Shortcuts & values"),
      help,
      el("p", "ws-note", tip),
    );
    manual.open = Boolean(showGuide);
    const transport = el(
      "section",
      "ws-section motion-transport",
      controls,
      track,
      keyList,
      info,
    );
    const edit = el(
      "section",
      "ws-section motion-editor",
      el("div", "motion-lab-plots", left, right),
    );
    const values = el(
      "section",
      "ws-section motion-values",
      inspect,
      consequence,
      manual,
    );
    toolbar.insertBefore(status, toolbar.querySelector(".space"));
    host.replaceChildren(toolbar, transport, edit, values);
    if (restoreFocus)
      host.querySelector(restoreFocus)?.focus({ preventScroll: true });
    view.paint();
  }
  document.addEventListener(
    "keydown",
    (event) => {
      if (
        event.defaultPrevented ||
        !editable ||
        event.target.matches("input, textarea, select") ||
        document.querySelector("dialog[open]")
      )
        return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
        event.preventDefault();
        if (event.shiftKey) step(redo, undo);
        else step(undo, redo);
        return;
      }
      if (event.target.closest?.(".motion-ruler")) return;
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        setPreview(model.preview - 1);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        setPreview(model.preview + 1);
      }
    },
    { signal: ctx.signal },
  );
  draw();
}
