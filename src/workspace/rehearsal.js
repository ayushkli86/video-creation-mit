import { clearedFor } from "./rights.js";
import {
  confirmedDelivery,
  consentFor,
  consentSchema,
  contentHash,
  contentIndex,
  linked,
  matchesCurrent,
  routeOf,
  sameAccount,
  stable,
  unresolvedStatus,
  IN_FLIGHT,
} from "./delivery-identity.js";
import { preflight } from "./accounts.js";
import { randomUUID } from "node:crypto";
import { z } from "zod";

const SECTION = "rehearsal";
const CHANNELS = ["tiktok", "youtube", "x", "instagram"];
const ROUTES = ["manual", "buffer", "direct"];
const STATUSES = [
  "handoff",
  "upload-pending",
  "processing",
  "confirmed",
  "rejected",
  "ambiguous",
  "cancelled",
  "outdated",
];
const SCENARIOS = [
  "ok",
  "reject",
  "ambiguous",
  "pending-limit",
  "oversized",
  "expired",
  "cancel-fails",
];
const OBSERVED = [
  "confirmed",
  "rejected",
  "processing",
  "upload-pending",
  "handoff",
  "cancelled",
  "ambiguous",
];
const TIKTOK_PRIVACY = ["public", "friends", "private"];
const YOUTUBE_PRIVACY = ["public", "unlisted", "private"];
const MAX_ATTEMPTS = 48;
const MAX_REQUESTS = 200;
const MAX_HISTORY = 20;
const PENDING_LIMIT = 10;
const MAX_BUFFER_BYTES = 100 * 1024 * 1024;

const uuid = z.uuid().lowercase();
const versionSchema = z.int().nonnegative();
const channelSchema = z.enum(CHANNELS);
const roleSchema = z.enum(["owner", "editor", "reviewer"]);
const nowSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/);
const requestIdSchema = z.string().regex(/^[A-Za-z0-9._-]{8,80}$/);
const actorSchema = z.strictObject({
  id: z.string().min(1).max(80).regex(/\S/),
  role: roleSchema,
});
const outputSchema = z
  .object({
    title: z.string().max(120),
    post: z.string().max(5000),
    approved: z.boolean(),
  })
  .passthrough();
const episodeSchema = z
  .object({
    id: uuid,
    revision: versionSchema,
    outputs: z.object({
      tiktok: outputSchema,
      youtube: outputSchema,
      x: outputSchema,
      instagram: outputSchema,
    }),
  })
  .passthrough();
const historySchema = z.strictObject({
  at: nowSchema,
  status: z.enum(STATUSES),
  note: z.string().max(240),
  by: z.string().min(1).max(80).optional(),
});
const attemptSchema = z.strictObject({
  id: uuid,
  requestId: requestIdSchema,
  channel: channelSchema,
  revision: versionSchema,
  accountId: uuid.nullable(),
  accountLabel: z.string().max(80),
  route: z.enum(ROUTES),
  status: z.enum(STATUSES),
  privacy: z.string().max(16).nullable(),
  bytes: z.int().nonnegative().optional(),
  title: z.string().max(120),
  post: z.string().max(5000),
  scheduledAt: z.string().max(40).nullable(),
  timeZone: z.string().max(64).nullable(),
  approvedBy: z.string().min(1).max(80),
  startedAt: nowSchema,
  updatedAt: nowSchema,
  scenario: z.enum(SCENARIOS),
  reminder: z.string().max(160).nullable(),
  recoverable: z.boolean(),
  note: z.string().max(240),
  tries: z.int().min(1).max(20),
  history: z.array(historySchema).max(MAX_HISTORY),
  // Absent on records written before deliveries had a stable identity.
  consent: consentSchema.optional(),
  closedAt: nowSchema.nullable().optional(),
  closedBy: z.string().min(1).max(80).nullable().optional(),
});
const requestSchema = z.strictObject({
  id: requestIdSchema,
  action: z.string().min(1).max(32),
  key: z.string().min(1).max(400),
  at: nowSchema,
});
const valueSchema = z.strictObject({
  attempts: z.array(attemptSchema).max(MAX_ATTEMPTS),
  requests: z.array(requestSchema).max(MAX_REQUESTS),
});
const readInput = z.strictObject({});
const startInput = z.strictObject({
  version: versionSchema,
  requestId: requestIdSchema,
  channel: channelSchema,
  consent: z.literal(true),
  exportId: uuid.optional(),
  accountId: uuid.nullable().optional(),
  privacy: z.string().max(16).optional(),
  scenario: z.enum(SCENARIOS).optional(),
  bytes: z.int().nonnegative().max(2_000_000_000).optional(),
});
const attemptWrite = z.strictObject({
  version: versionSchema,
  requestId: requestIdSchema,
  attemptId: uuid,
});
const reconcileInput = attemptWrite.extend({
  observed: z.enum(OBSERVED),
});

