import { duration, bounds } from "./cut.js";

// Only an explicitly supported direction may create a local proposal.
// Leave all other language to the creator's agent, with an editable brief.
export function direction(episode, channel, instruction) {
  const text = instruction.trim().replace(/[.!]$/, "").trim();
  const out = episode.outputs[channel];
  const limit = Math.max(1, out.titleFrames);
  let changes;
  const opening = text.match(
    /^(?:try (?:the )?opening|use (?:the )?opening|prueba (?:el |la )?(?:inicio|apertura)|usa (?:el |la )?(?:inicio|apertura)) ([abc])$/i,
  );
  const fit = /^(?:fit inside|ajusta (?:al )?(?:cuadro|encuadre))$/i.test(text)
    ? "contain"
    : /^(?:fill frame|rellena (?:el )?encuadre)$/i.test(text)
      ? "cover"
      : null;
  if (opening || fit) {
    if (opening) {
      const start = episode.starts["ABC".indexOf(opening[1].toUpperCase())];
      const range = bounds(episode, channel);
      if (start === range.start) throw Error("This opening is already in use.");
      if (start >= range.end) throw Error("The opening starts after this cut.");
      changes = { range: { start, end: range.end } };
    } else changes = { fit };
    return {
      revision: episode.revision,
      kind: "adaptation",
      channel,
      changes,
      allowDurationChange: Boolean(opening),
      reason: instruction.trim().slice(0, 300),
    };
  }
  const title = instruction
    .trim()
    .match(/^(?:title|t[ií]tulo|r[oó]tulo)\s*:\s*([\s\S]{1,120})$/i);
  if (title) changes = { title: title[1].trim() };
  else if (
    /^(?:hide (?:the )?title|oculta (?:el )?(?:t[ií]tulo|r[oó]tulo))$/i.test(
      text,
    )
  )
    changes = { titleFrames: 0 };
  else if (
    /^(?:cent(?:er|re) (?:the )?title|centra (?:el )?(?:t[ií]tulo|r[oó]tulo))$/i.test(
      text,
    )
  )
    changes = { x: 0.5, y: 0.5 };
  else if (
    /^(?:animate (?:the )?title|anima (?:el )?(?:t[ií]tulo|r[oó]tulo))$/i.test(
      text,
    )
  ) {
    const end = Math.min(duration(episode, channel), limit) - 1;
    if (end < 2 || !out.title.trim())
      throw Error("Set a visible title at least three frames long first.");
    changes = {
      keys: [
        {
          frame: 0,
          x: out.x,
          y: Math.min(0.94, out.y + 0.07),
          scale: 0.86,
          opacity: 0.38,
          curve: [0.17, 0.82, 0.33, 1],
        },
        {
          frame: Math.min(24, end - 1),
          x: out.x,
          y: out.y,
          scale: 1.04,
          opacity: 1,
          curve: [0.33, 0, 0.67, 1],
        },
        {
          frame: end,
          x: out.x,
          y: out.y,
          scale: 1,
          opacity: 1,
          curve: [0, 0, 1, 1],
        },
      ],
    };
  } else {
    const move = text.match(
      /^(?:(?:move (?:the )?title (up|down|left|right))|(?:(sube|baja) (?:el )?(?:t[ií]tulo|r[oó]tulo)))(?: (?:by |un )?(\d{1,2})\s*%)?$/i,
    );
    if (move) {
      const verb = (move[1] || move[2]).toLowerCase();
      const prop = ["left", "right"].includes(verb) ? "x" : "y";
      const delta =
        (Number(move[3] ?? 5) / 100) *
        (["up", "left", "sube"].includes(verb) ? -1 : 1);
      const value = Number((out[prop] + delta).toFixed(4));
      if (value < 0 || value > 1)
        throw Error(
          "That would move the title out of frame. Try a smaller percentage.",
        );
      changes = { [prop]: value };
    }
  }
  if (!changes) return null;
  if (!out.titleFrames && !title)
    throw Error("Set a title duration in Edit first.");
  return {
    revision: episode.revision,
    channel,
    changes,
    limit,
    reason: instruction.trim().slice(0, 300),
  };
}
