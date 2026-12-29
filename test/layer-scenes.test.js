import { test } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { draw, initial, layer, sample } from "../studio/core.js";
import { createCanvas } from "@napi-rs/canvas";
import { fitness } from "../studio/motion/fitness.js";
import { deviceCorners, deviceParts } from "../studio/motion/device.js";
import { shots, subject } from "../studio/motion/ui.js";
import {
  setCurve,
  removeKeys,
  pruneCurves,
  splitLayer,
} from "../studio/motion/timing.js";
import { setValue } from "../studio/motion/inspector.js";
import { changedRanges } from "../studio/motion/review.js";

test("four independently selectable takes cover the same frame ranges as the renderer", () => {
  const project = fitness();
  const groups = shots(project.layers);
  assert.deepEqual(
    groups.map((g) => [g.start, g.end]),
    [
      [0, 115],
      [115, 234],
      [234, 328],
      [328, 435],
    ],
  );
  assert.equal(subject(project.layers, 55).id, "device-1");
  const phone = subject(project.layers, 55),
    reference = sample(phone, 55);
  assert.deepEqual(
    [reference.tiltX, reference.tiltY, reference.progress],
    [0, 8, 0.184],
  );
  assert.equal(subject(initial().layers, 44).id, "form");
  for (let f = 0; f < project.frames; f++) {
    const l = subject(project.layers, f);
    assert.ok(l.start <= f && f < l.end);
    const v = sample(l, f);
    assert.ok(v.progress >= 0 && v.progress <= 1);
    assert.ok(deviceCorners(v).flat().every(Number.isFinite));
  }
  setValue(phone, 55, "tiltY", 100);
  assert.equal(sample(phone, 55).tiltY, 42);
  assert.equal(sample(phone, 55).progress, 0.184);
  assert.equal(fitness().layers[2].keys[1].tiltY, 8);
});
test("each row of the device hierarchy hides the corresponding artwork", () => {
  const p = fitness();
  const canvas = createCanvas(1280, 720);
  const paint = (f) => {
    draw(canvas.getContext("2d"), p, f);
    return Buffer.from(canvas.data());
  };
  for (const f of [55, 200]) {
    const phone = subject(p.layers, f);
    const expected = paint(f);
    for (const [part] of deviceParts(phone)) {
      phone.hiddenParts = [part];
      assert.ok(!paint(f).equals(expected), "Invisible part control " + part);
      phone.hiddenParts = [];
    }
    assert.ok(paint(f).equals(expected));
  }
});
test("frame fades apply to the visible span, including the last frame", () => {
  const canvas = createCanvas(1280, 720);
  const p = {
    background: "#000000",
    layers: [
      layer("rectangle", "rect", "Rectangle", {
        color: "#ffffff",
        fadeIn: 2,
        fadeOut: 2,
        start: 4,
        end: 10,
      }),
    ],
  };
  const red = (f) => {
    draw(canvas.getContext("2d"), p, f);
    return canvas.data()[4 * (360 * 1280 + 640)];
  };
  const v = Array.from({ length: 8 }, (_, i) => red(i + 3));
  assert.deepEqual(
    v.filter((n) => ![127, 128].includes(n)),
    [0, 0, 255, 255, 0, 0],
  );
  assert.ok(v[2] >= 127 && v[2] <= 128 && v[2] === v[5]);
});
test("splitting within a fade preserves the animation and source frame on every piece", () => {
  const base = {
    frames: 80,
    layers: [
      layer("wave", "a", "Pulse", {
        start: 10,
        end: 75,
        offset: 8,
        fadeIn: 20,
        fadeOut: 30,
        keys: [
          { frame: 10, x: 250 },
          { frame: 74, x: 840 },
        ],
      }),
    ],
  };
  const pieces = structuredClone(base);
  const left = pieces.layers[0];
  const middle = splitLayer(left, 15, "b");
  const last = splitLayer(middle, 54, "c");
  pieces.layers.push(middle, last);
  assert.deepEqual(changedRanges(base, pieces), []);
  assert.equal(middle.fadeInOffset, 5);
  assert.equal(middle.fadeOutOffset, 21);
  assert.equal(last.offset, 52);
  setValue(middle, 15, "fadeIn", 4);
  assert.equal(middle.fadeInOffset, undefined);
  assert.equal(middle.fadeOutOffset, 21);
});
test("one Bézier override affects exactly one property interval and is discarded with either endpoint", () => {
  const base = fitness().layers[2];
  const l = structuredClone(base);
  const control = [0.42, 0, 0.58, 1];
  assert.throws(() => setCurve(l, "tiltY", 0, 114, control), /adjacent/);
  setCurve(l, "tiltY", 55, 114, control);
  for (let f = 0; f < 435; f++) {
    const before = sample(base, f),
      after = sample(l, f);
    for (const prop of ["progress", "tiltX", "rotation", "x", "y", "scale"])
      assert.equal(before[prop], after[prop]);
    if (f <= 55 || f >= 114) assert.equal(before.tiltY, after.tiltY);
    if (f === 85) assert.notEqual(before.tiltY, after.tiltY);
  }
  const short = structuredClone(l);
  short.keys = pruneCurves(short.keys.slice(0, 2));
  assert.equal(short.keys[1].curves, undefined);
  for (const frame of [55, 114]) {
    const copy = structuredClone(l);
    removeKeys(copy, ["tiltY"], frame);
    assert.equal(copy.keys[1].curves, undefined);
    assert.equal(copy.keys[1].tiltX, 0);
  }
  setCurve(l, "tiltY", 55, 114, null);
  assert.deepEqual(l, base);
});

