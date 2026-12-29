import assert from "node:assert/strict";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
export async function pixels(png) {
  const img = await loadImage(png);
  const c = createCanvas(img.width, img.height);
  c.getContext("2d").drawImage(img, 0, 0);
  return c.data();
}

export function difference(
  rgba,
  rgb,
  width,
  top = 0,
  bottom = rgba.length / (4 * width),
) {
  assert.equal(rgba.length / 4, rgb.length / 3);
  let total = 0;
  for (let n = top * width; n < bottom * width; n++) {
    for (let i = 0; i < 3; i++)
      total += Math.abs(rgba[n * 4 + i] - rgb[n * 3 + i]);
  }
  return total / (width * (bottom - top) * 3);
}

// A small displaced title can pass the whole-frame and opening-area means.
// Inspect individual patches even along the partial blocks at the image edge.
export function maxBlockDifference(data, rgb, width) {
  const height = data.length / (4 * width);
  assert.equal(rgb.length, width * height * 3);
  let block = 0;
  for (let top = 0; top < height; top += 16)
    for (let left = 0; left < width; left += 16) {
      let sum = 0,
        count = 0;
      for (let y = top; y < Math.min(height, top + 16); y++)
        for (let x = left; x < Math.min(width, left + 16); x++) {
          const n = y * width + x;
          for (let c = 0; c < 3; c++, count++)
            sum += Math.abs(data[n * 4 + c] - rgb[n * 3 + c]);
        }
      block = Math.max(block, sum / count);
    }
  return +block.toFixed(2);
}

export async function compareWithFile(
  page,
  video,
  frames,
  dir,
  label,
  t,
  total = 240,
  source = { frames: total, at: (n) => n },
) {
  const metrics = [];
  const file = join(dir, label + ".mp4");
  writeFileSync(file, video);
  const info = JSON.parse(
    execFileSync("ffprobe", [
      "-v",
      "error",
      "-show_streams",
      "-of",
      "json",
      file,
    ]),
  );
  const [v, a] = info.streams;
  assert.equal(v.codec_name, "h264");
  assert.equal(v.nb_frames, String(total));
  assert.equal(v.avg_frame_rate, "30/1");
  assert.equal(a.codec_name, "aac");
  assert.equal(a.sample_rate, "48000");
  assert.ok(Math.abs(Number(v.duration) - Number(a.duration)) <= 1 / 30);
  const width = label === "x" ? 1920 : 1080;
  assert.equal(v.width, width);
  assert.equal(v.height, label === "x" ? 1080 : 1920);
  for (const frame of frames) {
    await seek(page, source.at(frame), source.frames);
    const png = await page
      .locator("#viewer")
      .evaluate((c) => c.toDataURL().split(",")[1]);
    const rgba = await pixels(Buffer.from(png, "base64"));
    const rgb = execFileSync(
      "ffmpeg",
      [
        "-nostdin",
        "-v",
        "error",
        "-ss",
        String(frame / 30),
        "-i",
        file,
        "-frames:v",
        "1",
        "-pix_fmt",
        "rgb24",
        "-f",
        "rawvideo",
        "pipe:1",
      ],
      { maxBuffer: 10_000_000 },
    );
    const mean = difference(rgba, rgb, width);
    const title = difference(
      rgba,
      rgb,
      width,
      Math.floor(v.height * 0.09),
      Math.ceil(v.height * 0.3),
    );
    const block = maxBlockDifference(rgba, rgb, width);
    metrics.push({
      frame,
      mean: +mean.toFixed(2),
      opening: +title.toFixed(2),
      block,
    });
    // The browser and FFmpeg use different YUV conversions and font rasterizers.
    // Fail on misplaced overlays, missing text or a seek to the wrong sample.
    assert.ok(
      mean < 5 && title < 8,
      label + " picture mismatch " + JSON.stringify(metrics),
    );
  }
  t.diagnostic(
    label + " mean absolute RGB error out of 255 " + JSON.stringify(metrics),
  );
  return metrics;
}
export async function seek(page, frame, total = 240) {
  // Drive the same ruler and transport used by the creator.
  const box = await page.locator("#strip .ep-timeline-ruler").boundingBox();
  if (frame === 0) await page.click("#back");
  else if (frame === total - 1) await page.click("#forward");
  else
    await page.mouse.click(
      box.x + (box.width * (frame + 0.05)) / total,
      box.y + box.height / 2,
    );
  await page.waitForFunction((f) => {
    const v = document.getElementById("source");
    return (
      !v.seeking &&
      v.readyState >= 2 &&
      document.getElementById("viewer").dataset.sourceFrame === String(f) &&
      document
        .querySelector("#strip .ep-timeline-ruler")
        .getAttribute("aria-valuenow") === String(f)
    );
  }, frame);
}
