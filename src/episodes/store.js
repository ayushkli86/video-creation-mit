import { stockPlan } from "./stock-plan.js";
import {
  animatedScene,
  presentations,
  typefaceIds,
} from "../../studio/episodes/looks.js";
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { validWords } from "../../studio/episodes/words.js";
import { suggestStarts } from "../../studio/episodes/captions.js";
import { keptSpans, cutCues } from "../../studio/episodes/cut.js";
import { outputPatch } from "../../studio/episodes/motion.js";
import { intersectsLock } from "../../studio/episodes/review.js";
import { home } from "../state.js";

const idSchema = z.uuid().lowercase();
const revisionSchema = z.int().nonnegative();
const channel = z.enum(["tiktok", "youtube", "x", "instagram"]);
const nameSchema = z.string().max(80).regex(/\S/);
const normalized = z.number().min(0).max(1);
const frame = z.int().min(0).max(17999);
const endFrame = z.int().min(1).max(18000);
const sourceSchema = z.strictObject({
  // Keep the display name portable. It is never used to locate media.
  name: z
    .string()
    .min(1)
    .max(255)
    .refine(
      (s) =>
        !/[\x00-\x1f\x7f<>:"/\\|?*]|[. ]$/.test(s) &&
        !/^(con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³]) *(\.|$)/i.test(
          s,
        ),
      "Use a portable source filename.",
    ),
  width: z.int().positive(),
  height: z.int().positive(),
  frames: endFrame,
  hasAudio: z.boolean(),
  peaks: z.array(normalized).max(2048),
  assembly: stockPlan.optional(),
});
export const sourceNameSchema = sourceSchema.shape.name;
const span = z
  .strictObject({ start: frame, end: endFrame })
  .refine((r) => r.start < r.end, "Use a positive span.");
const intervals = z
  .array(span)
  .max(100)
  .refine(
    (items) => items.every((r, i) => !i || r.start >= items[i - 1].end),
    "Keep intervals sorted and disjoint.",
  );
