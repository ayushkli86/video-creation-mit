// A real, scripted MCP client. All timeline writes go to a disposable workspace.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { putKey, sample } from "../studio/core.js";

const project = fileURLToPath(new URL("../", import.meta.url));
const scene = "main";
const operation = {
  action: "key",
  id: "form",
  frame: 80,
  props: { scale: 0.64 },
};
const client = new Client({ name: "video-creation-demo", version: "1.0.0" });

async function call(name, args = {}) {
  const reply = await client.callTool(
    { name, arguments: { scene, ...args } },
    undefined,
    { timeout: 180_000 },
  );
  if (reply.isError) {
    const message = reply.content[0]?.text || "Call failed";
    if (name === "edit_timeline" || name === "restore_revision") {
      const current = await call("get_timeline");
      throw Error(
        name + " failed at revision " + current.revision + ". " + message,
      );
    }
    throw Error(name + " failed. " + message);
  }
  const item = reply.content[0];
  if (item.type === "text") return JSON.parse(item.text);
  assert.equal(item.mimeType, "image/png");
  return Buffer.from(item.data, "base64");
}

async function previews(revision, frames) {
  const images = new Map();
  for (const frame of frames)
    images.set(frame, await call("preview_frame", { revision, frame }));
  return images;
}

async function review(data) {
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [join(project, "src/mcp.js")],
      cwd: project,
      env: { VC_DATA: data, VC_SELF_HOST: "0" },
    }),
  );
  const original = await call("get_timeline");
  assert.equal(original.revision, 0);
  assert.equal(original.frames, 180);
  const frames = [0, 36, 37, 80, 90, 123, 124, 179];
  const before = await previews(original.revision, frames);
  const change = await call("edit_timeline", {
    revision: original.revision,
    operations: [operation],
  });
  const variant = await call("get_timeline");
  assert.deepEqual(variant, change);
  const expected = structuredClone(original);
  expected.revision++;
  const helix = (timeline) =>
    timeline.layers.find((layer) => layer.id === operation.id);
  putKey(helix(expected), operation.frame, operation.props);
  assert.deepEqual(
    variant,
    expected,
    "The edit must change only the Helix scale key",
  );
  const after = await previews(variant.revision, frames);
  // Compare the interpolated scale on every frame, and PNGs at the boundaries.
  const changed = (frame) => frame >= 37 && frame < 124;
  for (let frame = 0; frame < original.frames; frame++)
    assert.equal(
      sample(helix(original), frame).scale !==
        sample(helix(variant), frame).scale,
      changed(frame),
      "Scale at frame " + frame,
    );
  for (const frame of frames)
    assert.equal(
      !before.get(frame).equals(after.get(frame)),
      changed(frame),
      "Preview at frame " + frame,
    );

  const video = await call("export_mp4");
  const info = JSON.parse(
    execFileSync(
      "ffprobe",
      [
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "stream=codec_name,width,height,nb_frames,avg_frame_rate",
        "-of",
        "json",
        video.path,
      ],
      { encoding: "utf8" },
    ),
  ).streams[0];
  assert.deepEqual(info, {
    codec_name: "h264",
    width: 1280,
    height: 720,
    nb_frames: "180",
    avg_frame_rate: "30/1",
  });
  const restored = await call("restore_revision", {
    revision: variant.revision,
    from: original.revision,
  });
  assert.deepEqual(restored, { ...original, revision: variant.revision + 1 });
  assert.deepEqual(await call("get_timeline"), restored);
  const undo = await previews(restored.revision, frames);
  for (const frame of frames)
    assert.ok(
      before.get(frame).equals(undo.get(frame)),
      "Restore at frame " + frame,
    );

  const parent = join(process.cwd(), "review");
  mkdirSync(parent, { recursive: true });
  if (!lstatSync(parent).isDirectory())
    throw Error("Use an ordinary review directory.");
  const output = mkdtempSync(join(parent, "agent-demo-"));
  try {
    for (const frame of frames) {
      writeFileSync(
        join(output, "before-" + frame + ".png"),
        before.get(frame),
      );
      writeFileSync(join(output, "after-" + frame + ".png"), after.get(frame));
    }
    copyFileSync(video.path, join(output, "variant.mp4"));
    const report = {
      scene,
      name: original.name,
      operation,
      frames: original.frames,
      revisions: [original.revision, variant.revision, restored.revision],
      scaleChanged: { start: 37, endExclusive: 124 },
      changedPreviews: frames.filter(changed),
      unchangedPreviews: frames.filter((frame) => !changed(frame)),
      restoredPreviews: frames,
      video: info,
    };
    writeFileSync(
      join(output, "report.json"),
      JSON.stringify(report, null, 2) + "\n",
    );
    copyFileSync(
      join(project, "scripts/agent-demo.html"),
      join(output, "index.html"),
    );
    console.log(
      "Verified revisions 0 → 1 → 2. Scale changes on frames 37–123. All eight restored previews match.",
    );
    console.log("Open " + join(output, "index.html"));
  } catch (error) {
    rmSync(output, { recursive: true, force: true });
    throw error;
  }
}

const data = mkdtempSync(join(tmpdir(), "vc-agent-demo-"));
try {
  await review(data);
} finally {
  try {
    await client.close();
  } finally {
    rmSync(data, { recursive: true, force: true });
  }
}