function fail(message, httpStatus = 400) {
  throw Object.assign(Error(message), { httpStatus });
}

function parse(schema, value, fallback) {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  fail(fallback || result.error.issues[0]?.message || "Invalid input.");
}

function emptyValue() {
  return { attempts: [], requests: [] };
}

function snapshot(db, episodeId) {
  const record = db.read(SECTION, episodeId);
  if (!record || typeof record !== "object")
    fail("Workspace store unavailable.");
  const version = versionSchema.parse(record.version);
  if (record.value == null) return { version, value: emptyValue() };
  return {
    version,
    value: parse(valueSchema, record.value, "Invalid rehearsal record."),
  };
}

function peer(db, section, scope) {
  try {
    const record = db.read(section, scope);
    return record?.value &&
      typeof record.value === "object" &&
      !Array.isArray(record.value)
      ? record.value
      : null;
  } catch {
    return null;
  }
}

function fingerprint(action, input) {
  const keys = Object.keys(input)
    .filter((key) => key !== "version" && input[key] !== undefined)
    .sort();
  return action + ":" + JSON.stringify(keys.map((key) => [key, input[key]]));
}

const CLOSING = new Set(["confirmed", "rejected", "cancelled"]);

function noteHistory(attempt, status, note, now, by) {
  const history = [
    ...attempt.history,
    { at: now, status, note, ...(by ? { by } : {}) },
  ].slice(-MAX_HISTORY);
  // The planned time stays in scheduledAt. Closing adds when and by whom.
  const closed = CLOSING.has(status)
    ? { closedAt: now, closedBy: by ?? null }
    : { closedAt: null, closedBy: null };
  return { ...attempt, ...closed, status, note, updatedAt: now, history };
}

const ENDED = new Set(["cancelled", "completed", "rehearsed", "draft"]);

function calendarRows(store) {
  return Array.isArray(store?.entries) ? store.entries.filter(Boolean) : [];
}

// The settings a connected route would send: the appointment's, or else the
// ones saved on the destination, with the chosen visibility on top.
function sentSettings({ accounts, channel, account, entry, privacy }) {
  const selected = accounts?.destinations?.[channel];
  const stored = selected?.accountId === account.id ? selected.settings : null;
  const planned = entry?.accountId === account.id ? entry.settings : null;
  const settings = { ...(planned ?? stored ?? {}) };
  if (privacy) settings.privacy = privacy;
  return Object.fromEntries(
    Object.entries(settings).filter(
      ([, value]) => typeof value === "string" || typeof value === "boolean",
    ),
  );
}

// Why an attempt no longer matches what its owner authorized, or null.
function changedSince(attempt, world) {
  const { episode, accounts, calendar, index } = world;
  if (!matchesCurrent(attempt, index, episode)) return "The content changed.";
  const account = attempt.accountId
    ? listAccounts(accounts, attempt.channel).find(
        (row) => row.id === attempt.accountId,
      )
    : null;
  if (attempt.accountId && !account) return "The account was removed.";
  if (routeOf(account) !== attempt.route) return "The delivery route changed.";
  const rows = calendarRows(calendar);
  const id = attempt.consent?.calendarId;
  let entry = null;
  if (id) {
    entry = rows.find((row) => row.id === id);
    if (!entry || entry.status === "cancelled")
      return "The calendar appointment was cancelled.";
    if (entry.scheduledAt !== attempt.scheduledAt)
      return "The calendar appointment moved.";
    if (!sameAccount(entry.accountId, attempt.accountId))
      return "The calendar appointment changed account.";
  } else if (!attempt.consent && attempt.scheduledAt) {
    entry = rows.find(
      (row) => row.status !== "cancelled" && linked(attempt, row),
    );
    if (!entry) return "The calendar appointment changed.";
  }
  const consented = attempt.consent?.settings;
  if (
    consented &&
    account &&
    stable(consented) !==
      stable(
        sentSettings({
          accounts,
          channel: attempt.channel,
          account,
          entry,
          privacy: attempt.privacy,
        }),
      )
  )
    return "The delivery settings changed.";
  return null;
}

