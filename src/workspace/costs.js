import { z } from "zod";

const SECTION = "costs";
const SCOPE = "global";
const ROLES = ["owner", "editor", "reviewer"];
const SCENARIOS = ["local", "self-host", "managed-19", "managed-29"];
const CHANNELS = ["tiktok", "youtube", "x", "instagram"];

const uuid = z.uuid().lowercase();
const versionSchema = z.int().nonnegative();
const nowSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/);
const actorSchema = z.strictObject({
  id: z.string().min(1).max(80).regex(/\S/),
  role: z.enum(ROLES),
});
const money = z.number().finite().min(0).max(1_000_000);
const moneyOrNull = money.nullable();
const rate = z.number().finite().min(0).max(1_000_000);
const fx = z.number().finite().gt(0).max(1_000_000);
const count = z.int().min(0).max(10_000);
const tokens = z.int().min(0).max(1_000_000_000);
const minutes = z.number().finite().min(0).max(1_000_000);
const minutesOrNull = minutes.nullable();

// Operator costs of one dedicated installation for one team. EUR and decimal GB.
const hostingSchema = z.strictObject({
  sourceMbPerEpisode: minutes,
  workingMbPerEpisode: minutes,
  deliveryMbPerEpisode: minutes,
  retentionMonths: z.int().min(1).max(120).nullable(),
  horizonMonths: z.int().min(1).max(36),
  diskEurPerGb: rate,
  diskHeadroomRate: z.number().finite().min(0).max(10),
  backupCopies: z.int().min(0).max(100),
  backupEurPerGb: rate,
  downloadGbPerMonth: minutes,
  transferEurPerGb: rate,
  serverEur: money,
  monitoringEur: money,
  rendersPerEpisode: z.int().min(0).max(100),
  computeEurPerEncodedMinute: rate,
  supportHoursPerMonth: money,
  supportEurPerHour: money,
  onboardingEur: money,
  onboardingMode: z.enum(["amortized", "separate"]),
  onboardingMonths: z.int().min(1).max(60),
  approvedVideosPerMonth: count.nullable(),
});

const knownSchema = z.strictObject({
  personalPlan: moneyOrNull,
  localEquipment: moneyOrNull,
  localElectricity: moneyOrNull,
  selfHostMachine: moneyOrNull,
  selfHostTraffic: moneyOrNull,
  selfHostApi: moneyOrNull,
  managedFee: moneyOrNull,
  otherMonthly: moneyOrNull,
  aiUsd: moneyOrNull,
  storageGb: minutesOrNull,
  transcriptionMinutes: minutesOrNull,
  outputMinutes: minutesOrNull,
});

const assumptionsSchema = z.strictObject({
  currency: z.string().regex(/^[A-Z]{3}$/),
  eurToCurrency: fx,
  usdToCurrency: fx,
  scenario: z.enum(SCENARIOS),
  inputTokens: tokens,
  outputTokens: tokens,
  inputRateUsd: rate,
  outputRateUsd: rate,
  episodesPerMonth: count,
  retriesPerEpisode: z.int().min(0).max(100),
  sourceMinutes: minutes,
  outputsPerEpisode: z.int().min(0).max(24),
  outputMinutesEach: minutes,
  approvedPerMonth: count.nullable(),
  otherPerEpisode: money,
  otherMonthly: money,
  localEquipment: moneyOrNull,
  localElectricity: moneyOrNull,
  selfHostMachine: moneyOrNull,
  selfHostTraffic: moneyOrNull,
  allowances: z.strictObject({
    storageGb: minutes,
    transcriptionMinutes: minutes,
    outputMinutes: minutes,
    aiUsd: money,
  }),
  fees: z.strictObject({
    managed19Eur: money,
    managed29Eur: money,
    collectionRate: z.number().finite().min(0).max(1),
    collectionFixedEur: money,
    infraEur: money,
    supportEur: money,
  }),
  known: knownSchema,
  // Absent in records saved before the hosted team model.
  hosting: hostingSchema.optional(),
});

