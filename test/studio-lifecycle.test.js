import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";

test("an interrupted smoke runner releases its temporary Studio port", async (t) => {
  const data = mkdtempSync(join(tmpdir(), "vc-fixture-"));
  t.after(() => rmSync(data, { force: true, recursive: true }));
  const launcher = new URL("../scripts/test-server.js", import.meta.url);
  const program = `
    const { studio } = await import(process.argv[1]);
    const { url } = await studio(process.argv[2]);
    const response = await fetch(url + "/healthz");
    if (!response.ok) process.exit(1);
    process.stdout.write(url, () => process.exit(0));
  `;
  const url = execFileSync(
    process.execPath,
    ["--input-type=module", "-e", program, launcher.href, data],
    {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "inherit"],
      timeout: 25000,
    },
  );
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
  for (let attempt = 0; attempt < 50; attempt++) {
    try {
      await fetch(url + "/healthz", { signal: AbortSignal.timeout(1000) });
    } catch (error) {
      if (
        error.cause?.code === "ECONNREFUSED" ||
        error.cause?.code === "ECONNRESET"
      )
        return;
      throw error;
    }
    await delay(50);
  }
  assert.fail("Studio was left running after its runner exited.");
});
