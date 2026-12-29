// Keep alignment as optional source-frame metadata. A subtitle import can
// stand on its own. Never invent evenly spaced times for unaligned words.
export function validWords(cue) {
  if (!cue.words) return true;
  return (
    cue.words.length > 0 &&
    cue.words.every(
      ({ start, end, text }, index) =>
        Number.isInteger(start) &&
        Number.isInteger(end) &&
        start < end &&
        start >= cue.start &&
        end <= cue.end &&
        (!index || start >= cue.words[index - 1].end) &&
        /^\S+$/.test(text),
    ) &&
    cue.words.map((w) => w.text).join(" ") ===
      cue.text.trim().replace(/\s+/g, " ")
  );
}

export function correctCue(old, updated) {
  if (!old?.words?.length) return updated;
  const tokens = updated.text.trim().split(/\s+/);
  if (tokens.length !== old.words.length) return updated;
  const next = {
    ...updated,
    words: old.words.map((word, i) => ({ ...word, text: tokens[i] })),
  };
  return validWords(next) ? next : updated;
}

export function activeWord(cue, frame) {
  return cue?.words?.findIndex((w) => w.start <= frame && w.end > frame) ?? -1;
}
