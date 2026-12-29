import { test, after } from "node:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { examples } from "../studio/episodes/director.js";
const root = mkdtempSync(join(tmpdir(), "vc-director-models-"));
const oldHome = process.env.VC_DATA;
process.env.VC_DATA = root;
after(() => {
  if (oldHome === undefined) delete process.env.VC_DATA;
  else process.env.VC_DATA = oldHome;
  rmSync(root, { recursive: true, force: true });
});
const { handleDirector } = await import("../src/workspace/director.js");
const { handle } = await import("../src/workspace/ai.js");
const { readEpisode, listEpisodes } = await import("../src/episodes/store.js");
const { openWorkspace } = await import("../src/workspace/db.js");
assert.equal((await import("../src/state.js")).home, root);

const rates = [
  { provider: "openai", model: "gpt-fixture", input: "1", output: "2" },
  { provider: "anthropic", model: "claude-fixture", input: "3", output: "4" },
  { provider: "xai", model: "grok-fixture", input: "5", output: "6" },
];
const videoRates = [
  {
    model: "grok-imagine-video-1.5-lite",
    resolution: "720p",
    perSecond: "0.02",
  },
  { model: "grok-imagine-video-1.5", resolution: "1080p", perSecond: "0.05" },
];
const paid = {
  VC_AI_ENABLED: "1",
  VC_SELF_HOST: "1",
  VC_AI_MODELS: JSON.stringify(rates),
  VC_VIDEO_MODELS: JSON.stringify(videoRates),
  VC_AI_OPENAI_API_KEY: "secret-openai",
  VC_AI_ANTHROPIC_API_KEY: "secret-anthropic",
  VC_AI_XAI_API_KEY: "secret-xai",
  VC_AI_BUDGET_USD: "2",
  VC_AI_MAX_JOB_USD: "0.50",
};
const copy = examples("match", "es", 8);
const base = {
  skill: "match",
  channel: "instagram",
  seconds: 8,
  language: "es",
  brief: "A circle on a desk.",
};
const writing = { ...base, modelId: "xai:grok-fixture", task: "script" };
const generating = {
  ...base,
  task: "video",
  modelId: "xai:grok-imagine-video-1.5-lite:720p",
  variant: "B",
  copy,
};
function setup(t, env = paid) {
  const db = openWorkspace(mkdtempSync(join(root, "ledger-")));
  t.after(() => db.close());
  const calls = [];
  const deps = {
    env: { ...env },
    delay: async () => {},
    respond: () => {
      throw Error("Unexpected network request");
    },
    fetch: async (url, init) => {
      calls.push({ url, ...init });
      return deps.respond(url, init);
    },
  };
  const ctx = {
    actor: { id: "owner", role: "owner" },
    db,
    now: "2026-01-02T03:04:05.000Z",
  };
  const run = (action = "read", input = { seconds: 8 }) =>
    handleDirector({ ...ctx, action, input }, deps);
  const confirm = async (input) => {
    const { version, expiresAt, maximumMicros, receipt } = await run(
      "preflight",
      input,
    );
    return {
      ...input,
      version,
      expiresAt,
      maximumMicros,
      receipt,
      consent: true,
    };
  };
  return { calls, deps, run, confirm, ctx };
}

