import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createCanvas, GlobalFonts, loadImage } from "@napi-rs/canvas";
import {
  dimensions,
  sourceRect,
  drawEpisode,
  drawOverlay,
  titleBounds,
} from "../studio/episodes/layout.js";

const root = fileURLToPath(new URL("..", import.meta.url));
GlobalFonts.registerFromPath(
  join(
    root,
    "node_modules/@fontsource/space-grotesk/files/space-grotesk-latin-700-normal.woff2",
  ),
  "Studio",
);

const output = (overrides = {}) => ({
  title: "Example",
  post: "",
  titleFrames: 90,
  x: 0.5,
  y: 0.24,
  fit: "cover",
  focusX: 0.5,
  focusY: 0.5,
  captions: true,
  approved: false,
  ...overrides,
});

function episode(overrides = {}) {
  const base = output();
  return {
    id: "ep",
    revision: 0,
    name: "Sample",
    source: {
      name: "sample.mp4",
      width: 1280,
      height: 720,
      frames: 360,
      hasAudio: true,
      peaks: [0, 0.8],
    },
    starts: [0, 30, 60],
    opening: 1,
    end: 360,
    cues: [{ start: 0, end: 75, text: "Hello" }],
    outputs: {
      tiktok: { ...base },
      youtube: { ...base },
      x: { ...base },
      instagram: { ...base },
    },
    ...overrides,
  };
}

function solid(width, height, color) {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, width, height);
  return canvas;
}

function split(width, height, left, right) {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = left;
  ctx.fillRect(0, 0, width / 2, height);
  ctx.fillStyle = right;
  ctx.fillRect(width / 2, 0, width / 2, height);
  return canvas;
}

function bands(width, height, top, bottom) {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = top;
  ctx.fillRect(0, 0, width, height / 2);
  ctx.fillStyle = bottom;
  ctx.fillRect(0, height / 2, width, height / 2);
  return canvas;
}

function pixel(ctx, x, y) {
  const d = ctx.getImageData(Math.round(x), Math.round(y), 1, 1).data;
  return [d[0], d[1], d[2], d[3]];
}

function near(actual, expected, tol = 12) {
  return actual.every((v, i) => Math.abs(v - expected[i]) <= tol);
}

function paint(channel, image, ep, frame, size = dimensions(channel)) {
  const canvas = createCanvas(size.width, size.height);
  const ctx = canvas.getContext("2d");
  drawEpisode(ctx, image, ep, channel, frame);
  return { canvas, ctx };
}

function whiteInk(ctx, box) {
  const { data, width } = ctx.getImageData(
    Math.max(0, Math.floor(box.x)),
    Math.max(0, Math.floor(box.y)),
    Math.max(1, Math.ceil(box.width)),
    Math.max(1, Math.ceil(box.height)),
  );
  let n = 0;
  for (let i = 0; i < data.length; i += 4)
    if (data[i] > 220 && data[i + 1] > 220 && data[i + 2] > 220) n++;
  return n;
}

test("dimensions match delivery frames", () => {
  assert.deepEqual(dimensions("x"), { width: 1920, height: 1080 });
  for (const channel of ["tiktok", "youtube", "instagram"])
    assert.deepEqual(dimensions(channel), { width: 1080, height: 1920 });
  assert.throws(() => dimensions("reels"), /Unknown channel/);
});

