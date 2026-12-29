import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const root = mkdtempSync(join(tmpdir(), "vc-ai-"));
const original = process.env.VC_DATA;
process.env.VC_DATA = root;
after(() => {
  if (original === undefined) delete process.env.VC_DATA;
  else process.env.VC_DATA = original;
  rmSync(root, { force: true, recursive: true });
});

const { handle } = await import("../src/workspace/ai.js");
const { openWorkspace } = await import("../src/workspace/db.js");
const { createEpisode, editEpisode, episodeDir, readEpisode } =
  await import("../src/episodes/store.js");
const { listProposals } = await import("../src/episodes/proposals.js");
assert.equal((await import("../src/state.js")).home, root);

const now = "2026-12-27T12:00:00.000Z";
const owner = { role: "owner", id: "private-owner" };
const selection = { channel: "instagram", includeTitle: true, cues: [1] };
// Synthetic rates exercise integer arithmetic, independent of provider pricing.
const config = {
  VC_SELF_HOST: "1",
  VC_AI_ENABLED: "1",
  VC_AI_PROVIDER: "openai",
  VC_AI_OPENAI_API_KEY: "test-openai-only",
  VC_AI_MODEL: "gpt-fixture",
  VC_AI_INPUT_USD_PER_MILLION: "20",
  VC_AI_OUTPUT_USD_PER_MILLION: "40",
  VC_AI_MAX_JOB_USD: "0.05",
  VC_AI_BUDGET_USD: "0.07",
};

function create() {
  const id = randomUUID();
  mkdirSync(episodeDir(id));
  createEpisode(
    id,
    "Private project",
    {
      name: "private-source.mp4",
      width: 720,
      height: 1280,
      frames: 300,
      hasAudio: true,
      peaks: [1],
    },
    [
      { start: 5, end: 49, text: "Earlier words" },
      { start: 50, end: 80, text: "Selected words" },
      { start: 80, end: 120, text: "Omitted caption" },
      { start: 120, end: 160, text: "Straddling caption" },
      { start: 160, end: 180, text: "Later words" },
    ],
  );
  return editEpisode(
    id,
    0,
    [
      { type: "cut", starts: [0, 50, 100], opening: 1 },
      {
        type: "edit",
        channel: "instagram",
        changes: { title: "Current title", post: "Private account" },
      },
      { type: "approve", channel: "instagram", approved: true },
    ],
    { human: true },
  );
}

function result(text = '{"title":"Suggested title"}') {
  return {
    id: "resp_fixture",
    model: "gpt-fixture",
    status: "completed",
    usage: { input_tokens: 1200, output_tokens: 150 },
    output: [
      {
        type: "message",
        role: "assistant",
        content: [{ type: "output_text", text }],
      },
    ],
  };
}

function fixture(t, overrides = {}) {
  const dir = mkdtempSync(join(root, "db-"));
  function open() {
    const db = openWorkspace(dir);
    t.after(() => db.close());
    return db;
  }
  const db = open(),
    episode = create(),
    calls = [];
  const deps = {
    env: { ...config, ...overrides },
    respond: () =>
      Response.json(result(), { headers: { "x-request-id": "req_fixture" } }),
    fetch: async (url, init) => {
      calls.push({ url, init });
      return deps.respond();
    },
  };
  const run = (action = "read", input = {}, context = {}) =>
    handle({ episode, actor: owner, now, db, action, input, ...context }, deps);
  const review = async (choice = selection, context) => {
    const { version, expiresAt, maximumMicros, receipt } = await run(
      "preflight",
      choice,
      context,
    );
    return {
      ...choice,
      consent: true,
      version,
      expiresAt,
      maximumMicros,
      receipt,
    };
  };
  return { db, episode, calls, deps, open, run, review };
}

