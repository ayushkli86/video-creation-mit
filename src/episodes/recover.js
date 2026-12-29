import { createHash } from "node:crypto";
import {
  closeSync,
  constants,
  copyFileSync,
  fstatSync,
  lstatSync,
  mkdtempSync,
  openSync,
  readSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { describeRecording, prepareMedia } from "./media.js";
import { episodeDir, readEpisode } from "./store.js";

const idSchema = z.uuid().lowercase();
const revisionSchema = z.int().nonnegative();
const sha256Schema = z.string().regex(/^[0-9a-f]{64}$/);
const recordSchema = z.strictObject({
  original: z.enum(["original.mp4", "original.mov"]),
  originalSha256: sha256Schema,
  sourceSha256: sha256Schema,
  posterSha256: sha256Schema,
});
const RECORD = ".media.json";
const LOCK = ".recover.lock";
const ASSETS = [
  ["source.mp4", "sourceSha256"],
  ["poster.jpg", "posterSha256"],
];

function fail(message, httpStatus) {
  throw Object.assign(Error(message), httpStatus ? { httpStatus } : {});
}

function conflict() {
  fail("Episode changed. Reload the latest revision.", 409);
}

function current(id, revision) {
  idSchema.parse(id);
  revisionSchema.parse(revision);
  const episode = readEpisode(id);
  if (episode.revision !== revision) conflict();
  return episode;
}

function ordinary(path, optional = false) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) {
    if (optional) return null;
    fail("Media file is missing.");
  }
  if (!stat.isFile() || stat.nlink !== 1)
    fail("Expected an ordinary, private episode file.");
  return stat;
}

function digest(path) {
  const expected = ordinary(path);
  const fd = openSync(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1)
      fail("Expected an ordinary, private episode file.");
    if (stat.dev !== expected.dev || stat.ino !== expected.ino)
      fail("Media file changed while opening.");
    const hash = createHash("sha256");
    const buf = Buffer.alloc(64 * 1024);
    let n;
    while ((n = readSync(fd, buf, 0, buf.length, null)) > 0)
      hash.update(buf.subarray(0, n));
    return hash.digest("hex");
  } finally {
    closeSync(fd);
  }
}

function originalName(dir, expected) {
  const found = ["original.mp4", "original.mov"].filter((name) =>
    ordinary(join(dir, name), true),
  );
  if (found.length !== 1) fail("Expected one original recording.");
  if (expected && found[0] !== expected)
    fail("Original recording does not match the integrity record.");
  return found[0];
}

function readRecord(dir) {
  const path = join(dir, RECORD);
  if (!ordinary(path, true)) fail("Media integrity record is missing.");
  const expected = ordinary(path);
  if (expected.size > 4096) fail("Media integrity record is invalid.");
  const fd = openSync(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1)
      fail("Expected an ordinary, private episode file.");
    if (stat.dev !== expected.dev || stat.ino !== expected.ino)
      fail("Media integrity record changed while opening.");
    const chunks = [];
    const buf = Buffer.alloc(4096);
    let n;
    let size = 0;
    while ((n = readSync(fd, buf, 0, buf.length, null)) > 0) {
      size += n;
      if (size > 4096) fail("Media integrity record is invalid.");
      chunks.push(Buffer.from(buf.subarray(0, n)));
    }
    try {
      return recordSchema.parse(
        JSON.parse(Buffer.concat(chunks).toString("utf8")),
      );
    } catch {
      fail("Media integrity record is invalid.");
    }
  } finally {
    closeSync(fd);
  }
}

function matches(path, sha256) {
  if (digest(path) !== sha256)
    fail("Media does not match the integrity record.");
}

function present(dir, name, sha256) {
  const path = join(dir, name);
  if (!ordinary(path, true)) return false;
  matches(path, sha256);
  return true;
}

function lock(dir) {
  const path = join(dir, LOCK);
  try {
    writeFileSync(path, "", { flag: "wx", mode: 0o600 });
  } catch (error) {
    if (error.code === "EEXIST")
      fail("Media recovery is already running.", 409);
    throw error;
  }
  return path;
}

function install(from, dest, sha256) {
  try {
    copyFileSync(from, dest, constants.COPYFILE_EXCL);
  } catch (error) {
    if (error.code !== "EEXIST") {
      try {
        unlinkSync(dest);
      } catch {
        // The destination was never created, or another writer owns it.
      }
    }
    throw error;
  }
  try {
    matches(dest, sha256);
  } catch (error) {
    try {
      unlinkSync(dest);
    } catch {
      // Leave a mismatched file only if it cannot be removed.
    }
    throw error;
  }
}

