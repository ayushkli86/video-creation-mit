import { randomUUID } from "node:crypto";
import { z } from "zod";

const SECTION = "rights";
const CHANNELS = ["tiktok", "youtube", "x", "instagram"];
const KINDS = ["source", "audio", "music", "voice", "image", "generated"];
const STATUSES = ["unknown", "pending", "verified", "denied", "retired"];
const PERMISSIONS = ["unknown", "owned", "licensed", "platform", "denied"];
const ROLES = ["owner", "editor", "reviewer"];
const MAX_ITEMS = 80;

const uuid = z.uuid().lowercase();
const versionSchema = z.int().nonnegative();
const channelSchema = z.enum(CHANNELS);
const kindSchema = z.enum(KINDS);
const statusSchema = z.enum(STATUSES);
const permissionSchema = z.enum(PERMISSIONS);
const roleSchema = z.enum(ROLES);
const nowSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/);

const actorSchema = z.strictObject({
  id: z.string().min(1).max(80).regex(/\S/),
  role: roleSchema,
});

const episodeSchema = z.object({
  id: uuid,
  source: z.object({
    name: z.string().min(1).max(255),
    hasAudio: z.boolean(),
  }),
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
  "Enter a label.",
);
const noteSchema = text(240);
const scopeSchema = z
  .array(channelSchema)
  .max(4)
  .refine(
    (scope) => new Set(scope).size === scope.length,
    "Use each destination once.",
  );

const itemSchema = z.strictObject({
  id: uuid,
  label: labelSchema,
  kind: kindSchema,
  status: statusSchema,
  provenance: noteSchema,
  permission: permissionSchema,
  scope: scopeSchema,
  reference: noteSchema,
  createdAt: nowSchema,
  updatedAt: nowSchema,
  verifiedAt: nowSchema.nullable(),
  verifiedBy: z.string().min(1).max(80).nullable(),
});

const valueSchema = z.strictObject({
  items: z.array(itemSchema).max(MAX_ITEMS),
  cleared: z.boolean(),
  clearedAt: nowSchema.nullable(),
  clearedBy: z.string().min(1).max(80).nullable(),
});

const readInput = z.strictObject({});
const writeVersion = { version: versionSchema };
const addInput = z.strictObject({
  ...writeVersion,
  label: labelSchema,
  kind: kindSchema,
  provenance: noteSchema.optional(),
  permission: permissionSchema.optional(),
  scope: scopeSchema.optional(),
  reference: noteSchema.optional(),
});
const updateInput = z
  .strictObject({
    ...writeVersion,
    id: uuid,
    label: labelSchema.optional(),
    kind: kindSchema.optional(),
    provenance: noteSchema.optional(),
    permission: permissionSchema.optional(),
    scope: scopeSchema.optional(),
    reference: noteSchema.optional(),
  })
  .refine(
    (input) =>
      ["label", "kind", "provenance", "permission", "scope", "reference"].some(
        (key) => key in input,
      ),
    "Specify at least one field to update.",
  );
const idVersion = z.strictObject({ ...writeVersion, id: uuid });
const reviewInput = z.strictObject({
  ...writeVersion,
  id: uuid,
  decision: z.enum(["verified", "denied"]),
});
const clearInput = z.strictObject({
  ...writeVersion,
  confirm: z.literal(true),
});

function fail(message, httpStatus = 400) {
  throw Object.assign(Error(message), { httpStatus });
}

function parse(schema, value, fallback) {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  fail(fallback || result.error.issues[0]?.message || "Invalid input.");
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

function emptyValue() {
  return { items: [], cleared: false, clearedAt: null, clearedBy: null };
}

function active(items) {
  return items.filter((item) => item.status !== "retired");
}

function complete(item) {
  return (
    item.provenance.length > 0 &&
    item.reference.length > 0 &&
    item.scope.length > 0 &&
    item.permission !== "unknown"
  );
}

function nextStatus(item) {
  if (
    item.status === "retired" ||
    item.status === "verified" ||
    item.status === "denied"
  )
    return item.status;
  return complete(item) ? "pending" : "unknown";
}

function blockersFor(items, episode) {
  const live = active(items);
  const blockers = [];
  if (!live.some((item) => item.kind === "source"))
    blockers.push("Add the source recording.");
  for (const item of live) {
    if (item.permission === "unknown")
      blockers.push(item.label + ": permission is unknown.");
    if (item.permission === "denied" || item.status === "denied")
      blockers.push(item.label + ": permission is denied.");
    if (item.status !== "verified")
      blockers.push(item.label + ": needs human review.");
    if (!complete(item))
      blockers.push(
        item.label +
          ": provenance, permission, scope and reference are required.",
      );
    if (item.permission === "platform" && item.scope.length !== 1)
      blockers.push(
        item.label + ": platform library music stays on one destination.",
      );
  }
  return [...new Set(blockers)];
}

// Every declared live asset is present in the shared master until the
// creator retires it. A single-platform licence cannot clear other cuts.
export function clearedFor(rights, channel) {
  if (!rights?.cleared || !Array.isArray(rights.items)) return false;
  const items = active(rights.items);
  return (
    items.some((item) => item.kind === "source") &&
    items.every(
      (item) =>
        item.status === "verified" &&
        ["owned", "licensed", "platform"].includes(item.permission) &&
        Array.isArray(item.scope) &&
        item.scope.includes(channel) &&
        (item.permission !== "platform" || item.scope.length === 1),
    )
  );
}

function snapshot(db, episodeId) {
  const record = db.read(SECTION, episodeId);
  if (!record || typeof record !== "object")
    fail("Workspace store unavailable.");
  const version = parse(
    versionSchema,
    record.version,
    "Invalid rights version.",
  );
  if (record.value == null) return { version, value: emptyValue() };
  return {
    version,
    value: parse(valueSchema, record.value, "Invalid rights register."),
  };
}

function present(version, value, episode) {
  const blockers = blockersFor(value.items, episode);
  const cleared = value.cleared === true && blockers.length === 0;
  return {
    version,
    items: value.items,
    cleared,
    clearedAt: cleared ? value.clearedAt : null,
    clearedBy: cleared ? value.clearedBy : null,
    clearedChannels: CHANNELS.filter(
      (key) => cleared && clearedFor(value, key),
    ),
    ready: blockers.length === 0,
    blockers,
  };
}

function revoke(value) {
  return { ...value, cleared: false, clearedAt: null, clearedBy: null };
}

function requireRole(actor, allowed, message) {
  if (!allowed.includes(actor.role)) fail(message, 403);
}

function requireVersion(record, version) {
  if (record.version !== version)
    fail("Rights changed. Reload the latest version.", 409);
}

function guardPlatform(permission, scope) {
  if (permission === "platform" && scope.length !== 1)
    fail("Platform library music stays on one destination.");
}

function write(db, episodeId, version, value) {
  return db.write(SECTION, episodeId, version, valueSchema.parse(value));
}

function findItem(items, id) {
  const item = items.find((entry) => entry.id === id);
  if (!item) fail("Unknown rights item.");
  if (item.status === "retired") fail("That rights item is retired.");
  return item;
}

export async function handle({ action, input, episode, actor, db, now }) {
  if (!db || typeof db.read !== "function" || typeof db.write !== "function")
    fail("Workspace store unavailable.");
  actor = parse(actorSchema, actor, "Invalid actor.");
  episode = parse(episodeSchema, episode, "Invalid episode.");
  now = parse(nowSchema, now, "Use an ISO 8601 UTC timestamp.");
  if (looksLikePath(actor.id) || looksLikeSecret(actor.id))
    fail("Invalid actor.");

  const record = snapshot(db, episode.id);

  if (action === "read") {
    parse(readInput, input ?? {}, "Read takes no input.");
    return present(record.version, record.value, episode);
  }

  if (action === "add") {
    requireRole(
      actor,
      ["owner", "editor"],
      "Only an owner or editor can add rights items.",
    );
    const body = parse(addInput, input, "Invalid rights item.");
    requireVersion(record, body.version);
    if (record.value.items.length >= MAX_ITEMS)
      fail("Rights register is full.");
    const permission = body.permission ?? "unknown";
    const scope = body.scope ?? [];
    guardPlatform(permission, scope);
    const item = {
      id: randomUUID(),
      label: cleanText(body.label, "label"),
      kind: body.kind,
      status: "unknown",
      provenance: cleanText(body.provenance, "provenance"),
      permission,
      scope,
      reference: cleanText(body.reference, "reference"),
      createdAt: now,
      updatedAt: now,
      verifiedAt: null,
      verifiedBy: null,
    };
    if (!item.label) fail("Enter a label.");
    if (
      item.kind === "source" &&
      active(record.value.items).some((entry) => entry.kind === "source")
    )
      fail("This episode already has a source recording.");
    item.status = nextStatus(item);
    const value = revoke({
      ...record.value,
      items: [...record.value.items, item],
    });
    const saved = write(db, episode.id, record.version, value);
    return present(saved.version, saved.value, episode);
  }

  if (action === "update") {
    requireRole(
      actor,
      ["owner", "editor"],
      "Only an owner or editor can update rights items.",
    );
    const body = parse(updateInput, input, "Invalid rights update.");
    requireVersion(record, body.version);
    const current = findItem(record.value.items, body.id);
    const next = {
      ...current,
      label:
        body.label !== undefined
          ? cleanText(body.label, "label")
          : current.label,
      kind: body.kind ?? current.kind,
      provenance:
        body.provenance !== undefined
          ? cleanText(body.provenance, "provenance")
          : current.provenance,
      permission: body.permission ?? current.permission,
      scope: body.scope ?? current.scope,
      reference:
        body.reference !== undefined
          ? cleanText(body.reference, "reference")
          : current.reference,
      updatedAt: now,
      verifiedAt: null,
      verifiedBy: null,
    };
    if (!next.label) fail("Enter a label.");
    guardPlatform(next.permission, next.scope);
    if (
      next.kind === "source" &&
      active(record.value.items).some(
        (entry) => entry.kind === "source" && entry.id !== next.id,
      )
    )
      fail("This episode already has a source recording.");
    next.status = nextStatus({ ...next, status: "unknown" });
    const value = revoke({
      ...record.value,
      items: record.value.items.map((entry) =>
        entry.id === next.id ? next : entry,
      ),
    });
    const saved = write(db, episode.id, record.version, value);
    return present(saved.version, saved.value, episode);
  }

  if (action === "retire") {
    requireRole(
      actor,
      ["owner", "editor"],
      "Only an owner or editor can retire rights items.",
    );
    const body = parse(idVersion, input, "Invalid retire request.");
    requireVersion(record, body.version);
    const current = findItem(record.value.items, body.id);
    const retired = {
      ...current,
      status: "retired",
      updatedAt: now,
    };
    const value = revoke({
      ...record.value,
      items: record.value.items.map((entry) =>
        entry.id === retired.id ? retired : entry,
      ),
    });
    const saved = write(db, episode.id, record.version, value);
    return present(saved.version, saved.value, episode);
  }

  if (action === "review") {
    requireRole(
      actor,
      ["owner", "reviewer"],
      "Only an owner or reviewer can review rights.",
    );
    const body = parse(reviewInput, input, "Invalid review.");
    requireVersion(record, body.version);
    const current = findItem(record.value.items, body.id);
    if (body.decision === "verified") {
      if (current.permission === "unknown")
        fail("Unknown permission cannot be verified.");
      if (current.permission === "denied")
        fail("Denied permission cannot be verified.");
      if (!complete(current))
        fail(
          "Provenance, permission, scope and a supporting reference are required.",
        );
      guardPlatform(current.permission, current.scope);
    }
    const reviewed = {
      ...current,
      status: body.decision,
      permission: body.decision === "denied" ? "denied" : current.permission,
      updatedAt: now,
      verifiedAt: now,
      verifiedBy: actor.id,
    };
    const value = revoke({
      ...record.value,
      items: record.value.items.map((entry) =>
        entry.id === reviewed.id ? reviewed : entry,
      ),
    });
    const saved = write(db, episode.id, record.version, value);
    return present(saved.version, saved.value, episode);
  }

  if (action === "clear") {
    requireRole(
      actor,
      ["owner", "reviewer"],
      "Only an owner or reviewer can clear rights.",
    );
    const body = parse(
      clearInput,
      input,
      "Confirm clearance after reviewing every declared asset.",
    );
    requireVersion(record, body.version);
    const blockers = blockersFor(record.value.items, episode);
    if (blockers.length) fail(blockers[0]);
    const value = {
      ...record.value,
      cleared: true,
      clearedAt: now,
      clearedBy: actor.id,
    };
    const saved = write(db, episode.id, record.version, value);
    return present(saved.version, saved.value, episode);
  }

  fail("Unknown rights action.");
}
