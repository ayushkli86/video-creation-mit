import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { launchBrowser } from "../scripts/browser.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const js = readFileSync(join(root, "studio/episodes/timeline.js"), "utf8");
const css = readFileSync(join(root, "studio/episodes/timeline.css"), "utf8");
const STRIP =
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=";
const UUID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

const episode = {
  id: "ep",
  revision: 0,
  name: "Sample",
  source: {
    name: "sample.mp4",
    width: 1280,
    height: 720,
    frames: 360,
    hasAudio: true,
    peaks: Array.from({ length: 64 }, (_, i) => (i % 8) / 8),
  },
  starts: [0, 30, 60],
  opening: 1,
  end: 300,
  cues: [
    { start: 30, end: 90, text: "Hello <world>" },
    { start: 120, end: 180, text: "Second cue" },
  ],
  outputs: {
    tiktok: { title: "TikTok title", titleFrames: 45, captions: true },
    youtube: { title: "YouTube title", titleFrames: 90, captions: true },
    x: { title: "X title", titleFrames: 30, captions: false },
    instagram: { title: "Instagram title", titleFrames: 60, captions: true },
  },
};

async function withBrowser(t) {
  let browser;
  try {
    browser = await launchBrowser();
  } catch (error) {
    if (!/not found|doesn't exist/i.test(error.message)) throw error;
    t.skip("Install Chrome or run npx playwright-core install chromium.");
    return null;
  }
  t.after(() => browser.close());
  return browser;
}

async function mountPage(page, source = js) {
  await page.setContent(`<!doctype html>
    <html><head><style>
      html,body{margin:0;background:#0b0b11;color:#fff}
      ${css}
    </style></head>
    <body>
      <button id="outside">Outside</button>
      <div id="host" style="width:100%"></div>
    </body></html>`);
  await page.evaluate(async (src) => {
    const url = URL.createObjectURL(
      new Blob([src], { type: "text/javascript" }),
    );
    const mod = await import(url);
    window.seek = [];
    window.trim = [];
    window.timeline = mod.mountTimeline(document.getElementById("host"), {
      onSeek: (frame) => window.seek.push(frame),
      onTrim: (start, end) => window.trim.push([start, end]),
    });
  }, source);
}

function timelineApi(page) {
  return {
    update: (ep, channel, frame) =>
      page.evaluate(
        ({ ep, channel, frame }) => window.timeline.update(ep, channel, frame),
        { ep, channel, frame },
      ),
    setFrame: (frame) =>
      page.evaluate((frame) => window.timeline.setFrame(frame), frame),
    setZoom: (factor) =>
      page.evaluate((factor) => window.timeline.setZoom(factor), factor),
    destroy: () => page.evaluate(() => window.timeline.destroy()),
  };
}

test("timeline css stays scoped to .ep-timeline", () => {
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const block of stripped.split("}")) {
    const sel = block.split("{")[0].trim();
    if (!sel || sel.startsWith("@")) continue;
    for (const part of sel.split(",")) {
      assert.match(part.trim(), /\.ep-timeline/);
    }
  }
  assert.match(css, /height:\s*140px/);
  assert.match(css, /min-height:\s*120px/);
  assert.match(css, /max-height:\s*160px/);
  assert.match(css, /background-size:\s*100%\s+100%/);
  assert.match(css, /#0b0b11/i);
  assert.match(css, /#ae9bff/i);
  assert.match(css, /#62e7f5/i);
  assert.match(css, /#e8c547/i);
  assert.match(js, /export function mountTimeline/);
  assert.match(js, /setZoom/);
  assert.match(js, /\/api\/episodes\/" \+ id \+ "\/strip\.jpg/);
});

test(
  "timeline seeks, trims once, and cleans up",
  { timeout: 30000 },
  async (t) => {
    const browser = await withBrowser(t);
    if (!browser) return;
    const page = await browser.newPage({
      viewport: { width: 900, height: 240 },
    });
    await mountPage(page);
    const api = timelineApi(page);

    await api.update(episode, "instagram", 45);
    const box = await page.locator("#host").boundingBox();
    assert.ok(box);
    assert.equal(Math.round(box.width), 900);
    assert.ok(box.height >= 120 && box.height <= 160);

    assert.equal(
      await page.locator("#host").getAttribute("aria-label"),
      "Timeline",
    );
    assert.equal(await page.locator("[aria-label='Trim start']").count(), 1);
    assert.equal(await page.locator("[aria-label='Trim end']").count(), 1);
    assert.equal(await page.locator(".ep-timeline-cue").count(), 2);
    assert.equal(
      await page.locator(".ep-timeline-cue").first().textContent(),
      "Hello <world>",
    );
    assert.equal(
      await page.locator(".ep-timeline-title-bar").textContent(),
      "Instagram title",
    );
    assert.equal(await page.locator(".ep-timeline-playhead").count(), 1);
    assert.ok(await page.locator(".ep-timeline-wave").count());
    assert.ok((await page.locator(".ep-timeline-ruler i").count()) > 1);

    const shadeIn = await page
      .locator(".ep-timeline-shade-in")
      .evaluate((el) => parseFloat(el.style.width));
    assert.ok(Math.abs(shadeIn - (100 * 30) / 360) < 0.01);

    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.45);
    const afterClick = await page.evaluate(() => window.seek.at(-1));
    assert.ok(afterClick >= 170 && afterClick <= 190);

    const seekBeforeDrag = await page.evaluate(() => window.seek.length);
    await page.mouse.move(box.x + box.width * 0.2, box.y + 40);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.4, box.y + 40, { steps: 6 });
    await page.mouse.up();
    const dragged = await page.evaluate(
      (n) => window.seek.slice(n),
      seekBeforeDrag,
    );
    assert.ok(dragged.length >= 2);
    assert.ok(dragged.at(-1) > dragged[0]);

    const startHandle = page.locator("[aria-label='Trim start']");
    const startBox = await startHandle.boundingBox();
    await page.mouse.move(startBox.x + startBox.width / 2, startBox.y + 40);
    await page.mouse.down();
    await page.mouse.move(
      startBox.x + startBox.width / 2 + box.width * 0.1,
      startBox.y + 40,
      {
        steps: 5,
      },
    );
    await page.mouse.up();
    const trims = await page.evaluate(() => window.trim);
    assert.equal(trims.length, 1);
    assert.ok(trims[0][0] > 30);
    assert.equal(trims[0][1], 300);

    const next = {
      ...episode,
      starts: [0, trims[0][0], 60],
      opening: 1,
      end: 300,
    };
    await api.update(next, "instagram", trims[0][0]);
    const startBox2 = await startHandle.boundingBox();
    await page.mouse.move(startBox2.x + startBox2.width / 2, startBox2.y + 40);
    await page.mouse.down();
    await page.mouse.up();
    assert.equal((await page.evaluate(() => window.trim)).length, 1);

    await page.locator("#host").focus();
    const beforeKey = await page.evaluate(() => window.seek.at(-1));
    await page.keyboard.press("ArrowRight");
    assert.equal(await page.evaluate(() => window.seek.at(-1)), beforeKey + 1);

    await page.locator("#outside").focus();
    const frozen = await page.evaluate(() => window.seek.at(-1));
    await page.keyboard.press("ArrowRight");
    assert.equal(await page.evaluate(() => window.seek.at(-1)), frozen);

    await startHandle.focus();
    await page.keyboard.press("ArrowRight");
    const keyTrims = await page.evaluate(() => window.trim);
    assert.equal(keyTrims.length, 2);
    assert.equal(keyTrims[1][0], trims[0][0] + 1);

    await api.update(
      { ...next, starts: [0, keyTrims[1][0], 60], end: 300 },
      "instagram",
      keyTrims[1][0],
    );
    const endHandle = page.locator("[aria-label='Trim end']");
    await endHandle.focus();
    await page.keyboard.press("ArrowLeft");
    const endTrims = await page.evaluate(() => window.trim);
    assert.equal(endTrims.length, 3);
    assert.equal(endTrims[2][0], keyTrims[1][0]);
    assert.equal(endTrims[2][1], 299);

    await api.setFrame(12);
    const head = await page
      .locator(".ep-timeline-playhead")
      .evaluate((el) => parseFloat(el.style.left));
    assert.ok(Math.abs(head - (100 * 12) / 360) < 0.01);

    await api.destroy();
    assert.equal(
      await page
        .locator("#host")
        .evaluate((el) => el.classList.contains("ep-timeline")),
      false,
    );
    assert.equal(await page.locator("#host").innerHTML(), "");
    await page.locator("#host").focus();
    const afterDestroy = await page.evaluate(() => window.seek.length);
    await page.keyboard.press("ArrowLeft");
    assert.equal(await page.evaluate(() => window.seek.length), afterDestroy);
  },
);

test(
  "timeline seeks precisely across the full width at 1x",
  { timeout: 30000 },
  async (t) => {
    const browser = await withBrowser(t);
    if (!browser) return;
    const page = await browser.newPage({
      viewport: { width: 900, height: 240 },
    });
    await mountPage(page);
    const api = timelineApi(page);
    await api.update(episode, "instagram", 45);
    const box = await page.locator("#host").boundingBox();
    await page.mouse.click(box.x + 1, box.y + 40);
    assert.ok((await page.evaluate(() => window.seek.at(-1))) <= 2);
    await page.mouse.click(box.x + box.width - 2, box.y + 40);
    assert.ok((await page.evaluate(() => window.seek.at(-1))) >= 357);
  },
);

test(
  "timeline cancels trim on Escape and pointercancel",
  { timeout: 30000 },
  async (t) => {
    const browser = await withBrowser(t);
    if (!browser) return;
    const page = await browser.newPage({
      viewport: { width: 900, height: 240 },
    });
    await mountPage(page);
    const api = timelineApi(page);
    await api.update(episode, "instagram", 45);
    const box = await page.locator("#host").boundingBox();
    const startHandle = page.locator("[aria-label='Trim start']");
    const startBox = await startHandle.boundingBox();

    await page.mouse.move(startBox.x + startBox.width / 2, startBox.y + 40);
    await page.mouse.down();
    await page.mouse.move(
      startBox.x + startBox.width / 2 + box.width * 0.12,
      startBox.y + 40,
      {
        steps: 4,
      },
    );
    await page.keyboard.press("Escape");
    await page.mouse.up();
    assert.equal((await page.evaluate(() => window.trim)).length, 0);
    const shadeAfterEscape = await page
      .locator(".ep-timeline-shade-in")
      .evaluate((el) => parseFloat(el.style.width));
    assert.ok(Math.abs(shadeAfterEscape - (100 * 30) / 360) < 0.01);

    const startBox2 = await startHandle.boundingBox();
    await page.mouse.move(startBox2.x + startBox2.width / 2, startBox2.y + 40);
    await page.mouse.down();
    await page.mouse.move(
      startBox2.x + startBox2.width / 2 + box.width * 0.12,
      startBox2.y + 40,
      {
        steps: 4,
      },
    );
    await page.locator("#host").dispatchEvent("pointercancel", {
      bubbles: true,
      pointerId: 1,
      pointerType: "mouse",
    });
    await page.mouse.up();
    assert.equal((await page.evaluate(() => window.trim)).length, 0);
    const shadeAfterCancel = await page
      .locator(".ep-timeline-shade-in")
      .evaluate((el) => parseFloat(el.style.width));
    assert.ok(Math.abs(shadeAfterCancel - (100 * 30) / 360) < 0.01);
  },
);

test(
  "timeline draws skip gaps and loads a filmstrip only for served UUIDs",
  { timeout: 30000 },
  async (t) => {
    const browser = await withBrowser(t);
    if (!browser) return;
    const page = await browser.newPage({
      viewport: { width: 900, height: 240 },
    });
    const stripHits = [];
    page.on("request", (req) => {
      if (req.url().includes("strip.jpg")) stripHits.push(req.url());
    });
    await mountPage(page);
    const api = timelineApi(page);
    await api.update(
      { ...episode, id: UUID, skips: [{ start: 90, end: 120 }, [200, 230]] },
      "instagram",
      45,
    );
    assert.equal(await page.locator(".ep-timeline-skip").count(), 2);
    const skip = await page
      .locator(".ep-timeline-skip")
      .first()
      .evaluate((el) => ({
        left: parseFloat(el.style.left),
        width: parseFloat(el.style.width),
        border: getComputedStyle(el).borderLeftStyle,
      }));
    assert.ok(Math.abs(skip.left - (100 * 90) / 360) < 0.01);
    assert.ok(Math.abs(skip.width - (100 * 30) / 360) < 0.01);
    assert.equal(skip.border, "dashed");
    assert.equal(stripHits.length, 0);
    assert.equal(
      await page
        .locator(".ep-timeline-film")
        .evaluate((el) => el.style.backgroundImage),
      "",
    );

    const served = await browser.newPage({
      viewport: { width: 900, height: 240 },
    });
    await served.route("http://episodes.test/**", async (route) => {
      const url = route.request().url();
      if (url.endsWith("/strip.jpg")) {
        return route.fulfill({
          status: 200,
          contentType: "image/jpeg",
          body: Buffer.from(STRIP, "base64"),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: "text/html",
        body: `<!doctype html><html><head><style>${css}</style></head>
        <body><div id="host" style="width:100%"></div>
        <script type="module">
          const src = ${JSON.stringify(js)};
          const blob = URL.createObjectURL(new Blob([src], { type: "text/javascript" }));
          const mod = await import(blob);
          window.timeline = mod.mountTimeline(document.getElementById("host"));
        </script></body></html>`,
      });
    });
    await served.goto("http://episodes.test/");
    await served.waitForFunction(() => window.timeline);
    await served.evaluate(
      ({ ep }) => window.timeline.update(ep, "instagram", 12),
      { ep: { ...episode, id: "not-a-uuid" } },
    );
    assert.equal(
      await served
        .locator(".ep-timeline-film")
        .evaluate((el) => el.style.backgroundImage),
      "",
    );
    await served.evaluate(
      ({ ep }) => window.timeline.update(ep, "instagram", 12),
      { ep: { ...episode, id: UUID } },
    );
    await served.waitForFunction(() =>
      document
        .querySelector(".ep-timeline-film")
        ?.style.backgroundImage.includes("strip.jpg"),
    );
    const film = await served.locator(".ep-timeline-film").evaluate((el) => ({
      image: el.style.backgroundImage,
      size: getComputedStyle(el).backgroundSize,
    }));
    assert.match(
      film.image,
      /\/api\/episodes\/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee\/strip\.jpg/,
    );
    assert.equal(film.size, "100% 100%");
  },
);

test(
  "timeline zoom maps seek and trim and keeps the playhead visible",
  { timeout: 30000 },
  async (t) => {
    const browser = await withBrowser(t);
    if (!browser) return;
    const page = await browser.newPage({
      viewport: { width: 900, height: 240 },
    });
    await mountPage(page);
    const api = timelineApi(page);
    await api.update(episode, "instagram", 252);
    const box = await page.locator("#host").boundingBox();
    await page.mouse.move(box.x + box.width * 0.7, box.y + 40);
    assert.equal(await api.setZoom(2), 2);
    const trackWidth = await page
      .locator(".ep-timeline-track")
      .evaluate((el) => el.getBoundingClientRect().width);
    assert.ok(trackWidth > box.width * 1.9);

    const cursorFrame = await page.evaluate(() => {
      const track = document
        .querySelector(".ep-timeline-track")
        .getBoundingClientRect();
      const host = document.getElementById("host").getBoundingClientRect();
      const x = host.left + host.width * 0.7;
      return Math.round(((x - track.left) / track.width) * 360);
    });
    assert.ok(Math.abs(cursorFrame - 252) <= 3);

    await page.mouse.click(box.x + box.width * 0.4, box.y + 40);
    const zoomSeek = await page.evaluate(() => window.seek.at(-1));
    const expectedSeek = await page.evaluate(() => {
      const track = document
        .querySelector(".ep-timeline-track")
        .getBoundingClientRect();
      const host = document.getElementById("host").getBoundingClientRect();
      const x = host.left + host.width * 0.4;
      return Math.round(((x - track.left) / track.width) * 360);
    });
    assert.ok(Math.abs(zoomSeek - expectedSeek) <= 2);
    assert.ok(zoomSeek > 140 && zoomSeek < 220);

    await api.setFrame(30);
    const startHandle = page.locator("[aria-label='Trim start']");
    let startBox = await startHandle.boundingBox();
    await page.mouse.move(startBox.x + startBox.width / 2, startBox.y + 40);
    await api.setZoom(2);
    startBox = await startHandle.boundingBox();
    await page.mouse.move(startBox.x + startBox.width / 2, startBox.y + 40);
    await page.mouse.down();
    await page.mouse.move(
      startBox.x + startBox.width / 2 + 80,
      startBox.y + 40,
      { steps: 4 },
    );
    await page.mouse.up();
    const trims = await page.evaluate(() => window.trim);
    assert.equal(trims.length, 1);
    assert.ok(trims[0][0] > 30);
    assert.equal(trims[0][1], 300);

    await api.setZoom(8);
    await api.setFrame(350);
    const head = await page.locator(".ep-timeline-playhead").boundingBox();
    const hostBox = await page.locator("#host").boundingBox();
    assert.ok(head);
    assert.ok(
      head.x >= hostBox.x - 2 && head.x <= hostBox.x + hostBox.width + 2,
    );

    await api.setZoom(3);
    assert.equal(await page.locator("#host").getAttribute("data-zoom"), "8");
    await api.setZoom(1);
    assert.equal(await page.locator("#host").getAttribute("data-zoom"), "1");
    await api.setFrame(12);
    const head1x = await page
      .locator(".ep-timeline-playhead")
      .evaluate((el) => parseFloat(el.style.left));
    assert.ok(Math.abs(head1x - (100 * 12) / 360) < 0.01);
  },
);
