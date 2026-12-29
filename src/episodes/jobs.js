import { randomUUID } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { ZipFile } from "yazl";
import { z } from "zod";
import { episodeDir, readEpisode } from "./store.js";
import { home } from "../state.js";
import { requireMediaSpace } from "../workspace/capacity.js";
import { encodeEpisode } from "./encode.js";
import { packageDelivery } from "./delivery.js";
import {
  fileHash,
  mediaFingerprint,
  verifyDelivery,
  payloadFiles,
} from "./proof.js";

const channels = z
  .array(z.enum(["tiktok", "youtube", "x", "instagram"]))
  .min(1)
  .max(4);
export const assets = [...payloadFiles, "manifest.json"];
const jobSchema = z.strictObject({
  id: z.uuid(),
  revision: z.int().nonnegative(),
  channels,
  created: z.string(),
  status: z.literal("complete"),
  progress: z.literal(1),
  manifests: z
    .partialRecord(channels.element, z.string().regex(/^[a-f0-9]{64}$/))
    .optional(),
});

const pendingSchema = jobSchema.extend({
  status: z.enum([
    "queued",
    "rendering",
    "failed",
    "cancelled",
    "interrupted",
    "complete",
  ]),
  progress: z.number().min(0).max(1),
  current: z.enum(["tiktok", "youtube", "x", "instagram"]).optional(),
  message: z.string().max(260).optional(),
});
const entrySchema = z.strictObject({
  episode: z.uuid().lowercase(),
  job: pendingSchema,
});
const jobs = new Map(),
  queue = [];
let db, active;

function persist(entry, patch) {
  const job = pendingSchema.parse({ ...entry.job, ...patch });
  const saved = db.write("renders", job.id, entry.version, {
    episode: entry.episode,
    job,
  });
  entry.version = saved.version;
  entry.job = job;
  jobs.set(job.id, entry);
}

// One encoder per server. The queue only stores revision pointers, never a
// mutable copy of a project. Rename of the completed directory is the commit.
export function bootExports(workspace) {
  if (db) throw Error("The export queue has already started.");
  db = workspace;
  for (const record of db.list("renders")) {
    const result = entrySchema.safeParse(record.value);
    if (!result.success || result.data.job.id !== record.scope) continue;
    const entry = { ...result.data, version: record.version };
    const { episode, job } = entry;
    if (job.status === "complete") continue;
    jobs.set(job.id, entry);
    try {
      const path = join(folder(episode), job.id, "job.json");
      if (existsSync(path)) {
        const ready = jobSchema.parse(JSON.parse(readFileSync(path, "utf8")));
        if (ready.id !== job.id || ready.revision !== job.revision)
          throw Error("Invalid saved export.");
        entry.job = ready;
        persist(entry, {});
        continue;
      }
      if (job.status === "queued") queue.push(entry);
      if (job.status === "rendering") {
        persist(entry, {
          status: "interrupted",
          message:
            "Studio stopped during this render. Retry to rebuild this exact revision.",
        });
        const tmp = join(folder(episode), ".working-" + job.id);
        if (lstatSync(tmp, { throwIfNoEntry: false })?.isDirectory())
          rmSync(tmp, { recursive: true, force: true });
      }
    } catch {
      entry.job = {
        ...job,
        status: "failed",
        message: "Check the saved media and delivery folder before retrying.",
      };
    }
  }
  queue.sort((a, b) => a.job.created.localeCompare(b.job.created));
  pump();
}

function pump() {
  while (!active && queue.length) {
    const entry = queue.shift();
    try {
      persist(entry, { status: "rendering" });
      const controller = new AbortController();
      active = { entry, controller };
      void run(entry, controller.signal);
    } catch {
      entry.job = {
        ...entry.job,
        status: "failed",
        message: "Could not start this export. Check the workspace database.",
      };
    }
  }
}

