import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import {
  accessSync,
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmdirSync,
  statfsSync,
} from "node:fs";
import { availableParallelism, cpus } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  createAuth,
  loginEnvironment,
  validateOrigin,
} from "../src/workspace/auth.js";

export const MIN_NODE = [22, 23, 0];
export const MIN_FFMPEG_MAJOR = 7;
export const MIN_PASSWORD = 16;
export const MIN_DISK_BYTES = 2 * 1024 ** 3;
export const WARN_DISK_BYTES = 10 * 1024 ** 3;

const PLACEHOLDERS = new Set([
  "",
  "changeme",
  "password",
  "owner-password-here",
  "replace-with-16-plus-random-chars",
]);

function parts(version) {
  return String(version)
    .replace(/^v/i, "")
    .split(".")
    .map((n) => Number.parseInt(n, 10) || 0);
}

function cmp(a, b) {
  for (let i = 0; i < 3; i++) {
    const d = (a[i] || 0) - (b[i] || 0);
    if (d) return d;
  }
  return 0;
}

function add(checks, id, ok, message, level = "error") {
  checks.push({ id, ok, level, message });
}

export function readSecret(env, name) {
  const file = env[name + "_FILE"];
  if (file) {
    const stat = lstatSync(file);
    if (!stat.isFile()) throw Error(name + "_FILE must be a regular file");
    const raw = readFileSync(file, "utf8");
    return raw.replace(/\r?\n$/, "");
  }
  return env[name] ?? "";
}

function passwordIssue(value, required) {
  if (!value) return required ? "missing" : "";
  if (value.length < MIN_PASSWORD) return "shorter than 16 characters";
  if (PLACEHOLDERS.has(value.toLowerCase()) || /^(.)\1+$/.test(value))
    return "is a placeholder or repeated character";
  if (/\s/.test(value)) return "contains whitespace";
  return "";
}

