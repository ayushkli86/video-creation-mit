import { correctCue } from "../../studio/episodes/words.js";
import { z } from "zod";

const SECTION = "speech";
const CHANNELS = ["tiktok", "youtube", "x", "instagram"];
const MIN_SILENCE = 15;
const CUE_PAD = 4;
const NEG_PAD = 10;
const PEAK_SILENCE = 0.08;
const MAX_SKIPS = 100;

const uuid = z.uuid().lowercase();
const versionSchema = z.int().nonnegative();
const frame = z.int().min(0).max(17999);
const endFrame = z.int().min(1).max(18000);
const nowSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/);
const actorSchema = z.strictObject({
  id: z.string().min(1).max(80).regex(/\S/),
  role: z.enum(["owner", "editor", "reviewer"]),
});
const rangeSchema = z.strictObject({ start: frame, end: endFrame });
const cueSchema = z.object({
  start: frame,
  end: endFrame,
  text: z.string().min(1).max(240),
  words: z
    .array(
      z.strictObject({
        start: frame,
        end: endFrame,
        text: z.string().min(1).max(240),
      }),
    )
    .max(120)
    .optional(),
});
const episodeSchema = z.object({
  id: uuid,
  revision: versionSchema,
  source: z.object({
    name: z.string().min(1).max(255),
    frames: endFrame,
    hasAudio: z.boolean(),
    peaks: z.array(z.number().min(0).max(1)).max(2048),
  }),
  starts: z.array(frame).length(3),
  opening: z.int().min(0).max(2),
  end: endFrame,
  cues: z.array(cueSchema).max(3000),
  outputs: z.record(z.string(), z.object({}).passthrough()).optional(),
  skips: z.array(rangeSchema).max(MAX_SKIPS).optional(),
});
const storedSchema = z.strictObject({
  revision: versionSchema,
  reviewed: z.array(rangeSchema).max(MAX_SKIPS),
  reviewedAt: nowSchema,
  reviewedBy: z.string().min(1).max(80),
});
const emptyInput = z.strictObject({});
const previewInput = z.strictObject({
  find: z.string().trim().min(1).max(80),
  replace: z.string().max(80),
});
const reviewInput = z.strictObject({
  version: versionSchema,
  revision: versionSchema,
  silences: z.array(rangeSchema).max(MAX_SKIPS),
  confirm: z.literal(true),
});
const restoreInput = z.strictObject({
  start: frame,
  end: endFrame,
});

const NEGATION =
  /\b(?:not|no|never|none|nobody|nothing|nowhere|neither|nor|cannot|can't|don't|doesn't|didn't|won't|wouldn't|shouldn't|isn't|aren't|wasn't|weren't|hasn't|haven't|hadn't|nunca|jamás|nadie|nada|ninguno|ninguna|tampoco|sin|ni)\b/i;

function fail(message, httpStatus = 400) {
  throw Object.assign(Error(message), { httpStatus });
}

function parse(schema, value, fallback) {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  fail(fallback || result.error.issues[0]?.message || "Invalid input.");
}

function looksLikePath(value) {
  return (
    /^(?:\/|~|\.\.?\/|[a-zA-Z]:[\\/]|\\\\|file:)/i.test(value) ||
    value.includes("\\") ||
    value.includes("\0") ||
    /(^|\/)\.\.(\/|$)/.test(value)
  );
}

function looksLikeSecret(value) {
  return /(?:api[_-]?key|secret|password|bearer\s+\S+|sk-[a-z0-9]{8,}|ghp_[a-z0-9]{8,}|xox[baprs]-)/i.test(
    value,
  );
}

function cleanName(value, field) {
  if (/[\x00-\x1f\x7f]/.test(value))
    fail("Remove control characters from " + field + ".");
  if (looksLikePath(value) || looksLikeSecret(value))
    fail("Do not use paths, keys or tokens as a " + field + ".");
  return value;
}

function cutOf(episode) {
  const start = episode.starts[episode.opening];
  const end = episode.end;
  if (!(start < end) || end > episode.source.frames)
    fail("The active cut is outside the source.");
  return { start, end };
}

