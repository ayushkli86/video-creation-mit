import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openWorkspace } from "../src/workspace/db.js";
import { handle } from "../src/workspace/ideas.js";

const NOW = "2026-12-27T13:52:00.000Z";
const owner = { id: "owner-1", role: "owner" };
const editor = { id: "editor-1", role: "editor" };
const reviewer = { id: "reviewer-1", role: "reviewer" };
const temp = mkdtempSync(join(tmpdir(), "vc-ideas-"));
const db = openWorkspace(temp);
const fetches = [];
const originalFetch = globalThis.fetch;
globalThis.fetch = (...args) => {
  fetches.push(args);
  throw Error("ideas must not fetch");
};

after(() => {
  globalThis.fetch = originalFetch;
  db.close();
  rmSync(temp, { recursive: true, force: true });
});

function episode(id = randomUUID()) {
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
      peaks: [0],
    },
    starts: [0, 30, 60],
    opening: 0,
    end: 360,
    cues: [],
    outputs: {},
  };
}

function call(ep, action, input = {}, actor = owner, now = NOW) {
  return handle({ action, input, episode: ep, actor, db, now });
}

async function createConcept(ep, title = "Restore a cut") {
  const current = await call(ep, "read");
  return call(ep, "create", { version: current.version, title }, editor);
}

async function fillBrief(ep, extra = {}) {
  let state = await createConcept(ep);
  const concept = state.active;
  state = await call(ep, "update", {
    version: state.version,
    id: concept.id,
    title: extra.title ?? concept.title,
    audience: extra.audience ?? "editors who publish weekly demos",
    goal: extra.goal ?? "recover a deleted cut",
    exclusions: extra.exclusions ?? "invented metrics",
    proof: extra.proof ?? "the deleted scene returns with its audio",
    notes: extra.notes ?? "I restored yesterday's cut in two clicks",
    links: extra.links ?? [
      {
        url: "https://example.com/reference",
        label: "Own reference",
        note: "The example opens on the restored cut",
      },
    ],
  });
  return state;
}

test("read starts empty, stays read-only and reports missing work", async () => {
  const ep = episode();
  const first = await call(ep, "read", {}, reviewer);
  assert.equal(first.version, 0);
  assert.deepEqual(first.notebook, { concepts: [], activeId: null });
  assert.equal(first.active, null);
  assert.equal(first.canWrite, false);
  assert.ok(first.unsupported.includes("Create a concept."));
  const second = await call(ep, "read");
  assert.equal(second.version, 0);
  assert.equal(db.read("ideas", ep.id).version, 0);
});

test("create and update persist audience, goal, exclusions and safe links", async () => {
  const ep = episode();
  const state = await fillBrief(ep);
  assert.equal(state.version, 2);
  assert.equal(state.active.audience, "editors who publish weekly demos");
  assert.equal(state.active.goal, "recover a deleted cut");
  assert.equal(state.active.exclusions, "invented metrics");
  assert.equal(state.active.links[0].url, "https://example.com/reference");
  assert.equal(
    state.active.links[0].note,
    "The example opens on the restored cut",
  );
  assert.equal(fetches.length, 0);
  const stored = db.read("ideas", ep.id);
  assert.equal(stored.version, 2);
  assert.equal(
    stored.value.concepts[0].proof,
    "the deleted scene returns with its audio",
  );
});

test("rejects invalid input, paths, secrets and unsafe links", async () => {
  const ep = episode();
  await assert.rejects(
    () => call(ep, "create", { version: 0, title: "  " }),
    /title|Invalid concept/,
  );
  await assert.rejects(
    () => call(ep, "create", { title: "Idea" }),
    /Invalid concept/,
  );
  await assert.rejects(
    () => call(ep, "create", { version: 0, title: "Idea", extra: true }),
    /Invalid concept/,
  );
  await assert.rejects(() => call(ep, "explode", {}), /Unknown ideas action/);
  await assert.rejects(
    () => call(ep, "read", { version: 1 }),
    /Read takes no input/,
  );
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
    /ISO 8601/,
  );

  let state = await createConcept(ep, "Safe links");
  const base = {
    version: state.version,
    id: state.active.id,
    title: "Safe links",
    audience: "editors",
    goal: "show the cut",
    exclusions: "",
    proof: "cut returns",
    notes: "",
    links: [],
  };
  for (const links of [
    [{ url: "javascript:alert(1)", label: "Bad", note: "" }],
    [{ url: "file:///tmp/secret.mp4", label: "File", note: "" }],
    [{ url: "https://user:pass@example.com/x", label: "Creds", note: "" }],
    [{ url: "https://example.com/?token=abc", label: "Token", note: "" }],
    [{ url: "/Users/example/private.mp4", label: "Path", note: "" }],
  ]) {
    await assert.rejects(
      () => call(ep, "update", { ...base, links }),
      /link|path|credentials|keys|https/i,
    );
  }
  await assert.rejects(
    () => call(ep, "update", { ...base, notes: "/Users/example/clip.mov" }),
    /file path/,
  );
  await assert.rejects(
    () => call(ep, "update", { ...base, proof: "api_key=abcd" }),
    /keys or tokens/,
  );
  state = await call(ep, "read");
  assert.equal(state.active.links.length, 0);
});