function ffmpegMajor(bin) {
  const out = execFileSync(bin, ["-version"], {
    encoding: "utf8",
    timeout: 8000,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const match = out.match(/version\s+n?(\d+)/i);
  return match ? Number(match[1]) : 0;
}

function encoders() {
  const out = execFileSync("ffmpeg", ["-hide_banner", "-encoders"], {
    encoding: "utf8",
    timeout: 8000,
    stdio: ["ignore", "pipe", "pipe"],
  });
  return new Set(
    [...out.matchAll(/^\s*[VAS][A-Z.]{5}\s+(\S+)/gm)].map((match) => match[1]),
  );
}

function nativeChecks(checks) {
  const require = createRequire(import.meta.url);
  try {
    const canvas = require("@napi-rs/canvas").createCanvas(2, 2);
    add(
      checks,
      "canvas",
      canvas.toBuffer("image/png").length > 0,
      "Native canvas PNG export",
    );
  } catch {
    add(
      checks,
      "canvas",
      false,
      "Cannot load native canvas. Run npm ci on this machine with optional dependencies enabled.",
    );
  }
  try {
    const db = new (require("node:sqlite").DatabaseSync)(":memory:");
    try {
      db.exec("SELECT 1");
    } finally {
      db.close();
    }
    add(checks, "sqlite", true, "SQLite in-memory database");
  } catch {
    add(
      checks,
      "sqlite",
      false,
      "SQLite is unavailable. Use the Node version from .nvmrc with node:sqlite enabled.",
    );
  }
}

function diskFree(path) {
  const stats = statfsSync(path);
  return Number(stats.bavail) * Number(stats.bsize);
}

function nearestExisting(path) {
  let current = path;
  while (current && !existsSync(current)) {
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return current;
}

export function inspect(options = {}) {
  const env = options.env ?? process.env;
  const checks = [];
  const selfHost = env.VC_SELF_HOST === "1" || options.selfHost === true;
  const dataDir = resolve(
    options.dataDir || env.VC_DATA || join(process.cwd(), ".local"),
  );

  const nodeVersion = options.nodeVersion ?? process.versions.node;
  add(
    checks,
    "node",
    cmp(parts(nodeVersion), MIN_NODE) >= 0,
    "Node " + nodeVersion + " (need 22.23+)",
  );

  const cpu =
    options.cpuCount ??
    (typeof availableParallelism === "function"
      ? availableParallelism()
      : cpus().length);
  add(
    checks,
    "cpu",
    cpu >= 1,
    cpu + " CPU thread(s); 2 or more recommended for encode",
    cpu >= 2 ? "error" : "warn",
  );

  add(checks, "gpu", true, "Dedicated GPU is not required");

  const relativeData = selfHost && env.VC_DATA && !isAbsolute(env.VC_DATA);
  if (relativeData)
    add(checks, "paths", false, "VC_DATA must be an absolute path");
  else add(checks, "paths", dataDir !== "/", "VC_DATA=" + dataDir);

  const existing = nearestExisting(dataDir);
  let dataStat;
  try {
    dataStat = lstatSync(dataDir);
  } catch {
    dataStat = null;
  }
  if (dataStat?.isSymbolicLink())
    add(
      checks,
      "symlink",
      false,
      "VC_DATA must be an ordinary directory, not a symlink",
    );
  else add(checks, "symlink", true, "VC_DATA is not a symlink");

  try {
    if (relativeData || dataDir === "/")
      throw Error("Choose a valid data path first");
    if (!dataStat) mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    const dir = lstatSync(dataDir);
    if (!dir.isDirectory()) throw Error("VC_DATA is not a directory");
    accessSync(dataDir, constants.W_OK | constants.R_OK | constants.X_OK);
    // Remove only the fresh directory we successfully created.
    const probe = mkdtempSync(join(dataDir, ".vc-doctor-"));
    rmdirSync(probe);
    const mode = dir.mode & 0o777;
    // Keep this check aligned with the workspace database's access rules.
    const sharedWrite = process.platform !== "win32" && (mode & 0o022) !== 0;
    add(
      checks,
      "permissions",
      !sharedWrite,
      "VC_DATA is writable" +
        (sharedWrite ? " by the group or other users" : "") +
        ((mode & 0o077) !== 0 ? "; prefer mode 0700" : ""),
      sharedWrite ? "error" : (mode & 0o077) !== 0 ? "warn" : "error",
    );
  } catch (error) {
    add(
      checks,
      "permissions",
      false,
      "VC_DATA is not a writable directory: " + (error.message || error),
    );
  }

  try {
    const free =
      options.diskFreeBytes ??
      diskFree(existsSync(dataDir) ? dataDir : existing);
    const diskOk = free >= MIN_DISK_BYTES;
    add(
      checks,
      "disk",
      diskOk,
      Math.floor(free / 1024 ** 2) +
        " MiB free on VC_DATA (need " +
        MIN_DISK_BYTES / 1024 ** 3 +
        " GiB)",
      diskOk && free < WARN_DISK_BYTES ? "warn" : "error",
    );
    if (diskOk) checks[checks.length - 1].ok = true;
  } catch (error) {
    add(
      checks,
      "disk",
      false,
      "Could not read free disk space: " + (error.message || error),
    );
  }

  const uid = options.uid ?? process.getuid?.();
  if (uid === 0)
    add(
      checks,
      "user",
      true,
      "Process is running as root; the container image uses a non-root user",
      "warn",
    );
  else add(checks, "user", true, "Process uid " + uid);

  try {
    const major = options.ffmpegMajor ?? ffmpegMajor("ffmpeg");
    add(
      checks,
      "ffmpeg",
      major >= MIN_FFMPEG_MAJOR,
      "ffmpeg major version " + major + " (need 7+)",
    );
  } catch {
    add(
      checks,
      "ffmpeg",
      false,
      "Install FFmpeg 7+ with ffprobe and libx264 on PATH, or run doctor inside the container",
    );
  }

  try {
    const probeMajor = options.ffprobeMajor ?? ffmpegMajor("ffprobe");
    add(
      checks,
      "ffprobe",
      probeMajor >= MIN_FFMPEG_MAJOR,
      "ffprobe major version " + probeMajor + " (need 7+)",
    );
  } catch {
    add(
      checks,
      "ffprobe",
      false,
      "Install ffprobe 7+ on PATH, or run doctor inside the container",
    );
  }

  try {
    const available = options.encoders ?? encoders();
    for (const codec of ["libx264", "aac"]) {
      const found = available.has(codec);
      add(
        checks,
        codec,
        found,
        found
          ? codec + " encoder is available"
          : "FFmpeg is missing the " + codec + " encoder",
      );
    }
  } catch {
    add(checks, "encoders", false, "Could not list FFmpeg encoders");
  }

  if (selfHost) {
    const origin = env.VC_PUBLIC_ORIGIN || "";
    try {
      validateOrigin(origin);
      add(checks, "origin", true, "VC_PUBLIC_ORIGIN=" + origin);
    } catch (error) {
      add(checks, "origin", false, error.message);
    }

    const loginCheck =
      env.VC_USERS_FILE !== undefined ? "VC_USERS_FILE" : "logins";
    try {
      createAuth(loginEnvironment({ ...env, VC_SELF_HOST: "1" }));
      add(checks, loginCheck, true, "Login configuration validated");
    } catch {
      add(
        checks,
        loginCheck,
        false,
        "Check the mounted files and unique role credentials",
      );
    }
    for (const [name, required] of [
      ["VC_OWNER_PASSWORD", true],
      ["VC_EDITOR_PASSWORD", false],
      ["VC_REVIEWER_PASSWORD", false],
    ]) {
      let value = "";
      try {
        value = readSecret(env, name);
      } catch (error) {
        add(checks, name, false, name + "_FILE could not be read");
        continue;
      }
      const issue = passwordIssue(value, required);
      add(
        checks,
        name,
        !issue,
        issue
          ? name + (env[name + "_FILE"] ? "_FILE" : "") + " " + issue
          : name + (value ? " is set" : " is unset"),
      );
    }
  }

  const sqlite = join(dataDir, "workspace.sqlite");
  nativeChecks(checks);
  add(checks, "workspace", true, "Workspace database path " + sqlite);
  add(checks, "media", true, "Media and jobs stay under " + dataDir);

  const ok = checks.every((check) => check.ok || check.level === "warn");
  return { ok, dataDir, checks };
}

export function formatReport(report) {
  return report.checks
    .map((check) => {
      const mark = check.ok ? (check.level === "warn" ? "WARN" : "OK") : "FAIL";
      return mark + "  " + check.id + "  " + check.message;
    })
    .join("\n");
}

function isMain() {
  const entry = process.argv[1];
  if (!entry) return false;
  return pathToFileURL(resolve(entry)).href === import.meta.url;
}

if (isMain()) {
  const report = inspect();
  console.log(formatReport(report));
  process.exit(report.ok ? 0 : 1);
}

export const doctorPath = fileURLToPath(import.meta.url);
