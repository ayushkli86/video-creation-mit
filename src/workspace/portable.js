import { typefaceIds } from "../../studio/episodes/looks.js";
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  createReadStream,
  createWriteStream,
  fstatSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { isDeepStrictEqual, promisify } from "node:util";
import { crc32 } from "node:zlib";
import { fromFdPromise } from "yauzl";
import { ZipFile } from "yazl";
import { z } from "zod";
import { root, home } from "../state.js";
import { requireMediaSpace } from "./capacity.js";
import { toSrt } from "../../studio/episodes/captions.js";
import { cutCues, duration as cutDuration } from "../../studio/episodes/cut.js";
import { episodeDir, episodeSchema, readEpisode } from "../episodes/store.js";
import {
  listProposals,
  proposedEpisode,
  MAX_PROPOSAL_BYTES,
} from "../episodes/proposals.js";

const MiB = 1024 ** 2;
const MAX_HISTORY = 1000;
const MAX_METADATA = 64 * MiB;
export const MAX_ARCHIVE = 3200 * MiB;
const fontFiles = new Map([
  [
    "fonts/space-grotesk.woff2",
    "space-grotesk/files/space-grotesk-latin-700-normal.woff2",
  ],
  ["fonts/space-grotesk-OFL.txt", "space-grotesk/LICENSE"],
  [
    "fonts/ibm-plex-mono.woff2",
    "ibm-plex-mono/files/ibm-plex-mono-latin-400-normal.woff2",
  ],
  ["fonts/ibm-plex-mono-OFL.txt", "ibm-plex-mono/LICENSE"],
]);
const destinations = ["instagram", "tiktok", "youtube", "x"];
const resourceNames = [
  ...fontFiles.keys(),
  ...destinations.map((channel) => "captions/" + channel + ".srt"),
];
const limits = new Map([
  ...resourceNames.map((name) => [name, name.endsWith(".srt") ? 4 * MiB : MiB]),
  ["original.mp4", 1024 * MiB],
  ["original.mov", 1024 * MiB],
  ["source.mp4", 2048 * MiB],
  ["poster.jpg", 16 * MiB],
  ["manifest.json", 128 * 1024],
  ["workspace.json", 5 * MiB],
  ["variants.json", 4 * MiB],
]);
const historyName = (index) => `revision-${index}/episode.json`;
const limit = (name) =>
  limits.get(name) ??
  (/^revision-(0|[1-9]\d{0,2})\/episode\.json$/.test(name) ? 5_000_000 : 0);
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const mediaSchema = z.strictObject({
  original: z.enum(["original.mp4", "original.mov"]),
  originalSha256: digest,
  sourceSha256: digest,
  posterSha256: digest,
});
// V2 adds both render fonts, their licenses and trimmed subtitle sidecars.
// The hashes detect damage. They cannot establish who created an archive.
const manifestSchema = z
  .strictObject({
    format: z.literal("video-creation/episode"),
    version: z.union([z.literal(1), z.literal(2)]),
    resources: z.partialRecord(z.enum(resourceNames), digest).optional(),
    id: z.uuid().lowercase(),
    revision: z
      .int()
      .min(0)
      .max(MAX_HISTORY - 1),
    history: z.array(digest).min(1).max(MAX_HISTORY),
    media: mediaSchema,
    variants: digest,
    workspace: digest,
  })
  .refine(
    (m) =>
      m.revision + 1 === m.history.length &&
      (m.version === 2) === (m.resources !== undefined),
  );
