import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { handle } from "../src/workspace/speech.js";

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

function peaksFor(frames, cues, quiet = 0.01, loud = 0.7) {
  const n = Math.min(frames, 72);
  const peaks = Array.from({ length: n }, () => quiet);
  for (const cue of cues) {
    const from = Math.floor((cue.start * n) / frames);
    const to = Math.max(from + 1, Math.ceil((cue.end * n) / frames));
    for (let i = from; i < to && i < n; i++) peaks[i] = loud;
  }
  return peaks;
}

function output(fields = {}) {
  return {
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
    ...fields,
  };
}

function episode(overrides = {}) {
  const cues = overrides.cues ?? [
    { start: 0, end: 40, text: "I will not delete the cut." },
    { start: 80, end: 120, text: "Turn it into a knot." },
    { start: 160, end: 200, text: "Turn it into a knot." },
    { start: 240, end: 280, text: "Here is the recovered cut." },
    { start: 310, end: 340, text: "Ask Jon to save this version." },
  ];
  const frames = overrides.source?.frames ?? 360;
  const source = {
    name: "sample.mp4",
    width: 1280,
    height: 720,
    frames,
    hasAudio: true,
    peaks: peaksFor(frames, cues),
    ...overrides.source,
  };
  return {
    id: randomUUID(),
    revision: 0,
    name: "Demo",
    source,
    starts: [0, 80, 160],
    opening: 0,
    end: frames,
    cues,
    outputs: {
      tiktok: output(),
      youtube: output(),
      x: output(),
      instagram: output({
        title: "Jon recovered the cut",
        post: "Ask Jon before you export.",
      }),
    },
    ...overrides,
    source,
    cues,
  };
}

function call(db, ep, action, input = {}, actor = owner, now = NOW) {
  return handle({ action, input, episode: ep, actor, db, now });
}

function overlapsCue(range, cues) {
  return cues.some((cue) => range.start < cue.end && cue.start < range.end);
}

test("read flags silences, repeats and three sourced starts without writing", async () => {
  const db = memoryDb();
  const ep = episode();
  const frozen = structuredClone(ep);
  const state = await call(db, ep, "read", {}, reviewer);
  assert.equal(state.version, 0);
  assert.equal(db.writes.length, 0);
  assert.deepEqual(ep, frozen);
  assert.equal(state.startsReady, true);
  assert.equal(state.starts.length, 3);
  for (const start of state.starts) {
    const cue = ep.cues.find((item) => item.start === start.start);
    assert.ok(cue);
    assert.equal(start.line, cue.text);
    assert.match(start.reason, /Source line/);
  }
  assert.equal(
    state.repeats.filter((item) => item.phrase === "Turn it into a knot.")
      .length,
    1,
  );
  assert.equal(
    state.repeats.find((item) => item.phrase === "Turn it into a knot.").count,
    2,
  );
  assert.ok(state.silences.length >= 2);
  for (const silence of state.silences) {
    assert.equal(
      Number.isInteger(silence.start) && Number.isInteger(silence.end),
      true,
    );
    assert.ok(silence.start < silence.end);
    assert.ok(silence.start >= state.cut.start && silence.end <= state.cut.end);
    assert.equal(overlapsCue(silence, ep.cues), false);
    assert.ok(silence.end - silence.start >= 15);
  }
  const negation = ep.cues[0];
  assert.equal(
    state.silences.some(
      (silence) =>
        silence.start < negation.end + 10 && silence.end > negation.start,
    ),
    false,
  );
  assert.equal(state.canRemove, false);
  assert.equal(state.skipPlan, null);
});

test("loud gaps, missing captions and missing peaks stay insufficient", async () => {
  const db = memoryDb();
  const spoken = episode();
  spoken.source.peaks = spoken.source.peaks.map(() => 0.6);
  const loud = await call(db, spoken, "read");
  assert.deepEqual(loud.silences, []);

  const bare = episode({
    cues: [],
    source: { peaks: Array.from({ length: 36 }, () => 0) },
  });
  const noCues = await call(db, bare, "read");
  assert.deepEqual(noCues.silences, []);
  assert.deepEqual(noCues.starts, []);
  assert.equal(noCues.startsReady, false);
  assert.ok(noCues.insufficient.some((note) => /caption/i.test(note)));

  const mute = episode({ source: { hasAudio: false, peaks: [] } });
  const silent = await call(db, mute, "read");
  assert.deepEqual(silent.silences, []);
  assert.ok(silent.insufficient.some((note) => /audio|peak/i.test(note)));

  const one = episode({
    cues: [{ start: 10, end: 50, text: "Only one opening line here." }],
  });
  const few = await call(db, one, "read");
  assert.equal(few.starts.length, 1);
  assert.equal(few.startsReady, false);
  assert.ok(few.insufficient.some((note) => /three/i.test(note)));
});