export function rememberMedia(id) {
  idSchema.parse(id);
  const dir = episodeDir(id);
  const original = originalName(dir);
  ordinary(join(dir, "source.mp4"));
  ordinary(join(dir, "poster.jpg"));
  const record = {
    original,
    originalSha256: digest(join(dir, original)),
    sourceSha256: digest(join(dir, "source.mp4")),
    posterSha256: digest(join(dir, "poster.jpg")),
  };
  writeFileSync(join(dir, RECORD), JSON.stringify(record), {
    flag: "wx",
    mode: 0o600,
  });
}

export async function recoverMedia(id, revision) {
  const episode = current(id, revision);
  const dir = episodeDir(id);
  const held = lock(dir);
  let staging;
  try {
    current(id, revision);
    const record = readRecord(dir);
    const original = originalName(dir, record.original);
    const sourcePath = join(dir, original);
    matches(sourcePath, record.originalSha256);
    const missing = ASSETS.filter(
      ([name, key]) => !present(dir, name, record[key]),
    ).map(([name]) => name);
    if (!missing.length) return { restored: [] };

    staging = mkdtempSync(join(dir, ".recover-"));
    const prepared = await prepareMedia(sourcePath, staging, {
      preserveMaster: record.sourceSha256 === record.originalSha256,
    });
    matches(sourcePath, record.originalSha256);
    const { width, height, frames, hasAudio, peaks } = episode.source;
    if (
      prepared.width !== width ||
      prepared.height !== height ||
      prepared.frames !== frames ||
      prepared.hasAudio !== hasAudio ||
      !isDeepStrictEqual(prepared.peaks, peaks)
    )
      fail("Recovered media does not match the saved source.");
    matches(join(staging, "source.mp4"), record.sourceSha256);
    matches(join(staging, "poster.jpg"), record.posterSha256);

    current(id, revision);
    matches(sourcePath, record.originalSha256);
    const restored = [];
    for (const [name, key] of ASSETS) {
      if (!missing.includes(name)) {
        present(dir, name, record[key]);
        continue;
      }
      const dest = join(dir, name);
      if (ordinary(dest, true)) {
        matches(dest, record[key]);
        continue;
      }
      install(join(staging, name), dest, record[key]);
      restored.push(name);
    }
    return { restored };
  } finally {
    if (staging) rmSync(staging, { recursive: true, force: true });
    try {
      unlinkSync(held);
    } catch {
      // A missing lock must not hide the recovery result or error.
    }
  }
}
// The owner can replace a missing file only with its original bytes. Keeping
// the recorded digest immutable also keeps all existing revisions meaningful.
export async function recordingInfo(id) {
  const dir = episodeDir(id);
  const { original } = readRecord(dir);
  if (!ordinary(join(dir, original), true)) return { missing: true };
  return describeRecording(join(dir, original));
}

export function mediaState(id) {
  const dir = episodeDir(id);
  const record = readRecord(dir);
  return {
    original: !!ordinary(join(dir, record.original), true),
    proxy: !!ordinary(join(dir, "source.mp4"), true),
    poster: !!ordinary(join(dir, "poster.jpg"), true),
  };
}

// For pre-integrity projects we can still fingerprint the working movie.
export function expectedMedia(id) {
  const dir = episodeDir(id);
  if (!ordinary(join(dir, RECORD), true)) return null;
  const { originalSha256, sourceSha256 } = readRecord(dir);
  return { originalSha256, sourceSha256 };
}

export async function relinkMedia(id, revision, candidate) {
  current(id, revision);
  const dir = episodeDir(id);
  const held = lock(dir);
  let name;
  try {
    const record = readRecord(dir);
    name = record.original;
    if (
      ["original.mp4", "original.mov"].some((n) => ordinary(join(dir, n), true))
    )
      fail(
        "The original recording is already present. Existing media cannot be replaced.",
        409,
      );
    if (digest(candidate) !== record.originalSha256)
      fail(
        "The recording does not match the saved original. Choose the exact file you first imported.",
      );
    current(id, revision);
    install(candidate, join(dir, name), record.originalSha256);
  } finally {
    unlinkSync(held);
  }
  const result = await recoverMedia(id, revision);
  return { restored: [name, ...result.restored] };
}
