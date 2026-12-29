import { duration } from "../../studio/episodes/cut.js";
import { randomUUID } from "node:crypto";
import { z } from "zod";

const SECTION = "results";
const CHANNELS = ["instagram", "tiktok", "youtube", "x"];
const STATUSES = ["recorded", "missing", "deleted", "unavailable"];
const KINDS = ["views", "retention", "actions", "clicks", "other"];
const ROLES = ["owner", "editor", "reviewer"];
const MAX_OBSERVATIONS = 40;
const MAX_METRICS = 16;

const uuid = z.uuid().lowercase();
const versionSchema = z.int().nonnegative();
const channelSchema = z.enum(CHANNELS);
const statusSchema = z.enum(STATUSES);
const kindSchema = z.enum(KINDS);
const roleSchema = z.enum(ROLES);
const nowSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/);
const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(validDate, "Use a real calendar date.");
const actorSchema = z.strictObject({
  id: z.string().min(1).max(80).regex(/\S/),
  role: roleSchema,
});
const episodeSchema = z.object({
  id: uuid,
  revision: versionSchema,
  name: z.string().min(1).max(80).regex(/\S/),
  starts: z.array(z.int().nonnegative()).length(3),
  opening: z.int().min(0).max(2),
  end: z.int().positive(),
  skips: z
    .array(z.object({ start: z.int().nonnegative(), end: z.int().positive() }))
    .max(100)
    .optional(),
  outputs: z
    .record(
      z.string(),
      z.object({ title: z.string().max(120).optional() }).passthrough(),
    )
    .optional(),
});
const text = (max) =>
  z
    .string()
    .max(max)
    .refine(
      (value) => !/[\x00-\x1f\x7f]/.test(value),
      "Remove control characters.",
    );
const labelSchema = text(80).refine(
  (value) => /\S/.test(value),
  "Enter a name.",
);
const noteSchema = text(240);
const metricSchema = z.strictObject({
  name: labelSchema,
  kind: kindSchema,
  value: z.number().finite().nonnegative().nullable(),
  unit: text(16).nullable(),
});
const observationSchema = z.strictObject({
  id: uuid,
  accountId: uuid.nullable().optional(),
  accountLabel: labelSchema.nullable().optional(),
  status: statusSchema,
  consultedAt: dateSchema,
  window: labelSchema,
  publishedAt: dateSchema.nullable(),
  link: z.string().max(500).nullable(),
  reason: noteSchema,
  metrics: z.array(metricSchema).max(MAX_METRICS),
  durationFrames: z.int().positive(),
  revision: versionSchema,
  at: nowSchema,
  actor: z.string().min(1).max(80),
});
const effortSchema = z.strictObject({
  attentionMin: z.number().finite().nonnegative().nullable(),
  waitMin: z.number().finite().nonnegative().nullable(),
  manualChanges: z.int().nonnegative().nullable(),
  reviews: z.int().nonnegative().nullable(),
  externalCost: z.number().finite().nonnegative().nullable(),
  currency: text(8).nullable(),
  updatedAt: nowSchema,
  actor: z.string().min(1).max(80),
});
const learningSchema = z.strictObject({
  suggestion: noteSchema.refine(
    (value) => /\S/.test(value),
    "Enter a learning note.",
  ),
  alternative: noteSchema,
  network: channelSchema.nullable(),
  status: z.enum(["draft", "accepted", "dismissed"]),
  updatedAt: nowSchema,
  actor: z.string().min(1).max(80),
});
const channelOutcomes = z.strictObject({
  observations: z.array(observationSchema).max(MAX_OBSERVATIONS),
});
const valueSchema = z.strictObject({
  name: z.string().min(1).max(80),
  revision: versionSchema,
  durationFrames: z.int().positive(),
  outcomes: z.strictObject({
    instagram: channelOutcomes,
    tiktok: channelOutcomes,
    youtube: channelOutcomes,
    x: channelOutcomes,
  }),
  effort: effortSchema.nullable(),
  learning: learningSchema.nullable(),
});
const readInput = z.strictObject({
  network: channelSchema.optional(),
  accountId: uuid.nullable().optional(),
});
const writeVersion = { version: versionSchema };
const recordInput = z.strictObject({
  ...writeVersion,
  accountId: uuid.nullable().optional(),
  sourceRevision: versionSchema.optional(),
  channel: channelSchema,
  status: statusSchema,
  consultedAt: dateSchema,
  window: labelSchema,
  publishedAt: dateSchema.nullable().optional(),
  link: z.string().max(500).nullable().optional(),
  reason: noteSchema.optional(),
  metrics: z
    .array(
      z.strictObject({
        name: labelSchema,
        kind: kindSchema,
        value: z.number().finite().nonnegative().nullable(),
        unit: text(16).nullable().optional(),
      }),
    )
    .max(MAX_METRICS)
    .optional(),
});
const effortInput = z.strictObject({
  ...writeVersion,
  attentionMin: z.number().finite().nonnegative().nullable(),
  waitMin: z.number().finite().nonnegative().nullable(),
  manualChanges: z.int().nonnegative().nullable(),
  reviews: z.int().nonnegative().nullable(),
  externalCost: z.number().finite().nonnegative().nullable(),
  currency: text(8).nullable().optional(),
});
const noteInput = z.strictObject({
  ...writeVersion,
  suggestion: noteSchema.refine(
    (value) => /\S/.test(value),
    "Enter a learning note.",
  ),
  alternative: noteSchema.optional(),
  network: channelSchema.nullable().optional(),
});
const acceptInput = z.strictObject({
  ...writeVersion,
  suggestion: noteSchema.optional(),
  alternative: noteSchema.optional(),
  network: channelSchema.nullable().optional(),
});
const dismissInput = z.strictObject({ ...writeVersion });

