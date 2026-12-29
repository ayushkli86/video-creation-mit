import { removeKeys as unkey } from "./timing.js";
import { animatedFields, sample, putKey } from "../core.js";
import { $, esc, clamp, refreshIcons, openTab, held, showSide } from "./ui.js";

const easings = {
  linear: "Linear",
  smooth: "Smooth",
  out: "Ease out",
  expo: "Ease out expo",
  spring: "Spring",
};
const labels = {
  tiltX: "Tilt X",
  tiltY: "Tilt Y",
  progress: "Progress",
  x: "X",
  y: "Y",
  rotation: "Rotation",
  scale: "Scale",
  opacity: "Opacity",
  speed: "Speed",
  twist: "Twist",
};
const limits = {
  tiltX: [-79, 51],
  tiltY: [-110, 42],
  x: [-4000, 4000],
  y: [-4000, 4000],
  scale: [0, 10],
  rotation: [-3600, 3600],
  progress: [0, 1],
  opacity: [0, 1],
  speed: [-8, 8],
  twist: [1, 12],
};
export function setValue(l, frame, k, value) {
  if (k === "fadeIn" || k === "fadeOut") delete l[k + "Offset"];
  if (limits[k]) value = clamp(value, ...limits[k]);
  if (
    animatedFields(l).includes(k) &&
    l.keys.some((key) => key[k] !== undefined)
  )
    putKey(l, frame, { [k]: value });
  else l[k] = value;
}
function options(map, now) {
  return Object.entries(map)
    .map(
      ([v, label]) =>
        '<option value="' +
        v +
        '" ' +
        (v === now ? "selected" : "") +
        ">" +
        label +
        "</option>",
    )
    .join("");
}
function icon(name, action, title, state) {
  const pressed = state === undefined ? "" : ' aria-pressed="' + state + '"';
  return (
    '<button data-icon="' +
    name +
    '" data-action="' +
    action +
    '" title="' +
    title +
    '"' +
    pressed +
    "></button>"
  );
}

