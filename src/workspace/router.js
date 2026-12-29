import { randomUUID } from "node:crypto";
import { createWriteStream, rmSync } from "node:fs";
import { join } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { z } from "zod";
import { home } from "../state.js";
import { readEpisode } from "../episodes/store.js";
import { exportChoices, resolveExport } from "./delivery-exports.js";
import {
  inspectProject,
  packProject,
  unpackProject,
  MAX_ARCHIVE,
} from "./portable.js";

// Do not resolve module paths supplied by the browser.
const modules = new Set([
  "accounts",
  "ai",
  "brand",
  "calendar",
  "copy",
  "costs",
  "ideas",
  "notes",
  "rehearsal",
  "results",
  "rights",
  "speech",
]);
const request = z.strictObject({
  id: z.uuid().lowercase(),
  revision: z.int().nonnegative(),
  action: z
    .string()
    .regex(/^[A-Za-z]+$/)
    .max(64),
  input: z.record(z.string(), z.unknown()),
});
function fail(message, httpStatus = 400) {
  throw Object.assign(Error(message), { httpStatus });
}

async function parseRequest(req, schema = request, limit = 5_000_000) {
  let bytes = 0;
  const buffers = [];
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > limit) fail("The request is too large.", 413);
    buffers.push(chunk);
  }
  let value;
  try {
    value = JSON.parse(Buffer.concat(buffers).toString());
  } catch {
    fail("Invalid workspace request.");
  }
  return schema.parse(value);
}

let unpacking = false;
async function upload(req, db) {
  if (unpacking) fail("Another project is being restored.", 409);
  if (Number(req.headers["content-length"]) > MAX_ARCHIVE)
    fail("Projects cannot exceed 3,200 MiB.", 413);
  const path = join(home, ".project-" + randomUUID() + ".zip");
  let size = 0;
  const limit = new Transform({
    transform(chunk, _, next) {
      size += chunk.length;
      if (size > MAX_ARCHIVE) return next(Error("The archive is too large."));
      next(null, chunk);
    },
  });
  unpacking = true;
  try {
    await pipeline(
      req,
      limit,
      createWriteStream(path, { flags: "wx", mode: 0o600 }),
    );
    return await unpackProject(path, db);
  } finally {
    unpacking = false;
    rmSync(path, { force: true });
  }
}

export async function workspaceRequest(
  req,
  res,
  url,
  { auth, actor, db, json },
) {
  const path = url.pathname;
  const get = req.method === "GET";
  if (!get && (req.method !== "POST" || req.headers["x-studio"] !== "1"))
    fail("Studio requests only.", 403);
  if (path === "/api/workspace" && get) {
    return json({
      role: actor.role,
      mode: auth.enabled ? "self-hosted" : "local",
      publishing: "rehearsal",
    });
  }
  if (path === "/api/project" || path.startsWith("/api/project/")) {
    auth.authorize(actor, "administer");
    if (path === "/api/project" && !get) return json(await upload(req, db));
    const id = path.slice("/api/project/".length);
    const rev = url.searchParams.get("revision") ?? "";
    if (
      !get ||
      !z.uuid().lowercase().safeParse(id).success ||
      !/^\d+$/.test(rev)
    )
      fail("Choose a saved project and revision.");
    if (url.searchParams.get("inspect") === "1")
      return json(inspectProject(db, id, Number(rev)));
    res.setHeader(
      "Content-Disposition",
      'attachment; filename="episode-' + id.slice(0, 8) + "-r" + rev + '.zip"',
    );
    res.setHeader("Content-Type", "application/zip");
    await packProject(id, Number(rev), res, db);
    return;
  }
  const key = path.slice("/api/workspace/".length);
  if (key === "director" && !get) {
    auth.authorize(actor, "administer");
    const { action, input } = await parseRequest(
      req,
      request.pick({ action: true, input: true }),
      32_768,
    );
    const { handleDirector } = await import("./director.js");
    return json(
      await handleDirector({
        action,
        input,
        actor,
        db,
        now: new Date().toISOString(),
      }),
    );
  }
  if (get || (!modules.has(key) && key !== "activity"))
    fail("Unknown workspace tool.", 404);
  const { id, revision, action, input } = await parseRequest(req);
  // Individual tools further limit actions by role, e.g. only a reviewer
  // or owner can clear a source, while an editor may enter its details.
  if (
    key === "costs" ||
    (["ai", "rehearsal", "accounts"].includes(key) &&
      !["read", "check"].includes(action))
  )
    auth.authorize(actor, "administer");
  if (key === "speech" && !["read", "preview"].includes(action))
    auth.authorize(actor, "edit");
  const feature = key === "activity" ? null : await import("./" + key + ".js");
  const episode = readEpisode(id);
  if (episode.revision !== revision)
    fail("Episode changed. Reload the latest revision.", 409);
  if (key === "activity") {
    if (action !== "read") fail("Activity is read-only.");
    return json({ records: db.history({ scope: id, limit: 100 }) });
  }
  const result = await feature.handle({
    action,
    input,
    episode,
    actor,
    db,
    now: new Date().toISOString(),
    ...(key === "results" ? { readRevision: readEpisode } : {}),
    ...(key === "rehearsal" && actor.role === "owner" ? { resolveExport } : {}),
  });
  if (key === "rehearsal" && actor.role === "owner")
    result.exports = exportChoices(episode);
  return json(result);
}