test("local by default, ignoring personal credentials and incomplete or unsafe service settings", async (t) => {
  const { run, deps, calls, db } = fixture(t);
  deps.env = new Proxy(
    {},
    {
      get: (_, name) => {
        assert.equal(name, "VC_AI_ENABLED");
        return undefined;
      },
    },
  );
  assert.deepEqual(await run(), { mode: "local", version: 0 });
  for (const change of [
    { VC_SELF_HOST: "0" },
    { VC_AI_ENABLED: "true" },
    { VC_AI_PROVIDER: "other" },
    {
      VC_AI_OPENAI_API_KEY: undefined,
      OPENAI_API_KEY: "ignored",
      ANTHROPIC_API_KEY: "ignored",
    },
    { VC_AI_OPENAI_API_KEY: "invalid\nkey" },
    { VC_AI_MODEL: "" },
    { VC_AI_MODEL: "gpt-a/../path" },
    { VC_AI_INPUT_USD_PER_MILLION: "0" },
    { VC_AI_OUTPUT_USD_PER_MILLION: "NaN" },
    { VC_AI_MAX_JOB_USD: "0.049999" },
    { VC_AI_BUDGET_USD: "1e10" },
  ]) {
    deps.env = { ...config, ...change };
    assert.equal((await run()).mode, "local");
    await assert.rejects(run("preflight", selection), { httpStatus: 403 });
    await assert.rejects(run("confirm", { env: config }), { httpStatus: 403 });
  }
  assert.equal(calls.length, 0);
  assert.deepEqual(db.list("ai"), []);
});

test("consent is bound to the exact selection, account, model, cost, workspace, time and episode revision", async (t) => {
  const { run, review, deps, episode, calls, db, open } = fixture(t);
  for (const role of ["editor", "reviewer"]) {
    const actor = { role, id: "other" };
    await assert.rejects(run("preflight", selection, { actor }), {
      httpStatus: 403,
    });
    await assert.rejects(run("confirm", await review(), { actor }), {
      httpStatus: 403,
    });
    await assert.rejects(run("reconcile", {}, { actor }), { httpStatus: 403 });
  }
  for (const bad of [
    { cues: [0] },
    { cues: [3] },
    { cues: [4] },
    { cues: [1, 1] },
    { cues: [2, 1] },
    { includeTitle: false, cues: [] },
    { channel: "constructor" },
    { endpoint: "other" },
    { images: [] },
    { prompt: "arbitrary input" },
    { key: "ignored" },
  ])
    await assert.rejects(run("preflight", { ...selection, ...bad }));
  await assert.rejects(run("retry", {}));
  const consent = await review();
  for (const bad of [
    { consent: false },
    { consent: undefined },
    { version: 3 },
    { receipt: "1".repeat(64) },
    { expiresAt: consent.expiresAt + 1 },
    { maximumMicros: 1 },
    { includeTitle: false },
    { channel: "youtube" },
    { cues: [] },
    { provider: "anthropic" },
    { fetch: "external" },
  ])
    await assert.rejects(run("confirm", { ...consent, ...bad }));
  const changed = structuredClone(episode);
  changed.cues[1].text = "Changed";
  for (const context of [
    { episode: changed },
    { episode: { ...episode, revision: 2 } },
    { actor: { ...owner, id: "other" } },
    { now: "2026-12-27T12:05:00.000Z" },
    { db: open() },
  ])
    await assert.rejects(run("confirm", consent, context), { httpStatus: 409 });
  deps.env.VC_AI_MODEL = "gpt-other";
  await assert.rejects(run("confirm", consent), { httpStatus: 409 });
  assert.equal(calls.length, 0);
  assert.deepEqual(db.list("ai"), []);
});

test("reject overly long title intervals, hidden titles and input above the conservative byte limit", async (t) => {
  const { episode, run, calls } = fixture(t);
  for (const titleFrames of [91, 0]) {
    const copy = structuredClone(episode);
    copy.outputs.instagram.titleFrames = titleFrames;
    await assert.rejects(
      run("preflight", selection, { episode: copy }),
      /1–90/,
    );
  }
  const cues = Array.from({ length: 4 }, (_, i) => ({
    start: 50 + 10 * i,
    end: 60 + 10 * i,
    text: "é".repeat(240),
  }));
  await assert.rejects(
    run(
      "preflight",
      { ...selection, cues: [0, 1, 2, 3] },
      { episode: { ...episode, cues } },
    ),
    /less text/,
  );
  assert.equal(calls.length, 0);
});

