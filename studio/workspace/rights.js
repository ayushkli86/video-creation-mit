import {
  button,
  el,
  icon,
  networks,
  logo,
  promptAction,
} from "../episodes/ui.js";

import { projectLabel } from "./footage.js";

const KINDS = [
  ["source", "Source recording"],
  ["audio", "Audio"],
  ["music", "Music"],
  ["voice", "Talent / voice"],
  ["image", "Imagery"],
  ["generated", "Generated asset"],
];
const PERMISSIONS = [
  ["unknown", "Unknown"],
  ["owned", "Own work"],
  ["licensed", "Licensed"],
  ["platform", "Platform library"],
  ["denied", "Not permitted"],
];
const CHANNELS = ["tiktok", "youtube", "x", "instagram"];
const KIND_LABEL = Object.fromEntries(KINDS);
const PERMISSION_LABEL = Object.fromEntries(PERMISSIONS);

function field(label, control) {
  return el("label", "ws-field", label, control);
}

function input(value = "") {
  const node = el("input");
  node.type = "text";
  node.value = value;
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

function unique(items) {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    const text = String(item || "").trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    out.push(text);
  }
  return out;
}

function networkName(channel) {
  return networks[channel] || channel;
}

function scopeChecks(selected = []) {
  const chosen = new Set(selected);
  const box = el("div", "ws-row ch-scope");
  const inputs = [];
  for (const channel of CHANNELS) {
    const check = el("input");
    check.type = "checkbox";
    check.checked = chosen.has(channel);
    check.value = channel;
    inputs.push(check);
    box.append(el("label", "ws-row", check, networkName(channel)));
  }
  return {
    node: box,
    value: () =>
      inputs.filter((check) => check.checked).map((check) => check.value),
  };
}

function canEdit(role) {
  return role === "owner" || role === "editor";
}

function canReview(role) {
  return role === "owner" || role === "reviewer";
}

