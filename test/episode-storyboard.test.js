import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { drawOverlay } from "../studio/episodes/layout.js";
import { reviewChanges } from "../studio/episodes/review.js";
import { matchShots, shotSequence } from "../studio/episodes/start.js";
import { splitScript } from "../studio/workspace/storyboard.js";

const tmp = mkdtempSync(join(tmpdir(), "vc-scene-"));
process.env.VC_DATA = join(tmp, "data");
after(() => rmSync(tmp, { recursive: true, force: true }));
const { compileBoard, makeEpisode } =
  await import("../src/episodes/storyboard.js");
const { editEpisode, readEpisode, listEpisodes } =
  await import("../src/episodes/store.js");
const sample = {
  name: "First light",
  rightsConfirmed: false,
  scenes: [
    { text: "Moving light", duration: 17, visual: "loop", offset: 235 },
    { text: "Start again", duration: 24, visual: "loop", sound: false },
  ],
};
test("lines become timed scenes with bounded local resources and no paths", () => {
  const plan = compileBoard(sample);
  assert.equal(plan.frames, 41);
  assert.deepEqual(plan.cues, [
    { start: 0, end: 17, text: "Moving light" },
    { start: 17, end: 41, text: "Start again" },
  ]);
  assert.equal(splitScript("Hola\n\nTe lo cuento")[1].text, "Te lo cuento");
  assert.throws(() => splitScript("x".repeat(241)));
  assert.throws(() => splitScript("\n"));
  const fail = (patch) =>
    assert.throws(() =>
      compileBoard({ ...sample, scenes: [{ ...sample.scenes[0], ...patch }] }),
    );
  fail({ duration: 14 });
  fail({ duration: 18001 });
  fail({ text: " " });
  fail({ visual: "../secret" });
  fail({ visual: { id: randomUUID(), revision: 0 } });
  assert.throws(() =>
    compileBoard({
      ...sample,
      scenes: [...Array(21)].map(() => sample.scenes[0]),
    }),
  );
  assert.throws(() =>
    compileBoard({
      ...sample,
      scenes: [sample.scenes[0], { ...sample.scenes[1], duration: 18000 }],
    }),
  );
});

test("a local storyboard renders exact frames, optionally mutes imported media and keeps originals separate", async () => {
  const ep = await makeEpisode(sample);
  assert.equal(ep.source.frames, 41);
  assert.equal(ep.source.hasAudio, true);
  assert.equal(ep.outputs.instagram.titleFrames, 0);
  assert.equal(ep.outputs.tiktok.presentation, "cards");
  assert.equal(ep.outputs.x.post, "Moving light\nStart again");
  const imported = {
    ...sample,
    rightsConfirmed: true,
    scenes: [
      {
        ...sample.scenes[1],
        visual: { id: ep.id, revision: ep.revision },
        offset: 17,
      },
    ],
  };
  const next = await makeEpisode(imported);
  assert.equal(next.source.frames, 24);
  assert.equal(next.source.hasAudio, false);
  assert.notEqual(next.id, ep.id);
  assert.deepEqual(readEpisode(ep.id), ep);
  assert.throws(
    () => compileBoard({ ...imported, rightsConfirmed: false }),
    /Confirm/,
  );
  assert.throws(
    () =>
      compileBoard({
        ...imported,
        scenes: [{ ...imported.scenes[0], offset: 18 }],
      }),
    /past its recording/,
  );
  const updated = editEpisode(ep.id, ep.revision, [
    { type: "edit", channel: "youtube", changes: { presentation: "captions" } },
  ]);
  await assert.rejects(
    makeEpisode(imported),
    (error) => error.httpStatus === 409,
  );
  assert.deepEqual(reviewChanges(ep, updated, "youtube").ranges, [
    { start: 0, end: 41 },
  ]);
  assert.equal(listEpisodes().length, 2);
  const canvas = createCanvas(540, 960),
    ctx = canvas.getContext("2d");
  const render = (frame) => {
    ctx.clearRect(0, 0, 540, 960);
    drawOverlay(ctx, ep, "instagram", frame);
    return canvas.toBuffer("image/png");
  };
  assert(!render(0).equals(render(5)));
  assert(!render(16).equals(render(17)));
  const cut = editEpisode(ep.id, updated.revision, [
    { type: "cut", starts: [1, 3, 7], opening: 0 },
  ]);
  const approved = editEpisode(
    ep.id,
    cut.revision,
    [{ type: "approve", channel: "instagram", approved: true }],
    { human: true },
  );
  // Even with the same visible subtitle, a new timing alters the animation.
  const cues = [{ ...ep.cues[0], start: 1 }, ep.cues[1]];
  assert.throws(
    () => editEpisode(ep.id, approved.revision, [{ type: "captions", cues }]),
    /approved/,
  );
  assert.deepEqual(
    reviewChanges(approved, { ...approved, cues }, "instagram").ranges,
    [{ start: 1, end: 17 }],
  );
  assert.deepEqual(
    reviewChanges(approved, { ...approved, cues }, "youtube").ranges,
    [],
  );
});
test("per-scene art and timing follow a line as it moves within a draft", () => {
  const original = matchShots(splitScript("One\nTwo\nThree"), [], "signal");
  Object.assign(original[1], {
    visual: "daybreak",
    duration: 225,
    fixed: true,
  });
  const draft = matchShots(
    splitScript("New line\nThree\nTwo\nOne"),
    original,
    "horizon",
  );
  assert.deepEqual(
    draft.map((s) => s.visual),
    ["horizon", "signal", "daybreak", "signal"],
  );
  const updated = matchShots(
    splitScript("Three\nA second scene\nOne"),
    draft.slice(1),
    "signal",
  );
  assert.equal(updated[1].duration, 225);
  assert.equal(updated[1].visual, "daybreak");
  const board = shotSequence(updated, false);
  assert.deepEqual(
    board.map((s) => s.offset),
    [0, 72, 57],
  );
  assert.ok(board.every((s) => !s.sound && !Object.hasOwn(s, "fixed")));
  assert.equal(compileBoard({ ...sample, scenes: board }).frames, 369);
  assert.equal(original[1].text, "Two");
});
