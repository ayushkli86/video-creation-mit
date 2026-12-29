import { cropDifferences } from "./crops.js";
import { animatedScene } from "./looks.js";
import { activeWord } from "./words.js";
import { sampleTitle } from "./motion.js";
import { keptSpans, sourceRanges, cutCues, duration } from "./cut.js";
const CHANNELS = new Set(["tiktok", "youtube", "x", "instagram"]);

// Show the human which approvals a shared trim or caption edit would reopen.
// The store is authoritative and repeats the check against the saved revision.
export function affectedApprovals(episode, operations) {
  const protectedKeys = [...CHANNELS].filter(
    (key) => episode.outputs[key].approved,
  );
  if (!protectedKeys.length) return [];
  const candidate = { ...episode, outputs: { ...episode.outputs } };
  for (const { type, ...op } of operations) {
    if (type === "edit")
      candidate.outputs[op.channel] = {
        ...candidate.outputs[op.channel],
        ...op.changes,
      };
    if (type === "cut") Object.assign(candidate, op);
    if (type === "captions") candidate.cues = op.cues;
  }
  return protectedKeys.filter(
    (key) => reviewChanges(episode, candidate, key).fields.length > 0,
  );
}

export function reviewChanges(before, after, channel) {
  if (
    !CHANNELS.has(channel) ||
    !before?.outputs?.[channel] ||
    !after?.outputs?.[channel]
  )
    throw Error("Unknown channel");

  const beforeOut = before.outputs[channel];
  const afterOut = after.outputs[channel];
  const beforeSpans = keptSpans(before, channel);
  const afterSpans = keptSpans(after, channel);
  const cutChanged = JSON.stringify(beforeSpans) !== JSON.stringify(afterSpans);
  const durationChanged =
    duration(before, channel) !== duration(after, channel);
  const styleChanged =
    JSON.stringify(beforeOut.style) !== JSON.stringify(afterOut.style);
  const presentationChanged =
    (beforeOut.presentation ?? "captions") !==
    (afterOut.presentation ?? "captions");
  const keysChanged =
    JSON.stringify(beforeOut.keys ?? []) !==
    JSON.stringify(afterOut.keys ?? []);
  const audioChanged =
    cutChanged && !!(after.source?.hasAudio || before.source?.hasAudio);

  const cropsChanged =
    JSON.stringify(beforeOut.shotCrops ?? []) !==
      JSON.stringify(afterOut.shotCrops ?? []) ||
    beforeOut.focusX !== afterOut.focusX ||
    beforeOut.focusY !== afterOut.focusY;
  const fields = [];
  if (cutChanged) fields.push("cut");
  if (beforeOut.title !== afterOut.title) fields.push("title");
  if (beforeOut.titleFrames !== afterOut.titleFrames)
    fields.push("title frames");
  if (beforeOut.x !== afterOut.x || beforeOut.y !== afterOut.y)
    fields.push("title position");
  if (beforeOut.fit !== afterOut.fit) fields.push("fit");
  if (cropsChanged) fields.push("crop");
  if (beforeOut.captions !== afterOut.captions) fields.push("captions");
  if (
    JSON.stringify(cutCues(before, channel)) !==
    JSON.stringify(cutCues(after, channel))
  )
    fields.push("sidecar captions");
  if (presentationChanged) fields.push("text layout");
  if (
    beforeOut.presentation === "words" &&
    afterOut.presentation === "words" &&
    beforeOut.captions &&
    afterOut.captions
  ) {
    const timed = (ep) =>
      ep.cues
        .filter(
          (c) =>
            c.words &&
            beforeSpans.some((r) => r.start < c.end && r.end > c.start),
        )
        .map((c) => c.words);
    if (JSON.stringify(timed(before)) !== JSON.stringify(timed(after)))
      fields.push("word timing");
  }
  if (styleChanged) fields.push("style");
  if (keysChanged) fields.push("motion");
  if (
    !cutChanged &&
    JSON.stringify(beforeOut.range ?? null) !==
      JSON.stringify(afterOut.range ?? null)
  )
    fields.push("range");
  if (beforeOut.post !== afterOut.post) fields.push("post");
  if (beforeOut.approved !== afterOut.approved) fields.push("approval");

  const ranges = [];
  if (cutChanged) {
    ranges.push(...beforeSpans, ...afterSpans);
  } else {
    if (beforeOut.fit !== afterOut.fit) ranges.push(...beforeSpans);
    else {
      if (cropsChanged)
        ranges.push(...cropDifferences(beforeOut, afterOut, beforeSpans));
      addTitleRanges(ranges, before, after, channel, styleChanged, keysChanged);
      for (const { start, end } of beforeSpans) {
        if (
          (styleChanged || presentationChanged) &&
          (beforeOut.captions || afterOut.captions)
        ) {
          for (const cue of [...before.cues, ...after.cues])
            if (cue.end > start && cue.start < end)
              ranges.push({
                start: Math.max(cue.start, start),
                end: Math.min(cue.end, end),
              });
        } else addCaptionRanges(ranges, before, after, channel, start, end);
      }
    }
  }

  return {
    ranges: merge(ranges),
    fields,
    audioChanged,
    durationChanged,
  };
}