export async function mount(host, ctx) {
  const alive = () => !ctx.signal?.aborted;
  let data = null;
  let editing = null;
  let adding = false;
  let changed = false;
  function setDirty(value) {
    changed = value;
    ctx.setDirty?.(value);
  }
  function guard(callback) {
    if (!changed) return callback();
    promptAction(
      "Discard asset edits?",
      "This action will close the unsaved asset form.",
      "Discard edits",
      () => {
        setDirty(false);
        callback();
      },
    );
  }

  async function load() {
    data = await ctx.request("read", {});
  }

  async function run(action, payload) {
    if (changed && action !== "add" && action !== "update")
      return guard(() => run(action, payload));
    try {
      data = await ctx.request(action, payload);
      setDirty(false);
      editing = null;
      adding = false;
      if (alive()) draw();
    } catch (error) {
      if (error?.name === "AbortError" || !alive()) return;
      ctx.notify(error?.message || "Rights request failed.", true);
    }
  }

  function itemForm(item) {
    const existing = Boolean(item?.id);
    const label = input(item?.label || "");
    const kind = select(KINDS, item?.kind || "music");
    const provenance = input(item?.provenance || "");
    const permission = select(PERMISSIONS, item?.permission || "unknown");
    const reference = input(item?.reference || "");
    const scope = scopeChecks(item?.scope || []);
    const scopeField = el(
      "fieldset",
      "ws-field",
      el("legend", "", "Scope"),
      scope.node,
    );
    const save = button(
      existing ? "Save" : "Add asset",
      () => {
        const payload = {
          version: data.version,
          label: label.value,
          kind: kind.value,
          provenance: provenance.value,
          permission: permission.value,
          scope: scope.value(),
          reference: reference.value,
        };
        if (existing) run("update", { ...payload, id: item.id });
        else run("add", payload);
      },
      "primary",
    );
    const actions = el("div", "ws-actions ch-actions");
    if (existing || adding)
      actions.append(
        button(
          "Cancel",
          () => {
            editing = null;
            adding = false;
            setDirty(false);
            draw();
          },
          "quiet",
        ),
      );
    actions.append(save);
    const form = el(
      "div",
      "ws-stack rights-form",
      existing ? el("p", "ch-kicker", "Editing " + item.label) : "",
      field("Label", label),
      el(
        "div",
        "ws-grid",
        field("Kind", kind),
        field("Permission", permission),
      ),
      field("Provenance", provenance),
      scopeField,
      field("Supporting reference", reference),
      actions,
    );
    form.oninput = () => setDirty(true);
    return form;
  }

  function itemRow(item) {
    if (editing === item.id) return el("div", "ws-item", itemForm(item));
    const details = el(
      "div",
      "ws-stack",
      el("b", "ch-label", item.label),
      el(
        "div",
        "ch-banner",
        el("span", "ws-chip", KIND_LABEL[item.kind] || item.kind),
        el("span", "ws-chip", item.status),
        el(
          "span",
          "ws-chip" +
            (item.permission === "denied" || item.permission === "unknown"
              ? " is-blocked"
              : " is-ready"),
          PERMISSION_LABEL[item.permission] || item.permission,
        ),
      ),
      el(
        "p",
        "ch-meta",
        item.scope.map((channel) => networkName(channel)).join(", ") ||
          "No destination",
      ),
    );
    if (item.provenance)
      details.append(el("p", "ws-note", "Provenance: " + item.provenance));
    if (item.reference)
      details.append(el("p", "ws-note", "Reference: " + item.reference));
    const actions = el("div", "ws-actions ch-actions");
    if (item.status !== "retired" && canReview(ctx.role)) {
      actions.append(
        button(
          "Verify",
          () =>
            run("review", {
              version: data.version,
              id: item.id,
              decision: "verified",
            }),
          "surface",
        ),
        button(
          "Deny",
          () =>
            run("review", {
              version: data.version,
              id: item.id,
              decision: "denied",
            }),
          "quiet",
        ),
      );
    }
    if (item.status !== "retired" && canEdit(ctx.role)) {
      actions.append(
        button(
          "Edit",
          () =>
            guard(() => {
              editing = item.id;
              adding = false;
              draw();
            }),
          "quiet",
        ),
        button(
          "Retire",
          () => run("retire", { version: data.version, id: item.id }),
          "danger",
        ),
      );
    }
    return el("div", "ws-item ch-asset", details, actions);
  }

  function draw() {
    if (!alive() || !data) return;
    const source = ctx.episode?.source;
    const live = data.items.filter((item) => item.status !== "retired");
    const retired = data.items.filter((item) => item.status === "retired");
    const blockers = unique(data.blockers);
    const channel = CHANNELS.includes(ctx.channel) ? ctx.channel : "instagram";
    const verified = live.filter((item) => item.status === "verified").length;
    const complete = data.cleared && data.clearedChannels?.includes(channel);
    const status = el(
      "div",
      "ch-banner rights-state",
      logo(el("i"), channel),
      el("strong", "", networkName(channel)),
      el(
        "span",
        "ws-chip " + (complete ? "is-ready" : "is-blocked"),
        complete ? "Cleared" : "Not cleared",
      ),
      el(
        "span",
        "ch-meta",
        verified + " of " + live.length + " assets verified",
      ),
    );
    const register = el(
      "div",
      "ws-stack",
      status,
      el(
        "p",
        "ws-note",
        source
          ? source.name + (source.hasAudio ? " · Audio included" : " · Silent")
          : "No source recording is attached.",
      ),
    );
    if (data.cleared)
      register.append(
        el(
          "p",
          "ws-note",
          data.clearedChannels?.length
            ? "Permissions cover " +
                data.clearedChannels.map(networkName).join(", ") +
                "."
            : "No destination has permission for every active asset.",
        ),
      );
    if (blockers.length)
      register.append(
        el(
          "div",
          "ch-blockers",
          ...blockers.map((text) => el("p", "ws-warning", text)),
        ),
      );
    else if (!data.cleared)
      register.append(
        el("p", "ws-note", "A person must clear rights after review."),
      );
    const heading = el(
      "section",
      "ws-section rights-summary ch-identity",
      projectLabel(ctx.episode),
      register,
    );
    const strip = el(
      "div",
      "ch-strip",
      icon(
        el(
          "p",
          "ch-private",
          "Private register of sources and permissions. Media stays here.",
        ),
        "lock-keyhole",
      ),
      el("span", "ch-meta", "Register v" + data.version),
    );
    const list = live.length
      ? el("div", "ws-stack", ...live.map(itemRow))
      : el(
          "p",
          "ws-empty",
          canEdit(ctx.role)
            ? "Add the recording, then declare any music, voice or artwork used."
            : "An editor must declare the source recording first.",
        );
    const declared = el(
      "section",
      "ws-section rights-declared",
      el("h3", "", "Declared assets"),
      list,
    );
    if (retired.length)
      declared.append(
        el(
          "details",
          "ch-more",
          el("summary", "", "Retired"),
          el("div", "ws-stack", ...retired.map(itemRow)),
        ),
      );
    const sections = [strip, heading];
    const needsSource = !live.some((item) => item.kind === "source");
    if (live.length || retired.length || !canEdit(ctx.role))
      sections.push(declared);
    if (canEdit(ctx.role)) {
      const draft = needsSource
        ? { kind: "source", label: source?.name || "" }
        : null;
      sections.push(
        (adding || needsSource) && !editing
          ? el(
              "section",
              "ws-section rights-add",
              el(
                "h3",
                "",
                needsSource ? "Declare source recording" : "Add asset",
              ),
              itemForm(draft),
            )
          : el(
              "section",
              "ws-section rights-add ch-add",
              el("h3", "", "Add asset"),
              el(
                "p",
                "ws-note",
                "Record permission for music, voice, imagery or another declared asset.",
              ),
              el(
                "div",
                "ws-actions ch-actions",
                button(
                  "Add asset",
                  () =>
                    guard(() => {
                      editing = null;
                      adding = true;
                      draw();
                    }),
                  "primary",
                ),
              ),
            ),
      );
    }
    const review = el(
      "section",
      "ws-section rights-review",
      el("h3", "", "Human review"),
      el(
        "p",
        "ws-note",
        "Verify the source and each asset before clearing the register.",
      ),
    );
    if (!live.length)
      review.append(
        el(
          "ol",
          "rights-steps",
          el("li", "", "Record where the clip came from and who owns it."),
          el("li", "", "Select the destinations covered by the permission."),
          el(
            "li",
            "",
            "Add a supporting reference and declare any music, voice or artwork separately.",
          ),
        ),
      );
    if (canReview(ctx.role)) {
      const clear = button(
        data.cleared ? "Cleared" : "Clear rights",
        () => run("clear", { version: data.version, confirm: true }),
        "primary",
      );
      clear.disabled = !data.ready || data.cleared;
      review.append(el("div", "ws-actions ch-actions", clear));
    } else {
      review.append(
        el(
          "p",
          "ws-note",
          "Only a reviewer or the owner can verify assets and clear rights.",
        ),
      );
    }
    sections.push(review);
    host.replaceChildren(...sections.filter(Boolean));
  }

  try {
    await load();
    if (alive()) draw();
  } catch (error) {
    if (error?.name === "AbortError" || !alive()) return;
    ctx.notify(error?.message || "Could not load rights.", true);
    host.replaceChildren(
      el("p", "ws-error", error?.message || "Could not load rights."),
    );
  }
}
