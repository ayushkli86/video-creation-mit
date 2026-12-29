import { duration } from "../../studio/episodes/cut.js";
import { randomUUID } from "node:crypto";
import { z } from "zod";

const SECTION = "accounts";
const CHANNELS = ["tiktok", "youtube", "x", "instagram"];
const ROUTES = ["manual", "buffer", "direct"];
const PERMISSIONS = ["unknown", "granted", "expired", "missing"];
const ACCOUNT_TYPES = ["unknown", "personal", "professional"];
const ROLES = ["owner", "editor", "reviewer"];
const MAX_ACCOUNTS = 32;
const MIB = 1024 * 1024;
// Report defaults for Buffer Free rehearsal. Owners can override per profile.
const BUFFER_MAX_PENDING = 10;
const BUFFER_MAX_BYTES = 100 * MIB;
const BUFFER_CHANNELS = ["tiktok", "instagram", "x"];
const CHANNEL_PRIVACY = {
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
const TIKTOK_PRIVATE = new Set(["private", "SELF_ONLY"]);
const CHANNEL_NAME = {
  tiktok: "TikTok",
  youtube: "YouTube",
  x: "X",
  instagram: "Instagram",
};

const uuid = z.uuid().lowercase();
const versionSchema = z.int().nonnegative();
const channelSchema = z.enum(CHANNELS);
const routeSchema = z.enum(ROUTES);
const permissionSchema = z.enum(PERMISSIONS);
const accountTypeSchema = z.enum(ACCOUNT_TYPES);
const nowSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/);
const actorSchema = z.strictObject({
  id: z.string().min(1).max(80).regex(/\S/),
  role: z.enum(ROLES),
});
const text = (max) =>
  z
    .string()
    .max(max)
    .refine(
      (value) => !/[\x00-\x1f\x7f]/.test(value),
      "Remove control characters.",
    );
const labelSchema = text(80)
  .trim()
  .refine((value) => /\S/.test(value), "Enter a profile label.");
const notesSchema = text(240);
const privacyOptionSchema = text(40).refine(
  (value) => /\S/.test(value),
  "Enter a privacy option.",
);
const optionalCount = z.int().min(0).max(1_000_000_000).nullable();
const optionalBytes = z
  .int()
  .min(0)
  .max(8 * 1024 * MIB)
  .nullable();
const expireSchema = z.union([nowSchema, z.null()]);

const settingsSchema = z.strictObject({
  privacy: z.string().max(40),
  comments: z.boolean().nullable(),
  duet: z.boolean().nullable(),
  stitch: z.boolean().nullable(),
  madeForKids: z.boolean().nullable(),
  disclosure: z.boolean().nullable(),
  nativeFinish: z.boolean().nullable(),
});
const destinationSchema = z.strictObject({
  accountId: uuid.nullable(),
  settings: settingsSchema,
});
const destinationsSchema = z.strictObject({
  tiktok: destinationSchema,
  youtube: destinationSchema,
  x: destinationSchema,
  instagram: destinationSchema,
});
const accountSchema = z.strictObject({
  id: uuid,
  channel: channelSchema,
  label: labelSchema,
  route: routeSchema,
  active: z.boolean(),
  permissions: permissionSchema,
  permissionsExpireAt: expireSchema,
  accountType: accountTypeSchema,
  privacyOptions: z.array(privacyOptionSchema).max(12),
  commentsDisabled: z.boolean(),
  duetDisabled: z.boolean(),
  stitchDisabled: z.boolean(),
  maxDurationSec: optionalCount,
  maxBytes: optionalBytes,
  maxPending: optionalCount,
  remainingQuota: optionalCount,
  audited: z.boolean(),
  nativeFinish: z.boolean(),
  notes: notesSchema,
});
const valueSchema = z.strictObject({
  accounts: z.array(accountSchema).max(MAX_ACCOUNTS),
  destinations: destinationsSchema,
});

