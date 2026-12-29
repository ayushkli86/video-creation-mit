import { directorTracks, trackLabel } from "../episodes/scores.js";
import { addLookOptions, animatedScene } from "../episodes/looks.js";
import { canMatch } from "../episodes/match.js";
import { films, reopenFilm } from "../episodes/films.js";
import { studies as studyMetadata } from "../episodes/studies.js";
import { el, button, api, seconds } from "../episodes/ui.js";
import { scenePreview } from "../episodes/scene-preview.js";

const field = (label, node) => el("label", "ws-field", label, node);
const textField = (value, maxLength = 80) => {
  const node = el("input");
  node.value = value;
  node.maxLength = maxLength;
  return node;
};
const options = (rows, value) => {
  const node = el("select");
  for (const [key, label] of rows) node.add(new Option(label, key));
  node.value = value;
  return node;
};
const checkbox = (checked) => {
  const node = el("input");
  node.type = "checkbox";
  node.checked = checked;
  return node;
};
function framesInput(value, min) {
  const node = el("input");
  node.type = "number";
  node.min = min;
  node.max = 18000;
  node.step = 1;
  node.value = value;
  return node;
}
function makeScene(text, index, duration = 90) {
  return {
    text,
    duration: Math.max(15, duration),
    visual: index % 2 ? "loop" : "signal",
    offset: 0,
    framing: "fill",
    sound: true,
  };
}
export function splitScript(text) {
  const lines = text
    .split(/\r?\n/)
    .map((x) => x.trim())
    .filter(Boolean);
  if (!lines.length || lines.length > 20)
    throw Error("Write one to twenty scenes, one per line.");
  if (lines.some((x) => x.length > 240))
    throw Error(
      "Keep each scene under 241 characters. Use a new line to split it.",
    );
  return lines.map((line, i) =>
    makeScene(
      line,
      i,
      Math.min(450, Math.max(72, Math.round(line.split(/\s+/).length * 12.5))),
    ),
  );
}

