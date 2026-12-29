import { keptSpans, cutCues } from "./cut.js";
import { animatedScene } from "./looks.js";
import { reviewChanges } from "./review.js";

const CHANNELS = ["tiktok", "youtube", "x", "instagram"];

// What one approval vouches for. This follows the store's reviewed version and
// keeps the approval flag, so a late click cannot undo someone else's decision.
export function reviewedContent(episode, channel) {
  // The server's receipt says who approved and when. It is not picture or copy.
  const { approval, ...output } = episode.outputs[channel];
  const spans = keptSpans(episode, channel);
  const scenes = animatedScene(output.presentation);
  return {
    spans,
    output,
    cues: cutCues(episode, channel),
    ...((scenes || output.presentation === "words") && output.captions
      ? {
          scenes: episode.cues
            .filter((c) =>
              spans.some((r) => c.start < r.end && c.end > r.start),
            )
            .map((c) =>
              scenes ? { start: c.start, end: c.end, text: c.text } : c,
            ),
        }
      : {}),
  };
}

// Key order can differ between saved revisions of the same destination.
const stable = (value) =>
  JSON.stringify(value, (key, item) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort())
      : item,
  );
const same = (a, b, channel) =>
  stable(reviewedContent(a, channel)) === stable(reviewedContent(b, channel));

// Remember, for this tab, the last version of every destination that the person
// opened, edited or acknowledged. Another writer never moves that marker past a
// change to the destination.
export function reviewMarkers() {
  const projects = new Map();
  return {
    follow(episode, previous, reason) {
      const seen = projects.get(episode.id);
      if (!seen) {
        projects.set(
          episode.id,
          Object.fromEntries(CHANNELS.map((key) => [key, episode])),
        );
        return;
      }
      const own =
        reason !== "external" &&
        reason !== "open" &&
        previous?.id === episode.id;
      for (const key of CHANNELS)
        if (
          same(seen[key], episode, key) ||
          (own && same(seen[key], previous, key))
        )
          seen[key] = episode;
    },
    unseen(episode, channel) {
      const base = projects.get(episode.id)?.[channel];
      return base && !same(base, episode, channel) ? base : null;
    },
    acknowledge(episode, channel) {
      const seen = projects.get(episode.id);
      if (seen) seen[channel] = episode;
    },
  };
}

const labels = {
  cut: "cut",
  title: "title",
  "title frames": "title timing",
  "title position": "title position",
  fit: "framing",
  crop: "crop",
  captions: "captions",
  "sidecar captions": "subtitle text",
  "text layout": "text layout",
  "word timing": "word timing",
  style: "style",
  motion: "title motion",
  range: "independent trim",
  post: "post text",
  approval: "approval",
};

// Name the fields, and quote the short text edits that the picture cannot show.
export function unseenSummary(before, after, channel) {
  const change = reviewChanges(before, after, channel);
  const fields = change.fields.map((field) => labels[field] ?? field);
  if (change.durationChanged) fields.push("duration");
  const texts = [];
  for (const [key, label] of [
    ["title", "Title"],
    ["post", "Post text"],
  ]) {
    const from = before.outputs[channel][key],
      to = after.outputs[channel][key];
    if (from !== to) texts.push({ label, from, to });
  }
  if (before.outputs[channel].approved !== after.outputs[channel].approved)
    texts.push({
      label: "Status",
      from: before.outputs[channel].approved ? "Approved" : "Draft",
      to: after.outputs[channel].approved ? "Approved" : "Draft",
    });
  return { fields: fields.length ? fields : ["picture details"], texts };
}
