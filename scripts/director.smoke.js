import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { studio } from "./test-server.js";
import { launchBrowser } from "./browser.js";
import { skillNames } from "../studio/episodes/director-skills.js";

const viewport = { width: 1470, height: 900 };
const candidate = {
  lines: ["Un toque", "Corta", "Vierte", "Bebe"],
  openingB: "¿Naranja?",
  shots: ["Close up", "Turn", "Macro", "Pack"],
};

async function workspace(t, env = {}) {
  const dir = mkdtempSync(join(tmpdir(), "vc-director-"));
  const server = await studio(dir, env);
  t.after(async () => {
    await server.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({
    viewport,
    locale: "es-ES",
    reducedMotion: "reduce",
    ...(env.VC_OWNER_PASSWORD && {
      httpCredentials: { username: "owner", password: env.VC_OWNER_PASSWORD },
    }),
  });
  const errors = [],
    calls = [];
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("response", (response) => {
    if (response.status() >= 400 && response.status() !== 401)
      errors.push([response.status(), response.url()]);
  });
  // This suite must never require a provider or the developer's Ollama process.
  await page.route(/^https?:/, (route) => {
    const req = route.request();
    if (!req.url().startsWith(server.url + "/")) {
      errors.push(req.url());
      return route.abort();
    }
    if (req.url().endsWith("/api/workspace/director")) {
      const { action, input } = req.postDataJSON();
      calls.push({ action, input });
      if (action === "confirm")
        return route.fulfill({ json: { copy: candidate, chargedMicros: 105 } });
      if (action === "localModels")
        return route.fulfill({
          json: {
            models: [
              { model: "studio:local", id: "studio:local@demo" },
              { model: "studio:small", id: "studio:small@demo" },
            ],
          },
        });
      if (action === "local")
        return route.fulfill({
          json:
            input.modelId === "studio:small@demo"
              ? {
                  model: "studio:small",
                  originalCopy: { ...candidate, openingB: "Orig:inal" },
                  copy: {
                    ...candidate,
                    lines: ["Fíjate en la lata", "Corta", "Vierte", "Sirve"],
                    openingB: "¿Qué suena?",
                  },
                }
              : { model: "studio:local", copy: candidate },
        });
    }
    return route.continue();
  });
  const button = (name, root = page) =>
    root.getByRole("button", { name, exact: true });
  const field = (name) => page.getByLabel(name, { exact: true });
  const select = (name, value) => field(name).selectOption(value);
  const skill = (id) => page.locator(".director [data-skill=" + id + "]");
  const open = async () => {
    await page.goto(server.url + "/home?director=1");
    await page.locator(".director .board-monitor[aria-busy=false]").waitFor();
  };
  const draft = async () => {
    await page.waitForURL(
      (url) => url.pathname === "/episodes" && Boolean(url.hash),
      { timeout: 45000 },
    );
    await page.locator("#saved").filter({ hasText: "r2" }).waitFor();
    return (
      await page.request.get(
        server.url + "/api/episodes/" + new URL(page.url()).hash.slice(1),
      )
    ).json();
  };
  return {
    page,
    button,
    field,
    select,
    skill,
    open,
    draft,
    server,
    errors,
    calls,
  };
}

test(
  "Direct a film, audition A/B, undo a model, switch cues on mobile and create a private revision",
  { timeout: 110000 },
  async (t) => {
    const {
      page,
      button,
      field,
      select,
      skill,
      open,
      draft,
      server,
      errors,
      calls,
    } = await workspace(t);
    const get = async (path) => (await fetch(server.url + path)).json();
    const original = await get("/timeline");
    await open();
    assert.equal(
      await page.locator(".director-skill").count(),
      skillNames.length,
    );
    assert.equal(await field("Script language").inputValue(), "es");
    assert.equal(await field("Music track").inputValue(), "match8");
    const ruler = field("Preview frame in draft");
    assert.equal(await ruler.getAttribute("max"), "239");
    const seek = (n) =>
      ruler.evaluate((el, t) => {
        el.value = t;
        el.dispatchEvent(new Event("input"));
      }, n);
    await button("Safe area guides").click();
    await page.locator(".director .film-guide").waitFor();
    await seek(213);
    await page.locator(".director-id").filter({ hasText: "Shot 04" }).waitFor();
    await seek(7);
    await button("Opening B").click();
    assert.equal(await ruler.inputValue(), "7");
    await button("Play from start").click();
    await page.locator(".director-id").filter({ hasText: "Shot 02" }).waitFor();
    await button("Pause scene").click();
    await skill("data").click();
    assert.equal(await field("Shot 4 text").inputValue(), "240 fotogramas.");
    await field("Shot 3 text").fill("Dato propio");
    await skill("type").click();
    await select("Duration", "15");
    assert.equal(await field("Music track").inputValue(), "type15");
    assert.equal(await ruler.getAttribute("max"), "449");
    await skill("food").click();
    assert.equal(await field("Music track").inputValue(), "citrica15");
    await skill("data").click();
    assert.equal(await field("Shot 3 text").inputValue(), "Dato propio");
    assert.equal(await field("Shot 4 text").inputValue(), "450 fotogramas.");
    await select("First destination", "x");
    await page
      .locator(".board-monitor[data-shape=wide][aria-busy=false]")
      .waitFor();
    await select("Duration", "8");
    await select("First destination", "instagram");
    await skill("food").click();
    await button("Opening B").click();
    await field("Shot 1 text").fill("Mira la fruta");
    await select("Script model", "codex");
    await field("Creative brief").fill("Naranja fría para verano");
    assert.match(
      await field("Client prompt").inputValue(),
      /Naranja fría para verano/,
    );
    await field("Model response").fill('{"approve":true}');
    await button("Review response").click();
    assert.match(
      await page.locator(".director-banner").innerText(),
      /four lines/,
    );
    await field("Model response").fill(JSON.stringify(candidate));
    await button("Review response").click();
    await button("Before").click();
    assert.ok(await button("Use this script").isDisabled());
    await button("Opening B").click();
    await button("Use this script").click();
    assert.equal(await field("Shot 1 text").inputValue(), candidate.openingB);
    await button("Undo").click();
    assert.equal(await field("Shot 1 text").inputValue(), "Mira la fruta");
    assert.equal(
      await button("Opening B").getAttribute("aria-pressed"),
      "true",
    );
    for (const [width, height] of [
      [1280, 720],
      [870, 792],
      [390, 844],
      [320, 640],
    ]) {
      await page.setViewportSize({ width, height });
      const overflow = await page.evaluate(() =>
        [
          document.documentElement,
          ...document.querySelectorAll(
            ".director, .director-inspector,.director-footer",
          ),
        ].map((node) => node.scrollWidth - node.clientWidth),
      );
      assert.ok(
        overflow.every((n) => n < 2),
        width + "px " + overflow,
      );
    }
    await button("Preview").click();
    await page.locator(".director canvas").waitFor();
    await button("Script").click();
    await page.setViewportSize(viewport);
    await select("Script model", "discover");
    await button("studio:local").click();
    await button("Generate locally").click();
    await button("Discard").click();
    assert.equal(
      calls.find((c) => c.action === "local").input.modelId,
      "studio:local@demo",
    );
    await button("Draft script").click();
    await select("Compare with", "studio:small@demo");
    await button("Compare locally").click();
    await button("studio:small").click();
    const raw = field("Show first draft before proofreading");
    await raw.check();
    assert.match(
      await page.locator(".director-proposal").innerText(),
      /Orig:inal/,
    );
    await raw.uncheck();
    await button("Opening B").click();
    assert.match(
      await page.locator(".director-proposal").innerText(),
      /¿Qué suena\?/,
    );
    await button("studio:local").click();
    assert.match(
      await page.locator(".director-proposal").innerText(),
      /¿Naranja\?/,
    );
    await button("Before").click();
    assert.match(
      await page.locator(".director-proposal").innerText(),
      /Mira la fruta/,
    );
    await button("studio:small").click();
    await button("Opening B").click();
    await field("Use the other model’s first line as B").check();
    assert.match(
      await page.locator(".director-proposal").innerText(),
      /01\s+Un toque/,
    );
    assert.match(
      await page.locator(".director-proposal").innerText(),
      /04\s+Sirve/,
    );
    await button("Use this script").click();
    assert.equal(await field("Script model").inputValue(), "studio:small@demo");
    assert.equal(await field("Shot 1 text").inputValue(), "Un toque");
    await button("Opening A").click();
    assert.equal(await field("Shot 1 text").inputValue(), "Fíjate en la lata");
    assert.equal(await field("Shot 4 text").inputValue(), "Sirve");
    const pair = calls.filter((c) => c.action === "local").slice(-2);
    assert.deepEqual(
      pair.map((c) => c.input.modelId),
      ["studio:local@demo", "studio:small@demo"],
    );
    assert.deepEqual(pair[0].input, {
      ...pair[1].input,
      modelId: "studio:local@demo",
    });
    await button("Undo").click();
    assert.equal(await field("Shot 1 text").inputValue(), "Mira la fruta");
    await button("Shot list & prompt").click();
    await field("Continuity brief").fill("Estudio de luz natural");
    await button("Use directions").click();
    await button("Undo").click();
    await button("Shot list & prompt").click();
    assert.equal(
      await field("Continuity brief").inputValue(),
      "Naranja fría para verano",
    );
    await field("Sound direction").fill("Detail of the tab");
    assert.match(
      await field("Footage prompt").inputValue(),
      /Detail of the tab/,
    );
    await button("Use directions").click();
    await button("Edit shots").click();
    await button("Create video").waitFor();
    await button("Back").click();
    await page.locator(".director").waitFor();
    assert.equal(await field("Script model").inputValue(), "studio:small@demo");
    assert.equal(calls.filter((c) => c.action === "localModels").length, 1);
    assert.equal(await field("Shot 1 text").inputValue(), "Mira la fruta");
    assert.deepEqual((await get("/api/episodes")).episodes, []);
    await button("Create draft").click();
    const ep = await draft();
    assert.equal(ep.cues[0].text, "Mira la fruta");
    assert.equal(ep.source.frames, 240);
    assert.ok(ep.source.hasAudio);
    assert.ok(Object.values(ep.outputs).every((o) => !o.approved));
    await page.click("#review-status");
    await page
      .locator("#history option[value='1']")
      .waitFor({ state: "attached" });
    assert.equal(await page.locator("#history").inputValue(), "1");
    await page
      .locator("#differences .change.selected")
      .filter({
        hasText: "on-screen captions and SRT",
      })
      .waitFor();
    await page.click("#review-pace summary");
    assert.match(
      await page.locator("#review-pace").innerText(),
      /4 on-screen captions/,
    );
    await page.click("#export");
    await button("Export 1 video").click();
    const check = page.locator(".quality-playback");
    await check.locator("summary").click({ timeout: 60000 });
    await check.locator(".quality-result").waitFor();
    assert.match(await check.innerText(), /240 frames · .* LUFS · .* dBTP/);
    await page.waitForFunction(
      () => document.querySelector(".quality-playback video")?.readyState >= 1,
    );
    const video = check.locator("video");
    assert.equal(await video.evaluate((e) => e.duration), 8);
    await page.setViewportSize({ width: 320, height: 640 });
    assert.ok(await check.evaluate((e) => e.scrollWidth - e.clientWidth <= 1));
    await page.setViewportSize(viewport);
    await page.click("#dismiss");
    await open();
    await select("Video model", "import");
    await button("Import MP4").click();
    await page
      .locator(".director input[type=file]")
      .setInputFiles("examples/signal.mp4");
    assert.ok(await button("Create with this clip").isDisabled());
    await page.locator(".director input[type=checkbox]").check();
    await button("Create with this clip").click();
    const clip = await draft();
    assert.notEqual(clip.id, ep.id);
    assert.equal(clip.source.frames, 240);
    assert.equal(clip.cues.length, 4);
    assert.equal((await get("/api/episodes")).episodes.length, 2);
    await page.goto(
      server.url +
        "/home?director=1&skill=poster&variant=B&language=en&seconds=12&channel=x",
    );
    await page
      .locator(".director .board-monitor[data-shape=wide][aria-busy=false]")
      .waitFor();
    assert.equal(
      await button("Opening B").getAttribute("aria-pressed"),
      "true",
    );
    assert.equal(await field("Music track").inputValue(), "pulso12");
    assert.equal(await field("Shot 1 text").inputValue(), "One night.");
    assert.deepEqual(await get("/timeline"), original);
    assert.ok(calls.every((c) => !["preflight", "confirm"].includes(c.action)));
    assert.deepEqual(errors, []);
  },
);

test(
  "An owner can change script, video and proposal models with explicit per-request consent",
  { timeout: 70000 },
  async (t) => {
    const { page, button, field, select, open, calls, server, errors } =
      await workspace(t, {
        VC_SELF_HOST: "1",
        VC_OWNER_PASSWORD: randomUUID(),
        VC_EDITOR_PASSWORD: randomUUID(),
        VC_REVIEWER_PASSWORD: randomUUID(),
        VC_AI_ENABLED: "1",
        VC_AI_XAI_API_KEY: "fixture",
        VC_AI_OPENAI_API_KEY: "fixture",
        VC_AI_ANTHROPIC_API_KEY: "fixture",
        VC_AI_MODELS: JSON.stringify(
          ["openai:gpt-demo", "anthropic:claude-demo", "xai:grok-demo"].map(
            (id) => {
              const [provider, model] = id.split(":");
              return { provider, model, input: "2", output: "3" };
            },
          ),
        ),
        VC_VIDEO_MODELS: JSON.stringify([
          {
            model: "grok-imagine-video-1.5-lite",
            resolution: "720p",
            perSecond: "0.02",
          },
        ]),
        VC_AI_BUDGET_USD: "5",
        VC_AI_MAX_JOB_USD: "0.20",
      });
    await open();
    await button("Job history").waitFor();
    assert.equal(
      await field("Script model").locator("option[value=discover]").count(),
      0,
    );
    assert.equal(await field("Script model").inputValue(), "manual");
    await select("Script model", "anthropic:claude-demo");
    await field("Creative brief").fill("An orange drink.");
    await button("Review request and cost").click();
    const consent = page.locator(".director input[type=checkbox]");
    const send = page.getByRole("button", { name: /^Send · up to/ });
    await send.waitFor();
    assert.ok(await send.isDisabled());
    assert.equal(
      (await page.locator(".director-request pre").textContent()).includes(
        "claude-demo",
      ),
      true,
    );
    await button("Cancel").click();
    assert.equal(calls.filter((c) => c.action === "confirm").length, 0);
    await select("Script model", "xai:grok-demo");
    await button("Review request and cost").click();
    await consent.check();
    await send.click();
    await button("Use this script").click();
    assert.equal(calls.filter((c) => c.action === "confirm").length, 1);
    assert.equal(
      calls.find((c) => c.action === "confirm").input.modelId,
      "xai:grok-demo",
    );
    await select("Video model", "xai:grok-imagine-video-1.5-lite:720p");
    await button("Review video cost").click();
    await send.waitFor();
    assert.ok(await send.isDisabled());
    const body = JSON.parse(
      await page.locator(".director-request pre").textContent(),
    );
    assert.equal(body.resolution, "720p");
    assert.equal(body.duration, 8);
    assert.match(body.prompt, /An orange drink/);
    await button("Cancel").click();
    await select("Duration", "15");
    await page
      .locator(".director-banner")
      .filter({ hasText: /unavailable/ })
      .waitFor();
    assert.equal(await field("Video model").inputValue(), "library");
    await button("Job history").click();
    await page
      .locator(".director-detail")
      .filter({ hasText: /Workspace budget/ })
      .waitFor();
    await button("Back to script").click();
    await page.goto(server.url + "/episodes?sample=loop");
    await page.locator("#saved").filter({ hasText: "r1" }).waitFor();
    await page.click("#instruments [data-tool=motion]");
    await page.click("#workspace-nav [data-name=ai]");
    const choice = page.getByLabel("Proposal model");
    await choice.selectOption("xai:grok-demo");
    assert.match(await page.locator(".ws-model-cost").innerText(), /grok-demo/);
    assert.equal(calls.filter((c) => c.action === "confirm").length, 1);
    assert.deepEqual(errors, []);
  },
);
