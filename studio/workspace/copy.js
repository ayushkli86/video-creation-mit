import {
  button,
  el,
  logo,
  networks,
  timecode,
  destinationNames,
  promptAction,
} from "../episodes/ui.js";

import { thumbnail } from "./footage.js";

const CHANNELS = ["instagram", "tiktok", "youtube", "x"];

function field(label, control) {
  return el("label", "ws-field", label, control);
}

function canEdit(role) {
  return role === "owner" || role === "editor";
}

function catchErrors(ctx, run) {
  return (...args) =>
    Promise.resolve()
      .then(() => run(...args))
      .catch((error) => {
        if (error?.name === "AbortError" || ctx.signal?.aborted) return;
        ctx.notify(error?.message || "Something went wrong.", true);
      });
}

function emptyDrafts() {
  return Object.fromEntries(
    CHANNELS.map((channel) => [channel, { title: "", post: "" }]),
  );
}

export async function mount(host, ctx) {
  const alive = () => !ctx.signal?.aborted;
  const editable = canEdit(ctx.role);
  let data = null;
  let proof = [];
  let drafts = emptyDrafts();
  let selected = [];
  let edited = false;
  const status = el("span", "ws-chip copy-state");
  function setDirty(value) {
    edited = value;
    ctx.setDirty?.(value);
    status.replaceChildren(
      edited
        ? "Unsaved edits"
        : data.persisted
          ? "Saved worksheet"
          : "Unsaved suggestions",
    );
  }
  host.addEventListener("input", () => setDirty(true), { signal: ctx.signal });

  function take(next) {
    data = next;
    proof = (next.proof || []).map((line) => ({ ...line }));
    drafts = emptyDrafts();
    for (const channel of CHANNELS) {
      drafts[channel] = {
        title: next.drafts?.[channel]?.title || "",
        post: next.drafts?.[channel]?.post || "",
      };
    }
    selected = (next.selected || []).filter(
      (key) => !next.outputs?.[key]?.approved,
    );
    setDirty(false);
  }

  async function load() {
    take(await ctx.request("read", {}));
  }

  function snapshot() {
    return {
      proof: proof.map((line) => ({
        start: line.start,
        end: line.end,
        text: line.text,
      })),
      drafts: Object.fromEntries(
        CHANNELS.map((channel) => [
          channel,
          { title: drafts[channel].title, post: drafts[channel].post },
        ]),
      ),
      selected: [...selected],
    };
  }

  async function save() {
    take(
      await ctx.request("save", {
        version: data.version,
        ...snapshot(),
      }),
    );
  }

  function applySuggestions() {
    proof = (data.lines || []).map((line) => ({
      start: line.start,
      end: line.end,
      text: line.text,
    }));
    for (const channel of CHANNELS) {
      drafts[channel] = {
        title: data.suggestions?.[channel]?.title || "",
        post: data.suggestions?.[channel]?.post || "",
      };
    }
  }

  function channelFlags(channel) {
    const flags = data.flags || {};
    const notes = [];
    for (const item of flags.unsupported || []) {
      if (item.channel === channel) notes.push("Unsupported: " + item.claim);
    }
    for (const item of flags.banned || []) {
      if (item.channel === channel) notes.push("Banned term: " + item.term);
    }
    for (const item of flags.missingTerms || []) {
      if (item.channel === channel)
        notes.push("Brand term missing: " + item.term);
    }
    return notes;
  }

  function draw() {
    if (!alive() || !data) return;
    const flags = data.flags || {};
    const duration = data.duration || {};
    const warnings = [];
    if (flags.missingTranscript)
      warnings.push("The final cut has no transcript lines.");
    if (flags.unknownDuration) warnings.push("Cut duration is unknown.");
    if (flags.stale)
      warnings.push(
        "These drafts were saved against an earlier cut or revision.",
      );
    if ((flags.proofDrift || []).length)
      warnings.push("Edited proof no longer matches the transcript.");
    if ((flags.banned || []).some((item) => item.field === "transcript"))
      warnings.push("The transcript contains a banned brand term.");

    const heading = el(
      "section",
      "ws-section",
      el(
        "div",
        "ws-row",
        status,
        duration.unknown
          ? el("span", "ws-warning", "Duration unknown")
          : el("span", "ws-note", duration.seconds + "s master cut"),
      ),
      el(
        "p",
        "ws-note",
        "Start with lines from the cut. Saving keeps this worksheet private. Applying changes the selected drafts.",
      ),
      ...warnings.map((text) => el("p", "ws-warning", text)),
    );

    const brand = data.brand || {};
    const brandBits = [];
    if (brand.name) brandBits.push(brand.name);
    if (brand.tone) brandBits.push(brand.tone);
    if (brand.terms?.length) brandBits.push("Terms: " + brand.terms.join(", "));
    if (brand.banned?.length)
      brandBits.push("Banned: " + brand.banned.join(", "));
    const brandSection = el(
      "section",
      "ws-section",
      el("h3", "", "Brand"),
      brandBits.length
        ? el("p", "ws-note", brandBits.join(" · "))
        : el(
            "div",
            "ws-row",
            el("span", "ws-note", "No brand selected"),
            button(
              "Open brand kit",
              () => ctx.open("brand"),
              "surface",
              "swatch-book",
            ),
          ),
    );

    const proofSection = el(
      "section",
      "ws-section proof-section",
      el("h3", "", "Source lines"),
    );
    if (!proof.length)
      proofSection.append(
        el("p", "ws-empty", "No spoken lines remain in this cut."),
      );
    proof.forEach((line, index) => {
      const area = el("textarea");
      area.rows = 2;
      area.value = line.text;
      area.maxLength = 240;
      area.disabled = !editable;
      area.addEventListener("input", () => {
        proof[index].text = area.value;
      });
      const seek = button(
        timecode(line.start),
        () => ctx.seek(line.start),
        "ws-link",
      );
      seek.setAttribute("aria-label", "Seek to " + timecode(line.start));
      seek.append(thumbnail(ctx.episode, line.start));
      proofSection.append(
        el("div", "proof-line", seek, field("Spoken line", area)),
      );
    });

    const grid = el("div", "ws-grid");
    const scope = el("p", "copy-scope");
    scope.setAttribute("aria-live", "polite");
    const applySelected = button("Apply selected", confirmApply, "primary");
    function selection() {
      const names = destinationNames(new Set(selected));
      scope.replaceChildren(
        names.length ? "Apply to " + names.join(", ") : "No drafts selected",
      );
      applySelected.disabled = !names.length;
    }
    function confirmApply() {
      const apply = catchErrors(ctx, async () => {
        const operations = selected
          .filter((key) => !data.outputs?.[key]?.approved)
          .map((channel) => ({
            type: "edit",
            channel,
            changes: { ...drafts[channel] },
          }));
        if (!operations.length) {
          ctx.notify("Select at least one unapproved destination.", true);
          return;
        }
        await save();
        if (!alive()) return;
        const saved = await ctx.edit(operations);
        if (saved) ctx.notify("Applied copy to the selected destinations.");
        if (alive()) {
          await load();
          draw();
        }
      });
      if (!data.flags?.stale) return apply();
      promptAction(
        "Apply text from an earlier edit?",
        "The cut has changed. Applying will update " +
          destinationNames(new Set(selected)).join(", ") +
          " on r" +
          ctx.episode.revision +
          ".",
        "Apply to current edit",
        apply,
      );
    }
    for (const channel of [
      ctx.channel,
      ...CHANNELS.filter((key) => key !== ctx.channel),
    ]) {
      const approved = data.outputs?.[channel]?.approved === true;
      const mark = logo(el("span"), channel);
      const title = el("input");
      title.type = "text";
      title.maxLength = 120;
      title.value = drafts[channel].title;
      title.disabled = !editable;
      title.addEventListener("input", () => {
        drafts[channel].title = title.value;
      });
      const post = el("textarea");
      post.rows = 5;
      post.maxLength = 5000;
      post.value = drafts[channel].post;
      post.disabled = !editable;
      post.addEventListener("input", () => {
        drafts[channel].post = post.value;
      });
      const pick = el("input");
      pick.type = "checkbox";
      pick.checked = selected.includes(channel);
      pick.disabled = !editable || approved;
      pick.addEventListener("change", () => {
        selected = pick.checked
          ? [...new Set([...selected, channel])]
          : selected.filter((item) => item !== channel);
        selection();
      });
      const counts = el("p", "copy-counts");
      const count = () =>
        counts.replaceChildren(
          "Title " +
            title.value.length +
            "/120 · Post " +
            post.value.length +
            "/5000",
        );
      title.oninput = post.oninput = count;
      count();
      const support = data.suggestions?.[channel]?.support || [];
      const card = el(
        "section",
        "ws-stack copy-channel",
        el(
          "div",
          "ws-row",
          mark,
          el("strong", "", networks[channel] || channel),
          data.durations?.[channel]?.seconds
            ? el("span", "ws-note", data.durations[channel].seconds + "s")
            : "",
          el("span", "ws-chip", approved ? "Approved" : "Draft"),
          channel === ctx.channel ? el("span", "ws-chip", "Current") : "",
        ),
        el("label", "ws-row", pick, "Apply this destination"),
        field("Title", title),
        field("Post", post),
        counts,
      );
      if (approved)
        card.append(el("p", "ws-warning", "Approved copy stays unchanged."));
      for (const note of channelFlags(channel))
        card.append(el("p", "ws-warning", note));
      if (support.length) {
        const links = el("div", "ws-row");
        for (const line of support) {
          links.append(
            button(
              timecode(line.start) + " · " + line.text,
              () => ctx.seek(line.start),
              "ws-link copy-evidence",
            ),
          );
        }
        card.append(el("p", "ws-note", "Supported by"), links);
      }
      const current = data.outputs?.[channel];
      if (current?.title || current?.post)
        card.append(
          el(
            "p",
            "ws-note",
            "On the episode: " + (current.title || "Untitled"),
          ),
        );
      grid.append(card);
    }

    const actions = el("div", "ws-actions");
    if (editable) {
      actions.append(
        button(
          "Use suggestions",
          () => {
            const use = () => {
              applySuggestions();
              setDirty(true);
              draw();
            };
            if (edited || data.persisted)
              promptAction(
                "Replace worksheet text?",
                "This resets the source lines and all four draft texts to suggestions. Saved videos stay unchanged.",
                "Replace text",
                use,
              );
            else use();
          },
          "surface",
        ),
        button(
          "Review claims",
          catchErrors(ctx, async () => {
            const result = await ctx.request("check", {
              proof: snapshot().proof,
              drafts: snapshot().drafts,
            });
            data = { ...data, flags: result.flags };
            draw();
          }),
          "quiet",
        ),
        button(
          "Save worksheet",
          catchErrors(ctx, async () => {
            await save();
            ctx.notify("Copy worksheet saved.");
            if (alive()) draw();
          }),
          "surface",
        ),
        applySelected,
      );
    }

    selection();
    host.replaceChildren(
      heading,
      brandSection,
      proofSection,
      el("section", "ws-section", el("h3", "", "Destinations"), grid),
      editable ? el("div", "copy-actions", scope, actions) : "",
    );
  }

  try {
    await load();
    if (alive()) draw();
  } catch (error) {
    if (error?.name === "AbortError" || !alive()) return;
    ctx.notify(error?.message || "Could not load copy.", true);
    host.replaceChildren(
      el("p", "ws-error", error?.message || "Could not load copy."),
    );
  }
}
