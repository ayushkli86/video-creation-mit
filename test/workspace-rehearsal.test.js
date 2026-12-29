import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handle } from "../src/workspace/rehearsal.js";
import { handle as calendar } from "../src/workspace/calendar.js";
import { openWorkspace } from "../src/workspace/db.js";

const NOW = "2026-12-27T13:52:00.000Z";
const owner = { id: "owner-1", role: "owner" };
const editor = { id: "editor-1", role: "editor" };
const reviewer = { id: "reviewer-1", role: "reviewer" };
const CHANNELS = ["tiktok", "youtube", "x", "instagram"];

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

function output(approved = true, extra = {}) {
  return {
    title: extra.title ?? "Demo title",
    post: extra.post ?? "Watch the cut.",
    titleFrames: 90,
    x: 0.5,
    y: 0.24,
    fit: "cover",
    focusX: 0.5,
    focusY: 0.5,
    captions: true,
    approved,
    ...extra,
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
      tiktok: output(),
      youtube: output(),
      x: output(),
      instagram: output(),
    },
    ...overrides,
  };
}

function seed(db, ep, { rights = true, accounts, calendar } = {}) {
  if (rights)
    db.write("rights", ep.id, 0, {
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
  if (accounts) {
    const rows = accounts.accounts.map((a) => ({
      permissions: "granted",
      accountType: "professional",
      ...a,
    }));
    const destinations = Object.fromEntries(
      rows.map((row) => [
        row.channel,
        {
          accountId: row.id,
          settings: {
            privacy: row.channel === "x" ? "protected" : "private",
            comments: false,
            duet: false,
            stitch: false,
            madeForKids: false,
            disclosure: false,
            nativeFinish: false,
          },
        },
      ]),
    );
    db.write("accounts", "global", 0, {
      ...accounts,
      accounts: rows,
      destinations,
    });
  }
  if (calendar) db.write("calendar", ep.id, 0, calendar);
}

function call(db, ep, action, input = {}, actor = owner, now = NOW) {
  return handle({ action, input, episode: ep, actor, db, now });
}

function rid() {
  return randomUUID();
}

async function start(db, ep, channel, extra = {}, actor = owner) {
  const current = await call(db, ep, "read");
  const privacy =
    channel === "tiktok" || channel === "youtube"
      ? (extra.privacy ?? "private")
      : extra.privacy;
  const input = {
    version: current.version,
    requestId: extra.requestId || rid(),
    channel,
    consent: true,
    scenario: extra.scenario,
    accountId: extra.accountId,
    bytes: extra.bytes,
  };
  if (privacy) input.privacy = privacy;
  return call(db, ep, "start", input, actor);
}

async function act(db, ep, action, attemptId, extra = {}) {
  const current = await call(db, ep, "read");
  return call(db, ep, action, {
    version: current.version,
    requestId: extra.requestId || rid(),
    attemptId,
    ...extra,
  });
}

test("read is local, labelled, and does not write", async () => {
  const db = memoryDb();
  const ep = episode();
  const state = await call(db, ep, "read", {}, reviewer);
  assert.equal(state.version, 0);
  assert.equal(state.local, true);
  assert.equal(state.rehearsal, true);
  assert.equal(state.transport, "none");
  assert.match(state.notice, /Local rehearsal only/);
  assert.equal(state.rightsCleared, false);
  assert.equal(state.channels.tiktok.current, null);
  assert.equal(db.writes.length, 0);
  const json = JSON.stringify(state);
  assert.equal(json.includes("http"), false);
  assert.equal(json.includes("instagram.com"), false);
});

test("start requires an approved draft and cleared rights", async () => {
  const db = memoryDb();
  const ep = episode({
    outputs: {
      tiktok: output(false),
      youtube: output(),
      x: output(),
      instagram: output(),
    },
  });
  seed(db, ep, { rights: false });
  await assert.rejects(
    () => start(db, ep, "tiktok"),
    /Approve this destination/,
  );
  const approved = episode({ id: ep.id });
  await assert.rejects(() => start(db, approved, "instagram"), /Clear rights/);
  seed(db, approved);
  const state = await start(db, approved, "instagram");
  assert.equal(state.channels.instagram.current.status, "handoff");
  assert.equal(state.channels.tiktok.current, null);
});

test("writes are owner-only and need the current version", async () => {
  const db = memoryDb();
  const ep = episode();
  seed(db, ep);
  await assert.rejects(
    () => start(db, ep, "x", {}, editor),
    (error) => error.httpStatus === 403,
  );
  await assert.rejects(
    () => start(db, ep, "x", {}, reviewer),
    (error) => error.httpStatus === 403,
  );
  const first = await start(db, ep, "x");
  await assert.rejects(
    () =>
      call(db, ep, "advance", {
        version: 0,
        requestId: rid(),
        attemptId: first.channels.x.current.id,
      }),
    (error) => error.httpStatus === 409,
  );
});

test("connected rehearsal distinguishes upload pending, processing and confirmed in rehearsal", async () => {
  const db = memoryDb();
  const ep = episode();
  const accountId = randomUUID();
  seed(db, ep, {
    accounts: {
      accounts: [
        {
          id: accountId,
          channel: "instagram",
          label: "Studio IG",
          route: "buffer",
          active: true,
        },
      ],
    },
  });
  let state = await start(db, ep, "instagram");
  const id = state.channels.instagram.current.id;
  assert.equal(state.channels.instagram.current.status, "upload-pending");
  assert.equal(state.channels.instagram.current.liveUrl, null);
  state = await act(db, ep, "advance", id);
  assert.equal(state.channels.instagram.current.status, "processing");
  state = await act(db, ep, "advance", id);
  assert.equal(state.channels.instagram.current.status, "confirmed");
  assert.match(state.channels.instagram.current.note, /Confirmed in rehearsal/);
  assert.equal(state.channels.instagram.current.liveUrl, null);
  assert.equal(JSON.stringify(state).includes("http"), false);
});

test("manual route stays on handoff until independent confirmation", async () => {
  const db = memoryDb();
  const ep = episode();
  seed(db, ep);
  let state = await start(db, ep, "youtube");
  assert.equal(state.channels.youtube.current.status, "handoff");
  assert.match(state.channels.youtube.current.reminder, /YouTube Studio/);
  await assert.rejects(
    () => act(db, ep, "advance", state.channels.youtube.current.id),
    /cannot advance/,
  );
  state = await act(db, ep, "confirm", state.channels.youtube.current.id);
  assert.equal(state.channels.youtube.current.status, "confirmed");
  assert.equal(state.channels.youtube.reminder, null);
});

test("channels stay independent and persist separately", async () => {
  const db = memoryDb();
  const ep = episode();
  seed(db, ep);
  let state = await start(db, ep, "tiktok");
  state = await start(db, ep, "x");
  assert.equal(state.channels.tiktok.current.status, "handoff");
  assert.equal(state.channels.x.current.status, "handoff");
  assert.equal(state.channels.instagram.current, null);
  state = await act(db, ep, "reject", state.channels.tiktok.current.id);
  assert.equal(state.channels.tiktok.current.status, "rejected");
  assert.equal(state.channels.x.current.status, "handoff");
  assert.equal(db.read("rehearsal", ep.id).value.attempts.length, 2);
});

test("idempotent request identifiers do not create duplicate attempts", async () => {
  const db = memoryDb();
  const ep = episode();
  seed(db, ep);
  const requestId = rid();
  const first = await start(db, ep, "instagram", { requestId });
  const writes = db.writes.filter(
    (entry) => entry.section === "rehearsal",
  ).length;
  const second = await call(db, ep, "start", {
    version: 0,
    requestId,
    channel: "instagram",
    consent: true,
  });
  assert.equal(
    second.channels.instagram.current.id,
    first.channels.instagram.current.id,
  );
  assert.equal(db.read("rehearsal", ep.id).value.attempts.length, 1);
  assert.equal(
    db.writes.filter((entry) => entry.section === "rehearsal").length,
    writes,
  );
  await assert.rejects(
    () =>
      call(db, ep, "start", {
        version: second.version,
        requestId,
        channel: "tiktok",
        consent: true,
        privacy: "private",
      }),
    /already used/,
  );
  await assert.rejects(
    () => start(db, ep, "instagram"),
    /already confirmed|Cancel|Start|handoff|pending/i,
  );
});

test("ambiguous retries must reconcile first and keep the same delivery id", async () => {
  const db = memoryDb();
  const ep = episode();
  const accountId = randomUUID();
  seed(db, ep, {
    accounts: {
      accounts: [
        {
          id: accountId,
          channel: "x",
          label: "Studio X",
          route: "buffer",
          active: true,
        },
      ],
    },
  });
  let state = await start(db, ep, "x", { scenario: "ambiguous" });
  const id = state.channels.x.current.id;
  state = await act(db, ep, "advance", id);
  state = await act(db, ep, "advance", id);
  assert.equal(state.channels.x.current.status, "ambiguous");
  await assert.rejects(() => act(db, ep, "retry", id), /Reconcile/);
  await assert.rejects(() => start(db, ep, "x"), /Reconcile|ambiguous|Cancel/i);
  state = await act(db, ep, "reconcile", id, { observed: "rejected" });
  assert.equal(state.channels.x.current.status, "rejected");
  state = await act(db, ep, "retry", id);
  assert.equal(state.channels.x.current.id, id);
  assert.equal(state.channels.x.current.status, "upload-pending");
  assert.equal(state.channels.x.current.tries, 2);
});

test("a changed revision becomes out of date and cannot be reactivated", async () => {
  const db = memoryDb();
  const ep = episode();
  seed(db, ep);
  let state = await start(db, ep, "tiktok");
  const id = state.channels.tiktok.current.id;
  const next = retitled(ep, "tiktok", "A new opening");
  state = await call(db, next, "read");
  assert.equal(state.channels.tiktok.current.status, "outdated");
  await assert.rejects(() => act(db, next, "confirm", id), /out-of-date/);
  await assert.rejects(() => start(db, next, "tiktok"), /Cancel the previous/);
  state = await act(db, next, "cancel", id);
  assert.equal(state.channels.tiktok.attempts[0].status, "cancelled");
  state = await start(db, next, "tiktok");
  assert.equal(state.channels.tiktok.current.status, "handoff");
  assert.equal(state.channels.tiktok.current.revision, 1);
  assert.notEqual(state.channels.tiktok.current.id, id);
});

test("failed simulated cancellation leaves the previous attempt active", async () => {
  const db = memoryDb();
  const ep = episode();
  seed(db, ep);
  let state = await start(db, ep, "instagram", { scenario: "cancel-fails" });
  const id = state.channels.instagram.current.id;
  await assert.rejects(() => act(db, ep, "cancel", id), /still active/);
  state = await call(db, ep, "read");
  assert.equal(state.channels.instagram.current.id, id);
  assert.equal(state.channels.instagram.current.status, "handoff");
});

test("realistic fault cases block one destination and keep the others", async () => {
  const db = memoryDb();
  const ep = episode();
  const ig = randomUUID();
  const tt = randomUUID();
  seed(db, ep, {
    accounts: {
      accounts: [
        {
          id: ig,
          channel: "instagram",
          label: "Studio IG",
          route: "buffer",
          active: true,
          pending: 10,
        },
        {
          id: tt,
          channel: "tiktok",
          label: "Studio TT",
          route: "buffer",
          active: true,
        },
      ],
    },
  });
  await start(db, ep, "youtube");
  await assert.rejects(() => start(db, ep, "instagram"), /10 pending/);
  await assert.rejects(
    () => start(db, ep, "tiktok", { bytes: 101 * 1024 * 1024 }),
    /100 MB/,
  );
  const expired = episode({ id: ep.id });
  db.write("accounts", "global", 1, {
    accounts: [
      {
        id: ig,
        channel: "instagram",
        label: "Studio IG",
        route: "buffer",
        active: true,
      },
      {
        id: tt,
        channel: "tiktok",
        label: "Studio TT",
        route: "buffer",
        active: false,
      },
    ],
  });
  await assert.rejects(() => start(db, expired, "tiktok"), /expired|inactive/);
  const state = await call(db, ep, "read");
  assert.equal(state.channels.youtube.current.status, "handoff");
  assert.equal(state.channels.instagram.current, null);
  assert.equal(state.channels.tiktok.current, null);
});

test("tiktok and youtube require explicit visibility and reject live links or secrets", async () => {
  const db = memoryDb();
  const ep = episode();
  seed(db, ep);
  const current = await call(db, ep, "read");
  await assert.rejects(
    () =>
      call(db, ep, "start", {
        version: current.version,
        requestId: rid(),
        channel: "tiktok",
        consent: true,
      }),
    /visibility/,
  );
  await assert.rejects(
    () =>
      call(db, ep, "start", {
        version: current.version,
        requestId: rid(),
        channel: "youtube",
        consent: true,
        privacy: "private",
        url: "https://youtube.com/watch?v=abc",
      }),
    /Invalid/,
  );
  await assert.rejects(
    () => call(db, ep, "publish", { version: 0 }),
    /Unknown rehearsal action/,
  );
  await assert.rejects(
    () => call(db, ep, "read", { version: 0 }),
    /Read takes no input/,
  );
});

test("calendar and accounts are read only and a past schedule stays in review", async () => {
  const db = memoryDb();
  const ep = episode();
  const accountId = randomUUID();
  seed(db, ep, {
    accounts: {
      accounts: [
        {
          id: accountId,
          channel: "youtube",
          label: "Studio YT",
          route: "manual",
          active: true,
        },
      ],
    },
    calendar: {
      entries: [
        {
          id: randomUUID(),
          channel: "youtube",
          accountId,
          revision: 0,
          scheduledAt: "2026-12-26T10:00:00.000Z",
          timeZone: "Europe/Madrid",
          status: "scheduled",
        },
      ],
    },
  });
  const rightsVersion = db.read("rights", ep.id).version;
  const accountsVersion = db.read("accounts", "global").version;
  const calendarVersion = db.read("calendar", ep.id).version;
  await assert.rejects(() => start(db, ep, "youtube"), /past/);
  await start(db, ep, "instagram");
  assert.equal(db.read("rights", ep.id).version, rightsVersion);
  assert.equal(db.read("accounts", "global").version, accountsVersion);
  assert.equal(db.read("calendar", ep.id).version, calendarVersion);
  assert.equal(
    db.writes.every((entry) =>
      ["rights", "accounts", "calendar", "rehearsal"].includes(entry.section),
    ),
    true,
  );
  assert.equal(
    db.writes
      .filter((entry) => entry.section === "rehearsal")
      .every((entry) => entry.scope === ep.id),
    true,
  );
});

test("sqlite persistence reloads channel rehearsals after reopen", async () => {
  const dir = mkdtempSync(join(tmpdir(), "vc-rehearsal-"));
  const ep = episode();
  let db = openWorkspace(dir);
  try {
    seed(db, ep);
    let state = await start(db, ep, "tiktok");
    state = await start(db, ep, "instagram");
    const tiktokId = state.channels.tiktok.current.id;
    db.close();
    db = openWorkspace(dir);
    state = await call(db, ep, "read");
    assert.equal(state.channels.tiktok.current.id, tiktokId);
    assert.equal(state.channels.tiktok.current.status, "handoff");
    assert.equal(state.channels.instagram.current.status, "handoff");
    assert.equal(state.channels.youtube.current, null);
    assert.equal(db.read("rehearsal", ep.id).version, 2);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("direct X is blocked and personal Instagram cannot rehearse a connected send", async () => {
  const db = memoryDb();
  const ep = episode();
  seed(db, ep, {
    accounts: {
      accounts: [
        {
          id: randomUUID(),
          channel: "x",
          label: "Paid X",
          route: "direct",
          active: true,
        },
        {
          id: randomUUID(),
          channel: "instagram",
          label: "Personal",
          route: "buffer",
          active: true,
          kind: "personal",
        },
      ],
    },
  });
  await assert.rejects(() => start(db, ep, "x"), /Direct X API/);
  await assert.rejects(() => start(db, ep, "instagram"), /professional/);
  const state = await start(db, ep, "tiktok");
  assert.equal(state.channels.tiktok.current.status, "handoff");
});
test("completed and cancelled plans cannot block the next rehearsal or set its time", async () => {
  for (const status of ["cancelled", "completed", "rehearsed", "draft"]) {
    const db = memoryDb(),
      ep = episode();
    seed(db, ep, {
      calendar: {
        entries: [
          {
            id: randomUUID(),
            channel: "instagram",
            revision: 0,
            status,
            scheduledAt: "2026-12-26T10:00:00.000Z",
            timeZone: "Europe/Madrid",
          },
        ],
      },
    });
    await start(db, ep, "instagram");
    assert.equal(
      db.read("rehearsal", ep.id).value.attempts.at(-1).scheduledAt,
      null,
    );
  }
});

function retitled(ep, channel, title) {
  const next = structuredClone(ep);
  next.revision = ep.revision + 1;
  next.outputs[channel].title = title;
  return next;
}

function connected(channel, extra = {}) {
  return {
    id: randomUUID(),
    channel,
    label: "Studio " + channel,
    route: "buffer",
    active: true,
    ...extra,
  };
}

async function plan(db, ep, action, input, now = NOW) {
  const read = await calendar({
    action: "read",
    input: {},
    episode: ep,
    actor: owner,
    db,
    now,
  });
  return calendar({
    action,
    input: {
      version: read.version,
      ...(action === "cancel" ? {} : { revision: ep.revision }),
      ...input,
    },
    episode: ep,
    actor: owner,
    db,
    now,
  });
}

const reminderAt = (db, ep, channel, accountId, local) =>
  plan(db, ep, "create", {
    kind: "reminder",
    channel,
    accountId,
    local,
    timeZone: "UTC",
    confirm: true,
  });

test("renaming or editing another network never repeats a confirmed delivery", async () => {
  const db = memoryDb();
  const ep = episode();
  seed(db, ep);
  let state = await start(db, ep, "instagram");
  const id = state.channels.instagram.current.id;
  state = await act(db, ep, "confirm", id);
  const renamed = retitled({ ...ep, name: "Renamed" }, "x", "Another network");
  state = await call(db, renamed, "read");
  assert.equal(state.channels.instagram.current.status, "confirmed");
  assert.equal(state.channels.instagram.current.currentVersion, true);
  assert.equal(state.channels.instagram.canStart, false);
  await assert.rejects(
    () => start(db, renamed, "instagram"),
    /already confirmed/,
  );

  const edited = retitled(renamed, "instagram", "A new cut");
  state = await call(db, edited, "read");
  assert.equal(state.channels.instagram.current.status, "confirmed");
  assert.equal(state.channels.instagram.canStart, true);
  state = await start(db, edited, "instagram");
  assert.equal(state.channels.instagram.current.consent.title, "A new cut");
  await act(db, edited, "confirm", state.channels.instagram.current.id);
  // Going back to the first version does not forget that it was delivered.
  const restored = { ...ep, revision: edited.revision + 1 };
  await assert.rejects(
    () => start(db, restored, "instagram"),
    /already confirmed/,
  );
});

test("a lost response stays to be reconciled across revisions and is never resent", async () => {
  const db = memoryDb();
  const ep = episode();
  seed(db, ep, { accounts: { accounts: [connected("tiktok")] } });
  let state = await start(db, ep, "tiktok", { scenario: "ambiguous" });
  const id = state.channels.tiktok.current.id;
  await act(db, ep, "advance", id);
  await act(db, ep, "advance", id);
  const other = retitled(ep, "instagram", "Elsewhere");
  const edited = retitled(other, "tiktok", "Changed after sending");
  for (const next of [other, edited]) {
    state = await call(db, next, "read");
    assert.equal(state.channels.tiktok.current.status, "ambiguous");
    assert.equal(state.channels.tiktok.canCancel, false);
    assert.equal(state.channels.tiktok.canStart, false);
    await assert.rejects(() => start(db, next, "tiktok"), /Reconcile/);
    await assert.rejects(() => act(db, next, "cancel", id), /Reconcile/);
  }
  // Writing elsewhere must not file it away either.
  await start(db, edited, "youtube");
  state = await act(db, edited, "reconcile", id, { observed: "confirmed" });
  assert.equal(state.channels.tiktok.current.status, "confirmed");
  assert.equal(state.channels.tiktok.current.closedBy, owner.id);
  await assert.rejects(() => start(db, other, "tiktok"), /already confirmed/);
});

test("an older record filed as out of date after a lost response still needs reconciliation", async () => {
  const db = memoryDb();
  const ep = episode();
  seed(db, ep);
  await start(db, ep, "instagram");
  const record = db.read("rehearsal", ep.id);
  const { consent, closedAt, closedBy, ...legacy } = record.value.attempts[0];
  legacy.status = "outdated";
  legacy.history = [
    { at: NOW, status: "ambiguous", note: "Response lost." },
    { at: NOW, status: "outdated", note: "Episode revision changed." },
  ];
  db.write("rehearsal", ep.id, record.version, {
    ...record.value,
    attempts: [legacy],
  });
  const state = await call(db, ep, "read");
  assert.equal(state.channels.instagram.current.status, "ambiguous");
  await assert.rejects(
    () => act(db, ep, "cancel", legacy.id),
    /Reconcile the ambiguous/,
  );
});

test("consent records who authorized what, and account or setting changes need it again", async () => {
  const db = memoryDb();
  const ep = episode();
  ep.outputs.tiktok.approval = { by: "reviewer-1", at: NOW, revision: 0 };
  const account = connected("tiktok");
  seed(db, ep, { accounts: { accounts: [account] } });
  let state = await start(db, ep, "tiktok");
  const { consent, id } = state.channels.tiktok.current;
  assert.equal(consent.by, owner.id);
  assert.equal(consent.at, NOW);
  assert.equal(consent.accountId, account.id);
  assert.equal(consent.accountLabel, "Studio tiktok");
  assert.equal(consent.title, "Demo title");
  assert.equal(consent.post, "Watch the cut.");
  assert.equal(consent.privacy, "private");
  assert.equal(consent.settings.comments, false);
  assert.deepEqual(consent.approval, ep.outputs.tiktok.approval);
  assert.match(consent.content, /^[0-9a-f]{64}$/);
  assert.match(consent.fingerprint, /^[0-9a-f]{64}$/);

  const accounts = db.read("accounts", "global");
  const value = structuredClone(accounts.value);
  value.destinations.tiktok.settings.comments = true;
  db.write("accounts", "global", accounts.version, value);
  state = await call(db, ep, "read");
  assert.equal(state.channels.tiktok.current.status, "outdated");
  assert.match(state.channels.tiktok.current.reason, /settings changed/);
  await assert.rejects(() => act(db, ep, "advance", id), /out-of-date/);
  await act(db, ep, "cancel", id);
  state = await start(db, ep, "tiktok");
  assert.equal(state.channels.tiktok.current.consent.settings.comments, true);

  const current = db.read("accounts", "global");
  db.write("accounts", "global", current.version, {
    ...current.value,
    accounts: [{ ...current.value.accounts[0], route: "manual" }],
  });
  state = await call(db, ep, "read");
  assert.match(state.channels.tiktok.current.reason, /route changed/);
});

test("cancelling or moving an appointment leaves no confirmable attempt behind", async () => {
  for (const change of ["cancel", "move"]) {
    const db = memoryDb();
    const ep = episode();
    const account = connected("instagram", { route: "manual" });
    seed(db, ep, { accounts: { accounts: [account] } });
    const planned = await reminderAt(
      db,
      ep,
      "instagram",
      account.id,
      "2026-12-28T10:00",
    );
    const entry = planned.entries[0].id;
    let state = await start(db, ep, "instagram");
    const id = state.channels.instagram.current.id;
    assert.equal(state.channels.instagram.current.consent.calendarId, entry);
    await assert.rejects(
      () => plan(db, ep, "complete", { id: entry, confirm: true }),
      /Delivery rehearsal first/,
    );
    await plan(
      db,
      ep,
      change,
      change === "cancel"
        ? { id: entry }
        : {
            id: entry,
            local: "2026-12-29T10:00",
            timeZone: "UTC",
            confirm: true,
          },
    );
    state = await call(db, ep, "read");
    assert.equal(state.channels.instagram.current.status, "outdated");
    assert.equal(state.channels.instagram.canConfirm, false);
    await assert.rejects(() => act(db, ep, "confirm", id), /out-of-date/);
    // It can still record a post that had already happened.
    state = await act(db, ep, "reconcile", id, { observed: "confirmed" });
    assert.equal(state.channels.instagram.current.status, "confirmed");
    await assert.rejects(() => start(db, ep, "instagram"), /already confirmed/);
  }
});

test("a manual handoff closed late keeps the planned time and closes the appointment", async () => {
  const db = memoryDb();
  const ep = episode();
  const account = connected("instagram", { route: "manual" });
  seed(db, ep, { accounts: { accounts: [account] } });
  const planned = await reminderAt(
    db,
    ep,
    "instagram",
    account.id,
    "2026-12-28T10:00",
  );
  const entry = planned.entries[0].id;
  let state = await start(db, ep, "instagram");
  const id = state.channels.instagram.current.id;
  const late = "2026-12-28T10:05:00.000Z";
  state = await call(db, ep, "read", {}, owner, late);
  assert.equal(state.channels.instagram.current.status, "handoff");
  state = await call(
    db,
    ep,
    "confirm",
    { version: state.version, requestId: rid(), attemptId: id },
    owner,
    late,
  );
  const attempt = state.channels.instagram.current;
  assert.equal(attempt.scheduledAt, "2026-12-28T10:00:00.000Z");
  assert.equal(attempt.closedAt, late);
  assert.equal(attempt.closedBy, owner.id);
  assert.equal(attempt.history.at(-1).by, owner.id);

  const calendarView = await calendar({
    action: "read",
    input: {},
    episode: ep,
    actor: owner,
    db,
    now: late,
  });
  assert.equal(calendarView.entries[0].displayStatus, "rehearsed");
  assert.equal(calendarView.entries[0].review, false);
  assert.equal(calendarView.entries[0].canCancel, false);
  for (const [action, input] of [
    ["cancel", { id: entry }],
    ["complete", { id: entry, confirm: true }],
    [
      "move",
      {
        id: entry,
        local: "2026-12-30T10:00",
        timeZone: "UTC",
        confirm: true,
      },
    ],
  ])
    await assert.rejects(
      () => plan(db, ep, action, input, late),
      /already confirmed/,
    );
  await assert.rejects(
    () => reminderAt(db, ep, "instagram", account.id, "2026-12-30T10:00"),
    /already confirmed/,
  );
});

test("an ambiguous attempt holds its appointment until it is reconciled", async () => {
  const db = memoryDb();
  const ep = episode();
  const account = connected("instagram");
  seed(db, ep, { accounts: { accounts: [account] } });
  const planned = await reminderAt(
    db,
    ep,
    "instagram",
    account.id,
    "2026-12-28T10:00",
  );
  const entry = planned.entries[0].id;
  const state = await start(db, ep, "instagram", { scenario: "ambiguous" });
  const id = state.channels.instagram.current.id;
  await act(db, ep, "advance", id);
  await act(db, ep, "advance", id);
  await assert.rejects(
    () => plan(db, ep, "cancel", { id: entry }),
    /Reconcile/,
  );
  await act(db, ep, "reconcile", id, { observed: "rejected" });
  const cancelled = await plan(db, ep, "cancel", { id: entry });
  assert.equal(cancelled.entries[0].status, "cancelled");
  await assert.rejects(() => act(db, ep, "retry", id), /out-of-date/);
});
