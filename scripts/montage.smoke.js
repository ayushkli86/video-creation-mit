// A small business starts with three photographs and a recording. The media,
// studio, projects and approvals in this test all live in a temporary directory.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { studio } from "./test-server.js";
import { launchBrowser } from "./browser.js";
import { difference, pixels } from "./compare-video.js";

// The browser displays a scene before the board is assembled. Compare that
// picture with the assembled master, with all editable type switched off.
async function compareMixedBoard(t, page, app, dir, episode) {
  const scenes = [
    { visual: { id: episode.id, revision: episode.revision } },
    { visual: "horizon" },
    { visual: "modo" },
    { visual: "modo", take: 0, framing: "match" },
    { visual: "citrica", framing: "fit" },
  ].map((scene) => ({
    text: "Line",
    duration: 30,
    offset: 0,
    sound: false,
    ...scene,
  }));
  const response = await fetch(app.url + "/api/episodes/storyboard", {
    method: "POST",
    headers: { "x-studio": "1", "content-type": "application/json" },
    body: JSON.stringify({
      name: "Mixed board",
      scenes,
      rightsConfirmed: true,
    }),
  });
  const mixed = await response.json();
  assert.equal(response.status, 200, mixed.error);
  assert.deepEqual([mixed.source.width, mixed.source.height], [1080, 1920]);
  const metrics = [];
  for (const [i, scene] of scenes.entries()) {
    const png = await page.evaluate(async (item) => {
      const { scenePreview } = await import("/episodes/scene-preview.js");
      const ctrl = new AbortController();
      const preview = scenePreview({ signal: ctrl.signal });
      try {
        preview.load({ ...item, canvas: "portrait", text: "" });
        preview.seek(15);
        const until = performance.now() + 12000;
        while (preview.node.getAttribute("aria-busy") !== "false") {
          if (performance.now() > until) throw Error("No scene picture");
          await new Promise((resolve) => requestAnimationFrame(resolve));
        }
        return preview.node.querySelector("canvas").toDataURL().split(",")[1];
      } finally {
        ctrl.abort();
      }
    }, scene);
    const rgba = await pixels(Buffer.from(png, "base64"));
    const rgb = execFileSync(
      "ffmpeg",
      [
        "-nostdin",
        "-v",
        "error",
        "-ss",
        String((i * 30 + 15) / 30),
        "-i",
        join(dir, "data", "episodes", mixed.id, "source.mp4"),
        "-vf",
        "scale=540:960:flags=area",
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
    const mean = difference(rgba, rgb, 540);
    metrics.push({ shot: i, mean: +mean.toFixed(2) });
    assert.ok(mean < 5, JSON.stringify(metrics));
  }
  t.diagnostic(
    "Vertical mixed board, monitor to master " + JSON.stringify(metrics),
  );
}

function fixture(dir) {
  const files = [];
  for (const [index, color] of ["#bc4325", "#235dc7", "#328958"].entries()) {
    const canvas = createCanvas(360, 640);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#fff";
    for (const x of [6, 328])
      for (const y of [6, 608]) ctx.fillRect(x, y, 26, 26);
    const name = join(
      dir,
      "test-source-" + index + (index === 0 ? ".jpg" : ".png"),
    );
    writeFileSync(
      name,
      canvas.toBuffer(index === 0 ? "image/jpeg" : "image/png"),
    );
    files.push(name);
  }
  const clip = join(dir, "test-recording.mov");
  execFileSync("ffmpeg", [
    "-nostdin",
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=c=orange:size=360x640:rate=30:duration=2",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:sample_rate=48000:duration=2",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    clip,
  ]);
  return [...files, clip];
}

test(
  "three photos and a MOV stay local until consent and make a vertical eight-second edit",
  { timeout: 120000 },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "vc-montage-"));
    const app = await studio(join(dir, "data"));
    let browser;
    t.after(async () => {
      await browser?.close();
      await app.stop();
      rmSync(dir, { recursive: true, force: true });
    });
    const files = fixture(dir);
    browser = await launchBrowser();
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
    });
    const errors = [],
      sent = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("request", (r) => {
      if (
        r.method() === "POST" &&
        /\/api\/episodes\/(import|photo|storyboard)/.test(r.url())
      )
        sent.push(new URL(r.url()).pathname);
    });
    await page.goto(app.url + "/home");
    await page.click("#own-montage");
    await page.setInputFiles("#montage-files", files);
    const items = page.locator(".montage-item");
    await items.nth(3).waitFor();
    await page.getByPlaceholder("Name this video").fill("Morning bakery");
    for (const [index, line] of [
      "Mix",
      "Rest",
      "Bake",
      "Open at eight",
    ].entries()) {
      await items.nth(index).locator("textarea").fill(line);
      await items.nth(index).getByLabel("Seconds").fill("2");
    }
    await page.getByLabel("Move up item 2").click();
    assert.equal(await items.first().locator("textarea").inputValue(), "Rest");
    const create = page.getByRole("button", {
      name: "Create video",
      exact: true,
    });
    assert.equal(await create.isDisabled(), true);
    assert.deepEqual(sent, []);
    for (const width of [320, 390, 1440]) {
      await page.setViewportSize({ width, height: 840 });
      assert.ok(
        await page
          .locator(".montage")
          .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
        "Dialog overflows at " + width,
      );
    }
    await page.locator(".montage-fields > .toggle input").check();
    await create.click();
    await page.waitForURL(/\/episodes[^#]*#[0-9a-f-]{36}/, { timeout: 85000 });
    assert.deepEqual(
      sent.map((p) => p.split("/").at(-1)),
      ["photo", "photo", "photo", "import", "storyboard"],
    );
    const id = new URL(page.url()).hash.slice(1);
    const ep = await (await fetch(app.url + "/api/episodes/" + id)).json();
    assert.equal(ep.name, "Morning bakery");
    assert.deepEqual(
      ep.cues.map((c) => c.text),
      ["Rest", "Mix", "Bake", "Open at eight"],
    );
    assert.deepEqual(
      [ep.source.width, ep.source.height, ep.source.frames, ep.source.hasAudio],
      [1080, 1920, 240, true],
    );
    assert.equal(ep.outputs.x.fit, "contain");
    for (const output of Object.values(ep.outputs)) {
      assert.equal(output.approved, false);
      assert.doesNotMatch(
        output.title + output.post,
        /test-source|test-recording/,
      );
    }
    await compareMixedBoard(t, page, app, dir, ep);
    assert.deepEqual(errors, []);
  },
);
