import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  unlinkSync,
  appendFileSync,
  truncateSync,
} from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { studio } from "../scripts/test-server.js";

const secrets = {
  owner: randomUUID(),
  editor: randomUUID(),
  reviewer: randomUUID(),
};
const roles = Object.fromEntries(
  Object.entries(secrets).map(([role, pass]) => [
    "VC_" + role.toUpperCase() + "_PASSWORD",
    pass,
  ]),
);
const auth = (role) =>
  "Basic " + Buffer.from(role + ":" + secrets[role]).toString("base64");
function client(server, role) {
  return async (path, body, expected = 200) => {
    const headers = {};
    if (role) headers.authorization = auth(role);
    const args = { headers };
    if (body !== undefined) {
      args.method = "POST";
      args.headers["x-studio"] = "1";
      args.body = Buffer.isBuffer(body) ? body : JSON.stringify(body);
    }
    const response = await fetch(server.url + path, args);
    if (response.status !== expected)
      assert.fail(
        path +
          " returned " +
          response.status +
          " instead of " +
          expected +
          " " +
          (await response.text()).slice(0, 200),
      );
    if (response.headers.get("content-type") === "application/zip")
      return Buffer.from(await response.arrayBuffer());
    if (response.headers.get("content-type")?.startsWith("application/json"))
      return response.json();
    return response.text();
  };
}

