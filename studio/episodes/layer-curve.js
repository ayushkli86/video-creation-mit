import { segmentAt } from "../motion/timing.js";
import { sample, animatedFields } from "../core.js";

const labels = {
  x: "Position X",
  y: "Position Y",
  scale: "Scale",
  rotation: "Rotation",
  opacity: "Opacity",
  speed: "Speed",
  twist: "Twist",
  tiltX: "Tilt X",
  tiltY: "Tilt Y",
  progress: "Progress",
};
const formatter = new Intl.NumberFormat(undefined, {
  maximumFractionDigits: 3,
});

// This inspector plots the same samples as the renderer. Seeking and changing
// which property is displayed are view operations, so never save a revision.
export function layerCurve({ go }) {
  const get = (id) => document.getElementById(id);
  const selector = get("property"),
    plot = get("plot"),
    trace = get("trace");
  const prev = get("previous-key"),
    next = get("next-key");
  const marker = get("cursor"),
    count = get("key-total"),
    reading = get("property-value");
  let layer,
    keys = [],
    frames = 1,
    now = 0;
  const x = (f) => (frames < 2 ? 0 : f / (frames - 1));
  function paint(frame) {
    now = frame;
    const i = keys.findIndex((k) => k >= frame);
    const match = keys[i] === frame;
    count.textContent = keys.length
      ? (match ? i + 1 + " / " : "") +
        keys.length +
        (match ? "" : keys.length === 1 ? " key" : " keys")
      : "No keys";
    count.classList.toggle("at-key", match);
    prev.disabled = !keys.length || keys[0] >= frame;
    next.disabled = !keys.length || keys.at(-1) <= frame;
    if (!layer) return;
    const prop = selector.value;
    const value = sample(layer, frame)[prop];
    const pair = segmentAt(layer, prop, frame);
    const button = get("edit-bezier");
    button.hidden = !pair || document.body.classList.contains("readonly");
    if (pair)
      button.textContent = "Edit easing · " + pair.a.frame + "–" + pair.b.frame;
    get("ease-name").textContent = pair?.a.curves?.[prop]
      ? "Custom Bézier"
      : pair
        ? {
            linear: "Linear",
            smooth: "Smooth",
            spring: "Spring",
            out: "Ease out",
            expo: "Ease out expo",
          }[layer.ease]
        : "Constant";
    reading.textContent =
      formatter.format(value) +
      (["rotation", "tiltX", "tiltY"].includes(selector.value) ? "°" : "");
    marker.style.left = x(frame) * 100 + "%";
    plot.setAttribute("aria-valuenow", frame);
    plot.setAttribute(
      "aria-valuetext",
      "Frame " +
        frame +
        ", " +
        labels[selector.value] +
        " " +
        reading.textContent,
    );
  }
  function draw() {
    const prop = selector.value;
    const values = Array.from(
      { length: frames },
      (_, frame) => sample(layer, frame)[prop],
    );
    const lo = Math.min(...values),
      hi = Math.max(...values);
    const y = (n) => (hi === lo ? 47 : 80 - (66 * (n - lo)) / (hi - lo));
    const coord = (v, i) => (240 * x(i)).toFixed(2) + " " + y(v).toFixed(2);
    const line =
      "M" + values.map(coord).join("L") + (frames === 1 ? "L240 47" : "");
    trace.innerHTML =
      '<defs><linearGradient id="tint" x1="0" x2="0" y1="0" y2="1"><stop stop-color="currentColor" stop-opacity=".24" /><stop offset="1" stop-color="currentColor" stop-opacity=".01" /></linearGradient></defs>' +
      '<path d="' +
      line +
      'V94H0Z" fill="url(#tint)" /><path d="' +
      line +
      '" stroke="currentColor" stroke-width="1.75" fill="none" vector-effect="non-scaling-stroke" />' +
      layer.keys
        .filter((k) => prop in k)
        .map(
          (k) =>
            '<circle r="3.6" cx="' +
            240 * x(k.frame) +
            '" cy="' +
            y(k[prop]) +
            '" fill="currentColor" stroke="#0a1413" stroke-width="1.2"/>',
        )
        .join("");
    paint(now);
  }
  function set(item, total, frame) {
    const same = layer?.id === item?.id;
    layer = item;
    frames = total;
    now = frame;
    keys = layer?.keys.map((k) => k.frame) ?? [];
    get("graph").hidden = !layer;
    if (!layer) return paint(now);
    const current = same
      ? selector.value
      : item.kind === "device"
        ? "tiltY"
        : null;
    const options = animatedFields(layer);
    selector.replaceChildren(...options.map((k) => new Option(labels[k], k)));
    selector.value = options.includes(current)
      ? current
      : (options.find((k) => layer.keys.some((a) => k in a)) ?? "x");
    plot.setAttribute("aria-valuemax", frames - 1);
    draw();
  }
  selector.onchange = draw;
  prev.onclick = () => go(keys.findLast((k) => k < now));
  next.onclick = () => go(keys.find((k) => k > now));
  function scrub(event) {
    const bounds = plot.getBoundingClientRect();
    go(((event.clientX - bounds.left) / bounds.width) * (frames - 1));
  }
  plot.onpointerdown = (event) => {
    if (event.button !== 0) return;
    plot.setPointerCapture(event.pointerId);
    scrub(event);
  };
  plot.onpointermove = (event) => {
    if (plot.hasPointerCapture(event.pointerId)) scrub(event);
  };
  plot.onkeydown = (event) => {
    if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      event.stopPropagation();
      go(event.key === "Home" ? 0 : frames - 1);
    }
  };
  return { set, paint };
}