function folder(id) {
  const dir = join(episodeDir(id), "deliveries");
  if (existsSync(dir) && !lstatSync(dir).isDirectory())
    throw Error("Invalid deliveries directory.");
  return dir;
}

export function deliveries(id) {
  const dir = folder(id);
  const completed = [];
  if (existsSync(dir)) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory() || !z.uuid().safeParse(entry.name).success)
        continue;
      const path = join(dir, entry.name, "job.json");
      if (!existsSync(path) || !lstatSync(path).isFile()) continue;
      try {
        const job = jobSchema.parse(JSON.parse(readFileSync(path, "utf8")));
        if (entry.name === job.id) completed.push(job);
      } catch {
        // A damaged record must not hide other finished deliveries.
      }
    }
  }
  const records = [...jobs.values()]
    .filter((e) => e.episode === id && e.job.status !== "complete")
    .map((e) => e.job);
  const rank = (j) =>
    j.status === "rendering" ? 0 : j.status === "queued" ? 1 : 2;
  return [...records, ...completed].sort(
    (a, b) =>
      rank(a) - rank(b) ||
      (rank(a) === 1 ? 1 : -1) * a.created.localeCompare(b.created),
  );
}

export function startExport(episode, requested) {
  const selected = channels.parse(requested);
  if (new Set(selected).size !== selected.length)
    throw Error("Choose each destination just once.");
  const same = [...queue, active?.entry].find(
    (entry) =>
      entry?.episode === episode.id &&
      entry.job.revision === episode.revision &&
      entry.job.channels.length === selected.length &&
      selected.every((k) => entry.job.channels.includes(k)),
  );
  if (same) return same.job;
  if (queue.length >= 20)
    throw Error(
      "The export queue is full. Let a job finish or cancel a waiting job.",
    );
  const job = {
    id: randomUUID(),
    revision: episode.revision,
    channels: selected,
    created: new Date().toISOString(),
    status: "queued",
    progress: 0,
  };
  const entry = { episode: episode.id, job, version: 0 };
  persist(entry, {});
  queue.push(entry);
  pump();
  return entry.job;
}

export function retryExport(id, jobId) {
  const entry = jobs.get(jobId);
  if (
    !entry ||
    entry.episode !== id ||
    !["cancelled", "failed", "interrupted"].includes(entry.job.status)
  )
    throw Error("Choose an unfinished export from this episode.");
  return startExport(readEpisode(id, entry.job.revision), entry.job.channels);
}

async function run(entry, signal) {
  const { job } = entry;
  let tmp,
    finished = false;
  try {
    const episode = readEpisode(entry.episode, job.revision);
    await requireMediaSpace(home);
    const dir = folder(episode.id);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const staging = join(dir, ".working-" + job.id);
    mkdirSync(staging, { mode: 0o700 });
    tmp = staging;

    const source = join(episodeDir(episode.id), "source.mp4");
    if (!lstatSync(source).isFile())
      throw Error("Source missing. Restore the original recording.");
    const media = await mediaFingerprint(episode.id, source, signal);
    const manifests = {};
    for (const [index, channel] of job.channels.entries()) {
      signal.throwIfAborted();
      job.current = channel;
      const out = join(tmp, channel);
      mkdirSync(out);
      const video = join(out, "video.mp4");
      let cover;
      await encodeEpisode(episode, channel, source, video, {
        signal,
        onCover: (value) => {
          cover = value;
        },
        onProgress(p) {
          job.progress = Math.min(
            0.99,
            (index + Math.min(1, Math.max(0, p))) / job.channels.length,
          );
        },
      });
      signal.throwIfAborted();
      await packageDelivery(episode, channel, video, out, {
        signal,
        media,
        cover,
      });
      manifests[channel] = await fileHash(join(out, "manifest.json"), signal);
      signal.throwIfAborted();
      for (const file of assets)
        if (!lstatSync(join(out, file)).isFile())
          throw Error("Incomplete delivery.");
    }
    const ready = jobSchema.parse({
      id: job.id,
      created: job.created,
      revision: job.revision,
      channels: job.channels,
      manifests,
      status: "complete",
      progress: 1,
    });
    writeFileSync(join(tmp, "job.json"), JSON.stringify(ready));
    await requireMediaSpace(home);
    signal.throwIfAborted();
    renameSync(tmp, join(dir, job.id));
    finished = true;
    entry.job = ready;
    persist(entry, {});
  } catch (error) {
    if (!finished) {
      const failure = {
        status: signal.aborted ? "cancelled" : "failed",
        message: signal.aborted
          ? "Export cancelled."
          : error.httpStatus === 507
            ? error.message
            : error.code === "ENOENT"
              ? "Recording unavailable. Recover the media before retrying."
              : "Could not render this revision. Check the media, disk space and FFmpeg.",
      };
      try {
        persist(entry, failure);
      } catch {
        entry.job = { ...job, ...failure };
      }
      if (tmp)
        try {
          rmSync(tmp, { recursive: true, force: true });
        } catch {
          /* Leave staging private. */
        }
    }
  } finally {
    active = undefined;
    queueMicrotask(pump);
  }
}

