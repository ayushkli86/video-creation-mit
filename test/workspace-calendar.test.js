import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { handle } from "../src/workspace/calendar.js";

const NOW = "2026-01-15T12:00:00.000Z";
const owner = { id: "owner-1", role: "owner" };
const editor = { id: "editor-1", role: "editor" };
const reviewer = { id: "reviewer-1", role: "reviewer" };
const accountsFile = join(
  dirname(fileURLToPath(import.meta.url)),
  "../src/workspace/accounts.js",
);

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

function outputs(approved = {}) {
  const blank = {
    title: "Demo",
    post: "",
    titleFrames: 90,
    x: 0.5,
    y: 0.24,
    fit: "cover",
    focusX: 0.5,
    focusY: 0.5,
    captions: true,
    approved: false,
  };
  return Object.fromEntries(
    ["tiktok", "youtube", "x", "instagram"].map((channel) => [
      channel,
      { ...blank, approved: approved[channel] === true },
    ]),
  );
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
    outputs: outputs(),
    ...overrides,
  };
}

function account(channel, extras = {}) {
  return {
    id: extras.id || randomUUID(),
    channel,
    label: extras.label || channel + " desk",
    route: extras.route || "manual",
    active: extras.active !== false,
    ...extras,
  };
}

function seed(db, ep, { accounts = [], cleared = false } = {}) {
  if (accounts.length) db.write("accounts", "global", 0, { accounts });
  db.write("rights", ep.id, 0, {
    items: [
      {
        kind: "source",
        permission: "owned",
        status: "verified",
        scope: ["instagram", "youtube", "x", "tiktok"],
      },
    ],
    cleared,
  });
}

function call(db, ep, action, input = {}, actor = owner, now = NOW) {
  return handle({ action, input, episode: ep, actor, db, now });
}

function settings(privacy = "private") {
  return {
    privacy,
    comments: false,
    duet: false,
    stitch: false,
    madeForKids: false,
    disclosure: false,
    nativeFinish: false,
  };
}

async function create(db, ep, fields, actor = editor) {
  const current = await call(db, ep, "read");
  return call(
    db,
    ep,
    "create",
    {
      version: current.version,
      revision: ep.revision,
      kind: "draft",
      channel: "instagram",
      local: "2026-03-20T10:00",
      timeZone: "Europe/Madrid",
      ...fields,
    },
    actor,
  );
}

test("read returns an empty local calendar and does not write", async () => {
  const db = memoryDb();
  const ep = episode();
  const state = await call(db, ep, "read", {}, reviewer);
  assert.equal(state.version, 0);
  assert.deepEqual(state.entries, []);
  assert.equal(state.revision, 0);
  assert.equal(state.rights.cleared, false);
  assert.equal(db.writes.length, 0);
  assert.equal(db.read("calendar", ep.id).value, null);
});

test("planning drafts can precede approval and never count as delivered", async () => {
  const db = memoryDb();
  const ep = episode();
  seed(db, ep);
  const state = await create(db, ep, { note: "Hold for Friday" });
  const entry = state.entries[0];
  assert.equal(entry.kind, "draft");
  assert.equal(entry.status, "draft");
  assert.equal(entry.delivered, false);
  assert.equal(entry.confirmed, false);
  assert.equal(entry.revision, 0);
  assert.equal(entry.channel, "instagram");
  assert.equal(state.approvals.instagram, false);
  await assert.rejects(
    () =>
      call(db, ep, "complete", {
        version: state.version,
        revision: 0,
        id: entry.id,
        confirm: true,
      }),
    /draft|delivered/i,
  );
  const stored = db.read("calendar", ep.id).value.entries[0];
  assert.equal(stored.delivered, false);
  assert.equal(stored.status, "draft");
});

