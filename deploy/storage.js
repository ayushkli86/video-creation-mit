// Offline storage tool for the operator of one installation. Stop the service
// first. Nothing is removed unless a previewed purge is confirmed.
// See docs/storage.md.
//
// This file must not import src/state.js or anything that does: that module
// creates a default data directory when VC_DATA is missing.
import { createHash } from "node:crypto";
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
  rmSync,
  statfsSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { openWorkspace } from "../src/workspace/db.js";

const GiB = 1024 ** 3;
const DAY = 86_400_000;
const RETENTION_DAYS = 30;
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const EXPORT = /^(.{36})-(?:tiktok|youtube|x|instagram)-r\d+-[A-Za-z0-9]{6}$/;
const STATES = [
  "retiring",
  "retired",
  "restoring",
  "restored",
  "purging",
  "purged",
];

function fail(message) {
  throw Error(message);
}

const stat = (path) => lstatSync(path, { throwIfNoEntry: false });

function directory(path) {
  const found = stat(path);
  if (!found) return false;
  if (!found.isDirectory())
    fail("Expected an ordinary directory, not a link: " + path);
  return true;
}

// An explicit absolute path. There is no default data directory on purpose.
export function dataRoot(value) {
  if (typeof value !== "string" || !value.trim() || !isAbsolute(value))
    fail("Set VC_DATA to the absolute path of the installation data.");
  const root = resolve(value);
  if (!directory(root)) fail("VC_DATA does not exist: " + root);
  for (const name of ["episodes", "exports", "retired"])
    directory(join(root, name));
  return root;
}

function projectId(id) {
  if (typeof id !== "string" || !UUID.test(id))
    fail("Use the full lowercase project id shown by inventory.");
  return id;
}

function readText(path, max = 5_000_000) {
  const before = stat(path);
  if (!before?.isFile() || before.nlink !== 1 || before.size > max)
    fail("Expected an ordinary private file: " + path);
  const fd = openSync(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const opened = fstatSync(fd);
    if (opened.ino !== before.ino || opened.dev !== before.dev)
      fail("File changed while opening: " + path);
    return readFileSync(fd, "utf8");
  } finally {
    closeSync(fd);
  }
}

// Every entry below a directory, without following links.
function walk(root, prefix = "", found = []) {
  if (!directory(join(root, prefix))) return found;
  for (const name of readdirSync(join(root, prefix)).sort()) {
    const path = prefix ? prefix + "/" + name : name;
    const entry = lstatSync(join(root, path));
    const type = entry.isDirectory()
      ? "dir"
      : entry.isFile()
        ? "file"
        : "other";
    found.push({
      path,
      type,
      size: type === "dir" ? 0 : entry.size,
      mtime: entry.mtimeMs,
      links: entry.nlink,
    });
    if (type === "dir") walk(root, path, found);
  }
  return found;
}

// A link or a second hard link may reach something that belongs elsewhere.
function privateTree(root) {
  if (!directory(root)) fail("Missing project directory: " + root);
  const entries = walk(root);
  const shared = entries.find(
    (e) => e.type === "other" || (e.type === "file" && e.links !== 1),
  );
  if (shared)
    fail(
      "Refusing a link, hard link or special file: " +
        join(root, shared.path) +
        ". Inspect it by hand.",
    );
  return entries;
}

const total = (entries) => entries.reduce((sum, e) => sum + e.size, 0);
const listing = (entries) => entries.map((e) => [e.path, e.size, e.mtime]);

const token = (plan) =>
  createHash("sha256").update(JSON.stringify(plan)).digest("hex").slice(0, 16);

// Latest saved value of every record, through a read-only connection.
function records(root) {
  const path = join(root, "workspace.sqlite");
  const found = stat(path);
  if (!found) return [];
  if (!found.isFile() || found.nlink !== 1)
    fail("Expected an ordinary private workspace database.");
  const sql = new DatabaseSync(path, { readOnly: true });
  try {
    return sql
      .prepare(
        `SELECT section, scope, version, value FROM revisions WHERE id IN (
           SELECT max(id) FROM revisions GROUP BY section, scope
         ) ORDER BY section, scope`,
      )
      .all()
      .map((row) => ({ ...row, value: JSON.parse(row.value) }));
  } finally {
    sql.close();
  }
}