test("OpenAI sends precisely the reviewed text and times, then saves one pending title without applying it", async (t) => {
  const { db, episode, calls, run, review } = fixture(t);
  const quote = await run("preflight", selection);
  assert.equal(quote.maximumMicros, 50000);
  assert.equal(quote.provider, "openai");
  assert.equal(quote.model, "gpt-fixture");
  assert.equal(quote.inputBytes, Buffer.byteLength(JSON.stringify(quote.body)));
  assert.doesNotMatch(
    JSON.stringify(quote),
    /private|test-openai|Earlier|Later|Omitted|Straddling/i,
  );
  assert.deepEqual(JSON.parse(quote.body.input), {
    channel: "instagram",
    fps: 30,
    start: 50,
    endExclusive: 140,
    title: "Current title",
    captions: [{ start: 50, endExclusive: 80, text: "Selected words" }],
  });
  const consent = await review();
  assert.equal(calls.length, 0);
  assert.deepEqual(db.list("ai"), []);
  const done = await run("confirm", consent);
  const [{ url, init }] = calls;
  assert.equal(url, "https://api.openai.com/v1/responses");
  assert.equal(init.redirect, "error");
  assert.equal(init.method, "POST");
  assert.equal(init.headers.authorization, "Bearer test-openai-only");
  assert.deepEqual(JSON.parse(init.body), quote.body);
  assert.equal(quote.body.store, false);
  assert.equal(quote.body.max_output_tokens, 250);
  assert.equal(quote.body.tools, undefined);
  const [proposal] = listProposals(episode.id);
  assert.equal(proposal.id, done.proposalId);
  assert.equal(proposal.revision, episode.revision);
  assert.equal(proposal.limit, 90);
  assert.equal(proposal.channel, "instagram");
  assert.deepEqual(proposal.changes, { title: "Suggested title" });
  assert.deepEqual(readEpisode(episode.id), episode);
  await assert.rejects(run("confirm", consent), { httpStatus: 409 });
  assert.equal(calls.length, 1);
  assert.deepEqual(
    (await run("read", {}, { actor: { role: "editor" } })).jobs,
    [],
  );
  const [job] = (await run()).jobs;
  assert.equal(job.id, done.jobId);
  assert.equal(job.episodeId, episode.id);
  assert.equal(job.requestId, "req_fixture");
  assert.equal(job.responseId, "resp_fixture");
  assert.equal(job.model, "gpt-fixture");
  assert.deepEqual(job.rates, { input: 20_000_000, output: 40_000_000 });
  assert.deepEqual(job.usage, { input: 1200, output: 150 });
  assert.equal(job.chargedMicros, 30000);
  for (const { section, scope, version } of db.history())
    assert.doesNotMatch(
      JSON.stringify(db.read(section, scope, version)),
      /private|test-openai|Selected words|Current title|Suggested title|receipt|instructions/i,
    );
});

test("two episodes compete for $0.07 across SQLite connections, one reserves $0.05 and spends $0.03", async (t) => {
  const { run, review, calls, deps, open } = fixture(t);
  const second = { episode: create(), db: open() };
  const firstConsent = await review();
  const secondConsent = await review(selection, second);
  const gate = Promise.withResolvers();
  deps.respond = () => gate.promise;
  const first = run("confirm", firstConsent);
  const pending = await run("read", {}, second);
  assert.equal(pending.budget.remainingMicros, 20000);
  assert.equal(pending.budget.reservedMicros, 50000);
  assert.equal(pending.jobs[0].status, "reserved");
  assert.equal(pending.jobs[0].canReconcile, false);
  await assert.rejects(run("confirm", secondConsent, second), {
    httpStatus: 409,
  });
  await assert.rejects(review(selection, second), /Insufficient/);
  assert.equal(calls.length, 1);
  gate.resolve(Response.json(result()));
  await first;
  assert.deepEqual((await run("read", {}, second)).budget, {
    limitMicros: 70000,
    spentMicros: 30000,
    remainingMicros: 40000,
    reservedMicros: 0,
    alert: false,
    needsReview: false,
  });
  await assert.rejects(review(), /Insufficient/);
  assert.deepEqual(listProposals(second.episode.id), []);
});

