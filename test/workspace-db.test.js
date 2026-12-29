import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import {
  chmodSync,
  copyFileSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Worker } from "node:worker_threads";
import { openWorkspace } from "../src/workspace/db.js";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "vc-workspace-"));
  const directory = join(root, "data");
  const file = join(directory, "workspace.sqlite");
  const stores = [];
  function open(path = directory) {
    const db = openWorkspace(path);
    stores.push(db);
    return db;
  }
  t.after(() => {
    for (const db of stores) db.close();
    rmSync(root, { recursive: true, force: true });
  });
  return { root, directory, file, open };
}

const missing = { version: 0, value: null };
const conflict = { httpStatus: 409 };
const moduleURL = new URL("../src/workspace/db.js", import.meta.url).href;

test("writes detached snapshots, checks versions and lists only current records", (t) => {
  const { open } = fixture(t);
  const db = open();
  const id = randomUUID();
  assert.deepEqual(db.read("brand", id), missing);
  assert.deepEqual(db.list("brand"), []);
  assert.throws(() => db.write("brand", id, 1, {}), conflict);
  const data = {
    styles: [{ text: "Toma 🎬\0", size: 2.5 }],
    flags: [true, false, null],
  };
  const original = structuredClone(data);
  const first = db.write("brand", id, 0, data);
  assert.deepEqual(first, { version: 1, value: original });
  data.styles[0].size = 10;
  assert.deepEqual(first.value, original);
  first.value.styles.length = 0;
  assert.deepEqual(db.read("brand", id), { version: 1, value: original });
  const global = db.write("brand", "global", 0, { name: "Team" });
  const current = db.write("brand", id.toUpperCase(), 1, { name: "Test" });
  db.write("brand-notes", id, 0, { notes: [] });
  assert.throws(() => db.write("brand", id, 1, {}), conflict);
  assert.throws(() => db.write("brand", id, 3, {}), conflict);
  assert.deepEqual(db.list("brand"), [
    { scope: id, ...current },
    { scope: "global", ...global },
  ]);
  assert.deepEqual(db.read("brand", id), current);
  assert.deepEqual(db.read("brand", id, 0), missing);
  assert.deepEqual(db.read("brand", id, 1), { version: 1, value: original });
  assert.deepEqual(db.read("brand", id, 3), missing);
  assert.equal(db.history().length, 4);
});

test("history is metadata only, in append order, with filters applied before limits", (t) => {
  const db = fixture(t).open();
  const id = randomUUID();
  assert.deepEqual(db.history(), []);
  db.transaction(() => {
    db.write("ideas", id, 0, { title: "First" });
    db.write("ideas", "global", 0, {});
    db.write("ideas", id, 1, { title: "Second" });
    db.write("notes", id, 0, {});
  });
  const rows = db.history();
  for (const { created } of rows)
    assert.equal(new Date(created).toISOString(), created);
  assert.deepEqual(
    rows.map(({ created, ...row }) => row),
    [
      { section: "notes", scope: id, version: 1 },
      { section: "ideas", scope: id, version: 2 },
      { section: "ideas", scope: "global", version: 1 },
      { section: "ideas", scope: id, version: 1 },
    ],
  );
  assert.deepEqual(db.history({ section: "ideas", limit: 1 }), [rows[1]]);
  assert.deepEqual(db.history({ scope: id }), [rows[0], rows[1], rows[3]]);
  assert.deepEqual(db.history({ section: "ideas", scope: id }), [
    rows[1],
    rows[3],
  ]);
  assert.deepEqual(db.history({ limit: 2 }), rows.slice(0, 2));
  assert.deepEqual(db.history({ section: "other" }), []);
  db.transaction(() => {
    for (let i = 0; i < 101; i++) db.write("settings", "global", i, {});
  });
  assert.equal(db.history().length, 100);
  assert.equal(db.history({ limit: 10_000 }).length, 105);
});

test("transactions isolate writes, return results and roll back failed batches and savepoints", (t) => {
  const { open } = fixture(t);
  const db = open();
  const reader = open();
  const id = randomUUID();
  assert.throws(
    () =>
      db.transaction(() => {
        db.write("notes", id, 0, { text: "Draft" });
        db.transaction(() => db.write("rights", id, 0, { cleared: true }));
        assert.deepEqual(reader.read("notes", id), missing);
        assert.deepEqual(reader.history(), []);
        db.write("notes", id, 0, {});
      }),
    conflict,
  );
  assert.deepEqual(db.history(), []);
  const saved = db.transaction(() => {
    const first = db.write("rights", id, 0, { cleared: false });
    assert.throws(
      () =>
        db.transaction(() => {
          db.write("rights", id, 1, { cleared: true });
          throw Error("Cancelled");
        }),
      /Cancelled/,
    );
    assert.deepEqual(db.read("rights", id), first);
    return db.transaction(() => db.write("notes", id, 0, { text: "Final" }));
  });
  assert.deepEqual(saved, { version: 1, value: { text: "Final" } });
  assert.deepEqual(reader.read("notes", id), saved);
  assert.equal(reader.history().length, 2);
  assert.throws(() => db.transaction(() => db.close()), /transaction/);
  assert.deepEqual(reader.history(), db.history());
});

