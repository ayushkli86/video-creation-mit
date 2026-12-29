import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { handle } from "../src/workspace/brand.js";
import {
  frameColors,
  previewStyle,
} from "../studio/workspace/brand-preview.js";

const NOW = "2026-12-27T13:00:00.000Z";
const owner = { id: "local", role: "owner" };
const editor = { id: "ed", role: "editor" };
const reviewer = { id: "rev", role: "reviewer" };

function memoryDb() {
  const data = new Map();
  const key = (section, scope) => `${section}\0${scope}`;
  const clone = (value) => (value == null ? value : structuredClone(value));
  return {
    writes: [],
    read(section, scope) {
      const row = data.get(key(section, scope));
      return row
        ? { version: row.version, value: clone(row.value) }
        : { version: 0, value: null };
    },
    write(section, scope, expectedVersion, value) {
      this.writes.push({ section, scope, expectedVersion });
      const current = this.read(section, scope);
      if (current.version !== expectedVersion) {
        throw Object.assign(
          Error("Brand data changed. Reload and try again."),
          { httpStatus: 409 },
        );
      }
      const next = { version: expectedVersion + 1, value: clone(value) };
      data.set(key(section, scope), next);
      return { version: next.version, value: clone(next.value) };
    },
    list(section) {
      const rows = [];
      for (const [id, row] of data) {
        const [name, scope] = id.split("\0");
        if (name === section)
          rows.push({ scope, version: row.version, value: clone(row.value) });
      }
      return rows;
    },
    transaction(fn) {
      return fn();
    },
  };
}

function output(overrides = {}) {
  return {
    title: "Hello",
    post: "Post text",
    titleFrames: 90,
    x: 0.5,
    y: 0.24,
    fit: "cover",
    focusX: 0.5,
    focusY: 0.5,
    captions: true,
    approved: false,
    ...overrides,
  };
}

function episode(id = randomUUID(), overrides = {}) {
  return {
    id,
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
    cues: [{ start: 0, end: 75, text: "Hello world" }],
    outputs: {
      tiktok: output(),
      youtube: output(),
      x: output(),
      instagram: output(),
    },
    ...overrides,
  };
}

function call(db, ep, action, input = {}, actor = owner) {
  return handle({ action, input, episode: ep, actor, db, now: NOW });
}

async function createProfile(db, ep, name, actor = owner) {
  const current = await call(db, ep, "read", {}, actor);
  return call(
    db,
    ep,
    "create",
    { version: current.version, episodeVersion: current.episodeVersion, name },
    actor,
  );
}

test("read is empty, read-only and does not mutate the episode", async () => {
  const db = memoryDb();
  const ep = episode();
  const before = structuredClone(ep);
  const first = await call(db, ep, "read");
  assert.equal(first.version, 0);
  assert.equal(first.episodeVersion, 0);
  assert.deepEqual(first.profiles, []);
  assert.equal(first.activeId, null);
  assert.equal(first.resolved, null);
  assert.deepEqual(first.audit, []);
  assert.equal(db.read("brand", "global").version, 0);
  assert.equal(db.writes.length, 0);
  assert.deepEqual(ep, before);
});

test("creates isolated persistent profiles and selects one for the episode", async () => {
  const db = memoryDb();
  const ep = episode();
  const created = await createProfile(db, ep, "Northwind");
  assert.equal(created.profiles.length, 1);
  assert.equal(created.profiles[0].name, "Northwind");
  assert.equal(created.activeId, created.profiles[0].id);
  assert.equal(created.profileId, created.profiles[0].id);
  assert.deepEqual(created.profiles[0].colors, ["#ffffff", "#080a10"]);
  assert.equal(created.profiles[0].font, "Studio");
  const stored = db.read("brand", "global").value;
  assert.equal(stored.profiles[0].name, "Northwind");
  assert.ok(Array.isArray(stored.profiles[0].terms));
  assert.ok(Array.isArray(stored.profiles[0].banned));
  const again = await call(db, ep, "read");
  assert.equal(again.resolved.name, "Northwind");
});

