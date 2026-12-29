import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import {
  cutCues,
  sourceFrame,
  outputFrame,
  duration,
  sourceRanges,
  keptSpans,
} from "../studio/episodes/cut.js";
import { cutTransitions, reviewChanges } from "../studio/episodes/review.js";
import {
  sampleTitle,
  insertKey,
  moveKey,
  validateKeys,
  positionAt,
  outputPatch,
} from "../studio/episodes/motion.js";
import { direction } from "../studio/episodes/direction.js";

const temp = mkdtempSync(join(tmpdir(), "vc-temporal-"));
process.env.VC_DATA = temp;
after(() => rmSync(temp, { force: true, recursive: true }));
const { createEpisode, episodeDir, editEpisode, readEpisode } =
  await import("../src/episodes/store.js");
const { proposeTitle, acceptProposal, proposedEpisode } =
  await import("../src/episodes/proposals.js");
const ch = "instagram";
function create() {
  const id = randomUUID();
  mkdirSync(episodeDir(id));
  return createEpisode(
    id,
    "Take",
    {
      name: "Take.mp4",
      width: 800,
      height: 640,
      frames: 220,
      hasAudio: true,
      peaks: [],
    },
    [
      { start: 0, end: 38, text: "One" },
      { start: 38, end: 108, text: "Two" },
      { start: 147, end: 169, text: "Three" },
    ],
  );
}
const change = (changes) => ({ type: "edit", channel: ch, changes });
const key = (frame, x, y) => ({
  frame,
  x,
  y,
  opacity: 1,
  scale: 1,
  curve: [0.17, 0.73, 0.32, 0.88],
});
const path = [
  {
    ...key(0, 0.15, 0.25),
    path: [0.2, 0.96, 0.8, 0.93],
    opacity: 0.15,
    scale: 0.7,
  },
  key(48, 0.78, 0.26),
  key(78, 0.55, 0.49),
];

test("retained frame clocks are inverse including trims, adjoining gaps and cue fragments", () => {
  const ep = create();
  ep.skips = [
    { start: 0, end: 12 },
    { start: 25, end: 34 },
    { start: 34, end: 45 },
    { start: 110, end: 149 },
    { start: 169, end: 200 },
  ];
  ep.outputs[ch].range = { start: 5, end: 185 };
  const source = Array.from({ length: 220 }, (_, i) => i).filter(
    (i) =>
      i >= 5 && i < 185 && !ep.skips.some((r) => r.start <= i && i < r.end),
  );
  assert.deepEqual(keptSpans(ep, ch), [
    { start: 12, end: 25 },
    { start: 45, end: 110 },
    { start: 149, end: 169 },
  ]);
  assert.equal(duration(ep, ch), source.length);
  for (let i = 0; i < 220; i++)
    assert.equal(outputFrame(ep, ch, i), source.indexOf(i));
  for (let i = 0; i < source.length; i++)
    assert.equal(sourceFrame(ep, ch, i), source[i]);
  assert.equal(sourceFrame(ep, ch, source.length), -1);
  assert.deepEqual(cutCues(ep, ch), [
    { start: 0, end: 13, text: "One" },
    { start: 13, end: 76, text: "Two" },
    { start: 78, end: 98, text: "Three" },
  ]);
  assert.deepEqual(sourceRanges(ep, ch, 5, 80), [
    { start: 17, end: 25 },
    { start: 45, end: 110 },
    { start: 149, end: 151 },
  ]);
  ep.cues = [{ start: 5, end: 185, text: "Bridge the pause" }];
  assert.deepEqual(cutCues(ep, ch), [
    { start: 0, end: 98, text: "Bridge the pause" },
  ]);
});

test("inserting a key splits the spatial path and time curve without altering motion", () => {
  const ep = create(),
    out = ep.outputs[ch];
  out.keys = structuredClone(path);
  const mid = sampleTitle(out, 24);
  assert.ok(mid.y > 0.4);
  for (const frame of [1, 17, 24, 47, 63]) {
    const split = insertKey(out, frame);
    const keyed = { ...out, keys: validateKeys(split) };
    for (let i = 0; i <= 89; i++) {
      const before = sampleTitle(out, i),
        after = sampleTitle(keyed, i);
      for (const field of ["x", "y", "scale", "opacity"])
        assert.ok(
          Math.abs(before[field] - after[field]) < 1e-8,
          "f" + i + " " + field,
        );
    }
    const variant = structuredClone(ep);
    variant.outputs[ch] = keyed;
    assert.deepEqual(reviewChanges(ep, variant, ch).ranges, []);
  }
  const changed = positionAt(out, 17, { x: 0.3 });
  assert.equal(sampleTitle(changed, 17).x, 0.3);
  assert.ok(changed.keys[0].path);
  assert.deepEqual(out.keys, path);
  const translated = outputPatch(out, { y: out.y - 0.04 });
  assert.ok(Math.abs(translated.keys[0].path[1] - 0.92) < 1e-8);
  assert.throws(() => validateKeys([{ ...path[0], path: [0, 1.1, 0, 1] }]));
  assert.throws(() => validateKeys([{ ...path[0], path: [0.1, 0.2] }]));
});