test("rejects asynchronous callbacks and rolls back thenable results", async (t) => {
  const db = fixture(t).open();
  const save = () => db.write("brand", "global", 0, {});
  assert.throws(
    () =>
      db.transaction(async () => {
        await Promise.resolve();
        save();
      }),
    /synchronous/,
  );
  await Promise.resolve();
  for (const result of [
    Promise.resolve(1),
    Promise.reject(Error("Failed")),
    { then() {} },
  ]) {
    assert.throws(
      () =>
        db.transaction(() => {
          save();
          return result;
        }),
      /synchronous/,
    );
  }
  assert.deepEqual(db.history(), []);
  assert.equal(save().version, 1);
});

test("validates all addresses, revision numbers and history filters before querying", (t) => {
  const db = fixture(t).open();
  const id = randomUUID();
  db.write("brand", id, 0, {});
  for (const section of [
    "",
    "A",
    "bránd",
    "a1",
    "a_b",
    "-",
    "../x",
    "x\n",
    "a".repeat(65),
    ["a"],
    null,
  ]) {
    assert.throws(() => db.write(section, id, 0, {}));
    assert.throws(() => db.read(section, id));
    assert.throws(() => db.list(section));
    assert.throws(() => db.history({ section }));
  }
  for (const scope of [
    "",
    "GLOBAL",
    "episode",
    "' OR 1",
    id + "\0",
    id + "/..",
    [id],
    null,
  ]) {
    assert.throws(() => db.write("brand", scope, 0, {}));
    assert.throws(() => db.read("brand", scope));
    assert.throws(() => db.history({ scope }));
  }
  for (const v of [
    "1",
    null,
    -1,
    0.1,
    NaN,
    Infinity,
    Number.MAX_SAFE_INTEGER + 1,
  ]) {
    assert.throws(() => db.write("brand", id, v, {}));
    assert.throws(() => db.read("brand", id, v));
    assert.throws(() => db.history({ limit: v }));
  }
  assert.throws(() => db.write("brand", id, undefined, {}));
  for (const bad of [null, [], { limit: 0 }, { limit: 10_001 }, { extra: 1 }])
    assert.throws(() => db.history(bad));
  assert.equal(db.history().length, 1);
});

test("accepts only plain JSON records and never invokes accessors or serializers", (t) => {
  const db = fixture(t).open();
  let called = false;
  const hook = () => {
    called = true;
  };
  const cycle = {};
  cycle.self = cycle;
  const invalid = [
    null,
    2,
    "text",
    [],
    new Date(),
    new Map(),
    new Set(),
    new Uint8Array(1),
    new (class Example {})(),
    cycle,
    { toJSON: hook },
    Object.defineProperty({}, "field", { enumerable: true, get: hook }),
    Object.defineProperty({}, "silent", { value: 1 }),
    { [Symbol("field")]: 1 },
    { items: Array(2) },
    { items: Object.assign([1], { extra: 2 }) },
    JSON.parse('{"nested":{"__proto__":{}}}'),
    { accounts: [{ access_token: "fixture" }] },
    { apiKey: "fixture" },
    { token: "fixture" },
  ];
  for (const field of [
    undefined,
    Symbol(),
    1n,
    NaN,
    -Infinity,
    hook,
    new Date(),
  ])
    invalid.push({ list: [{ field }] });
  for (const value of invalid)
    assert.throws(() => db.write("ideas", "global", 0, value));
  assert.equal(called, false);
  assert.deepEqual(db.history(), []);
  assert.deepEqual(
    db.write("ideas", "global", 0, Object.create(null)).value,
    {},
  );
});

test("bounds depth, expanded nodes and serialized UTF-8 bytes including escapes", (t) => {
  const db = fixture(t).open();
  const save = (data) => db.write("speech", "global", 0, { data });
  const deep = Array.from({ length: 32 }).reduce((v) => [v], true);
  const repeated = Array(500).fill(null);
  for (const value of [
    deep,
    Array(200).fill(repeated),
    Array(2 ** 30),
    "🦊".repeat(1_250_000),
    "\0".repeat(850_000),
  ])
    assert.throws(() => save(value), { httpStatus: 413 });
  const text = "a".repeat(5_000_000 - Buffer.byteLength('{"data":""}'));
  assert.throws(() => save(text + "a"), { httpStatus: 413 });
  assert.equal(save(text).version, 1);
  assert.equal(db.read("speech", "global").value.data.length, text.length);
});

