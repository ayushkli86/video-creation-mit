import { test } from "node:test";
import assert from "node:assert/strict";
import { studio } from "./test-server.js";
import { mkdtempSync, rmSync, readFileSync, unlinkSync } from "node:fs";
import { compareWithFile, seek } from "./compare-video.js";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createCanvas } from "@napi-rs/canvas";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { launchBrowser } from "./browser.js";
import "../src/episodes/encode.js";
import {
  dimensions,
  drawOverlay,
  titleBounds,
} from "../studio/episodes/layout.js";

async function checkType(page, episode, t) {
  const examples = [
    "Design a perfect loop",
    "Así se cierra el círculo",
    "¿Cómo crear un vídeo con tu propia voz?",
    "Cambia solo el rótulo de esta versión del vídeo y deja el sonido de la grabación original donde estaba.",
  ];
  const sample = structuredClone(episode);
  sample.cues[0].text =
    "Antes de guardar el montaje, revisa los subtítulos y la sincronía con el audio.";
  let worst = 0;
  for (const key of ["instagram", "x"]) {
    const { width, height } = dimensions(key);
    const ctx = createCanvas(width, height).getContext("2d");
    for (const text of examples) {
      sample.outputs[key].title = text;
      const localLines = [];
      ctx.fillText = (line, x, y) => localLines.push({ line, x, y });
      drawOverlay(ctx, sample, key, 0);
      const bounds = titleBounds(ctx, sample, key);
      const web = await page.evaluate(
        async ({ sample, key, width, height }) => {
          const layout = await import("/episodes/layout.js");
          const node = Object.assign(document.createElement("canvas"), {
            width,
            height,
          });
          const ctx = node.getContext("2d");
          const lines = [];
          ctx.fillText = (line, x, y) => lines.push({ line, x, y });
          layout.drawOverlay(ctx, sample, key, 0);
          return { lines, bounds: layout.titleBounds(ctx, sample, key) };
        },
        { sample, key, width, height },
      );
      assert.ok(localLines.length >= 2);
      assert.deepEqual(
        web.lines.map((l) => l.line),
        localLines.map((l) => l.line),
      );
      for (const field of ["width", "height", "x", "y"])
        worst = Math.max(worst, Math.abs(bounds[field] - web.bounds[field]));
      for (const [i, line] of localLines.entries()) {
        worst = Math.max(
          worst,
          Math.abs(line.x - web.lines[i].x),
          Math.abs(line.y - web.lines[i].y),
        );
      }
    }
  }
  assert.ok(worst <= 1, "Typography differs by " + worst + " px");
  t.diagnostic(
    "Matched line breaks and title geometry. Maximum deviation " +
      worst.toFixed(4) +
      " px.",
  );
}