test("no keys, self-host, unsafe catalogue entries or limits cannot silently enable an API", async (t) => {
  const { ctx, calls, deps, run } = setup(t, {});
  assert.deepEqual(await run(), {
    local: true,
    models: [],
    videoModels: [],
    version: 0,
  });
  await assert.rejects(run("preflight", writing), { httpStatus: 403 });
  for (const settings of [
    { VC_AI_BUDGET_USD: "0" },
    { VC_AI_MAX_JOB_USD: "0.000001" },
    { VC_AI_ENABLED: "0" },
    { VC_AI_MODELS: "[]", VC_VIDEO_MODELS: "no" },
    {
      VC_AI_MODELS: JSON.stringify([...rates, rates[0]]),
      VC_VIDEO_MODELS: JSON.stringify([
        { ...videoRates[0], url: "https://bad.invalid" },
      ]),
    },
  ]) {
    deps.env = { ...paid, ...settings };
    const result = await run();
    assert.equal(result.models.length + result.videoModels.length, 0);
  }
  deps.env = { ...paid };
  const data = await run();
  assert.equal(data.models.length, 3);
  assert.equal(data.videoModels.length, 2);
  assert.equal((await run("read", { seconds: 15 })).videoModels.length, 1);
  assert.doesNotMatch(JSON.stringify(data), /secret|API_KEY/);
  await assert.rejects(run("localModels", {}), { httpStatus: 403 });
  for (const role of ["editor", "reviewer"]) {
    ctx.actor.role = role;
    await assert.rejects(run(), { httpStatus: 403 });
    await assert.rejects(run("preflight", writing), { httpStatus: 403 });
  }
  assert.equal(calls.length, 0);
});

test("one exact model, script, rate, brief and clock are bound to each confirmation", async (t) => {
  const { run, deps, confirm, calls, ctx } = setup(t);
  const input = await confirm(writing);
  const other = "openai:gpt-fixture";
  for (const change of [
    { modelId: other },
    { skill: "data" },
    { seconds: 12 },
    { brief: "A new direction" },
    { channel: "x" },
    { language: "en" },
    { maximumMicros: 1 },
  ]) {
    await assert.rejects(run("confirm", { ...input, ...change }), {
      httpStatus: 409,
    });
  }
  await assert.rejects(run("confirm", { ...input, consent: false }), {
    httpStatus: 400,
  });
  await assert.rejects(
    run("preflight", { ...writing, url: "https://bad.invalid" }),
    { httpStatus: 400 },
  );
  deps.env.VC_AI_MODELS = JSON.stringify([
    ...rates.slice(0, 2),
    { ...rates[2], input: "7" },
  ]);
  await assert.rejects(run("confirm", input), { httpStatus: 409 });
  deps.env.VC_AI_MODELS = paid.VC_AI_MODELS;
  ctx.now = "2026-01-02T03:10:01.000Z";
  await assert.rejects(run("confirm", input), { httpStatus: 409 });
  assert.equal(calls.length, 0);
  const ep = {
    id: randomUUID(),
    revision: 0,
    starts: [0],
    end: 240,
    opening: 0,
    outputs: { instagram: { title: "Example", titleFrames: 60 } },
  };
  const selection = { channel: "instagram", cues: [], includeTitle: true };
  const propose = (input) =>
    handle({ ...ctx, episode: ep, action: "preflight", input }, deps);
  await assert.rejects(propose(selection), { httpStatus: 409 });
  assert.equal(
    (await propose({ ...selection, modelId: other })).body.model,
    "gpt-fixture",
  );
});