test(
  "private studio enforces roles, scope, revision and expiry across a portable round trip",
  { timeout: 90000 },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "vc-host-"));
    const home = join(dir, "hosted"),
      local = join(dir, "local");
    const config = { VC_SELF_HOST: "1", ...roles };
    let remote = await studio(home, config);
    const laptop = await studio(local);
    t.after(async () => {
      await Promise.all([remote.stop(), laptop.stop()]);
      rmSync(dir, { recursive: true, force: true });
    });
    const owner = client(remote, "owner"),
      editor = client(remote, "editor"),
      reviewer = client(remote, "reviewer"),
      localUser = client(laptop);
    assert.deepEqual(await client(remote)("/healthz"), { ok: true });
    await client(remote)("/api/episodes", undefined, 401);
    for (const name of ["owner", "editor", "reviewer"])
      assert.equal((await client(remote, name)("/api/workspace")).role, name);
    assert.equal(
      (
        await fetch(remote.url + "/api/episodes", {
          headers: {
            authorization: auth("owner"),
            origin: "http://untrusted.invalid",
          },
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await fetch(remote.url + "/api/episodes/sample", {
          method: "POST",
          headers: { authorization: auth("editor") },
        })
      ).status,
      403,
    );
    await reviewer("/api/episodes/storyboard", {}, 403);
    await reviewer("/api/episodes/director-clip", {}, 403);
    const director = { action: "read", input: { seconds: 8 } };
    const endpoint = "/api/workspace/director";
    await reviewer(endpoint, director, 403);
    await editor(endpoint, director, 403);
    await owner(endpoint, { action: "localModels", input: {} }, 403);
    await owner(endpoint, { ...director, id: randomUUID() }, 400);
    assert.deepEqual((await owner(endpoint, director)).videoModels, []);
    assert.equal((await localUser(endpoint, director)).local, true);
    await reviewer("/api/episodes/film", { film: "modo" }, 403);
    await reviewer("/api/episodes/" + randomUUID() + "/voiceover", {}, 403);
    const ep = await localUser("/api/episodes/storyboard", {
      name: "Round trip",
      rightsConfirmed: false,
      scenes: [
        { text: "First card", duration: 17, visual: "loop" },
        { text: "Next card", duration: 25, visual: "loop", offset: 36 },
      ],
    });
    const title = {
      type: "edit",
      channel: "instagram",
      changes: { titleFrames: 15, title: "A saved title" },
    };
    let saved = await localUser("/api/episodes/" + ep.id + "/edit", {
      revision: ep.revision,
      operations: [title, { type: "approve", channel: "x", approved: true }],
    });
    saved = await localUser("/api/episodes/" + ep.id + "/edit", {
      revision: saved.revision,
      operations: [
        { type: "protect", channel: "x", ranges: [{ start: 15, end: 32 }] },
      ],
    });
    const zip = await localUser(
      "/api/project/" + ep.id + "?revision=" + saved.revision,
    );
    await editor("/api/project", zip, 403);
    const hosted = await owner("/api/project", zip);
    const portable = structuredClone(saved);
    assert.equal(portable.outputs.x.approval.by, "local");
    delete portable.outputs.x.approval;
    assert.deepEqual({ ...hosted, id: ep.id }, portable);
    assert.notEqual(hosted.id, ep.id);
    const { id } = hosted;
    const path = "/api/episodes/" + id;
    let revision = hosted.revision;
    const tool = (agent, key, action = "read", input = {}, status = 200) =>
      agent("/api/workspace/" + key, { id, revision, action, input }, status);
    for (const key of [
      "accounts",
      "ai",
      "brand",
      "calendar",
      "copy",
      "costs",
      "ideas",
      "notes",
      "rehearsal",
      "results",
      "rights",
      "speech",
      "activity",
    ]) {
      const value = await tool(owner, key);
      assert.equal(typeof value, "object");
      for (const secret of Object.values(secrets))
        assert(!JSON.stringify(value).includes(secret));
    }
    await editor(
      path + "/edit",
      {
        revision,
        operations: [{ type: "approve", channel: "x", approved: false }],
      },
      403,
    );
    await editor(
      path + "/edit",
      {
        revision,
        operations: [
          { type: "edit", channel: "x", changes: { post: "Overwritten" } },
        ],
      },
      400,
    );
    await reviewer(path + "/edit", { revision, operations: [title] }, 403);
    await editor(path + "/exports", { revision, channels: ["x"] }, 403);
    await reviewer(path + "/proposals", { revision }, 403);
    await reviewer(
      "/api/project/" + id + "?revision=" + revision,
      undefined,
      403,
    );
    const update = await editor(path + "/edit", {
      revision,
      operations: [
        {
          ...title,
          changes: {
            title: "Local edit on server",
            range: { start: 0, end: 36 },
          },
        },
      ],
    });
    assert.equal(update.outputs.x.approved, true);
    await tool(owner, "notes", "read", {}, 409);
    revision = update.revision;
    const approved = await reviewer(path + "/edit", {
      revision,
      operations: [{ type: "approve", channel: "instagram", approved: true }],
    });
    revision = approved.revision;
    const note = await tool(reviewer, "notes", "create", {
      version: 0,
      channel: "instagram",
      start: 5,
      end: 15,
      x: 0.5,
      y: 0.6,
      text: "Check the framing.",
    });
    assert.equal(note.notes.length, 1);
    const added = await tool(editor, "rights", "add", {
      version: 0,
      label: "Study",
      kind: "source",
      permission: "owned",
      provenance: "Synthetic test study",
      scope: ["instagram"],
      reference: "Fixture",
    });
    const review = {
      version: added.version,
      id: added.items[0].id,
      decision: "verified",
    };
    await tool(editor, "rights", "review", review, 403);
    const reviewed = await tool(reviewer, "rights", "review", review);
    const clearance = await tool(reviewer, "rights", "clear", {
      version: reviewed.version,
      confirm: true,
    });
    assert.deepEqual(clearance.clearedChannels, ["instagram"]);
    const start = {
      version: 0,
      requestId: randomUUID(),
      channel: "x",
      consent: true,
    };
    await tool(owner, "rehearsal", "start", start, 400);
    const account = await tool(owner, "accounts", "create", {
      version: 0,
      channel: "instagram",
      label: "Test profile",
      route: "manual",
      maxDurationSec: 1,
    });
    const accountId = account.accounts[0].id;
    const settings = {
      privacy: "public",
      comments: false,
      duet: false,
      stitch: false,
      madeForKids: false,
      disclosure: false,
      nativeFinish: false,
    };
    const check = { accountId, channel: "instagram", revision, settings };
    const blocked = await tool(owner, "calendar", "check", check);
    assert.equal(blocked.ready, false);
    assert.match(blocked.issues.join(" "), /1.2s/);
    await tool(owner, "accounts", "update", {
      version: account.version,
      id: accountId,
      maxDurationSec: 2,
    });
    const ok = await tool(owner, "calendar", "check", check);
    assert.equal(ok.ready, true);
    const render = await owner(path + "/exports", {
      revision,
      channels: ["instagram"],
    });
    for (let attempt = 0; attempt < 400; attempt++) {
      const job = (await owner(path + "/exports")).find(
        (job) => job.id === render.id,
      );
      if (job?.status === "complete") break;
      assert.notEqual(job?.status, "failed");
      await delay(50);
    }
    const choices = (await tool(owner, "rehearsal")).exports;
    assert.equal(choices[0].jobId, render.id);
    assert.equal((await tool(editor, "rehearsal")).exports, undefined);
    const proof = await owner(
      path + "/exports/" + render.id + "/instagram/verify",
    );
    const handoff = await tool(owner, "rehearsal", "start", {
      ...start,
      channel: "instagram",
      accountId,
      exportId: render.id,
    });
    assert.equal(handoff.channels.instagram.current.status, "handoff");
    assert.equal(handoff.transport, "none");
    const receipt = handoff.channels.instagram.current.consent;
    assert.equal(receipt.approval.by, "reviewer");
    assert.equal(receipt.by, "owner");
    assert.equal(receipt.file.videoSha256, proof.videoSha256);
    assert.equal(receipt.file.manifestSha256, choices[0].manifestSha256);
    const movie = join(
      home,
      "episodes",
      id,
      "deliveries",
      render.id,
      "instagram",
      "video.mp4",
    );
    appendFileSync(movie, "replacement");
    const tampered = await tool(
      owner,
      "rehearsal",
      "confirm",
      {
        version: handoff.version,
        requestId: randomUUID(),
        attemptId: handoff.channels.instagram.current.id,
      },
      400,
    );
    assert.match(tampered.error, /video.mp4 differs/);
    assert.equal(
      (await tool(owner, "rehearsal")).channels.instagram.current.status,
      "handoff",
    );
    truncateSync(movie, receipt.file.bytes);
    assert.deepEqual(
      await owner(path + "/exports/" + render.id + "/instagram/verify"),
      proof,
    );
    const copy = await owner("/api/project/" + id + "?revision=" + revision);
    for (const secret of Object.values(secrets)) assert(!copy.includes(secret));
    const returned = await localUser("/api/project", copy);
    assert.notEqual(returned.id, ep.id);
    const shared = structuredClone(approved.outputs);
    for (const output of Object.values(shared)) delete output.approval;
    assert.deepEqual(returned.outputs, shared);
    assert.deepEqual(returned.protections, saved.protections);
    assert.deepEqual(
      (await localUser("/api/episodes/" + returned.id + "?revision=0")).cues,
      ep.cues,
    );
    const importedNotes = await localUser("/api/workspace/notes", {
      id: returned.id,
      revision,
      action: "read",
      input: {},
    });
    assert.equal(importedNotes.notes[0].text, "Check the framing.");
    assert.equal(
      (
        await localUser("/api/workspace/rights", {
          id: returned.id,
          revision,
          action: "read",
          input: {},
        })
      ).cleared,
      false,
    );
    assert.equal(
      (
        await localUser("/api/workspace/accounts", {
          id: returned.id,
          revision,
          action: "read",
          input: {},
        })
      ).accounts.length,
      0,
    );
    assert.deepEqual(await localUser("/api/episodes/" + ep.id), saved);
    const file = join(home, "episodes", id, "original.mp4");
    const original = readFileSync(file);
    unlinkSync(file);
    const relink = path + "/relink?revision=" + revision;
    await editor(relink, original, 403);
    await owner(relink, Buffer.from("other"), 400);
    assert.equal((await owner(path + "/media")).original, false);
    await owner(relink, original);
    assert.equal((await owner(path + "/media")).original, true);
    await remote.stop();
    remote = await studio(home, config);
    const again = client(remote, "owner");
    assert.deepEqual(await again(path), approved);
    assert.equal((await tool(again, "notes")).notes.length, 1);
    assert.equal(
      (await tool(again, "rehearsal")).channels.instagram.current.status,
      "handoff",
    );
    const retired = await tool(again, "rights", "retire", {
      version: clearance.version,
      id: review.id,
    });
    assert.equal(retired.cleared, false);
    const stale = await tool(
      again,
      "rehearsal",
      "confirm",
      {
        version: handoff.version,
        requestId: randomUUID(),
        attemptId: handoff.channels.instagram.current.id,
      },
      400,
    );
    assert.match(stale.error, /rights/);
  },
);