test("review keeps disjoint ranges separate, ignores names and accounts for deleted footage", () => {
  const saved = fitness();
  const draft = structuredClone(saved);
  draft.name = "Candidate";
  draft.layers[2].name = "New name";
  assert.deepEqual(changedRanges(saved, draft), []);
  setCurve(draft.layers[2], "tiltY", 55, 114, [0.42, 0, 0.58, 1]);
  draft.layers.find((l) => l.id === "device-3").color = "#89aaff";
  assert.deepEqual(changedRanges(saved, draft), [
    { start: 56, end: 114 },
    { start: 234, end: 328 },
  ]);
  const trimmed = structuredClone(saved);
  trimmed.frames -= 5;
  assert.deepEqual(changedRanges(saved, trimmed), [{ start: 430, end: 435 }]);
  assert.deepEqual(changedRanges(trimmed, saved), [{ start: 430, end: 435 }]);
  const footage = {
    frames: 30,
    layers: [
      layer("video", "clip", "Source", { start: 5, end: 20, asset: "a" }),
    ],
  };
  const shifted = structuredClone(footage);
  shifted.layers[0].offset++;
  assert.deepEqual(changedRanges(footage, shifted), [{ start: 5, end: 20 }]);
  shifted.layers[0].visible = footage.layers[0].visible = false;
  assert.deepEqual(changedRanges(footage, shifted), []);
});

test("MCP revisions, device keys, frame previews and restores stay scoped to the requested scene", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "vc-layer-scenes-"));
  const c = new Client({ name: "layer-scope", version: "1.0" });
  t.after(async () => {
    await c.close();
    rmSync(dir, { recursive: true, force: true });
  });
  await c.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ["src/mcp.js"],
      env: { ...process.env, VC_DATA: dir },
    }),
  );
  const run = (name, args) => c.callTool({ name, arguments: args });
  async function call(name, args = {}) {
    const r = await run(name, args);
    assert.ok(!r.isError, r.content[0].text);
    return r.content[0].type === "image"
      ? r.content[0].data
      : JSON.parse(r.content[0].text);
  }
  const scene = "fitness";
  const main = await call("get_timeline");
  const base = await call("get_timeline", { scene });
  assert.deepEqual(base, fitness());
  const frames = [0, 55, 114, 115, 217, 434];
  const previews = () =>
    Promise.all(frames.map((frame) => call("preview_frame", { scene, frame })));
  const before = await previews();
  const change = {
    scene,
    revision: base.revision,
    operations: [
      {
        action: "key",
        id: "device-1",
        frame: 55,
        props: { tiltY: -17, progress: 0.25 },
      },
    ],
  };
  const next = await call("edit_timeline", change);
  assert.equal(next.revision, base.revision + 1);
  const after = await previews();
  assert.deepEqual(await call("get_timeline", { scene, revision: 0 }), base);
  assert.equal(
    await call("preview_frame", { scene, frame: 55, revision: 0 }),
    before[1],
  );
  assert.equal(
    await call("preview_frame", { scene, frame: 55, revision: 1 }),
    after[1],
  );
  assert.ok((await run("get_timeline", { scene, revision: 2 })).isError);
  assert.ok((await run("preview_frame", { frame: 55, revision: 1 })).isError);
  assert.deepEqual(await call("get_timeline", { scene }), next);
  assert.deepEqual(
    after.map((v, i) => v !== before[i]),
    [false, true, false, false, false, false],
  );
  assert.deepEqual(next.layers.slice(3), base.layers.slice(3));
  assert.ok((await run("edit_timeline", change)).isError);
  const latest = await call("get_timeline", { scene });
  assert.deepEqual(latest, next);
  const invalid = await run("edit_timeline", {
    ...change,
    revision: latest.revision,
    operations: [{ action: "update", id: "device-1", props: { size: 1 } }],
  });
  assert.ok(invalid.isError);
  assert.deepEqual(await call("get_timeline", { scene }), next);
  assert.ok((await run("restore_revision", { revision: 1, from: 0 })).isError);
  const restored = await call("restore_revision", {
    scene,
    revision: next.revision,
    from: base.revision,
  });
  assert.deepEqual(restored, { ...base, revision: 2 });
  assert.deepEqual(await previews(), before);
  const request = {
    scene,
    revision: restored.revision,
    operations: [
      {
        action: "curve",
        property: "tiltY",
        handles: [0.42, 0, 0.58, 1],
        id: "device-1",
        frame: 55,
        end: 114,
      },
    ],
  };
  const interval = () =>
    Promise.all(
      [54, 55, 85, 114, 115].map((frame) =>
        call("preview_frame", { scene, frame }),
      ),
    );
  const old = await interval();
  assert.ok(
    (
      await run("edit_timeline", {
        ...request,
        operations: [{ ...request.operations[0], end: 100 }],
      })
    ).isError,
  );
  const latestCurve = await call("get_timeline", { scene });
  assert.deepEqual(latestCurve, restored);
  const adjusted = await call("edit_timeline", request);
  assert.deepEqual(
    (await interval()).map((value, i) => value === old[i]),
    [true, true, false, true, true],
  );
  const cleared = await call("edit_timeline", {
    ...request,
    revision: adjusted.revision,
    operations: [{ ...request.operations[0], handles: null }],
  });
  assert.deepEqual(cleared.layers, base.layers);
  assert.deepEqual(await call("get_timeline"), main);
});
