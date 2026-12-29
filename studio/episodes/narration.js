import {
  $,
  el,
  canvasPalette,
  button,
  icon,
  modal,
  close,
  api,
  notify,
  networks,
  timecode,
} from "./ui.js";
import { drawEpisode, dimensions } from "./layout.js";
import { bounds, outputFrame } from "./cut.js";
import {
  bedEnvelope,
  downmix,
  prepareVoice,
  sampleRate,
  samplesPerFrame,
  controlsPerSecond,
} from "./voice-track.js";

function graph(canvas, source, track, curve, start) {
  const colors = canvasPalette();
  const c = canvas.getContext("2d"),
    { width: w, height: h } = canvas;
  const span = source.frames,
    half = h / 2;
  c.clearRect(0, 0, w, h);
  c.fillStyle = colors.border;
  c.fillRect(0, half, w, 1);
  // One pair of peaks per visible column, retaining short transients.
  const peaks = source.peaks;
  const bar = (x, y, n, color) => {
    c.fillStyle = color;
    const r = Math.max(1.5, Math.min(1, n) * (half * 0.45));
    c.fillRect(x, y - r, 4, 2 * r);
  };
  if (track) {
    const from = (start * w) / span;
    const to = from + (w * track.voice.length) / (span * samplesPerFrame);
    c.fillStyle = colors.focus + "16";
    c.fillRect(from, 0, to - from, half);
    c.fillStyle = colors.focus;
    c.fillRect(from, 0, 2, half);
  }
  for (let x = 0; x < w; x += 7) {
    const frame = (span * x) / w;
    if (track && frame >= start) {
      const first = Math.floor(((frame - start) * samplesPerFrame) / 480);
      const last = Math.ceil(
        (((span * (x + 7)) / w - start) * samplesPerFrame) / 480,
      );
      let peak = 0;
      for (let i = first; i < Math.min(last, track.peaks.length); i++)
        peak = Math.max(peak, track.peaks[i]);
      if (first < track.peaks.length)
        bar(x, half * 0.5, Math.sqrt(peak), colors.focus);
    }
    const original = peaks[Math.floor((x * peaks.length) / w)] ?? 0;
    const gain = curve?.[Math.floor((frame * controlsPerSecond) / 30)] ?? 1;
    bar(x, half * 1.5, Math.sqrt(original * gain), colors.dim);
  }
}

function audioTrack(pcm) {
  const { voice, activity } = prepareVoice(pcm);
  const peaks = new Float32Array(activity.length);
  for (let i = 0; i < voice.length; i++) {
    const j = Math.floor(i / 480);
    peaks[j] = Math.max(peaks[j], Math.abs(voice[i] / 32768));
  }
  return { pcm, voice, activity, peaks };
}

