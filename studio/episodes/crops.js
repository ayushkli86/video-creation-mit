// Framing is expressed on the original source clock. Shot overrides are
// independent of captions, so renaming, retiming or removing a line never
// moves the picture. The global focus is used outside these intervals.
export function cropAt(output, frame) {
  if (output.fit !== "cover") return output;
  const shot = output.shotCrops?.find((r) => r.start <= frame && frame < r.end);
  return shot
    ? { ...output, focusX: shot.focusX, focusY: shot.focusY }
    : output;
}
export function shotAt(episode, channel, frame) {
  const applies = (r) => r.start <= frame && frame < r.end;
  const item =
    episode.cues?.find(applies) ??
    episode.outputs[channel].shotCrops?.find(applies);
  return item ? { start: item.start, end: item.end } : null;
}
export function sameCrop(a, b) {
  return a.focusX === b.focusX && a.focusY === b.focusY;
}
export function focusPatch(output, values, span) {
  if (!span)
    return {
      ...values,
      ...(output.shotCrops?.length && (values.fit ?? output.fit) === "cover"
        ? { shotCrops: [] }
        : {}),
    };
  const { start, end } = span;
  const effective = cropAt({ ...output, fit: "cover" }, start);
  const target = {
    start,
    end,
    focusX: values.focusX ?? effective.focusX,
    focusY: values.focusY ?? effective.focusY,
  };
  const all = [];
  for (const entry of output.shotCrops ?? []) {
    if (entry.end <= start || entry.start >= end) all.push(entry);
    else {
      if (entry.start < start) all.push({ ...entry, end: start });
      if (entry.end > end) all.push({ ...entry, start: end });
    }
  }
  if (!sameCrop(target, output)) all.push(target);
  const shotCrops = [];
  for (const entry of all.sort((a, b) => a.start - b.start)) {
    const prev = shotCrops.at(-1);
    if (prev?.end === entry.start && sameCrop(prev, entry))
      prev.end = entry.end;
    else shotCrops.push({ ...entry });
  }
  if (shotCrops.length > 100)
    throw Error("Keep at most 100 distinct crop intervals in a version.");
  return { shotCrops, ...(values.fit ? { fit: values.fit } : {}) };
}

// Compare only visible source frames. A trim can cross a camera change, and
// setting an override equal to the old global focus preserves locked pixels.
export function cropDifferences(before, after, spans) {
  const cuts = [
    ...(before.shotCrops ?? []),
    ...(after.shotCrops ?? []),
  ].flatMap(({ start, end }) => [start, end]);
  const points = [...new Set(cuts)].sort((a, b) => a - b);
  const changes = [];
  for (const span of spans) {
    let start = span.start;
    for (const end of [...points, span.end]) {
      if (end <= start || end > span.end) continue;
      if (!sameCrop(cropAt(before, start), cropAt(after, start)))
        changes.push({ start, end });
      start = end;
    }
  }
  return changes;
}