const capabilityFields = {
  permissions: permissionSchema.optional(),
  permissionsExpireAt: expireSchema.optional(),
  accountType: accountTypeSchema.optional(),
  privacyOptions: z.array(privacyOptionSchema).max(12).optional(),
  commentsDisabled: z.boolean().optional(),
  duetDisabled: z.boolean().optional(),
  stitchDisabled: z.boolean().optional(),
  maxDurationSec: optionalCount.optional(),
  maxBytes: optionalBytes.optional(),
  maxPending: optionalCount.optional(),
  remainingQuota: optionalCount.optional(),
  audited: z.boolean().optional(),
  nativeFinish: z.boolean().optional(),
  notes: notesSchema.optional(),
};
const createInput = z.strictObject({
  version: versionSchema,
  channel: channelSchema,
  label: labelSchema,
  route: routeSchema.optional(),
  active: z.boolean().optional(),
  ...capabilityFields,
});
const updateInput = z
  .strictObject({
    version: versionSchema,
    id: uuid,
    channel: channelSchema.optional(),
    label: labelSchema.optional(),
    route: routeSchema.optional(),
    active: z.boolean().optional(),
    ...capabilityFields,
  })
  .refine(
    (input) =>
      [
        "channel",
        "label",
        "route",
        "active",
        "permissions",
        "permissionsExpireAt",
        "accountType",
        "privacyOptions",
        "commentsDisabled",
        "duetDisabled",
        "stitchDisabled",
        "maxDurationSec",
        "maxBytes",
        "maxPending",
        "remainingQuota",
        "audited",
        "nativeFinish",
        "notes",
      ].some((key) => key in input),
    "Specify at least one field to update.",
  );
const removeInput = z.strictObject({ version: versionSchema, id: uuid });
const destinationInput = z.strictObject({
  version: versionSchema,
  channel: channelSchema,
  accountId: uuid.nullable(),
  settings: settingsSchema,
});
const checkInput = z.strictObject({
  channel: channelSchema,
  bytes: z
    .int()
    .min(0)
    .max(8 * 1024 * MIB)
    .optional(),
  pending: z.int().min(0).max(1_000_000).optional(),
});
const readInput = z.strictObject({});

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
    fail("Store a label, not a file path, in " + field + ".");
  if (looksLikeSecret(next))
    fail("Do not store keys, tokens or passwords in " + field + ".");
  return next;
}

function rejectSecrets(value, path = "input") {
  if (typeof value === "string") {
    if (looksLikeSecret(value) || looksLikePath(value))
      fail("Do not store paths, keys, tokens or passwords.");
    return;
  }
  if (!value || typeof value !== "object") return;
  for (const [key, item] of Object.entries(value)) {
    if (
      /^(?:password|secret|token|api[-_]?key|access[-_]?token|refresh[-_]?token|client[-_]?secret|authorization)$/i.test(
        key,
      )
    )
      fail("Do not store keys, tokens or passwords.");
    rejectSecrets(item, path + "." + key);
  }
}

function blankSettings() {
  return {
    privacy: "",
    comments: null,
    duet: null,
    stitch: null,
    madeForKids: null,
    disclosure: null,
    nativeFinish: null,
  };
}

function blankDestination() {
  return { accountId: null, settings: blankSettings() };
}

function emptyValue() {
  return {
    accounts: [],
    destinations: {
      tiktok: blankDestination(),
      youtube: blankDestination(),
      x: blankDestination(),
      instagram: blankDestination(),
    },
  };
}

