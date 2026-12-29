import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { launchBrowser } from "./browser.js";
import { studio } from "./test-server.js";

const button = (root, name) => root.getByRole("button", { name, exact: true });
const focused = (locator) =>
  locator.evaluate((node) => node === document.activeElement);
const phone = { width: 390, height: 844 };
const narrow = { width: 320, height: 640 };

// Each trip through the UI gets its own project and local calendar. Even a
// mistaken network action cannot send a test clip or contact a provider.
async function openStudio(t, mobile = false) {
  const dir = mkdtempSync(join(tmpdir(), "vc-design-"));
  let server, browser;
  t.after(async () => {
    await browser?.close();
    await server?.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  server = await studio(dir);
  browser = await launchBrowser();
  const page = await browser.newPage({
    viewport: mobile ? phone : { width: 1470, height: 787 },
    hasTouch: mobile,
    isMobile: mobile,
    locale: "en-US",
    timezoneId: "Europe/Madrid",
    reducedMotion: "reduce",
  });
  const errors = [];
  page.setDefaultTimeout(12000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("response", (r) => {
    if (r.status() >= 400) errors.push([r.status(), r.url()]);
  });
  await page.route(/^https?:/, (route) => {
    const url = route.request().url();
    if (url.startsWith(server.url + "/")) return route.continue();
    errors.push(url);
    return route.abort();
  });
  await page.goto(server.url + "/episodes?sample=signal");
  await page.waitForFunction(() => {
    const video = document.querySelector("#source");
    return (
      video.readyState >= 2 &&
      !video.seeking &&
      document.querySelector("#saved").textContent.includes("r1")
    );
  });
  await page.evaluate(() => document.fonts.ready);
  const url = server.url + "/api/episodes/" + new URL(page.url()).hash.slice(1);
  const read = async () => (await fetch(url)).json();
  const before = await read();
  return {
    page,
    async unchanged() {
      assert.deepEqual(
        await read(),
        before,
        "Reviewing a cut must preserve the episode",
      );
      assert.deepEqual(errors, []);
    },
  };
}

async function inView(locator) {
  await locator.waitFor();
  const visible = await locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const center = document.elementFromPoint(
      r.x + r.width / 2,
      r.y + r.height / 2,
    );
    return (
      r.left >= 0 &&
      r.right <= innerWidth + 1 &&
      r.top >= 0 &&
      r.bottom <= innerHeight + 1 &&
      el.contains(center)
    );
  });
  assert.ok(visible, String(locator) + " must be reachable");
}

test(
  "Watching X leaves the chosen Instagram cut intact across preview, export and private planning",
  { timeout: 60000 },
  async (t) => {
    const { page, unchanged } = await openStudio(t, true);
    const dialog = page.locator("#dialog");
    const watchX = async () => {
      await page.tap("#delivery-preview");
      await button(dialog, "Preview X").tap();
      assert.equal(
        await dialog
          .locator(".post-face canvas")
          .evaluate((node) => node.width),
        1920,
      );
      assert.ok(await dialog.getByLabel("Include Instagram Reels").isChecked());
      assert.ok(!(await dialog.getByLabel("Include X").isChecked()));
      assert.match(
        await dialog.locator(".delivery-batch").innerText(),
        /Instagram Reels$/,
      );
    };
    await watchX();
    await page.setViewportSize(narrow);
    await inView(button(dialog, "Plan drafts"));
    await button(dialog, "Plan drafts").tap();
    assert.equal(
      await dialog.getByLabel("Draft time zone").inputValue(),
      "Europe/Madrid",
    );
    assert.ok(await dialog.getByLabel("Plan Instagram Reels").isChecked());
    assert.equal(
      await dialog.locator("input[type=datetime-local]:enabled").count(),
      1,
    );
    await inView(button(dialog, "Save drafts"));
    await button(dialog, "Back").tap();
    assert.equal(
      await dialog.locator(".delivery-viewing").innerText(),
      "Viewing X",
    );
    await button(dialog, "Export").tap();
    assert.ok(await dialog.getByLabel("Export Instagram Reels").isChecked());
    assert.ok(!(await dialog.getByLabel("Export X").isChecked()));
    await inView(button(dialog, "Export 1 video"));
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    await page.setViewportSize(phone);
    await watchX();
    await button(dialog, "Plan drafts").tap();
    await button(dialog, "Save drafts").tap();
    await dialog.waitFor({ state: "hidden" });
    const slots = page.locator(".cal-week .cal-entry");
    await slots.first().waitFor({ state: "attached" });
    assert.equal(await slots.count(), 1);
    assert.equal(await slots.locator(".instagram").count(), 1);
    await unchanged();
  },
);

test(
  "Small-screen review, project drawer and tool picker protect an edited agent request",
  { timeout: 60000 },
  async (t) => {
    const { page, unchanged } = await openStudio(t, true);
    await page.setViewportSize(narrow);
    await page.tap("#review-status");
    assert.equal(await page.locator("#approve").count(), 1);
    await inView(page.locator("#review-panel #approve"));
    assert.ok(await focused(page.locator("#review-decision")));
    const drawer = page.locator("#library-toggle");
    await drawer.tap();
    assert.ok(await page.locator("#layout > main").evaluate((el) => el.inert));
    await page.keyboard.press("Escape");
    assert.ok(await focused(drawer));
    assert.equal(await page.locator("#layout > main[inert]").count(), 0);
    await drawer.tap();
    await page.tap(".mobile-tools [data-tool=motion]");
    const picker = page.locator("#tool-picker");
    await picker.selectOption("ai");
    const text = page.getByLabel("Editable agent request");
    const language = page.getByLabel("Request language");
    await language.selectOption("es");
    await text.fill("Conserva el título y los colores");
    await button(page, "Four posts").tap();
    await language.selectOption("en");
    await button(page, "New title").tap();
    assert.match(await text.inputValue(), /propose_episode_title/);
    await language.selectOption("es");
    assert.equal(await text.inputValue(), "Conserva el título y los colores");
    await picker.selectOption("copy");
    await button(page, "Keep editing").tap();
    assert.equal(await picker.inputValue(), "ai");
    assert.equal(await text.inputValue(), "Conserva el título y los colores");
    await page.tap("#export");
    assert.match(
      await page.locator("#modal-body .ws-warning").innerText(),
      /saved revision r1/,
    );
    await page.keyboard.press("Escape");
    await picker.selectOption("copy");
    await button(page, "Discard edits").tap();
    const first = page.locator(".copy-channel").first();
    const title = first.locator("input[type=text]");
    await title.fill("Corte de mañana");
    assert.match(await first.locator(".copy-counts").innerText(), /15\/120/);
    await button(page, "Save worksheet").tap();
    await page.locator(".copy-state", { hasText: "Saved worksheet" }).waitFor();
    assert.equal(await title.inputValue(), "Corte de mañana");
    await unchanged();
  },
);

test(
  "Picture mode preserves the playhead, proposals stay pending, and results open the right profile",
  { timeout: 60000 },
  async (t) => {
    const { page, unchanged } = await openStudio(t);
    await page.keyboard.press("Shift+ArrowRight");
    const time = await page.locator("#time").innerText();
    const viewer = page.locator("#viewer");
    const normal = (await viewer.boundingBox()).height;
    await page.keyboard.press("Shift+f");
    assert.ok((await viewer.boundingBox()).height > normal);
    assert.equal(await page.locator("#time").innerText(), time);
    await page.keyboard.press("Shift+f");
    await page.click("#feel-map", { position: { x: 181, y: 43 } });
    await page.click("#feel-compare");
    await page.locator(".variant-review").waitFor();
    await page.keyboard.press("Escape");
    await page.locator("#proposal-list [data-proposal]").first().waitFor();
    assert.ok(await focused(page.locator("#feel-map")));
    assert.equal(
      await page.getAttribute("#review-status", "data-pending"),
      "1",
    );
    await page.click("#instruments [data-tool=motion]");
    await button(page.locator(".motion-lab"), "Bézier").click();
    const ruler = page.getByRole("slider", { name: "Title frame ruler" });
    await ruler.focus();
    const start = Number(await ruler.getAttribute("aria-valuenow"));
    for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowRight");
    assert.equal(Number(await ruler.getAttribute("aria-valuenow")), start + 4);
    assert.ok(await focused(ruler));
    await page.click("#workspace-nav [data-name=results]");
    await button(page, "Discard edits").click();
    await page
      .locator(".result-channel")
      .filter({ has: page.getByText("X", { exact: true }) })
      .click();
    await page
      .locator('.delivery-frame[aria-label^="X "][data-frame]')
      .waitFor();
    await button(page, "Manage profiles").click();
    const active = page.locator(".accounts-destination.is-active");
    await active.waitFor();
    assert.equal(await active.getAttribute("data-channel"), "x");
    assert.equal(await page.locator(".tool-destination").innerText(), "X");
    const privacy = active.getByLabel("Privacy");
    const [value] = await privacy.selectOption({ index: 1 });
    assert.ok(
      await active.getByText("Unsaved changes", { exact: true }).isVisible(),
    );
    assert.equal(await active.locator(".ch-blockers").isVisible(), false);
    await button(page, "Add profile").click();
    await page.getByLabel("Label", { exact: true }).fill("Campaign South");
    await button(page, "Add profile").click();
    assert.equal(await privacy.inputValue(), value);
    await page.click("#return-studio");
    await button(page, "Keep editing").click();
    assert.equal(await privacy.inputValue(), value);
    await unchanged();
  },
);

test(
  "Asset declarations and cost previews remain private and warn before discarding work",
  { timeout: 60000 },
  async (t) => {
    const { page, unchanged } = await openStudio(t);
    await page.click("#instruments [data-tool=motion]");
    await page.click("#workspace-nav [data-name=rights]");
    const form = page.locator(".rights-form");
    await form.getByLabel("Provenance").fill("Recorded in our own studio");
    await form.getByLabel("Permission").selectOption("owned");
    await form.getByLabel("Supporting reference").fill("Production log 17");
    await form.getByLabel("Instagram Reels").check();
    await page.click("#return-studio");
    await button(page, "Keep editing").click();
    assert.equal(
      await form.getByLabel("Provenance").inputValue(),
      "Recorded in our own studio",
    );
    await button(form, "Add asset").click();
    await page.locator(".rights-declared .ch-asset").waitFor();
    assert.ok(await button(page, "Clear rights").isDisabled());
    assert.match(
      await page.locator(".rights-state").innerText(),
      /Not cleared/,
    );
    await page.click("#workspace-nav [data-name=costs]");
    const currency = page.getByLabel("Display currency", { exact: true });
    await currency.fill("USD");
    await button(page, "Update figures").click();
    await page
      .locator(".cost-dock-amount .cost-amount", { hasText: "USD" })
      .waitFor();
    assert.match(await page.locator(".cost-dock").innerText(), /Simulation/);
    assert.match(await page.locator(".cost-dock-label").innerText(), /Unsaved/);
    await page.click("#return-studio");
    await button(page, "Keep editing").click();
    assert.equal(await currency.inputValue(), "USD");
    await button(page, "Save assumptions").click();
    await page
      .locator(".cost-dock-label", { hasText: "Unsaved" })
      .waitFor({ state: "hidden" });
    await page.click("#return-studio");
    await page.locator("#workspace").waitFor({ state: "hidden" });
    await unchanged();
  },
);
