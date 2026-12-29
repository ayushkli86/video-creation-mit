import { cropAt } from "../episodes/crops.js";
import { loadTypefaces } from "../episodes/looks.js";
import { button, el, timecode, logo, networks } from "../episodes/ui.js";
import { drawEpisode, drawBackground, dimensions } from "../episodes/layout.js";
import { duration, outputFrame, sourceFrame } from "../episodes/cut.js";

// Sample the current crop before titles and captions. Nearby pixels vote for the
// same bucket. A second pass favors distinct shades over near-identical blacks.
export function frameColors(pixels) {
  const bins = new Map();
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i],
      g = pixels[i + 1],
      b = pixels[i + 2];
    if (!pixels[i + 3]) continue;
    const k = (r >> 5) * 64 + (g >> 5) * 8 + (b >> 5);
    const bin = bins.get(k) ?? { n: 0, r: 0, g: 0, b: 0 };
    bin.n++;
    bin.r += r;
    bin.g += g;
    bin.b += b;
    bins.set(k, bin);
  }
  const pool = Array.from(bins.values(), (bin) => ({
    count: bin.n,
    rgb: [bin.r, bin.g, bin.b].map((x) => Math.round(x / bin.n)),
  }));
  const selection = [];
  while (pool.length && selection.length < 6) {
    let best = -1,
      score = 0;
    for (const [index, { count, rgb }] of pool.entries()) {
      const distance = selection.length
        ? Math.min(
            ...selection.map((color) =>
              Math.hypot(...color.map((x, j) => x - rgb[j])),
            ),
          )
        : 1;
      if (selection.length && distance < 34) continue;
      const weight = distance * Math.log2(1 + count);
      if (weight > score) {
        best = index;
        score = weight;
      }
    }
    if (best < 0) break;
    selection.push(pool.splice(best, 1)[0].rgb);
  }
  const light = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return selection
    .sort((a, b) => light(b) - light(a))
    .map(
      (rgb) => "#" + rgb.map((v) => v.toString(16).padStart(2, "0")).join(""),
    );
}

export function previewStyle(draft, output) {
  return {
    ...output.style,
    font: draft.font,
    color: draft.colors[0] ?? "#ffffff",
    backing: draft.colors[1] ?? "#080a10",
  };
}

export function brandPreview(ctx, getDraft, onColors) {
  const { channel, signal } = ctx;
  const video = el("video"),
    canvas = el("canvas"),
    surface = el("canvas"),
    small = el("canvas");
  const { width, height } = dimensions(channel);
  video.muted = true;
  video.playsInline = true;
  surface.width = width;
  surface.height = height;
  canvas.width = width / 2;
  canvas.height = height / 2;
  canvas.setAttribute("aria-label", "Brand preview for " + networks[channel]);
  small.width = width / 24;
  small.height = height / 24;
  const render = surface.getContext("2d", { alpha: false });
  const display = canvas.getContext("2d", { alpha: false });
  display.imageSmoothingQuality = "high";
  const sample = small.getContext("2d", { willReadFrequently: true });
  const scrub = el("input"),
    clock = el("span", "kit-clock");
  scrub.type = "range";
  scrub.min = 0;
  scrub.step = 1;
  scrub.max = duration(ctx.episode, channel) - 1;
  scrub.value = Math.max(0, outputFrame(ctx.episode, channel, ctx.frame));
  scrub.setAttribute("aria-label", "Brand preview frame");
  const blank = el("p", "ws-note", "Loading frame…");
  const stage = el("div", "kit-stage", canvas, blank);
  const old = button("Saved", () => show(false)),
    next = button("Brand", () => show(true));
  const header = el(
    "div",
    "kit-view-head",
    el("span", "ws-row", logo(el("i"), channel), networks[channel]),
    el("div", "kit-switch", old, next),
  );
  const node = el(
    "div",
    "kit-view",
    header,
    stage,
    el("div", "kit-scrub", scrub, clock),
  );
  let styled = true,
    frame;
  function paint() {
    if (
      signal.aborted ||
      video.readyState < 2 ||
      video.seeking ||
      frame == null
    )
      return;
    const episode = ctx.episode;
    const target = episode.outputs[channel];
    const output = styled
      ? { ...target, style: previewStyle(getDraft(), target) }
      : target;
    drawEpisode(
      render,
      video,
      { ...episode, outputs: { ...episode.outputs, [channel]: output } },
      channel,
      frame,
    );
    display.drawImage(surface, 0, 0, canvas.width, canvas.height);
    blank.hidden = true;
    canvas.hidden = false;
  }
  function show(value) {
    styled = value;
    old.setAttribute("aria-pressed", String(!styled));
    next.setAttribute("aria-pressed", String(styled));
    canvas.setAttribute(
      "aria-label",
      (value ? "Brand" : "Saved") + " preview for " + networks[channel],
    );
    paint();
  }
  function seek() {
    const n = scrub.valueAsNumber;
    frame = sourceFrame(ctx.episode, channel, n);
    clock.textContent = timecode(n);
    scrub.setAttribute(
      "aria-valuetext",
      "Output frame " + n + ", source frame " + frame,
    );
    if (video.readyState >= 1) video.currentTime = (frame + 0.1) / 30;
  }
  function ready() {
    if (signal.aborted || video.readyState < 2 || video.seeking) return;
    drawBackground(sample, video, cropAt(ctx.episode.outputs[channel], frame));
    onColors(
      frameColors(sample.getImageData(0, 0, small.width, small.height).data),
    );
    paint();
  }
  scrub.oninput = seek;
  video.onloadedmetadata = seek;
  video.onloadeddata = video.onseeked = ready;
  video.onerror = () => {
    if (signal.aborted) return;
    blank.textContent =
      "Reopen the original in Studio to recover this preview.";
    blank.hidden = false;
    canvas.hidden = true;
    scrub.disabled = true;
  };
  signal.addEventListener("abort", () => {
    video.removeAttribute("src");
    video.load();
  });
  video.src = "/api/episodes/" + ctx.episode.id + "/source.mp4";
  canvas.hidden = true;
  seek();
  show(true);
  loadTypefaces().then(paint);
  return { node, paint, show };
}