test("Anthropic uses only its Messages transport, with caption-only consent and a visible threshold alert", async (t) => {
  const { deps, run, calls, review } = fixture(t, {
    VC_AI_PROVIDER: "anthropic",
    VC_AI_MODEL: "claude-fixture",
    VC_AI_ANTHROPIC_API_KEY: "test-anthropic-only",
    VC_AI_BUDGET_USD: "0.0625",
  });
  const choice = { ...selection, includeTitle: false };
  const quote = await run("preflight", choice);
  const gate = Promise.withResolvers();
  deps.respond = () => gate.promise;
  const sent = run("confirm", await review(choice));
  assert.equal((await run()).budget.alert, true);
  const [{ url, init }] = calls;
  assert.equal(url, "https://api.anthropic.com/v1/messages");
  assert.equal(init.headers["x-api-key"], "test-anthropic-only");
  assert.equal(init.headers["anthropic-version"], "2023-06-01");
  assert.equal(init.headers.authorization, undefined);
  assert.equal(init.redirect, "error");
  assert.deepEqual(JSON.parse(init.body), quote.body);
  assert.equal(quote.body.max_tokens, 250);
  assert.equal(quote.body.messages[0].role, "user");
  assert.doesNotMatch(
    init.body,
    /Current title|private|test-openai|test-anthropic/i,
  );
  gate.resolve(
    Response.json({
      id: "msg_fixture",
      model: "claude-fixture",
      role: "assistant",
      stop_reason: "end_turn",
      usage: { input_tokens: 2000, output_tokens: 250 },
      content: [{ type: "text", text: '{"title":"Another opening"}' }],
    }),
  );
  await sent;
  const state = await run();
  assert.equal(state.budget.alert, true);
  assert.equal(state.budget.remainingMicros, 12500);
  assert.equal(state.jobs[0].responseId, "msg_fixture");
  assert.equal(calls.length, 1);
});

