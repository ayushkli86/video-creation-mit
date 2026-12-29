// A request identity lets an MCP client repeat a write whose response was lost.
// The log holds hashes and object references, never arguments or episode copy.
import { createHash, randomUUID } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { home } from "../state.js";

export const requestIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9._:-]{8,128}$/)
  .describe(
    "Optional unique ID for this write, such as a UUID. Repeat it with identical arguments if the response is lost.",
  );

const uncertain =
  "This request is still running or its outcome is unknown. Nothing was repeated. Retry later with the same requestId. If it stays unresolved, check list_episodes, or get_episode with includeProposals, before using a new requestId.";

// Object key order must not turn a repeated request into a different one.
function digest(value) {
  const text = JSON.stringify(value, (_, item) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort())
      : item,
  );
  return createHash("sha256").update(text).digest("hex");
}

function directory() {
  const root = join(home, "requests");
  mkdirSync(root, { recursive: true, mode: 0o700 });
  if (!lstatSync(root).isDirectory())
    throw Error("Expected an ordinary requests directory.");
  return root;
}

function read(file) {
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return null;
  try {
    if (!stat.isFile() || stat.nlink !== 1) throw Error();
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    // A damaged record cannot prove that it is safe to run again.
    throw Error(uncertain);
  }
}

function save(file, value) {
  writeFileSync(file, JSON.stringify(value), {
    flag: "wx",
    mode: 0o600,
    flush: true,
  });
}

// Renaming a populated directory is atomic and cannot replace another claim,
// including one from a second stdio process.
function claim(root, dir, params) {
  const staging = mkdtempSync(join(root, ".pending-"));
  try {
    save(join(staging, "claim.json"), { params });
    renameSync(staging, dir);
    return true;
  } catch (error) {
    rmSync(staging, { recursive: true, force: true });
    if (lstatSync(dir, { throwIfNoEntry: false })) return false;
    throw error;
  }
}

function release(root, dir) {
  const retired = join(root, `.released-${randomUUID()}`);
  renameSync(dir, retired);
  rmSync(retired, { recursive: true, force: true });
}

// Returns the reference made by `create`, which runs at most once per tool and
// requestId. `create` must leave nothing behind when it throws.
export async function once(tool, requestId, params, create) {
  if (requestId === undefined) return create();
  const root = directory();
  const dir = join(root, digest([tool, requestId]));
  const fingerprint = digest(params);
  if (!claim(root, dir, fingerprint)) {
    const previous = read(join(dir, "claim.json"));
    if (previous && previous.params !== fingerprint)
      throw Error(
        "This requestId was already used with different parameters. Use a new requestId for a different request.",
      );
    const done = previous && read(join(dir, "result.json"));
    if (done) return done.ref;
    throw Error(uncertain);
  }
  let ref;
  try {
    ref = await create();
  } catch (error) {
    try {
      release(root, dir);
    } catch {
      // Keeping the claim is safe. Report why the write itself failed.
    }
    throw error;
  }
  try {
    const staging = join(dir, ".result");
    save(staging, { ref });
    renameSync(staging, join(dir, "result.json"));
  } catch {
    // The object exists. The unfinished claim prevents a duplicate on retry.
  }
  return ref;
}