test("manual reminders persist revision, account, confirmation, wall time, zone and UTC offset", async () => {
  const db = memoryDb();
  const ep = episode();
  const ig = account("instagram");
  seed(db, ep, { accounts: [ig] });
  const state = await create(db, ep, {
    kind: "reminder",
    accountId: ig.id,
    confirm: true,
    local: "2026-03-20T18:30",
    timeZone: "Europe/Madrid",
  });
  const entry = state.entries[0];
  assert.equal(entry.kind, "reminder");
  assert.equal(entry.accountId, ig.id);
  assert.equal(entry.revision, 0);
  assert.equal(entry.confirmed, true);
  assert.equal(entry.confirmedBy, editor.id);
  assert.equal(entry.confirmedAt, NOW);
  assert.equal(entry.local, "2026-03-20T18:30");
  assert.equal(entry.localDate, "2026-03-20");
  assert.equal(entry.localTime, "18:30");
  assert.equal(entry.timeZone, "Europe/Madrid");
  assert.equal(entry.offsetMinutes, 60);
  assert.equal(entry.utcOffset, "+01:00");
  assert.equal(entry.scheduledAt, "2026-03-20T17:30:00.000Z");
  assert.equal(entry.delivered, false);
  assert.equal(entry.dryRun, false);
});

test("past, nonexistent and ambiguous local times are blocked", async () => {
  const db = memoryDb();
  const ep = episode();
  seed(db, ep);
  await assert.rejects(
    () => create(db, ep, { local: "2026-01-15T12:00", timeZone: "UTC" }),
    /future/i,
  );
  await assert.rejects(
    () =>
      create(db, ep, { local: "2026-03-29T02:30", timeZone: "Europe/Madrid" }),
    /does not exist/i,
  );
  await assert.rejects(
    () =>
      create(db, ep, { local: "2026-10-25T02:30", timeZone: "Europe/Madrid" }),
    /ambiguous/i,
  );
  const missing = await call(db, ep, "resolve", {
    local: "2026-03-29T02:30",
    timeZone: "Europe/Madrid",
  });
  assert.equal(missing.ok, false);
  assert.equal(missing.reason, "nonexistent");
  const overlap = await call(db, ep, "resolve", {
    local: "2026-10-25T02:30",
    timeZone: "Europe/Madrid",
  });
  assert.equal(overlap.ok, false);
  assert.equal(overlap.reason, "ambiguous");
  assert.equal(overlap.choices.length, 2);
  assert.deepEqual(overlap.choices.map((choice) => choice.utcOffset).sort(), [
    "+01:00",
    "+02:00",
  ]);
});

test("an ambiguous hour is stored only with an explicit UTC offset", async () => {
  const db = memoryDb();
  const ep = episode();
  seed(db, ep);
  const first = await create(db, ep, {
    local: "2026-10-25T02:30",
    timeZone: "Europe/Madrid",
    offsetMinutes: 120,
  });
  assert.equal(first.entries[0].scheduledAt, "2026-10-25T00:30:00.000Z");
  assert.equal(first.entries[0].utcOffset, "+02:00");
  const second = await create(db, ep, {
    local: "2026-10-25T02:30",
    timeZone: "Europe/Madrid",
    offsetMinutes: 60,
    channel: "tiktok",
  });
  const later = second.entries.find((entry) => entry.channel === "tiktok");
  assert.equal(later.scheduledAt, "2026-10-25T01:30:00.000Z");
  assert.equal(later.offsetMinutes, 60);
  await assert.rejects(
    () =>
      create(db, ep, {
        local: "2026-10-25T02:30",
        timeZone: "Europe/Madrid",
        offsetMinutes: 0,
        channel: "youtube",
      }),
    /offset/i,
  );
});

