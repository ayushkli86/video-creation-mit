import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handle } from "../src/workspace/rights.js";
import { openWorkspace } from "../src/workspace/db.js";

const NOW = "2026-12-27T13:52:00.000Z";
const owner = { id: "owner-1", role: "owner" };
const editor = { id: "editor-1", role: "editor" };
const reviewer = { id: "reviewer-1", role: "reviewer" };

function memoryDb() {
  const store = new Map();
  const writes = [];
  return {
    writes,
    read(section, scope) {
      return store.get(section + ":" + scope) ?? { version: 0, value: null };
    },
    write(section, scope, expectedVersion, value) {
      const current = this.read(section, scope);
      if (current.version !== expectedVersion) {
        throw Object.assign(Error("conflict"), { httpStatus: 409 });
      }
      const next = {
        version: current.version + 1,
        value: structuredClone(value),
      };
      store.set(section + ":" + scope, next);
      writes.push({ section, scope, expectedVersion, value: next.value });
      return next;
    },
  };
}

function episode(overrides = {}) {
  return {
    id: randomUUID(),
    revision: 0,
    name: "Demo",
    source: {
      name: "sample.mp4",
      width: 1280,
      height: 720,
      frames: 360,
      hasAudio: true,
      peaks: [0, 0.8],
    },
    starts: [0, 30, 60],
    opening: 0,
    end: 360,
    cues: [],
    outputs: {},
    ...overrides,
  };
}

function call(db, ep, action, input = {}, actor = owner, now = NOW) {
  return handle({ action, input, episode: ep, actor, db, now });
}

async function add(db, ep, fields, actor = editor) {
  const current = await call(db, ep, "read");
  return call(
    db,
    ep,
    "add",
    {
      version: current.version,
      label: "Asset",
      kind: "music",
      provenance: "Studio session",
      permission: "licensed",
      scope: ["instagram"],
      reference: "License L-1",
      ...fields,
    },
    actor,
  );
}

async function verifyAll(db, ep) {
  let state = await call(db, ep, "read");
  for (const item of state.items.filter(
    (entry) => entry.status !== "retired",
  )) {
    state = await call(
      db,
      ep,
      "review",
      { version: state.version, id: item.id, decision: "verified" },
      reviewer,
    );
  }
  return state;
}

test("read returns an empty uncleared register and does not write", async () => {
  const db = memoryDb();
  const ep = episode();
  const state = await call(db, ep, "read", {}, reviewer);
  assert.equal(state.version, 0);
  assert.deepEqual(state.items, []);
  assert.equal(state.cleared, false);
  assert.equal(state.ready, false);
  assert.ok(state.blockers.includes("Add the source recording."));
  assert.equal(db.writes.length, 0);
  assert.equal(db.read("rights", ep.id).value, null);
});

test("add stores unknown permission by default and never infers ownership", async () => {
  const db = memoryDb();
  const ep = episode();
  const state = await call(
    db,
    ep,
    "add",
    {
      version: 0,
      label: "sample.mp4",
      kind: "source",
    },
    editor,
  );
  assert.equal(state.version, 1);
  assert.equal(state.items.length, 1);
  assert.equal(state.items[0].permission, "unknown");
  assert.equal(state.items[0].status, "unknown");
  assert.deepEqual(state.items[0].scope, []);
  assert.equal(state.cleared, false);
  assert.equal(db.read("rights", ep.id).value.cleared, false);
});

test("writes require the current version and reject stale updates", async () => {
  const db = memoryDb();
  const ep = episode();
  await assert.rejects(
    () => call(db, ep, "add", { label: "A", kind: "source" }, editor),
    /version|Invalid/i,
  );
  const first = await add(db, ep, { label: "sample.mp4", kind: "source" });
  await assert.rejects(
    () =>
      call(db, ep, "add", { version: 0, label: "Bed", kind: "music" }, editor),
    (error) => error.httpStatus === 409,
  );
  const second = await add(db, ep, {
    version: first.version,
    label: "Bed",
    kind: "music",
  });
  assert.equal(second.version, first.version + 1);
});

test("unknown actions, extra fields, paths and tokens are rejected", async () => {
  const db = memoryDb();
  const ep = episode();
  await assert.rejects(
    () => call(db, ep, "publish", { version: 0 }),
    /Unknown rights action/,
  );
  await assert.rejects(
    () =>
      call(
        db,
        ep,
        "add",
        { version: 0, label: "A", kind: "source", path: "/tmp/a.mp4" },
        editor,
      ),
    /Invalid/,
  );
  await assert.rejects(
    () =>
      call(
        db,
        ep,
        "add",
        {
          version: 0,
          label: "A",
          kind: "source",
          reference: "/Users/me/license.pdf",
        },
        editor,
      ),
    /file path/,
  );
  await assert.rejects(
    () =>
      call(
        db,
        ep,
        "add",
        {
          version: 0,
          label: "A",
          kind: "source",
          provenance: "api_key=sk-abcdefghijk",
        },
        editor,
      ),
    /keys or tokens/,
  );
  await assert.rejects(
    () => call(db, ep, "read", { version: 0 }),
    /Read takes no input/,
  );
});