function peakAt(peaks, frames, at) {
  if (!peaks.length) return 1;
  const i = Math.min(
    peaks.length - 1,
    Math.floor((at * peaks.length) / frames),
  );
  const value = peaks[i];
  return Number.isFinite(value) ? value : 1;
}

function sortedCues(cues) {
  return cues
    .map((cue) => ({ ...cue }))
    .sort((a, b) => a.start - b.start || a.end - b.end);
}

function overlaps(a, b) {
  return a.start < b.end && b.start < a.end;
}

function normalizeSkips(skips, min, max) {
  if (!Array.isArray(skips) || !skips.length) return [];
  const ranges = skips.map((range) => {
    if (
      !range ||
      !Number.isInteger(range.start) ||
      !Number.isInteger(range.end) ||
      range.start < min ||
      range.end > max ||
      range.start >= range.end
    )
      fail("Use sorted disjoint skip ranges inside the active cut.");
    return { start: range.start, end: range.end };
  });
  ranges.sort((a, b) => a.start - b.start || a.end - b.end);
  for (let i = 1; i < ranges.length; i++) {
    if (ranges[i].start < ranges[i - 1].end)
      fail("Use sorted disjoint skip ranges inside the active cut.");
  }
  return ranges;
}

function mergeSkips(ranges) {
  const sorted = [...ranges].sort((a, b) => a.start - b.start || a.end - b.end);
  const out = [];
  for (const range of sorted) {
    const last = out.at(-1);
    if (last && range.start <= last.end)
      last.end = Math.max(last.end, range.end);
    else out.push({ start: range.start, end: range.end });
  }
  return out;
}

function sameRange(a, b) {
  return a.start === b.start && a.end === b.end;
}

function speechMask(cues, frames) {
  const speech = new Uint8Array(frames);
  for (const cue of cues) {
    const pad = NEGATION.test(cue.text) ? NEG_PAD : CUE_PAD;
    const from = Math.max(0, cue.start - pad);
    const to = Math.min(frames, cue.end + pad);
    speech.fill(1, from, to);
  }
  return speech;
}

function findSilences(episode, cues, cut, skips) {
  const { frames, peaks, hasAudio } = episode.source;
  if (!hasAudio || !peaks.length || !cues.length) return [];
  const speech = speechMask(cues, frames);
  const skipped = new Uint8Array(frames);
  for (const skip of skips) skipped.fill(1, skip.start, skip.end);
  const silences = [];
  let run = null;
  const close = () => {
    if (run && run.end - run.start >= MIN_SILENCE) silences.push(run);
    run = null;
  };
  for (let at = cut.start; at < cut.end; at++) {
    const peak = peakAt(peaks, frames, at);
    const quiet = peak < PEAK_SILENCE && !speech[at] && !skipped[at];
    if (!quiet) {
      close();
      continue;
    }
    if (!run) run = { start: at, end: at + 1, peakMax: peak };
    else {
      run.end = at + 1;
      if (peak > run.peakMax) run.peakMax = peak;
    }
  }
  close();
  return silences.filter((range) => !cues.some((cue) => overlaps(range, cue)));
}

function findRepeats(cues) {
  const repeats = [];
  const seen = new Set();
  const add = (phrase, occurrences) => {
    const key = phrase.replace(/\s+/g, " ").trim().toLowerCase();
    if (key.length < 8 || occurrences.length < 2 || seen.has(key)) return;
    seen.add(key);
    repeats.push({
      phrase: phrase.replace(/\s+/g, " ").trim(),
      count: occurrences.length,
      occurrences: occurrences.map((cue) => ({
        start: cue.start,
        end: cue.end,
        text: cue.text,
      })),
    });
  };

  const byText = new Map();
  for (const cue of cues) {
    const key = cue.text.replace(/\s+/g, " ").trim().toLowerCase();
    if (!byText.has(key)) byText.set(key, []);
    byText.get(key).push(cue);
  }
  for (const list of byText.values()) add(list[0].text, list);

  const grams = new Map();
  for (const cue of cues) {
    const words = cue.text
      .replace(/\s+/g, " ")
      .trim()
      .split(" ")
      .filter(Boolean);
    for (let n = 4; n <= words.length; n++) {
      for (let i = 0; i + n <= words.length; i++) {
        const phrase = words.slice(i, i + n).join(" ");
        const key = phrase.toLowerCase();
        if (!grams.has(key)) grams.set(key, { phrase, hits: [] });
        const entry = grams.get(key);
        if (
          !entry.hits.some(
            (hit) => hit.start === cue.start && hit.end === cue.end,
          )
        )
          entry.hits.push(cue);
      }
    }
  }
  for (const entry of grams.values()) add(entry.phrase, entry.hits);
  return repeats.filter(
    (item, _, all) =>
      !all.some(
        (other) =>
          other !== item &&
          other.phrase.length > item.phrase.length &&
          other.phrase.toLowerCase().includes(item.phrase.toLowerCase()),
      ),
  );
}

