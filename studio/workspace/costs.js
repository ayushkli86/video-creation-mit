import { simulatePlan, pilotSequence } from "./allowance.js";
import { button, el } from "../episodes/ui.js";

const scenarios = [
  ["local", "Local scenario"],
  ["self-host", "Self-host scenario"],
  ["managed-19", "Managed 19 EUR scenario"],
  ["managed-29", "Managed 29 EUR scenario"],
];

// [key, label with unit, { nullable, integer }]
const hostingGroups = [
  [
    "Disk, retention and backups",
    [
      ["sourceMbPerEpisode", "Original footage · MB per episode"],
      ["workingMbPerEpisode", "Working copy · MB per episode"],
      ["deliveryMbPerEpisode", "Deliveries · MB per episode"],
      [
        "retentionMonths",
        "Retention · months, empty keeps everything",
        { nullable: true, integer: true },
      ],
      ["diskEurPerGb", "Disk · EUR per GB-month"],
      ["diskHeadroomRate", "Disk headroom · fraction, 0.3 = 30%"],
      [
        "backupCopies",
        "Backup copies · full copies, each sent monthly",
        { integer: true },
      ],
      ["backupEurPerGb", "Backup storage · EUR per GB-month"],
    ],
  ],
  [
    "Transfer and compute",
    [
      ["downloadGbPerMonth", "Downloads · GB per month"],
      ["transferEurPerGb", "Transfer · EUR per GB"],
      ["serverEur", "Server · EUR per month"],
      ["monitoringEur", "Monitoring · EUR per month"],
      ["rendersPerEpisode", "Complete renders per episode", { integer: true }],
      ["computeEurPerEncodedMinute", "Extra compute · EUR per encoded minute"],
    ],
  ],
  [
    "Support, onboarding and approvals",
    [
      ["supportHoursPerMonth", "Support · hours per month"],
      ["supportEurPerHour", "Support rate · EUR per hour"],
      ["onboardingEur", "Onboarding · EUR once per team"],
      ["onboardingMode", "Onboarding billing"],
      [
        "onboardingMonths",
        "Onboarding amortization · months",
        { integer: true },
      ],
      [
        "approvedVideosPerMonth",
        "Approved videos · per month, empty if unknown",
        { nullable: true, integer: true },
      ],
      [
        "horizonMonths",
        "Projection length · months, 1 to 36",
        { integer: true },
      ],
    ],
  ],
];
const hostingFields = hostingGroups.flatMap(([, fields]) => fields);
const onboardingModes = [
  ["amortized", "Amortized in the monthly cost"],
  ["separate", "Billed separately, once"],
];

const eur = (value) => (value == null ? "Unknown" : value.toFixed(2) + " EUR");
const perVideo = (value) =>
  value == null ? "Unknown · enter approved videos" : eur(value);

function dataTable(headings, rows) {
  const head = el("tr");
  for (const heading of headings) head.append(el("th", "", heading));
  const body = el("tbody");
  for (const row of rows) {
    const line = el("tr");
    for (const cell of row) line.append(el("td", "", cell));
    body.append(line);
  }
  return el("div", "cost-table", el("table", "", el("thead", "", head), body));
}

