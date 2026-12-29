import {
  el,
  button,
  networks,
  timecode,
  seconds,
  icon,
  api,
} from "../episodes/ui.js";
import { asTimeline, bounds, duration, keptSpans } from "../episodes/cut.js";
import { mountTimeline } from "../episodes/timeline.js";
import { projectLabel } from "./footage.js";

const note = (text) => el("p", "ws-note", text);
const section = (title, ...nodes) =>
  el("section", "ws-section", el("h2", "", title), ...nodes);
function action(label, fn, glyph) {
  return button(label, fn, "surface", glyph);
}

function spanField(label, value, max) {
  const n = el("input");
  Object.assign(n, {
    type: "number",
    min: 0,
    max,
    value,
    step: 1,
    required: true,
  });
  return el("label", "ws-field", label, n);
}

export async function intervals(host, ctx) {
  const channel = ctx.channel;
  const strip = el("div", "range-strip");
  const clock = el("span", "micro");
  let frame = ctx.frame;
  const onSeek = (next) => {
    frame = next;
    clock.textContent = timecode(frame) + " · F " + frame;
  };
  const cueLabel = el("span", "range-cue");
  const timeline = mountTimeline(strip, { onSeek, cueLabel });
  ctx.signal.addEventListener("abort", () => timeline.destroy(), {
    once: true,
  });
  const track = el(
    "section",
    "ws-section range-review",
    el(
      "div",
      "ws-row",
      icon(el("h3", "", "Source timeline"), "list-video"),
      clock,
      el("span", "space"),
      action("Show in Studio", () => ctx.seek(frame), "locate-fixed"),
    ),
    strip,
    cueLabel,
    note(
      "Choose a frame above. Use Set in or Set out to include it in a range. Amber marks protected frames, hatching marks cuts.",
    ),
  );
  const drafts = { lock: null, cut: null };
  const paintDrafts = () => {
    const ranges = [];
    if (drafts.lock) ranges.push({ ...drafts.lock, kind: "lock" });
    if (drafts.cut) ranges.push({ ...drafts.cut, kind: "cut" });
    timeline.setPreview(ranges);
  };
  const draw = () => {
    const ep = ctx.episode;
    const total = ep.source.frames;
    const cut = bounds(ep, channel);
    const locks = ep.protections?.[channel] ?? [];
    const skips = ep.skips ?? [];
    const dest = networks[channel];
    const protectedEdit = (entries) => ({
      type: "protect",
      channel,
      ranges: entries,
    });
    const trimEdit = (entries) => ({ type: "cut", skips: entries });
    function renderList(title, details, entries, operation, editable, command) {
      const shared = operation === trimEdit;
      const piece = section(title, note(details));
      piece.classList.add("range-editor", shared ? "range-cut" : "range-lock");
      const exists = entries.length > 0;
      const save = async (values) => {
        const ordered = values.sort((a, b) => a.start - b.start);
        if (
          ordered.length > 100 ||
          ordered.some(
            ({ start, end }, i) =>
              start >= end ||
              start < 0 ||
              end > total ||
              (i && start < ordered[i - 1].end),
          )
        ) {
          return ctx.notify(
            "Use up to 100 non-overlapping intervals within the source.",
            true,
          );
        }
        const next = await ctx.edit([operation(ordered)]);
        if (next && !ctx.signal.aborted) draw();
      };
      const scope = el(
        "p",
        "range-scope",
        shared
          ? "Shared cut · 4 versions · picture, sound and captions"
          : "Lock · " + dest + " only · this destination",
      );
      icon(scope, shared ? "scissors" : "lock-keyhole");
      piece.append(scope);
      if (editable) {
        const left = spanField("First frame", frame, total - 1);
        const right = spanField(
          "Out · exclusive",
          Math.min(total, frame + 30),
          total,
        );
        const preview = el("p", "range-preview micro");
        preview.id = shared ? "range-cut-preview" : "range-lock-preview";
        const readDraft = () => {
          const a = left.lastChild.valueAsNumber;
          const b = right.lastChild.valueAsNumber;
          if (!Number.isFinite(a) || !Number.isFinite(b) || a >= b) return null;
          return { start: a, end: b };
        };
        const showPreview = () => {
          const draft = readDraft();
          drafts[shared ? "cut" : "lock"] = draft;
          if (!draft) {
            preview.textContent = shared
              ? "Set a valid interval to preview the shared cut."
              : "Set a valid interval to preview the lock on " + dest + ".";
          } else {
            const span =
              "[" +
              draft.start +
              ", " +
              draft.end +
              ") · " +
              seconds(draft.end - draft.start);
            preview.textContent = shared
              ? "Preview: remove " +
                span +
                " from Instagram Reels, TikTok, YouTube Shorts and X. Source stays available."
              : "Preview: lock " +
                span +
                " on " +
                dest +
                ". Other destinations stay unchanged.";
          }
          paintDrafts();
        };
        const add = button(
          command,
          () => {
            const a = left.lastChild,
              b = right.lastChild;
            if (a.reportValidity() && b.reportValidity())
              save([
                ...entries,
                { start: a.valueAsNumber, end: b.valueAsNumber },
              ]);
          },
          shared ? "surface range-cut-apply" : "range-lock-apply",
          shared ? "scissors" : "lock-keyhole",
        );
        add.setAttribute("aria-describedby", preview.id);
        const setPoint = (field, out) => {
          const input = field.lastChild;
          const set = button(
            out ? "Set out" : "Set in",
            () => {
              input.value = frame + (out ? 1 : 0);
              input.focus();
              showPreview();
            },
            "quiet",
            out ? "panel-right-close" : "panel-left-close",
          );
          set.title = out
            ? "End just after the playhead"
            : "Start at the playhead";
          input.oninput = () => {
            if (!input.validity.valid) return;
            onSeek(Math.max(0, input.valueAsNumber - (out ? 1 : 0)));
            timeline.setFrame(frame);
            showPreview();
          };
          return el("div", "range-point", field, set);
        };
        piece.append(
          el(
            "div",
            "ws-row ws-bounds",
            setPoint(left, false),
            setPoint(right, true),
            add,
          ),
          preview,
        );
        showPreview();
      }
      if (!exists)
        piece.append(
          el(
            "p",
            "ws-empty",
            shared
              ? "No source frames removed."
              : "No protected intervals on this destination.",
          ),
        );
      entries.forEach(({ start, end }, index) => {
        const row = el(
          "div",
          "ws-row ws-interval",
          action(timecode(start), () => ctx.seek(start), "locate-fixed"),
          el(
            "span",
            "micro",
            "[" + start + ", " + end + ") · " + seconds(end - start),
          ),
          el("span", "range-restore-scope", shared ? "4 versions" : dest),
          el("span", "space"),
        );
        if (editable)
          row.append(
            button(
              shared ? "Restore audio & picture" : "Unlock",
              () => save(entries.filter((_, i) => i !== index)),
              shared ? "surface range-restore" : "quiet range-unlock",
              shared ? "undo-2" : "lock-open",
            ),
          );
        piece.append(row);
      });
      return piece;
    }
    const spans = keptSpans(ep, channel);
    drafts.lock = null;
    drafts.cut = null;
    host.replaceChildren(
      el(
        "div",
        "ws-row",
        el("span", "ws-chip", dest),
        el(
          "span",
          "micro",
          "r" +
            ep.revision +
            " · " +
            total +
            " source frames · " +
            seconds(duration(ep, channel)) +
            " retained",
        ),
      ),
      track,
      renderList(
        "Protected intervals",
        "Lock source frames for this destination. Changes to the picture and its timing are blocked for people and agents until a reviewer unlocks them.",
        locks,
        protectedEdit,
        ctx.role !== "editor",
        "Protect",
      ),
      renderList(
        "Remove a section",
        "Each shared cut removes picture, sound and the corresponding subtitle time from all four versions. The source remains available.",
        skips,
        trimEdit,
        ctx.role !== "reviewer",
        "Remove section",
      ),
      section(
        "Retained footage",
        note(
          (ep.outputs[channel].range ? "Independent" : "Shared") +
            " trim [" +
            cut.start +
            ", " +
            cut.end +
            ")",
        ),
        el(
          "div",
          "ws-row",
          ...spans.map((s) =>
            action(
              "[" + s.start + ", " + s.end + ")",
              () => ctx.seek(s.start),
              "play",
            ),
          ),
        ),
      ),
    );
    timeline.update(asTimeline(ep, channel), channel, frame);
    paintDrafts();
    onSeek(frame);
  };
  draw();
}