test("failed, ambiguous and invalid results hold funds, never retry and never leak provider data", async (t) => {
  const { deps, run, review, calls, episode } = fixture(t, {
    VC_AI_BUDGET_USD: "1",
  });
  const failures = [
    () => {
      throw Error("test-openai-only");
    },
    () => new Response("sensitive provider message", { status: 429 }),
    () => new Response("not JSON"),
    () => Response.json({ ...result(), usage: null }),
    () => Response.json({ ...result(), model: "different-model" }),
    () =>
      Response.json({
        ...result(),
        usage: { input_tokens: 2001, output_tokens: 100 },
      }),
    () =>
      Response.json({
        ...result(),
        usage: { input_tokens: 200, output_tokens: 100, total_tokens: 800 },
      }),
    () => Response.json({ ...result(), service_tier: "priority" }),
    () => Response.json({ ...result(), status: "incomplete" }),
    () => Response.json({ ...result(), output: [{ type: "tool_call" }] }),
    ...["Current title", "   ", "a".repeat(121), "x\ny"].map(
      (title) => () => Response.json(result(JSON.stringify({ title }))),
    ),
    () =>
      Response.json(
        result('{"title":"sensitive provider message","approved":true}'),
      ),
  ];
  for (const [index, failure] of failures.entries()) {
    deps.respond = failure;
    const consent = await review();
    await assert.rejects(run("confirm", consent), (error) => {
      assert.match(error.message, /reserved/);
      assert.doesNotMatch(error.message, /sensitive|test-openai|Zod/);
      return true;
    });
    const state = await run();
    const [job] = state.jobs;
    assert.equal(job.status, "held");
    assert.equal(job.canReconcile, true);
    assert.equal(state.budget.reservedMicros, 50000);
    assert.equal(state.budget.needsReview, true);
    assert.doesNotMatch(
      JSON.stringify(state),
      /sensitive|test-openai|Current title/,
    );
    await assert.rejects(review(), /outstanding charge/);
    await assert.rejects(run("confirm", consent), { httpStatus: 409 });
    assert.equal(calls.length, index + 1);
    const verified = {
      jobId: job.id,
      version: state.version,
      chargedMicros: 1000,
      verified: true,
    };
    await assert.rejects(run("reconcile", { ...verified, verified: false }));
    await assert.rejects(run("reconcile", { ...verified, chargedMicros: -1 }));
    await assert.rejects(run("reconcile", { ...verified, version: 0 }), {
      httpStatus: 409,
    });
    await run("reconcile", verified);
    const reconciled = await run();
    assert.equal(reconciled.budget.spentMicros, (index + 1) * 1000);
    assert.equal(reconciled.budget.reservedMicros, 0);
    await assert.rejects(
      run("reconcile", { ...verified, version: reconciled.version }),
      { httpStatus: 409 },
    );
  }
  assert.deepEqual(listProposals(episode.id), []);
});

test("a human edit during the request wins and the old revision cannot receive a proposal", async (t) => {
  const { deps, episode, run, review } = fixture(t);
  deps.respond = () => {
    editEpisode(episode.id, episode.revision, [
      { type: "rename", name: "Human edit" },
    ]);
    return Response.json(result());
  };
  await assert.rejects(run("confirm", await review()), { httpStatus: 409 });
  assert.deepEqual(listProposals(episode.id), []);
  assert.equal((await run()).budget.reservedMicros, 50000);
  assert.equal(readEpisode(episode.id).name, "Human edit");
});

test("an interrupted call is recoverable only after its grace period and cannot settle twice", async (t) => {
  const { deps, episode, run, review, open } = fixture(t);
  const gate = Promise.withResolvers();
  deps.respond = () => gate.promise;
  const sent = run("confirm", await review());
  const state = await run();
  const confirm = {
    version: state.version,
    verified: true,
    jobId: state.jobs[0].id,
    chargedMicros: 0,
  };
  await assert.rejects(run("reconcile", confirm), { httpStatus: 409 });
  const restarted = { db: open(), now: "2026-12-27T12:06:00.000Z" };
  const recovered = await run("read", {}, restarted);
  assert.equal(recovered.budget.needsReview, true);
  assert.equal(recovered.jobs[0].canReconcile, true);
  assert.equal(recovered.budget.reservedMicros, 50000);
  await run("reconcile", confirm, restarted);
  gate.resolve(Response.json(result()));
  await assert.rejects(sent, { httpStatus: 409 });
  assert.equal((await run()).budget.remainingMicros, 70000);
  assert.deepEqual(listProposals(episode.id), []);
});

test("in-flight settlements preserve other reservations and round fractional microdollars up", async (t) => {
  const { deps, review, run, open } = fixture(t, {
    VC_AI_INPUT_USD_PER_MILLION: "0.001",
    VC_AI_OUTPUT_USD_PER_MILLION: "0.001",
    VC_AI_BUDGET_USD: "0.000006",
    VC_AI_MAX_JOB_USD: "0.000003",
  });
  const second = { episode: create(), db: open() };
  const gate = Promise.withResolvers();
  deps.respond = () => gate.promise;
  const first = run("confirm", await review());
  deps.respond = () => Response.json(result());
  await run("confirm", await review(selection, second), second);
  const pending = await run();
  assert.equal(pending.budget.spentMicros, 2);
  assert.equal(pending.budget.reservedMicros, 3);
  assert.equal(pending.budget.remainingMicros, 1);
  gate.resolve(Response.json(result()));
  await first;
  const settled = await run();
  assert.equal(settled.budget.spentMicros, 4);
  assert.equal(settled.budget.remainingMicros, 2);
  assert.equal(settled.jobs.length, 2);
});

