import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { calculate, defaults, handle } from "../src/workspace/costs.js";
import { openWorkspace } from "../src/workspace/db.js";

const NOW = "2026-12-27T13:53:00.000Z";
const owner = { id: "owner-1", role: "owner" };
const editor = { id: "editor-1", role: "editor" };
const reviewer = { id: "reviewer-1", role: "reviewer" };

function episode(overrides = {}) {
  return {
    id: randomUUID(),
    revision: 0,
    name: "Demo",
    source: {
      name: "sample.mp4",
      width: 1280,
      height: 720,
      frames: 9000,
      hasAudio: true,
      peaks: [0, 0.8],
    },
    starts: [0, 30, 60],
    opening: 0,
    end: 9000,
    cues: [],
    outputs: {
      tiktok: { approved: true },
      youtube: { approved: false },
      x: { approved: true },
      instagram: { approved: false },
    },
    ...overrides,
  };
}

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "vc-costs-"));
  const db = openWorkspace(join(root, "data"));
  t.after(() => {
    db.close();
    rmSync(root, { recursive: true, force: true });
  });
  return db;
}

function ctx(db, extra = {}) {
  return {
    action: "read",
    input: {},
    episode: episode(),
    actor: owner,
    db,
    now: NOW,
    ...extra,
  };
}

test("report arithmetic for one episode, twelve episodes and three retries", () => {
  const base = calculate(defaults, episode());
  assert.equal(base.ai.perPassUsd, 0.08);
  assert.equal(base.ai.perEpisodeUsd, 0.08);
  assert.equal(base.ai.monthUsd, 0.96);
  assert.equal(base.ai.ceilingUsd, 3);
  assert.equal(base.capacity.transcription.assumed.used, 60);
  assert.equal(base.capacity.output.assumed.used, 48);

  const retried = calculate({ ...defaults, retriesPerEpisode: 3 }, episode());
  assert.equal(retried.passes, 4);
  assert.equal(retried.ai.monthUsd, 3.84);
  assert.equal(retried.ai.estimate.over, true);
  assert.match(retried.warnings.join(" "), /exceeds the 3 USD ceiling/);

  const haiku = calculate(
    { ...defaults, inputRateUsd: 0.1, outputRateUsd: 0.5 },
    episode(),
  );
  assert.equal(haiku.ai.perEpisodeUsd, 0.004);
  assert.equal(haiku.ai.monthUsd, 0.048);
});

test("managed 19 and 29 euro fees are compared with the whole hosted team cost", () => {
  const result = calculate(defaults, episode());
  const shared = {
    infraEur: 17,
    storageEur: 4.19,
    aiEur: 0.96,
    supportEur: 60,
    onboardingEur: 10,
    supportMinutes: 0,
    source: "assumption",
  };
  assert.deepEqual(result.contribution["managed-19"], {
    ...shared,
    feeEur: 19,
    collectionEur: 0.67,
    contributionEur: -73.82,
    beforeSupportEur: -13.82,
    horizonContributionEur: -111.14,
  });
  assert.deepEqual(result.contribution["managed-29"], {
    ...shared,
    feeEur: 29,
    collectionEur: 0.89,
    contributionEur: -64.04,
    beforeSupportEur: -4.04,
    horizonContributionEur: -101.36,
  });
  assert.match(
    result.warnings.join(" "),
    /29 EUR fee does not cover the hosted team cost in month 1/,
  );
  assert.equal(result.modes["managed-19"].month, 19);
  assert.equal(result.modes["managed-29"].month, 29);
  assert.equal(result.modes.local.extraApi, 0);
  assert.equal(result.modes.local.planSpendLabel, "Plan spend unknown");
  assert.equal(result.selected.approvedThisEpisode, 2);
});

test("known charges override assumptions and unknown plan spend stays unknown", () => {
  const assumptions = structuredClone(defaults);
  assumptions.localEquipment = 10;
  assumptions.known.personalPlan = 20;
  assumptions.known.localEquipment = 12;
  assumptions.approvedPerMonth = 4;
  assumptions.otherMonthly = 8;
  assumptions.otherPerEpisode = 1;
  assumptions.scenario = "local";
  const result = calculate(assumptions, episode());
  assert.equal(result.modes.local.sources.personalPlan, "known");
  assert.equal(result.modes.local.sources.equipment, "known");
  assert.equal(result.modes.local.month, 12 + 20 + 8 + 12);
  assert.equal(result.selected.effectivePerApproved, 13);
  assert.equal(result.modes.local.complete, false);
  assert.ok(result.modes.local.unknown.includes("electricity"));
});

