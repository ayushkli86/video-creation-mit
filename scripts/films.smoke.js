// Exercise the real players and edit handles. The isolated server uses no
// credentials or existing projects. The media allowlist is checked at runtime.
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { studio } from "./test-server.js";
import { launchBrowser } from "./browser.js";
import { seek } from "./compare-video.js";
import { films } from "../studio/episodes/films.js";

const viewport = { width: 1440, height: 900 };
async function fits(page, selectors) {
  for (const [width, height] of [
    [1440, 900],
    [1100, 720],
    [960, 768],
    [781, 760],
    [768, 980],
    [390, 844],
    [320, 676],
  ]) {
    await page.setViewportSize({ width, height });
    const over = await page.evaluate(
      (keys) =>
        keys
          .map((selector) => {
            const node = document.querySelector(selector);
            return [selector, node.scrollWidth - node.clientWidth];
          })
          .filter((row) => row[1] > 1),
      selectors,
    );
    assert.deepEqual(
      over,
      [],
      "Overflow at " + width + "px " + JSON.stringify(over),
    );
  }
  await page.setViewportSize(viewport);
}

async function sample(locator) {
  const b64 = await locator.evaluate((node) => node.toDataURL().split(",")[1]);
  const image = await loadImage(Buffer.from(b64, "base64"));
  const c = createCanvas(180, 320),
    ctx = c.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, 0, 0, 180, 320);
  return Buffer.from(c.data());
}