function teamSection(computed) {
  const { team } = computed;
  const first = team.months[0];
  const last = team.months.at(-1);
  const end = "month " + last.month;
  const milestones = team.months.filter(
    (row) => [1, 3, 6, 12, 24].includes(row.month) || row === last,
  );
  return section(
    el("div", "cost-sim-head", el("h2", "", "Hosted team cost"), simFlag()),
    note(
      "Operator cost of one dedicated installation for one team, in EUR before tax. A simulation: nothing is measured, bought or charged.",
    ),
    pairs([
      ["Per team, month 1", eur(first.totalEur)],
      ["Per team, " + end, eur(last.totalEur)],
      ["Per approved video, month 1", perVideo(first.perApprovedVideoEur)],
      ["Per approved video, " + end, perVideo(last.perApprovedVideoEur)],
      ["Break-even fee, month 1", eur(first.breakEvenFeeEur)],
      ["Break-even fee, " + end, eur(last.breakEvenFeeEur)],
      [
        "Flat break-even fee over " + last.month + " months",
        eur(team.averageBreakEvenFeeEur),
      ],
      [
        "Onboarding",
        team.onboardingMode === "amortized"
          ? "Amortized in the monthly figures"
          : "Outside the monthly figures. Separate one-time charge to break even: " +
            eur(team.onboardingFeeEur ?? 0),
      ],
      [
        "Provider API, listed apart",
        eur(first.apiEur) +
          " / month · " +
          (team.apiSource === "known" ? "known charge" : "estimate"),
      ],
    ]),
    dataTable(
      [
        "Month",
        "Total EUR",
        "Break-even fee EUR",
        "Per video EUR",
        "Stored GB",
        "Server EUR",
        "Monitoring EUR",
        "Compute EUR",
        "Disk EUR",
        "Backups EUR",
        "Transfer EUR",
        "Support EUR",
        "Onboarding EUR",
        "API EUR",
      ],
      milestones.map((row) => [
        String(row.month),
        row.totalEur.toFixed(2),
        row.breakEvenFeeEur == null
          ? "Unknown"
          : row.breakEvenFeeEur.toFixed(2),
        row.perApprovedVideoEur == null
          ? "Unknown"
          : row.perApprovedVideoEur.toFixed(2),
        String(row.storedGb),
        ...[
          row.serverEur,
          row.monitoringEur,
          row.computeEur,
          row.diskEur,
          row.backupEur,
          row.transferEur,
          row.supportEur,
          row.onboardingEur,
          row.apiEur,
        ].map((value) => value.toFixed(2)),
      ]),
    ),
    note(
      team.newStorageGb +
        " GB of new files and " +
        team.encodedMinutes +
        " encoded minutes per month. 1 GB = 1000 MB. Lines are rounded to the cent; totals use unrounded values.",
    ),
  );
}

const note = (text) => el("p", "ws-note", text);
const warning = (text) => el("p", "ws-warning", text);
const section = (...children) => el("section", "ws-section", ...children);
const field = (label, control) => el("label", "ws-field", label, control);

function num(value, attrs = {}) {
  const node = el("input");
  node.type = "number";
  node.step = attrs.step ?? "any";
  if (attrs.min != null) node.min = String(attrs.min);
  if (attrs.max != null) node.max = String(attrs.max);
  node.value = value == null ? "" : String(value);
  node.required = attrs.required !== false && value != null;
  return node;
}

function text(value, attrs = {}) {
  const node = el("input");
  node.type = "text";
  node.value = value ?? "";
  if (attrs.maxLength) node.maxLength = attrs.maxLength;
  return node;
}

function select(value, options) {
  const node = el("select");
  for (const [id, label] of options) {
    const option = el("option", "", label);
    option.value = id;
    node.append(option);
  }
  node.value = value;
  return node;
}

function readNumber(node, { nullable = false, integer = false } = {}) {
  if (nullable && node.value.trim() === "") return null;
  const value = integer ? Number.parseInt(node.value, 10) : Number(node.value);
  if (!Number.isFinite(value)) throw Error("Enter a valid number.");
  return value;
}

function readHosting(node, label, options = {}) {
  if (!options.nullable && node.value.trim() === "")
    throw Error("Enter a value for " + label + ".");
  if (options.nullable && node.value.trim() === "") return null;
  const value = Number(node.value);
  if (!Number.isFinite(value)) throw Error("Enter a valid " + label + ".");
  return value;
}

function money(value, currency) {
  if (value == null) return "Unknown";
  return value + " " + currency;
}

function usd(value) {
  if (value == null) return "Unknown";
  return value + " USD";
}

function simFlag() {
  return el("span", "cost-sim-flag", "Simulation");
}

function simAmount(value, currency, suffix = " / month") {
  const amount = el(
    "strong",
    "cost-amount" +
      (value == null ? " is-unknown" : value === 0 ? " is-zero" : ""),
    money(value, currency) + (value == null ? "" : suffix),
  );
  return el("div", "cost-sim-amount", simFlag(), amount);
}

function scenarioName(mode) {
  return (mode.label || mode.id) + " scenario";
}

const UNKNOWN_LABEL = {
  equipment: "equipment",
  electricity: "electricity",
  personalPlan: "personal plan",
  machine: "machine",
  traffic: "traffic",
  api: "API",
};

