import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handle } from "../src/workspace/copy.js";
import { openWorkspace } from "../src/workspace/db.js";

const NOW = "2026-12-27T13:52:00.000Z";
const owner = { id: "owner-1", role: "owner" };
const editor = { id: "editor-1", role: "editor" };
const reviewer = { id: "reviewer-1", role: "reviewer" };
const CHANNELS = ["instagram", "tiktok", "youtube", "x"];

function output(approved = false) {
  return {
    title: "Hold",
    post: "",
    titleFrames: 90,
    x: 0.5,
    y: 0.24,
    fit: "cover",
    focusX: 0.5,
    focusY: 0.5,
    captions: true,
    approved,
  };
}

function episode(overrides = {}) {
  return {
    id: randomUUID(),
    revision: 1,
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
    opening: 1,
    end: 300,
    cues: [
      { start: 0, end: 25, text: "Outside before the cut." },
      { start: 30, end: 80, text: "Marta does not skip the first curve." },
      { start: 90, end: 140, text: "Turn it into a knot." },
      { start: 150, end: 200, text: "Keep the Orbit name on screen." },
      { start: 210, end: 260, text: "Bring it back to the first frame." },
      { start: 310, end: 350, text: "Outside after the cut." },
    ],
    outputs: {
      instagram: output(),
      tiktok: output(),
      youtube: output(),
      x: output(),
    },
    ...overrides,
  };
}

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "vc-copy-"));
  const db = openWorkspace(join(root, "data"));
  t.after(() => {
    db.close();
    rmSync(root, { recursive: true, force: true });
  });
  return db;
}

function call(db, ep, action, input = {}, actor = owner, now = NOW) {
  return handle({ action, input, episode: ep, actor, db, now });
}

function combined(draft) {
  return (draft.title + " " + draft.post).trim();
}

test("read derives four distinct drafts from the active cut only", async (t) => {
  const db = fixture(t);
  const ep = episode();
  const data = await call(db, ep, "read");
  assert.equal(data.version, 0);
  assert.equal(data.persisted, false);
  assert.deepEqual(
    data.lines.map((line) => line.text),
    [
      "Marta does not skip the first curve.",
      "Turn it into a knot.",
      "Keep the Orbit name on screen.",
      "Bring it back to the first frame.",
    ],
  );
  const keys = new Set();
  for (const channel of CHANNELS) {
    const draft = data.drafts[channel];
    assert.ok(draft.title);
    assert.ok(draft.post);
    keys.add(draft.title + "\0" + draft.post);
    for (const item of data.suggestions[channel].support) {
      assert.ok(
        data.lines.some(
          (line) => line.start === item.start && line.text === item.text,
        ),
      );
    }
    assert.match(combined(draft), /Marta/);
    assert.match(combined(draft), /does not skip/);
    assert.match(combined(draft), /Orbit/);
    assert.doesNotMatch(combined(draft), /Outside/);
    assert.doesNotMatch(combined(draft), /viral|guaranteed|best ever/i);
  }
  assert.equal(keys.size, 4);
  assert.equal(data.flags.missingTranscript, false);
  assert.equal(data.flags.unknownDuration, false);
  assert.equal(data.duration.frames, 270);
  assert.equal(db.read("copy", ep.id).version, 0);
});

test("skips drop lines that fall entirely inside removed pauses", async (t) => {
  const db = fixture(t);
  const ep = episode({ skips: [{ start: 150, end: 200 }] });
  const data = await call(db, ep, "read");
  assert.deepEqual(
    data.lines.map((line) => line.text),
    [
      "Marta does not skip the first curve.",
      "Turn it into a knot.",
      "Bring it back to the first frame.",
    ],
  );
  for (const channel of CHANNELS) {
    assert.doesNotMatch(combined(data.drafts[channel]), /Orbit/);
    assert.match(combined(data.drafts[channel]), /does not skip/);
  }
  assert.equal(data.duration.frames, 220);
});

test("missing transcript and unknown duration are flagged", async (t) => {
  const db = fixture(t);
  const empty = episode({ cues: [] });
  const missing = await call(db, empty, "read");
  assert.equal(missing.flags.missingTranscript, true);
  assert.equal(missing.lines.length, 0);
  for (const channel of CHANNELS) {
    assert.equal(missing.drafts[channel].title, "");
    assert.equal(missing.drafts[channel].post, "");
  }

  const unknown = episode({
    source: {
      name: "sample.mp4",
      width: 1280,
      height: 720,
      hasAudio: true,
      peaks: [],
    },
  });
  const flagged = await call(db, unknown, "read");
  assert.equal(flagged.flags.unknownDuration, true);
  assert.equal(flagged.duration.seconds, null);
});