export async function activity(host, ctx) {
  const { records } = await ctx.request();
  const content = section(
    "Workspace changes",
    projectLabel(ctx.episode),
    el(
      "div",
      "ws-row activity-navigation",
      note("Latest workspace changes for this episode, up to 100 entries."),
      action("Review saved edits", ctx.reviewSaved, "git-compare-arrows"),
    ),
  );
  if (!records.length)
    content.append(
      el(
        "p",
        "ws-empty",
        "No workspace changes yet. Open Review to compare saved video revisions.",
      ),
    );
  for (const entry of records)
    content.append(
      el(
        "div",
        "ws-row ws-interval",
        el("b", "", entry.section),
        el("span", "micro", "v" + entry.version),
        el("span", "space"),
        el("time", "ws-note", new Date(entry.created).toLocaleString()),
      ),
    );
  host.replaceChildren(content);
}

export async function portable(host, ctx) {
  const ep = ctx.episode;
  const source = section("Original recording", note(ep.source.name));
  const download = icon(
    el("a", "primary link-button", "Download editable project"),
    "download",
  );
  const path = "/api/project/" + ep.id + "?revision=" + ep.revision;
  const contents = el("div", "ws-stack", note("Checking project contents…"));
  download.download = "";
  const file = el("input");
  file.type = "file";
  file.accept = ".zip,application/zip";
  file.hidden = true;
  const open = action("Import project", () => file.click(), "folder-open");
  const progress = el("progress");
  progress.hidden = true;
  file.onchange = async () => {
    const selected = file.files[0];
    file.value = "";
    if (!selected) return;
    if (!selected.size || selected.size > 3200 * 1024 ** 2)
      return ctx.notify("Choose a project ZIP up to 3,200 MiB.", true);
    open.disabled = true;
    progress.hidden = false;
    try {
      const data = await fetch("/api/project", {
        method: "POST",
        headers: { "x-studio": "1" },
        body: selected,
      });
      const result = await data.json();
      if (!data.ok)
        throw Error(result.error || "Project could not be restored.");
      ctx.imported(result);
    } catch (error) {
      ctx.notify(error.message, true);
    } finally {
      open.disabled = false;
      progress.hidden = true;
    }
  };
  host.replaceChildren(
    section(
      "Save a portable copy",
      projectLabel(ep),
      note(
        "Includes the original, preview, revision history, approvals, pending variants, render fonts with licenses and SRT files for captioned cuts.",
      ),
      contents,
      el(
        "p",
        "ws-warning",
        "Anyone with the archive can view your media and text. Account credentials, publication permissions and API keys stay out of it.",
      ),
      el("div", "ws-actions", download),
    ),
    section(
      "Open a copy",
      note(
        "Import a trusted project into a separate episode. Review rights again before preparing delivery. The current episode stays unchanged.",
      ),
      file,
      progress,
      el("div", "ws-actions", open),
    ),
    source,
  );
  try {
    const [status, response] = await Promise.all([
      api("/" + ep.id + "/media", undefined, ctx.signal),
      fetch(path + "&inspect=1", { signal: ctx.signal }),
    ]);
    const result = await response.json();
    if (!response.ok)
      throw Error(result.error || "Could not inspect this project.");
    if (ctx.signal.aborted) return;
    const sections = {
      brand: "episode brand",
      ideas: "notebook",
      rights: "rights evidence",
      copy: "social copy",
      notes: "review notes",
    };
    const names = (keys) => keys.map((k) => sections[k]).join(", ");
    contents.replaceChildren(
      note(
        result.revisions +
          " revision" +
          (result.revisions === 1 ? "" : "s") +
          " · " +
          result.proposals +
          " pending variant" +
          (result.proposals === 1 ? "" : "s") +
          (result.included.length ? " · " + names(result.included) : ""),
      ),
      note(
        "Workspace defaults, accounts, calendar entries, results and job logs stay on this installation.",
      ),
    );
    if (result.omitted.length)
      contents.append(
        el(
          "p",
          "ws-warning",
          "These records cannot be transferred safely and will be omitted — " +
            names(result.omitted) +
            ".",
        ),
      );
    download.href = path;
    if (status.original && status.proxy && status.poster) {
      source.append(note("Original, preview and thumbnail are present."));
      return;
    }
    download.removeAttribute("href");
    source.parentElement.prepend(source);
    const input = el("input");
    input.type = "file";
    input.accept = ".mov,.mp4";
    input.hidden = true;
    const meter = el("progress");
    meter.hidden = true;
    const repair = action(
      status.original ? "Rebuild missing files" : "Relink original",
      () => (status.original ? recover() : input.click()),
      "refresh-cw",
    );
    input.onchange = () => {
      const f = input.files[0];
      input.value = "";
      if (f) recover(f);
    };
    async function recover(file) {
      if (file && (!file.size || file.size > 1024 ** 3))
        return ctx.notify("Choose the original file, up to 1 GiB.", true);
      repair.disabled = true;
      meter.hidden = false;
      try {
        const result = file
          ? await api("/" + ep.id + "/relink?revision=" + ep.revision, file)
          : await api("/" + ep.id + "/recover", { revision: ep.revision });
        if (!ctx.signal.aborted) {
          ctx.mediaRestored();
          ctx.notify(
            "Recovered " +
              result.restored.join(", ") +
              ". Revisions are unchanged.",
          );
          await portable(host, ctx);
        }
      } catch (error) {
        ctx.notify(error.message, true);
      } finally {
        repair.disabled = false;
        meter.hidden = true;
      }
    }
    source.append(
      el(
        "p",
        "ws-warning",
        status.original
          ? "Preview files are missing. Rebuild them from the saved original."
          : "The original recording is missing. Choose the exact file first imported. Its fingerprint must match before it is saved.",
      ),
      input,
      meter,
      el("div", "ws-row", repair),
    );
  } catch (error) {
    if (!ctx.signal.aborted) source.append(el("p", "ws-error", error.message));
  }
}