const pendingRenders = (rows, id) =>
  rows.filter(
    (r) =>
      r.section === "renders" &&
      r.value.episode === id &&
      ["queued", "rendering"].includes(r.value.job?.status),
  );

const openCharges = (rows, id) =>
  (
    rows.find((r) => r.section === "ai" && r.scope === "global")?.value.jobs ??
    []
  ).filter(
    (job) => job.episodeId === id && ["reserved", "held"].includes(job.status),
  );

// Highest revision directory, with the same contiguity rule as the editor.
function project(dir, id) {
  const numbers = readdirSync(dir)
    .map((name) => /^revision-(0|[1-9]\d*)$/.exec(name)?.[1])
    .filter((n) => n !== undefined)
    .map(Number);
  const revision = numbers.length ? Math.max(...numbers) : -1;
  if (revision < 0 || numbers.length !== revision + 1)
    fail("Incomplete revision history for " + id + ".");
  const saved = JSON.parse(
    readText(join(dir, "revision-" + revision, "episode.json")),
  );
  if (saved.id !== id || saved.revision !== revision)
    fail("Project metadata does not match its folder: " + id + ".");
  return { revision, name: String(saved.name) };
}

const exportDirs = (root, id) =>
  directory(join(root, "exports"))
    ? readdirSync(join(root, "exports"))
        .filter((name) => EXPORT.exec(name)?.[1] === id)
        .sort()
    : [];

// Anything outside the project that mentions its id blocks removal. Billing
// history and the render queue are expected to mention it.
function references(root, rows, id) {
  const found = [];
  const mentions = (text) => text.toLowerCase().includes(id);
  for (const row of rows) {
    if (row.scope === id || row.section === "ai" || row.section === "renders")
      continue;
    if (mentions(JSON.stringify(row.value)))
      found.push("record " + row.section + " / " + row.scope);
  }
  for (const name of readdirSync(root)) {
    if (!/^(fitness-)?timeline\.json$/.test(name)) continue;
    if (mentions(readText(join(root, name), 50_000_000))) found.push(name);
  }
  const episodes = join(root, "episodes");
  for (const other of directory(episodes) ? readdirSync(episodes) : []) {
    if (other === id || !UUID.test(other)) continue;
    const base = join(episodes, other);
    if (!stat(base)?.isDirectory()) continue;
    // Current state only. History is immutable, so an old mention could never
    // be removed.
    const files = walk(base).filter((e) => e.type === "file");
    const latest = Math.max(
      -1,
      ...files.map((e) =>
        Number(/^revision-(\d+)\/episode\.json$/.exec(e.path)?.[1] ?? -1),
      ),
    );
    for (const { path } of files) {
      if (
        path !== "revision-" + latest + "/episode.json" &&
        !/^proposals\/[^/]+\/proposal\.json$/.test(path)
      )
        continue;
      if (mentions(readText(join(base, path))))
        found.push("episodes/" + other + "/" + path);
    }
  }
  return found;
}

function assertUnreferenced(root, rows, id) {
  const found = references(root, rows, id);
  if (found.length)
    fail(
      "Still referenced outside this project:\n  " +
        found.join("\n  ") +
        "\nRemove the reference in the Studio first.",
    );
}

const holding = (root, id) => join(root, "retired", id);

function readManifest(root, id) {
  const dir = holding(root, id);
  if (!directory(dir)) return null;
  const path = join(dir, "manifest.json");
  if (!stat(path)) {
    // Only an interrupted first manifest write leaves no record. Nothing has
    // moved at that point.
    if (readdirSync(dir).every((name) => name === "manifest.json.tmp"))
      return null;
    fail("Unrecorded content in " + dir + ". Inspect it by hand.");
  }
  const manifest = JSON.parse(readText(path));
  if (
    manifest.format !== "video-creation/storage" ||
    manifest.id !== id ||
    !STATES.includes(manifest.state) ||
    !Array.isArray(manifest.history) ||
    !Array.isArray(manifest.exports) ||
    // Paths are rebuilt from these names, so each one must be an export of id.
    !manifest.exports.every((name) => EXPORT.exec(name)?.[1] === id)
  )
    fail("Invalid retirement record: " + path);
  return manifest;
}

