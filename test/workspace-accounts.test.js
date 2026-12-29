import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { handle, preflight } from "../src/workspace/accounts.js";

const NOW = "2026-12-27T13:52:00.000Z";
const owner = { id: "owner-1", role: "owner" };
const editor = { id: "editor-1", role: "editor" };
const reviewer = { id: "reviewer-1", role: "reviewer" };
const MIB = 1024 * 1024;

function memoryDb() {
  const store = new Map();
  return {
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
      return next;
    },
  };
}

function output(overrides = {}) {
  return {
    title: "Recover a cut",
    post: "Watch the restore.",
    titleFrames: 90,
    x: 0.5,
    y: 0.24,
    fit: "cover",
    focusX: 0.5,
    focusY: 0.5,
    captions: true,
    approved: true,
    ...overrides,
  };
}

function episode(overrides = {}) {
  return {
    id: randomUUID(),
    revision: 2,
    name: "Demo",
    source: {
      name: "sample.mp4",
      width: 1280,
      height: 720,
      frames: 360,
      hasAudio: true,
      peaks: [0.2],
    },
    starts: [0, 30, 60],
    opening: 0,
    end: 300,
    cues: [],
    outputs: {
      tiktok: output(),
      youtube: output(),
      x: output({ post: "Saved the new cut and restored yesterday." }),
      instagram: output(),
    },
    ...overrides,
  };
}

function call(db, ep, action, input = {}, actor = owner, now = NOW) {
  return handle({ action, input, episode: ep, actor, db, now });
}

function blankSettings() {
  return {
    privacy: "",
    comments: null,
    duet: null,
    stitch: null,
    madeForKids: null,
    disclosure: null,
    nativeFinish: null,
  };
}

function readySettings(channel) {
  if (channel === "tiktok")
    return {
      ...blankSettings(),
      privacy: "SELF_ONLY",
      comments: false,
      duet: false,
      stitch: false,
      disclosure: false,
      nativeFinish: false,
    };
  if (channel === "youtube")
    return {
      ...blankSettings(),
      privacy: "private",
      madeForKids: false,
      disclosure: false,
      nativeFinish: false,
    };
  if (channel === "instagram")
    return { ...blankSettings(), privacy: "private", nativeFinish: false };
  if (channel === "x")
    return { ...blankSettings(), privacy: "public", nativeFinish: false };
  return { ...blankSettings(), nativeFinish: false };
}

async function create(db, ep, fields = {}) {
  const current = await call(db, ep, "read");
  return call(db, ep, "create", {
    version: current.version,
    channel: "tiktok",
    label: "Studio TikTok",
    route: "manual",
    permissions: "granted",
    ...fields,
  });
}

test("read starts empty, keeps privacy and interactions unselected, and does not invent accounts", async () => {
  const db = memoryDb();
  const state = await call(db, episode(), "read");
  assert.equal(state.version, 0);
  assert.deepEqual(state.accounts, []);
  assert.equal(state.destinations.tiktok.accountId, null);
  assert.deepEqual(state.destinations.tiktok.settings, blankSettings());
  assert.equal(state.destinations.youtube.settings.madeForKids, null);
  assert.equal(state.destinations.youtube.settings.disclosure, null);
  assert.equal(db.read("accounts", "global").value, null);
});

test("only the owner can persist profiles and destination settings with optimistic versions", async () => {
  const db = memoryDb();
  const ep = episode();
  await assert.rejects(
    () =>
      call(
        db,
        ep,
        "create",
        { version: 0, channel: "tiktok", label: "Nope" },
        editor,
      ),
    { httpStatus: 403 },
  );
  await assert.rejects(
    () =>
      call(
        db,
        ep,
        "create",
        { version: 0, channel: "tiktok", label: "Nope" },
        reviewer,
      ),
    { httpStatus: 403 },
  );
  const created = await create(db, ep);
  assert.equal(created.version, 1);
  assert.equal(created.accounts.length, 1);
  assert.equal(created.accounts[0].route, "manual");
  assert.equal(created.accounts[0].permissions, "granted");
  await assert.rejects(
    () =>
      call(db, ep, "destination", {
        version: 0,
        channel: "tiktok",
        accountId: created.accounts[0].id,
        settings: readySettings("tiktok"),
      }),
    { httpStatus: 409 },
  );
  const saved = await call(db, ep, "destination", {
    version: 1,
    channel: "tiktok",
    accountId: created.accounts[0].id,
    settings: readySettings("tiktok"),
  });
  assert.equal(saved.version, 2);
  assert.equal(saved.destinations.tiktok.settings.privacy, "SELF_ONLY");
  const stored = db.read("accounts", "global").value;
  assert.equal(stored.accounts[0].label, "Studio TikTok");
  assert.equal("token" in stored.accounts[0], false);
});