test("review cannot verify unknown permission and clearance needs source plus every declared asset", async () => {
  const db = memoryDb();
  const ep = episode();
  let state = await add(db, ep, {
    label: "Bed",
    kind: "music",
    permission: "licensed",
  });
  await assert.rejects(
    () =>
      call(
        db,
        ep,
        "clear",
        { version: state.version, confirm: true },
        reviewer,
      ),
    /source recording/,
  );
  state = await add(db, ep, {
    label: "sample.mp4",
    kind: "source",
    permission: "unknown",
    provenance: "Camera original",
    reference: "Local recording",
    scope: ["tiktok", "youtube", "x", "instagram"],
  });
  const source = state.items.find((item) => item.kind === "source");
  await assert.rejects(
    () =>
      call(
        db,
        ep,
        "review",
        { version: state.version, id: source.id, decision: "verified" },
        reviewer,
      ),
    /Unknown permission/,
  );
  state = await call(
    db,
    ep,
    "update",
    { version: state.version, id: source.id, permission: "owned" },
    editor,
  );
  state = await verifyAll(db, ep);
  assert.equal(state.ready, true);
  assert.equal(state.cleared, false);
  await assert.rejects(
    () => call(db, ep, "clear", { version: state.version }, reviewer),
    /Confirm clearance/,
  );
  state = await call(
    db,
    ep,
    "clear",
    { version: state.version, confirm: true },
    reviewer,
  );
  assert.equal(state.cleared, true);
  assert.equal(state.clearedBy, reviewer.id);
  assert.equal(db.read("rights", ep.id).value.cleared, true);
  assert.deepEqual(Object.keys(db.read("rights", ep.id).value).sort(), [
    "cleared",
    "clearedAt",
    "clearedBy",
    "items",
  ]);
  assert.ok(
    db
      .read("rights", ep.id)
      .value.items.every(
        (item) => item.id && item.label && item.kind && item.status,
      ),
  );
});

test("changes revoke clearance and a later review does not restore it", async () => {
  const db = memoryDb();
  const ep = episode();
  await add(db, ep, {
    label: "sample.mp4",
    kind: "source",
    permission: "owned",
    provenance: "Camera original",
    reference: "Local recording",
    scope: ["tiktok", "youtube", "x", "instagram"],
  });
  let state = await verifyAll(db, ep);
  state = await call(
    db,
    ep,
    "clear",
    { version: state.version, confirm: true },
    owner,
  );
  assert.equal(state.cleared, true);
  const source = state.items[0];
  state = await call(
    db,
    ep,
    "update",
    {
      version: state.version,
      id: source.id,
      reference: "Local recording, card 2",
    },
    editor,
  );
  assert.equal(state.cleared, false);
  assert.equal(state.items[0].status, "pending");
  assert.equal(db.read("rights", ep.id).value.cleared, false);
  state = await verifyAll(db, ep);
  assert.equal(state.cleared, false);
  state = await add(db, ep, { label: "Bed", kind: "music" });
  assert.equal(state.cleared, false);
  state = await verifyAll(db, ep);
  state = await call(
    db,
    ep,
    "clear",
    { version: state.version, confirm: true },
    reviewer,
  );
  const music = state.items.find((item) => item.kind === "music");
  state = await call(
    db,
    ep,
    "retire",
    { version: state.version, id: music.id },
    editor,
  );
  assert.equal(state.cleared, false);
  assert.equal(
    state.items.find((item) => item.id === music.id).status,
    "retired",
  );
});

test("retired items stay out of clearance and a denied asset blocks it", async () => {
  const db = memoryDb();
  const ep = episode();
  let state = await add(db, ep, {
    label: "sample.mp4",
    kind: "source",
    permission: "owned",
    provenance: "Camera original",
    reference: "Local recording",
    scope: ["instagram"],
  });
  state = await add(db, ep, { label: "Scratch", kind: "image" });
  const scratch = state.items.find((item) => item.kind === "image");
  state = await call(
    db,
    ep,
    "retire",
    { version: state.version, id: scratch.id },
    editor,
  );
  state = await verifyAll(db, ep);
  state = await call(
    db,
    ep,
    "clear",
    { version: state.version, confirm: true },
    reviewer,
  );
  assert.equal(state.cleared, true);
  state = await add(db, ep, {
    label: "Guest voice",
    kind: "voice",
    permission: "denied",
    provenance: "Interview",
    reference: "No release",
    scope: ["instagram"],
  });
  const voice = state.items.find((item) => item.kind === "voice");
  await call(
    db,
    ep,
    "review",
    { version: state.version, id: voice.id, decision: "denied" },
    reviewer,
  );
  state = await call(db, ep, "read");
  assert.equal(state.ready, false);
  await assert.rejects(
    () =>
      call(
        db,
        ep,
        "clear",
        { version: state.version, confirm: true },
        reviewer,
      ),
    /denied/,
  );
});

