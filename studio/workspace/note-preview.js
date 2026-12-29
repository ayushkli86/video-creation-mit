import { clamp, el, icon, networks, timecode } from "../episodes/ui.js";
import { drawEpisode, dimensions } from "../episodes/layout.js";
import { outputFrame } from "../episodes/cut.js";
import { loadTypefaces } from "../episodes/looks.js";

// Notes use absolute source frames and positions in the chosen delivery. Render
// at delivery size and keep the marker out of the picture, just like Studio.
export function notePreview({ episode, signal }) {
  const video = el("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  const canvas = el("canvas");
  const render = canvas.getContext("2d", { alpha: false });
  const marker = icon(el("span", "note-marker"), "message-square");
  const picture = el("div", "note-picture", canvas, marker);
  const message = el("p", "ws-note", "Loading frame…");
  const stage = el("div", "note-stage", picture, message);
  const clock = el("output", "micro");
  const scrub = el("input");
  Object.assign(scrub, {
    type: "range",
    min: 0,
    max: episode.source.frames - 1,
    step: 1,
  });
  scrub.setAttribute("aria-label", "Note start on source timeline");
  const status = el("span", "ws-note");
  const panel = el(
    "div",
    "note-preview",
    stage,
    el("div", "note-scrub", clock, scrub, status),
  );
  picture.hidden = true;
  let fields;
  const total = episode.source.frames;
  function intervalLength() {
    if (!fields.start.validity.valid || !fields.end.validity.valid) return 1;
    const length = fields.end.valueAsNumber - fields.start.valueAsNumber;
    return length > 0 ? length : 1;
  }
  function fitInterval() {
    // At the last possible start the complete note still fits in the source.
    scrub.max = total - intervalLength();
    scrub.value = fields.start.value;
  }
  function paint() {
    if (!fields || signal.aborted || video.seeking || video.readyState < 2)
      return;
    const ch = fields.channel.value;
    const { width, height } = dimensions(ch);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      picture.style.setProperty("--ratio", width / height);
    }
    drawEpisode(render, video, episode, ch, scrub.valueAsNumber);
    canvas.setAttribute(
      "aria-label",
      networks[ch] +
        " preview. Set the position with Pin x and Pin y or click the picture.",
    );
    picture.hidden = false;
    message.hidden = true;
  }
  function showFrame() {
    if (
      !fields ||
      signal.aborted ||
      !fields.start.validity.valid ||
      fields.start.value === ""
    )
      return;
    const frame = fields.start.valueAsNumber;
    fitInterval();
    scrub.setAttribute("aria-valuetext", "Source frame " + frame);
    clock.textContent = timecode(frame);
    status.textContent =
      outputFrame(episode, fields.channel.value, frame) < 0
        ? "Outside cut"
        : "F " + frame;
    if (video.readyState < 1) return;
    if (Math.floor(video.currentTime * 30) !== frame)
      video.currentTime = (frame + 0.1) / 30;
    else paint();
  }
  function showPin() {
    marker.style.left = clamp(Number(fields.x.value) * 100, 0, 100) + "%";
    marker.style.top = clamp(Number(fields.y.value) * 100, 0, 100) + "%";
  }
  picture.onclick = (event) => {
    const box = canvas.getBoundingClientRect();
    fields.x.value = clamp(
      (event.clientX - box.left) / box.width,
      0,
      1,
    ).toFixed(2);
    fields.y.value = clamp(
      (event.clientY - box.top) / box.height,
      0,
      1,
    ).toFixed(2);
    fields.remember();
    showPin();
  };
  scrub.oninput = () => {
    const span = intervalLength();
    fields.start.value = scrub.value;
    fields.end.value = scrub.valueAsNumber + span;
    fields.remember();
    showFrame();
  };
  video.onloadedmetadata = showFrame;
  video.onloadeddata = video.onseeked = paint;
  video.onerror = () => {
    if (signal.aborted) return;
    picture.hidden = true;
    message.hidden = false;
    message.textContent =
      "Preview unavailable. Restore the original recording in Studio or enter the coordinates below.";
  };
  signal.addEventListener(
    "abort",
    () => {
      video.removeAttribute("src");
      video.load();
    },
    { once: true },
  );
  video.src = "/api/episodes/" + episode.id + "/source.mp4";
  loadTypefaces().then(paint);
  return function bind(controls) {
    fields = controls;
    fields.channel.addEventListener("change", showFrame);
    fields.start.addEventListener("input", showFrame);
    fields.end.addEventListener("input", fitInterval);
    fields.x.addEventListener("input", showPin);
    fields.y.addEventListener("input", showPin);
    showFrame();
    showPin();
    return panel;
  };
}
