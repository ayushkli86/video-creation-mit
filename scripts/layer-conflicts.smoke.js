// Held edits and untouched curves in a real browser, on a throwaway studio.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { launchBrowser } from "./browser.js";
import { difference, pixels } from "./compare-video.js";
import { studio } from "./test-server.js";
import { layer } from "../studio/core.js";

const shots = process.env.VC_SHOTS;
const scene = {
  revision: 0,
  name: "Synthetic bounce",
  frames: 90,
  background: "#101014",
  layers: [
    layer("rectangle", "box", "Box", {
      end: 90,
      size: 90,
      color: "#3089ff",
      ease: "spring",
      keys: [
        { frame: 0, x: 200 },
        { frame: 60, x: 900 },
      ],
    }),
    layer("text", "title", "Title", { end: 90, x: 240, y: 140, size: 70 }),
  ],
};

async function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), "vc-held-"));
  const server = await studio(dir);
  const browser = await launchBrowser();
  t.after(async () => {
    await browser.close();
    await server.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  const get = async () => (await fetch(server.url + "/timeline")).json();
  const post = async (mutate) => {
    const next = await get();
    mutate(next);
    const response = await fetch(server.url + "/timeline", {
      method: "POST",
      headers: { "X-Studio": "1" },
      body: JSON.stringify(next),
    });
    assert.equal(response.status, 200);
    return response.json();
  };
  await post((p) => Object.assign(p, scene, { revision: p.revision }));
  const page = await browser.newPage({
    viewport: { width: 1470, height: 860 },
    reducedMotion: "reduce",
  });
  page.setDefaultTimeout(12000);
  const problems = [];
  page.on("pageerror", (error) => problems.push(error.message));
  await page.goto(server.url + "/motion?frame=12&layer=box");
  await page.waitForFunction(
    () => document.querySelector("canvas")?.dataset.frame === "12",
  );
  const saved = (r) =>
    page.waitForFunction(
      (text) => document.getElementById("status").textContent === text,
      "Saved · r" + r,
    );
  const field = (name) => page.locator("#inspector [data-field=" + name + "]");
  // A focused field pauses syncing, which is how a stale save happens.
  async function collide(name, value, remote) {
    await page.click("#design-tab");
    await field(name).focus();
    await field(name).fill(value);
    const latest = await post(remote);
    await field(name).press("Tab");
    await page.locator("#held").waitFor();
    return latest;
  }
  return { page, get, post, saved, field, collide, problems, server, dir };
}
const layers = (p) => p.layers;

// Inspect the middle scanline of the moving blue box. A global colour error
// alone would miss small displacements at the end of the spring.
function boxCentre(bytes, stride) {
  const xs = [];
  for (let x = 0; x < 1280; x++) {
    const offset = (360 * 1280 + x) * stride;
    if (bytes[offset + 2] > 140 && bytes[offset] < 120) xs.push(x);
  }
  assert.ok(
    xs.length >= 176 && xs.length <= 184,
    "Unexpected box width " + xs.length,
  );
  return (xs[0] + xs.at(-1) + 1) / 2;
}

test("the native spring survives curve inspection in Layers, MCP and a silent MP4", async (t) => {
  const { dir, page, get, problems } = await setup(t);
  const client = new Client({ name: "spring-parity", version: "1.0.0" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ["src/mcp.js"],
      env: { VC_DATA: dir },
    }),
  );
  t.after(() => client.close());
  const tool = async (name, args = {}) => {
    const result = await client.callTool({ name, arguments: args });
    assert.ok(!result.isError, result.content[0].text);
    return result.content[0];
  };
  const start = JSON.parse((await tool("get_timeline")).text);
  assert.deepEqual(start, await get());
  await page.selectOption("#property", "x");
  await page.click("#edit-bezier");
  await page.click("#cancel-curve");
  const { path } = JSON.parse((await tool("export_mp4")).text);
  const meta = JSON.parse(
    execFileSync("ffprobe", [
      "-v",
      "error",
      "-show_streams",
      "-of",
      "json",
      path,
    ]),
  );
  assert.deepEqual(
    meta.streams.map((s) => s.codec_name),
    ["h264"],
  );
  assert.equal(Number(meta.streams[0].nb_frames), start.frames);
  const ruler = await page.locator(".ruler .lane").boundingBox();
  const metrics = [];
  for (const frame of [0, 1, 13, 14, 15, 30, 45, 59, 60, 61, 89]) {
    await page.mouse.click(
      ruler.x + (ruler.width * (frame + 0.05)) / start.frames,
      ruler.y + 10,
    );
    await page.waitForFunction(
      (f) =>
        document.querySelector("#picture canvas").dataset.frame === String(f),
      frame,
    );
    const screen = await page
      .locator("#picture canvas")
      .evaluate((canvas) => canvas.toDataURL().split(",")[1]);
    const monitor = await pixels(Buffer.from(screen, "base64"));
    const preview = await tool("preview_frame", {
      frame,
      revision: start.revision,
    });
    assert.equal(preview.mimeType, "image/png");
    const mcp = await pixels(Buffer.from(preview.data, "base64"));
    const mp4 = execFileSync(
      "ffmpeg",
      [
        "-nostdin",
        "-v",
        "error",
        "-ss",
        String(frame / 30),
        "-i",
        path,
        "-frames:v",
        "1",
        "-pix_fmt",
        "rgb24",
        "-f",
        "rawvideo",
        "pipe:1",
      ],
      { maxBuffer: 4 << 20 },
    );
    const u = frame / 60;
    const expected =
      frame >= 60 ? 900 : 900 - 700 * Math.exp(-7 * u) * Math.cos(11 * u);
    const positions = [
      boxCentre(monitor, 4),
      boxCentre(mcp, 4),
      boxCentre(mp4, 3),
    ];
    const mean = Math.max(
      difference(monitor, mp4, 1280),
      difference(mcp, mp4, 1280),
    );
    metrics.push({
      frame,
      expected: +expected.toFixed(2),
      positions,
      mean: +mean.toFixed(2),
    });
    assert.ok(
      mean < 4 && positions.every((x) => Math.abs(x - expected) <= 1.5),
      JSON.stringify(metrics),
    );
  }
  assert.deepEqual(await get(), start);
  assert.deepEqual(problems, []);
  t.diagnostic(
    "Spring centre in the monitor, MCP and MP4 " + JSON.stringify(metrics),
  );
});

