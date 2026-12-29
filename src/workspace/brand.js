import { typefaceIds as FONTS } from "../../studio/episodes/looks.js";
import { keptSpans } from "../../studio/episodes/cut.js";
import { randomUUID } from "node:crypto";
import { z } from "zod";

const SECTION = "brand";
const CHANNELS = ["tiktok", "youtube", "x", "instagram"];
const DEFAULT_COLOR = "#ffffff";
const DEFAULT_BACKING = "#080a10";
const MAX_PROFILES = 24;

const uuid = z.uuid().lowercase();
const versionSchema = z.int().nonnegative();
const hex = z
  .string()
  .regex(/^#[0-9A-Fa-f]{6}$/, "Use a six-digit hex color.")
  .transform((value) => value.toLowerCase());

function fail(message, httpStatus = 400) {
  throw Object.assign(Error(message), { httpStatus });
}

function parse(schema, value, message = "Invalid input.") {
  const result = schema.safeParse(value);
  if (!result.success) fail(result.error.issues[0]?.message || message);
  return result.data;
}

function safeText(value) {
  if (/[\x00-\x1f\x7f]/.test(value)) return false;
  if (/[\\/]|:\/\/|\.\./.test(value)) return false;
  if (/\b(bearer|api[_-]?key|secret|token|password)\b/i.test(value))
    return false;
  if (/^(sk-|ghp_|xox[abp]-)/i.test(value)) return false;
  return true;
}

const plain = (max, label) =>
  z
    .string()
    .trim()
    .max(max)
    .refine(safeText, `${label} cannot contain paths, keys or tokens.`);

const nameSchema = plain(80, "Name").refine(
  (value) => /\S/.test(value),
  "Enter a brand name.",
);
const logoSchema = plain(80, "Logo reference");
const toneSchema = plain(500, "Tone");
const termSchema = plain(60, "Term").refine(
  (value) => value.length > 0,
  "Enter a term.",
);
const termsSchema = z
  .array(termSchema)
  .max(64)
  .refine(
    (items) =>
      new Set(items.map((item) => item.toLowerCase())).size === items.length,
    "Use each term once.",
  );
const colorsSchema = z.array(hex).max(8);
const fontSchema = z.enum(FONTS);
const profileFields = {
  name: nameSchema,
  logo: logoSchema,
  tone: toneSchema,
  colors: colorsSchema,
  font: fontSchema,
  terms: termsSchema,
  banned: termsSchema,
};
const profileInput = z.strictObject(profileFields);
const emptyInput = z.strictObject({});
const createInput = z.strictObject({
  version: versionSchema,
  episodeVersion: versionSchema.optional(),
  name: nameSchema,
  colors: colorsSchema.optional(),
  font: fontSchema.optional(),
});
const saveInput = z.strictObject({
  version: versionSchema.optional(),
  episodeVersion: versionSchema,
  id: uuid,
  scope: z.enum(["episode", "future"]),
  ...profileFields,
});
const selectInput = z.strictObject({
  episodeVersion: versionSchema,
  profileId: uuid.nullable(),
});
const activateInput = z.strictObject({ version: versionSchema, id: uuid });
const deleteInput = z.strictObject({ version: versionSchema, id: uuid });

function nowStamp(now) {
  if (typeof now !== "string" || Number.isNaN(Date.parse(now)))
    fail("Invalid timestamp.");
  return now;
}

function actorOf(actor) {
  if (
    !actor ||
    !["owner", "editor", "reviewer"].includes(actor.role) ||
    typeof actor.id !== "string"
  )
    fail("Unknown actor.", 403);
  return actor;
}

function requireEdit(actor) {
  if (actor.role === "reviewer")
    fail("Reviewers cannot change brand profiles.", 403);
}

function episodeId(episode) {
  const id = episode?.id;
  if (!uuid.safeParse(id).success) fail("Unknown episode.");
  return id;
}

function blankGlobal() {
  return { profiles: [], activeId: null };
}

function blankEpisode() {
  return { profileId: null, override: null };
}

function normalizeProfile(raw) {
  if (!raw || typeof raw !== "object") fail("Invalid brand profile.");
  return {
    id: parse(uuid, raw.id, "Invalid brand profile."),
    name: typeof raw.name === "string" ? raw.name : "",
    logo: typeof raw.logo === "string" ? raw.logo : "",
    tone: typeof raw.tone === "string" ? raw.tone : "",
    colors: Array.isArray(raw.colors)
      ? raw.colors.filter((color) => hex.safeParse(color).success)
      : [],
    font: FONTS.includes(raw.font) ? raw.font : "Studio",
    terms: Array.isArray(raw.terms)
      ? raw.terms.filter((term) => typeof term === "string")
      : [],
    banned: Array.isArray(raw.banned)
      ? raw.banned.filter((term) => typeof term === "string")
      : [],
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : null,
    updatedBy: typeof raw.updatedBy === "string" ? raw.updatedBy : null,
  };
}

function readGlobal(db) {
  const row = db.read(SECTION, "global");
  const value =
    row.value && typeof row.value === "object" ? row.value : blankGlobal();
  const profiles = Array.isArray(value.profiles)
    ? value.profiles.map(normalizeProfile)
    : [];
  const activeId = profiles.some((profile) => profile.id === value.activeId)
    ? value.activeId
    : null;
  return { version: row.version, value: { profiles, activeId } };
}

function readEpisodeBrand(db, id) {
  const row = db.read(SECTION, id);
  const value =
    row.value && typeof row.value === "object" ? row.value : blankEpisode();
  const profileId = uuid.safeParse(value.profileId).success
    ? value.profileId
    : null;
  const override =
    value.override && typeof value.override === "object"
      ? {
          name:
            typeof value.override.name === "string"
              ? value.override.name
              : undefined,
          logo:
            typeof value.override.logo === "string"
              ? value.override.logo
              : undefined,
          tone:
            typeof value.override.tone === "string"
              ? value.override.tone
              : undefined,
          colors: Array.isArray(value.override.colors)
            ? value.override.colors
            : undefined,
          font: FONTS.includes(value.override.font)
            ? value.override.font
            : undefined,
          terms: Array.isArray(value.override.terms)
            ? value.override.terms
            : undefined,
          banned: Array.isArray(value.override.banned)
            ? value.override.banned
            : undefined,
        }
      : null;
  return { version: row.version, value: { profileId, override } };
}

function findProfile(global, id) {
  return global.profiles.find((profile) => profile.id === id) || null;
}

function resolve(global, episodeBrand) {
  if (
    episodeBrand.profileId &&
    episodeBrand.override &&
    !findProfile(global, episodeBrand.profileId)
  )
    return { ...episodeBrand.override, id: episodeBrand.profileId };
  const selected =
    findProfile(global, episodeBrand.profileId) ||
    findProfile(global, global.activeId) ||
    global.profiles[0] ||
    null;
  if (!selected) return null;
  const override = episodeBrand.override || {};
  return {
    ...selected,
    ...Object.fromEntries(
      Object.entries(override).filter(([, value]) => value !== undefined),
    ),
    id: selected.id,
  };
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function containsTerm(text, term) {
  if (!text || !term) return false;
  if (/^[\p{L}\p{N}]+$/u.test(term)) {
    const pattern = new RegExp(
      `(?:^|[^\\p{L}\\p{N}])${escapeRegExp(term)}(?:$|[^\\p{L}\\p{N}])`,
      "iu",
    );
    return pattern.test(text);
  }
  return text.toLowerCase().includes(term.toLowerCase());
}

function dictionaryMismatch(text, term) {
  if (!text || !term || !containsTerm(text, term)) return false;
  return !text.includes(term);
}

function inCut(episode, cue) {
  if (!episode.starts) return false;
  return CHANNELS.some((key) =>
    keptSpans(episode, key).some(
      (span) => cue.end > span.start && cue.start < span.end,
    ),
  );
}

function auditEpisode(episode, profile) {
  if (!profile) return [];
  const findings = [];
  const push = (kind, term, field, text, extra = {}) => {
    findings.push({ kind, term, field, text, ...extra });
  };
  const scan = (text, field, extra = {}) => {
    for (const term of profile.banned) {
      if (containsTerm(text, term)) push("banned", term, field, text, extra);
    }
    for (const term of profile.terms) {
      if (dictionaryMismatch(text, term))
        push("dictionary", term, field, text, extra);
    }
  };
  scan(episode.name || "", "name");
  for (const channel of CHANNELS) {
    const output = episode.outputs?.[channel];
    if (!output) continue;
    scan(output.title || "", "title", { channel });
    scan(output.post || "", "post", { channel });
  }
  for (const cue of episode.cues || []) {
    if (!inCut(episode, cue)) continue;
    scan(cue.text || "", "caption", { start: cue.start, end: cue.end });
  }
  return findings;
}

function styleOf(profile) {
  return {
    font: FONTS.includes(profile?.font) ? profile.font : "Studio",
    color: profile?.colors?.[0] || DEFAULT_COLOR,
    backing: profile?.colors?.[1] || DEFAULT_BACKING,
  };
}

function snapshot(db, episode, actor) {
  const id = episodeId(episode);
  const global = readGlobal(db);
  const local = readEpisodeBrand(db, id);
  const resolved = resolve(global.value, local.value);
  return {
    version: global.version,
    episodeVersion: local.version,
    profiles: global.value.profiles,
    activeId: global.value.activeId,
    profileId: local.value.profileId,
    override: local.value.override,
    resolved,
    style: styleOf(resolved),
    audit: auditEpisode(episode, resolved),
    canEdit: actor.role !== "reviewer",
  };
}

function writeGlobal(db, version, value) {
  return db.write(SECTION, "global", version, value);
}

function writeEpisode(db, id, version, value) {
  return db.write(SECTION, id, version, value);
}

function transact(db, fn) {
  return typeof db.transaction === "function" ? db.transaction(fn) : fn();
}

function stamp(profile, actor, now) {
  return { ...profile, updatedAt: now, updatedBy: actor.id };
}

function fieldsFrom(input) {
  return parse(profileInput, {
    name: input.name,
    logo: input.logo,
    tone: input.tone,
    colors: input.colors,
    font: input.font,
    terms: input.terms,
    banned: input.banned,
  });
}

export async function handle({ action, input, episode, actor, db, now }) {
  actor = actorOf(actor);
  now = nowStamp(now);
  if (!db || typeof db.read !== "function" || typeof db.write !== "function")
    fail("Brand storage is unavailable.");
  if (input == null) input = {};
  if (typeof input !== "object" || Array.isArray(input)) fail("Invalid input.");
  const id = episodeId(episode);

  if (action === "read") {
    parse(emptyInput, input);
    return snapshot(db, episode, actor);
  }

  requireEdit(actor);

  if (action === "create") {
    const body = parse(createInput, input);
    return transact(db, () => {
      const global = readGlobal(db);
      if (global.version !== body.version)
        fail("Brand data changed. Reload and try again.", 409);
      if (global.value.profiles.length >= MAX_PROFILES)
        fail("Brand profile limit reached.");
      const profile = stamp(
        {
          id: randomUUID(),
          name: body.name,
          logo: "",
          tone: "",
          colors: body.colors ?? [DEFAULT_COLOR, DEFAULT_BACKING],
          font: body.font ?? "Studio",
          terms: [],
          banned: [],
        },
        actor,
        now,
      );
      const profiles = [...global.value.profiles, profile];
      writeGlobal(db, global.version, {
        profiles,
        activeId: global.value.activeId || profile.id,
      });
      if (body.episodeVersion !== undefined) {
        const local = readEpisodeBrand(db, id);
        if (local.version !== body.episodeVersion)
          fail("Brand data changed. Reload and try again.", 409);
        writeEpisode(db, id, local.version, {
          profileId: profile.id,
          override: null,
        });
      }
      return snapshot(db, episode, actor);
    });
  }

  if (action === "save") {
    const body = parse(saveInput, input);
    const fields = fieldsFrom(body);
    return transact(db, () => {
      const global = readGlobal(db);
      const local = readEpisodeBrand(db, id);
      if (local.version !== body.episodeVersion)
        fail("Brand data changed. Reload and try again.", 409);
      const current = findProfile(global.value, body.id);
      const detached =
        local.value.profileId === body.id && local.value.override;
      if (!current && !(body.scope === "episode" && detached))
        fail("Unknown brand profile.");
      if (body.scope === "episode") {
        writeEpisode(db, id, local.version, {
          profileId: body.id,
          override: fields,
        });
        return snapshot(db, episode, actor);
      }
      if (body.version === undefined) fail("A version is required.");
      if (global.version !== body.version)
        fail("Brand data changed. Reload and try again.", 409);
      const profiles = global.value.profiles.map((profile) =>
        profile.id === body.id
          ? stamp({ ...profile, ...fields }, actor, now)
          : profile,
      );
      writeGlobal(db, global.version, {
        profiles,
        activeId: global.value.activeId,
      });
      writeEpisode(db, id, local.version, {
        profileId: body.id,
        override: null,
      });
      return snapshot(db, episode, actor);
    });
  }

  if (action === "select") {
    const body = parse(selectInput, input);
    return transact(db, () => {
      const global = readGlobal(db);
      const local = readEpisodeBrand(db, id);
      if (local.version !== body.episodeVersion)
        fail("Brand data changed. Reload and try again.", 409);
      if (body.profileId && !findProfile(global.value, body.profileId))
        fail("Unknown brand profile.");
      writeEpisode(db, id, local.version, {
        profileId: body.profileId,
        override: null,
      });
      return snapshot(db, episode, actor);
    });
  }

  if (action === "activate") {
    const body = parse(activateInput, input);
    return transact(db, () => {
      const global = readGlobal(db);
      if (global.version !== body.version)
        fail("Brand data changed. Reload and try again.", 409);
      if (!findProfile(global.value, body.id)) fail("Unknown brand profile.");
      writeGlobal(db, global.version, {
        profiles: global.value.profiles,
        activeId: body.id,
      });
      return snapshot(db, episode, actor);
    });
  }

  if (action === "delete") {
    const body = parse(deleteInput, input);
    return transact(db, () => {
      const global = readGlobal(db);
      if (global.version !== body.version)
        fail("Brand data changed. Reload and try again.", 409);
      if (!findProfile(global.value, body.id)) fail("Unknown brand profile.");
      const profiles = global.value.profiles.filter(
        (profile) => profile.id !== body.id,
      );
      const activeId =
        global.value.activeId === body.id
          ? profiles[0]?.id || null
          : global.value.activeId;
      writeGlobal(db, global.version, { profiles, activeId });
      if (typeof db.list === "function") {
        for (const row of db.list(SECTION)) {
          if (row.scope === "global" || !row.value) continue;
          if (row.value.profileId !== body.id) continue;
          writeEpisode(db, row.scope, row.version, {
            profileId: null,
            override: null,
          });
        }
      } else {
        const local = readEpisodeBrand(db, id);
        if (local.value.profileId === body.id)
          writeEpisode(db, id, local.version, {
            profileId: null,
            override: null,
          });
      }
      return snapshot(db, episode, actor);
    });
  }

  fail("Unknown action.");
}
