import { z } from "zod";

const SECTION = "copy";
const CHANNELS = ["instagram", "tiktok", "youtube", "x"];
const FPS = 30;
const TITLE_MAX = 120;
const POST_MAX = 5000;
const X_POST = 280;
const MAX_LINES = 3000;

const uuid = z.uuid().lowercase();
const versionSchema = z.int().nonnegative();
const channelSchema = z.enum(CHANNELS);
const roleSchema = z.enum(["owner", "editor", "reviewer"]);
const nowSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/);
const actorSchema = z.strictObject({
  id: z.string().min(1).max(80).regex(/\S/),
  role: roleSchema,
});
const frame = z.int().min(0).max(18000);
const text = (max) =>
  z
    .string()
    .max(max)
    .refine(
      (value) => !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value),
      "Remove control characters.",
    );
const draftSchema = z.strictObject({
  title: text(TITLE_MAX),
  post: text(POST_MAX),
});
const draftsSchema = z.strictObject({
  instagram: draftSchema,
  tiktok: draftSchema,
  youtube: draftSchema,
  x: draftSchema,
});
const proofLineSchema = z.strictObject({
  start: frame,
  end: z.int().min(1).max(18000),
  text: text(240),
});
const proofSchema = z
  .array(proofLineSchema)
  .max(MAX_LINES)
  .refine(
    (lines) => lines.every((line) => line.start < line.end),
    "Proof times must be a positive interval.",
  );
const selectedSchema = z
  .array(channelSchema)
  .max(4)
  .refine(
    (items) => new Set(items).size === items.length,
    "Use each destination once.",
  );
const readInput = z.strictObject({});
const saveInput = z.strictObject({
  version: versionSchema,
  proof: proofSchema,
  drafts: draftsSchema,
  selected: selectedSchema,
});
const checkInput = z.strictObject({
  proof: proofSchema,
  drafts: draftsSchema,
});

const NEGATION =
  /\b(?:no|not|never|none|nobody|nothing|neither|nor|cannot|can't|won't|don't|doesn't|didn't|isn't|aren't|wasn't|weren't|haven't|hasn't|hadn't|without|unless|nunca|jamás|nadie|nada|tampoco|ni|sin)\b/i;
const CLAIM =
  /\b(?:best|always|guaranteed|guarantee|proven|viral|million|billion|everyone|nobody|never fails|results?|roi|percent|%)\b/i;
const STOP = new Set(
  "a an the and or but if then so to of in on for with from by as at is are was were be been being this that these those it its you your we our they their i me my not no yes do does did can will just than into over after before about up out off more most some any all each every also only even still already very too here there when what which who whom whose how why where start turn let bring keep watch find make made using use used one two three first last frame curve knot light shape loop motion study".split(
    " ",
  ),
);
const OPENERS = new Set(
  "A An The This That These Those Start Turn Let Bring Keep Watch Find Make Use Using How What When Where Why If After Before Then And But Or So Do Does Don't I We You It No Not Never One Two Three".split(
    " ",
  ),
);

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
    value.includes("\0") ||
    /(^|\/)\.\.(\/|$)/.test(value)
  );
}

function looksLikeSecret(value) {
  return /(?:api[_-]?key|secret|password|bearer\s+\S+|sk-[a-z0-9]{8,}|ghp_[a-z0-9]{8,}|xox[baprs]-)/i.test(
    value,
  );
}

