import { directorTracks, trackLabel } from "./scores.js";
import { films, takeTiming } from "./films.js";
import { planFilmCut, suggestFilm } from "./film-direction.js";
import { addLookOptions } from "./looks.js";
import {
  $,
  el,
  button,
  modal,
  close,
  actions,
  api,
  networks,
  notify,
  report,
  logo,
  pad,
  seconds,
} from "./ui.js";
import { scenePreview } from "./scene-preview.js";
import { studies } from "./studies.js";
import { splitScript } from "../workspace/storyboard.js";

export function workspaceURL(id, { channel, tool } = {}) {
  const search = new URLSearchParams();
  if (Object.hasOwn(networks, channel)) search.set("channel", channel);
  if (tool) search.set("tool", tool);
  return "/episodes" + (search.size ? "?" + search : "") + "#" + id;
}

const field = (label, node) => el("label", "field", label, node);
const hint = (...children) => el("p", "fine", ...children);

// Keep explicit shot choices attached to their lines when the author inserts
// or deletes text. Use position only for lines that actually changed.
export function matchShots(lines, previous = [], visual) {
  const pool = new Set(previous);
  const matches = lines.map((line) => {
    const same = previous.find(
      (item) => pool.has(item) && item.text === line.text,
    );
    if (same) pool.delete(same);
    return same;
  });
  const changed = [...pool];
  return lines.map((line, i) => {
    const prior = matches[i] ?? changed.shift();
    return {
      ...line,
      visual: prior?.visual ?? visual,
      ...(prior?.take != null ? { take: prior.take } : {}),
      ...(prior?.framing ? { framing: prior.framing } : {}),
      ...(prior?.fixed ? { fixed: true, duration: prior.duration } : {}),
    };
  });
}
export function shotSequence(shots, sound) {
  let offset = 0;
  return shots.map(({ text, visual, duration, framing, take }) => {
    const scene = {
      text,
      visual,
      duration,
      framing,
      offset: films[visual]?.cues[take]?.start ?? offset % 240,
      ...(take != null ? { take } : {}),
      sound,
    };
    offset += duration;
    return scene;
  });
}

