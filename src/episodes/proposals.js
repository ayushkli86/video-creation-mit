import { randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { duration as cutDuration } from "../../studio/episodes/cut.js";
import { outputPatch } from "../../studio/episodes/motion.js";
import { reviewChanges, intersectsLock } from "../../studio/episodes/review.js";
import { isDeepStrictEqual } from "node:util";
import {
  editEpisode,
  episodeDir,
  readEpisode,
  titleKeysSchema,
  episodeSchema,
  adaptationChanges,
} from "./store.js";

const uuid = z.uuid().lowercase();
const revisionNumber = z.int().nonnegative();
const normalized = z.number().min(0).max(1);
export const MAX_PROPOSAL_BYTES = 65536;
const request = z.strictObject({
  channel: z.enum(["tiktok", "youtube", "x", "instagram"]),
  changes: z
    .strictObject({
      title: z.string().max(120),
      keys: titleKeysSchema,
      x: normalized,
      y: normalized,
      titleFrames: z.int().min(0).max(18000),
    })
    .partial()
    .refine(
      (fields) =>
        Object.keys(fields).length > 0 &&
        !Object.values(fields).includes(undefined),
      "Specify at least one title field.",
    ),
  reason: z.string().trim().min(1).max(300),
  limit: z.int().positive().max(18000),
});
const metadata = {
  id: uuid,
  episodeId: uuid,
  revision: revisionNumber,
  created: z.iso.datetime(),
};
export const adaptationRequest = z.strictObject({
  kind: z.literal("adaptation"),
  channel: request.shape.channel,
  changes: adaptationChanges,
  allowDurationChange: z.boolean(),
  reason: request.shape.reason,
});
const record = z.union([
  request.extend(metadata),
  adaptationRequest.extend(metadata),
]);

// Records live beside the immutable proposal. A decision never rewrites it.
export const MAX_DECISIONS = 40;
const MAX_INLINE_CHANGES = 2048;
const OUTCOME = "outcome.json";
const RESTORED = "restored.json";
// Only the sign-in name and role, and only when the caller knows them.
const actorSchema = z.object({
  id: z.string().min(1).max(64),
  role: z.enum(["owner", "editor", "reviewer"]),
});
const noteSchema = z.string().trim().max(300);
const outcomeSchema = z.strictObject({
  status: z.enum(["accepted", "dismissed", "superseded"]),
  at: z.iso.datetime(),
  actor: actorSchema.nullable(),
  resultRevision: revisionNumber.nullable(),
  replacementId: uuid.nullable(),
  note: noteSchema.nullable(),
});
const restoredSchema = z.strictObject({
  proposalId: uuid,
  at: z.iso.datetime(),
  actor: actorSchema.nullable(),
});

function conflict() {
  throw Object.assign(Error("Episode changed. Review the latest revision."), {
    httpStatus: 409,
  });
}

function current(id, revision) {
  revisionNumber.parse(revision);
  const episode = readEpisode(id);
  if (episode.revision !== revision) conflict();
  return episode;
}

function proposedOutput(episode, proposal) {
  const { episodeId, revision, channel, changes, limit } = proposal;
  if (episode.id !== episodeId)
    throw Error("Proposal belongs to another episode.");
  if (episode.revision !== revision) conflict();
  const before = episode.outputs[channel];
  if (
    Object.entries(changes).every(([key, value]) =>
      isDeepStrictEqual(before[key], value),
    )
  )
    throw Error("The proposed title edit makes no changes.");

  // Both removing an existing title and extending it can affect later frames.
  const duration = cutDuration(episode, channel);
  const visibleEnd = ({ title, titleFrames }) =>
    title.trim() ? Math.min(duration, titleFrames) : 0;
  const after = { ...before, ...outputPatch(before, changes) };
  delete after.approval;
  if (proposal.kind === "adaptation") {
    const candidate = episodeSchema.parse({
      ...episode,
      outputs: { ...episode.outputs, [channel]: after },
    });
    if (
      !proposal.allowDurationChange &&
      cutDuration(candidate, channel) !== duration
    )
      throw Error(
        "The new cut would change duration. Confirm that change explicitly.",
      );
    if (intersectsLock(episode, candidate, channel))
      throw Error("The requested change overlaps a protected interval.");
    return { ...after, approved: false };
  }
  if (Math.max(visibleEnd(before), visibleEnd(after)) > limit)
    throw Error(
      `The title edit exceeds the requested frame limit [0, ${limit}).`,
    );
  const locks = episode.protections?.[channel];
  if (locks?.length) {
    const variant = {
      ...episode,
      outputs: { ...episode.outputs, [channel]: after },
    };
    if (
      reviewChanges(episode, variant, channel).ranges.some((r) =>
        locks.some((p) => r.start < p.end && p.start < r.end),
      )
    )
      throw Error("The requested change overlaps a protected interval.");
  }
  return { ...after, approved: false };
}

export function proposedEpisode(episode, proposal) {
  const parsed = record.parse(proposal);
  const output = proposedOutput(episode, parsed);
  const preview = structuredClone(episode);
  preview.outputs[parsed.channel] = output;
  return preview;
}

function folder(id, create = false) {
  const dir = join(episodeDir(id), "proposals");
  if (create) {
    try {
      mkdirSync(dir, { mode: 0o700 });
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
  }
  const stat = lstatSync(dir, { throwIfNoEntry: false });
  if (!stat) return null;
  if (!stat.isDirectory()) throw Error("Invalid proposals directory.");
  return dir;
}

export function proposeTitle(id, revision, options) {
  return saveProposal(id, revision, request.parse(options));
}
export function proposeAdaptation(id, revision, options) {
  return saveProposal(id, revision, adaptationRequest.parse(options));
}
function saveProposal(id, revision, parsed) {
  const proposal = {
    id: randomUUID(),
    episodeId: id,
    revision,
    ...parsed,
    created: new Date().toISOString(),
  };
  proposedOutput(current(id, revision), proposal);
  return store(proposal);
}
function store(proposal) {
  if (Buffer.byteLength(JSON.stringify(proposal)) > MAX_PROPOSAL_BYTES)
    throw Error("This proposal exceeds 64 KiB.");
  const dir = join(folder(proposal.episodeId, true), proposal.id);
  mkdirSync(dir, { mode: 0o700 });
  writeRecord(dir, "proposal.json", proposal);
  return proposal;
}

function writeRecord(dir, name, value) {
  const staging = join(dir, ".pending-" + randomUUID());
  try {
    writeFileSync(staging, JSON.stringify(value), {
      mode: 0o600,
      flag: "wx",
      flush: true,
    });
    renameSync(staging, join(dir, name));
  } catch (error) {
    rmSync(staging, { force: true });
    throw error;
  }
}

function unavailable() {
  throw Object.assign(
    Error("Proposal is no longer pending or was not found."),
    {
      httpStatus: 404,
    },
  );
}

function readPrivate(file) {
  const expected = lstatSync(file);
  if (!expected.isFile() || expected.nlink !== 1)
    throw Error("Expected a private proposal file.");
  const fd = openSync(
    file,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const actual = fstatSync(fd);
    if (
      actual.dev !== expected.dev ||
      actual.ino !== expected.ino ||
      actual.nlink !== 1 ||
      actual.size > MAX_PROPOSAL_BYTES
    )
      throw Error("Invalid proposal file.");
    return {
      value: JSON.parse(readFileSync(fd, "utf8")),
      modified: actual.mtimeMs,
    };
  } finally {
    closeSync(fd);
  }
}

function proposalFolder(root, proposalId) {
  uuid.parse(proposalId);
  if (!root) unavailable();
  const dir = join(root, proposalId);
  const stat = lstatSync(dir, { throwIfNoEntry: false });
  if (!stat) unavailable();
  if (!stat.isDirectory()) throw Error("Invalid proposal directory.");
  return dir;
}

function stored(dir, episodeId, proposalId) {
  const file = join(dir, "proposal.json");
  // A missing record stays distinguishable from a damaged one.
  lstatSync(file);
  try {
    const { value, modified } = readPrivate(file);
    const proposal = record.parse(value);
    if (proposal.id !== proposalId || proposal.episodeId !== episodeId)
      throw Error("Proposal identity mismatch.");
    return { proposal, modified };
  } catch {
    throw Error("Invalid proposal metadata.");
  }
}

function pending(root, episodeId, proposalId) {
  const dir = proposalFolder(root, proposalId);
  const decision = join(dir, "decided");
  if (lstatSync(decision, { throwIfNoEntry: false })) unavailable();
  return { ...stored(dir, episodeId, proposalId), decision };
}

export function readProposal(episodeId, proposalId) {
  return pending(folder(episodeId), episodeId, proposalId).proposal;
}

export function listProposals(episodeId) {
  readEpisode(episodeId);
  const root = folder(episodeId);
  if (!root) return [];
  const entries = [];
  for (const id of readdirSync(root)) {
    if (!uuid.safeParse(id).success) continue;
    try {
      entries.push(pending(root, episodeId, id));
    } catch {
      // An incomplete, retired or damaged proposal must not hide valid ones.
    }
  }
  return entries
    .sort(
      (a, b) =>
        b.proposal.created.localeCompare(a.proposal.created) ||
        b.modified - a.modified,
    )
    .map(({ proposal }) => proposal);
}

function optional(file, schema) {
  try {
    return schema.parse(readPrivate(file).value);
  } catch {
    return null;
  }
}

function notDecided() {
  throw Object.assign(Error("Decided proposal not found."), {
    httpStatus: 404,
  });
}

// Markers written by earlier versions are empty. Their outcome and date are
// unknown, so report that instead of guessing from the file system.
function decided(root, proposalId) {
  uuid.parse(proposalId);
  if (!root) notDecided();
  const dir = join(root, proposalId);
  const marker = join(dir, "decided");
  const own = lstatSync(dir, { throwIfNoEntry: false });
  const stat = own?.isDirectory()
    ? lstatSync(marker, { throwIfNoEntry: false })
    : null;
  if (!stat?.isDirectory()) notDecided();
  const outcome = optional(join(marker, OUTCOME), outcomeSchema) ?? {
    status: "unrecorded",
    at: null,
    actor: null,
    resultRevision: null,
    replacementId: null,
    note: null,
  };
  return {
    dir,
    outcome,
    restored: optional(join(dir, RESTORED), restoredSchema),
    // Internal ordering only.
    order: outcome.at ? Date.parse(outcome.at) : stat.mtimeMs,
  };
}

function summary(proposal, { outcome, restored }) {
  const { id, channel, kind, reason, revision, created, changes } = proposal;
  const { status, at, actor, resultRevision, replacementId, note } = outcome;
  return {
    proposalId: id,
    status,
    decidedAt: at,
    actor,
    channel,
    kind: kind ?? "title",
    reason,
    revision,
    created,
    fields: Object.keys(changes),
    // Keep a full history small enough for an agent to read in one response.
    changes:
      Buffer.byteLength(JSON.stringify(changes)) <= MAX_INLINE_CHANGES
        ? changes
        : null,
    resultRevision,
    replacementId,
    decisionNote: note,
    restored,
  };
}

/** Recent decisions, newest first, as plain JSON. */
export function listProposalDecisions(episodeId) {
  readEpisode(episodeId);
  const root = folder(episodeId);
  if (!root) return [];
  const markers = [];
  for (const id of readdirSync(root)) {
    if (!uuid.safeParse(id).success) continue;
    try {
      markers.push({ id, ...decided(root, id) });
    } catch {
      // Pending or damaged entries are not decisions.
    }
  }
  markers.sort((a, b) => b.order - a.order || a.id.localeCompare(b.id));
  const entries = [];
  for (const marker of markers) {
    if (entries.length === MAX_DECISIONS) break;
    try {
      const { proposal } = stored(marker.dir, episodeId, marker.id);
      entries.push(summary(proposal, marker));
    } catch {
      // A damaged proposal must not hide the rest of the history.
    }
  }
  return entries;
}

export function readDecidedProposal(episodeId, proposalId) {
  const entry = decided(folder(episodeId), proposalId);
  const { proposal } = stored(entry.dir, episodeId, proposalId);
  return { proposal, decision: summary(proposal, entry) };
}

function signature(actor) {
  const parsed = actorSchema.safeParse(actor);
  return {
    at: new Date().toISOString(),
    actor: parsed.success ? parsed.data : null,
  };
}

function writeOutcome(decision, status, actor, extra) {
  writeRecord(decision, OUTCOME, {
    status,
    ...signature(actor),
    resultRevision: null,
    replacementId: null,
    note: null,
    ...extra,
  });
}

// Used once the episode or a replacement is already saved. Reporting failure
// then would invite a retry of work that happened.
function tryRecord(write) {
  try {
    write();
  } catch {
    // The history shows this decision as unrecorded.
  }
}

// Reopen a dismissed proposal as a new pending copy at its original revision.
// The episode and the earlier decision stay as they were.
export function reopenProposal(episodeId, revision, proposalId, actor) {
  current(episodeId, revision);
  const root = folder(episodeId);
  const { dir, outcome, restored } = decided(root, proposalId);
  if (outcome.status === "accepted" || outcome.status === "superseded")
    throw Object.assign(Error("Only a dismissed proposal can be restored."), {
      httpStatus: 409,
    });
  const { proposal } = stored(dir, episodeId, proposalId);
  if (restored) {
    try {
      return pending(root, episodeId, restored.proposalId).proposal;
    } catch {
      // The earlier copy was decided or damaged. Make another.
    }
  }
  proposedOutput(readEpisode(episodeId, proposal.revision), proposal);
  const copy = store({
    ...proposal,
    id: randomUUID(),
    created: new Date().toISOString(),
  });
  tryRecord(() =>
    writeRecord(dir, RESTORED, { proposalId: copy.id, ...signature(actor) }),
  );
  return copy;
}

// An exclusive marker serializes decisions across processes. Retain the
// original record privately. A failed edit releases only our own empty marker.
function claim(decision) {
  try {
    mkdirSync(decision, { mode: 0o700 });
  } catch (error) {
    if (error.code === "EEXIST") unavailable();
    throw error;
  }
}

// A reviewer may request another comparison after an unrelated destination
// changes. Never turn a stale approval or edit into an implicit merge.
export function refreshProposal(episodeId, revision, proposalId, actor) {
  const latest = current(episodeId, revision);
  const { proposal, decision } = pending(
    folder(episodeId),
    episodeId,
    proposalId,
  );
  if (proposal.revision >= revision)
    throw Error("This proposal already uses the current revision.");
  const base = readEpisode(episodeId, proposal.revision);
  const channel = proposal.channel;
  const context = (ep) => ({
    source: ep.source,
    cues: ep.cues,
    skips: ep.skips ?? [],
    output: ep.outputs[channel],
    locks: ep.protections?.[channel] ?? [],
    sharedRange: ep.outputs[channel].range
      ? null
      : [ep.starts[ep.opening], ep.end],
  });
  if (!isDeepStrictEqual(context(base), context(latest)))
    throw Object.assign(
      Error(
        "This destination, its cut, captions or protections changed. Request a new proposal for the current edit.",
      ),
      { httpStatus: 409 },
    );
  const {
    id,
    episodeId: original,
    revision: from,
    created,
    ...input
  } = proposal;
  claim(decision);
  let next;
  try {
    next = saveProposal(episodeId, revision, input);
  } catch (error) {
    rmdirSync(decision);
    throw error;
  }
  tryRecord(() =>
    writeOutcome(decision, "superseded", actor, { replacementId: next.id }),
  );
  return next;
}

export function acceptProposal(episodeId, revision, proposalId, actor) {
  const episode = current(episodeId, revision);
  const { proposal, decision } = pending(
    folder(episodeId),
    episodeId,
    proposalId,
  );
  proposedOutput(episode, proposal);
  claim(decision);
  let next;
  try {
    const { channel, changes } = proposal;
    next = editEpisode(
      episodeId,
      revision,
      [{ type: "edit", channel, changes }],
      { human: true },
    );
  } catch (error) {
    rmdirSync(decision);
    throw error;
  }
  tryRecord(() =>
    writeOutcome(decision, "accepted", actor, {
      resultRevision: next.revision,
    }),
  );
  return next;
}

export function dismissProposal(episodeId, proposalId, actor, note) {
  const why = noteSchema.optional().parse(note) || null;
  const { decision } = pending(folder(episodeId), episodeId, proposalId);
  claim(decision);
  try {
    writeOutcome(decision, "dismissed", actor, { note: why });
  } catch (error) {
    rmdirSync(decision);
    throw error;
  }
}
