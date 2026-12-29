import { clearedFor } from "./rights.js";
import {
  confirmedDelivery,
  consentFor,
  consentSchema,
  contentHash,
  contentIndex,
  contentSchema,
  linked,
  matchesCurrent,
  routeOf,
  sameAccount,
  unresolvedStatus,
  IN_FLIGHT,
} from "./delivery-identity.js";
import { randomUUID } from "node:crypto";
import { z } from "zod";

const SECTION = "calendar";
const CHANNELS = ["tiktok", "youtube", "x", "instagram"];
const KINDS = ["draft", "reminder", "rehearsal"];
const STATUSES = [
  "draft",
  "reminder",
  "rehearsal",
  "review",
  "cancelled",
  "completed",
  "rehearsed",
];
const OPEN = new Set(["draft", "reminder", "rehearsal", "review"]);
const TERMINAL = new Set(["cancelled", "completed", "rehearsed"]);
const ROUTES = ["manual", "buffer", "direct"];
const ROLES = ["owner", "editor", "reviewer"];
const MAX_ENTRIES = 200;
const PRIVACY = {
  tiktok: [
    "public",
    "friends",
    "private",
    "PUBLIC_TO_EVERYONE",
    "MUTUAL_FOLLOW_FRIENDS",
    "FOLLOWER_OF_CREATOR",
    "SELF_ONLY",
  ],
  instagram: ["public", "private"],
  youtube: ["public", "unlisted", "private"],
  x: ["public", "protected"],
};

const uuid = z.uuid().lowercase();
const versionSchema = z.int().nonnegative();
const revisionSchema = z.int().nonnegative();
const channelSchema = z.enum(CHANNELS);
const kindSchema = z.enum(KINDS);
const statusSchema = z.enum(STATUSES);
const roleSchema = z.enum(ROLES);
const nowSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/);
const localSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Use a local date and time.");
const zoneSchema = z.string().min(1).max(80);
const offsetSchema = z
  .int()
  .min(-14 * 60)
  .max(14 * 60);
const accountIdSchema = uuid;
const bytesSchema = z
  .int()
  .min(0)
  .max(8 * 1024 * 1024 * 1024)
  .nullable();
const noteSchema = z
  .string()
  .max(240)
  .refine(
    (value) => !/[\x00-\x1f\x7f]/.test(value),
    "Remove control characters.",
  );

const actorSchema = z.strictObject({
  id: z.string().min(1).max(80).regex(/\S/),
  role: roleSchema,
});
const episodeSchema = z
  .object({
    id: uuid,
    revision: revisionSchema,
    outputs: z.record(
      z.string(),
      z.object({ approved: z.boolean() }).passthrough(),
    ),
  })
  .passthrough();
const settingsSchema = z.strictObject({
  privacy: z.string().min(1).max(40),
  comments: z.boolean(),
  duet: z.boolean(),
  stitch: z.boolean(),
  madeForKids: z.boolean(),
  disclosure: z.boolean(),
  nativeFinish: z.boolean(),
});
const entrySchema = z.strictObject({
  id: uuid,
  kind: kindSchema,
  channel: channelSchema,
  accountId: accountIdSchema.nullable(),
  revision: revisionSchema,
  scheduledAt: nowSchema,
  local: localSchema,
  localDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  localTime: z.string().regex(/^\d{2}:\d{2}$/),
  timeZone: zoneSchema,
  offsetMinutes: offsetSchema,
  utcOffset: z.string().regex(/^[+-]\d{2}:\d{2}$/),
  status: statusSchema,
  confirmed: z.boolean(),
  confirmedBy: z.string().min(1).max(80).nullable(),
  confirmedAt: nowSchema.nullable(),
  note: noteSchema,
  settings: settingsSchema.nullable(),
  bytes: bytesSchema,
  dryRun: z.boolean(),
  delivered: z.literal(false),
  inconclusive: z.boolean(),
  issues: z.array(z.string().max(240)).max(40),
  reminders: z.array(z.string().max(240)).max(40),
  previous: z
    .strictObject({
      scheduledAt: nowSchema,
      local: localSchema,
      timeZone: zoneSchema,
      offsetMinutes: offsetSchema,
      utcOffset: z.string().regex(/^[+-]\d{2}:\d{2}$/),
    })
    .nullable(),
  createdAt: nowSchema,
  updatedAt: nowSchema,
  // Absent on records written before deliveries had a stable identity.
  content: contentSchema.optional(),
  consent: consentSchema.nullable().optional(),
  completedAt: nowSchema.nullable().optional(),
  completedBy: z.string().min(1).max(80).nullable().optional(),
});
const valueSchema = z.strictObject({
  entries: z.array(entrySchema).max(MAX_ENTRIES),
});