function fail(message, httpStatus = 400) {
  throw Object.assign(Error(message), { httpStatus });
}

function parse(schema, value, fallback) {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  fail(fallback || result.error.issues[0]?.message || "Invalid input.");
}

function validDate(value) {
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function trim(value) {
  return typeof value === "string" ? value.trim() : value;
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
  const next = trim(value ?? "");
  if (looksLikePath(next))
    fail("Store a citation, not a file path, in " + field + ".");
  if (looksLikeSecret(next))
    fail("Do not store keys or tokens in " + field + ".");
  if (/^data:/i.test(next)) fail("Do not store media in " + field + ".");
  return next;
}

function durationOf(episode, channel) {
  const frames = duration(episode, channel);
  if (!Number.isInteger(frames) || frames <= 0) fail("Invalid episode.");
  return frames;
}

function emptyValue(episode) {
  return {
    name: episode.name,
    revision: episode.revision,
    durationFrames: durationOf(episode),
    outcomes: Object.fromEntries(
      CHANNELS.map((channel) => [channel, { observations: [] }]),
    ),
    effort: null,
    learning: null,
  };
}

function snapshot(db, episode) {
  const record = db.read(SECTION, episode.id);
  if (!record || typeof record !== "object")
    fail("Workspace store unavailable.");
  const version = versionSchema.parse(record.version);
  if (record.value == null) return { version, value: emptyValue(episode) };
  return {
    version,
    value: parse(valueSchema, record.value, "Invalid results record."),
  };
}

function requireRole(actor, allowed, message) {
  if (!allowed.includes(actor.role)) fail(message, 403);
}

function requireVersion(record, version) {
  if (record.version !== version)
    fail("Results changed. Reload the latest version.", 409);
}

function write(db, episodeId, version, value) {
  return db.write(SECTION, episodeId, version, valueSchema.parse(value));
}

function safeLink(value) {
  if (value == null || value === "") return null;
  if (typeof value !== "string" || value.length > 500)
    fail("Enter a safe https link.");
  let url;
  try {
    url = new URL(value);
  } catch {
    fail("Enter a safe https link.");
  }
  if (url.protocol !== "https:" || url.username || url.password)
    fail("Enter a safe https link.");
  if (/[?&](?:access_token|token|api[_-]?key|key|secret)=/i.test(url.search))
    fail("Do not store keys or tokens in the link.");
  return url.href;
}

function guardMetric(channel, metric) {
  const name = cleanText(metric.name, "metric name");
  if (!name) fail("Enter the native metric name.");
  if (/\bviral/i.test(name) || /\bscore\b/i.test(name))
    fail("Record native metric names. Do not store a viral score.");
  if (
    channel === "youtube" &&
    /^(?:engagement rate|watch rate|views per\b|derived\b)/i.test(name)
  )
    fail("Record native YouTube metric names only.");
  return {
    name,
    kind: metric.kind,
    value: metric.value,
    unit:
      metric.unit == null || metric.unit === ""
        ? null
        : cleanText(metric.unit, "unit") || null,
  };
}

function defaultReason(status) {
  if (status === "missing")
    return "No statistics were available for this publication.";
  if (status === "deleted")
    return "This publication was deleted. Earlier recorded metrics are kept.";
  if (status === "unavailable")
    return "Statistics could not be retrieved from this account.";
  return "";
}

function latestOf(channelValue, accountId) {
  return (
    channelValue.observations.findLast(
      (row) => accountId === undefined || (row.accountId ?? null) === accountId,
    ) ?? null
  );
}
function profiles(db, network) {
  const accounts = db.read("accounts", "global")?.value?.accounts;
  return Array.isArray(accounts)
    ? accounts
        .filter(
          (row) =>
            row.channel === network &&
            uuid.safeParse(row.id).success &&
            labelSchema.safeParse(row.label).success,
        )
        .map(({ id, label }) => ({ id, label }))
    : [];
}

function ageDays(publishedAt, consultedAt) {
  if (!publishedAt || !consultedAt) return null;
  const start = Date.parse(publishedAt + "T00:00:00Z");
  const end = Date.parse(consultedAt + "T00:00:00Z");
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start)
    return null;
  return Math.round((end - start) / 86_400_000);
}

