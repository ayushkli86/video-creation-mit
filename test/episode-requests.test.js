import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

const run = promisify(execFile);
const originalHome = process.env.VC_DATA;
const home = mkdtempSync(join(tmpdir(), "vc-requests-"));
const cwd = fileURLToPath(new URL("../", import.meta.url));
const server = new McpServer({ name: "requests", version: "1.0" });
const client = new Client({ name: "test", version: "1.0" });
let store, proposals, once;

before(async () => {
  // state.js captures VC_DATA at import time.
  process.env.VC_DATA = home;
  store = await import("../src/episodes/store.js");
  proposals = await import("../src/episodes/proposals.js");
  ({ once } = await import("../src/episodes/requests.js"));
  const { registerEpisodeTools } = await import("../src/episodes/tools.js");
  registerEpisodeTools(server, { env: {} });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  await client.connect(b);
});

after(async () => {
  await client.close();
  await server.close();
  if (originalHome === undefined) delete process.env.VC_DATA;
  else process.env.VC_DATA = originalHome;
  rmSync(home, { recursive: true, force: true });
});

const call = (name, args) => client.callTool({ name, arguments: args });
const parse = (result) => {
  assert.ok(!result.isError, result.content[0].text);
  return JSON.parse(result.content[0].text);
};
const episodes = () => store.listEpisodes().length;

function fixture() {
  const id = randomUUID();
  mkdirSync(join(home, "episodes", id), { recursive: true });
  store.createEpisode(id, "Sample", {
    name: "sample.mp4",
    frames: 90,
    width: 640,
    height: 360,
    hasAudio: false,
    peaks: [],
  });
  return id;
}

const titleRequest = (id) => ({
  id,
  revision: 0,
  channel: "instagram",
  changes: { title: "Private headline" },
  reason: "Private reason",
  limit: 90,
  requestId: randomUUID(),
});

const script = () => ({
  name: "Private draft name",
  scenes: [{ text: "Private line", visual: "loop", duration: 15 }],
  requestId: randomUUID(),
});

// A separate stdio-like process sharing the same data directory.
async function elsewhere(name, args) {
  const worker = `
    import { Client } from "@modelcontextprotocol/sdk/client/index.js";
    import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
    import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
    import { registerEpisodeTools } from "./src/episodes/tools.js";
    const server = new McpServer({ name: "w", version: "1" });
    const client = new Client({ name: "w", version: "1" });
    registerEpisodeTools(server, { env: {} });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    await client.connect(b);
    const [name, args] = JSON.parse(process.env.VC_CALL);
    process.stdout.write(
      JSON.stringify(await client.callTool({ name, arguments: args })),
    );
    await client.close();
  `;
  const { stdout } = await run(
    process.execPath,
    ["--input-type=module", "-e", worker],
    {
      cwd,
      env: {
        ...process.env,
        VC_DATA: home,
        VC_CALL: JSON.stringify([name, args]),
      },
      maxBuffer: 1024 * 1024,
    },
  );
  return JSON.parse(stdout);
}

function records(dir = join(home, "requests")) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? records(join(dir, entry.name))
      : [readFileSync(join(dir, entry.name), "utf8")],
  );
}

async function race(name, args) {
  const results = await Promise.all(
    Array.from({ length: 4 }, () => elsewhere(name, args)),
  );
  const done = results.filter((r) => !r.isError);
  assert.ok(done.length >= 1);
  for (const r of results.filter((r) => r.isError))
    assert.match(r.content[0].text, /still running or its outcome is unknown/);
  for (const r of done)
    assert.equal(r.content[0].text, done[0].content[0].text);
  // A new process reads the same answer from disk.
  const reopened = await elsewhere(name, args);
  assert.equal(reopened.content[0].text, done[0].content[0].text);
  return parse(reopened);
}

test("competing processes make one proposal and one draft per requestId", async () => {
  const id = fixture();
  const request = titleRequest(id);
  const proposed = await race("propose_episode_title", request);
  assert.deepEqual(
    proposals.listProposals(id).map((p) => p.id),
    [proposed.proposalId],
  );

  const prior = episodes();
  const draft = await race("create_episode_from_script", script());
  assert.equal(episodes(), prior + 1);
  assert.equal(store.readEpisode(draft.id).name, "Private draft name");
});