test("writes require the current calendar version and episode revision", async () => {
  const db = memoryDb();
  const ep = episode();
  seed(db, ep);
  await assert.rejects(
    () =>
      call(db, ep, "create", {
        revision: 0,
        kind: "draft",
        channel: "instagram",
        local: "2026-03-20T10:00",
        timeZone: "UTC",
      }),
    /version|Invalid/i,
  );
  const first = await create(db, ep, {});
  await assert.rejects(
    () =>
      call(db, ep, "create", {
        version: 0,
        revision: 0,
        kind: "draft",
        channel: "tiktok",
        local: "2026-03-21T10:00",
        timeZone: "UTC",
      }),
    (error) => error.httpStatus === 409,
  );
  const nextEpisode = { ...ep, revision: 1 };
  await assert.rejects(
    () =>
      call(db, nextEpisode, "create", {
        version: first.version,
        revision: 0,
        kind: "draft",
        channel: "tiktok",
        local: "2026-03-21T10:00",
        timeZone: "UTC",
      }),
    (error) => error.httpStatus === 409,
  );
});

test("duplicate destination times are blocked and cancelled ids can be reused", async () => {
  const db = memoryDb();
  const ep = episode();
  const ig = account("instagram");
  seed(db, ep, { accounts: [ig] });
  const first = await create(db, ep, {
    kind: "reminder",
    accountId: ig.id,
    confirm: true,
  });
  const id = first.entries[0].id;
  await assert.rejects(
    () =>
      create(db, ep, {
        kind: "reminder",
        accountId: ig.id,
        confirm: true,
      }),
    /already has an entry/i,
  );
  const cancelled = await call(db, ep, "cancel", {
    version: first.version,
    id,
  });
  assert.equal(cancelled.entries[0].status, "cancelled");
  const reused = await create(db, ep, {
    kind: "reminder",
    accountId: ig.id,
    confirm: true,
    id,
    local: "2026-03-21T11:00",
  });
  assert.equal(reused.entries.length, 1);
  assert.equal(reused.entries[0].id, id);
  assert.equal(reused.entries[0].status, "reminder");
  assert.equal(reused.entries[0].local, "2026-03-21T11:00");
});

test("moving an entry stores the previous time and requires confirmation", async () => {
  const db = memoryDb();
  const ep = episode();
  seed(db, ep);
  const created = await create(db, ep, {
    local: "2026-03-20T10:00",
    timeZone: "UTC",
  });
  const entry = created.entries[0];
  await assert.rejects(
    () =>
      call(db, ep, "move", {
        version: created.version,
        revision: 0,
        id: entry.id,
        local: "2026-03-21T12:00",
        timeZone: "UTC",
      }),
    /Confirm|Invalid/i,
  );
  const moved = await call(db, ep, "move", {
    version: created.version,
    revision: 0,
    id: entry.id,
    local: "2026-03-21T12:00",
    timeZone: "UTC",
    confirm: true,
  });
  assert.equal(moved.entries[0].local, "2026-03-21T12:00");
  assert.equal(moved.entries[0].scheduledAt, "2026-03-21T12:00:00.000Z");
  assert.equal(moved.entries[0].previous.local, "2026-03-20T10:00");
  assert.equal(
    moved.entries[0].previous.scheduledAt,
    "2026-03-20T10:00:00.000Z",
  );
  assert.equal(moved.entries[0].delivered, false);
});

test("stale and overdue open entries stay in review and are not delivered", async () => {
  const db = memoryDb();
  const ep = episode();
  seed(db, ep);
  const created = await create(db, ep, {
    local: "2026-03-20T10:00",
    timeZone: "UTC",
  });
  // A new revision alone is not a new version of this destination.
  const renamed = { ...ep, revision: 1, name: "Renamed" };
  assert.equal((await call(db, renamed, "read")).entries[0].stale, false);
  const later = { ...ep, revision: 2, outputs: outputs() };
  later.outputs.instagram.title = "A different opening";
  const stale = await call(db, later, "read");
  assert.equal(stale.entries[0].stale, true);
  assert.equal(stale.entries[0].review, true);
  assert.equal(stale.entries[0].displayStatus, "review");
  assert.equal(stale.entries[0].delivered, false);
  assert.equal(db.read("calendar", ep.id).value.entries[0].status, "draft");

  const overdue = await call(
    db,
    ep,
    "read",
    {},
    owner,
    "2026-03-21T00:00:00.000Z",
  );
  assert.equal(overdue.entries[0].overdue, true);
  assert.equal(overdue.entries[0].displayStatus, "review");
  assert.equal(overdue.entries[0].status, "draft");
});