const readInput = z.strictObject({
  timeZone: zoneSchema.optional(),
});
const resolveInput = z.strictObject({
  local: localSchema,
  timeZone: zoneSchema,
  offsetMinutes: offsetSchema.optional(),
});
const checkInput = z.strictObject({
  channel: channelSchema,
  accountId: accountIdSchema,
  revision: revisionSchema,
  settings: settingsSchema,
  bytes: bytesSchema.optional(),
});
const writeBase = {
  version: versionSchema,
  revision: revisionSchema,
};
const createInput = z.strictObject({
  ...writeBase,
  kind: kindSchema,
  channel: channelSchema,
  accountId: accountIdSchema.optional(),
  local: localSchema,
  timeZone: zoneSchema,
  offsetMinutes: offsetSchema.optional(),
  note: noteSchema.optional(),
  settings: settingsSchema.optional(),
  bytes: bytesSchema.optional(),
  confirm: z.boolean().optional(),
  id: uuid.optional(),
});
export const draftEntriesSchema = z
  .array(
    createInput.pick({
      channel: true,
      local: true,
      timeZone: true,
      offsetMinutes: true,
      note: true,
    }),
  )
  .min(1)
  .max(4);
const draftBatch = z.strictObject({
  ...writeBase,
  entries: draftEntriesSchema,
});
const moveInput = z.strictObject({
  ...writeBase,
  id: uuid,
  local: localSchema,
  timeZone: zoneSchema,
  offsetMinutes: offsetSchema.optional(),
  confirm: z.literal(true),
});
const idConfirm = z.strictObject({
  ...writeBase,
  id: uuid,
  confirm: z.literal(true),
});
const cancelInput = z.strictObject({
  version: versionSchema,
  id: uuid,
});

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

function cleanText(value, field) {
  const next = typeof value === "string" ? value.trim() : "";
  if (looksLikePath(next))
    fail("Store a citation, not a file path, in " + field + ".");
  if (looksLikeSecret(next))
    fail("Do not store keys or tokens in " + field + ".");
  return next;
}

function pad(n) {
  return String(n).padStart(2, "0");
}

function formatOffset(minutes) {
  const sign = minutes >= 0 ? "+" : "-";
  const abs = Math.abs(minutes);
  return sign + pad(Math.floor(abs / 60)) + ":" + pad(abs % 60);
}

function assertZone(timeZone) {
  try {
    Intl.DateTimeFormat("en-US", { timeZone }).format(new Date());
  } catch {
    fail("Choose a valid IANA time zone.");
  }
}

function partsAt(ms, timeZone) {
  const bag = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(new Date(ms))
      .map((part) => [part.type, part.value]),
  );
  return {
    year: Number(bag.year),
    month: Number(bag.month),
    day: Number(bag.day),
    hour: Number(bag.hour),
    minute: Number(bag.minute),
    second: Number(bag.second),
  };
}

function wallKey(parts) {
  return (
    parts.year +
    "-" +
    pad(parts.month) +
    "-" +
    pad(parts.day) +
    "T" +
    pad(parts.hour) +
    ":" +
    pad(parts.minute)
  );
}

function offsetMinutesAt(ms, timeZone) {
  const parts = partsAt(ms, timeZone);
  const asUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  return Math.round((asUtc - ms) / 60000);
}

function candidates(local, timeZone) {
  assertZone(timeZone);
  const [date, time] = local.split("T");
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day ||
    hour > 23 ||
    minute > 59
  )
    fail("Use a valid local date and time.");
  const naive = Date.UTC(year, month - 1, day, hour, minute, 0);
  const offsets = new Set();
  // ponytail: 15-minute offset scan over ±48h; upgrade to Temporal once Node ships it.
  for (let delta = -48 * 4; delta <= 48 * 4; delta++)
    offsets.add(offsetMinutesAt(naive + delta * 15 * 60000, timeZone));
  const matches = [];
  for (const offsetMinutes of offsets) {
    const utc = naive - offsetMinutes * 60000;
    if (wallKey(partsAt(utc, timeZone)) === local)
      matches.push({
        utc,
        offsetMinutes,
        utcOffset: formatOffset(offsetMinutes),
      });
  }
  matches.sort((a, b) => a.utc - b.utc);
  return matches.filter(
    (match, index) => index === 0 || match.utc !== matches[index - 1].utc,
  );
}