export function createFromScript({
  text,
  clips,
  channel,
  open,
  mode,
  sound,
  defaultClip,
  draft,
  remember,
  refreshLibrary,
  onBack,
}) {
  if (!clips.length)
    return notify(
      "No motion studies are installed. Attach a recording or rebuild the samples.",
      true,
    );
  const controller = new AbortController();
  const dialog = $("dialog");
  const title = el("input");
  title.maxLength = 80;
  title.placeholder = "Name this video";
  const script = el("textarea");
  script.rows = 4;
  script.maxLength = 4800;
  script.placeholder = "Write one line for each scene";
  script.value = text;
  const firstLine = () => script.value.trim().split(/\r?\n/)[0].slice(0, 75);
  let customName = Boolean(draft?.customName);
  title.value = customName ? draft.name : firstLine();
  let visual = clips.includes(defaultClip) ? defaultClip : clips[0];
  let shots = draft?.shots ?? [],
    active = draft?.active ?? 0,
    valid = false,
    waiting = false;
  const filmIds = clips.filter((clip) => Object.hasOwn(films, clip));
  const soundtrack = el("select");
  soundtrack.setAttribute("aria-label", "Soundtrack");
  soundtrack.add(new Option("Original clip audio", "clips"));
  soundtrack.add(new Option("No sound", "mute"));
  const recordings = el("optgroup");
  recordings.label = "Continuous scores · loop every 8 s";
  for (const key of filmIds)
    recordings.append(
      new Option(films[key].name + " · " + films[key].score, key),
    );
  if (filmIds.length) soundtrack.append(recordings);
  const themes = el("optgroup");
  themes.label = "Director scores";
  for (const id of Object.keys(directorTracks))
    themes.append(new Option(trackLabel(id), id));
  soundtrack.append(themes);
  const known = (id) =>
    Object.hasOwn(directorTracks, id) || filmIds.includes(id);
  soundtrack.value = known(draft?.soundtrack)
    ? draft.soundtrack
    : sound
      ? "clips"
      : "mute";
  const score = () => (known(soundtrack.value) ? soundtrack.value : undefined);
  const audioOn = () => soundtrack.value !== "mute";
  function previewShot() {
    const sequence = shotSequence(shots, audioOn());
    return {
      ...sequence[active],
      soundtrack: score(),
      soundOffset: sequence
        .slice(0, active)
        .reduce((t, s) => t + s.duration, 0),
    };
  }
  const sourceChoice = el("select");
  sourceChoice.setAttribute("aria-label", "Film direction");
  const automatic = new Option("Choose a film…", "");
  sourceChoice.add(automatic);
  for (const id of filmIds)
    sourceChoice.add(
      new Option(films[id].category + " · " + films[id].name, id),
    );
  sourceChoice.value = draft?.direction ?? "";
  let prior = draft?.prior ?? null;
  const autoCut = button("Auto cut", direct, "cut-apply", "scissors");
  autoCut.title =
    "Fit one take to each line and apply the film style and score. Keep your script and mute setting.";
  const revert = button("", undoDirection, "cut-revert", "undo-2");
  revert.title = "Undo auto cut";
  revert.setAttribute("aria-label", revert.title);
  const direction = el("div", "shot-direct", sourceChoice, autoCut, revert);
  const speed = el("span", "take-speed");
  speed.title =
    "Original clip audio follows this speed and pitch. Choose a continuous score to keep the beat.";
  function suggested() {
    if (!valid) return null;
    const match = suggestFilm(
      shots.map((s) => s.text),
      filmIds,
    );
    return match ?? (filmIds.includes(visual) ? visual : null);
  }
  function showDirection() {
    direction.hidden = !filmIds.length || !valid;
    const match = suggested();
    automatic.text = match
      ? "Suggested · " + films[match].category
      : "Choose a film…";
    autoCut.disabled = !valid || !(sourceChoice.value || match);
    revert.hidden = !prior;
    const selected = shots[active];
    const take =
      valid && selected?.take != null ? takeTiming(previewShot()) : null;
    speed.hidden = !take || take.speed === 1;
    speed.textContent = speed.hidden ? "" : Number(take.speed.toFixed(2)) + "×";
  }
  function discardUndo() {
    if (prior && valid) {
      message.hidden = true;
      message.textContent = "";
    }
    prior = null;
    revert.hidden = true;
  }
  function direct() {
    const film = sourceChoice.value || suggested();
    if (!valid || !film) return;
    const plan = planFilmCut(
      shots.map((s) => s.text),
      film,
    );
    prior = {
      shots: structuredClone(shots),
      active,
      visual,
      styleChosen,
      style: presentation.value,
      audio: soundtrack.value,
    };
    shots = plan.script.scenes.map(({ text, visual, duration, take }) => ({
      text,
      visual,
      duration,
      take,
      fixed: true,
    }));
    visual = film;
    active = 0;
    styleChosen = true;
    presentation.value = plan.script.presentation;
    monitor.look(presentation.value);
    if (audioOn()) soundtrack.value = plan.script.soundtrack;
    const slow = plan.warningLines;
    message.textContent = slow.length
      ? (slow.length === 1 ? "Slow shot on line " : "Slow shots on lines ") +
        slow.join(", ") +
        ". Split longer lines for a faster cut."
      : "";
    message.hidden = !message.textContent;
    render();
  }
  function undoDirection() {
    if (!prior) return;
    ({ shots, active, visual, styleChosen } = prior);
    presentation.value = prior.style;
    soundtrack.value = prior.audio;
    monitor.look(prior.style);
    message.textContent = "";
    message.hidden = true;
    discardUndo();
    render();
    autoCut.focus();
  }
  sourceChoice.onchange = () => {
    showDirection();
    keep();
  };
  const counter = el("span", "fine"),
    message = el("p", "fine");
  message.setAttribute("role", "status");
  const next = button("Create video", create, "primary", "arrow-up-right");
  const strip = el("div", "shot-strip");
  const options = el("div", "preview-grid");
  const shotName = el("strong");
  const duration = el("input");
  Object.assign(duration, { type: "number", min: 0.5, max: 30, step: 0.1 });
  duration.setAttribute("aria-label", "Scene duration in seconds");
  const showAll = button(
    "Use for all",
    () => {
      discardUndo();
      visual = shots[active]?.visual ?? visual;
      for (const [i, shot] of shots.entries()) {
        shot.visual = visual;
        delete shot.framing;
        if (films[visual]) useTake(shot, visual, i % films[visual].cues.length);
        else delete shot.take;
      }
      render();
    },
    "shot-all",
    "layers",
  );
  const library = el("div", "shot-library");
  library.setAttribute("role", "group");
  library.setAttribute("aria-label", "Footage collection");
  const collection = (clip) => (films[clip] ? "films" : "studies");
  const groups = [...new Set(clips.map(collection))];
  const picker = el("select");
  picker.setAttribute("aria-label", "Film for this scene");
  for (const id of filmIds)
    picker.add(new Option(films[id].name + " · " + films[id].category, id));
  for (const key of groups) {
    const b = button(
      key === "films" ? "Films" : "Backgrounds",
      () => filter(key),
      "shot-kind",
    );
    b.dataset.kind = key;
    library.append(b);
  }
  library.append(el("span", "grow"), picker);
  library.hidden = !filmIds.length;
  const takes = el("div", "take-grid");
  function thumbnail(shot) {
    const img = el("img");
    img.alt = "";
    const take = films[shot.visual]?.cues[shot.take];
    img.src =
      "/api/episodes/studies/" + shot.visual + (take ? "-shots.jpg" : ".jpg");
    if (take) {
      img.className = "take-thumb";
      img.style.setProperty("--take", shot.take);
    }
    return img;
  }
  function useTake(shot, clip, i) {
    const cue = films[clip].cues[i];
    if (shot)
      Object.assign(shot, {
        framing: "fill",
        visual: clip,
        take: i,
        duration: cue.end - cue.start,
        fixed: true,
      });
    else visual = clip;
  }
  function selectTakes() {
    const clip = picker.value;
    const film = films[clip];
    if (!film) return;
    const current = shots[active];
    takes.replaceChildren(
      ...film.cues.map((cue, i) => {
        const pick = button(
          "",
          () => {
            discardUndo();
            useTake(shots[active], clip, i);
            if (!styleChosen && presentation.value === "cards") {
              presentation.value = film.presentation;
              monitor.look(presentation.value);
            }
            render();
          },
          "take-option",
        );
        pick.append(
          el("span", "take-picture", thumbnail({ visual: clip, take: i })),
          el(
            "span",
            "take-name",
            film.shots[i],
            el("small", "", seconds(cue.end - cue.start)),
          ),
        );
        pick.title =
          film.shots[i] +
          " · frames " +
          cue.start +
          "–" +
          (cue.end - 1) +
          " · use this shot and its timing";
        pick.setAttribute(
          "aria-pressed",
          String(current?.visual === clip && current?.take === i),
        );
        return pick;
      }),
    );
  }
  picker.onchange = selectTakes;
  function filter(key) {
    const showFilms = key === "films";
    for (const child of library.querySelectorAll("button"))
      child.setAttribute("aria-pressed", String(child.dataset.kind === key));
    picker.hidden = takes.hidden = !showFilms;
    options.hidden = showFilms;
    if (showFilms) selectTakes();
  }
  const choices = clips
    .filter((clip) => !films[clip])
    .map((clip) => {
      const pick = button("", () => {
        discardUndo();
        if (shots[active]) {
          shots[active].visual = clip;
          delete shots[active].take;
          delete shots[active].framing;
        } else visual = clip;
        render();
      });
      pick.append(
        thumbnail({ visual: clip }),
        el("span", "", studies[clip].name),
      );
      pick.title = studies[clip].name;
      options.append(pick);
      return [clip, pick];
    });
  const presentation = el("select");
  presentation.setAttribute("aria-label", "Film style");
  presentation.add(new Option("Animated scenes", "cards"));
  addLookOptions(presentation);
  presentation.value =
    draft?.presentation ?? studies[visual]?.presentation ?? "cards";
  const destination = el("select");
  destination.setAttribute("aria-label", "Preview destination");
  for (const [key, name] of Object.entries(networks))
    destination.add(new Option(name, key));
  destination.value = channel;
  const badge = logo(el("i"), channel);
  const shape = el("span", "shot-shape", channel === "x" ? "16:9" : "9:16");
  const monitor = scenePreview({
    signal: controller.signal,
    channel,
    onNext: () => {
      if (!valid || active >= shots.length - 1) return false;
      select(active + 1);
      return true;
    },
  });
  monitor.look(presentation.value);
  let styleChosen = !!draft?.styleChosen;
  presentation.onchange = () => {
    discardUndo();
    styleChosen = true;
    monitor.look(presentation.value);
    keep();
  };
  destination.onchange = () => {
    channel = destination.value;
    logo(badge, channel);
    monitor.format(channel);
    shape.textContent = channel === "x" ? "16:9" : "9:16";
    keep();
  };
  function keep() {
    remember?.({
      text: script.value,
      name: title.value,
      customName,
      shots,
      active,
      channel,
      sound: audioOn(),
      soundtrack: score(),
      styleChosen,
      direction: sourceChoice.value,
      prior,
      visual,
      presentation: presentation.value,
    });
  }
  function status() {
    showDirection();
    next.disabled =
      waiting || !valid || !title.value.trim() || !duration.validity.valid;
    const total = shots.reduce((n, s) => n + s.duration, 0);
    counter.textContent = valid
      ? shots.length +
        (shots.length === 1 ? " scene" : " scenes") +
        " · " +
        seconds(total)
      : "";
  }
  function select(index) {
    active = Math.max(0, Math.min(index, shots.length - 1));
    const selected = shots[active];
    if (!valid || !selected) {
      shotName.textContent = "Footage";
      duration.disabled = true;
      duration.value = "";
      showAll.hidden = true;
      monitor.load({
        visual,
        offset: 0,
        text: "",
        sound: false,
        duration: 240,
      });
    } else {
      const current = previewShot();
      shotName.textContent = "Scene " + pad(active + 1);
      duration.disabled = waiting;
      duration.value = Number((current.duration / 30).toFixed(2));
      duration.step = "any";
      showAll.hidden = shots.length === 1;
      showAll.disabled = shots.every((s) => s.visual === current.visual);
      for (const [i, child] of Array.from(strip.children).entries()) {
        child.setAttribute("aria-pressed", String(i === active));
        if (i === active) {
          if (child.offsetLeft < strip.scrollLeft)
            strip.scrollLeft = child.offsetLeft;
          if (
            child.offsetLeft + child.clientWidth >
            strip.scrollLeft + strip.clientWidth
          )
            strip.scrollLeft =
              child.offsetLeft + child.clientWidth - strip.clientWidth + 3;
        }
      }
      monitor.load(current);
    }
    const chosen = valid && selected ? selected.visual : visual;
    if (films[chosen]) picker.value = chosen;
    filter(collection(chosen));
    for (const [clip, pick] of choices)
      pick.setAttribute(
        "aria-pressed",
        String(clip === (valid && selected ? selected.visual : visual)),
      );
    status();
    keep();
  }
  function render() {
    strip.hidden = !valid;
    strip.replaceChildren();
    if (valid) {
      for (const [i, shot] of shots.entries()) {
        const img = thumbnail(shot);
        const b = button("", () => select(i));
        b.append(
          img,
          el("span", "visually-hidden", "Scene "),
          el("span", "", pad(i + 1)),
          " ",
          el("small", "", seconds(shot.duration)),
          el("span", "visually-hidden", " · " + shot.text),
        );
        b.title = shot.text;

        strip.append(b);
      }
    }
    select(active);
  }
  function lineAtCaret() {
    const before = script.value.slice(0, script.selectionStart).split(/\r?\n/);
    const count = before.slice(0, -1).filter((line) => line.trim()).length;
    return Math.max(0, Math.min(count, shots.length - 1));
  }
  function parse(follow) {
    valid = false;
    try {
      shots = matchShots(splitScript(script.value), shots, visual);
      valid = true;
      if (follow) active = lineAtCaret();
      message.textContent = "";
    } catch (error) {
      message.textContent = script.value.trim() ? error.message : "";
    }
    message.hidden = !message.textContent;
    render();
  }
  function syncCaret() {
    if (!valid) return;
    const index = lineAtCaret();
    if (index !== active) select(index);
  }
  script.oninput = () => {
    discardUndo();
    if (!customName) title.value = firstLine();
    parse(true);
  };
  script.onclick = script.onkeyup = syncCaret;
  soundtrack.onchange = () => {
    discardUndo();
    select(active);
  };
  title.oninput = () => {
    customName = true;
    status();
    keep();
  };
  duration.oninput = () => {
    const frames = Math.round(duration.valueAsNumber * 30);
    if (Number.isFinite(frames) && duration.validity.valid && shots[active]) {
      discardUndo();
      shots[active].duration = frames;
      shots[active].fixed = true;
      const b = strip.children[active];
      b.querySelector("small").textContent = seconds(frames);

      monitor.load(previewShot());
      keep();
    }
    status();
  };
  duration.required = true;
  duration.onchange = () => select(active);
  const durationControl = el(
    "label",
    "shot-time",
    duration,
    el("span", "", "s"),
  );
  const shotBar = el(
    "div",
    "shot-bar",
    shotName,
    showAll,
    el("span", "grow"),
    speed,
    durationControl,
  );
  const fields = el(
    "fieldset",
    "rough-fields",
    el(
      "div",
      "story-look",
      field("Project name", title),
      field("Film style", presentation),
    ),
    field("On-screen script · one line per scene", script),
    message,
    el("div", "shot-list", direction, strip, shotBar, library, options, takes),
    el("label", "shot-score", "Soundtrack", soundtrack),
  );
  const preview = el(
    "div",
    "rough-preview",
    el("div", "shot-format", badge, destination, el("span", "grow"), shape),
    monitor.node,
  );
  const columns = el("div", "rough", fields, preview);
  const back = button(
    "Back",
    () => {
      if (onBack) dialog.addEventListener("close", onBack, { once: true });
      close();
    },
    "surface",
  );
  const footer = el(
    "div",
    "rough-footer",
    hint(
      (mode === "local" ? "Local render" : "Private server") +
        " · MIT footage and music",
    ),
    actions(counter, back, next),
  );
  async function create() {
    if (next.disabled || waiting) return;
    const pending = el("progress");
    const payload = {
      name: title.value.trim(),
      scenes: shotSequence(shots, audioOn()),
      soundtrack: score(),
      presentation: presentation.value,
      ...(draft?.alternateOpening &&
        shots[0]?.text === draft.originalOpening && {
          alternateOpening: draft.alternateOpening,
        }),
      rightsConfirmed: false,
    };
    waiting = true;
    monitor.pause();
    next.disabled =
      fields.disabled =
      destination.disabled =
      back.disabled =
        true;
    footer.before(pending);
    try {
      const ep = await api("/storyboard", payload);
      if (!controller.signal.aborted && dialog.open) open(ep, { channel });
      else {
        await refreshLibrary?.();
        notify(ep.name + " is ready in Projects.");
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        pending.remove();
        waiting = false;
        fields.disabled = destination.disabled = back.disabled = false;
        status();
      }
      report(error);
    }
  }
  dialog.addEventListener("close", () => controller.abort(), { once: true });
  modal("Script to video", columns, footer);
  parse(false);
  script.focus({ preventScroll: true });
}