test("reviewers cannot write and editors cannot plan a rehearsal", async () => {
  const db = memoryDb();
  const ep = episode({ outputs: outputs({ instagram: true }) });
  const ig = account("instagram");
  seed(db, ep, { accounts: [ig], cleared: true });
  await assert.rejects(
    () => create(db, ep, {}, reviewer),
    (error) => error.httpStatus === 403,
  );
  await assert.rejects(
    () =>
      create(
        db,
        ep,
        {
          kind: "rehearsal",
          accountId: ig.id,
          confirm: true,
          settings: settings(),
        },
        editor,
      ),
    (error) => error.httpStatus === 403,
  );
});

test("staged rehearsals require approval, cleared rights and explicit settings", async () => {
  const db = memoryDb();
  const ep = episode();
  const ig = account("instagram");
  seed(db, ep, { accounts: [ig], cleared: false });
  await assert.rejects(
    () =>
      create(
        db,
        ep,
        {
          kind: "rehearsal",
          accountId: ig.id,
          confirm: true,
          settings: settings(),
        },
        owner,
      ),
    /Approve|rights/i,
  );
  const approved = episode({
    id: ep.id,
    outputs: outputs({ instagram: true }),
  });
  await assert.rejects(
    () =>
      create(
        db,
        approved,
        {
          kind: "rehearsal",
          accountId: ig.id,
          confirm: true,
          settings: settings(),
        },
        owner,
      ),
    /rights/i,
  );
  db.write("rights", ep.id, 1, {
    items: [
      {
        kind: "source",
        permission: "owned",
        status: "verified",
        scope: ["instagram", "youtube", "x", "tiktok"],
      },
    ],
    cleared: true,
  });
  await assert.rejects(
    () =>
      create(
        db,
        approved,
        {
          kind: "rehearsal",
          accountId: ig.id,
          confirm: true,
        },
        owner,
      ),
    /settings|privacy/i,
  );
});

test("an owner rehearsal is a labelled dry run and never a fabricated publication", async () => {
  const db = memoryDb();
  const ep = episode({ outputs: outputs({ instagram: true }) });
  const ig = account("instagram", { route: "manual" });
  seed(db, ep, { accounts: [ig], cleared: true });
  const check = await call(
    db,
    ep,
    "check",
    {
      channel: "instagram",
      accountId: ig.id,
      revision: 0,
      settings: settings("private"),
    },
    owner,
  );
  assert.equal(check.dryRun, true);
  assert.equal(check.delivered, false);
  assert.equal(check.approved, true);
  assert.equal(check.rightsCleared, true);

  const state = await create(
    db,
    ep,
    {
      kind: "rehearsal",
      accountId: ig.id,
      confirm: true,
      settings: settings("private"),
    },
    owner,
  );
  const entry = state.entries[0];
  assert.equal(entry.kind, "rehearsal");
  assert.equal(entry.dryRun, true);
  assert.equal(entry.delivered, false);
  assert.equal(entry.confirmedBy, owner.id);
  assert.equal(entry.settings.privacy, "private");
  assert.equal(entry.revision, 0);
  assert.notEqual(entry.status, "published");
  assert.notEqual(entry.status, "delivered");
  assert.notEqual(entry.status, "scheduled");
  if (!existsSync(accountsFile)) {
    assert.equal(entry.status, "review");
    assert.equal(entry.inconclusive, true);
    assert.ok(
      entry.issues.some((issue) => /preflight is unavailable/i.test(issue)),
    );
    await assert.rejects(
      () =>
        call(
          db,
          ep,
          "complete",
          { version: state.version, revision: 0, id: entry.id, confirm: true },
          owner,
        ),
      /inconclusive|review/i,
    );
  } else if (check.ready) {
    assert.equal(entry.status, "rehearsal");
    const done = await call(
      db,
      ep,
      "complete",
      { version: state.version, revision: 0, id: entry.id, confirm: true },
      owner,
    );
    assert.equal(done.entries[0].status, "rehearsed");
    assert.equal(done.entries[0].delivered, false);
  } else {
    assert.fail(
      "Account preflight rejected a synthetic rehearsal: " +
        check.issues.join(" "),
    );
  }
});