function effectiveStatus(attempt, world) {
  const status = unresolvedStatus(attempt);
  if (IN_FLIGHT.has(status) && status !== "ambiguous")
    return changedSince(attempt, world) ? "outdated" : status;
  return status;
}

// Once a write has seen an attempt fall behind, changing back cannot revive it.
function markOutdated(value, world, now) {
  return {
    ...value,
    attempts: value.attempts.map((attempt) => {
      if (!IN_FLIGHT.has(attempt.status) || attempt.status === "ambiguous")
        return attempt;
      const reason = changedSince(attempt, world);
      return reason
        ? noteHistory(
            attempt,
            "outdated",
            reason + " This rehearsal cannot be reactivated.",
            now,
          )
        : attempt;
    }),
  };
}

function blocking(attempt) {
  return IN_FLIGHT.has(attempt.status) || attempt.status === "outdated";
}

function rightsCleared(rights) {
  return rights?.cleared === true;
}

function listAccounts(store, channel) {
  const rows = Array.isArray(store?.accounts) ? store.accounts : [];
  return rows.filter(
    (row) => row && row.channel === channel && typeof row.id === "string",
  );
}

// The open appointment a new attempt belongs to. One whose attempt is already
// confirmed is history, even though nobody pressed it closed.
function appointment(world, channel, accountId) {
  const open = calendarRows(world.calendar).filter(
    (row) =>
      row.channel === channel &&
      !ENDED.has(row.status) &&
      !world.attempts.some(
        (attempt) => attempt.status === "confirmed" && linked(attempt, row),
      ),
  );
  const own = accountId
    ? open.filter((row) => sameAccount(row.accountId, accountId))
    : open;
  const rows = own.length ? own : open;
  return (
    rows.findLast((row) => matchesCurrent(row, world.index, world.episode)) ||
    rows.at(-1) ||
    null
  );
}

function alreadyConfirmed(world, channel, accountId) {
  return confirmedDelivery({
    episode: world.episode,
    channel,
    accountId,
    kind: "rehearsal",
    attempts: world.attempts,
    entries: calendarRows(world.calendar),
    index: world.index,
  });
}

const CONFIRMED = "This exact delivery is already confirmed in rehearsal.";

function pendingCalendar(store, channel) {
  const rows = Array.isArray(store?.entries) ? store.entries : [];
  return rows.filter((row) => {
    if (!row || row.channel !== channel) return false;
    const status = String(row.status || "");
    return /pending|queued|scheduled|processing|handoff/i.test(status);
  }).length;
}

function reminderFor(channel, route) {
  if (route !== "manual") return null;
  if (channel === "tiktok")
    return "Finish in TikTok. Confirmation stays pending.";
  if (channel === "instagram")
    return "Finish in Instagram. Confirmation stays pending.";
  if (channel === "youtube")
    return "Finish in YouTube Studio. Confirmation stays pending.";
  return "Publish manually. Confirmation stays pending.";
}

function privacyOk(channel, privacy) {
  if (channel === "tiktok") return TIKTOK_PRIVACY.includes(privacy);
  if (channel === "youtube") return YOUTUBE_PRIVACY.includes(privacy);
  return privacy == null || privacy === "";
}

function resolveAccount(accounts, channel, accountId, calendar) {
  const rows = listAccounts(accounts, channel);
  const wanted =
    accountId === undefined ? calendar?.accountId || null : accountId;
  if (wanted) {
    const found = rows.find((row) => row.id === wanted);
    if (!found) fail("Unknown account for this destination.");
    return found;
  }
  const active = rows.filter((row) => row.active !== false);
  if (active.length > 1) fail("Choose an account for this destination.");
  if (active.length === 1) return active[0];
  return rows[0] || null;
}