function saveManifest(root, manifest, action, now) {
  const dir = holding(root, manifest.id);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  directory(join(root, "retired"));
  directory(dir);
  const next = {
    ...manifest,
    history: action
      ? [...manifest.history, { action, at: now }]
      : manifest.history,
  };
  const staging = join(dir, "manifest.json.tmp");
  rmSync(staging, { force: true });
  writeFileSync(staging, JSON.stringify(next, null, 2) + "\n", {
    flag: "wx",
    mode: 0o600,
    flush: true,
  });
  renameSync(staging, join(dir, "manifest.json"));
  return next;
}

// Where each moved directory lives while active and while retired.
const places = (root, manifest) => [
  [
    join(root, "episodes", manifest.id),
    join(holding(root, manifest.id), "episode"),
  ],
  ...manifest.exports.map((name) => [
    join(root, "exports", name),
    join(holding(root, manifest.id), "exports", name),
  ]),
];

// Safe to repeat after an interruption. Never replaces an existing target.
function move(from, to) {
  const source = stat(from),
    target = stat(to);
  if (source && target)
    fail("Both copies exist, inspect by hand:\n  " + from + "\n  " + to);
  if (!source && !target) fail("Missing from both places: " + from);
  if (!source) return;
  mkdirSync(resolve(to, ".."), { recursive: true, mode: 0o700 });
  directory(resolve(to, ".."));
  renameSync(from, to);
}

function retirePlan(root, id, revision) {
  projectId(id);
  if (!Number.isSafeInteger(revision) || revision < 0)
    fail("Pass --revision with the current revision shown by inventory.");
  const manifest = readManifest(root, id);
  if (manifest && !["restored", "retiring"].includes(manifest.state))
    fail("This project is already " + manifest.state + ".");
  const resume = manifest?.state === "retiring";
  const live = join(root, "episodes", id);
  // After an interruption the project may already sit in the holding folder.
  const moved = resume && !stat(live);
  const dir = moved ? join(holding(root, id), "episode") : live;
  const entries = privateTree(dir);
  const current = project(dir, id);
  if (current.revision !== revision)
    fail(
      "Project is at revision " +
        current.revision +
        ", not " +
        revision +
        ". Review it again.",
    );
  if (stat(join(dir, ".recover.lock")))
    fail("A media recovery lock is present. Finish that recovery first.");
  const exports = [
    ...new Set([...(resume ? manifest.exports : []), ...exportDirs(root, id)]),
  ].sort();
  let bytes = total(entries),
    files = entries.filter((e) => e.type === "file").length;
  const contents = [listing(entries)];
  for (const name of exports) {
    const active = join(root, "exports", name);
    const found = privateTree(
      stat(active) ? active : join(holding(root, id), "exports", name),
    );
    bytes += total(found);
    files += found.filter((e) => e.type === "file").length;
    contents.push([name, listing(found)]);
  }
  const rows = records(root);
  const charges = openCharges(rows, id);
  if (charges.length)
    fail(
      "Verify and reconcile the open AI charge first: " +
        charges.map((job) => job.id).join(", "),
    );
  assertUnreferenced(root, rows, id);
  const jobs = pendingRenders(rows, id).map((r) => [r.scope, r.version]);
  return {
    action: "retire",
    id,
    name: current.name,
    revision,
    resume,
    bytes,
    files,
    exports,
    pendingRenders: jobs.map(([job]) => job),
    keptRecords: rows.filter((r) => r.scope === id).map((r) => r.section),
    manifest,
    token: token(["retire", id, revision, resume, contents, jobs]),
  };
}

