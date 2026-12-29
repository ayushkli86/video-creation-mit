import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  cpSync,
  mkdtempSync,
  rmSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { openWorkspace } from "../src/workspace/db.js";
import { paidRequest, state } from "../src/workspace/ai-budget.js";

const cli = fileURLToPath(new URL("../deploy/recovery.js", import.meta.url));
const stopped = "--service-stopped",
  checked = "--provider-checked";
const actor = { id: "operator", role: "owner" };
const config = {
  provider: "fixture",
  model: "synthetic",
  maximumMicros: 300,
  limitMicros: 800,
  rates: {},
};
const request = { task: "title", channel: "x" };
const now = "2026-10-12T09:00:00.000Z";
const preview = (db) =>
  paidRequest({ db, actor, action: "preflight", now }, config, request);

function command(dir, args, expected = 0) {
  const result = spawnSync(process.execPath, [cli, ...args], {
    env: { ...process.env, VC_DATA: dir },
    encoding: "utf8",
  });
  assert.equal(result.status, expected, result.stderr);
  return expected ? result.stderr : JSON.parse(result.stdout);
}

function fixture(t) {
  const temp = mkdtempSync(join(tmpdir(), "vc-recover-budget-"));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  return { temp, live: join(temp, "live"), restored: join(temp, "restored") };
}

test("a cold restore pauses paid requests and reconciles post-backup spend once", async (t) => {
  const { live, restored } = fixture(t);
  const old = process.env.VC_DATA;
  process.env.VC_DATA = live;
  t.after(() =>
    old === undefined
      ? delete process.env.VC_DATA
      : (process.env.VC_DATA = old),
  );
  const { createEpisode, editEpisode, episodeDir } =
    await import("../src/episodes/store.js");
  const { proposeTitle, dismissProposal } =
    await import("../src/episodes/proposals.js");
  const { once } = await import("../src/episodes/requests.js");
  const id = randomUUID();
  const db = openWorkspace(live);
  mkdirSync(episodeDir(id));
  createEpisode(id, "Test", {
    name: "test.mp4",
    width: 100,
    height: 100,
    frames: 96,
    hasAudio: false,
    peaks: [],
  });
  writeFileSync(join(episodeDir(id), "source.mp4"), "synthetic working copy");
  editEpisode(id, 0, [{ type: "approve", channel: "x", approved: true }], {
    human: true,
    actorId: "sam",
  });
  const suggestion = proposeTitle(id, 1, {
    channel: "x",
    limit: 90,
    reason: "Shorten",
    changes: { title: "Short" },
  });
  dismissProposal(id, suggestion.id);
  await once("create_episode_from_script", "request-fixture", { a: 1 }, () => ({
    id,
  }));
  db.write("calendar", id, 0, { item: "synthetic draft" });
  let calls = 0;
  async function charge(store, n) {
    const quote = await preview(store);
    return paidRequest(
      { db: store, actor, now, action: "confirm" },
      config,
      request,
      { ...quote, consent: true },
      async () => {
        calls++;
        return { chargedMicros: n, finish: () => ({}) };
      },
    );
  }
  await charge(db, 250);
  db.close();
  // Mirror the private destination used by the documented cold restore.
  mkdirSync(restored, { mode: 0o700 });
  cpSync(live, restored, { recursive: true });
  const liveAgain = openWorkspace(live);
  await charge(liveAgain, 280);
  liveAgain.close();
  const hold = command(restored, ["hold", stopped]);
  assert.equal(hold.spentMicros, 250);
  assert.deepEqual(command(restored, ["hold", stopped]), hold);
  const copy = openWorkspace(restored);
  assert.equal(copy.read("calendar", id).value.item, "synthetic draft");
  assert.equal(
    readFileSync(join(restored, "episodes", id, "source.mp4"), "utf8"),
    "synthetic working copy",
  );
  const script = `
    import { once } from "./src/episodes/requests.js";
    import { listProposalDecisions } from "./src/episodes/proposals.js";
    import { readEpisode } from "./src/episodes/store.js";
    const {id} = await once("create_episode_from_script","request-fixture",{a:1}, () => { throw Error("duplicated"); });
    const output = readEpisode(id).outputs.x;
    console.log(JSON.stringify([id, output.approval.by, listProposalDecisions(id)[0].status]));
  `;
  const replay = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", script],
    {
      cwd: fileURLToPath(new URL("../", import.meta.url)),
      env: { ...process.env, VC_DATA: restored },
      encoding: "utf8",
    },
  );
  assert.equal(replay.status, 0, replay.stderr);
  assert.deepEqual(JSON.parse(replay.stdout), [id, "sam", "dismissed"]);
  assert.equal(
    state({ db: copy, actor, now }, config).budget.needsReview,
    true,
  );
  await assert.rejects(charge(copy, 1), /paused after recovery/);
  assert.equal(calls, 2);
  copy.close();
  const release = (v, n) => [
    "release",
    stopped,
    checked,
    "--version",
    String(v),
    "--total-micros",
    String(n),
  ];
  assert.match(command(restored, release(hold.version - 1, 530), 1), /changed/);
  assert.match(command(restored, release(hold.version, 249), 1), /reduce/);
  command(
    restored,
    release(hold.version, 530).filter((arg) => arg !== checked),
    1,
  );
  const ok = command(restored, release(hold.version, 530));
  assert.equal(ok.spentMicros, 530);
  assert.equal(ok.heldSince, null);
  command(restored, release(hold.version, 530), 1);
  const clean = openWorkspace(restored);
  assert.equal(
    clean.read("ai-recovery", "global").value.verifiedTotalMicros,
    530,
  );
  assert.equal(
    state({ db: clean, actor, now }, config).budget.remainingMicros,
    270,
  );
  await assert.rejects(charge(clean, 1), /Insufficient/);
  const fresh = await paidRequest(
    { db: clean, actor, action: "preflight", now },
    { ...config, maximumMicros: 270 },
    request,
  );
  assert.equal(fresh.version, ok.version);
  clean.close();
  assert.equal(calls, 2);
});

test("restoring a reservation keeps it on hold until its individual charge is checked", (t) => {
  const { live } = fixture(t);
  const db = openWorkspace(live);
  const id = randomUUID();
  db.write("ai", "global", 0, {
    spentMicros: 150,
    jobs: [
      {
        id,
        status: "reserved",
        createdAt: new Date().toISOString(),
        maximumMicros: 80,
      },
    ],
  });
  db.close();
  const first = command(live, ["hold", stopped]);
  assert.equal(first.pending[0].id, id);
  const release = [
    "release",
    stopped,
    checked,
    "--total-micros",
    "190",
    "--version",
  ];
  assert.match(
    command(live, [...release, String(first.version)], 1),
    /outstanding/,
  );
  const resolved = command(live, [
    "resolve",
    stopped,
    checked,
    "--job-id",
    id,
    "--charged-micros",
    "40",
    "--version",
    String(first.version),
  ]);
  assert.equal(resolved.heldSince, first.heldSince);
  assert.equal(resolved.spentMicros, 190);
  assert.equal(
    command(live, [...release, String(resolved.version)]).spentMicros,
    190,
  );
});