test("a selected script model receives text only, all three adapters share the owner's ledger", async (t) => {
  const { run, deps, calls, confirm } = setup(t);
  const names = ["api.openai.com", "api.anthropic.com", "api.grok.com"];
  for (const [index, row] of rates.entries()) {
    const request = { ...writing, modelId: row.provider + ":" + row.model };
    const input = await confirm(request);
    assert.equal(calls.length, index);
    deps.respond = () => {
      const usage = { input_tokens: 100, output_tokens: 50, total_tokens: 150 };
      const model = row.model;
      const text = JSON.stringify(copy);
      if (row.provider === "anthropic")
        return Response.json({
          id: "msg_fixture",
          model,
          usage,
          role: "assistant",
          stop_reason: "end_turn",
          content: [{ type: "text", text }],
        });
      if (row.provider === "xai") usage.cost_in_usd_ticks = 2_000_001;
      return Response.json({
        id: row.provider === "xai" ? randomUUID() : "resp_fixture",
        model,
        usage,
        status: "completed",
        output: [
          {
            type: "message",
            role: "assistant",
            content: [{ type: "output_text", text }],
          },
        ],
      });
    };
    const result = await run("confirm", input);
    assert.deepEqual(result.copy, copy);
    assert.equal(result.model, row.model);
    assert.equal(result.chargedMicros, [200, 500, 201][index]);
    const sent = calls[index];
    assert.equal(new URL(sent.url).hostname, names[index]);
    assert.equal(JSON.parse(sent.body).model, row.model);
    assert.match(sent.body, /circle on a desk/);
    assert.doesNotMatch(sent.body, /file:|mp4|secret|alternateOpening/);
    assert.equal(sent.redirect, "error");
    assert.ok(
      Object.values(sent.headers).some((value) =>
        value.endsWith("secret-" + row.provider),
      ),
    );
    await assert.rejects(run("confirm", input), { httpStatus: 409 });
    assert.equal(calls.length, index + 1);
  }
  const status = await run();
  assert.equal(status.budget.spentMicros, 901);
  assert.equal(status.jobs.length, 3);
  assert.doesNotMatch(
    JSON.stringify(status.jobs),
    /circle on a desk|secret|Sigue el/,
  );
});

test("Ollama discovery is opt-in and generation checks the on-disk id again", async (t) => {
  const { run, deps, calls } = setup(t, {});
  const found = {
    name: "qwen3:4b",
    size: 2_000_000_000,
    digest: "a".repeat(64),
    details: { format: "gguf" },
  };
  const tags = () =>
    Response.json({
      models: [
        found,
        { ...found, name: "large:cloud" },
        { ...found, name: "alias", remote_host: "cloud.invalid" },
        { ...found, name: "proxy", remote_model: "other" },
        { ...found, name: "empty", size: 42 },
      ],
    });
  let cloud = false;
  deps.respond = (url) => {
    if (url.endsWith("/tags")) return tags();
    if (url.endsWith("/show"))
      return Response.json({
        capabilities: ["completion", "thinking"],
        details: found.details,
        ...(cloud && { remote_host: "cloud.invalid" }),
      });
    return Response.json({
      model: found.name,
      done: true,
      message: { role: "assistant", content: JSON.stringify(copy) },
    });
  };
  await run();
  assert.equal(calls.length, 0);
  const { models } = await run("localModels", {});
  assert.equal(models.length, 1);
  const input = { ...base, modelId: models[0].id };
  assert.deepEqual((await run("local", input)).copy, copy);
  const body = JSON.parse(calls.at(-1).body);
  assert.equal(body.model, found.name);
  assert.equal(body.format.additionalProperties, false);
  assert.equal(body.think, false);
  assert.equal(body.stream, false);
  assert.equal(body.tools, undefined);
  assert.ok(
    calls.every(
      (call) =>
        call.url.startsWith("http://127.0.0.1:11434/api/") &&
        call.redirect === "error",
    ),
  );
  cloud = true;
  await assert.rejects(run("local", input), /without a cloud/);
  found.digest = "b".repeat(64);
  await assert.rejects(run("local", input), { httpStatus: 409 });
  await assert.rejects(
    run("local", { ...input, endpoint: "https://other.invalid" }),
    { httpStatus: 400 },
  );
  assert.equal(calls.filter((c) => c.url.endsWith("/chat")).length, 1);
  assert.equal((await run()).version, 0);
});

