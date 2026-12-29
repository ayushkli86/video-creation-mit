import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import {
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const temp = mkdtempSync(join(tmpdir(), "vc-proposals-"));
const original = process.env.VC_DATA;
const data = join(temp, "data");
process.env.VC_DATA = data;
after(() => {
  if (original === undefined) delete process.env.VC_DATA;
  else process.env.VC_DATA = original;
  rmSync(temp, { recursive: true, force: true });
});
const { createEpisode, editEpisode, episodeDir, readEpisode, restoreEpisode } =
  await import("../src/episodes/store.js");
const moduleUrl = new URL("../src/episodes/proposals.js", import.meta.url);
const {
  proposeTitle,
  readProposal,
  listProposals,
  proposedEpisode,
  refreshProposal,
  acceptProposal,
  dismissProposal,
} = await import(moduleUrl);
assert.equal((await import("../src/state.js")).home, data);

function create() {
  const id = randomUUID();
  mkdirSync(episodeDir(id));
  return createEpisode(
    id,
    "Demo",
    {
      name: "Synthetic.mp4",
      width: 1280,
      height: 720,
      frames: 360,
      hasAudio: true,
      peaks: [0, 0.8],
    },
    [{ start: 5, end: 100, text: "Hello" }],
  );
}

const suggestion = {
  channel: "instagram",
  changes: { title: "<New title>", x: 0.4, y: 0.1, titleFrames: 85 },
  reason: "  Keep the subject visible.  ",
  limit: 90,
};
const conflict = { httpStatus: 409 };
const missing = { httpStatus: 404 };
const edit = (changes) => ({ type: "edit", channel: "instagram", changes });

test("propose and preview without changing approvals, accept one edit, restore the reviewed revision", () => {
  const { id, outputs } = create();
  const base = editEpisode(
    id,
    0,
    [
      edit({ post: "Keep me", captions: false, fit: "contain", focusY: 0.1 }),
      ...Object.keys(outputs).map((channel) => ({
        type: "approve",
        channel,
        approved: true,
      })),
    ],
    { human: true },
  );
  const path = join(episodeDir(id), "revision-1", "episode.json");
  const bytes = readFileSync(path);
  assert.deepEqual(listProposals(id), []);
  const proposal = proposeTitle(id, 1, suggestion);
  assert.deepEqual(proposal, {
    ...suggestion,
    reason: suggestion.reason.trim(),
    id: proposal.id,
    episodeId: id,
    revision: 1,
    created: new Date(proposal.created).toISOString(),
  });
  assert.deepEqual(readProposal(id, proposal.id), proposal);
  assert.deepEqual(listProposals(id), [proposal]);
  const expected = structuredClone(base);
  assert.equal(base.outputs.instagram.approval.revision, 1);
  Object.assign(expected.outputs.instagram, suggestion.changes, {
    approved: false,
  });
  // A draft carries no record of the approval it replaces.
  delete expected.outputs.instagram.approval;
  const preview = proposedEpisode(base, proposal);
  assert.deepEqual(preview, expected);
  preview.cues[0].text = "Preview only";
  preview.outputs.x.title = "Preview only";
  assert.deepEqual(readEpisode(id), base);
  assert.throws(() => readEpisode(id, 2));
  assert.throws(
    () => editEpisode(id, 1, [edit(suggestion.changes)]),
    /approved/,
  );
  const accepted = acceptProposal(id, 1, proposal.id);
  assert.deepEqual(accepted, { ...expected, revision: 2 });
  assert.deepEqual(readEpisode(id), accepted);
  assert.deepEqual(readFileSync(path), bytes);
  assert.deepEqual(listProposals(id), []);
  assert.throws(() => readProposal(id, proposal.id), missing);
  assert.throws(() => dismissProposal(id, proposal.id), missing);
  assert.throws(() => acceptProposal(id, 2, proposal.id), missing);
  assert.deepEqual(restoreEpisode(id, 2, 1), { ...base, revision: 3 });
});

test("pending proposals stay bound to the episode and revision, including after other edits", () => {
  const base = create();
  const { id } = base;
  const other = create();
  const first = proposeTitle(id, 0, suggestion);
  const second = proposeTitle(id, 0, { ...suggestion, channel: "x" });
  assert.deepEqual(listProposals(id), [second, first]);
  assert.deepEqual(listProposals(other.id), []);
  assert.throws(() => proposedEpisode(other, first));
  assert.throws(() => readProposal(other.id, first.id));
  assert.throws(() => acceptProposal(other.id, 0, first.id));
  assert.throws(() => dismissProposal(other.id, first.id));
  const next = acceptProposal(id, 0, second.id);
  assert.equal(next.outputs.x.title, suggestion.changes.title);
  assert.throws(() => proposeTitle(id, 0, suggestion), conflict);
  assert.throws(() => proposedEpisode(next, first), conflict);
  for (const revision of [0, 1]) {
    assert.throws(() => acceptProposal(id, revision, first.id), conflict);
  }
  assert.deepEqual(listProposals(id), [first]);
  assert.deepEqual(readProposal(id, first.id), first);
  dismissProposal(id, first.id);
  assert.deepEqual(listProposals(id), []);
  assert.throws(() => dismissProposal(id, first.id), missing);
  assert.deepEqual(readEpisode(id), next);
  assert.deepEqual(readEpisode(other.id), other);
});

test("only strict, effective title changes and bounded requests can create records", () => {
  const base = create();
  const { id } = base;
  for (const changes of [
    {},
    { title: "Demo", titleFrames: 90, x: 0.5 },
    { post: "No" },
    { title: "New", approved: false },
    { focusX: 1 },
    { captions: true },
    { title: "x".repeat(121) },
    { title: 1 },
    { x: -0.01 },
    { y: 1.01 },
    { x: Infinity },
    { y: NaN },
    { x: 1, y: undefined },
    { titleFrames: -1 },
    { titleFrames: 18001 },
    { titleFrames: 5.2 },
    { titleFrames: "90" },
  ]) {
    assert.throws(() => proposeTitle(id, 0, { ...suggestion, changes }));
  }
  for (const fields of [
    { channel: "constructor" },
    { extra: true },
    { reason: undefined },
    { reason: "   " },
    { reason: "x".repeat(301) },
    ...[undefined, 0, -1, 18001, 0.5, "90"].map((limit) => ({ limit })),
  ]) {
    assert.throws(() => proposeTitle(id, 0, { ...suggestion, ...fields }));
  }
  for (const revision of [undefined, -1, 0.2, "0", null])
    assert.throws(() => proposeTitle(id, revision, suggestion));
  for (const bad of [
    "..",
    "../outside",
    "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA",
    {},
    null,
  ]) {
    assert.throws(() => proposeTitle(bad, 0, suggestion));
    assert.throws(() => listProposals(bad));
    assert.throws(() => readProposal(id, bad));
    assert.throws(() => dismissProposal(id, bad));
    assert.throws(() => acceptProposal(id, 0, bad));
  }
  assert.throws(() => proposeTitle(randomUUID(), 0, suggestion));
  assert.deepEqual(readEpisode(id), base);
  assert.deepEqual(readdirSync(episodeDir(id)), ["revision-0"]);
  const max = proposeTitle(id, 0, {
    ...suggestion,
    changes: { title: "x".repeat(120), x: 0, y: 1, titleFrames: 18000 },
    reason: " " + "x".repeat(300) + " ",
    limit: 18000,
  });
  assert.equal(max.reason.length, 300);
  assert.deepEqual(readProposal(id, max.id), max);
});

test("the exclusive frame limit covers both visible spans relative to the selected cut", () => {
  const { id } = create();
  const cut = editEpisode(id, 0, [
    { type: "cut", starts: [0, 50, 120], opening: 2, end: 211 },
  ]);
  const propose = (revision, changes, limit = 90) =>
    proposeTitle(id, revision, { ...suggestion, changes, limit });
  for (const changes of [
    { x: 0 },
    { title: "" },
    { title: "   " },
    { titleFrames: 0 },
    { title: "New", titleFrames: 89 },
  ])
    assert.throws(() => propose(1, changes, 89), /limit/);
  assert.throws(() => propose(1, { titleFrames: 91 }), /limit/);
  assert.deepEqual(readEpisode(id), cut);
  assert.deepEqual(listProposals(id), []);
  assert.deepEqual(readdirSync(episodeDir(id)).sort(), [
    "revision-0",
    "revision-1",
  ]);
  assert.ok(propose(1, { title: "New" }));
  assert.ok(propose(1, { titleFrames: 0 }));
  assert.ok(propose(1, { titleFrames: 18000 }, 91));
  const hide = propose(1, { title: "  ", titleFrames: 18000 });
  acceptProposal(id, 1, hide.id);
  assert.throws(() => propose(2, { title: "Visible" }), /limit/);
  const show = propose(2, { title: "Visible", titleFrames: 1 }, 1);
  acceptProposal(id, 2, show.id);
  const short = editEpisode(id, 3, [{ type: "cut", end: 210 }]);
  const clipped = propose(4, { titleFrames: 18000, y: 1 });
  assert.throws(
    () => proposedEpisode(short, { ...clipped, limit: 89 }),
    /limit/,
  );
  assert.equal(
    proposedEpisode(short, clipped).outputs.instagram.titleFrames,
    18000,
  );
  assert.deepEqual(readEpisode(id), short);
});

test("linked and damaged proposal storage cannot redirect decisions or hide other records", () => {
  const base = create();
  const { id } = base;
  const outside = join(temp, "other");
  mkdirSync(outside);
  const root = join(episodeDir(id), "proposals");
  symlinkSync(outside, root, "dir");
  assert.throws(() => proposeTitle(id, 0, suggestion));
  assert.throws(() => listProposals(id));
  assert.deepEqual(readdirSync(outside), []);
  unlinkSync(root);
  const valid = proposeTitle(id, 0, suggestion);
  const bad = proposeTitle(id, 0, suggestion);
  const dir = join(root, bad.id);
  const path = join(dir, "proposal.json");
  for (const location of [root, dir, path])
    assert.equal(lstatSync(location).mode & 0o077, 0);
  const reject = () => {
    assert.throws(() => readProposal(id, bad.id));
    assert.throws(() => dismissProposal(id, bad.id));
    assert.throws(() => acceptProposal(id, 0, bad.id));
    assert.deepEqual(listProposals(id), [valid]);
  };
  renameSync(dir, join(outside, "record"));
  symlinkSync(join(outside, "record"), dir, "dir");
  reject();
  unlinkSync(dir);
  mkdirSync(dir);
  const foreign = join(outside, "record", "proposal.json");
  for (const link of [symlinkSync, linkSync]) {
    link(foreign, path);
    reject();
    unlinkSync(path);
  }
  assert.deepEqual(JSON.parse(readFileSync(foreign, "utf8")), bad);
  for (const corrupt of [
    "private text",
    JSON.stringify(valid),
    JSON.stringify({ ...bad, changes: { post: "No" } }),
  ]) {
    writeFileSync(path, corrupt);
    reject();
    assert.equal(readFileSync(path, "utf8"), corrupt);
  }
  writeFileSync(path, JSON.stringify({ ...bad, limit: 1 }));
  assert.throws(() => acceptProposal(id, 0, bad.id), /limit/);
  const unrelated = join(root, valid.id, "unrelated.txt");
  writeFileSync(unrelated, "untouched");
  dismissProposal(id, valid.id);
  assert.equal(readFileSync(unrelated, "utf8"), "untouched");
  assert.deepEqual(readEpisode(id), base);
});

test(
  "a concurrent decision loses the claim and a failed revision CAS releases it",
  { timeout: 15000 },
  async (t) => {
    const { id } = create();
    const proposal = proposeTitle(id, 0, suggestion);
    // Pause the acceptor inside the store, after claiming but before committing.
    const worker = `
    import fs from "node:fs";
    import { syncBuiltinESMExports } from "node:module";
    import { acceptProposal } from ${JSON.stringify(moduleUrl.href)};
    const rename = fs.renameSync;
    fs.renameSync = (...args) => {
      fs.writeSync(1, "ready");
      fs.readSync(0, Buffer.alloc(1));
      rename(...args);
    };
    syncBuiltinESMExports();
    try {
      acceptProposal(process.argv[1], 0, process.argv[2]);
    } catch (error) {
      if (error.httpStatus !== 409) throw error;
      process.exitCode = 2;
    }
  `;
    const child = spawn(
      process.execPath,
      ["--input-type=module", "-e", worker, id, proposal.id],
      {
        env: { ...process.env, VC_DATA: data },
        stdio: ["pipe", "pipe", "inherit"],
      },
    );
    t.after(() => child.kill());
    const exit = once(child, "exit").then(([code]) => code);
    assert.ok(
      await Promise.race([once(child.stdout, "data"), exit.then(() => false)]),
    );
    assert.throws(() => dismissProposal(id, proposal.id), missing);
    assert.throws(() => acceptProposal(id, 0, proposal.id), missing);
    const winner = editEpisode(id, 0, [{ type: "rename", name: "Human edit" }]);
    child.stdin.end("!");
    assert.equal(await exit, 2);
    assert.deepEqual(readEpisode(id), winner);
    assert.deepEqual(listProposals(id), [proposal]);
    dismissProposal(id, proposal.id);
    assert.deepEqual(listProposals(id), []);
  },
);
test("rebuild comparison explicitly for another network after a decision and require a second review", () => {
  const { id } = create();
  const a = proposeTitle(id, 0, suggestion);
  const b = proposeTitle(id, 0, { ...suggestion, channel: "x" });
  const current = acceptProposal(id, 0, a.id);
  assert.throws(() => acceptProposal(id, 1, b.id), conflict);
  const next = refreshProposal(id, 1, b.id);
  assert.equal(next.revision, 1);
  assert.notEqual(next.id, b.id);
  assert.deepEqual(readEpisode(id), current);
  assert.throws(() => readProposal(id, b.id), missing);
  assert.throws(() => refreshProposal(id, 1, next.id), /already/);
  const accepted = acceptProposal(id, 1, next.id);
  assert.equal(accepted.outputs.x.title, suggestion.changes.title);
  assert.deepEqual(accepted.outputs.instagram, current.outputs.instagram);
});

test("rechecking a proposal cannot overwrite human work, removed footage, caption changes, locks or approvals", () => {
  for (const operation of [
    edit({ x: 0.22 }),
    { type: "cut", end: 210 },
    { type: "captions", cues: [{ start: 0, end: 90, text: "A correction." }] },
    { type: "protect", channel: "instagram", ranges: [{ start: 5, end: 70 }] },
    { type: "approve", channel: "instagram", approved: true },
  ]) {
    const { id } = create();
    const proposal = proposeTitle(id, 0, suggestion);
    const latest = editEpisode(id, 0, [operation], { human: true });
    assert.throws(() => refreshProposal(id, 1, proposal.id), conflict);
    assert.deepEqual(listProposals(id), [proposal]);
    assert.deepEqual(readEpisode(id), latest);
  }
});