test("CAS rejects a stale version and leaves the winner intact", async () => {
  const db = memoryDb();
  const ep = episode();
  const created = await createProfile(db, ep, "Alpha");
  await assert.rejects(
    () => call(db, ep, "create", { version: 0, name: "Stale" }),
    (error) => error.httpStatus === 409,
  );
  await assert.rejects(
    () =>
      call(db, ep, "save", {
        version: created.version - 1,
        episodeVersion: created.episodeVersion,
        id: created.profiles[0].id,
        scope: "future",
        name: "Alpha",
        logo: "",
        tone: "Calm",
        colors: ["#ffffff", "#080a10"],
        font: "Studio",
        terms: [],
        banned: [],
      }),
    (error) => error.httpStatus === 409,
  );
  const latest = await call(db, ep, "read");
  assert.equal(latest.profiles.length, 1);
  assert.equal(latest.profiles[0].name, "Alpha");
});

test("validates colors, fonts, paths, tokens and unknown fields", async () => {
  const db = memoryDb();
  const ep = episode();
  const created = await createProfile(db, ep, "Alpha");
  const id = created.profiles[0].id;
  const base = {
    version: created.version,
    episodeVersion: created.episodeVersion,
    id,
    scope: "future",
    name: "Alpha",
    logo: "",
    tone: "",
    colors: ["#ffffff", "#080a10"],
    font: "Studio",
    terms: [],
    banned: [],
  };
  for (const patch of [
    { colors: ["red"] },
    { colors: ["#fff"] },
    { font: "Comic Sans" },
    { logo: "/tmp/logo.png" },
    { logo: "https://cdn.example/logo.png" },
    { name: "sk-secret-token" },
    { tone: "Bearer abc" },
    { extra: true },
  ]) {
    await assert.rejects(() => call(db, ep, "save", { ...base, ...patch }));
  }
  await assert.rejects(() =>
    call(db, ep, "save", { ...base, version: undefined, scope: "future" }),
  );
  await assert.rejects(() => call(db, ep, "explode", {}));
  const latest = await call(db, ep, "read");
  assert.equal(latest.profiles[0].tone, "");
  assert.equal(latest.profiles[0].logo, "");
});

test("isolates brands, episode overrides and other episodes", async () => {
  const db = memoryDb();
  const first = episode();
  const second = episode();
  let state = await createProfile(db, first, "Alpha");
  state = await createProfile(db, first, "Beta");
  const alpha = state.profiles.find((profile) => profile.name === "Alpha");
  const beta = state.profiles.find((profile) => profile.name === "Beta");

  state = await call(db, first, "save", {
    version: state.version,
    episodeVersion: state.episodeVersion,
    id: alpha.id,
    scope: "future",
    name: "Alpha",
    logo: "Primary mark",
    tone: "Direct",
    colors: ["#ae9bff", "#0b0b11"],
    font: "Mono",
    terms: ["Video Creation"],
    banned: ["synergy"],
  });
  const betaAfter = state.profiles.find((profile) => profile.id === beta.id);
  assert.equal(betaAfter.tone, "");
  assert.deepEqual(betaAfter.colors, ["#ffffff", "#080a10"]);
  assert.equal(betaAfter.font, "Studio");

  const other = await call(db, second, "read");
  assert.equal(other.profileId, null);
  assert.equal(other.resolved.id, alpha.id);

  state = await call(db, first, "select", {
    episodeVersion: state.episodeVersion,
    profileId: alpha.id,
  });
  state = await call(db, first, "save", {
    episodeVersion: state.episodeVersion,
    id: alpha.id,
    scope: "episode",
    name: "Alpha local",
    logo: "Primary mark",
    tone: "Quiet",
    colors: ["#62e7f5", "#14151e"],
    font: "Studio",
    terms: ["Video Creation"],
    banned: ["synergy"],
  });
  assert.equal(state.resolved.name, "Alpha local");
  assert.equal(
    state.profiles.find((profile) => profile.id === alpha.id).name,
    "Alpha",
  );
  const secondAfter = await call(db, second, "read");
  assert.equal(secondAfter.resolved.name, "Alpha");
  assert.equal(secondAfter.override, null);

  const future = await call(db, first, "save", {
    version: state.version,
    episodeVersion: state.episodeVersion,
    id: alpha.id,
    scope: "future",
    name: "Alpha future",
    logo: "Primary mark",
    tone: "Direct",
    colors: ["#ae9bff", "#0b0b11"],
    font: "Mono",
    terms: ["Video Creation"],
    banned: ["synergy"],
  });
  assert.equal(future.override, null);
  assert.equal(future.resolved.name, "Alpha future");
  assert.equal((await call(db, second, "read")).resolved.name, "Alpha future");
});