test("rejects paths, keys, tokens, passwords and unknown actions", async () => {
  const db = memoryDb();
  const ep = episode();
  await assert.rejects(() => create(db, ep, { label: "/tmp/account" }));
  await assert.rejects(() => create(db, ep, { notes: "password=hunter2" }));
  await assert.rejects(() =>
    call(db, ep, "create", {
      version: 0,
      channel: "tiktok",
      label: "Ok",
      token: "abc",
    }),
  );
  await assert.rejects(() => call(db, ep, "publish", {}));
  const source = readFileSync(
    new URL("../src/workspace/accounts.js", import.meta.url),
    "utf8",
  );
  assert.equal(source.includes("process.env"), false);
  assert.equal(/\bfetch\s*\(/.test(source), false);
});

test("manual fallback works with no profiles and TikTok still requires explicit choices", async () => {
  const db = memoryDb();
  const ep = episode();
  const blocked = await call(db, ep, "check", { channel: "tiktok" });
  assert.equal(blocked.ready, false);
  assert.ok(blocked.issues.includes("TikTok privacy is not selected."));
  assert.ok(
    blocked.issues.includes(
      "Choose TikTok comments, Duet and Stitch explicitly.",
    ),
  );
  assert.ok(blocked.reminders.some((text) => /manual/i.test(text)));
  const missing = preflight({
    episode: ep,
    settings: blankSettings(),
    now: NOW,
  });
  assert.equal(missing.ready, false);
  assert.ok(missing.issues.includes("No account selected."));
  assert.ok(missing.reminders.some((text) => /manually/i.test(text)));
});

test("TikTok, Instagram, YouTube and X enforce recorded destination rules", async () => {
  const db = memoryDb();
  const ep = episode();
  const tiktok = await create(db, ep, {
    commentsDisabled: true,
    audited: false,
  });
  await call(db, ep, "destination", {
    version: tiktok.version,
    channel: "tiktok",
    accountId: tiktok.accounts[0].id,
    settings: {
      ...readySettings("tiktok"),
      comments: true,
      privacy: "PUBLIC_TO_EVERYONE",
    },
  });
  const tiktokCheck = await call(db, ep, "check", { channel: "tiktok" });
  assert.equal(tiktokCheck.ready, false);
  assert.ok(
    tiktokCheck.issues.includes("This TikTok account does not allow comments."),
  );

  const instagram = await create(db, ep, {
    channel: "instagram",
    label: "Personal IG",
    route: "buffer",
    accountType: "personal",
    permissions: "granted",
  });
  await call(db, ep, "destination", {
    version: instagram.version,
    channel: "instagram",
    accountId: instagram.accounts.find((item) => item.channel === "instagram")
      .id,
    settings: readySettings("instagram"),
  });
  const ig = await call(db, ep, "check", {
    channel: "instagram",
    bytes: 12,
    pending: 0,
  });
  assert.equal(ig.ready, false);
  assert.ok(ig.issues.some((text) => /professional/.test(text)));
  assert.ok(ig.reminders.some((text) => /manually/.test(text)));

  const youtube = await create(db, ep, {
    channel: "youtube",
    label: "Studio channel",
    route: "direct",
    permissions: "granted",
    remainingQuota: 4,
  });
  await call(db, ep, "destination", {
    version: youtube.version,
    channel: "youtube",
    accountId: youtube.accounts.find((item) => item.channel === "youtube").id,
    settings: blankSettings(),
  });
  const yt = await call(db, ep, "check", { channel: "youtube" });
  assert.equal(yt.ready, false);
  assert.ok(yt.issues.includes("YouTube privacy is not selected."));
  assert.ok(
    yt.issues.includes("YouTube audience (made for kids) is not selected."),
  );
  assert.ok(
    yt.issues.includes(
      "YouTube synthetic or altered content disclosure is not selected.",
    ),
  );

  const x = await create(db, ep, {
    channel: "x",
    label: "Studio X",
    route: "direct",
    permissions: "granted",
  });
  await call(db, ep, "destination", {
    version: x.version,
    channel: "x",
    accountId: x.accounts.find((item) => item.channel === "x").id,
    settings: readySettings("x"),
  });
  const paid = await call(db, ep, "check", { channel: "x" });
  assert.equal(paid.ready, false);
  assert.ok(paid.issues.some((text) => /paid and disabled/.test(text)));
});

test("Buffer rehearsal blocks the eleventh pending post, files over 100 MB, and unknown or expired permissions", async () => {
  const db = memoryDb();
  const ep = episode();
  const created = await create(db, ep, {
    channel: "instagram",
    label: "Pro IG",
    route: "buffer",
    accountType: "professional",
    permissions: "granted",
  });
  const id = created.accounts[0].id;
  await call(db, ep, "destination", {
    version: created.version,
    channel: "instagram",
    accountId: id,
    settings: readySettings("instagram"),
  });

  const tenth = preflight({
    account: created.accounts[0],
    episode: ep,
    settings: readySettings("instagram"),
    bytes: 100 * MIB,
    pending: 9,
    now: NOW,
  });
  assert.equal(tenth.ready, true);

  const eleventh = preflight({
    account: created.accounts[0],
    episode: ep,
    settings: readySettings("instagram"),
    bytes: 100 * MIB,
    pending: 10,
    now: NOW,
  });
  assert.equal(eleventh.ready, false);
  assert.ok(eleventh.issues.some((text) => /pending/.test(text)));

  const oversized = preflight({
    account: created.accounts[0],
    episode: ep,
    settings: readySettings("instagram"),
    bytes: 101 * MIB,
    pending: 0,
    now: NOW,
  });
  assert.equal(oversized.ready, false);
  assert.ok(
    oversized.issues.some(
      (text) =>
        /100/.test(text) || /104857600/.test(text) || /bytes/.test(text),
    ),
  );

  const unknown = preflight({
    account: { ...created.accounts[0], permissions: "unknown" },
    episode: ep,
    settings: readySettings("instagram"),
    bytes: 12,
    pending: 0,
    now: NOW,
  });
  assert.equal(unknown.ready, false);
  assert.ok(unknown.issues.some((text) => /unknown/.test(text)));

  const expired = preflight({
    account: {
      ...created.accounts[0],
      permissions: "granted",
      permissionsExpireAt: "2026-12-01T00:00:00.000Z",
    },
    episode: ep,
    settings: readySettings("instagram"),
    bytes: 12,
    pending: 0,
    now: NOW,
  });
  assert.equal(expired.ready, false);
  assert.ok(expired.issues.some((text) => /expired/.test(text)));

  const manual = preflight({
    account: {
      ...created.accounts[0],
      route: "manual",
      permissions: "unknown",
    },
    episode: ep,
    settings: readySettings("instagram"),
    now: NOW,
  });
  assert.equal(manual.ready, true);
  assert.ok(manual.reminders.some((text) => /Manual delivery/.test(text)));
});

test("preflight keeps other destinations independent and configurable limits come from the profile", async () => {
  const ep = episode({
    outputs: {
      tiktok: output({ approved: false }),
      youtube: output(),
      x: output({ post: "Saved the new cut and restored yesterday." }),
      instagram: output(),
    },
  });
  const tiktok = preflight({
    account: {
      id: randomUUID(),
      channel: "tiktok",
      label: "TT",
      route: "manual",
      active: true,
      permissions: "unknown",
      permissionsExpireAt: null,
      accountType: "unknown",
      privacyOptions: [],
      commentsDisabled: false,
      duetDisabled: false,
      stitchDisabled: false,
      maxDurationSec: 5,
      maxBytes: null,
      maxPending: null,
      remainingQuota: null,
      audited: false,
      nativeFinish: true,
    },
    episode: ep,
    settings: readySettings("tiktok"),
    now: NOW,
  });
  assert.equal(tiktok.ready, false);
  assert.ok(tiktok.issues.includes("Approve TikTok before delivery."));
  assert.ok(tiktok.issues.some((text) => /duration/.test(text)));
  assert.ok(tiktok.reminders.some((text) => /native effects/.test(text)));

  const youtube = preflight({
    account: {
      id: randomUUID(),
      channel: "youtube",
      label: "YT",
      route: "manual",
      active: true,
      permissions: "unknown",
      maxDurationSec: null,
      nativeFinish: false,
      privacyOptions: [],
    },
    episode: ep,
    settings: readySettings("youtube"),
    now: NOW,
  });
  assert.equal(youtube.ready, true);
});

test("calendar-shaped manual rehearsals and incomplete stored profiles stay compatible", async () => {
  const db = memoryDb();
  const ep = episode({
    outputs: {
      tiktok: output(),
      youtube: output(),
      x: output({ post: "Saved the new cut and restored yesterday." }),
      instagram: output({ post: "" }),
    },
  });
  const ig = {
    id: randomUUID(),
    channel: "instagram",
    label: "instagram desk",
    route: "manual",
    active: true,
  };
  db.write("accounts", "global", 0, { accounts: [ig] });
  const state = await call(db, ep, "read");
  assert.equal(state.accounts[0].permissions, "unknown");
  assert.equal(state.destinations.instagram.settings.privacy, "");

  const calendarSettings = {
    privacy: "private",
    comments: false,
    duet: false,
    stitch: false,
    madeForKids: false,
    disclosure: false,
    nativeFinish: false,
  };
  const instagram = preflight({
    account: ig,
    episode: ep,
    settings: calendarSettings,
    bytes: null,
    pending: 0,
    now: NOW,
  });
  assert.equal(instagram.ready, true, instagram.issues.join(" "));

  const tiktok = preflight({
    account: {
      id: randomUUID(),
      channel: "tiktok",
      label: "tiktok desk",
      route: "manual",
      active: true,
    },
    episode: ep,
    settings: calendarSettings,
    bytes: null,
    pending: 0,
    now: NOW,
  });
  assert.equal(tiktok.ready, true, tiktok.issues.join(" "));

  const bufferUnknownSize = preflight({
    account: {
      id: randomUUID(),
      channel: "instagram",
      label: "Pro IG",
      route: "buffer",
      active: true,
      permissions: "granted",
      accountType: "professional",
    },
    episode: ep,
    settings: calendarSettings,
    bytes: null,
    pending: 0,
    now: NOW,
  });
  assert.equal(
    bufferUnknownSize.ready,
    true,
    bufferUnknownSize.issues.join(" "),
  );
  assert.ok(
    bufferUnknownSize.reminders.some((text) =>
      /File size is unknown/.test(text),
    ),
  );
});