test("reviewer cannot write and editor can", async () => {
  const ep = episode();
  await assert.rejects(
    () => call(ep, "create", { version: 0, title: "Nope" }, reviewer),
    (error) => error.httpStatus === 403,
  );
  const state = await call(
    ep,
    "create",
    { version: 0, title: "Editor concept" },
    editor,
  );
  assert.equal(state.active.title, "Editor concept");
  assert.equal(state.canWrite, true);
});

test("generate builds three distinct grounded template angles without fake research", async () => {
  const ep = episode();
  let state = await fillBrief(ep);
  state = await call(ep, "generate", {
    version: state.version,
    id: state.active.id,
  });
  const angles = state.active.angles;
  assert.equal(angles.length, 3);
  assert.deepEqual(
    angles.map((angle) => angle.kind),
    ["question", "result", "demonstration"],
  );
  assert.equal(new Set(angles.map((angle) => angle.title)).size, 3);
  for (const angle of angles) {
    assert.equal(angle.template, true);
    assert.equal(angle.grounded, true);
    assert.equal(angle.audience, "editors who publish weekly demos");
    assert.match(angle.observation, /deleted scene returns with its audio/);
    assert.match(angle.observation, /example opens on the restored cut/);
    assert.doesNotMatch(
      angle.observation + angle.reason + angle.hypothesis,
      /views|viral|trending|fetched|research shows/i,
    );
    assert.doesNotMatch(JSON.stringify(angle), /2026-12-2[0-9]/);
  }
  assert.equal(state.active.selectedAngleId, null);
  assert.ok(state.active.decisions.some((entry) => entry.kind === "generate"));
  assert.equal(fetches.length, 0);

  const thin = episode();
  let empty = await createConcept(thin, "Thin idea");
  empty = await call(thin, "update", {
    version: empty.version,
    id: empty.active.id,
    title: "Thin idea",
    audience: "new editors",
    goal: "learn the cut",
    exclusions: "",
    proof: "",
    notes: "",
    links: [{ url: "https://example.com/unread", label: "Unread", note: "" }],
  });
  empty = await call(thin, "generate", {
    version: empty.version,
    id: empty.active.id,
  });
  assert.equal(
    empty.active.angles.every((angle) => angle.grounded === false),
    true,
  );
  assert.match(empty.active.angles[0].observation, /not opened/);
  assert.ok(empty.unsupported.some((item) => /not opened/.test(item)));
});

test("develop writes ordered editable shots, pending rights and a template script", async () => {
  const ep = episode();
  let state = await fillBrief(ep);
  state = await call(ep, "generate", {
    version: state.version,
    id: state.active.id,
  });
  await assert.rejects(
    () => call(ep, "develop", { version: state.version, id: state.active.id }),
    /Select an angle/,
  );
  const angleId = state.active.angles[1].id;
  state = await call(ep, "select", {
    version: state.version,
    id: state.active.id,
    angleId,
  });
  state = await call(ep, "develop", {
    version: state.version,
    id: state.active.id,
  });
  const shots = state.active.shots;
  assert.equal(shots.length, 4);
  assert.deepEqual(
    shots.map((shot) => shot.start),
    [0, 90, 180, 360],
  );
  assert.ok(
    shots.every((shot) => shot.duration > 0 && shot.narration && shot.visual),
  );
  assert.ok(shots.every((shot) => shot.rights.status === "pending"));
  assert.ok(shots.every((shot) => shot.rights.source === "undecided"));
  assert.equal(shots[2].evidenceStatus, "documented");
  assert.match(shots[2].narration, /deleted scene returns with its audio/);
  assert.equal(state.active.scriptTemplate, true);
  assert.match(state.script, /Recording script/);
  assert.match(state.script, /Template: yes/);
  assert.match(state.script, /Unsupported before recording/);
  assert.match(state.script, /rights are pending/);
  assert.ok(state.unsupported.some((item) => /rights are pending/.test(item)));
  assert.ok(state.unsupported.includes("Episode rights are not cleared."));
  assert.equal(fetches.length, 0);

  const edited = shots.map((shot, index) =>
    index === 0
      ? {
          ...shot,
          narration: "Open on the restored cut.",
          rights: {
            ...shot.rights,
            source: "own",
            status: "cleared",
            license: "own recording",
          },
        }
      : shot,
  );
  state = await call(ep, "saveBoard", {
    version: state.version,
    id: state.active.id,
    shots: edited,
    script: "Custom script from the creator.",
    scriptTemplate: false,
  });
  assert.equal(state.active.shots[0].narration, "Open on the restored cut.");
  assert.equal(state.active.script, "Custom script from the creator.");
  assert.equal(state.active.scriptTemplate, false);
  assert.equal(state.script, "Custom script from the creator.");
});

