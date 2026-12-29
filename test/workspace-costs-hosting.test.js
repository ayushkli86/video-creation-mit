import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { calculate, defaults, handle } from "../src/workspace/costs.js";
import { openWorkspace } from "../src/workspace/db.js";

const NOW = "2026-12-28T12:00:00.000Z";
const episode = { id: randomUUID(), outputs: {} };
const owner = { id: "owner-1", role: "owner" };

function assume(hosting = {}, extra = {}) {
  return {
    ...structuredClone(defaults),
    ...extra,
    hosting: { ...defaults.hosting, ...hosting },
  };
}

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "vc-costs-hosting-"));
  const db = openWorkspace(join(root, "data"));
  t.after(() => {
    db.close();
    rmSync(root, { recursive: true, force: true });
  });
  const call = (action, input = {}) =>
    handle({ action, input, episode, actor: owner, db, now: NOW });
  return { db, call };
}

// A record as saved before the hosted team model existed.
function legacy(fees = {}) {
  const { hosting, ...old } = structuredClone(defaults);
  Object.assign(old.fees, fees);
  return old;
}

test("reference scenario: month 1 and 12, break-even fee and both onboarding billings", () => {
  const { team, contribution } = calculate(defaults, episode);
  const [first, last] = [team.months[0], team.months.at(-1)];
  assert.equal(team.newStorageGb, 23.4);
  assert.equal(team.encodedMinutes, 144);
  assert.equal(team.months.length, 12);
  assert.equal(first.storedGb, 23.4);
  assert.equal(last.storedGb, 280.8);
  assert.equal(first.totalEur, 92.15);
  assert.equal(last.totalEur, 129.48);
  assert.equal(first.breakEvenFeeEur, 94.48);
  assert.equal(last.breakEvenFeeEur, 132.64);
  assert.equal(contribution["managed-29"].storageEur, 4.19);
  assert.equal(first.perApprovedVideoEur, null);
  assert.equal(team.onboardingFeeEur, null);

  const apart = calculate(assume({ onboardingMode: "separate" }), episode);
  assert.equal(apart.team.months[0].onboardingEur, 0);
  assert.equal(apart.team.months[0].totalEur, 82.15);
  assert.equal(apart.team.onboardingFeeEur, 122.96);
  assert.equal(apart.contribution["managed-29"].beforeSupportEur, 5.96);
  assert.equal(apart.contribution["managed-29"].supportMinutes, 11.9);
});