const hex = z.string().regex(/^#[0-9a-f]{6}$/i);
const key = z.strictObject({
  frame,
  x: normalized,
  y: normalized,
  opacity: normalized,
  scale: z.number().min(0.25).max(2),
  path: z.tuple([normalized, normalized, normalized, normalized]).optional(),
  curve: z
    .tuple([normalized, normalized, normalized, normalized])
    .refine((c) => c[0] <= c[2], "Tangents must be ordered in time."),
});
export const titleKeysSchema = z
  .array(key)
  .max(120)
  .refine(
    (list) => list.every((v, i) => !i || v.frame > list[i - 1].frame),
    "Order keys by unique frame.",
  );
const output = z.strictObject({
  title: z.string().max(120),
  post: z.string().max(5000),
  titleFrames: z.int().min(0).max(18000),
  x: normalized,
  y: normalized,
  fit: z.enum(["cover", "contain"]),
  focusX: normalized,
  focusY: normalized,
  shotCrops: z
    .array(
      z.strictObject({
        start: frame,
        end: endFrame,
        focusX: normalized,
        focusY: normalized,
      }),
    )
    .max(100)
    .refine(
      (items) =>
        items.every(
          (r, i) => r.start < r.end && (!i || r.start >= items[i - 1].end),
        ),
      "Keep shot crops positive, sorted and disjoint.",
    )
    .optional(),
  captions: z.boolean(),
  presentation: z.enum(presentations).optional(),
  approved: z.boolean(),
  // Old projects and imported creative locks have no local reviewer receipt.
  approval: z
    .strictObject({
      by: z.string().min(1).max(80),
      at: z.iso.datetime(),
      revision: revisionSchema,
    })
    .optional(),
  keys: titleKeysSchema.optional(),
  style: z
    .strictObject({
      font: z.enum(typefaceIds),
      color: hex,
      backing: hex,
      backgroundOpacity: normalized.optional(),
    })
    .optional(),
  range: span.nullable().optional(),
});
const cuesSchema = z
  .array(
    z
      .strictObject({
        start: frame,
        end: endFrame,
        text: z.string().max(240).regex(/\S/),
        words: z
          .array(
            z.strictObject({
              start: frame,
              end: endFrame,
              text: z.string().min(1).max(240),
            }),
          )
          .min(1)
          .max(120)
          .optional(),
      })
      .refine(
        validWords,
        "Word timings must match the cue text and fit in its interval.",
      ),
  )
  .max(3000)
  .refine(
    (cues) =>
      cues.every(
        ({ start, end }, i) => start < end && (!i || start >= cues[i - 1].end),
      ),
    "Use ordered, non-overlapping caption intervals.",
  );
const cut = z.strictObject({
  starts: z.array(frame).length(3),
  opening: z.int().min(0).max(2),
  end: endFrame,
  skips: intervals.optional(),
});
const inBounds = (episode) => {
  const { starts, end, source, cues, outputs, skips, protections } = episode;
  return (
    starts.every((s) => s < end) &&
    end <= source.frames &&
    (!source.assembly ||
      source.assembly.scenes.reduce((n, s) => n + s.duration, 0) ===
        source.frames) &&
    (cues.at(-1)?.end ?? 0) <= source.frames &&
    (skips?.at(-1)?.end ?? 0) <= source.frames &&
    keptSpans(episode).length > 0 &&
    channel.options.every(
      (k) =>
        (outputs[k].range?.end ?? 0) <= source.frames &&
        (outputs[k].shotCrops?.at(-1)?.end ?? 0) <= source.frames &&
        (protections?.[k]?.at(-1)?.end ?? 0) <= source.frames &&
        keptSpans(episode, k).length > 0,
    )
  );
};
export const episodeSchema = z
  .strictObject({
    id: idSchema,
    revision: revisionSchema,
    name: nameSchema,
    source: sourceSchema,
    ...cut.shape,
    cues: cuesSchema,
    outputs: z.record(channel, output),
    protections: z.partialRecord(channel, intervals).optional(),
    withdrawals: z.partialRecord(channel, revisionSchema).optional(),
  })
  .refine(inBounds, "Check the cut and caption bounds against the source.");

function nonempty(fields) {
  const values = Object.values(fields);
  return values.length > 0 && !values.includes(undefined);
}

export const adaptationChanges = output
  .omit({ approved: true, approval: true })
  .partial()
  .refine(nonempty, "Specify at least one output field.");
export const operationSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("edit"),
    channel,
    changes: adaptationChanges,
  }),
  cut
    .partial()
    .extend({ type: z.literal("cut") })
    .refine(
      ({ type, ...fields }) =>
        nonempty(fields) &&
        (!fields.end ||
          !fields.starts ||
          fields.starts.every((s) => s < fields.end)),
      "Specify a valid cut.",
    ),
  z.strictObject({ type: z.literal("captions"), cues: cuesSchema }),
  z.strictObject({ type: z.literal("rename"), name: nameSchema }),
  z.strictObject({ type: z.literal("protect"), channel, ranges: intervals }),
  z.strictObject({
    type: z.literal("approve"),
    channel,
    approved: z.boolean(),
  }),
]);
const operationsSchema = z.array(operationSchema).min(1).max(300);

const data = resolve(home);
const root = join(data, "episodes");
function checkDirectory(dir, optional = false) {
  const stat = lstatSync(dir, { throwIfNoEntry: false });
  if (!stat) {
    if (optional) return false;
    throw Object.assign(Error("Episode or revision not found."), {
      code: "ENOENT",
    });
  }
  if (!stat.isDirectory())
    throw Error("Expected an ordinary episode directory.");
  return true;
}

function episodesRoot() {
  checkDirectory(data);
  if (!checkDirectory(root, true)) {
    mkdirSync(root, { recursive: true, mode: 0o700 });
    checkDirectory(root);
  }
  return root;
}

function checkFile(stat) {
  if (!stat.isFile() || stat.nlink !== 1)
    throw Error("Expected an ordinary, private episode file.");
}

export function episodeDir(id) {
  idSchema.parse(id);
  const dir = join(episodesRoot(), id);
  if (!checkDirectory(dir, true)) return dir;
  for (const file of [
    "source.mp4",
    "poster.jpg",
    "original.mp4",
    "original.mov",
  ]) {
    const stat = lstatSync(join(dir, file), { throwIfNoEntry: false });
    if (stat) checkFile(stat);
  }
  return dir;
}

function latest(dir) {
  checkDirectory(dir);
  let last = -1;
  let count = 0;
  for (const entry of readdirSync(dir)) {
    const match = /^revision-(0|[1-9]\d*)$/.exec(entry);
    if (!match) continue;
    last = Math.max(last, Number(match[1]));
    count++;
  }
  if (count !== last + 1) throw Error("Incomplete episode history.");
  return last;
}