export function prepareAgent({
  engine,
  channel,
  ep,
  instruction,
  brief,
  defaultClip,
}) {
  const copy = el("textarea", "field-control");
  copy.setAttribute("aria-label", "Editable MCP brief");
  copy.rows = 8;
  const project = ep
    ? [
        "Read get_episode for episode " +
          ep.id +
          " first. Check revision " +
          ep.revision +
          ".",
        "Inspect get_episode_plan before proposing edits on " +
          channel +
          ". Use propose_episode_variant or propose_episode_title. Preserve the existing duration unless I explicitly ask to change it.",
      ]
    : [
        "Create a new storyboard for " +
          networks[channel] +
          ". Review the script with me before creating a draft.",
        "Start with list_director_skills. Use plan_director_cut for four timed shots and two openings. Keep the chosen plan's alternateOpening in create_episode_from_script so Review can compare the first cue.",
        "Check list_film_templates for other timing, style and editable copy. Use plan_film_cut for a longer script. If a film fits, use create_episode_from_film to make a separate version.",
        "For a custom montage, use create_episode_from_script with a maximum of 20 scenes. Use " +
          defaultClip +
          " for the first visual. Do not edit an existing episode.",
      ];
  copy.value = [
    "Use the video-creation MCP server.",
    ...project,
    "",
    instruction || "Help me plan three openings.",
    "",
    "Keep claims grounded in the script. Check compare_episode when proposing edits. Preview first, middle and last affected frames with preview_episode_frame. Preserve locks, approvals and other destinations. Never approve, publish or spend money.",
  ].join("\n");
  const send = button(
    "Copy brief",
    async () => {
      try {
        await navigator.clipboard.writeText(copy.value);
        send.textContent = "Copied";
      } catch {
        copy.focus();
        copy.select();
        send.textContent = "Copy selection";
      }
    },
    "primary",
    "copy",
  );
  const buttons = [button("Back", close, "surface")];
  if (ep) buttons.push(button("Open project", () => brief(ep), "surface"));
  buttons.push(send);
  modal(
    "Prepare for " + engine,
    hint(
      "Review and paste this brief into " +
        engine +
        " with video-creation connected. The agent can share project context with its provider. Nothing is sent automatically.",
    ),
    copy,
    actions(...buttons),
  );
}
