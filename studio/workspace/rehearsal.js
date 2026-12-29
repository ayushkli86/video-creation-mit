import { deliveryFrame } from "./footage.js";
import { button, el, icon, networks, logo } from "../episodes/ui.js";

const CHANNELS = ["tiktok", "youtube", "x", "instagram"];
const STATUS = {
  handoff: "Handoff",
  "upload-pending": "Upload pending",
  processing: "Processing",
  confirmed: "Confirmed in rehearsal",
  rejected: "Rejected",
  ambiguous: "Ambiguous",
  cancelled: "Simulated cancellation",
  outdated: "Out of date",
};
const SCENARIOS = [
  ["ok", "Successful rehearsal"],
  ["reject", "Simulate rejection"],
  ["ambiguous", "Simulate lost response"],
  ["pending-limit", "Simulate 11th pending send"],
  ["oversized", "Simulate file over 100 MB"],
  ["expired", "Simulate expired permission"],
  ["cancel-fails", "Simulate failed cancellation"],
];
const TIKTOK_PRIVACY = [
  ["", "Choose visibility"],
  ["public", "Public"],
  ["friends", "Friends"],
  ["private", "Private"],
];
const YOUTUBE_PRIVACY = [
  ["", "Choose visibility"],
  ["public", "Public"],
  ["unlisted", "Unlisted"],
  ["private", "Private"],
];
const ROUTE_LABEL = {
  manual: "Manual delivery",
  buffer: "Buffer rehearsal",
  direct: "Direct rehearsal",
};
const SHARED_BLOCKERS = ["Clear rights before rehearsing publication."];

