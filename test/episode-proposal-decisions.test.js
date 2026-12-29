import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { after, test } from "node:test";
import { studio } from "../scripts/test-server.js";

const temp = mkdtempSync(join(tmpdir(), "vc-decisions-"));
const original = process.env.VC_DATA;
const data = join(temp, "data");
process.env.VC_DATA = data;
after(() => {
  if (original === undefined) delete process.env.VC_DATA;
  else process.env.VC_DATA = original;
  rmSync(temp, { recursive: true, force: true });
});
const { createEpisode, editEpisode, episodeDir, readEpisode } =
  await import("../src/episodes/store.js");
const {
  MAX_DECISIONS,
  proposeTitle,
  proposeAdaptation,
  listProposals,
  readProposal,
  proposedEpisode,
  acceptProposal,
  refreshProposal,
  dismissProposal,
  listProposalDecisions,
  readDecidedProposal,
  reopenProposal,
} = await import("../src/episodes/proposals.js");
assert.equal((await import("../src/state.js")).home, data);

function create() {
  const id = randomUUID();
  mkdirSync(episodeDir(id));
  return createEpisode(id, "Demo", {
    name: "Private-recording.mp4",
    width: 1280,
    height: 720,
    frames: 360,
    hasAudio: true,
    peaks: [0, 0.8],
  });
}

const suggestion = {
  channel: "instagram",
  changes: { title: "New title" },
  reason: "Say it sooner.",
  limit: 90,
};
const conflict = { httpStatus: 409 };
const missing = { httpStatus: 404 };
const reviewer = { id: "reviewer", role: "reviewer" };
const marker = (id, proposal) =>
  join(episodeDir(id), "proposals", proposal, "decided");
const revisions = (id) =>
  readdirSync(episodeDir(id)).filter((name) => name.startsWith("revision-"));

test("a dismissed proposal stays readable and comparable without editing the episode", () => {
  const base = create();
  const { id } = base;
  assert.deepEqual(listProposalDecisions(id), []);
  const proposal = proposeTitle(id, 0, suggestion);
  assert.deepEqual(listProposalDecisions(id), []);
  assert.throws(() => readDecidedProposal(id, proposal.id), missing);
  const from = Date.now();
  const extended = { ...reviewer, password: "PRIVATE" };
  for (const note of ["x".repeat(301), 7])
    assert.throws(() => dismissProposal(id, proposal.id, extended, note));
  assert.deepEqual(listProposals(id), [proposal]);
  dismissProposal(id, proposal.id, extended, "  Too vague.  ");
  const [entry] = listProposalDecisions(id);
  assert.ok(Date.parse(entry.decidedAt) >= from);
  assert.deepEqual(entry, {
    proposalId: proposal.id,
    status: "dismissed",
    decidedAt: entry.decidedAt,
    actor: reviewer,
    channel: "instagram",
    kind: "title",
    reason: suggestion.reason,
    revision: 0,
    created: proposal.created,
    fields: ["title"],
    changes: suggestion.changes,
    resultRevision: null,
    replacementId: null,
    decisionNote: "Too vague.",
    restored: null,
  });
  assert.deepEqual(JSON.parse(JSON.stringify(entry)), entry);
  assert.doesNotMatch(JSON.stringify(entry), /PRIVATE|Private-recording/);
  const found = readDecidedProposal(id, proposal.id);
  assert.deepEqual(found, { proposal, decision: entry });
  assert.equal(
    proposedEpisode(base, found.proposal).outputs.instagram.title,
    "New title",
  );
  assert.deepEqual(readEpisode(id), base);
  assert.deepEqual(revisions(id), ["revision-0"]);
  assert.throws(() => readProposal(id, proposal.id), missing);
  assert.throws(() => dismissProposal(id, proposal.id), missing);
  assert.throws(() => readDecidedProposal(create().id, proposal.id), missing);
  for (const bad of ["..", "../outside", null])
    assert.throws(() => readDecidedProposal(id, bad));
});

