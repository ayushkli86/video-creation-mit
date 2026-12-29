import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MAX_TITLE_KEYS,
  sampleCurve,
  sampleTitle,
  validateKeys,
} from "../studio/episodes/motion.js";

const close = (a, b, eps = 1e-5) =>
  assert.ok(Math.abs(a - b) <= eps, a + " ≉ " + b);

const key = (overrides = {}) => ({
  frame: 0,
  x: 0.2,
  y: 0.3,
  opacity: 0.4,
  scale: 1,
  curve: [0, 0, 1, 1],
  ...overrides,
});

test("sampleTitle without keys returns the static title pose", () => {
  assert.deepEqual(sampleTitle({ x: 0.5, y: 0.24 }, 12), {
    x: 0.5,
    y: 0.24,
    opacity: 1,
    scale: 1,
  });
  assert.deepEqual(sampleTitle({ x: 0.1, y: 0.8, keys: [] }, 0), {
    x: 0.1,
    y: 0.8,
    opacity: 1,
    scale: 1,
  });
});

test("sampleTitle holds the first and last keys beyond the keyed range", () => {
  const output = {
    x: 0.5,
    y: 0.24,
    keys: [
      key({ frame: 10, x: 0.1, y: 0.2, opacity: 0, scale: 0.5 }),
      key({ frame: 20, x: 0.9, y: 0.8, opacity: 1, scale: 1.5 }),
    ],
  };
  assert.deepEqual(sampleTitle(output, 0), {
    x: 0.1,
    y: 0.2,
    opacity: 0,
    scale: 0.5,
  });
  assert.deepEqual(sampleTitle(output, 10), {
    x: 0.1,
    y: 0.2,
    opacity: 0,
    scale: 0.5,
  });
  assert.deepEqual(sampleTitle(output, 20), {
    x: 0.9,
    y: 0.8,
    opacity: 1,
    scale: 1.5,
  });
  assert.deepEqual(sampleTitle(output, 40), {
    x: 0.9,
    y: 0.8,
    opacity: 1,
    scale: 1.5,
  });
});

test("sampleTitle linearly interpolates a linear curve between keys", () => {
  const output = {
    keys: [
      key({ frame: 0, x: 0, y: 0, opacity: 0, scale: 1 }),
      key({ frame: 10, x: 1, y: 0.5, opacity: 1, scale: 2 }),
    ],
  };
  const mid = sampleTitle(output, 5);
  close(mid.x, 0.5);
  close(mid.y, 0.25);
  close(mid.opacity, 0.5);
  close(mid.scale, 1.5);
});

test("sampleTitle applies the outgoing cubic Bezier curve", () => {
  const output = {
    keys: [
      key({
        frame: 0,
        x: 0,
        y: 0,
        opacity: 0,
        scale: 1,
        curve: [0.42, 0, 1, 1],
      }),
      key({ frame: 10, x: 1, y: 1, opacity: 1, scale: 1 }),
    ],
  };
  const mid = sampleTitle(output, 5);
  const eased = sampleCurve([0.42, 0, 1, 1], 0.5);
  assert.ok(eased < 0.5);
  close(mid.x, eased);
  close(mid.y, eased);
  close(sampleTitle(output, 0).x, 0);
  close(sampleTitle(output, 10).x, 1);
});

test("sampleCurve is deterministic and pins the endpoints", () => {
  assert.equal(sampleCurve([0, 0, 1, 1], 0), 0);
  assert.equal(sampleCurve([0, 0, 1, 1], 1), 1);
  close(sampleCurve([0, 0, 1, 1], 0.25), 0.25);
  close(
    sampleCurve([0.25, 0.1, 0.25, 1], 0.5),
    sampleCurve([0.25, 0.1, 0.25, 1], 0.5),
  );
  const ease = sampleCurve([0.25, 0.1, 0.25, 1], 0.5);
  assert.ok(ease > 0.5);
});

test("validateKeys accepts a sorted in-range list and rejects bad input", () => {
  const valid = validateKeys([
    key({ frame: 0 }),
    key({ frame: 12, curve: [0.2, 0, 0.8, 1] }),
  ]);
  assert.equal(valid.length, 2);
  assert.deepEqual(valid[1].curve, [0.2, 0, 0.8, 1]);
  assert.deepEqual(validateKeys([]), []);

  assert.throws(() => validateKeys(null), /list/);
  assert.throws(() => validateKeys([key({ frame: 1.5 })]), /integers/);
  assert.throws(() => validateKeys([key({ frame: 18000 })]), /17999/);
  assert.throws(
    () => validateKeys([key({ frame: 4 }), key({ frame: 4 })]),
    /sorted/,
  );
  assert.throws(
    () => validateKeys([key({ frame: 8 }), key({ frame: 2 })]),
    /sorted/,
  );
  assert.throws(() => validateKeys([key({ x: 1.2 })]), /between 0 and 1/);
  assert.throws(
    () => validateKeys([key({ opacity: -0.1 })]),
    /between 0 and 1/,
  );
  assert.throws(() => validateKeys([key({ scale: 0.2 })]), /0.25 and 2/);
  assert.throws(() => validateKeys([key({ scale: 2.1 })]), /0.25 and 2/);
  assert.throws(() => validateKeys([key({ curve: [0.8, 0, 0.2, 1] })]), /x1/);
  assert.throws(
    () => validateKeys([key({ curve: [0, 1.2, 1, 1] })]),
    /between 0 and 1/,
  );
  assert.throws(() => validateKeys([key({ curve: [0, 0, 1] })]), /cubic curve/);
  const tooMany = Array.from({ length: MAX_TITLE_KEYS + 1 }, (_, i) =>
    key({ frame: i }),
  );
  assert.throws(() => validateKeys(tooMany), /120/);
});
test("resizing a title at the playhead preserves the path, the other properties and the surrounding keys", async () => {
  const { scaleAt } = await import("../studio/episodes/motion.js");
  const source = {
    titleFrames: 90,
    x: 0.5,
    y: 0.15,
    keys: [
      key({
        frame: 0,
        x: 0.2,
        y: 0.2,
        curve: [0.22, 0.71, 0.37, 0.98],
        path: [0.14, 0.36, 0.68, 0.89],
      }),
      key({ frame: 80, x: 0.84, y: 0.42, scale: 1.55, opacity: 1 }),
    ],
  };
  const copy = structuredClone(source);
  const updated = { ...source, ...scaleAt(source, 40, 1.9) };
  assert.deepEqual(source, copy);
  assert.deepEqual(
    updated.keys.map((k) => k.frame),
    [0, 40, 80],
  );
  assert.equal(sampleTitle(updated, 40).scale, 1.9);
  for (let f = 0; f < 90; f++) {
    const a = sampleTitle(source, f),
      b = sampleTitle(updated, f);
    for (const prop of ["x", "y", "opacity"]) close(a[prop], b[prop], 1e-8);
    if (f === 0 || f >= 80) close(a.scale, b.scale);
  }
  assert.equal(scaleAt(updated, 40, 1.3).keys.length, 3);
  assert.throws(() => scaleAt(source, 90, 1.9));
  assert.throws(() => scaleAt(source, 0, 2.1));
  assert.throws(() => scaleAt(source, 1, NaN));
  const held = scaleAt({ ...source, keys: [] }, 21, 0.8);
  assert.equal(sampleTitle(held, 12).scale, 0.8);
  assert.equal(sampleTitle(held, 65).scale, 0.8);
});