export function cancelExport(episodeId, jobId) {
  const entry = jobs.get(jobId);
  if (!entry || entry.episode !== episodeId)
    throw Error("This export is no longer running.");
  if (active?.entry === entry) {
    active.controller.abort();
    return;
  }
  const index = queue.indexOf(entry);
  if (index < 0) throw Error("This export is no longer running.");
  persist(entry, {
    status: "cancelled",
    message: "Removed from the export queue.",
  });
  queue.splice(index, 1);
}

function assetPath(id, job, channel, file) {
  if (!job.channels.includes(channel) || !assets.includes(file))
    throw Error("Unknown delivery file.");
  const root = join(folder(id), job.id, channel);
  const path = join(root, file);
  if (!lstatSync(root).isDirectory() || !lstatSync(path).isFile())
    throw Error("Missing delivery file.");
  return path;
}

export function findDelivery(id, jobId) {
  const job = deliveries(id).find(
    (item) => item.id === jobId && item.status === "complete",
  );
  if (!job) throw Error("Export unavailable.");
  return job;
}

export function deliveryFile(id, jobId, channel, file) {
  return assetPath(id, findDelivery(id, jobId), channel, file);
}

export async function verifyExport(id, jobId, channel, signal) {
  const job = findDelivery(id, jobId);
  assetPath(id, job, channel, "manifest.json");
  const record = db?.read("renders", job.id).value;
  const manifestSha256 =
    record?.episode === id ? record.job?.manifests?.[channel] : undefined;
  if (!manifestSha256 || job.manifests?.[channel] !== manifestSha256)
    throw Error(
      "No matching workspace fingerprint. Export this version again.",
    );
  const result = await verifyDelivery(join(folder(id), job.id, channel), {
    manifestSha256,
    signal,
  });
  if (result.revision !== job.revision || result.channel !== channel)
    throw Error("The delivery belongs to another revision or destination.");
  return result;
}

export async function downloadPackage(res, id, jobId) {
  const job = findDelivery(id, jobId);
  const files = job.channels.flatMap((channel) =>
    assets.map((file) => ({
      path: assetPath(id, job, channel, file),
      name: channel + "/" + file,
    })),
  );
  const archive = new ZipFile();
  res.setHeader("Content-Type", "application/zip");
  res.setHeader(
    "Content-Disposition",
    'attachment; filename="episode-' +
      id.slice(0, 8) +
      "-r" +
      job.revision +
      '.zip"',
  );
  archive.on("error", (error) => archive.outputStream.destroy(error));
  for (const file of files)
    archive.addFile(file.path, file.name, { compress: false });
  archive.end();
  await pipeline(archive.outputStream, res);
}