test("acceptance and replacement are told apart, with identity only when known", () => {
  const { id } = create();
  const first = proposeTitle(id, 0, suggestion);
  const other = proposeTitle(id, 0, { ...suggestion, channel: "x" });
  acceptProposal(id, 0, first.id);
  const next = refreshProposal(id, 1, other.id, reviewer);
  const byId = Object.fromEntries(
    listProposalDecisions(id).map((entry) => [entry.proposalId, entry]),
  );
  assert.equal(byId[first.id].status, "accepted");
  assert.equal(byId[first.id].resultRevision, 1);
  assert.equal(byId[first.id].actor, null);
  assert.equal(byId[other.id].status, "superseded");
  assert.equal(byId[other.id].replacementId, next.id);
  assert.deepEqual(byId[other.id].actor, reviewer);
  for (const decided of [first, other])
    assert.throws(() => reopenProposal(id, 1, decided.id), conflict);
  assert.deepEqual(listProposals(id), [next]);
});

test("a failed acceptance leaves no decision behind", () => {
  const { id } = create();
  const proposal = proposeTitle(id, 0, suggestion);
  editEpisode(
    id,
    0,
    [{ type: "approve", channel: "instagram", approved: true }],
    { human: true },
  );
  assert.throws(() => acceptProposal(id, 0, proposal.id, reviewer), conflict);
  assert.deepEqual(listProposalDecisions(id), []);
  assert.deepEqual(listProposals(id), [proposal]);
});

test("restoring makes one pending copy at the original revision and keeps the audit", () => {
  const { id } = create();
  const proposal = proposeAdaptation(id, 0, {
    kind: "adaptation",
    channel: "tiktok",
    changes: { post: "A longer caption" },
    allowDurationChange: false,
    reason: "Context for the post.",
  });
  dismissProposal(id, proposal.id, reviewer);
  const [before] = listProposalDecisions(id);
  assert.equal(before.kind, "adaptation");
  const latest = editEpisode(id, 0, [{ type: "rename", name: "Moved on" }]);
  assert.throws(() => reopenProposal(id, 0, proposal.id), conflict);
  const copy = reopenProposal(id, 1, proposal.id, reviewer);
  assert.notEqual(copy.id, proposal.id);
  assert.equal(copy.revision, 0);
  assert.deepEqual(copy.changes, proposal.changes);
  assert.deepEqual(reopenProposal(id, 1, proposal.id), copy);
  assert.deepEqual(listProposals(id), [copy]);
  assert.deepEqual(readEpisode(id), latest);
  const [after] = listProposalDecisions(id);
  assert.equal(after.restored.proposalId, copy.id);
  assert.deepEqual(after.restored.actor, reviewer);
  assert.deepEqual({ ...after, restored: null }, before);
  // The stale copy still needs an explicit comparison with the current edit.
  assert.throws(() => acceptProposal(id, 1, copy.id), conflict);
  const next = refreshProposal(id, 1, copy.id);
  assert.equal(acceptProposal(id, 1, next.id).revision, 2);
});

test("two Studio processes restoring a dismissal create one pending copy", async (t) => {
  const { id } = create();
  const proposal = proposeTitle(id, 0, suggestion);
  dismissProposal(id, proposal.id, reviewer);
  const left = await studio(data);
  t.after(() => left.stop());
  const right = await studio(data);
  t.after(() => right.stop());
  const path = "/api/episodes/" + id + "/proposals/" + proposal.id + "/restore";
  const restore = async ({ url }) => {
    const response = await fetch(url + path, {
      method: "POST",
      headers: { "x-studio": "1", "content-type": "application/json" },
      body: JSON.stringify({ revision: 0 }),
    });
    const result = await response.json();
    assert.equal(response.status, 200, result.error);
    return result;
  };
  const [a, b] = await Promise.all([restore(left), restore(right)]);
  assert.equal(a.id, b.id);
  assert.deepEqual(listProposals(id), [a]);
  assert.deepEqual(revisions(id), ["revision-0"]);
});

