// Exercise the motion workspace with real HTTP, pointer gestures and an isolated disk.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { launchBrowser } from "./browser.js";
import { studio } from "./test-server.js";
import { pixels, difference } from "./compare-video.js";
import { fitness } from "../studio/motion/fitness.js";

const viewport = { width: 1470, height: 787 };
const route = "/motion?scene=fitness";
const waitFrame = (page, frame) =>
  page.waitForFunction(
    (f) => document.querySelector("canvas")?.dataset.frame === String(f),
    frame,
  );
const saved = (page, r) =>
  page.waitForFunction(
    (rev) =>
      document.getElementById("status").textContent === "Saved · r" + rev,
    r,
  );
async function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), "vc-layers-"));
  const server = await studio(dir);
  t.after(async () => {
    await server.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const problems = [];
  const create = async () => {
    const page = await browser.newPage({ viewport, reducedMotion: "reduce" });
    page.on("pageerror", (error) => problems.push(error.message));
    page.on("response", (response) => {
      if (response.status() >= 400) problems.push(response.url());
    });
    page.on("request", (request) => {
      if (!request.url().startsWith(server.url + "/"))
        problems.push(request.url());
    });
    page.setDefaultTimeout(15000);
    return page;
  };
  return {
    server,
    browser,
    dir,
    create,
    problems,
    get: async (path = "/timeline?scene=fitness") =>
      (await fetch(server.url + path)).json(),
    post: (path, body) =>
      fetch(server.url + path, {
        method: "POST",
        headers: { "X-Studio": "1" },
        body: JSON.stringify(body),
      }),
  };
}
async function drag(page, selector, x, y, cancel = false) {
  const box = await page.locator(selector).boundingBox();
  assert.ok(box, selector + " should be visible");
  const sx = box.x + box.width / 2,
    sy = box.y + box.height / 2;
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  await page.mouse.move(sx + x, sy + y, { steps: 5 });
  if (cancel) await page.keyboard.press("Escape");
  await page.mouse.up();
}
test(
  "editable phone, keyframe inspection, collaboration and responsive controls",
  { timeout: 140000 },
  async (t) => {
    const { server, create, get, post, problems } = await setup(t);
    const main = await get("/timeline");
    const original = await get();
    assert.deepEqual(original, fitness());
    assert.equal((await post("/timeline", original)).status, 400);
    assert.equal((await post("/timeline?scene=fitness", main)).status, 400);
    assert.equal((await post("/timeline?scene=invalid", main)).status, 400);
    const page = await create(),
      other = await create();
    await page.goto(server.url + "/");
    await waitFrame(page, 55);
    assert.equal(await page.locator("#name").inputValue(), "Fitness App");
    await page.click("#rail .brand");
    await page.waitForURL(server.url + "/home");
    await page.click("#fitness-tab");
    await waitFrame(page, 55);
    await other.goto(server.url + route);
    await waitFrame(other, 55);
    assert.equal(await page.locator("#name").inputValue(), "Fitness App");
    assert.equal(await page.locator(".shot").count(), 4);
    assert.equal(
      await page.locator("#needle").getAttribute("data-time"),
      "1:25",
    );
    await other.keyboard.press("End");
    await waitFrame(other, 434);
    assert.equal(
      await other.locator(".row.active").getAttribute("data-id"),
      "device-4",
    );
    await other.keyboard.press("Home");
    await waitFrame(other, 0);
    assert.equal(
      await other.locator(".row.active").getAttribute("data-id"),
      "device-1",
    );
    await other.keyboard.press("]");
    await waitFrame(other, 55);
    const geometry = await page.evaluate(() =>
      [
        "#rail",
        "#stack",
        "#viewer",
        "#picture",
        "#timeline",
        ".right",
        "#tools",
      ].map((selector) => {
        const { x, y, width, height } = document
          .querySelector(selector)
          .getBoundingClientRect();
        return [x, y, width, height].map(Math.round);
      }),
    );
    const expected = [
      [0, 0, 40, 787],
      [40, 0, 193, 787],
      [233, 0, 1018, 597],
      [241, 16, 1002, 564],
      [233, 597, 1018, 190],
      [1251, 0, 219, 787],
      [530, 553, 424, 38],
    ];
    geometry.forEach((rect, i) =>
      rect.forEach((n, j) =>
        assert.ok(
          Math.abs(n - expected[i][j]) <= 2,
          "Layout mismatch " + JSON.stringify(geometry),
        ),
      ),
    );
    await page.click("#assets-tab");
    assert.ok(await page.locator("#assets").isVisible());
    await page.click("#file-tab");
    await page.click("#find-layer");
    await page.fill("#filter input", "CALORIES");
    assert.equal(await page.locator(".row[data-piece=metric]").count(), 1);
    await page.keyboard.press("Escape");
    await page.click('[data-folder="shot-2"]');
    assert.equal(await page.locator('.row[data-id="device-2"]').count(), 0);
    await page.click('[data-folder="shot-2"]');
    await page.click('[data-id="device-1"][data-piece="arc"] .select-layer');
    assert.ok(
      await page.locator("#inspector [data-field=progress]").isVisible(),
    );
    await page.click('[data-id="device-1"][data-piece=""] .select-layer');
    await page.click("#animate-tab");
    await page.click('[data-action="curve"]');
    assert.equal(await page.locator("#property").inputValue(), "tiltY");
    await page.locator("#plot").press("End");
    await waitFrame(page, 434);
    await page.locator("#plot").press("Home");
    await waitFrame(page, 0);
    await page.keyboard.press("]");
    await waitFrame(page, 55);
    await page.click('[data-action="curve"]');
    await page.click("#guide-toggle");
    assert.ok(await page.locator("#guides").isVisible());
    await page.click("#guide-toggle");
    await page.click("#view-options");
    await page.click("#closer");
    await page.click("#fit");
    await page.click("#pan-tool");
    await drag(page, "canvas", 25, 12);
    await page.click("#select-tool");
    await page.keyboard.press("0");
    await drag(page, "canvas", 25, 18, true);
    assert.deepEqual(await get(), original);
    await drag(page, "canvas", 24, 18);
    await saved(page, 1);
    await saved(other, 1);
    const first = await get();
    assert.equal(first.layers[2].keys[1].x, original.layers[2].keys[1].x + 31);
    assert.equal(first.layers[2].keys[1].y, original.layers[2].keys[1].y + 23);
    assert.equal((await post("/timeline?scene=fitness", original)).status, 400);
    assert.deepEqual(await get(), first);
    await page.click("#undo");
    await saved(page, 2);
    assert.deepEqual((await get()).layers, original.layers);
    await page.click("#redo");
    await saved(page, 3);
    assert.deepEqual((await get()).layers, first.layers);
    await page.click("#undo");
    await saved(page, 4);
    await drag(page, "#turn", 24, 20);
    await saved(page, 5);
    assert.notEqual((await get()).layers[2].keys[1].rotation, 0);
    await page.click("#undo");
    await saved(page, 6);
    await drag(page, '.resize[data-corner="0"]', 14, 17);
    await saved(page, 7);
    assert.ok((await get()).layers[2].keys[1].scale < 1);
    await page.click("#undo");
    await saved(page, 8);
    await page.fill("#animation [data-field=tiltY]", "19");
    await page.locator("#animation [data-field=tiltY]").press("Tab");
    await saved(page, 9);
    assert.equal((await get()).layers[2].keys[1].tiltY, 19);
    await page.click('[data-action="fadeIn"]');
    await saved(page, 10);
    assert.equal((await get()).layers[2].fadeIn, 15);
    await page.click('[data-action="fadeIn"]');
    await saved(page, 11);
    await page.click('[data-id="device-1"][data-piece="arc"] .visibility');
    await saved(page, 12);
    assert.deepEqual((await get()).layers[2].hiddenParts, ["arc"]);
    await page.click("#undo");
    await saved(page, 13);
    await page.click('#tracks [data-shot="2"]');
    assert.equal(
      await page.locator(".row.active").getAttribute("data-id"),
      "device-2",
    );
    await page.click("#switch-tracks");
    assert.ok(await page.locator(".track.selected .diamond").count());
    await page.locator("#zoom").press("ArrowRight");
    assert.ok(
      await page
        .locator("#tracks")
        .evaluate((el) => el.scrollWidth > el.clientWidth),
    );
    await page.click("#key");
    await saved(page, 14);
    await page.click("#tools [data-add=text]");
    await saved(page, 15);
    assert.equal((await get()).layers[0].kind, "text");
    await page.click("#undo");
    await saved(page, 16);
    await page.click("#switch-tracks");
    await page.click("#play");
    await page.waitForFunction(
      () => document.querySelector("#play").dataset.icon === "pause",
    );
    assert.ok(await page.locator("#selection").isHidden());
    await page.click("#play");
    await page.click("#project-menu");
    await page.click("#mcp");
    assert.ok((await page.locator("dialog").innerText()).includes('"fitness"'));
    await page.keyboard.press("Escape");
    for (const [width, height] of [
      [1920, 1080],
      [1366, 768],
      [1024, 768],
      [768, 980],
      [640, 900],
      [390, 844],
      [320, 640],
    ]) {
      await page.setViewportSize({ width, height });
      await page.evaluate(
        () =>
          new Promise((r) =>
            requestAnimationFrame(() => requestAnimationFrame(r)),
          ),
      );
      const extra = await page.evaluate(() =>
        ["body", "main", "#stage", "#timeline .bar", "#tools", "#rail"].map(
          (sel) => {
            const node = document.querySelector(sel);
            return [sel, node.scrollWidth - node.clientWidth];
          },
        ),
      );
      for (const [selector, n] of extra)
        assert.ok(n <= 1, selector + " overflow at " + width + "px: " + n);
      if (width <= 760) {
        await page.click('#side-switch [aria-controls="inspector"]');
        assert.ok(await page.locator("#export").isVisible());
        await page.click('#side-switch [aria-controls="stack"]');
        assert.ok(await page.locator("#layers").isVisible());
      }
    }
    assert.deepEqual(await get("/timeline"), main);
    assert.deepEqual(problems, []);
  },
);
test(
  "renderer matches the exported Fitness App at the reference angle and both sides of each cut",
  { timeout: 180000 },
  async (t) => {
    const { server, dir, create, problems, get } = await setup(t);
    const page = await create();
    await page.goto(server.url + route);
    await waitFrame(page, 55);
    const base = await get("/timeline");
    await page.click("#guide-toggle");
    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 135000 }),
      page.click("#export"),
    ]);
    const file = join(dir, "fitness.mp4");
    await download.saveAs(file);
    const meta = JSON.parse(
      execFileSync("ffprobe", [
        "-v",
        "error",
        "-show_streams",
        "-of",
        "json",
        file,
      ]),
    );
    assert.equal(meta.streams.length, 1);
    const [v] = meta.streams;
    assert.equal(v.width, 1280);
    assert.equal(v.height, 720);
    assert.equal(v.avg_frame_rate, "30/1");
    assert.equal(v.codec_name, "h264");
    assert.equal(Number(v.nb_frames), 435);
    const area = await page.locator(".ruler .lane").boundingBox(),
      metrics = [];
    for (const frame of [
      0, 55, 57, 114, 115, 174, 217, 233, 234, 281, 327, 328, 381, 434,
    ]) {
      await page.mouse.click(
        area.x + (area.width * (frame + 0.05)) / 435,
        area.y + 10,
      );
      await waitFrame(page, frame);
      const png = await page
        .locator("canvas")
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
        { maxBuffer: 4 << 20 },
      );
      const mean = difference(rgba, rgb, 1280);
      const band = difference(rgba, rgb, 1280, 48, 230);
      metrics.push({ frame, mean: +mean.toFixed(2), band: +band.toFixed(2) });
      assert.ok(mean < 4 && band < 7, JSON.stringify(metrics));
    }
    t.diagnostic(
      "Absolute channel error per frame out of 255 " + JSON.stringify(metrics),
    );
    assert.deepEqual(await get("/timeline"), base);
    assert.deepEqual(await get(), fitness());
    assert.deepEqual(problems, []);
  },
);
test(
  "tangent review uses the same frame and cancelling never writes a revision",
  { timeout: 60000 },
  async (t) => {
    const { server, create, problems, get } = await setup(t);
    const page = await create();
    await page.goto(server.url + route);
    await waitFrame(page, 55);
    const before = await get();
    await page.click('[data-action="curve"]');
    await page.click("#edit-bezier");
    const frame = await page.locator("#curve-time").inputValue();
    const image = () =>
      page.locator("dialog canvas").evaluate((canvas) => canvas.toDataURL());
    await page.click("#saved-curve");
    const savedFrame = await image();
    await drag(page, ".tangent:first-of-type", 39, 68);
    assert.notEqual((await image()) === savedFrame, true);
    await page.click("#saved-curve");
    assert.ok((await image()) === savedFrame);
    assert.equal(await page.locator("#curve-time").inputValue(), frame);
    await page.keyboard.press("Escape");
    assert.deepEqual(await get(), before);
    await page.click("#edit-bezier");
    await drag(page, ".tangent:first-of-type", 39, 68);
    await page.locator(".tangent").last().press("Shift+ArrowLeft");
    await page.click("#apply-curve");
    await saved(page, 1);
    const edited = await get();
    const curve = edited.layers[2].keys[1].curves.tiltY;
    assert.ok(curve[0] > 0.25 && curve[1] < 0.9);
    assert.equal(curve[2], 0.2);
    assert.equal(
      await page.locator("#ease-name").textContent(),
      "Custom Bézier",
    );
    await page.click("#edit-bezier");
    await page.click("#base-ease");
    await page.click("#apply-curve");
    await saved(page, 2);
    assert.deepEqual((await get()).layers, before.layers);
    await page.click("#undo");
    await saved(page, 3);
    assert.deepEqual((await get()).layers, edited.layers);
    assert.deepEqual(problems, []);
  },
);
test(
  "moving a diamond respects its neighbours, undo, keyboard steps and pointer cancellation",
  { timeout: 45000 },
  async (t) => {
    const { server, create, problems, get } = await setup(t);
    const page = await create();
    await page.goto(server.url + route);
    await waitFrame(page, 55);
    const original = await get();
    await page.click("#switch-tracks");
    const key = '.track[data-id="device-1"] [data-frame="55"]';
    await drag(page, key, 28, 2, true);
    assert.deepEqual(await get(), original);
    await drag(page, key, 32, 1);
    await saved(page, 1);
    const moved = (await get()).layers[2].keys;
    assert.ok(moved[1].frame > 55 && moved[1].frame < 114);
    assert.deepEqual(moved[1], {
      ...original.layers[2].keys[1],
      frame: moved[1].frame,
    });
    await page.keyboard.press("Alt+ArrowLeft");
    await saved(page, 2);
    assert.equal((await get()).layers[2].keys[1].frame, moved[1].frame - 1);
    await page.click("#undo");
    await saved(page, 3);
    await page.click("#undo");
    await saved(page, 4);
    assert.deepEqual((await get()).layers, original.layers);
    await drag(page, key, 300, 0);
    await saved(page, 5);
    assert.equal((await get()).layers[2].keys[1].frame, 113);
    assert.deepEqual(problems, []);
  },
);

