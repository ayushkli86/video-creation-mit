import { tracks } from "./scores.js";
import { cropPosition, matchWindow } from "./match.js";
import { takeAudio } from "./take-audio.js";
import { assemblyFocusX, films, takeTiming, takeFrame } from "./films.js";
import { loadTypefaces, sceneStyle } from "./looks.js";
import { el, button, icon, timecode, networks } from "./ui.js";
import { drawEpisode, drawBackground, dimensions } from "./layout.js";

// Mirror the assembly canvas in assemble(), then the destination crop.
// One decoder is shared by the draft strip and the precise scene inspector.
export function scenePreview({
  signal,
  channel: initial = "instagram",
  onNext,
  onSeek,
}) {
  const image = el("canvas"),
    square = el("canvas");
  square.width = square.height = 1080;
  const canvas = image.getContext("2d"),
    background = square.getContext("2d");
  const music = el("audio");
  music.loop = true;
  music.preload = "metadata";
  const video = el("video");
  video.playsInline = true;
  video.preload = "auto";
  video.muted = true;
  const scrub = el("input");
  scrub.type = "range";
  scrub.min = 0;
  scrub.step = 1;
  scrub.setAttribute(
    "aria-label",
    onSeek ? "Preview frame in draft" : "Preview frame in scene",
  );
  const clock = el("output");
  const play = button(
    "",
    () => (playing ? pause() : start()),
    "surface square",
    "play",
  );
  play.setAttribute("aria-label", "Play scene");
  const error = el(
    "p",
    "scene-error",
    "Preview unavailable. Check the selected footage.",
  );
  error.hidden = true;
  const node = el(
    "div",
    "board-monitor",
    el("div", "scene-screen", image, error),
    el("div", "board-transport", play, scrub, clock),
  );
  const stretch = takeAudio(signal);
  let originalTake = false;
  let independentScore = false,
    musicStart = 0;
  let take = null,
    stepPlayback = false;
  let scene,
    channel = initial,
    presentation = "cards",
    frame = 0,
    path,
    playing = false,
    raf = 0,
    previous = 0,
    elapsed = 0,
    run = 0;

  const at = () => frame + (scene.timelineStart ?? 0);
  const total = () => scene.timelineFrames ?? scene.duration;

  function paint() {
    if (
      !scene ||
      !Number.isInteger(scene.duration) ||
      scene.duration < 1 ||
      signal.aborted
    )
      return;
    // A seek temporarily drops readyState. Keep the last complete image and
    // its timecode until the matching decoded frame arrives.
    if (video.readyState < 2 || video.seeking) return;
    if (take && video.currentTime * 30 >= take.end) return;
    node.setAttribute("aria-busy", "false");
    const shot = video;
    const fill = scene.framing !== "fit";
    const portrait = scene.canvas === "portrait";
    const box = matchWindow(scene);
    if (box) {
      const area = cropPosition(
        box,
        takeFrame(scene, frame) - take.start,
        take.length,
      );
      // FFmpeg takes a centred 9:16 window from the moving square. Keep
      // the circle round, including when part of it is outside the source.
      if (portrait) {
        area[0] += (area[2] * 7) / 32;
        area[2] *= 9 / 16;
      }
      background.fillStyle = "#060811";
      background.fillRect(0, 0, square.width, square.height);
      background.drawImage(shot, ...area, 0, 0, square.width, square.height);
    } else
      drawBackground(background, shot, {
        fit: fill ? "cover" : "contain",
        focusX: assemblyFocusX(scene, portrait),
      });
    const settings = {
      title: "",
      captions: true,
      presentation,
      ...(channel === "x" && scene.canvas === "portrait" && { fit: "contain" }),
      focusX:
        channel === "x" || box || portrait
          ? 0.5
          : (films[scene.visual]?.focusX ?? 0.5),
      style: sceneStyle(presentation),
    };
    drawEpisode(
      canvas,
      square,
      {
        starts: [0],
        opening: 0,
        end: scene.duration,
        outputs: { [channel]: settings },
        cues: [{ text: scene.text, start: 0, end: scene.duration }],
      },
      channel,
      frame,
    );
    clock.textContent = timecode(at());
    scrub.value = at();
    scrub.setAttribute("aria-valuetext", "Frame " + at() + " of " + total());
  }
  function format(next) {
    channel = next;
    const { width, height } = dimensions(channel);
    image.width = width / 2;
    image.height = height / 2;
    image.setAttribute("aria-label", networks[channel] + " scene preview");
    node.dataset.shape = channel === "x" ? "wide" : "tall";
    paint();
  }
  const scoreTime = () =>
    ((musicStart + frame) / 30) % (tracks[scene.soundtrack]?.seconds ?? 8);
  function cueScore() {
    if (independentScore && music.readyState >= 1)
      music.currentTime = scoreTime();
  }
  music.onloadedmetadata = cueScore;
  function position(n) {
    frame = Math.max(0, Math.min(n, scene.duration - 1));
    node.setAttribute("aria-busy", "true");
    cueScore();
    if (video.readyState >= 1) {
      let t = (takeFrame(scene, frame) + 0.05) / 30;
      if (typeof scene.visual === "string") t %= 8;
      if (Number.isFinite(t))
        video.currentTime = Math.max(0, Math.min(t, video.duration));
    }
    paint();
  }
  function pause() {
    playing = false;
    run++;
    cancelAnimationFrame(raf);
    video.pause();
    music.pause();
    stretch.stop();
    icon(play, "play");
    play.setAttribute("aria-label", "Play scene");
  }
  function finish() {
    pause();
    position(scene.duration - 1);
    if (onNext?.()) start();
  }
  function tick() {
    if (!playing) return;
    if (stepPlayback) {
      // Browser media elements reject very slow playback rates. Seek only
      // when a source frame changes, keeping the score on its own clock.
      const next = Math.floor(
        (elapsed + (performance.now() - previous) / 1000) * 30 + 0.001,
      );
      if (next >= scene.duration) return finish();
      const before = takeFrame(scene, frame);
      frame = next;
      const after = takeFrame(scene, frame);
      if (before !== after) video.currentTime = (after + 0.05) / 30;
      paint();
      raf = requestAnimationFrame(tick);
      return;
    }
    if (!video.seeking && video.readyState >= 2) {
      const time = video.currentTime;
      // Count elapsed media time across loops, not wall time during buffering.
      elapsed +=
        (time -
          previous +
          (time < previous - 0.5 && video.loop ? video.duration : 0)) /
        (take?.speed ?? 1);
      previous = time;
      const next = Math.max(0, Math.floor(elapsed * 30 + 0.001));
      if (next >= scene.duration || (take && time * 30 >= take.end))
        return finish();
      if (frame !== next) {
        frame = next;
        if (
          independentScore &&
          !music.paused &&
          !music.seeking &&
          Math.abs(scoreTime() - music.currentTime) > 0.1
        )
          cueScore();
        paint();
      }
    }
    raf = requestAnimationFrame(tick);
  }
  async function start() {
    if (!scene || signal.aborted || play.disabled) return;
    if (onSeek && at() >= total() - 1) onSeek(0);
    else if (!onSeek && frame >= scene.duration - 1) position(0);
    const token = ++run;
    playing = true;
    icon(play, "pause");
    play.setAttribute("aria-label", "Pause scene");
    try {
      const fx = originalTake ? await stretch.prepare(path) : null;
      if (token !== run || signal.aborted) return;
      cueScore();
      if (take && !stepPlayback)
        video.currentTime = (take.start + frame * take.speed + 0.001) / 30;
      await Promise.all([
        ...(stepPlayback ? [] : [video.play()]),
        ...(independentScore ? [music.play()] : []),
      ]);
      if (token !== run || signal.aborted) return;
      if (fx) stretch.play(fx, take, frame);
      previous = stepPlayback ? performance.now() : video.currentTime;
      elapsed = frame / 30;
      raf = requestAnimationFrame(tick);
    } catch {
      if (token === run) {
        pause();
        if (originalTake) {
          error.hidden = false;
          error.textContent =
            "Clip audio could not play. Try a continuous score or mute the take.";
        }
      }
    }
  }
  scrub.oninput = () => {
    pause();
    if (onSeek) onSeek(scrub.valueAsNumber);
    else position(scrub.valueAsNumber);
  };
  video.onloadedmetadata = () => {
    if (scene) position(frame);
  };
  video.onseeked = video.onloadeddata = paint;
  video.onended = () => {
    if (playing) finish();
  };
  music.onerror = () => {
    if (signal.aborted || !independentScore) return;
    pause();
    error.hidden = false;
    error.textContent =
      "The score could not load. Select a different soundtrack.";
  };
  video.onerror = () => {
    if (!signal.aborted) {
      pause();
      node.setAttribute("aria-busy", "false");
      error.textContent = "Preview unavailable. Check the selected footage.";
      error.hidden = false;
      play.disabled = true;
    }
  };
  signal.addEventListener("abort", () => {
    pause();
    music.removeAttribute("src");
    music.load();
    video.removeAttribute("src");
    video.load();
  });
  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.hidden) pause();
    },
    { signal },
  );
  loadTypefaces().then(paint);
  format(initial);
  return {
    node,
    paint,
    pause,
    start,
    frame: () => frame,
    seek(n) {
      if (scene) {
        pause();
        position(n);
      }
    },
    format,
    text(value) {
      if (scene) {
        scene.text = value;
        paint();
      }
    },
    level(db) {
      music.volume = 10 ** (db / 20);
    },
    look(value) {
      presentation = value;
      paint();
    },
    load(item) {
      pause();
      if (!Number.isInteger(item.duration) || !Number.isInteger(item.offset))
        return;
      scene = item;
      take = takeTiming(scene);
      stepPlayback = !!take && take.speed < 0.25;
      const side = Object.hasOwn(films, scene.visual) ? 1920 : 1080;
      const [width, height] =
        scene.canvas === "portrait" ? [1080, 1920] : [side, side];
      if (square.width !== width || square.height !== height)
        Object.assign(square, { width, height });
      const stock = typeof scene.visual === "string";
      if (!video.error) error.hidden = true;
      const score = Object.hasOwn(tracks, scene.soundtrack)
        ? scene.soundtrack
        : null;
      const retimed = !!take && take.speed !== 1;
      originalTake = !!(retimed && scene.sound && !score);
      const soundtrack = score;
      musicStart = score ? (scene.soundOffset ?? 0) : scene.offset;
      const mixed = score && scene.mixRecordings && !stock;
      music.volume =
        10 **
        ((score ? (scene.scoreDb ?? (scene.mixRecordings ? -18 : 0)) : 0) / 20);
      independentScore =
        !!soundtrack &&
        (retimed ||
          scene.visual !== soundtrack ||
          scene.offset !== musicStart ||
          scene.scoreDb != null);
      if (
        independentScore &&
        (music.dataset.score !== soundtrack || music.error)
      ) {
        music.src = "/api/episodes/studies/" + tracks[soundtrack].file;
        music.dataset.score = soundtrack;
      }
      video.muted =
        originalTake || !scene.sound || (independentScore && !mixed);
      video.loop = stock && !take;
      const src = stock
        ? "/api/episodes/studies/" + scene.visual + ".mp4"
        : "/api/episodes/" + scene.visual.id + "/source.mp4";
      if (src !== path) {
        path = src;
        video.src = src;
        error.hidden = true;
        play.disabled = false;
      }
      video.defaultPlaybackRate = video.playbackRate = stepPlayback
        ? 1
        : (take?.speed ?? 1);
      scrub.max = total() - 1;
      position(0);
    },
  };
}
