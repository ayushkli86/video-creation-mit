import { typefaces } from "../episodes/looks.js";
import { button, el, networks, icon, promptAction } from "../episodes/ui.js";
import { brandPreview, previewStyle } from "./brand-preview.js";

const field = (label, control) => el("label", "ws-field", label, control);
const note = (text) => el("p", "ws-note", text);
const lines = (value) =>
  value
    .split(/\r?\n/)
    .map((x) => x.trim())
    .filter(Boolean);
const fonts = Object.entries(typefaces).map(([id, font]) => [id, font.name]);
const defaults = ["#ffffff", "#080a10"];

function profileFields(profile) {
  const { name, logo, tone, colors, font, terms, banned } = profile;
  return {
    name,
    logo,
    tone,
    colors: [...colors],
    font,
    terms: [...terms],
    banned: [...banned],
  };
}

export async function mount(host, ctx) {
  const { channel, signal } = ctx,
    canEdit = ctx.role !== "reviewer";
  const initial = ctx.episode.outputs[channel].style;
  let data = await ctx.request(),
    draft,
    baseline,
    dirty,
    busy = false;
  let sampled = [],
    selected = 0;
  const view = brandPreview(
    ctx,
    () => draft,
    (colors) => {
      sampled = colors;
      showSamples();
    },
  );
  const picks = el("div", "kit-samples");
  const controls = el("div", "kit-work");
  const status = el("span", "kit-status");
  const target = el("div", "kit-target");
  const audition = el("div", "kit-action");
  const specimen = el("div", "kit-specimen");
  const column = el("div", "kit-column", view.node, specimen, audition);
  function sampleCopy() {
    const cue =
      ctx.episode.cues.find(
        (item) => ctx.frame >= item.start && ctx.frame < item.end,
      ) ?? ctx.episode.cues[0];
    return (cue?.text || ctx.episode.name || "Title").trim();
  }
  function paintSpecimen() {
    if (!draft) return;
    const line = sampleCopy();
    const face =
      draft.font + (draft.font === "Mono" ? ", monospace" : ", sans-serif");
    specimen.replaceChildren(
      el("p", "kit-specimen-kicker", "On this cut"),
      el("p", "kit-specimen-line", line),
    );
    specimen.style.fontFamily = face;
    specimen.style.color = draft.colors[0] ?? defaults[0];
    specimen.style.background = draft.colors[1] ?? defaults[1];
  }

  function input(label, key, max, rows) {
    const node = el(rows ? "textarea" : "input");
    if (rows) node.rows = rows;
    else node.type = "text";
    const list = Array.isArray(draft[key]);
    node.value = list ? draft[key].join("\n") : draft[key];
    node.disabled = !canEdit;
    node.maxLength = max;
    node.oninput = () => {
      draft[key] = list ? lines(node.value) : node.value;
      changed();
    };
    return field(label, node);
  }
  function changed() {
    dirty = JSON.stringify(profileFields(draft)) !== baseline;
    ctx.setDirty(dirty);
    status.textContent = dirty
      ? "Unsaved"
      : draft.id
        ? data.override
          ? "Episode only"
          : "Shared profile"
        : "";
    status.classList.toggle("changed", dirty);
    for (const node of controls.querySelectorAll("[data-font]"))
      node.setAttribute(
        "aria-pressed",
        String(draft.font === node.dataset.font),
      );
    for (const node of controls.querySelectorAll("[data-save]"))
      node.disabled = !dirty;
    view.show(true);
    paintSpecimen();
    drawActions();
  }
  function reset(newProfile = false) {
    const saved = !newProfile && data.resolved;
    draft = saved
      ? { id: saved.id, ...profileFields(saved) }
      : {
          name: "",
          logo: "",
          tone: "",
          font: initial?.font ?? "Studio",
          colors: [
            initial?.color ?? defaults[0],
            initial?.backing ?? defaults[1],
          ],
          terms: [],
          banned: [],
        };
    selected = 0;
    baseline = JSON.stringify(profileFields(draft));
    render();
  }

  async function run(task) {
    if (signal.aborted || busy) return;
    busy = true;
    host.inert = true;
    try {
      await task();
    } catch (error) {
      if (!signal.aborted) ctx.notify(error.message, true);
    } finally {
      busy = false;
      host.inert = false;
    }
  }
  function guard(task) {
    if (!dirty) return task();
    promptAction(
      "Discard changes?",
      "The edits to this brand have not been saved.",
      "Discard edits",
      task,
    );
  }
  function update(action, details, message) {
    return run(async () => {
      data = await ctx.request(action, details);
      reset();
      ctx.notify(message);
    });
  }
  function save(scope) {
    const fields = profileFields(draft);
    const common = {
      version: data.version,
      episodeVersion: data.episodeVersion,
    };
    if (!draft.id) {
      const { name, font, colors } = fields;
      return update(
        "create",
        { ...common, name, font, colors },
        "Brand created. The video is unchanged.",
      );
    }
    return update(
      "save",
      { ...common, id: draft.id, scope, ...fields },
      scope === "episode" ? "Saved for this episode." : "Shared profile saved.",
    );
  }

  function profiles() {
    const profile = data.profiles.find((item) => item.id === draft.id);
    const list = el("select");
    list.setAttribute("aria-label", "Brand profile");
    function option(id, label) {
      const opt = el("option", "", label);
      opt.value = id;
      opt.selected = id === draft.id;
      list.append(opt);
    }
    if (!profile) option(draft.id, draft.name || "Imported profile");
    for (const item of data.profiles)
      option(
        item.id,
        item.name + (item.id === data.activeId ? " · Default" : ""),
      );
    list.disabled = !canEdit || list.options.length < 2;
    list.onchange = () => {
      const profileId = list.value;
      list.value = draft.id;
      guard(() =>
        update(
          "select",
          { episodeVersion: data.episodeVersion, profileId },
          "Profile selected for this episode.",
        ),
      );
    };
    const bar = el("div", "kit-profiles", list, status);
    if (canEdit) {
      bar.append(
        button("New", () => guard(() => reset(true)), "surface", "plus"),
      );
      const tools = el(
        "details",
        "kit-manage",
        el("summary", "", "Manage profiles"),
      );
      if (data.override)
        tools.append(
          note(
            profile
              ? "This episode uses a local copy. Selecting another profile will replace that copy."
              : "The imported profile belongs to this episode.",
          ),
        );
      for (const row of data.profiles) {
        const { id, name } = row;
        const actions = el("div", "ws-row");
        if (id !== draft.id || data.override)
          actions.append(
            button(
              "Use here",
              () =>
                guard(() =>
                  update(
                    "select",
                    { episodeVersion: data.episodeVersion, profileId: id },
                    "Shared profile selected.",
                  ),
                ),
              "surface",
            ),
          );
        if (id !== data.activeId)
          actions.append(
            button(
              "Use for future pieces",
              () =>
                guard(() =>
                  update(
                    "activate",
                    { version: data.version, id },
                    "Default updated.",
                  ),
                ),
              "quiet",
            ),
          );
        else actions.append(el("span", "ws-note", "Default"));
        actions.append(
          button(
            "Delete",
            () =>
              promptAction(
                "Delete " + name + "?",
                "This will remove the shared profile and its episode overrides. Saved videos will keep their applied style." +
                  (dirty ? " Unsaved edits here will be lost." : ""),
                "Delete profile",
                () =>
                  update(
                    "delete",
                    { version: data.version, id },
                    "Profile deleted.",
                  ),
              ),
            "danger",
            "trash-2",
          ),
        );
        tools.append(
          el("div", "kit-profiles", el("strong", "", name), actions),
        );
      }
      return el("div", "ws-stack", bar, tools);
    }
    return bar;
  }

  function swatches() {
    const items = el("div", "kit-colors");
    const count = Math.max(2, draft.colors.length);
    for (let i = 0; i < count; i++) {
      const label = ["Text", "Backing"][i] ?? "Accent " + (i - 1);
      const value = draft.colors[i] ?? defaults[i];
      const pick = el("input"),
        hex = el("input");
      pick.type = "color";
      pick.value = value;
      pick.setAttribute("aria-label", label + " color");
      hex.type = "text";
      hex.value = value;
      hex.maxLength = 7;
      hex.setAttribute("aria-label", label + " hex");
      pick.disabled = hex.disabled = !canEdit;
      const title = button(
        label,
        () => {
          selected = i;
          highlight();
        },
        "kit-label",
      );
      title.disabled = !canEdit;
      const group = el(
        "div",
        "kit-color",
        el("div", "kit-value", title, hex),
        pick,
      );
      group.dataset.slot = i;
      function activate() {
        selected = i;
        highlight();
      }
      pick.onfocus = hex.onfocus = activate;
      pick.oninput = () => {
        setColor(i, pick.value);
        hex.value = pick.value;
      };
      hex.onchange = () => {
        if (!/^#[0-9a-f]{6}$/i.test(hex.value)) {
          hex.value = pick.value;
          ctx.notify("Enter six hex digits after #.", true);
          return;
        }
        pick.value = hex.value;
        setColor(i, pick.value);
      };
      if (canEdit && i > 1) {
        const remove = button(
          "",
          () => {
            draft.colors.splice(i, 1);
            selected = Math.min(selected, draft.colors.length - 1);
            swatches();
            changed();
          },
          "quiet square",
          "x",
        );
        remove.setAttribute("aria-label", "Remove " + label.toLowerCase());
        group.append(remove);
      }
      items.append(group);
    }
    if (canEdit && count < 8) {
      items.append(
        button(
          "Add accent",
          () => {
            while (draft.colors.length < 2)
              draft.colors.push(defaults[draft.colors.length]);
            selected = draft.colors.length;
            draft.colors.push("#ffffff");
            swatches();
            changed();
            target
              .querySelector('[data-slot="' + selected + '"] input[type=color]')
              .focus();
          },
          "kit-add",
          "plus",
        ),
      );
    }
    target.replaceChildren(items);
    highlight();
  }
  function highlight() {
    for (const item of target.querySelectorAll("[data-slot]"))
      item
        .querySelector(".kit-label")
        .setAttribute(
          "aria-pressed",
          String(Number(item.dataset.slot) === selected),
        );
    showSamples();
  }
  function setColor(index, value) {
    while (draft.colors.length < index)
      draft.colors.push(defaults[draft.colors.length]);
    draft.colors[index] = value;
    changed();
  }
  function showSamples() {
    if (!canEdit || !draft) return;
    const label = ["Text", "Backing"][selected] ?? "Accent " + (selected - 1);
    const row = el("div", "kit-ribbon");
    for (const color of sampled) {
      const b = button(
        "",
        () => {
          setColor(selected, color);
          for (const node of target.querySelectorAll(
            '[data-slot="' + selected + '"] input',
          ))
            node.value = color;
        },
        "kit-sample",
      );
      b.style.backgroundColor = color;
      b.title = "Use " + color + " for " + label.toLowerCase();
      b.setAttribute("aria-label", b.title);
      row.append(b);
    }
    picks.replaceChildren(
      el(
        "div",
        "kit-pick-title",
        icon(el("i"), "pipette"),
        "From this frame",
        el("span", "", "Apply to " + label.toLowerCase()),
      ),
      row,
    );
  }

  function drawActions() {
    audition.replaceChildren();
    if (!draft.id || !canEdit) return;
    const output = ctx.episode.outputs[channel];
    const style = previewStyle(draft, output);
    const same = Object.entries(style).every(
      ([key, v]) => v === output.style?.[key],
    );
    if (dirty || same) {
      audition.append(
        note(
          dirty
            ? "Save the profile before comparing it with your cut."
            : "This cut already uses the selected type and colors.",
        ),
      );
      return;
    }
    const compare = button(
      "Compare",
      () =>
        run(() =>
          ctx.propose(
            { style },
            "Use the type and colors from " + draft.name + ".",
            { adaptation: true },
          ),
        ),
      "surface",
      "columns-2",
    );
    const apply = button(
      "Apply style",
      () =>
        run(async () => {
          const saved = await ctx.edit([
            { type: "edit", channel, changes: { style } },
          ]);
          if (!saved || signal.aborted) return;
          view.show(false);
          drawActions();
          ctx.notify("Style applied to " + networks[channel] + ".");
        }),
      "primary",
      "check",
    );
    if (output.approved)
      audition.append(
        note(
          "This version is approved. Compare a proposal before reopening it.",
        ),
      );
    audition.append(
      el("div", "ws-actions", compare, ...(output.approved ? [] : [apply])),
    );
  }

  function audit() {
    const findings = el(
      "details",
      "kit-manage",
      el("summary", "", "Language check · " + data.audit.length),
    );
    if (!data.audit.length)
      findings.append(
        note("No banned terms or spelling mismatches in this episode."),
      );
    for (const entry of data.audit) {
      const where = entry.channel
        ? networks[entry.channel] + " " + entry.field
        : entry.field;
      const row = el(
        "div",
        "ws-item",
        el(
          "strong",
          "",
          entry.kind === "dictionary"
            ? "Check spelling · " + entry.term
            : "Banned term · " + entry.term,
        ),
        note(where + " · " + entry.text),
      );
      if (entry.field === "caption")
        row.append(
          button("Show caption", () => ctx.seek(entry.start), "ws-link"),
        );
      findings.append(row);
    }
    return findings;
  }

  function render() {
    const form = el("div", "ws-section kit-fields");
    const heading = el(
      "div",
      "kit-profiles",
      el("h2", "", draft.id ? "Visual identity" : "Create a brand"),
      status,
    );
    if (draft.id) {
      form.append(
        profiles(),
        el(
          "div",
          "ws-grid",
          input("Name", "name", 80),
          input("Logo reference", "logo", 80),
        ),
      );
    } else if (canEdit) {
      const name = input("New profile name", "name", 80);
      name.querySelector("input").placeholder = "Studio or series name";
      form.append(
        heading,
        note("Pick colors from your footage and try them on the current cut."),
        name,
      );
    } else form.append(note("There is no brand profile for this episode yet."));
    const fontChoices = el("div", "kit-fonts");
    const sample = sampleCopy();
    for (const [key, name] of fonts) {
      const item = button(
        "",
        () => {
          draft.font = key;
          changed();
        },
        "kit-type",
      );
      item.dataset.font = key;
      item.disabled = !canEdit;
      item.append(
        el("strong"),
        el(
          "span",
          "kit-type-copy",
          el("em", "", name),
          el("q", "kit-type-line", sample),
        ),
      );
      item.setAttribute("aria-label", name);
      item.firstElementChild.setAttribute("aria-hidden", "true");
      fontChoices.append(item);
    }
    swatches();
    form.append(
      el("h3", "", "Typeface"),
      fontChoices,
      el("h3", "", "Palette"),
      target,
    );
    if (canEdit) form.append(picks);
    if (draft.id) {
      form.append(
        input("Tone", "tone", 500, 2),
        el(
          "div",
          "ws-grid",
          input("Preferred terms", "terms", 3904, 3),
          input("Banned terms", "banned", 3904, 3),
        ),
        note(
          "Enter one term per line. The first two colors style titles and captions.",
        ),
      );
      if (canEdit) {
        const actions = el("div", "ws-actions");
        for (const [scope, label] of [
          ["episode", "This episode only"],
          ["future", "Future pieces"],
        ]) {
          if (
            scope === "future" &&
            !data.profiles.some((row) => row.id === draft.id)
          )
            continue;
          const item = button(
            label,
            () => save(scope),
            scope === "episode" ? "surface" : "primary",
          );
          item.dataset.save = scope;
          actions.append(item);
        }
        form.append(actions);
      }
      form.append(audit());
    } else if (canEdit) {
      const actions = el("div", "ws-actions");
      if (data.resolved)
        actions.append(button("Cancel", () => guard(() => reset()), "quiet"));
      actions.append(button("Create profile", () => save(), "primary", "plus"));
      form.append(actions);
    }
    controls.replaceChildren(form);
    host.replaceChildren(el("div", "kit-layout", column, controls));
    changed();
  }
  reset();
}