test(
  "audition, direct, retime, undo and save film shots without changing the open cut",
  { timeout: 180000 },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "vc-film-ui-"));
    const server = await studio(dir);
    t.after(async () => {
      await server.stop();
      rmSync(dir, { recursive: true, force: true });
    });
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport, reducedMotion: "reduce" });
    page.setDefaultTimeout(18000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.stack || error.message));
    page.on("response", (r) => {
      if (r.status() >= 400) errors.push([r.status(), r.url()]);
    });
    page.on("request", (r) => {
      if (!r.url().startsWith(server.url + "/") && !r.url().startsWith("data:"))
        errors.push(r.url());
    });
    const get = async (path = "") =>
      (await fetch(server.url + "/api/episodes" + path)).json();
    const read = () => get("/" + new URL(page.url()).hash.slice(1));
    const home = async () => {
      await page.goto(server.url + "/home");
      await page.waitForSelector(".film-tile[data-film=modo]");
      await page.evaluate(() => document.fonts.ready);
    };
    const editor = async () => {
      await page.waitForURL(/episodes.*#/, { timeout: 60000 });
      await page.waitForFunction(() => {
        const video = document.getElementById("source");
        return (
          video?.readyState >= 2 &&
          !video.seeking &&
          document.getElementById("media-state")?.hidden
        );
      });
      await page.evaluate(() => document.fonts.ready);
    };
    const saved = (n) =>
      page.waitForFunction(
        (n) => document.getElementById("saved").textContent === "Saved · r" + n,
        n,
      );
    const button = (name, root = page) =>
      root.getByRole("button", { name, exact: true });
    const active = () =>
      page.waitForSelector(".board-monitor[aria-busy=false]");
    const dialog = page.locator("#dialog");
    await home();
    const originals = (await get()).episodes;
    const ids = Object.keys(films).filter((id) =>
      existsSync("examples/" + id + ".mp4"),
    );
    assert.deepEqual(
      await page
        .locator(".film-tile")
        .evaluateAll((nodes) => nodes.map((i) => i.dataset.film)),
      ids,
    );
    await page.locator(".film-tile[data-film=modo]").click();
    const monitor = page.locator(".film-stage canvas");
    await monitor.waitFor();
    await fits(page, [
      "#dialog",
      ".film-preview",
      ".film-copy",
      ".film-script-head",
      ".film-monitor",
      ".film-form",
      ".film-bar",
      ".film-actions",
    ]);
    for (const [width, height] of [
      [1470, 787],
      [1280, 720],
      [844, 390],
      [390, 844],
      [320, 640],
    ]) {
      await page.setViewportSize({ width, height });
      const reachable = await page
        .locator(".film-actions button")
        .evaluateAll((nodes) =>
          nodes.every((el) => {
            const r = el.getBoundingClientRect();
            return (
              r.top >= 0 &&
              r.bottom <= innerHeight &&
              el.contains(
                document.elementFromPoint(r.x + r.width / 2, r.bottom - 3),
              )
            );
          }),
        );
      assert.ok(
        reachable,
        "Film actions must fit at " + width + " × " + height,
      );
    }
    await page.setViewportSize(viewport);
    await page.getByLabel("Shot 1 text").fill("Gira a la derecha.");
    await page.getByLabel("Film name").fill("Prueba de dirección");
    await button("Go to shot 2").click();
    await page.waitForFunction(
      () => +document.querySelector(".film-bar input").value === 53,
    );
    await button("Script B", dialog).click();
    assert.equal(
      await page.getByLabel("Shot 1 text").inputValue(),
      "¿Cómo suena?",
    );
    assert.equal(await page.getByLabel("Film frame").inputValue(), "53");
    await page.getByLabel("Shot 1 text").fill("Un segundo inicio.");
    await button("Script A", dialog).click();
    assert.equal(
      await page.getByLabel("Shot 1 text").inputValue(),
      "Gira a la derecha.",
    );
    await button("Script B", dialog).click();
    assert.equal(
      await page.getByLabel("Shot 1 text").inputValue(),
      "Un segundo inicio.",
    );
    await button("Script A", dialog).click();
    const opening = page.getByLabel("Opening only");
    const second = page.getByLabel("Shot 2 text");
    await button("Go to shot 3").click();
    await opening.check();
    await button("Script B", dialog).click();
    await page.waitForFunction(
      () => +document.querySelector(".film-bar input").value === 26,
    );
    assert.equal(await second.inputValue(), "Marca el pulso.");
    assert.equal(await second.isEditable(), false);
    await opening.uncheck();
    assert.equal(await second.inputValue(), "Dieciséis pasos.");
    await second.fill("Marca un ritmo.");
    await opening.check();
    await button("Script A", dialog).click();
    assert.equal(await second.inputValue(), "Marca un ritmo.");
    assert.equal(
      await page.getByLabel("Shot 1 text").inputValue(),
      "Gira a la derecha.",
    );
    await opening.uncheck();
    assert.equal(await second.inputValue(), "Marca el pulso.");
    for (const id of ids) {
      await page.locator('.film-choice[data-film="' + id + '"]').click();
      await monitor.waitFor();
      assert.equal(
        await page.getByLabel("Text treatment").inputValue(),
        films[id].presentation,
      );
      assert.equal(await page.locator(".film-line").count(), 4);
      await button("Go to shot 3").click();
      await page.waitForFunction(
        (f) => document.querySelector(".film-bar input").valueAsNumber === f,
        films[id].cues[2].start,
      );
    }
    await page.locator(".film-choice[data-film=modo]").click();
    await monitor.waitFor();
    assert.equal(
      await page.getByLabel("Shot 1 text").inputValue(),
      "Gira a la derecha.",
    );
    assert.equal(
      await page.getByLabel("Film name").inputValue(),
      "Prueba de dirección",
    );
    await page.getByLabel("Film destination").selectOption("x");
    assert.equal(await monitor.evaluate((c) => c.width), 960);
    const safeToggle = button("Safe area guides", dialog);
    const guide = dialog.locator(".film-guide");
    const overlayBox = guide.locator("span");
    const noGuides = await sample(monitor);
    await safeToggle.click();
    assert.ok(await guide.isVisible());
    assert.deepEqual(await sample(monitor), noGuides);
    const compareGuide = async (aspect, inset) => {
      const { width, height } = await guide.boundingBox();
      assert.ok(Math.abs(width / height - aspect) < 0.001);
      assert.equal(
        await overlayBox.evaluate((node) => node.style.inset),
        inset,
      );
    };
    await compareGuide(16 / 9, "8%");
    await page.getByLabel("Film destination").selectOption("instagram");
    await compareGuide(9 / 16, "8% 13% 18% 7%");
    await safeToggle.click();
    assert.ok(await guide.isHidden());
    await button("Enable film sound").click();
    await page.waitForFunction(
      () => document.querySelector(".film-bar input").valueAsNumber > 3,
    );
    await button("Mute film").click();
    await button("Pause film").click();
    await button("Script B", dialog).click();
    await opening.check();
    await button("Script A", dialog).click();
    assert.deepEqual((await get()).episodes, originals);
    await button("Create draft", dialog).click();
    await editor();
    await saved(1);
    const draft = await read();
    assert.equal(draft.name, "Prueba de dirección");
    assert.equal(draft.cues[0].text, "Gira a la derecha.");
    assert.equal(draft.cues[1].text, "Marca un ritmo.");
    assert.equal(draft.source.frames, 240);
    await seek(page, 65);
    const viewer = page.locator("#viewer");
    const box = await viewer.boundingBox();
    await viewer.click({
      position: { x: box.width * 0.27, y: box.height * 0.16 },
    });
    const line = page.getByLabel("Scene text on canvas");
    await line.fill("Mi primer ritmo.");
    await page.getByText("Show original", { exact: true }).click();
    await page.getByText("Show edit", { exact: true }).click();
    await line.press("Escape");
    await page.waitForSelector("#type-tools", { state: "detached" });
    assert.deepEqual(await read(), draft);
    await page.keyboard.press("t");
    await line.fill("Mi primer ritmo.");
    await line.press("Enter");
    await saved(2);
    assert.equal((await read()).cues[1].text, "Mi primer ritmo.");
    await page.click("#undo");
    await saved(3);
    assert.deepEqual((await read()).cues, draft.cues);
    assert.equal(await page.inputValue("#crop-scope"), "shot");
    await page.locator("#focus-x").press("ArrowRight");
    await saved(4);
    const keep = await read();
    assert.deepEqual(
      keep.outputs.instagram.shotCrops.map((c) => [c.start, c.end]),
      [[53, 105]],
    );
    assert.equal(keep.outputs.youtube.shotCrops, undefined);
    await page.click("#choose-focus");
    assert.equal(
      await page.getByLabel("Apply framing to").inputValue(),
      "shot",
    );
    await page.keyboard.press("Escape");
    t.diagnostic(
      "Gallery, seek, audio, both shapes, editable overlay, cancel, undo and one-scene crop checked.",
    );

    await home();
    const lines = [
      "Elige un vinilo.",
      "Baja la aguja.",
      "Baila en la sala.",
      "Viernes por la noche.",
    ];
    await page.fill("#request", lines.join("\n"));
    await page.click("#from-script");
    await active();
    const direction = page.getByLabel("Film direction");
    assert.match(
      await direction.locator("option").first().innerText(),
      /Music/,
    );
    const strip = page.locator(".shot-strip");
    const base = await strip.innerText();
    await button("Auto cut").click();
    await active();
    assert.equal(await page.getByLabel("Soundtrack").inputValue(), "pulso");
    assert.equal(await page.getByLabel("Film style").inputValue(), "music");
    await button("Undo auto cut").click();
    await active();
    assert.equal(await strip.innerText(), base);
    await button("Auto cut").click();
    await active();
    await fits(page, [
      "#dialog",
      ".rough",
      ".rough-fields",
      ".shot-direct",
      ".take-grid",
      ".rough-preview",
      ".rough-footer",
    ]);
    await button("Back", dialog).click();
    await page.click("#from-script");
    await active();
    assert.equal(await page.getByLabel("Soundtrack").inputValue(), "pulso");
    await button("Back", dialog).click();
    await page.locator(".film-tile[data-film=modo]").click();
    await monitor.waitFor();
    await button("Edit shots").click();
    await active();
    await strip.locator("button").nth(1).click();
    await page.getByLabel("Film for this scene").selectOption("pulso");
    await page.locator(".take-option").first().click();
    await active();
    await page.getByLabel("Soundtrack").selectOption("pulso");
    await page.getByLabel("Film style").selectOption("music");
    const seconds = page.getByLabel("Scene duration in seconds");
    await seconds.fill("3");
    await seconds.press("Tab");
    await active();
    assert.equal(await page.locator(".take-speed").innerText(), "0.5×");
    await page.getByLabel("Soundtrack").selectOption("clips");
    await active();
    await button("Play scene", dialog).click();
    await page.waitForFunction(
      () => +document.querySelector(".board-transport input").value > 4,
    );
    await button("Pause scene", dialog).click();
    assert.ok(await page.locator(".board-monitor .scene-error").isHidden());
    await page.getByLabel("Soundtrack").selectOption("pulso");
    await active();
    await page.locator(".board-transport input").press("End");
    await active();
    const last = await sample(page.locator(".scene-screen canvas"));
    await button("Play scene", dialog).click();
    await page.waitForFunction(
      () =>
        +document.querySelector(".board-transport input").value > 6 &&
        +document.querySelector(".board-transport input").value < 80,
    );
    await button("Pause scene", dialog).click();
    await button("Back", dialog).click();
    await monitor.waitFor();
    await button("Edit shots").click();
    await active();
    assert.equal(await seconds.inputValue(), "3");
    assert.equal(
      await page.getByLabel("Film for this scene").inputValue(),
      "pulso",
    );
    await button("Create video", dialog).click();
    await editor();
    const cut = await read();
    assert.notEqual(cut.id, draft.id);
    assert.equal(cut.source.frames, 278);
    assert.equal(cut.outputs.instagram.presentation, "music");
    assert.equal(cut.outputs.instagram.shotCrops[1].focusX, films.pulso.focusX);
    assert.equal(cut.cues[1].end, 143);
    await seek(page, 142, 278);
    const stored = await sample(viewer);
    const difference =
      stored.reduce((sum, v, i) => sum + Math.abs(v - last[i]), 0) /
      stored.length;
    assert.ok(
      difference < 6,
      "Retimed scene changed on import (" + difference + ")",
    );
    assert.deepEqual(await get("/" + draft.id), keep);
    await page.click('[data-tab="captions"]');
    await page.click("#remix-shots");
    await page.waitForSelector(".board-scene[aria-pressed=true]");
    const select = (name) => page.getByRole("combobox", { name, exact: true });
    assert.equal(await select("Film shot").inputValue(), "0");
    assert.equal(await select("Background").inputValue(), "pulso");
    assert.equal(await page.getByLabel("Length in frames").inputValue(), "90");
    assert.equal(await select("Continuous score").inputValue(), "pulso");
    assert.equal(await page.locator(".board-thumb").count(), 4);
    await select("Film shot").selectOption("3");
    assert.equal(await page.getByLabel("Length in frames").inputValue(), "75");
    assert.equal(
      await page.getByLabel("Start frame in clip").inputValue(),
      "165",
    );
    await select("Background").selectOption(draft.id);
    await select("Continuous score").selectOption("eclipse");
    assert.equal(
      await page.getByLabel("Music level in decibels").inputValue(),
      "-18",
    );
    assert.ok(await button("Create episode").isDisabled());
    await page.getByLabel("I can use these recordings").check();
    assert.ok(await button("Create episode").isEnabled());
    await page.getByLabel("Music level in decibels").press("ArrowLeft");
    assert.equal(
      await page.locator(".board-volume output").innerText(),
      "-19 dB",
    );
    assert.deepEqual(await get("/" + draft.id), keep);
    assert.deepEqual(await get("/" + cut.id), cut);
    await page.goto(server.url + "/episodes#" + cut.id);
    await editor();
    await page.click('[data-tab="captions"]');
    await page.click("#add-voiceover");
    const recording = join(dir, "test-voice.wav");
    execFileSync("ffmpeg", [
      "-v",
      "error",
      "-nostdin",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=760:sample_rate=44100:duration=1.5",
      recording,
    ]);
    const consent = page.locator(".voice-consent input");
    const voiceFile = page.getByLabel("Voice recording");
    await voiceFile.setInputFiles(recording);
    const playMix = button("Play mix");
    await page.waitForSelector('button[aria-label="Play mix"]:enabled');
    assert.ok(await button("Create voiced copy").isDisabled());
    await fits(page, [
      "#dialog",
      ".voice-panel",
      ".voice-editor",
      ".voice-controls",
      ".voice-mix",
    ]);
    await playMix.click();
    await page.waitForFunction(
      () => Number(document.querySelector(".voice-plot input").value) > 8,
    );
    await button("Pause mix").click();
    await button("Use playhead").click();
    const start = page.getByLabel("Start voice at frame");
    assert.ok(Number(await start.inputValue()) >= 8);
    await consent.check();
    await start.fill(String(cut.source.frames - 20));
    assert.ok(await button("Create voiced copy").isDisabled());
    assert.match(
      await page.locator(".voice-status").textContent(),
      /runs past/,
    );
    await start.fill("12");
    await page.getByLabel("Source level in decibels").press("ArrowLeft");
    assert.equal(
      await page.locator(".voice-gain output").textContent(),
      "-16 dB",
    );
    await voiceFile.setInputFiles(recording);
    await page.waitForSelector('button[aria-label="Play mix"]:enabled');
    assert.ok(!(await consent.isChecked()));
    assert.deepEqual(await get("/" + cut.id), cut);
    await consent.check();
    const mixReady = page.waitForResponse(
      (r) => r.url().includes("/voiceover?"),
      { timeout: 60000 },
    );
    await button("Create voiced copy").click();
    const mixed = await (await mixReady).json();
    assert.ok(mixed.id && mixed.id !== cut.id);
    await page.waitForFunction((id) => location.hash === "#" + id, mixed.id);
    await editor();
    assert.deepEqual(mixed.cues, cut.cues);
    assert.deepEqual(mixed.outputs, cut.outputs);
    assert.ok(mixed.source.hasAudio);
    assert.equal(mixed.source.assembly, undefined);
    assert.deepEqual(await get("/" + cut.id), cut);
    assert.deepEqual(errors, []);
    t.diagnostic(
      "Auditioned a 44.1 kHz file, aligned it to a frame, checked consent and kept the original movie.",
    );
    t.diagnostic(
      "Reopened custom shots and compared the last retimed frame with the saved composition. Mean error " +
        difference.toFixed(2) +
        ".",
    );
  },
);
