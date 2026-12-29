// Fixed names only. A downloaded manifest must never choose which paths we open.
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { open, lstat } from "node:fs/promises";
import { join } from "node:path";
import { expectedMedia } from "./recover.js";

export const payloadFiles = [
  "video.mp4",
  "cover.jpg",
  "captions.srt",
  "post.txt",
];
const valid = /^[0-9a-f]{64}$/;

async function readFile(path, signal, max = Infinity) {
  const file = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > max)
      throw Error("Expected an ordinary, private delivery file.");
    const hash = createHash("sha256");
    const buffer = Buffer.allocUnsafe(128 * 1024);
    let bytes = 0;
    const chunks = [];
    for (;;) {
      signal?.throwIfAborted();
      const { bytesRead } = await file.read(buffer);
      if (!bytesRead) break;
      bytes += bytesRead;
      if (bytes > stat.size) throw Error("File changed during verification.");
      const part = buffer.subarray(0, bytesRead);
      hash.update(part);
      if (Number.isFinite(max)) chunks.push(Buffer.from(part));
    }
    const after = await file.stat();
    if (
      bytes !== stat.size ||
      stat.mtimeMs !== after.mtimeMs ||
      stat.ctimeMs !== after.ctimeMs
    )
      throw Error("File changed during verification.");
    return { sha256: hash.digest("hex"), content: Buffer.concat(chunks) };
  } finally {
    await file.close();
  }
}

export async function fileHash(path, signal) {
  return (await readFile(path, signal)).sha256;
}

export async function mediaFingerprint(id, sourcePath, signal) {
  const expected = expectedMedia(id);
  const sourceSha256 = await fileHash(sourcePath, signal);
  if (expected && expected.sourceSha256 !== sourceSha256)
    throw Error(
      "The working movie differs from the imported source. Check the original and recover the media before exporting.",
    );
  return { sourceSha256, originalSha256: expected?.originalSha256 ?? null };
}

// Each interval is half open. A protected interval crossing a removed pause
// becomes two adjacent pieces in the final MP4.
export function frameMap(spans, locks = []) {
  let offset = 0;
  const kept = [],
    protectedFrames = [];
  for (const { start, end } of spans) {
    const map = (a, b) => ({
      source: [a, b],
      output: [offset + a - start, offset + b - start],
    });
    kept.push(map(start, end));
    for (const range of locks) {
      const first = Math.max(start, range.start),
        last = Math.min(end, range.end);
      if (first < last) protectedFrames.push(map(first, last));
    }
    offset += end - start;
  }
  return { kept, protectedFrames };
}

export async function payloadHashes(dir, signal) {
  const hashes = {};
  for (const name of payloadFiles)
    hashes[name] = await fileHash(join(dir, name), signal);
  return hashes;
}

export async function verifyDelivery(dir, { manifestSha256, signal } = {}) {
  if (!(await lstat(dir)).isDirectory())
    throw Error("Choose an extracted delivery folder.");
  const { sha256, content } = await readFile(
    join(dir, "manifest.json"),
    signal,
    2 * 1024 * 1024,
  );
  if (manifestSha256 !== undefined && manifestSha256 !== sha256)
    throw Error("The delivery manifest has changed.");
  const data = JSON.parse(content.toString("utf8"));
  const expected = data?.evidence?.sha256;
  if (
    !expected ||
    payloadFiles.some(
      (name) =>
        typeof expected[name] !== "string" || !valid.test(expected[name]),
    )
  )
    throw Error(
      "This delivery does not contain a complete fingerprint. Export it again.",
    );
  const actual = await payloadHashes(dir, signal);
  for (const name of payloadFiles)
    if (expected[name] !== actual[name])
      throw Error(name + " differs from the export. Create a fresh delivery.");
  return {
    revision: data.revision,
    channel: data.channel,
    manifestSha256: sha256,
    videoSha256: actual["video.mp4"],
  };
}