function cleanText(value, field) {
  const next = typeof value === "string" ? value : "";
  if (looksLikePath(next.trim()))
    fail("Store spoken copy, not a file path, in " + field + ".");
  if (looksLikeSecret(next))
    fail("Do not store keys or tokens in " + field + ".");
  return next;
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function containsTerm(haystack, term) {
  if (!haystack || !term) return false;
  if (/^[\p{L}\p{N}]+$/u.test(term)) {
    return new RegExp(
      `(?:^|[^\\p{L}\\p{N}])${escapeRegExp(term)}(?:$|[^\\p{L}\\p{N}])`,
      "iu",
    ).test(haystack);
  }
  return haystack.toLowerCase().includes(term.toLowerCase());
}

function tokens(value) {
  return [
    ...String(value || "")
      .toLowerCase()
      .matchAll(/[\p{L}\p{N}]+/gu),
  ].map((match) => match[0]);
}

function clipText(value, max) {
  if (value.length <= max) return value;
  const slice = value.slice(0, max);
  const space = slice.lastIndexOf(" ");
  return (
    space >= Math.min(24, max - 1) ? slice.slice(0, space) : slice
  ).trim();
}

function namesOf(value) {
  const names = [];
  const textValue = String(value || "");
  const first =
    textValue
      .trim()
      .split(/\s+/)[0]
      ?.replace(/[^\p{L}'’-]/gu, "") || "";
  for (const match of textValue.matchAll(
    /\b(\p{Lu}[\p{L}'’-]{1,}|[\p{Lu}]{2,})\b/gu,
  )) {
    const word = match[1];
    if (OPENERS.has(word)) continue;
    if (
      word === first &&
      match.index === textValue.indexOf(word) &&
      !/^[\p{Lu}]{2,}$/u.test(word)
    ) {
      if (
        !new RegExp(`\\b${escapeRegExp(word)}\\b`).test(
          textValue.slice(match.index + word.length),
        )
      )
        names.push(word);
      continue;
    }
    names.push(word);
  }
  return [...new Set(names)];
}

function hasNegation(value) {
  return NEGATION.test(value);
}

function skipList(episode) {
  if (!Array.isArray(episode?.skips)) return [];
  return episode.skips
    .map((gap) =>
      Array.isArray(gap)
        ? { start: gap[0], end: gap[1] }
        : { start: gap?.start, end: gap?.end },
    )
    .filter(
      (gap) =>
        Number.isInteger(gap.start) &&
        Number.isInteger(gap.end) &&
        gap.end > gap.start,
    )
    .sort((a, b) => a.start - b.start || a.end - b.end);
}

function cutOf(episode, channel) {
  const frames = episode?.source?.frames;
  const starts = episode?.starts;
  const opening = episode?.opening;
  const range = episode?.outputs?.[channel]?.range;
  const end = range?.end ?? episode?.end;
  const start =
    range?.start ??
    (Array.isArray(starts) && Number.isInteger(opening)
      ? starts[opening]
      : undefined);
  const unknownDuration =
    !Number.isInteger(frames) ||
    frames <= 0 ||
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    end <= start;
  return {
    start: Number.isInteger(start) ? start : 0,
    end: Number.isInteger(end) ? end : Number.isInteger(frames) ? frames : 0,
    frames: Number.isInteger(frames) ? frames : null,
    unknownDuration,
  };
}

function keptSpans(episode, channel) {
  const { start, end } = cutOf(episode, channel);
  if (!(end > start)) return [];
  const spans = [];
  let cursor = start;
  for (const gap of skipList(episode)) {
    if (gap.end <= cursor) continue;
    if (gap.start >= end) break;
    if (cursor < gap.start)
      spans.push({ start: cursor, end: Math.min(gap.start, end) });
    cursor = Math.max(cursor, gap.end);
  }
  if (cursor < end) spans.push({ start: cursor, end });
  return spans.filter((span) => span.end > span.start);
}

function overlapsKept(cue, spans) {
  return spans.some((span) => cue.end > span.start && cue.start < span.end);
}

function clipLines(episode, channel) {
  const spans = keptSpans(episode, channel);
  const cues = Array.isArray(episode?.cues) ? episode.cues : [];
  const lines = [];
  for (const cue of cues) {
    if (!cue || typeof cue.text !== "string" || !/\S/.test(cue.text)) continue;
    if (
      !Number.isInteger(cue.start) ||
      !Number.isInteger(cue.end) ||
      cue.end <= cue.start
    )
      continue;
    // Do not attribute a whole sentence to a destination that cuts it
    // mid-word. Preserve overlapping lines in the shared proof worksheet.
    if (
      channel
        ? !spans.some((span) => cue.start >= span.start && cue.end <= span.end)
        : !overlapsKept(cue, spans)
    )
      continue;
    lines.push({ start: cue.start, end: cue.end, text: cue.text.trim() });
    if (lines.length >= MAX_LINES) break;
  }
  return lines;
}

function durationOf(episode, channel) {
  const cut = cutOf(episode, channel);
  if (cut.unknownDuration)
    return { frames: null, seconds: null, unknown: true };
  const frames = keptSpans(episode, channel).reduce(
    (sum, span) => sum + span.end - span.start,
    0,
  );
  if (!(frames > 0)) return { frames: null, seconds: null, unknown: true };
  return { frames, seconds: Number((frames / FPS).toFixed(2)), unknown: false };
}

function readBrand(db, episodeId) {
  const empty = { name: "", tone: "", terms: [], banned: [], profileId: null };
  try {
    const global = db.read("brand", "global")?.value;
    const local = db.read("brand", episodeId)?.value;
    const profiles = Array.isArray(global?.profiles) ? global.profiles : [];
    const wanted = local?.profileId || global?.activeId;
    const profile =
      profiles.find((item) => item && item.id === wanted) ||
      (!local?.profileId &&
        profiles.find((item) => item && item.id === global?.activeId)) ||
      null;
    if (!profile && !local?.override) return empty;
    const override =
      local?.override && typeof local.override === "object"
        ? local.override
        : {};
    const terms = Array.isArray(override.terms)
      ? override.terms
      : Array.isArray(profile?.terms)
        ? profile.terms
        : [];
    const banned = Array.isArray(override.banned)
      ? override.banned
      : Array.isArray(profile?.banned)
        ? profile.banned
        : [];
    return {
      name:
        typeof (override.name ?? profile?.name) === "string"
          ? (override.name ?? profile.name)
          : "",
      tone:
        typeof (override.tone ?? profile?.tone) === "string"
          ? (override.tone ?? profile.tone)
          : "",
      terms: terms
        .filter((item) => typeof item === "string" && item.trim())
        .map((item) => item.trim()),
      banned: banned
        .filter((item) => typeof item === "string" && item.trim())
        .map((item) => item.trim()),
      profileId: profile?.id || local?.profileId || null,
    };
  } catch {
    return empty;
  }
}

function fingerprint(episode, lines) {
  const cut = cutOf(episode);
  return {
    revision: Number.isInteger(episode?.revision) ? episode.revision : 0,
    opening: Number.isInteger(episode?.opening) ? episode.opening : 0,
    start: cut.start,
    end: cut.end,
    skips: skipList(episode),
    lines: lines.map((line) => [line.start, line.end, line.text]),
  };
}

function samePrint(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function joinLines(lines, sep, max) {
  let out = "";
  for (const line of lines) {
    const next = out ? out + sep + line.text : line.text;
    if (next.length > max) {
      if (!out) return clipText(line.text, max);
      break;
    }
    out = next;
  }
  return out;
}

function uniqueLines(lines, picked) {
  const set = new Set(picked.filter(Boolean));
  return lines.filter((line) => set.has(line));
}

function keepLines(lines, brand) {
  return lines.filter(
    (line) =>
      hasNegation(line.text) ||
      namesOf(line.text).length > 0 ||
      brand.terms.some((term) => containsTerm(line.text, term)),
  );
}

function preferredLines(lines, brand) {
  const clean = lines.filter(
    (line) => !brand.banned.some((term) => containsTerm(line.text, term)),
  );
  return clean.length ? clean : lines;
}

function ensureKept(support, pool, brand, max, sep) {
  const next = [...support];
  for (const line of keepLines(pool, brand)) {
    if (next.includes(line)) continue;
    const haystack = next.map((item) => item.text).join(" ");
    const missingName = namesOf(line.text).some(
      (name) => !haystack.includes(name),
    );
    const missingNeg = hasNegation(line.text) && !hasNegation(haystack);
    const missingTerm = brand.terms.some(
      (term) => containsTerm(line.text, term) && !containsTerm(haystack, term),
    );
    if (!missingName && !missingNeg && !missingTerm) continue;
    const trial = joinLines([...next, line], sep, max);
    if (trial.length <= max || !next.length) next.push(line);
  }
  return uniqueLines(pool, next);
}

function draftFrom(title, support, sep, postMax) {
  return {
    title: clipText(title || "", TITLE_MAX),
    post: joinLines(support, sep, postMax),
    support: support.map((line) => ({
      start: line.start,
      end: line.end,
      text: line.text,
    })),
  };
}

function distinctify(drafts, pool) {
  const seen = new Map();
  for (const channel of CHANNELS) {
    const key = drafts[channel].title + "\0" + drafts[channel].post;
    if (!seen.has(key)) {
      seen.set(key, channel);
      continue;
    }
    const extra = pool.find(
      (line) =>
        !drafts[channel].support.some(
          (item) => item.start === line.start && item.text === line.text,
        ),
    );
    if (!extra) continue;
    const sep = channel === "instagram" ? "\n" : " ";
    const max =
      channel === "x" ? Math.max(X_POST, extra.text.length) : POST_MAX;
    drafts[channel].support = [
      ...drafts[channel].support,
      { start: extra.start, end: extra.end, text: extra.text },
    ];
    drafts[channel].post = joinLines(
      drafts[channel].support.map((item) => ({ text: item.text })),
      sep,
      Math.min(POST_MAX, max === X_POST ? POST_MAX : max),
    );
    if (
      channel === "x" &&
      drafts[channel].post.length > X_POST &&
      extra.text.length <= X_POST
    )
      drafts[channel].post = extra.text;
    if (drafts[channel].title === extra.text && pool[0])
      drafts[channel].title = clipText(pool[0].text, TITLE_MAX);
  }
  return drafts;
}

function suggest(lines, brand) {
  const empty = Object.fromEntries(
    CHANNELS.map((channel) => [channel, { title: "", post: "", support: [] }]),
  );
  if (!lines.length) return empty;
  const pool = preferredLines(lines, brand);
  const keep = keepLines(lines, brand);
  const first = pool[0];
  const last = pool[pool.length - 1];
  const second = pool[1];
  const shortest = [...pool].sort(
    (a, b) => a.text.length - b.text.length || a.start - b.start,
  )[0];

  const tiktokSupport = ensureKept(
    uniqueLines(lines, [first, second, ...keep]),
    lines,
    brand,
    POST_MAX,
    " ",
  );
  const youtubeSupport = ensureKept(
    uniqueLines(lines, [...pool, ...keep]),
    lines,
    brand,
    POST_MAX,
    " ",
  );
  const xSupport = ensureKept(
    uniqueLines(lines, [shortest, ...keep]),
    lines,
    brand,
    POST_MAX,
    " ",
  );
  const instagramSupport = ensureKept(
    uniqueLines(lines, [...pool, ...keep]),
    lines,
    brand,
    POST_MAX,
    "\n",
  );

  const drafts = {
    tiktok: draftFrom(first.text, tiktokSupport, " ", POST_MAX),
    youtube: draftFrom(first.text, youtubeSupport, " ", POST_MAX),
    x: draftFrom(shortest.text, xSupport, " ", POST_MAX),
    instagram: draftFrom(last.text, instagramSupport, "\n", POST_MAX),
  };
  if (
    drafts.x.post.length > X_POST &&
    shortest.text.length <= X_POST &&
    !keep.length
  )
    drafts.x.post = shortest.text;
  return distinctify(drafts, pool);
}

function unsupportedClaims(value, corpus) {
  const found = [];
  const sourceTokens = new Set(tokens(corpus));
  for (const match of String(value || "").matchAll(/\d+(?:[.,]\d+)?%?/g)) {
    if (!corpus.includes(match[0])) found.push(match[0]);
  }
  if (CLAIM.test(value) && !CLAIM.test(corpus)) {
    const hit = String(value).match(CLAIM);
    if (hit) found.push(hit[0]);
  }
  for (const token of tokens(value)) {
    if (
      token.length < 4 ||
      STOP.has(token) ||
      sourceTokens.has(token) ||
      /^\d+$/.test(token)
    )
      continue;
    found.push(token);
  }
  for (const name of namesOf(value)) {
    if (!corpus.includes(name)) found.push(name);
  }
  return [...new Set(found)];
}

function bannedHits(value, brand) {
  return brand.banned.filter((term) => containsTerm(value, term));
}

function missingTerms(value, lines, brand) {
  const source = lines.map((line) => line.text).join(" ");
  return brand.terms.filter(
    (term) => containsTerm(source, term) && !containsTerm(value, term),
  );
}

function proofDrift(proof, lines) {
  const byStart = new Map(lines.map((line) => [line.start, line]));
  const drift = [];
  for (const line of proof || []) {
    const source = byStart.get(line.start);
    if (!source)
      drift.push({
        start: line.start,
        text: line.text,
        reason: "Proof line is not in the current cut.",
      });
    else if (source.text !== line.text)
      drift.push({
        start: line.start,
        text: line.text,
        reason: "Proof text no longer matches the transcript.",
      });
  }
  return drift;
}

function flagsFor({ episode, lines, brand, drafts, proof, worksheet }) {
  const duration = durationOf(episode);
  const missingTranscript = lines.length === 0;
  const print = fingerprint(episode, lines);
  const stale = Boolean(worksheet) && !samePrint(worksheet.fingerprint, print);
  const approved = Object.fromEntries(
    CHANNELS.map((channel) => [
      channel,
      episode?.outputs?.[channel]?.approved === true,
    ]),
  );
  const unsupported = [];
  const banned = [];
  const terms = [];
  for (const channel of CHANNELS) {
    const evidence = clipLines(episode, channel);
    const corpus = evidence.map((line) => line.text).join(" \n ");
    const draft = drafts[channel] || { title: "", post: "" };
    for (const field of ["title", "post"]) {
      for (const claim of unsupportedClaims(draft[field], corpus))
        unsupported.push({ channel, field, claim });
      for (const term of bannedHits(draft[field], brand))
        banned.push({ channel, field, term });
    }
    for (const term of missingTerms(
      draft.title + " " + draft.post,
      evidence,
      brand,
    ))
      terms.push({ channel, term });
  }
  for (const line of lines) {
    for (const term of bannedHits(line.text, brand))
      banned.push({ field: "transcript", term, start: line.start });
  }
  return {
    missingTranscript,
    unknownDuration: duration.unknown,
    stale,
    approved,
    unsupported,
    banned,
    missingTerms: terms,
    proofDrift: proofDrift(proof, lines),
  };
}

function outputsOf(episode) {
  return Object.fromEntries(
    CHANNELS.map((channel) => {
      const output = episode?.outputs?.[channel] || {};
      return [
        channel,
        {
          title: typeof output.title === "string" ? output.title : "",
          post: typeof output.post === "string" ? output.post : "",
          approved: output.approved === true,
        },
      ];
    }),
  );
}

function emptyWorksheet(episode, lines, suggestions) {
  return {
    fingerprint: fingerprint(episode, lines),
    proof: lines.map((line) => ({
      start: line.start,
      end: line.end,
      text: line.text,
    })),
    drafts: Object.fromEntries(
      CHANNELS.map((channel) => [
        channel,
        { title: suggestions[channel].title, post: suggestions[channel].post },
      ]),
    ),
    selected: CHANNELS.filter(
      (channel) => episode?.outputs?.[channel]?.approved !== true,
    ),
    updatedAt: null,
    updatedBy: null,
  };
}

function present(db, episode, actor) {
  const lines = clipLines(episode);
  const brand = readBrand(db, episode.id);
  const suggestions = Object.fromEntries(
    CHANNELS.map((channel) => [
      channel,
      suggest(clipLines(episode, channel), brand)[channel],
    ]),
  );
  const durations = Object.fromEntries(
    CHANNELS.map((channel) => [channel, durationOf(episode, channel)]),
  );
  const record = db.read(SECTION, episode.id);
  const stored =
    record.value && typeof record.value === "object" ? record.value : null;
  const base = emptyWorksheet(episode, lines, suggestions);
  const worksheet = stored
    ? {
        fingerprint: stored.fingerprint || base.fingerprint,
        proof: Array.isArray(stored.proof) ? stored.proof : base.proof,
        drafts:
          stored.drafts && typeof stored.drafts === "object"
            ? { ...base.drafts, ...stored.drafts }
            : base.drafts,
        selected: Array.isArray(stored.selected)
          ? stored.selected
          : base.selected,
        updatedAt: stored.updatedAt || null,
        updatedBy: stored.updatedBy || null,
      }
    : base;
  const drafts = Object.fromEntries(
    CHANNELS.map((channel) => [
      channel,
      {
        title:
          typeof worksheet.drafts[channel]?.title === "string"
            ? worksheet.drafts[channel].title
            : "",
        post:
          typeof worksheet.drafts[channel]?.post === "string"
            ? worksheet.drafts[channel].post
            : "",
      },
    ]),
  );
  const proof = worksheet.proof
    .filter(
      (line) =>
        line && Number.isInteger(line.start) && Number.isInteger(line.end),
    )
    .map((line) => ({
      start: line.start,
      end: line.end,
      text: typeof line.text === "string" ? line.text : "",
    }));
  const duration = durationOf(episode);
  const cut = cutOf(episode);
  return {
    version: record.version,
    persisted: Boolean(stored),
    canEdit: actor.role !== "reviewer",
    cut: { start: cut.start, end: cut.end, opening: episode.opening ?? 0 },
    duration,
    durations,
    lines,
    names: [...new Set(lines.flatMap((line) => namesOf(line.text)))],
    brand,
    suggestions,
    proof,
    drafts,
    selected: worksheet.selected.filter((channel) =>
      CHANNELS.includes(channel),
    ),
    outputs: outputsOf(episode),
    flags: flagsFor({
      episode,
      lines,
      brand,
      drafts,
      proof,
      worksheet: stored,
    }),
    updatedAt: worksheet.updatedAt,
    updatedBy: worksheet.updatedBy,
  };
}

function requireDb(db) {
  if (!db || typeof db.read !== "function" || typeof db.write !== "function")
    fail("Workspace store unavailable.");
}

function episodeId(episode) {
  const id = episode?.id;
  if (!uuid.safeParse(id).success) fail("Unknown episode.");
  return id;
}

export async function handle({ action, input, episode, actor, db, now }) {
  requireDb(db);
  actor = parse(actorSchema, actor, "Invalid actor.");
  now = parse(nowSchema, now, "Use an ISO 8601 UTC timestamp.");
  if (looksLikePath(actor.id) || looksLikeSecret(actor.id))
    fail("Invalid actor.");
  const id = episodeId(episode);
  if (input == null) input = {};
  if (typeof input !== "object" || Array.isArray(input)) fail("Invalid input.");

  if (action === "read") {
    parse(readInput, input, "Read takes no input.");
    return present(db, episode, actor);
  }

  if (action === "check") {
    const body = parse(checkInput, input, "Invalid copy check.");
    const lines = clipLines(episode);
    const brand = readBrand(db, id);
    const record = db.read(SECTION, id);
    const proof = body.proof.map((line) => ({
      start: line.start,
      end: line.end,
      text: cleanText(line.text, "proof"),
    }));
    const drafts = Object.fromEntries(
      CHANNELS.map((channel) => [
        channel,
        {
          title: cleanText(body.drafts[channel].title, channel + " title"),
          post: cleanText(body.drafts[channel].post, channel + " post"),
        },
      ]),
    );
    return {
      flags: flagsFor({
        episode,
        lines,
        brand,
        drafts,
        proof,
        worksheet: record.value,
      }),
    };
  }

  if (action === "save") {
    if (actor.role === "reviewer")
      fail("Reviewers cannot change copy drafts.", 403);
    const body = parse(saveInput, input, "Invalid copy worksheet.");
    const record = db.read(SECTION, id);
    if (record.version !== body.version)
      fail("Copy worksheet changed. Reload the latest version.", 409);
    const lines = clipLines(episode);
    const proof = body.proof.map((line) => ({
      start: line.start,
      end: line.end,
      text: cleanText(line.text, "proof"),
    }));
    const drafts = Object.fromEntries(
      CHANNELS.map((channel) => [
        channel,
        {
          title: cleanText(body.drafts[channel].title, channel + " title"),
          post: cleanText(body.drafts[channel].post, channel + " post"),
        },
      ]),
    );
    const value = {
      fingerprint: fingerprint(episode, lines),
      proof,
      drafts,
      selected: body.selected,
      updatedAt: now,
      updatedBy: actor.id,
    };
    db.write(SECTION, id, record.version, value);
    return present(db, episode, actor);
  }

  fail("Unknown copy action.");
}