test("sourceRect covers, contains and follows normalized crop focus", () => {
  const cover = sourceRect(1280, 720, 1080, 1920, output({ fit: "cover" }));
  assert.ok(cover.height === 1920);
  assert.ok(cover.width > 1080);
  assert.ok(cover.x < 0);
  assert.equal(cover.y, 0);

  const left = sourceRect(1280, 720, 1080, 1920, output({ focusX: 0 }));
  const right = sourceRect(1280, 720, 1080, 1920, output({ focusX: 1 }));
  assert.equal(left.x, 0);
  assert.ok(right.x < left.x);
  assert.equal(right.x, 1080 - right.width);

  const contain = sourceRect(1280, 720, 1080, 1920, output({ fit: "contain" }));
  assert.equal(contain.width, 1080);
  assert.ok(contain.height < 1920);
  assert.equal(contain.x, 0);
  assert.ok(contain.y > 0);

  const top = sourceRect(
    1280,
    720,
    1080,
    1920,
    output({ fit: "contain", focusY: 0 }),
  );
  const bottom = sourceRect(
    1280,
    720,
    1080,
    1920,
    output({ fit: "contain", focusY: 1 }),
  );
  assert.equal(top.y, 0);
  assert.equal(bottom.y, 1920 - bottom.height);
});

test("cover crop uses focus to keep the chosen half of a synthetic frame", () => {
  const image = split(1280, 720, "#ff0000", "#0000ff");
  const ep = episode();
  ep.outputs.tiktok = output({
    fit: "cover",
    focusX: 0,
    title: "",
    titleFrames: 0,
    captions: false,
  });
  const left = paint("tiktok", image, ep, 30);
  assert.ok(near(pixel(left.ctx, 40, 960), [255, 0, 0, 255]));

  ep.outputs.tiktok = output({
    fit: "cover",
    focusX: 1,
    title: "",
    titleFrames: 0,
    captions: false,
  });
  const right = paint("tiktok", image, ep, 30);
  assert.ok(near(pixel(right.ctx, 1040, 960), [0, 0, 255, 255]));
});

test("contain letterboxes with the stage color and honors focusY", () => {
  const image = bands(1280, 720, "#22aa44", "#aa2244");
  const ep = episode();
  ep.outputs.instagram = output({
    fit: "contain",
    focusY: 0,
    title: "",
    titleFrames: 0,
    captions: false,
  });
  const { ctx } = paint("instagram", image, ep, 30);
  const rect = sourceRect(1280, 720, 1080, 1920, ep.outputs.instagram);
  assert.equal(rect.y, 0);
  assert.ok(near(pixel(ctx, 540, 40), [34, 170, 68, 255]));
  assert.ok(
    near(pixel(ctx, 540, rect.y + rect.height - 20), [170, 34, 68, 255]),
  );
  assert.ok(near(pixel(ctx, 540, 1900), [8, 10, 16, 255]));
});

test("drawEpisode reads HTMLVideoElement videoWidth and ignores display size", () => {
  const frame = solid(1280, 720, "#33cc66");
  Object.defineProperties(frame, {
    videoWidth: { value: 720 },
    videoHeight: { value: 720 },
  });
  const ep = episode();
  ep.outputs.x = output({
    title: "",
    titleFrames: 0,
    captions: false,
    fit: "contain",
  });
  const canvas = createCanvas(1920, 1080);
  const ctx = canvas.getContext("2d");
  drawEpisode(ctx, frame, ep, "x", 0);
  const square = sourceRect(720, 720, 1920, 1080, ep.outputs.x);
  assert.ok(square.x > 100);
  assert.ok(near(pixel(ctx, 20, 540), [8, 10, 16, 255]));
  assert.ok(near(pixel(ctx, 960, 540), [51, 204, 102, 255]));
});

test("scaled canvases keep cover crop and title placement proportional", () => {
  const image = split(1280, 720, "#ff0000", "#0000ff");
  const ep = episode();
  ep.outputs.tiktok = output({
    title: "Scale",
    x: 0.5,
    y: 0.24,
    captions: false,
  });
  const full = paint("tiktok", image, ep, 30);
  const half = paint("tiktok", image, ep, 30, { width: 540, height: 960 });
  const a = titleBounds(full.ctx, ep, "tiktok");
  const b = titleBounds(half.ctx, ep, "tiktok");
  assert.ok(Math.abs(a.x / 1080 - b.x / 540) < 0.02);
  assert.ok(Math.abs(a.y / 1920 - b.y / 960) < 0.02);
  assert.ok(Math.abs(a.width / 1080 - b.width / 540) < 0.03);
  assert.ok(near(pixel(full.ctx, 40, 960), pixel(half.ctx, 20, 480), 20));
});