function resolveLocal(local, timeZone, offsetMinutes, now) {
  const matches = candidates(local, timeZone);
  if (!matches.length)
    fail(
      "That local time does not exist in the chosen zone. Pick another time.",
    );
  if (matches.length > 1 && offsetMinutes === undefined)
    fail("That local time is ambiguous. Choose which UTC offset to keep.");
  const chosen =
    offsetMinutes === undefined
      ? matches[0]
      : matches.find((match) => match.offsetMinutes === offsetMinutes);
  if (!chosen) fail("That UTC offset does not match the local time and zone.");
  if (chosen.utc <= Date.parse(now)) fail("Choose a future local time.");
  const [localDate, localTime] = local.split("T");
  return {
    scheduledAt: new Date(chosen.utc).toISOString(),
    local,
    localDate,
    localTime,
    timeZone,
    offsetMinutes: chosen.offsetMinutes,
    utcOffset: chosen.utcOffset,
    ambiguous: matches.length > 1,
    choices: matches.map((match) => ({
      scheduledAt: new Date(match.utc).toISOString(),
      offsetMinutes: match.offsetMinutes,
      utcOffset: match.utcOffset,
    })),
  };
}

function emptyValue() {
  return { entries: [] };
}

function snapshot(db, episodeId) {
  const record = db.read(SECTION, episodeId);
  if (!record || typeof record !== "object")
    fail("Workspace store unavailable.");
  const version = versionSchema.parse(record.version);
  if (record.value == null) return { version, value: emptyValue() };
  return {
    version,
    value: parse(valueSchema, record.value, "Invalid calendar."),
  };
}

function readAccounts(db) {
  const record = db.read("accounts", "global");
  const list = record?.value?.accounts;
  if (!Array.isArray(list)) return [];
  return list.filter(
    (account) =>
      account &&
      typeof account === "object" &&
      typeof account.id === "string" &&
      CHANNELS.includes(account.channel),
  );
}

function readRights(db, episodeId) {
  const value = db.read("rights", episodeId)?.value;
  return {
    cleared: value?.cleared === true,
    items: Array.isArray(value?.items) ? value.items : [],
  };
}

function approvalsOf(episode) {
  return Object.fromEntries(
    CHANNELS.map((channel) => [
      channel,
      episode.outputs?.[channel]?.approved === true,
    ]),
  );
}

function privacyChoices(account, channel) {
  const defaults = PRIVACY[channel] || [];
  const recorded = Array.isArray(account?.privacyOptions)
    ? account.privacyOptions.filter(
        (value) => typeof value === "string" && value,
      )
    : [];
  return [...new Set([...defaults, ...recorded])];
}

function requirePrivacy(account, channel, privacy) {
  if (!privacyChoices(account, channel).includes(privacy))
    fail("Choose a privacy value for this destination.");
}

function findAccount(accounts, accountId, channel) {
  const account = accounts.find((entry) => entry.id === accountId);
  if (!account) fail("Unknown account.");
  if (account.channel !== channel)
    fail("That account belongs to another destination.");
  if (account.active === false) fail("That account is inactive.");
  if (account.route && !ROUTES.includes(account.route))
    fail("Unknown account route.");
  return account;
}

function requireRole(actor, allowed, message) {
  if (!allowed.includes(actor.role)) fail(message, 403);
}

function requireVersion(record, version) {
  if (record.version !== version)
    fail("Calendar changed. Reload the latest version.", 409);
}

function requireRevision(episode, revision) {
  if (episode.revision !== revision)
    fail("Episode changed. Reload the current revision.", 409);
}

function occupying(entries) {
  return entries.filter((entry) => OPEN.has(entry.status));
}

function duplicateOf(entries, next, ignoreId) {
  return occupying(entries).find(
    (entry) =>
      entry.id !== ignoreId &&
      entry.channel === next.channel &&
      entry.accountId === next.accountId &&
      entry.scheduledAt === next.scheduledAt,
  );
}

// The calendar only reads rehearsal attempts, to agree with them.
function readAttempts(db, episodeId) {
  const attempts = db.read("rehearsal", episodeId)?.value?.attempts;
  return Array.isArray(attempts) ? attempts : [];
}

// How the rehearsal attempts started from one appointment stand.
function attemptState(attempts, entry) {
  const mine = attempts.filter((attempt) => linked(attempt, entry));
  const statuses = mine.map(unresolvedStatus);
  if (statuses.includes("ambiguous")) return "ambiguous";
  if (statuses.includes("confirmed")) return "confirmed";
  if (statuses.some((status) => IN_FLIGHT.has(status) || status === "outdated"))
    return "pending";
  return statuses.at(-1) === "rejected" ? "rejected" : null;
}

function requireResolved(attempts, entry, verb) {
  const state = attemptState(attempts, entry);
  if (state === "ambiguous")
    fail("Reconcile the ambiguous attempt before " + verb + " this entry.");
  if (state === "confirmed")
    fail(
      "This delivery is already confirmed. Its appointment stays on record.",
    );
  return state;
}

async function deliveries(db, episode, entries, readRevision) {
  const attempts = readAttempts(db, episode.id);
  const index = await contentIndex(
    [...entries, ...attempts],
    episode,
    readRevision,
  );
  return { attempts, entries, index };
}

