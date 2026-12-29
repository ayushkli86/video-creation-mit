import { duration as cutDuration } from "../episodes/cut.js";
import { deliveryFrame } from "./footage.js";
import { button, el, logo, networks, icon } from "../episodes/ui.js";

const CHANNELS = ["instagram", "tiktok", "youtube", "x"];
const STATUSES = [
  ["recorded", "Recorded figures"],
  ["missing", "No statistics"],
  ["deleted", "Deleted publication"],
  ["unavailable", "Unavailable"],
];
const KINDS = [
  ["views", "Views"],
  ["retention", "Retention"],
  ["actions", "Actions"],
  ["clicks", "Clicks"],
  ["other", "Other native metric"],
];
const WINDOWS = ["First 24 hours", "First 7 days", "Last 31 days", "Lifetime"];
const STATUS_LABEL = Object.fromEntries(STATUSES);
const SIZE = {
  instagram: "1080 × 1920",
  tiktok: "1080 × 1920",
  youtube: "1080 × 1920",
  x: "1920 × 1080",
};

function field(label, control) {
  return el("label", "ws-field", label, control);
}

function input(type, value = "") {
  const node = el("input");
  node.type = type;
  if (value != null && value !== "") node.value = String(value);
  return node;
}

function select(options, value) {
  const node = el("select");
  for (const [key, label] of options) {
    const option = el("option", "", label);
    option.value = key;
    node.append(option);
  }
  node.value = value;
  return node;
}

function canEdit(role) {
  return role === "owner" || role === "editor";
}

function seconds(frames) {
  return (frames / 30).toFixed(1) + " s";
}

function known(value) {
  return value != null;
}

function figure(metric) {
  if (!metric || metric.value == null) return "Unknown";
  return String(metric.value) + (metric.unit ? " " + metric.unit : "");
}

function effortValue(value, suffix = "") {
  if (value == null) return "Unknown";
  return String(value) + suffix;
}

function statusText(latest) {
  if (!latest) return "No observations";
  return STATUS_LABEL[latest.status] || latest.status;
}