test("brand bans and terms stay isolated to the episode profile", async (t) => {
  const db = fixture(t);
  const ep = episode();
  const other = episode();
  const studio = randomUUID();
  const rival = randomUUID();
  db.write("brand", "global", 0, {
    profiles: [
      {
        id: studio,
        name: "Studio",
        tone: "plain",
        terms: ["Orbit"],
        banned: ["knot"],
      },
      {
        id: rival,
        name: "Rival",
        tone: "loud",
        terms: ["Marta"],
        banned: ["curve"],
      },
    ],
    activeId: studio,
  });
  db.write("brand", ep.id, 0, { profileId: rival, override: null });

  const data = await call(db, ep, "read");
  assert.equal(data.brand.name, "Rival");
  assert.deepEqual(data.brand.banned, ["curve"]);
  assert.ok(
    data.flags.banned.some(
      (item) => item.term === "curve" && item.field === "transcript",
    ),
  );
  for (const channel of CHANNELS) {
    assert.match(combined(data.drafts[channel]), /Marta/);
    assert.match(combined(data.drafts[channel]), /does not skip/);
  }
  assert.ok(
    data.flags.banned.some((item) => item.term === "curve" && item.channel),
  );

  const isolated = await call(db, other, "read");
  assert.equal(isolated.brand.name, "Studio");
  assert.ok(isolated.flags.banned.some((item) => item.term === "knot"));
  for (const channel of CHANNELS) {
    assert.doesNotMatch(combined(isolated.drafts[channel]), /\bknot\b/i);
    assert.match(combined(isolated.drafts[channel]), /Orbit/);
  }
});

test("save persists a private worksheet and rejects stale versions", async (t) => {
  const db = fixture(t);
  const ep = episode();
  const first = await call(db, ep, "read");
  const drafts = structuredClone(first.drafts);
  drafts.x.post = "Marta does not skip the first curve.";
  const saved = await call(
    db,
    ep,
    "save",
    {
      version: 0,
      proof: first.proof,
      drafts,
      selected: ["x", "tiktok"],
    },
    editor,
  );
  assert.equal(saved.version, 1);
  assert.equal(saved.persisted, true);
  assert.equal(saved.drafts.x.post, "Marta does not skip the first curve.");
  assert.deepEqual(saved.selected, ["x", "tiktok"]);
  assert.equal(saved.updatedBy, editor.id);
  assert.equal(db.read("copy", ep.id).value.drafts.x.post, drafts.x.post);

  await assert.rejects(
    () =>
      call(db, ep, "save", {
        version: 0,
        proof: first.proof,
        drafts,
        selected: ["x"],
      }),
    { httpStatus: 409 },
  );

  const again = await call(db, ep, "read");
  assert.equal(again.drafts.x.post, drafts.x.post);
  assert.equal(again.flags.stale, false);
});

test("reviewers can read but cannot save, and invalid input is rejected", async (t) => {
  const db = fixture(t);
  const ep = episode();
  const data = await call(db, ep, "read", {}, reviewer);
  assert.equal(data.canEdit, false);
  await assert.rejects(
    () =>
      call(
        db,
        ep,
        "save",
        { version: 0, proof: data.proof, drafts: data.drafts, selected: ["x"] },
        reviewer,
      ),
    { httpStatus: 403 },
  );
  await assert.rejects(
    () => call(db, ep, "read", { path: "/tmp/secret" }),
    /Read takes no input|Invalid/,
  );
  await assert.rejects(
    () =>
      call(db, ep, "save", {
        version: 0,
        proof: data.proof,
        drafts: data.drafts,
        selected: ["x"],
        token: "abc",
      }),
    /Invalid copy worksheet/,
  );
  await assert.rejects(
    () =>
      call(db, ep, "save", {
        version: 0,
        proof: [{ start: 30, end: 80, text: "/Users/example/secret.mp4" }],
        drafts: data.drafts,
        selected: ["x"],
      }),
    /file path/,
  );
  await assert.rejects(
    () => call(db, ep, "publish", {}),
    /Unknown copy action/,
  );
});

test("edited drafts flag unsupported claims and stale cuts", async (t) => {
  const db = fixture(t);
  const ep = episode();
  const first = await call(db, ep, "read");
  const drafts = structuredClone(first.drafts);
  drafts.youtube.post = "This guaranteed viral hit reached 12 million people.";
  const checked = await call(db, ep, "check", { proof: first.proof, drafts });
  assert.ok(
    checked.flags.unsupported.some((item) => item.channel === "youtube"),
  );
  assert.ok(
    checked.flags.unsupported.some((item) =>
      /guaranteed|viral|12|million/i.test(item.claim),
    ),
  );

  await call(db, ep, "save", {
    version: 0,
    proof: first.proof,
    drafts: first.drafts,
    selected: ["instagram"],
  });
  const moved = episode({ id: ep.id, revision: 2, opening: 2, end: 280 });
  const stale = await call(db, moved, "read");
  assert.equal(stale.flags.stale, true);
  assert.ok(stale.lines.every((line) => line.end > 60 && line.start < 280));
  assert.ok(!stale.lines.some((line) => /Outside/.test(line.text)));
});

