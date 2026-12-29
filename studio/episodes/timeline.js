const FPS = 30;
const ZOOMS = [1, 2, 4, 8, 16, 32];
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
const tc = (frame) => {
  const s = Math.floor(Math.max(0, frame) / FPS);
  return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
};
const served = () => /^https?:$/.test(globalThis.location?.protocol || "");

// Both the source ruler and timeline draw the measured audio peaks.
// Use square-root amplitude to keep low dialogue visible above silence.
export function drawPeaks(canvas, peaks, color, active = () => true) {
  const width = canvas.clientWidth,
    height = canvas.clientHeight;
  if (!width || !height) return;
  const scale = Math.min(
    globalThis.devicePixelRatio || 1,
    8192 / Math.max(width, height),
  );
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext("2d");
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.fillStyle = color;
  const mid = height / 2;
  if (!peaks.length) {
    ctx.globalAlpha = 0.45;
    ctx.fillRect(0, mid, width, 1);
    return;
  }
  const step = width / peaks.length;
  const bar = Math.max(1, step * 0.72);
  for (let i = 0; i < peaks.length; i++) {
    const amp = Math.sqrt(clamp(+peaks[i] || 0, 0, 1)) * mid * 0.94;
    const at = (i + 0.5) / peaks.length;
    ctx.globalAlpha = active(at) ? 1 : 0.26;
    ctx.fillRect(at * width - bar / 2, mid - amp, bar, Math.max(1, amp * 2));
  }
}