test("ready stays blocked while unsupported items remain and never auto-approves", async () => {
  const ep = episode();
  let state = await fillBrief(ep);
  state = await call(ep, "generate", {
    version: state.version,
    id: state.active.id,
  });
  state = await call(ep, "select", {
    version: state.version,
    id: state.active.id,
    angleId: state.active.angles[0].id,
  });
  state = await call(ep, "develop", {
    version: state.version,
    id: state.active.id,
  });
  await assert.rejects(
    () =>
      call(ep, "decide", {
        version: state.version,
        id: state.active.id,
        kind: "ready",
      }),
    /Unsupported items remain/,
  );
  state = await call(ep, "decide", {
    version: state.version,
    id: state.active.id,
    kind: "hold",
    detail: "Need rights",
  });
  assert.equal(state.active.decisions.at(-1).kind, "hold");
  assert.equal(
    state.active.shots.every((shot) => shot.rights.status === "pending"),
    true,
  );

  db.write("rights", ep.id, 0, { items: [], cleared: true });
  const clearedShots = state.active.shots.map((shot) => ({
    ...shot,
    evidenceStatus: "documented",
    rights: {
      source: "own",
      status: "cleared",
      license: "own recording",
      provider: "",
      maxCost: "",
      dataSent: "No data sent.",
    },
  }));
  for (const angle of state.active.angles) {
    state = await call(ep, "editAngle", {
      version: state.version,
      id: state.active.id,
      angleId: angle.id,
      title: angle.title,
      observation: angle.observation,
      hypothesis: angle.hypothesis,
      contribution: angle.contribution,
      material: angle.material,
      discard: angle.discard,
      question: angle.question,
      reason: angle.reason,
    });
  }
  state = await call(ep, "saveBoard", {
    version: state.version,
    id: state.active.id,
    shots: clearedShots,
    script: state.script.replace("Template: yes", "Template: no"),
    scriptTemplate: false,
  });
  assert.deepEqual(state.unsupported, []);
  state = await call(ep, "decide", {
    version: state.version,
    id: state.active.id,
    kind: "ready",
  });
  assert.equal(state.active.decisions.at(-1).kind, "ready");
  assert.equal(state.active.decisions.at(-1).actorId, owner.id);
});

test("keeps several concepts on one episode and rejects overlapping shots", async () => {
  const ep = episode();
  let state = await fillBrief(ep, { title: "First concept" });
  const firstId = state.active.id;
  state = await call(ep, "create", {
    version: state.version,
    title: "Second concept",
  });
  assert.equal(state.notebook.concepts.length, 2);
  assert.equal(state.active.title, "Second concept");
  state = await call(ep, "activate", { version: state.version, id: firstId });
  assert.equal(state.active.title, "First concept");
  state = await call(ep, "generate", { version: state.version, id: firstId });
  state = await call(ep, "select", {
    version: state.version,
    id: firstId,
    angleId: state.active.angles[0].id,
  });
  state = await call(ep, "develop", { version: state.version, id: firstId });
  const shots = state.active.shots.map((shot, index) =>
    index === 1 ? { ...shot, start: 10 } : shot,
  );
  await assert.rejects(
    () =>
      call(ep, "saveBoard", {
        version: state.version,
        id: firstId,
        shots,
        script: state.script,
        scriptTemplate: true,
      }),
    /ordered/,
  );
  await assert.rejects(
    () =>
      call(ep, "generate", {
        version: state.version,
        id: state.notebook.concepts[1].id,
      }),
    /audience and goal/,
  );
});

