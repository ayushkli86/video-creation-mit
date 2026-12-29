import test from "node:test";
import assert from "node:assert/strict";
import { cropWindow, framingFor } from "../studio/episodes/reframe.js";
import { dimensions, sourceRect } from "../studio/episodes/layout.js";

const centered = { fit: "contain", focusX: 0.45, focusY: 0.7 };
const near = (actual, expected) =>
  assert.ok(Math.abs(actual - expected) < 1e-8, actual + " vs " + expected);

test("a point on a horizontal recording recenters each vertical destination without altering the unused axis", () => {
  const source = { width: 1920, height: 1080 };
  for (const key of ["instagram", "youtube", "tiktok"]) {
    const next = framingFor(source, key, centered, { x: 0.72, y: 0 });
    const crop = cropWindow(source, key, next);
    near(crop.x + crop.width / 2, 0.72);
    near(crop.width, 81 / 256);
    near(crop.height, 1);
    assert.equal(next.focusY, 0.7);
    assert.equal(next.fit, "cover");
  }
  assert.deepEqual(framingFor(source, "x", centered, { x: 0.72, y: 0 }), {
    ...centered,
    fit: "cover",
  });
});

test("a horizontal crop on a portrait source follows the subject vertically and clamps at each edge", () => {
  const source = { width: 720, height: 1280 };
  for (const y of [0, 0.28, 0.5, 0.75, 1]) {
    const next = framingFor(source, "x", centered, { x: 0.05, y });
    const crop = cropWindow(source, "x", next);
    near(crop.x, 0);
    near(crop.width, 1);
    assert.equal(next.focusX, 0.45);
    near(crop.y, Math.max(0, Math.min(1 - crop.height, y - crop.height / 2)));
    assert.ok(crop.y <= y && y <= crop.y + crop.height);
  }
});

test("the crop drawn over a source projects to exactly the same rectangle as the episode renderer", () => {
  for (const source of [
    { width: 1280, height: 720 },
    { width: 960, height: 960 },
    { width: 1080, height: 1920 },
    { width: 426, height: 240 },
  ]) {
    for (const key of ["instagram", "x"]) {
      const size = dimensions(key);
      for (const x of [0, 0.1, 0.34, 0.5, 0.52, 0.76, 0.98, 1]) {
        const next = framingFor(source, key, centered, { x, y: 1 - x });
        const crop = cropWindow(source, key, next);
        const rect = sourceRect(
          source.width,
          source.height,
          size.width,
          size.height,
          next,
        );
        near(crop.x * rect.width + rect.x, 0);
        near(crop.y * rect.height + rect.y, 0);
        near((crop.x + crop.width) * rect.width + rect.x, size.width);
        near((crop.y + crop.height) * rect.height + rect.y, size.height);
      }
    }
  }
});
