import { button, el, networks, timecode } from "../episodes/ui.js";

import { drawPeaks } from "../episodes/timeline.js";
import { thumbnail } from "./footage.js";

const CONTEXT = 15;

function canEdit(role) {
  return role === "owner" || role === "editor";
}

function field(label, control) {
  return el("label", "ws-field", label, control);
}

function textInput(value = "") {
  const node = el("input");
  node.type = "text";
  node.value = value;
  node.maxLength = 80;
  return node;
}

function seekContext(ctx, frame) {
  const last = Math.max(0, ctx.episode.source.frames - 1);
  ctx.seek(Math.max(0, Math.min(frame, last) - CONTEXT));
}

function rangeLabel(range) {
  return timecode(range.start) + " – " + timecode(range.end);
}

function spanLabel(range) {
  const length = range.end - range.start;
  return (
    rangeLabel(range) +
    " · [" +
    range.start +
    ", " +
    range.end +
    ") · " +
    length +
    (length === 1 ? " frame" : " frames")
  );
}

export async function mount(host, ctx) {
  const alive = () => !ctx.signal?.aborted;
  let data = null;
  let preview = null;
  let selected = new Set();
  let reviewedLocal = false;
  let waveObserver;
  ctx.signal?.addEventListener("abort", () => waveObserver?.disconnect(), {
    once: true,
  });

  async function load() {
    data = await ctx.request("read", {});
    selected = new Set(
      data.reviewed.map((range) => range.start + ":" + range.end),
    );
    reviewedLocal = data.reviewed.length > 0;
  }

  function fail(error, fallback) {
    if (error?.name === "AbortError" || !alive()) return;
    ctx.notify(error?.message || fallback, true);
  }

  async function run(action, payload) {
    try {
      const next = await ctx.request(action, payload);
      if (action === "preview") preview = next;
      else if (action === "restore") return next;
      else data = next;
      if (action === "review" && next) reviewedLocal = true;
      if (alive()) draw();
      return next;
    } catch (error) {
      fail(error, "Speech request failed.");
    }
  }

  async function apply(operations, ok) {
    try {
      const saved = await ctx.edit(operations);
      if (!saved) return;
      preview = null;
      reviewedLocal = false;
      await load();
      if (alive()) {
        draw();
        ctx.notify(ok);
      }
    } catch (error) {
      fail(error, "Could not apply the edit.");
    }
  }

  function silenceKey(range) {
    return range.start + ":" + range.end;
  }

  function chosenSilences() {
    return data.silences.filter((range) => selected.has(silenceKey(range)));
  }

  function seekAt(frame) {
    seekContext(ctx, frame);
    const head = host.querySelector?.(".speech-playhead");
    if (!head) return;
    const frames = ctx.episode.source.frames;
    const at = Math.max(0, Math.min(frame, Math.max(0, frames - 1)) - CONTEXT);
    head.style.left = (100 * Math.max(0, at)) / frames + "%";
  }

  function sourceRuler() {
    const frames = Math.max(1, ctx.episode.source.frames);
    const pct = (frame) => (100 * frame) / frames + "%";
    const track = el("div", "speech-ruler");
    track.setAttribute(
      "aria-label",
      "Source ruler, frames 0 to " + ctx.episode.source.frames,
    );
    const lane = el("div", "speech-ruler-lane");
    const cut = el("i", "speech-ruler-cut");
    cut.style.left = pct(data.cut.start);
    cut.style.width = pct(data.cut.end - data.cut.start);
    lane.append(cut);
    const audio = el("canvas", "speech-wave");
    audio.setAttribute("aria-hidden", "true");
    lane.append(audio);
    const peaks = ctx.episode.source.peaks ?? [];
    waveObserver?.disconnect();
    if (typeof ResizeObserver !== "undefined") {
      waveObserver = new ResizeObserver(() => {
        if (!alive() || !audio.isConnected) return;
        drawPeaks(audio, peaks, getComputedStyle(audio).color, (fraction) => {
          const frame = frames * fraction;
          return (
            frame >= data.cut.start &&
            frame < data.cut.end &&
            !data.skips.some((r) => frame >= r.start && frame < r.end)
          );
        });
      });
      waveObserver.observe(audio);
    }
    for (const range of data.skips) {
      const skip = el("i", "speech-ruler-skip");
      skip.style.left = pct(range.start);
      skip.style.width = pct(range.end - range.start);
      skip.title = "Skipped " + spanLabel(range);
      lane.append(skip);
    }
    for (const range of data.silences) {
      const on = selected.has(silenceKey(range));
      const bar = button(
        "",
        () => {
          if (!canEdit(ctx.role)) {
            seekAt(range.start);
            return;
          }
          if (on) selected.delete(silenceKey(range));
          else selected.add(silenceKey(range));
          reviewedLocal = false;
          draw();
        },
        "speech-ruler-silence",
      );
      bar.style.left = pct(range.start);
      bar.style.width = pct(Math.max(range.end - range.start, 1));
      bar.setAttribute("aria-pressed", String(on));
      bar.setAttribute(
        "aria-label",
        (on ? "Selected silence " : "Silence ") + spanLabel(range),
      );
      lane.append(bar);
    }
    const play = el("i", "speech-playhead");
    play.style.left = pct(Math.min(ctx.frame, frames - 1));
    lane.append(play);
    const ticks = el("div", "speech-ruler-ticks");
    ticks.append(
      el("span", "", "f0"),
      el("span", "", "cut [" + data.cut.start + ", " + data.cut.end + ")"),
      el("span", "", "f" + ctx.episode.source.frames),
    );
    const legend = el(
      "p",
      "speech-ruler-legend",
      "Blue marks the current frame. Amber marks pauses and violet marks removed audio.",
    );
    track.append(lane, ticks, legend);
    return track;
  }

  function draw() {
    if (!alive() || !data) return;
    const editable = canEdit(ctx.role);
    const notes = data.insufficient.map((text) => el("p", "ws-warning", text));
    const chosen = chosenSilences();
    const chosenFrames = chosen.reduce(
      (sum, range) => sum + (range.end - range.start),
      0,
    );
    const evidence = el(
      "p",
      "ws-note",
      [
        data.evidence.cues ? "Timed captions" : "No captions",
        data.evidence.audio ? "audio" : "no audio",
        data.evidence.peaks ? "waveform peaks" : "no peaks",
        "cut " + rangeLabel(data.cut),
      ].join(" · "),
    );

    const startRows = data.starts.length
      ? data.starts.map((item) =>
          el(
            "div",
            "opening-line",
            thumbnail(ctx.episode, item.start),
            el(
              "div",
              "opening-copy",
              el("b", "micro", "f" + item.start + " · " + timecode(item.start)),
              el("p", "", item.line),
              el("p", "ws-note", item.reason),
            ),
            button("Seek", () => seekAt(item.start), "quiet", "locate-fixed"),
          ),
        )
      : [el("p", "ws-empty", "No captioned starts to propose.")];
    const applyStarts =
      editable && data.startsReady
        ? button(
            "Apply these starts",
            () =>
              apply(
                [
                  {
                    type: "cut",
                    starts: data.starts.map((item) => item.start),
                  },
                ],
                "Starts updated from the source lines.",
              ),
            "primary",
          )
        : "";

    const silenceRows = data.silences.length
      ? data.silences.map((range) => {
          const check = el("input");
          check.type = "checkbox";
          check.checked = selected.has(silenceKey(range));
          check.disabled = !editable;
          check.onchange = () => {
            if (check.checked) selected.add(silenceKey(range));
            else selected.delete(silenceKey(range));
            reviewedLocal = false;
            draw();
          };
          const on = selected.has(silenceKey(range));
          const row = el(
            "div",
            "ws-item speech-silence" + (on ? " is-selected" : ""),
            thumbnail(ctx.episode, range.start),
            el(
              "div",
              "speech-silence-copy",
              el("label", "ws-row", check, spanLabel(range)),
              el(
                "p",
                "ws-note",
                "Quiet waveform with no caption, peak " + range.peakMax,
              ),
            ),
            el(
              "div",
              "ws-actions",
              button("Seek", () => seekAt(range.start), "quiet"),
            ),
          );
          if (on) row.setAttribute("aria-current", "true");
          return row;
        })
      : [
          el(
            "p",
            "ws-empty",
            data.insufficient.length
              ? "No confirmed silences."
              : "No likely silences in the active cut.",
          ),
        ];

    const reviewActions = el("div", "ws-actions");
    if (editable && data.silences.length) {
      reviewActions.append(
        button(
          "Review selected silences",
          () =>
            run("review", {
              version: data.version,
              revision: data.revision,
              silences: chosenSilences().map(({ start, end }) => ({
                start,
                end,
              })),
              confirm: true,
            }),
          "surface",
        ),
      );
    }
    if (editable && data.canRemove && reviewedLocal) {
      reviewActions.append(
        button(
          "Remove reviewed silences",
          () =>
            apply(
              [{ type: "cut", skips: data.skipPlan }],
              "Reviewed silences skipped. Captions were left unchanged.",
            ),
          "danger",
        ),
      );
    }

    const skipRows = data.skips.length
      ? data.skips.map((range) =>
          el(
            "div",
            "ws-item speech-skip",
            thumbnail(ctx.episode, range.start),
            el(
              "div",
              "speech-silence-copy",
              el("b", "", spanLabel(range)),
              el("p", "ws-note", "Skipped source range"),
            ),
            el(
              "div",
              "ws-actions",
              button("Seek", () => seekAt(range.start), "quiet"),
              editable
                ? button(
                    "Restore",
                    async () => {
                      const plan = await run("restore", {
                        start: range.start,
                        end: range.end,
                      });
                      if (!plan) return;
                      await apply(
                        [{ type: "cut", skips: plan.skips }],
                        "Skipped range restored.",
                      );
                    },
                    "surface",
                  )
                : "",
            ),
          ),
        )
      : [el("p", "ws-empty", "No skipped ranges.")];

    const repeatRows = data.repeats.length
      ? data.repeats.map((item) =>
          el(
            "div",
            "ws-item",
            el("b", "", item.phrase),
            el("p", "ws-note", item.count + " exact matches"),
            ...item.occurrences.map((hit) =>
              el(
                "div",
                "ws-row",
                el("span", "ws-note", spanLabel(hit)),
                button("Seek", () => seekAt(hit.start), "quiet"),
              ),
            ),
          ),
        )
      : [el("p", "ws-empty", "No exact repeated phrases.")];

    const find = textInput(preview?.find || "");
    const replace = textInput(preview?.replace || "");
    const nameForm = el(
      "div",
      "ws-stack",
      field("Name to find", find),
      field("Replace with", replace),
      el(
        "div",
        "ws-actions",
        button(
          "Preview replacement",
          () => run("preview", { find: find.value, replace: replace.value }),
          "surface",
        ),
      ),
    );

    const previewBlock = preview
      ? el(
          "div",
          "ws-stack speech-preview",
          el(
            "p",
            "speech-consequence",
            preview.changes.length
              ? "Preview only. Apply caption corrections writes the after lines. Audio is not cut."
              : "No caption lines match that name.",
          ),
          ...(preview.changes.length
            ? preview.changes.map((change) =>
                el(
                  "div",
                  "ws-item speech-diff",
                  el("p", "ws-note", spanLabel(change)),
                  el("p", "speech-before", change.before),
                  el("p", "speech-after", change.after),
                  button("Seek", () => seekAt(change.start), "quiet"),
                ),
              )
            : [
                el(
                  "p",
                  "ws-empty",
                  "That name does not appear in the captions.",
                ),
              ]),
          preview.posts.length
            ? el(
                "div",
                "ws-stack",
                el("h3", "", "Related post corrections"),
                ...preview.posts.map((item) =>
                  el(
                    "div",
                    "ws-item",
                    el(
                      "b",
                      "",
                      (networks[item.channel] || item.channel) +
                        " · " +
                        item.field,
                    ),
                    el("p", "speech-before", item.before),
                    el("p", "speech-after", item.after),
                    editable
                      ? button(
                          "Apply this text",
                          () =>
                            apply(
                              [
                                {
                                  type: "edit",
                                  channel: item.channel,
                                  changes: { [item.field]: item.after },
                                },
                              ],
                              "Destination text updated.",
                            ),
                          "surface",
                        )
                      : "",
                  ),
                ),
              )
            : el(
                "p",
                "ws-note",
                "No destination titles or posts use that name.",
              ),
          editable && preview.changes.length
            ? el(
                "div",
                "ws-actions",
                button(
                  "Apply caption corrections",
                  () =>
                    apply(
                      [{ type: "captions", cues: preview.cues }],
                      "Captions updated. Audio was not cut.",
                    ),
                  "primary",
                ),
              )
            : "",
        )
      : "";

    const silenceState = reviewedLocal
      ? data.canRemove
        ? "Reviewed. Remove skips the reviewed ranges on the shared cut. Spoken lines and captions stay."
        : "Reviewed. Nothing is ready to remove."
      : chosen.length
        ? chosen.length +
          (chosen.length === 1
            ? " silence selected · "
            : " silences selected · ") +
          chosenFrames +
          (chosenFrames === 1 ? " frame. " : " frames. ") +
          "Review records this set. Removal stays locked until review."
        : "Select silences on the ruler or with the checkboxes. Review comes before any removal.";

    host.replaceChildren(
      el(
        "section",
        "ws-section speech-head",
        el("h2", "", "Speech"),
        el(
          "div",
          "ws-row",
          el("span", "ws-chip", networks[ctx.channel] || ctx.channel),
          el("span", "ws-chip", "r" + data.revision),
          el(
            "span",
            "speech-clock",
            "Studio f" + ctx.frame + " · " + timecode(ctx.frame),
          ),
        ),
        evidence,
        sourceRuler(),
        ...notes,
        el(
          "dl",
          "speech-help",
          el("dt", "", "Seek"),
          el(
            "dd",
            "",
            "Jumps 15 frames before the line so the opening is visible.",
          ),
          el("dt", "", "Silence"),
          el(
            "dd",
            "",
            "Click a bar or checkbox to select. Review before Remove.",
          ),
          el("dt", "", "Captions"),
          el(
            "dd",
            "",
            "Preview a name change before applying. Audio stays intact.",
          ),
        ),
      ),
      el(
        "section",
        "ws-section speech-starts",
        el("h3", "", "Starts"),
        el(
          "p",
          "ws-note",
          "Each line is a candidate opening on the source clock. Apply these starts writes those three source frames.",
        ),
        el("div", "opening-list", ...startRows),
        el(
          "p",
          "speech-consequence",
          editable && data.startsReady
            ? "Apply these starts updates the shared opening frames. Destination crops stay as saved."
            : "Starts stay unchanged until three captioned lines are ready.",
        ),
        el("div", "ws-actions", applyStarts),
      ),
      el(
        "section",
        "ws-section speech-silences",
        el("h3", "", "Silences"),
        el(
          "p",
          "ws-note",
          "Removal waits for an explicit review. Spoken lines, including negations, stay in the cut.",
        ),
        el("p", "speech-selection", silenceState),
        ...silenceRows,
        reviewActions,
      ),
      el(
        "section",
        "ws-section speech-skips",
        el("h3", "", "Skipped ranges"),
        el(
          "p",
          "ws-note",
          "Restore puts a skipped source range back into the cut.",
        ),
        ...skipRows,
      ),
      el(
        "section",
        "ws-section speech-repeats",
        el("h3", "", "Repeated phrases"),
        ...repeatRows,
      ),
      el(
        "section",
        "ws-section speech-names",
        el("h3", "", "Correct a name"),
        el("p", "ws-note", "Caption spelling is separate from cutting audio."),
        nameForm,
        previewBlock,
      ),
    );
  }

  try {
    await load();
    if (alive()) draw();
  } catch (error) {
    fail(error, "Could not load speech.");
    if (alive())
      host.replaceChildren(
        el("p", "ws-error", error?.message || "Could not load speech."),
      );
  }
}