test("cost arithmetic matches an independent integer calculation", () => {
  // Money is held in units of 1e-11 EUR. One cent is 1e9 units.
  const CENT = 1_000_000_000n;
  const nearest = (n, d) => (2n * n + d) / (2n * d);
  let seed = 7;
  const pick = (max) => (seed = (seed * 48271) % 2147483647) % (max + 1);

  for (let run = 0; run < 200; run++) {
    const episodes = pick(40);
    const outputs = pick(4);
    const minutes = pick(3);
    const tokensIn = pick(90000);
    const tokensOut = pick(20000);
    const [rateIn, rateOut, retries] = [pick(9), pick(30), pick(3)];
    const mb = [pick(2000), pick(900), pick(3000)];
    const retention = run % 2 ? 1 + pick(14) : null;
    const [diskMicro, headroomPct, copies] = [pick(90000), pick(60), pick(6)];
    const [backupMicro, transferMicro] = [pick(30000), pick(30000)];
    const downloadGb = pick(400);
    const [serverCents, monitorCents] = [pick(9000), pick(900)];
    const [renders, computeMicro] = [pick(5), pick(20000)];
    const [hours, hourCents] = [pick(8), pick(9000)];
    const onboardingMonths = 1 + pick(17);
    const onboardingCents = pick(2000) * onboardingMonths;
    const amortized = pick(1) === 1;
    const approved = 1 + pick(60);
    const ratePerMille = pick(80);
    const fixedCents = pick(60);

    const assumptions = assume(
      {
        sourceMbPerEpisode: mb[0],
        workingMbPerEpisode: mb[1],
        deliveryMbPerEpisode: mb[2],
        retentionMonths: retention,
        horizonMonths: 15,
        diskEurPerGb: diskMicro / 1e6,
        diskHeadroomRate: headroomPct / 100,
        backupCopies: copies,
        backupEurPerGb: backupMicro / 1e6,
        downloadGbPerMonth: downloadGb,
        transferEurPerGb: transferMicro / 1e6,
        serverEur: serverCents / 100,
        monitoringEur: monitorCents / 100,
        rendersPerEpisode: renders,
        computeEurPerEncodedMinute: computeMicro / 1e6,
        supportHoursPerMonth: hours,
        supportEurPerHour: hourCents / 100,
        onboardingEur: onboardingCents / 100,
        onboardingMode: amortized ? "amortized" : "separate",
        onboardingMonths,
        approvedVideosPerMonth: approved,
      },
      {
        episodesPerMonth: episodes,
        outputsPerEpisode: outputs,
        outputMinutesEach: minutes,
        inputTokens: tokensIn,
        outputTokens: tokensOut,
        inputRateUsd: rateIn,
        outputRateUsd: rateOut,
        retriesPerEpisode: retries,
      },
    );
    assumptions.fees.collectionRate = ratePerMille / 1000;
    assumptions.fees.collectionFixedEur = fixedCents / 100;
    const { team } = calculate(assumptions, episode);

    const apiMicro = BigInt(
      (tokensIn * rateIn + tokensOut * rateOut) * (1 + retries) * episodes,
    );
    for (const row of team.months) {
      const kept = retention ? Math.min(row.month, retention) : row.month;
      const stored = BigInt(episodes * (mb[0] + mb[1] + mb[2]) * kept);
      const backed = stored * BigInt(copies);
      let total =
        stored * BigInt((100 + headroomPct) * diskMicro) +
        backed * BigInt(backupMicro) * 100n +
        (BigInt(downloadGb * 1000) + backed) * BigInt(transferMicro) * 100n +
        BigInt(serverCents + monitorCents + hours * hourCents) * CENT +
        BigInt(episodes * outputs * minutes * renders * computeMicro) *
          100_000n +
        apiMicro * 100_000n;
      if (amortized && row.month <= onboardingMonths)
        total += BigInt(onboardingCents / onboardingMonths) * CENT;

      const label = "run " + run + ", month " + row.month;
      assert.equal(row.totalEur, Number(nearest(total, CENT)) / 100, label);
      assert.equal(
        row.breakEvenFeeEur,
        Number(
          nearest(
            (total + BigInt(fixedCents) * CENT) * 1000n,
            BigInt(1000 - ratePerMille) * CENT,
          ),
        ) / 100,
        label,
      );
      assert.equal(
        row.perApprovedVideoEur,
        Number(nearest(total, BigInt(approved) * CENT)) / 100,
        label,
      );
    }
  }
});

test("onboarding and provider API are each counted once", () => {
  const sum = (result, key) =>
    result.team.months.reduce((total, row) => total + row[key], 0);
  // Onboarding stops after its amortization period.
  const long = calculate(assume({ horizonMonths: 24 }), episode);
  assert.equal(sum(long, "onboardingEur"), 120);
  assert.equal(long.team.months[12].onboardingEur, 0);

  const base = calculate(defaults, episode);
  const free = calculate(
    { ...assume(), inputRateUsd: 0, outputRateUsd: 0 },
    episode,
  );
  assert.equal(base.team.months[0].apiEur, 0.96);
  assert.equal(free.team.months[0].totalEur, 91.19);

  // A known charge replaces the estimate. Scenario-only figures stay out.
  const charged = assume();
  charged.known.aiUsd = 2.5;
  charged.known.selfHostApi = 40;
  charged.known.managedFee = 50;
  charged.otherMonthly = 9;
  const result = calculate(charged, episode);
  assert.equal(result.team.apiSource, "known");
  assert.equal(result.team.months[0].apiEur, 2.5);
  assert.equal(result.team.months[0].totalEur, 93.69);

  charged.usdToCurrency = 0.9;
  charged.eurToCurrency = 1.2;
  assert.equal(calculate(charged, episode).team.months[0].apiEur, 1.88);
});

test("retention, approved videos and impossible break-even", () => {
  const kept = calculate(
    assume({ retentionMonths: 3, approvedVideosPerMonth: 48 }),
    episode,
  );
  assert.equal(kept.team.months.at(-1).storedGb, 70.2);
  assert.equal(kept.team.months[2].totalEur, kept.team.months.at(-1).totalEur);
  assert.equal(kept.team.months[0].perApprovedVideoEur, 1.92);

  const none = assume({ approvedVideosPerMonth: 0 });
  none.fees.collectionRate = 1;
  const result = calculate(none, episode);
  assert.equal(result.team.months[0].perApprovedVideoEur, null);
  assert.equal(result.team.months[0].breakEvenFeeEur, null);
  assert.equal(result.team.averageBreakEvenFeeEur, null);

  for (const hosting of [
    { horizonMonths: 0 },
    { retentionMonths: 0 },
    { onboardingMonths: 0 },
    { diskEurPerGb: -1 },
    { backupCopies: 1.5 },
    { onboardingMode: "both" },
    { extra: 1 },
  ])
    assert.throws(() => calculate(assume(hosting), episode));
});

