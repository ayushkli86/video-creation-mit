import {
  $,
  el,
  api,
  modal,
  close,
  actions,
  button,
  report,
  notify,
  logo,
  networks,
} from "./ui.js";
import {
  duration,
  keptSpans,
  sourceFrame,
  outputFrame,
  bounds,
} from "./cut.js";
import { compareFrames } from "./variant-player.js";
import { reviewChanges, cutTransitions } from "./review.js";
import { decisionHistory, statusLabels, restorable } from "./decisions.js";

export function variants({
  session,
  getChannel,
  player,
  selectChannel,
  openReview,
  canReview,
  onChange,
}) {
  let fingerprint = "",
    ticket = 0;
  const history = decisionHistory($("proposal-section"), (episodeId, entry) =>
    inspect({ episodeId, id: entry.proposalId }, true),
  );
  async function refresh() {
    const ep = session.episode;
    if (!ep) return;
    const turn = ++ticket;
    const [entries, decisions] = await Promise.all([
      api("/" + ep.id + "/proposals"),
      // A history problem must never hide pending work.
      api("/" + ep.id + "/proposals/decisions").catch(() => null),
    ]);
    if (turn !== ticket || session.episode !== ep) return;
    history(ep.id, decisions);
    const key = [ep.id, ep.revision, ...entries.map((p) => p.id)].join(" ");
    if (key === fingerprint) return;
    if (
      fingerprint.startsWith(ep.id + " " + ep.revision + " ") &&
      entries.length > 0
    )
      notify("Variants updated. Open Review to compare.");
    fingerprint = key;
    $("proposal-count").hidden = $("proposal-section").hidden = !entries.length;
    $("proposal-count").textContent = String(entries.length);
    onChange(entries);
    const focused = document.activeElement?.dataset.proposal;
    $("proposal-list").replaceChildren(
      ...entries.map((proposal) => {
        const stale = proposal.revision !== ep.revision;
        const node = button("", () => inspect(proposal), "cue proposal");
        node.dataset.proposal = proposal.id;
        node.append(
          el(
            "span",
            "row",
            logo(el("i"), proposal.channel),
            networks[proposal.channel],
          ),
          el("span", "", proposal.reason),
          el(
            "span",
            "micro",
            "r" +
              proposal.revision +
              " · " +
              (stale ? "Earlier revision" : "Compare variant"),
          ),
        );
        return node;
      }),
    );
    if (focused) {
      const match = Array.from($("proposal-list").children).find(
        (node) => node.dataset.proposal === focused,
      );
      (match ?? $("review-decision")).focus({ preventScroll: true });
    }
  }

  async function inspect(item, past = false) {
    const waiting = el("progress");
    modal("Loading variant", waiting);
    player.pause();
    const root = "/" + item.episodeId + "/proposals/";
    const prefix = root + item.id;
    try {
      const { proposal, base, variant, decision } = await api(
        past ? root + "decisions/" + item.id : prefix,
      );
      if (!waiting.isConnected || !$("dialog").open) return;
      const { channel, revision, reason } = proposal;
      const stale = revision !== session.episode.revision;
      const spans = keptSpans(base, channel),
        other = keptSpans(variant, channel);
      const start = Math.min(spans[0].start, other[0].start),
        last = Math.max(spans.at(-1).end, other.at(-1).end) - 1;
      const end =
        proposal.kind === "adaptation"
          ? last + 1
          : sourceFrame(
              base,
              channel,
              Math.min(proposal.limit, duration(base, channel)) - 1,
            ) + 1;
      const changes = cutTransitions(base, variant, channel);
      const review = reviewChanges(base, variant, channel);
      const cut = review.ranges[0] ?? { start, end };
      let applying = false;
      const apply = button(
        "Use this variant",
        async () => {
          playback.pause();
          applying = true;
          apply.disabled = true;
          const next = await session.accept(item.id);
          applying = false;
          if (next) {
            playback.dispose();
            close();
            selectChannel(channel);
            player.seek(
              outputFrame(next, channel, cut.start) >= 0
                ? cut.start
                : other[0].start,
            );
            openReview();
            notify(
              "Saved as draft r" +
                next.revision +
                ". The other three versions are unchanged.",
            );
          }
        },
        "primary",
        "check",
      );
      apply.disabled = true;
      const discard = button(
        "Dismiss proposal",
        async () => {
          playback.pause();
          try {
            await api(prefix + "/dismiss", { note: why.value });
            playback.dispose();
            close();
            notify("Proposal dismissed. Find it in Decision history.");
            await refresh();
          } catch (error) {
            report(error);
          }
        },
        "danger",
      );
      discard.disabled = !canReview();
      const why = el("input");
      why.maxLength = 300;
      why.disabled = !canReview();
      // The comparison owns Space and the arrows elsewhere in this dialog.
      why.onkeydown = (event) => {
        if (event.key !== "Escape") event.stopPropagation();
      };
      const checkCurrent = button(
        "Compare with current edit",
        async () => {
          playback.pause();
          checkCurrent.disabled = true;
          try {
            const next = await api(prefix + "/refresh", {
              revision: session.episode.revision,
            });
            playback.dispose();
            close();
            await refresh();
            if (session.episode.id === base.id) await inspect(next);
          } catch (error) {
            report(error);
          } finally {
            checkCurrent.disabled = false;
          }
        },
        "primary",
        "refresh-cw",
      );
      checkCurrent.disabled = !canReview();
      const restore = button(
        "Restore proposal",
        async () => {
          playback.pause();
          restore.disabled = true;
          try {
            const next = await api(prefix + "/restore", {
              revision: session.episode.revision,
            });
            playback.dispose();
            close();
            await refresh();
            if (session.episode.id === base.id) await inspect(next);
          } catch (error) {
            restore.disabled = false;
            report(error);
          }
        },
        "primary",
        "rotate-ccw",
      );
      restore.disabled = !canReview();
      const count = review.ranges.reduce((n, r) => n + r.end - r.start, 0);
      let offset = Math.floor(count / 2),
        middle = cut.start;
      for (const r of review.ranges) {
        if (offset < r.end - r.start) {
          middle = r.start + offset;
          break;
        }
        offset -= r.end - r.start;
      }
      const stop = review.ranges.at(-1)?.end ?? cut.end;
      const points = new Set([
        cut.start,
        middle,
        stop - 1,
        Math.min(stop, last),
        last,
      ]);
      if (changes.length) {
        points.add(spans[0].start);
        points.add(other[0].start);
      }
      const playback = compareFrames({
        base,
        variant,
        channel,
        start,
        last,
        ranges: review.ranges,
        first: cut.start,
        points,
        onReady: (ready) =>
          (apply.disabled = applying || stale || !canReview() || !ready),
      });
      const note = decision
        ? "Comparing does not change the episode." +
          (!restorable(decision.status)
            ? ""
            : canReview()
              ? " Restoring returns it to pending proposals at r" +
                revision +
                "."
              : " A reviewer can restore it.")
        : stale
          ? "The episode has advanced to r" +
            session.episode.revision +
            ". You can compare again if this destination, its cut, captions and protections are unchanged. Applying it still requires a new review."
          : "Only " +
            networks[channel] +
            " becomes a draft. " +
            (changes.length
              ? "Video, audio and captions follow its new cut."
              : "Source audio and captions stay unchanged.");
      const ranges = review.ranges
        .map((r) => "[" + r.start + ", " + r.end + ")")
        .join(", ");
      const scope = el(
        "div",
        "variant-scope",
        el(
          "p",
          "variant-scope-line",
          networks[channel] +
            " · Saved r" +
            revision +
            " · " +
            (decision ? statusLabels[decision.status] : "Proposed") +
            (stale ? " · Earlier revision" : ""),
        ),
        el("p", "variant-scope-reason", reason),
        el(
          "p",
          "micro variant-scope-ranges",
          ranges ? "Source frames " + ranges : "No picture change",
        ),
        el("p", "hint", note),
      );
      if (decision?.decisionNote)
        scope.append(el("p", "hint", "Dismissed: " + decision.decisionNote));
      if (stale) scope.classList.add("is-stale");
      const overview = el("div", "compare-header", playback.mode);
      const info = el("div", "variant-review", scope, overview, playback.node);
      if (changes.length) {
        info.insertBefore(
          el(
            "p",
            "hint",
            duration(base, channel) +
              " → " +
              duration(variant, channel) +
              " frames · " +
              changes
                .map(
                  (r) =>
                    "[" +
                    r.start +
                    ", " +
                    r.end +
                    ") " +
                    (r.to === null
                      ? "removed"
                      : r.from === null
                        ? "added"
                        : "moved by " + (r.to - r.from) + " frames"),
                )
                .join(" · "),
          ),
          playback.node,
        );
      }
      if (proposal.kind === "adaptation") {
        const a = base.outputs[channel],
          b = variant.outputs[channel];
        if (a.post !== b.post || a.title !== b.title)
          info.append(
            el(
              "div",
              "ws-grid",
              ...[a, b].map((o) =>
                el(
                  "div",
                  "ws-item",
                  el("strong", "", o.title),
                  el("p", "hint", o.post),
                ),
              ),
            ),
          );
      }
      modal(
        networks[channel] +
          (proposal.kind === "adaptation"
            ? " · Version proposal"
            : " · Title proposal"),
        info,
        ...(decision
          ? []
          : [el("label", "stack", "Reason for dismissing (optional)", why)]),
        decision
          ? actions(
              button("Close", close),
              ...(restorable(decision.status) ? [restore] : []),
            )
          : actions(
              button("Close and keep", close),
              discard,
              ...(stale ? [checkCurrent] : [apply]),
            ),
      );
      playback.load();
    } catch (error) {
      waiting.remove();
      report(error);
    }
  }

  $("variant").onclick = async () => {
    player.pause();
    await session.ready();
    if ($("dialog").open) return;
    const ep = session.episode,
      channel = getChannel(),
      out = ep.outputs[channel];
    const title = el("textarea");
    title.maxLength = 120;
    title.value = out.title;
    title.rows = 2;
    const reason = el("input");
    reason.maxLength = 300;
    reason.placeholder = "What are you trying to improve?";
    const numeric = (value, max, step, label) => {
      const input = el("input");
      input.type = "number";
      input.value = value;
      input.min = 0;
      input.max = max;
      input.step = step;
      input.required = true;
      return el("label", "stack", label, input);
    };
    const x = numeric(Number((out.x * 100).toFixed(1)), 100, 0.1, "X (%)");
    const y = numeric(Number((out.y * 100).toFixed(1)), 100, 0.1, "Y (%)");
    const length = numeric(out.titleFrames, 18000, 1, "Duration (fr)");
    const range = bounds(ep, channel);
    const from = numeric(range.start, ep.source.frames - 1, 1, "First frame");
    const until = numeric(range.end, ep.source.frames, 1, "Out · exclusive");
    const fit = el("select");
    fit.add(new Option("Fill frame", "cover"));
    fit.add(new Option("Fit inside", "contain"));
    fit.value = out.fit;
    const fx = numeric(
      Number((out.focusX * 100).toFixed(2)),
      100,
      0.01,
      "Crop X (%)",
    );
    const fy = numeric(
      Number((out.focusY * 100).toFixed(2)),
      100,
      0.01,
      "Crop Y (%)",
    );
    const post = el("textarea");
    post.maxLength = 5000;
    post.rows = 3;
    post.value = out.post;
    const allow = el("input");
    allow.type = "checkbox";
    const extended = el(
      "details",
      "variant-options",
      el("summary", "", "Cut, framing and post text"),
      el(
        "div",
        "stack",
        el(
          "p",
          "hint",
          "A new trim applies only to this destination. The input uses absolute source frames.",
        ),
        el("div", "fields", from, until),
        el("label", "inline", allow, "Allow a change to the running time"),
        el("div", "fields", el("label", "stack", "Framing", fit), fx, fy),
        el("label", "stack", "Post text", post),
      ),
    );
    const submit = button(
      "Compare variant",
      async () => {
        const inputs = [x, y, length, from, until, fx, fy].map(
          (label) => label.lastElementChild,
        );
        if (!inputs.every((input) => input.reportValidity())) return;
        const [xPercent, yPercent, titleFrames, start, end, focusX, focusY] =
          inputs.map((input) => input.valueAsNumber);
        const changes = {
          title: title.value,
          titleFrames,
          fit: fit.value,
          post: post.value,
        };
        for (const [key, value, control] of [
          ["x", xPercent, x],
          ["y", yPercent, y],
          ["focusX", focusX, fx],
          ["focusY", focusY, fy],
        ]) {
          if (
            Number(
              (out[key] * 100).toFixed(control === x || control === y ? 1 : 2),
            ) !== value
          )
            changes[key] = value / 100;
        }
        if (start !== range.start || end !== range.end)
          changes.range = { start, end };
        for (const key of Object.keys(changes))
          if (out[key] === changes[key]) delete changes[key];
        if (!Object.keys(changes).length)
          return report(
            Error(
              "Change the title, framing, post or trim to compare a variant.",
            ),
          );
        const extra = Object.keys(changes).some((key) =>
          ["range", "fit", "focusX", "focusY", "post"].includes(key),
        );
        submit.disabled = true;
        try {
          const proposal = await api("/" + ep.id + "/proposals", {
            revision: ep.revision,
            channel,
            changes,
            ...(extra
              ? { kind: "adaptation", allowDurationChange: allow.checked }
              : { limit: Math.max(out.titleFrames, titleFrames, 1) }),
            reason:
              reason.value.trim() ||
              (extra
                ? "Alternative " + networks[channel] + " version"
                : "Alternative opening title"),
          });
          if (submit.isConnected && $("dialog").open) {
            openReview();
            await inspect(proposal);
          }
          await refresh();
        } catch (error) {
          submit.disabled = false;
          report(error);
        }
      },
      "primary",
      "columns-2",
    );
    modal(
      "New variant",
      el(
        "p",
        "hint",
        networks[channel] +
          " · Based on r" +
          ep.revision +
          ". The saved version stays intact until you choose a variant.",
      ),
      el("label", "stack", "Opening title", title),
      el("div", "fields", x, y, length),
      extended,
      el("label", "stack", "Note (optional)", reason),
      actions(button("Cancel", close), submit),
    );
    title.focus();
  };
  return { refresh, inspect };
}