function similarDuration(a, b) {
  if (a == null || b == null) return false;
  return Math.abs(a - b) <= Math.max(150, Math.round(Math.max(a, b) * 0.3));
}

function similarAge(a, b) {
  if (a == null || b == null) return true;
  return Math.abs(a - b) <= 7;
}

function metricKey(metric) {
  return JSON.stringify([metric.name, metric.kind, metric.unit ?? ""]);
}
function numericMetric(observation, key) {
  return (
    observation?.metrics.find(
      (metric) => metricKey(metric) === key && metric.value != null,
    ) ?? null
  );
}

function listRecords(db) {
  if (typeof db.list !== "function") fail("Workspace store unavailable.");
  const rows = [];
  for (const row of db.list(SECTION)) {
    if (!uuid.safeParse(row.scope).success || row.value == null) continue;
    const parsed = valueSchema.safeParse(row.value);
    if (!parsed.success) continue;
    rows.push({ scope: row.scope, version: row.version, value: parsed.data });
  }
  return rows;
}

function comparableRows(db, episode, current, network, selected) {
  if (!network) return [];
  const currentLatest = latestOf(current.outcomes[network], selected);
  const accountId = selected ?? currentLatest?.accountId ?? null;
  const currentAge = ageDays(
    currentLatest?.publishedAt,
    currentLatest?.consultedAt,
  );
  const rows = [];
  const seen = new Set();
  const push = (id, value, live) => {
    const latest = latestOf(value.outcomes[network], accountId);
    if (!latest) return;
    const durationFrames = latest.durationFrames;
    const age = ageDays(latest.publishedAt, latest.consultedAt);
    rows.push({
      episodeId: id,
      revision: latest.revision,
      accountId: latest.accountId ?? null,
      accountLabel: latest.accountLabel ?? null,
      name: live ? episode.name : value.name,
      current: live,
      durationFrames,
      consultedAt: latest.consultedAt,
      publishedAt: latest.publishedAt,
      ageDays: age,
      window: latest.window,
      status: latest.status,
      reason: latest.reason,
      link: latest.link,
      metrics: latest.metrics,
      comparable:
        Boolean(currentLatest) &&
        currentLatest.window.trim().toLowerCase() ===
          latest.window.trim().toLowerCase() &&
        similarDuration(currentLatest.durationFrames, durationFrames) &&
        similarAge(currentAge, age),
    });
    seen.add(id);
  };
  push(episode.id, current, true);
  for (const row of listRecords(db)) {
    if (seen.has(row.scope)) continue;
    push(row.scope, row.value, false);
  }
  return rows.sort((a, b) =>
    String(b.consultedAt).localeCompare(String(a.consultedAt)),
  );
}