test("completing a reminder is a local confirmation, not a remote delivery", async () => {
  const db = memoryDb();
  const ep = episode();
  const yt = account("youtube");
  seed(db, ep, { accounts: [yt] });
  const created = await create(db, ep, {
    kind: "reminder",
    channel: "youtube",
    accountId: yt.id,
    confirm: true,
  });
  const done = await call(
    db,
    ep,
    "complete",
    {
      version: created.version,
      revision: 0,
      id: created.entries[0].id,
      confirm: true,
    },
    editor,
  );
  assert.equal(done.entries[0].status, "completed");
  assert.equal(done.entries[0].delivered, false);
  assert.equal(done.entries[0].confirmedBy, editor.id);
});

test("inactive accounts, channel mismatches and invalid zones are rejected", async () => {
  const db = memoryDb();
  const ep = episode();
  const ig = account("instagram", { active: false });
  const yt = account("youtube");
  seed(db, ep, { accounts: [ig, yt] });
  await assert.rejects(
    () =>
      create(db, ep, {
        kind: "reminder",
        accountId: ig.id,
        confirm: true,
      }),
    /inactive/i,
  );
  await assert.rejects(
    () =>
      create(db, ep, {
        kind: "reminder",
        channel: "instagram",
        accountId: yt.id,
        confirm: true,
      }),
    /another destination/i,
  );
  await assert.rejects(
    () => create(db, ep, { timeZone: "Not/AZone" }),
    /time zone/i,
  );
  await assert.rejects(
    () => call(db, ep, "publish", {}),
    /Unknown calendar action/,
  );
});

test("calendar writes stay in the calendar section and reject secret-like notes", async () => {
  const db = memoryDb();
  const ep = episode();
  seed(db, ep);
  await assert.rejects(
    () => create(db, ep, { note: "token bearer abc.def" }),
    /keys or tokens/i,
  );
  await create(db, ep, { note: "Manual Friday slot" });
  assert.deepEqual(
    db.writes
      .filter((entry) => entry.section === "calendar")
      .map((entry) => entry.section),
    ["calendar"],
  );
  assert.equal(db.read("accounts", "global").value, null);
});

test("TikTok and YouTube rehearsals use account preflight privacy and title checks", async () => {
  const db = memoryDb();
  const ep = episode({
    outputs: outputs({ tiktok: true, youtube: true }),
  });
  ep.outputs.youtube.title = "";
  const tt = account("tiktok");
  const yt = account("youtube");
  seed(db, ep, { accounts: [tt, yt], cleared: true });
  await assert.rejects(
    () =>
      create(
        db,
        ep,
        {
          kind: "rehearsal",
          channel: "tiktok",
          accountId: tt.id,
          confirm: true,
          settings: settings("everyone"),
        },
        owner,
      ),
    /privacy/i,
  );
  const blocked = await call(
    db,
    ep,
    "check",
    {
      channel: "youtube",
      accountId: yt.id,
      revision: 0,
      settings: {
        ...settings("private"),
        madeForKids: false,
        disclosure: false,
      },
    },
    owner,
  );
  assert.equal(blocked.ready, false);
  assert.equal(blocked.delivered, false);
  assert.ok(blocked.issues.some((issue) => /title/i.test(issue)));
});

