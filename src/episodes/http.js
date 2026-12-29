import { directorTracks } from "../../studio/episodes/scores.js";
import { ingest, copyStudy, makeFilm } from "./ingest.js";
import { ingestPhoto } from "./photo.js";
import {
  createReadStream,
  createWriteStream,
  lstatSync,
  mkdtempSync,
  rmSync,
} from "node:fs";
import { extname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";
import { z } from "zod";
import { narrate } from "./narration.js";
import { makeEpisode } from "./storyboard.js";
import { uploadDirection } from "./director-ingest.js";
import { filmstrip } from "./strip.js";
import { home, root } from "../state.js";
import { capacity, requireMediaSpace } from "../workspace/capacity.js";
import {
  editEpisode,
  episodeDir,
  listEpisodes,
  readEpisode,
  restoreEpisode,
} from "./store.js";
import { transcribe, transcriptionAvailable } from "./transcribe.js";
import {
  startExport,
  cancelExport,
  retryExport,
  deliveries,
  deliveryFile,
  verifyExport,
  downloadPackage,
} from "./jobs.js";
import { studyIds } from "../../studio/episodes/studies.js";
import {
  proposeTitle,
  proposeAdaptation,
  listProposals,
  readProposal,
  proposedEpisode,
  acceptProposal,
  refreshProposal,
  dismissProposal,
  listProposalDecisions,
  readDecidedProposal,
  reopenProposal,
} from "./proposals.js";
import {
  recoverMedia,
  relinkMedia,
  mediaState,
  recordingInfo,
} from "./recover.js";

const maxBytes = 1024 ** 3;
const rev = z.int().nonnegative();
const MIME = {
  ".mp4": "video/mp4",
  ".m4a": "audio/mp4",
  ".jpg": "image/jpeg",
  ".srt": "application/x-subrip",
  ".json": "application/json",
  ".txt": "text/plain; charset=utf-8",
};

function fail(message, code = 400) {
  throw Object.assign(new Error(message), { httpStatus: code });
}

async function body(req) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > 5_000_000) fail("The request is too large.", 413);
    chunks.push(chunk);
  }
  return z
    .record(z.string(), z.unknown())
    .parse(JSON.parse(Buffer.concat(chunks).toString() || "{}"));
}

async function streamFile(req, res, path, attachment) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat?.isFile())
    fail(
      "Media unavailable. Restore the missing source or choose another episode.",
      404,
    );
  const { size } = stat;
  let start = 0,
    end = size - 1;
  res.setHeader(
    "Content-Type",
    MIME[extname(path)] || "application/octet-stream",
  );
  res.setHeader("Accept-Ranges", "bytes");
  if (attachment)
    res.setHeader(
      "Content-Disposition",
      'attachment; filename="' + attachment + '"',
    );
  if (req.headers.range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
    if (match) {
      start = match[1]
        ? Number(match[1])
        : Math.max(0, size - Number(match[2]));
      if (match[1] && match[2]) end = Math.min(end, Number(match[2]));
    }
    if (
      !match ||
      start > end ||
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end)
    ) {
      res.writeHead(416, { "Content-Range": "bytes */" + size });
      return res.end();
    }
    res.statusCode = 206;
    res.setHeader("Content-Range", "bytes " + start + "-" + end + "/" + size);
  }
  res.setHeader("Content-Length", end - start + 1);
  if (!size || req.method === "HEAD") return res.end();
  await pipeline(createReadStream(path, { start, end }), res);
}

let importing = false,
  transcribing = false;
async function receiveRecording(req, path) {
  if (Number(req.headers["content-length"]) > maxBytes)
    fail("Import limit is 1 GiB.", 413);
  let bytes = 0;
  const limit = new Transform({
    transform(chunk, _, next) {
      bytes += chunk.length;
      if (bytes > maxBytes)
        next(
          Object.assign(Error("Import limit is 1 GiB."), { httpStatus: 413 }),
        );
      else next(null, chunk);
    },
  });
  await pipeline(
    req,
    limit,
    createWriteStream(path, { flags: "wx", mode: 0o600 }),
  );
  if (!bytes) fail("The file is empty.");
}
// Two tabs can observe an empty library at the same time. Only the automatic
// first visit shares work. A request to create a fresh copy is independent.
let firstVisit;
async function openLibrary(req, url) {
  if (firstVisit) return firstVisit;
  const [recent] = listEpisodes();
  if (recent) return readEpisode(recent.id);
  firstVisit = ingestEpisode(req, url, true);
  try {
    return await firstVisit;
  } finally {
    firstVisit = undefined;
  }
}
async function ingestEpisode(req, url, sample) {
  if (importing) fail("Another recording is being imported.", 409);
  if (!sample && Number(req.headers["content-length"]) > maxBytes)
    fail("Import limit is 1 GiB.", 413);
  importing = true;
  try {
    if (sample) return await copyStudy(url.searchParams.get("clip") ?? "loop");
    return await ingest(url.searchParams.get("name"), (path) =>
      receiveRecording(req, path),
    );
  } finally {
    importing = false;
  }
}

