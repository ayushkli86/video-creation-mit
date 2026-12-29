import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspectDelivery } from "../src/episodes/quality.js";
import { cutChecks } from "../studio/episodes/quality.js";

const episode = () => ({
  starts: [0],
  opening: 0,
  end: 90,
  source: { hasAudio: false },
  cues: [
    { start: 0, end: 20, text: "Outside" },
    { start: 20, end: 50, text: "Read this." },
    { start: 62, end: 90, text: "Stop." },
  ],
  outputs: {
    instagram: {
      range: { start: 20, end: 90 },
      captions: false,
      title: "Opening",
      titleFrames: 5,
    },
  },
});

test("pace checks include SRT, clip to trims and keep jumps on retained source frames", () => {
  const ep = episode();
  ep.skips = [
    { start: 22, end: 42 },
    { start: 52, end: 58 },
  ];
  const before = structuredClone(ep);
  const pace = cutChecks(ep, "instagram");
  assert.equal(pace.lines, 2);
  assert.equal(pace.frames, 44);
  assert.equal(pace.burnedIn, false);
  assert.equal(pace.issueCount, 2);
  assert.equal(pace.issues[0].kind, "title");
  assert.deepEqual(pace.issues[1], {
    kind: "caption",
    line: 1,
    start: 0,
    end: 10,
    sourceStart: 20,
    targetFrames: 19,
  });
  assert.deepEqual(ep, before);
  ep.outputs.instagram.titleFrames = 0;
  ep.skips = [{ start: 62, end: 83 }];
  assert.deepEqual(cutChecks(ep, "instagram").issues, [
    {
      kind: "caption",
      line: 2,
      start: 42,
      end: 49,
      sourceStart: 83,
      targetFrames: 10,
    },
  ]);
  ep.skips = [];
  assert.equal(cutChecks(ep, "instagram").issueCount, 0);
});

test("the final MP4 scan detects black or frozen intervals, true peaks and silence, without leaking a filename", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "vc-scan-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const ep = episode(),
    path = join(dir, "test.mp4");
  const check = async (video, audio) => {
    execFileSync("ffmpeg", [
      "-nostdin",
      "-y",
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      video + "=s=320x180:r=30:d=2",
      ...(audio ? ["-f", "lavfi", "-i", audio, "-c:a", "aac"] : []),
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-t",
      "2",
      path,
    ]);
    ep.source.hasAudio = !!audio;
    return inspectDelivery(ep, "instagram", path);
  };
  const still = await check("color");
  assert.equal(still.media.frames, 60);
  assert.equal(still.media.audio, null);
  assert.ok(
    still.media.issues.some((f) => f.kind === "duration" && f.expected === 70),
  );
  for (const name of ["black", "still"])
    assert.ok(
      still.media.issues.some(
        (f) => f.kind === name && f.start === 0 && f.end >= 59,
      ),
    );
  assert.ok(!JSON.stringify(still).includes(dir));
  ep.outputs.instagram.range.end = 80;
  const loud = await check("testsrc2", "aevalsrc=sin(440*2*PI*t):s=48000:d=2");
  assert.ok(loud.media.audio.truePeakDb > -1);
  assert.ok(Number.isFinite(loud.media.audio.lufs));
  assert.deepEqual(loud.media.issues, [{ kind: "headroom" }]);
  const quiet = await check("testsrc2", "anullsrc=r=48000:cl=stereo:d=2");
  assert.deepEqual(quiet.media.issues, [{ kind: "silent" }]);
  assert.equal(quiet.media.audio.truePeakDb, null);
  assert.equal(
    (await inspectDelivery(ep, "instagram", path + ".gone")).media,
    null,
  );
  await assert.rejects(
    inspectDelivery(ep, "instagram", path, AbortSignal.abort()),
    { name: "AbortError" },
  );
});
