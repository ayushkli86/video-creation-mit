import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { studio } from "./test-server.js";
import { compareWithFile } from "./compare-video.js";
import { launchBrowser } from "./browser.js";

const viewport = { width: 1440, height: 900 };
const ready = (page) =>
  page.waitForFunction(() => {
    const v = document.getElementById("source");
    return (
      v.readyState >= 2 &&
      !v.seeking &&
      !document.getElementById("media-state").offsetWidth
    );
  });

test(
  "studio workspace moves from a visual direction to review, notes, a new storyboard, transfer and an MP4",
  { timeout: 180000 },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "vc-tools-"));
    const server = await studio(dir);
    const browser = await launchBrowser();
    const page = await browser.newPage({ viewport });
    t.after(async () => {
      await browser.close();
      await server.stop();
      rmSync(dir, { recursive: true, force: true });
    });
    const errors = [];
    page.setDefaultTimeout(12000);
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("response", (response) => {
      if (response.status() >= 400)
        errors.push([response.status(), response.url()]);
    });
    page.on("request", (request) => {
      if (
        !request.url().startsWith(server.url + "/") &&
        !request.url().startsWith("data:")
      )
        errors.push(request.url());
    });
    const read = async () =>
      await (
        await fetch(
          server.url + "/api/episodes/" + page.url().split("#").at(-1),
        )
      ).json();
    const tool = async (key) => {
      await page.locator("#workspace-nav [data-name=" + key + "]").click();
      await page
        .locator("[data-panel=" + key + "] > :not(progress)")
        .first()
        .waitFor();
      assert.equal(
        await page.locator(".tool-body .ws-error").count(),
        0,
        key + " reports a failure",
      );
    };
    const button = (name, root = page) =>
      root.getByRole("button", { name, exact: true });
    const saved = async (revision) =>
      page.waitForFunction(
        (r) => document.getElementById("saved").textContent === "Saved · r" + r,
        revision,
      );
    const verifyLayout = async (name) => {
      const over = await page.evaluate(() => {
        const view = document.getElementById("workspace-scroll");
        return Math.max(
          document.documentElement.scrollWidth - innerWidth,
          view.scrollWidth - view.clientWidth,
        );
      });
      assert.ok(over < 3, name + " overflows by " + over + " px");
    };
    await page.goto(server.url + "/episodes?sample=loop");
    await ready(page);
    await page.evaluate(() => document.fonts.ready);
    const initial = await read();
    assert.equal(initial.revision, 1);
    const rail = page.locator("#instruments");
    const monitor = await page.locator("#monitor").boundingBox();
    const cutArea = await page.locator("#cut").boundingBox();
    assert.equal((await rail.boundingBox()).x, 0);
    assert.ok(Math.abs(monitor.x - cutArea.x) < 1);
    assert.ok(Math.abs(monitor.width - cutArea.width) < 1);
    await page.click("#instruments [data-tool=motion]");
    assert.equal(
      await rail.locator("[aria-current]").getAttribute("data-tool"),
      "motion",
    );
    const nav = page.locator("#workspace-nav button");
    const names = await nav.evaluateAll((nodes) =>
      nodes.map((node) => node.dataset.name),
    );
    assert.ok(names.length >= 18);
    await page.setViewportSize({ width: 320, height: 640 });
    await page.click("#commands");
    await page.locator("dialog[open] input").first().waitFor();
    await page.keyboard.press("Escape");
    await page.locator("dialog[open]").waitFor({ state: "hidden" });
    await page.setViewportSize(viewport);
    for (const key of names) {
      await tool(key);
      await verifyLayout(key);
      for (const [width, height] of [
        [1024, 768],
        [390, 844],
        [320, 640],
      ]) {
        await page.setViewportSize({ width, height });
        await verifyLayout(key + " at " + width);
      }
      await page.setViewportSize(viewport);
    }
    t.diagnostic(
      "All " +
        names.length +
        " tools opened locally at desktop, tablet and phone widths.",
    );
    await tool("ideas");
    const plan = page.locator("[data-panel=ideas]");
    await plan
      .getByLabel("New concept")
      .fill("Nuevas formas de cortar una escena");
    await button("Create", plan).click();
    await plan.getByLabel("Target audience").fill("Creadores independientes");
    await plan
      .getByLabel("Goal", { exact: true })
      .fill("Aprender a comparar dos cortes de vídeo");
    await plan
      .getByLabel("Proof you can show")
      .fill("Los dos montajes del mismo episodio");
    await button("Generate three angles", plan).click();
    await plan.locator(".plan-option").last().click();
    assert.equal(await plan.locator(".plan-option").count(), 3);
    await button("Select", plan).click();
    await button("Develop storyboard", plan).click();
    await plan.getByLabel("Recording script").waitFor();
    await button("Script to video", plan).click();
    await page.waitForSelector(".board-scene");
    assert.equal(await page.locator(".board-scene").count(), 4);
    await page.locator("#story-name").fill("A temporary draft");
    await page.click("#return-studio");
    await button("Keep editing").click();
    assert.equal(
      await page.locator("#story-name").inputValue(),
      "A temporary draft",
    );
    await page.click("#return-studio");
    await button("Discard edits").click();
    await page.click("#instruments [data-tool=motion]");
    await tool("costs");
    await button("Run all events").click();
    await page.getByText("download window closed", { exact: true }).waitFor();
    await tool("brand");
    await page.getByLabel("New profile name").fill("Test studio");
    await page.locator(".kit-sample").first().waitFor();
    await button("IBM Plex Mono").click();
    await page.locator(".kit-sample").first().click();
    const chosen = await page
      .getByLabel("Text hex", { exact: true })
      .inputValue();
    await button("Saved", page.locator(".kit-view")).click();
    await button("Brand", page.locator(".kit-view")).click();
    await button("Create profile").click();
    await button("This episode only").waitFor();
    assert.equal(
      await page.getByLabel("Text hex", { exact: true }).inputValue(),
      chosen,
    );
    assert.equal(
      await button("IBM Plex Mono").getAttribute("aria-pressed"),
      "true",
    );
    await page.getByLabel("Tone", { exact: true }).fill("Direct");
    await page.click("#return-studio");
    await button("Keep editing").click();
    await Promise.all([
      page.waitForResponse(
        (r) =>
          r.url().endsWith("/workspace/brand") &&
          r.request().postDataJSON().action === "save",
      ),
      button("This episode only").click(),
    ]);
    await button("Compare", page.locator(".kit-action")).click();
    await button("Use this variant").waitFor();
    assert.equal((await read()).revision, initial.revision);
    await button("Dismiss proposal").click();
    await page.locator("#dialog").waitFor({ state: "hidden" });
    await page.click("#instruments [data-tool=motion]");
    await tool("calendar");
    await button("Next week").click();
    await page.locator(".ws-day button").first().click();
    await page
      .locator("[data-panel=calendar] input[type=text]")
      .last()
      .fill("Check this draft");
    await Promise.all([
      page.waitForResponse(
        (r) =>
          r.url().endsWith("/workspace/calendar") &&
          r.request().postDataJSON().action === "create",
      ),
      button("Save").click(),
    ]);
    await page.locator("#return-studio").click();
    await page.fill("#instruction", "Anima el título");
    await page.click("#direct");
    await button("Use this variant").click();
    await saved(2);
    await page.click("#instruments [data-tool=motion]");
    const panel = page.locator(".motion-lab");
    await button("Bézier", panel).click();
    const curve = page.locator(".motion-lab-curve");
    const rect = await curve.boundingBox();
    const grab = (x, y) =>
      page.mouse.move(
        rect.x + (rect.width * (31 + x * 346)) / 400,
        rect.y + (rect.height * (369 - y * 346)) / 400,
        { steps: 5 },
      );
    await grab(0.17, 0.82);
    await page.mouse.down();
    await grab(0.12, 0.6);
    await page.mouse.up();
    await button("Apply", panel).click();
    await saved(3);
    const motion = await read();
    assert.ok(motion.outputs.instagram.keys[0].path);
    assert.ok(Math.abs(motion.outputs.instagram.keys[0].curve[1] - 0.6) < 0.01);
    await page.click("#return-studio");
    await page.click("#own-cut");
    await saved(4);
    assert.deepEqual((await read()).outputs.instagram.range, {
      start: 0,
      end: 240,
    });
    await page.fill("#instruction", "Prueba el inicio B");
    await page.click("#direct");
    await page.locator(".variant-review").waitFor();
    assert.match(
      await page.locator(".variant-review").innerText(),
      /240 → 180 frames/,
    );
    await button("Use this variant").click();
    await saved(5);
    const cut = await read();
    assert.deepEqual(cut.outputs.instagram.range, { start: 60, end: 240 });
    assert.deepEqual(cut.outputs.x, initial.outputs.x);
    await page.click("#annotate");
    await page.locator("#viewer").click();
    const preview = page.locator(".note-picture canvas");
    await preview.waitFor();
    const area = await preview.boundingBox();
    await preview.click({
      position: { x: area.width * 0.25, y: area.height * 0.75 },
    });
    const form = page.locator(".notes-form");
    assert.equal(Number(await form.getByLabel("Pin x").inputValue()), 0.25);
    assert.equal(Number(await form.getByLabel("Pin y").inputValue()), 0.75);
    const noteStart = Number(await form.getByLabel("Start frame").inputValue());
    const scrub = page.getByLabel("Note start on source timeline");
    await scrub.press("ArrowRight");
    assert.equal(
      Number(await form.getByLabel("End frame").inputValue()),
      noteStart + 2,
    );
    await scrub.press("ArrowLeft");
    const noteEnd = form.getByLabel("End frame");
    await noteEnd.fill(String(noteStart + 12));
    await scrub.press("End");
    assert.equal(Number(await noteEnd.inputValue()), initial.source.frames);
    assert.equal(
      Number(await form.getByLabel("Start frame").inputValue()),
      initial.source.frames - 12,
    );
    await scrub.press("Home");
    assert.equal(Number(await noteEnd.inputValue()), 12);
    await form.getByLabel("Start frame").fill(String(noteStart));
    await noteEnd.fill(String(noteStart + 1));
    await form.getByLabel("Destination").selectOption("x");
    await page.waitForFunction(
      () => document.querySelector(".note-picture canvas").width === 1920,
    );
    await form.getByLabel("Destination").selectOption("instagram");
    await page.waitForFunction(
      () => document.querySelector(".note-picture canvas").width === 1080,
    );
    await page.locator(".notes-form textarea").fill("Keep this caption.");
    await page.click("#instruments #media");
    await button("Keep editing").click();
    assert.equal(
      await form.locator("textarea").inputValue(),
      "Keep this caption.",
    );
    assert.equal((await read()).revision, 5);
    await button("Pin note").click();
    await button("Resolve").waitFor();
    await page.click("#return-studio");
    await page.locator("#pins button").first().waitFor();
    await page.click("[data-tool=intervals]:visible");
    const locks = page
      .locator(".range-editor")
      .filter({ hasText: "Protected intervals" });
    const ruler = page.locator(".range-strip .ep-timeline-ruler");
    await ruler.waitFor();
    const inPoint = Number(await ruler.getAttribute("aria-valuenow"));
    await button("Set in", locks).click();
    await ruler.press("ArrowRight");
    await button("Set out", locks).click();
    assert.equal(
      Number(await locks.getByLabel("First frame").inputValue()),
      inPoint,
    );
    assert.equal(
      Number(await locks.getByLabel("Out · exclusive").inputValue()),
      inPoint + 2,
    );
    assert.equal(
      (await read()).revision,
      5,
      "Reviewing boundaries must not save a cut",
    );
    await button("Protect").click();
    await page.locator(".range-strip .ep-timeline-locked").waitFor();
    await saved(6);
    assert.equal((await read()).protections.instagram.length, 1);
    await tool("portable");
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByText("Download editable project", { exact: true }).click(),
    ]);
    const path = join(dir, "transfer.zip");
    await download.saveAs(path);
    const archive = readFileSync(path);
    assert.equal(archive.toString("ascii", 0, 2), "PK");
    const before = page.url();
    await page
      .locator("[data-panel=portable] input[type=file]")
      .first()
      .setInputFiles(path);
    await page.waitForURL((url) => url.href !== before);
    await ready(page);
    assert.deepEqual(
      (await read()).protections.instagram,
      (await (await fetch(server.url + "/api/episodes/" + initial.id)).json())
        .protections.instagram,
    );
    await page.click("#choose-focus");
    const crop = page.locator(".focus-source canvas");
    await crop.click({ position: { x: 105, y: 170 } });
    await crop.press("ArrowRight");
    await page.getByLabel("Apply to TikTok").check();
    assert.equal(
      await page.getByLabel("Apply to Instagram Reels").isDisabled(),
      true,
    );
    await page.getByLabel("Apply to YouTube Shorts").check();
    const transferred = await read();
    await button("Apply to 2 versions").click();
    await saved(transferred.revision + 1);
    const cropped = await read();
    assert.equal(cropped.outputs.tiktok.focusX, cropped.outputs.youtube.focusX);
    assert.notEqual(
      cropped.outputs.tiktok.focusX,
      transferred.outputs.tiktok.focusX,
    );
    assert.deepEqual(cropped.outputs.instagram, transferred.outputs.instagram);
    assert.deepEqual(cropped.outputs.x, transferred.outputs.x);
    await page.click("#undo");
    await saved(transferred.revision + 2);
    assert.deepEqual((await read()).outputs, transferred.outputs);
    await page.click("#script-tool");
    await page.fill("#story-name", "Three seconds");
    await page
      .getByLabel("Script, one scene per line")
      .fill("Una curva en movimiento.\nDale otra vuelta.");
    await button("Break into scenes").click();
    await page
      .getByRole("combobox", { name: "Background", exact: true })
      .selectOption("loop");
    await page.getByLabel("Length in frames").fill("45");
    await page.locator(".board-scene").last().click();
    await page.getByLabel("Start frame in clip").fill("210");
    await page.getByLabel("Length in frames").fill("45");
    await page.getByLabel("Include clip audio").uncheck();
    await button("Create episode").click();
    await page.waitForFunction(
      () => document.getElementById("episode-name").value === "Three seconds",
    );
    await ready(page);
    await saved(1);
    const short = await read();
    assert.equal(short.source.frames, 90);
    assert.equal(short.source.hasAudio, true);
    assert.equal(short.cues[1].start, 45);
    await page.click("#export");
    await button("Export 1 video").click();
    const mp4 = page.getByText("MP4", { exact: true });
    await mp4.waitFor({ timeout: 50000 });
    const href = await mp4.getAttribute("href");
    const res = await fetch(server.url + href);
    assert.equal(res.status, 200);
    await page.click("#dismiss");
    await compareWithFile(
      page,
      Buffer.from(await res.arrayBuffer()),
      [0, 7, 22, 44, 45, 54, 89],
      dir,
      "instagram",
      t,
      90,
    );
    assert.deepEqual(errors, []);
  },
);