function accountName(latest, accounts, accountId) {
  if (latest?.accountLabel) return latest.accountLabel;
  const profile = accounts?.find((row) => row.id === accountId);
  if (profile) return profile.label + (profile.removed ? " · removed" : "");
  return "No linked profile";
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

function svgBars(host, bars) {
  const doc = host.ownerDocument;
  const ns = "http://www.w3.org/2000/svg";
  const svg = doc.createElementNS(ns, "svg");
  const width = 320;
  const height = 120;
  const max = Math.max(...bars.points.map((point) => point.value), 1);
  svg.setAttribute("viewBox", "0 0 " + width + " " + height);
  svg.setAttribute("role", "img");
  svg.setAttribute(
    "aria-label",
    bars.metric +
      " on comparable deliveries: " +
      bars.points.map((point) => point.name + " " + point.value).join(", "),
  );
  svg.style.width = "100%";
  svg.style.height = "auto";
  bars.points.forEach((point, index) => {
    const slot = width / bars.points.length;
    const barHeight = Math.max(2, (point.value / max) * 78);
    const rect = doc.createElementNS(ns, "rect");
    rect.setAttribute("x", String(index * slot + slot * 0.2));
    rect.setAttribute("y", String(92 - barHeight));
    rect.setAttribute("width", String(slot * 0.6));
    rect.setAttribute("height", String(barHeight));
    rect.setAttribute("fill", "currentColor");
    const label = doc.createElementNS(ns, "text");
    label.setAttribute("x", String(index * slot + slot / 2));
    label.setAttribute("y", "112");
    label.setAttribute("text-anchor", "middle");
    label.setAttribute("fill", "currentColor");
    label.setAttribute("font-size", "10");
    label.textContent = point.name.slice(0, 12);
    svg.append(rect, label);
  });
  return svg;
}

function retentionMeter(latest) {
  const metric = latest?.metrics.find(
    (entry) =>
      entry.kind === "retention" &&
      entry.value != null &&
      entry.value >= 0 &&
      entry.value <= 100,
  );
  if (!metric) return null;
  const meter = el("progress");
  meter.max = 100;
  meter.value = metric.value;
  meter.setAttribute(
    "aria-label",
    metric.name + " " + metric.value + (metric.unit ? " " + metric.unit : ""),
  );
  return el("div", "ws-stack", el("p", "ws-note", metric.name), meter);
}

function metricList(metrics) {
  if (!metrics.length) return null;
  return el(
    "dl",
    "ws-pair results-metrics",
    ...metrics.flatMap((metric) => [
      el("dt", "", metric.name),
      el(
        "dd",
        metric.value == null
          ? "is-unknown"
          : metric.value === 0
            ? "is-zero"
            : "",
        figure(metric),
      ),
    ]),
  );
}

export async function mount(host, ctx) {
  const alive = () => !ctx.signal?.aborted;
  let data = null;
  let network = CHANNELS.includes(ctx.channel) ? ctx.channel : "instagram";
  let metrics = [],
    accountId,
    dirty = false,
    view = "overview";
  const setDirty = (value) => {
    dirty = value;
    ctx.setDirty?.(value);
  };
  host.addEventListener(
    "input",
    (event) => {
      if (event.target.closest(".results-form")) setDirty(true);
    },
    { signal: ctx.signal },
  );
  function change(callback) {
    if (dirty && !confirm("Discard the unsaved results form?")) return false;
    setDirty(false);
    callback();
    return true;
  }
  async function switchTo(channel, profile) {
    const was = [network, accountId];
    network = channel;
    accountId = profile;
    view = "overview";
    host.inert = true;
    try {
      await load();
      if (alive()) draw();
    } catch (error) {
      [network, accountId] = was;
      if (alive()) ctx.notify(error.message, true);
    } finally {
      host.inert = false;
    }
  }

  async function load() {
    data = await ctx.request("read", { network, accountId });
    accountId = data.accountId;
    const latest = data.groups.find(
      (group) => group.channel === network,
    )?.latest;
    metrics = latest?.metrics.map((metric) => ({ ...metric })) ?? [];
  }

  async function run(action, payload) {
    if (host.inert) return;
    host.inert = true;
    try {
      await ctx.request(action, payload);
      setDirty(false);
      if (action === "record") view = "overview";
      await load();
      if (alive()) {
        draw();
        ctx.notify("Results saved in this workspace.");
      }
    } catch (error) {
      if (alive())
        ctx.notify(error?.message || "Results request failed.", true);
    } finally {
      host.inert = false;
    }
  }

  function metricEditor() {
    const wrap = el("div", "ws-stack");
    function refreshRows() {
      setDirty(true);
      wrap.replaceWith(metricEditor());
    }
    const list = el("div", "ws-stack");
    const rows = metrics.length
      ? metrics
      : [{ name: "", kind: "views", value: null, unit: "" }];
    rows.forEach((metric, index) => {
      const name = input("text", metric.name);
      name.maxLength = 80;
      const kind = select(KINDS, metric.kind || "views");
      const value = input("number", metric.value == null ? "" : metric.value);
      value.min = "0";
      value.step = "any";
      const unit = input("text", metric.unit || "");
      unit.maxLength = 16;
      const missing = el("input");
      missing.type = "checkbox";
      missing.checked = metric.value == null;
      value.disabled = missing.checked;
      const sync = () => {
        value.disabled = missing.checked;
        if (missing.checked) value.value = "";
        metrics[index] = {
          name: name.value,
          kind: kind.value,
          value:
            missing.checked || value.value === "" ? null : Number(value.value),
          unit: unit.value,
        };
      };
      name.oninput =
        kind.onchange =
        value.oninput =
        unit.oninput =
        missing.onchange =
          sync;
      if (!metrics[index]) metrics[index] = { ...metric };
      list.append(
        el(
          "div",
          "ws-item results-metric",
          el(
            "div",
            "ws-grid",
            field("Native metric name", name),
            field("Kind", kind),
          ),
          el("div", "ws-grid", field("Value", value), field("Unit", unit)),
          el("label", "ws-row", missing, "Value unknown"),
          button(
            "Remove metric",
            () => {
              metrics.splice(index, 1);
              refreshRows();
            },
            "quiet",
          ),
        ),
      );
    });
    metrics = rows.map((metric, index) => metrics[index] || { ...metric });
    wrap.append(
      list,
      button(
        "Add metric",
        () => {
          metrics.push({ name: "", kind: "other", value: null, unit: "" });
          refreshRows();
        },
        "surface",
        "plus",
      ),
    );
    return wrap;
  }

  function recordForm(latest) {
    const source = input("number", latest?.revision ?? ctx.episode.revision);
    source.min = 0;
    source.max = ctx.episode.revision;
    source.step = 1;
    const status = select(STATUSES, latest?.status || "recorded");
    const consulted = input("date", latest?.consultedAt || today());
    const published = input("date", latest?.publishedAt || "");
    const windowField = input("text", latest?.window || "");
    windowField.maxLength = 80;
    windowField.setAttribute("list", "results-windows");
    const windows = el("datalist");
    windows.id = "results-windows";
    for (const label of WINDOWS) {
      const option = el("option");
      option.value = label;
      windows.append(option);
    }
    const link = input("url", latest?.link || "");
    link.maxLength = 500;
    const reason = el("textarea");
    reason.maxLength = 240;
    reason.value = latest?.reason || "";
    const save = button(
      "Save observation",
      () => {
        const payload = {
          version: data.version,
          channel: network,
          accountId,
          sourceRevision: source.valueAsNumber,
          status: status.value,
          consultedAt: consulted.value,
          window: windowField.value,
          publishedAt: published.value || null,
          link: link.value || null,
          reason: reason.value,
          metrics: metrics
            .filter((metric) => metric.name.trim())
            .map((metric) => ({
              name: metric.name,
              kind: metric.kind,
              value: metric.value,
              unit: metric.unit || null,
            })),
        };
        run("record", payload);
      },
      "primary",
    );
    return el(
      "div",
      "ws-stack",
      el(
        "p",
        "ws-note",
        "Choose “Value unknown” for missing figures. Enter 0 only when the network reported zero.",
      ),
      el(
        "div",
        "ws-grid",
        field("Publication state", status),
        field("Revision used for this post", source),
      ),
      el(
        "div",
        "ws-grid",
        field("Consulted on", consulted),
        field("Published on", published),
      ),
      el(
        "div",
        "ws-grid",
        field("Measurement window", windowField),
        field("Public link", link),
      ),
      windows,
      field("Why a figure is missing", reason),
      el("h3", "", "Native metrics"),
      metricEditor(),
      el("div", "ws-actions", save),
    );
  }

  function effortForm() {
    const effort = data.effort;
    const attention = input("number", effort?.attentionMin ?? "");
    const wait = input("number", effort?.waitMin ?? "");
    const changes = input("number", effort?.manualChanges ?? "");
    const reviews = input("number", effort?.reviews ?? "");
    const cost = input("number", effort?.externalCost ?? "");
    const currency = input("text", effort?.currency || "");
    for (const node of [attention, wait, cost]) {
      node.min = "0";
      node.step = "any";
    }
    changes.min = reviews.min = "0";
    changes.step = reviews.step = "1";
    currency.maxLength = 8;
    const read = (node, integer = false) => {
      if (node.value === "") return null;
      const value = Number(node.value);
      return integer ? Math.trunc(value) : value;
    };
    return el(
      "div",
      "ws-stack",
      el(
        "p",
        "ws-note",
        "Leave a field blank when the amount is unknown. Enter 0 only when the recorded value is zero.",
      ),
      el(
        "div",
        "ws-grid",
        field("Attention minutes", attention),
        field("Wait minutes", wait),
      ),
      el(
        "div",
        "ws-grid",
        field("Manual changes", changes),
        field("Reviews", reviews),
      ),
      el(
        "div",
        "ws-grid",
        field("External cost", cost),
        field("Currency", currency),
      ),
      el(
        "div",
        "ws-actions",
        button(
          "Save effort",
          () => {
            run("effort", {
              version: data.version,
              attentionMin: read(attention),
              waitMin: read(wait),
              manualChanges: read(changes, true),
              reviews: read(reviews, true),
              externalCost: read(cost),
              currency: currency.value || null,
            });
          },
          "primary",
        ),
      ),
    );
  }

  function learningForm() {
    const learning = data.learning;
    const proposal = data.proposal;
    const suggestion = el("textarea");
    suggestion.maxLength = 240;
    suggestion.value =
      learning && learning.status !== "dismissed"
        ? learning.suggestion
        : proposal?.suggestion || "";
    const alternative = el("textarea");
    alternative.maxLength = 240;
    alternative.value =
      learning && learning.status !== "dismissed"
        ? learning.alternative
        : proposal?.alternative || "";
    if (!canEdit(ctx.role)) {
      suggestion.disabled = true;
      alternative.disabled = true;
    }
    const payload = () => ({
      version: data.version,
      suggestion: suggestion.value,
      alternative: alternative.value,
      network,
    });
    const actions = el("div", "ws-actions");
    if (canEdit(ctx.role)) {
      actions.append(
        button("Save note", () => run("note", payload()), "surface"),
        button(
          "Accept for next piece",
          () => run("accept", payload()),
          "primary",
        ),
        button(
          "Dismiss",
          () => run("dismiss", { version: data.version }),
          "quiet",
        ),
      );
    }
    return el(
      "div",
      "ws-stack",
      learning
        ? el(
            "span",
            "ws-chip",
            learning.status === "accepted"
              ? "Accepted"
              : learning.status === "dismissed"
                ? "Dismissed"
                : "Draft",
          )
        : proposal
          ? el("span", "ws-chip", "Suggested from recorded deliveries")
          : el(
              "p",
              "ws-empty",
              "No learning note yet. Record observations first, then write what to try on the next piece.",
            ),
      field("What to try next", suggestion),
      field("Alternative explanation", alternative),
      proposal?.examples?.length
        ? el(
            "div",
            "ws-stack",
            ...proposal.examples.map((example) => el("p", "ws-note", example)),
          )
        : "",
      actions,
    );
  }

  function observationView(latest, duration) {
    const account = accountName(latest, data.accounts, accountId);
    const revision = latest?.revision ?? ctx.episode.revision;
    const facts = el(
      "dl",
      "result-facts",
      el("dt", "", "Account"),
      el("dd", "", account),
      el("dt", "", "Version"),
      el("dd", "", "r" + revision),
      el("dt", "", "Cut duration"),
      el("dd", "", seconds(latest?.durationFrames ?? duration)),
    );
    if (!latest)
      return el(
        "div",
        "result-empty",
        el("h2", "", "No observations"),

        facts,
        el(
          "p",
          "ws-note",
          canEdit(ctx.role)
            ? "Use the account’s own figures for the first observation."
            : "An owner or editor can record the figures shown on the account.",
        ),
      );
    const metricsList = latest.metrics.length
      ? metricList(latest.metrics)
      : el(
          "p",
          "ws-note",
          latest.status === "recorded"
            ? "No native metrics entered."
            : latest.reason,
        );
    const link = latest.link
      ? el("a", "ws-link", latest.link)
      : el("p", "ws-note", "No public link recorded.");
    if (latest.link) {
      link.href = latest.link;
      link.rel = "noopener noreferrer";
      link.target = "_blank";
    }
    if (latest.consultedAt) {
      facts.append(el("dt", "", "Consulted"), el("dd", "", latest.consultedAt));
    }
    if (latest.window) {
      facts.append(el("dt", "", "Window"), el("dd", "", latest.window));
    }
    return el(
      "div",
      "ws-stack",
      el("h2", "", statusText(latest)),
      el("span", "ws-chip", "Entered by hand"),
      facts,
      latest.publishedAt
        ? el("p", "ws-note", "Published " + latest.publishedAt)
        : "",
      latest.reason && latest.status !== "recorded"
        ? el("p", "ws-warning", latest.reason)
        : "",
      metricsList,
      retentionMeter(latest) || "",
      link,
    );
  }

  function channelLead(entry) {
    const latest = entry.latest;
    if (!latest) return { value: "No observations" };
    const first = latest.metrics.find((row) => row.value != null);
    if (first) return { value: figure(first), note: first.name };
    if (latest.metrics.length)
      return { value: "Unknown", note: latest.metrics[0].name };
    return { value: statusText(latest), note: "No native metrics" };
  }

  function draw() {
    if (!alive() || !data) return;
    ctx.showHeading(network);
    const group = data.groups.find((entry) => entry.channel === network);
    const duration = data.durationFrames ?? cutDuration(ctx.episode, network);
    const switcher = el("div", "result-channels");
    for (const entry of data.groups) {
      const channel = entry.channel;
      const item = button(
        "",
        () => change(() => switchTo(channel, undefined)),
        "result-channel",
      );
      const lead = channelLead(entry);
      const cut = seconds(
        entry.latest?.durationFrames ?? cutDuration(ctx.episode, channel),
      );
      const revision = entry.latest?.revision ?? ctx.episode.revision;
      item.setAttribute("aria-pressed", String(channel === network));
      item.append(
        el(
          "span",
          "ws-row",
          logo(el("i"), channel),
          el("b", "", networks[channel]),
        ),
        el("span", "result-figure", lead.value),
        lead.note ? el("span", "ws-note", lead.note) : "",
        el(
          "span",
          "result-cut",
          cut +
            " cut · r" +
            revision +
            (revision === ctx.episode.revision &&
            ctx.episode.outputs[channel].approved
              ? " · Approved"
              : ""),
        ),
      );
      switcher.append(item);
    }
    const picker = select(
      [
        ["", "No linked profile"],
        ...data.accounts.map((profile) => [
          profile.id,
          profile.label + (profile.removed ? " · removed" : ""),
        ]),
      ],
      accountId || "",
    );
    picker.setAttribute("aria-label", "Account for results");
    picker.onchange = () => {
      const next = picker.value || null;
      if (!change(() => switchTo(network, next)))
        picker.value = accountId || "";
    };
    const tabs = el("div", "result-views");
    for (const [key, name, glyph] of [
      ["overview", "Observation", "chart-no-axes-column"],
      ["compare", "Compare episodes", "columns-2"],
      ["effort", "Time & cost", "timer"],
      ["learn", "Next piece", "lightbulb"],
    ]) {
      const tab = button(
        name,
        () =>
          change(() => {
            view = key;
            metrics = group.latest?.metrics.map((m) => ({ ...m })) ?? [];
            draw();
          }),
        "quiet",
        glyph,
      );
      if (key === view) tab.setAttribute("aria-current", "page");
      tabs.append(tab);
    }
    const history = group?.history?.length
      ? el(
          "details",
          "results-history",
          el("summary", "", "History"),
          ...group.history
            .slice()
            .reverse()
            .map((entry) =>
              el(
                "div",
                "ws-item",
                el(
                  "span",
                  "ws-chip",
                  statusText(entry) + " · r" + entry.revision,
                ),
                el(
                  "p",
                  "ws-note",
                  (entry.accountLabel || "No linked profile") +
                    " · Consulted " +
                    entry.consultedAt +
                    " · " +
                    entry.window,
                ),
                entry.reason ? el("p", "ws-note", entry.reason) : "",
                ...(entry.metrics.length
                  ? entry.metrics.map((metric) =>
                      el("p", "ws-note", metric.name + ": " + figure(metric)),
                    )
                  : [el("p", "ws-note", "No native metrics entered.")]),
              ),
            ),
        )
      : "";
    const comparable = data.comparable.length
      ? el(
          "div",
          "ws-stack",
          ...data.comparable.map((row) =>
            el(
              "div",
              "ws-item",
              el("b", "", row.name + (row.current ? " · this episode" : "")),
              el(
                "span",
                "ws-chip",
                row.comparable ? "Comparable" : "Same network",
              ),
              el(
                "p",
                "ws-note",
                (row.accountLabel || "No linked profile") +
                  " · r" +
                  row.revision +
                  " · " +
                  seconds(row.durationFrames) +
                  " cut" +
                  (row.ageDays == null
                    ? ""
                    : " · " + row.ageDays + " days public") +
                  " · " +
                  row.window +
                  " · consulted " +
                  row.consultedAt,
              ),
              el("p", "ws-note", statusText({ status: row.status })),
              ...(row.metrics.length
                ? row.metrics.map((metric) =>
                    el("p", "ws-note", metric.name + ": " + figure(metric)),
                  )
                : [el("p", "ws-note", "No native metrics entered.")]),
            ),
          ),
        )
      : el(
          "p",
          "ws-empty",
          "No recorded deliveries on this network yet. Comparisons appear after observations are entered by hand.",
        );
    const visual = data.bars
      ? el(
          "div",
          "ws-stack results-bars",
          el("p", "ws-note", data.bars.metric + " on comparable deliveries"),
          svgBars(host, data.bars),
        )
      : "";
    const effortView = data.effort
      ? el(
          "dl",
          "ws-pair",
          el("dt", "", "Attention minutes"),
          el(
            "dd",
            known(data.effort.attentionMin) ? "" : "is-unknown",
            effortValue(data.effort.attentionMin),
          ),
          el("dt", "", "Wait minutes"),
          el(
            "dd",
            known(data.effort.waitMin) ? "" : "is-unknown",
            effortValue(data.effort.waitMin),
          ),
          el("dt", "", "Manual changes"),
          el(
            "dd",
            known(data.effort.manualChanges) ? "" : "is-unknown",
            effortValue(data.effort.manualChanges),
          ),
          el("dt", "", "Reviews"),
          el(
            "dd",
            known(data.effort.reviews) ? "" : "is-unknown",
            effortValue(data.effort.reviews),
          ),
          el("dt", "", "External cost"),
          el(
            "dd",
            known(data.effort.externalCost) ? "" : "is-unknown",
            effortValue(
              data.effort.externalCost,
              data.effort.currency ? " " + data.effort.currency : "",
            ),
          ),
        )
      : el(
          "p",
          "ws-empty",
          "No editorial effort recorded. Enter minutes, reviews and any external cost by hand.",
        );
    const panel = el("section", "ws-section results-form");
    if (view === "overview") {
      const meta = el(
        "div",
        "ws-stack",
        el(
          "span",
          "plan-label",
          icon(el("span"), "film"),
          networks[network] + " · " + (group.title || ctx.episode.name),
        ),
        observationView(group.latest, duration),
      );
      const root = el(
        "div",
        "result-shot",
        el(
          "figure",
          "result-frame",
          deliveryFrame(ctx, network, group.latest?.revision),
          el("figcaption", "result-frame-size", SIZE[network]),
        ),
        meta,
      );
      const summary = el(
        "div",
        "ws-stack result-summary",
        root,
        el(
          "p",
          "ws-note result-manual",
          "Audience data is entered by hand and stays in this workspace.",
        ),
        history,
      );
      panel.append(summary);
      if (
        canEdit(ctx.role) &&
        !data.accounts.find((a) => a.id === accountId)?.removed
      ) {
        const form = el(
          "details",
          "result-record",
          el(
            "summary",
            "",
            group.latest
              ? "Record another observation"
              : "Record an observation",
          ),
          recordForm(group.latest),
        );
        form.open = !group.latest;
        panel.classList.add("result-observation");
        panel.append(form);
      }
    } else if (view === "compare") {
      panel.append(
        el("h3", "", "Comparable episodes"),
        el(
          "p",
          "ws-note",
          "Compare native metrics for one network and profile over the same measurement window. Duration and time since publication should be similar.",
        ),
        visual,
        comparable,
      );
    } else if (view === "effort") {
      panel.append(
        el("h3", "", "Editorial effort"),
        el(
          "p",
          "ws-note",
          "Leave unknown values blank. Enter zero only for a measured zero.",
        ),
        data.effort || !canEdit(ctx.role) ? effortView : "",
        canEdit(ctx.role) ? effortForm() : "",
      );
    } else panel.append(el("h3", "", "What to try next"), learningForm());
    const profiles = el(
      "div",
      "result-profiles",
      picker,
      button(
        "Manage profiles",
        () => ctx.open("accounts", { channel: network }),
        "quiet",
        "arrow-up-right",
      ),
    );
    host.replaceChildren(
      switcher,
      el("div", "result-head", tabs, profiles),
      panel,
    );
  }

  try {
    await load();
    if (alive()) draw();
  } catch (error) {
    if (error?.name === "AbortError" || !alive()) return;
    ctx.notify(error?.message || "Could not load results.", true);
    host.replaceChildren(
      el("p", "ws-error", error?.message || "Could not load results."),
    );
  }
}
