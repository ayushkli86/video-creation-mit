import { deliveryFrame } from "./footage.js";
import { button, el, icon, logo, networks } from "../episodes/ui.js";

const CHANNELS = ["tiktok", "youtube", "x", "instagram"];
const ROUTES = [
  ["manual", "Manual delivery"],
  ["buffer", "Buffer rehearsal"],
  ["direct", "Direct rehearsal"],
];
const PERMISSIONS = [
  ["unknown", "Unknown"],
  ["granted", "Granted in report"],
  ["expired", "Expired"],
  ["missing", "Missing"],
];
const ACCOUNT_TYPES = [
  ["unknown", "Unknown"],
  ["personal", "Personal"],
  ["professional", "Professional"],
];
const CHANNEL_PRIVACY = {
  tiktok: [
    ["", "Not selected"],
    ["public", "Public"],
    ["friends", "Friends"],
    ["private", "Private"],
  ],
  instagram: [
    ["", "Not selected"],
    ["public", "Public"],
    ["private", "Private"],
  ],
  youtube: [
    ["", "Not selected"],
    ["public", "Public"],
    ["unlisted", "Unlisted"],
    ["private", "Private"],
  ],
  x: [
    ["", "Not selected"],
    ["public", "Public"],
    ["protected", "Protected"],
  ],
};
const TRI = [
  ["", "Not selected"],
  ["false", "Off"],
  ["true", "On"],
];
const ROUTE_LABEL = Object.fromEntries(ROUTES);
const PERMISSION_LABEL = Object.fromEntries(PERMISSIONS);
const SHARED_REMINDERS = [
  "Dry run only. Nothing is published from this computer.",
  "No channel profile is selected. Manual delivery is still available.",
];

function field(label, control) {
  return el("label", "ws-field", label, control);
}

function input(value = "", type = "text") {
  const node = el("input");
  node.type = type;
  node.value = value ?? "";
  return node;
}

function select(options, value) {
  const node = el("select");
  for (const [key, label] of options) {
    const option = el("option", "", label);
    option.value = key;
    node.append(option);
  }
  node.value = value ?? "";
  return node;
}

function tri(value) {
  return value === true ? "true" : value === false ? "false" : "";
}

function fromTri(value) {
  if (value === "true") return true;
  if (value === "false") return false;
  return null;
}

function optionalInt(node) {
  const raw = node.value.trim();
  if (!raw) return null;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0)
    throw Error("Enter a whole number or leave the field empty.");
  return value;
}

function privacyOptions(channel, account) {
  if (account?.privacyOptions?.length)
    return [
      ["", "Not selected"],
      ...account.privacyOptions.map((item) => [item, item]),
    ];
  return CHANNEL_PRIVACY[channel] || [["", "Not selected"]];
}