export async function mount(host, ctx) {
  const [book, catalog] = await Promise.all([
    ctx.notebook(),
    api("", undefined, ctx.signal),
  ]);
  if (ctx.signal.aborted) return;
  const saved = book.active;
  const recipe = reopenFilm(ctx.episode);
  const monitorView = scenePreview(ctx);
  const look = options([["cards", "Animated scenes"]], "cards");
  addLookOptions(look);
  const currentLook = ctx.episode.outputs[ctx.channel]?.presentation;
  if (animatedScene(currentLook)) look.value = currentLook;
  monitorView.look(look.value);
  look.onchange = () => {
    monitorView.look(look.value);
    ctx.setDirty(true);
  };
  const ids = catalog.studies.filter((id) => Object.hasOwn(films, id));
  const score = options(
    [
      ["", "Original clip audio"],
      ...ids.map((id) => [id, films[id].name + " · " + films[id].score]),
      ...Object.keys(directorTracks).map((id) => [id, trackLabel(id)]),
    ],
    "",
  );
  const musicField = field("Continuous score", score);
  musicField.hidden = !score.options.length;
  const mix = checkbox(true);
  const mixField = field("Keep recording audio", mix);
  const db = el("input");
  Object.assign(db, { type: "range", min: -36, max: 0, step: 1, value: 0 });
  db.setAttribute("aria-label", "Music level in decibels");
  const readout = el("output");
  const volume = el(
    "label",
    "ws-field board-volume",
    el("span", "", "Music level"),
    readout,
    db,
  );
  const audio = el("div", "ws-stack board-music", musicField, mixField, volume);
  const imported = () =>
    scenes.some((s) => typeof s.visual !== "string" && s.sound);
  let customLevel = false;
  function mixSettings() {
    if (!score.value) return {};
    return {
      soundtrack: score.value,
      scoreDb: db.valueAsNumber,
      mixRecordings: mix.checked && imported(),
    };
  }
  // Source sizes decide the montage canvas, as in assemble(). Recordings that
  // include a vertical take stay 9:16 instead of passing through a square.
  const tall = new Map();
  const portrait = () =>
    scenes.some((s) => typeof s.visual !== "string" && tall.get(s.visual.id));
  async function measure(scene) {
    const { id } = scene.visual;
    if (typeof scene.visual === "string" || tall.has(id)) return;
    tall.set(id, false);
    try {
      const { source } = await api("/" + id, undefined, ctx.signal);
      tall.set(id, source.height > source.width);
      if (tall.get(id) && scenes.includes(scene)) draw();
    } catch {
      tall.delete(id);
    }
  }
  function previewScene(item) {
    scenes.forEach(measure);
    monitorView.load({
      ...item,
      ...(portrait() && { canvas: "portrait" }),
      ...mixSettings(),
      soundOffset: scenes
        .slice(0, index)
        .reduce((sum, s) => sum + s.duration, 0),
    });
  }
  function updateMix() {
    audio.hidden = !ids.length || !scenes.length;
    mixField.hidden = !score.value || !imported();
    volume.hidden = !score.value;
    if (!customLevel) db.value = mix.checked && imported() ? -18 : 0;
    readout.textContent = db.value + " dB";
  }
  db.oninput = () => {
    customLevel = true;
    readout.textContent = db.value + " dB";
    monitorView.level(db.valueAsNumber);
    touch();
  };
  score.onchange = mix.onchange = () => {
    touch();
    draw();
  };
  const title = textField(saved?.title || "Untitled story");
  title.id = "story-name";
  const script = el("textarea");
  script.rows = 5;
  script.maxLength = 5000;
  script.placeholder =
    "A hook that earns attention\nOne thing worth showing\nAn invitation to try it";
  script.setAttribute("aria-label", "Script, one scene per line");
  const scriptActions = el("div", "ws-row");
  const serial = el("div", "board-scenes");
  const sequenceHead = el("div", "board-sequence-head");
  const sequence = el("div", "board-sequence", sequenceHead, serial);
  const preview = el("div", "board-preview");
  const edit = el("div", "ws-stack");
  const meter = el("progress");
  meter.hidden = true;
  const warning = el("p", "ws-warning");
  warning.hidden = true;
  const rights = checkbox(false);
  const confirm = field(
    "I can use these recordings and their audio in this project.",
    rights,
  );
  const cost = el("p", "ws-note");
  const summary = el("span", "ws-chip");
  const create = button("Create episode", produce, "primary", "clapperboard");
  const sourceList = [
    ...catalog.studies.map((key) => [key, studyMetadata[key].name + " · MIT"]),
    ...catalog.episodes.map((ep) => [ep.id, ep.name + " · r" + ep.revision]),
  ];
  function available(scene) {
    if (
      typeof scene.visual === "string" &&
      !catalog.studies.includes(scene.visual)
    ) {
      scene.visual = catalog.studies[0] ?? {
        id: ctx.episode.id,
        revision: ctx.episode.revision,
      };
    }
    return scene;
  }
  let scenes = [],
    prior = [],
    index = 0,
    running = false;
  const note = el(
    "p",
    "ws-note",
    "A new draft with four formats. Edit the words and timing later in Captions. The selected backgrounds and their sound become a new source.",
  );
  const controls = el(
    "fieldset",
    "ws-stack board-controls",
    field("Episode name", title),
    field("Film style", look),
    el(
      "div",
      "ws-stack board-input",
      field("Script · one scene per line", script),
      scriptActions,
    ),
    sequence,
    edit,
    audio,
    el(
      "div",
      "ws-stack board-bill",
      cost,
      confirm,
      warning,
      el("div", "ws-row", summary, create),
      meter,
      note,
    ),
  );
  host.replaceChildren(el("div", "board-layout", controls, preview));
  preview.append(
    monitorView.node,
    el(
      "p",
      "ws-note",
      "Selected scene in this format. Final cuts include 5 ms audio fades.",
    ),
  );
  function fail(message) {
    warning.textContent = message;
    warning.hidden = false;
  }
  function stats() {
    const total = scenes.reduce((n, s) => n + s.duration, 0);
    const custom = scenes.some((s) => typeof s.visual !== "string");
    summary.textContent =
      scenes.length +
      " scene" +
      (scenes.length === 1 ? "" : "s") +
      " · " +
      seconds(total);
    confirm.hidden = !custom;
    cost.textContent =
      "FFmpeg on " +
      (ctx.mode === "local" ? "this computer" : "the workspace server") +
      " · €0 in external fees. No media or prompts sent to AI. " +
      (custom
        ? "Your sources use their original footage without overlays or edits. Bundled scenes use the MIT license."
        : "All bundled motion studies and their music are included under the MIT license.");
    create.disabled =
      running ||
      !scenes.length ||
      !title.value.trim() ||
      total > 18000 ||
      scenes.some(
        (s) =>
          !s.text.trim() ||
          s.text.length > 240 ||
          s.duration < 15 ||
          !Number.isInteger(s.duration) ||
          !Number.isInteger(s.offset) ||
          s.offset < 0 ||
          s.offset > 17999,
      ) ||
      (custom && !rights.checked);
    if (total > 18000) fail("Keep the full video within 10 minutes.");
  }
  function touch() {
    warning.hidden = true;
    ctx.setDirty(true);
    stats();
  }
  function reset(newScenes) {
    if (!newScenes.length || newScenes.length > 20)
      return fail("Choose between one and twenty scenes.");
    if (newScenes.some((s) => !s.text || s.text.length > 240))
      return fail("Use one to 240 characters for each scene.");
    scenes = newScenes.map(available);
    prior = [];
    index = 0;
    rights.checked = false;
    touch();
    draw();
  }
  function changeOrder(from, to) {
    const [item] = scenes.splice(from, 1);
    scenes.splice(to, 0, item);
    index = to;
    touch();
    draw();
  }
  function tabs() {
    const total = scenes.reduce((n, s) => n + s.duration, 0);
    sequenceHead.replaceChildren(
      el("h3", "", "Sequence"),
      el(
        "span",
        "board-total",
        scenes.length +
          " scene" +
          (scenes.length === 1 ? "" : "s") +
          " · " +
          seconds(total),
      ),
    );
    let start = 0;
    serial.replaceChildren(
      ...scenes.map(({ text, duration, visual, take }, i) => {
        const tab = button(
          "",
          () => {
            index = i;
            draw();
          },
          "board-scene",
        );
        tab.setAttribute("aria-pressed", String(index === i));
        tab.append(el("small", "", String(i + 1).padStart(2, "0")));
        if (typeof visual === "string") {
          const thumb = el("img");
          thumb.alt = "";
          thumb.src =
            "/api/episodes/studies/" +
            visual +
            (take != null ? "-shots.jpg" : ".jpg");
          if (take != null) {
            thumb.style.setProperty("--take", take);
            thumb.className = "take-thumb";
          }
          tab.append(el("span", "board-thumb", thumb));
        }
        const line = text || "Untitled";
        tab.title =
          "Scene " +
          (i + 1) +
          " · " +
          line +
          " · " +
          seconds(duration) +
          (typeof visual === "string"
            ? " · " +
              studyMetadata[visual].name +
              (take != null ? " · " + films[visual].shots[take] : "")
            : "");
        tab.append(
          el("span", "", line),
          el("small", "", seconds(start) + " · " + seconds(duration)),
        );
        start += duration;
        return tab;
      }),
    );
  }
  function draw() {
    const current = scenes[index];
    updateMix();
    const composing = Boolean(current);
    controls.querySelector(".board-input").hidden = composing;
    sequence.hidden = !composing;
    edit.hidden = !composing;
    if (!composing) {
      monitorView.load(available(makeScene("Your first scene", 0)));
      stats();
      return;
    }
    tabs();
    const text = el("textarea");
    text.maxLength = 240;
    text.rows = 3;
    text.value = current.text;
    text.id = "scene-text";
    const length = framesInput(current.duration, 15),
      offset = framesInput(current.offset, 0);
    offset.max = 17999;
    const visual = options(
      sourceList,
      typeof current.visual === "string" ? current.visual : current.visual.id,
    );
    const fit = options(
      [
        ["fill", portrait() ? "Fill frame" : "Fill square"],
        ["fit", "Fit inside"],
        ...(canMatch(current) ? [["match", "Match circle"]] : []),
      ],
      current.framing,
    );
    const sound = checkbox(current.sound);
    const stockFilm = films[current.visual];
    const shot = options(
      [
        ["", "Play from source frame"],
        ...(stockFilm
          ? stockFilm.shots.map((label, i) => [
              String(i),
              label +
                " · " +
                seconds(stockFilm.cues[i].end - stockFilm.cues[i].start),
            ])
          : []),
      ],
      String(current.take ?? ""),
    );
    const shotField = field("Film shot", shot);
    shotField.hidden = !stockFilm;
    shot.onchange = () => {
      if (shot.value === "") delete current.take;
      else {
        current.take = Number(shot.value);
        const cue = stockFilm.cues[current.take];
        current.offset = cue.start;
        current.duration = cue.end - cue.start;
      }
      if (current.framing === "match" && !canMatch(current))
        current.framing = "fill";
      touch();
      draw();
    };
    offset.disabled = current.take != null;
    const include = field("Include clip audio", sound);
    include.hidden = !!score.value && typeof current.visual === "string";
    const before = button(
      "Earlier",
      () => changeOrder(index, index - 1),
      "quiet",
      "arrow-up",
    );
    before.disabled = index === 0;
    const after = button(
      "Later",
      () => changeOrder(index, index + 1),
      "quiet",
      "arrow-down",
    );
    after.disabled = index === scenes.length - 1;
    const remove = button(
      "Remove",
      () => {
        scenes.splice(index, 1);
        index = Math.max(0, index - 1);
        touch();
        draw();
      },
      "quiet",
      "trash-2",
    );
    remove.disabled = scenes.length === 1;
    const add = button(
      "Add scene",
      () => {
        scenes.splice(++index, 0, available(makeScene("", index)));
        touch();
        draw();
        edit.querySelector("textarea").focus();
      },
      "surface",
      "plus",
    );
    add.disabled = scenes.length === 20;
    const back = button(
      "Edit script",
      () => {
        script.value = scenes
          .map((s) => s.text.replaceAll("\n", " "))
          .join("\n");
        prior = scenes;
        scenes = [];
        index = 0;
        rights.checked = false;
        touch();
        draw();
        script.focus();
      },
      "quiet",
      "file-pen-line",
    );
    back.title = "Return to the script and keep settings by scene number";
    const update = () => {
      const selected = catalog.episodes.find((ep) => ep.id === visual.value);
      current.visual = selected
        ? { id: selected.id, revision: selected.revision }
        : visual.value;
      current.offset = offset.valueAsNumber;
      current.duration = length.valueAsNumber;
      current.framing = fit.value;
      current.sound = sound.checked;
      if (selected) rights.checked = false;
      touch();
      updateMix();
      tabs();
      if (
        length.checkValidity() &&
        offset.checkValidity() &&
        Number.isFinite(current.duration + current.offset)
      )
        previewScene(current);
    };
    text.oninput = () => {
      current.text = text.value;
      touch();
      tabs();
      monitorView.text(current.text);
    };
    visual.onchange = () => {
      delete current.take;
      if (fit.value === "match") fit.value = "fill";
      offset.value = 0;
      update();
      draw();
    };
    fit.onchange = sound.onchange = update;
    offset.oninput = length.oninput = update;
    edit.replaceChildren(
      el(
        "div",
        "ws-row",
        el("h3", "", "Scene " + (index + 1)),
        before,
        after,
        remove,
      ),
      field("On-screen text", text),
      field("Background", visual),
      shotField,
      el(
        "div",
        "ws-row",
        field("Length in frames", length),
        field("Start frame in clip", offset),
      ),
      el("div", "ws-row", field("Framing", fit), include),
      el("div", "ws-row", add, back),
    );
    previewScene(current);
    stats();
  }
  async function produce() {
    if (create.disabled || running) return;
    monitorView.pause();
    running = true;
    controls.disabled = true;
    meter.hidden = false;
    warning.hidden = true;
    create.textContent = "Assembling…";
    try {
      const ep = await api("/storyboard", {
        name: title.value.trim(),
        scenes,
        presentation: look.value,
        ...mixSettings(),
        rightsConfirmed: rights.checked,
      });
      ctx.setDirty(false);
      ctx.imported(ep, ep.name + " is ready. Edit each scene in Captions.");
    } catch (error) {
      if (!ctx.signal.aborted) fail(error.message);
      else ctx.notify(error.message, true);
    } finally {
      running = false;
      controls.disabled = false;
      meter.hidden = true;
      create.textContent = "Create episode";
      stats();
    }
  }
  title.oninput = script.oninput = touch;
  rights.onchange = stats;
  const build = button(
    "Break into scenes",
    () => {
      try {
        reset(
          splitScript(script.value).map((scene, i) =>
            prior[i] ? { ...prior[i], text: scene.text } : scene,
          ),
        );
      } catch (error) {
        fail(error.message);
      }
    },
    "primary",
    "list-video",
  );
  scriptActions.append(build);
  const useBoard = () => {
    reset(
      saved.shots.map((s, i) =>
        makeScene(s.text || s.narration, i, s.duration),
      ),
    );
    if (book.unsupported?.length)
      fail(
        "The notebook has pending evidence. Check each claim before sharing.",
      );
  };
  if (saved?.shots?.length)
    scriptActions.append(button("Use saved storyboard", useBoard, "surface"));
  if (ctx.episode.cues.length > 0 && ctx.episode.cues.length <= 20)
    scriptActions.append(
      button(
        "Use current captions",
        () => {
          reset(
            ctx.episode.cues.map((s, i) =>
              makeScene(s.text, i, s.end - s.start),
            ),
          );
        },
        "surface",
      ),
    );
  function remix() {
    const available =
      recipe &&
      recipe.scenes.every((s) => catalog.studies.includes(s.visual)) &&
      (!recipe.soundtrack ||
        Object.hasOwn(directorTracks, recipe.soundtrack) ||
        catalog.studies.includes(recipe.soundtrack));
    if (!available)
      return fail(
        "Some shots are unavailable. Reinstall the original library films to remix this cut.",
      );
    title.value = (ctx.episode.name.slice(0, 72) + " · Remix").toWellFormed();
    score.value = recipe.soundtrack ?? "";
    db.value = recipe.scoreDb ?? 0;
    customLevel = recipe.scoreDb != null;
    note.textContent =
      "Remix the full source shots with the current lines. This creates a separate draft. Trims, manual crops, title motion, locks and approvals stay with the original.";
    reset(structuredClone(recipe.scenes));
    const at = ctx.episode.cues.findIndex(
      (q) => q.start <= ctx.frame && ctx.frame < q.end,
    );
    if (at > 0) {
      index = at;
      draw();
    }
  }
  if (recipe)
    scriptActions.prepend(
      button("Reuse source shots", remix, "surface", "clapperboard"),
    );
  draw();
  if (ctx.point?.fromFilm && recipe) remix();
  else if (ctx.point?.fromBoard && saved?.shots?.length) useBoard();
}