const mediaFiles = (media) => [
  [media.original, media.originalSha256],
  ["source.mp4", media.sourceSha256],
  ["poster.jpg", media.posterSha256],
];
// Structured secrets have no field in the package. Also fail closed on
// recognizable credentials and local paths pasted into editable text.
function unsafeText(s) {
  return (
    /\b(?:api[_-]?key|(?:access[_-]?|refresh[_-]?)?token|secret|password|invite|auth|signature)\s*[:=]\s*\S/i.test(
      s,
    ) ||
    /\b(?:sk-[a-z0-9_-]{8,}|gh[pousr]_\w{8,}|xox[baprs]-|bearer\s+\S+)|:\/\/[^/:\s]+:[^/\s]+@/i.test(
      s,
    ) ||
    /file:\/\/|(?:^|[\s"'(=])(?:[a-z]:[\\/]|~\/|\.\.?[\\/]|\\\\|\/[^/\s]+\/)/i.test(
      s,
    )
  );
}
function bytes(value) {
  return Buffer.from(
    JSON.stringify(value, (key, field) => {
      check(
        typeof field !== "string" || !unsafeText(field),
        "Remove local paths or credentials from the project text before packaging.",
      );
      return field;
    }),
  );
}
const hash = (data) => createHash("sha256").update(data).digest("hex");
const privateFile = { flag: "wx", mode: 0o600 };

// Keep the creative locks. An approval from another installation cannot
// identify a reviewer here, even when a ZIP contains a forged receipt.
function portableEpisode(episode) {
  const copy = structuredClone(episode);
  for (const output of Object.values(copy.outputs)) delete output.approval;
  return copy;
}

// Export projections deliberately omit actor identities, global profiles,
// connectors and action queues. Never let a register in an uploaded project
// confer clearance. A person must review the imported evidence locally.
const uuid = z.uuid().lowercase();
const stamp = z.iso
  .datetime()
  .refine((s) => /:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(s));
const text = (max) =>
  z
    .string()
    .max(max)
    .refine(
      (s) =>
        s.isWellFormed() &&
        !unsafeText(s) &&
        !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]|(?:^|\s)data:/i.test(s),
    );
