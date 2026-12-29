import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { createCanvas } from "@napi-rs/canvas";

const tmp = mkdtempSync(join(tmpdir(), "vc-photo-test-"));
process.env.VC_DATA = join(tmp, "data");
after(() => rmSync(tmp, { recursive: true, force: true }));
const { ingestPhoto, inspectPhoto } = await import("../src/episodes/photo.js");
const { makeEpisode, compileBoard } =
  await import("../src/episodes/storyboard.js");
const { episodeDir, readEpisode } = await import("../src/episodes/store.js");

// Top left, top right, bottom left and bottom right of the upright picture.
const marks = ["#e00000", "#00c000", "#0000e0", "#e0e000"];
function corners(width, height, order = [0, 1, 2, 3]) {
  const canvas = createCanvas(width, height),
    ctx = canvas.getContext("2d");
  ctx.fillStyle = "#808080";
  ctx.fillRect(0, 0, width, height);
  const size = Math.round(Math.min(width, height) / 5);
  order.forEach((mark, i) => {
    ctx.fillStyle = marks[mark];
    ctx.fillRect(
      i % 2 ? width - size : 0,
      i > 1 ? height - size : 0,
      size,
      size,
    );
  });
  return canvas;
}
function withOrientation(jpeg, value) {
  const tiff = Buffer.alloc(26);
  tiff.write("II");
  tiff.writeUInt16LE(42, 2);
  tiff.writeUInt32LE(8, 4);
  tiff.writeUInt16LE(1, 8);
  tiff.writeUInt16LE(0x0112, 10);
  tiff.writeUInt16LE(3, 12);
  tiff.writeUInt32LE(1, 14);
  tiff.writeUInt16LE(value, 18);
  const body = Buffer.concat([Buffer.from("Exif\0\0"), tiff]);
  const head = Buffer.from([0xff, 0xe1, 0, 0]);
  head.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([jpeg.subarray(0, 2), head, body, jpeg.subarray(2)]);
}
const upload = (data, name, frames) =>
  ingestPhoto(
    Object.assign(Readable.from([data]), {
      headers: { "content-length": String(data.length) },
    }),
    new URL(
      "http://x/api/episodes/photo?" +
        new URLSearchParams({ name, ...(frames && { frames }) }),
    ),
  );
function pixels(id, width, height, frame = 0) {
  return execFileSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-i",
      join(episodeDir(id), "source.mp4"),
      "-vf",
      "select=eq(n\\," +
        frame +
        "),scale=in_color_matrix=bt709:out_range=pc,format=rgb24",
      "-frames:v",
      "1",
      "-f",
      "rawvideo",
      "-",
    ],
    { maxBuffer: 1 << 27 },
  );
}
function markAt(data, width, x, y) {
  const at = (y * width + x) * 3;
  const rgb = [data[at], data[at + 1], data[at + 2]];
  return marks.findIndex((hex) =>
    rgb.every(
      (v, i) =>
        Math.abs(v - parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16)) < 40,
    ),
  );
}
const read = (id, width, height, inset = 8) => {
  const data = pixels(id, width, height);
  return [
    [inset, inset],
    [width - inset, inset],
    [inset, height - inset],
    [width - inset, height - inset],
  ].map(([x, y]) => markAt(data, width, x, y));
};

// Where each upright corner sits among the stored pixels, per EXIF value.
const stored = {
  1: [0, 1, 2, 3],
  2: [1, 0, 3, 2],
  3: [3, 2, 1, 0],
  4: [2, 3, 0, 1],
  5: [0, 2, 1, 3],
  6: [1, 3, 0, 2],
  7: [3, 1, 2, 0],
  8: [2, 0, 3, 1],
};

test("every EXIF orientation yields the same upright, silent still", async () => {
  for (const [value, order] of Object.entries(stored)) {
    const turned = value > 4;
    const jpeg = corners(
      turned ? 320 : 180,
      turned ? 180 : 320,
      order,
    ).toBuffer("image/jpeg", 95);
    const ep = await upload(
      withOrientation(jpeg, Number(value)),
      "IMG_" + value + ".jpg",
      15,
    );
    assert.deepEqual(
      [ep.source.width, ep.source.height, ep.source.frames],
      [180, 320, 15],
      "orientation " + value,
    );
    assert.equal(ep.source.hasAudio, false);
    assert.equal(ep.outputs.instagram.titleFrames, 0);
    assert.equal(ep.outputs.instagram.title, "");
    assert.deepEqual(read(ep.id, 180, 320), [0, 1, 2, 3], "value " + value);
  }
});

