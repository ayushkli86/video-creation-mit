import { sourceFrame } from "../episodes/cut.js";
import { dimensions, drawEpisode } from "../episodes/layout.js";
import { loadTypefaces } from "../episodes/looks.js";
import { api, el, clamp, networks, timecode } from "../episodes/ui.js";

// Each local strip holds sixteen 80 × 44 samples. It is a navigation aid,
// never the frame used to render a pin, a title or a delivery.
export function thumbnail(episode, frame) {
  const img = el("img", "source-thumb");
  img.alt = "";
  img.draggable = false;
  img.loading = "lazy";
  const index = clamp(Math.floor((frame * 16) / episode.source.frames), 0, 15);
  img.style.objectPosition = (100 * index) / 15 + "% center";
  img.onerror = () => {
    img.hidden = true;
  };
  img.src = "/api/episodes/" + episode.id + "/strip.jpg";
  return img;
}

export function projectLabel(ep) {
  const img = el("img");
  img.alt = "";
  img.onerror = () => {
    img.hidden = true;
  };
  img.src = "/api/episodes/" + ep.id + "/poster.jpg";
  const { width, height, frames } = ep.source;
  return el(
    "div",
    "project-label",
    img,
    el(
      "div",
      "",
      el("b", "", ep.name + " · r" + ep.revision),
      el("span", "micro", width + " × " + height + " · " + timecode(frames)),
    ),
  );
}

// Unlike the source strip, this still is rendered from a retained source
// frame and the requested revision. It never seeks the Studio player.
export function deliveryFrame(
  { episode, signal },
  channel,
  revision = episode.revision,
) {
  const size = dimensions(channel);
  const canvas = Object.assign(el("canvas", "delivery-frame"), size);
  canvas.setAttribute(
    "aria-label",
    networks[channel] + " · r" + revision + " · first frame",
  );
  canvas.style.setProperty("--ratio", String(size.width / size.height));
  const video = el("video");
  video.muted = video.playsInline = true;
  const release = () => {
    signal?.removeEventListener("abort", release);
    video.onloadedmetadata = video.onseeked = video.onerror = null;
    video.removeAttribute("src");
    video.load();
  };
  const failed = () => {
    release();
    canvas.hidden = true;
  };
  signal?.addEventListener("abort", release, { once: true });
  async function load() {
    const current =
      revision === episode.revision
        ? episode
        : await api(
            "/" + episode.id + "?revision=" + revision,
            undefined,
            signal,
          );
    await loadTypefaces();
    if (signal?.aborted) return release();
    const frame = sourceFrame(current, channel, 0);
    if (frame < 0) return failed();
    video.onerror = failed;
    video.onloadedmetadata = () => (video.currentTime = (frame + 0.1) / 30);
    video.onseeked = () => {
      if (!signal?.aborted) {
        drawEpisode(
          canvas.getContext("2d", { alpha: false }),
          video,
          current,
          channel,
          frame,
        );
        canvas.dataset.frame = String(frame);
      }
      release();
    };
    video.src = "/api/episodes/" + episode.id + "/source.mp4";
  }
  load().catch(failed);
  return canvas;
}