test("currency conversion and capacity warnings stay labelled as estimates", () => {
  const assumptions = structuredClone(defaults);
  assumptions.currency = "USD";
  assumptions.eurToCurrency = 1.1;
  assumptions.usdToCurrency = 1;
  assumptions.episodesPerMonth = 16;
  assumptions.known.storageGb = 21;
  const result = calculate(assumptions, episode());
  assert.equal(result.modes["managed-19"].month, 20.9);
  assert.equal(result.capacity.output.assumed.used, 64);
  assert.equal(result.capacity.output.assumed.over, true);
  assert.equal(result.capacity.storage.over, true);
  assert.match(result.warnings.join(" "), /output minutes exceed/);
  assert.match(result.warnings.join(" "), /storage exceeds/);
});

test("owner can persist assumptions and preview without writing", async (t) => {
  const db = fixture(t);
  const ep = episode();
  const first = await handle(ctx(db, { episode: ep }));
  assert.equal(first.version, 0);
  assert.equal(first.assumptions.fees.managed29Eur, 29);
  assert.equal(db.read("costs", "global").version, 0);

  const next = structuredClone(defaults);
  next.retriesPerEpisode = 3;
  next.currency = "USD";
  const preview = await handle(
    ctx(db, { action: "preview", input: { assumptions: next }, episode: ep }),
  );
  assert.equal(preview.computed.ai.monthUsd, 3.84);
  assert.equal(db.read("costs", "global").version, 0);

  const saved = await handle(
    ctx(db, {
      action: "save",
      input: { version: 0, assumptions: next },
      episode: ep,
    }),
  );
  assert.equal(saved.version, 1);
  assert.equal(saved.assumptions.retriesPerEpisode, 3);
  const again = await handle(ctx(db, { episode: ep }));
  assert.equal(again.version, 1);
  assert.equal(again.computed.ai.monthUsd, 3.84);
  assert.equal(again.updatedAt, NOW);
});

test("rejects editors, reviewers, stale versions and invalid assumptions", async (t) => {
  const db = fixture(t);
  const ep = episode();
  await assert.rejects(() => handle(ctx(db, { actor: editor, episode: ep })), {
    httpStatus: 403,
  });
  await assert.rejects(
    () => handle(ctx(db, { actor: reviewer, episode: ep })),
    { httpStatus: 403 },
  );
  await assert.rejects(() =>
    handle(
      ctx(db, {
        action: "save",
        input: { assumptions: defaults },
        episode: ep,
      }),
    ),
  );
  await handle(
    ctx(db, {
      action: "save",
      input: { version: 0, assumptions: defaults },
      episode: ep,
    }),
  );
  await assert.rejects(
    () =>
      handle(
        ctx(db, {
          action: "save",
          input: { version: 0, assumptions: defaults },
          episode: ep,
        }),
      ),
    { httpStatus: 409 },
  );

  const bad = [
    { ...defaults, currency: "eur" },
    { ...defaults, usdToCurrency: 0 },
    { ...defaults, inputTokens: -1 },
    { ...defaults, retriesPerEpisode: 1.5 },
    { ...defaults, scenario: "cloud" },
    { ...defaults, known: { ...defaults.known, personalPlan: -4 } },
    { ...defaults, extra: true },
  ];
  for (const assumptions of bad) {
    await assert.rejects(() =>
      handle(
        ctx(db, { action: "preview", input: { assumptions }, episode: ep }),
      ),
    );
  }
  await assert.rejects(() =>
    handle(ctx(db, { action: "bill", input: {}, episode: ep })),
  );
  await assert.rejects(() =>
    handle(ctx(db, { input: { path: "/tmp" }, episode: ep })),
  );
});
test("managed pilot rehearsal handles duplicate payments, failed renewals and the download window without an external service", async () => {
  const { simulatePlan, pilotSequence } =
    await import("../studio/workspace/allowance.js");
  const events = pilotSequence(defaults, calculate(defaults, episode()));
  const run = (items) => simulatePlan(defaults.allowances, items);
  const two = run(events.slice(0, 2));
  assert.equal(two.remaining.ai, 2920000);
  assert.deepEqual(run(events.slice(0, 4)).remaining, two.remaining);
  assert.equal(run(events.slice(0, 5)).remaining.ai, 3000000);
  const report = run(events);
  assert.deepEqual(
    report.history.map((e) => e.status),
    [
      "renewed",
      "counted",
      "duplicate",
      "free download",
      "renewed",
      "jobs paused",
      "paused",
      "free download",
      "download window closed",
    ],
  );
  assert.equal(report.state, "failed");
  assert.equal(report.remaining.ai, 3000000);
  assert.equal(report.remaining.output, 60 * 1800);
  assert.equal(
    run([...events, { ...events[0], id: "replayed" }]).state,
    "failed",
  );
  assert.equal(
    run([...events.slice(0, 2), { ...events[0], id: "another" }]).remaining.ai,
    2920000,
  );
  const limited = simulatePlan({ ...defaults.allowances, aiUsd: 0.01 }, events);
  assert.equal(limited.history[1].status, "ai limit");
  assert.deepEqual(limited.used, { ai: 0, speech: 0, output: 0 });
});