function normalizeAccount(raw) {
  if (!raw || typeof raw !== "object") fail("Invalid accounts register.");
  return parse(
    accountSchema,
    {
      id: raw.id,
      channel: raw.channel,
      label: raw.label,
      route: ROUTES.includes(raw.route) ? raw.route : "manual",
      active: raw.active !== false,
      permissions: PERMISSIONS.includes(raw.permissions)
        ? raw.permissions
        : "unknown",
      permissionsExpireAt: raw.permissionsExpireAt ?? null,
      accountType: ACCOUNT_TYPES.includes(raw.accountType)
        ? raw.accountType
        : "unknown",
      privacyOptions: Array.isArray(raw.privacyOptions)
        ? raw.privacyOptions
        : [],
      commentsDisabled: raw.commentsDisabled === true,
      duetDisabled: raw.duetDisabled === true,
      stitchDisabled: raw.stitchDisabled === true,
      maxDurationSec: raw.maxDurationSec ?? null,
      maxBytes: raw.maxBytes ?? null,
      maxPending: raw.maxPending ?? null,
      remainingQuota: raw.remainingQuota ?? null,
      audited: raw.audited === true,
      nativeFinish: raw.nativeFinish === true,
      notes: typeof raw.notes === "string" ? raw.notes : "",
    },
    "Invalid accounts register.",
  );
}

function normalizeDestination(raw) {
  const settings =
    raw?.settings && typeof raw.settings === "object" ? raw.settings : {};
  return parse(
    destinationSchema,
    {
      accountId: raw?.accountId ?? null,
      settings: {
        privacy: typeof settings.privacy === "string" ? settings.privacy : "",
        comments:
          typeof settings.comments === "boolean" ? settings.comments : null,
        duet: typeof settings.duet === "boolean" ? settings.duet : null,
        stitch: typeof settings.stitch === "boolean" ? settings.stitch : null,
        madeForKids:
          typeof settings.madeForKids === "boolean"
            ? settings.madeForKids
            : null,
        disclosure:
          typeof settings.disclosure === "boolean" ? settings.disclosure : null,
        nativeFinish:
          typeof settings.nativeFinish === "boolean"
            ? settings.nativeFinish
            : null,
      },
    },
    "Invalid accounts register.",
  );
}

function normalizeValue(raw) {
  const value = emptyValue();
  value.accounts = Array.isArray(raw.accounts)
    ? raw.accounts.map(normalizeAccount)
    : [];
  if (raw.destinations && typeof raw.destinations === "object") {
    for (const channel of CHANNELS) {
      if (raw.destinations[channel])
        value.destinations[channel] = normalizeDestination(
          raw.destinations[channel],
        );
    }
  }
  return parse(valueSchema, value, "Invalid accounts register.");
}

function snapshot(db) {
  const record = db.read(SECTION, "global");
  if (!record || typeof record !== "object")
    fail("Workspace store unavailable.");
  const version = versionSchema.parse(record.version);
  if (record.value == null) return { version, value: emptyValue() };
  return { version, value: normalizeValue(record.value) };
}

function present(version, value, actor) {
  return {
    version,
    accounts: value.accounts,
    destinations: value.destinations,
    canEdit: actor.role === "owner",
  };
}

function write(db, version, value) {
  return db.write(SECTION, "global", version, valueSchema.parse(value));
}

function requireOwner(actor) {
  if (actor.role !== "owner")
    fail("Only the owner can manage channel profiles.", 403);
}

function requireVersion(record, version) {
  if (record.version !== version)
    fail("Accounts changed. Reload the latest version.", 409);
}

function findAccount(accounts, id) {
  const account = accounts.find((entry) => entry.id === id);
  if (!account) fail("Unknown channel profile.");
  return account;
}

