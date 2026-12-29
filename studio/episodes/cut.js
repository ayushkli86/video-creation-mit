// Source time is absolute. Output time advances only while a retained frame is shown.
export function bounds(ep, channel) {
  const range = ep.outputs?.[channel]?.range;
  return range || { start: ep.starts[ep.opening], end: ep.end };
}

export function keptSpans(ep, channel) {
  const { start, end } = bounds(ep, channel);
  const spans = [];
  let cursor = start;
  for (const gap of ep.skips ?? []) {
    if (gap.end <= cursor) continue;
    if (gap.start >= end) break;
    if (cursor < gap.start) spans.push({ start: cursor, end: gap.start });
    cursor = Math.max(cursor, gap.end);
  }
  if (cursor < end) spans.push({ start: cursor, end });
  return spans;
}
export function duration(ep, channel) {
  return keptSpans(ep, channel).reduce((sum, r) => sum + r.end - r.start, 0);
}

export function outputFrame(ep, channel, frame) {
  const { start, end } = bounds(ep, channel);
  if (frame < start || frame >= end) return -1;
  let elapsed = frame - start;
  for (const gap of ep.skips ?? []) {
    if (frame < gap.start) break;
    if (frame < gap.end) return -1;
    elapsed -= Math.max(0, gap.end - Math.max(gap.start, start));
  }
  return elapsed;
}

export function sourceFrame(ep, channel, relative) {
  let remaining = relative;
  if (remaining < 0) return -1;
  for (const span of keptSpans(ep, channel)) {
    const count = span.end - span.start;
    if (remaining < count) return span.start + remaining;
    remaining -= count;
  }
  return -1;
}

// Clip cues to retained media. Two portions of the same line across a removed
// pause meet on the output clock and remain one subtitle.
export function cutCues(ep, channel) {
  const result = [];
  const spans = keptSpans(ep, channel);
  const cues = ep.cues ?? [];
  let index = 0,
    offset = 0,
    lastCue;
  for (const span of spans) {
    while (index < cues.length && cues[index].end <= span.start) index++;
    for (let i = index; i < cues.length && cues[i].start < span.end; i++) {
      const c = cues[i];
      const start = offset + Math.max(0, c.start - span.start);
      const end = offset + Math.min(span.end, c.end) - span.start;
      if (c === lastCue) result.at(-1).end = end;
      else result.push({ start, end, text: c.text });
      lastCue = c;
    }
    offset += span.end - span.start;
  }
  return result;
}

export function asTimeline(ep, channel) {
  const range = ep.outputs[channel].range;
  const output = ep.outputs[channel];
  const clip = range
    ? { starts: [range.start, range.start, range.start], end: range.end }
    : {};
  return {
    ...ep,
    ...clip,
    retainedTitle: sourceRanges(ep, channel, 0, output.titleFrames),
    titleKeys: (output.keys ?? [])
      .filter((k) => k.frame < output.titleFrames)
      .map((k) => sourceFrame(ep, channel, k.frame))
      .filter((f) => f >= 0),
  };
}

// Source ranges intersecting the given half-open interval of output time.
export function sourceRanges(ep, channel, from, to) {
  const result = [];
  let offset = 0;
  for (const r of keptSpans(ep, channel)) {
    const count = r.end - r.start;
    if (from < offset + count && offset < to) {
      const start = r.start + Math.max(0, from - offset);
      const end = r.start + Math.min(count, to - offset);
      if (start < end) result.push({ start, end });
    }
    offset += count;
  }
  return result;
}