function snapshot(dir, id, revision) {
  if (revision < 0) throw Error("Episode not found.");
  const folder = join(dir, `revision-${revision}`);
  checkDirectory(folder);
  const file = join(folder, "episode.json");
  const expected = lstatSync(file);
  checkFile(expected);
  const fd = openSync(
    file,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stat = fstatSync(fd);
    checkFile(stat);
    if (stat.dev !== expected.dev || stat.ino !== expected.ino)
      throw Error("Episode metadata changed while opening.");
    // Even 3,000 fully escaped cues of 240 characters fit inside this bound.
    if (stat.size > 5_000_000) throw Error("Episode metadata too large.");
    let episode;
    try {
      episode = episodeSchema.parse(JSON.parse(readFileSync(fd, "utf8")));
    } catch {
      // JSON parse errors can include the contents of an unrelated file.
      throw Error("Invalid episode metadata.");
    }
    if (episode.id !== id || episode.revision !== revision)
      throw Error("Episode identity or revision mismatch.");
    return { episode, modified: stat.mtimeMs };
  } finally {
    closeSync(fd);
  }
}

function conflict() {
  throw Object.assign(Error("Episode changed. Reload the latest revision."), {
    httpStatus: 409,
  });
}

// Each non-empty revision directory is both a snapshot and the CAS slot.
// Atomic directory rename cannot replace a non-empty winner. Interrupted
// writes leave only hidden staging directories, never a partial revision.
function commit(episode) {
  const next = episodeSchema.parse(episode);
  const dir = episodeDir(next.id);
  const target = join(dir, `revision-${next.revision}`);
  const staging = mkdtempSync(join(dir, ".pending-"));
  try {
    writeFileSync(join(staging, "episode.json"), JSON.stringify(next), {
      flag: "wx",
      mode: 0o600,
      flush: true,
    });
    renameSync(staging, target);
  } catch (error) {
    rmSync(staging, { recursive: true, force: true });
    if (lstatSync(target, { throwIfNoEntry: false })) conflict();
    throw error;
  }
  return next;
}

export function createEpisode(
  id,
  name,
  source,
  cues = [],
  { title = name } = {},
) {
  const dir = episodeDir(id);
  if (latest(dir) !== -1) conflict();
  source = sourceSchema.parse(source);
  cues = cuesSchema.parse(cues);
  const initial = {
    title,
    post: "",
    titleFrames: 90,
    x: 0.5,
    y: 0.24,
    fit: "cover",
    focusX: 0.5,
    focusY: 0.5,
    captions: true,
    approved: false,
  };
  return commit({
    id,
    revision: 0,
    name,
    source,
    starts: suggestStarts(cues, source.frames),
    opening: 0,
    end: source.frames,
    cues,
    outputs: Object.fromEntries(channel.options.map((key) => [key, initial])),
  });
}

// A new draft can carry two openings without a second movie or an edit
// to an existing project. Keep the chosen cut on top, and its alternate
// one revision back so Review can isolate just the first cue.
export function initializeDraft(episode, edits, alternateOpening) {
  const { id, revision, cues } = episode;
  if (revision !== 0) throw Error("Only a new draft can be initialized.");
  if (!alternateOpening || alternateOpening === cues[0]?.text)
    return editEpisode(id, revision, edits, { human: true });
  const alternate = cues.map((cue, i) =>
    i === 0 ? { ...cue, text: alternateOpening } : cue,
  );
  const previous = editEpisode(
    id,
    revision,
    [...edits, { type: "captions", cues: alternate }],
    { human: true },
  );
  return editEpisode(id, previous.revision, [{ type: "captions", cues }]);
}

export function readEpisode(id, revision) {
  const dir = episodeDir(id);
  const index =
    revision === undefined ? latest(dir) : revisionSchema.parse(revision);
  return snapshot(dir, id, index).episode;
}

export function listEpisodes({ details = false } = {}) {
  const entries = [];
  for (const id of readdirSync(episodesRoot())) {
    if (!idSchema.safeParse(id).success) continue;
    try {
      const dir = episodeDir(id);
      const { episode, modified } = snapshot(dir, id, latest(dir));
      entries.push({
        id,
        name: episode.name,
        revision: episode.revision,
        modified,
        ...(details
          ? {
              frames: episode.source.frames,
              hasAudio: episode.source.hasAudio,
              approved: Object.keys(episode.outputs).filter(
                (key) => episode.outputs[key].approved,
              ),
            }
          : {}),
      });
    } catch {
      // In-progress imports and broken entries must not hide valid episodes.
    }
  }
  return entries
    .sort((a, b) => b.modified - a.modified)
    .map(({ modified, ...entry }) =>
      details ? { ...entry, modified } : entry,
    );
}