function defaultsFor(channel, body) {
  return {
    id: randomUUID(),
    channel,
    label: cleanText(body.label, "label"),
    route: body.route ?? "manual",
    active: body.active ?? true,
    permissions: body.permissions ?? "unknown",
    permissionsExpireAt: body.permissionsExpireAt ?? null,
    accountType: body.accountType ?? "unknown",
    privacyOptions: (body.privacyOptions ?? []).map((item) =>
      cleanText(item, "privacy option"),
    ),
    commentsDisabled: body.commentsDisabled ?? false,
    duetDisabled: body.duetDisabled ?? false,
    stitchDisabled: body.stitchDisabled ?? false,
    maxDurationSec: body.maxDurationSec ?? null,
    maxBytes: body.maxBytes ?? null,
    maxPending: body.maxPending ?? null,
    remainingQuota: body.remainingQuota ?? null,
    audited: body.audited ?? false,
    nativeFinish: body.nativeFinish ?? false,
    notes: cleanText(body.notes ?? "", "notes"),
  };
}

function durationSec(episode, channel) {
  const start = episode?.starts?.[episode.opening];
  const end = episode?.end;
  if (!Number.isInteger(start) || !Number.isInteger(end) || end <= start)
    return null;
  return duration(episode, channel) / 30;
}

function privacyChoices(account) {
  const defaults = CHANNEL_PRIVACY[account?.channel] || [];
  const recorded = Array.isArray(account?.privacyOptions)
    ? account.privacyOptions
    : [];
  return [...new Set([...defaults, ...recorded])];
}

function chosen(value) {
  return value === true || value === false;
}

function permissionState(account, now) {
  if (!account) return "unknown";
  if (account.permissions === "expired" || account.permissions === "missing")
    return account.permissions;
  if (
    account.permissionsExpireAt &&
    Date.parse(account.permissionsExpireAt) <= Date.parse(now)
  )
    return "expired";
  return account.permissions || "unknown";
}

function limitBytes(account) {
  if (account.maxBytes != null) return account.maxBytes;
  if (account.route === "buffer") return BUFFER_MAX_BYTES;
  return null;
}

function limitPending(account) {
  if (account.maxPending != null) return account.maxPending;
  if (account.route === "buffer") return BUFFER_MAX_PENDING;
  return null;
}