test("preview replaces one name and suggests post corrections without writing", async () => {
  const db = memoryDb();
  const ep = episode();
  const preview = await call(
    db,
    ep,
    "preview",
    { find: "Jon", replace: "John" },
    editor,
  );
  assert.equal(db.writes.length, 0);
  assert.equal(preview.changes.length, 1);
  assert.equal(preview.changes[0].before, "Ask Jon to save this version.");
  assert.equal(preview.changes[0].after, "Ask John to save this version.");
  assert.equal(preview.cues.at(-1).text, "Ask John to save this version.");
  assert.ok(
    preview.posts.some(
      (item) => item.channel === "instagram" && item.field === "title",
    ),
  );
  assert.ok(
    preview.posts.some(
      (item) => item.channel === "instagram" && item.field === "post",
    ),
  );
  const partial = await call(db, ep, "preview", {
    find: "Jo",
    replace: "John",
  });
  assert.equal(partial.changes.length, 0);
});

test("review persists only proposed silences and plans skips after confirm", async () => {
  const db = memoryDb();
  const ep = episode({ skips: [{ start: 350, end: 358 }] });
  const first = await call(db, ep, "read");
  assert.ok(first.silences.length);
  const chosen = first.silences
    .slice(0, 1)
    .map(({ start, end }) => ({ start, end }));
  await assert.rejects(
    () =>
      call(
        db,
        ep,
        "review",
        { version: 0, revision: 0, silences: chosen },
        editor,
      ),
    /confirm|Invalid/i,
  );
  await assert.rejects(
    () =>
      call(
        db,
        ep,
        "review",
        {
          version: 0,
          revision: 0,
          silences: [{ start: 0, end: 20 }],
          confirm: true,
        },
        editor,
      ),
    /proposed|silence/i,
  );
  const reviewed = await call(
    db,
    ep,
    "review",
    { version: 0, revision: 0, silences: chosen, confirm: true },
    reviewer,
  );
  assert.equal(reviewed.version, 1);
  assert.deepEqual(reviewed.reviewed, chosen);
  assert.equal(reviewed.canRemove, true);
  assert.deepEqual(
    reviewed.skipPlan[0].start <= reviewed.skipPlan.at(-1).start,
    true,
  );
  assert.ok(
    reviewed.skipPlan.some((range) => range.start === 350 && range.end === 358),
  );
  for (let i = 1; i < reviewed.skipPlan.length; i++) {
    assert.ok(reviewed.skipPlan[i].start >= reviewed.skipPlan[i - 1].end);
  }
  for (const range of reviewed.skipPlan) {
    assert.equal(overlapsCue(range, ep.cues), false);
  }
  await assert.rejects(
    () =>
      call(
        db,
        ep,
        "review",
        { version: 0, revision: 0, silences: chosen, confirm: true },
        editor,
      ),
    (error) => error.httpStatus === 409,
  );
});

test("restore returns remaining skips and rejects unknown ranges", async () => {
  const db = memoryDb();
  const ep = episode({
    skips: [
      { start: 50, end: 70 },
      { start: 350, end: 358 },
    ],
  });
  const plan = await call(db, ep, "restore", { start: 50, end: 70 }, editor);
  assert.deepEqual(plan.skips, [{ start: 350, end: 358 }]);
  assert.equal(db.writes.length, 0);
  await assert.rejects(
    () => call(db, ep, "restore", { start: 1, end: 2 }),
    /skipped range/i,
  );
});

test("rejects bad actors, secrets, stale revisions and unknown actions", async () => {
  const db = memoryDb();
  const ep = episode();
  await assert.rejects(() => call(db, ep, "explode"), /Unknown speech action/);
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
    /actor/i,
  );
  await assert.rejects(
    () => call(db, ep, "preview", { find: "/tmp/secret", replace: "John" }),
    /path|name/i,
  );
  await assert.rejects(
    () =>
      call(db, ep, "preview", { find: "Jon", replace: "John", extra: true }),
    /Invalid|name/i,
  );
  const state = await call(db, ep, "read");
  await assert.rejects(
    () =>
      call(
        db,
        ep,
        "review",
        {
          version: state.version,
          revision: 9,
          silences: [],
          confirm: true,
        },
        editor,
      ),
    (error) => error.httpStatus === 409,
  );
});

test("silences stay inside a later opening and skipPlan stays in the active cut", async () => {
  const db = memoryDb();
  const ep = episode({
    opening: 1,
    starts: [0, 80, 160],
    skips: [{ start: 50, end: 70 }],
  });
  const state = await call(db, ep, "read");
  assert.equal(state.cut.start, 80);
  assert.ok(
    state.silences.every((range) => range.start >= 80 && range.end <= ep.end),
  );
  const chosen = state.silences
    .slice(0, 1)
    .map(({ start, end }) => ({ start, end }));
  const reviewed = await call(db, ep, "review", {
    version: 0,
    revision: 0,
    silences: chosen,
    confirm: true,
  });
  assert.ok(
    reviewed.skipPlan.some((range) => range.start === 50 && range.end === 70),
  );
  assert.ok(
    reviewed.skipPlan
      .filter((range) => !(range.start === 50 && range.end === 70))
      .every((range) => range.start >= 80 && range.end <= ep.end),
  );
});

