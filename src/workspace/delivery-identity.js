// What a delivery is, shared by the calendar and the rehearsal. It is one
// destination, account and version of the content. The episode revision is
// deliberately not part of it: renaming or editing another network changes
// the revision but not what would be sent.
import { createHash } from "node:crypto";
import { z } from "zod";
import { cutCues, keptSpans } from "../../studio/episodes/cut.js";
import { animatedScene } from "../../studio/episodes/looks.js";

export const IN_FLIGHT = new Set([
  "handoff",
  "upload-pending",
  "processing",
  "ambiguous",
]);
const CLOSED_ENTRY = new Set(["completed", "rehearsed"]);

const hex = z.string().regex(/^[0-9a-f]{64}$/);
export const contentSchema = hex;
const approvalSchema = z.object({
  by: z.string().max(80),
  at: z.string().max(40),
  revision: z.int().nonnegative(),
});
// The receipt of what a person authorized. It lives outside the editable
// episode history, so restoring a revision cannot rewrite it.
export const consentSchema = z.strictObject({
  by: z.string().min(1).max(80),
  role: z.enum(["owner", "editor", "reviewer"]),
  at: z.string().max(40),
  revision: z.int().nonnegative(),
  content: hex,
  fingerprint: hex,
  accountId: z.string().max(80).nullable(),
  accountLabel: z.string().max(80),
  route: z.enum(["manual", "buffer", "direct"]),
  title: z.string().max(120),
  post: z.string().max(5000),
  privacy: z.string().max(40).nullable(),
  settings: z.record(z.string(), z.union([z.string(), z.boolean()])).nullable(),
  scheduledAt: z.string().max(40).nullable(),
  timeZone: z.string().max(80).nullable(),
  calendarId: z.string().max(80).nullable(),
  approval: approvalSchema.nullable(),
  file: z
    .strictObject({
      jobId: z.uuid(),
      manifestSha256: hex,
      videoSha256: hex,
      bytes: z.int().positive(),
      revision: z.int().nonnegative(),
    })
    .optional(),
});

export function stable(value) {
  if (Array.isArray(value)) return "[" + value.map(stable).join(",") + "]";
  if (value && typeof value === "object")
    return (
      "{" +
      Object.keys(value)
        .filter((key) => value[key] !== undefined)
        .sort()
        .map((key) => JSON.stringify(key) + ":" + stable(value[key]))
        .join(",") +
      "}"
    );
  return JSON.stringify(value ?? null);
}

const digest = (value) =>
  createHash("sha256").update(stable(value)).digest("hex");

// Everything that reaches the file or the post for one destination. Approval
// is permission, not content, and unused cues or cut ranges do not count.
export function contentHash(episode, channel) {
  const { approved, approval, range, ...output } = episode.outputs[channel];
  const cut = Array.isArray(episode.starts);
  const spans = cut ? keptSpans(episode, channel) : (range ?? null);
  const animated = animatedScene(output.presentation);
  const scenes =
    cut && output.captions && (output.presentation === "words" || animated)
      ? (episode.cues ?? [])
          .filter((cue) =>
            spans.some((r) => cue.start < r.end && cue.end > r.start),
          )
          .map((cue) =>
            animated ? { start: cue.start, end: cue.end, text: cue.text } : cue,
          )
      : undefined;
  const { width, height, frames, hasAudio } = episode.source ?? {};
  return digest({
    channel,
    source: { width, height, frames, hasAudio },
    output,
    spans,
    cues: cut ? cutCues(episode, channel) : (episode.cues ?? []),
    scenes,
  });
}

