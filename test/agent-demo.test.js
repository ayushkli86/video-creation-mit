import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { launchBrowser } from "../scripts/browser.js";

test("the MCP walkthrough reviews an isolated edit and restores every sampled frame", async (t) => {
  const work = mkdtempSync(join(tmpdir(), "vc-walkthrough-test-"));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  const data = join(work, "approved");
  mkdirSync(data);
  const marker = join(data, "timeline.json");
  writeFileSync(marker, "This workspace must not be used.");
  const script = fileURLToPath(
    new URL("../scripts/agent-demo.js", import.meta.url),
  );
  execFileSync(process.execPath, [script], {
    cwd: work,
    env: { ...process.env, VC_DATA: data, VC_SELF_HOST: "1" },
    timeout: 240_000,
    stdio: "pipe",
  });
  assert.equal(
    readFileSync(marker, "utf8"),
    "This workspace must not be used.",
  );
  assert.deepEqual(readdirSync(data), ["timeline.json"]);
  const outputs = readdirSync(join(work, "review"));
  assert.equal(outputs.length, 1);
  const dir = join(work, "review", outputs[0]);
  const report = JSON.parse(readFileSync(join(dir, "report.json"), "utf8"));
  assert.deepEqual(report.revisions, [0, 1, 2]);
  assert.deepEqual(report.changedPreviews, [37, 80, 90, 123]);
  assert.deepEqual(report.unchangedPreviews, [0, 36, 124, 179]);
  assert.deepEqual(report.restoredPreviews, [0, 36, 37, 80, 90, 123, 124, 179]);
  assert.equal(report.video.nb_frames, "180");
  assert.match(readFileSync(join(dir, "index.html"), "utf8"), /variant\.mp4/);
  assert.ok(readFileSync(join(dir, "variant.mp4")).length > 1000);
  for (const frame of report.restoredPreviews) {
    const read = (label) =>
      readFileSync(join(dir, label + "-" + frame + ".png"));
    assert.equal(
      read("before").equals(read("after")),
      report.unchangedPreviews.includes(frame),
    );
  }
  await t.test(
    "the comparison works from disk with no network or server",
    async (t) => {
      let browser;
      try {
        browser = await launchBrowser();
      } catch (error) {
        if (!/not found|doesn't exist/i.test(error.message)) throw error;
        return t.skip("A local Chrome or Chromium installation is required.");
      }
      t.after(() => browser.close());
      const page = await browser.newPage({ offline: true });
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("request", (request) => {
        if (!request.url().startsWith("file:"))
          errors.push("Non-local resource requested.");
      });
      await page.goto(pathToFileURL(join(dir, "index.html")).href);
      for (const width of [320, 1440]) {
        await page.setViewportSize({ width, height: 800 });
        assert.equal(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
          true,
        );
      }
      for (const frame of report.restoredPreviews) {
        await page
          .getByRole("button", { name: String(frame), exact: true })
          .click();
        await page
          .locator("figure img")
          .evaluateAll((images) =>
            Promise.all(images.map((image) => image.decode())),
          );
        assert.equal(
          await page.locator("button[aria-pressed=true]").innerText(),
          String(frame),
        );
        assert.equal(
          await page.locator("#after").getAttribute("src"),
          "after-" + frame + ".png",
        );
        assert.equal(
          (await page.locator("output").innerText()).includes("Identical"),
          report.unchangedPreviews.includes(frame),
        );
      }
      await page.getByRole("slider").press("End");
      assert.equal(
        await page
          .locator("figure")
          .evaluate((node) => node.style.getPropertyValue("--split")),
        "100%",
      );
      await page.locator("summary").click();
      const seconds = await page.locator("video").evaluate(async (video) => {
        await video.play();
        video.pause();
        return video.duration;
      });
      assert.equal(seconds, 6);
      assert.deepEqual(errors, []);
    },
  );
});
