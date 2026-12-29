import {
  $,
  button,
  el,
  icon,
  modal,
  networks,
  timecode,
  api,
  report,
  notify,
  close,
} from "./ui.js";
import { films, filmPreview, filmScript } from "./films.js";
import { loadTypefaces, addLookOptions, sceneStyle } from "./looks.js";
import { drawEpisode, dimensions, guideInset } from "./layout.js";
import { videoClock } from "./video-clock.js";

const media = (id) => "/api/episodes/studies/" + id;
const draftCopy = new Map();
const field = (name, node) => el("label", "field", name, node);
const cover = (id) => {
  const img = el("img");
  img.alt = "";
  img.src = media(id) + ".jpg";
  img.draggable = false;
  img.style.objectPosition = films[id].focusX * 100 + "% 50%";
  return img;
};

export function templateShelf(ids, choose, drag, hoverPreview) {
  const heading = el(
    "div",
    "section-label",
    el("h2", "", "Film templates"),
    button("Preview & remix", () => choose(ids[0]), "all", "chevron-right"),
  );
  const grid = el("div", "film-grid");
  for (const id of ids) {
    const item = films[id],
      art = el("span", "film-art", cover(id));
    const b = button("", () => choose(id), "film-tile");
    b.dataset.film = id;
    b.setAttribute(
      "aria-label",
      "Preview " + item.name + " · " + item.category,
    );
    b.append(
      art,
      el(
        "span",
        "film-label",
        el("b", "", item.name),
        el("small", "", item.category),
      ),
    );
    const progress = el("span", "tile-progress");
    const source = { name: item.name, clip: id, frames: 240 };
    art.append(progress, icon(el("i", "film-play"), "play"));
    drag(b, source);
    hoverPreview(b, art, source, progress);
    grid.append(b);
  }
  return el("section", "film-section", heading, grid);
}

function control(name, glyph, action) {
  const b = button("", action, "icon", glyph);
  label(b, name);
  return b;
}
function label(button, name) {
  button.title = name;
  button.setAttribute("aria-label", name);
}