export function preflight({
  account,
  episode,
  settings,
  bytes,
  pending,
  now,
} = {}) {
  const issues = [];
  const reminders = [];
  const channel = account?.channel;
  const name = CHANNEL_NAME[channel] || "this destination";
  const route = account?.route || "manual";
  const chosenSettings =
    settings && typeof settings === "object" ? settings : {};
  const stamp = typeof now === "string" ? now : "";

  reminders.push("Dry run only. Nothing is published from this computer.");

  if (!account) {
    issues.push("No account selected.");
    reminders.push(
      "Download the MP4 and post it manually. No social connection is required.",
    );
    return { ready: false, issues, reminders };
  }
  if (!CHANNELS.includes(channel)) {
    issues.push("Unknown destination.");
    return { ready: false, issues, reminders };
  }
  if (!ROUTES.includes(route)) issues.push("Unknown delivery route.");
  if (account.active === false) issues.push(account.label + " is inactive.");

  const output = episode?.outputs?.[channel];
  if (!episode || typeof episode !== "object")
    issues.push("Episode is missing.");
  else if (!output) issues.push(name + " has no output on this episode.");
  else {
    if (output.approved !== true)
      issues.push("Approve " + name + " before delivery.");
    if (channel === "youtube" && !String(output.title || "").trim())
      issues.push("YouTube needs a title.");
    if (channel === "x" && !String(output.post || "").trim())
      issues.push("X needs text that still makes sense with the sound off.");
    if (
      channel !== "x" &&
      channel !== "youtube" &&
      !String(output.post || "").trim()
    )
      reminders.push(name + " has no post text yet.");
  }

  const seconds = durationSec(episode, channel);
  if (
    account.maxDurationSec != null &&
    seconds != null &&
    seconds > account.maxDurationSec
  )
    issues.push(
      name +
        " duration is " +
        seconds +
        "s; the recorded limit is " +
        account.maxDurationSec +
        "s.",
    );

  if (route === "manual") {
    reminders.push(
      "Manual delivery: export the package and finish in " + name + ".",
    );
  } else {
    const state = permissionState(account, stamp);
    if (state === "unknown")
      issues.push(
        name +
          " permissions are unknown. Record the current report or deliver manually.",
      );
    if (state === "missing")
      issues.push(
        name +
          " permissions are missing. Deliver manually or record a new report.",
      );
    if (state === "expired")
      issues.push(
        name + " permissions expired. Record a new report or deliver manually.",
      );
  }

  if (!chosenSettings.privacy) issues.push(name + " privacy is not selected.");
  else if (!privacyChoices(account).includes(chosenSettings.privacy))
    issues.push(name + " privacy is not in the recorded options.");

  if (channel === "tiktok") {
    if (
      !chosen(chosenSettings.comments) ||
      !chosen(chosenSettings.duet) ||
      !chosen(chosenSettings.stitch)
    )
      issues.push("Choose TikTok comments, Duet and Stitch explicitly.");
    if (account.commentsDisabled && chosenSettings.comments === true)
      issues.push("This TikTok account does not allow comments.");
    if (account.duetDisabled && chosenSettings.duet === true)
      issues.push("This TikTok account does not allow Duet.");
    if (account.stitchDisabled && chosenSettings.stitch === true)
      issues.push("This TikTok account does not allow Stitch.");
    if (
      route === "direct" &&
      account.audited !== true &&
      chosenSettings.privacy &&
      !TIKTOK_PRIVATE.has(chosenSettings.privacy)
    )
      issues.push(
        "An unaudited TikTok client can only post privately. Choose a private audience or deliver manually.",
      );
    if (!chosen(chosenSettings.disclosure))
      reminders.push(
        "TikTok commercial or synthetic disclosure is still unselected.",
      );
  }

  if (channel === "instagram") {
    if (route !== "manual" && account.accountType === "personal")
      issues.push(
        "Instagram publishing needs a professional creator or business account. Manual delivery is still available.",
      );
    else if (route !== "manual" && account.accountType !== "professional")
      issues.push(
        "Instagram account type is unknown. Record a professional account or deliver manually.",
      );
    if (account.accountType === "personal")
      reminders.push(
        "A personal Instagram account can still download the Reel and post it manually.",
      );
  }

  if (channel === "youtube") {
    if (!chosen(chosenSettings.madeForKids))
      issues.push("YouTube audience (made for kids) is not selected.");
    if (!chosen(chosenSettings.disclosure))
      issues.push(
        "YouTube synthetic or altered content disclosure is not selected.",
      );
    if (route === "buffer")
      issues.push(
        "Buffer Free covers TikTok, Instagram and X. Use YouTube Studio or a direct rehearsal.",
      );
    if (route === "direct") {
      if (account.remainingQuota == null)
        reminders.push(
          "YouTube insert quota is unknown. Record the remaining quota or upload in Studio.",
        );
      else if (account.remainingQuota < 1)
        issues.push(
          "YouTube insert quota is exhausted. Upload in Studio or wait for the quota to renew.",
        );
    }
  }

  if (channel === "x" && route === "direct")
    issues.push(
      "Direct X API is paid and disabled. Use Buffer or manual delivery.",
    );

  if (route === "buffer") {
    if (!BUFFER_CHANNELS.includes(channel) && channel !== "youtube")
      issues.push("Buffer is not available for " + name + ".");
    const maxPending = limitPending(account);
    const maxBytes = limitBytes(account);
    if (!Number.isInteger(pending) || pending < 0)
      issues.push("Buffer pending count is unknown.");
    else if (pending >= maxPending)
      issues.push(
        "Buffer already has " +
          pending +
          " pending posts on this channel. The recorded limit is " +
          maxPending +
          ". Wait for a slot or deliver manually.",
      );
    if (bytes == null)
      reminders.push(
        "File size is unknown. Confirm the MP4 is within the Buffer limit before sending.",
      );
    else if (!Number.isInteger(bytes) || bytes < 0)
      issues.push("File size is unknown.");
    else if (bytes > maxBytes)
      issues.push(
        "File is " +
          bytes +
          " bytes; Buffer local upload allows at most " +
          maxBytes +
          " bytes. Deliver the file manually.",
      );
  } else if (account.maxBytes != null) {
    if (Number.isInteger(bytes) && bytes > account.maxBytes)
      issues.push(
        name +
          " file is " +
          bytes +
          " bytes; the recorded limit is " +
          account.maxBytes +
          " bytes.",
      );
  }

  if (account.nativeFinish === true || chosenSettings.nativeFinish === true)
    reminders.push(
      "Finish native effects in " + name + ". The delivery stays pending.",
    );
  else if (chosenSettings.nativeFinish == null)
    reminders.push(
      "Record whether " + name + " still needs a native finish in the app.",
    );

  if (route !== "manual")
    reminders.push(
      "If this route is blocked, download the package and post manually.",
    );

  return { ready: issues.length === 0, issues, reminders };
}