test("a lost response is recovered without a second draft", async () => {
  const prior = episodes();
  const args = script();
  await assert.rejects(
    client.callTool(
      { name: "create_episode_from_script", arguments: args },
      undefined,
      { timeout: 1 },
    ),
  );
  let result;
  for (let attempt = 0; attempt < 600; attempt++) {
    result = await call("create_episode_from_script", args);
    if (!result.isError) break;
    assert.match(result.content[0].text, /still running/);
    await new Promise((done) => setTimeout(done, 50));
  }
  const draft = parse(result);
  assert.equal(episodes(), prior + 1);

  // Defaults and key order do not change the identity of the parameters.
  const [scene] = args.scenes;
  assert.deepEqual(
    parse(
      await call("create_episode_from_script", {
        requestId: args.requestId,
        scenes: [{ framing: "fill", sound: true, offset: 0, ...scene }],
        presentation: "cards",
        name: ` ${args.name} `,
      }),
    ),
    draft,
  );
  // Later edits leave the recorded answer alone.
  store.editEpisode(draft.id, draft.revision, [
    { type: "rename", name: "Renamed" },
  ]);
  assert.deepEqual(
    parse(await call("create_episode_from_script", args)),
    draft,
  );
  const changed = await call("create_episode_from_script", {
    ...args,
    name: "Another",
  });
  assert.match(changed.content[0].text, /different parameters/);
  assert.equal(episodes(), prior + 1);

  rmSync(store.episodeDir(draft.id), { recursive: true });
  const gone = await call("create_episode_from_script", args);
  assert.equal(gone.isError, true);
  assert.match(gone.content[0].text, /no longer available/);
  assert.doesNotMatch(gone.content[0].text, /Private/);
  assert.equal(episodes(), prior);
});

test("film drafts replay and every tool keeps its own identities", async () => {
  const id = fixture();
  const request = titleRequest(id);
  const film = { film: "pulso", requestId: request.requestId };
  const prior = episodes();
  const first = parse(await call("create_episode_from_film", film));
  assert.deepEqual(
    parse(await call("create_episode_from_film", { ...film, variant: "A" })),
    first,
  );
  assert.equal(episodes(), prior + 1);
  parse(await call("propose_episode_title", request));

  // Without a requestId each call stays a separate write.
  const { requestId, ...plain } = request;
  const one = parse(await call("propose_episode_title", plain));
  const two = parse(await call("propose_episode_title", plain));
  assert.notEqual(one.proposalId, two.proposalId);
  assert.ok(
    (await call("propose_episode_title", { ...request, requestId: "../x" }))
      .isError,
  );
});

test("proposals replay after a human decision and fail after deletion", async () => {
  const id = fixture();
  const title = titleRequest(id);
  const variant = {
    id,
    revision: 0,
    channel: "x",
    changes: { post: "Private post" },
    reason: "Private reason",
    allowDurationChange: false,
    requestId: randomUUID(),
  };
  const first = parse(await call("propose_episode_title", title));
  const second = parse(await call("propose_episode_variant", variant));
  assert.equal(second.kind, "adaptation");
  proposals.dismissProposal(id, first.proposalId);
  proposals.acceptProposal(id, 0, second.proposalId);
  assert.deepEqual(parse(await call("propose_episode_title", title)), first);
  assert.deepEqual(
    parse(await call("propose_episode_variant", variant)),
    second,
  );
  assert.equal(proposals.listProposals(id).length, 0);

  const read = parse(await call("get_episode", { id, includeProposals: true }));
  // Human outcomes and their small changes reach a later agent session.
  const seen = Object.fromEntries(
    (read.decisions ?? []).map((d) => [d.proposalId, [d.status, d.changes]]),
  );
  assert.deepEqual(
    seen,
    proposals.listProposalDecisions
      ? {
          [first.proposalId]: ["dismissed", { title: "Private headline" }],
          [second.proposalId]: ["accepted", { post: "Private post" }],
        }
      : {},
  );
  assert.ok(!("decisions" in parse(await call("get_episode", { id }))));

  // The log keeps references and hashes, never the proposed copy.
  assert.doesNotMatch(records().join("\n"), /Private/);

  rmSync(store.episodeDir(id), { recursive: true });
  const gone = await call("propose_episode_title", title);
  assert.match(gone.content[0].text, /no longer available/);
  assert.doesNotMatch(gone.content[0].text, /Private/);
});

test("a confirmed failure frees the identity but an interrupted write never repeats", async () => {
  const requestId = randomUUID();
  await assert.rejects(
    once("tool", requestId, { a: 1 }, async () => {
      throw Error("Nothing was made.");
    }),
    /Nothing was made/,
  );
  assert.deepEqual(
    await once("tool", requestId, { a: 1 }, () => ({ made: 1 })),
    { made: 1 },
  );

  const interrupted = randomUUID();
  const died = run(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import { once } from "./src/episodes/requests.js";
       await once("tool", process.env.VC_ID, { a: 1 }, () => process.exit(7));`,
    ],
    { cwd, env: { ...process.env, VC_DATA: home, VC_ID: interrupted } },
  );
  await assert.rejects(died, { code: 7 });
  let runs = 0;
  await assert.rejects(
    once("tool", interrupted, { a: 1 }, () => ++runs),
    /outcome is unknown/,
  );
  assert.equal(runs, 0);
});