function unknownList(keys) {
  return keys.map((key) => UNKNOWN_LABEL[key] || key).join(", ");
}

function meter(label, row, unit) {
  const box = el("div", "ws-stack costs-meter");
  const used = row.unknown ? "Unknown" : row.used + " " + unit;
  box.append(
    el(
      "div",
      "ws-row",
      el("span", "", label),
      el("span", "ws-chip", used + " / " + row.allowance + " " + unit),
    ),
  );
  const bar = el("progress");
  bar.max = row.allowance > 0 ? row.allowance : 1;
  if (!row.unknown) bar.value = Math.min(row.used, bar.max);
  bar.setAttribute("aria-label", label);
  box.append(bar);
  if (row.over) box.append(warning(label + " is over the allowance."));
  else if (row.warn)
    box.append(warning(label + " has reached 80% of the allowance."));
  return box;
}

function pairs(rows) {
  const list = el("dl", "ws-pair");
  for (const [label, value] of rows)
    list.append(el("dt", "", label), el("dd", "", value));
  return list;
}

function rehearsal(assumptions, computed) {
  const events = pilotSequence(assumptions, computed);
  let count = 0;
  const result = el("div", "ws-stack");
  const next = button(
    "Next event",
    () => {
      count++;
      show();
    },
    "surface",
    "step-forward",
  );
  const finish = button(
    "Run all events",
    () => {
      count = events.length;
      show();
    },
    "surface",
    "play",
  );
  const reset = button(
    "Reset",
    () => {
      count = 0;
      show();
    },
    "quiet",
    "rotate-ccw",
  );
  function show() {
    const plan = simulatePlan(assumptions.allowances, events.slice(0, count));
    const remaining = plan.remaining;
    result.replaceChildren();
    if (count) {
      result.append(
        el(
          "div",
          "ws-row",
          simFlag(),
          el("span", "ws-chip", plan.state),
          el("strong", "", (remaining.ai / 1e6).toFixed(4) + " USD"),
          note(
            "Available · " +
              (remaining.speech / 1800).toFixed(1) +
              " min transcription · " +
              (remaining.output / 1800).toFixed(1) +
              " min output",
          ),
        ),
      );
      for (const [i, entry] of plan.history.entries()) {
        result.append(
          el(
            "div",
            "ws-row",
            el("span", "ws-chip", "Day " + entry.day),
            el("span", "", events[i].label),
            el("strong", "", entry.status),
            note(
              ((plan.cap.ai - entry.used.ai) / 1e6).toFixed(4) + " USD left",
            ),
          ),
        );
      }
    }
    next.disabled = finish.disabled = count === events.length;
    reset.disabled = count === 0;
  }
  show();
  return section(
    el("div", "cost-sim-head", el("h2", "", "Renewal rehearsal"), simFlag()),
    note(
      "Simulation of payments, duplicate notifications, demand and a failed renewal using the displayed assumptions. This exercise cannot charge you, contact AI or change access to your projects.",
    ),
    result,
    el("div", "ws-actions", reset, next, finish),
  );
}