test("local proofreading checks the model again and offers a reversible improvement only for flagged text", async (t) => {
  const { run, deps, calls } = setup(t, {});
  const found = {
    name: "writer",
    size: 5_000_000,
    digest: "b".repeat(64),
    details: { format: "gguf" },
  };
  const shots = ["Dial", "Orange", "Record", "Sun"];
  const raw = { ...copy, shots, openingB: copy.lines[0] };
  let first = raw,
    fix = copy;
  deps.respond = (url, req) => {
    if (url.endsWith("/tags")) return Response.json({ models: [found] });
    if (url.endsWith("/show"))
      return Response.json({
        capabilities: ["completion"],
        details: found.details,
      });
    const body = JSON.parse(req.body);
    const answer = body.format.required.includes("shots") ? first : fix;
    return Response.json({
      model: found.name,
      done: true,
      message: { role: "assistant", content: JSON.stringify(answer) },
    });
  };
  const selection = { ...base, modelId: found.name + "@" + found.digest };
  const chats = () => calls.filter((c) => c.url.endsWith("/chat")).length;
  assert.deepEqual((await run("local", selection)).copy, raw);
  assert.equal(chats(), 1);
  const proof = () => run("local", { ...selection, proofread: true });
  const revised = await proof();
  assert.equal(chats(), 3);
  assert.equal(calls.filter((c) => c.url.endsWith("/show")).length, 3);
  assert.deepEqual(revised.originalCopy, raw);
  assert.deepEqual(revised.copy, { ...copy, shots });
  fix = { ...copy, openingB: "1000 unidades" };
  assert.deepEqual((await proof()).copy, raw);
  fix = { approve: true };
  const failed = await proof();
  assert.deepEqual(failed.copy, raw);
  assert.equal(failed.proofreadFailed, true);
  first = copy;
  assert.deepEqual((await proof()).copy, copy);
  assert.equal(chats(), 8);
  // A caption pass cannot repair shot notes. Still surface the warning
  // during review without requesting a second generation.
  first = { ...copy, shots: ["Dial", "Or:ange", "Record", "Sun"] };
  assert.deepEqual((await proof()).copy, first);
  assert.equal(chats(), 9);
  first = { ...copy, lines: copy.lines.with(2, "Un vin:ilo."), shots };
  fix = {
    lines: ["Cambio innecesario", "98 unidades", "Un vinilo.", "Otro final."],
    openingB: "Otra pregunta",
  };
  const partial = await proof();
  assert.deepEqual(partial.originalCopy, first);
  assert.deepEqual(partial.copy, { ...copy, shots });
  assert.equal(chats(), 11);
  first = {
    ...copy,
    lines: [
      "¿Falta luz?",
      "Corre la cortina.",
      "Entra el sol.",
      "Ahora se lee.",
    ],
  };
  await assert.rejects(proof(), /repeated its example/);
  const hosted = setup(t);
  await assert.rejects(
    hosted.run("preflight", { ...writing, proofread: true }),
    { httpStatus: 400 },
  );
  assert.equal(hosted.calls.length, 0);
});