const storedSchema = assumptionsSchema.extend({
  updatedAt: nowSchema,
});

const emptyInput = z.strictObject({});
const previewInput = z.strictObject({ assumptions: assumptionsSchema });
const saveInput = z.strictObject({
  version: versionSchema,
  assumptions: assumptionsSchema,
});

const hostingDefaults = Object.freeze({
  sourceMbPerEpisode: 750,
  workingMbPerEpisode: 300,
  deliveryMbPerEpisode: 900,
  retentionMonths: null,
  horizonMonths: 12,
  diskEurPerGb: 0.05,
  diskHeadroomRate: 0.3,
  backupCopies: 4,
  backupEurPerGb: 0.01,
  downloadGbPerMonth: 80,
  transferEurPerGb: 0.01,
  serverEur: 15,
  monitoringEur: 2,
  rendersPerEpisode: 3,
  computeEurPerEncodedMinute: 0,
  supportHoursPerMonth: 2,
  supportEurPerHour: 30,
  onboardingEur: 120,
  onboardingMode: "amortized",
  onboardingMonths: 12,
  approvedVideosPerMonth: null,
});

export const defaults = Object.freeze({
  currency: "EUR",
  eurToCurrency: 1,
  usdToCurrency: 1,
  scenario: "managed-29",
  inputTokens: 20_000,
  outputTokens: 4_000,
  inputRateUsd: 2,
  outputRateUsd: 10,
  episodesPerMonth: 12,
  retriesPerEpisode: 0,
  sourceMinutes: 5,
  outputsPerEpisode: 4,
  outputMinutesEach: 1,
  approvedPerMonth: null,
  otherPerEpisode: 0,
  otherMonthly: 0,
  localEquipment: null,
  localElectricity: null,
  selfHostMachine: null,
  selfHostTraffic: null,
  allowances: {
    storageGb: 20,
    transcriptionMinutes: 120,
    outputMinutes: 60,
    aiUsd: 3,
  },
  fees: {
    managed19Eur: 19,
    managed29Eur: 29,
    collectionRate: 0.022,
    collectionFixedEur: 0.25,
    infraEur: 3,
    supportEur: 5,
  },
  known: {
    personalPlan: null,
    localEquipment: null,
    localElectricity: null,
    selfHostMachine: null,
    selfHostTraffic: null,
    selfHostApi: null,
    managedFee: null,
    otherMonthly: null,
    aiUsd: null,
    storageGb: null,
    transcriptionMinutes: null,
    outputMinutes: null,
  },
  hosting: hostingDefaults,
});

function fail(message, httpStatus = 400) {
  throw Object.assign(Error(message), { httpStatus });
}

function parse(schema, value, message = "Invalid cost input.") {
  const result = schema.safeParse(value);
  if (!result.success) fail(result.error.issues[0]?.message || message);
  return result.data;
}

function clone(value) {
  return structuredClone(value);
}

