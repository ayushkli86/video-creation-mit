import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

test("a misspelt scene prints a short usage hint and writes no export", (t) => {
  const data = mkdtempSync(join(tmpdir(), "vc-render-"));
  t.after(() => rmSync(data, { force: true, recursive: true }));
  const result = spawnSync(
    process.execPath,
    [fileURLToPath(new URL("../src/export.js", import.meta.url)), "fitnes"],
    { encoding: "utf8", env: { ...process.env, VC_DATA: data } },
  );
  assert.equal(result.status, 2);
  assert.match(result.stderr, /npm run render.*main.*fitness/);
  assert.doesNotMatch(result.stderr, /ZodError|file:\/\/|\n\s+at /);
  assert.deepEqual(readdirSync(data), []);
});