function addTitleRanges(
  ranges,
  before,
  after,
  channel,
  visualChange,
  keysChanged,
) {
  const a = before.outputs[channel],
    b = after.outputs[channel];
  const aStop = a.title?.trim() ? a.titleFrames : 0,
    bStop = b.title?.trim() ? b.titleFrames : 0;
  if (keysChanged && !visualChange && a.title === b.title) {
    const limit = Math.min(duration(before, channel), Math.max(aStop, bStop));
    let first = -1;
    for (let i = 0; i <= limit; i++) {
      const left = sampleTitle(a, i),
        right = sampleTitle(b, i);
      const changed =
        i < limit &&
        (i >= Math.min(aStop, bStop) ||
          ["x", "y", "scale", "opacity"].some(
            (k) => Math.abs(left[k] - right[k]) > 1e-8,
          ));
      if (changed && first < 0) first = i;
      if (!changed && first >= 0) {
        ranges.push(...sourceRanges(before, channel, first, i));
        first = -1;
      }
    }
    return;
  }
  const full =
    visualChange || a.title !== b.title || a.x !== b.x || a.y !== b.y;
  const from = full ? 0 : Math.min(aStop, bStop),
    to = Math.max(aStop, bStop);
  if (to > from) ranges.push(...sourceRanges(before, channel, from, to));
}

function addCaptionRanges(ranges, before, after, channel, start, end) {
  // Timed text only changes on a cue boundary. Walk each sorted transcript
  // once, including gaps and cues that cross either end of the source trim.
  const left = before.outputs[channel].captions ? (before.cues ?? []) : [];
  const right = after.outputs[channel].captions ? (after.cues ?? []) : [];
  if (left === right) return;
  let i = 0,
    j = 0;
  for (let frame = start; frame < end;) {
    while (i < left.length && left[i].end <= frame) i++;
    while (j < right.length && right[j].end <= frame) j++;
    const a = left[i],
      b = right[j];
    const showA = a && a.start <= frame,
      showB = b && b.start <= frame;
    const next = Math.min(
      end,
      showA ? a.end : (a?.start ?? end),
      showB ? b.end : (b?.start ?? end),
    );
    const motionChanged =
      animatedScene(before.outputs[channel].presentation) &&
      showA &&
      showB &&
      (a.start !== b.start || a.end !== b.end);
    if (motionChanged || (showA ? a.text : "") !== (showB ? b.text : ""))
      ranges.push({ start: frame, end: next });
    else if (
      showA &&
      showB &&
      before.outputs[channel].presentation === "words" &&
      JSON.stringify(a.words) !== JSON.stringify(b.words)
    ) {
      for (let f = frame; f < next; f++)
        if (activeWord(a, f) !== activeWord(b, f))
          ranges.push({ start: f, end: f + 1 });
    }
    frame = next;
  }
}

function merge(ranges) {
  const sorted = ranges
    .filter((range) => range.end > range.start)
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const out = [];
  for (const range of sorted) {
    const last = out.at(-1);
    if (last && range.start <= last.end)
      last.end = Math.max(last.end, range.end);
    else out.push({ start: range.start, end: range.end });
  }
  return out;
}
// Align by source boundaries so a deleted pause is distinguishable from
// all later frames that move earlier without losing their identity.
export function cutTransitions(before, after, channel) {
  const left = keptSpans(before, channel),
    right = keptSpans(after, channel);
  const edges = [
    ...new Set([...left, ...right].flatMap((s) => [s.start, s.end])),
  ].sort((a, b) => a - b);
  const rows = [];
  let i = 0,
    j = 0,
    oldTime = 0,
    newTime = 0;
  for (let n = 0; n < edges.length - 1; n++) {
    const start = edges[n],
      end = edges[n + 1],
      length = end - start;
    while (left[i]?.end <= start) i++;
    while (right[j]?.end <= start) j++;
    const was = left[i]?.start <= start,
      now = right[j]?.start <= start;
    if (was !== now || (was && now && oldTime !== newTime)) {
      rows.push({
        start,
        end,
        from: was ? oldTime : null,
        to: now ? newTime : null,
      });
    }
    if (was) oldTime += length;
    if (now) newTime += length;
  }
  return rows;
}

export function intersectsLock(before, after, channel) {
  const locks = before.protections?.[channel] ?? [];
  if (!locks.length) return false;
  const touches = (range) =>
    locks.some((p) => range.start < p.end && p.start < range.end);
  const changes = cutTransitions(before, after, channel);
  if (changes.some(touches)) return true;
  if (!changes.length)
    return reviewChanges(before, after, channel).ranges.some(touches);
  // On the unchanged part of a cut, compare picture edits using its old clock.
  const projected = {
    ...before,
    cues: after.cues,
    outputs: {
      ...before.outputs,
      [channel]: {
        ...after.outputs[channel],
        range: before.outputs[channel].range,
      },
    },
  };
  return reviewChanges(before, projected, channel).ranges.some(touches);
}
