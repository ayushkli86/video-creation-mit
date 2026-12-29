import { createHash, timingSafeEqual } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { isAbsolute } from "node:path";

export function loginEnvironment(settings) {
  const env = { ...settings };
  // An empty optional setting in the Compose template disables that role.
  for (const key of Object.keys(env)) {
    if (
      /^VC_(OWNER|EDITOR|REVIEWER)_PASSWORD(_FILE)?$/.test(key) &&
      env[key] === ""
    )
      delete env[key];
  }
  return env;
}

export function validateOrigin(origin) {
  if (URL.canParse(origin)) {
    const endpoint = new URL(origin);
    if (
      endpoint.origin === origin &&
      (endpoint.protocol === "https:" ||
        (endpoint.protocol === "http:" &&
          ["127.0.0.1", "localhost"].includes(endpoint.hostname)))
    )
      return endpoint;
  }
  // An invalid URL might contain credentials or tokens. Never echo it.
  throw Error(
    "Set VC_PUBLIC_ORIGIN to an HTTPS origin or a loopback HTTP origin.",
  );
}

const permissions = new Map([
  ["owner", ["read", "edit", "review", "deliver", "administer"]],
  ["editor", ["read", "edit"]],
  ["reviewer", ["read", "review"]],
]);

function authorize(actor, permission) {
  if (!permissions.get(actor?.role)?.includes(permission)) {
    throw Object.assign(Error("Permission denied."), { httpStatus: 403 });
  }
  return true;
}

function isWeak(password) {
  const trimmed = password.trim();
  if (
    Array.from(trimmed).length < 16 ||
    /\p{Cc}/u.test(password) ||
    !password.isWellFormed()
  ) {
    return true;
  }
  const simple = trimmed.toLowerCase().replace(/[\s._-]/g, "");
  return (
    !simple ||
    /changeme|changethis|replaceme|replacewith|yourpassword/.test(simple) ||
    /^(?:owner|editor|reviewer)?(?:default|password(?:password|\d))/.test(
      simple,
    ) ||
    /^(?:1234567890|0123456789)\d+$/.test(simple) ||
    /^(.{1,8})\1+$/u.test(simple)
  );
}

function readPassword(env, role) {
  const key = "VC_" + role.toUpperCase() + "_PASSWORD";
  let password = env[key];
  const file = env[key + "_FILE"];
  if (file !== undefined) {
    if (password !== undefined)
      throw Error("Set only one of " + key + " or " + key + "_FILE.");
    if (typeof file !== "string" || !file.trim())
      throw Error("Invalid " + key + "_FILE.");
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(
        readFileSync(file),
      );
      password = text.replace(/\r?\n$/, "");
    } catch {
      throw Error("Cannot read " + key + "_FILE.");
    }
  }
  if (password === undefined && role !== "owner") return;
  if (typeof password !== "string" || isWeak(password)) {
    throw Error(key + " requires a strong password of at least 16 characters.");
  }
  return password;
}

// Fixed-size, in-memory comparisons only. No credentials enter the workspace store.
function digest(value) {
  return createHash("sha256").update(value).digest();
}

function loadCredentials(env) {
  const credentials = new Map();
  function add(id, role, password) {
    const hash = digest(password);
    for (const existing of credentials.values()) {
      if (hash.equals(existing.hash))
        throw Error("Each login requires a unique password.");
    }
    credentials.set(id, { role, hash });
  }
  for (const role of permissions.keys()) {
    const password = readPassword(env, role);
    if (password !== undefined) add(role, role, password);
  }
  // Optional personal logins in an operator-mounted secret outside VC_DATA.
  // Read once, like the role credentials. Never include a path or a record in errors.
  const file = env.VC_USERS_FILE;
  if (file !== undefined) {
    try {
      if (typeof file !== "string" || !isAbsolute(file)) throw Error();
      const stat = statSync(file);
      if (!stat.isFile() || stat.size > 128 * 1024) throw Error();
      const list = JSON.parse(
        new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(file)),
      );
      if (!Array.isArray(list) || list.length === 0 || list.length > 200)
        throw Error();
      for (const user of list) {
        if (
          !user ||
          Object.keys(user).length !== 3 ||
          typeof user.id !== "string" ||
          !/^[a-z][a-z0-9._-]{1,39}$/.test(user.id) ||
          ["local", "imported", "system"].includes(user.id) ||
          permissions.has(user.id) ||
          credentials.has(user.id) ||
          !permissions.has(user.role) ||
          typeof user.password !== "string" ||
          user.password.length > 512 ||
          isWeak(user.password)
        )
          throw Error();
        add(user.id, user.role, user.password);
      }
    } catch {
      throw Error(
        "Cannot load VC_USERS_FILE. Check the user IDs, roles and unique strong passwords.",
      );
    }
  }
  return credentials;
}

function identify(req, credentials) {
  const header = req.headers?.authorization;
  if (
    typeof header !== "string" ||
    req.headersDistinct?.authorization?.length > 1
  )
    return;
  const match = /^Basic +([A-Za-z0-9+/]+={0,2})$/i.exec(header);
  if (!match) return;
  const bytes = Buffer.from(match[1], "base64");
  // Node's decoder silently accepts malformed input, including extra padding.
  if (bytes.toString("base64") !== match[1]) return;
  const separator = bytes.indexOf(0x3a);
  if (separator <= 0) return;
  const id = bytes.toString("utf8", 0, separator);
  const expected = credentials.get(id);
  const supplied = digest(bytes.subarray(separator + 1));
  const valid = timingSafeEqual(
    supplied,
    (expected ?? credentials.get("owner")).hash,
  );
  if (expected && valid) return { id, role: expected.role };
}

// The listener must be private to loopback or a trusted TLS terminator.
export function createAuth(env = process.env) {
  const enabled = env.VC_SELF_HOST === "1";
  const credentials = enabled ? loadCredentials(env) : null;
  function authenticate(req, res) {
    if (!enabled) return { id: "local", role: "owner" };
    const actor = identify(req, credentials);
    if (actor) return actor;
    res.statusCode = 401;
    res.setHeader(
      "WWW-Authenticate",
      'Basic realm="Video Creation", charset="UTF-8"',
    );
    res.setHeader("Cache-Control", "no-store");
    res.end("Authentication required.");
    return null;
  }
  return { enabled, authenticate, authorize };
}