test("locks apply to actual affected spans and allow a later cut or tangent on unprotected frames", () => {
  const ep = create(),
    id = ep.id;
  const first = editEpisode(id, 0, [change({ keys: path })]);
  const lock = editEpisode(
    id,
    1,
    [{ type: "protect", channel: ch, ranges: [{ start: 0, end: 48 }] }],
    { human: true },
  );
  assert.throws(
    () => editEpisode(id, 2, [change({ y: 0.1 })]),
    /protected interval/,
  );
  assert.throws(
    () =>
      editEpisode(id, 2, [{ type: "cut", skips: [{ start: 31, end: 36 }] }], {
        human: true,
      }),
    /protected interval/,
  );
  const keys = structuredClone(path);
  keys[1].curve = [0, 0, 1, 1];
  const moved = editEpisode(id, 2, [change({ keys })]);
  assert.deepEqual(reviewChanges(lock, moved, ch).ranges, [
    { start: 49, end: 78 },
  ]);
  const cut = editEpisode(id, 3, [
    { type: "cut", skips: [{ start: 120, end: 138 }] },
  ]);
  assert.deepEqual(cutTransitions(moved, cut, ch), [
    { start: 120, end: 138, from: 120, to: null },
    { start: 138, end: 220, from: 138, to: 120 },
  ]);
  const early = structuredClone(keys);
  moveKey(early, 0, { x: 0.7 });
  assert.throws(
    () =>
      proposeTitle(id, 4, {
        channel: ch,
        changes: { keys: early },
        reason: "Move first key",
        limit: 90,
      }),
    /protected/,
  );
  assert.throws(
    () => editEpisode(id, 4, [{ type: "protect", channel: ch, ranges: [] }]),
    /Only people/,
  );
  assert.deepEqual(readEpisode(id, 1), first);
  assert.deepEqual(cut.outputs.x, ep.outputs.x);
});

test("a channel trim with an approved title accepts a motion proposal in a new draft only", () => {
  const ep = create(),
    id = ep.id;
  const trim = editEpisode(id, 0, [
    change({ range: { start: 10, end: 85 } }),
    { type: "cut", skips: [{ start: 38, end: 48 }] },
  ]);
  assert.equal(duration(trim, ch), 65);
  const saved = editEpisode(
    id,
    1,
    [{ type: "approve", channel: ch, approved: true }],
    { human: true },
  );
  const apply = {
    channel: ch,
    changes: { keys: path },
    reason: "Arc across the title",
    limit: 65,
  };
  assert.throws(() => proposeTitle(id, 2, { ...apply, limit: 64 }), /limit/);
  const proposal = proposeTitle(id, 2, apply);
  const variant = proposedEpisode(saved, proposal);
  assert.deepEqual(readEpisode(id), saved);
  assert.deepEqual(variant.outputs[ch].keys, path);
  const accepted = acceptProposal(id, 2, proposal.id);
  assert.deepEqual(accepted.outputs, variant.outputs);
  assert.equal(accepted.outputs[ch].approved, false);
  assert.equal(readEpisode(id, 2).outputs[ch].approved, true);
  assert.deepEqual(accepted.outputs.tiktok, ep.outputs.tiktok);
});

test("local commands prepare narrow proposals in English or Spanish and never guess a broader instruction", () => {
  const ep = create();
  assert.equal(direction(ep, ch, "Move the title up 5%").changes.y, 0.19);
  assert.equal(direction(ep, ch, "Baja el título un 8%").changes.y, 0.32);
  assert.equal(direction(ep, ch, "Título: Acción.").changes.title, "Acción.");
  assert.equal(direction(ep, ch, "Animate the title").changes.keys.length, 3);
  assert.equal(direction(ep, ch, "Sube el título y publica en X"), null);
  assert.equal(direction(ep, ch, "Hide the title then cut all four"), null);
  assert.throws(
    () => direction(ep, ch, "Sube el título un 80%"),
    /out of frame/,
  );
});
test("word highlights are reviewed and locked at the affected source frames", () => {
  const ep = create();
  const cue = {
    text: "Two words",
    start: 5,
    end: 29,
    words: [
      { text: "Two", start: 5, end: 12 },
      { text: "words", start: 17, end: 26 },
    ],
  };
  const save = (c) => ({ type: "captions", cues: [c] });
  const first = editEpisode(ep.id, 0, [
    change({ presentation: "words" }),
    save(cue),
  ]);
  const longer = structuredClone(cue);
  longer.words[0].end = 16;
  const second = editEpisode(ep.id, 1, [save(longer)]);
  assert.deepEqual(reviewChanges(first, second, ch).ranges, [
    { start: 12, end: 16 },
  ]);
  assert.deepEqual(reviewChanges(first, second, "x").ranges, []);
  editEpisode(
    ep.id,
    2,
    [{ type: "protect", channel: ch, ranges: [{ start: 13, end: 14 }] }],
    { human: true },
  );
  assert.throws(() => editEpisode(ep.id, 3, [save(cue)]), /protected/);
  assert.throws(
    () => editEpisode(ep.id, 3, [save({ ...longer, text: "New words" })]),
    /Word timings/,
  );
  assert.throws(
    () =>
      editEpisode(ep.id, 3, [
        save({ ...longer, words: longer.words.toReversed() }),
      ]),
    /Word timings/,
  );
});