test("Buffer rehearsals keep unknown size in reminders and block oversized files", async () => {
  const db = memoryDb();
  const ep = episode({ outputs: outputs({ instagram: true }) });
  const ig = account("instagram", {
    route: "buffer",
    accountType: "professional",
    permissions: "granted",
  });
  seed(db, ep, { accounts: [ig], cleared: true });
  const unknown = await call(
    db,
    ep,
    "check",
    {
      channel: "instagram",
      accountId: ig.id,
      revision: 0,
      settings: settings("private"),
    },
    owner,
  );
  assert.equal(unknown.delivered, false);
  assert.ok(unknown.reminders.some((text) => /size is unknown/i.test(text)));
  const oversized = await call(
    db,
    ep,
    "check",
    {
      channel: "instagram",
      accountId: ig.id,
      revision: 0,
      settings: settings("private"),
      bytes: 101 * 1024 * 1024,
    },
    owner,
  );
  assert.equal(oversized.ready, false);
  assert.ok(
    oversized.issues.some(
      (issue) => /100/i.test(issue) || /bytes/i.test(issue),
    ),
  );
  await assert.rejects(
    () =>
      create(
        db,
        ep,
        {
          kind: "rehearsal",
          accountId: ig.id,
          confirm: true,
          settings: settings("private"),
          bytes: 101 * 1024 * 1024,
        },
        owner,
      ),
    /bytes|100|manual/i,
  );
});

test("read, resolve and check do not write calendar state", async () => {
  const db = memoryDb();
  const ep = episode({ outputs: outputs({ instagram: true }) });
  const ig = account("instagram");
  seed(db, ep, { accounts: [ig], cleared: true });
  const before = db.writes.length;
  await call(db, ep, "read", { timeZone: "Europe/Madrid" });
  await call(db, ep, "resolve", {
    local: "2026-03-20T10:00",
    timeZone: "Europe/Madrid",
  });
  await call(
    db,
    ep,
    "check",
    {
      channel: "instagram",
      accountId: ig.id,
      revision: 0,
      settings: settings(),
    },
    owner,
  );
  assert.equal(db.writes.length, before);
});
test("confirmation rechecks each destination's rights, account and current settings", async () => {
  const db = memoryDb(),
    ep = episode({ outputs: outputs({ instagram: true }) });
  const ig = account("instagram", {
    route: "manual",
    privacyOptions: ["private"],
    accountType: "creator",
  });
  seed(db, ep, { accounts: [ig], cleared: true });
  const state = await create(
    db,
    ep,
    {
      kind: "rehearsal",
      accountId: ig.id,
      confirm: true,
      settings: settings("private"),
    },
    owner,
  );
  const complete = () =>
    call(
      db,
      ep,
      "complete",
      {
        version: state.version,
        revision: 0,
        id: state.entries[0].id,
        confirm: true,
      },
      owner,
    );
  const rights = db.read("rights", ep.id);
  db.write("rights", ep.id, 1, { ...rights.value, cleared: false });
  await assert.rejects(complete, /rights/i);
  db.write("rights", ep.id, 2, rights.value);
  db.write("accounts", "global", 1, { accounts: [{ ...ig, active: false }] });
  await assert.rejects(complete, /inactive|unknown/i);
  db.write("accounts", "global", 2, {
    accounts: [{ ...ig, maxDurationSec: 2 }],
  });
  await assert.rejects(complete, /duration|limit/i);
  assert.equal(db.read("calendar", ep.id).version, state.version);
  db.write("accounts", "global", 3, { accounts: [ig] });
  assert.equal((await complete()).entries[0].status, "rehearsed");
});

async function reminder(db, ep, accountId, local = "2026-03-20T10:00") {
  return create(db, ep, {
    kind: "reminder",
    accountId,
    confirm: true,
    local,
    timeZone: "UTC",
  });
}

function complete(db, ep, state, id, now = NOW, actor = editor) {
  return call(
    db,
    ep,
    "complete",
    { version: state.version, revision: ep.revision, id, confirm: true },
    actor,
    now,
  );
}