function blockersFor({
  episode,
  channel,
  rights,
  accounts,
  calendar,
  account,
  privacy,
  bytes,
  scenario,
  now,
  entry,
  index,
  late = false,
}) {
  const output = episode.outputs[channel];
  const blockers = [];
  if (!output.approved)
    blockers.push("Approve this destination in the editor first.");
  if (!clearedFor(rights, channel))
    blockers.push("Clear rights before rehearsing publication.");
  if (channel === "youtube" && !/\S/.test(output.title))
    blockers.push("YouTube needs a title.");
  if (channel === "x" && !/\S/.test(output.post))
    blockers.push("X needs post text that works with the sound off.");
  if (
    (channel === "tiktok" || channel === "youtube") &&
    !privacyOk(channel, privacy)
  )
    blockers.push("Choose visibility. Nothing is preselected.");
  if (account) {
    if (account.channel !== channel)
      blockers.push("That account belongs to another destination.");
    if (account.active === false || scenario === "expired")
      blockers.push(
        "Account permission expired or is inactive. Reconnect or hand off the files.",
      );
    if (account.expiresAt && Date.parse(account.expiresAt) <= Date.parse(now))
      blockers.push(
        "Account permission expired or is inactive. Reconnect or hand off the files.",
      );
    if (
      channel === "instagram" &&
      (account.kind === "personal" || account.professional === false)
    )
      blockers.push(
        "Instagram rehearsal needs a professional creator or business account.",
      );
    if (channel === "x" && account.route === "direct")
      blockers.push(
        "Direct X API is blocked in this local rehearsal. Use Buffer or a manual handoff.",
      );
  } else if (scenario === "expired") {
    blockers.push(
      "Account permission expired or is inactive. Reconnect or hand off the files.",
    );
  }
  const route =
    account?.route && ROUTES.includes(account.route) ? account.route : "manual";
  const size =
    scenario === "oversized" ? MAX_BUFFER_BYTES + 1024 * 1024 : bytes;
  if (route === "buffer" && size != null && size > MAX_BUFFER_BYTES)
    blockers.push("Buffer local upload is limited to 100 MB.");
  if (scenario === "oversized" && route !== "buffer")
    blockers.push("This rehearsal file is over 100 MB.");
  const pending =
    (Number.isInteger(account?.pending) ? account.pending : 0) +
    pendingCalendar(calendar, channel);
  if (scenario === "pending-limit" || pending >= PENDING_LIMIT)
    blockers.push("This channel already has 10 pending publications.");
  if (entry) {
    if (entry.accountId && account && entry.accountId !== account.id)
      blockers.push("Choose the account linked to the active calendar entry.");
    const planned = index.get(entry);
    if (
      planned
        ? planned !== contentHash(episode, channel)
        : entry.revision != null && entry.revision !== episode.revision
    )
      blockers.push(
        "Calendar entry is for an earlier version of this content. Move or cancel it.",
      );
    if (entry.scheduledAt) {
      const when = Date.parse(entry.scheduledAt);
      if (!Number.isFinite(when)) blockers.push("Calendar time is invalid.");
      // A handoff can be closed after its hour. Sending cannot start then.
      else if (!late && when <= Date.parse(now))
        blockers.push(
          "Scheduled time is in the past. Keep this delivery in review.",
        );
      if (channel === "youtube" && privacy && privacy !== "private")
        blockers.push(
          "A scheduled YouTube rehearsal must stay private until the publish time.",
        );
    }
  }
  if (account && account.route !== "manual") {
    const settings = sentSettings({
      accounts,
      channel,
      account,
      entry,
      privacy,
    });
    const checks = preflight({
      account,
      episode,
      settings,
      bytes: size,
      pending,
      now,
    });
    blockers.push(...checks.issues);
  }
  return [...new Set(blockers)];
}

function currentAttempt(attempts, channel) {
  return (
    [...attempts].reverse().find((attempt) => attempt.channel === channel) ||
    null
  );
}

function inFlight(attempts, channel) {
  return (
    attempts.find(
      (attempt) => attempt.channel === channel && blocking(attempt),
    ) || null
  );
}

function presentAttempt(attempt, world) {
  const status = effectiveStatus(attempt, world);
  return {
    ...attempt,
    status,
    storedStatus: attempt.status,
    currentVersion: matchesCurrent(attempt, world.index, world.episode),
    reason:
      status === "outdated" && attempt.status !== "outdated"
        ? changedSince(attempt, world)
        : null,
    localId: "local-rehearsal:" + attempt.id,
    liveUrl: null,
  };
}