export function inspector({ read, commit, stop, modal, notify }) {
  let linked = true,
    showCurve = !read().p.scene;
  const design = $("#inspector"),
    animation = $("#animation");
  function displayCurve(visible, prop) {
    showCurve = visible;
    $("#curve-panel").hidden = !visible;
    for (const id of [
      "#curve-mode",
      "#toggle-graph",
      '[data-action="curve"]',
    ]) {
      if ($(id)) held($(id), visible);
    }
    if (!visible) return;
    openTab($("#animate-tab"));
    showSide("inspector");
    const selector = $("#property");
    if (prop) {
      selector.value = prop;
      selector.onchange();
    }
    $("#curve-panel").scrollIntoView({ block: "nearest" });
  }
  function toggleCurve() {
    displayCurve(!showCurve || $("#animate-pane").hidden);
  }
  $("#curve-mode").onclick = $("#toggle-graph").onclick = toggleCurve;
  const activeAxes = ["tiltX", "tiltY"];
  function draw() {
    const { l, frame, editable, part, p } = read();
    for (const id of ["#split", "#remove", "#key"])
      $(id).disabled = !l || !editable;
    $("#curve-panel").hidden = !showCurve;
    for (const id of ["#curve-mode", "#toggle-graph"])
      held($(id), showCurve && !$("#animate-pane").hidden);
    if (!l) {
      design.innerHTML = animation.innerHTML =
        '<p class="empty">Add a layer to begin.</p>';
      return;
    }
    const v = sample(l, frame),
      key = l.keys.find((k) => k.frame === frame),
      props = animatedFields(l);
    function input(k, t = "number", fallback = 0) {
      const value = v[k] ?? fallback;
      return (
        '<input aria-label="' +
        k +
        '" data-field="' +
        k +
        '" type="' +
        t +
        '" ' +
        (t === "number" ? 'step="any" ' : "") +
        'value="' +
        esc(t === "number" ? Number(value.toFixed(3)) : value) +
        '">'
      );
    }
    const line = (name, k, type = "number", defaultValue) =>
      '<div class="line"><label>' +
      name +
      "</label>" +
      input(k, type, defaultValue) +
      (props.includes(k)
        ? '<button data-prop="' +
          k +
          '" class="' +
          (key?.[k] !== undefined ? "on" : "") +
          '" title="Toggle key for ' +
          k +
          '" data-icon="diamond"></button>'
        : "") +
      "</div>";
    const device = l.kind === "device";
    const i = p.layers.indexOf(l);
    let custom = "";
    if (device) {
      custom =
        '<div class="line"><label>Screen</label><select data-field="face" aria-label="Screen">' +
        options({ daily: "Activity", chart: "Chart" }, l.face) +
        "</select></div>" +
        line("Date", "text", "text") +
        line("Goal", "goal") +
        (l.face === "chart"
          ? line("Legend", "metric", "text") +
            line("Upper", "high", "text") +
            line("Lower", "low", "text")
          : "") +
        '</div><div class="group"><strong>Activity ring</strong>' +
        line("Radius", "size") +
        line("Fill", "color", "color") +
        line("Track", "trackColor", "color") +
        line("Progress", "progress") +
        '</div><div class="group"><strong>Tilt</strong>' +
        line("X°", "tiltX") +
        line("Y°", "tiltY");
    } else {
      if (l.kind === "text") custom += line("Text", "text", "text");
      if (["text", "disc", "rectangle", "shade"].includes(l.kind))
        custom += line(
          l.kind === "rectangle"
            ? "Half height"
            : l.kind === "shade"
              ? "Falloff"
              : "Size",
          "size",
        );
      if (l.kind === "rectangle")
        custom += line("Width", "width", "number", l.size * 2);
      if (["disc", "rectangle"].includes(l.kind))
        custom +=
          '<div class="line"><label>Fill</label><select data-field="soft" aria-label="Fill style">' +
          options({ false: "Solid", true: "Gradient" }, String(!!l.soft)) +
          "</select></div>";
      if (l.kind !== "video") custom += line("Color", "color", "color");
      if (l.kind === "wave")
        custom += line("Twist", "twist") + line("Speed", "speed");
    }
    design.innerHTML =
      '<div class="group"><div class="line layer-name">' +
      input("name", "text") +
      '<button data-move="-1" data-icon="arrow-up" title="Move forward" ' +
      (i === 0 ? "disabled" : "") +
      '></button><button data-move="1" data-icon="arrow-down" title="Move backward" ' +
      (i === p.layers.length - 1 ? "disabled" : "") +
      "></button></div>" +
      custom +
      '</div><div class="group"><strong>Transform</strong>' +
      line("X", "x") +
      line("Y", "y") +
      line("Scale", "scale") +
      line("Rotation", "rotation") +
      line("Opacity", "opacity") +
      '</div><div class="group"><strong>Timing</strong><div class="line"><label>In / Out</label>' +
      input("start") +
      input("end") +
      "</div>" +
      (l.kind === "video" ? line("Source in", "offset") : "") +
      '<div class="line"><label>Easing</label><select aria-label="Easing" data-field="ease">' +
      options(easings, l.ease) +
      "</select></div></div>";
    const ref = {
      screen: "text",
      metric: "metric",
      high: "high",
      low: "low",
      dial: "size",
      arc: "progress",
      trail: "trackColor",
      goal: "color",
      bars: "color",
      histogram: "metric",
    }[part];
    if (ref)
      design
        .querySelector('[data-field="' + ref + '"]')
        ?.closest(".line")
        ?.classList.add("part-line");
    const fade = (side, name) =>
      '<div class="anim-head"><span>Fade ' +
      name.toLowerCase() +
      "</span>" +
      (l[side]
        ? '<label class="fade-frames">' +
          input(side) +
          " f</label>" +
          icon("x", side, "Remove fade " + name.toLowerCase())
        : icon("plus", side, "Fade " + name.toLowerCase())) +
      "</div>";
    let body =
      '<div class="anim-head">Animations' +
      icon("plus", "animate", "Animate a property") +
      "</div>" +
      fade("fadeIn", "In") +
      fade("fadeOut", "Out");
    const axesKey = activeAxes.every((k) => key?.[k] !== undefined);
    if (device)
      body +=
        '<div class="anim-section"><div class="anim-title" data-icon="rotate-3d">Tilt<div class="spacer"></div>' +
        icon("x", "reset", "Remove tilt motion") +
        '</div><label class="mini-label">Tilt</label><div class="tilt-inputs"><label>X ' +
        input("tiltX") +
        "°</label><label>Y " +
        input("tiltY") +
        "°</label></div>" +
        '<label class="mini-label">Direction &amp; mode</label><div class="direction"><div>' +
        icon("arrow-left", "left", "Tilt left", v.tiltY < 0) +
        icon("arrow-right", "right", "Tilt right", v.tiltY >= 0) +
        "</div><div>" +
        icon("link", "link", "Key both tilt axes together", linked) +
        icon("pin", "pin", "Toggle tilt keyframe", axesKey) +
        "</div></div>";
    else
      body +=
        '<div class="anim-section"><div class="anim-title" data-icon="move">Transform<div class="spacer"></div>' +
        icon("diamond-plus", "keys", "Key all properties") +
        "</div>" +
        line("X", "x") +
        line("Y", "y") +
        line("Scale", "scale") +
        line("Angle", "rotation") +
        line("Opacity", "opacity");
    animation.innerHTML =
      body +
      '<label class="mini-label">Easing</label><div class="ease-picker"><span data-icon="spline"><select aria-label="Animation easing" data-field="ease">' +
      options(easings, l.ease) +
      "</select></span>" +
      icon("sliders-horizontal", "curve", "Show animation curve", showCurve) +
      "</div></div>";
    for (const node of [design, animation]) {
      if (!editable)
        for (const control of node.querySelectorAll(
          'input,button:not([data-action="curve"]),select',
        ))
          control.disabled = true;
      refreshIcons(node);
    }
  }
  function change(e) {
    const { l, busy, editable, frame } = read();
    const el = e.target,
      k = el.dataset.field;
    if (!k || !editable || busy || !l) return;
    stop();
    const value =
      el.type === "number"
        ? el.valueAsNumber
        : k === "soft"
          ? el.value === "true"
          : el.value;
    if (Number.isNaN(value)) {
      draw();
      return;
    }
    if (
      linked &&
      activeAxes.includes(k) &&
      l.keys.some((key) => activeAxes.some((axis) => key[axis] !== undefined))
    ) {
      const v = sample(l, frame);
      putKey(l, frame, { tiltX: v.tiltX, tiltY: v.tiltY });
    }
    setValue(l, frame, k, value);
    commit();
  }
  function click(e) {
    const btn = e.target.closest("button");
    const { l, p, frame, busy, editable } = read();
    if (!btn || busy || !l) return;
    stop();
    const { prop, action, move } = btn.dataset;
    if (action === "curve")
      return displayCurve(!showCurve, l.kind === "device" ? "tiltY" : null);
    if (!editable) return;
    const v = sample(l, frame);
    if (prop || action === "pin") {
      const fields = prop ? [prop] : activeAxes;
      const key = l.keys.find((k) => k.frame === frame);
      if (fields.every((k) => key?.[k] !== undefined)) unkey(l, fields, frame);
      else putKey(l, frame, Object.fromEntries(fields.map((k) => [k, v[k]])));
    } else if (move) {
      const i = p.layers.indexOf(l);
      p.layers.splice(i, 1);
      p.layers.splice(Math.max(0, i + Number(move)), 0, l);
    } else if (action === "fadeIn" || action === "fadeOut") {
      delete l[action + "Offset"];
      if (l[action]) delete l[action];
      else if (l.end - l.start < 2)
        return notify("A fade needs at least two frames.");
      else l[action] = Math.min(15, Math.floor((l.end - l.start) / 2));
    } else if (action === "link") {
      linked = !linked;
      held(btn, linked);
      return;
    } else if (action === "reset") {
      unkey(l, activeAxes);
      l.tiltX = 0;
      l.tiltY = 0;
    } else if (action === "left" || action === "right") {
      const sign = action === "left" ? -1 : 1;
      setValue(l, frame, "tiltY", sign * Math.max(8, Math.abs(v.tiltY)));
      if (linked && l.keys.some((key) => key.tiltY !== undefined))
        setValue(l, frame, "tiltX", v.tiltX);
    } else if (action === "keys") return $("#key").click();
    else if (action === "animate") {
      modal(
        "Add keyframe",
        "<p>Choose a property to key at frame " +
          frame +
          '. Change its value at a different frame to animate it.</p><div class="key-options">' +
          animatedFields(l)
            .map(
              (k) =>
                '<button data-animate="' +
                k +
                '" data-icon="diamond-plus">' +
                labels[k] +
                "</button>",
            )
            .join("") +
          "</div>",
      );
      for (const button of document.querySelectorAll("[data-animate]"))
        button.onclick = () => {
          const k = button.dataset.animate;
          $("#dialog").close();
          displayCurve(true, k);
          if (
            !l.keys.some((key) => key.frame === frame && key[k] !== undefined)
          ) {
            putKey(l, frame, { [k]: v[k] });
            commit();
          }
        };
      return;
    } else return;
    commit();
  }
  for (const el of [design, animation]) {
    el.onchange = change;
    el.onclick = click;
  }
  return { draw, displayCurve };
}