const REPEATED =
  "This exact delivery is already confirmed on this account. Change the content or choose another account.";

function requireNewDelivery(known, episode, entry) {
  if (entry.kind === "draft") return;
  if (
    confirmedDelivery({
      ...known,
      episode,
      channel: entry.channel,
      accountId: entry.accountId,
      kind: entry.kind,
      ignoreEntry: entry.id,
    })
  )
    fail(REPEATED);
}

function presentEntry(entry, episode, now, known, accounts) {
  const state = attemptState(known.attempts, entry);
  const open = OPEN.has(entry.status);
  const confirmed = open && state === "confirmed";
  const pending = open && !confirmed;
  const account = accounts.find((item) => item.id === entry.accountId);
  const stale = !TERMINAL.has(entry.status)
    ? !matchesCurrent(entry, known.index, episode)
    : false;
  const overdue = pending && Date.parse(entry.scheduledAt) <= Date.parse(now);
  // A reminder records a manual post, whatever the profile's route is now.
  const rerouted =
    entry.kind === "rehearsal" &&
    !!entry.consent &&
    !!account &&
    routeOf(account) !== entry.consent.route;
  const repeated =
    pending &&
    entry.kind !== "draft" &&
    confirmedDelivery({
      ...known,
      episode,
      channel: entry.channel,
      accountId: entry.accountId,
      kind: entry.kind,
      ignoreEntry: entry.id,
    });
  const reason = !pending
    ? null
    : state === "ambiguous"
      ? "ambiguous"
      : repeated
        ? "repeated"
        : stale
          ? "content"
          : rerouted
            ? "account"
            : overdue
              ? "overdue"
              : entry.inconclusive
                ? "inconclusive"
                : null;
  const review = pending && (!!reason || entry.status === "review");
  return {
    ...entry,
    delivered: false,
    stale: pending && stale,
    overdue,
    review,
    reason,
    attempt: state,
    displayStatus: review ? "review" : confirmed ? "rehearsed" : entry.status,
    canMove:
      !TERMINAL.has(entry.status) &&
      !["ambiguous", "confirmed"].includes(state),
    canCancel: open && !["ambiguous", "confirmed"].includes(state),
    canComplete:
      open &&
      entry.kind !== "draft" &&
      !stale &&
      !repeated &&
      !rerouted &&
      !["ambiguous", "confirmed", "pending"].includes(state) &&
      (entry.kind !== "rehearsal" || state !== "rejected"),
    label:
      entry.kind === "rehearsal"
        ? "Local rehearsal"
        : entry.kind === "reminder"
          ? "Manual reminder"
          : "Planning draft",
  };
}

async function present(
  version,
  value,
  episode,
  db,
  now,
  timeZone,
  readRevision,
) {
  const accounts = readAccounts(db);
  const rights = readRights(db, episode.id);
  const known = await deliveries(db, episode, value.entries, readRevision);
  return {
    version,
    revision: episode.revision,
    now,
    timeZone: timeZone || "UTC",
    entries: value.entries
      .map((entry) => presentEntry(entry, episode, now, known, accounts))
      .sort(
        (a, b) =>
          a.scheduledAt.localeCompare(b.scheduledAt) ||
          a.id.localeCompare(b.id),
      ),
    accounts: accounts.map((account) => ({
      id: account.id,
      channel: account.channel,
      label: typeof account.label === "string" ? account.label : account.id,
      route: ROUTES.includes(account.route) ? account.route : "manual",
      active: account.active !== false,
      privacyOptions: Array.isArray(account.privacyOptions)
        ? account.privacyOptions.filter(
            (value) => typeof value === "string" && value,
          )
        : [],
    })),
    rights: { cleared: rights.cleared },
    approvals: approvalsOf(episode),
    channels: CHANNELS,
  };
}

async function loadPreflight() {
  try {
    const mod = await import("./accounts.js");
    return typeof mod.preflight === "function" ? mod.preflight : null;
  } catch (error) {
    if (error?.code === "ERR_MODULE_NOT_FOUND") return null;
    throw error;
  }
}

function pendingCount(entries, accountId) {
  return occupying(entries).filter((entry) => entry.accountId === accountId)
    .length;
}