test("records saved before the hosted model still open, preview and save", async (t) => {
  const { db, call } = fixture(t);
  db.write("costs", "global", 0, { ...legacy(), updatedAt: NOW });
  const opened = await call("read");
  assert.equal(opened.version, 1);
  assert.deepEqual(opened.assumptions.hosting, defaults.hosting);
  assert.equal(opened.computed.team.months[0].totalEur, 92.15);

  const preview = await call("preview", { assumptions: legacy() });
  assert.deepEqual(preview.assumptions.hosting, defaults.hosting);

  const hosting = { ...defaults.hosting, serverEur: 40 };
  await call("save", { version: 1, assumptions: assume(hosting) });
  // A page loaded before the upgrade must not reset the saved hosting block.
  const saved = await call("save", { version: 2, assumptions: legacy() });
  assert.equal(saved.assumptions.hosting.serverEur, 40);
  assert.equal((await call("read")).assumptions.hosting.serverEur, 40);
});

test("customised flat infrastructure and support amounts carry over", () => {
  const { team } = calculate(legacy({ infraEur: 40, supportEur: 20 }), episode);
  assert.equal(team.months[0].serverEur, 40);
  assert.equal(team.months[0].monitoringEur, 0);
  assert.equal(team.months[0].supportEur, 20);
});

// Just enough DOM to run the view in memory.
class Node {
  constructor(tag) {
    Object.assign(this, { tag, children: [], className: "", value: "" });
    this.dataset = {};
    this.style = { setProperty() {} };
    this.classList = { add: (name) => (this.className += " " + name) };
  }
  append(...items) {
    this.children.push(...items);
  }
  replaceChildren(...items) {
    this.children = items;
  }
  setAttribute() {}
  addEventListener() {}
  *walk() {
    yield this;
    for (const child of this.children)
      if (child instanceof Node) yield* child.walk();
  }
  querySelector(selector) {
    return [...this.walk()].find((n) => n.className === selector.slice(1));
  }
  get textContent() {
    return this.children
      .map((child) => (child instanceof Node ? child.textContent : child))
      .join("|");
  }
  set textContent(value) {
    this.children = [value];
  }
}

test("the view shows team figures, recalculates and refuses an empty cost", async (t) => {
  const previous = globalThis.document;
  // The shared UI helpers look up shell elements when first imported.
  globalThis.document = {
    createElement: (tag) => new Node(tag),
    getElementById: () => new Node("div"),
    querySelectorAll: () => [],
  };
  t.after(() => (globalThis.document = previous));
  const { call } = fixture(t);
  const { mount } = await import("../studio/workspace/costs.js");
  const host = new Node("div");
  const notices = [];
  await mount(host, {
    role: "owner",
    request: call,
    signal: new AbortController().signal,
    notify: (message) => notices.push(message),
    setDirty() {},
  });

  const nodes = () => [...host.walk()];
  const control = (label) =>
    nodes().find((n) => n.tag === "label" && n.children[0] === label)
      .children[1];
  const press = async (text) => {
    nodes()
      .find((n) => n.tag === "button" && n.children[0] === text)
      .onclick();
    for (let i = 0; i < 5; i++) await new Promise(setImmediate);
  };

  assert.match(host.textContent, /Hosted team cost/);
  assert.match(host.textContent, /nothing is measured, bought or charged/);
  assert.match(host.textContent, /92\.15 EUR/);
  assert.match(host.textContent, /132\.64 EUR/);
  assert.match(host.textContent, /Unknown · enter approved videos/);

  control("Approved videos · per month, empty if unknown").value = "48";
  control("Onboarding billing").value = "separate";
  await press("Update figures");
  assert.match(host.textContent, /82\.15 EUR/);
  assert.match(host.textContent, /1\.71 EUR/);
  assert.match(host.textContent, /122\.96 EUR/);

  control("Server · EUR per month").value = "";
  await press("Save assumptions");
  assert.match(notices.at(-1), /Enter a value for Server/);
  assert.equal((await call("read")).version, 0);

  control("Server · EUR per month").value = "15";
  await press("Save assumptions");
  assert.equal(notices.at(-1), "Cost assumptions saved.");
  const saved = await call("read");
  assert.equal(saved.assumptions.hosting.approvedVideosPerMonth, 48);
  assert.equal(saved.assumptions.hosting.onboardingMode, "separate");
  assert.equal(saved.assumptions.hosting.retentionMonths, null);
});
