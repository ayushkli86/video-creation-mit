import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { launchBrowser } from "./browser.js";
import { studio } from "./test-server.js";

const focused = (locator) =>
  locator.evaluate((node) => node === document.activeElement);

// Every trip gets a disposable project. A plain HTTP client stands in for the
// second writer, so nothing reaches a personal studio or an outside service.
async function openStudio(t, viewport, mobile = false) {
  const dir = mkdtempSync(join(tmpdir(), "vc-approval-"));
  let server, browser;
  t.after(async () => {
    await browser?.close();
    await server?.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  server = await studio(dir);
  browser = await launchBrowser();
  const page = await browser.newPage({
    viewport,
    hasTouch: mobile,
    isMobile: mobile,
    locale: "en-US",
    reducedMotion: "reduce",
  });
  const errors = [];
  page.setDefaultTimeout(12000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(server.url + "/episodes?sample=signal");
  await page.waitForFunction(() => {
    const video = document.querySelector("#source");
    return (
      video.readyState >= 2 &&
      !video.seeking &&
      document.querySelector("#saved").textContent.includes("r1")
    );
  });
  const url = server.url + "/api/episodes/" + new URL(page.url()).hash.slice(1);
  const read = async () => (await fetch(url)).json();
  async function write(operations) {
    const { revision } = await read();
    const res = await fetch(url + "/edit", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-studio": "1" },
      body: JSON.stringify({ revision, operations }),
    });
    assert.ok(res.ok, await res.clone().text());
    return res.json();
  }
  const title = (channel, text) =>
    write([{ type: "edit", channel, changes: { title: text } }]);
  return { page, read, title, errors };
}

const label = (page, text) =>
  page.locator("#approve", { hasText: text }).waitFor();

test(
  "A late revision is never approved until its changes are acknowledged",
  { timeout: 60000 },
  async (t) => {
    const { page, read, title, errors } = await openStudio(t, {
      width: 1470,
      height: 900,
    });
    const approve = page.locator("#approve"),
      ack = page.locator("#seen-ack"),
      gate = page.locator("#seen-gate");
    await label(page, "Approve Instagram Reels · r1");

    // The second writer saves before this tab has polled.
    let hold = true;
    await page.route(/\?since=/, (route) =>
      hold ? route.fulfill({ json: null }) : route.continue(),
    );
    await title("instagram", "Changed elsewhere");
    await approve.click();
    await page.getByText("Instagram Reels was not approved.").waitFor();
    assert.equal((await read()).outputs.instagram.approved, false);
    await page.getByRole("button", { name: "Review latest" }).click();
    await ack.waitFor();
    assert.ok(await focused(gate));
    assert.match(await gate.innerText(), /r1 and r2: title/);
    assert.match(await gate.innerText(), /Changed elsewhere/);
    hold = false;

    // Another save after the reveal asks for a fresh look.
    await title("instagram", "Changed again");
    await label(page, "Check Instagram Reels changes · r3");
    await ack.waitFor({ state: "hidden" });
    await approve.focus();
    await page.keyboard.press("Enter");
    await ack.waitFor();
    assert.ok(await focused(gate));
    await page.keyboard.press("Enter");
    assert.ok(await gate.isVisible());
    assert.equal((await read()).revision, 3);
    assert.equal(await page.locator("#history").inputValue(), "1");
    await ack.focus();
    await page.keyboard.press("Enter");
    await gate.waitFor({ state: "hidden" });
    assert.ok(await focused(approve));
    await label(page, "Approve Instagram Reels · r3");
    await approve.click();
    await label(page, "Instagram Reels r4 approved · Reopen");

    // A change to TikTok leaves Instagram approved and ready.
    await title("tiktok", "Only TikTok");
    await label(page, "Instagram Reels r5 approved · Reopen");
    assert.equal(await gate.isVisible(), false);
    assert.equal(await approve.getAttribute("data-unseen"), null);
    assert.ok((await read()).outputs.instagram.approved);
    assert.match(
      await page
        .locator('#channels [data-channel="tiktok"]')
        .getAttribute("title"),
      /Changed since r4/,
    );
    assert.deepEqual(errors, []);
  },
);

for (const viewport of [
  { width: 320, height: 640 },
  { width: 390, height: 844 },
])
  test(
    "Saved changes stay in view and return focus at " + viewport.width + "px",
    { timeout: 60000 },
    async (t) => {
      const { page, title, errors } = await openStudio(t, viewport, true);
      await title("instagram", "Check this on a phone");
      await label(page, "Check Instagram Reels changes · r2");
      await page.tap("#approve");
      await page.locator("#seen-ack").waitFor();
      const back = page.locator("#change-return");
      const inView = () =>
        page.evaluate(() => {
          const header = document.querySelector("#top").getBoundingClientRect();
          const view = document
            .querySelector("#viewer")
            .getBoundingClientRect();
          return (
            view.height > 100 &&
            view.top >= header.bottom - 1 &&
            view.bottom <= innerHeight + 1
          );
        });
      for (const kind of ["jump", "play"]) {
        const control = page
          .locator('#differences [data-return^="' + kind + ':instagram"]')
          .first();
        await control.scrollIntoViewIfNeeded();
        await control.tap();
        await back.waitFor();
        assert.ok(await inView(), kind + " keeps the picture visible");
        assert.ok(await focused(back));
        if (kind === "play")
          await page.waitForFunction(() => {
            const video = document.querySelector("#source");
            return video.paused && !video.seeking && video.currentTime > 1;
          });
        assert.ok(await inView());
        await page.keyboard.press(kind === "jump" ? "Enter" : "Escape");
        await back.waitFor({ state: "hidden" });
        assert.ok(await focused(control));
        const box = await control.boundingBox();
        assert.ok(box.y >= 0 && box.y + box.height <= viewport.height);
      }
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      await page.tap("#seen-ack");
      await label(page, "Approve Instagram Reels · r2");
      assert.deepEqual(errors, []);
    },
  );