test("a late manual closure keeps both times, stays closed and is not repeated", async () => {
  const db = memoryDb();
  const ep = episode({ outputs: outputs({ instagram: true }) });
  const ig = account("instagram");
  const second = account("instagram", { label: "Second" });
  seed(db, ep, { accounts: [ig, second] });
  const planned = await reminder(db, ep, ig.id);
  const id = planned.entries[0].id;
  const late = "2026-03-20T10:05:00.000Z";
  const renamed = { ...ep, revision: 3, name: "Renamed" };
  const done = await complete(db, renamed, planned, id, late, owner);
  const [entry] = done.entries;
  assert.equal(entry.status, "completed");
  assert.equal(entry.scheduledAt, "2026-03-20T10:00:00.000Z");
  assert.equal(entry.completedAt, late);
  assert.equal(entry.completedBy, owner.id);
  assert.equal(entry.confirmedAt, NOW);
  assert.equal(entry.confirmedBy, editor.id);
  assert.equal(entry.canCancel, false);
  await assert.rejects(
    () => call(db, renamed, "cancel", { version: done.version, id }),
    /closed delivery cannot be cancelled/,
  );
  await assert.rejects(
    () => reminder(db, renamed, ig.id, "2026-03-25T10:00"),
    /already confirmed/,
  );
  // Another account or another version is a new delivery with new consent.
  await reminder(db, renamed, second.id, "2026-03-25T10:00");
  const edited = structuredClone({ ...renamed, revision: 4 });
  edited.outputs.instagram.post = "New text";
  const next = await reminder(db, edited, ig.id, "2026-03-26T10:00");
  assert.equal(next.entries.at(-1).consent.post, "New text");
});

test("an appointment records its authorization and moving renews it", async () => {
  const db = memoryDb();
  const ep = episode({ outputs: outputs({ instagram: true }) });
  ep.outputs.instagram.approval = {
    by: "reviewer-1",
    at: NOW,
    revision: 0,
  };
  const ig = account("instagram", { label: "Studio IG" });
  seed(db, ep, { accounts: [ig], cleared: true });
  const planned = await create(
    db,
    ep,
    {
      kind: "rehearsal",
      accountId: ig.id,
      confirm: true,
      settings: settings("private"),
    },
    owner,
  );
  const { consent, id } = planned.entries[0];
  assert.equal(consent.by, owner.id);
  assert.equal(consent.accountLabel, "Studio IG");
  assert.equal(consent.title, "Demo");
  assert.equal(consent.privacy, "private");
  assert.equal(consent.scheduledAt, "2026-03-20T09:00:00.000Z");
  assert.deepEqual(consent.approval, ep.outputs.instagram.approval);
  assert.match(consent.fingerprint, /^[0-9a-f]{64}$/);

  const edited = structuredClone({ ...ep, revision: 1 });
  edited.outputs.instagram.title = "Second version";
  const seen = await call(db, edited, "read");
  assert.equal(seen.entries[0].reason, "content");
  assert.equal(seen.entries[0].canComplete, false);
  await assert.rejects(
    () => complete(db, edited, seen, id, NOW, owner),
    /content changed/i,
  );
  const moved = await call(db, edited, "move", {
    version: seen.version,
    revision: 1,
    id,
    local: "2026-03-22T10:00",
    timeZone: "UTC",
    confirm: true,
  });
  assert.equal(moved.entries[0].stale, false);
  assert.equal(moved.entries[0].consent.title, "Second version");
  assert.notEqual(moved.entries[0].consent.content, consent.content);
});

test("entries from older projects are compared with the revision they were planned from", async () => {
  const db = memoryDb();
  const ep = episode();
  seed(db, ep);
  await create(db, ep, {});
  const record = db.read("calendar", ep.id);
  const { content, consent, ...legacy } = record.value.entries[0];
  db.write("calendar", ep.id, record.version, { entries: [legacy] });
  const renamed = { ...ep, revision: 5, name: "Renamed" };
  const read = (readRevision) =>
    handle({
      action: "read",
      input: {},
      episode: renamed,
      actor: owner,
      db,
      now: NOW,
      readRevision,
    });
  const found = await read(async (id, revision) => ({ ...ep, revision }));
  assert.equal(found.entries[0].stale, false);
  const lost = await read(async () => {
    throw Error("Episode or revision not found.");
  });
  assert.equal(lost.entries[0].stale, true);
});
