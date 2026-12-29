import {
  $,
  el,
  button,
  icon,
  pad,
  timecode,
  networks,
  api,
  modal,
  close,
  notify,
} from "./ui.js";
import { createFromScript } from "./start.js";
import { scenePreview } from "./scene-preview.js";
import { dimensions, guideInset } from "./layout.js";
import {
  tracks,
  directorTracks,
  trackIds,
  trackLabel,
  defaultTrack,
} from "./scores.js";
import { directions, skillNames } from "./director-skills.js";
import {
  directorPlan,
  examples,
  lengths,
  footagePrompt,
  readCopy,
  suggestDirection,
} from "./director.js";
import {
  directorModels,
  field,
  note,
  selector,
  copyText,
} from "./director-models.js";

function available(clips, id) {
  const skill = directions[id];
  return (
    (Object.hasOwn(directorTracks, skill.soundtrack) ||
      clips.includes(skill.soundtrack)) &&
    skill.shots.every(([, visual]) => clips.includes(visual))
  );
}
const pressed = (button, value) =>
  button.setAttribute("aria-pressed", String(value));

export function openDirector({
  session,
  access,
  channel,
  clips,
  brief,
  go,
  refresh,
}) {
  const ids = skillNames.filter((id) => available(clips, id));
  if (!ids.length)
    return notify(
      "Install the bundled films and studies to preview a skill.",
      true,
    );
  const dialog = $("dialog"),
    controller = new AbortController(),
    { signal } = controller;
  dialog.addEventListener("close", () => controller.abort(), { once: true });
  session.cuts ??= new Map();
  session.custom ??= new Map();
  session.skill = ids.includes(session.skill) ? session.skill : ids[0];
  session.language ??= navigator.language.startsWith("es") ? "es" : "en";
  session.seconds ??= 8;
  session.sound ??= true;
  const newBrief = session.homeBrief !== brief && brief.trim().length > 0;
  if (session.homeBrief !== brief) {
    session.homeBrief = brief;
    session.brief = brief.trim();
    const suggestion = suggestDirection(brief);
    if (ids.includes(suggestion)) session.skill = suggestion;
  }
  if (channel !== session.homeChannel) {
    session.homeChannel = channel;
    session.channel = channel;
  }
  let cut,
    plan,
    active = 0,
    waiting = false,
    valid = false,
    auditioning = false,
    renderedBrief;
  const get = () => ({
    skill: session.skill,
    channel: session.channel,
    language: session.language,
    seconds: session.seconds,
  });
  const direction = () => directions[session.skill];
  const inspector = el("div", "director-inspector");
  const controls = el("div", "director-controls");
  const stage = el("div", "director-stage");
  const skills = el("div", "director-skills");
  skills.setAttribute("role", "group");
  skills.setAttribute("aria-label", "Director skills");
  const side = el(
    "aside",
    "director-side",
    el("div", "director-index", "Skills", el("span", "", pad(ids.length))),
    skills,
  );
  const body = el("div", "director-body", side, inspector, stage);
  const banner = el("p", "director-banner");
  banner.setAttribute("role", "status");
  function report(message = "", error = false) {
    banner.textContent = message;
    banner.hidden = !message;
    banner.dataset.error = String(error);
  }
  function section(title, ...parts) {
    report();
    monitor.pause();
    const backButton = button(
      "Back to script",
      back,
      "director-link",
      "arrow-left",
    );
    switchView("script");
    const page = el(
      "section",
      "director-detail",
      backButton,
      el("h3", "", title),
      ...parts,
    );
    inspector.replaceChildren(page);
    inspector.scrollTop = 0;
    ready();
    if (!waiting) backButton.focus({ preventScroll: true });
  }
  function back() {
    if (auditioning || renderedBrief !== session.brief) {
      auditioning = false;
      render(active);
    }
    switchView("script");
    inspector.replaceChildren(controls);
    inspector.scrollTop = 0;
    report();
    ready();
  }
  function audition(copy, variant) {
    auditioning = true;
    const candidate = variant !== "current";
    plan = directorPlan({
      ...get(),
      brief: session.brief,
      copy: candidate ? copy : cut.copy,
      variant: candidate ? variant : cut.variant,
    });
    valid = true;
    select(0, active === 0 ? monitor.frame() : undefined);
    ready();
    return plan;
  }
  function saveBefore(nextBrief) {
    cut.previous = { copy: structuredClone(cut.copy), variant: cut.variant };
    if (nextBrief !== undefined && nextBrief !== session.brief) {
      cut.previous.brief = session.brief;
      cut.previous.replacement = nextBrief;
    }
  }
  function adopt(next, variant = "A") {
    auditioning = false;
    saveBefore();
    cut.copy = structuredClone(next);
    cut.variant = variant;
    fill();
    render(0);
  }
  async function run(label, action) {
    if (waiting || signal.aborted) return;
    waiting = true;
    monitor.pause();
    body.inert = true;
    ready();
    report(label);
    try {
      await action();
      if (banner.textContent === label) report();
    } catch (error) {
      report(error.message, true);
    } finally {
      body.inert = false;
      waiting = false;
      ready();
    }
  }
  async function created(episode, destination) {
    if (!signal.aborted && dialog.open) go(episode, { channel: destination });
    else {
      await refresh();
      notify("Your new draft is in Projects.");
    }
  }
  const jump = button(
    "Preview",
    () => {
      if (body.dataset.view === "player") switchView("script");
      else switchView("player");
    },
    "director-link director-jump",
    "play",
  );
  function switchView(mode) {
    body.dataset.view = mode;
    jump.textContent = mode === "player" ? "Script" : "Preview";
    icon(jump, mode === "player" ? "text-align-start" : "play");
    body.scrollTop = 0;
  }
  const models = directorModels({
    session,
    access,
    get,
    section,
    back,
    adopt,
    audition,
    ready,
    run,
    report,
    created,
    signal,
  });
  const monitor = scenePreview({
    signal,
    channel: session.channel,
    onSeek(n) {
      if (!valid) return;
      const index = plan.board.findIndex(
        (cue) => n >= cue.start && n < cue.end,
      );
      if (index < 0) return;
      const frame = n - plan.board[index].start;
      if (index === active) monitor.seek(frame);
      else select(index, frame);
    },
    onNext() {
      if (!valid || active >= 3) return false;
      select(active + 1, 0);
      return true;
    },
  });
  const title = el("h3"),
    idea = note();
  const destination = selector("First destination", Object.entries(networks));
  const duration = selector(
    "Duration",
    lengths.map((value) => [value, value + "s"]),
  );
  const language = selector("Script language", [
    ["en", "English"],
    ["es", "Español"],
  ]);
  destination.value = session.channel;
  duration.value = String(session.seconds);
  language.value = session.language;
  destination.onchange = () => {
    session.channel = destination.value;
    monitor.format(session.channel);
    render(active);
  };
  // Keep the example's arithmetic true even after a duration change in
  // another skill or language. User figures must survive both that and Undo.
  function syncDuration() {
    if (session.skill !== "data" || cut.seconds === session.seconds) return;
    const old = examples("data", session.language, cut.seconds);
    const sample = examples("data", session.language, session.seconds);
    for (const entry of [cut, cut.previous].filter(Boolean)) {
      for (const i of [2, 3])
        if (entry.copy.lines[i] === old.lines[i])
          entry.copy.lines[i] = sample.lines[i];
    }
    cut.seconds = session.seconds;
  }
  duration.onchange = () => {
    session.seconds = Number(duration.value);
    syncDuration();
    trackMenu();
    fill();
    render(active);
    models.refresh().catch((e) => report(e.message, true));
  };
  language.onchange = () => {
    session.language = language.value;
    load();
  };

  const warnings = el("ul", "director-warnings");
  const reset = button(
    "Reset",
    () => adopt(examples(session.skill, session.language, session.seconds)),
    "director-link",
    "rotate-ccw",
  );
  const undo = button(
    "Undo",
    () => {
      if (!cut.previous) return;
      const before = cut.previous;
      cut.previous = undefined;
      cut.copy = before.copy;
      cut.variant = before.variant;
      if (
        before.replacement !== undefined &&
        before.replacement === session.brief
      )
        session.brief = before.brief;
      fill();
      render(0);
    },
    "director-link",
    "undo-2",
  );
  const ab = el("div", "director-ab");
  ab.setAttribute("role", "group");
  ab.setAttribute("aria-label", "Opening");
  for (const name of ["A", "B"]) {
    const option = button(name, () => {
      cut.variant = name;
      fill();
      render(0, false, active === 0 ? monitor.frame() : undefined);
    });
    option.setAttribute("aria-label", "Opening " + name);
    ab.append(option);
  }
  const slate = el("div", "director-lines");
  const strip = el("div", "director-strip");
  const inputs = [],
    ticks = [],
    roles = [];
  const selectedLine = (i) =>
    i === 0 && cut.variant === "B" ? cut.copy.openingB : cut.copy.lines[i];
  for (let i = 0; i < 4; i++) {
    const line = el("input");
    line.maxLength = 120;
    line.type = "text";
    line.setAttribute("aria-label", "Shot " + (i + 1) + " text");
    line.onfocus = () => {
      if (active !== i) select(i);
    };
    line.oninput = () => {
      if (i === 0 && cut.variant === "B") cut.copy.openingB = line.value;
      else cut.copy.lines[i] = line.value;
      render(i, true);
    };
    const clock = el("span", "director-time");
    const role = el("b");
    const cue = button(
      "",
      () => {
        select(i);
        line.focus();
      },
      "director-cue",
    );
    cue.append(role, clock);
    const row = el("div", "director-line", cue, line);
    slate.append(row);
    const tab = button(pad(i + 1), () => select(i));
    strip.append(tab);
    inputs.push(line);
    ticks.push(clock);
    roles.push(role);
  }

  const shots = button(
    "Shot list & prompt",
    showShots,
    "director-link",
    "list-video",
  );
  const letter = el("span", "director-id");
  const scoreMenu = selector("Music track", []);
  scoreMenu.className = "director-score";
  scoreMenu.onchange = () => {
    cut.track = directorTracks[scoreMenu.value]?.skill ?? scoreMenu.value;
    session.sound = true;
    render(active);
  };
  const score = button(
    "",
    () => {
      session.sound = !session.sound;
      select(active);
    },
    "icon",
  );
  function scoreForCut() {
    return cut.track
      ? defaultTrack(cut.track, session.seconds, cut.track)
      : defaultTrack(session.skill, session.seconds, direction().soundtrack);
  }
  function trackMenu() {
    const choices = trackIds.filter(
      (id) =>
        tracks[id].seconds === session.seconds &&
        (directorTracks[id] || clips.includes(id)),
    );
    scoreMenu.replaceChildren(
      ...choices.map((id) => new Option(trackLabel(id), id)),
    );
    scoreMenu.value = scoreForCut();
  }
  const description = note();
  const outline = el("span");
  const guide = el("span", "film-guide", outline);
  guide.setAttribute("aria-hidden", "true");
  const safe = button(
    "",
    () => {
      session.guides = !session.guides;
      guides();
    },
    "icon",
    "scan-line",
  );
  const restart = button(
    "",
    () => {
      if (valid) {
        select(0, 0);
        monitor.start();
      }
    },
    "icon",
    "skip-back",
  );
  for (const [control, name] of [
    [safe, "Safe area guides"],
    [restart, "Play from start"],
  ]) {
    control.title = name;
    control.setAttribute("aria-label", name);
  }
  function guides() {
    const { width, height } = dimensions(session.channel);
    guide.style.setProperty("--aspect", String(width / height));
    outline.style.inset = guideInset(session.channel);
    guide.hidden = !session.guides;
    pressed(safe, !!session.guides);
  }
  monitor.node.querySelector(".scene-screen").append(guide);
  const transport = monitor.node.querySelector(".board-transport");
  transport.prepend(restart);
  transport.append(safe);
  const preview = el("div", "director-plate", monitor.node);
  const position = el(
    "div",
    "director-position",
    letter,
    el("div", "grow"),
    scoreMenu,
    score,
  );
  stage.append(position, preview, strip, description, shots);
  const toolbar = el(
    "div",
    "director-row",
    el("strong", "", "Opening"),
    ab,
    el("div", "grow"),
    undo,
    reset,
  );
  controls.append(
    el("div", "director-title", title, idea),
    el(
      "div",
      "director-selects",
      field("Destination", destination),
      field("Length", duration),
      field("Language", language),
    ),
    models.models,
    models.options,
    toolbar,
    slate,
    warnings,
  );
  for (const id of ids) {
    const item = directions[id];
    const thumb = el("img");
    thumb.alt = "";
    thumb.src = "/api/episodes/studies/" + item.cover + ".jpg";
    const option = button(
      "",
      () => {
        session.skill = id;
        load();
        option.scrollIntoView({ block: "nearest", inline: "center" });
      },
      "director-skill",
    );
    option.dataset.skill = id;
    option.append(thumb, el("span", "", item.name));
    option.title = item.idea;
    skills.append(option);
  }

  const edit = button("Edit shots", editShots, "surface", "sliders-horizontal");
  const submit = button("Create draft", create, "primary", "arrow-up-right");
  const summary = el("span", "director-summary");
  const footer = el("footer", "director-footer", summary, jump, edit, submit);
  const shell = el("div", "director", body, banner, footer);
  function ready() {
    const detail = inspector.firstChild !== controls;
    const remote = models.apiVideo();
    const external = models.footage.value === "import";
    edit.disabled = submit.disabled = waiting || detail || !valid;
    edit.hidden = !!remote || external;
    jump.hidden = detail && !auditioning;
    shots.disabled = detail;
    jump.disabled = waiting;
    score.hidden = external;
    scoreMenu.hidden = external || !!remote;
    submit.textContent = external
      ? "Import MP4"
      : remote
        ? "Review video cost"
        : "Create draft";
    summary.textContent = auditioning
      ? "Preview only · choose a script to continue"
      : external
        ? "Library preview · import an " +
          session.seconds +
          "s clip with its original sound"
        : remote
          ? "Library preview · generated footage may differ"
          : plan?.changed.length
            ? "A and B saved in Review · " +
              timecode(plan.changed[0].end) +
              " opening"
            : "New draft · 4 editable destinations";
    shell.setAttribute("aria-busy", String(waiting));
  }
  function fill() {
    inputs.forEach((field, i) => {
      field.value = selectedLine(i);
    });
    for (const option of ab.children)
      pressed(option, option.textContent === cut.variant);
    undo.hidden = !cut.previous;
  }
  function load() {
    auditioning = false;
    const key = session.skill + "/" + session.language;
    if (!session.cuts.has(key)) {
      const sample = examples(session.skill, session.language, session.seconds);
      session.cuts.set(key, {
        copy: sample,
        variant: session.initialVariant ?? "A",
        seconds: session.seconds,
      });
      delete session.initialVariant;
    }
    cut = session.cuts.get(key);
    syncDuration();
    trackMenu();
    title.textContent = direction().name;
    idea.textContent = direction().idea;
    for (const option of skills.children)
      pressed(option, option.dataset.skill === session.skill);
    fill();
    renderedBrief = session.brief;
    back();
    render(0);
  }
  function select(index, frame) {
    if (!plan) return;
    active = index;
    const cue = plan.board[index],
      shot = plan.script.scenes[index];
    plan.script.soundtrack = scoreForCut();
    const scoreId = session.sound ? plan.script.soundtrack : undefined;
    guides();
    monitor.load({
      ...shot,
      sound: session.sound,
      soundtrack: scoreId,
      soundOffset: cue.start,
      timelineStart: cue.start,
      timelineFrames: plan.frames,
    });
    if (frame !== 0)
      monitor.seek(frame ?? Math.min(24, Math.floor(shot.duration / 2)));
    for (let i = 0; i < 4; i++) {
      pressed(strip.children[i], i === active);
      slate.children[i].dataset.active = String(i === active);
    }
    letter.textContent = "Shot " + pad(active + 1) + "  /  " + cue.role;
    description.textContent = cue.direction;
    score.title =
      (session.sound ? "Mute " : "Play ") + tracks[plan.script.soundtrack].name;
    score.setAttribute("aria-label", score.title);
    icon(score, session.sound ? "volume-2" : "volume-x");
  }
  function render(index, typing = false, at) {
    report();
    const prior = plan;
    try {
      plan = directorPlan({
        ...get(),
        variant: cut.variant,
        copy: cut.copy,
        brief: session.brief,
      });
      renderedBrief = session.brief;
      plan.script.soundtrack = scoreForCut();
      valid = true;
    } catch (error) {
      valid = false;
      report(error.message, true);
      ready();
      return;
    }
    if (!typing) monitor.look(plan.script.presentation);
    for (const [i, row] of plan.board.entries()) {
      roles[i].textContent = pad(i + 1) + "  " + row.role;
      ticks[i].textContent = (row.start / 30).toFixed(2) + "s";
      const part = strip.children[i];
      part.style.flex = String(row.end - row.start);
      part.setAttribute(
        "aria-label",
        "Preview " + row.role + " · " + timecode(row.start),
      );
    }
    const here = plan.board[index],
      before = prior?.board[index];
    if (
      typing &&
      index === active &&
      here.start === before?.start &&
      here.end === before?.end
    )
      monitor.text(plan.script.scenes[index].text);
    else select(index, at);
    warnings.replaceChildren(
      ...plan.warnings.map((text) => el("li", "", text)),
    );
    warnings.hidden = !plan.warnings.length;
    ready();
  }
  function showShots() {
    if (!valid) return report("Finish the script first.", true);
    const title = el("textarea");
    Object.assign(title, {
      rows: 2,
      maxLength: 1600,
      value: session.brief,
      placeholder: "Subject, light, location, materials…",
    });
    const prompt = el("textarea");
    Object.assign(prompt, { readOnly: true, rows: 6 });
    const directions = plan.board.map(({ role, direction }, i) => {
      const entry = el("textarea");
      Object.assign(entry, { value: direction, rows: 2, maxLength: 200 });
      entry.setAttribute("aria-label", role + " direction");
      entry.onfocus = () => select(i);
      return entry;
    });
    const copy = () =>
      readCopy({ ...cut.copy, shots: directions.map((n) => n.value) });
    function formatted() {
      return footagePrompt(
        directorPlan({ ...get(), copy: copy(), variant: cut.variant }),
        title.value,
      );
    }
    const update = () => {
      try {
        prompt.value = formatted();
      } catch {
        prompt.value = "";
      }
    };
    for (const input of [title, ...directions]) input.oninput = update;
    update();
    section(
      "Shot list",
      note(
        "Camera notes guide a new generation. Use Edit shots to change library footage.",
      ),
      field("Continuity brief", title),
      ...directions.map((input, i) =>
        field(
          timecode(plan.board[i].start) + " · " + plan.board[i].role,
          input,
        ),
      ),
      el(
        "details",
        "director-request",
        el("summary", "", "Video prompt"),
        field("Footage prompt", prompt),
      ),
      el(
        "div",
        "actions",
        copyText("Copy prompt", formatted, report),
        button(
          "Use directions",
          () => {
            try {
              const next = copy();
              saveBefore(title.value);
              session.brief = title.value;
              cut.copy = next;
              fill();
              render(active);
              back();
            } catch (error) {
              report(error.message, true);
            }
          },
          "primary",
          "check",
        ),
      ),
    );
  }
  function editShots() {
    if (!valid || waiting || models.apiVideo()) return;
    const { name, scenes, presentation, soundtrack, alternateOpening } =
      plan.script;
    const key = JSON.stringify([plan.script, session.sound, plan.channel]);
    const draft = session.custom.get(key) ?? {
      name,
      customName: true,
      channel: plan.channel,
      presentation,
      styleChosen: true,
      soundtrack: session.sound ? soundtrack : undefined,
      sound: session.sound,
      text: scenes.map((s) => s.text).join("\n"),
      shots: scenes.map((s) => ({ ...s, fixed: true })),
    };
    const show = () =>
      createFromScript({
        text: draft.text,
        clips,
        channel: draft.channel,
        mode: access.mode,
        sound: draft.sound,
        defaultClip: draft.shots[0]?.visual ?? scenes[0].visual,
        draft: { ...draft, alternateOpening, originalOpening: scenes[0].text },
        refreshLibrary: refresh,
        onBack: () =>
          openDirector({ session, access, channel, clips, brief, go, refresh }),
        remember: (next) => session.custom.set(key, next),
        open: go,
      });
    dialog.addEventListener("close", show, { once: true });
    close();
  }
  function bringClip() {
    const file = el("input");
    Object.assign(file, { type: "file", accept: "video/mp4,.mp4" });
    const consent = el("input");
    consent.type = "checkbox";
    const prompt = el("textarea");
    Object.assign(prompt, {
      rows: 6,
      readOnly: true,
      value: footagePrompt(plan, session.brief),
    });
    const submit = button(
      "Create with this clip",
      () => {
        if (!file.files[0] || !consent.checked) return;
        const selection = {
          ...get(),
          variant: plan.variant,
          copy: readCopy(cut.copy),
          name: plan.script.name,
          rightsConfirmed: true,
        };
        const upload = new File(
          [JSON.stringify(selection) + "\n", file.files[0]],
          "clip.mp4",
          { type: "application/octet-stream" },
        );
        run("Checking the clip and preparing both openings…", async () => {
          await created(await api("/director-clip", upload), selection.channel);
        });
      },
      "primary",
      "upload",
    );
    submit.disabled = true;
    consent.onchange = file.onchange = () => {
      submit.disabled = !consent.checked || !file.files[0];
    };
    section(
      "Use your own MP4",
      note(
        "Generate a " +
          session.seconds +
          "s " +
          (plan.channel === "x" ? "landscape" : "portrait") +
          " clip in your own tool. Keep the text out of the picture. The clip’s audio is preserved and the four captions stay editable.",
      ),
      field("Video prompt", prompt),
      copyText("Copy video prompt", () => prompt.value, report),
      field("Choose an MP4", file),
      el("label", "toggle", consent, "I can use this clip and its audio."),
      submit,
    );
  }
  function create() {
    if (!valid || waiting) return;
    if (models.footage.value === "import") return bringClip();
    if (models.apiVideo()) return models.reviewVideo(plan, readCopy(cut.copy));
    const { scenes, soundtrack, ...script } = plan.script;
    const payload = {
      ...script,
      scenes: scenes.map((s) => ({ ...s, sound: session.sound })),
      ...(session.sound && { soundtrack }),
      rightsConfirmed: false,
    };
    const destination = plan.channel;
    run("Assembling four shots and checking the new draft…", async () => {
      await created(await api("/storyboard", payload), destination);
    });
  }
  modal("Video Director", shell);
  load();
  const revealSkill = () =>
    skills
      .querySelector('[aria-pressed="true"]')
      ?.scrollIntoView({ block: "nearest", inline: "center" });
  const resize = new ResizeObserver(revealSkill);
  resize.observe(skills);
  signal.addEventListener("abort", () => resize.disconnect(), { once: true });
  revealSkill();
  models.init();
  models.refresh().catch((e) => report(e.message, true));
  if (newBrief) models.writer();
}