function runCheck(value, episode, channel, bytes, pending, now) {
  const destination = value.destinations[channel];
  const account = destination.accountId
    ? value.accounts.find((entry) => entry.id === destination.accountId) || null
    : {
        channel,
        route: "manual",
        active: true,
        label: "Manual " + CHANNEL_NAME[channel],
        permissions: "unknown",
        accountType: "unknown",
        privacyOptions: [],
        commentsDisabled: false,
        duetDisabled: false,
        stitchDisabled: false,
        maxDurationSec: null,
        maxBytes: null,
        maxPending: null,
        remainingQuota: null,
        audited: false,
        nativeFinish: false,
      };
  if (destination.accountId && !account)
    return {
      ready: false,
      issues: [
        "The selected " + CHANNEL_NAME[channel] + " profile is missing.",
      ],
      reminders: [
        "Download the MP4 and post it manually. No social connection is required.",
      ],
    };
  if (!destination.accountId) {
    const result = preflight({
      account,
      episode,
      settings: destination.settings,
      bytes,
      pending,
      now,
    });
    result.reminders.unshift(
      "No channel profile is selected. Manual delivery is still available.",
    );
    return result;
  }
  if (account.channel !== channel)
    return {
      ready: false,
      issues: ["The selected profile belongs to another destination."],
      reminders: [
        "Choose a " + CHANNEL_NAME[channel] + " profile or deliver manually.",
      ],
    };
  return preflight({
    account,
    episode,
    settings: destination.settings,
    bytes,
    pending,
    now,
  });
}