test("platform library music cannot claim more than one destination", async () => {
  const db = memoryDb();
  const ep = episode();
  await assert.rejects(
    () =>
      add(db, ep, {
        label: "App bed",
        kind: "music",
        permission: "platform",
        scope: ["tiktok", "instagram"],
      }),
    /one destination/,
  );
  const state = await add(db, ep, {
    label: "App bed",
    kind: "music",
    permission: "platform",
    scope: ["tiktok"],
  });
  assert.deepEqual(state.items[0].scope, ["tiktok"]);
});

test("roles, isolation and read-only review rules hold", async () => {
  const db = memoryDb();
  const first = episode();
  const second = episode();
  await assert.rejects(
    () =>
      call(
        db,
        first,
        "add",
        { version: 0, label: "A", kind: "source" },
        reviewer,
      ),
    (error) => error.httpStatus === 403,
  );
  const added = await add(db, first, {
    label: "sample.mp4",
    kind: "source",
    permission: "owned",
    provenance: "Camera original",
    reference: "Local recording",
    scope: ["x"],
  });
  await assert.rejects(
    () =>
      call(
        db,
        first,
        "review",
        { version: added.version, id: added.items[0].id, decision: "verified" },
        editor,
      ),
    (error) => error.httpStatus === 403,
  );
  await assert.rejects(
    () =>
      call(
        db,
        first,
        "clear",
        { version: added.version, confirm: true },
        editor,
      ),
    (error) => error.httpStatus === 403,
  );
  const other = await call(db, second, "read");
  assert.equal(other.version, 0);
  assert.deepEqual(other.items, []);
  const writesBefore = db.writes.length;
  await call(db, first, "read", {}, reviewer);
  assert.equal(db.writes.length, writesBefore);
  assert.equal(
    db.writes.every((entry) => entry.section === "rights"),
    true,
  );
});

test("complete records stay pending until a person reviews them", async () => {
  const db = memoryDb();
  const ep = episode();
  const state = await add(db, ep, {
    label: "sample.mp4",
    kind: "source",
    permission: "owned",
    provenance: "Camera original",
    reference: "Local recording",
    scope: ["instagram"],
  });
  assert.equal(state.items[0].status, "pending");
  assert.equal(state.items[0].verifiedAt, null);
  assert.equal(state.cleared, false);
  assert.equal(state.ready, false);
});

test("a second active source is rejected and silent sources do not invent audio items", async () => {
  const db = memoryDb();
  const ep = episode({
    source: {
      name: "silent.mp4",
      width: 1280,
      height: 720,
      frames: 90,
      hasAudio: false,
      peaks: [],
    },
  });
  let state = await add(db, ep, {
    label: "silent.mp4",
    kind: "source",
    permission: "owned",
    provenance: "Screen capture",
    reference: "Local recording",
    scope: ["youtube"],
  });
  await assert.rejects(
    () => add(db, ep, { label: "other.mp4", kind: "source" }),
    /already has a source/,
  );
  state = await verifyAll(db, ep);
  assert.equal(state.items.length, 1);
  assert.equal(state.ready, true);
});

test("invalid actor, timestamp and stored records fail closed", async () => {
  const db = memoryDb();
  const ep = episode();
  await assert.rejects(
    () =>
      handle({
        action: "read",
        input: {},
        episode: ep,
        actor: { id: "x", role: "admin" },
        db,
        now: NOW,
      }),
    /Invalid actor/,
  );
  await assert.rejects(
    () =>
      handle({
        action: "read",
        input: {},
        episode: ep,
        actor: owner,
        db,
        now: "yesterday",
      }),
    /UTC timestamp/,
  );
  db.write("rights", ep.id, 0, { items: [], cleared: true });
  await assert.rejects(() => call(db, ep, "read"), /Invalid rights register/);
});

test("persists versioned rights in the workspace store and isolates episodes", async () => {
  const dir = mkdtempSync(join(tmpdir(), "vc-rights-"));
  const db = openWorkspace(dir);
  try {
    const first = episode();
    const second = episode();
    let state = await call(
      db,
      first,
      "add",
      {
        version: 0,
        label: "sample.mp4",
        kind: "source",
        provenance: "Camera original",
        permission: "owned",
        scope: ["tiktok", "youtube", "x", "instagram"],
        reference: "Local recording",
      },
      editor,
    );
    assert.equal(state.version, 1);
    assert.equal(db.read("rights", first.id).value.cleared, false);
    state = await call(
      db,
      first,
      "review",
      { version: 1, id: state.items[0].id, decision: "verified" },
      reviewer,
    );
    state = await call(
      db,
      first,
      "clear",
      { version: state.version, confirm: true },
      owner,
    );
    assert.equal(state.cleared, true);
    assert.equal(db.read("rights", first.id).version, state.version);
    assert.equal(db.read("rights", first.id).value.cleared, true);
    await assert.rejects(
      () =>
        call(
          db,
          first,
          "retire",
          { version: 1, id: state.items[0].id },
          editor,
        ),
      (error) => error.httpStatus === 409,
    );
    const other = await call(db, second, "read");
    assert.equal(other.version, 0);
    assert.equal(other.cleared, false);
    assert.equal(db.read("rights", second.id).value, null);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
