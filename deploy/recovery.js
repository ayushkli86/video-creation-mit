// Run only against a restored, stopped workspace. No provider request or
// credential is needed. Amounts are integer millionths of a US dollar.
import { lstatSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { parseArgs } from "node:util";
import { openWorkspace } from "../src/workspace/db.js";
import {
  recoveryStatus,
  holdAfterRestore,
  releaseAfterRestore,
  reconcile,
} from "../src/workspace/ai-budget.js";

function whole(value) {
  if (
    typeof value !== "string" ||
    !/^(?:0|[1-9]\d*)$/.test(value) ||
    !Number.isSafeInteger(Number(value))
  )
    throw Error("Supply nonnegative integer amounts and a current version.");
  return Number(value);
}

function run() {
  const { positionals, values } = parseArgs({
    options: {
      "service-stopped": { type: "boolean" },
      "provider-checked": { type: "boolean" },
      version: { type: "string" },
      "total-micros": { type: "string" },
      "job-id": { type: "string" },
      "charged-micros": { type: "string" },
    },
    allowPositionals: true,
  });
  const commands = new Map([
    ["status", []],
    ["hold", ["service-stopped"]],
    [
      "resolve",
      [
        "service-stopped",
        "provider-checked",
        "version",
        "job-id",
        "charged-micros",
      ],
    ],
    [
      "release",
      ["service-stopped", "provider-checked", "version", "total-micros"],
    ],
  ]);
  const [action] = positionals;
  const keys = commands.get(action);
  if (
    positionals.length !== 1 ||
    !keys ||
    Object.keys(values).length !== keys.length ||
    !keys.every((key) => !!values[key])
  )
    throw Error(
      "Choose status, hold, resolve or release with the required confirmations. See docs/self-hosting.md.",
    );
  const root = process.env.VC_DATA;
  if (
    !root ||
    !isAbsolute(root) ||
    !lstatSync(root).isDirectory() ||
    !lstatSync(join(root, "workspace.sqlite")).isFile()
  )
    throw Error(
      "Set VC_DATA to the absolute path of an existing restored workspace.",
    );
  const db = openWorkspace(root);
  try {
    if (action === "hold") return holdAfterRestore(db);
    if (action === "release")
      return releaseAfterRestore(
        db,
        whole(values.version),
        whole(values["total-micros"]),
      );
    if (action === "resolve") {
      if (!recoveryStatus(db).heldSince)
        throw Error("There is no recovery hold.");
      reconcile(
        {
          db,
          input: {
            version: whole(values.version),
            jobId: values["job-id"],
            verified: true,
            chargedMicros: whole(values["charged-micros"]),
          },
        },
        Date.now(),
      );
    }
    return recoveryStatus(db);
  } finally {
    db.close();
  }
}

try {
  console.log(JSON.stringify(run(), null, 2));
} catch (error) {
  console.error(
    error.code
      ? "Could not open the restored workspace or parse the command. Check VC_DATA and the arguments."
      : error.message,
  );
  process.exitCode = 1;
}