test(
  "in a private workspace reviewers can scrub both compositions without modifying either",
  { timeout: 45000 },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "vc-layer-roles-"));
    const secret = crypto.randomUUID();
    const server = await studio(dir, {
      VC_SELF_HOST: "1",
      VC_OWNER_PASSWORD: crypto.randomUUID(),
      VC_REVIEWER_PASSWORD: secret,
    });
    t.after(async () => {
      await server.stop();
      rmSync(dir, { recursive: true, force: true });
    });
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const page = await browser.newPage({
      viewport,
      httpCredentials: { username: "reviewer", password: secret },
    });
    await page.goto(server.url + route);
    await waitFrame(page, 55);
    for (const name of [
      "#add",
      "#import",
      "#export",
      "#palette",
      "#animation [data-field=tiltX]",
      "#key",
    ]) {
      assert.ok(
        await page.locator(name).isDisabled(),
        name + " must not edit in review",
      );
    }
    await page.click('[data-action="curve"]');
    assert.ok(await page.locator("#edit-bezier").isHidden());
    await page.click("#switch-tracks");
    await page.click("#previous-key");
    await waitFrame(page, 0);
    await page.click("#project-menu");
    await page.click('dialog a[href="/motion"]');
    await waitFrame(page, 44);
    assert.ok(await page.locator("#export").isDisabled());
    const forbidden = await page.evaluate(async () => {
      const r = await fetch("/timeline?scene=fitness", {
        method: "POST",
        headers: { "X-Studio": "1" },
        body: JSON.stringify({}),
      });
      return r.status;
    });
    assert.equal(forbidden, 403);
  },
);