function restorePlan(root, id) {
  projectId(id);
  const manifest = readManifest(root, id);
  if (!["retiring", "retired", "restoring"].includes(manifest?.state))
    fail(
      manifest
        ? "A " + manifest.state + " project cannot be restored."
        : "This project has not been retired.",
    );
  const contents = [];
  let bytes = 0;
  for (const [live, held] of places(root, manifest)) {
    const source = stat(held),
      target = stat(live);
    if (source && target) fail("Both copies exist, inspect by hand: " + live);
    const dir = source ? held : live;
    const entries = privateTree(dir);
    if (
      live.endsWith(manifest.id) &&
      project(dir, id).revision !== manifest.revision
    )
      fail("The project revision differs from the retirement record.");
    bytes += total(entries);
    contents.push(listing(entries));
  }
  return {
    action: "restore",
    id,
    name: manifest.name,
    revision: manifest.revision,
    state: manifest.state,
    bytes,
    exports: manifest.exports,
    manifest,
    token: token(["restore", id, manifest.state, contents]),
  };
}

function purgePlan(root, id, { retentionDays = RETENTION_DAYS, now }) {
  projectId(id);
  if (!Number.isFinite(retentionDays) || retentionDays < 0)
    fail("Retention must be a number of days, zero or more.");
  const manifest = readManifest(root, id);
  if (!["retired", "purging"].includes(manifest?.state))
    fail(
      "Only a retired project can be purged" +
        (manifest ? "; this one is " + manifest.state + "." : "."),
    );
  if (places(root, manifest).some(([live]) => stat(live)))
    fail("An active copy of this project exists. Nothing will be purged.");
  const eligible = Date.parse(manifest.retiredAt) + retentionDays * DAY;
  if (!Number.isFinite(eligible)) fail("Retirement date is invalid.");
  if (manifest.state === "retired" && Date.parse(now) < eligible)
    fail(
      "Retention runs until " +
        new Date(eligible).toISOString() +
        ". Wait, or pass the agreed --retention-days.",
    );
  const rows = records(root);
  assertUnreferenced(root, rows, id);
  const dir = holding(root, id);
  const entries = ["episode", "exports"].flatMap((name) =>
    stat(join(dir, name))
      ? privateTree(join(dir, name)).map((e) => ({
          ...e,
          path: name + "/" + e.path,
        }))
      : [],
  );
  return {
    action: "purge",
    id,
    name: manifest.name,
    revision: manifest.revision,
    retiredAt: manifest.retiredAt,
    retentionDays,
    bytes: total(entries),
    files: entries.filter((e) => e.type === "file").length,
    keptRecords: rows.filter((r) => r.scope === id).map((r) => r.section),
    manifest,
    token: token(["purge", id, manifest.state, listing(entries)]),
  };
}

const planners = {
  retire: (root, id, o) => retirePlan(root, id, o.revision),
  restore: (root, id) => restorePlan(root, id),
  purge: (root, id, o) => purgePlan(root, id, o),
};

// Read-only. The returned token binds a confirmation to what was shown.
export function preview(data, action, id, options = {}) {
  const root = dataRoot(data);
  const { manifest, ...plan } = planners[action](root, id, {
    now: new Date().toISOString(),
    ...options,
  });
  return plan;
}

function cancelRenders(root, id) {
  if (!pendingRenders(records(root), id).length) return [];
  const db = openWorkspace(root);
  try {
    return db.transaction(() =>
      db
        .list("renders")
        .filter(
          (r) =>
            r.value.episode === id &&
            ["queued", "rendering"].includes(r.value.job?.status),
        )
        .map(({ scope, version, value }) => {
          // A new revision: the earlier job state stays in the history.
          db.write("renders", scope, version, {
            episode: id,
            job: {
              ...value.job,
              status: "cancelled",
              message:
                "Cancelled by the storage operator. Retry after restoring.",
            },
          });
          return scope;
        }),
    );
  } finally {
    db.close();
  }
}

// checkpoint is for interruption tests and is not reachable from the CLI.
export function apply(data, action, id, options = {}) {
  const root = dataRoot(data);
  const {
    confirm,
    serviceStopped,
    checkpoint = () => {},
    now = new Date().toISOString(),
  } = options;
  if (serviceStopped !== true)
    fail("Stop the service and every MCP client, then pass --service-stopped.");
  if (typeof confirm !== "string") fail("Preview first, then pass --confirm.");
  if (!directory(join(root, "episodes")))
    fail("This VC_DATA has no episodes directory.");
  projectId(id);
  const lock = join(root, ".storage.lock");
  try {
    // Empty, so that taking the lock needs no data block on a full disk.
    writeFileSync(lock, "", { flag: "wx", mode: 0o600 });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    fail(
      "Another storage operation holds " +
        lock +
        ". If none is running, remove that file and preview again.",
    );
  }
  try {
    const plan = planners[action](root, id, { ...options, now });
    if (plan.token !== confirm)
      fail("The project changed since the preview. Preview it again.");
    if (action === "retire") return retire(root, plan, now, checkpoint);
    if (action === "restore") return restore(root, plan, now, checkpoint);
    return purge(root, plan, now, checkpoint);
  } finally {
    unlinkSync(lock);
  }
}