test("title uses absolute source frames and [start, start+titleFrames)", () => {
  const image = solid(1280, 720, "#336699");
  const ep = episode();
  ep.outputs.instagram = output({
    title: "Instagram title",
    titleFrames: 90,
    captions: false,
  });
  const start = ep.starts[ep.opening];
  const onFirst = paint("instagram", image, ep, start);
  const onLast = paint("instagram", image, ep, start + 89);
  const after = paint("instagram", image, ep, start + 90);
  const before = paint("instagram", image, ep, start - 1);
  const box = titleBounds(onFirst.ctx, ep, "instagram");
  assert.ok(whiteInk(onFirst.ctx, box) > 20);
  assert.ok(whiteInk(onLast.ctx, box) > 20);
  assert.equal(whiteInk(after.ctx, box), 0);
  assert.equal(whiteInk(before.ctx, box), 0);
  assert.ok(near(pixel(after.ctx, 20, 20), [51, 102, 153, 255]));
});

test("captions follow absolute cue frames [start,end) inside the cut", () => {
  const image = solid(1280, 720, "#204060");
  const ep = episode();
  ep.opening = 0;
  ep.cues = [{ start: 40, end: 70, text: "Cue text" }];
  ep.outputs.youtube = output({ title: "", titleFrames: 0, captions: true });
  const before = paint("youtube", image, ep, 39);
  const first = paint("youtube", image, ep, 40);
  const last = paint("youtube", image, ep, 69);
  const end = paint("youtube", image, ep, 70);
  const band = { x: 80, y: 1920 * 0.7, width: 920, height: 280 };
  assert.equal(whiteInk(before.ctx, band), 0);
  assert.ok(whiteInk(first.ctx, band) > 10);
  assert.ok(whiteInk(last.ctx, band) > 10);
  assert.equal(whiteInk(end.ctx, band), 0);

  ep.end = 60;
  const trimmed = paint("youtube", image, ep, 60);
  assert.equal(whiteInk(trimmed.ctx, band), 0);
});

test("protected frames keep source pixels where the title was drawn", () => {
  const image = solid(1280, 720, "#1188aa");
  const ep = episode();
  ep.outputs.tiktok = output({
    title: "Hold",
    titleFrames: 90,
    captions: false,
  });
  const start = ep.starts[ep.opening];
  const titled = paint("tiktok", image, ep, start);
  const box = titleBounds(titled.ctx, ep, "tiktok");
  const cx = box.x + box.width / 2,
    cy = box.y + box.height / 2;
  assert.ok(!near(pixel(titled.ctx, cx, cy), [17, 136, 170, 255], 30));
  const later = paint("tiktok", image, ep, start + 90);
  assert.ok(near(pixel(later.ctx, cx, cy), [17, 136, 170, 255]));
  assert.ok(near(pixel(later.ctx, 12, 12), [17, 136, 170, 255]));
});

test("editing one channel title does not change another channel draw", () => {
  const image = solid(1280, 720, "#445566");
  const ep = episode();
  ep.outputs.instagram = output({
    title: "Moved reel",
    x: 0.53,
    y: 0.18,
    captions: false,
  });
  ep.outputs.tiktok = output({ title: "Keep tiktok", captions: false });
  const tiktok = paint("tiktok", image, ep, 30);
  const instagram = paint("instagram", image, ep, 30);
  const tBox = titleBounds(tiktok.ctx, ep, "tiktok");
  const iBox = titleBounds(instagram.ctx, ep, "instagram");
  assert.ok(whiteInk(tiktok.ctx, tBox) > 10);
  assert.ok(whiteInk(instagram.ctx, iBox) > 10);
  assert.ok(Math.abs(tBox.y - iBox.y) > 20);
});