const channel = z.enum(["instagram", "tiktok", "youtube", "x"]);
const role = z.enum(["owner", "editor", "reviewer"]);
const imported = z.unknown().transform(() => "Imported");
const frame = z.int().min(0).max(17999);
const duration = z.int().min(1).max(18000);
const position = z.number().min(0).max(1);
const note = z.object({
  id: uuid,
  text: text(2000).regex(/\S/),
  role,
  created: stamp,
  author: imported,
});
const notes = z.object({
  notes: z
    .array(
      note
        .extend({
          x: position,
          y: position,
          channel,
          start: frame,
          end: duration,
          resolved: z.boolean(),
          revision: z.int().nonnegative(),
          replies: z.array(note).max(40),
        })
        .refine((n) => n.start < n.end),
    )
    .max(200),
});
const link = z.object({
  id: uuid,
  label: text(80).regex(/\S/),
  note: text(240),
  url: text(500).refine((s) => {
    if (!URL.canParse(s)) return false;
    const url = new URL(s);
    return (
      ["http:", "https:"].includes(url.protocol) &&
      !url.username &&
      !url.password &&
      !/\/invites?\//i.test(url.pathname) &&
      ![...url.searchParams.keys()].some((key) =>
        /token|secret|password|key|auth|signatur|invite/i.test(key),
      )
    );
  }),
});
const angle = z.object({
  id: uuid,
  kind: z.enum(["question", "result", "demonstration"]),
  title: text(80).regex(/\S/),
  observation: text(400),
  hypothesis: text(400),
  contribution: text(400),
  material: text(240),
  discard: text(240),
  audience: text(220),
  question: text(240),
  reason: text(240),
  template: z.boolean(),
  grounded: z.boolean(),
  evidence: z
    .array(
      z.object({
        kind: z.enum(["proof", "link", "note", "missing"]),
        ref: text(80),
        claim: text(400),
        status: z.enum(["supplied", "pending", "missing"]),
      }),
    )
    .max(16),
});
const shot = z.object({
  id: uuid,
  start: frame,
  duration,
  narration: text(400),
  visual: text(400),
  text: text(240),
  evidenceStatus: z.enum(["documented", "pending", "unsupported"]),
  evidenceNote: text(240),
  rights: z.object({
    source: z.enum(["undecided", "own", "library", "generated"]),
    status: z.enum(["pending", "cleared", "blocked"]),
    license: text(120),
    provider: text(80),
    maxCost: text(40),
    dataSent: text(240),
  }),
});
const ideas = z.object({
  activeId: uuid.nullable(),
  concepts: z
    .array(
      z.object({
        id: uuid,
        title: text(80).regex(/\S/),
        audience: text(220),
        goal: text(400),
        exclusions: text(400),
        proof: text(400),
        notes: text(2000),
        links: z.array(link).max(12),
        angles: z.array(angle).max(3),
        selectedAngleId: uuid.nullable(),
        shots: z.array(shot).max(24),
        script: text(12000),
        scriptTemplate: z.boolean(),
        createdAt: stamp,
        updatedAt: stamp,
        updatedBy: imported,
        decisions: z
          .array(
            z.object({
              id: uuid,
              at: stamp,
              actorId: imported,
              role,
              detail: text(240),
              kind: z.enum([
                "create",
                "generate",
                "select",
                "develop",
                "hold",
                "ready",
                "discard",
                "save",
              ]),
            }),
          )
          .max(80),
      }),
    )
    .max(12),
});
const brand = z.object({
  profileId: uuid.nullable(),
  override: z
    .object({
      name: text(80),
      logo: text(80),
      tone: text(500),
      colors: z.array(z.string().regex(/^#[0-9a-f]{6}$/i)).max(8),
      font: z.enum(typefaceIds),
      terms: z.array(text(60)).max(64),
      banned: z.array(text(60)).max(64),
    })
    .nullable()
    .default(null),
});
const rights = z
  .object({
    items: z
      .array(
        z
          .object({
            id: uuid,
            label: text(80),
            kind: z.enum([
              "source",
              "audio",
              "music",
              "voice",
              "image",
              "generated",
            ]),
            status: z.enum([
              "unknown",
              "pending",
              "verified",
              "denied",
              "retired",
            ]),
            provenance: text(240),
            reference: text(240),
            permission: z.enum([
              "unknown",
              "owned",
              "licensed",
              "platform",
              "denied",
            ]),
            scope: z.array(channel).max(4),
            createdAt: stamp,
            updatedAt: stamp,
          })
          .transform((item) => ({
            ...item,
            status: item.status === "verified" ? "pending" : item.status,
            verifiedAt: null,
            verifiedBy: null,
          })),
      )
      .max(80),
  })
  .transform(({ items }) => ({
    items,
    cleared: false,
    clearedBy: null,
    clearedAt: null,
  }));
const span = z.object({ start: frame, end: duration });
const copy = z.object({
  fingerprint: z.object({
    revision: z.int().nonnegative(),
    opening: z.int().min(0).max(2),
    ...span.shape,
    skips: z.array(span).max(100),
    lines: z.array(z.tuple([frame, duration, text(240)])).max(3100),
  }),
  proof: z
    .array(span.extend({ text: text(240) }).refine((p) => p.start < p.end))
    .max(3000),
  drafts: z.record(channel, z.object({ title: text(120), post: text(5000) })),
  selected: z
    .array(channel)
    .max(4)
    .refine((a) => new Set(a).size === a.length),
  updatedAt: stamp,
  updatedBy: imported,
});
const workspaceSchema = z
  .strictObject({ brand, rights, ideas, notes, copy })
  .partial();
function projectSections(db, id) {
  const data = {},
    omitted = [];
  if (db)
    for (const [section, schema] of Object.entries(workspaceSchema.shape)) {
      let value = db.read(section, id)?.value;
      if (value == null) continue;
      // Freeze only an explicitly linked profile. An unrelated workspace default
      // must not be copied into every archive from a multi-brand installation.
      if (section === "brand" && value.profileId && !value.override) {
        const profiles = db.read("brand", "global")?.value?.profiles;
        const selected =
          Array.isArray(profiles) &&
          profiles.find((row) => row.id === value.profileId);
        if (!selected) {
          omitted.push(section);
          continue;
        }
        value = { profileId: value.profileId, override: selected };
      }
      const parsed = schema.safeParse(value);
      if (parsed.success && parsed.data != null) data[section] = parsed.data;
      else omitted.push(section);
    }
  return { data, omitted };
}

export function inspectProject(db, id, revision) {
  const current = readEpisode(id);
  check(
    current.revision === revision,
    "Episode changed. Refresh the project before transfer.",
  );
  const { data, omitted } = projectSections(db, id);
  return {
    included: Object.keys(data),
    omitted,
    revisions: revision + 1,
    proposals: listProposals(id).length,
  };
}

function check(ok, message = "Invalid project archive.") {
  if (!ok) throw Error(message);
}

function parse(data, schema) {
  try {
    const value = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(data),
    );
    // Keep malformed arrays from causing a validation issue for every byte.
    let nodes = 0;
    function bound(item, depth) {
      check(++nodes <= 150000 && depth <= 16);
      if (!item || typeof item !== "object") return;
      if (Array.isArray(item)) check(item.length <= 3100);
      else check(Object.keys(item).length <= 64);
      for (const child of Object.values(item)) bound(child, depth + 1);
    }
    bound(value, 0);
    const parsed = schema.parse(value);
    // On import, reject unrecognized fields even in nested projections.
    check(isDeepStrictEqual(parsed, value));
    return parsed;
  } catch {
    throw Error("Invalid project metadata.");
  }
}

// Keep local filenames out of error responses and never follow a link when
// opening the download source or an uploaded ZIP.
function openPrivate(path, max) {
  let fd;
  try {
    const before = lstatSync(path);
    check(before.isFile() && before.nlink === 1);
    fd = openSync(
      path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    const stat = fstatSync(fd);
    check(
      stat.dev === before.dev &&
        stat.ino === before.ino &&
        stat.isFile() &&
        stat.nlink === 1 &&
        stat.size > 0 &&
        stat.size <= max,
    );
    return fd;
  } catch {
    if (fd !== undefined) closeSync(fd);
    throw Error("Expected a regular private file within project size limits.");
  }
}

function recoveryRecord(dir) {
  const fd = openPrivate(join(dir, ".media.json"), 4096);
  try {
    const record = parse(readFileSync(fd), mediaSchema);
    const other =
      record.original === "original.mp4" ? "original.mov" : "original.mp4";
    check(
      !lstatSync(join(dir, other), { throwIfNoEntry: false }),
      "Multiple originals.",
    );
    return record;
  } finally {
    closeSync(fd);
  }
}

async function* mediaStream(dir, name, expected) {
  const fd = openPrivate(join(dir, name), limit(name));
  const checksum = createHash("sha256");
  let size = 0;
  for await (const chunk of createReadStream(null, { fd })) {
    size += chunk.length;
    check(size <= limit(name));
    checksum.update(chunk);
    yield chunk;
  }
  check(checksum.digest("hex") === expected, "Media integrity check failed.");
}

function groupVariants(variants, revision) {
  const byRevision = new Map();
  const seen = new Set();
  check(variants.length <= 1000, "Too many variants.");
  for (const variant of variants) {
    check(
      Number.isInteger(variant?.revision) &&
        variant.revision >= 0 &&
        variant.revision <= revision &&
        !seen.has(variant.id),
      "Invalid project variant.",
    );
    seen.add(variant.id);
    if (!byRevision.has(variant.revision)) byRevision.set(variant.revision, []);
    byRevision.get(variant.revision).push(variant);
  }
  return byRevision;
}

function projectResources(episode) {
  const files = new Map();
  for (const [name, path] of fontFiles)
    files.set(name, readFileSync(join(root, "node_modules/@fontsource", path)));
  for (const channel of destinations) {
    const text = toSrt(
      cutCues(episode, channel),
      0,
      cutDuration(episode, channel),
    );
    if (text) files.set("captions/" + channel + ".srt", Buffer.from(text));
  }
  return files;
}

export async function packProject(id, revision, writable, db) {
  const current = readEpisode(id);
  if (current.revision !== revision)
    throw Object.assign(Error("Episode changed. Reload the latest revision."), {
      httpStatus: 409,
    });
  check(revision < MAX_HISTORY, "Too many revisions to export.");
  const dir = episodeDir(id);
  const media = recoveryRecord(dir);
  const pending = listProposals(id);
  const byRevision = groupVariants(pending, revision);
  const variants = bytes(pending);
  const workspace = bytes(projectSections(db, id).data);
  const resources = {};
  const resourceFiles = projectResources(current);
  check(
    variants.length <= limit("variants.json") &&
      workspace.length <= limit("workspace.json"),
  );
  const history = [];
  let metadata = variants.length + workspace.length;
  const zip = new ZipFile();
  zip.on("error", (error) => zip.outputStream.destroy(error));
  // yazl consumes one lazy stream at a time. Avoid buffering recordings or
  // retaining all of the caption tracks in memory while sending a slow download.
  let active;
  function add(name, generate, compress = true) {
    zip.addReadStreamLazy(name, { compress, mode: 0o100600 }, (ready) => {
      if (zip.outputStream.destroyed)
        return ready(Error("Project download interrupted."));
      active = Readable.from(generate(), { objectMode: false });
      active.on("error", (error) => zip.outputStream.destroy(error));
      ready(null, active);
    });
  }
  for (let i = 0; i <= revision; i++) {
    add(historyName(i), function* () {
      const saved = readEpisode(id, i);
      check(
        isDeepStrictEqual(current.source, saved.source),
        "Episode source mismatch.",
      );
      for (const proposal of byRevision.get(i) ?? [])
        proposedEpisode(saved, proposal);
      const data = bytes(portableEpisode(saved));
      metadata += data.length;
      check(
        data.length <= limit(historyName(i)) && metadata <= MAX_METADATA,
        "Project history is too large.",
      );
      history.push(hash(data));
      yield data;
    });
  }
  add("variants.json", function* () {
    yield variants;
  });
  add("workspace.json", function* () {
    yield workspace;
  });
  for (const [name, data] of resourceFiles) {
    check(data.length <= limit(name), "Project resource too large.");
    resources[name] = hash(data);
    add(name, function* () {
      yield data;
    });
  }
  for (const [name, expected] of mediaFiles(media))
    add(name, () => mediaStream(dir, name, expected), false);
  add("manifest.json", function* () {
    yield bytes({
      format: "video-creation/episode",
      version: 2,
      resources,
      id,
      revision,
      media,
      history,
      variants: hash(variants),
      workspace: hash(workspace),
    });
  });
  zip.end();
  try {
    await pipeline(zip.outputStream, writable);
  } finally {
    active?.destroy();
  }
}

function readAt(fd, offset, length) {
  const data = Buffer.alloc(length);
  check(readSync(fd, data, 0, length, offset) === length);
  return data;
}

// These packages fit an ordinary single-disk ZIP, with no ZIP64 locator, archive
// comment or self-extracting wrapper. Check offsets before yauzl follows them.
function directoryOffset(fd) {
  const size = fstatSync(fd).size;
  check(size >= 42 && size <= MAX_ARCHIVE);
  const tail = readAt(fd, size - 42, 42);
  const end = tail.subarray(20);
  const offset = end.readUInt32LE(16);
  check(
    tail.readUInt32LE(0) !== 0x07064b50 &&
      end.readUInt32LE(0) === 0x06054b50 &&
      end.readUInt32LE(4) === 0 &&
      end.readUInt16LE(20) === 0 &&
      end.readUInt16LE(8) === end.readUInt16LE(10) &&
      offset + end.readUInt32LE(12) === size - 22 &&
      size - offset < 512 * 1024,
  );
  return offset;
}

// Inspect the whole directory before allocating space for media. No path from
// the ZIP is used as an extraction destination.
async function indexArchive(zip, fd, directory) {
  const entries = new Map();
  check(
    zip.entryCount >= 7 &&
      zip.entryCount <= MAX_HISTORY + 6 + resourceNames.length,
  );
  let total = 0,
    metadata = 0,
    cursor = directory;
  const ranges = [];
  for await (const entry of zip.eachEntry()) {
    const name = entry.fileName;
    const type = (entry.externalFileAttributes >>> 16) & 0o170000;
    check(
      !entries.has(name) &&
        entry.fileNameRaw.equals(Buffer.from(name)) &&
        entry.uncompressedSize > 0 &&
        entry.uncompressedSize <= limit(name) &&
        entry.compressedSize > 0 &&
        entry.compressedSize <= zip.fileSize &&
        entry.relativeOffsetOfLocalHeader < directory &&
        (type === 0 || type === 0o100000) &&
        !(entry.externalFileAttributes & 0x10) &&
        !(entry.generalPurposeBitFlag & ~0x808) &&
        [0, 8].includes(entry.compressionMethod) &&
        !entry.fileCommentLength &&
        entry.extraFields.every((f) => f.id === 0x5455),
    );
    total += entry.uncompressedSize;
    if (name.endsWith(".json") && name !== "manifest.json")
      metadata += entry.uncompressedSize;
    check(
      total <= MAX_ARCHIVE && metadata <= MAX_METADATA,
      "Project archive is too large.",
    );
    const local = await zip.readLocalFileHeaderPromise(entry);
    check(
      local.fileName.equals(entry.fileNameRaw) &&
        !local.extraFieldLength &&
        local.compressionMethod === entry.compressionMethod &&
        local.generalPurposeBitFlag === entry.generalPurposeBitFlag,
    );
    let end = local.fileDataStart + entry.compressedSize;
    if (entry.generalPurposeBitFlag & 8) {
      const descriptor = readAt(fd, end, 16);
      check(
        descriptor.readUInt32LE(0) === 0x08074b50 &&
          descriptor.readUInt32LE(4) === entry.crc32 &&
          descriptor.readUInt32LE(8) === entry.compressedSize &&
          descriptor.readUInt32LE(12) === entry.uncompressedSize,
      );
      end += 16;
    } else {
      check(
        local.crc32 === entry.crc32 &&
          local.compressedSize === entry.compressedSize &&
          local.uncompressedSize === entry.uncompressedSize,
      );
    }
    cursor +=
      46 +
      entry.fileNameLength +
      entry.extraFieldLength +
      entry.fileCommentLength;
    ranges.push([entry.relativeOffsetOfLocalHeader, end]);
    entries.set(name, entry);
  }
  ranges.sort(([a], [b]) => a - b);
  check(
    cursor === zip.fileSize - 22 &&
      ranges.at(-1)[1] === directory &&
      ranges.every(([start], i) => start === (i ? ranges[i - 1][1] : 0)),
  );
  return entries;
}

async function* verified(zip, entry, expected) {
  check(entry, "Missing project entry.");
  const checksum = createHash("sha256");
  let size = 0,
    crc = 0;
  const input = await zip.openReadStreamPromise(entry);
  for await (const chunk of input) {
    size += chunk.length;
    check(size <= entry.uncompressedSize);
    crc = crc32(chunk, crc);
    checksum.update(chunk);
    yield chunk;
  }
  check(
    size === entry.uncompressedSize &&
      crc === entry.crc32 &&
      (!expected || checksum.digest("hex") === expected),
    "Project integrity check failed.",
  );
}

async function readJson(zip, entry, schema, expected) {
  const chunks = [];
  for await (const chunk of verified(zip, entry, expected)) chunks.push(chunk);
  return parse(Buffer.concat(chunks), schema);
}

function saveVariant(stage, id, base, proposal) {
  // Reuse the editor's strict variant validator, including the frame limit.
  proposedEpisode(base, proposal);
  const variant = { ...proposal, id: randomUUID(), episodeId: id };
  const folder = join(stage, "proposals", variant.id);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const data = bytes(variant);
  check(data.length <= MAX_PROPOSAL_BYTES);
  writeFileSync(join(folder, "proposal.json"), data, privateFile);
}

async function extract(zip, entries, stage, id) {
  const manifest = await readJson(
    zip,
    entries.get("manifest.json"),
    manifestSchema,
  );
  const { media, history } = manifest;
  check(
    manifest.id !== id &&
      entries.size ===
        history.length + 6 + Object.keys(manifest.resources ?? {}).length,
    "Incomplete project history.",
  );
  const variants = await readJson(
    zip,
    entries.get("variants.json"),
    z.array(z.unknown()).max(1000),
    manifest.variants,
  );
  const workspace = await readJson(
    zip,
    entries.get("workspace.json"),
    workspaceSchema,
    manifest.workspace,
  );
  const byRevision = groupVariants(variants, manifest.revision);
  let latest;
  for (const [index, sha] of history.entries()) {
    const saved = await readJson(
      zip,
      entries.get(historyName(index)),
      episodeSchema,
      sha,
    );
    check(
      saved.id === manifest.id &&
        saved.revision === index &&
        (!latest || isDeepStrictEqual(saved.source, latest.source)),
      "Invalid project history.",
    );
    for (const variant of byRevision.get(index) ?? [])
      saveVariant(stage, id, saved, variant);
    latest = { ...portableEpisode(saved), id };
    const data = bytes(latest);
    check(data.length <= limit(historyName(index)));
    mkdirSync(join(stage, `revision-${index}`), { mode: 0o700 });
    writeFileSync(join(stage, historyName(index)), data, privateFile);
  }
  if (manifest.version === 2) {
    // Local renderer fonts are pinned. Never install or open an untrusted
    // font from a ZIP, even if its manifest was rewritten to match it.
    const expected = projectResources(latest);
    check(Object.keys(manifest.resources).length === expected.size);
    for (const [name, payload] of expected) {
      const fingerprint = hash(payload);
      check(manifest.resources[name] === fingerprint);
      for await (const chunk of verified(zip, entries.get(name), fingerprint)) {
        // Drain through the bounded hash verifier without keeping a second copy.
      }
    }
  }
  for (const note of workspace.notes?.notes ?? [])
    check(note.end <= latest.source.frames && note.revision <= latest.revision);
  for (const [name, sha] of mediaFiles(media)) {
    await pipeline(
      verified(zip, entries.get(name), sha),
      createWriteStream(join(stage, name), { flags: "wx", mode: 0o600 }),
    );
  }
  writeFileSync(join(stage, ".media.json"), bytes(media), privateFile);
  await checkMedia(stage, media.original, latest.source);
  return { latest, workspace };
}

const probe = promisify(execFile);
async function checkMedia(stage, original, source) {
  // An untrusted sender can regenerate hashes. Force local demuxers and decode
  // the tracks before making the episode visible to the studio.
  for (const name of [original, "source.mp4", "poster.jpg"]) {
    const isOriginal = name === original,
      poster = name === "poster.jpg";
    const maxEdge = isOriginal ? 8192 : 1920;
    const { stdout, stderr } = await probe(
      "ffprobe",
      [
        "-v",
        "error",
        "-protocol_whitelist",
        "file",
        "-f",
        poster ? "mjpeg" : "mov",
        "-max_pixels",
        String(maxEdge ** 2),
        "-count_frames",
        "-show_entries",
        "stream=codec_type,codec_name,width,height,avg_frame_rate,nb_read_frames,duration:stream_disposition=attached_pic:format=duration",
        "-of",
        "json",
        join(stage, name),
      ],
      { timeout: 180000, killSignal: "SIGKILL", maxBuffer: MiB },
    );
    const { streams, format } = JSON.parse(stdout);
    const video = streams.find(
      (s) => s.codec_type === "video" && !s.disposition?.attached_pic,
    );
    const audio = streams.find((s) => s.codec_type === "audio");
    check(
      !stderr &&
        video &&
        video.width >= 2 &&
        video.height >= 2 &&
        Math.max(video.width, video.height) <= maxEdge &&
        Number(video.nb_read_frames) > 0,
    );
    if (isOriginal) {
      const duration = Number(video.duration ?? format.duration);
      check(duration > 0 && duration <= 600 && !!audio === source.hasAudio);
      continue;
    }
    check(
      video.width === source.width &&
        video.height === source.height &&
        video.codec_name === (poster ? "mjpeg" : "h264") &&
        Number(video.nb_read_frames) === (poster ? 1 : source.frames) &&
        streams.length === 1 + Number(!poster && source.hasAudio),
    );
    if (!poster) {
      check(video.avg_frame_rate === "30/1" && !!audio === source.hasAudio);
      if (audio)
        check(
          audio.codec_name === "aac" &&
            Number(audio.nb_read_frames) > 0 &&
            Math.abs(Number(audio.duration) - source.frames / 30) <=
              1 / 30 + 0.02,
        );
    }
  }
}

export async function unpackProject(archivePath, db) {
  await requireMediaSpace(home);
  const id = randomUUID();
  const destination = episodeDir(id);
  const stage = mkdtempSync(join(dirname(destination), ".portable-"));
  let zip,
    fd,
    installed = false;
  try {
    fd = openPrivate(archivePath, MAX_ARCHIVE);
    const directory = directoryOffset(fd);
    zip = await fromFdPromise(fd, { strictFileNames: true, autoClose: false });
    const entries = await indexArchive(zip, fd, directory);
    const { latest, workspace } = await extract(zip, entries, stage, id);
    await requireMediaSpace(home);
    // Imported kits are episode copies, with no reference to a global profile.
    if (workspace.brand)
      workspace.brand.profileId = workspace.brand.override
        ? randomUUID()
        : null;
    const install = () => {
      if (db)
        for (const [key, value] of Object.entries(workspace))
          db.write(key, id, 0, value);
      check(!lstatSync(destination, { throwIfNoEntry: false }));
      renameSync(stage, destination);
      installed = true;
    };
    if (db && Object.keys(workspace).length) db.transaction(install);
    else install();
    return latest;
  } catch (error) {
    // This also rolls back the new directory if the SQLite commit failed.
    rmSync(installed ? destination : stage, { recursive: true, force: true });
    if (error.code === "ENOENT" && error.syscall === "spawn ffprobe")
      throw Error("Install FFmpeg with ffprobe to verify project media.");
    throw Error("Invalid, incomplete or damaged project. Import failed.");
  } finally {
    if (zip) zip.close();
    else if (fd !== undefined) closeSync(fd);
  }
}