function findStarts(cues, cut) {
  const distinct = [];
  for (const cue of cues) {
    if (cue.start >= cut.end) continue;
    if (!distinct.some((item) => item.start === cue.start)) distinct.push(cue);
  }
  if (!distinct.length) return [];
  const chosen = [distinct[0]];
  for (let i = 1; i < distinct.length && chosen.length < 3; i++) {
    if (distinct[i].start - distinct[i - 1].end >= MIN_SILENCE)
      chosen.push(distinct[i]);
  }
  for (const cue of distinct) {
    if (chosen.length === 3) break;
    if (!chosen.some((item) => item.start === cue.start)) chosen.push(cue);
  }
  return chosen.slice(0, 3).map((cue) => ({
    start: cue.start,
    end: cue.end,
    line: cue.text,
    reason: 'Source line: "' + cue.text + '"',
  }));
}

function insufficient(episode, cues, starts) {
  const notes = [];
  if (!cues.length)
    notes.push(
      "No timed captions are available. Import or transcribe before reviewing speech.",
    );
  if (!episode.source.hasAudio)
    notes.push("This recording has no audio, so silences cannot be confirmed.");
  else if (!episode.source.peaks.length)
    notes.push("No waveform peaks are available to confirm silences.");
  if (cues.length && (!episode.source.hasAudio || !episode.source.peaks.length))
    notes.push("Silence removal needs both timed captions and waveform peaks.");
  if (!cues.length && episode.source.peaks.length)
    notes.push(
      "Quiet waveform gaps are not treated as silence without captions.",
    );
  if (starts.length < 3)
    notes.push("Fewer than three captioned starts are available.");
  return notes;
}

function namePattern(find) {
  const escaped = find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(
    "(?<![\\p{L}\\p{N}_])" + escaped + "(?![\\p{L}\\p{N}_])",
    "gu",
  );
}

function replaceName(text, find, replacement) {
  return text.replace(namePattern(find), () => replacement);
}

function previewNames(episode, find, replacement) {
  const cues = sortedCues(episode.cues);
  const next = [];
  const changes = [];
  for (const [index, cue] of cues.entries()) {
    const after = replaceName(cue.text, find, replacement);
    if (after === cue.text) {
      next.push(cue);
      continue;
    }
    const trimmed = after.replace(/\s+/g, " ").trim();
    if (!trimmed) fail("Replacement would empty a caption.");
    if (trimmed.length > 240)
      fail("Replacement would exceed the caption length.");
    const updated = correctCue(cue, {
      start: cue.start,
      end: cue.end,
      text: trimmed,
    });
    next.push(updated);
    changes.push({
      index,
      start: cue.start,
      end: cue.end,
      before: cue.text,
      after: trimmed,
    });
  }
  const posts = [];
  for (const channel of CHANNELS) {
    const output = episode.outputs?.[channel];
    if (!output) continue;
    for (const field of ["title", "post"]) {
      const before = typeof output[field] === "string" ? output[field] : "";
      if (!before) continue;
      const after = replaceName(before, find, replacement);
      if (after === before) continue;
      const limit = field === "title" ? 120 : 5000;
      if (after.length > limit)
        fail("Replacement would exceed the " + field + " length.");
      posts.push({ channel, field, before, after });
    }
  }
  return { find, replace: replacement, cues: next, changes, posts };
}

function snapshot(db, episodeId) {
  const record = db.read(SECTION, episodeId);
  if (!record || typeof record !== "object")
    fail("Workspace store unavailable.");
  const version = versionSchema.parse(record.version);
  if (record.value == null)
    return {
      version,
      value: { revision: -1, reviewed: [], reviewedAt: null, reviewedBy: null },
    };
  return {
    version,
    value: parse(storedSchema, record.value, "Invalid speech review."),
  };
}

