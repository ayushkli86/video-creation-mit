import { chmodSync, lstatSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { types } from "node:util";
import { z } from "zod";

const sectionName = z
  .string()
  .max(64)
  .regex(/^[a-z]+(?:-[a-z]+)*$/);
const scopeId = z.union([z.literal("global"), z.uuid().toLowerCase()]);
const revision = z.int().nonnegative();
const historyOptions = z.strictObject({
  section: sectionName.optional(),
  scope: scopeId.optional(),
  limit: z.int().min(1).max(10_000).default(100),
});

function checkFile(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return false;
  if (!stat.isFile() || stat.nlink !== 1)
    throw Error("Expected an ordinary, private workspace file.");
  if (stat.mode & 0o077) chmodSync(path, 0o600);
  return true;
}

function databasePath(directory) {
  if (typeof directory !== "string" || !directory.trim())
    throw Error("A workspace directory is required.");
  const root = resolve(directory);
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const dir = lstatSync(root);
  if (!dir.isDirectory() || (process.platform !== "win32" && dir.mode & 0o022))
    throw Error("Expected a private workspace directory.");

  const file = join(root, "workspace.sqlite");
  for (const suffix of ["-journal", "-wal", "-shm"]) checkFile(file + suffix);
  // Create privately from the start. Never truncate or reopen an existing
  // SQLite file with an unrelated descriptor while another connection uses it.
  if (!checkFile(file)) {
    try {
      writeFileSync(file, "", { flag: "wx", mode: 0o600 });
    } catch (error) {
      if (error.code !== "EEXIST" || !checkFile(file)) throw error;
    }
  }
  return file;
}

const maxBytes = 5_000_000;
const maxNodes = 100_000;
const reserved =
  /^(?:__proto__|constructor|prototype|password|secret|authorization|credentials|api[-_]?key|(?:(?:api|access|refresh|bearer)[-_]?)?token|client[-_]?secret|private[-_]?key)$/i;

// Reject values JSON.stringify would silently drop, coerce or execute. Bound
// the walk before stringifying, including repeated references and sparse arrays.
function encode(value) {
  let bytes = 0;
  let nodes = 0;
  function tooLarge() {
    throw Object.assign(Error("Workspace record exceeds its size limit."), {
      httpStatus: 413,
    });
  }
  function invalid() {
    throw Error("Expected a plain JSON workspace record without credentials.");
  }
  function visit(item, depth) {
    if (depth > 32 || ++nodes > maxNodes) tooLarge();
    if (typeof item === "string") {
      bytes += Buffer.byteLength(item);
      if (bytes > maxBytes) tooLarge();
      return;
    }
    if (item === null || typeof item === "boolean" || Number.isFinite(item))
      return;
    if (typeof item !== "object" || types.isProxy(item)) invalid();
    const array = Array.isArray(item);
    const proto = Object.getPrototypeOf(item);
    if (array) {
      if (proto !== Array.prototype) invalid();
      if (item.length > maxNodes - nodes) tooLarge();
    } else if (proto !== Object.prototype && proto !== null) invalid();
    const keys = Reflect.ownKeys(item);
    if (array && (keys.pop() !== "length" || keys.length !== item.length))
      invalid();
    if (keys.length > maxNodes - nodes) tooLarge();
    for (const key of keys) {
      if (!array) {
        if (typeof key !== "string" || reserved.test(key)) invalid();
        bytes += Buffer.byteLength(key);
        if (bytes > maxBytes) tooLarge();
      }
      const field = Object.getOwnPropertyDescriptor(item, key);
      if (!field.enumerable || !Object.hasOwn(field, "value")) invalid();
      visit(field.value, depth + 1);
    }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid();
  visit(value, 0);
  const json = JSON.stringify(value);
  if (Buffer.byteLength(json) > maxBytes) tooLarge();
  return json;
}

function decode(row) {
  if (!row) return { version: 0, value: null };
  return { version: row.version, value: JSON.parse(row.value) };
}

export function openWorkspace(directory) {
  const sql = new DatabaseSync(databasePath(directory));
  try {
    return workspace(sql);
  } catch (error) {
    sql.close();
    throw error;
  }
}

function workspace(sql) {
  // A quiescent workspace.sqlite contains every committed revision without a
  // separate WAL. Writers wait for the current transaction before comparing.
  sql.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = DELETE;
    PRAGMA synchronous = EXTRA;
    PRAGMA fullfsync = ON;
    PRAGMA trusted_schema = OFF;
    CREATE TABLE IF NOT EXISTS revisions (
      id INTEGER PRIMARY KEY,
      section TEXT NOT NULL,
      scope TEXT NOT NULL,
      version INTEGER NOT NULL CHECK (version > 0),
      created TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
      value TEXT NOT NULL CHECK (json_valid(value) AND json_type(value) = 'object'),
      UNIQUE (section, scope, version)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS revisions_by_section ON revisions(section, id);
    CREATE INDEX IF NOT EXISTS revisions_by_scope ON revisions(scope, id);
  `);
  const get =
    "SELECT version, value FROM revisions WHERE section = ? AND scope = ?";
  const latest = sql.prepare(get + " ORDER BY version DESC LIMIT 1");
  const historical = sql.prepare(get + " AND version = ?");
  const list = sql.prepare(`
    SELECT scope, version, value FROM revisions WHERE id IN (
      SELECT max(id) FROM revisions WHERE section = ? GROUP BY scope
    ) ORDER BY scope
  `);
  // One SQLite write statement covers the comparison and append, even when
  // the caller hasn't opened an explicit transaction.
  const append = sql.prepare(`
    INSERT INTO revisions (section, scope, version, value)
    SELECT $section, $scope, $expected + 1, $value
    WHERE $expected = (
      SELECT coalesce(max(version), 0) FROM revisions
      WHERE section = $section AND scope = $scope
    )
  `);
  const metadata = "SELECT section, scope, version, created FROM revisions";
  const recent = " ORDER BY id DESC LIMIT ?";
  const all = sql.prepare(metadata + recent);
  const bySection = sql.prepare(metadata + " WHERE section = ?" + recent);
  const byScope = sql.prepare(metadata + " WHERE scope = ?" + recent);
  const byRecord = sql.prepare(
    metadata + " WHERE section = ? AND scope = ? ORDER BY version DESC LIMIT ?",
  );

  return {
    read(section, scope, version) {
      sectionName.parse(section);
      scope = scopeId.parse(scope);
      return decode(
        version === undefined
          ? latest.get(section, scope)
          : historical.get(section, scope, revision.parse(version)),
      );
    },
    write(section, scope, expectedVersion, value) {
      const params = {
        section: sectionName.parse(section),
        scope: scopeId.parse(scope),
        expected: revision.parse(expectedVersion),
        value: encode(value),
      };
      if (!append.run(params).changes)
        throw Object.assign(
          Error("Workspace changed. Reload the latest version."),
          {
            httpStatus: 409,
          },
        );
      return { version: expectedVersion + 1, value: JSON.parse(params.value) };
    },
    list(section) {
      return list.all(sectionName.parse(section)).map((row) => ({
        scope: row.scope,
        ...decode(row),
      }));
    },
    history(options = {}) {
      const { section, scope, limit } = historyOptions.parse(options);
      let rows;
      if (section && scope) rows = byRecord.all(section, scope, limit);
      else if (section) rows = bySection.all(section, limit);
      else if (scope) rows = byScope.all(scope, limit);
      else rows = all.all(limit);
      return rows.map((row) => ({ ...row }));
    },
    transaction(fn) {
      if (
        typeof fn !== "function" ||
        types.isAsyncFunction(fn) ||
        types.isGeneratorFunction(fn)
      )
        throw Error("Workspace transactions require a synchronous callback.");
      const nested = sql.isTransaction;
      sql.exec(nested ? "SAVEPOINT workspace" : "BEGIN IMMEDIATE");
      try {
        const result = fn();
        if (typeof result?.then === "function") {
          if (types.isPromise(result)) result.catch(() => {});
          throw Error("Workspace transactions must be synchronous.");
        }
        sql.exec(nested ? "RELEASE workspace" : "COMMIT");
        return result;
      } catch (error) {
        if (sql.isTransaction)
          sql.exec(
            nested ? "ROLLBACK TO workspace; RELEASE workspace" : "ROLLBACK",
          );
        throw error;
      }
    },
    close() {
      if (!sql.isOpen) return;
      if (sql.isTransaction) throw Error("Cannot close during a transaction.");
      sql.close();
    },
  };
}