test("audits titles, captions and posts without changing approved work", async () => {
  const db = memoryDb();
  const ep = episode(randomUUID(), {
    name: "Demo synergy",
    cues: [
      { start: 0, end: 40, text: "Use video creation today" },
      { start: 40, end: 80, text: "Keep the cut" },
    ],
    outputs: {
      tiktok: output({ title: "Hello", post: "A quiet post", approved: true }),
      youtube: output({ title: "Hello", post: "A quiet post" }),
      x: output({ title: "Hello", post: "A quiet post" }),
      instagram: output({ title: "Launch synergy", post: "Ship synergy now" }),
    },
  });
  const before = structuredClone(ep);
  let state = await createProfile(db, ep, "Alpha");
  state = await call(db, ep, "save", {
    version: state.version,
    episodeVersion: state.episodeVersion,
    id: state.profiles[0].id,
    scope: "future",
    name: "Alpha",
    logo: "",
    tone: "Direct",
    colors: ["#ffffff", "#080a10"],
    font: "Studio",
    terms: ["Video Creation"],
    banned: ["synergy"],
  });
  const kinds = state.audit.map(
    (item) => `${item.kind}:${item.field}:${item.term}`,
  );
  assert.ok(kinds.includes("banned:name:synergy"));
  assert.ok(kinds.includes("banned:title:synergy"));
  assert.ok(kinds.includes("banned:post:synergy"));
  assert.ok(kinds.includes("dictionary:caption:Video Creation"));
  assert.deepEqual(ep, before);
  assert.equal(ep.outputs.tiktok.approved, true);
  assert.equal(ep.revision, 0);
});

test("reviewers can read and cannot write; editors can write", async () => {
  const db = memoryDb();
  const ep = episode();
  await createProfile(db, ep, "Alpha");
  const seen = await call(db, ep, "read", {}, reviewer);
  assert.equal(seen.canEdit, false);
  assert.equal(seen.profiles[0].name, "Alpha");
  await assert.rejects(
    () =>
      call(db, ep, "create", { version: seen.version, name: "Nope" }, reviewer),
    (error) => error.httpStatus === 403,
  );
  const edited = await createProfile(db, ep, "Beta", editor);
  assert.equal(edited.profiles.length, 2);
});

test("writes stay in the brand section and delete clears matching episode selections", async () => {
  const db = memoryDb();
  const first = episode();
  const second = episode();
  let state = await createProfile(db, first, "Alpha");
  const alpha = state.profiles[0].id;
  await call(db, second, "select", {
    episodeVersion: (await call(db, second, "read")).episodeVersion,
    profileId: alpha,
  });
  state = await call(db, first, "delete", {
    version: state.version,
    id: alpha,
  });
  assert.deepEqual(state.profiles, []);
  assert.equal(state.activeId, null);
  assert.equal((await call(db, second, "read")).profileId, null);
  assert.ok(db.writes.every((entry) => entry.section === "brand"));
});
test("sampled colors come from the crop, merge similar pixels and ignore transparent padding", () => {
  assert.deepEqual(frameColors([0, 0, 0, 0]), []);
  const pixels = [0, 0, 0, 255, 1, 1, 1, 255, 255, 255, 255, 255, 254, 0, 0, 0];
  assert.deepEqual(frameColors(pixels), ["#ffffff", "#010101"]);
  const hues = Array.from({ length: 64 }, (_, i) => [
    i * 4,
    255 - i * 4,
    (i * 39) % 256,
    255,
  ]).flat();
  const colors = frameColors(hues);
  assert.equal(colors.length, 6);
  assert.equal(new Set(colors).size, 6);
  assert.deepEqual(frameColors(hues), colors);
});

test("creating a sampled profile uses one validated write per scope and leaves video opacity intact", async () => {
  const db = memoryDb(),
    ep = episode();
  const before = structuredClone(ep);
  const input = {
    name: "Dawn",
    version: 0,
    episodeVersion: 0,
    font: "Mono",
    colors: ["#FECCA0", "#101828"],
  };
  await assert.rejects(
    call(db, ep, "create", { ...input, colors: ["invalid"] }),
  );
  await assert.rejects(call(db, ep, "create", { ...input, font: "unknown" }));
  assert.equal(db.writes.length, 0);
  const { resolved } = await call(db, ep, "create", input);
  assert.equal(db.writes.length, 2);
  assert.deepEqual(resolved.colors, ["#fecca0", "#101828"]);
  assert.deepEqual(
    previewStyle(resolved, { style: { backgroundOpacity: 0 } }),
    {
      color: "#fecca0",
      backing: "#101828",
      font: "Mono",
      backgroundOpacity: 0,
    },
  );
  assert.deepEqual(ep, before);
});
