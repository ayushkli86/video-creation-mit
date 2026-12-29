import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  appendFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { openWorkspace } from "../src/workspace/db.js";

test(
  "the queue survives a stopped worker, retries the original revision and exposes complete packages only",
  { timeout: 30000 },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "vc-queue-"));
    process.env.VC_DATA = dir;
    const { createEpisode, episodeDir, editEpisode } =
      await import("../src/episodes/store.js");
    const {
      bootExports,
      cancelExport,
      deliveries,
      deliveryFile,
      verifyExport,
      retryExport,
      startExport,
    } = await import("../src/episodes/jobs.js");
    const id = randomUUID(),
      folder = episodeDir(id);
    mkdirSync(folder);
    execFileSync("ffmpeg", [
      "-v",
      "error",
      "-nostdin",
      "-f",
      "lavfi",
      "-i",
      "testsrc=size=320x240:rate=30:duration=0.4",
      "-pix_fmt",
      "yuv420p",
      "-c:v",
      "libx264",
      join(folder, "source.mp4"),
    ]);
    const ep = createEpisode(id, "Original", {
      name: "Take.mp4",
      width: 320,
      height: 240,
      frames: 12,
      hasAudio: false,
      peaks: [],
    });
    // Stop synchronously after a durable enqueue and before the encoder returns.
    const source = [
      "import {openWorkspace} from './src/workspace/db.js'",
      "import {readEpisode} from './src/episodes/store.js'",
      "import {bootExports,startExport} from './src/episodes/jobs.js'",
      "import {writeSync} from 'node:fs'",
      "bootExports(openWorkspace(process.env.VC_DATA))",
      "const episode=readEpisode(process.env.TEST_ID)",
      "const work=[['instagram'],['x'],['tiktok']].map(ch=>startExport(episode,ch))",
      "writeSync(1,JSON.stringify(work))",
      "process.exit(0)",
    ].join(";\n");
    const [cut, later, removed] = JSON.parse(
      execFileSync(process.execPath, ["--input-type=module", "-e", source], {
        env: { ...process.env, TEST_ID: id },
        stdio: "pipe",
      }).toString(),
    );
    assert.equal(cut.status, "rendering");
    assert.equal(later.status, "queued");
    const db = openWorkspace(dir);
    t.after(() => {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    });
    editEpisode(id, ep.revision, [
      {
        type: "edit",
        channel: "instagram",
        changes: { title: "Different draft" },
      },
    ]);
    bootExports(db);
    const state = (job) => deliveries(id).find((row) => row.id === job.id);
    assert.equal(state(cut).status, "interrupted");
    assert.throws(
      () => deliveryFile(id, cut.id, "instagram", "video.mp4"),
      /unavailable/,
    );
    assert.equal(state(later).status, "rendering");
    assert.equal(startExport(ep, ["x"]).id, later.id);
    assert.throws(() => cancelExport(randomUUID(), removed.id), /no longer/);
    cancelExport(id, removed.id);
    assert.equal(state(removed).status, "cancelled");
    const retry = retryExport(id, cut.id);
    assert.equal(retry.status, "queued");
    assert.equal(retry.revision, 0);
    assert.equal(retryExport(id, cut.id).id, retry.id);
    for (
      let i = 0;
      i < 200 && ["queued", "rendering"].includes(state(retry).status);
      i++
    )
      await delay(50);
    assert.equal(state(later).status, "complete");
    assert.equal(state(retry).status, "complete");
    const manifest = JSON.parse(
      readFileSync(
        deliveryFile(id, retry.id, "instagram", "manifest.json"),
        "utf8",
      ),
    );
    assert.equal(manifest.output.title, "Original");
    assert.equal(manifest.revision, 0);
    assert.match(manifest.evidence.sourceSha256, /^[0-9a-f]{64}$/);
    assert.equal(
      (await verifyExport(id, retry.id, "instagram")).videoSha256,
      manifest.evidence.sha256["video.mp4"],
    );
    appendFileSync(
      deliveryFile(id, retry.id, "instagram", "video.mp4"),
      "replacement",
    );
    await assert.rejects(
      verifyExport(id, retry.id, "instagram"),
      /video.mp4 differs/,
    );
    appendFileSync(
      deliveryFile(id, retry.id, "instagram", "manifest.json"),
      " ",
    );
    await assert.rejects(
      verifyExport(id, retry.id, "instagram"),
      /manifest has changed/,
    );
    assert.equal(db.read("renders", retry.id).value.job.status, "complete");
    assert.throws(() => retryExport(id, later.id), /unfinished/);
    assert(
      !readdirSync(join(folder, "deliveries")).some((name) =>
        name.startsWith(".working-"),
      ),
    );
  },
);
