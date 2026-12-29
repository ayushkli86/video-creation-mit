// Manual edits in Layers against concurrent saves: pure replay plus real storage.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { layer, putKey, sample } from "../studio/core.js";
import {
  applyEdits,
  editsBetween,
  evaluate,
  resize,
  same,
} from "../studio/motion/conflicts.js";
import {
  curveDraft,
  removeKeys,
  setCurve,
  shiftLayer,
  splitLayer,
} from "../studio/motion/timing.js";

const dir = mkdtempSync(join(tmpdir(), "vc-conflicts-"));
process.env.VC_DATA = dir;
const { save, restore, read } = await import("../src/state.js");
after(() => rmSync(dir, { recursive: true, force: true }));

const scene = () => ({
  revision: 3,
  name: "Synthetic",
  frames: 90,
  background: "#000000",
  layers: [
    layer("rectangle", "box", "Box", {
      end: 90,
      ease: "spring",
      fadeIn: 8,
      keys: [
        { frame: 0, x: 100, y: 100 },
        { frame: 30, x: 600 },
        { frame: 60, x: 700, y: 300 },
      ],
    }),
    layer("text", "title", "Title", { end: 90 }),
    layer("device", "phone", "Phone", { start: 10, end: 80 }),
  ],
});
const box = (p) => p.layers.find((l) => l.id === "box");
function changed(base, mutate) {
  const next = structuredClone(base);
  mutate(next);
  return next;
}
const statuses = (edits, base, latest) =>
  edits.map((e) => evaluate(e, base, latest).status);
const mine = (edits) => Object.fromEntries(edits.map((e) => [e.key, "mine"]));

// Every manual gesture has to survive a round trip, or part of it would be lost.
const gestures = {
  rename: (p) => (p.name = "Mine"),
  "static value": (p) => (p.layers[1].x = 77),
  "key value": (p) => putKey(box(p), 30, { x: 450 }),
  "new keys": (p) => putKey(box(p), 45, { x: 1, y: 2, opacity: 0.5 }),
  unkey: (p) => removeKeys(box(p), ["x"], 30),
  "remove motion": (p) => removeKeys(box(p), ["x", "y"]),
  "remove fade": (p) => delete box(p).fadeIn,
  visibility: (p) => (box(p).visible = false),
  "device part": (p) => (p.layers[2].hiddenParts = ["arc"]),
  reorder: (p) => p.layers.reverse(),
  delete: (p) => p.layers.splice(1, 1),
  add: (p) => p.layers.unshift(layer("disc", "dot", "Dot", { end: 90 })),
  timing: (p) => Object.assign(p.layers[1], { start: 5, end: 50 }),
  easing: (p) => setCurve(box(p), "x", 0, 30, [0.1, 0.2, 0.3, 0.4]),
  length: (p) => resize(p, 40),
};
for (const [name, gesture] of Object.entries(gestures))
  test("replays " + name + " exactly, without inventing other edits", () => {
    const base = scene(),
      next = changed(base, gesture);
    const edits = editsBetween(base, next);
    assert.ok(edits.length);
    assert.ok(statuses(edits, base, base).every((s) => s === "clean"));
    assert.deepEqual(applyEdits(base, base, edits), next);
    assert.ok(statuses(edits, base, next).every((s) => s === "done"));
    assert.deepEqual(editsBetween(base, structuredClone(base)), []);
  });

test("applies only the person's change on top of unrelated remote work", () => {
  const base = scene();
  const edits = editsBetween(
    base,
    changed(base, (p) => putKey(box(p), 30, { x: 450 })),
  );
  const latest = changed(base, (p) => {
    p.revision = 4;
    box(p).color = "#ff0000";
    putKey(box(p), 60, { x: 900 });
    p.layers[1].text = "Agent";
  });
  const merged = applyEdits(latest, base, edits);
  assert.deepEqual(statuses(edits, base, latest), ["clean"]);
  const expected = changed(latest, (p) => putKey(box(p), 30, { x: 450 }));
  assert.deepEqual(merged, expected);
});

test("keeps the latest value on an overlap until mine is chosen", () => {
  const base = scene();
  const edits = editsBetween(
    base,
    changed(base, (p) => (p.layers[1].x = 100)),
  );
  const latest = changed(base, (p) => (p.layers[1].x = 900));
  assert.deepEqual(statuses(edits, base, latest), ["overlap"]);
  assert.deepEqual(applyEdits(latest, base, edits), latest);
  assert.equal(applyEdits(latest, base, edits, mine(edits)).layers[1].x, 100);
});

test("flags edits that a remote change in animation would hide", () => {
  const base = scene();
  const still = editsBetween(
    base,
    changed(base, (p) => (p.layers[1].x = 5)),
  );
  const animated = changed(base, (p) => putKey(p.layers[1], 0, { x: 9 }));
  assert.deepEqual(statuses(still, base, animated), ["overlap"]);
  const forced = applyEdits(animated, base, still, mine(still));
  assert.equal(sample(forced.layers[1], 0).x, 5);

  const firstKey = editsBetween(
    base,
    changed(base, (p) => putKey(p.layers[1], 20, { x: base.layers[1].x })),
  );
  const moved = changed(base, (p) => (p.layers[1].x = 9));
  assert.deepEqual(statuses(firstKey, base, moved), ["overlap"]);
});

