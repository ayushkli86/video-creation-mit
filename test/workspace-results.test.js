import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { handle } from "../src/workspace/results.js";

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
    list(section) {
      const rows = [];
      for (const [key, record] of store) {
        if (key.startsWith(section + ":")) {
          rows.push({
            scope: key.slice(section.length + 1),
            version: record.version,
            value: structuredClone(record.value),
          });
        }
      }
      return rows;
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
    outputs: {
      tiktok: { title: "TikTok cut" },
      youtube: { title: "YouTube cut" },
      x: { title: "X cut" },
      instagram: { title: "Reel cut" },
    },
    ...overrides,
  };
}

function call(db, ep, action, input = {}, actor = owner, now = NOW) {
  return handle({ action, input, episode: ep, actor, db, now });
}

function observation(overrides = {}) {
  return {
    version: 0,
    channel: "youtube",
    status: "recorded",
    consultedAt: "2026-12-27",
    window: "First 7 days",
    publishedAt: "2026-12-20",
    link: "https://youtube.com/shorts/example",
    metrics: [
      { name: "Views", kind: "views", value: 0, unit: null },
      {
        name: "Average percentage viewed",
        kind: "retention",
        value: null,
        unit: "%",
      },
    ],
    ...overrides,
  };
}

test("read returns empty grouped results and does not write", async () => {
  const db = memoryDb();
  const ep = episode();
  const frozen = structuredClone(ep);
  const state = await call(db, ep, "read", { network: "youtube" }, reviewer);
  assert.equal(state.version, 0);
  assert.equal(state.groups.length, 4);
  assert.equal(
    state.groups.every((group) => group.latest == null),
    true,
  );
  assert.equal(state.effort, null);
  assert.equal(state.learning, null);
  assert.equal(state.bars, null);
  assert.equal(state.proposal, null);
  assert.equal(db.writes.length, 0);
  assert.deepEqual(ep, frozen);
});

test("records native metrics, keeps zero distinct from missing, and stores a safe link", async () => {
  const db = memoryDb();
  const ep = episode();
  const state = await call(db, ep, "record", observation(), editor);
  const latest = state.groups.find(
    (group) => group.channel === "youtube",
  ).latest;
  assert.equal(state.version, 1);
  assert.equal(latest.metrics[0].value, 0);
  assert.equal(latest.metrics[1].value, null);
  assert.equal(latest.link, "https://youtube.com/shorts/example");
  assert.equal(latest.window, "First 7 days");
  assert.equal(latest.consultedAt, "2026-12-27");
  assert.equal(
    db.writes.every((entry) => entry.section === "results"),
    true,
  );
});

test("missing, deleted and unavailable states keep history and explain the gap", async () => {
  const db = memoryDb();
  const ep = episode();
  let state = await call(
    db,
    ep,
    "record",
    observation({
      metrics: [{ name: "Views", kind: "views", value: 12, unit: null }],
    }),
  );
  state = await call(
    db,
    ep,
    "record",
    observation({
      version: state.version,
      status: "missing",
      metrics: [],
      reason: "YouTube Studio had no figures for this window.",
    }),
  );
  state = await call(
    db,
    ep,
    "record",
    observation({
      version: state.version,
      status: "deleted",
      metrics: [],
      link: null,
    }),
  );
  const youtube = state.groups.find((group) => group.channel === "youtube");
  assert.equal(youtube.latest.status, "deleted");
  assert.match(youtube.latest.reason, /deleted/i);
  assert.equal(youtube.history.length, 3);
  assert.equal(youtube.history[0].metrics[0].value, 12);
  state = await call(
    db,
    ep,
    "record",
    observation({
      version: state.version,
      channel: "tiktok",
      status: "unavailable",
      link: null,
      metrics: [],
    }),
  );
  const tiktok = state.groups.find(
    (group) => group.channel === "tiktok",
  ).latest;
  assert.equal(tiktok.status, "unavailable");
  assert.match(tiktok.reason, /could not be retrieved/i);
});

