import { loadTypefaces } from "./looks.js";
import { asTimeline, keptSpans, outputFrame, duration } from "./cut.js";
import { sampleTitle, positionAt, scaleAt } from "./motion.js";
import { $, clamp, icon, timecode, report, el, button } from "./ui.js";
import { drawEpisode, dimensions, guideInset, titleBounds } from "./layout.js";
import { videoClock } from "./video-clock.js";
import { mountTimeline } from "./timeline.js";

export function createPlayer({
  onTrim,
  onMove,
  onEditTitle,
  onFrame,
  onRecover,
  onAnnotate,
  canEdit,
}) {
  const video = $("source"),
    canvas = $("viewer"),
    ctx = canvas.getContext("2d", { alpha: false });
  const old = $("before"),
    oldCtx = old.getContext("2d", { alpha: false });
  const timeline = mountTimeline($("strip"), {
    cueLabel: $("current-cue"),
    onSeek: seek,
    onTrim: (a, b) => {
      if (canEdit()) onTrim(a, b);
      else update(episode, channel, previous);
    },
  });
  const clock = videoClock(video, tick);
  let episode,
    channel,
    previous,
    frame = 0,
    limit = null,
    drag,
    over = false,
    loop = false;
  let sceneBounds;
  let spans = [],
    annotating = false,
    zoom = 1;
  const start = () => spans[0].start,
    end = () => spans.at(-1).end;
  const relative = () => outputFrame(episode, channel, frame);
  const titleVisible = () =>
    episode &&
    relative() >= 0 &&
    relative() < episode.outputs[channel].titleFrames &&
    episode.outputs[channel].title.trim();

  function selection() {
    const box = $("selection");
    const editing = $("type-tools");
    const onScene =
      !!sceneBounds &&
      (editing?.open ? editing.dataset.mode === "scene" : over?.scene);
    box.hidden =
      !(over || drag || editing?.open) || (!onScene && !titleVisible());
    if (box.hidden) return;
    box.classList.toggle("scene-selection", !!onScene);
    const rect = onScene
      ? sceneBounds
      : titleBounds(ctx, episode, channel, frame);
    const pose = sampleTitle(episode.outputs[channel], relative());
    $("pose-label").textContent = onScene
      ? "Edit scene"
      : drag && !drag.edge
        ? Math.round(pose.x * 100) + "%, " + Math.round(pose.y * 100) + "%"
        : Math.round(pose.scale * 100) + "%";
    box.classList.toggle(
      "below",
      (rect.y / canvas.height) * canvas.clientHeight < 32,
    );
    for (const [key, value] of Object.entries({
      left: rect.x / canvas.width,
      top: rect.y / canvas.height,
      width: rect.width / canvas.width,
      height: rect.height / canvas.height,
    }))
      box.style[key] = value * 100 + "%";
  }

  function paint() {
    if (!episode || video.readyState < 2 || video.seeking || !clock.ready())
      return;
    sceneBounds = drawEpisode(ctx, video, episode, channel, frame);
    selection();
    if (previous) {
      drawEpisode(oldCtx, video, previous, channel, frame);
      $("before-label").textContent =
        "Before · r" +
        previous.revision +
        (outputFrame(previous, channel, frame) < 0 ? " · Outside cut" : "");
      $("after-label").textContent =
        "After · r" +
        episode.revision +
        (relative() < 0 ? " · Outside cut" : "");
    }
    canvas.dataset.sourceFrame = String(frame);
    $("media-state").hidden = true;
  }
  function display(next) {
    frame = clamp(next, 0, episode.source.frames - 1);
    $("time").textContent = timecode(frame);
    $("time").title = "Source frame " + frame;
    $("total").textContent = "/ " + timecode(episode.source.frames);
    const rel = relative();
    $("playhead-frame").textContent = "F " + String(frame).padStart(4, "0");
    $("cut-time").textContent =
      rel < 0
        ? "Outside cut"
        : timecode(rel) + " / " + timecode(duration(episode, channel));
    $("cut-time").classList.toggle("outside", rel < 0);
    timeline.setFrame(frame);
    onFrame(frame);
    paint();
  }
  function pause() {
    video.pause();
    clock.cancel();
    limit = null;
    icon($("play"), "play").setAttribute("aria-label", "Play");
  }
  function seek(next) {
    if (!episode) return;
    pause();
    const target = clamp(Math.round(next), 0, episode.source.frames - 1);
    delete canvas.dataset.sourceFrame;
    if (video.readyState >= 1) clock.seek(target, paint);
    display(target);
  }
  function tick(next) {
    if (!episode || !limit) return;
    if (next >= limit.end) return finish();
    if (next < limit.start) return;
    if (!limit.review && outputFrame(episode, channel, next) < 0) {
      const target = spans.find((r) => r.start > next)?.start;
      if (target == null) return finish();
      video.currentTime = (target + 0.1) / 30;
      display(target);
      return;
    }
    if (next !== frame) display(next);
  }
  function finish() {
    if (!limit) return;
    const range = limit;
    if (loop) {
      if (!range.review) seek(range.start);
      play(range.review ? range : null);
    } else seek(range.end - 1);
  }
  function play(range) {
    if (!episode || video.readyState < 1) return;
    pause();
    const cut = range
      ? { ...range, review: true }
      : { start: start(), end: end() };
    if (range || frame < cut.start || frame >= cut.end - 1) seek(cut.start);
    else if (relative() < 0)
      seek(spans.find((r) => r.start > frame)?.start ?? cut.start);
    limit = cut;
    icon($("play"), "pause").setAttribute("aria-label", "Pause");
    video
      .play()
      .then(clock.start)
      .catch((error) => {
        if (error.name !== "AbortError") {
          pause();
          report(error);
        }
      });
  }
  function toggle() {
    if (video.paused) play();
    else pause();
  }
  function setMedia(ep) {
    pause();
    delete canvas.dataset.sourceFrame;
    frame = start();
    $("stage").style.setProperty(
      "--poster",
      "url(/api/episodes/" + ep.id + "/poster.jpg)",
    );
    video.src = "/api/episodes/" + ep.id + "/source.mp4";
    $("media-state").hidden = false;
    $("media-state").textContent = "Loading recording…";
    video.load();
    $("mute").disabled = !ep.source.hasAudio;
    $("mute").title = ep.source.hasAudio ? "Toggle audio" : "Silent recording";
  }

  function update(ep, target, comparison = null) {
    const fresh = ep.id !== episode?.id;
    if (!fresh && (target !== channel || ep.revision !== episode.revision))
      pause();
    episode = ep;
    channel = target;
    spans = keptSpans(ep, channel);
    if (fresh) {
      setMedia(ep);
      setZoom(1);
    }
    previous = comparison;
    const { width, height } = dimensions(channel);
    if (canvas.width !== width || canvas.height !== height) {
      for (const node of [canvas, old]) {
        node.width = width;
        node.height = height;
      }
    }
    $("stage").style.setProperty("--aspect", String(width / height));
    $("stage").classList.toggle("landscape", width > height);
    $("safe-overlay").style.inset = guideInset(channel);
    $("stage").classList.toggle("comparing", Boolean(previous));
    $("past").hidden = !previous;
    $("after-label").hidden = !previous;
    $("compare").setAttribute("aria-pressed", String(Boolean(previous)));
    $("flip").hidden = !previous;
    if (!previous) flip(false);
    timeline.update(asTimeline(episode, channel), channel, frame);
    display(frame);
  }
  function preview(ep) {
    episode = ep;
    paint();
  }
  function point(event) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) / rect.width,
      y: (event.clientY - rect.top) / rect.height,
    };
  }
  function hit({ x, y }) {
    const onScene =
      sceneBounds &&
      !video.seeking &&
      video.readyState >= 2 &&
      x * canvas.width >= sceneBounds.x &&
      x * canvas.width <= sceneBounds.x + sceneBounds.width &&
      y * canvas.height >= sceneBounds.y &&
      y * canvas.height <= sceneBounds.y + sceneBounds.height
        ? { scene: true }
        : null;
    if (!titleVisible()) return onScene;
    const r = titleBounds(ctx, episode, channel, frame);
    const dx = x * canvas.width - r.x,
      dy = y * canvas.height - r.y;
    const radius = Math.min(
      (9 * canvas.width) / canvas.clientWidth,
      r.width * 0.21,
    );
    if (Math.abs(dy - r.height / 2) <= radius) {
      if (Math.abs(dx) < radius) return { edge: -1, r };
      if (Math.abs(dx - r.width) < radius) return { edge: 1, r };
    }
    return dx >= -4 && dy >= -4 && dx <= r.width + 4 && dy <= r.height + 4
      ? { edge: 0, r }
      : onScene;
  }
  canvas.onpointerdown = (e) => {
    if (e.button !== 0 || drag) return;
    const p = point(e);
    if (annotating) {
      setAnnotation(false);
      pause();
      onAnnotate(p);
      return;
    }
    const handle = canEdit() && hit(p);
    if (!handle) {
      toggle();
      return;
    }
    pause();
    if (handle.scene) {
      onEditTitle(true);
      return;
    }
    const { x, y, scale } = sampleTitle(episode.outputs[channel], relative());
    drag = {
      id: e.pointerId,
      x,
      y,
      scale,
      edge: handle.edge,
      half: handle.r.width / (2 * canvas.width),
      origin: p,
      base: episode,
    };
    canvas.style.cursor = handle.edge ? "ew-resize" : "grabbing";
    canvas.setPointerCapture(e.pointerId);
    selection();
  };
  canvas.onpointermove = (e) => {
    const p = point(e);
    if (!drag) {
      over = !annotating && canEdit() && hit(p);
      canvas.style.cursor = annotating
        ? "crosshair"
        : over?.scene
          ? "text"
          : over?.edge
            ? "ew-resize"
            : over
              ? "move"
              : "pointer";
      selection();
      return;
    }
    if (drag.id !== e.pointerId) return;
    if (
      !drag.moved &&
      Math.hypot(
        (p.x - drag.origin.x) * canvas.clientWidth,
        (p.y - drag.origin.y) * canvas.clientHeight,
      ) < 3
    )
      return;
    drag.moved = true;
    const coords = { x: drag.x, y: drag.y, scale: drag.scale };
    const out = drag.base.outputs;
    try {
      if (drag.edge) {
        const scale =
          drag.scale * (1 + (drag.edge * (p.x - drag.origin.x)) / drag.half);
        coords.scale = Math.round(clamp(scale, 0.25, 2) * 1000) / 1000;
        drag.patch = scaleAt(out[channel], relative(), coords.scale);
      } else {
        const patch = {};
        for (const axis of ["x", "y"]) {
          const delta = p[axis] - drag.origin[axis];
          const raw = drag[axis] + delta;
          const threshold =
            4 / (axis === "x" ? canvas.clientWidth : canvas.clientHeight);
          const snap =
            !e.altKey &&
            Math.abs(raw - 0.5) < threshold &&
            (delta !== 0 || drag[axis] === 0.5);
          $("snap-lines").classList.toggle(axis, snap);
          coords[axis] = patch[axis] = snap
            ? 0.5
            : delta === 0
              ? drag[axis]
              : Math.round(clamp(raw, 0, 1) * 1000) / 1000;
        }
        drag.patch = positionAt(out[channel], relative(), patch);
      }
      drag.coords = coords;
    } catch (error) {
      release(true);
      report(error);
      return;
    }
    episode = {
      ...drag.base,
      outputs: { ...out, [channel]: { ...out[channel], ...drag.patch } },
    };
    paint();
    onMove(coords, false);
  };
  function release(cancel) {
    if (!drag) return;
    const { id, x, y, scale, base, patch, coords, moved, edge } = drag;
    $("snap-lines").className = "";
    canvas.style.cursor = "pointer";
    drag = null;
    if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
    if (
      !cancel &&
      coords &&
      (coords.x !== x || coords.y !== y || coords.scale !== scale)
    )
      onMove(coords, true, patch);
    else {
      episode = base;
      onMove({ x, y, scale }, false);
    }
    over = false;
    paint();
    if (!cancel && !moved && !edge) onEditTitle();
  }
  canvas.onpointerup = () => release(false);
  canvas.onpointercancel = () => release(true);
  canvas.onpointerleave = () => {
    over = false;
    selection();
  };
  canvas.onlostpointercapture = () => release(true);
  video.onloadedmetadata = () => {
    if (episode) clock.seek(frame, paint);
  };
  video.onloadeddata = paint;
  video.onseeked = paint;
  video.onended = finish;
  video.onerror = () => {
    pause();
    $("media-state").hidden = false;
    $("media-state").replaceChildren(
      el("p", "", "This preview is unavailable."),
      button(
        "Recover from original",
        () => onRecover(episode.id, episode.revision),
        "surface",
        "refresh-cw",
      ),
      el("p", "hint", "The saved cut and revision history will stay intact."),
    );
  };
  function setAnnotation(value) {
    annotating = value;
    $("annotate").setAttribute("aria-pressed", String(value));
    canvas.style.cursor = value ? "crosshair" : "pointer";
    $("pin-tip").hidden = !value;
    if (value) pause();
  }
  function flip(earlier) {
    $("stage").classList.toggle("earlier", earlier);
    $("flip").textContent = earlier ? "Show after" : "Show before";
    $("flip").setAttribute("aria-pressed", String(earlier));
  }
  function setZoom(value) {
    zoom = timeline.setZoom(clamp(value, 1, 32));
    $("zoom").textContent = zoom + "×";
    $("zoom-out").disabled = zoom === 1;
    $("zoom-in").disabled = zoom === 32;
  }
  $("flip").onclick = () => flip(!$("stage").classList.contains("earlier"));
  $("zoom").onclick = () => setZoom(1);
  $("zoom-in").onclick = () => setZoom(zoom * 2);
  $("zoom-out").onclick = () => setZoom(zoom / 2);
  $("annotate").onclick = () => setAnnotation(!annotating);
  $("safe-toggle").onclick = () => {
    $("safe-overlay").hidden = !$("safe-overlay").hidden;
    $("safe-toggle").setAttribute(
      "aria-pressed",
      String(!$("safe-overlay").hidden),
    );
  };
  loadTypefaces().then(paint);
  $("back").onclick = () => seek(start());
  $("forward").onclick = () => seek(end() - 1);
  $("prev").onclick = () => seek(frame - 1);
  $("next").onclick = () => seek(frame + 1);
  $("play").onclick = toggle;
  $("mute").onclick = () => {
    video.muted = !video.muted;
    icon($("mute"), video.muted ? "volume-x" : "volume-2").setAttribute(
      "aria-label",
      video.muted ? "Unmute" : "Mute",
    );
  };
  $("loop").onclick = () => {
    loop = !loop;
    $("loop").setAttribute("aria-pressed", String(loop));
  };
  $("expand").onclick = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await $("monitor").requestFullscreen();
    } catch (error) {
      report(error);
    }
  };
  document.addEventListener("fullscreenchange", () => {
    icon($("expand"), document.fullscreenElement ? "minimize" : "maximize");
  });

  return {
    update,
    preview,
    seek,
    toggle,
    play,
    pause,
    reload: () => setMedia(episode),
    cancelDrag: () => {
      setAnnotation(false);
      release(true);
    },
    setZoom,
    start,
    end,
    get activeScene() {
      return !!sceneBounds && !titleVisible() && !video.seeking;
    },
    get frame() {
      return frame;
    },
    get showingTitle() {
      return Boolean(titleVisible());
    },
    get dragging() {
      return Boolean(drag);
    },
  };
}
