import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  rmSync,
  readdirSync,
  writeFileSync,
  truncateSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { studio } from "../scripts/test-server.js";
import { quotaBytes } from "../src/workspace/capacity.js";

test("a configured storage limit accepts only positive, finite GiB values", () => {
  for (const value of ["0", "-1", "NaN", "1e9", "2GiB", "9007199254740991"])
    assert.throws(() => quotaBytes(value), /VC_STORAGE_QUOTA_GIB/);
  assert.equal(quotaBytes(""), null);
  assert.equal(quotaBytes("0.5"), 512 * 1024 ** 2);
});

test(
  "quota failure rolls back only staged media and allows editing and recovery",
  { timeout: 60000 },
  async (t) => {
    const root = mkdtempSync(join(tmpdir(), "vc-quota-"));
    const app = await studio(root, { VC_STORAGE_QUOTA_GIB: "0.05" });
    t.after(async () => {
      await app.stop();
      rmSync(root, { recursive: true, force: true });
    });
    const call = async (path, body, expected = 200) => {
      const response = await fetch(
        app.url + "/api/episodes" + path,
        body && {
          method: "POST",
          headers: { "x-studio": "1" },
          body: JSON.stringify(body),
        },
      );
      const data = await response.json();
      assert.equal(response.status, expected, data.error);
      return data;
    };
    const existing = await call("/sample?clip=signal", {});
    const { storage } = await call("?details=1");
    assert.ok(storage.used > 0 && !storage.full);
    const placeholder = join(root, "quota-fixture");
    writeFileSync(placeholder, "");
    truncateSync(placeholder, storage.limit - storage.used - 200000);
    assert.ok((await call("?details=1")).storage.warning);
    const warning = await call("/sample?clip=loop", {}, 507);
    assert.match(warning.error, /storage limit/);
    assert.deepEqual(readdirSync(join(root, "episodes")), [existing.id]);
    truncateSync(placeholder, storage.limit);
    assert.ok((await call("?details=1")).storage.full);
    const updated = await call("/" + existing.id + "/edit", {
      revision: existing.revision,
      operations: [{ type: "rename", name: "Keep editing" }],
    });
    await call(
      "/" + existing.id + "/exports",
      { revision: updated.revision, channels: ["x"] },
      507,
    );
    assert.equal((await call("/" + existing.id)).name, "Keep editing");
    rmSync(placeholder);
    assert.equal((await call("?details=1")).storage.warning, false);
    assert.notEqual((await call("/sample?clip=signal", {})).id, existing.id);
    assert.deepEqual(await call("/" + existing.id), updated);
  },
);