test(
  "a person and an MCP client can review, protect, undo and deliver the same episode",
  { timeout: 180_000 },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "vc-studio-"));
    const client = new Client({ name: "episode-test", version: "1.0" });
    let server, browser;
    t.after(async () => {
      await browser?.close();
      await client.close();
      await server?.stop();
      rmSync(dir, { recursive: true, force: true });
    });
    server = await studio(dir);
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: ["src/mcp.js"],
        env: { ...process.env, VC_DATA: dir },
      }),
    );
    const call = (name, args = {}) =>
      client.callTool({ name, arguments: args });
    async function data(...args) {
      const r = await call(...args);
      assert.ok(!r.isError, r.content[0].text);
      return JSON.parse(r.content[0].text);
    }
    const orbit = await data("get_timeline");
    assert.equal(orbit.layers.find((l) => l.id === "title").text, "Orbit");
    const errors = [];
    let missingSource = false;
    browser = await launchBrowser();
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
    });
    page.setDefaultTimeout(15000);
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("response", (response) => {
      if (
        missingSource &&
        response.status() === 404 &&
        response.url().endsWith("/source.mp4")
      )
        return;
      if (response.status() >= 400 && response.status() !== 409)
        errors.push(response.status() + " " + response.url());
    });
    await page.goto(server.url + "/episodes?sample=loop");
    const revision = (number) =>
      page.waitForFunction(
        (r) => document.getElementById("saved").textContent === "Saved · r" + r,
        number,
      );
    await revision(1);
    await page.waitForFunction(
      () =>
        document.getElementById("source").readyState >= 2 &&
        !document.getElementById("source").seeking,
    );
    await page.evaluate(() => document.fonts.ready);
    const { id } = (await data("list_episodes")).episodes[0];
    const read = () => data("get_episode", { id });
    const original = await read();
    await checkType(page, original, t);
    assert.equal(original.source.hasAudio, true);
    assert.deepEqual(original.starts, [0, 60, 120]);
    const operation = {
      type: "edit",
      channel: "instagram",
      changes: { title: "Así se cierra el círculo", y: 0.215 },
    };
    const draft = await data("edit_episode", {
      id,
      revision: original.revision,
      operations: [operation],
    });
    await revision(2);
    assert.equal(await page.inputValue("#title"), operation.changes.title);
    for (const channel of ["youtube", "tiktok", "x"])
      assert.deepEqual(original.outputs[channel], draft.outputs[channel]);
    assert.ok(
      (await call("edit_episode", { id, revision: 1, operations: [operation] }))
        .isError,
    );
    await page.click("#compare");
    await page.getByText("[0, 90)", { exact: true }).waitFor();
    assert.equal(await page.getByText("Unchanged", { exact: true }).count(), 3);
    assert.ok(await page.locator("#before").isVisible());
    for (const frame of [0, 45, 89, 90, 120, 239]) {
      const preview = async (revision) => {
        const r = await call("preview_episode_frame", {
          id,
          revision,
          channel: "instagram",
          frame,
        });
        assert.equal(r.content[0].mimeType, "image/png");
        return r.content[0].data;
      };
      assert.equal(
        (await preview(1)) === (await preview(2)),
        frame >= 90,
        "MCP changed outside the title interval at " + frame,
      );
      await seek(page, frame);
      const same = await page.evaluate(
        () =>
          document.getElementById("before").toDataURL() ===
          document.getElementById("viewer").toDataURL(),
      );
      assert.equal(same, frame >= 90, "Unexpected A/B image at " + frame);
    }
    await page.click("#compare");
    await page.click("[data-tab=edit]");
    await page.click("#undo");
    await revision(3);
    assert.deepEqual((await read()).outputs, original.outputs);
    await page.click("#redo");
    await revision(4);
    assert.deepEqual((await read()).outputs, draft.outputs);
    await seek(page, 0);
    const box = await page.locator("#viewer").boundingBox();
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.215);
    await page.mouse.down();
    await page.mouse.move(
      box.x + box.width * 0.52,
      box.y + box.height * 0.245,
      { steps: 5 },
    );
    await page.mouse.up();
    await revision(5);
    assert.ok((await read()).outputs.instagram.y > 0.23);
    await page.click("#approve");
    await revision(6);
    const approved = await read();
    assert.ok(approved.outputs.instagram.approved);
    for (const op of [
      operation,
      { type: "cut", opening: 1 },
      { type: "captions", cues: [] },
      { type: "approve", channel: "instagram", approved: false },
    ]) {
      const result = await call("edit_episode", {
        id,
        revision: approved.revision,
        operations: [op],
      });
      assert.ok(result.isError);
    }
    assert.deepEqual(await read(), approved);

    // Simulate an agent save while the human is typing. A stale write must prompt.
    await page.click("#channels [data-channel=x]");
    await page.fill("#post", "My local copy");
    const remote = await data("edit_episode", {
      id,
      revision: 6,
      operations: [
        { type: "edit", channel: "tiktok", changes: { post: "Agent copy" } },
      ],
    });
    await page.locator("#post").blur();
    await page.getByText("Another editor saved first").waitFor();
    assert.equal((await read()).revision, remote.revision);
    await page.getByText("Apply my changes to r7").click();
    await revision(8);
    const merged = await read();
    assert.equal(merged.outputs.x.post, "My local copy");
    assert.equal(merged.outputs.tiktok.post, "Agent copy");
    assert.deepEqual(merged.outputs.instagram, approved.outputs.instagram);

    await page.click("#channels [data-channel=instagram]");
    await page.click("#export");
    await page.getByText("Select all", { exact: true }).click();
    await page.getByText("Export 4 videos", { exact: true }).click();
    await page
      .locator("dialog a[download][href$='download.zip']")
      .first()
      .waitFor({ timeout: 100000 });
    const download = page.waitForEvent("download");
    await page.getByText("Download ZIP").first().click();
    const zip = await download;
    assert.equal(await zip.failure(), null);
    const bytes = readFileSync(await zip.path());
    for (const key of ["instagram", "youtube", "tiktok", "x"])
      for (const name of [
        "video.mp4",
        "cover.jpg",
        "captions.srt",
        "post.txt",
        "manifest.json",
      ])
        assert.ok(bytes.includes(Buffer.from(key + "/" + name)));
    const hrefs = await page
      .locator("dialog a[download][href$='video.mp4']")
      .evaluateAll((nodes) => nodes.map((n) => n.href));
    assert.equal(hrefs.length, 4);
    const check = page.locator(".quality-playback").first();
    await check.locator("summary").click();
    await check.getByRole("button", { name: "Verify files" }).click();
    await check.getByText("All four files match", { exact: false }).waitFor();
    await page.click("#dismiss");
    for (const key of ["instagram", "x"]) {
      await page.click("#channels [data-channel=" + key + "]");
      const result = await fetch(
        hrefs.find((path) => path.endsWith("/" + key + "/video.mp4")),
      );
      assert.ok(result.ok);
      await compareWithFile(
        page,
        Buffer.from(await result.arrayBuffer()),
        key === "instagram" ? [0, 45, 89, 90, 120, 239] : [0, 120, 239],
        dir,
        key,
        t,
      );
    }

    await page.click("[data-opening='1']");
    await page.getByText("Cancel", { exact: true }).click();
    assert.deepEqual(await read(), merged);
    await page.click("[data-opening='1']");
    await page.getByText("Reopen and edit").click();
    await revision(9);
    assert.equal(await page.inputValue("#in"), "60");
    assert.equal((await read()).outputs.instagram.approved, false);
    await page.click("[data-tab=review]");
    await page.selectOption("#history", "8");
    await page.waitForFunction(() =>
      document
        .getElementById("before-label")
        .textContent.startsWith("Before · r8"),
    );
    await page.click("#restore");
    await page.getByText("Restore revision", { exact: true }).click();
    await revision(10);
    assert.deepEqual((await read()).outputs, merged.outputs);
    await page.click("[data-tab=captions]");
    await page.locator("#cue-list .cue").first().click();
    await page.fill("dialog textarea", "A corrected line.");
    await page.getByText("Save caption").click();
    await page.getByText("Reopen and edit").click();
    await revision(11);
    assert.equal((await read()).cues[0].text, "A corrected line.");
    await page.click("#undo");
    await revision(12);
    assert.deepEqual((await read()).cues, merged.cues);
    const saved = await read();
    assert.ok(saved.outputs.instagram.approved);
    const request = {
      id,
      revision: saved.revision,
      channel: "instagram",
      changes: { y: 0.14 },
      limit: 90,
      reason: "Move the title above the subject.",
    };
    assert.ok(
      (await call("propose_episode_title", { ...request, limit: 89 })).isError,
    );
    const proposed = await data("propose_episode_title", request);
    assert.equal(proposed.id, id);
    assert.deepEqual(await read(), saved);
    for (const frame of [0, 45, 89, 90, 239]) {
      const args = {
        id,
        revision: saved.revision,
        channel: "instagram",
        frame,
      };
      const plain = await call("preview_episode_frame", args);
      const alternative = await call("preview_episode_frame", {
        ...args,
        proposalId: proposed.proposalId,
      });
      assert.ok(!alternative.isError, alternative.content[0].text);
      assert.equal(
        plain.content[0].data === alternative.content[0].data,
        frame >= 90,
      );
    }
    await page.click("[data-tab=review]");
    await page.getByText(request.reason).click();
    const use = page.getByText("Use this variant");
    for (const f of [0, 45, 89, 90, 239]) {
      await page.getByText("f" + f, { exact: true }).click();
      await page.waitForFunction(
        () => !document.querySelector("dialog .primary").disabled,
      );
      const equal = await page
        .locator("dialog canvas")
        .evaluateAll(([a, b]) => a.toDataURL() === b.toDataURL());
      assert.equal(equal, f >= 90);
    }
    await use.click();
    await revision(13);
    const accepted = await read();
    const { approval: originalApproval, ...priorDraft } =
      saved.outputs.instagram;
    assert.equal(originalApproval.by, "local");
    assert.deepEqual(accepted.outputs.instagram, {
      ...priorDraft,
      approved: false,
      y: 0.14,
    });
    for (const key of ["x", "youtube", "tiktok"])
      assert.deepEqual(saved.outputs[key], accepted.outputs[key]);
    await page.click("#undo");
    await revision(14);
    assert.deepEqual((await read()).outputs, saved.outputs);
    await page.click("[data-tab=edit]");
    await page.click("#variant");
    await page
      .getByLabel("Opening title", { exact: true })
      .filter({ visible: true })
      .last()
      .fill("An alternate title");
    await page.getByText("Compare variant").click();
    await page.getByText("Dismiss proposal").click();
    await page.waitForSelector("#proposal-section", { state: "hidden" });
    assert.equal((await read()).revision, 14);
    await page.click("#plan");
    const plan = page.locator("dialog input");
    for (const [index, text] of [
      "Editar un vídeo",
      "Creadores",
      "La versión recuperada",
    ].entries())
      await plan.nth(index).fill(text);
    await page.selectOption("dialog select", "es");
    await page.getByText("Create outline").click();
    assert.match(
      await page.locator("dialog pre").textContent(),
      /La versión recuperada/,
    );
    await page.click("#dismiss");
    await page.click("#agent");
    assert.match(
      await page.locator("dialog pre").textContent(),
      /propose_episode_title/,
    );
    await page.click("#dismiss");
    // Remove only this test's proxy and recover from the immutable imported copy.
    const source = join(dir, "episodes", id, "source.mp4");
    const backup = readFileSync(source);
    missingSource = true;
    unlinkSync(source);
    await page.reload();
    await page.getByText("Recover from original").click();
    await page.waitForFunction(
      () =>
        document.getElementById("source").readyState >= 2 &&
        !document.getElementById("dialog").open,
    );
    missingSource = false;
    assert.ok(backup.equals(readFileSync(source)));
    assert.equal((await read()).revision, 14);
    await page.click("#channels [data-channel=x]");
    await page.click("#compare");
    for (const [width, height] of [
      [1280, 720],
      [1024, 768],
      [768, 850],
      [390, 844],
      [320, 640],
    ]) {
      await page.setViewportSize({ width, height });
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        "Horizontal overflow at " + width,
      );
      assert.ok((await page.locator("#viewer").boundingBox()).height > 100);
    }
    await page.click("#library-toggle");
    await page.locator("#file").setInputFiles("examples/loop.mp4");
    await revision(0);
    assert.equal((await data("list_episodes")).episodes.length, 2);
    assert.deepEqual(await data("get_timeline"), orbit);
    assert.deepEqual(errors, []);
  },
);