async function runChecks({ account, episode, settings, entries, now, bytes }) {
  const issues = [];
  const reminders = [];
  if (episode.outputs?.[account.channel]?.approved !== true)
    issues.push("Approve this destination before a delivery rehearsal.");
  const preflight = await loadPreflight();
  if (!preflight) {
    return {
      ready: false,
      inconclusive: true,
      issues: [...issues, "Account preflight is unavailable."],
      reminders,
    };
  }
  let result;
  try {
    result = preflight({
      account,
      episode,
      settings,
      bytes: bytes ?? null,
      pending: pendingCount(entries, account.id),
      now,
    });
  } catch (error) {
    return {
      ready: false,
      inconclusive: true,
      issues: [...issues, error?.message || "Account preflight failed."],
      reminders,
    };
  }
  if (
    !result ||
    typeof result.ready !== "boolean" ||
    !Array.isArray(result.issues) ||
    !Array.isArray(result.reminders)
  ) {
    return {
      ready: false,
      inconclusive: true,
      issues: [...issues, "Account preflight returned an inconclusive result."],
      reminders,
    };
  }
  return {
    ready: result.ready === true && issues.length === 0,
    inconclusive: false,
    issues: [...issues, ...result.issues.map(String)].slice(0, 40),
    reminders: result.reminders.map(String).slice(0, 40),
  };
}

function write(db, episodeId, version, value) {
  return db.write(SECTION, episodeId, version, valueSchema.parse(value));
}

function findEntry(entries, id) {
  const entry = entries.find((item) => item.id === id);
  if (!entry) fail("Unknown calendar entry.");
  return entry;
}

function allocateId(entries, requested) {
  if (!requested) return { id: randomUUID(), replace: false };
  const existing = entries.find((entry) => entry.id === requested);
  if (!existing) return { id: requested, replace: false };
  if (existing.status !== "cancelled") fail("That entry id is already in use.");
  return { id: requested, replace: true };
}

function confirmation(actor, now, required) {
  if (!required)
    return { confirmed: false, confirmedBy: null, confirmedAt: null };
  return { confirmed: true, confirmedBy: actor.id, confirmedAt: now };
}

// The agent view deliberately omits credential metadata, notes and approvals.
// A batch reserves no account and never authorizes or schedules an upload.
function publicPlan(record, episode) {
  return {
    id: episode.id,
    revision: episode.revision,
    calendarVersion: record.version,
    slots: occupying(record.value.entries).map(
      ({ channel, revision, scheduledAt, timeZone, kind }) => ({
        channel,
        revision,
        scheduledAt,
        timeZone,
        kind,
      }),
    ),
  };
}

export function readDraftPlan(db, episode) {
  return publicPlan(snapshot(db, episode.id), episode);
}

export function appendDrafts(db, episode, input, now) {
  const body = parse(draftBatch, input, "Choose one to four draft entries.");
  const record = snapshot(db, episode.id);
  requireVersion(record, body.version);
  requireRevision(episode, body.revision);
  now = parse(nowSchema, now, "Use an ISO 8601 UTC timestamp.");
  if (record.value.entries.length + body.entries.length > MAX_ENTRIES)
    fail("Calendar is full.");
  const entries = [...record.value.entries];
  const channels = new Set();
  for (const item of body.entries) {
    if (channels.has(item.channel))
      fail("Choose each destination once per batch.");
    channels.add(item.channel);
    const { choices, ambiguous, ...when } = resolveLocal(
      item.local,
      item.timeZone,
      item.offsetMinutes,
      now,
    );
    const entry = {
      id: randomUUID(),
      channel: item.channel,
      revision: episode.revision,
      ...when,
      note: cleanText(item.note ?? "", "note"),
      status: "draft",
      kind: "draft",
      accountId: null,
      confirmed: false,
      confirmedAt: null,
      confirmedBy: null,
      settings: null,
      bytes: null,
      dryRun: false,
      delivered: false,
      inconclusive: false,
      issues: [],
      reminders: [],
      previous: null,
      createdAt: now,
      updatedAt: now,
      content: contentHash(episode, item.channel),
    };
    if (duplicateOf(entries, entry, null))
      fail("That destination already has an entry at this time.");
    entries.push(entry);
  }
  return publicPlan(
    write(db, episode.id, record.version, { entries }),
    episode,
  );
}