export function consentFor({
  episode,
  channel,
  actor,
  now,
  account,
  privacy = null,
  settings = null,
  scheduledAt = null,
  timeZone = null,
  calendarId = null,
  file,
}) {
  const output = episode.outputs[channel];
  const approval = approvalSchema.safeParse(output.approval);
  const what = {
    content: contentHash(episode, channel),
    accountId: account?.id ?? null,
    route: routeOf(account),
    privacy: privacy || settings?.privacy || null,
    settings: settings ? { ...settings } : null,
    scheduledAt,
    ...(file && { file }),
  };
  return consentSchema.parse({
    ...what,
    by: actor.id,
    role: actor.role,
    at: now,
    revision: episode.revision,
    fingerprint: digest({ channel, ...what }),
    accountLabel: account
      ? String(account.label || account.id).slice(0, 80)
      : "Local files",
    title: String(output.title ?? ""),
    post: String(output.post ?? ""),
    timeZone,
    calendarId,
    approval: approval.success ? approval.data : null,
  });
}

export function routeOf(account) {
  return ["buffer", "direct"].includes(account?.route)
    ? account.route
    : "manual";
}

// An unknown account may be the same one, so it never proves a new delivery.
export function sameAccount(a, b) {
  return !a || !b || a === b;
}

export const recordedContent = (record) =>
  record.content ?? record.consent?.content ?? null;

// Records written before fingerprints existed are compared through the saved
// revision they were made from. Null means that it can no longer be checked.
export async function contentIndex(records, episode, readRevision) {
  readRevision ??= async (id, revision) =>
    (await import("../episodes/store.js")).readEpisode(id, revision);
  const revisions = new Map([[episode.revision, episode]]);
  const index = new Map();
  for (const record of records) {
    if (!record || typeof record !== "object") continue;
    let content = recordedContent(record);
    if (!content && Number.isInteger(record.revision)) {
      try {
        if (!revisions.has(record.revision))
          revisions.set(
            record.revision,
            await readRevision(episode.id, record.revision),
          );
        content = contentHash(revisions.get(record.revision), record.channel);
      } catch {
        content = null;
      }
    }
    index.set(record, content);
  }
  return index;
}

export function matchesCurrent(record, index, episode) {
  const receipt = record.consent;
  const floor = episode.withdrawals?.[record.channel];
  if (floor != null && (receipt?.revision ?? record.revision) < floor)
    return false;
  if (
    receipt?.approval &&
    stable(episode.outputs?.[record.channel]?.approval) !==
      stable(receipt.approval)
  )
    return false;
  const content = index.get(record);
  return content
    ? content === contentHash(episode, record.channel)
    : record.revision === episode.revision;
}

// A lost response stays lost until somebody reconciles it, including records
// that an earlier version filed away as out of date after an unrelated edit.
export function unresolvedStatus(attempt) {
  if (attempt.status !== "outdated") return attempt.status;
  const before = attempt.history?.findLast(
    (item) => item.status !== "outdated",
  );
  return before?.status === "ambiguous" ? "ambiguous" : "outdated";
}

export function linked(attempt, entry) {
  if (attempt.channel !== entry.channel) return false;
  if (attempt.consent) return attempt.consent.calendarId === entry.id;
  return (
    !!attempt.scheduledAt &&
    attempt.scheduledAt === entry.scheduledAt &&
    sameAccount(attempt.accountId, entry.accountId)
  );
}

// kind "reminder" records a real manual post, so simulated uploads do not
// count against it. A rehearsal must not repeat either of the two.
export function confirmedDelivery({
  episode,
  channel,
  accountId,
  kind,
  attempts = [],
  entries = [],
  index,
  ignoreEntry = null,
}) {
  const content = contentHash(episode, channel);
  const output = episode.outputs[channel];
  const attempt = attempts.find((item) => {
    if (item.channel !== channel || item.status !== "confirmed") return false;
    if (kind === "reminder" && item.route !== "manual") return false;
    if (!sameAccount(item.accountId, accountId)) return false;
    const sent = index.get(item);
    return sent
      ? sent === content
      : item.title === output.title && item.post === output.post;
  });
  if (attempt) return true;
  // Closures without a fingerprint never said what was authorized.
  return entries.some(
    (entry) =>
      entry.id !== ignoreEntry &&
      entry.channel === channel &&
      CLOSED_ENTRY.has(entry.status) &&
      (kind !== "reminder" || entry.status === "completed") &&
      sameAccount(entry.accountId, accountId) &&
      recordedContent(entry) === content,
  );
}