test("check flags proof that no longer matches the transcript", async (t) => {
  const db = fixture(t);
  const ep = episode();
  const first = await call(db, ep, "read");
  const proof = first.proof.map((line, index) =>
    index === 0 ? { ...line, text: "Marta skipped the first curve." } : line,
  );
  const checked = await call(db, ep, "check", { proof, drafts: first.drafts });
  assert.ok(checked.flags.proofDrift.some((item) => item.start === 30));
});

function installDom() {
  class Node {
    constructor(tag) {
      this.tagName = String(tag).toUpperCase();
      this.children = [];
      this.className = "";
      this.dataset = {};
      this.style = { setProperty() {} };
      this.attributes = {};
      this.value = "";
      this.checked = false;
      this.disabled = false;
      this.type = "";
      this.onclick = null;
      this.listeners = {};
      this.maxLength = 0;
      this.rows = 0;
    }
    append(...nodes) {
      for (const node of nodes) {
        if (node == null || node === "") continue;
        this.children.push(
          typeof node === "string" ? { textContent: node } : node,
        );
      }
    }
    replaceChildren(...nodes) {
      this.children = [];
      this.append(...nodes);
    }
    setAttribute(name, value) {
      this.attributes[name] = String(value);
    }
    addEventListener(type, fn) {
      (this.listeners[type] ||= []).push(fn);
    }
    dispatch(type) {
      for (const fn of this.listeners[type] || []) fn({ target: this });
    }
    get textContent() {
      const own =
        this.tagName === "TEXTAREA" || this.tagName === "INPUT"
          ? this.value
          : "";
      return (
        own + this.children.map((child) => child.textContent || "").join("")
      );
    }
  }
  const dismiss = new Node("button");
  globalThis.document = {
    createElement: (tag) => new Node(tag),
    getElementById: (id) => (id === "dismiss" ? dismiss : new Node("div")),
    querySelectorAll: () => [],
  };
  return Node;
}

function walk(node, visit) {
  visit(node);
  for (const child of node.children || []) walk(child, visit);
}

function findAll(root, pred) {
  const found = [];
  walk(root, (node) => {
    if (pred(node)) found.push(node);
  });
  return found;
}

test("studio panel seeks proof times and applies only unapproved destinations", async (t) => {
  installDom();
  const { mount } = await import("../studio/workspace/copy.js");
  const db = fixture(t);
  const ep = episode();
  ep.outputs.youtube.approved = true;
  const host = document.createElement("div");
  const seeks = [];
  const edits = [];
  const notes = [];
  const ctx = {
    episode: ep,
    channel: "tiktok",
    frame: 30,
    role: "editor",
    signal: new AbortController().signal,
    request: (action, input) => call(db, ep, action, input, editor),
    edit: async (operations) => {
      edits.push(operations);
      return ep;
    },
    seek: (frame) => seeks.push(frame),
    notify: (message, isError) => notes.push({ message, isError }),
  };
  await mount(host, ctx);
  assert.match(host.textContent, /Instagram Reels/);
  assert.match(host.textContent, /TikTok/);
  assert.match(host.textContent, /YouTube Shorts/);
  assert.match(host.textContent, /X/);
  assert.match(host.textContent, /Marta does not skip/);

  const seekButtons = findAll(host, (node) =>
    node.attributes?.["aria-label"]?.startsWith("Seek to"),
  );
  assert.ok(seekButtons.length >= 4);
  seekButtons[0].onclick();
  assert.equal(seeks[0], 30);

  const apply = findAll(
    host,
    (node) =>
      node.tagName === "BUTTON" && node.textContent === "Apply selected",
  )[0];
  assert.ok(apply);
  await apply.onclick();
  assert.equal(edits.length, 1);
  assert.ok(edits[0].length >= 1);
  assert.ok(
    edits[0].every((op) => op.type === "edit" && op.channel !== "youtube"),
  );
  assert.ok(
    edits[0].every(
      (op) => op.changes.title && typeof op.changes.post === "string",
    ),
  );
  assert.equal(db.read("copy", ep.id).version, 1);
});
test("per-channel evidence never quotes a removed or partially retained line", async (t) => {
  const db = fixture(t),
    ep = episode();
  ep.outputs.instagram.range = { start: 135, end: 290 };
  ep.skips = [{ start: 158, end: 172 }];
  const result = await call(db, ep, "read");
  assert.equal(result.durations.instagram.frames, 141);
  assert.equal(result.durations.x.frames, 256);
  assert.deepEqual(
    result.suggestions.instagram.support.map((line) => line.start),
    [210],
  );
  assert.doesNotMatch(combined(result.drafts.instagram), /Marta|knot|Orbit/);
  assert.match(combined(result.drafts.x), /Marta/);
  const drafts = structuredClone(result.drafts);
  drafts.instagram.post = "Marta";
  const { flags } = await call(db, ep, "check", {
    drafts,
    proof: result.proof,
  });
  assert(
    flags.unsupported.some(
      (f) => f.channel === "instagram" && /marta/i.test(f.claim),
    ),
  );
});