function round(value, digits) {
  const factor = 10 ** digits;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

function usd6(value) {
  return round(value, 6);
}

function money2(value) {
  return round(value, 2);
}

function pick(known, assumption) {
  if (known != null) return { amount: known, source: "known" };
  if (assumption != null) return { amount: assumption, source: "assumption" };
  return { amount: null, source: "unknown" };
}

function addParts(parts) {
  let total = 0;
  const unknown = [];
  const sources = {};
  for (const [name, part] of Object.entries(parts)) {
    sources[name] = part.source;
    if (part.amount == null) unknown.push(name);
    else total += part.amount;
  }
  return {
    total: money2(total),
    unknown,
    sources,
    complete: unknown.length === 0,
  };
}

function convertUsd(usd, assumptions, digits = 6) {
  return round(usd * assumptions.usdToCurrency, digits);
}

function convertEur(eur, assumptions) {
  return money2(eur * assumptions.eurToCurrency);
}

function approvedOnEpisode(episode) {
  const outputs = episode?.outputs;
  if (!outputs || typeof outputs !== "object") return 0;
  return CHANNELS.filter((channel) => outputs[channel]?.approved === true)
    .length;
}

function meter(used, allowance) {
  if (used == null) {
    return {
      used: null,
      allowance,
      remaining: null,
      ratio: null,
      unknown: true,
      over: false,
      warn: false,
    };
  }
  const remaining = allowance - used;
  const ratio = allowance > 0 ? used / allowance : used > 0 ? null : 0;
  return {
    used,
    allowance,
    remaining,
    ratio,
    unknown: false,
    over: used > allowance,
    warn: allowance > 0 ? used >= allowance * 0.8 : used > 0,
  };
}

// Older records carry flat infrastructure and support amounts. Values the
// owner changed from the former defaults (3 and 5 EUR) carry over.
function withHosting(assumptions) {
  if (assumptions.hosting) return assumptions;
  const hosting = { ...hostingDefaults };
  const { infraEur, supportEur } = assumptions.fees;
  if (infraEur !== 3) {
    hosting.serverEur = infraEur;
    hosting.monitoringEur = 0;
  }
  if (supportEur !== 5)
    hosting.supportHoursPerMonth = supportEur / hosting.supportEurPerHour;
  return { ...assumptions, hosting };
}

// Cents, rounded only for display. Trimming at 6 decimals first removes binary
// noise so that exact half cents round up.
function cents(value) {
  return value == null
    ? null
    : Math.round(Number((value * 100).toFixed(6))) / 100;
}

function teamCost(a, monthUsd) {
  const h = a.hosting;
  const newStorageGb =
    (a.episodesPerMonth *
      (h.sourceMbPerEpisode + h.workingMbPerEpisode + h.deliveryMbPerEpisode)) /
    1000;
  const encodedMinutes =
    a.episodesPerMonth *
    a.outputsPerEpisode *
    a.outputMinutesEach *
    h.rendersPerEpisode;
  // Provider API spend appears once, here. A known charge replaces the estimate.
  const apiSource = a.known.aiUsd != null ? "known" : "assumption";
  const apiEur =
    (a.known.aiUsd ?? monthUsd) * (a.usdToCurrency / a.eurToCurrency);
  const { collectionRate, collectionFixedEur } = a.fees;
  const breakEven = (cost) =>
    collectionRate < 1
      ? (cost + collectionFixedEur) / (1 - collectionRate)
      : null;
  const approved = h.approvedVideosPerMonth;

  const months = [];
  for (let month = 1; month <= h.horizonMonths; month++) {
    const storedGb = newStorageGb * Math.min(month, h.retentionMonths ?? month);
    const backupGb = storedGb * h.backupCopies;
    const lines = {
      serverEur: h.serverEur,
      monitoringEur: h.monitoringEur,
      computeEur: encodedMinutes * h.computeEurPerEncodedMinute,
      diskEur: storedGb * (1 + h.diskHeadroomRate) * h.diskEurPerGb,
      backupEur: backupGb * h.backupEurPerGb,
      // Every copy is sent in full once a month.
      transferEur: (h.downloadGbPerMonth + backupGb) * h.transferEurPerGb,
      supportEur: h.supportHoursPerMonth * h.supportEurPerHour,
      onboardingEur:
        h.onboardingMode === "amortized" && month <= h.onboardingMonths
          ? h.onboardingEur / h.onboardingMonths
          : 0,
      apiEur,
    };
    const total = Object.values(lines).reduce((sum, value) => sum + value, 0);
    months.push({ month, storedGb, lines, total });
  }
  const average =
    months.reduce((sum, row) => sum + row.total, 0) / months.length;

  return {
    newStorageGb: round(newStorageGb, 3),
    encodedMinutes: round(encodedMinutes, 3),
    approvedVideos: approved,
    apiSource,
    onboardingMode: h.onboardingMode,
    // One-time charge that covers onboarding and its own collection cost.
    onboardingFeeEur:
      h.onboardingMode === "separate" && h.onboardingEur > 0
        ? cents(breakEven(h.onboardingEur))
        : null,
    averageEur: cents(average),
    averageBreakEvenFeeEur: cents(breakEven(average)),
    months: months.map(({ month, storedGb, lines, total }) => ({
      month,
      storedGb: round(storedGb, 3),
      ...Object.fromEntries(
        Object.entries(lines).map(([key, value]) => [key, cents(value)]),
      ),
      totalEur: cents(total),
      breakEvenFeeEur: cents(breakEven(total)),
      perApprovedVideoEur: approved ? cents(total / approved) : null,
    })),
    exact: months,
  };
}

function contribution(feeEur, assumptions, exact) {
  const { collectionRate, collectionFixedEur } = assumptions.fees;
  const collection = feeEur * collectionRate + collectionFixedEur;
  const first = exact[0];
  const { lines } = first;
  const left = feeEur - collection - first.total;
  const beforeSupport = left + lines.supportEur;
  const hourly = assumptions.hosting.supportEurPerHour;
  return {
    feeEur: money2(feeEur),
    collectionEur: cents(collection),
    infraEur: cents(lines.serverEur + lines.monitoringEur + lines.computeEur),
    storageEur: cents(lines.diskEur + lines.backupEur + lines.transferEur),
    aiEur: cents(lines.apiEur),
    supportEur: cents(lines.supportEur),
    onboardingEur: cents(lines.onboardingEur),
    contributionEur: cents(left),
    beforeSupportEur: cents(beforeSupport),
    supportMinutes: hourly
      ? round((Math.max(0, beforeSupport) / hourly) * 60, 1)
      : null,
    horizonContributionEur: cents(feeEur - collection - exact.at(-1).total),
    source: "assumption",
  };
}

export function calculate(assumptions, episode) {
  const a = withHosting(assumptionsSchema.parse(assumptions));
  const passes = 1 + a.retriesPerEpisode;
  const perPassUsd = usd6(
    (a.inputTokens * a.inputRateUsd + a.outputTokens * a.outputRateUsd) /
      1_000_000,
  );
  const perEpisodeUsd = usd6(perPassUsd * passes);
  const monthUsd = usd6(perEpisodeUsd * a.episodesPerMonth);
  const ceilingUsd = a.allowances.aiUsd;
  const aiEstimate = meter(monthUsd, ceilingUsd);
  const aiKnown = meter(a.known.aiUsd, ceilingUsd);

  const assumedTranscription = a.episodesPerMonth * a.sourceMinutes;
  const assumedOutput =
    a.episodesPerMonth * a.outputsPerEpisode * a.outputMinutesEach;
  const capacity = {
    storage: meter(a.known.storageGb, a.allowances.storageGb),
    transcription: {
      assumed: meter(assumedTranscription, a.allowances.transcriptionMinutes),
      known: meter(
        a.known.transcriptionMinutes,
        a.allowances.transcriptionMinutes,
      ),
    },
    output: {
      assumed: meter(assumedOutput, a.allowances.outputMinutes),
      known: meter(a.known.outputMinutes, a.allowances.outputMinutes),
    },
  };

  const otherMonthly = pick(a.known.otherMonthly, a.otherMonthly);
  const otherEpisodeMonth = {
    amount: money2(a.otherPerEpisode * a.episodesPerMonth),
    source: "assumption",
  };
  const extras = addParts({ otherMonthly, otherEpisodeMonth });

  const localPlan = pick(a.known.personalPlan, null);
  const local = addParts({
    license: { amount: 0, source: "known" },
    equipment: pick(a.known.localEquipment, a.localEquipment),
    electricity: pick(a.known.localElectricity, a.localElectricity),
    personalPlan: localPlan,
    extraApi: { amount: 0, source: "known" },
    otherMonthly,
    otherEpisodeMonth,
  });

  const selfHostApi =
    a.known.selfHostApi != null
      ? { amount: a.known.selfHostApi, source: "known" }
      : { amount: convertUsd(monthUsd, a), source: "assumption" };
  const selfHost = addParts({
    license: { amount: 0, source: "known" },
    machine: pick(a.known.selfHostMachine, a.selfHostMachine),
    traffic: pick(a.known.selfHostTraffic, a.selfHostTraffic),
    api: selfHostApi,
    otherMonthly,
    otherEpisodeMonth,
  });

  const { exact, ...team } = teamCost(a, monthUsd);

  function managed(feeEur, id) {
    const fee =
      a.known.managedFee != null
        ? { amount: a.known.managedFee, source: "known" }
        : { amount: convertEur(feeEur, a), source: "assumption" };
    const totals = addParts({
      fee,
      includedAi: { amount: 0, source: "assumption" },
      otherMonthly,
      otherEpisodeMonth,
    });
    return {
      id,
      label: id === "managed-19" ? "Managed 19 EUR" : "Managed 29 EUR",
      feeEur: money2(feeEur),
      month: totals.total,
      perEpisode: a.episodesPerMonth
        ? money2(totals.total / a.episodesPerMonth)
        : null,
      complete: totals.complete,
      unknown: totals.unknown,
      sources: totals.sources,
      ai: "included",
      contribution: contribution(feeEur, a, exact),
    };
  }

  const modes = {
    local: {
      id: "local",
      label: "Local",
      month: local.total,
      perEpisode: a.episodesPerMonth
        ? money2(local.total / a.episodesPerMonth)
        : null,
      complete: local.complete,
      unknown: local.unknown,
      sources: local.sources,
      ai: "plan",
      planSpend: localPlan.source === "known" ? localPlan.amount : null,
      planSpendLabel:
        localPlan.source === "known" ? "known" : "Plan spend unknown",
      extraApi: 0,
    },
    "self-host": {
      id: "self-host",
      label: "Self-host",
      month: selfHost.total,
      perEpisode: a.episodesPerMonth
        ? money2(selfHost.total / a.episodesPerMonth)
        : null,
      complete: selfHost.complete,
      unknown: selfHost.unknown,
      sources: selfHost.sources,
      ai: selfHostApi.source,
      apiMonth: selfHostApi.amount,
    },
    "managed-19": managed(a.fees.managed19Eur, "managed-19"),
    "managed-29": managed(a.fees.managed29Eur, "managed-29"),
  };

  const selected = modes[a.scenario];
  const approved = a.approvedPerMonth;
  const effective = approved ? money2(selected.month / approved) : null;
  const warnings = [];
  if (localPlan.source !== "known") warnings.push("Plan spend unknown.");
  if (aiEstimate.over)
    warnings.push(
      "Estimated AI cost exceeds the " + ceilingUsd + " USD ceiling.",
    );
  else if (aiEstimate.warn)
    warnings.push(
      "Estimated AI cost has reached 80% of the " +
        ceilingUsd +
        " USD ceiling.",
    );
  if (aiKnown.over)
    warnings.push(
      "Known AI charges exceed the " + ceilingUsd + " USD ceiling.",
    );
  else if (aiKnown.warn)
    warnings.push(
      "Known AI charges have reached 80% of the " +
        ceilingUsd +
        " USD ceiling.",
    );
  if (capacity.storage.over)
    warnings.push("Known storage exceeds the monthly allowance.");
  if (capacity.transcription.assumed.over)
    warnings.push(
      "Assumed transcription minutes exceed the monthly allowance.",
    );
  if (capacity.transcription.known.over)
    warnings.push("Known transcription minutes exceed the monthly allowance.");
  if (capacity.output.assumed.over)
    warnings.push("Assumed output minutes exceed the monthly allowance.");
  if (capacity.output.known.over)
    warnings.push("Known output minutes exceed the monthly allowance.");
  if (selected.contribution) {
    const fee = selected.contribution;
    for (const [value, month] of [
      [fee.contributionEur, 1],
      [fee.horizonContributionEur, exact.length],
    ]) {
      if (value >= 0) continue;
      warnings.push(
        "The " +
          fee.feeEur +
          " EUR fee does not cover the hosted team cost in month " +
          month +
          ".",
      );
      break;
    }
  }
  if (!selected.complete)
    warnings.push(
      "Selected scenario total is incomplete because some costs are unknown.",
    );

  return {
    currency: a.currency,
    scenario: a.scenario,
    passes,
    ai: {
      perPassUsd,
      perEpisodeUsd,
      monthUsd,
      perEpisode: convertUsd(perEpisodeUsd, a),
      month: convertUsd(monthUsd, a),
      ceilingUsd,
      ceiling: convertUsd(ceilingUsd, a),
      estimate: aiEstimate,
      known: aiKnown,
      source: "assumption",
    },
    capacity,
    extras,
    modes,
    team,
    selected: {
      ...selected,
      effectivePerApproved: effective,
      approvedPerMonth: approved,
      approvedThisEpisode: approvedOnEpisode(episode),
    },
    contribution: {
      "managed-19": modes["managed-19"].contribution,
      "managed-29": modes["managed-29"].contribution,
    },
    warnings,
    notes: {
      assumptions:
        "Token counts, rates, 19/29 EUR fees, allowances, FX and other costs start as editable report assumptions.",
      known:
        "Known charges override matching assumptions. Empty known fields stay unknown.",
      plan: "Personal Claude or Codex plan spend is unknown unless you enter a known charge. Local mode adds no extra API charge.",
      ceiling:
        "The 3 USD AI ceiling is separate from licence, hosting, support and other costs.",
      hosting:
        "Hosted team cost is a simulation of one dedicated installation. Nothing is measured, charged or bought. Taxes, video generation and shared company overheads are excluded.",
    },
  };
}

function load(db) {
  const row = db.read(SECTION, SCOPE);
  if (row.value == null) return { version: 0, assumptions: clone(defaults) };
  const stored = storedSchema.safeParse(row.value);
  if (!stored.success) fail("Saved cost assumptions are invalid.");
  const { updatedAt, ...assumptions } = stored.data;
  return {
    version: row.version,
    assumptions: withHosting(assumptions),
    updatedAt,
  };
}

function present(db, episode) {
  const record = load(db);
  return {
    version: record.version,
    updatedAt: record.updatedAt ?? null,
    assumptions: record.assumptions,
    computed: calculate(record.assumptions, episode),
  };
}

export async function handle({ action, input, episode, actor, db, now }) {
  if (!db || typeof db.read !== "function" || typeof db.write !== "function")
    fail("Workspace store unavailable.");
  actor = parse(actorSchema, actor, "Invalid actor.");
  if (actor.role !== "owner")
    fail("Only the workspace owner can open costs.", 403);
  if (!uuid.safeParse(episode?.id).success) fail("Unknown episode.");
  now = parse(nowSchema, now, "Use an ISO 8601 UTC timestamp.");
  if (input == null) input = {};

  if (action === "read") {
    parse(emptyInput, input, "Read takes no input.");
    return present(db, episode);
  }

  if (action === "preview") {
    const body = parse(previewInput, input);
    const assumptions = withHosting(body.assumptions);
    return { assumptions, computed: calculate(assumptions, episode) };
  }

  if (action === "save") {
    const body = parse(saveInput, input);
    const current = load(db);
    if (current.version !== body.version)
      fail("Cost assumptions changed. Reload and try again.", 409);
    const assumptions = withHosting(body.assumptions);
    // An older open page sends no hosting block. Keep the saved one.
    if (!body.assumptions.hosting && current.version)
      assumptions.hosting = current.assumptions.hosting;
    const value = parse(storedSchema, { ...assumptions, updatedAt: now });
    const written = db.write(SECTION, SCOPE, body.version, value);
    return {
      version: written.version,
      updatedAt: now,
      assumptions,
      computed: calculate(assumptions, episode),
    };
  }

  fail("Unknown action.");
}