function channelView({ channel, world, rights, now }) {
  const { episode, accounts, calendar, attempts, index } = world;
  const output = episode.outputs[channel];
  const rows = listAccounts(accounts, channel);
  const flying = inFlight(attempts, channel);
  const latest = flying || currentAttempt(attempts, channel);
  const view = latest ? presentAttempt(latest, world) : null;
  const entry = flying
    ? calendarRows(calendar).find(
        (row) => !ENDED.has(row.status) && linked(flying, row),
      ) || null
    : appointment(world, channel);
  let account = null;
  try {
    account = resolveAccount(accounts, channel, undefined, entry);
  } catch {
    account = null;
  }
  const blockers = blockersFor({
    episode,
    channel,
    rights,
    accounts,
    calendar,
    account,
    privacy: (flying ? flying.privacy : null) ?? null,
    bytes: undefined,
    scenario: "ok",
    now,
    entry,
    index,
    late: !!flying,
  });
  const active = rows.filter((row) => row.active !== false);
  if (!account && active.length > 1)
    blockers.push("Choose an account for this destination.");
  const repeated =
    !account && active.length > 1
      ? active.every((row) => alreadyConfirmed(world, channel, row.id))
      : alreadyConfirmed(world, channel, account?.id ?? null);
  const status = view?.status || null;
  if (flying && status === "outdated")
    blockers.push(
      "Cancel the previous rehearsal before starting this version.",
    );
  if (status === "ambiguous")
    blockers.push("Reconcile the ambiguous attempt before retrying.");
  if (repeated) blockers.push(CONFIRMED);
  return {
    channel,
    approved: output.approved === true,
    title: output.title,
    post: output.post,
    accounts: rows.map((row) => ({
      id: row.id,
      label: typeof row.label === "string" ? row.label : row.id,
      route: ROUTES.includes(row.route) ? row.route : "manual",
      active: row.active !== false,
    })),
    account: account
      ? {
          id: account.id,
          label: typeof account.label === "string" ? account.label : account.id,
          route: ROUTES.includes(account.route) ? account.route : "manual",
          active: account.active !== false,
        }
      : null,
    calendar: entry
      ? {
          id: entry.id || null,
          accountId: entry.accountId || null,
          revision: entry.revision ?? null,
          scheduledAt: entry.scheduledAt || null,
          timeZone: entry.timeZone || null,
          status: entry.status || null,
        }
      : null,
    route: routeOf(account),
    blockers: [...new Set(blockers)],
    reminder:
      status === "handoff" || status === "outdated"
        ? view.reminder
        : view
          ? null
          : reminderFor(channel, routeOf(account)),
    current: view,
    attempts: attempts
      .filter((attempt) => attempt.channel === channel)
      .map((attempt) => presentAttempt(attempt, world)),
    canStart: !flying && !repeated,
    canAdvance: status === "upload-pending" || status === "processing",
    canConfirm: status === "handoff",
    canReconcile: status === "ambiguous" || status === "outdated",
    canCancel:
      status !== "ambiguous" &&
      (IN_FLIGHT.has(status) || status === "outdated"),
    canRetry:
      !flying &&
      !repeated &&
      status === "rejected" &&
      latest.recoverable === true &&
      !changedSince(latest, world),
    canReject:
      status === "handoff" ||
      status === "upload-pending" ||
      status === "processing",
    canLose: status === "upload-pending" || status === "processing",
  };
}

// Everything an attempt is compared against, read once per request.
async function surroundings(db, episode, attempts, readRevision) {
  const calendar = peer(db, "calendar", episode.id);
  return {
    episode,
    attempts,
    calendar,
    accounts: peer(db, "accounts", "global"),
    index: await contentIndex(
      [...attempts, ...calendarRows(calendar)],
      episode,
      readRevision,
    ),
  };
}

async function present(version, value, episode, db, now, readRevision) {
  const rights = peer(db, "rights", episode.id);
  const world = await surroundings(db, episode, value.attempts, readRevision);
  const channels = {};
  for (const channel of CHANNELS)
    channels[channel] = channelView({ channel, world, rights, now });
  return {
    version,
    local: true,
    rehearsal: true,
    transport: "none",
    notice: "Local rehearsal only. Nothing is sent to a social network.",
    rightsCleared: rightsCleared(rights),
    channels,
  };
}

function write(db, episodeId, version, value) {
  return db.write(SECTION, episodeId, version, valueSchema.parse(value));
}

function remember(value, requestId, action, key, now) {
  return {
    ...value,
    requests: [
      ...value.requests,
      { id: requestId, action, key, at: now },
    ].slice(-MAX_REQUESTS),
  };
}

function findAttempt(value, attemptId) {
  const attempt = value.attempts.find((entry) => entry.id === attemptId);
  if (!attempt) fail("Unknown rehearsal attempt.");
  return attempt;
}

function replaceAttempt(value, next) {
  return {
    ...value,
    attempts: value.attempts.map((entry) =>
      entry.id === next.id ? next : entry,
    ),
  };
}