export async function handle({ action, input, episode, actor, db, now }) {
  if (!db || typeof db.read !== "function" || typeof db.write !== "function")
    fail("Workspace store unavailable.");
  actor = parse(actorSchema, actor, "Invalid actor.");
  now = parse(nowSchema, now, "Use an ISO 8601 UTC timestamp.");
  if (looksLikePath(actor.id) || looksLikeSecret(actor.id))
    fail("Invalid actor.");
  if (input == null) input = {};
  if (typeof input !== "object" || Array.isArray(input)) fail("Invalid input.");
  rejectSecrets(input);

  const record = snapshot(db);

  if (action === "read") {
    parse(readInput, input, "Read takes no input.");
    return present(record.version, record.value, actor);
  }

  if (action === "check") {
    const body = parse(checkInput, input, "Invalid delivery check.");
    return {
      version: record.version,
      channel: body.channel,
      ...runCheck(
        record.value,
        episode,
        body.channel,
        body.bytes,
        body.pending,
        now,
      ),
    };
  }

  requireOwner(actor);

  if (action === "create") {
    const body = parse(createInput, input, "Invalid channel profile.");
    requireVersion(record, body.version);
    if (record.value.accounts.length >= MAX_ACCOUNTS)
      fail("Channel profile limit reached.");
    const account = defaultsFor(body.channel, body);
    if (!account.label) fail("Enter a profile label.");
    const saved = write(db, record.version, {
      ...record.value,
      accounts: [...record.value.accounts, account],
    });
    return present(saved.version, saved.value, actor);
  }

  if (action === "update") {
    const body = parse(updateInput, input, "Invalid channel profile update.");
    requireVersion(record, body.version);
    const current = findAccount(record.value.accounts, body.id);
    const next = {
      ...current,
      channel: body.channel ?? current.channel,
      label:
        body.label !== undefined
          ? cleanText(body.label, "label")
          : current.label,
      route: body.route ?? current.route,
      active: body.active ?? current.active,
      permissions: body.permissions ?? current.permissions,
      permissionsExpireAt:
        body.permissionsExpireAt !== undefined
          ? body.permissionsExpireAt
          : current.permissionsExpireAt,
      accountType: body.accountType ?? current.accountType,
      privacyOptions:
        body.privacyOptions !== undefined
          ? body.privacyOptions.map((item) => cleanText(item, "privacy option"))
          : current.privacyOptions,
      commentsDisabled: body.commentsDisabled ?? current.commentsDisabled,
      duetDisabled: body.duetDisabled ?? current.duetDisabled,
      stitchDisabled: body.stitchDisabled ?? current.stitchDisabled,
      maxDurationSec:
        body.maxDurationSec !== undefined
          ? body.maxDurationSec
          : current.maxDurationSec,
      maxBytes: body.maxBytes !== undefined ? body.maxBytes : current.maxBytes,
      maxPending:
        body.maxPending !== undefined ? body.maxPending : current.maxPending,
      remainingQuota:
        body.remainingQuota !== undefined
          ? body.remainingQuota
          : current.remainingQuota,
      audited: body.audited ?? current.audited,
      nativeFinish: body.nativeFinish ?? current.nativeFinish,
      notes:
        body.notes !== undefined
          ? cleanText(body.notes, "notes")
          : current.notes,
    };
    if (!next.label) fail("Enter a profile label.");
    const destinations = { ...record.value.destinations };
    if (next.channel !== current.channel) {
      for (const channel of CHANNELS) {
        if (destinations[channel].accountId === next.id)
          destinations[channel] = { ...destinations[channel], accountId: null };
      }
    }
    const saved = write(db, record.version, {
      accounts: record.value.accounts.map((entry) =>
        entry.id === next.id ? next : entry,
      ),
      destinations,
    });
    return present(saved.version, saved.value, actor);
  }

  if (action === "remove") {
    const body = parse(removeInput, input, "Invalid remove request.");
    requireVersion(record, body.version);
    findAccount(record.value.accounts, body.id);
    const destinations = { ...record.value.destinations };
    for (const channel of CHANNELS) {
      if (destinations[channel].accountId === body.id)
        destinations[channel] = { ...destinations[channel], accountId: null };
    }
    const saved = write(db, record.version, {
      accounts: record.value.accounts.filter((entry) => entry.id !== body.id),
      destinations,
    });
    return present(saved.version, saved.value, actor);
  }

  if (action === "destination") {
    const body = parse(
      destinationInput,
      input,
      "Invalid destination settings.",
    );
    requireVersion(record, body.version);
    if (body.accountId) {
      const account = findAccount(record.value.accounts, body.accountId);
      if (account.channel !== body.channel)
        fail("Choose a profile for this destination.");
    }
    const settings = {
      ...blankSettings(),
      ...body.settings,
      privacy: cleanText(body.settings.privacy, "privacy"),
    };
    const saved = write(db, record.version, {
      ...record.value,
      destinations: {
        ...record.value.destinations,
        [body.channel]: { accountId: body.accountId, settings },
      },
    });
    return present(saved.version, saved.value, actor);
  }

  fail("Unknown accounts action.");
}