test("titleBounds stays inside the frame and preserves edited centers until clamp", () => {
  const canvas = createCanvas(1080, 1920);
  const ctx = canvas.getContext("2d");
  const ep = episode();
  ep.outputs.tiktok = output({ title: "Center", x: 0.5, y: 0.24 });
  const mid = titleBounds(ctx, ep, "tiktok");
  assert.ok(Math.abs(mid.x + mid.width / 2 - 540) < 2);
  assert.ok(Math.abs(mid.y + mid.height / 2 - 0.24 * 1920) < 2);

  ep.outputs.tiktok = output({ title: "Center", x: 0.62, y: 0.31 });
  const moved = titleBounds(ctx, ep, "tiktok");
  assert.ok(moved.x > mid.x);
  assert.ok(moved.y > mid.y);

  ep.outputs.tiktok = output({ title: "Edge", x: 0, y: 0 });
  const clamped = titleBounds(ctx, ep, "tiktok");
  assert.ok(clamped.x >= 0);
  assert.ok(clamped.y >= 0);
  assert.ok(clamped.x + clamped.width <= 1080);
  assert.ok(clamped.y + clamped.height <= 1920);
});

test("a 120-character title stays inside the delivery frame", () => {
  const canvas = createCanvas(1080, 1920);
  const ctx = canvas.getContext("2d");
  const ep = episode();
  ep.outputs.tiktok = output({
    title:
      "How I recovered the cut I thought was gone and kept the rest of the timeline exactly as it was before".padEnd(
        120,
        ".",
      ),
  });
  assert.equal(ep.outputs.tiktok.title.length, 120);
  const box = titleBounds(ctx, ep, "tiktok");
  assert.ok(box.x >= 0 && box.y >= 0);
  assert.ok(box.x + box.width <= 1080);
  assert.ok(box.y + box.height <= 1920);
  const image = solid(1280, 720, "#223344");
  const { ctx: drawn } = paint("tiktok", image, ep, 30);
  assert.ok(whiteInk(drawn, box) > 20);
});

test("long words wrap and titleBounds still fits the canvas", () => {
  const canvas = createCanvas(1080, 1920);
  const ctx = canvas.getContext("2d");
  const ep = episode();
  ep.outputs.instagram = output({
    title: "SupercalifragilisticexpialidociousWithoutSpacesAtAll",
    x: 0.5,
    y: 0.24,
  });
  const box = titleBounds(ctx, ep, "instagram");
  assert.ok(box.width <= 1080);
  assert.ok(box.height > 80);
  const image = solid(1280, 720, "#101010");
  const { ctx: drawn } = paint("instagram", image, ep, 30);
  assert.ok(whiteInk(drawn, box) > 20);
});

test("drawOverlay paints title on an existing frame without clearing it", () => {
  const canvas = createCanvas(1080, 1920);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#1188aa";
  ctx.fillRect(0, 0, 1080, 1920);
  const ep = episode();
  ep.outputs.tiktok = output({ title: "Overlay", captions: false });
  drawOverlay(ctx, ep, "tiktok", 30);
  assert.ok(near(pixel(ctx, 8, 8), [17, 136, 170, 255]));
  const box = titleBounds(ctx, ep, "tiktok");
  assert.ok(whiteInk(ctx, box) > 10);
});

test("Node canvas images and loaded bitmaps share the same cover rect", async () => {
  const image = split(800, 800, "#ffaa00", "#00aaff");
  const png = image.toBuffer("image/png");
  const loaded = await loadImage(png);
  const ep = episode();
  ep.outputs.x = output({
    title: "",
    titleFrames: 0,
    captions: false,
    focusX: 0.5,
  });
  const a = paint("x", image, ep, 0);
  const b = paint("x", loaded, ep, 0);
  assert.ok(near(pixel(a.ctx, 960, 540), pixel(b.ctx, 960, 540), 8));
});