test("writes require the current version and reject stale updates", async () => {
  const db = memoryDb();
  const ep = episode();
  await assert.rejects(
    () => call(db, ep, "record", observation({ version: undefined })),
    /version|Invalid/i,
  );
  const first = await call(db, ep, "record", observation());
  await assert.rejects(
    () =>
      call(
        db,
        ep,
        "record",
        observation({
          version: 0,
          metrics: [{ name: "Views", kind: "views", value: 3, unit: null }],
        }),
      ),
    (error) => error.httpStatus === 409,
  );
  const second = await call(db, ep, "effort", {
    version: first.version,
    attentionMin: 0,
    waitMin: null,
    manualChanges: 2,
    reviews: 1,
    externalCost: null,
    currency: null,
  });
  assert.equal(second.version, first.version + 1);
  assert.equal(second.effort.attentionMin, 0);
  assert.equal(second.effort.waitMin, null);
  assert.equal(second.effort.externalCost, null);
});

test("rejects unsafe links, viral scores, derived YouTube metrics, paths and extra fields", async () => {
  const db = memoryDb();
  const ep = episode();
  await assert.rejects(
    () => call(db, ep, "publish", { version: 0 }),
    /Unknown results action/,
  );
  await assert.rejects(
    () => call(db, ep, "record", observation({ extra: true })),
    /Invalid/,
  );
  await assert.rejects(
    () =>
      call(
        db,
        ep,
        "record",
        observation({ link: "http://youtube.com/shorts/x" }),
      ),
    /https/,
  );
  await assert.rejects(
    () => call(db, ep, "record", observation({ link: "javascript:alert(1)" })),
    /https/,
  );
  await assert.rejects(
    () =>
      call(
        db,
        ep,
        "record",
        observation({ link: "https://youtube.com/shorts/x?access_token=abc" }),
      ),
    /keys or tokens/,
  );
  await assert.rejects(
    () =>
      call(
        db,
        ep,
        "record",
        observation({
          metrics: [
            { name: "Viral score", kind: "other", value: 99, unit: null },
          ],
        }),
      ),
    /viral score/,
  );
  await assert.rejects(
    () =>
      call(
        db,
        ep,
        "record",
        observation({
          metrics: [
            { name: "Engagement rate", kind: "other", value: 4.2, unit: "%" },
          ],
        }),
      ),
    /native YouTube/,
  );
  await assert.rejects(
    () =>
      call(db, ep, "note", {
        version: 0,
        suggestion: "/tmp/secret.txt",
        alternative: "",
      }),
    /file path/,
  );
});

test("compares same-network deliveries from db.list and never mixes networks", async () => {
  const db = memoryDb();
  const first = episode({ name: "Result first", end: 330 });
  const second = episode({ name: "Question first", end: 345 });
  const other = episode({ name: "TikTok only", end: 330 });
  await call(
    db,
    first,
    "record",
    observation({
      metrics: [{ name: "Views", kind: "views", value: 40, unit: null }],
    }),
  );
  await call(
    db,
    second,
    "record",
    observation({
      consultedAt: "2026-12-26",
      publishedAt: "2026-12-19",
      metrics: [{ name: "Views", kind: "views", value: 18, unit: null }],
    }),
  );
  await call(
    db,
    other,
    "record",
    observation({
      channel: "tiktok",
      link: "https://www.tiktok.com/@demo/video/1",
      metrics: [{ name: "Video views", kind: "views", value: 900, unit: null }],
    }),
  );
  const state = await call(db, first, "read", { network: "youtube" });
  assert.equal(state.comparable.length, 2);
  assert.equal(
    state.comparable.every((row) =>
      row.metrics.every((metric) => metric.name === "Views"),
    ),
    true,
  );
  assert.equal(
    state.comparable.some((row) => row.name === "TikTok only"),
    false,
  );
  assert.equal(state.comparable.filter((row) => row.comparable).length, 2);
  assert.equal(state.bars.metric, "Views");
  assert.equal(state.bars.points.length, 2);
  assert.match(state.proposal.suggestion, /Views/);
  assert.match(state.proposal.alternative, /differ/);
  const tiktok = await call(db, first, "read", { network: "tiktok" });
  assert.equal(tiktok.comparable.length, 1);
  assert.equal(tiktok.bars, null);
});

