import { test } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdtempSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { sample, layer, putKey } from "../studio/core.js";
test("interpolates keyframes and keeps independent properties", () => {
  const l = layer("disc", "sun", "Sun");
  putKey(l, 30, { x: 300 });
  putKey(l, 0, { x: 100 });
  putKey(l, 0, { opacity: 0 });
  putKey(l, 20, { opacity: 1 });
  assert.equal(sample(l, 15).x, 200);
  assert.equal(sample(l, 20).opacity, 1);
  assert.equal(sample(l, 35).x, 300);
});
test("real MCP client can inspect, animate, preview, roll back and export", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "vc-test-"));
  const client = new Client({ name: "studio-test", version: "1.0" });
  t.after(async () => {
    await client.close();
    rmSync(dir, { recursive: true, force: true });
  });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ["src/mcp.js"],
      env: { ...process.env, VC_DATA: dir },
    }),
  );
  const names = (await client.listTools()).tools.map((tool) => tool.name);
  for (const name of [
    "get_timeline",
    "edit_timeline",
    "preview_frame",
    "import_video",
    "restore_revision",
    "export_mp4",
    "list_episodes",
    "get_episode",
    "edit_episode",
    "preview_episode_frame",
    "export_episode",
    "propose_episode_title",
    "propose_episode_variant",
    "create_episode_from_script",
    "compare_episode",
  ])
    assert.ok(names.includes(name), `Missing ${name}`);
  const call = (name, args = {}) =>
    client.callTool(
      { name, arguments: args },
      undefined,
      // Rendering all 180 frames can exceed the SDK default on a busy runner.
      name === "export_mp4" ? { timeout: 180_000 } : undefined,
    );
  const data = async (...args) => {
    const r = await call(...args);
    assert.ok(!r.isError, r.content[0].text);
    return JSON.parse(r.content[0].text);
  };
  const before = await data("get_timeline");
  const change = {
    revision: before.revision,
    operations: [
      { action: "key", id: "title", frame: 50, props: { x: 333 } },
      { action: "update", id: "title", props: { text: "Motion" } },
    ],
  };
  const edited = await data("edit_timeline", change);
  assert.equal(edited.layers[1].text, "Motion");
  assert.equal((await call("edit_timeline", change)).isError, true);
  const preview = (await call("preview_frame", { frame: 50 })).content[0];
  assert.equal(preview.mimeType, "image/png");
  assert.equal(Buffer.from(preview.data, "base64").readUInt32BE(16), 1280);
  assert.equal(
    (await data("restore_revision", { from: 0, revision: 1 })).layers[1].text,
    "Orbit",
  );
  const out = await data("export_mp4");
  const frames = execFileSync(
    "ffprobe",
    [
      "-v",
      "error",
      "-select_streams",
      "v",
      "-show_entries",
      "stream=nb_frames",
      "-of",
      "csv=p=0",
      out.path,
    ],
    { encoding: "utf8" },
  ).trim();
  assert.equal(frames, "180");
});