function field(label, control) {
  return el("label", "ws-field", label, control);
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

function requestId() {
  return crypto.randomUUID();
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

function profileLine(row) {
  if (row.account?.label) return row.account.label;
  return "No linked account";
}

export async function mount(host, ctx) {
  const alive = () => !ctx.signal?.aborted;
  let data = null;
  const drafts = {};
  const expanded = new Set();
  let picture;

  function draft(channel) {
    drafts[channel] ||= {
      privacy: "",
      scenario: "ok",
      consent: false,
      accountId: "",
      exportId: "",
    };
    return drafts[channel];
  }

  async function load() {
    data = await ctx.request("read", {});
  }

  async function run(action, payload) {
    try {
      data = await ctx.request(action, payload);
      // An authorization covers one start and nothing after it.
      if (action === "start") draft(payload.channel).consent = false;
      if (alive()) draw();
    } catch (error) {
      if (error?.name === "AbortError" || !alive()) return;
      ctx.notify(error?.message || "Rehearsal request failed.", true);
    }
  }

  function nextAction(row, owner) {
    if (!owner) return "Only the owner can run this private rehearsal.";
    if (!data.rightsCleared)
      return "Open rights and clear the private register.";
    if (row.current?.status === "ambiguous")
      return "Reconcile the ambiguous attempt.";
    if (row.current?.status === "outdated")
      return "Record what happened, or cancel the out-of-date rehearsal.";
    if (row.canConfirm) return "Confirm the local handoff after you post.";
    if (row.canAdvance) return "Advance the local rehearsal.";
    if (row.blockers.length) return unique(row.blockers)[0];
    if (row.canStart) return "Authorize and start the local rehearsal.";
    return "Review this destination.";
  }

  function receipt(consent) {
    const rows = el("dl", "ws-pair");
    for (const [term, value] of [
      ["Authorized by", consent.by + " · " + consent.at],
      ["Account", consent.accountLabel + " · " + routeLabel(consent.route)],
      ["Title", consent.title || "None"],
      ["Post text", consent.post || "None"],
      ["Visibility", consent.privacy || "Not set"],
      ["Planned time", consent.scheduledAt || "Not scheduled"],
      [
        "Version approved by",
        consent.approval
          ? consent.approval.by + " · " + consent.approval.at
          : "Not recorded",
      ],
      ["Delivery fingerprint", consent.fingerprint.slice(0, 12)],
      [
        "MP4",
        consent.file
          ? "r" +
            consent.file.revision +
            " · SHA-256 " +
            consent.file.videoSha256
          : "Settings only · no file attached",
      ],
    ])
      rows.append(el("dt", "", term), el("dd", "", value));
    return el(
      "details",
      "ch-more",
      el("summary", "", "What was authorized"),
      rows,
    );
  }

  function channelCard(channel) {
    const row = data.channels[channel];
    const state = draft(channel);
    const current = row.current;
    const owner = ctx.role === "owner";
    const active = channel === ctx.channel;
    const open = active || expanded.has(channel);
    const blockers = unique(row.blockers || []).filter(
      (text) => !SHARED_BLOCKERS.includes(text),
    );
    const box = el("section", "ws-section rehearsal-channel");
    box.dataset.channel = channel;
    if (active) {
      box.classList.add("is-active");
      box.setAttribute("aria-current", "true");
    } else if (!open) box.classList.add("is-compact");

    const title = el(
      "div",
      "ch-dest",
      logo(el("i"), channel),
      el("h3", "ch-label", networkName(channel)),
      el(
        "span",
        "ws-chip",
        current ? STATUS[current.status] || current.status : "Not started",
      ),
    );
    if (active) title.append(el("span", "ch-active", "Current destination"));
    box.append(title);
    box.append(
      el(
        "div",
        "ch-profile-block",

        el("p", "ch-label ch-profile", profileLine(row)),
        el(
          "p",
          "ch-meta",
          [
            row.account ? routeLabel(row.route) : "Manual handoff",
            row.approved ? "Approved" : "Draft",
            "r" + ctx.episode.revision,
          ].join(" · "),
        ),
      ),
    );
    if (open && row.title) box.append(el("p", "ch-label", row.title));
    if (open && row.post) box.append(el("p", "ws-note", row.post));
    if (row.calendar?.scheduledAt) {
      box.append(
        el(
          "p",
          "ch-meta",
          "Calendar " +
            row.calendar.scheduledAt +
            (row.calendar.timeZone ? " · " + row.calendar.timeZone : ""),
        ),
      );
    }
    if (current) {
      box.append(el("p", "ws-note", current.note));
      if (current.reason) box.append(el("p", "ws-warning", current.reason));
      if (!current.currentVersion)
        box.append(
          el("p", "ch-meta", "This attempt is for an earlier version."),
        );
      if (current.closedAt)
        box.append(
          el(
            "p",
            "ch-meta",
            (current.scheduledAt
              ? "Planned " + current.scheduledAt + " · "
              : "") +
              "Closed " +
              current.closedAt,
          ),
        );
      if (current.consent) box.append(receipt(current.consent));
      if (current.closedBy)
        box.append(
          el("p", "ch-meta", "Outcome recorded by " + current.closedBy),
        );
      box.append(
        el(
          "p",
          "ch-meta",
          "Local id " + current.localId + " · delivery " + current.id,
        ),
      );
      if (current.reminder) box.append(el("p", "ws-warning", current.reminder));
    } else if (row.reminder) {
      box.append(el("p", "ws-note", row.reminder));
    }
    if (blockers.length)
      box.append(
        el(
          "div",
          "ch-blockers",
          ...blockers.map((text) => el("p", "ws-warning", text)),
        ),
      );
    if (
      owner &&
      data.rightsCleared &&
      !blockers.includes(nextAction(row, owner))
    )
      box.append(el("p", "ch-next", nextAction(row, owner)));

    if (!owner) {
      box.append(
        el(
          "p",
          "ws-note",
          "Only the workspace owner can run a publication rehearsal.",
        ),
      );
      return box;
    }

    if (!open) {
      box.append(
        el(
          "div",
          "ws-actions ch-actions",
          button(
            "Review " + networkName(channel),
            () => {
              expanded.add(channel);
              draw();
            },
            "surface",
          ),
        ),
      );
      return box;
    }

    const actions = el("div", "ws-actions ch-actions");
    if (row.canStart) {
      const privacyNeeded = channel === "tiktok" || channel === "youtube";
      const privacy = privacyNeeded
        ? select(
            channel === "tiktok" ? TIKTOK_PRIVACY : YOUTUBE_PRIVACY,
            state.privacy,
          )
        : null;
      const consent = el("input");
      consent.type = "checkbox";
      consent.checked = state.consent;
      consent.onchange = () => {
        state.consent = consent.checked;
      };
      // Changing the account or settings asks for a new authorization.
      const revoke = () => {
        state.consent = consent.checked = false;
      };
      if (privacy) {
        privacy.onchange = () => {
          state.privacy = privacy.value;
          revoke();
        };
        box.append(field("Visibility", privacy));
      }
      if (row.accounts.length > 1) {
        const account = select(
          [
            ["", "Choose account"],
            ...row.accounts.map((item) => [
              item.id,
              item.label + " · " + routeLabel(item.route),
            ]),
          ],
          state.accountId,
        );
        account.onchange = () => {
          state.accountId = account.value;
          revoke();
        };
        box.append(field("Account", account));
      }
      const renders = (data.exports ?? []).filter(
        (item) => item.channel === channel,
      );
      if (
        state.exportId &&
        !renders.some((item) => item.jobId === state.exportId)
      ) {
        state.exportId = "";
        revoke();
      }
      if (renders.length) {
        const file = select(
          [
            ["", "Settings only · no MP4"],
            ...renders.map((item) => [
              item.jobId,
              "r" +
                item.revision +
                " · " +
                new Date(item.created).toLocaleString() +
                " · " +
                item.manifestSha256.slice(0, 8),
            ]),
          ],
          state.exportId,
        );
        file.onchange = () => {
          state.exportId = file.value;
          revoke();
        };
        box.append(field("Attach reviewed export", file));
      } else {
        box.append(
          el(
            "p",
            "ws-note",
            "Settings only. Export this cut to attach a verified MP4.",
          ),
        );
      }
      const scenario = select(SCENARIOS, state.scenario);
      scenario.onchange = () => {
        state.scenario = scenario.value;
        revoke();
      };
      box.append(field("Simulated outcome", scenario));
      box.append(
        el(
          "label",
          "ws-row ch-consent",
          consent,
          "Authorize this local rehearsal. Nothing will be sent.",
        ),
      );
      const start = button(
        "Start rehearsal",
        () => {
          if (!state.consent)
            return ctx.notify("Authorize the local rehearsal first.", true);
          if (privacyNeeded && !state.privacy)
            return ctx.notify(
              "Choose visibility. Nothing is preselected.",
              true,
            );
          const payload = {
            version: data.version,
            requestId: requestId(),
            channel,
            consent: true,
            scenario: state.scenario,
          };
          if (privacyNeeded) payload.privacy = state.privacy;
          if (state.accountId) payload.accountId = state.accountId;
          if (state.exportId) payload.exportId = state.exportId;
          run("start", payload);
        },
        "primary",
      );
      const allowed = () => {
        start.disabled =
          !state.consent ||
          !data.rightsCleared ||
          !row.approved ||
          (privacyNeeded && !state.privacy) ||
          (row.accounts.length > 1 && !state.accountId);
      };
      box.addEventListener("change", allowed);
      allowed();
      actions.append(start);
    }
    if (current && row.canAdvance)
      actions.append(
        button(
          "Advance rehearsal",
          () =>
            run("advance", {
              version: data.version,
              requestId: requestId(),
              attemptId: current.id,
            }),
          "surface",
        ),
      );
    if (current && row.canConfirm)
      actions.append(
        button(
          "Confirm handoff",
          () =>
            run("confirm", {
              version: data.version,
              requestId: requestId(),
              attemptId: current.id,
            }),
          "primary",
        ),
      );
    if (current && row.canReject)
      actions.append(
        button(
          "Simulate rejection",
          () =>
            run("reject", {
              version: data.version,
              requestId: requestId(),
              attemptId: current.id,
            }),
          "quiet",
        ),
      );
    if (current && row.canLose)
      actions.append(
        button(
          "Simulate lost response",
          () =>
            run("lose", {
              version: data.version,
              requestId: requestId(),
              attemptId: current.id,
            }),
          "quiet",
        ),
      );
    if (current && row.canReconcile) {
      // An out-of-date attempt can only be closed, never resumed.
      const lost = current.status === "ambiguous";
      const observed = select(
        [
          ["confirmed", "Confirmed in rehearsal"],
          ["rejected", "Rejected"],
          ...(lost
            ? [
                ["processing", "Processing"],
                ["upload-pending", "Upload pending"],
                ["handoff", "Handoff"],
              ]
            : []),
          ["cancelled", "Simulated cancellation"],
          ...(lost ? [["ambiguous", "Still ambiguous"]] : []),
        ],
        "confirmed",
      );
      box.append(field("Reconcile as", observed));
      actions.append(
        button(
          "Reconcile",
          () =>
            run("reconcile", {
              version: data.version,
              requestId: requestId(),
              attemptId: current.id,
              observed: observed.value,
            }),
          "primary",
        ),
      );
    }
    if (current && row.canRetry)
      actions.append(
        button(
          "Retry same delivery",
          () =>
            run("retry", {
              version: data.version,
              requestId: requestId(),
              attemptId: current.id,
            }),
          "surface",
        ),
      );
    if (current && row.canCancel)
      actions.append(
        button(
          "Simulate cancellation",
          () =>
            run("cancel", {
              version: data.version,
              requestId: requestId(),
              attemptId: current.id,
            }),
          "danger",
        ),
      );
    if (!active)
      actions.append(
        button(
          "Hide rehearsal",
          () => {
            expanded.delete(channel);
            draw();
          },
          "quiet",
        ),
      );
    if (actions.childNodes.length) box.append(actions);

    if (row.attempts.length) {
      const history = el("div", "ws-stack");
      for (const attempt of [...row.attempts].reverse()) {
        history.append(
          el(
            "div",
            "ws-item",
            el("span", "ws-chip", STATUS[attempt.status] || attempt.status),
            el(
              "p",
              "ws-note",
              "Revision " + attempt.revision + " · " + attempt.note,
            ),
          ),
        );
      }
      box.append(
        el("details", "ch-more", el("summary", "", "History"), history),
      );
    }
    return box;
  }

  function draw() {
    if (!alive() || !data) return;
    const [current, ...others] = channelOrder(ctx.channel);
    const strip = el(
      "div",
      "ch-strip",
      icon(el("p", "ch-private", data.notice), "lock-keyhole"),
      el(
        "div",
        "ws-actions",
        button(
          "Open rights",
          () => ctx.open("rights"),
          "surface",
          "shield-check",
        ),
        button(
          "Open calendar",
          () => ctx.open("calendar"),
          "quiet",
          "calendar-days",
        ),
      ),
    );
    host.replaceChildren(
      strip,
      !data.rightsCleared
        ? el(
            "p",
            "ws-warning",
            "Check the source and asset permissions in Assets & rights before rehearsing.",
          )
        : el(
            "p",
            "ws-note",
            "Rights cleared. Rehearsals use approved versions only.",
          ),
      el(
        "div",
        "ch-current",
        (picture ??= deliveryFrame(ctx, ctx.channel)),
        channelCard(current),
      ),
      ...others.map(channelCard),
    );
  }

  try {
    await load();
    if (alive()) draw();
  } catch (error) {
    if (error?.name === "AbortError" || !alive()) return;
    ctx.notify(error?.message || "Could not load rehearsal.", true);
    host.replaceChildren(
      el("p", "ws-error", error?.message || "Could not load rehearsal."),
    );
  }
}