function requireOwner(actor) {
  if (actor.role !== "owner")
    fail("Only the workspace owner can run a publication rehearsal.", 403);
}

function requireVersion(record, version) {
  if (record.version !== version)
    fail("Rehearsal changed. Reload the latest version.", 409);
}

function replay(record, requestId, key) {
  const prior = record.value.requests.find((entry) => entry.id === requestId);
  if (!prior) return false;
  if (prior.key !== key) fail("Request identifier already used.");
  return true;
}

function startAttempt({
  episode,
  channel,
  account,
  calendar,
  accounts,
  privacy,
  scenario,
  actor,
  now,
  requestId,
  file,
}) {
  const output = episode.outputs[channel];
  const route =
    account?.route && ROUTES.includes(account.route) ? account.route : "manual";
  const status = route === "manual" ? "handoff" : "upload-pending";
  const reminder = reminderFor(channel, route);
  const note =
    status === "handoff"
      ? "Local handoff recorded. Finish on the destination if needed."
      : "Local upload pending. Nothing left this computer.";
  return {
    id: randomUUID(),
    requestId,
    channel,
    revision: episode.revision,
    accountId: account?.id || null,
    accountLabel: account
      ? String(account.label || account.id).slice(0, 80)
      : "Local files",
    route,
    status,
    privacy: privacy || null,
    title: output.title,
    post: output.post,
    scheduledAt: calendar?.scheduledAt || null,
    timeZone: calendar?.timeZone || null,
    approvedBy: actor.id,
    startedAt: now,
    updatedAt: now,
    scenario,
    reminder,
    recoverable: false,
    note,
    tries: 1,
    history: [{ at: now, status, note, by: actor.id }],
    consent: consentFor({
      episode,
      file,
      channel,
      actor,
      now,
      account,
      privacy,
      settings:
        route === "manual"
          ? null
          : sentSettings({
              accounts,
              channel,
              account,
              entry: calendar,
              privacy,
            }),
      scheduledAt: calendar?.scheduledAt || null,
      timeZone: calendar?.timeZone || null,
      calendarId: calendar?.id || null,
    }),
    closedAt: null,
    closedBy: null,
  };
}