// Exercise the shared-panel event handlers without starting a browser or server.
test("panel requires selection and explicit cost consent, handles errors and leaves local mode offline", async (t) => {
  class Node {
    constructor(tag) {
      this.tag = tag;
      this.children = [];
      this.checked = false;
      this.dataset = {};
      this.style = { setProperty() {} };
      this.attrs = {};
    }
    setAttribute(name, value) {
      this.attrs[name] = value;
    }
    querySelectorAll(tag) {
      return this.all(tag);
    }
    append(...children) {
      this.children.push(...children);
    }
    replaceChildren(...children) {
      this.children = children;
    }
    get textContent() {
      return this.children.map((child) => child.textContent ?? child).join(" ");
    }
    all(tag) {
      return [
        this,
        ...this.children.flatMap((child) =>
          child instanceof Node ? child.all() : [],
        ),
      ].filter((node) => !tag || node.tag === tag);
    }
    button(label) {
      return this.all("button").find((node) =>
        node.textContent.startsWith(label),
      );
    }
  }
  const doc = globalThis.document;
  globalThis.document = {
    createElement: (tag) => new Node(tag),
    getElementById: () => new Node("div"),
    querySelectorAll: () => [],
  };
  t.after(() => {
    if (doc === undefined) delete globalThis.document;
    else globalThis.document = doc;
  });
  const { mount } = await import("../studio/workspace/ai.js");
  const { run, episode, calls, deps } = fixture(t);
  const host = new Node("main");
  const ctx = {
    channel: "instagram",
    signal: new AbortController().signal,
    request: run,
    role: "owner",
    episode,
  };
  deps.env.VC_AI_ENABLED = "0";
  await mount(host, ctx);
  assert.match(host.textContent, /Claude Code or Codex/);
  assert.match(host.textContent, /subscription limits/);
  assert.match(host.textContent, /MCP/);
  assert.equal(host.all("button").length, 6);
  assert.match(host.all("textarea")[0].value, /propose_episode_title/);
  host.button("Plan next week").onclick();
  assert.match(host.all("textarea")[0].value, /plan_episode_drafts/);
  assert.equal(calls.length, 0);
  deps.env.VC_AI_ENABLED = "1";
  await mount(host, { ...ctx, role: "editor" });
  assert.equal(host.all("input").length, 0);
  await mount(host, ctx);
  assert.equal(host.button("Review text").disabled, true);
  host.all("input")[1].checked = true;
  host
    .all("section")
    .find((node) => node.onchange)
    .onchange();
  assert.equal(host.button("Review text").disabled, false);
  await host.button("Review text").onclick();
  assert.match(host.textContent, /Selected words/);
  assert.doesNotMatch(
    host.textContent,
    /Current title|Omitted caption|test-openai/,
  );
  assert.match(host.textContent, /\$0.05 maximum/);
  const submit = host.button("Send to OpenAI");
  assert.equal(submit.disabled, true);
  await submit.onclick();
  assert.equal(calls.length, 0);
  const [consent] = host.all("input");
  consent.checked = true;
  consent.onchange();
  assert.equal(submit.disabled, false);
  deps.respond = () => new Response("", { status: 503 });
  await Promise.all([submit.onclick(), submit.onclick()]);
  assert.equal(calls.length, 1);
  assert.match(host.textContent, /reserved/);
  assert.equal(
    host.all("p").some((node) => node.role === "alert"),
    true,
  );
  await host.button("Check workspace status").onclick();
  assert.match(host.textContent, /Verify the outstanding charge/);
  assert.equal(host.button("Record verified charge").disabled, true);
  assert.equal(host.button("Review text"), undefined);
});
test("provider selection observes the destination trim, gaps and actual retained title frames", async (t) => {
  const { episode, run, calls } = fixture(t);
  episode.outputs.instagram.range = { start: 80, end: 190 };
  episode.skips = [{ start: 91, end: 121 }];
  for (const index of [1, 2, 3])
    await assert.rejects(
      run("preflight", { ...selection, cues: [index] }),
      /inside/,
    );
  const review = await run("preflight", { ...selection, cues: [4] });
  assert.equal(review.context.start, 80);
  assert.equal(review.context.endExclusive, 190);
  assert.deepEqual(
    review.context.captions.map((c) => c.text),
    ["Later words"],
  );
  assert.equal(calls.length, 0);
});
test("a server post must cite an explicitly selected retained caption and stays pending", async (t) => {
  const { run, episode, calls, deps, review } = fixture(t);
  const choice = {
    task: "post",
    channel: "instagram",
    cues: [4],
    includeTitle: false,
  };
  const quote = await run("preflight", choice);
  assert.deepEqual(quote.context.captions, [
    { start: 160, endExclusive: 180, text: "Later words" },
  ]);
  assert.doesNotMatch(
    JSON.stringify(quote.body),
    /Earlier words|Current title|Private account/,
  );
  const receipt = await review(choice);
  await assert.rejects(
    run("confirm", { ...receipt, task: "opening", allowDurationChange: true }),
    { httpStatus: 409 },
  );
  assert.equal(calls.length, 0);
  deps.respond = () =>
    Response.json(
      result('{"post":"With these later words.","evidenceStart":160}'),
    );
  const suggestion = await run("confirm", receipt);
  assert.equal(suggestion.post, "With these later words.");
  const [proposal] = listProposals(episode.id);
  assert.deepEqual(proposal.changes, { post: suggestion.post });
  assert.match(proposal.reason, /160, 180.*Later words/);
  assert.equal(proposal.allowDurationChange, false);
  assert.deepEqual(readEpisode(episode.id), episode);
  assert.equal((await run()).jobs[0].task, "post");
});