test("a deleted layer only returns when the person chooses it", () => {
  const base = scene();
  const edits = editsBetween(
    base,
    changed(base, (p) => (p.layers[1].text = "Human")),
  );
  const latest = changed(base, (p) => p.layers.splice(1, 1));
  assert.deepEqual(statuses(edits, base, latest), ["overlap"]);
  assert.equal(applyEdits(latest, base, edits).layers.length, 2);
  const back = applyEdits(latest, base, edits, mine(edits));
  assert.equal(back.layers[1].text, "Human");
});

test("deleting a layer the agent changed requires a choice", () => {
  const base = scene();
  const edits = editsBetween(
    base,
    changed(base, (p) => p.layers.splice(1, 1)),
  );
  const latest = changed(base, (p) => (p.layers[1].text = "Agent"));
  assert.deepEqual(statuses(edits, base, latest), ["overlap"]);
  assert.deepEqual(applyEdits(latest, base, edits), latest);
});

test("an easing is not moved onto a different interval", () => {
  const base = scene();
  const edits = editsBetween(base, changed(base, gestures.easing));
  const latest = changed(base, (p) => putKey(box(p), 15, { x: 2 }));
  assert.deepEqual(statuses(edits, base, latest), ["blocked"]);
  assert.deepEqual(applyEdits(latest, base, edits, mine(edits)), latest);
});

test("split, move and retime replay on the latest layer", () => {
  const base = scene();
  const latest = changed(base, (p) => (box(p).color = "#ff0000"));

  const split = changed(base, (p) =>
    p.layers.splice(0, 0, splitLayer(box(p), 40, "half")),
  );
  const cut = editsBetween(base, split, {
    type: "split",
    id: "box",
    newId: "half",
    at: 40,
  });
  assert.deepEqual(applyEdits(base, base, cut), split);
  const halves = applyEdits(latest, base, cut).layers.slice(0, 2);
  assert.deepEqual(
    halves.map((l) => l.color),
    ["#ff0000", "#ff0000"],
  );
  assert.deepEqual(statuses(cut, base, split), ["done"]);

  const phone = changed(base, (p) =>
    Object.assign(p.layers[2], shiftLayer(p.layers[2], 5, p.frames)),
  );
  const shift = editsBetween(base, phone, {
    type: "shift",
    id: "phone",
    delta: 5,
  });
  assert.deepEqual(applyEdits(base, base, shift), phone);
  assert.deepEqual(statuses(shift, base, phone), ["done"]);
  const elsewhere = changed(base, (p) => (p.layers[2].start = 20));
  assert.deepEqual(statuses(shift, base, elsewhere), ["overlap"]);

  const retime = editsBetween(base, base, {
    type: "retime",
    id: "box",
    from: 30,
    to: 40,
  });
  const revalued = changed(base, (p) => putKey(box(p), 30, { x: 1 }));
  assert.deepEqual(statuses(retime, base, revalued), ["overlap"]);
  const landed = applyEdits(revalued, base, retime, mine(retime));
  assert.deepEqual(box(landed).keys[1], { frame: 40, x: 1 });
});

test("shortening does not silently trim work added by the agent", () => {
  const base = scene();
  const edits = editsBetween(base, changed(base, gestures.length));
  const latest = changed(base, (p) => putKey(box(p), 75, { x: 1 }));
  assert.deepEqual(statuses(edits, base, latest), ["overlap"]);
  assert.deepEqual(applyEdits(latest, base, edits), latest);
});

test("a stale save is refused; reapplying undoes to the remote revision", () => {
  const start = read();
  const base = save(changed(start, (p) => (p.name = "Base")));
  const remote = save(changed(base, (p) => (p.layers[0].color = "#00ff00")));
  const human = changed(base, (p) => (p.layers[1].x = 321));
  assert.throws(() => save(human), /Timeline changed/);
  assert.deepEqual(read(), remote);

  const edits = editsBetween(base, human);
  const merged = applyEdits(remote, base, edits);
  const newer = save(changed(remote, (p) => (p.background = "#111111")));
  assert.throws(() => save(merged), /Timeline changed/);
  const applied = save(applyEdits(newer, base, edits));
  assert.equal(applied.layers[1].x, 321);
  assert.equal(applied.layers[0].color, "#00ff00");
  assert.equal(applied.background, "#111111");
  const undone = restore(applied.revision, newer.revision);
  assert.ok(same({ ...undone, revision: 0 }, { ...newer, revision: 0 }));
});

test("an untouched curve editor keeps a spring instead of replacing it", () => {
  const shown = [0.18, 1, 0.35, 1];
  assert.deepEqual(curveDraft(undefined, shown, [...shown], false), {
    next: null,
    changed: false,
  });
  assert.equal(
    curveDraft(undefined, shown, [0.19, 1, 0.35, 1], false).changed,
    true,
  );
  const saved = [0.1, 0.2, 0.3, 0.4];
  assert.equal(curveDraft(saved, saved, [...saved], false).changed, false);
  assert.deepEqual(curveDraft(saved, saved, shown, true), {
    next: null,
    changed: true,
  });
});