test("a large transparent PNG is bounded, flattened and keeps its shape", async () => {
  const canvas = createCanvas(3000, 2000),
    ctx = canvas.getContext("2d");
  ctx.fillStyle = marks[1];
  ctx.fillRect(0, 0, 1500, 2000);
  const ep = await upload(canvas.toBuffer("image/png"), "Loaf.PNG");
  assert.deepEqual(
    [ep.source.width, ep.source.height, ep.source.frames, ep.name],
    [1920, 1280, 300, "Loaf"],
  );
  const data = pixels(ep.id, 1920, 1280);
  assert.equal(markAt(data, 1920, 400, 600), 1);
  const clear = (600 * 1920 + 1500) * 3;
  assert.ok(data.subarray(clear, clear + 3).every((v) => v < 30));
});

test("photo uploads trust bytes and bound their work", async () => {
  const png = corners(64, 64).toBuffer("image/png");
  await assert.rejects(upload(png, "bread.gif"), /JPEG or PNG/);
  await assert.rejects(upload(png, "../bread.png"), /valid file name/);
  await assert.rejects(upload(png, "bread.png", 14), /between 15/);
  await assert.rejects(upload(Buffer.alloc(0), "bread.png"), /empty/);
  await assert.rejects(
    upload(Buffer.from("#EXTM3U\nfile:///etc/passwd\n"), "bread.jpg"),
    /JPEG or PNG/,
  );
  await assert.rejects(
    upload(Buffer.concat([png.subarray(0, 40), Buffer.alloc(20)]), "bread.png"),
    /photo/,
  );
  const huge = Buffer.from(png);
  huge.writeUInt32BE(30000, 16);
  assert.throws(() => inspectPhoto(huge), /too large/);
  await assert.rejects(
    ingestPhoto(
      { headers: { "content-length": String(41 * 1024 ** 2) } },
      new URL("http://x/api/episodes/photo?name=a.png"),
    ),
    (error) => error.httpStatus === 413,
  );
});

test("vertical material keeps all four corners through the montage", async () => {
  const tall = await upload(
    corners(1080, 1920).toBuffer("image/jpeg", 95),
    "tall.jpg",
    30,
  );
  const wide = await upload(
    corners(640, 360).toBuffer("image/png"),
    "wide.png",
    30,
  );
  const scene = (ep, framing) => ({
    text: "Fresh bread",
    duration: 15,
    visual: { id: ep.id, revision: ep.revision },
    ...(framing && { framing }),
  });
  const board = {
    name: "Bakery",
    rightsConfirmed: true,
    presentation: "captions",
    scenes: [scene(tall), scene(wide, "fit")],
  };
  const ep = await makeEpisode(board);
  assert.deepEqual([ep.source.width, ep.source.height], [1080, 1920]);
  assert.deepEqual(read(ep.id, 1080, 1920, 30), [0, 1, 2, 3]);
  // The landscape photo is whole, between bars, when Fit is chosen.
  const second = pixels(ep.id, 1080, 1920, 20);
  const bar = (1080 * 1920 - 540) * 3;
  assert.ok(second.subarray(bar, bar + 3).every((v) => v < 30));
  assert.equal(markAt(second, 1080, 20, 680), 0);
  assert.equal(markAt(second, 1080, 1060, 1240), 3);
  assert.equal(ep.outputs.instagram.fit, "cover");
  assert.equal(ep.outputs.x.fit, "contain");
  assert.equal(ep.outputs.instagram.presentation, "captions");
  assert.equal(ep.outputs.instagram.titleFrames, 0);
  assert.deepEqual(readEpisode(tall.id), tall);

  // Explicit square canvases and all-catalogue boards keep their shape.
  const square = await makeEpisode({ ...board, canvas: "square" });
  assert.deepEqual([square.source.width, square.source.height], [1080, 1080]);
  assert.equal(square.outputs.x.fit, "cover");
  assert.equal(
    compileBoard({ ...board, scenes: [scene(wide)] }).canvas,
    "square",
  );
  const stock = { text: "Catalogue", duration: 15, visual: "loop" };
  assert.equal(compileBoard({ ...board, scenes: [stock] }).canvas, "square");
  const mixed = await makeEpisode({ ...board, scenes: [scene(tall), stock] });
  assert.deepEqual([mixed.source.width, mixed.source.height], [1080, 1920]);
  assert.deepEqual(read(mixed.id, 1080, 1920), [0, 1, 2, 3]);
  assert.equal(mixed.outputs.x.fit, "contain");
  assert.equal(
    compileBoard({ ...board, canvas: "portrait", scenes: [scene(wide)] })
      .canvas,
    "portrait",
  );
  assert.throws(
    () => compileBoard({ ...board, canvas: "portrait", scenes: [stock] }),
    /own recordings/,
  );
});