export function mountTimeline(host, { onSeek, onTrim, cueLabel } = {}) {
  if (!host) throw Error("Timeline host required");
  const added = [];
  const mark = (el, name, value) => {
    if (!el.hasAttribute(name)) added.push(name);
    el.setAttribute(name, value);
  };
  host.classList.add("ep-timeline");
  mark(host, "tabindex", "-1");
  mark(host, "role", "group");
  mark(host, "aria-label", "Timeline");
  host.dataset.zoom = "1";
  host.replaceChildren();

  const track = document.createElement("div");
  track.className = "ep-timeline-track";
  const ruler = document.createElement("div");
  ruler.className = "ep-timeline-ruler";
  ruler.setAttribute("role", "slider");
  ruler.setAttribute("aria-label", "Playhead");
  ruler.setAttribute("aria-orientation", "horizontal");
  ruler.tabIndex = 0;
  const film = document.createElement("div");
  film.className = "ep-timeline-film";
  film.setAttribute("aria-hidden", "true");
  const wave = document.createElement("canvas");
  wave.className = "ep-timeline-wave";
  wave.setAttribute("aria-hidden", "true");
  const cuesEl = document.createElement("div");
  cuesEl.className = "ep-timeline-cues";
  cuesEl.setAttribute("aria-label", "Captions");
  const titleEl = document.createElement("div");
  titleEl.className = "ep-timeline-title";
  const titleBar = document.createElement("div");
  titleBar.className = "ep-timeline-title-bar";
  const titleLabel = document.createElement("span");
  titleBar.append(titleLabel);
  titleEl.append(titleBar);
  const skipsEl = document.createElement("div");
  skipsEl.className = "ep-timeline-skips";
  skipsEl.setAttribute("aria-hidden", "true");
  const previewEl = document.createElement("div");
  previewEl.className = "ep-timeline-previews";
  previewEl.setAttribute("aria-hidden", "true");
  const cueReadout = cueLabel ?? document.createElement("div");
  cueReadout.classList.add("ep-timeline-cue-readout");
  const shadeIn = document.createElement("div");
  shadeIn.className = "ep-timeline-shade ep-timeline-shade-in";
  const shadeOut = document.createElement("div");
  shadeOut.className = "ep-timeline-shade ep-timeline-shade-out";
  const playhead = document.createElement("div");
  playhead.className = "ep-timeline-playhead";
  playhead.setAttribute("aria-hidden", "true");
  const startHandle = handle("start", "Trim start");
  const endHandle = handle("end", "Trim end");
  track.append(
    ruler,
    film,
    wave,
    cuesEl,
    titleEl,
    skipsEl,
    previewEl,
    shadeIn,
    shadeOut,
    playhead,
    startHandle,
    endHandle,
  );
  host.append(track);

  let episode = null,
    channel = "",
    frame = 0,
    frames = 1,
    start = 0,
    end = 1,
    draftStart = 0,
    draftEnd = 1,
    committedStart = 0,
    committedEnd = 1,
    lastSeek = -1,
    drag = null,
    zoom = 1,
    cursorX = null,
    stripId = "",
    preview = [],
    focusedCue = null,
    dead = false;

  const pct = (f) => (100 * f) / frames + "%";
  const source = () => episode?.source || {};
  const starts = () =>
    Array.isArray(episode?.starts) && episode.starts.length
      ? episode.starts
      : [0];
  const activeStart = () => {
    const list = starts();
    const i = clamp(episode?.opening | 0, 0, list.length - 1);
    return clamp(list[i] | 0, 0, Math.max(0, frames - 1));
  };
  const minEnd = () => Math.max(...starts().map((s) => s | 0), 0) + 1;
  const trimming = () => drag?.kind === "start" || drag?.kind === "end";
  const liveStart = () => (trimming() ? draftStart : start);
  const liveEnd = () => (trimming() ? draftEnd : end);

  function handle(edge, label) {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "ep-timeline-handle";
    el.dataset.edge = edge;
    el.setAttribute("aria-label", label);
    el.setAttribute("role", "slider");
    el.setAttribute("aria-orientation", "horizontal");
    return el;
  }

  function pos(e) {
    const r = track.getBoundingClientRect();
    return r.width > 0 ? (e.clientX - r.left) / r.width : 0;
  }
  function seekAt(e) {
    return clamp(Math.round(pos(e) * frames), 0, Math.max(0, frames - 1));
  }
  function boundAt(e) {
    return clamp(Math.round(pos(e) * frames), 0, frames);
  }
  function frameAtClient(x) {
    const r = track.getBoundingClientRect();
    const p = r.width > 0 ? (x - r.left) / r.width : 0;
    return clamp(p * frames, 0, frames);
  }

  function emitSeek(next) {
    next = clamp(next | 0, 0, Math.max(0, frames - 1));
    frame = next;
    paintHead();
    ruler.setAttribute("aria-valuenow", String(frame));
    ruler.setAttribute("aria-valuetext", tc(frame) + " · frame " + frame);
    if (next === lastSeek) return;
    lastSeek = next;
    onSeek?.(next);
  }

  function revealHead() {
    if (zoom <= 1) {
      host.scrollLeft = 0;
      return;
    }
    const view = host.clientWidth || 1;
    const x = (frame / Math.max(1, frames)) * (track.offsetWidth || view);
    const pad = 20;
    if (x < host.scrollLeft + pad) host.scrollLeft = Math.max(0, x - pad);
    else if (x > host.scrollLeft + view - pad)
      host.scrollLeft = Math.max(0, x - view + pad);
  }

  function paintHead() {
    playhead.style.left = pct(frame);
    playhead.dataset.frame = String(frame);
    paintCueState();
    paintLockNear();
    if (!drag) revealHead();
  }

  function paintCueState() {
    let active = null;
    for (const cue of cuesEl.querySelectorAll(".ep-timeline-cue")) {
      const on =
        frame >= Number(cue.dataset.start) && frame < Number(cue.dataset.end);
      cue.classList.toggle("ep-timeline-cue-active", on);
      if (on) active = cue;
    }
    const shown = focusedCue || (cueLabel ? active : null);
    const text = shown?.textContent || "";
    cueReadout.hidden = !text;
    if (cueReadout.textContent !== text) {
      cueReadout.textContent = text;
      cueReadout.title = text;
    }
    cueReadout.classList.toggle("ep-timeline-cue-readout-focus", !!focusedCue);
  }

  function paintLockNear() {
    for (const bar of skipsEl.querySelectorAll(".ep-timeline-locked")) {
      const a = Number(bar.dataset.start);
      const b = Number(bar.dataset.end);
      bar.classList.toggle(
        "ep-timeline-lock-near",
        frame >= a - 2 && frame < b + 2,
      );
    }
  }

  function paintTrim() {
    const a = liveStart(),
      b = liveEnd();
    shadeIn.style.width = pct(a);
    shadeOut.style.left = pct(b);
    shadeOut.style.width = pct(Math.max(0, frames - b));
    startHandle.style.left = pct(a);
    endHandle.style.left = pct(b);
    startHandle.dataset.edgeAlign = a <= 0 ? "start" : "";
    endHandle.dataset.edgeAlign = b >= frames ? "end" : "";
    startHandle.setAttribute("aria-valuemin", "0");
    startHandle.setAttribute("aria-valuemax", String(Math.max(0, b - 1)));
    startHandle.setAttribute("aria-valuenow", String(a));
    startHandle.setAttribute("aria-valuetext", "Start frame " + a);
    endHandle.setAttribute("aria-valuemin", String(minEnd()));
    endHandle.setAttribute("aria-valuemax", String(frames));
    endHandle.setAttribute("aria-valuenow", String(b));
    endHandle.setAttribute("aria-valuetext", "End frame " + b);
    paintTitle();
    drawWave();
  }

  function paintTitle() {
    titleEl.replaceChildren(titleBar);
    const out = episode?.outputs?.[channel] || {};
    const titleFrames = Math.max(0, out.titleFrames | 0);
    const a = liveStart();
    const span = Math.min(titleFrames, Math.max(0, liveEnd() - a));
    titleBar.hidden = span <= 0;
    titleBar.style.left = pct(a);
    titleBar.style.width = pct(span);
    titleLabel.textContent = out.title || "";
    titleLabel.style.removeProperty("--key-gap");
    titleBar.title = out.title || "Title";
    if (!trimming() && episode.retainedTitle) {
      for (const [index, range] of episode.retainedTitle.entries()) {
        const bar = index ? titleBar.cloneNode(false) : titleBar;
        bar.style.left = pct(range.start);
        bar.style.width = pct(range.end - range.start);
        if (!index) {
          // Keep the label between diamonds as the timeline zoom changes.
          const next = episode.titleKeys?.find(
            (f) => f > range.start && f < range.end,
          );
          if (next != null) {
            const gap = (next - range.start) / (range.end - range.start);
            titleLabel.style.setProperty("--key-gap", gap * 100 + "%");
          }
        } else {
          bar.title = titleBar.title;
          titleEl.append(bar);
        }
      }
      for (const f of episode.titleKeys ?? []) {
        const dot = document.createElement("i");
        dot.className = "ep-motion-key";
        dot.style.left = pct(f);
        dot.dataset.frame = f;
        dot.title = "Title key · f" + f;
        titleEl.append(dot);
      }
    }
    titleEl.classList.toggle("ep-timeline-muted", span <= 0);
  }

  function paintCues() {
    focusedCue = null;
    cuesEl.replaceChildren();
    const cues = Array.isArray(episode?.cues) ? episode.cues : [];
    const captionsOn = episode?.outputs?.[channel]?.captions !== false;
    cuesEl.classList.toggle("ep-timeline-muted", !captionsOn);
    for (const cue of cues) {
      const a = clamp(cue.start | 0, 0, frames);
      const b = clamp(cue.end | 0, a, frames);
      if (b <= a) continue;
      const el = document.createElement("div");
      el.className = "ep-timeline-cue";
      el.style.left = pct(a);
      el.style.width = pct(b - a);
      el.tabIndex = 0;
      el.setAttribute("role", "button");
      el.dataset.start = String(a);
      el.dataset.end = String(b);
      el.textContent = cue.text == null ? "" : String(cue.text);
      el.title = el.textContent;
      el.setAttribute("aria-label", el.textContent || "Caption");
      cuesEl.append(el);
    }
    if (!cueLabel) cuesEl.append(cueReadout);
    paintCueState();
  }

  function skipRange(skip) {
    if (Array.isArray(skip)) return [skip[0], skip[1]];
    if (skip && typeof skip === "object") return [skip.start, skip.end];
    return [NaN, NaN];
  }

  function paintSkips() {
    skipsEl.replaceChildren();
    for (const lock of episode?.protections?.[channel] ?? []) {
      const bar = document.createElement("div");
      bar.className = "ep-timeline-locked";
      bar.style.left = pct(lock.start);
      bar.style.width = pct(lock.end - lock.start);
      bar.dataset.start = String(lock.start);
      bar.dataset.end = String(lock.end);
      const mark = document.createElement("span");
      mark.className = "ep-timeline-lock-label";
      mark.textContent = lock.start + "–" + lock.end;
      bar.append(mark);
      skipsEl.append(bar);
    }
    const skips = Array.isArray(episode?.skips) ? episode.skips : [];
    for (const skip of skips) {
      const [rawA, rawB] = skipRange(skip);
      const a = clamp(rawA | 0, 0, frames);
      const b = clamp(rawB | 0, a, frames);
      if (b <= a) continue;
      const el = document.createElement("div");
      el.className = "ep-timeline-skip";
      el.style.left = pct(a);
      el.style.width = pct(b - a);
      skipsEl.append(el);
    }
    paintPreview();
    paintLockNear();
  }

  function paintPreview() {
    previewEl.replaceChildren();
    for (const range of preview) {
      const a = clamp(range.start | 0, 0, frames);
      const b = clamp(range.end | 0, a, frames);
      if (b <= a) continue;
      const bar = document.createElement("div");
      bar.className =
        "ep-timeline-preview ep-timeline-preview-" + (range.kind || "cut");
      bar.style.left = pct(a);
      bar.style.width = pct(b - a);
      previewEl.append(bar);
    }
  }

  function paintRuler() {
    ruler.replaceChildren();
    const width = track.clientWidth || host.clientWidth || 1;
    const seconds = frames / FPS;
    const raw = seconds / Math.max(1, Math.round(width / 84));
    const steps = [
      1, 2, 5, 10, 15, 30, 60, 150, 300, 450, 900, 1800, 3600, 9000,
    ];
    const step = steps.find((s) => s >= raw * FPS) ?? 9000;
    for (let f = 0; f < frames; f += step) {
      const tick = document.createElement("i");
      tick.style.left = pct(f);
      tick.textContent =
        tc(f) + (step < FPS ? ":" + String(f % FPS).padStart(2, "0") : "");
      ruler.append(tick);
    }
  }

  function sizeFilm() {
    if (!film.classList.contains("ep-timeline-film-ready") || !film.clientWidth)
      return;
    const width = film.clientWidth,
      height = film.clientHeight;
    const count = Math.max(
      1,
      Math.min(320, Math.round(width / ((height * 80) / 44))),
    );
    const tileWidth = width / count;
    const tileSize = Math.max(tileWidth, (height * 80) / 44);
    const tiles = document.createDocumentFragment();
    for (let i = 0; i < count; i++) {
      const index = Math.min(15, Math.floor(((i + 0.5) * 16) / count));
      const tile = document.createElement("i");
      tile.style.backgroundImage = film.style.backgroundImage;
      tile.style.backgroundSize = tileSize * 16 + "px auto";
      tile.style.backgroundPosition =
        -(index + 0.5) * tileSize + tileWidth / 2 + "px center";
      tiles.append(tile);
    }
    film.replaceChildren(tiles);
  }

  function paintFilm() {
    const id = typeof episode?.id === "string" ? episode.id : "";
    if (!served() || !UUID.test(id)) {
      stripId = "";
      film.replaceChildren();
      film.style.backgroundImage = "";
      film.classList.remove("ep-timeline-film-ready");
      return;
    }
    if (stripId === id && film.classList.contains("ep-timeline-film-ready"))
      return;
    stripId = id;
    film.replaceChildren();
    film.style.backgroundImage = "";
    film.classList.remove("ep-timeline-film-ready");
    const url = "/api/episodes/" + id + "/strip.jpg";
    const img = new Image();
    img.onload = () => {
      if (dead || episode?.id !== id) return;
      film.style.backgroundImage = 'url("' + url + '")';
      film.classList.add("ep-timeline-film-ready");
      sizeFilm();
    };
    img.onerror = () => {
      if (dead || episode?.id !== id) return;
      film.style.backgroundImage = "";
      film.classList.remove("ep-timeline-film-ready");
    };
    img.src = url;
  }

  function drawWave() {
    const a = liveStart(),
      b = liveEnd();
    const color = getComputedStyle(host).getPropertyValue("--ep-wave").trim();
    drawPeaks(wave, source().peaks ?? [], color, (fraction) => {
      const at = fraction * frames;
      return (
        at >= a &&
        at < b &&
        !(episode.skips ?? []).some((gap) => {
          const [left, right] = skipRange(gap);
          return at >= left && at < right;
        })
      );
    });
  }

  function applyZoomWidth() {
    host.dataset.zoom = String(zoom);
    track.style.width = zoom * 100 + "%";
  }

  function syncFromEpisode() {
    frames = Math.max(1, source().frames | 0);
    start = activeStart();
    end = clamp(episode?.end | 0 || frames, start + 1, frames);
    if (!trimming()) {
      draftStart = start;
      draftEnd = end;
      committedStart = start;
      committedEnd = end;
    }
    ruler.setAttribute("aria-valuemin", "0");
    ruler.setAttribute("aria-valuemax", String(frames - 1));
    applyZoomWidth();
    paintRuler();
    paintFilm();
    paintCues();
    paintSkips();
    paintTrim();
    paintHead();
    ruler.setAttribute("aria-valuenow", String(frame));
    ruler.setAttribute("aria-valuetext", tc(frame) + " · frame " + frame);
  }

  function applyTrim(edge, value) {
    if (edge === "start") draftStart = clamp(value, 0, draftEnd - 1);
    else draftEnd = clamp(value, Math.max(minEnd(), draftStart + 1), frames);
    paintTrim();
    emitSeek(edge === "start" ? draftStart : Math.max(0, draftEnd - 1));
  }

  function commitTrim() {
    if (draftStart === committedStart && draftEnd === committedEnd) return;
    committedStart = draftStart;
    committedEnd = draftEnd;
    start = draftStart;
    end = draftEnd;
    onTrim?.(draftStart, draftEnd);
  }

  function cancelDrag() {
    if (!drag) return;
    const id = drag.id;
    const restore = drag.frame0;
    if (trimming()) {
      draftStart = committedStart;
      draftEnd = committedEnd;
      paintTrim();
      if (restore != null) emitSeek(restore);
    }
    drag = null;
    if (id != null && host.hasPointerCapture?.(id))
      host.releasePointerCapture(id);
    revealHead();
  }

  function onPointerDown(e) {
    if (dead || e.button !== 0) return;
    cursorX = e.clientX;
    const grip = e.target.closest?.(".ep-timeline-handle");
    const cueHit = e.target.closest?.(".ep-timeline-cue");
    host.setPointerCapture(e.pointerId);
    if (grip) {
      drag = {
        kind: grip.dataset.edge,
        id: e.pointerId,
        moved: false,
        frame0: frame,
      };
      draftStart = start;
      draftEnd = end;
      grip.focus();
    } else {
      drag = { kind: "seek", id: e.pointerId, frame0: frame };
      if (cueHit) cueHit.focus({ preventScroll: true });
      else ruler.focus({ preventScroll: true });
      const key = e.target.closest?.(".ep-motion-key");
      emitSeek(key ? Number(key.dataset.frame) : seekAt(e));
    }
    e.preventDefault();
  }

  function onPointerMove(e) {
    if (dead) return;
    cursorX = e.clientX;
    if (!drag || e.pointerId !== drag.id) return;
    if (drag.kind === "seek") emitSeek(seekAt(e));
    else {
      drag.moved = true;
      applyTrim(drag.kind, boundAt(e));
    }
  }

  function onPointerUp(e) {
    if (!drag || (e.pointerId != null && e.pointerId !== drag.id)) return;
    if (trimming() && drag.moved) commitTrim();
    drag = null;
    revealHead();
  }

  function onPointerCancel(e) {
    if (!drag || (e.pointerId != null && e.pointerId !== drag.id)) return;
    cancelDrag();
  }

  function nudge(current, key, shift) {
    const step = shift ? FPS : 1;
    if (key === "ArrowLeft" || key === "ArrowDown") return current - step;
    if (key === "ArrowRight" || key === "ArrowUp") return current + step;
    return current;
  }

  function onHostKey(e) {
    if (dead) return;
    if (e.key === "Escape" && drag) {
      cancelDrag();
      e.preventDefault();
      return;
    }
    if (e.target.closest?.(".ep-timeline-handle")) return;
    if (e.key === "Home") emitSeek(0);
    else if (e.key === "End") emitSeek(frames - 1);
    else if (
      e.key === "ArrowLeft" ||
      e.key === "ArrowRight" ||
      e.key === "ArrowUp" ||
      e.key === "ArrowDown"
    )
      emitSeek(nudge(frame, e.key, e.shiftKey));
    else return;
    e.preventDefault();
  }

  function onHandleKey(e) {
    if (e.key === "Escape" && drag) {
      cancelDrag();
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    const edge = e.currentTarget.dataset.edge;
    draftStart = start;
    draftEnd = end;
    if (e.key === "Home") applyTrim(edge, edge === "start" ? 0 : minEnd());
    else if (e.key === "End")
      applyTrim(edge, edge === "start" ? end - 1 : frames);
    else if (
      e.key === "ArrowLeft" ||
      e.key === "ArrowRight" ||
      e.key === "ArrowUp" ||
      e.key === "ArrowDown"
    )
      applyTrim(
        edge,
        nudge(edge === "start" ? draftStart : draftEnd, e.key, e.shiftKey),
      );
    else return;
    commitTrim();
    e.preventDefault();
    e.stopPropagation();
  }

  function setZoom(factor) {
    if (dead) return zoom;
    const next = ZOOMS.includes(+factor) ? +factor : zoom;
    const hostRect = host.getBoundingClientRect();
    const over =
      cursorX != null && cursorX >= hostRect.left && cursorX <= hostRect.right;
    const anchorX = over
      ? cursorX
      : hostRect.left + (frame / frames) * hostRect.width;
    const anchorFrame = over ? frameAtClient(cursorX) : frame;
    zoom = next;
    applyZoomWidth();
    paintRuler();
    sizeFilm();
    drawWave();
    const trackRect = track.getBoundingClientRect();
    const nowX =
      trackRect.left + (anchorFrame / Math.max(1, frames)) * trackRect.width;
    host.scrollLeft += nowX - anchorX;
    revealHead();
    return zoom;
  }

  const ro = new ResizeObserver(() => {
    if (dead) return;
    paintRuler();
    sizeFilm();
    drawWave();
    revealHead();
  });
  ro.observe(host);

  function onCueFocus(e) {
    const cue = e.target.closest?.(".ep-timeline-cue");
    if (!cue) return;
    focusedCue = cue;
    paintCueState();
  }
  function onCueBlur(e) {
    if (e.target.closest?.(".ep-timeline-cue") !== focusedCue) return;
    focusedCue = null;
    paintCueState();
  }
  function onCueKey(e) {
    const cue = e.target.closest?.(".ep-timeline-cue");
    if (!cue) return;
    if (e.key === "Enter" || e.key === " ") {
      emitSeek(Number(cue.dataset.start));
      e.preventDefault();
    }
  }

  host.addEventListener("pointerdown", onPointerDown);
  host.addEventListener("pointermove", onPointerMove);
  host.addEventListener("pointerup", onPointerUp);
  host.addEventListener("pointercancel", onPointerCancel);
  host.addEventListener("lostpointercapture", onPointerUp);
  host.addEventListener("keydown", onHostKey);
  host.addEventListener("focusin", onCueFocus);
  host.addEventListener("focusout", onCueBlur);
  host.addEventListener("keydown", onCueKey);
  startHandle.addEventListener("keydown", onHandleKey);
  endHandle.addEventListener("keydown", onHandleKey);

  return {
    update(next, nextChannel, absoluteFrame) {
      if (dead) return;
      episode = next || episode;
      channel = nextChannel || channel;
      if (absoluteFrame != null) frame = absoluteFrame | 0;
      frame = clamp(frame, 0, Math.max(0, (source().frames | 0) - 1));
      lastSeek = frame;
      syncFromEpisode();
    },
    setFrame(absoluteFrame) {
      if (dead) return;
      frame = clamp(absoluteFrame | 0, 0, Math.max(0, frames - 1));
      lastSeek = frame;
      paintHead();
      ruler.setAttribute("aria-valuenow", String(frame));
      ruler.setAttribute("aria-valuetext", tc(frame) + " · frame " + frame);
    },
    setZoom,
    setPreview(ranges) {
      if (dead) return;
      preview = Array.isArray(ranges) ? ranges : [];
      paintPreview();
    },
    destroy() {
      if (dead) return;
      dead = true;
      drag = null;
      preview = [];
      focusedCue = null;
      ro.disconnect();
      host.removeEventListener("pointerdown", onPointerDown);
      host.removeEventListener("pointermove", onPointerMove);
      host.removeEventListener("pointerup", onPointerUp);
      host.removeEventListener("pointercancel", onPointerCancel);
      host.removeEventListener("lostpointercapture", onPointerUp);
      host.removeEventListener("keydown", onHostKey);
      host.removeEventListener("focusin", onCueFocus);
      host.removeEventListener("focusout", onCueBlur);
      host.removeEventListener("keydown", onCueKey);
      host.replaceChildren();
      host.classList.remove("ep-timeline");
      delete host.dataset.zoom;
      host.scrollLeft = 0;
      for (const name of added) host.removeAttribute(name);
    },
  };
}