test("opening a spring curve changes nothing; a real edit can be undone", async (t) => {
  const { page, get, saved, problems } = await setup(t);
  const before = await get();
  const picture = () =>
    page.locator("#picture canvas").evaluate((c) => c.toDataURL());
  const original = await picture();
  await page.selectOption("#property", "x");
  await page.click("#edit-bezier");
  const apply = page.locator("#apply-curve");
  assert.ok(await apply.isDisabled());
  const image = () =>
    page.locator("dialog canvas").evaluate((c) => c.toDataURL());
  const edited = await image();
  await page.click("#saved-curve");
  assert.equal(await image(), edited);
  await page.locator(".tangent").first().press("ArrowRight");
  assert.ok(await apply.isEnabled());
  await page.locator(".tangent").first().press("ArrowLeft");
  assert.ok(await apply.isDisabled());
  await page.click("#cancel-curve");
  await page.waitForTimeout(300);
  assert.deepEqual(await get(), before);
  assert.equal(await picture(), original);

  await page.click("#edit-bezier");
  await page.locator(".tangent").first().press("Shift+ArrowRight");
  await apply.click();
  await saved(before.revision + 1);
  assert.ok(layers(await get())[0].keys[0].curves.x);
  await page.click("#undo");
  await saved(before.revision + 2);
  assert.deepEqual(layers(await get()), layers(before));
  assert.deepEqual(problems, []);
});

test("an interrupted save keeps the edit and a lost acknowledgement cannot duplicate it", async (t) => {
  const { page, get, field, saved, problems } = await setup(t);
  const before = await get();
  let attempts = 0;
  await page.route(/\/timeline(?:\?|$)/, async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    attempts++;
    // Lose the request once. On manual reapply, lose just its response.
    if (attempts === 2) {
      const written = await route.fetch();
      assert.equal(written.status(), 200);
      await written.dispose();
    }
    return route.abort("failed");
  });
  await page.click("#design-tab");
  await field("rotation").fill("24");
  await field("rotation").press("Tab");
  await page.locator("#held").waitFor();
  assert.deepEqual(await get(), before);
  await page.click("#held-open");
  await page.click("#held-apply:enabled");
  await saved(before.revision + 1);
  const after = await get();
  assert.equal(after.layers[0].rotation, 24);
  assert.equal(after.revision, before.revision + 1);
  assert.equal(attempts, 2);
  assert.ok(await page.locator("#held").isHidden());
  await page.click("#undo");
  await saved(before.revision + 2);
  assert.deepEqual(layers(await get()), layers(before));
  assert.deepEqual(problems, []);
});

