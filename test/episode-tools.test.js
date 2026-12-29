import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

const originalHome = process.env.VC_DATA;
const home = mkdtempSync(join(tmpdir(), "vc-episode-tools-"));
const server = new McpServer({ name: "episode-tools", version: "1.0" });
const client = new Client({ name: "test", version: "1.0" });
let store;
const requested = [];
const localWriter = {
  name: "studio:writer",
  size: 5_000_000,
  digest: "c".repeat(64),
  details: { format: "gguf" },
};
const writerCopy = {
  lines: ["¿Lo oyes?", "La anilla", "Naranja roja", "Burbujas"],
  openingB: "Abre la lata.",
  shots: ["Anilla", "Latón", "Rodaja", "Espuma"],
};
async function localFetch(url, options) {
  requested.push({ url, options });
  if (url.endsWith("/tags")) return Response.json({ models: [localWriter] });
  if (url.endsWith("/show"))
    return Response.json({
      details: localWriter.details,
      capabilities: ["completion"],
    });
  return Response.json({
    model: localWriter.name,
    done: true,
    message: { role: "assistant", content: JSON.stringify(writerCopy) },
  });
}

before(async () => {
  // state.js captures VC_DATA at import time.
  process.env.VC_DATA = home;
  store = await import("../src/episodes/store.js");
  const { registerEpisodeTools } = await import("../src/episodes/tools.js");
  registerEpisodeTools(server, { fetch: localFetch, env: {} });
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

function fixture(cues = []) {
  const id = randomUUID();
  mkdirSync(join(home, "episodes", id), { recursive: true });
  store.createEpisode(
    id,
    "Sample",
    {
      name: "sample.mp4",
      frames: Math.max(12, cues.length),
      width: 640,
      height: 360,
      hasAudio: false,
      peaks: [0, 0],
    },
    cues,
  );
  return id;
}

const call = (name, args = {}) => client.callTool({ name, arguments: args });
async function data(...args) {
  const result = await call(...args);
  assert.ok(!result.isError, result.content[0].text);
  return JSON.parse(result.content[0].text);
}

test("the episode tools omit human inputs and paginate long transcripts", async () => {
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((tool) => tool.name).sort(), [
    "compare_episode",
    "create_episode_from_film",
    "create_episode_from_script",
    "draft_local_script",
    "edit_episode",
    "export_episode",
    "get_episode",
    "get_episode_plan",
    "list_director_skills",
    "list_episodes",
    "list_film_templates",
    "list_local_script_models",
    "plan_director_cut",
    "plan_episode_drafts",
    "plan_film_cut",
    "preview_episode_frame",
    "propose_episode_title",
    "propose_episode_variant",
  ]);
  for (const tool of tools) {
    assert.doesNotMatch(
      JSON.stringify(tool.inputSchema),
      /"approve[d]?"|"human"|"publish"/,
    );
  }
  const cues = Array.from({ length: 3000 }, (_, start) => ({
    start,
    end: start + 1,
    text: "a".repeat(240),
  }));
  const id = fixture(cues);
  const list = await data("list_episodes");
  assert.ok(
    list.episodes.some((item) => item.id === id && item.revision === 0),
  );
  const first = await data("get_episode", { id });
  assert.equal(first.cueCount, cues.length);
  assert.ok(!("peaks" in first.source));
  assert.ok(JSON.stringify(first).length < 20000);
  assert.equal(first.nextCueOffset, first.cues.length);
  const last = await data("get_episode", { id, revision: 0, cueOffset: 2999 });
  assert.deepEqual(last.cues, cues.slice(-1));
  assert.equal(last.nextCueOffset, null);
});

test("Director plans privately and writes a new two-opening draft with one review interval", async () => {
  const before = await data("list_episodes");
  const { skills } = await data("list_director_skills", { language: "es" });
  assert.equal(skills.length, 9);
  const args = { skill: "data", language: "es", channel: "x", variant: "B" };
  const plan = await data("plan_director_cut", args);
  assert.equal(
    plan.script.scenes[0].text,
    skills.find((s) => s.skill === "data").example.openingB,
  );
  assert.match(plan.footagePrompt, /16:9/);
  for (const extra of [
    { seconds: 0 },
    { modelId: "other" },
    { copy: { lines: [], openingB: "No" } },
    { approve: true },
  ])
    assert.ok((await call("plan_director_cut", { ...args, ...extra })).isError);
  assert.deepEqual(await data("list_episodes"), before);
  const { id, revision } = await data(
    "create_episode_from_script",
    plan.script,
  );
  assert.equal(revision, 2);
  const previous = store.readEpisode(id, revision - 1);
  const chosen = store.readEpisode(id);
  assert.deepEqual(previous.outputs, chosen.outputs);
  assert.deepEqual(previous.cues.slice(1), chosen.cues.slice(1));
  assert.equal(previous.cues[0].text, plan.script.alternateOpening);
  assert.equal(chosen.cues[0].text, plan.script.scenes[0].text);
  for (const [channel, output] of Object.entries(chosen.outputs)) {
    const diff = await data("compare_episode", {
      id,
      revision,
      from: revision - 1,
      channel,
    });
    assert.deepEqual(diff.ranges, plan.changed);
    assert.equal(output.approved, false);
    assert.equal(diff.audioChanged, false);
    assert.equal(diff.durationChanged, false);
  }
});

test("local MCP scripts require an explicit installed writer and never change an episode", async () => {
  assert.equal(requested.length, 0);
  const before = await data("list_episodes");
  const { models } = await data("list_local_script_models");
  assert.equal(models[0].model, localWriter.name);
  const input = {
    skill: "food",
    language: "es",
    seconds: 8,
    channel: "instagram",
    brief: "Naranja roja con gas",
  };
  const selected = { ...input, modelId: models[0].id };
  for (const args of [
    input,
    { ...selected, url: "http://example.invalid" },
    { ...selected, modelId: "studio:writer" },
  ])
    assert.ok((await call("draft_local_script", args)).isError);
  const result = await data("draft_local_script", selected);
  assert.deepEqual(result.copy, writerCopy);
  assert.equal(result.model, localWriter.name);
  assert.equal(requested.filter((r) => r.url.endsWith("/chat")).length, 1);
  assert.ok(
    requested.every((r) => r.url.startsWith("http://127.0.0.1:11434/api/")),
  );
  const plan = await data("plan_director_cut", { ...input, copy: result.copy });
  assert.deepEqual(plan.warnings, result.warnings);
  assert.equal(plan.script.scenes[0].text, writerCopy.lines[0]);
  assert.deepEqual(await data("list_episodes"), before);
  const { registerEpisodeTools } = await import("../src/episodes/tools.js");
  const hosted = [];
  registerEpisodeTools(
    { registerTool: (name) => hosted.push(name) },
    { env: { VC_SELF_HOST: "1" } },
  );
  assert.ok(hosted.includes("plan_director_cut"));
  assert.ok(
    !hosted.includes("list_local_script_models") &&
      !hosted.includes("draft_local_script"),
  );
});

test("agent batches cannot approve, spoof a human or modify approved cuts", async () => {
  const id = fixture();
  const channel = "instagram";
  const edit = { type: "edit", channel, changes: { title: "Agent" } };
  const approve = { type: "approve", channel, approved: true };
  const batch = { id, revision: 0, operations: [edit] };
  for (const args of [
    { ...batch, human: true },
    { ...batch, approved: true },
    { ...batch, publish: true },
    { ...batch, operations: [edit, approve] },
    { ...batch, operations: [{ ...approve, approved: false }] },
    { ...batch, operations: [{ ...edit, human: true }] },
    {
      ...batch,
      operations: [{ ...edit, changes: { title: "Agent", approved: true } }],
    },
    { ...batch, operations: [{ type: "publish", channel }] },
  ]) {
    assert.equal((await call("edit_episode", args)).isError, true);
  }
  assert.equal(store.readEpisode(id).revision, 0);
  store.editEpisode(id, 0, [approve], { human: true });
  for (const op of [edit, { type: "cut", end: 11 }]) {
    const result = await call("edit_episode", {
      id,
      revision: 1,
      operations: [op],
    });
    assert.equal(result.isError, true);
  }
  const edited = await data("edit_episode", {
    id,
    revision: 1,
    operations: [{ ...edit, channel: "x" }],
  });
  assert.equal(edited.outputs.instagram.approved, true);
  assert.equal(edited.outputs.x.title, "Agent");
});

test("draft edits, absolute source previews and fresh local deliveries use the named revision", async () => {
  const id = fixture();
  const channel = "instagram";
  const source = join(store.episodeDir(id), "source.mp4");
  // White on [3,6), a noisy midpoint, black elsewhere.
  execFileSync("ffmpeg", [
    "-v",
    "error",
    "-nostdin",
    "-f",
    "lavfi",
    "-i",
    "color=black:s=640x360:r=30,drawbox=color=white:t=fill:enable='between(n,3,5)',noise=alls=100:allf=t:enable='eq(n,6)'",
    "-frames:v",
    "12",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    source,
  ]);
  const initial = await data("get_episode", { id });
  const request = {
    id,
    revision: initial.revision,
    operations: [
      { type: "rename", name: "New name" },
      { type: "cut", starts: [0, 3, 5], opening: 1, end: 9 },
      { type: "captions", cues: [{ start: 3, end: 5, text: "Hello" }] },
      {
        type: "edit",
        channel,
        changes: { title: "Demo", titleFrames: 90, post: "Local post" },
      },
    ],
  };
  const edited = await data("edit_episode", request);
  assert.equal(edited.revision, 1);
  assert.equal(edited.name, "New name");
  assert.equal(edited.outputs.instagram.title, "Demo");
  for (const other of ["x", "tiktok", "youtube"])
    assert.deepEqual(edited.outputs[other], initial.outputs[other]);
  assert.equal((await call("edit_episode", request)).isError, true);
  assert.deepEqual(await data("get_episode", { id, revision: 0 }), initial);
  const target = { id, channel, revision: edited.revision };
  for (const frame of [3, 6, 8]) {
    const result = await call("preview_episode_frame", { ...target, frame });
    const block = result.content[0];
    assert.ok(!result.isError, block.text);
    assert.equal(block.mimeType, "image/png");
    assert.ok(block.data.length < 1024 * 1024);
    const image = await loadImage(Buffer.from(block.data, "base64"));
    assert.ok(image.height > image.width);
    const ctx = createCanvas(1, 1).getContext("2d");
    ctx.drawImage(image, 0, 0);
    const red = ctx.getImageData(0, 0, 1, 1).data[0];
    if (frame === 3) assert.ok(red > 220);
    if (frame === 8) assert.ok(red < 30);
  }
  assert.equal(
    (await call("preview_episode_frame", { ...target, frame: 12 })).isError,
    true,
  );
  for (const args of [
    { ...target, revision: 0 },
    { ...target, channel: "../" },
    { ...target, publish: true },
    { ...target, human: true },
    { ...target, approved: true },
  ])
    assert.equal((await call("export_episode", args)).isError, true);
  const first = await data("export_episode", target);
  const second = await data("export_episode", target);
  assert.notEqual(first.dir, second.dir);
  assert.equal(first.approved, false);
  assert.equal(dirname(first.dir), join(home, "exports"));
  assert.equal(first.revision, target.revision);
  assert.equal(first.channel, channel);
  const files = [
    "video.mp4",
    "cover.jpg",
    "captions.srt",
    "post.txt",
    "manifest.json",
  ];
  assert.deepEqual(
    first.files.sort(),
    files.map((name) => join(first.dir, name)).sort(),
  );
  for (const path of first.files) assert.ok(statSync(path).size > 0);
  const manifest = JSON.parse(
    readFileSync(join(first.dir, "manifest.json"), "utf8"),
  );
  assert.deepEqual(first.quality, manifest.quality);
  assert.equal(first.quality.media.frames, manifest.trim.frames);
  assert.equal(manifest.revision, target.revision);
  assert.equal(manifest.channel, channel);
  const video = execFileSync(
    "ffprobe",
    [
      "-v",
      "error",
      "-select_streams",
      "v:0",
      "-show_entries",
      "stream=width,height,nb_frames",
      "-of",
      "json",
      join(first.dir, "video.mp4"),
    ],
    { encoding: "utf8" },
  );
  const { width, height, nb_frames } = JSON.parse(video).streams[0];
  assert.deepEqual([width, height, Number(nb_frames)], [1080, 1920, 6]);
  assert.equal(readFileSync(join(first.dir, "post.txt"), "utf8"), "Local post");
  assert.match(
    readFileSync(join(first.dir, "captions.srt"), "utf8"),
    /00:00:00,000.*\nHello/,
  );
  assert.deepEqual(await data("get_episode", { id }), edited);
  rmSync(source);
  const before = readdirSync(join(home, "exports"));
  assert.equal((await call("export_episode", target)).isError, true);
  assert.deepEqual(readdirSync(join(home, "exports")), before);
});
test("agent can assemble a synthetic draft, compare a new cut, and never decide for the reviewer", async () => {
  const plan = {
    name: "A short motion study",
    scenes: [
      { text: "First", visual: "loop", duration: 20 },
      { text: "Next", visual: "loop", duration: 20 },
    ],
  };
  const ep = await data("create_episode_from_script", plan);
  const { id, revision } = ep,
    channel = "instagram";
  assert.equal(ep.source.frames, 40);
  assert.equal(ep.outputs.instagram.approved, false);
  assert(
    (
      await call("create_episode_from_script", {
        ...plan,
        scenes: [
          { text: "Use my clip", duration: 20, visual: { id, revision } },
        ],
        rightsConfirmed: true,
      })
    ).isError,
  );
  const request = {
    id,
    revision,
    channel,
    changes: { range: { start: 10, end: 40 }, post: "Shorter" },
    reason: "Compare this opening",
    allowDurationChange: false,
  };
  assert((await call("propose_episode_variant", request)).isError);
  const proposed = await data("propose_episode_variant", {
    ...request,
    allowDurationChange: true,
  });
  const read = await data("get_episode", { id, includeProposals: true });
  assert.equal(read.proposals[0].proposalId, proposed.proposalId);
  assert.equal(read.revision, revision);
  assert.equal(read.outputs.instagram.range, undefined);
  const result = await data("compare_episode", {
    id,
    revision,
    channel,
    proposalId: proposed.proposalId,
  });
  assert.equal(result.beforeFrames, 40);
  assert.equal(result.afterFrames, 30);
  assert.deepEqual(result.transitions, [
    { start: 0, end: 10, from: 0, to: null },
    { start: 10, end: 40, from: 10, to: 0 },
  ]);
  for (const frame of [10, 25, 39]) {
    const image = await call("preview_episode_frame", {
      id,
      revision,
      channel,
      frame,
      proposalId: proposed.proposalId,
    });
    assert.equal(image.content[0].type, "image");
  }
  assert(
    (
      await call("propose_episode_variant", {
        ...request,
        changes: { approved: true },
      })
    ).isError,
  );
  const next = store.editEpisode(
    id,
    revision,
    [{ type: "protect", channel, ranges: [{ start: 30, end: 40 }] }],
    { human: true },
  );
  assert(
    (
      await call("propose_episode_variant", {
        ...request,
        revision: next.revision,
        allowDurationChange: true,
      })
    ).isError,
  );
  assert(
    (
      await call("compare_episode", {
        id,
        revision: next.revision,
        channel,
        proposalId: proposed.proposalId,
      })
    ).isError,
  );
  const diff = await data("compare_episode", {
    id,
    revision: next.revision,
    channel,
    from: revision,
  });
  assert.deepEqual(diff.ranges, []);
});
test("MCP creates private draft slots with no accounts or permissions and never writes a partial batch", async () => {
  const id = fixture([{ start: 0, end: 10, text: "My source line." }]);
  const read = () => data("get_episode_plan", { id, revision: 0 });
  const first = await read();
  assert.ok(!("pace" in first));
  const checked = await data("get_episode_plan", {
    id,
    revision: 0,
    channel: "instagram",
  });
  assert.equal(checked.pace.lines, 1);
  assert.ok(
    checked.pace.issues.some(
      (issue) => issue.kind === "caption" && issue.sourceStart === 0,
    ),
  );
  assert.equal(first.calendarVersion, 0);
  assert.equal(first.starts[0].start, 0);
  const local = new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 16);
  const entries = ["instagram", "youtube", "tiktok", "x"].map((channel) => ({
    channel,
    local,
    timeZone: "UTC",
    note: "Review the final cut",
  }));
  const body = { id, revision: 0, calendarVersion: 0, entries };
  for (const bad of [
    { confirm: true },
    { kind: "reminder" },
    { accountId: randomUUID() },
    { timeZone: "Unknown/Area" },
    { channel: "instagram" },
  ]) {
    const invalid = structuredClone(body);
    Object.assign(invalid.entries[3], bad);
    assert.ok((await call("plan_episode_drafts", invalid)).isError);
  }
  assert.equal((await read()).calendarVersion, 0);
  const result = await data("plan_episode_drafts", body);
  assert.equal(result.calendarVersion, 1);
  assert.equal(result.slots.length, 4);
  assert.equal(
    result.slots.every((row) => row.kind === "draft"),
    true,
  );
  assert.doesNotMatch(
    JSON.stringify(result),
    /accountId|Review the final cut|confirmedBy/,
  );
  assert.ok((await call("plan_episode_drafts", body)).isError);
  assert.ok(
    (await call("plan_episode_drafts", { ...body, calendarVersion: 1 }))
      .isError,
  );
  assert.equal(store.readEpisode(id).revision, 0);
  store.editEpisode(id, 0, [{ type: "rename", name: "New cut" }]);
  assert.ok((await call("get_episode_plan", { id, revision: 0 })).isError);
  assert.ok(
    (await call("plan_episode_drafts", { ...body, calendarVersion: 1 }))
      .isError,
  );
});
test("film templates disclose timed copy and never give agents a path or approval input", async () => {
  const prior = await data("list_episodes");
  const { fps, films } = await data("list_film_templates");
  assert.equal(fps, 30);
  assert.deepEqual(
    films.map((f) => f.film),
    ["modo", "citrica", "pulso", "patio", "eclipse", "cutroom"],
  );
  for (const { cues, variantB } of films) {
    assert.equal(variantB.length, cues.length);
    assert.notEqual(variantB[0], cues[0].text);
    assert.equal(cues[0].start, 0);
    assert.equal(cues.at(-1).end, 240);
    cues.forEach((c, i) => {
      assert(c.text.trim() && c.end > c.start);
      if (i) assert.equal(c.start, cues[i - 1].end);
    });
  }
  for (const args of [
    { film: "../modo" },
    { film: "pulso", lines: ["incomplete"] },
    { film: "eclipse", approved: true },
    { film: "citrica", presentation: "unknown" },
  ]) {
    assert.equal((await call("create_episode_from_film", args)).isError, true);
  }
  assert.deepEqual(await data("list_episodes"), prior);
});
test("planning a film cut is read only and produces a usable local shot list", async () => {
  const prior = await data("list_episodes");
  const lines = ["Gira el dial.", "Pulsa los botones.", "120 BPM", "MODO 16"];
  const plan = await data("plan_film_cut", { lines });
  assert.equal(plan.film, "modo");
  assert.equal(plan.frames, 240);
  assert.deepEqual(
    plan.script.scenes.map((s) => s.take),
    [0, 1, 2, 3],
  );
  assert.deepEqual(
    plan.script.scenes.map((s) => s.text),
    lines,
  );
  assert.deepEqual(plan.warningLines, []);
  for (const args of [
    { lines: [] },
    { lines: ["Red"] },
    { lines, film: "../../a" },
    { lines, publish: true },
  ])
    assert.equal((await call("plan_film_cut", args)).isError, true);
  assert.deepEqual(await data("list_episodes"), prior);
  const scene = plan.script.scenes[1];
  const clip = await data("create_episode_from_script", {
    ...plan.script,
    scenes: [{ ...scene, duration: 20 }],
  });
  assert.equal(clip.source.frames, 20);
  assert.ok(clip.source.hasAudio);
  assert.equal(clip.outputs.x.presentation, "product");
  assert.equal(clip.outputs.x.approved, false);
  assert.deepEqual(clip.cues, [{ start: 0, end: 20, text: lines[1] }]);
});
