import { draw } from "../core.js";
import { curveDraft, interpolate, segmentAt, setCurve } from "./timing.js";
import { $, clamp, held } from "./ui.js";
import { loadSources } from "./sources.js";

// The original and candidate share footage and clock. The only write is Apply.
export function editBezier({ read, modal, commit }) {
  const { p, l, frame } = read(),
    select = $("#property"),
    prop = select.value;
  const pair = segmentAt(l, prop, frame);
  if (!pair) return;
  const { a, b } = pair;
  const draft = structuredClone(l);
  const candidate = {
    ...p,
    layers: p.layers.map((layer) => (layer === l ? draft : layer)),
  };
  const original = a.curves?.[prop];
  const suggestion = {
    out: [0.17, 0.84, 0.44, 1],
    expo: [0.16, 1, 0.3, 1],
    linear: [0.25, 0.25, 0.75, 0.75],
    smooth: [0.333, 0, 0.667, 1],
    spring: [0.18, 1, 0.35, 1],
  }[l.ease];
  let handles = [...(original ?? suggestion)],
    reset = false,
    compare = false,
    paintID = 0,
    grab;
  const opened = [...handles];
  const pending = () => curveDraft(original, opened, handles, reset);
  modal(
    select.selectedOptions[0].textContent +
      " · Frames " +
      a.frame +
      "–" +
      b.frame,
    $("#bezier-template").innerHTML,
  );
  const dialog = $("#dialog"),
    canvas = $("dialog canvas"),
    box = $("#bezier-box");
  const fields = [...dialog.querySelectorAll(".coordinates input")];
  const knobs = [...box.querySelectorAll("button")];
  const range = $("#curve-time"),
    apply = $("#apply-curve");
  range.min = a.frame;
  range.max = b.frame;
  range.value =
    frame > a.frame && frame < b.frame
      ? frame
      : Math.floor((a.frame + b.frame) / 2);
  if (!original)
    $(".curve-help").textContent +=
      " The layer easing stays until a handle moves.";
  $("#cancel-curve").onclick = () => dialog.close();
  async function picture() {
    const n = range.valueAsNumber,
      id = ++paintID;
    const project = compare ? p : candidate;
    $("#curve-frame").textContent = "f " + n;
    held($("#saved-curve"), compare);
    held($("#draft-curve"), !compare);
    try {
      const sources = await loadSources(project.layers, n);
      if (id === paintID && canvas.isConnected)
        draw(canvas.getContext("2d"), project, n, sources);
    } catch {
      if (id === paintID && canvas.isConnected)
        $("#curve-frame").textContent = "Missing frame";
    }
  }
  range.oninput = picture;
  $("#saved-curve").onclick = () => {
    compare = true;
    picture();
  };
  $("#draft-curve").onclick = () => {
    compare = false;
    picture();
  };
  function path(h) {
    const points = [];
    for (let i = 0; i <= 100; i++)
      points.push(i * 2 + "," + (120 - 120 * interpolate(l.ease, i / 100, h)));
    return "M" + points.join("L");
  }
  $(".old-ease").setAttribute("d", path(original));
  function update() {
    compare = false;
    const { next, changed } = pending();
    setCurve(draft, prop, a.frame, b.frame, next);
    $(".new-ease").setAttribute("d", path(next));
    const [x, y, u, v] = handles;
    $(".connectors").setAttribute(
      "d",
      "M0,120L" +
        x * 200 +
        "," +
        (120 - y * 120) +
        "M200,0L" +
        u * 200 +
        "," +
        (120 - v * 120),
    );
    for (let i = 0; i < 2; i++) {
      knobs[i].style.left = handles[i * 2] * 100 + "%";
      knobs[i].style.top = (1 - handles[i * 2 + 1]) * 100 + "%";
    }
    fields.forEach((f, i) => {
      f.value = handles[i];
    });
    apply.disabled = !changed;
    apply.textContent = reset ? "Remove override" : "Apply curve";
    $("#base-ease").disabled = !original;
    picture();
  }
  const normal = (n) => Math.round(clamp(n, 0, 1) * 1000) / 1000;
  fields.forEach(
    (input, i) =>
      (input.onchange = () => {
        if (Number.isFinite(input.valueAsNumber)) {
          handles[i] = normal(input.valueAsNumber);
          reset = false;
        }
        update();
      }),
  );
  knobs.forEach((knob, i) => {
    const start = i * 2;
    knob.onpointerdown = (e) => {
      if (grab || e.button !== 0) return;
      grab = { id: e.pointerId, handles: handles.slice(), reset };
      knob.setPointerCapture(e.pointerId);
    };
    knob.onpointermove = (e) => {
      if (grab?.id !== e.pointerId) return;
      const rect = box.getBoundingClientRect();
      handles[start] = normal((e.clientX - rect.left) / rect.width);
      handles[start + 1] = normal(1 - (e.clientY - rect.top) / rect.height);
      reset = false;
      update();
    };
    knob.onpointerup = (e) => {
      if (e.pointerId === grab?.id) grab = null;
    };
    knob.onlostpointercapture = knob.onpointercancel = (e) => {
      if (e.pointerId !== grab?.id) return;
      handles = grab.handles;
      reset = grab.reset;
      grab = null;
      update();
    };
    knob.onkeydown = (e) => {
      if (!["ArrowUp", "ArrowLeft", "ArrowRight", "ArrowDown"].includes(e.key))
        return;
      e.preventDefault();
      const index = start + Number(["ArrowUp", "ArrowDown"].includes(e.key));
      const sign = ["ArrowUp", "ArrowRight"].includes(e.key) ? 1 : -1;
      handles[index] = normal(
        handles[index] + sign * (e.shiftKey ? 0.1 : 0.01),
      );
      reset = false;
      update();
    };
  });
  $("#base-ease").onclick = () => {
    reset = true;
    handles = [...suggestion];
    update();
  };
  apply.onclick = () => {
    const { next, changed } = pending();
    if (!changed || read().busy || !read().editable) return;
    setCurve(l, prop, a.frame, b.frame, next);
    dialog.close();
    commit();
  };
  update();
}