test("a held edit is compared, reapplied on the latest work and undone", async (t) => {
  const { page, get, post, saved, collide, problems } = await setup(t);
  const latest = await collide("rotation", "20", (p) => {
    p.layers[0].color = "#ff5533";
  });
  assert.deepEqual(await get(), latest);
  assert.equal(
    await page.locator("#status").textContent(),
    "Edit held · r" + latest.revision,
  );
  // The banner is visible one animation frame before the removed input's
  // focus is handed to the review button.
  await page.waitForFunction(
    () => document.activeElement === document.getElementById("held-open"),
  );
  if (shots) await page.screenshot({ path: join(shots, "held-banner.png") });
  await page.keyboard.press("Enter");
  await page.locator("#held-changes li[data-status=clean]").waitFor();
  await page.keyboard.press("Escape");
  assert.ok(await page.locator("#held").isVisible());
  await page.click("#held-open");

  // Another save lands while the comparison is open: validate again.
  await page.locator("#held-apply:enabled").waitFor();
  const newer = await post((p) => (p.layers[1].text = "Agent"));
  await page.click("#held-apply");
  await page.waitForFunction(() =>
    document.querySelector("#held-message").textContent.includes("arrived"),
  );
  assert.deepEqual(await get(), newer);
  await page.click("#held-apply");
  await saved(newer.revision + 1);
  const applied = await get();
  assert.equal(applied.layers[0].rotation, 20);
  assert.equal(applied.layers[0].color, "#ff5533");
  assert.equal(applied.layers[1].text, "Agent");
  assert.ok(await page.locator("#held").isHidden());
  await page.click("#undo");
  await saved(newer.revision + 2);
  assert.deepEqual(layers(await get()), layers(newer));
  assert.deepEqual(problems, []);
});

test("overlaps wait for a choice and discarding leaves remote work", async (t) => {
  const { page, get, saved, collide, problems } = await setup(t);
  let latest = await collide("rotation", "20", (p) => {
    p.layers[0].rotation = -45;
    p.layers[0].color = "#ff5533";
  });
  await page.click("#held-open");
  await page.locator("li[data-status=overlap]").waitFor();
  const apply = page.locator("#held-apply");
  assert.ok(await apply.isDisabled());
  const mineOption = page.getByRole("radio", { name: "Use mine" });
  await page.getByRole("radio", { name: "Keep latest" }).focus();
  await page.keyboard.press("Space");
  assert.ok(await apply.isDisabled());
  await page.keyboard.press("ArrowRight");
  assert.ok(await mineOption.isChecked());
  assert.ok(await apply.isEnabled());
  if (shots) await page.screenshot({ path: join(shots, "held-overlap.png") });
  await page.setViewportSize({ width: 390, height: 780 });
  assert.ok(
    await page
      .locator("dialog")
      .evaluate((n) => n.scrollWidth <= n.clientWidth),
  );
  if (shots) await page.screenshot({ path: join(shots, "held-phone.png") });
  await page.setViewportSize({ width: 1470, height: 860 });
  await apply.click();
  await saved(latest.revision + 1);
  const applied = await get();
  assert.equal(applied.layers[0].rotation, 20);
  assert.equal(applied.layers[0].color, "#ff5533");

  latest = await collide("opacity", "0.5", (p) => (p.name = "Agent name"));
  await page.click("#held-drop");
  assert.ok(await page.locator("#held").isVisible());
  await page.click("#held-drop");
  assert.ok(await page.locator("#held").isHidden());
  assert.deepEqual(await get(), latest);
  assert.deepEqual(problems, []);
});

test("dragging a clip while the agent saves replays only the move", async (t) => {
  const { page, get, post, saved, problems } = await setup(t);
  const clip = page.locator('.track[data-id="title"] .clip');
  // Make room first: the clip spans the whole composition.
  const trimmed = await post((p) => (p.layers[1].end = 60));
  await saved(trimmed.revision);
  const box = await clip.boundingBox();
  await page.mouse.move(box.x + 30, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 30 + box.width / 6, box.y + box.height / 2, {
    steps: 4,
  });
  const latest = await post((p) => (p.layers[1].text = "Agent"));
  await page.mouse.up();
  await page.locator("#held").waitFor();
  assert.deepEqual(await get(), latest);
  await page.click("#held-open");
  await page.locator("li[data-status=clean]").waitFor();
  await page.click("#held-apply");
  await saved(latest.revision + 1);
  const applied = (await get()).layers[1];
  assert.equal(applied.text, "Agent");
  assert.ok(applied.start > 0);
  assert.equal(applied.end - applied.start, 60);
  assert.deepEqual(problems, []);
});
