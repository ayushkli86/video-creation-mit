// Capture the real editing controls in a fresh, empty local studio. No profile,
// saved project, third-party site or recording is read by this production.
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { studio } from "../../scripts/test-server.js";
import { launchBrowser } from "../../scripts/browser.js";

const dir = process.argv[2];
if (!dir) throw Error("Provide a scratch directory for the software film.");
mkdirSync(dir, { recursive: true });
const scratch = mkdtempSync(join(tmpdir(), "vc-capture-"));
const server = await studio(scratch);
let browser;
try {
  browser = await launchBrowser();
  const page = await browser.newPage({
    viewport: { width: 1190, height: 890 },
    locale: "en-US",
    deviceScaleFactor: 3,
    reducedMotion: "reduce",
  });
  await page.route("**/*", (route) =>
    route
      .request()
      .url()
      .startsWith(server.url + "/")
      ? route.continue()
      : route.abort(),
  );
  await page.goto(server.url + "/home");
  await page.waitForSelector("#contents .tile");
  page.setDefaultTimeout(7500);
  const get = (selector) => page.locator(selector);
  const ready = () =>
    page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all(
        [...document.querySelectorAll("img")]
          .filter((img) => img.offsetWidth)
          .map((i) => i.decode()),
      );
    });
  async function take(id, locator) {
    await locator.screenshot({
      path: join(dir, id + ".png"),
      animations: "disabled",
      caret: "hide",
    });
  }
  async function capturePreview(id) {
    await page.waitForFunction(
      () =>
        document.querySelector(".board-monitor")?.getAttribute("aria-busy") ===
          "false" &&
        document.querySelector(".scene-screen canvas").toDataURL().length >
          180000,
    );
    const png = await page
      .locator(".scene-screen canvas")
      .evaluate((canvas) => canvas.toDataURL().split(",")[1]);
    writeFileSync(join(dir, id + ".png"), Buffer.from(png, "base64"));
  }
  const input = "Un día distinto.",
    title = "Órbita";
  await ready();
  await take("wordmark", get(".wordmark"));
  await page.setViewportSize({ width: 442, height: 1050 });
  await get("#request").focus();
  const carets = [];
  for (let n = 0; n <= input.length; n++) {
    await get("#request").fill(input.slice(0, n));
    await take("write" + n, get("#brief"));
    carets.push(
      await get("#request").evaluate((input) => {
        const c = document.createElement("canvas").getContext("2d");
        const s = getComputedStyle(input);
        c.font = [s.fontWeight, s.fontSize, s.fontFamily].join(" ");
        c.letterSpacing = s.letterSpacing;
        return (
          devicePixelRatio *
          (input.getBoundingClientRect().left -
            input.parentNode.getBoundingClientRect().left +
            parseFloat(s.paddingLeft) +
            c.measureText(input.value).width +
            2)
        );
      }),
    );
  }
  await get("#from-script").hover();
  await take("start", get("#from-script"));
  await get("#from-script").click();
  await get(".shot-strip").waitFor();
  await page.setViewportSize({ width: 1120, height: 890 });
  await page.mouse.move(1, 1);
  await page.selectOption('[aria-label="Film style"]', "architecture");
  await get(".story-look input").fill(title);
  await ready();
  for (const [id, clip] of [
    ["select", "Signal Bloom"],
    ["horizon", "Horizon"],
  ]) {
    const picker = get(".preview-grid");
    await picker.getByRole("button", { name: clip, exact: true }).click();
    await page.mouse.move(1, 1);
    await ready();
    await take(id, picker);
    await capturePreview(id + "Preview");
  }
  const bounds = async (sel) => get(sel).boundingBox();
  const control = await bounds('.preview-grid button[title="Horizon"]');
  const grid = await bounds(".preview-grid");
  const target = [
    (control.x + control.width * 0.5 - grid.x) / grid.width,
    (control.y + control.height * 0.42 - grid.y) / grid.height,
  ];
  await page.setViewportSize({ width: 365, height: 1220 });
  const textarea = get(".rough-fields textarea");
  const box = textarea.locator("..");
  await textarea.focus();
  await take("line", box);
  await textarea.selectText();
  await take("highlight", box);
  for (let n = 1; n <= title.length; n++) {
    await textarea.fill(title.slice(0, n));
    await take("edit" + n, box);
    await capturePreview("text" + n);
  }
  await page.setViewportSize({ width: 1120, height: 890 });
  await ready();
  // Capture the preview, including its type animation and moving playhead,
  // by scrubbing each source frame through the editor, never wall-clock time.
  const scrub = get(".board-transport input");
  await page.waitForFunction(
    () =>
      document.querySelector(".board-monitor")?.getAttribute("aria-busy") ===
        "false" &&
      document.querySelector(".scene-screen canvas").toDataURL().length >
        220000,
  );
  await take("monitor", get(".rough-preview"));
  const player = await bounds(".rough-preview"),
    screen = await bounds(".scene-screen canvas");
  const relative = (el) => [
    (el.x - player.x) / player.width,
    (el.y - player.y) / player.height,
    el.width / player.width,
    el.height / player.height,
  ];
  const play = relative(await bounds('[aria-label="Play scene"]'));
  const bar = relative(await bounds(".board-transport"));
  const layout = { target, play, bar, carets, screen: relative(screen) };
  writeFileSync(join(dir, "layout.json"), JSON.stringify(layout, null, 2));
  for (let frame = 0; frame < 67; frame++) {
    await scrub.evaluate((input, frame) => {
      input.value = frame;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }, frame);
    await page.waitForFunction((frame) => {
      const [m, s, f] = document
        .querySelector(".board-transport output")
        .textContent.split(":")
        .map(Number);
      return (
        (m * 60 + s) * 30 + f === frame &&
        document.querySelector(".board-monitor").getAttribute("aria-busy") ===
          "false"
      );
    }, frame);
    const png = await page
      .locator(".scene-screen canvas")
      .evaluate((canvas) => canvas.toDataURL().split(",")[1]);
    if (png.length < 220000)
      throw Error(`Missing decoded image at frame ${frame}.`);
    writeFileSync(
      join(dir, "orbit" + frame + ".png"),
      Buffer.from(png, "base64"),
    );
    if (frame < 18) await take("bar" + frame, get(".board-transport"));
  }
} finally {
  await browser?.close();
  await server.stop();
  rmSync(scratch, { recursive: true, force: true });
}
