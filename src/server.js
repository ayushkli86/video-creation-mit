import { filmFonts } from "./episodes/film-fonts.js";
import http from "node:http";
import { parseEnv } from "node:util";
import { readFileSync, writeFileSync, unlinkSync, existsSync } from "node:fs";
import { extname, join } from "node:path";
import { randomUUID } from "node:crypto";
import {
  read,
  readRevision,
  save,
  restore,
  root,
  home,
  ingest,
} from "./state.js";
import { render } from "./render.js";
import {
  createAuth,
  loginEnvironment,
  validateOrigin,
} from "./workspace/auth.js";
import { quotaBytes } from "./workspace/capacity.js";
import { openWorkspace } from "./workspace/db.js";
import { workspaceRequest } from "./workspace/router.js";
import { z } from "zod";
import { bootExports } from "./episodes/jobs.js";
import { episodeRequest } from "./episodes/http.js";
const speechConfig = join(root, ".local/whisper.env");
if (existsSync(speechConfig)) {
  const settings = parseEnv(readFileSync(speechConfig, "utf8"));
  for (const key of ["VC_WHISPER_BIN", "VC_WHISPER_MODEL"]) {
    if (settings[key] && !Object.hasOwn(process.env, key))
      process.env[key] = settings[key];
  }
}
const port = Number(process.env.PORT || 4617);
const env = loginEnvironment(process.env);
const auth = createAuth(env);
quotaBytes();
const local = "http://127.0.0.1:" + port;
const origin =
  auth.enabled && env.VC_PUBLIC_ORIGIN ? env.VC_PUBLIC_ORIGIN : local;
const endpoint = validateOrigin(origin);
const bind =
  auth.enabled && env.VC_BIND === "0.0.0.0" ? "0.0.0.0" : "127.0.0.1";
const db = openWorkspace(home);
let busy = false;
const types = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".jpg": "image/jpeg",
  ".woff2": "font/woff2",
  ".mp4": "video/mp4",
};
http
  .createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'",
    );
    const json = (data) => {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(data));
    };
    function file(path) {
      if (!existsSync(path)) {
        res.writeHead(404);
        res.end();
        return;
      }
      res.setHeader("Content-Type", types[extname(path)]);
      res.end(readFileSync(path));
    }
    try {
      if (req.method === "GET" && req.url === "/healthz")
        return json({ ok: true });
      if (
        req.headers.host !== endpoint.host ||
        (req.headers.origin && req.headers.origin !== origin)
      )
        throw Object.assign(Error("Untrusted origin."), { httpStatus: 403 });
      const actor = auth.authenticate(req, res);
      if (!actor) return;
      const url = new URL(req.url, origin),
        p = url.pathname;
      const scene = url.searchParams.get("scene") ?? "main";
      if (p === "/api/episodes" || p.startsWith("/api/episodes/"))
        return await episodeRequest(req, res, url, { actor, auth, db });
      if (/^\/api\/(workspace|project)(\/|$)/.test(p))
        return await workspaceRequest(req, res, url, { actor, auth, db, json });
      if (req.method === "GET") {
        if (p === "/") return file(join(root, "studio/index.html"));
        if (p === "/home" || p === "/home/")
          return file(join(root, "studio/episodes/home.html"));
        if (p === "/episodes" || p === "/episodes/")
          return file(join(root, "studio/episodes/index.html"));
        if (/^\/workspace\/[a-z-]+\.(js|css)$/.test(p))
          return file(join(root, "studio", p));
        if (
          p === "/episodes/mark.svg" ||
          /^\/episodes\/[a-z-]+\.(js|css)$/.test(p)
        )
          return file(join(root, "studio", p));
        if (/^\/episodes\/brands\/(youtube|instagram|tiktok|x)\.svg$/.test(p))
          return file(join(root, "studio", p));
        if (p === "/timeline") {
          const revision = url.searchParams.get("revision");
          if (revision === null) return json(read(scene));
          if (!/^\d+$/.test(revision)) throw Error("Choose a saved revision.");
          return json(readRevision(scene, Number(revision)));
        }
        if (/^\/motion\/[a-z-]+\.(js|css)$/.test(p))
          return file(join(root, "studio", p));
        if (p === "/motion" || /^\/(core.js|editor.js|style.css)$/.test(p))
          return file(join(root, "studio", p === "/motion" ? "index.html" : p));
        if (/^\/icons\/[a-z0-9-]+\.svg$/.test(p))
          return file(join(root, "node_modules/lucide-static", p));
        const display = filmFonts.find(
          ([, fileName]) => p === "/" + fileName + ".woff2",
        );
        if (display) return file(join(root, "node_modules", display[2]));
        if (p === "/font.woff2")
          return file(
            join(
              root,
              "node_modules/@fontsource/space-grotesk/files/space-grotesk-latin-700-normal.woff2",
            ),
          );
        if (p === "/geist.woff2")
          return file(
            join(
              root,
              "node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2",
            ),
          );
        if (p === "/mono.woff2")
          return file(
            join(
              root,
              "node_modules/@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-400-normal.woff2",
            ),
          );
        if (p.startsWith("/exports/")) auth.authorize(actor, "deliver");
        if (/^\/exports\/edit-\d+-[a-f0-9]{8}\.mp4$/.test(p))
          return file(join(home, p));
        if (/^\/[a-f0-9-]{36}\/\d+\.jpg$/.test(p)) return file(join(home, p));
      }
      if (req.method === "POST" && req.headers["x-studio"] === "1") {
        auth.authorize(actor, p === "/export" ? "deliver" : "edit");
        let size = 0;
        const chunks = [];
        for await (const chunk of req) {
          size += chunk.length;
          if (size > (p === "/import" ? 128 * 1024 * 1024 : 5000000))
            throw Error("File too large.");
          chunks.push(chunk);
        }
        const data = Buffer.concat(chunks);
        if (p === "/timeline") return json(save(JSON.parse(data), scene));
        if (p === "/undo") {
          const { revision, from } = JSON.parse(data);
          return json(restore(revision, from, scene));
        }
        if (p === "/import") {
          const path = join(home, randomUUID() + ".mp4");
          writeFileSync(path, data);
          try {
            return json(
              await ingest(
                path,
                url.searchParams.get("name") || "Video",
                Number(url.searchParams.get("rev")),
                scene,
              ),
            );
          } finally {
            unlinkSync(path);
          }
        }
        if (p === "/export") {
          if (busy) throw Error("An export is in progress.");
          busy = true;
          try {
            const project = read(scene);
            const { revision } = JSON.parse(data.toString() || "{}");
            if (revision !== undefined && revision !== project.revision)
              throw Error("Timeline changed. Reload the latest revision.");
            return json({ url: "/exports/" + (await render(project)) });
          } finally {
            busy = false;
          }
        }
      }
      res.writeHead(404);
      res.end();
    } catch (e) {
      if (res.destroyed || res.headersSent) {
        res.destroy();
        return;
      }
      res.removeHeader("Content-Disposition");
      res.statusCode = e.httpStatus ?? (e.code === "ENOENT" ? 404 : 400);
      const message =
        e instanceof z.ZodError
          ? e.issues[0]?.message
          : e instanceof SyntaxError
            ? "Invalid request."
            : e.code
              ? "This operation could not be completed."
              : e.message;
      json({ error: String(message).slice(0, 320) });
    }
  })
  .listen(port, bind, () => {
    bootExports(db);
    console.log("Video Creation  " + origin);
    console.log("Studio  " + origin + "/episodes");
    console.log("Layers  " + origin + "/motion");
    console.log("Home  " + origin + "/home");
  });