export async function handle({
  action,
  input,
  episode,
  actor,
  db,
  now,
  readRevision,
}) {
  if (!db || typeof db.read !== "function" || typeof db.write !== "function")
    fail("Workspace store unavailable.");
  actor = parse(actorSchema, actor, "Invalid actor.");
  episode = parse(episodeSchema, episode, "Invalid episode.");
  now = parse(nowSchema, now, "Use an ISO 8601 UTC timestamp.");
  if (looksLikePath(actor.id) || looksLikeSecret(actor.id))
    fail("Invalid actor.");

  const record = snapshot(db, episode.id);

  if (action === "read") {
    const body = parse(readInput, input ?? {}, "Invalid calendar read.");
    if (body.timeZone) assertZone(body.timeZone);
    return present(
      record.version,
      record.value,
      episode,
      db,
      now,
      body.timeZone,
      readRevision,
    );
  }

  if (action === "resolve") {
    const body = parse(resolveInput, input, "Invalid local time.");
    const matches = candidates(body.local, body.timeZone);
    if (!matches.length)
      return {
        ok: false,
        reason: "nonexistent",
        local: body.local,
        timeZone: body.timeZone,
        choices: [],
      };
    if (matches.length > 1 && body.offsetMinutes === undefined)
      return {
        ok: false,
        reason: "ambiguous",
        local: body.local,
        timeZone: body.timeZone,
        choices: matches.map((match) => ({
          scheduledAt: new Date(match.utc).toISOString(),
          offsetMinutes: match.offsetMinutes,
          utcOffset: match.utcOffset,
        })),
      };
    const resolved = resolveLocal(
      body.local,
      body.timeZone,
      body.offsetMinutes,
      now,
    );
    return { ok: true, reason: null, ...resolved };
  }

  if (action === "check") {
    requireRole(
      actor,
      ["owner"],
      "Only an owner can check a delivery rehearsal.",
    );
    const body = parse(checkInput, input, "Invalid rehearsal check.");
    requireRevision(episode, body.revision);
    const account = findAccount(readAccounts(db), body.accountId, body.channel);
    requirePrivacy(account, body.channel, body.settings.privacy);
    const rights = readRights(db, episode.id);
    const checks = await runChecks({
      account,
      episode,
      settings: body.settings,
      entries: record.value.entries,
      now,
      bytes: body.bytes,
    });
    const allowed = clearedFor(rights, body.channel);
    if (!allowed)
      checks.issues.unshift("Clear rights before a delivery rehearsal.");
    return {
      channel: body.channel,
      accountId: body.accountId,
      revision: body.revision,
      approved: episode.outputs?.[body.channel]?.approved === true,
      rightsCleared: allowed,
      account: {
        id: account.id,
        channel: account.channel,
        label: typeof account.label === "string" ? account.label : account.id,
        route: ROUTES.includes(account.route) ? account.route : "manual",
      },
      ready: checks.ready && allowed,
      inconclusive: checks.inconclusive,
      issues: [...new Set(checks.issues)],
      reminders: checks.reminders,
      dryRun: true,
      delivered: false,
    };
  }

  if (action === "drafts") {
    requireRole(
      actor,
      ["owner", "editor"],
      "Only an owner or editor can plan the calendar.",
    );
    return appendDrafts(db, episode, input, now);
  }
  if (action === "create") {
    requireRole(
      actor,
      ["owner", "editor"],
      "Only an owner or editor can plan the calendar.",
    );
    const body = parse(createInput, input, "Invalid calendar entry.");
    requireVersion(record, body.version);
    requireRevision(episode, body.revision);
    if (record.value.entries.length >= MAX_ENTRIES && !body.id)
      fail("Calendar is full.");
    const note = cleanText(body.note ?? "", "note");
    const when = resolveLocal(
      body.local,
      body.timeZone,
      body.offsetMinutes,
      now,
    );
    const accounts = readAccounts(db);
    let account = null;
    if (body.kind !== "draft" && !body.accountId) fail("Choose an account.");
    if (body.accountId)
      account = findAccount(accounts, body.accountId, body.channel);

    if (body.kind === "rehearsal") {
      requireRole(
        actor,
        ["owner"],
        "Only an owner can plan a delivery rehearsal.",
      );
      if (body.confirm !== true) fail("Confirm the local rehearsal.");
      if (!body.settings) fail("Choose privacy and destination settings.");
      requirePrivacy(account, body.channel, body.settings.privacy);
      if (episode.outputs?.[body.channel]?.approved !== true)
        fail("Approve this destination before a delivery rehearsal.");
      if (!clearedFor(readRights(db, episode.id), body.channel))
        fail("Clear rights before a delivery rehearsal.");
    } else if (body.kind === "reminder" && body.confirm !== true) {
      fail("Confirm the manual reminder.");
    }

    const slot = allocateId(record.value.entries, body.id);
    const known = await deliveries(
      db,
      episode,
      record.value.entries,
      readRevision,
    );
    if (
      slot.replace &&
      known.attempts.some((attempt) => attempt.consent?.calendarId === slot.id)
    )
      fail("That entry id belongs to an earlier rehearsal. Use a new entry.");
    if (record.value.entries.length >= MAX_ENTRIES && !slot.replace)
      fail("Calendar is full.");

    let status = body.kind;
    let inconclusive = false;
    let issues = [];
    let reminders = [];
    if (body.kind === "rehearsal") {
      const checks = await runChecks({
        account,
        episode,
        settings: body.settings,
        entries: record.value.entries,
        now,
        bytes: body.bytes,
      });
      issues = checks.issues;
      reminders = checks.reminders;
      if (checks.inconclusive) {
        status = "review";
        inconclusive = true;
      } else if (!checks.ready) {
        fail(checks.issues[0] || "This account is not ready for a rehearsal.");
      }
    }

    const entry = {
      id: slot.id,
      kind: body.kind,
      channel: body.channel,
      accountId: account?.id ?? null,
      revision: episode.revision,
      scheduledAt: when.scheduledAt,
      local: when.local,
      localDate: when.localDate,
      localTime: when.localTime,
      timeZone: when.timeZone,
      offsetMinutes: when.offsetMinutes,
      utcOffset: when.utcOffset,
      status,
      ...confirmation(actor, now, body.kind !== "draft"),
      note,
      settings: body.kind === "rehearsal" ? body.settings : null,
      bytes: body.kind === "rehearsal" ? (body.bytes ?? null) : null,
      dryRun: body.kind === "rehearsal",
      delivered: false,
      inconclusive,
      issues,
      reminders,
      previous: null,
      createdAt: now,
      updatedAt: now,
      content: contentHash(episode, body.channel),
      consent:
        body.kind === "draft"
          ? null
          : consentFor({
              episode,
              channel: body.channel,
              actor,
              now,
              account,
              settings: body.kind === "rehearsal" ? body.settings : null,
              scheduledAt: when.scheduledAt,
              timeZone: when.timeZone,
              calendarId: slot.id,
            }),
    };
    requireNewDelivery(known, episode, entry);
    if (duplicateOf(record.value.entries, entry, slot.replace ? slot.id : null))
      fail("That destination already has an entry at this time.");
    const entries = slot.replace
      ? record.value.entries.map((item) => (item.id === slot.id ? entry : item))
      : [...record.value.entries, entry];
    const saved = write(db, episode.id, record.version, { entries });
    return present(
      saved.version,
      saved.value,
      episode,
      db,
      now,
      undefined,
      readRevision,
    );
  }

  if (action === "move") {
    requireRole(
      actor,
      ["owner", "editor"],
      "Only an owner or editor can move calendar entries.",
    );
    const body = parse(moveInput, input, "Confirm the previous and new time.");
    requireVersion(record, body.version);
    requireRevision(episode, body.revision);
    const current = findEntry(record.value.entries, body.id);
    if (TERMINAL.has(current.status))
      fail("That entry can no longer be moved.");
    if (current.kind === "rehearsal")
      requireRole(
        actor,
        ["owner"],
        "Only an owner can move a delivery rehearsal.",
      );
    const known = await deliveries(
      db,
      episode,
      record.value.entries,
      readRevision,
    );
    requireResolved(known.attempts, current, "moving");
    const when = resolveLocal(
      body.local,
      body.timeZone,
      body.offsetMinutes,
      now,
    );
    const next = {
      ...current,
      revision: episode.revision,
      scheduledAt: when.scheduledAt,
      local: when.local,
      localDate: when.localDate,
      localTime: when.localTime,
      timeZone: when.timeZone,
      offsetMinutes: when.offsetMinutes,
      utcOffset: when.utcOffset,
      previous: {
        scheduledAt: current.scheduledAt,
        local: current.local,
        timeZone: current.timeZone,
        offsetMinutes: current.offsetMinutes,
        utcOffset: current.utcOffset,
      },
      confirmed: current.kind !== "draft",
      confirmedBy: current.kind !== "draft" ? actor.id : current.confirmedBy,
      confirmedAt: current.kind !== "draft" ? now : current.confirmedAt,
      updatedAt: now,
      content: contentHash(episode, current.channel),
    };
    // Moving authorizes the version and account on screen now, at the new time.
    if (current.kind !== "draft") {
      const account = findAccount(
        readAccounts(db),
        current.accountId,
        current.channel,
      );
      next.consent = consentFor({
        episode,
        channel: current.channel,
        actor,
        now,
        account,
        settings: current.kind === "rehearsal" ? current.settings : null,
        scheduledAt: when.scheduledAt,
        timeZone: when.timeZone,
        calendarId: current.id,
      });
    }
    requireNewDelivery(known, episode, next);
    if (current.kind === "rehearsal") {
      if (episode.outputs?.[current.channel]?.approved !== true)
        fail("Approve this destination before a delivery rehearsal.");
      if (!clearedFor(readRights(db, episode.id), current.channel))
        fail("Clear rights before a delivery rehearsal.");
      const account = findAccount(
        readAccounts(db),
        current.accountId,
        current.channel,
      );
      const checks = await runChecks({
        account,
        episode,
        settings: current.settings,
        entries: record.value.entries.filter(
          (entry) => entry.id !== current.id,
        ),
        now,
        bytes: current.bytes ?? null,
      });
      next.issues = checks.issues;
      next.reminders = checks.reminders;
      next.inconclusive = checks.inconclusive;
      if (checks.inconclusive) next.status = "review";
      else if (!checks.ready)
        fail(checks.issues[0] || "This account is not ready for a rehearsal.");
      else next.status = "rehearsal";
    } else if (current.status === "review") {
      next.status = current.kind;
      next.inconclusive = false;
    }
    if (duplicateOf(record.value.entries, next, current.id))
      fail("That destination already has an entry at this time.");
    const saved = write(db, episode.id, record.version, {
      entries: record.value.entries.map((entry) =>
        entry.id === current.id ? next : entry,
      ),
    });
    return present(
      saved.version,
      saved.value,
      episode,
      db,
      now,
      undefined,
      readRevision,
    );
  }

  if (action === "cancel") {
    requireRole(
      actor,
      ["owner", "editor"],
      "Only an owner or editor can cancel calendar entries.",
    );
    const body = parse(cancelInput, input, "Invalid cancel request.");
    requireVersion(record, body.version);
    const current = findEntry(record.value.entries, body.id);
    if (current.status === "cancelled")
      fail("That entry is already cancelled.");
    if (TERMINAL.has(current.status))
      fail("A closed delivery cannot be cancelled.");
    if (current.kind === "rehearsal")
      requireRole(
        actor,
        ["owner"],
        "Only an owner can cancel a delivery rehearsal.",
      );
    requireResolved(readAttempts(db, episode.id), current, "cancelling");
    const next = {
      ...current,
      status: "cancelled",
      updatedAt: now,
      delivered: false,
    };
    const saved = write(db, episode.id, record.version, {
      entries: record.value.entries.map((entry) =>
        entry.id === current.id ? next : entry,
      ),
    });
    return present(
      saved.version,
      saved.value,
      episode,
      db,
      now,
      undefined,
      readRevision,
    );
  }

  if (action === "complete") {
    requireRole(
      actor,
      ["owner", "editor"],
      "Only an owner or editor can complete calendar entries.",
    );
    const body = parse(idConfirm, input, "Confirm completion.");
    requireVersion(record, body.version);
    requireRevision(episode, body.revision);
    const current = findEntry(record.value.entries, body.id);
    if (current.kind === "draft")
      fail(
        "A planning draft is not a delivery. Convert it to a reminder or rehearsal first.",
      );
    if (TERMINAL.has(current.status)) fail("That entry is already closed.");
    const known = await deliveries(
      db,
      episode,
      record.value.entries,
      readRevision,
    );
    const state = requireResolved(known.attempts, current, "completing");
    if (
      state === "pending" ||
      (state === "rejected" && current.kind === "rehearsal")
    )
      fail("Close the attempt in Delivery rehearsal first.");
    if (
      known.attempts.some(
        (attempt) =>
          attempt.channel === current.channel &&
          sameAccount(attempt.accountId, current.accountId) &&
          unresolvedStatus(attempt) === "ambiguous",
      )
    )
      fail("Reconcile the ambiguous attempt before completing this entry.");
    if (!matchesCurrent(current, known.index, episode))
      fail(
        "The content changed. Review the current episode revision and authorize it again.",
      );
    requireNewDelivery(known, episode, current);
    if (current.kind === "rehearsal") {
      requireRole(
        actor,
        ["owner"],
        "Only an owner can confirm a delivery rehearsal.",
      );
      if (current.inconclusive)
        fail("This rehearsal is still inconclusive and stays in review.");
      if (!clearedFor(readRights(db, episode.id), current.channel))
        fail("Clear rights before a delivery rehearsal.");
      const account = findAccount(
        readAccounts(db),
        current.accountId,
        current.channel,
      );
      requirePrivacy(account, current.channel, current.settings?.privacy);
      if (current.consent && routeOf(account) !== current.consent.route)
        fail("The delivery route changed. Authorize this entry again.");
      const checks = await runChecks({
        account,
        episode,
        settings: current.settings,
        entries: record.value.entries.filter(
          (entry) => entry.id !== current.id,
        ),
        now,
        bytes: current.bytes ?? null,
      });
      if (!checks.ready || checks.inconclusive)
        fail(
          checks.issues[0] ||
            "Review current account permissions before confirming this rehearsal.",
        );
    }
    const next = {
      ...current,
      status: current.kind === "rehearsal" ? "rehearsed" : "completed",
      confirmed: true,
      confirmedBy: current.confirmedBy ?? actor.id,
      confirmedAt: current.confirmedAt ?? now,
      completedBy: actor.id,
      completedAt: now,
      content: contentHash(episode, current.channel),
      delivered: false,
      updatedAt: now,
    };
    const saved = write(db, episode.id, record.version, {
      entries: record.value.entries.map((entry) =>
        entry.id === current.id ? next : entry,
      ),
    });
    return present(
      saved.version,
      saved.value,
      episode,
      db,
      now,
      undefined,
      readRevision,
    );
  }

  fail("Unknown calendar action.");
}