function retire(root, plan, now, checkpoint) {
  const { id, revision, name, exports, bytes, files } = plan;
  let manifest = saveManifest(
    root,
    {
      format: "video-creation/storage",
      version: 1,
      id,
      state: "retiring",
      revision,
      name,
      exports,
      bytes,
      files,
      cancelledRenders: plan.manifest?.cancelledRenders ?? [],
      history: plan.manifest?.history ?? [],
    },
    plan.resume ? "retire-resumed" : "retire-started",
    now,
  );
  checkpoint("journaled");
  const cancelled = cancelRenders(root, id);
  manifest = saveManifest(
    root,
    {
      ...manifest,
      cancelledRenders: [...manifest.cancelledRenders, ...cancelled],
    },
    null,
    now,
  );
  checkpoint("renders-cancelled");
  // Exports first: the project stays visible until the last move.
  for (const [live, held] of places(root, manifest).reverse()) {
    move(live, held);
    checkpoint("moved");
  }
  return saveManifest(
    root,
    { ...manifest, state: "retired", retiredAt: now },
    "retired",
    now,
  );
}

function restore(root, plan, now, checkpoint) {
  const manifest = saveManifest(
    root,
    { ...plan.manifest, state: "restoring" },
    "restore-started",
    now,
  );
  for (const [live, held] of places(root, manifest)) {
    move(held, live);
    checkpoint("moved");
  }
  const { retiredAt, ...rest } = manifest;
  return saveManifest(root, { ...rest, state: "restored" }, "restored", now);
}

function purge(root, plan, now, checkpoint) {
  const manifest = saveManifest(
    root,
    { ...plan.manifest, state: "purging", retentionDays: plan.retentionDays },
    "purge-started",
    now,
  );
  checkpoint("journaled");
  const dir = holding(root, manifest.id);
  for (const name of ["episode", "exports"]) {
    rmSync(join(dir, name), { recursive: true, force: true });
    checkpoint("removed");
  }
  // The receipt stays. It keeps no project or file names.
  const { name, exports, ...receipt } = manifest;
  return saveManifest(
    root,
    { ...receipt, exports: [], state: "purged", purgedAt: now },
    "purged",
    now,
  );
}