test("a server opening is confined to the selected source starts with explicit trim consent", async (t) => {
  const { run, episode, calls, deps, review } = fixture(t);
  const choice = {
    task: "opening",
    channel: "instagram",
    cues: [2, 4],
    includeTitle: false,
    allowDurationChange: true,
  };
  await assert.rejects(
    review({ ...choice, allowDurationChange: false }),
    /duration/,
  );
  await assert.rejects(review({ ...choice, cues: [1] }), /later/);
  await assert.rejects(
    review(choice, {
      episode: {
        ...episode,
        protections: { instagram: [{ start: 55, end: 60 }] },
      },
    }),
    /protected/,
  );
  assert.equal(calls.length, 0);
  deps.respond = () => Response.json(result('{"start":80}'));
  const next = await run("confirm", await review(choice));
  assert.equal(next.start, 80);
  const [proposal] = listProposals(episode.id);
  assert.deepEqual(proposal.changes, {
    range: { start: 80, end: episode.end },
  });
  assert.equal(proposal.allowDurationChange, true);
  assert.deepEqual(readEpisode(episode.id), episode);
});

test("unselected evidence, extra fields or a provider-chosen arbitrary cut never enter Review", async (t) => {
  for (const [task, response] of [
    ["post", '{"post":"Claim","evidenceStart":50}'],
    ["opening", '{"start":81}'],
    ["post", '{"post":"Claim","evidenceStart":80,"approved":true}'],
  ]) {
    const { run, episode, deps, review } = fixture(t);
    const consent = await review({
      task,
      channel: "instagram",
      includeTitle: false,
      cues: [2],
      allowDurationChange: task === "opening",
    });
    deps.respond = () => Response.json(result(response));
    await assert.rejects(run("confirm", consent), /reserved/);
    assert.deepEqual(listProposals(episode.id), []);
  }
});