export function voiceover(ep, channel, mode, created) {
  const dialog = $("dialog"),
    frames = ep.source.frames;
  const video = el("video"),
    canvas = el("canvas");
  video.preload = "auto";
  video.playsInline = true;
  const size = dimensions(channel);
  canvas.width = size.width;
  canvas.height = size.height;
  canvas.setAttribute(
    "aria-label",
    networks[channel] + " · Full source preview",
  );
  const ctx = canvas.getContext("2d");
  let live = true,
    waiting = false,
    loading = false,
    generation = 0;
  let audio, bus, buffer, playing, track, curve, raf, anchor;
  const file = el("input");
  Object.assign(file, {
    type: "file",
    accept: "audio/*,.wav,.mp3,.m4a,.flac,.aac",
    hidden: true,
  });
  file.setAttribute("aria-label", "Voice recording");
  const name = el("strong", "", "Choose a voice recording");
  const description = el("span", "", "Drop an audio file here · Up to 128 MiB");
  const drop = button("", () => file.click(), "voice-drop", "upload");
  drop.append(
    el("span", "", name, description),
    icon(el("i"), "chevron-right"),
  );
  const scrub = el("input"),
    head = el("i", "voice-head");
  Object.assign(scrub, {
    type: "range",
    min: 0,
    max: frames - 1,
    step: 1,
    value: 0,
  });
  scrub.setAttribute("aria-label", "Voiceover preview frame");
  const wave = el("canvas");
  wave.width = 1100;
  wave.height = 220;
  const plot = el("div", "voice-plot", wave, head, scrub);
  const clock = el("output", "voice-clock"),
    notice = el("span", "voice-notice");
  const play = button("", toggle, "surface square", "play");
  play.setAttribute("aria-label", "Play mix");
  const start = el("input");
  Object.assign(start, {
    type: "number",
    min: 0,
    max: frames - 1,
    step: 1,
    value: bounds(ep, channel).start,
  });
  start.setAttribute("aria-label", "Start voice at frame");
  const snap = button(
    "Use playhead",
    () => {
      if (!track) return;
      start.value = scrub.value;
      update();
    },
    "surface",
    "locate-fixed",
  );
  const level = el("input"),
    readout = el("output");
  Object.assign(level, {
    type: "range",
    min: -36,
    max: 0,
    step: 1,
    value: -15,
  });
  level.setAttribute("aria-label", "Source level in decibels");
  const bed = el("select");
  bed.setAttribute("aria-label", "Original audio");
  bed.add(new Option("Lower under voice", "duck"));
  bed.add(new Option("Fixed volume", "constant"));
  bed.add(new Option("Mute original", "mute"));
  if (!ep.source.hasAudio) {
    bed.value = "mute";
    bed.disabled = true;
  }
  const gain = el("label", "voice-gain", level, readout);
  const sign = el("input");
  sign.type = "checkbox";
  const confirm = el(
    "label",
    "voice-consent",
    sign,
    "I have permission to use this recording and voice.",
  );
  const status = el("p", "voice-status");
  status.setAttribute("role", "status");
  const save = button(
    "Create voiced copy",
    commit,
    "primary",
    "arrow-up-right",
  );
  const controls = el(
    "fieldset",
    "voice-controls",
    drop,
    file,
    el("div", "voice-position", el("label", "", "Start frame", start), snap),
    el("div", "voice-mix", el("label", "", "Original audio", bed), gain),
    confirm,
  );
  const transport = el("div", "voice-transport", play, clock, notice);
  const screen = el("div", "voice-screen", canvas);
  const readoutPanel = el(
    "div",
    "voice-panel",
    el(
      "div",
      "voice-meta",
      el("strong", "", ep.name),
      el("span", "", "r" + ep.revision + " · " + networks[channel]),
    ),
    controls,
    el(
      "div",
      "voice-legend",
      el("span", "", "Voice"),
      el("span", "", "Original"),
    ),
    plot,
    transport,
    status,
  );
  const root = el("div", "voice-editor", screen, readoutPanel);
  const progress = el("progress");
  progress.hidden = true;

  const settings = () => ({
    start: start.valueAsNumber,
    level: level.valueAsNumber,
    bed: bed.value,
  });
  const validStart = () => start.value !== "" && start.validity.valid;
  const fits = () =>
    track &&
    validStart() &&
    start.valueAsNumber * samplesPerFrame + track.voice.length <=
      frames * samplesPerFrame;
  const label = (message, problem = false) => {
    status.textContent = message;
    status.classList.toggle("issue", problem);
  };
  function update() {
    const valid = fits();
    readout.textContent = level.value + " dB";
    gain.hidden = bed.value === "mute";
    start.disabled = snap.disabled = !track;
    play.disabled = !track || !valid || waiting || video.readyState < 2;
    save.disabled = !valid || !sign.checked || waiting || video.readyState < 2;
    if (valid) {
      curve = bedEnvelope(track.activity, frames, settings());
      label(
        "Preview the full source. The copy keeps each cut and its captions. Approvals stay on the original.",
      );
    } else {
      curve = null;
      if (track)
        label(
          validStart()
            ? "Voice runs past the last frame. Move it earlier or choose a shorter file."
            : "Choose a valid source frame.",
          true,
        );
    }
    graph(wave, ep.source, track, curve, start.valueAsNumber || 0);
    if (!video.paused) {
      if (valid) sync();
      else video.pause();
    }
  }
  function paint() {
    if (!live || video.seeking || video.readyState < 2) return;
    const f = Math.min(frames - 1, Math.floor(video.currentTime * 30 + 0.001));
    drawEpisode(ctx, video, ep, channel, f);
    scrub.value = f;
    scrub.setAttribute("aria-valuetext", timecode(f));
    head.style.left = (100 * f) / Math.max(1, frames - 1) + "%";
    clock.textContent = timecode(f) + " / " + timecode(frames);
    notice.textContent =
      outputFrame(ep, channel, f) < 0 ? "Outside cut" : "Source";
  }
  function stop() {
    cancelAnimationFrame(raf);
    if (playing) {
      playing.stop();
      playing.disconnect();
      playing = null;
    }
    if (bus) bus.gain.cancelScheduledValues(0);
    icon(play, "play").setAttribute("aria-label", "Play mix");
  }
  function sync() {
    stop();
    if (!live || video.paused || video.seeking || !curve || !fits() || !audio)
      return;
    const now = audio.currentTime,
      t = video.currentTime;
    const index = Math.min(curve.length - 2, Math.floor(t * controlsPerSecond));
    bus.gain.setValueCurveAtTime(
      curve.subarray(index),
      now,
      (curve.length - 1 - index) / controlsPerSecond,
    );
    const offset = t - start.valueAsNumber / 30;
    if (offset < buffer.duration) {
      playing = audio.createBufferSource();
      playing.buffer = buffer;
      playing.connect(audio.destination);
      playing.start(now + Math.max(0, -offset), Math.max(0, offset));
    }
    anchor = now - t;
    icon(play, "pause").setAttribute("aria-label", "Pause mix");
    const tick = () => {
      if (!live || video.paused || video.seeking) return;
      if (Math.abs(audio.currentTime - video.currentTime - anchor) > 0.1) {
        sync();
        return;
      }
      paint();
      raf = requestAnimationFrame(tick);
    };
    tick();
  }
  async function toggle() {
    if (!video.paused) {
      video.pause();
      return;
    }
    if (!fits()) return;
    try {
      audio ??= new AudioContext({ sampleRate });
      if (!bus) {
        bus = audio.createGain();
        audio.createMediaElementSource(video).connect(bus);
        bus.connect(audio.destination);
      }
      if (!buffer) {
        buffer = audio.createBuffer(1, track.voice.length, sampleRate);
        const dst = buffer.getChannelData(0);
        for (let i = 0; i < dst.length; i++) dst[i] = track.voice[i] / 32768;
      }
      await audio.resume();
      if (!live) return;
      if (video.ended || video.currentTime >= (frames - 1) / 30)
        video.currentTime = 0;
      await video.play();
    } catch (error) {
      if (live && error.name !== "AbortError")
        label("Unable to play the mix. Check browser audio permissions.", true);
    }
  }
  async function choose(selection) {
    if (!selection || waiting || loading) return;
    generation++;
    const token = generation;
    video.pause();
    track = curve = buffer = null;
    sign.checked = false;
    loading = drop.disabled = true;
    update();
    name.textContent = selection.name;
    description.textContent = "Reading audio…";
    label("Preview stays in your browser.");
    try {
      if (!selection.size || selection.size > 128 * 1024 ** 2)
        throw Error("Choose a non-empty sound file up to 128 MiB.");
      const offline = new OfflineAudioContext(1, 1, sampleRate);
      const decoded = await offline.decodeAudioData(
        await selection.arrayBuffer(),
      );
      if (!live || token !== generation) return;
      track = audioTrack(downmix(decoded));
      description.textContent =
        decoded.duration.toFixed(2) + " s · Replace recording";
    } catch (error) {
      if (live) {
        name.textContent = "Choose another recording";
        description.textContent = "Try WAV, M4A or MP3";
        label(
          error.name === "EncodingError"
            ? "This browser could not decode the recording."
            : error.message,
          true,
        );
      }
    } finally {
      loading = drop.disabled = false;
      file.value = "";
      if (live) update();
    }
  }
  async function commit() {
    if (waiting || !sign.checked || !fits()) return;
    waiting = true;
    video.pause();
    controls.disabled = save.disabled = play.disabled = true;
    progress.hidden = false;
    label("Mixing a separate draft…");
    const query = new URLSearchParams({
      ...settings(),
      revision: ep.revision,
      rights: "confirmed",
    });
    try {
      const result = await api(
        "/" + ep.id + "/voiceover?" + query,
        new File([track.pcm], "voice.pcm"),
      );
      const active = live && dialog.open && root.isConnected;
      if (active) close();
      created(result, active);
      notify(result.name + " is ready in Projects.");
    } catch (error) {
      if (live) {
        waiting = controls.disabled = false;
        progress.hidden = true;
        update();
        label(error.message, true);
      } else notify(error.message, true);
    }
  }
  video.oncanplay = () => {
    if (live) {
      paint();
      update();
    }
  };
  video.onplaying = sync;
  video.onwaiting = video.onseeking = stop;
  video.onpause = () => {
    stop();
    paint();
  };
  video.onseeked = () => {
    paint();
    if (!video.paused) sync();
  };
  video.onerror = () => {
    if (live)
      label(
        "The source movie is unavailable. Restore media and try again.",
        true,
      );
  };
  video.src = "/api/episodes/" + ep.id + "/source.mp4";
  scrub.oninput = () => {
    video.pause();
    video.currentTime = (scrub.valueAsNumber + 0.01) / 30;
    head.style.left =
      (100 * scrub.valueAsNumber) / Math.max(1, frames - 1) + "%";
  };
  level.oninput = start.oninput = bed.onchange = sign.onchange = update;
  file.onchange = () => choose(file.files[0]);
  drop.ondragover = (event) => {
    event.preventDefault();
    drop.classList.add("over");
  };
  drop.ondragleave = () => drop.classList.remove("over");
  drop.ondrop = (event) => {
    event.preventDefault();
    event.stopPropagation();
    drop.classList.remove("over");
    choose(event.dataTransfer.files[0]);
  };
  dialog.addEventListener(
    "close",
    () => {
      live = false;
      generation++;
      video.pause();
      stop();
      video.removeAttribute("src");
      video.load();
      if (audio) audio.close().catch(() => {});
    },
    { once: true },
  );
  modal(
    "Add voiceover",
    root,
    el(
      "div",
      "voice-end",
      el(
        "p",
        "hint",
        mode === "local"
          ? "Audio is mixed on this machine. Keep your original voice file."
          : "Creating a copy sends the recording to this private server.",
      ),
      el("div", "actions", button("Cancel", close, "surface"), save),
    ),
    progress,
  );
  label("Listen to the mix and check the whole source before creating a copy.");
  update();
}