function current(id, revision) {
  revisionSchema.parse(revision);
  const episode = readEpisode(id);
  if (revision !== episode.revision) conflict();
  return episode;
}

// Every delivery includes the trimmed SRT, even without burned-in captions.
// A rename, an unused opening or cues outside the trim leave the cut intact.
function reviewedVersion(episode, key) {
  return {
    spans: keptSpans(episode, key),
    output: { ...episode.outputs[key] },
    cues: cutCues(episode, key),
    // A card can begin before a trim while its entrance is still visible.
    ...((episode.outputs[key].presentation === "words" ||
      animatedScene(episode.outputs[key].presentation)) &&
    episode.outputs[key].captions
      ? {
          scenes: episode.cues
            .filter((c) =>
              keptSpans(episode, key).some(
                (r) => c.start < r.end && c.end > r.start,
              ),
            )
            .map((c) =>
              animatedScene(episode.outputs[key].presentation)
                ? { start: c.start, end: c.end, text: c.text }
                : c,
            ),
        }
      : {}),
  };
}

export function editEpisode(id, revision, operations, options = {}) {
  const human = Object.hasOwn(options, "human") && options.human === true;
  const episode = current(id, revision);
  const locked = episode.protections ? structuredClone(episode) : null;
  const approved = new Map();
  const grants = new Set();
  for (const key of channel.options) {
    if (episode.outputs[key].approved)
      approved.set(key, reviewedVersion(episode, key));
  }

  for (const op of operationsSchema.parse(operations)) {
    switch (op.type) {
      case "protect":
        if (!human) throw Error("Only people can change protected intervals.");
        if (operations.length !== 1)
          throw Error("Change protections in a separate revision.");
        episode.protections = {
          ...episode.protections,
          [op.channel]: op.ranges,
        };
        break;
      case "approve":
        if (!human) throw Error("Only people can change approvals.");
        if (op.approved) {
          approved.set(op.channel, reviewedVersion(episode, op.channel));
          grants.add(op.channel);
        } else {
          approved.delete(op.channel);
          grants.delete(op.channel);
          episode.withdrawals = {
            ...episode.withdrawals,
            [op.channel]: revision + 1,
          };
        }
        break;
      case "edit":
        Object.assign(
          episode.outputs[op.channel],
          outputPatch(episode.outputs[op.channel], op.changes),
        );
        break;
      case "cut":
        for (const key of Object.keys(cut.shape))
          if (key in op) episode[key] = op[key];
        break;
      case "captions":
        episode.cues = op.cues;
        break;
      case "rename":
        episode.name = op.name;
        break;
    }
    if (!inBounds(episode))
      throw Error("Cut or captions outside source bounds.");
  }

  for (const key of channel.options) {
    if (locked?.protections[key]?.length) {
      if (intersectsLock(locked, episode, key))
        throw Error(
          "A protected interval on " +
            key +
            " would change. Review its locks first.",
        );
    }
    const version = approved.get(key);
    const keep =
      !!version && isDeepStrictEqual(version, reviewedVersion(episode, key));
    if (version && !keep && !human)
      throw Error(`The ${key} version is approved. Only people can change it.`);
    episode.outputs[key].approved = keep;
    if (!keep) delete episode.outputs[key].approval;
    else if (grants.has(key)) {
      episode.outputs[key].approval = {
        by: options.actorId ?? "local",
        at: new Date().toISOString(),
        revision: revision + 1,
      };
    }
  }
  episode.revision++;
  return commit(episode);
}

// Undo can recover an approved cut, but cannot undo a later explicit withdrawal.
export function restoreEpisode(id, revision, from) {
  const episode = current(id, revision);
  revisionSchema.parse(from);
  if (from >= revision) throw Error("Choose an earlier revision.");
  const previous = readEpisode(id, from);
  if (!isDeepStrictEqual(episode.source, previous.source))
    throw Error("Episode source mismatch.");
  if (episode.withdrawals) {
    previous.withdrawals = episode.withdrawals;
    for (const [key, floor] of Object.entries(episode.withdrawals)) {
      const version = previous.outputs[key];
      if ((version.approval?.revision ?? from) < floor) {
        version.approved = false;
        delete version.approval;
      }
    }
  }
  return commit({ ...previous, revision: revision + 1 });
}
