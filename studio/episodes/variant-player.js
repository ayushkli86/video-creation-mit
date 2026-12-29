import { $, el, button, icon, report, timecode } from "./ui.js";
import { videoClock } from "./video-clock.js";
import { outputFrame } from "./cut.js";
import { drawEpisode, dimensions } from "./layout.js";

// Compare in source time. A frame missing from one cut must remain visibly
// outside it, rather than pairing it with a different moment in the recording.
export function compareFrames({
  base,
  variant,
  channel,
  start,
  last,
  ranges,
  first,
  points,
  onReady,
}) {
  const media = el("video");
  media.muted = true;
  media.playsInline = true;
  media.preload = "auto";
  const stage = el("div", "compare-stage" + (channel === "x" ? " wide" : ""));
  const grid = el("div", "compare-frames");
  const stamps = el("div", "compare-stamps");
  const pair = [base, variant].map((episode, i) => {
    const canvas = el("canvas");
    Object.assign(canvas, dimensions(channel));
    const label = i ? "Proposed" : "Saved · r" + base.revision;
    canvas.setAttribute("aria-label", label + " preview");
    const stamp = el("span", "micro");
    stamps.append(
      el(
        "div",
        "compare-stamp " + (i ? "proposed" : "saved"),
        el("b", "", i ? "B" : "A"),
        el("span", "", label),
        stamp,
      ),
    );
    grid.append(canvas);
    return { episode, ctx: canvas.getContext("2d", { alpha: false }), stamp };
  });
  const split = el("input");
  split.type = "range";
  split.min = 0;
  split.max = 100;
  split.value = 50;
  split.setAttribute("aria-label", "Reveal saved version");
  const thumb = icon(el("i"), "chevrons-left-right");
  const boundary = el("div", "compare-slider", split, thumb);
  boundary.hidden = true;
  const divider = () => {
    grid.style.setProperty("--divide", split.value + "%");
    split.setAttribute(
      "aria-valuetext",
      split.value + "% saved, " + (100 - split.value) + "% proposed",
    );
  };
  split.oninput = divider;
  split.ondblclick = () => {
    split.value = 50;
    divider();
  };
  divider();
  grid.append(boundary);
  stage.append(stamps, grid);
  const together = button(
    "Side by side",
    () => showSplit(false),
    "",
    "columns-2",
  );
  const wipe = button("Wipe", () => showSplit(true), "", "separator-vertical");
  const mode = el("div", "compare-mode", together, wipe);
  function showSplit(on) {
    stage.classList.toggle("wipe", on);
    boundary.hidden = !on;
    together.setAttribute("aria-pressed", String(!on));
    wipe.setAttribute("aria-pressed", String(on));
  }
  showSplit(false);
  const clock = el("output", "micro");
  const scrub = el("input");
  scrub.type = "range";
  scrub.min = start;
  scrub.max = last;
  scrub.value = first;
  scrub.setAttribute("aria-label", "Proposal source frame");
  const highlights = el("div", "compare-highlights");
  highlights.setAttribute("aria-hidden", "true");
  for (const range of ranges) {
    const span = el("span");
    span.style.left = (100 * (range.start - start)) / (last + 1 - start) + "%";
    span.style.width =
      (100 * (range.end - range.start)) / (last + 1 - start) + "%";
    highlights.append(span);
  }
  const track = el("div", "compare-track", highlights, scrub);
  const checkpoints = el("div", "checkpoints");
  for (const f of points) {
    const jump = button("f" + f, () => seek(f), "surface");
    jump.title = "Source frame " + f;
    checkpoints.append(jump);
  }
  const playback = videoClock(media, tick);
  let playing = false,
    disposed = false,
    frame = first,
    only = ranges.length > 0;
  let section = 0;
  const whole = [{ start, end: last + 1 }];
  const spans = () => (only ? ranges : whole);
  const play = button(
    "",
    () => (playing ? pause() : startPlayback()),
    "square compare-play",
    "play",
  );
  play.setAttribute("aria-label", "Play comparison");
  play.disabled = true;
  const rangeMode = button(
    "Changes only",
    () => {
      pause();
      only = !only;
      rangeMode.setAttribute("aria-pressed", String(only));
      if (only && !spans().some((r) => frame >= r.start && frame < r.end))
        seek(first);
    },
    "compare-only",
    "scan-line",
  );
  rangeMode.hidden = !ranges.length;
  rangeMode.setAttribute("aria-pressed", String(only));
  rangeMode.title = "Play only the highlighted source intervals";
  const transport = el(
    "div",
    "compare-transport",
    play,
    clock,
    rangeMode,
    el("span", "space"),
    checkpoints,
  );
  const node = el("div", "compare-player", stage, track, transport);
  function show(f) {
    frame = f;
    scrub.value = f;
    clock.textContent = timecode(f) + " · f" + f;
    scrub.setAttribute("aria-valuetext", "Source frame " + f);
    for (const button of checkpoints.children)
      button.setAttribute(
        "aria-pressed",
        String(button.textContent === "f" + f),
      );
  }
  function paint() {
    if (
      disposed ||
      media.readyState < 2 ||
      media.seeking ||
      !node.isConnected ||
      !playback.ready()
    )
      return;
    for (const { episode, ctx, stamp } of pair) {
      const relative = outputFrame(episode, channel, frame);
      drawEpisode(ctx, media, episode, channel, frame);
      ctx.canvas.style.opacity = relative < 0 ? ".24" : "1";
      stamp.textContent = relative < 0 ? "Outside cut" : timecode(relative);
    }
    play.disabled = false;
    onReady(true);
  }
  function pause() {
    playing = false;
    playback.cancel();
    media.pause();
    icon(play, "play").setAttribute("aria-label", "Play comparison");
  }
  function jump(f) {
    show(f);
    onReady(false);
    if (media.readyState >= 1) playback.seek(f, paint);
  }
  function seek(f) {
    pause();
    jump(f);
  }
  function advance() {
    const intervals = spans();
    if (section + 1 >= intervals.length) {
      seek(intervals[section].end - 1);
      return;
    }
    jump(intervals[++section].start);
  }
  function tick(f) {
    if (!playing || disposed) return;
    if (!node.isConnected || !$("dialog").open) return dispose();
    const span = spans()[section];
    if (f >= span.end) return advance();
    if (f >= span.start) {
      show(f);
      paint();
    }
  }
  function startPlayback() {
    const intervals = spans();
    section = intervals.findIndex((r) => r.end > frame);
    if (section < 0 || frame === intervals.at(-1).end - 1) {
      section = 0;
      jump(intervals[0].start);
    } else if (frame < intervals[section].start) jump(intervals[section].start);
    playing = true;
    icon(play, "pause").setAttribute("aria-label", "Pause comparison");
    media
      .play()
      .then(playback.start)
      .catch((error) => {
        if (error.name !== "AbortError" && !disposed) {
          pause();
          report(error);
        }
      });
  }
  function key(event) {
    if (
      event.target === split ||
      event.defaultPrevented ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey
    )
      return;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      const delta =
        (event.key === "ArrowRight" ? 1 : -1) * (event.shiftKey ? 30 : 1);
      seek(Math.min(last, Math.max(start, frame + delta)));
    } else if (
      event.key === " " &&
      !event.target.matches("button:focus-visible")
    )
      play.click();
    else return;
    event.preventDefault();
  }
  function hidden() {
    if (document.hidden) pause();
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    pause();
    $("dialog").removeEventListener("keydown", key);
    $("dialog").removeEventListener("close", dispose);
    document.removeEventListener("visibilitychange", hidden);
    media.onerror = null;
    media.removeAttribute("src");
    media.load();
  }
  scrub.oninput = () => seek(scrub.valueAsNumber);
  media.onloadedmetadata = () => jump(first);
  media.onloadeddata = media.onseeked = paint;
  media.onended = () => {
    if (playing) advance();
  };
  media.onerror = () => {
    pause();
    onReady(false);
    report(Error("Recording missing. Restore the preview before accepting."));
  };
  return {
    node,
    mode,
    pause,
    dispose,
    load() {
      $("dialog").addEventListener("close", dispose, { once: true });
      $("dialog").addEventListener("keydown", key);
      document.addEventListener("visibilitychange", hidden);
      media.src = "/api/episodes/" + base.id + "/source.mp4";
      show(first);
    },
  };
}