export async function handle({
  action,
  input,
  episode,
  actor,
  db,
  now,
  readRevision,
  resolveExport,
}) {
  if (!db || typeof db.read !== "function" || typeof db.write !== "function")
    fail("Workspace store unavailable.");
  actor = parse(actorSchema, actor, "Invalid actor.");
  episode = parse(episodeSchema, episode, "Invalid episode.");
  now = parse(nowSchema, now, "Use an ISO 8601 UTC timestamp.");
  if (input == null) input = {};

  const record = snapshot(db, episode.id);
  const reply = ({ version, value }) =>
    present(version, value, episode, db, now, readRevision);

  if (action === "read") {
    parse(readInput, input, "Read takes no input.");
    return reply(record);
  }

  requireOwner(actor);

  if (action === "start") {
    const body = parse(startInput, input, "Invalid rehearsal start.");
    const key = fingerprint(action, body);
    if (replay(record, body.requestId, key)) return reply(record);
    requireVersion(record, body.version);
    if (body.exportId && (body.bytes !== undefined || !resolveExport))
      fail("Choose an existing export without overriding its file size.");
    const file = body.exportId
      ? await resolveExport(episode, body.channel, body.exportId)
      : null;
    const world = await surroundings(
      db,
      episode,
      record.value.attempts,
      readRevision,
    );
    const flying = inFlight(world.attempts, body.channel);
    if (flying && unresolvedStatus(flying) === "ambiguous")
      fail("Reconcile the ambiguous attempt before retrying.");
    let value = markOutdated(record.value, world, now);
    if (flying)
      fail("Cancel the previous rehearsal before starting this version.");
    if (value.attempts.length >= MAX_ATTEMPTS)
      fail("Rehearsal history is full.");

    const rights = peer(db, "rights", episode.id);
    const { accounts, calendar: calendarStore } = world;
    const calendar = appointment(world, body.channel, body.accountId);
    const account = resolveAccount(
      accounts,
      body.channel,
      body.accountId,
      calendar,
    );
    if (alreadyConfirmed(world, body.channel, account?.id ?? null))
      fail(CONFIRMED);
    const scenario = body.scenario || "ok";
    const privacy = body.privacy || null;
    const blockers = blockersFor({
      episode,
      channel: body.channel,
      rights,
      accounts,
      calendar: calendarStore,
      account,
      privacy,
      bytes: file?.bytes ?? body.bytes,
      scenario,
      now,
      entry: calendar,
      index: world.index,
    });
    if (blockers.length) fail(blockers[0]);
    const pendingLocal = value.attempts.filter(
      (attempt) =>
        attempt.channel === body.channel && IN_FLIGHT.has(attempt.status),
    ).length;
    if (pendingLocal >= PENDING_LIMIT)
      fail("This channel already has 10 pending publications.");

    const attempt = startAttempt({
      episode,
      channel: body.channel,
      account,
      calendar,
      accounts,
      privacy,
      scenario,
      actor,
      now,
      requestId: body.requestId,
      file,
    });
    if (file || body.bytes != null) attempt.bytes = file?.bytes ?? body.bytes;
    value = remember(
      { ...value, attempts: [...value.attempts, attempt] },
      body.requestId,
      action,
      key,
      now,
    );
    return reply(write(db, episode.id, record.version, value));
  }

  if (
    [
      "advance",
      "confirm",
      "reject",
      "lose",
      "reconcile",
      "cancel",
      "retry",
    ].includes(action)
  ) {
    const body = parse(
      action === "reconcile" ? reconcileInput : attemptWrite,
      input,
      "Invalid rehearsal request.",
    );
    const key = fingerprint(action, body);
    if (replay(record, body.requestId, key)) return reply(record);
    requireVersion(record, body.version);
    const stored = findAttempt(record.value, body.attemptId);
    const attached = stored.consent?.file;
    if (attached && ["retry", "advance", "confirm"].includes(action)) {
      if (!resolveExport) fail("Unable to verify the attached export.");
      const live = await resolveExport(episode, stored.channel, attached.jobId);
      if (stable(live) !== stable(attached))
        fail(
          "The attached export changed. Review it and authorize a new rehearsal.",
        );
    }
    const world = await surroundings(
      db,
      episode,
      record.value.attempts,
      readRevision,
    );
    const status = effectiveStatus(stored, world);
    let value = markOutdated(record.value, world, now);
    const attempt = findAttempt(value, body.attemptId);

    // Cancelling and reconciling record what happened. They send nothing.
    const sends = !["cancel", "reconcile"].includes(action);
    if (sends && status === "outdated")
      fail(
        "This rehearsal is out-of-date and cannot be reactivated. " +
          (changedSince(stored, world) || "Cancel it and authorize a new one."),
      );
    if (action === "retry" && status === "rejected") {
      const reason = changedSince(attempt, world);
      if (reason)
        fail(
          "This rehearsal is out-of-date and cannot be reactivated. " + reason,
        );
      if (inFlight(value.attempts, attempt.channel))
        fail("Cancel the previous rehearsal before starting this version.");
    }

    if (
      (action === "retry" && status === "rejected") ||
      (action === "advance" &&
        ["upload-pending", "processing"].includes(status)) ||
      (action === "confirm" && status === "handoff")
    ) {
      if (alreadyConfirmed(world, attempt.channel, attempt.accountId))
        fail(CONFIRMED);
      const { accounts, calendar } = world;
      const account = attempt.accountId
        ? resolveAccount(accounts, attempt.channel, attempt.accountId)
        : null;
      const blockers = blockersFor({
        episode,
        channel: attempt.channel,
        rights: peer(db, "rights", episode.id),
        accounts,
        calendar,
        account,
        privacy: attempt.privacy,
        bytes: attempt.bytes,
        scenario: "ok",
        now,
        entry:
          calendarRows(calendar).find(
            (row) => !ENDED.has(row.status) && linked(attempt, row),
          ) || null,
        index: world.index,
        late: action === "confirm",
      });
      if (blockers.length) fail(blockers[0]);
    }
    let next = attempt;
    if (action === "advance") {
      if (status === "ambiguous")
        fail("Reconcile the ambiguous attempt before retrying.");
      if (status === "upload-pending") {
        next = noteHistory(
          attempt,
          "processing",
          "Local processing. Upload success is not publication.",
          now,
          actor.id,
        );
      } else if (status === "processing") {
        if (attempt.scenario === "reject") {
          next = {
            ...noteHistory(
              attempt,
              "rejected",
              "Simulated rejection. Other destinations are unchanged.",
              now,
              actor.id,
            ),
            recoverable: true,
            reminder: null,
          };
        } else if (attempt.scenario === "ambiguous") {
          next = noteHistory(
            attempt,
            "ambiguous",
            "Response lost. Reconcile before any retry. The attempt stays blocked.",
            now,
            actor.id,
          );
        } else {
          next = {
            ...noteHistory(
              attempt,
              "confirmed",
              "Confirmed in rehearsal. No live post was created.",
              now,
              actor.id,
            ),
            reminder: null,
          };
        }
      } else fail("This attempt cannot advance.");
    } else if (action === "confirm") {
      if (status !== "handoff")
        fail("Only a handoff can be confirmed independently.");
      next = {
        ...noteHistory(
          attempt,
          "confirmed",
          "Confirmed in rehearsal after local handoff. No live post was created.",
          now,
          actor.id,
        ),
        reminder: null,
      };
    } else if (action === "reject") {
      if (
        status !== "handoff" &&
        status !== "upload-pending" &&
        status !== "processing"
      )
        fail("This attempt cannot be rejected.");
      next = {
        ...noteHistory(
          attempt,
          "rejected",
          "Simulated rejection. Other destinations are unchanged.",
          now,
          actor.id,
        ),
        recoverable: true,
        reminder: null,
      };
    } else if (action === "lose") {
      if (status !== "upload-pending" && status !== "processing")
        fail("This attempt cannot become ambiguous.");
      next = noteHistory(
        attempt,
        "ambiguous",
        "Response lost. Reconcile before any retry. The attempt stays blocked.",
        now,
        actor.id,
      );
    } else if (action === "reconcile") {
      if (status !== "ambiguous" && status !== "outdated")
        fail("Only an ambiguous or out-of-date attempt needs reconciliation.");
      // An out-of-date attempt can only be closed with what happened to it.
      if (
        status === "outdated" &&
        !["confirmed", "rejected", "cancelled"].includes(body.observed)
      )
        fail("This rehearsal is out-of-date and cannot be reactivated.");
      if (body.observed === "ambiguous") {
        next = noteHistory(
          attempt,
          "ambiguous",
          "Still ambiguous. Keep the attempt blocked.",
          now,
          actor.id,
        );
      } else if (body.observed === "confirmed") {
        next = {
          ...noteHistory(
            attempt,
            "confirmed",
            "Reconciled as confirmed in rehearsal. No live post was created.",
            now,
            actor.id,
          ),
          reminder: null,
        };
      } else if (body.observed === "rejected") {
        next = {
          ...noteHistory(
            attempt,
            "rejected",
            "Reconciled as rejected. Retry only this confirmed failure.",
            now,
            actor.id,
          ),
          recoverable: true,
          reminder: null,
        };
      } else if (body.observed === "cancelled") {
        next = {
          ...noteHistory(
            attempt,
            "cancelled",
            "Reconciled as simulated cancellation.",
            now,
            actor.id,
          ),
          reminder: null,
        };
      } else {
        next = noteHistory(
          attempt,
          body.observed,
          "Reconciled to " + body.observed + ".",
          now,
          actor.id,
        );
      }
    } else if (action === "cancel") {
      if (status === "ambiguous")
        fail(
          "Reconcile the ambiguous attempt. Cancelling cannot undo a lost response.",
        );
      if (!IN_FLIGHT.has(status) && status !== "outdated")
        fail("This attempt cannot be cancelled.");
      if (attempt.scenario === "cancel-fails")
        fail(
          "Simulated cancellation failed. The previous rehearsal is still active.",
        );
      next = {
        ...noteHistory(
          attempt,
          "cancelled",
          "Simulated cancellation. Nothing was sent.",
          now,
          actor.id,
        ),
        reminder: null,
      };
    } else if (action === "retry") {
      if (status === "ambiguous")
        fail("Reconcile the ambiguous attempt before retrying.");
      if (status !== "rejected" || !attempt.recoverable)
        fail("Retry only a confirmed recoverable failure.");
      if (attempt.tries >= 20) fail("Retry limit reached.");
      const resumed = attempt.route === "manual" ? "handoff" : "upload-pending";
      next = {
        ...noteHistory(
          attempt,
          resumed,
          "Retry kept the same delivery identifier.",
          now,
          actor.id,
        ),
        recoverable: false,
        tries: attempt.tries + 1,
        reminder: reminderFor(attempt.channel, attempt.route),
      };
    }

    value = remember(
      replaceAttempt(value, next),
      body.requestId,
      action,
      key,
      now,
    );
    return reply(write(db, episode.id, record.version, value));
  }

  fail("Unknown rehearsal action.");
}