function sharedMetric(rows) {
  const counts = new Map();
  for (const row of rows) {
    if (row.status !== "recorded") continue;
    for (const metric of row.metrics) {
      if (metric.value == null) continue;
      const key = metricKey(metric);
      counts.set(key, (counts.get(key) || 0) + 1);
    }
  }
  return (
    [...counts.entries()]
      .filter(([, count]) => count >= 2)
      .sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
  );
}

function barsFor(rows) {
  const pool = rows.filter(
    (row) => row.comparable && row.status === "recorded",
  );
  const metric = sharedMetric(pool);
  if (!metric) return null;
  const points = pool
    .map((row) => {
      const found = numericMetric({ metrics: row.metrics }, metric);
      return found
        ? { episodeId: row.episodeId, name: row.name, value: found.value }
        : null;
    })
    .filter(Boolean);
  const [name, kind, unit] = JSON.parse(metric);
  return points.length >= 2 ? { metric: name, kind, unit, points } : null;
}

function proposalFor(network, rows) {
  const pool = rows.filter(
    (row) => row.comparable && row.status === "recorded",
  );
  const metric = sharedMetric(pool);
  if (!network || !metric || pool.length < 2) return null;
  const [name, , unit] = JSON.parse(metric);
  const examples = pool.flatMap((row) => {
    const found = numericMetric(row, metric);
    if (!found) return [];
    return [
      row.name +
        " · " +
        name +
        " " +
        found.value +
        (unit ? " " + unit : "") +
        " · " +
        row.window +
        " · " +
        row.consultedAt +
        " · " +
        (row.durationFrames / 30).toFixed(1) +
        " s",
    ];
  });
  if (examples.length < 2) return null;
  return {
    network,
    examples,
    suggestion: (
      "Compare " +
      name +
      " on " +
      network +
      " for two different openings with the same duration, audience and measurement window."
    ).slice(0, 240),
    alternative:
      "The topic, timing, audience or age of each post may explain the difference.",
  };
}