test(
  "review an external edit after reload, reject a stale restore and recover without losing either revision",
  { timeout: 60000 },
  async (t) => {
    const { server, create, get, post, problems } = await setup(t);
    const api = "/timeline?scene=fitness";
    const page = await create();
    await page.goto(server.url + "/");
    await waitFrame(page, 55);
    const base = await get();
    const main = await get("/timeline");
    const remote = structuredClone(base);
    remote.layers[2].keys[1].tiltY = -26;
    remote.layers[2].color = "#a926ff";
    remote.layers.find((l) => l.id === "device-3").color = "#33ffee";
    const first = await (await post(api, remote)).json();
    assert.equal(first.revision, 1);
    assert.deepEqual(await get(api + "&revision=0"), base);
    for (const invalid of ["-1", "1.5", "", "2"]) {
      assert.equal(
        (await fetch(server.url + api + "&revision=" + invalid)).status,
        400,
      );
    }
    await saved(page, 1);
    await page.click("#notice button");
    await page.waitForSelector('#review canvas[data-frame="57"]');
    assert.equal(
      await page.locator("#review-summary").innerText(),
      "209 of 435 frames changed",
    );
    assert.deepEqual(
      await page.locator("#review-interval option").allTextContents(),
      ["Frames 0–114", "Frames 234–327"],
    );
    const same = () =>
      page
        .locator("#review canvas")
        .evaluateAll(([a, b]) => a.toDataURL() === b.toDataURL());
    assert.equal(await same(), false);
    await page.locator("#review-time").fill("200");
    assert.equal(await same(), true);
    await page.locator("#review-interval").selectOption({ index: 1 });
    assert.equal(await page.locator("#review-time").inputValue(), "280");
    await page.getByRole("button", { name: "End", exact: true }).click();
    assert.equal(await page.locator("#review-time").inputValue(), "327");
    await page.click("#review-restore");
    assert.deepEqual(await get(), first);
    await page.keyboard.press("Escape");
    await page.reload();
    await saved(page, 1);
    await page.click("#project-menu");
    await page.click("#review-revisions");
    await page.click("#review-restore");
    const second = await (
      await post(api, { ...first, name: "Newer edit" })
    ).json();
    await page.click("#review-restore");
    await saved(page, 2);
    assert.deepEqual(await get(), second);
    await page.keyboard.press("r");
    await page.waitForSelector("#review:not(.loading)");
    assert.equal(
      await page.locator("#review-summary").innerText(),
      "Same render settings",
    );
    await page.click("#review-older");
    await page.waitForSelector('#review canvas[data-frame="57"]');
    await page.setViewportSize({ width: 320, height: 640 });
    assert.equal(
      await page
        .locator("dialog")
        .evaluate((n) => n.scrollWidth > n.clientWidth),
      false,
    );
    await page.click("#review-restore");
    await page.click("#review-restore");
    await saved(page, 3);
    assert.deepEqual(await get(), { ...base, revision: 3 });
    assert.deepEqual(await get(api + "&revision=2"), second);
    await page.click("#undo");
    await saved(page, 4);
    assert.deepEqual(await get(), { ...second, revision: 4 });
    assert.deepEqual(await get("/timeline"), main);
    assert.deepEqual(problems, [server.url + "/undo?scene=fitness"]);
  },
);