function current(id, revision) {
  const episode = readEpisode(id);
  if (episode.revision !== rev.parse(revision))
    fail("Episode changed. Review the latest revision.", 409);
  return episode;
}

async function handle(req, res, url, { auth, actor, db }) {
  const requirePermission = (permission) => auth.authorize(actor, permission);
  const json = (data) => {
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(data));
  };
  const path = url.pathname.slice("/api/episodes".length);
  const get = req.method === "GET" || req.method === "HEAD";
  if (!get && (req.method !== "POST" || req.headers["x-studio"] !== "1"))
    fail("Local studio requests only.", 403);
  if (!path && get) {
    const studies = studyIds.filter((name) =>
      lstatSync(join(root, "examples", name + ".mp4"), {
        throwIfNoEntry: false,
      })?.isFile(),
    );
    return json({
      episodes: listEpisodes({
        details: url.searchParams.get("details") === "1",
      }),
      transcription: transcriptionAvailable(),
      ...(actor.role === "owner" &&
        url.searchParams.get("details") === "1" &&
        process.env.VC_STORAGE_QUOTA_GIB && { storage: await capacity(home) }),
      studies,
    });
  }
  const music = path.match(/^\/studies\/score-([a-z]+\d+)\.m4a$/);
  if (get && music && Object.hasOwn(directorTracks, music[1]))
    return streamFile(
      req,
      res,
      join(root, "examples", directorTracks[music[1]].file),
    );
  const asset = path.match(/^\/studies\/([a-z]+)(?:\.mp4|(?:-shots)?\.jpg)$/);
  if (get && asset && studyIds.includes(asset[1]))
    return streamFile(req, res, join(root, "examples", path.split("/").at(-1)));
  if (!get && (path === "/import" || path === "/sample")) {
    requirePermission("edit");
    if (path === "/sample" && url.searchParams.get("initial") === "1")
      return json(await openLibrary(req, url));
    return json(await ingestEpisode(req, url, path === "/sample"));
  }
  if (!get && (path === "/director-clip" || path === "/photo")) {
    requirePermission("edit");
    await requireMediaSpace(home);
    if (importing) fail("Another recording is being processed.", 409);
    importing = true;
    try {
      if (path === "/photo") return json(await ingestPhoto(req, url));
      return json(await uploadDirection(req, receiveRecording));
    } finally {
      importing = false;
    }
  }
  if (!get && (path === "/storyboard" || path === "/film")) {
    requirePermission("edit");
    const plan = await body(req);
    if (importing) fail("Another recording is being processed.", 409);
    importing = true;
    try {
      return json(
        await (path === "/film" ? makeFilm(plan) : makeEpisode(plan)),
      );
    } finally {
      importing = false;
    }
  }
  const parts = path.slice(1).split("/");
  const [id, action, jobId, channel, file] = parts;
  if (!z.uuid().safeParse(id).success) fail("Unknown episode.", 404);
  if (action === "exports") requirePermission("deliver");
  if (get) {
    if (parts.length === 2 && action === "recording") {
      readEpisode(id);
      return json(await recordingInfo(id));
    }
    if (parts.length === 2 && action === "media") {
      requirePermission("administer");
      readEpisode(id);
      return json(mediaState(id));
    }
    if (parts.length === 2 && action === "strip.jpg")
      return streamFile(req, res, await filmstrip(id));
    if (parts.length === 1) {
      const version = url.searchParams.get("revision");
      if (version !== null && !/^\d+$/.test(version)) fail("Invalid revision.");
      const record = readEpisode(
        id,
        version === null ? undefined : rev.parse(Number(version)),
      );
      if (url.searchParams.get("since") === String(record.revision)) {
        res.writeHead(204);
        return res.end();
      }
      return json(record);
    }
    if (parts.length === 2 && ["source.mp4", "poster.jpg"].includes(action)) {
      return streamFile(req, res, join(episodeDir(id), action));
    }
    if (action === "proposals") {
      if (parts.length === 2) return json(listProposals(id));
      if (jobId === "decisions") {
        if (parts.length === 3) return json(listProposalDecisions(id));
        if (parts.length === 4) {
          const { proposal, decision } = readDecidedProposal(id, channel);
          const base = readEpisode(id, proposal.revision);
          return json({
            proposal,
            decision,
            base,
            variant: proposedEpisode(base, proposal),
          });
        }
      } else if (parts.length === 3) {
        const proposal = readProposal(id, jobId);
        const base = readEpisode(id, proposal.revision);
        return json({
          proposal,
          base,
          variant: proposedEpisode(base, proposal),
        });
      }
    }
    if (action === "exports") {
      if (parts.length === 2) return json(deliveries(id));
      if (parts.length === 4 && channel === "download.zip")
        return downloadPackage(res, id, jobId);
      if (parts.length === 5 && file === "verify") {
        const abort = new AbortController();
        res.once("close", () => abort.abort());
        res.setHeader("Cache-Control", "no-store");
        return json(await verifyExport(id, jobId, channel, abort.signal));
      }
      if (parts.length === 5)
        return streamFile(
          req,
          res,
          deliveryFile(id, jobId, channel, file),
          file === "video.mp4" && url.searchParams.get("play") === "1"
            ? undefined
            : channel + "-" + file,
        );
    }
  } else {
    if (parts.length === 2 && action === "voiceover") {
      requirePermission("edit");
      if (importing) fail("Another recording is being processed.", 409);
      importing = true;
      try {
        return json(await narrate(req, id, url.searchParams));
      } finally {
        importing = false;
      }
    }
    if (parts.length === 2 && action === "relink") {
      requirePermission("administer");
      const revision = url.searchParams.get("revision");
      if (!/^\d+$/.test(revision ?? "")) fail("Supply the saved revision.");
      current(id, Number(revision));
      if (importing) fail("Another recording is being processed.", 409);
      const tmp = mkdtempSync(join(episodeDir(id), ".relink-"));
      importing = true;
      try {
        const candidate = join(tmp, "input");
        await receiveRecording(req, candidate);
        return json(await relinkMedia(id, Number(revision), candidate));
      } finally {
        importing = false;
        rmSync(tmp, { force: true, recursive: true });
      }
    }
    const data = await body(req);
    if (parts.length === 4 && action === "proposals") {
      requirePermission("review");
      if (channel === "dismiss") {
        dismissProposal(id, jobId, actor, data.note);
        return json({ dismissed: true });
      }
      if (channel === "refresh")
        return json(
          refreshProposal(id, rev.parse(data.revision), jobId, actor),
        );
      if (channel === "accept")
        return json(acceptProposal(id, rev.parse(data.revision), jobId, actor));
      if (channel === "restore") {
        // Serialize the lookup and creation across servers sharing a workspace.
        const reopen = () =>
          reopenProposal(id, rev.parse(data.revision), jobId, actor);
        return json(db ? db.transaction(reopen) : reopen());
      }
    }
    if (parts.length === 4 && action === "exports" && channel === "retry")
      return json(retryExport(id, jobId));
    if (parts.length === 4 && action === "exports" && channel === "cancel") {
      cancelExport(id, jobId);
      return json({ cancelled: true });
    }
    if (parts.length !== 2) fail("Unknown action.", 404);
    const episode = current(id, data.revision);
    if (action === "edit") {
      if (!Array.isArray(data.operations)) fail("Choose one or more edits.");
      for (const op of data.operations)
        requirePermission(
          ["approve", "protect"].includes(op?.type) ? "review" : "edit",
        );
      // A shared editor may modify a draft but never reopen a reviewer's approval.
      return json(
        editEpisode(id, episode.revision, data.operations, {
          human: actor.role !== "editor",
          actorId: actor.id,
        }),
      );
    }
    requirePermission(action === "restore" ? "administer" : "edit");
    if (action === "proposals") {
      const { revision, ...request } = data;
      return json(
        (request.kind === "adaptation" ? proposeAdaptation : proposeTitle)(
          id,
          revision,
          request,
        ),
      );
    }
    if (action === "recover") {
      if (importing) fail("Another recording is being processed.", 409);
      importing = true;
      try {
        return json(await recoverMedia(id, episode.revision));
      } finally {
        importing = false;
      }
    }
    if (action === "restore")
      return json(restoreEpisode(id, episode.revision, rev.parse(data.from)));
    if (action === "exports") {
      await requireMediaSpace(home);
      return json(startExport(episode, data.channels));
    }
    if (action === "transcribe") {
      if (!episode.source.hasAudio)
        fail("There is no audio track. Import subtitles or add a caption.");
      if (transcribing) fail("A transcription is already running.", 409);
      const language = z
        .enum(["auto", "es", "en"])
        .parse(data.language ?? "auto");
      const controller = new AbortController();
      res.once("close", () => controller.abort());
      transcribing = true;
      try {
        const cues = await transcribe(
          join(episodeDir(id), "source.mp4"),
          episode.source.frames,
          { language, signal: controller.signal },
        );
        current(id, episode.revision);
        return json({ cues });
      } finally {
        transcribing = false;
      }
    }
  }
  fail("Unknown episode action.", 404);
}

export async function episodeRequest(req, res, url, access) {
  try {
    await handle(req, res, url, access);
  } catch (error) {
    if (res.destroyed || res.headersSent) {
      res.destroy();
      return;
    }
    const issue = error instanceof z.ZodError ? error.issues[0] : null;
    const message = issue
      ? [issue.path.join("."), issue.message].filter(Boolean).join(" · ")
      : error.code === "ENOENT"
        ? "Episode or recording not found."
        : error.message;
    res.statusCode = error.httpStatus ?? (error.code === "ENOENT" ? 404 : 400);
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ error: String(message).slice(0, 300) }));
  }
}