test("existing skips inside a later silence are not proposed again", async () => {
  const db = memoryDb();
  const base = episode();
  const first = await call(db, base, "read");
  const skip = first.silences[0];
  const ep = episode({
    id: base.id,
    skips: [{ start: skip.start, end: skip.end }],
  });
  const state = await call(db, ep, "read");
  assert.equal(
    state.silences.some(
      (range) => range.start === skip.start && range.end === skip.end,
    ),
    false,
  );
  assert.deepEqual(state.skips, [{ start: skip.start, end: skip.end }]);
});

function installDom() {
  class Node {
    constructor(tag) {
      this.tagName = String(tag).toUpperCase();
      this.children = [];
      this.attributes = {};
      this.className = "";
      this.style = { setProperty() {} };
      this.dataset = {};
      this.value = "";
      this.checked = false;
      this.disabled = false;
      this.type = "text";
      this.onchange = null;
      this.onclick = null;
      this.maxLength = 0;
    }
    append(...nodes) {
      this.children.push(...nodes);
    }
    replaceChildren(...nodes) {
      this.children = [...nodes];
    }
    setAttribute(name, value) {
      this.attributes[name] = value;
    }
  }
  globalThis.document = {
    createElement: (tag) => new Node(tag),
    getElementById: () => new Node("div"),
    querySelectorAll: () => [],
  };
}

function walk(node, visit) {
  visit(node);
  if (!node || typeof node === "string") return;
  for (const child of node.children || []) walk(child, visit);
}

function textOf(node) {
  if (typeof node === "string") return node;
  return (node?.children || []).map(textOf).join(" ");
}

function findButton(host, label) {
  let found = null;
  walk(host, (node) => {
    if (node?.tagName === "BUTTON" && textOf(node).includes(label))
      found = node;
  });
  return found;
}

test("mount renders findings and applies edits only after explicit actions", async () => {
  installDom();
  const { mount } = await import("../studio/workspace/speech.js");
  const db = memoryDb();
  const ep = episode();
  const edits = [];
  const seeks = [];
  const host = document.createElement("div");
  const ctx = {
    episode: ep,
    channel: "instagram",
    frame: 0,
    role: "editor",
    signal: new AbortController().signal,
    request: (action, input) => call(db, ep, action, input, editor),
    edit: async (operations) => {
      edits.push(operations);
      return ep;
    },
    seek: (frame) => seeks.push(frame),
    open() {},
    close() {},
    notify() {},
  };
  await mount(host, ctx);
  const rendered = textOf(host);
  assert.match(rendered, /Speech/);
  assert.match(rendered, /Turn it into a knot/);
  assert.match(rendered, /I will not delete the cut/);
  assert.equal(edits.length, 0);

  findButton(host, "Seek").onclick();
  assert.equal(seeks.length, 1);

  await findButton(host, "Apply these starts").onclick();
  assert.deepEqual(edits[0], [{ type: "cut", starts: [0, 80, 160] }]);

  const inputs = [];
  walk(host, (node) => {
    if (node?.tagName === "INPUT" && node.type === "text") inputs.push(node);
  });
  inputs[0].value = "Jon";
  inputs[1].value = "John";
  await findButton(host, "Preview replacement").onclick();
  assert.match(textOf(host), /Ask John to save this version/);
  assert.equal(edits.length, 1);
  await findButton(host, "Apply caption corrections").onclick();
  assert.equal(edits[1][0].type, "captions");
  assert.equal(edits[1][0].cues.at(-1).text, "Ask John to save this version.");

  const checks = [];
  walk(host, (node) => {
    if (node?.tagName === "INPUT" && node.type === "checkbox")
      checks.push(node);
  });
  assert.ok(checks.length);
  checks[0].checked = true;
  checks[0].onchange();
  await findButton(host, "Review selected silences").onclick();
  assert.equal(edits.length, 2);
  await findButton(host, "Remove reviewed silences").onclick();
  assert.equal(edits[2][0].type, "cut");
  assert.ok(Array.isArray(edits[2][0].skips));
  assert.ok(edits[2][0].skips.length);
  for (const range of edits[2][0].skips) {
    assert.equal(overlapsCue(range, ep.cues), false);
  }
});

test("reviewer mount can seek and preview but cannot apply edits", async () => {
  installDom();
  const { mount } = await import("../studio/workspace/speech.js");
  const db = memoryDb();
  const ep = episode({ skips: [{ start: 350, end: 358 }] });
  const edits = [];
  const host = document.createElement("div");
  await mount(host, {
    episode: ep,
    channel: "instagram",
    frame: 12,
    role: "reviewer",
    signal: new AbortController().signal,
    request: (action, input) => call(db, ep, action, input, reviewer),
    edit: async (operations) => {
      edits.push(operations);
      return ep;
    },
    seek() {},
    open() {},
    close() {},
    notify() {},
  });
  assert.equal(findButton(host, "Apply these starts"), null);
  assert.equal(findButton(host, "Remove reviewed silences"), null);
  assert.equal(findButton(host, "Restore"), null);
  assert.ok(findButton(host, "Seek"));
  assert.equal(edits.length, 0);
});