function category(path) {
  if (/(^|\/)\.[^/]+-[^/]+\//.test(path)) return "temporary";
  if (/^original\.(mp4|mov)$/.test(path)) return "original";
  if (/^(source\.mp4|poster\.jpg)$/.test(path)) return "working";
  if (path.startsWith("deliveries/")) return "deliveries";
  if (path.startsWith("revision-") || path.startsWith("proposals/"))
    return "history";
  return "other";
}

export function inventory(data, options = {}) {
  const root = dataRoot(data);
  const { quotaBytes, minFreeBytes = 10 * GiB } = options;
  const rows = records(root);
  const episodes = join(root, "episodes");
  const ids = directory(episodes)
    ? readdirSync(episodes).filter((id) => UUID.test(id))
    : [];
  const attributed = new Set();
  const projects = ids.map((id) => {
    const dir = join(episodes, id);
    const sizes = {
      original: 0,
      working: 0,
      history: 0,
      deliveries: 0,
      mcpExports: 0,
      temporary: 0,
      other: 0,
    };
    const problems = [];
    let current = {};
    if (!stat(dir).isDirectory()) problems.push("Not an ordinary directory.");
    else {
      try {
        current = project(dir, id);
      } catch {
        problems.push("Unreadable metadata or history.");
      }
      for (const e of walk(dir)) {
        if (e.type === "other" || (e.type === "file" && e.links !== 1))
          problems.push("Link or shared file: " + e.path);
        if (e.type !== "dir") sizes[category(e.path)] += e.size;
      }
      for (const name of exportDirs(root, id)) {
        attributed.add(name);
        if (stat(join(root, "exports", name)).isDirectory())
          sizes.mcpExports += total(walk(join(root, "exports", name)));
        else problems.push("Export entry is not a directory: " + name);
      }
    }
    return {
      id,
      name: current.name ?? null,
      revision: current.revision ?? null,
      bytes: Object.values(sizes).reduce((a, b) => a + b, 0),
      sizes,
      pendingRenders: pendingRenders(rows, id).length,
      openCharges: openCharges(rows, id).length,
      problems,
    };
  });
  projects.sort((a, b) => b.bytes - a.bytes);

  const retired = [];
  const quarantine = join(root, "retired");
  for (const id of directory(quarantine) ? readdirSync(quarantine) : []) {
    if (!UUID.test(id)) continue;
    if (!stat(holding(root, id)).isDirectory()) {
      retired.push({ id, state: "invalid", bytes: 0 });
      continue;
    }
    try {
      const manifest = readManifest(root, id);
      if (!manifest || manifest.state === "restored") continue;
      retired.push({
        id,
        name: manifest.name ?? null,
        revision: manifest.revision,
        state: manifest.state,
        retiredAt: manifest.retiredAt ?? null,
        bytes: total(walk(holding(root, id))),
      });
    } catch {
      retired.push({
        id,
        state: "invalid",
        bytes: total(walk(holding(root, id))),
      });
    }
  }

  const all = walk(root);
  const bytes = total(all.filter((e) => e.type !== "dir"));
  const inProjects =
    projects.reduce((sum, p) => sum + p.bytes, 0) +
    retired.reduce((sum, p) => sum + p.bytes, 0);
  const disk = statfsSync(root);
  const freeBytes = options.freeBytes ?? disk.bavail * disk.bsize;
  const warnings = [];
  if (freeBytes < minFreeBytes)
    warnings.push(
      "Low disk space: " +
        size(freeBytes) +
        " free, wanted " +
        size(minFreeBytes) +
        ".",
    );
  if (quotaBytes !== undefined && bytes >= quotaBytes * 0.8)
    warnings.push(
      (bytes >= quotaBytes ? "Over quota: " : "Near quota: ") +
        size(bytes) +
        " of " +
        size(quotaBytes) +
        ".",
    );
  return {
    data: root,
    bytes,
    freeBytes,
    quotaBytes: quotaBytes ?? null,
    // Database, Layers, unattributed exports and leftover temporary files.
    sharedBytes: bytes - inProjects,
    unattributedExports: directory(join(root, "exports"))
      ? readdirSync(join(root, "exports")).filter(
          (name) => !attributed.has(name),
        ).length
      : 0,
    projects,
    retired,
    warnings,
  };
}

function size(bytes) {
  if (bytes < 1024) return bytes + " B";
  const power = Math.min(3, Math.floor(Math.log2(bytes) / 10));
  return (
    (bytes / 1024 ** power).toFixed(1) + " " + ["KiB", "MiB", "GiB"][power - 1]
  );
}

// Names come from project data. Keep them from driving the terminal.
const label = (name) =>
  name == null ? "-" : JSON.stringify(name).replace(/[\x7f-\x9f]/g, "?");

export function formatInventory(report) {
  const lines = ["Data  " + report.data, "", "Active projects"];
  for (const p of report.projects) {
    lines.push(
      `  ${p.id}  r${p.revision ?? "?"}  ${size(p.bytes)}  ${label(p.name)}`,
      "    " +
        Object.entries(p.sizes)
          .filter(([, n]) => n)
          .map(([key, n]) => key + " " + size(n))
          .join(", "),
    );
    if (p.pendingRenders) lines.push("    pending renders " + p.pendingRenders);
    if (p.openCharges) lines.push("    open AI charges " + p.openCharges);
    for (const problem of p.problems) lines.push("    ! " + problem);
  }
  if (!report.projects.length) lines.push("  none");
  lines.push("", "Retired and purged");
  for (const p of report.retired)
    lines.push(
      `  ${p.id}  ${p.state}  ${p.retiredAt ?? "-"}  ${size(p.bytes)}  ${label(p.name)}`,
    );
  if (!report.retired.length) lines.push("  none");
  lines.push(
    "",
    "Shared and unattributed  " + size(report.sharedBytes),
    "Unattributed export entries  " + report.unattributedExports,
    "Total  " + size(report.bytes) + "   Free  " + size(report.freeBytes),
  );
  for (const warning of report.warnings) lines.push("WARN  " + warning);
  return lines.join("\n");
}

const effects = {
  retire: [
    "Moves the project and its MCP exports to retired/. Frees no disk space.",
    "Cancels its queued and interrupted renders. Keeps all database history.",
  ],
  restore: [
    "Moves the project back. Cancelled renders stay cancelled until retried.",
  ],
  purge: [
    "PERMANENTLY removes the retired media, revisions, proposals and exports.",
    "Database records, AI billing history and copies elsewhere REMAIN.",
  ],
};

function formatPlan(plan) {
  const lines = [
    "PREVIEW  " + plan.action + "  " + plan.id,
    "  name " + label(plan.name) + "  revision " + plan.revision,
    "  size " + size(plan.bytes),
  ];
  if (plan.exports) lines.push("  MCP export folders " + plan.exports.length);
  if (plan.pendingRenders)
    lines.push("  pending renders to cancel " + plan.pendingRenders.length);
  if (plan.keptRecords)
    lines.push(
      "  database records kept " + (plan.keptRecords.join(", ") || "-"),
    );
  lines.push(...effects[plan.action].map((text) => "  " + text));
  return lines.join("\n");
}

const usage = `Offline storage tool. Set VC_DATA explicitly and stop the service.

  inventory [--quota-gib N] [--min-free-gib N] [--json]
  retire  <project-id> --revision N [--confirm TOKEN --service-stopped]
  restore <project-id> [--confirm TOKEN --service-stopped]
  purge   <project-id> [--retention-days N] [--confirm TOKEN --service-stopped]

Without --confirm a command only previews. See docs/storage.md.`;

export function main(argv, env = process.env, write = console.log) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      "quota-gib": { type: "string" },
      "min-free-gib": { type: "string" },
      json: { type: "boolean" },
      revision: { type: "string" },
      "retention-days": { type: "string" },
      confirm: { type: "string" },
      "service-stopped": { type: "boolean" },
      help: { type: "boolean" },
    },
  });
  const [command, id, extra] = positionals;
  if (values.help || !command) {
    write(usage);
    return 0;
  }
  const number = (name, fallback) => {
    const text = values[name] ?? fallback;
    if (text === undefined) return undefined;
    if (!/^\d+(\.\d+)?$/.test(text)) fail("Use a number for --" + name + ".");
    return Number(text);
  };
  if (command === "inventory" && !id) {
    const quota = number("quota-gib", env.VC_STORAGE_QUOTA_GIB || undefined);
    const free = number("min-free-gib");
    const report = inventory(env.VC_DATA, {
      ...(quota !== undefined && { quotaBytes: quota * GiB }),
      ...(free !== undefined && { minFreeBytes: free * GiB }),
    });
    write(values.json ? JSON.stringify(report) : formatInventory(report));
    return report.warnings.length ? 2 : 0;
  }
  if (!Object.hasOwn(planners, command) || !id || extra) {
    write(usage);
    return 1;
  }
  const revision = number("revision");
  const retentionDays = number("retention-days");
  const options = {
    ...(revision !== undefined && { revision }),
    ...(retentionDays !== undefined && { retentionDays }),
  };
  if (values.confirm === undefined) {
    const plan = preview(env.VC_DATA, command, id, options);
    write(
      formatPlan(plan) +
        "\n\nNothing changed. To proceed, repeat with:\n  --confirm " +
        plan.token +
        " --service-stopped",
    );
    return 0;
  }
  const result = apply(env.VC_DATA, command, id, {
    ...options,
    confirm: values.confirm,
    serviceStopped: values["service-stopped"],
  });
  write("Project " + result.id + " is " + result.state + ".");
  return 0;
}

if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error("FAIL  " + error.message);
    process.exitCode = 1;
  }
}