export async function settings(host, ctx) {
  const ep = ctx.episode;
  const local = ctx.mode === "local";
  const values = el("dl", "ws-pair");
  for (const [key, text] of [
    ["Storage", local ? "This computer" : "Private server"],
    ["Role", ctx.role],
    ["Publication", "Local rehearsal and manual handoff"],
    [
      "Transcription",
      ctx.hasSpeech() ? "Whisper · available" : "Import SRT or VTT",
    ],
    ["Recording", ep.source.name],
    ["Editing size", ep.source.width + " × " + ep.source.height],
    ["Editing duration", seconds(ep.source.frames) + " · 30 fps"],
    ["Current destination", networks[ctx.channel]],
    ["Episode ID", ep.id],
  ])
    values.append(el("dt", "", key), el("dd", "", text));
  const links = el(
    "div",
    "ws-row",
    action("Agent setup", () => ctx.open("ai"), "plug"),
    action("Activity", () => ctx.open("activity"), "history"),
  );
  if (ctx.role === "owner")
    links.append(
      action("Transfer project", () => ctx.open("portable"), "archive"),
      action("Cost model", () => ctx.open("costs"), "calculator"),
    );
  const details = section("Original recording", el("progress"));
  host.replaceChildren(
    section("Project and storage", projectLabel(ep), values, links),
    details,
    section(
      "Review preferences",
      note("These settings are stored in this browser."),
      ...[
        ["guides", "Show safe area guides"],
        ["pins", "Show unresolved note markers"],
        ["ambient", "Reflect the source colors around the viewer"],
      ].map(([key, label]) => {
        const toggle = el("input");
        toggle.type = "checkbox";
        toggle.checked = ctx.preference(key);
        toggle.onchange = () => ctx.preference(key, toggle.checked);
        return el("label", "inline review-setting", label, toggle);
      }),
    ),
    section(
      "Privacy",
      note(
        local
          ? "Video Creation stores media and edits locally. MCP agents can share selected context with their provider. Check the prompt and the agent's permissions before you send it."
          : "This installation stores the original and the working copy on its server. Optional provider requests have separate consent and spending limits.",
      ),
      note(
        "Exports and calendar rehearsals do not post anything to a social account.",
      ),
    ),
  );
  try {
    const original = await api(
      "/" + ep.id + "/recording",
      undefined,
      ctx.signal,
    );
    if (ctx.signal.aborted) return;
    const metadata = el("dl", "ws-pair");
    if (original.missing)
      details.replaceChildren(
        el("h3", "", "Original recording"),
        el(
          "p",
          "ws-warning",
          "Missing source. An owner can relink it in Project transfer.",
        ),
      );
    else {
      const {
        displayWidth,
        displayHeight,
        orientation,
        rotation,
        audio,
        duration,
        averageFps,
        codec,
        bytes,
      } = original;
      for (const [label, value] of [
        [
          "Original size",
          displayWidth +
            " × " +
            displayHeight +
            " · " +
            orientation +
            (rotation ? " · rotated " + rotation + "°" : ""),
        ],
        [
          "Video",
          [
            (codec || "Unknown").toUpperCase(),
            averageFps ? averageFps + " fps average" : "",
            duration ? duration + " s" : "",
          ]
            .filter(Boolean)
            .join(" · "),
        ],
        [
          "Audio",
          audio
            ? [
                audio.codec?.toUpperCase(),
                audio.channels ? audio.channels + " ch" : null,
                audio.sampleRate ? audio.sampleRate + " Hz" : null,
              ]
                .filter(Boolean)
                .join(" · ")
            : "No audio stream",
        ],
        ["File size", (bytes / 1048576).toFixed(2) + " MiB"],
      ])
        metadata.append(el("dt", "", label), el("dd", "", value));
      details.replaceChildren(el("h3", "", "Original recording"), metadata);
    }
  } catch (error) {
    if (!ctx.signal.aborted)
      details.replaceChildren(
        el("p", "ws-warning", "Original recording information is unavailable."),
      );
  }
}