// The catalogue is a read-only player. A remix is materialized only on Create,
// and it always has its own ID, even when the original sample was opened before.
export function previewFilm({ id, ids, channel, open, refresh, customize }) {
  const controller = new AbortController(),
    { signal } = controller;
  const dialog = $("dialog"),
    sound = el("video");
  sound.muted = true;
  sound.loop = true;
  sound.playsInline = true;
  sound.preload = "auto";
  const canvas = el("canvas"),
    c = canvas.getContext("2d", { alpha: false });
  const busy = el("p", "film-status", "Loading film…");
  const stage = button("", toggle, "film-stage");
  const outline = el("span");
  const guide = el("span", "film-guide", outline);
  guide.setAttribute("aria-hidden", "true");
  guide.hidden = true;
  const safe = control("Safe area guides", "scan-line", () => {
    guide.hidden = !guide.hidden;
    safe.setAttribute("aria-pressed", String(!guide.hidden));
  });
  safe.setAttribute("aria-pressed", "false");
  stage.append(canvas, guide, busy);
  const play = control("Play film", "play", toggle);
  const volume = control("Enable film sound", "volume-x", () => {
    sound.muted = !sound.muted;
    icon(volume, sound.muted ? "volume-x" : "volume-2");
    label(volume, sound.muted ? "Enable film sound" : "Mute film");
    if (!sound.muted && sound.paused) start();
  });
  const scrub = el("input");
  Object.assign(scrub, { type: "range", min: 0, max: 239, value: 0, step: 1 });
  scrub.setAttribute("aria-label", "Film frame");
  const clock = el("output", "", timecode(0));
  const controls = el("div", "film-bar", play, scrub, clock, safe, volume);
  const monitor = el("div", "film-monitor", stage, controls);
  const choices = el("div", "film-choices");
  choices.setAttribute("role", "group");
  choices.setAttribute("aria-label", "Film categories");
  for (const key of ids) {
    const entry = films[key];
    const b = button("", () => select(key), "film-choice");
    b.append(cover(key), el("span", "", entry.category));
    b.setAttribute("aria-label", entry.category + " · " + entry.name);
    b.dataset.film = key;
    choices.append(b);
  }
  const format = el("select");
  format.setAttribute("aria-label", "Film destination");
  for (const [key, name] of Object.entries(networks))
    format.add(new Option(name, key));
  format.value = channel;
  const layout = el("select");
  layout.setAttribute("aria-label", "Text treatment");
  layout.add(new Option("Animated scenes", "cards"));
  addLookOptions(layout);
  const script = el("div", "film-lines");
  const name = el("input");
  name.maxLength = 80;
  name.setAttribute("aria-label", "Film name");
  const summary = el("p", "fine");
  const switcher = el("div", "film-versions");
  switcher.setAttribute("role", "group");
  switcher.setAttribute("aria-label", "Compare scripts");
  const compareNote = el("p", "film-compare-note");
  for (const key of ["A", "B"]) {
    const option = button("", () => changeScript(key), "film-script");
    option.dataset.variant = key;
    option.setAttribute("aria-label", "Script " + key);
    option.append(el("b", "", key), el("span", "film-script-line"));
    switcher.append(option);
  }
  const isolate = el("input");
  isolate.type = "checkbox";
  isolate.onchange = () => {
    draft.pin = isolate.checked ? draft.variant : null;
    showLines();
    if (draft.pin) focusOpening();
  };
  const reset = button(
    "Reset",
    () => {
      if (draft.pin) {
        draft.cues[0] = filmScript(id, draft.variant)[0];
        showLines();
        return;
      }
      draft.cues = filmScript(id, draft.variant);
      draft.name = name.value = films[id].name;
      draft.presentation = layout.value = films[id].presentation;
      configure();
      showLines();
    },
    "film-reset",
    "rotate-ccw",
  );
  const create = button("Create draft", commit, "primary", "arrow-up-right");
  const shots = button(
    "Edit shots",
    () => {
      const request = {
        id,
        variant: draft.variant,
        channel,
        name: name.value.trim(),
        presentation: layout.value,
        cues: structuredClone(ep.cues),
      };
      dialog.addEventListener("close", () => customize(request), {
        once: true,
      });
      close();
    },
    "surface",
    "clapperboard",
  );
  const progress = el("progress");
  progress.hidden = true;
  const copy = el(
    "fieldset",
    "film-copy",
    el("div", "film-name", name, reset),
    summary,
    el(
      "div",
      "film-style",
      field("Format", format),
      field("Text treatment", layout),
    ),
    el(
      "div",
      "film-script-head",
      el(
        "div",
        "film-compare",
        el("p", "film-compare-label", "Compare scripts"),
        switcher,
        compareNote,
      ),
      el("label", "film-isolate", isolate, "Opening only"),
    ),
    script,
  );
  const guidance = el("p", "fine");
  const form = el("div", "film-form", copy, progress, guidance);
  const footer = el(
    "div",
    "actions film-actions",
    button("Back", close, "surface"),
    shots,
    create,
  );
  const body = el("div", "film-preview", monitor, form, footer);
  let frame = 0,
    ep,
    draft,
    pending = false,
    mediaFailed = false;
  const player = videoClock(sound, (value) => {
    frame = Math.min(239, value);
    paint();
  });
  function paint() {
    if (
      signal.aborted ||
      !ep ||
      sound.seeking ||
      sound.readyState < 2 ||
      mediaFailed
    )
      return;
    drawEpisode(c, sound, ep, channel, frame);
    busy.hidden = true;
    canvas.hidden = false;
    clock.textContent = timecode(frame);
    scrub.value = frame;
    scrub.setAttribute("aria-valuetext", timecode(frame));
    for (const [i, cue] of ep.cues.entries())
      script.children[i].classList.toggle(
        "current",
        frame >= cue.start && frame < cue.end,
      );
  }
  function playing(on) {
    label(stage, on ? "Pause preview" : "Play preview");
    label(play, on ? "Pause film" : "Play film");
    icon(play, on ? "pause" : "play");
    if (on) player.start();
    else player.cancel();
  }
  async function start() {
    if (signal.aborted || mediaFailed || pending) return;
    try {
      await sound.play();
    } catch (error) {
      if (!signal.aborted && error.name !== "AbortError") playing(false);
    }
  }
  function toggle() {
    if (sound.paused) start();
    else sound.pause();
  }
  function seek(value) {
    sound.pause();
    frame = value;
    if (sound.readyState >= 1) sound.currentTime = (frame + 0.1) / 30;
    paint();
  }
  // Pin the script that was visible when comparison began. Never write its
  // later lines over the other script, even when creating a mixed draft.
  function visibleCues() {
    if (!draft.pin || draft.pin === draft.variant) return draft.cues;
    return [draft.cues[0], ...draft.other.slice(1)];
  }
  function focusOpening() {
    const end = ep.cues[0].end;
    if (frame >= end) seek(Math.floor(end / 2));
    else sound.pause();
  }
  function configure() {
    channel = format.value;
    const size = dimensions(channel);
    canvas.width = size.width / 2;
    canvas.height = size.height / 2;
    stage.dataset.wide = String(channel === "x");
    guide.style.setProperty("--aspect", String(size.width / size.height));
    outline.style.inset = guideInset(channel);
    canvas.setAttribute(
      "aria-label",
      films[id].name + " · " + networks[channel],
    );
    ep = filmPreview(id, channel);
    ep.cues = visibleCues();
    const output = ep.outputs[channel];
    output.presentation = draft.presentation = layout.value;
    output.style = sceneStyle(layout.value);
    paint();
  }
  function validate() {
    const empty = ep.cues.some((c) => !c.text.trim());
    const dense = ep.cues.some(
      (c) =>
        c.text.trim().split(/\s+/).length >
        Math.max(2, Math.floor((c.end - c.start) / 8)),
    );
    guidance.textContent =
      draft.pin && ep.cues.slice(1).some((c) => !c.text.trim())
        ? "Turn off Opening only to fill in the remaining shots in script " +
          draft.pin +
          "."
        : empty
          ? "Write one line for every shot."
          : dense
            ? "Some lines may be too long to read. Try fewer words or adjust the timing in the editor."
            : draft.pin
              ? "Compare the first line. Shots 2–4 stay on script " +
                draft.pin +
                ". Your draft will use the lines shown here."
              : "Edit shots to change the footage, timing or soundtrack. Create draft opens all four formats.";
    shots.disabled = create.disabled =
      empty || !name.value.trim() || pending || mediaFailed;
    const original = filmScript(id, draft.variant);
    reset.title = draft.pin
      ? "Reset this opening line"
      : "Reset this script, name and text treatment";
    reset.disabled = draft.pin
      ? draft.cues[0].text === original[0].text
      : draft.name === films[id].name &&
        draft.presentation === films[id].presentation &&
        draft.cues.every((c, i) => c.text === original[i].text);
  }
  function select(key) {
    form.scrollTop = 0;
    if (pending) return;
    sound.pause();
    player.cancel();
    id = key;
    if (!draftCopy.has(id)) {
      const { name, presentation } = films[id];
      draftCopy.set(id, {
        name,
        cues: filmScript(id),
        presentation,
        variant: "A",
        other: filmScript(id, "B"),
      });
    }
    draft = draftCopy.get(id);
    name.value = draft.name;
    layout.value = draft.presentation;
    summary.textContent = films[id].description;
    for (const choice of choices.children)
      choice.setAttribute("aria-pressed", String(choice.dataset.film === id));
    const current = choices.querySelector('[aria-pressed="true"]');
    if (current)
      choices.scrollLeft =
        current.offsetLeft -
        choices.offsetLeft -
        (choices.clientWidth - current.clientWidth) / 2;
    frame = 0;
    mediaFailed = false;
    canvas.hidden = true;
    busy.hidden = false;
    busy.textContent = "Loading film…";
    sound.src = media(id) + ".mp4";
    playing(false);
    configure();
    showLines();
    if (
      !draft.pin &&
      !matchMedia("(prefers-reduced-motion: reduce)").matches &&
      !navigator.connection?.saveData
    )
      start();
  }
  function openingOf(version) {
    const cues = version === draft.variant ? draft.cues : draft.other;
    return (cues[0]?.text || "").trim();
  }
  function paintSwitcher() {
    for (const option of switcher.children) {
      const key = option.dataset.variant;
      const line = openingOf(key) || "Empty opening";
      option.querySelector(".film-script-line").textContent = line;
      option.title = "Script " + key + " · " + line + " · same frame";
      option.setAttribute("aria-pressed", String(key === draft.variant));
    }
    compareNote.textContent = draft.pin
      ? "Opening only · script " + draft.variant + " · same frame"
      : "Script " + draft.variant + " · same frame";
  }
  function changeScript(version) {
    if (pending || version === draft.variant) return;
    [draft.cues, draft.other] = [draft.other, draft.cues];
    draft.variant = version;
    showLines();
    if (draft.pin) focusOpening();
  }
  function showLines() {
    ep.cues = visibleCues();
    isolate.checked = !!draft.pin;
    paintSwitcher();
    script.replaceChildren(
      ...ep.cues.map((cue, i) => {
        const jump = button(
          timecode(cue.start).slice(3),
          () => seek(cue.start),
          "film-time",
        );
        label(jump, "Go to shot " + (i + 1));
        const line = el("input");
        Object.assign(line, { value: cue.text, maxLength: 240 });
        if (draft.pin && i > 0) {
          line.readOnly = true;
          line.title = "Turn off Opening only to edit this line.";
        }
        line.setAttribute("aria-label", "Shot " + (i + 1) + " text");
        line.onfocus = () =>
          seek(cue.start + Math.min(18, cue.end - cue.start - 1));
        line.oninput = () => {
          cue.text = line.value;
          if (i === 0) paintSwitcher();
          paint();
          validate();
        };
        return el("div", "film-line", jump, line);
      }),
    );
    paint();
    validate();
  }
  async function commit() {
    if (create.disabled || pending) return;
    pending = true;
    sound.pause();
    copy.disabled = choices.inert = shots.disabled = create.disabled = true;
    progress.hidden = false;
    create.textContent = "Creating…";
    const payload = {
      film: id,
      variant: draft.variant,
      name: name.value.trim(),
      presentation: layout.value,
      lines: ep.cues.map((c) => c.text.trim()),
    };
    try {
      const result = await api("/film", payload);
      if (!signal.aborted && dialog.open) {
        draftCopy.delete(id);
        close();
        open(result, { channel });
      } else {
        notify(result.name + " is ready in Projects.");
        await refresh();
      }
    } catch (error) {
      if (!signal.aborted) report(error);
      else notify(error.message, true);
    } finally {
      pending = false;
      copy.disabled = choices.inert = false;
      create.textContent = "Create draft";
      progress.hidden = true;
      validate();
    }
  }
  sound.onplay = () => {
    if (!sound.paused) playing(true);
  };
  sound.onpause = () => {
    if (sound.paused) playing(false);
  };
  sound.onseeked = sound.onloadeddata = paint;
  sound.onloadedmetadata = () => {
    if (frame > 0) sound.currentTime = (frame + 0.1) / 30;
  };
  sound.onerror = () => {
    if (signal.aborted) return;
    mediaFailed = true;
    playing(false);
    canvas.hidden = true;
    busy.hidden = false;
    busy.textContent = "This film is unavailable. Try another category.";
    validate();
  };
  name.oninput = () => {
    draft.name = name.value;
    validate();
  };
  scrub.oninput = () => seek(scrub.valueAsNumber);
  format.onchange = layout.onchange = () => {
    configure();
    validate();
  };
  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.hidden) sound.pause();
    },
    { signal },
  );
  dialog.addEventListener(
    "close",
    () => {
      controller.abort();
      player.cancel();
      sound.pause();
      sound.removeAttribute("src");
      sound.load();
    },
    { once: true },
  );
  modal("Film templates", choices, body);
  select(id);
  loadTypefaces().then(paint);
}
