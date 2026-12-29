import { correctCue } from "./words.js";
import { intersectsLock } from "./review.js";
import { typefaces } from "./looks.js";
import { $, el, button, logo, clamp, api, report, networks } from "./ui.js";

// A typed change stays private until Apply or Compare. Film lines edit
// the shared script, opening titles are separate for each destination.
export function editTitle({
  session,
  channel,
  player,
  proposals,
  onReview,
  scene = false,
}) {
  const ep = session.episode;
  const output = ep.outputs[channel];
  const index = scene
    ? ep.cues.findIndex((c) => c.start <= player.frame && player.frame < c.end)
    : -1;
  const cue = ep.cues[index];
  const original = cue?.text ?? output.title;
  let showOriginal = false;
  const base = output.style ?? {
    font: "Studio",
    color: "#ffffff",
    backing: "#080a10",
  };
  const dialog = el("dialog", "title-editor");
  dialog.id = "type-tools";
  dialog.dataset.mode = cue ? "scene" : "title";
  dialog.setAttribute(
    "aria-label",
    cue ? "Edit shared scene text" : "Edit title on " + networks[channel],
  );
  const dismiss = button("", () => dialog.close(), "square", "x");
  dismiss.setAttribute(
    "aria-label",
    cue ? "Cancel scene edit" : "Cancel title edit",
  );
  const heading = el(
    "div",
    "type-heading",
    logo(el("i"), channel),
    el(
      "b",
      "",
      cue
        ? "Scene " +
            (index + 1) +
            " of " +
            ep.cues.length +
            " · " +
            cue.start +
            "–" +
            (cue.end - 1) +
            " f"
        : "Opening title",
    ),
    el("span", "space"),
    dismiss,
  );
  const title = el("textarea");
  title.setAttribute(
    "aria-label",
    cue ? "Scene text on canvas" : "Title on canvas",
  );
  title.placeholder = cue ? "Scene text" : "Opening title";
  title.rows = 1;
  title.maxLength = cue ? 240 : 120;
  title.value = original;
  const font = el("select");
  font.setAttribute("aria-label", "Title and caption typeface");
  for (const [id, face] of Object.entries(typefaces))
    font.append(new Option(face.name, id));
  font.value = base.font;
  const color = el("input");
  color.type = "color";
  color.value = base.color;
  color.setAttribute("aria-label", "Title and caption color");
  const compare = button("", () => submit(true), "surface square", "columns-2");
  compare.title = "Compare as a proposal";
  compare.setAttribute("aria-label", compare.title);
  const apply = button("Apply", () => submit(false), "primary", "check");
  const saved = button(
    "Show original",
    () => {
      showOriginal = !showOriginal;
      update();
    },
    "surface",
    "columns-2",
  );
  const tools = cue
    ? el("div", "type-controls", saved, apply)
    : el("div", "type-controls", color, font, compare, apply);
  const note = el("p", "hint");
  note.hidden = true;
  const selection = $("selection");
  const events = new AbortController();
  const options = { signal: events.signal };
  let changes = {},
    working = false;

  function place() {
    if (!dialog.open) return;
    const viewport = window.visualViewport;
    const left = viewport?.offsetLeft ?? 0,
      top = viewport?.offsetTop ?? 0;
    const right = left + (viewport?.width ?? innerWidth),
      bottom = top + (viewport?.height ?? innerHeight);
    const anchor = (
      selection.hidden ? $("viewer") : selection
    ).getBoundingClientRect();
    const w = dialog.offsetWidth,
      h = dialog.offsetHeight;
    const x = clamp(
      anchor.left + anchor.width / 2 - w / 2,
      left + 9,
      right - w - 9,
    );
    const below = anchor.bottom + 12;
    const y = below + h <= bottom - 9 ? below : anchor.top - h - 12;
    dialog.style.left = Math.round(x) + "px";
    dialog.style.top =
      Math.round(clamp(y, top + 9, Math.max(top + 9, bottom - h - 9))) + "px";
  }
  function update() {
    changes = {};
    let proposed;
    if (cue) {
      const text = title.value.trim();
      const different = text !== cue.text;
      const corrected = correctCue(cue, {
        start: cue.start,
        end: cue.end,
        text,
      });
      if (different && text)
        changes.cues = ep.cues.map((c, i) => (index === i ? corrected : c));
      const candidate = { ...ep, ...changes };
      const locked = Object.keys(ep.outputs).filter((key) =>
        intersectsLock(ep, candidate, key),
      );
      const warning = Boolean(locked.length || !text);
      note.role = warning ? "alert" : "note";
      note.hidden = false;
      note.textContent = locked.length
        ? "Protected on " +
          locked.map((k) => networks[k]).join(", ") +
          ". Review its locks first."
        : !text
          ? "Enter a line for this scene."
          : cue.words?.length && !corrected.words
            ? "Word count changed. Applying removes individual timings for this line in all versions."
            : "This line is shared by all four versions.";
      apply.disabled = warning || !different;
      saved.disabled = !different || !text;
      saved.setAttribute("aria-pressed", String(showOriginal));
      saved.textContent = showOriginal ? "Show edit" : "Show original";
      proposed = showOriginal ? ep : candidate;
    } else {
      if (title.value !== original) changes.title = title.value;
      if (color.value !== base.color.toLowerCase() || font.value !== base.font)
        changes.style = { ...base, font: font.value, color: color.value };
      note.hidden = !changes.style || !output.captions || !ep.cues.length;
      note.textContent =
        "Type and color also apply to captions on this version.";
      apply.disabled = compare.disabled = !Object.keys(changes).length;
      proposed = {
        ...ep,
        outputs: { ...ep.outputs, [channel]: { ...output, ...changes } },
      };
    }
    title.style.height = "auto";
    title.style.height = Math.min(97, title.scrollHeight + 2) + "px";
    player.preview(proposed);
    place();
  }
  async function submit(review) {
    if (working || apply.disabled || !Object.keys(changes).length) return;
    if (session.episode !== ep) {
      note.hidden = false;
      note.textContent =
        "This revision changed. Copy your text before checking the new version.";
      return;
    }
    working = true;
    if (!review) {
      dialog.close();
      return session.commit([
        cue
          ? { type: "captions", cues: changes.cues }
          : { type: "edit", channel, changes },
      ]);
    }
    dialog.setAttribute("aria-busy", "true");
    for (const node of [font, color, title, compare, apply, dismiss])
      node.disabled = true;
    try {
      const proposal = await api("/" + ep.id + "/proposals", {
        revision: ep.revision,
        kind: "adaptation",
        channel,
        changes,
        allowDurationChange: false,
        reason: changes.style
          ? "Compare the title and text style."
          : "Compare a new opening title.",
      });
      dialog.close();
      onReview();
      await proposals.inspect(proposal);
      await proposals.refresh();
    } catch (error) {
      if (!dialog.open) return report(error);
      working = false;
      dialog.removeAttribute("aria-busy");
      for (const node of [font, color, title, compare, apply, dismiss])
        node.disabled = false;
      note.hidden = false;
      note.textContent = error.message;
      place();
    }
  }
  dialog.append(heading, title, tools, note);
  $("monitor").append(dialog);
  player.pause();
  dialog.addEventListener("cancel", (e) => {
    if (working) e.preventDefault();
  });
  dialog.addEventListener(
    "close",
    () => {
      observer.disconnect();
      events.abort();
      dialog.remove();
      player.preview(session.episode);
    },
    { once: true },
  );
  dialog.addEventListener("pointerdown", (event) => {
    if (event.target !== dialog || working) return;
    const r = dialog.getBoundingClientRect();
    if (
      event.clientX >= r.left &&
      event.clientX <= r.right &&
      event.clientY >= r.top &&
      event.clientY <= r.bottom
    )
      return;
    if (!Object.keys(changes).length) dialog.close();
    else title.focus({ preventScroll: true });
  });
  title.onkeydown = (event) => {
    if (event.key === "Enter" && !event.isComposing && !event.shiftKey) {
      event.preventDefault();
      submit(false);
    }
  };
  title.oninput =
    font.onchange =
    color.oninput =
      () => {
        showOriginal = false;
        update();
      };
  const observer = new ResizeObserver(place);
  observer.observe($("viewer"));
  observer.observe(dialog);
  observer.observe(selection);
  window.visualViewport?.addEventListener("resize", place, options);
  window.visualViewport?.addEventListener("scroll", place, options);
  window.addEventListener(
    "beforeunload",
    (event) => {
      if (Object.keys(changes).length) {
        event.preventDefault();
        event.returnValue = true;
      }
    },
    options,
  );
  dialog.showModal();
  update();
  title.focus({ preventScroll: true });
  title.select();
}
