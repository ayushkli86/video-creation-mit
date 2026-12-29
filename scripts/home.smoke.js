import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { studio } from "./test-server.js";
import { launchBrowser } from "./browser.js";
import { plusDays } from "../studio/workspace/drafts.js";

const viewport = { width: 1440, height: 900 };
const ready = (page) =>
  page.waitForFunction(() => {
    const v = document.getElementById("source");
    return (
      v?.readyState >= 2 &&
      !v.seeking &&
      !document.getElementById("media-state").offsetWidth
    );
  });

async function widths(page, names) {
  for (const [width, height] of [
    [1440, 900],
    [1280, 720],
    [1024, 768],
    [960, 768],
    [768, 980],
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
    const overflow = await page.evaluate(
      (keys) =>
        keys.map((selector) => {
          const node = document.querySelector(selector);
          return [selector, node.scrollWidth - node.clientWidth];
        }),
      names,
    );
    for (const [name, extra] of overflow)
      assert.ok(
        extra <= 1,
        name + " overflows by " + extra + "px at " + width + "px",
      );
  }
  await page.setViewportSize(viewport);
}

test(
  "Home, hands-on motion, four private drafts, a multi-shot script and the original composition",
  { timeout: 150000 },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "vc-home-"));
    const server = await studio(dir);
    t.after(async () => {
      await server.stop();
      rmSync(dir, { recursive: true, force: true });
    });
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport, reducedMotion: "reduce" });
    const errors = [];
    page.setDefaultTimeout(15000);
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
    const get = async (path) => (await fetch(server.url + path)).json();
    const read = () =>
      get("/api/episodes/" + new URL(page.url()).hash.slice(1));
    const button = (name, root = page) =>
      root.getByRole("button", { name, exact: true });
    const saved = (revision) =>
      page.waitForFunction(
        (r) => document.getElementById("saved").textContent === "Saved · r" + r,
        revision,
      );
    const home = async () => {
      await page.goto(server.url + "/home");
      await page.locator("#contents .tile").first().waitFor();
      await page.evaluate(() => document.fonts.ready);
    };
    const editor = async () => {
      await page.waitForURL(
        (url) => url.pathname === "/episodes" && Boolean(url.hash),
      );
      await ready(page);
    };
    const untouched = await get("/timeline");
    await home();
    assert.equal(await page.locator("#film").getAttribute("src"), null);
    await widths(page, [
      "#canvas",
      "#main",
      "#brief",
      "#contents",
      "#quick",
      "#feature-actions",
      "#tabs",
    ]);
    const promo = page.locator("#film");
    const monitor = await promo.boundingBox();
    const composer = await page.locator("#brief").boundingBox();
    assert.ok(
      composer.x + composer.width <= monitor.x,
      "Keep footage clear of the prompt",
    );
    await page.click("#feature-next");
    assert.equal(
      await page.locator("#feature-open").innerText(),
      "Edit Signal Bloom",
    );
    assert.equal(await promo.getAttribute("src"), null);
    await page.click("#feature-seek");
    await page.waitForFunction(() => {
      const sample = document.getElementById("film");
      return (
        sample.readyState >= 2 &&
        !sample.seeking &&
        sample.currentTime > 3 &&
        sample.currentTime < 5
      );
    });
    assert.equal(await promo.evaluate((v) => v.paused), true);
    const request = page.locator("#request");
    const compactHeight = (await request.boundingBox()).height;
    await request.fill("A new shot for every line.\n".repeat(36));
    const scriptHeight = (await request.boundingBox()).height;
    assert.ok(scriptHeight > compactHeight && scriptHeight <= 215);
    await page.fill("#request", "Keep this direction");
    await page.click('#desk-tools [data-shortcut="projects"]');
    assert.equal(await page.locator("#library-tab").textContent(), "Projects");
    assert.ok(await page.locator(".project-page h1").isVisible());
    assert.ok(await page.locator("#contents .tile").first().isVisible());
    assert.ok(await promo.isHidden());
    await page.click("#desk-tools .rail-home");
    assert.equal(await page.inputValue("#request"), "Keep this direction");
    await page.fill("#request", "");
    await page.click("#feature-prev");
    assert.equal(
      await page.locator("#feature-open").textContent(),
      "Edit Horizon",
    );
    assert.equal(await promo.getAttribute("src"), null);
    assert.deepEqual((await get("/api/episodes")).episodes, []);
    await page.click("#film-toggle");
    await page.waitForFunction(
      () => document.querySelector("#film").currentTime > 0,
    );
    await page.click("#film-toggle");
    await page.waitForFunction(() => document.querySelector("#film").paused);
    await page
      .locator("#contents .tile")
      .first()
      .dragTo(page.locator("#request"));
    await page.locator("#attachment").waitFor();
    assert.match(await page.locator("#attachment").innerText(), /Signal Bloom/);
    await button("Remove attachment").click();
    await page.click("#engine");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Enter");
    assert.equal(await page.locator("#engine-name").textContent(), "Codex");
    await page.fill("#request", "Dos ideas para el inicio");
    await page.click("#go");
    const prompt = await page.getByLabel("Editable MCP brief").inputValue();
    assert.match(prompt, /Dos ideas para el inicio/);
    assert.match(prompt, /create_episode_from_script/);
    assert.equal((await get("/api/episodes")).episodes.length, 0);
    await page.keyboard.press("Escape");
    await page.click("#format");
    await page.locator(".pick").filter({ hasText: "TikTok" }).click();
    await page.click("#feature-open");
    await editor();
    assert.equal((await read()).name, "Horizon");
    assert.equal(await page.locator("#channel-name").innerText(), "TikTok");
    await page.click("#channels [data-channel=instagram]");
    await page.reload();
    await ready(page);
    assert.equal(
      await page.locator("#channel-name").innerText(),
      "Instagram Reels",
    );
    const original = await read();
    assert.equal(original.revision, 1);
    const viewer = await page.locator("#viewer").boundingBox();
    const key = original.outputs.instagram.keys[0];
    await page.mouse.move(
      viewer.x + key.x * viewer.width,
      viewer.y + key.y * viewer.height,
    );
    await page.locator("#selection").waitFor();
    const r = await page.locator("#selection").boundingBox();
    const xy = (dx) =>
      page.mouse.move(r.x + r.width + dx, r.y + r.height / 2, { steps: 5 });
    await xy(0);
    await page.mouse.down();
    await xy(14);
    await page.keyboard.press("Escape");
    await page.mouse.up();
    assert.equal((await read()).revision, original.revision);
    await xy(0);
    await page.mouse.down();
    await xy(15);
    await page.mouse.up();
    await saved(2);
    assert.ok((await read()).outputs.instagram.keys[0].scale > key.scale);
    await page.click("#undo");
    await saved(3);
    assert.deepEqual((await read()).outputs, original.outputs);
    const playhead = page.getByRole("slider", {
      name: "Playhead",
      exact: true,
    });
    await page.click("#next-title-key");
    assert.equal(await playhead.getAttribute("aria-valuenow"), "62");
    await page.keyboard.press("[");
    assert.equal(await playhead.getAttribute("aria-valuenow"), "0");
    await page.locator(".ep-motion-key").nth(1).click();
    assert.equal(await playhead.getAttribute("aria-valuenow"), "62");
    await playhead.press("ArrowRight");
    assert.equal(await playhead.getAttribute("aria-valuenow"), "63");
    await page.click("#focus-mode");
    await page.locator("#feel-map").click({ position: { x: 187, y: 50 } });
    await page.locator("body.trying-style").waitFor();
    await page.click("#feel-compare");
    await page.locator(".variant-review").waitFor();
    assert.equal((await read()).revision, 3);
    const reviewFrame = page.getByLabel("Proposal source frame");
    await button("Wipe").click();
    const split = page.getByLabel("Reveal saved version");
    await split.press("ArrowLeft");
    assert.equal(await split.inputValue(), "49");
    assert.equal(await reviewFrame.inputValue(), "0");
    await button("Play comparison").click();
    await page.waitForFunction(
      () => document.querySelector(".compare-track input").valueAsNumber > 6,
    );
    await button("Pause comparison").click();
    const stopped = Number(await reviewFrame.inputValue());
    await page.keyboard.press("ArrowLeft");
    assert.equal(Number(await reviewFrame.inputValue()), stopped - 1);
    await button("Side by side").click();
    await button("f89").click();
    await button("Play comparison").click();
    await page.waitForFunction(
      () =>
        document.querySelector(".compare-track input").value === "89" &&
        document.querySelector(".compare-play").dataset.icon === "play",
    );
    assert.equal((await read()).revision, 3);
    await button("Use this variant").click();
    await saved(4);
    const animated = await read();
    assert.ok(animated.outputs.instagram.keys[0].path);
    for (const key of ["youtube", "tiktok", "x"])
      assert.deepEqual(animated.outputs[key], original.outputs[key]);
    await page.click("#undo");
    await saved(5);
    assert.deepEqual((await read()).outputs, original.outputs);
    await page.click("#focus-mode");
    t.diagnostic(
      "Cancelled and committed a resize, jumped to keys, reviewed a Bézier proposal and recovered the original keys.",
    );

    await page.click("#delivery-preview");
    const modal = page.locator("#dialog");
    await button("Select all", modal).click();
    for (const key of ["tiktok", "x"]) {
      await page.click(".post-watch[data-preview=" + key + "]");
      const width = await page
        .locator(".post-face canvas")
        .evaluate((node) => node.width);
      assert.equal(width, key === "x" ? 1920 : 1080);
      await button("Play post").click();
      await page.waitForFunction(
        () => document.querySelector(".post-controls input").valueAsNumber >= 6,
      );
      await button("Pause post").click();
    }
    await button("Plan drafts", modal).click();
    await modal.getByLabel("Draft time zone").selectOption("UTC");
    const now = new Date();
    const monday = plusDays(
      now.toISOString().slice(0, 10),
      7 - ((now.getUTCDay() + 6) % 7),
    );
    const fields = modal.locator(".draft-rows input[type=datetime-local]");
    for (let i = 0; i < 4; i++)
      await fields.nth(i).fill(plusDays(monday, i) + "T10:00");
    await button("Save drafts", modal).click();
    const entries = page.locator(".cal-week .cal-entry");
    await entries.nth(3).waitFor();
    assert.equal(await entries.count(), 4);
    const source = entries.filter({ has: page.locator(".instagram") });
    const dest = page
      .locator(".cal-day")
      .nth(2)
      .locator('[data-slot$="T14:00"] .cal-book');
    await source.dragTo(dest);
    assert.equal(
      await page.getByLabel("New date").inputValue(),
      plusDays(monday, 2),
    );
    assert.equal(await page.getByLabel("New time").inputValue(), "14:00");
    assert.equal(await button("Save move").isDisabled(), true);
    assert.match(await source.getAttribute("aria-label"), /10:00/);
    const confirmMove = page.locator(".cal-move input[type=checkbox]");
    await confirmMove.check();
    await page.getByLabel("New time").fill("14:01");
    assert.equal(await confirmMove.isChecked(), false);
    assert.equal(await button("Save move").isDisabled(), true);
    await page.getByLabel("New time").fill("14:00");
    await confirmMove.check();
    await button("Save move").click();
    await page.locator(".cal-move").waitFor({ state: "detached" });
    assert.match(await source.getAttribute("aria-label"), /14:00/);
    assert.equal(await entries.count(), 4);
    await page.click("#return-studio");
    assert.equal((await read()).revision, 5);
    t.diagnostic(
      "Verified the feed aspect ratios, four private calendar entries and confirmation before a drag changes the time.",
    );

    await home();
    await page.click("#projects");
    await page
      .locator(".project-page input[type=search]")
      .fill("No such episode");
    await button("Clear search").click();
    assert.ok(await page.locator(".project-page .tile").first().isVisible());
    await page.click("#desk-tools .rail-home");
    await page.fill("#request", "One signal\nA new day\nA second horizon");
    await page.click("#from-script");
    await widths(page, [
      "#dialog",
      ".rough",
      ".rough-fields",
      ".scene-screen",
      ".rough-footer",
    ]);
    const shots = page.locator(".shot-strip button");
    await shots.nth(1).click();
    await button("Daybreak", modal).click();
    await modal.getByLabel("Scene duration in seconds").fill("1.2");
    await shots.nth(2).click();
    await button("Horizon", modal).click();
    await modal.getByLabel("Preview destination").selectOption("x");
    await button("Back", modal).click();
    await page.click("#from-script");
    assert.equal(
      await modal.getByLabel("Preview destination").inputValue(),
      "x",
    );
    assert.equal(await shots.nth(2).getAttribute("aria-pressed"), "true");
    assert.match(await shots.nth(1).innerText(), /1.2s/);
    await shots.nth(0).click();
    await button("Play scene", modal).click();
    await modal
      .locator(".shot-strip button:nth-child(2)[aria-pressed=true]")
      .waitFor();
    await button("Pause scene", modal).click();
    assert.equal(
      await modal
        .locator(".scene-screen canvas")
        .evaluate((node) => node.width),
      960,
    );
    await button("Create video", modal).click();
    await editor();
    const board = await read();
    assert.equal(board.name, "One signal");
    assert.equal(board.source.frames, 180);
    assert.deepEqual(
      board.cues.map((c) => [c.start, c.end]),
      [
        [0, 72],
        [72, 108],
        [108, 180],
      ],
    );
    assert.equal(await page.locator("#channel-name").innerText(), "X");
    assert.equal(board.outputs.x.presentation, "cards");
    assert.equal(board.source.hasAudio, true);

    await home();
    const [chooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      page.click("#import-video"),
    ]);
    await chooser.setFiles(resolve("examples/loop.mp4"));
    await editor();
    assert.equal((await read()).source.name, "loop.mp4");
    assert.equal((await get("/api/episodes")).episodes.length, 3);
    await page.click("#demo");
    await page.locator(".sample-option").filter({ hasText: "Horizon" }).click();
    await page.waitForURL((url) => url.hash === "#" + original.id);
    assert.equal((await read()).revision, 5);
    assert.equal((await get("/api/episodes")).episodes.length, 3);
    await page.goto(server.url + "/motion");
    await page.locator("#needle").waitFor();
    await page.click("#previous-key");
    assert.equal(await page.locator("#frames").innerText(), "Frame 36");
    await page.keyboard.press("]");
    assert.equal(await page.locator("#frames").innerText(), "Frame 124");
    await page.selectOption("#property", "rotation");
    await page.click("#guide-toggle");
    assert.ok(await page.locator("#guides").isVisible());
    await page.locator("#plot").press("Home");
    assert.equal(await page.locator("#frames").innerText(), "Frame 0");
    assert.deepEqual(await get("/timeline"), untouched);
    assert.deepEqual(errors, []);
    t.diagnostic(
      "Created a three-scene, 180-frame draft, imported a local MP4, and scrubbed the untouched layer project without external requests.",
    );
  },
);
test(
  "opening Studio in two tabs on a fresh install shares the first sample",
  { timeout: 60000 },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "vc-first-"));
    const server = await studio(dir);
    t.after(async () => {
      await server.stop();
      rmSync(dir, { recursive: true, force: true });
    });
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const tabs = await Promise.all([browser.newPage(), browser.newPage()]);
    const errors = [];
    await Promise.all(
      tabs.map(async (page) => {
        page.on("response", (response) => {
          if (response.status() >= 400)
            errors.push([response.status(), response.url()]);
        });
        await page.goto(server.url + "/episodes");
        await page.waitForFunction(
          () =>
            document.querySelector("#source").readyState >= 2 &&
            !document.querySelector("#source").seeking,
        );
      }),
    );
    const { episodes } = await (
      await fetch(server.url + "/api/episodes")
    ).json();
    assert.equal(episodes.length, 1);
    for (const page of tabs)
      assert.equal(new URL(page.url()).hash, "#" + episodes[0].id);
    const page = tabs[0];
    const read = async () =>
      await (
        await fetch(server.url + "/api/episodes/" + episodes[0].id)
      ).json();
    const before = await read();
    const rect = await page.locator("#viewer").boundingBox();
    await page.mouse.click(
      rect.x + rect.width * 0.5,
      rect.y + rect.height * 0.165,
    );
    const type = page.locator("#type-tools textarea");
    await type.fill("Temporary edit");
    await page.setViewportSize({ width: 320, height: 640 });
    await page.waitForFunction(() => {
      const ui = document.querySelector("#type-tools");
      const r = ui.getBoundingClientRect();
      return (
        ui.scrollWidth <= ui.clientWidth && r.x >= 0 && r.right <= innerWidth
      );
    });
    await type.press("Escape");
    await page.locator("#type-tools").waitFor({ state: "detached" });
    assert.deepEqual(await read(), before);
    await page.setViewportSize(viewport);
    await page.keyboard.press("t");
    await type.fill("One signal");
    await page.locator("#type-tools select").selectOption("Mono");
    await page.getByRole("button", { name: "Compare as a proposal" }).click();
    await page.getByRole("button", { name: "Use this variant" }).waitFor();
    assert.deepEqual(await read(), before);
    await page.getByRole("button", { name: "Dismiss proposal" }).click();
    await page.locator("#dialog").waitFor({ state: "hidden" });
    await page.keyboard.press("t");
    await type.fill("A new signal");
    await type.press("Enter");
    await page.waitForFunction(
      () => document.querySelector("#saved").textContent === "Saved · r2",
    );
    const updated = await read();
    assert.equal(updated.outputs.instagram.title, "A new signal");
    assert.deepEqual(
      updated.outputs.instagram.keys,
      before.outputs.instagram.keys,
    );
    for (const id of ["x", "youtube", "tiktok"])
      assert.deepEqual(updated.outputs[id], before.outputs[id]);
    await page.click("#undo");
    await page.waitForFunction(
      () => document.querySelector("#saved").textContent === "Saved · r3",
    );
    assert.deepEqual((await read()).outputs, before.outputs);
    assert.deepEqual(errors, []);
    t.diagnostic(
      "Edited directly on the picture. Escape and a dismissed proposal kept r1. Enter and Undo each made a single revision.",
    );
  },
);