test("video starts once, waits, imports a real MP4 and keeps both editable openings private", async (t) => {
  const { run, deps, calls, confirm } = setup(t);
  const before = listEpisodes();
  const id = randomUUID();
  const name = "grok-imagine-video-1.5-lite";
  const location = "https://vidgen.x.ai/path/file.mp4?token=private";
  deps.respond = (url) => {
    if (url.endsWith("/generations")) return Response.json({ request_id: id });
    if (url.endsWith(id)) {
      if (calls.length === 2) return Response.json({ status: "pending" });
      return Response.json({
        status: "done",
        model: name,
        video: { url: location, duration: 8, respect_moderation: true },
        usage: { cost_in_usd_ticks: 1_300_000_000 },
      });
    }
    return new Response(readFileSync("examples/signal.mp4"), {
      headers: { "content-type": "video/mp4" },
    });
  };
  const input = await confirm(generating);
  assert.equal(input.maximumMicros, 160000);
  for (const alteration of [
    { variant: "A" },
    { sound: false },
    { copy: { ...copy, openingB: "Different" } },
    { seconds: 12 },
  ]) {
    await assert.rejects(run("confirm", { ...input, ...alteration }), {
      httpStatus: 409,
    });
  }
  assert.equal(calls.length, 0);
  const saved = await run("confirm", input);
  assert.equal(calls.length, 4);
  const [send, , , download] = calls;
  assert.equal(send.url, "https://api.grok.com/v1/videos/generations");
  assert.equal(send.method, "POST");
  assert.equal(JSON.parse(send.body).model, name);
  assert.equal(JSON.parse(send.body).aspect_ratio, "9:16");
  assert.match(send.body, /Subject and continuity/);
  assert.doesNotMatch(send.body, /¿Qué los une|Sigue el|mp4|secret/);
  assert.equal(download.url, location);
  assert.equal(download.headers, undefined);
  assert.equal(download.redirect, "error");
  assert.equal(saved.chargedMicros, 130000);
  const draft = readEpisode(saved.episodeId);
  assert.equal(saved.revision, 2);
  assert.equal(draft.source.frames, 240);
  assert.equal(draft.cues[0].text, copy.openingB);
  assert.equal(readEpisode(draft.id, 1).cues[0].text, copy.lines[0]);
  assert.ok(
    Object.values(draft.outputs).every(
      (o) => !o.approved && o.presentation === "iris",
    ),
  );
  assert.equal(listEpisodes().length, before.length + 1);
  const data = await run();
  assert.equal(data.jobs[0].episodeId, draft.id);
  assert.equal(data.jobs[0].requestId, id);
  assert.doesNotMatch(
    JSON.stringify(data),
    /secret|mp4|token=|vidgen|circle on a desk/,
  );
  assert.equal(draft.source.hasAudio, true);
  // The provider returns a file with sound in both cases.
  const muted = await run(
    "confirm",
    await confirm({ ...generating, sound: false }),
  );
  assert.equal(calls.length, 7);
  assert.equal(JSON.parse(calls[4].body).generate_audio, false);
  assert.equal(readEpisode(muted.episodeId).source.hasAudio, false);
  assert.equal(readEpisode(draft.id).source.hasAudio, true);
});

test("unverifiable clips never trigger a download or a second charge and require reconciliation", async (t) => {
  for (const problem of [
    "host",
    "moderation",
    "duration",
    "cost",
    "model",
    "pending",
  ]) {
    const { run, deps, calls, confirm } = setup(t);
    const id = randomUUID();
    const before = listEpisodes();
    deps.respond = (url) => {
      if (url.endsWith("/generations"))
        return Response.json({ request_id: id });
      const video = {
        duration: 8,
        respect_moderation: true,
        url: "https://vidgen.x.ai/test.mp4",
      };
      const result = {
        model: videoRates[0].model,
        status: "done",
        video,
        usage: { cost_in_usd_ticks: 20000 },
      };
      if (problem === "host") video.url = "https://bad.invalid/test.mp4";
      if (problem === "duration") video.duration = 15;
      if (problem === "moderation") video.respect_moderation = false;
      if (problem === "cost") result.usage.cost_in_usd_ticks = 1_600_000_001;
      if (problem === "model") result.model = videoRates[1].model;
      if (problem === "pending") result.status = "pending";
      return Response.json(result);
    };
    await assert.rejects(run("confirm", await confirm(generating)), {
      httpStatus: 502,
    });
    assert.equal(calls.filter((c) => c.method === "POST").length, 1);
    assert.ok(calls.every((c) => c.url.startsWith("https://api.grok.com/v1/")));
    assert.deepEqual(listEpisodes(), before);
    const status = await run();
    assert.equal(status.budget.needsReview, true);
    assert.equal(status.budget.reservedMicros, 160000);
    await assert.rejects(run("preflight", writing), { httpStatus: 409 });
    await run("reconcile", {
      jobId: status.jobs[0].id,
      version: status.version,
      verified: true,
      chargedMicros: 45000,
    });
    assert.equal((await run()).budget.spentMicros, 45000);
  }
});