test("optimistic versions conflict and episodes stay isolated", async () => {
  const a = episode();
  const b = episode();
  const created = await call(a, "create", { version: 0, title: "Episode A" });
  await assert.rejects(
    () => call(a, "create", { version: 0, title: "Stale" }),
    (error) => error.httpStatus === 409,
  );
  const other = await call(b, "read");
  assert.equal(other.version, 0);
  assert.equal(other.notebook.concepts.length, 0);
  await call(b, "create", { version: 0, title: "Episode B" });
  const again = await call(a, "read");
  assert.equal(again.notebook.concepts.length, 1);
  assert.equal(again.active.title, "Episode A");
  assert.equal((await call(b, "read")).active.title, "Episode B");
  assert.equal(db.read("ideas", a.id).value.concepts[0].title, "Episode A");
  assert.equal(db.read("ideas", b.id).value.concepts[0].title, "Episode B");
  assert.equal(created.version, 1);
});

test("source never fetches links or stores remote research", () => {
  const backend = readFileSync(
    new URL("../src/workspace/ideas.js", import.meta.url),
    "utf8",
  );
  const ui = readFileSync(
    new URL("../studio/workspace/ideas.js", import.meta.url),
    "utf8",
  );
  for (const source of [backend, ui]) {
    assert.equal(/\bfetch\s*\(/.test(source), false);
    assert.equal(/https?:\/\/[^\s"']+/.test(source), false);
    assert.equal(source.includes("innerHTML"), false);
  }
  assert.match(backend, /db\.write\(SECTION, episodeId/);
  assert.match(backend, /SECTION = "ideas"/);
});

function installDom() {
  class Node {
    constructor(tag) {
      this.tagName = String(tag).toUpperCase();
      this.children = [];
      this.attributes = {};
      this.dataset = {};
      this.style = { setProperty() {} };
      this.className = "";
      this.value = "";
      this.textContent = "";
      this.disabled = false;
      this.hidden = false;
      this.type = "";
      this.maxLength = 0;
      this.rows = 0;
      this.min = "";
      this.onclick = null;
      this.oninput = null;
    }
    append(...nodes) {
      for (const node of nodes) {
        if (node == null || node === "") continue;
        if (typeof node === "string" || typeof node === "number") {
          this.children.push({ text: String(node) });
          this.textContent += String(node);
        } else this.children.push(node);
      }
    }
    replaceChildren(...nodes) {
      this.children = [];
      this.textContent = "";
      this.append(...nodes);
    }
    setAttribute(key, value) {
      this.attributes[key] = String(value);
    }
  }
  globalThis.document = {
    createElement: (tag) => new Node(tag),
    getElementById: () => new Node("div"),
    querySelectorAll: () => [],
  };
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { clipboard: { writeText: async () => {} } },
  });
}

function walk(node, visit) {
  visit(node);
  for (const child of node.children || []) walk(child, visit);
}

function findButton(host, label) {
  let found = null;
  walk(host, (node) => {
    if (node.tagName === "BUTTON" && node.textContent === label) found = node;
  });
  return found;
}

function textOf(host) {
  const parts = [];
  walk(host, (node) => {
    if (node.textContent) parts.push(node.textContent);
    if (node.text) parts.push(node.text);
  });
  return parts.join(" ");
}

test("mount renders the notebook and create works through ctx.request", async () => {
  installDom();
  const { mount } = await import("../studio/workspace/ideas.js");
  const ep = episode();
  const host = document.createElement("div");
  const notes = [];
  const ctx = {
    episode: ep,
    channel: "youtube",
    frame: 0,
    role: "editor",
    signal: new AbortController().signal,
    request: (action, input) => call(ep, action, input, editor),
    notify: (message, isError) => notes.push({ message, isError }),
  };
  await mount(host, ctx);
  assert.match(textOf(host), /No concepts yet/);
  const title = [];
  walk(host, (node) => {
    if (node.tagName === "INPUT") title.push(node);
  });
  title[0].value = "Panel concept";
  await findButton(host, "Create").onclick();
  assert.equal((await call(ep, "read")).active.title, "Panel concept");
  assert.equal(findButton(host, "Save concept").textContent, "Save concept");
  assert.equal(
    notes.some((note) => note.isError),
    false,
  );
});