function currentSkips(episode, cut) {
  if (!Array.isArray(episode.skips) || !episode.skips.length) return [];
  try {
    return normalizeSkips(episode.skips, 0, episode.source.frames);
  } catch {
    return [];
  }
}

function reviewMatches(value, episode, silences) {
  if (value.revision !== episode.revision) return false;
  return value.reviewed.every((range) =>
    silences.some((item) => sameRange(item, range)),
  );
}

function present(db, episode) {
  const record = snapshot(db, episode.id);
  const cut = cutOf(episode);
  const cues = sortedCues(episode.cues);
  const skips = currentSkips(episode, cut);
  const silences = findSilences(episode, cues, cut, skips);
  const starts = findStarts(cues, cut);
  const repeats = findRepeats(cues);
  const notes = insufficient(episode, cues, starts);
  const current = reviewMatches(record.value, episode, silences);
  const reviewed = current ? record.value.reviewed : [];
  let skipPlan =
    current && reviewed.length ? mergeSkips([...skips, ...reviewed]) : null;
  if (skipPlan?.some((range) => cues.some((cue) => overlaps(range, cue)))) {
    skipPlan = null;
    notes.push("Reviewed silences overlap captioned speech.");
  }
  return {
    version: record.version,
    revision: episode.revision,
    cut,
    evidence: {
      cues: cues.length > 0,
      peaks: episode.source.peaks.length > 0,
      audio: episode.source.hasAudio,
    },
    insufficient: notes,
    silences,
    repeats,
    starts,
    startsReady: starts.length === 3,
    skips,
    reviewed,
    reviewedAt: current ? record.value.reviewedAt : null,
    reviewedBy: current ? record.value.reviewedBy : null,
    skipPlan,
    canRemove: Boolean(skipPlan?.length),
  };
}

function requireVersion(record, version) {
  if (record.version !== version)
    fail("Speech review changed. Reload the latest version.", 409);
}

export async function handle({ action, input, episode, actor, db, now }) {
  if (!db || typeof db.read !== "function" || typeof db.write !== "function")
    fail("Workspace store unavailable.");
  actor = parse(actorSchema, actor, "Invalid actor.");
  episode = parse(episodeSchema, episode, "Invalid episode.");
  now = parse(nowSchema, now, "Use an ISO 8601 UTC timestamp.");
  if (looksLikePath(actor.id) || looksLikeSecret(actor.id))
    fail("Invalid actor.");
  if (input == null) input = {};

  if (action === "read") {
    parse(emptyInput, input, "Read takes no input.");
    return present(db, episode);
  }

  if (action === "preview") {
    const body = parse(
      previewInput,
      input,
      "Enter one name to find and a replacement.",
    );
    return previewNames(
      episode,
      cleanName(body.find, "name"),
      cleanName(body.replace, "replacement"),
    );
  }

  if (action === "review") {
    const body = parse(reviewInput, input, "Confirm the silence review.");
    if (body.revision !== episode.revision)
      fail("Episode changed. Reload the latest revision.", 409);
    const record = snapshot(db, episode.id);
    requireVersion(record, body.version);
    const analysis = present(db, episode);
    const reviewed = normalizeSkips(
      body.silences,
      analysis.cut.start,
      analysis.cut.end,
    );
    for (const range of reviewed) {
      if (!analysis.silences.some((item) => sameRange(item, range)))
        fail("Review only the silences proposed from this recording.");
    }
    db.write(SECTION, episode.id, record.version, {
      revision: episode.revision,
      reviewed,
      reviewedAt: now,
      reviewedBy: actor.id,
    });
    return present(db, episode);
  }

  if (action === "restore") {
    const body = parse(
      restoreInput,
      input,
      "Choose a skipped range to restore.",
    );
    const analysis = present(db, episode);
    const target = analysis.skips.find((range) => sameRange(range, body));
    if (!target) fail("That skipped range is not on this episode.");
    return {
      skips: analysis.skips.filter((range) => !sameRange(range, target)),
    };
  }

  fail("Unknown speech action.");
}