test("markers from earlier versions and damaged records stay accessible", () => {
  const { id } = create();
  const old = proposeTitle(id, 0, suggestion);
  mkdirSync(marker(id, old.id));
  const broken = proposeTitle(id, 0, suggestion);
  dismissProposal(id, broken.id);
  writeFileSync(join(marker(id, broken.id), "outcome.json"), "private text");
  const entries = listProposalDecisions(id);
  assert.equal(entries.length, 2);
  for (const entry of entries) {
    assert.equal(entry.status, "unrecorded");
    assert.equal(entry.decidedAt, null);
    assert.equal(entry.actor, null);
  }
  assert.deepEqual(readDecidedProposal(id, old.id).proposal, old);
  assert.ok(reopenProposal(id, 0, old.id).id);
  assert.deepEqual(readdirSync(marker(id, old.id)), []);

  const outside = join(temp, "outside.json");
  const record = join(marker(id, broken.id), "outcome.json");
  writeFileSync(outside, readFileSync(record));
  unlinkSync(record);
  symlinkSync(outside, record);
  assert.equal(
    readDecidedProposal(id, broken.id).decision.status,
    "unrecorded",
  );
  writeFileSync(
    join(episodeDir(id), "proposals", broken.id, "proposal.json"),
    "private text",
  );
  assert.deepEqual(
    listProposalDecisions(id).map((entry) => entry.proposalId),
    [old.id],
  );
  assert.throws(
    () => readDecidedProposal(id, broken.id),
    /Invalid proposal metadata/,
  );
});

test("the history is bounded, newest first, and omits oversized values", () => {
  const { id } = create();
  const made = [];
  for (let i = 0; i <= MAX_DECISIONS; i++) {
    const proposal = proposeTitle(id, 0, suggestion);
    dismissProposal(id, proposal.id);
    made.push(proposal.id);
  }
  const large = proposeAdaptation(id, 0, {
    kind: "adaptation",
    channel: "x",
    changes: { post: "x".repeat(3000) },
    allowDurationChange: false,
    reason: "Long post.",
  });
  // Separate the timestamps so ordering does not depend on a fast clock.
  const from = Date.now();
  while (Date.now() === from);
  dismissProposal(id, large.id);
  const entries = listProposalDecisions(id);
  assert.equal(entries.length, MAX_DECISIONS);
  assert.equal(entries[0].proposalId, large.id);
  assert.deepEqual(entries[0].fields, ["post"]);
  assert.equal(entries[0].changes, null);
  const times = entries.map((entry) => entry.decidedAt);
  assert.deepEqual(times, times.toSorted().reverse());
  assert.equal(readDecidedProposal(id, made[0]).proposal.id, made[0]);
});

test("HTTP routes record the signed-in role and keep review permissions", async () => {
  const { episodeRequest } = await import("../src/episodes/http.js");
  const { createAuth } = await import("../src/workspace/auth.js");
  const auth = createAuth({});
  const call = async (role, path, payload) => {
    const req = Readable.from(
      payload ? [Buffer.from(JSON.stringify(payload))] : [],
    );
    req.method = payload ? "POST" : "GET";
    req.headers = payload ? { "x-studio": "1" } : {};
    let body;
    const res = {
      statusCode: 200,
      setHeader() {},
      end(value) {
        body = JSON.parse(value);
      },
    };
    await episodeRequest(req, res, new URL(path, "http://localhost"), {
      auth,
      actor: { id: role, role },
    });
    return { status: res.statusCode, body };
  };
  const base = create();
  const { id } = base;
  const proposal = proposeTitle(id, 0, suggestion);
  const root = "/api/episodes/" + id + "/proposals";
  const item = root + "/" + proposal.id;
  assert.equal((await call("editor", item + "/dismiss", {})).status, 403);
  assert.equal((await call("reviewer", item + "/dismiss", {})).status, 200);
  const list = await call("editor", root + "/decisions");
  assert.deepEqual(list.body, listProposalDecisions(id));
  assert.deepEqual(list.body[0].actor, reviewer);
  const view = await call("editor", root + "/decisions/" + proposal.id);
  assert.equal(view.status, 200);
  assert.deepEqual(view.body.base, base);
  assert.equal(view.body.variant.outputs.instagram.title, "New title");
  assert.equal(view.body.decision.status, "dismissed");
  assert.equal(
    (await call("editor", item + "/restore", { revision: 0 })).status,
    403,
  );
  assert.equal(
    (await call("reviewer", item + "/restore", { revision: 1 })).status,
    409,
  );
  assert.equal((await call("reviewer", item + "/restore", {})).status, 400);
  const copy = await call("reviewer", item + "/restore", { revision: 0 });
  assert.equal(copy.status, 200);
  assert.deepEqual((await call("editor", root)).body, [copy.body]);
  const next = root + "/" + copy.body.id + "/accept";
  assert.equal((await call("reviewer", next, { revision: 0 })).status, 200);
  assert.equal(listProposalDecisions(id)[0].status, "accepted");
  assert.deepEqual(listProposalDecisions(id)[0].actor, reviewer);
});