function present(version, value, episode, db, network, selected) {
  const accountId =
    selected === undefined && network
      ? (latestOf(value.outcomes[network])?.accountId ?? null)
      : (selected ?? null);
  const accounts = profiles(db, network);
  for (const entry of value.outcomes[network]?.observations ?? []) {
    if (entry.accountId && !accounts.some((a) => a.id === entry.accountId))
      accounts.push({
        id: entry.accountId,
        label: entry.accountLabel || "Removed profile",
        removed: true,
      });
  }
  if (accountId && !accounts.some((row) => row.id === accountId))
    fail("Choose a profile for this network.");
  const comparable = comparableRows(db, episode, value, network, accountId);
  const groups = CHANNELS.map((channel) => {
    const latest = latestOf(
      value.outcomes[channel],
      channel === network ? accountId : undefined,
    );
    return {
      channel,
      title: episode.outputs?.[channel]?.title ?? null,
      latest,
      history: value.outcomes[channel].observations.filter(
        (row) => channel !== network || (row.accountId ?? null) === accountId,
      ),
    };
  });
  return {
    version,
    name: episode.name,
    revision: episode.revision,
    durationFrames: durationOf(episode, network),
    network: network ?? null,
    accounts,
    accountId,
    groups,
    effort: value.effort,
    learning: value.learning,
    comparable,
    bars: barsFor(comparable),
    proposal:
      value.learning?.status === "accepted"
        ? null
        : proposalFor(network, comparable),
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
}) {
  if (!db || typeof db.read !== "function" || typeof db.write !== "function")
    fail("Workspace store unavailable.");
  actor = parse(actorSchema, actor, "Invalid actor.");
  episode = parse(episodeSchema, episode, "Invalid episode.");
  now = parse(nowSchema, now, "Use an ISO 8601 UTC timestamp.");
  if (looksLikePath(actor.id) || looksLikeSecret(actor.id))
    fail("Invalid actor.");

  const record = snapshot(db, episode);

  if (action === "read") {
    const body = parse(readInput, input ?? {}, "Invalid results read.");
    return present(
      record.version,
      record.value,
      episode,
      db,
      body.network,
      body.accountId,
    );
  }

  if (action === "record") {
    requireRole(
      actor,
      ["owner", "editor"],
      "Only an owner or editor can record results.",
    );
    const body = parse(recordInput, input, "Invalid results record.");
    requireVersion(record, body.version);
    const metrics = (body.metrics ?? []).map((metric) =>
      guardMetric(body.channel, metric),
    );
    const names = new Set(metrics.map((metric) => metric.name.toLowerCase()));
    if (names.size !== metrics.length)
      fail("Use each native metric name once.");
    const reason = cleanText(
      body.reason ?? defaultReason(body.status),
      "reason",
    );
    if (body.status !== "recorded" && !reason)
      fail("Explain why this figure is missing.");
    const observations = record.value.outcomes[body.channel].observations;
    if (observations.length >= MAX_OBSERVATIONS)
      fail("This destination already has a full results history.");
    const profile = body.accountId
      ? profiles(db, body.channel).find((p) => p.id === body.accountId)
      : null;
    if (body.accountId && !profile) fail("Choose a profile for this network.");
    if (body.publishedAt && body.publishedAt > body.consultedAt)
      fail("Check the publication and observation dates.");
    const revision = body.sourceRevision ?? episode.revision;
    if (revision > episode.revision) fail("Choose a saved revision.");
    const observed =
      revision === episode.revision
        ? episode
        : readRevision?.(episode.id, revision);
    if (
      !observed ||
      observed.id !== episode.id ||
      observed.revision !== revision
    )
      fail("Choose a saved revision.");
    const observation = {
      id: randomUUID(),
      accountId: profile?.id ?? null,
      accountLabel: profile?.label ?? null,
      status: body.status,
      consultedAt: body.consultedAt,
      window: cleanText(body.window, "window"),
      publishedAt: body.publishedAt ?? null,
      link: safeLink(body.link ?? null),
      reason,
      metrics,
      durationFrames: durationOf(observed, body.channel),
      revision,
      at: now,
      actor: actor.id,
    };
    if (!observation.window) fail("Enter the measurement window.");
    const value = {
      ...record.value,
      name: episode.name,
      revision: episode.revision,
      durationFrames: durationOf(episode),
      outcomes: {
        ...record.value.outcomes,
        [body.channel]: { observations: [...observations, observation] },
      },
    };
    const saved = write(db, episode.id, record.version, value);
    return present(saved.version, saved.value, episode, db, body.channel);
  }

  if (action === "effort") {
    requireRole(
      actor,
      ["owner", "editor"],
      "Only an owner or editor can record effort.",
    );
    const body = parse(effortInput, input, "Invalid effort record.");
    requireVersion(record, body.version);
    const currency =
      body.currency == null || body.currency === ""
        ? null
        : cleanText(body.currency, "currency");
    if (currency && !/^[A-Za-z]{3,8}$/.test(currency))
      fail("Use a short currency code.");
    const value = {
      ...record.value,
      name: episode.name,
      revision: episode.revision,
      durationFrames: durationOf(episode),
      effort: {
        attentionMin: body.attentionMin,
        waitMin: body.waitMin,
        manualChanges: body.manualChanges,
        reviews: body.reviews,
        externalCost: body.externalCost,
        currency,
        updatedAt: now,
        actor: actor.id,
      },
    };
    const saved = write(db, episode.id, record.version, value);
    return present(saved.version, saved.value, episode, db, null);
  }

  if (action === "note") {
    requireRole(
      actor,
      ["owner", "editor"],
      "Only an owner or editor can edit a learning note.",
    );
    const body = parse(noteInput, input, "Invalid learning note.");
    requireVersion(record, body.version);
    const previous = record.value.learning;
    const value = {
      ...record.value,
      name: episode.name,
      revision: episode.revision,
      durationFrames: durationOf(episode),
      learning: {
        suggestion: cleanText(body.suggestion, "suggestion"),
        alternative: cleanText(
          body.alternative ?? previous?.alternative ?? "",
          "alternative",
        ),
        network: body.network ?? previous?.network ?? null,
        status: previous?.status === "accepted" ? "accepted" : "draft",
        updatedAt: now,
        actor: actor.id,
      },
    };
    if (!value.learning.suggestion) fail("Enter a learning note.");
    const saved = write(db, episode.id, record.version, value);
    return present(
      saved.version,
      saved.value,
      episode,
      db,
      value.learning.network,
    );
  }

  if (action === "accept") {
    requireRole(
      actor,
      ["owner", "editor"],
      "Only an owner or editor can accept a learning note.",
    );
    const body = parse(acceptInput, input, "Invalid learning acceptance.");
    requireVersion(record, body.version);
    const network = body.network ?? record.value.learning?.network ?? null;
    const proposal = proposalFor(
      network,
      comparableRows(db, episode, record.value, network),
    );
    const suggestion = cleanText(
      body.suggestion ??
        record.value.learning?.suggestion ??
        proposal?.suggestion ??
        "",
      "suggestion",
    );
    if (!suggestion) fail("Enter a learning note before accepting it.");
    const value = {
      ...record.value,
      name: episode.name,
      revision: episode.revision,
      durationFrames: durationOf(episode),
      learning: {
        suggestion,
        alternative: cleanText(
          body.alternative ??
            record.value.learning?.alternative ??
            proposal?.alternative ??
            "",
          "alternative",
        ),
        network,
        status: "accepted",
        updatedAt: now,
        actor: actor.id,
      },
    };
    const saved = write(db, episode.id, record.version, value);
    return present(saved.version, saved.value, episode, db, network);
  }

  if (action === "dismiss") {
    requireRole(
      actor,
      ["owner", "editor"],
      "Only an owner or editor can dismiss a learning note.",
    );
    const body = parse(dismissInput, input, "Invalid learning dismissal.");
    requireVersion(record, body.version);
    const previous = record.value.learning;
    const value = {
      ...record.value,
      name: episode.name,
      revision: episode.revision,
      durationFrames: durationOf(episode),
      learning: {
        suggestion: previous?.suggestion || "Dismissed learning note.",
        alternative: previous?.alternative || "",
        network: previous?.network ?? null,
        status: "dismissed",
        updatedAt: now,
        actor: actor.id,
      },
    };
    const saved = write(db, episode.id, record.version, value);
    return present(
      saved.version,
      saved.value,
      episode,
      db,
      previous?.network ?? null,
    );
  }

  fail("Unknown results action.");
}