function canEdit(role) {
  return role === "owner";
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

function channelOrder(active) {
  if (!CHANNELS.includes(active)) return [...CHANNELS];
  return [active, ...CHANNELS.filter((key) => key !== active)];
}

function networkName(channel) {
  return networks[channel] || channel;
}

function routeLabel(route) {
  return ROUTE_LABEL[route] || route || "Manual delivery";
}

function permissionLabel(value) {
  return PERMISSION_LABEL[value] || value || "Unknown";
}

export async function mount(host, ctx) {
  const alive = () => !ctx.signal?.aborted;
  let data = null;
  let checks = {};
  let editing = null;
  let adding = false;
  const expanded = new Set();
  const drafts = new Map();
  let picture;
  const rehearsal = { bytes: "", pending: "" };

  async function load() {
    data = await ctx.request("read", {});
  }

  async function refreshChecks() {
    const next = {};
    const bytes =
      rehearsal.bytes.trim() === "" ? undefined : Number(rehearsal.bytes);
    const pending =
      rehearsal.pending.trim() === "" ? undefined : Number(rehearsal.pending);
    for (const channel of CHANNELS) {
      const payload = { channel };
      if (Number.isInteger(bytes) && bytes >= 0) payload.bytes = bytes;
      if (Number.isInteger(pending) && pending >= 0) payload.pending = pending;
      next[channel] = await ctx.request("check", payload);
    }
    checks = next;
  }

  async function run(action, payload) {
    try {
      data = await ctx.request(action, payload);
      if (action === "destination") drafts.delete(payload.channel);
      editing = null;
      adding = false;
      ctx.setDirty(drafts.size > 0);
      await refreshChecks();
      if (alive()) draw();
    } catch (error) {
      if (error?.name === "AbortError" || !alive()) return;
      ctx.notify(error?.message || "Accounts request failed.", true);
    }
  }

  function settingsOf(channel) {
    return (
      data.destinations[channel]?.settings || {
        privacy: "",
        comments: null,
        duet: null,
        stitch: null,
        madeForKids: null,
        disclosure: null,
        nativeFinish: null,
      }
    );
  }

  function destinationCard(channel) {
    const draft = drafts.get(channel);
    const dest = draft ?? data.destinations[channel];
    const settings = draft?.settings ?? settingsOf(channel);
    const profiles = data.accounts.filter(
      (account) => account.channel === channel,
    );
    const active = channel === ctx.channel;
    const open = active || expanded.has(channel);
    const result = checks[channel];
    const output = ctx.episode?.outputs?.[channel];
    const issues = unique(result?.issues || []);
    const reminders = unique(result?.reminders || []).filter(
      (text) => !SHARED_REMINDERS.includes(text),
    );
    const card = el("section", "ws-section accounts-destination");
    card.dataset.channel = channel;
    if (active) {
      card.classList.add("is-active");
      card.setAttribute("aria-current", "true");
    } else if (!open) card.classList.add("is-compact");

    const title = el(
      "div",
      "ch-dest",
      logo(el("i"), channel),
      el("h3", "ch-label", networkName(channel)),
    );
    if (active) title.append(el("span", "ch-active", "Current destination"));
    const badge = el("span", "ws-chip");
    badge.setAttribute("aria-live", "polite");
    title.append(badge);
    const identity = el("div", "ch-profile-block");
    card.append(title, identity);

    // Check results describe the saved settings. Never present them as a
    // decision about a profile or visibility that is still being edited.
    function describe(destination, pending) {
      const account = profiles.find((p) => p.id === destination.accountId);
      const missing = destination.accountId && !account;
      card.classList.toggle("is-dirty", pending);
      badge.className =
        "ws-chip " +
        (pending ? "is-pending" : result?.ready ? "is-ready" : "is-blocked");
      badge.textContent = pending
        ? "Unsaved changes"
        : !result
          ? "Unchecked"
          : result.ready
            ? "Rehearsal ready"
            : "Blocked";
      identity.replaceChildren(
        el(
          "p",
          "ch-label ch-profile",
          account?.label ??
            (missing ? "Selected profile is missing" : "No linked account"),
        ),
        el(
          "p",
          "ch-meta",
          [
            account
              ? routeLabel(account.route)
              : missing
                ? "Profile missing from this workspace"
                : "Manual fallback",
            account ? (account.active ? "Active" : "Inactive") : "",
            account ? permissionLabel(account.permissions) : "",
            output?.approved ? "Approved" : "Draft",
            destination.settings.privacy,
          ]
            .filter(Boolean)
            .join(" · "),
        ),
      );
    }
    describe(dest, Boolean(draft));

    if (open && issues.length)
      card.append(
        el(
          "div",
          "ch-blockers",
          ...issues.map((text) => el("p", "ws-warning", text)),
        ),
      );
    if (open && reminders.length)
      card.append(
        el(
          "div",
          "ch-reminders",
          ...reminders.map((text) => el("p", "ws-note", text)),
        ),
      );

    if (!open && !draft && issues.length)
      card.append(el("p", "ws-note", issues[0]));

    if (!open) {
      card.append(
        el(
          "div",
          "ws-actions ch-actions",
          button(
            "Edit " + networkName(channel) + " settings",
            () => {
              expanded.add(channel);
              draw();
              const opened = host.querySelector(
                '[data-channel="' + channel + '"]',
              );
              opened
                .querySelector("select:not(:disabled)")
                ?.focus({ preventScroll: true });
              opened.scrollIntoView({ block: "nearest" });
            },
            "surface",
          ),
        ),
      );
      return card;
    }

    const accountSelect = select(
      [
        ["", "No profile · manual fallback"],
        ...profiles.map((account) => [
          account.id,
          account.label + " · " + routeLabel(account.route),
        ]),
      ],
      dest.accountId || "",
    );
    const privacy = select(
      privacyOptions(
        channel,
        profiles.find((p) => p.id === dest.accountId),
      ),
      settings.privacy || "",
    );
    const comments = select(TRI, tri(settings.comments));
    const duet = select(TRI, tri(settings.duet));
    const stitch = select(TRI, tri(settings.stitch));
    const madeForKids = select(TRI, tri(settings.madeForKids));
    const disclosure = select(TRI, tri(settings.disclosure));
    const nativeFinish = select(TRI, tri(settings.nativeFinish));
    const locked = !canEdit(ctx.role);
    for (const node of [
      accountSelect,
      privacy,
      comments,
      duet,
      stitch,
      madeForKids,
      disclosure,
      nativeFinish,
    ])
      node.disabled = locked;

    const fields = [
      field("Profile", accountSelect),
      field(channel === "youtube" ? "Visibility" : "Privacy", privacy),
    ];
    if (channel === "tiktok") {
      fields.push(
        field("Comments", comments),
        field("Duet", duet),
        field("Stitch", stitch),
        field("Disclosure", disclosure),
      );
    }
    if (channel === "youtube") {
      fields.push(
        field("Made for kids", madeForKids),
        field("Synthetic or altered disclosure", disclosure),
      );
    }
    fields.push(field("Native finish in the app", nativeFinish));

    function values() {
      return {
        accountId: accountSelect.value || null,
        settings: {
          privacy: privacy.value,
          comments: fromTri(comments.value),
          duet: fromTri(duet.value),
          stitch: fromTri(stitch.value),
          madeForKids: fromTri(madeForKids.value),
          disclosure: fromTri(disclosure.value),
          nativeFinish: fromTri(nativeFinish.value),
        },
      };
    }
    const save = canEdit(ctx.role)
      ? button(
          "Save " + networkName(channel),
          () =>
            run("destination", { version: data.version, channel, ...values() }),
          active ? "primary" : "surface",
        )
      : "";
    const form = el("div", "ws-grid ch-settings", ...fields);
    accountSelect.onchange = () => {
      const choices = privacyOptions(
        channel,
        profiles.find((p) => p.id === accountSelect.value),
      );
      const keep = privacy.value;
      privacy.replaceChildren(
        ...choices.map(([value, name]) => new Option(name, value)),
      );
      if (choices.some(([v]) => v === keep)) privacy.value = keep;
    };
    form.onchange = () => {
      const next = values();
      const saved = data.destinations[channel];
      const changed =
        saved.accountId !== next.accountId ||
        Object.keys(next.settings).some(
          (key) => next.settings[key] !== saved.settings[key],
        );
      if (changed) drafts.set(channel, next);
      else drafts.delete(channel);
      ctx.setDirty(drafts.size > 0);
      describe(next, changed);
      save.textContent =
        "Save " + networkName(channel) + (changed ? " changes" : "");
    };
    if (draft && !locked) form.onchange();
    card.append(form);
    const actions = el("div", "ws-actions ch-actions");
    if (!active)
      actions.append(
        button(
          "Hide settings",
          () => {
            expanded.delete(channel);
            draw();
          },
          "quiet",
        ),
      );
    if (save) actions.append(save);
    if (actions.childNodes.length) card.append(actions);
    return card;
  }

  function profileForm(account) {
    const channel = select(
      CHANNELS.map((key) => [key, networkName(key)]),
      account?.channel || ctx.channel || "tiktok",
    );
    const label = input(account?.label || "");
    const route = select(ROUTES, account?.route || "manual");
    const active = select(
      [
        ["true", "Active"],
        ["false", "Inactive"],
      ],
      account?.active === false ? "false" : "true",
    );
    const permissions = select(PERMISSIONS, account?.permissions || "unknown");
    const expire = input(account?.permissionsExpireAt || "");
    expire.placeholder = "";
    const accountType = select(
      ACCOUNT_TYPES,
      account?.accountType || "unknown",
    );
    const privacyOptionsField = input(
      (account?.privacyOptions || []).join(", "),
    );
    const commentsDisabled = select(
      [
        ["false", "Allowed or unknown"],
        ["true", "Disabled in report"],
      ],
      account?.commentsDisabled ? "true" : "false",
    );
    const duetDisabled = select(
      [
        ["false", "Allowed or unknown"],
        ["true", "Disabled in report"],
      ],
      account?.duetDisabled ? "true" : "false",
    );
    const stitchDisabled = select(
      [
        ["false", "Allowed or unknown"],
        ["true", "Disabled in report"],
      ],
      account?.stitchDisabled ? "true" : "false",
    );
    const maxDurationSec = input(account?.maxDurationSec ?? "", "number");
    const maxBytes = input(account?.maxBytes ?? "", "number");
    const maxPending = input(account?.maxPending ?? "", "number");
    const remainingQuota = input(account?.remainingQuota ?? "", "number");
    const audited = select(
      [
        ["false", "Unaudited or unknown"],
        ["true", "Audited in report"],
      ],
      account?.audited ? "true" : "false",
    );
    const nativeFinish = select(
      [
        ["false", "Not required"],
        ["true", "Required"],
      ],
      account?.nativeFinish ? "true" : "false",
    );
    const notes = input(account?.notes || "");
    const save = button(
      account ? "Save profile" : "Add profile",
      () => {
        try {
          const payload = {
            version: data.version,
            channel: channel.value,
            label: label.value,
            route: route.value,
            active: active.value === "true",
            permissions: permissions.value,
            permissionsExpireAt: expire.value.trim() || null,
            accountType: accountType.value,
            privacyOptions: privacyOptionsField.value
              .split(",")
              .map((item) => item.trim())
              .filter(Boolean),
            commentsDisabled: commentsDisabled.value === "true",
            duetDisabled: duetDisabled.value === "true",
            stitchDisabled: stitchDisabled.value === "true",
            maxDurationSec: optionalInt(maxDurationSec),
            maxBytes: optionalInt(maxBytes),
            maxPending: optionalInt(maxPending),
            remainingQuota: optionalInt(remainingQuota),
            audited: audited.value === "true",
            nativeFinish: nativeFinish.value === "true",
            notes: notes.value,
          };
          if (account) run("update", { ...payload, id: account.id });
          else run("create", payload);
        } catch (error) {
          ctx.notify(error.message, true);
        }
      },
      "primary",
    );
    const recorded = el(
      "details",
      "ch-more",
      el("summary", "", "Recorded capabilities from the report"),
      el(
        "div",
        "ws-grid",
        field("Instagram account type", accountType),
        field("Privacy options from report", privacyOptionsField),
        field("Comments", commentsDisabled),
        field("Duet", duetDisabled),
        field("Stitch", stitchDisabled),
        field("Max duration (seconds)", maxDurationSec),
        field("Max file size (bytes)", maxBytes),
        field("Max pending posts", maxPending),
        field("YouTube remaining inserts", remainingQuota),
        field("TikTok client audit", audited),
        field("Native finish", nativeFinish),
        field("Report notes", notes),
      ),
    );
    return el(
      "div",
      "ws-stack accounts-form",
      el(
        "div",
        "ch-profile-block",
        el("p", "ch-kicker", account ? "Editing profile" : "New local profile"),
        el(
          "p",
          "ch-label ch-profile",
          account?.label || "Name the client account before saving.",
        ),
      ),
      el(
        "div",
        "ws-grid",
        field("Destination", channel),
        field("Label", label),
        field("Route", route),
        field("Status", active),
        field("Permissions from report", permissions),
        field("Permission expiry (UTC)", expire),
      ),
      recorded,
      el(
        "p",
        "ws-note",
        "Record capabilities from a current report. This panel never connects to a network or stores credentials.",
      ),
      el(
        "div",
        "ws-actions ch-actions",
        account || adding
          ? button(
              "Cancel",
              () => {
                editing = null;
                adding = false;
                ctx.setDirty(drafts.size > 0);
                draw();
              },
              "quiet",
            )
          : "",
        save,
      ),
    );
  }

  function profileRow(account) {
    const details = el(
      "div",
      "ws-stack",
      el("b", "ch-label", account.label),
      el(
        "p",
        "ch-meta",
        [
          networkName(account.channel),
          routeLabel(account.route),
          account.active ? "Active" : "Inactive",
          permissionLabel(account.permissions),
          account.accountType !== "unknown" ? account.accountType : "",
        ]
          .filter(Boolean)
          .join(" · "),
      ),
      account.permissionsExpireAt
        ? el("p", "ws-note", "Expires " + account.permissionsExpireAt)
        : "",
      account.notes ? el("p", "ws-note", account.notes) : "",
    );
    const actions = el("div", "ws-actions ch-actions");
    if (canEdit(ctx.role)) {
      actions.append(
        button(
          "Edit",
          () => {
            editProfile(account.id);
          },
          "quiet",
        ),
        button(
          "Remove",
          () => {
            if (
              confirm(
                "Remove the local profile “" +
                  account.label +
                  "” from this workspace?",
              )
            )
              run("remove", { version: data.version, id: account.id });
          },
          "danger",
        ),
      );
    }
    return el("div", "ws-item ch-profile-row", details, actions);
  }

  function editProfile(id) {
    adding = !id;
    editing = id;
    draw();
    host.querySelector(".accounts-form input")?.focus({ preventScroll: true });
    host.querySelector(".accounts-form")?.scrollIntoView({ block: "start" });
  }

  function draw() {
    if (!alive() || !data) return;
    const bytes = input(rehearsal.bytes, "number");
    const pending = input(rehearsal.pending, "number");
    bytes.oninput = () => {
      rehearsal.bytes = bytes.value;
    };
    pending.oninput = () => {
      rehearsal.pending = pending.value;
    };
    const checkBar = el(
      "section",
      "ws-section ch-check",
      el(
        "div",
        "ws-actions ch-actions",
        button(
          "Check destinations",
          async () => {
            try {
              await refreshChecks();
              if (alive()) draw();
            } catch (error) {
              if (error?.name === "AbortError" || !alive()) return;
              ctx.notify(error?.message || "Delivery check failed.", true);
            }
          },
          "surface",
        ),
      ),
      el(
        "details",
        "ch-more",
        el("summary", "", "File size and pending count"),
        el("p", "ws-note", "Optional. Checks stay on this computer."),
        el(
          "div",
          "ws-grid",
          field("Rehearsal file size (bytes)", bytes),
          field("Pending posts on the channel", pending),
        ),
      ),
    );
    if (adding || editing) {
      const form = profileForm(data.accounts.find((p) => p.id === editing));
      form.oninput = () => ctx.setDirty(true);
      host.replaceChildren(el("section", "ws-section", form));
      return;
    }
    const strip = el(
      "div",
      "ch-strip",
      icon(
        el(
          "p",
          "ch-private",
          "Local profiles store client labels and permissions. Posting is manual.",
        ),
        "lock-keyhole",
      ),
    );
    if (canEdit(ctx.role))
      strip.append(
        button("Add profile", () => editProfile(null), "surface", "plus"),
      );
    const [active, ...others] = channelOrder(ctx.channel);
    const nodes = [
      strip,
      el(
        "div",
        "ch-current",
        (picture ??= deliveryFrame(ctx, ctx.channel)),
        destinationCard(active),
      ),
      ...others.map(destinationCard),
      checkBar,
    ];
    if (data.accounts.length)
      nodes.push(
        el(
          "section",
          "ws-section",
          el("h3", "", "Local profiles · " + data.accounts.length),
          el("div", "ws-stack", ...data.accounts.map(profileRow)),
        ),
      );
    if (!canEdit(ctx.role))
      nodes.push(
        el(
          "p",
          "ws-note",
          "Only the owner can change profiles and destination settings.",
        ),
      );
    host.replaceChildren(...nodes.filter(Boolean));
  }

  try {
    await load();
    await refreshChecks();
    if (alive()) draw();
  } catch (error) {
    if (error?.name === "AbortError" || !alive()) return;
    ctx.notify(error?.message || "Could not load accounts.", true);
    host.replaceChildren(
      el("p", "ws-error", error?.message || "Could not load accounts."),
    );
  }
}