test("learning notes can be edited, accepted or dismissed without changing the episode", async () => {
  const db = memoryDb();
  const ep = episode();
  const frozen = structuredClone(ep);
  let state = await call(db, ep, "note", {
    version: 0,
    suggestion: "Open on the restored cut.",
    alternative: "The shorter duration may explain the difference.",
    network: "youtube",
  });
  assert.equal(state.learning.status, "draft");
  state = await call(db, ep, "note", {
    version: state.version,
    suggestion: "Open on the restored cut and keep the same length.",
    alternative: "The shorter duration may explain the difference.",
    network: "youtube",
  });
  assert.equal(
    state.learning.suggestion,
    "Open on the restored cut and keep the same length.",
  );
  state = await call(db, ep, "accept", { version: state.version });
  assert.equal(state.learning.status, "accepted");
  state = await call(db, ep, "dismiss", { version: state.version });
  assert.equal(state.learning.status, "dismissed");
  assert.deepEqual(ep, frozen);
  assert.equal(db.read("results", ep.id).value.learning.status, "dismissed");
});

test("reviewers can read but cannot write, and records stay isolated", async () => {
  const db = memoryDb();
  const first = episode();
  const second = episode({ name: "Other" });
  await assert.rejects(
    () => call(db, first, "record", observation(), reviewer),
    (error) => error.httpStatus === 403,
  );
  await call(db, first, "record", observation());
  const other = await call(
    db,
    second,
    "read",
    { network: "youtube" },
    reviewer,
  );
  assert.equal(other.version, 0);
  assert.equal(
    other.groups.find((group) => group.channel === "youtube").latest,
    null,
  );
  const writesBefore = db.writes.length;
  await call(db, first, "read", { network: "youtube" }, reviewer);
  assert.equal(db.writes.length, writesBefore);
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
  db.write("results", ep.id, 0, { name: "Demo" });
  await assert.rejects(() => call(db, ep, "read"), /Invalid results record/);
});
test("per-profile results keep their revision and compare only equal units and windows", async () => {
  const db = memoryDb(),
    first = episode({ revision: 2 }),
    second = episode();
  const a = randomUUID(),
    b = randomUUID(),
    c = randomUUID();
  db.write("accounts", "global", 0, {
    accounts: [
      { id: a, label: "Channel A", channel: "youtube" },
      { id: b, label: "Channel B", channel: "youtube" },
      { id: c, label: "Reels", channel: "instagram" },
    ],
  });
  const old = episode({
    id: first.id,
    revision: 0,
    starts: [0, 1, 2],
    end: 340,
  });
  await handle({
    db,
    episode: first,
    actor: owner,
    now: NOW,
    action: "record",
    input: observation({ accountId: a, sourceRevision: 0 }),
    readRevision: () => old,
  });
  await call(db, first, "record", observation({ version: 1, accountId: b }));
  const read = () =>
    call(db, first, "read", { network: "youtube", accountId: a });
  const result = (await read()).groups.find((g) => g.channel === "youtube");
  assert.equal(result.latest.accountLabel, "Channel A");
  assert.equal(result.latest.durationFrames, 340);
  assert.equal(result.latest.revision, 0);
  assert.equal(result.history.length, 1);
  await assert.rejects(
    call(db, first, "record", observation({ version: 2, accountId: c })),
    /profile/,
  );
  await assert.rejects(
    call(db, first, "record", observation({ version: 2, sourceRevision: 3 })),
    /revision/,
  );
  await call(db, second, "record", observation({ accountId: b }));
  assert.equal((await read()).comparable.length, 1);
  await call(
    db,
    second,
    "record",
    observation({ version: 1, accountId: a, window: "First 24 hours" }),
  );
  assert.equal((await read()).bars, null);
  await call(
    db,
    second,
    "record",
    observation({
      version: 2,
      accountId: a,
      metrics: [{ name: "Views", value: 5, kind: "views", unit: "%" }],
    }),
  );
  assert.equal((await read()).bars, null);
  await call(db, second, "record", observation({ version: 3, accountId: a }));
  assert.equal((await read()).bars.points.length, 2);
});