test("idle database is private and can be copied alone with its complete history", (t) => {
  const { root, directory, file, open } = fixture(t);
  const db = open();
  const id = randomUUID();
  const draft = db.write("copy", id, 0, { text: "One" });
  const current = db.write("copy", id, 1, { text: "Two" });
  assert.deepEqual(readdirSync(directory), ["workspace.sqlite"]);
  if (process.platform !== "win32") {
    assert.equal(statSync(directory).mode & 0o777, 0o700);
    assert.equal(statSync(file).mode & 0o777, 0o600);
  }
  const backup = join(root, "restored");
  mkdirSync(backup, { mode: 0o700 });
  const copy = join(backup, "workspace.sqlite");
  copyFileSync(file, copy);
  chmodSync(copy, 0o644);
  const restored = open(backup);
  if (process.platform !== "win32")
    assert.equal(statSync(copy).mode & 0o777, 0o600);
  assert.deepEqual(restored.history(), db.history());
  assert.deepEqual(restored.read("copy", id, 1), draft);
  assert.deepEqual(restored.read("copy", id), current);
  assert.equal(restored.write("copy", id, 2, draft.value).version, 3);
  db.close();
  assert.throws(() => db.read("copy", id));
  db.close();
  assert.deepEqual(open().read("copy", id), current);
});

test("rejects linked directories, database files and SQLite sidecars without changing their targets", (t) => {
  const { root, directory, file, open } = fixture(t);
  const outside = join(root, "other");
  mkdirSync(outside, { mode: 0o700 });
  symlinkSync(outside, directory, "dir");
  assert.throws(() => open(), /directory/);
  assert.deepEqual(readdirSync(outside), []);
  unlinkSync(directory);
  mkdirSync(directory, { mode: 0o700 });
  const target = join(outside, "unrelated");
  writeFileSync(target, "untouched");
  const mode = statSync(target).mode;
  for (const suffix of ["", "-journal", "-wal", "-shm"]) {
    for (const link of [linkSync, symlinkSync]) {
      link(target, file + suffix);
      assert.throws(() => open(), /private/);
      unlinkSync(file + suffix);
      assert.equal(statSync(target).mode, mode);
      assert.equal(readFileSync(target, "utf8"), "untouched");
    }
  }
  if (process.platform !== "win32") {
    chmodSync(directory, 0o777);
    assert.throws(() => open(), /private/);
  }
  assert.deepEqual(readdirSync(directory), []);
});

test("reopening after a writer exits mid-transaction recovers only committed work", (t) => {
  const { directory, open } = fixture(t);
  const script = `
    import { openWorkspace } from ${JSON.stringify(moduleURL)};
    const db = openWorkspace(process.env.VC_DATA);
    db.write("notes", "global", 0, { text: "Committed" });
    db.transaction(() => {
      db.write("notes", "global", 1, { text: "x".repeat(4_000_000) });
      db.write("ideas", "global", 0, {});
      process.exit(0);
    });
  `;
  const child = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", script],
    {
      env: { VC_DATA: directory },
      encoding: "utf8",
      timeout: 10_000,
    },
  );
  assert.equal(child.status, 0, child.stderr);
  const db = open();
  assert.deepEqual(db.read("notes", "global"), {
    version: 1,
    value: { text: "Committed" },
  });
  assert.deepEqual(db.read("ideas", "global"), missing);
  assert.equal(db.history().length, 1);
  assert.equal(db.write("notes", "global", 1, {}).version, 2);
});

test(
  "competing connections produce one CAS winner and serialize read-modify-write transactions",
  { timeout: 15_000 },
  async (t) => {
    const { directory, open } = fixture(t);
    const code = `
      import { parentPort, workerData } from "node:worker_threads";
      const { openWorkspace } = await import(workerData.url);
      const db = openWorkspace(workerData.directory);
      const { version } = db.read("brand", "global");
      parentPort.postMessage("ready");
      parentPort.once("message", () => {
        let status;
        try {
          status = db.write("brand", "global", version, { writer: workerData.writer }).version;
        } catch (error) {
          if (error.httpStatus !== 409) throw error;
          status = error.httpStatus;
        }
        for (let i = 0; i < 5; i++) db.transaction(() => {
          const current = db.read("costs", "global");
          db.write("costs", "global", current.version, { total: (current.value?.total ?? 0) + 1 });
        });
        db.close();
        parentPort.postMessage(status);
      });
    `;
    const workers = [0, 1].map(
      (writer) =>
        new Worker(
          new URL("data:text/javascript," + encodeURIComponent(code)),
          {
            workerData: { directory, writer, url: moduleURL },
            env: { VC_DATA: directory },
          },
        ),
    );
    try {
      await Promise.all(
        workers.map(async (w) => {
          assert.deepEqual(await once(w, "message"), ["ready"]);
        }),
      );
      const db = open();
      const results = await Promise.all(
        workers.map(async (w) => {
          w.postMessage("write");
          const [status] = await once(w, "message");
          return status;
        }),
      );
      assert.deepEqual(results.toSorted(), [1, 409]);
      assert.deepEqual(db.read("brand", "global").value, {
        writer: results.indexOf(1),
      });
      assert.deepEqual(db.read("costs", "global"), {
        version: 10,
        value: { total: 10 },
      });
      db.close();
      const reopened = open();
      assert.equal(reopened.history().length, 11);
      for (let i = 1; i <= 10; i++)
        assert.deepEqual(reopened.read("costs", "global", i), {
          version: i,
          value: { total: i },
        });
    } finally {
      await Promise.all(workers.map((w) => w.terminate()));
    }
  },
);