export async function mount(host, ctx) {
  if (ctx.role !== "owner") {
    host.replaceChildren(warning("Only the workspace owner can open costs."));
    return;
  }

  let version = 0;
  let draft;
  let computed;
  let busy = false;
  let edited = false;
  host.addEventListener(
    "input",
    () => {
      edited = true;
      ctx.setDirty(true);
      host.querySelector(".cost-dock-label").textContent =
        "Unsaved · update figures to recalculate";
    },
    { signal: ctx.signal },
  );

  const catchRun = (run) => {
    Promise.resolve()
      .then(run)
      .catch((error) => {
        if (error?.name === "AbortError" || ctx.signal?.aborted) return;
        ctx.notify(error?.message || "Unable to update costs.", true);
      });
  };

  const load = async () => {
    const data = await ctx.request("read", {});
    if (ctx.signal?.aborted) return;
    version = data.version;
    draft = structuredClone(data.assumptions);
    computed = data.computed;
  };

  const collect = (form) => {
    const next = structuredClone(draft);
    next.scenario = form.scenario.value;
    next.currency = form.currency.value.trim().toUpperCase();
    next.eurToCurrency = readNumber(form.eurToCurrency);
    next.usdToCurrency = readNumber(form.usdToCurrency);
    next.inputTokens = readNumber(form.inputTokens, { integer: true });
    next.outputTokens = readNumber(form.outputTokens, { integer: true });
    next.inputRateUsd = readNumber(form.inputRateUsd);
    next.outputRateUsd = readNumber(form.outputRateUsd);
    next.episodesPerMonth = readNumber(form.episodesPerMonth, {
      integer: true,
    });
    next.retriesPerEpisode = readNumber(form.retriesPerEpisode, {
      integer: true,
    });
    next.sourceMinutes = readNumber(form.sourceMinutes);
    next.outputsPerEpisode = readNumber(form.outputsPerEpisode, {
      integer: true,
    });
    next.outputMinutesEach = readNumber(form.outputMinutesEach);
    next.approvedPerMonth = readNumber(form.approvedPerMonth, {
      nullable: true,
      integer: true,
    });
    next.otherPerEpisode = readNumber(form.otherPerEpisode);
    next.otherMonthly = readNumber(form.otherMonthly);
    next.localEquipment = readNumber(form.localEquipment, { nullable: true });
    next.localElectricity = readNumber(form.localElectricity, {
      nullable: true,
    });
    next.selfHostMachine = readNumber(form.selfHostMachine, { nullable: true });
    next.selfHostTraffic = readNumber(form.selfHostTraffic, { nullable: true });
    next.allowances.storageGb = readNumber(form.storageGb);
    next.allowances.transcriptionMinutes = readNumber(
      form.transcriptionMinutes,
    );
    next.allowances.outputMinutes = readNumber(form.outputMinutes);
    next.allowances.aiUsd = readNumber(form.aiUsd);
    next.fees.managed19Eur = readNumber(form.managed19Eur);
    next.fees.managed29Eur = readNumber(form.managed29Eur);
    next.fees.collectionRate = readNumber(form.collectionRate);
    next.fees.collectionFixedEur = readNumber(form.collectionFixedEur);
    for (const [key, label, options] of hostingFields) {
      const node = form["hosting." + key];
      next.hosting[key] =
        key === "onboardingMode"
          ? node.value
          : readHosting(node, label, options);
    }
    for (const key of Object.keys(next.known)) {
      next.known[key] = readNumber(form["known." + key], { nullable: true });
    }
    return next;
  };

  const results = () => {
    const currency = computed.currency;
    const selected = computed.selected;
    const view = section(
      el(
        "div",
        "cost-sim-head",
        el("h2", "", "Figures for " + scenarioName(selected)),
      ),
      simAmount(selected.month, currency),
      note("These figures are a report simulation, not a tariff or a bill."),
      pairs([
        ["Per episode", money(selected.perEpisode, currency)],
        [
          "Effective cost per approved episode",
          money(selected.effectivePerApproved, currency),
        ],
        [
          "Approved this episode",
          selected.approvedThisEpisode == null
            ? "Unknown"
            : String(selected.approvedThisEpisode),
        ],
        [
          "Approved this month",
          selected.approvedPerMonth == null
            ? "Unknown"
            : String(selected.approvedPerMonth),
        ],
        [
          "Estimated AI per episode",
          usd(computed.ai.perEpisodeUsd) +
            " · " +
            money(computed.ai.perEpisode, currency),
        ],
        [
          "Estimated AI this month",
          usd(computed.ai.monthUsd) +
            " · " +
            money(computed.ai.month, currency),
        ],
        [
          "Known AI charges",
          usd(computed.ai.known.unknown ? null : computed.ai.known.used),
        ],
        [
          "AI ceiling",
          usd(computed.ai.ceilingUsd) + " · separate from other costs",
        ],
        [
          "Personal plan",
          computed.modes.local.planSpendLabel === "known"
            ? money(computed.modes.local.planSpend, currency)
            : "Plan spend unknown",
        ],
      ]),
      meter("Estimated AI this month", computed.ai.estimate, "USD"),
      meter("Known AI charges", computed.ai.known, "USD"),
      meter(
        "Assumed transcription",
        computed.capacity.transcription.assumed,
        "min",
      ),
      meter(
        "Known transcription",
        computed.capacity.transcription.known,
        "min",
      ),
      meter("Assumed output video", computed.capacity.output.assumed, "min"),
      meter("Known output video", computed.capacity.output.known, "min"),
      meter("Known storage", computed.capacity.storage, "GB"),
    );
    if (!selected.complete)
      view.append(warning("This scenario total leaves out unknown costs."));
    for (const line of computed.warnings) view.append(warning(line));
    view.append(
      note(computed.notes.assumptions),
      note(computed.notes.known),
      note(computed.notes.plan),
      note(computed.notes.ceiling),
    );

    const table = el("table");
    const head = el(
      "tr",
      "",
      el("th", "", "Scenario"),
      el("th", "", "Month"),
      el("th", "", "Episode"),
      el("th", "", "AI"),
      el("th", "", "Status"),
    );
    table.append(el("thead", "", head));
    const body = el("tbody");
    for (const mode of Object.values(computed.modes)) {
      body.append(
        el(
          "tr",
          "",
          el(
            "td",
            "",
            scenarioName(mode) +
              (mode.id === computed.scenario ? " · selected" : ""),
          ),
          el("td", "", money(mode.month, currency)),
          el("td", "", money(mode.perEpisode, currency)),
          el(
            "td",
            "",
            mode.ai === "plan"
              ? "Plan spend unknown"
              : mode.ai === "included"
                ? "Included up to ceiling"
                : mode.ai,
          ),
          el(
            "td",
            "",
            mode.complete
              ? "Complete"
              : "Unknown: " + unknownList(mode.unknown),
          ),
        ),
      );
    }
    table.append(body);
    view.append(
      el(
        "div",
        "cost-sim-head",
        el("h3", "", "Local, self-host and managed"),
        simFlag(),
      ),
      el("div", "cost-table", table),
    );

    const last = computed.team.months.at(-1).month;
    view.append(
      el(
        "div",
        "cost-sim-head",
        el("h3", "", "Managed fee against hosted team cost"),
        simFlag(),
      ),
      dataTable(
        [
          "Fee EUR",
          "Result month 1 EUR",
          "Result month " + last + " EUR",
          "Before support EUR",
          "Support covered min",
          "Collection EUR",
          "Server and compute EUR",
          "Disk, backups, transfer EUR",
          "API EUR",
          "Support EUR",
          "Onboarding EUR",
        ],
        Object.values(computed.contribution).map((row) => [
          row.feeEur.toFixed(2),
          row.contributionEur.toFixed(2),
          row.horizonContributionEur.toFixed(2),
          row.beforeSupportEur.toFixed(2),
          row.supportMinutes == null ? "Unknown" : String(row.supportMinutes),
          row.collectionEur.toFixed(2),
          row.infraEur.toFixed(2),
          row.storageEur.toFixed(2),
          row.aiEur.toFixed(2),
          row.supportEur.toFixed(2),
          row.onboardingEur.toFixed(2),
        ]),
      ),
      note(
        "Result is the fee minus collection and month cost. Before support and support covered refer to month 1. Simulation only, not a bill, quote or tariff.",
      ),
      note(computed.notes.hosting),
    );
    return view;
  };

  const paint = () => {
    if (ctx.signal?.aborted) return;
    const form = {
      scenario: select(draft.scenario, scenarios),
      currency: text(draft.currency, { maxLength: 3 }),
      eurToCurrency: num(draft.eurToCurrency, { min: 0 }),
      usdToCurrency: num(draft.usdToCurrency, { min: 0 }),
      inputTokens: num(draft.inputTokens, { min: 0, step: "1" }),
      outputTokens: num(draft.outputTokens, { min: 0, step: "1" }),
      inputRateUsd: num(draft.inputRateUsd, { min: 0 }),
      outputRateUsd: num(draft.outputRateUsd, { min: 0 }),
      episodesPerMonth: num(draft.episodesPerMonth, { min: 0, step: "1" }),
      retriesPerEpisode: num(draft.retriesPerEpisode, { min: 0, step: "1" }),
      sourceMinutes: num(draft.sourceMinutes, { min: 0 }),
      outputsPerEpisode: num(draft.outputsPerEpisode, { min: 0, step: "1" }),
      outputMinutesEach: num(draft.outputMinutesEach, { min: 0 }),
      approvedPerMonth: num(draft.approvedPerMonth, {
        min: 0,
        step: "1",
        required: false,
      }),
      otherPerEpisode: num(draft.otherPerEpisode, { min: 0 }),
      otherMonthly: num(draft.otherMonthly, { min: 0 }),
      localEquipment: num(draft.localEquipment, { min: 0, required: false }),
      localElectricity: num(draft.localElectricity, {
        min: 0,
        required: false,
      }),
      selfHostMachine: num(draft.selfHostMachine, { min: 0, required: false }),
      selfHostTraffic: num(draft.selfHostTraffic, { min: 0, required: false }),
      storageGb: num(draft.allowances.storageGb, { min: 0 }),
      transcriptionMinutes: num(draft.allowances.transcriptionMinutes, {
        min: 0,
      }),
      outputMinutes: num(draft.allowances.outputMinutes, { min: 0 }),
      aiUsd: num(draft.allowances.aiUsd, { min: 0 }),
      managed19Eur: num(draft.fees.managed19Eur, { min: 0 }),
      managed29Eur: num(draft.fees.managed29Eur, { min: 0 }),
      collectionRate: num(draft.fees.collectionRate, { min: 0 }),
      collectionFixedEur: num(draft.fees.collectionFixedEur, { min: 0 }),
    };
    for (const [key, , options] of hostingFields) {
      form["hosting." + key] =
        key === "onboardingMode"
          ? select(draft.hosting[key], onboardingModes)
          : num(draft.hosting[key], {
              min: 0,
              required: !options?.nullable,
              step: options?.integer ? "1" : "any",
            });
    }
    for (const key of Object.keys(draft.known)) {
      form["known." + key] = num(draft.known[key], { min: 0, required: false });
    }

    const refresh = button(
      "Update figures",
      () =>
        catchRun(async () => {
          if (busy) return;
          busy = host.inert = true;
          try {
            draft = collect(form);
            const preview = await ctx.request("preview", {
              assumptions: draft,
            });
            if (ctx.signal?.aborted) return;
            computed = preview.computed;
            paint();
          } finally {
            busy = host.inert = false;
          }
        }),
      "surface",
    );
    const save = button(
      "Save assumptions",
      () =>
        catchRun(async () => {
          if (busy) return;
          busy = host.inert = true;
          try {
            draft = collect(form);
            const saved = await ctx.request("save", {
              version,
              assumptions: draft,
            });
            if (ctx.signal?.aborted) return;
            version = saved.version;
            draft = structuredClone(saved.assumptions);
            computed = saved.computed;
            ctx.setDirty(false);
            edited = false;
            ctx.notify("Cost assumptions saved.");
            paint();
          } finally {
            busy = host.inert = false;
          }
        }),
      "primary",
    );

    const summary = section(
      el(
        "div",
        "cost-sim-head",
        el("h2", "", "Estimate · " + scenarioName(computed.selected)),
      ),
      simAmount(computed.selected.month, computed.currency),
      pairs([
        ["Per episode", money(computed.selected.perEpisode, computed.currency)],
        [
          "Approved",
          computed.selected.approvedThisEpisode == null
            ? "Unknown"
            : String(computed.selected.approvedThisEpisode),
        ],
        ["Hosted team, month 1", eur(computed.team.months[0].totalEur)],
        ["Break-even fee", eur(computed.team.months[0].breakEvenFeeEur)],
      ]),
      meter("Estimated AI this month", computed.ai.estimate, "USD"),
      computed.selected.complete
        ? note("The figures use the last calculated assumptions.")
        : warning("The estimate excludes unknown costs."),
    );
    summary.classList.add("cost-summary");
    const dock = el(
      "div",
      "cost-dock",
      el(
        "div",
        "cost-dock-amount",
        simFlag(),
        el(
          "strong",
          "cost-amount",
          money(computed.selected.month, computed.currency) +
            (computed.selected.month == null ? "" : " / month"),
        ),
        el(
          "span",
          "cost-dock-label",
          (edited ? "Unsaved · " : "") + scenarioName(computed.selected),
        ),
      ),
      el("div", "ws-actions costs-actions", refresh, save),
    );
    host.replaceChildren(
      dock,
      el(
        "p",
        "ws-note cost-lead",
        "Cost model is a private simulation. Scenario totals are editable assumptions, not a tariff, quote or live price. Known charges stay separate from assumed API costs.",
      ),
      el(
        "div",
        "ws-grid",
        section(
          el("h2", "", "Scenario"),
          field("Selected scenario", form.scenario),
          el(
            "div",
            "ws-grid",
            field("Display currency", form.currency),
            field("EUR to display currency", form.eurToCurrency),
            field("USD to display currency", form.usdToCurrency),
          ),
          note(
            "19 EUR and 29 EUR are editable report scenarios, not live prices or a tariff.",
          ),
        ),
        summary,
      ),
      teamSection(computed),
      rehearsal(draft, computed),
      section(
        el("h2", "", "Assumptions"),
        el(
          "div",
          "ws-grid",
          field("Input tokens per episode", form.inputTokens),
          field("Output tokens per episode", form.outputTokens),
          field("Estimated input USD per million", form.inputRateUsd),
          field("Estimated output USD per million", form.outputRateUsd),
          field("Episodes per month", form.episodesPerMonth),
          field("Retries per episode", form.retriesPerEpisode),
          field("Source minutes per episode", form.sourceMinutes),
          field("Outputs per episode", form.outputsPerEpisode),
          field("Minutes per output", form.outputMinutesEach),
          field("Approved episodes this month", form.approvedPerMonth),
          field("Other cost per episode", form.otherPerEpisode),
          field("Other monthly cost", form.otherMonthly),
          field("Local equipment assumption", form.localEquipment),
          field("Local electricity assumption", form.localElectricity),
          field("Self-host machine assumption", form.selfHostMachine),
          field("Self-host traffic assumption", form.selfHostTraffic),
        ),
        note(
          "Leave approved episodes empty if the monthly count is unknown. Retries repeat the full token estimate.",
        ),
      ),
      section(
        el("h2", "", "Hosted team assumptions"),
        note(
          "Editable inputs for the simulation, not measured prices. Press Update figures to recalculate.",
        ),
        ...hostingGroups.map(([title, fields]) =>
          el(
            "fieldset",
            "",
            el("legend", "", title),
            el(
              "div",
              "ws-grid",
              ...fields.map(([key, label]) =>
                field(label, form["hosting." + key]),
              ),
            ),
          ),
        ),
      ),
      section(
        el("h2", "", "Allowances"),
        el(
          "div",
          "ws-grid",
          field("Storage GB", form.storageGb),
          field("Transcription minutes", form.transcriptionMinutes),
          field("Output video minutes", form.outputMinutes),
          field("AI ceiling USD", form.aiUsd),
          field("Managed fee 19 EUR scenario", form.managed19Eur),
          field("Managed fee 29 EUR scenario", form.managed29Eur),
          field("Collection rate, 0.022 = 2.2%", form.collectionRate),
          field("Collection fixed EUR", form.collectionFixedEur),
        ),
      ),
      section(
        el("h2", "", "Known charges and usage"),
        note(
          "Leave a field empty when the charge or usage is unknown. Known values replace matching assumptions.",
        ),
        el(
          "div",
          "ws-grid",
          field("Personal plan spend", form["known.personalPlan"]),
          field("Local equipment charge", form["known.localEquipment"]),
          field("Local electricity charge", form["known.localElectricity"]),
          field("Self-host machine charge", form["known.selfHostMachine"]),
          field("Self-host traffic charge", form["known.selfHostTraffic"]),
          field("Self-host API charge", form["known.selfHostApi"]),
          field("Managed fee charged", form["known.managedFee"]),
          field("Other monthly charge", form["known.otherMonthly"]),
          field("Known AI charges USD", form["known.aiUsd"]),
          field("Known storage GB", form["known.storageGb"]),
          field(
            "Known transcription minutes",
            form["known.transcriptionMinutes"],
          ),
          field("Known output minutes", form["known.outputMinutes"]),
        ),
      ),
      results(),
    );
  };

  try {
    await load();
    paint();
  } catch (error) {
    if (error?.name === "AbortError" || ctx.signal?.aborted) return;
    const message = el(
      "p",
      "ws-error",
      error.message || "Unable to open costs.",
    );
    message.role = "alert";
    host.replaceChildren(section(message));
  }
}
