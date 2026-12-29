import {
  planDrafts,
  dateInZone as zonedDate,
  plusDays as addDays,
} from "./drafts.js";
import { button, el, icon, logo, networks } from "../episodes/ui.js";

const CHANNELS = ["tiktok", "youtube", "x", "instagram"];
const KINDS = [
  ["draft", "Planning draft"],
  ["reminder", "Manual reminder"],
  ["rehearsal", "Local rehearsal"],
];
const TIKTOK_PRIVACY = [
  ["", "Choose privacy"],
  ["public", "Public"],
  ["friends", "Friends"],
  ["private", "Private"],
];
const YOUTUBE_PRIVACY = [
  ["", "Choose privacy"],
  ["public", "Public"],
  ["unlisted", "Unlisted"],
  ["private", "Private"],
];
const INSTAGRAM_PRIVACY = [
  ["", "Choose privacy"],
  ["public", "Public"],
  ["private", "Private"],
];
const X_PRIVACY = [
  ["", "Choose privacy"],
  ["public", "Public"],
  ["protected", "Protected"],
];
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const TRI = [
  ["", "Choose"],
  ["false", "Off"],
  ["true", "On"],
];

function fromTri(value) {
  if (value === "true") return true;
  if (value === "false") return false;
  return null;
}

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
  if (value !== undefined) node.value = value;
  return node;
}

function input(type, value = "") {
  const node = el("input");
  node.type = type;
  node.value = value;
  return node;
}

function pad(n) {
  return String(n).padStart(2, "0");
}

function browserZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

function zoneNames(current) {
  const names =
    typeof Intl.supportedValuesOf === "function"
      ? Intl.supportedValuesOf("timeZone")
      : ["UTC"];
  return [...new Set([current, "UTC", ...names])];
}

function weekdayMon0(date) {
  const [year, month, day] = date.split("-").map((part) => Number(part));
  return (new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 6) % 7;
}

function mondayOf(date) {
  return addDays(date, -weekdayMon0(date));
}

function canEdit(role) {
  return role === "owner" || role === "editor";
}

function privacyOptions(channel, account) {
  const defaults =
    channel === "tiktok"
      ? TIKTOK_PRIVACY
      : channel === "youtube"
        ? YOUTUBE_PRIVACY
        : channel === "x"
          ? X_PRIVACY
          : INSTAGRAM_PRIVACY;
  const extra = (account?.privacyOptions || [])
    .filter((item) => item && !defaults.some(([key]) => key === item))
    .map((item) => [item, item]);
  return extra.length ? [...defaults, ...extra] : defaults;
}

const REVIEW_REASONS = {
  ambiguous: "reconcile lost response",
  repeated: "already confirmed",
  content: "content changed",
  account: "delivery route changed",
  overdue: "time passed",
  inconclusive: "inconclusive",
};

function statusText(entry) {
  if (entry.displayStatus === "review") {
    const reason = REVIEW_REASONS[entry.reason];
    return reason ? "Review · " + reason : "Review";
  }
  if (entry.attempt === "confirmed") return "Confirmed in delivery rehearsal";
  if (entry.status === "cancelled") return "Cancelled";
  if (entry.status === "completed") return "Reminder done locally";
  if (entry.status === "rehearsed") return "Rehearsal confirmed locally";
  if (entry.kind === "rehearsal") return "Local rehearsal · dry run";
  if (entry.kind === "reminder") return "Manual reminder";
  return "Planning draft";
}

function stateKind(entry) {
  if (entry.review || entry.displayStatus === "review") return "review";
  if (entry.status === "cancelled") return "cancelled";
  if (entry.status === "completed") return "done";
  if (entry.displayStatus === "rehearsed") return "rehearsed";
  if (entry.kind === "rehearsal") return "rehearsal";
  if (entry.kind === "reminder") return "reminder";
  return "draft";
}

function stateLabel(entry) {
  if (entry.review) return "Review";
  if (entry.status === "cancelled") return "Cancelled";
  if (entry.displayStatus === "rehearsed") return "Rehearsed";
  if (entry.status === "completed") return "Done";
  if (entry.kind === "draft") return "Draft";
  if (entry.kind === "reminder") return "Reminder";
  return "Rehearsal";
}

function whenText(entry) {
  return (
    entry.localDate +
    " " +
    entry.localTime +
    " " +
    entry.timeZone +
    " (UTC" +
    entry.utcOffset +
    ")"
  );
}

function blankDraft(channel, date, zone) {
  return {
    kind: "draft",
    channel,
    accountId: "",
    date,
    time: "10:00",
    timeZone: zone,
    note: "",
    confirm: false,
    privacy: "",
    comments: "",
    duet: "",
    stitch: "",
    madeForKids: "",
    disclosure: "",
    nativeFinish: "",
    bytes: "",
  };
}

function zoneLabel(name) {
  return String(name || "UTC").replaceAll("_", " ");
}

export async function mount(host, ctx) {
  const alive = () => !ctx.signal?.aborted;
  const zoneDefault = ctx.point?.timeZone || browserZone();
  let data = null;
  let view = "week";
  let filter = "all";
  let timeZone = zoneDefault;
  let weekStart = mondayOf(zonedDate(Date.now(), timeZone));
  let selected = null;
  let moving = null;
  let dragging = null;
  let creating = false;
  let draft = blankDraft(
    CHANNELS.includes(ctx.channel) ? ctx.channel : "instagram",
    weekStart,
    timeZone,
  );
  let moveDraft = null;
  let offsetChoice = "";
  let resolveHint = null;
  let checkResult = null;

  host.addEventListener(
    "input",
    (event) => {
      if (event.target.closest(".cal-edit, .cal-detail")) ctx.setDirty(true);
    },
    { signal: ctx.signal },
  );

  async function load() {
    data = await ctx.request("read", { timeZone });
  }

  function scroller() {
    return host.closest("#workspace-scroll") || host;
  }

  function reveal(selector) {
    const node = selector ? host.querySelector(selector) : null;
    const head = host.querySelector(".cal-head");
    if (node) {
      node.scrollIntoView({ block: "nearest", inline: "nearest" });
      const fieldNode = node.querySelector(
        "input[type=date], input[type=time], select",
      );
      fieldNode?.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
    if (!head) return;
    const box = scroller().getBoundingClientRect();
    const top = head.getBoundingClientRect();
    if (top.bottom < box.top + 8 || top.top > box.bottom - 8)
      head.scrollIntoView({ block: "start", inline: "nearest" });
  }

  async function run(action, payload) {
    try {
      data = await ctx.request(action, payload);
      ctx.setDirty(false);
      if (action === "create") {
        const previous = weekStart;
        weekStart = mondayOf(draft.date);
        if (filter !== "all") filter = draft.channel;
        if (previous !== weekStart)
          ctx.notify("Entry saved. Showing its week.");
      }
      if (action === "move") {
        const moved = data.entries.find((entry) => entry.id === payload.id);
        if (moved)
          weekStart = mondayOf(
            zonedDate(Date.parse(moved.scheduledAt), timeZone),
          );
        selected = null;
        ctx.notify("Time updated in this workspace.");
      }
      selected =
        selected && data.entries.some((entry) => entry.id === selected)
          ? selected
          : null;
      moving = null;
      creating = false;
      resolveHint = null;
      offsetChoice = "";
      checkResult = null;
      moveDraft = null;
      if (alive()) {
        draw();
        if (action === "move" || action === "create") {
          const view = scroller();
          if (view && "scrollTop" in view) view.scrollTop = 0;
        } else reveal(".cal-head");
      }
    } catch (error) {
      if (error?.name === "AbortError" || !alive()) return;
      ctx.notify(error?.message || "Calendar request failed.", true);
    }
  }

  function visibleEntries() {
    return data.entries.filter(
      (entry) => filter === "all" || entry.channel === filter,
    );
  }

  function accountsFor(channel) {
    return data.accounts.filter(
      (account) => account.channel === channel && account.active,
    );
  }

  function selectedAccount() {
    return (
      data.accounts.find((account) => account.id === draft.accountId) || null
    );
  }

  async function probe(local, zone) {
    resolveHint = await ctx.request("resolve", {
      local,
      timeZone: zone,
      ...(offsetChoice ? { offsetMinutes: Number(offsetChoice) } : {}),
    });
    if (resolveHint.reason === "ambiguous") offsetChoice = "";
    return resolveHint;
  }

  function offsetPicker() {
    if (!resolveHint || resolveHint.reason !== "ambiguous") return "";
    const pick = select(
      [
        ["", "Choose UTC offset"],
        ...resolveHint.choices.map((choice) => [
          String(choice.offsetMinutes),
          "UTC" + choice.utcOffset + " · " + choice.scheduledAt,
        ]),
      ],
      offsetChoice,
    );
    pick.onchange = () => {
      offsetChoice = pick.value;
    };
    return el(
      "div",
      "ws-stack",
      el(
        "p",
        "ws-warning",
        "That local time happens twice. Choose which UTC offset to keep.",
      ),
      field("UTC offset", pick),
    );
  }

  function newEntry(date, at) {
    if (creating || moving) return ctx.notify("Close the current entry first.");
    creating = true;
    selected = null;
    moving = null;
    draft = blankDraft(filter === "all" ? ctx.channel : filter, date, timeZone);
    const now = new Date();
    if (at) draft.time = at;
    else if (date === zonedDate(now.getTime(), timeZone)) {
      const hour = Number(localClock(now).slice(0, 2));
      if (hour < 23) draft.time = pad(Math.max(10, hour + 1)) + ":00";
      else draft.date = addDays(date, 1);
    }
    resolveHint = null;
    offsetChoice = "";
    checkResult = null;
    draw();
    reveal(".cal-edit");
    host.querySelector(".cal-edit input[type=date]")?.focus({
      preventScroll: true,
    });
  }

  function localClock(at) {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(new Date(at));
  }

  // The server says what the entry and its rehearsal attempts still allow.
  function allowed(entry) {
    return (
      canEdit(ctx.role) && (entry.kind !== "rehearsal" || ctx.role === "owner")
    );
  }

  function movable(entry) {
    return allowed(entry) && entry.canMove;
  }

  function beginMove(
    entry,
    date = entry.localDate,
    time = entry.localTime,
    zone = entry.timeZone,
  ) {
    if (creating || moving || !movable(entry)) return;
    selected = moving = entry.id;
    moveDraft = {
      date: date || entry.localDate,
      time: time || entry.localTime,
      timeZone: zone || entry.timeZone || timeZone,
      confirm: false,
    };
    resolveHint = null;
    offsetChoice = "";
    ctx.setDirty(true);
    draw();
    reveal(".cal-move");
    host.querySelector(".cal-move input[type=date]")?.focus({
      preventScroll: true,
    });
  }

  function poster() {
    const mini = el("img");
    mini.src = "/api/episodes/" + ctx.episode.id + "/poster.jpg";
    mini.alt = "";
    mini.onerror = () => (mini.hidden = true);
    return mini;
  }

  function entryCard(entry, compact = false) {
    const time = localClock(entry.scheduledAt);
    const mark = logo(el("span"), entry.channel);
    const network = networks[entry.channel] || entry.channel;
    const body = button(
      "",
      () => {
        if (creating || moving)
          return ctx.notify("Close the current entry first.");
        selected = entry.id;
        moving = null;
        creating = false;
        moveDraft = null;
        draw();
        reveal(".cal-detail");
      },
      "cal-entry " + (entry.review ? "cal-review" : ""),
    );
    body.dataset.state = stateKind(entry);
    body.dataset.channel = entry.channel;
    if (entry.id === selected) body.setAttribute("aria-current", "true");
    const day = zonedDate(Date.parse(entry.scheduledAt), timeZone);
    body.title = [network, day, time, timeZone, statusText(entry), entry.note]
      .filter(Boolean)
      .join(" · ");
    body.setAttribute("aria-label", body.title);
    const mini = poster();
    const state = el("span", "cal-state", stateLabel(entry));
    state.dataset.state = stateKind(entry);
    if (compact) {
      if (movable(entry) && !creating && !moving) {
        body.draggable = true;
        body.ondragstart = (event) => {
          dragging = entry;
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData("text/plain", entry.id);
          body.classList.add("dragging");
        };
        body.ondragend = () => {
          dragging = null;
          body.classList.remove("dragging");
          host
            .querySelectorAll(".drop-here")
            .forEach((node) => node.classList.remove("drop-here"));
        };
        mini.draggable = false;
      }
      const clock = el("time", "", time);
      clock.dateTime = entry.scheduledAt;
      body.append(
        el("span", "cal-mini", mini),
        el(
          "span",
          "cal-copy",
          el("span", "cal-clock", clock),
          el("span", "cal-dest", mark, el("span", "cal-network", network)),
          state,
          el("span", "cal-summary", entry.note || ""),
        ),
      );
    } else {
      const stamp = el("time", "", day + " · " + time);
      stamp.dateTime = entry.scheduledAt;
      body.append(
        el("span", "cal-mini", mini),
        stamp,
        el("span", "cal-dest", mark, el("b", "", network)),
        el("span", "cal-summary", entry.note || ""),
        state,
      );
    }
    return body;
  }

  function weekGrid() {
    const today = zonedDate(Date.now(), timeZone);
    const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
    const slots = new Map();
    const hours = new Set(["08", "10", "12", "14", "16", "18", "20"]);
    for (const entry of visibleEntries()) {
      if (entry.status === "cancelled") continue;
      const date = zonedDate(Date.parse(entry.scheduledAt), timeZone);
      if (!days.includes(date)) continue;
      const hour = localClock(entry.scheduledAt).slice(0, 2);
      hours.add(hour);
      const key = date + hour;
      if (!slots.has(key)) slots.set(key, []);
      slots.get(key).push(entry);
    }
    const rows = [...hours].sort();
    const axis = el(
      "div",
      "cal-hours",
      icon(el("span", "cal-origin"), "clock-3"),
      ...rows.map((hour) => el("time", "", hour + ":00")),
    );
    axis.setAttribute("aria-hidden", "true");
    const grid = el("div", "ws-week cal-week", axis);
    grid.style.setProperty("--hours", rows.length);
    for (const [index, date] of days.entries()) {
      const header = el(
        "div",
        "cal-date",
        el("span", "", WEEKDAYS[index]),
        el("time", "", String(Number(date.slice(-2)))),
      );
      if (date === today) header.append(el("em", "cal-today", "Today"));
      const column = el("div", "ws-day cal-day", header);
      if (date === today) column.setAttribute("aria-current", "date");
      if (creating && date === draft.date) column.classList.add("cal-current");
      if (moving && moveDraft?.date === date)
        column.classList.add("cal-target");
      const items = el("div", "cal-slots");
      for (const hour of rows) {
        const entries = slots.get(date + hour) || [];
        const slot = el("div", "cal-slot");
        slot.dataset.slot = date + "T" + hour + ":00";
        if (entries.length) {
          slot.classList.add("occupied");
          slot.append(...entries.map((entry) => entryCard(entry, true)));
        } else if (canEdit(ctx.role)) {
          const add = button(
            "",
            () => newEntry(date, hour + ":00"),
            "cal-book",
            "plus",
          );
          add.tabIndex = -1;
          add.title = "Plan for " + date + " at " + hour + ":00";
          add.setAttribute("aria-label", add.title);
          add.disabled = Boolean(creating || moving);
          slot.append(add);
        }
        slot.ondragover = (event) => {
          if (!dragging) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "move";
          slot.classList.add("drop-here");
        };
        slot.ondragleave = (event) => {
          if (!slot.contains(event.relatedTarget))
            slot.classList.remove("drop-here");
        };
        slot.ondrop = (event) => {
          const entry = dragging;
          if (!entry) return;
          event.preventDefault();
          dragging = null;
          slot.classList.remove("drop-here");
          // Only prefill. The explicit confirmation still resolves DST and
          // validates revisions, account restrictions and conflicting slots.
          const time = localClock(entry.scheduledAt);
          const target = hour + time.slice(2);
          if (
            time === target &&
            date === zonedDate(Date.parse(entry.scheduledAt), timeZone)
          )
            return;
          beginMove(entry, date, target, timeZone);
        };
        items.append(slot);
      }
      column.append(items);
      if (canEdit(ctx.role)) {
        const add = button("", () => newEntry(date), "cal-add", "plus");
        add.title = "Plan an entry for " + date;
        add.setAttribute("aria-label", add.title);
        add.disabled = Boolean(creating || moving);
        column.append(add);
      }
      grid.append(column);
    }
    return grid;
  }

  function listView() {
    const rows = visibleEntries();
    return rows.length
      ? el("div", "cal-list", ...rows.map((entry) => entryCard(entry)))
      : el("p", "ws-empty", "No entries match this filter.");
  }

  function detail(entry) {
    const account = data.accounts.find((item) => item.id === entry.accountId);
    const rows = el(
      "dl",
      "ws-pair",
      el("dt", "", "Kind"),
      el("dd", "", entry.label),
      el("dt", "", "Status"),
      el("dd", "", statusText(entry)),
      el("dt", "", "Destination"),
      el("dd", "", networks[entry.channel] || entry.channel),
      el("dt", "", "Account"),
      el("dd", "", account ? account.label + " · " + account.route : "None"),
      el("dt", "", "Episode revision"),
      el("dd", "", String(entry.revision)),
      el("dt", "", "Local time"),
      el("dd", "", whenText(entry)),
      el("dt", "", "UTC"),
      el("dd", "", entry.scheduledAt),
      el("dt", "", "Confirmed"),
      el(
        "dd",
        "",
        entry.confirmed
          ? entry.confirmedBy + " · " + entry.confirmedAt
          : "Not confirmed",
      ),
      el("dt", "", "Delivered"),
      el("dd", "", "No"),
    );
    const consent = entry.consent;
    if (consent) {
      for (const [term, value] of [
        ["Authorized by", consent.by + " · " + consent.at],
        ["Authorized account", consent.accountLabel + " · " + consent.route],
        ["Authorized title", consent.title || "None"],
        ["Authorized text", consent.post || "None"],
        ["Authorized privacy", consent.privacy || "Not set"],
        ["Authorized time", consent.scheduledAt || "Not scheduled"],
        [
          "Version approved by",
          consent.approval
            ? consent.approval.by + " · " + consent.approval.at
            : "Not recorded",
        ],
        ["Content fingerprint", consent.content.slice(0, 12)],
      ])
        rows.append(el("dt", "", term), el("dd", "", value));
    }
    if (entry.completedAt)
      rows.append(
        el("dt", "", "Closed"),
        el("dd", "", entry.completedBy + " · " + entry.completedAt),
      );
    const notes = [];
    if (entry.dryRun)
      notes.push(
        el(
          "p",
          "ws-warning",
          "Dry run only. This rehearsal is not a publication.",
        ),
      );
    if (entry.kind === "draft")
      notes.push(
        el(
          "p",
          "ws-note",
          "Planning drafts can wait for approval and never count as delivered.",
        ),
      );
    if (entry.previous)
      notes.push(
        el(
          "p",
          "ws-note",
          "Moved from " +
            entry.previous.local +
            " " +
            entry.previous.timeZone +
            " (UTC" +
            entry.previous.utcOffset +
            ").",
        ),
      );
    if (entry.attempt === "ambiguous")
      notes.push(
        el(
          "p",
          "ws-warning",
          "A response was lost. Reconcile it in Delivery rehearsal before changing this entry.",
        ),
      );
    if (entry.attempt === "pending")
      notes.push(
        el(
          "p",
          "ws-note",
          "An open rehearsal attempt uses this appointment. Moving or cancelling it puts that attempt out of date.",
        ),
      );
    if (entry.reason === "content" || entry.reason === "account")
      notes.push(
        el(
          "p",
          "ws-warning",
          entry.kind === "draft"
            ? "The content changed after this was planned."
            : "This changed after it was authorized. Move the entry to authorize the current version, or cancel it.",
        ),
      );
    if (entry.note) notes.push(el("p", "ws-note", entry.note));
    for (const issue of entry.issues || [])
      notes.push(el("p", "ws-warning", issue));
    for (const reminder of entry.reminders || [])
      notes.push(el("p", "ws-note", reminder));

    const actions = el("div", "ws-actions");
    if (movable(entry) && !moving)
      actions.append(
        button("Move", () => beginMove(entry), "surface", "calendar-clock"),
      );
    if (!moving && entry.canComplete && allowed(entry)) {
      actions.append(
        button(
          entry.kind === "rehearsal"
            ? "Confirm local rehearsal"
            : "Mark reminder done",
          () =>
            run("complete", {
              version: data.version,
              revision: ctx.episode.revision,
              id: entry.id,
              confirm: true,
            }),
          "primary",
        ),
      );
    }
    if (!moving && entry.canCancel && allowed(entry)) {
      actions.append(
        button(
          "Cancel",
          () => run("cancel", { version: data.version, id: entry.id }),
          "danger",
        ),
      );
    }
    actions.append(
      button(
        "Close",
        () => {
          ctx.setDirty(false);
          selected = null;
          moving = null;
          moveDraft = null;
          draw();
        },
        "quiet",
      ),
    );
    return el(
      "section",
      "ws-section",
      moving ? "" : el("h3", "", "Selected entry"),
      moving === entry.id ? moveForm(entry) : rows,
      ...notes,
      actions,
    );
  }

  function moveForm(entry) {
    const state = moveDraft || {
      date: entry.localDate,
      time: entry.localTime,
      timeZone: entry.timeZone,
      confirm: false,
    };
    const date = input("date", state.date || entry.localDate);
    const time = input("time", state.time || entry.localTime);
    const zone = select(
      zoneNames(state.timeZone || entry.timeZone).map((name) => [name, name]),
      state.timeZone || entry.timeZone,
    );
    const confirm = input("checkbox");
    confirm.checked = state.confirm;
    const save = button(
      "Save move",
      async () => {
        try {
          sync();
          if (!moveDraft.confirm) return;
          const intended = moveDraft;
          save.disabled = true;
          const local = moveDraft.date + "T" + moveDraft.time;
          const resolved = await probe(local, moveDraft.timeZone);
          if (moveDraft !== intended || !save.isConnected) return;
          if (!resolved.ok) {
            draw();
            reveal(".cal-move");
            ctx.notify(
              resolved.reason === "ambiguous"
                ? "Choose which UTC offset to keep."
                : "That local time does not exist in the chosen zone.",
              true,
            );
            return;
          }
          if (!moveDraft.confirm)
            throw Error("Confirm the previous and new time.");
          await run("move", {
            version: data.version,
            revision: ctx.episode.revision,
            id: entry.id,
            local,
            timeZone: moveDraft.timeZone,
            confirm: true,
            ...(resolved.choices?.length > 1
              ? { offsetMinutes: resolved.offsetMinutes }
              : {}),
          });
        } catch (error) {
          if (error?.name === "AbortError" || !alive()) return;
          ctx.notify(error?.message || "Could not move the entry.", true);
        } finally {
          save.disabled = !confirm.checked;
        }
      },
      "primary",
    );
    save.disabled = !confirm.checked;
    const sync = (event) => {
      if (event && event.target !== confirm) confirm.checked = false;
      save.disabled = !confirm.checked;
      moveDraft = {
        date: date.value || state.date || entry.localDate,
        time: (time.value || state.time || entry.localTime).slice(0, 5),
        timeZone: zone.value || state.timeZone || entry.timeZone,
        confirm: confirm.checked,
      };
    };
    date.oninput = time.oninput = zone.onchange = confirm.onchange = sync;
    return el(
      "div",
      "ws-stack cal-move",
      el("h3", "", "Move " + networks[entry.channel]),
      el("p", "ws-note", "Currently scheduled for " + whenText(entry) + "."),
      el(
        "div",
        "cal-fields",
        field("New date", date),
        field("New time", time),
        field("Time zone", zone),
      ),
      el(
        "label",
        "ws-row",
        confirm,
        entry.kind === "draft"
          ? "I confirm this move"
          : "I confirm this move and authorize the current version",
      ),
      offsetPicker(),
      el("div", "ws-actions", save),
    );
  }

  function createForm() {
    const kind = select(
      KINDS.filter(([key]) => key !== "rehearsal" || ctx.role === "owner"),
      draft.kind,
    );
    const channel = select(
      CHANNELS.map((key) => [key, networks[key]]),
      draft.channel,
    );
    const account = select(
      [
        ["", draft.kind === "draft" ? "No account" : "Choose account"],
        ...accountsFor(draft.channel).map((item) => [
          item.id,
          item.label + " · " + item.route,
        ]),
      ],
      draft.accountId,
    );
    const date = input("date", draft.date);
    const time = input("time", draft.time);
    const zone = select(
      zoneNames(draft.timeZone).map((name) => [name, name]),
      draft.timeZone,
    );
    const note = input("text", draft.note);
    note.maxLength = 240;
    const confirm = input("checkbox");
    confirm.checked = draft.confirm;
    const privacy = select(
      privacyOptions(draft.channel, selectedAccount()),
      draft.privacy,
    );
    const bytes = input("number", draft.bytes);
    bytes.min = "0";
    bytes.step = "1";
    const boxes = {};
    const settingsBox = el("div", "ws-stack");
    if (draft.kind === "rehearsal") {
      settingsBox.append(
        field(draft.channel === "youtube" ? "Visibility" : "Privacy", privacy),
      );
      for (const [key, label] of [
        ["comments", "Comments"],
        ["duet", "Duet"],
        ["stitch", "Stitch"],
        ["madeForKids", "Made for kids"],
        ["disclosure", "Paid partnership or altered content"],
        ["nativeFinish", "Native finish in the destination app"],
      ]) {
        if (
          draft.channel !== "tiktok" &&
          (key === "comments" || key === "duet" || key === "stitch")
        )
          continue;
        if (draft.channel !== "youtube" && key === "madeForKids") continue;
        const pick = select(TRI, draft[key]);
        boxes[key] = pick;
        settingsBox.append(field(label, pick));
      }
      if (selectedAccount()?.route === "buffer")
        settingsBox.append(field("Package size in bytes", bytes));
    }

    const sync = (event) => {
      // Any other change withdraws a confirmation already ticked.
      if (event && event.target !== confirm) confirm.checked = false;
      draft = {
        ...draft,
        kind: kind.value,
        channel: channel.value,
        accountId: account.value,
        date: date.value,
        time: time.value.slice(0, 5),
        timeZone: zone.value,
        note: note.value,
        confirm: confirm.checked,
        privacy: privacy.value,
        bytes: bytes.value,
        comments: boxes.comments ? boxes.comments.value : draft.comments,
        duet: boxes.duet ? boxes.duet.value : draft.duet,
        stitch: boxes.stitch ? boxes.stitch.value : draft.stitch,
        madeForKids: boxes.madeForKids
          ? boxes.madeForKids.value
          : draft.madeForKids,
        disclosure: boxes.disclosure
          ? boxes.disclosure.value
          : draft.disclosure,
        nativeFinish: boxes.nativeFinish
          ? boxes.nativeFinish.value
          : draft.nativeFinish,
      };
    };
    kind.onchange = (event) => {
      sync(event);
      if (draft.kind !== "rehearsal") checkResult = null;
      draw();
    };
    channel.onchange = (event) => {
      sync(event);
      draft.accountId = "";
      draft.privacy = "";
      checkResult = null;
      draw();
    };
    account.onchange = (event) => {
      sync(event);
      draft.privacy = "";
      checkResult = null;
      draw();
    };
    date.oninput =
      time.oninput =
      zone.onchange =
      note.oninput =
      confirm.onchange =
      privacy.onchange =
      bytes.oninput =
        sync;
    for (const pick of Object.values(boxes)) pick.onchange = sync;

    function settingsValue() {
      sync();
      if (!draft.privacy)
        throw Error("Choose a privacy value for this destination.");
      const settings = {
        privacy: draft.privacy,
        comments: fromTri(draft.comments) ?? false,
        duet: fromTri(draft.duet) ?? false,
        stitch: fromTri(draft.stitch) ?? false,
        madeForKids: fromTri(draft.madeForKids) ?? false,
        disclosure: fromTri(draft.disclosure) ?? false,
        nativeFinish: fromTri(draft.nativeFinish) ?? false,
      };
      if (
        draft.channel === "tiktok" &&
        [draft.comments, draft.duet, draft.stitch, draft.disclosure].includes(
          "",
        )
      )
        throw Error("Choose TikTok comments, Duet, Stitch and disclosure.");
      if (
        draft.channel === "youtube" &&
        [draft.madeForKids, draft.disclosure].includes("")
      )
        throw Error("Choose YouTube audience and disclosure.");
      if (draft.nativeFinish === "")
        throw Error("Choose whether a native finish is still needed.");
      return settings;
    }

    function bytesValue() {
      if (draft.bytes === "") return null;
      const value = Number(draft.bytes);
      if (!Number.isInteger(value) || value < 0)
        throw Error("Enter the package size in bytes.");
      return value;
    }

    const checkNotes = checkResult
      ? el(
          "div",
          "ws-stack",
          el(
            "p",
            checkResult.ready ? "ws-note" : "ws-warning",
            checkResult.ready
              ? "Account checks passed for this dry run."
              : "Account checks did not pass.",
          ),
          ...checkResult.issues.map((text) => el("p", "ws-warning", text)),
          ...checkResult.reminders.map((text) => el("p", "ws-note", text)),
        )
      : "";

    const form = el(
      "section",
      "ws-section",
      el("h3", "", "Plan an entry"),
      el(
        "div",
        "cal-fields",
        field("Kind", kind),
        field("Destination", channel),
        field("Account", account),
        field("Date", date),
        field("Time", time),
        field("Time zone", zone),
      ),
      field("Note", note),
      settingsBox,
      checkNotes,
      offsetPicker(),
      draft.kind === "draft"
        ? ""
        : el(
            "label",
            "ws-row",
            confirm,
            "I confirm this reminder or rehearsal",
          ),
      el(
        "div",
        "ws-actions",
        draft.kind === "rehearsal"
          ? button(
              "Check account",
              async () => {
                try {
                  sync();
                  if (!draft.accountId) throw Error("Choose an account.");
                  checkResult = await ctx.request("check", {
                    channel: draft.channel,
                    accountId: draft.accountId,
                    revision: ctx.episode.revision,
                    settings: settingsValue(),
                    bytes: bytesValue(),
                  });
                  if (alive()) draw();
                } catch (error) {
                  if (error?.name === "AbortError" || !alive()) return;
                  ctx.notify(
                    error?.message || "Could not check the account.",
                    true,
                  );
                }
              },
              "surface",
            )
          : "",
        button(
          "Save",
          async () => {
            try {
              sync();
              const local = draft.date + "T" + draft.time;
              const resolved = await probe(local, draft.timeZone);
              if (!resolved.ok) {
                creating = true;
                draw();
                reveal(".cal-edit");
                ctx.notify(
                  resolved.reason === "ambiguous"
                    ? "Choose which UTC offset to keep."
                    : "That local time does not exist in the chosen zone.",
                  true,
                );
                return;
              }
              const payload = {
                version: data.version,
                revision: ctx.episode.revision,
                kind: draft.kind,
                channel: draft.channel,
                local,
                timeZone: draft.timeZone,
                note: draft.note,
              };
              if (draft.accountId) payload.accountId = draft.accountId;
              if (resolved.choices?.length > 1)
                payload.offsetMinutes = resolved.offsetMinutes;
              if (draft.kind !== "draft") payload.confirm = draft.confirm;
              if (draft.kind === "rehearsal") {
                payload.settings = settingsValue();
                payload.bytes = bytesValue();
              }
              await run("create", payload);
            } catch (error) {
              if (error?.name === "AbortError" || !alive()) return;
              ctx.notify(error?.message || "Could not save the entry.", true);
            }
          },
          "primary",
        ),
        button(
          "Close",
          () => {
            ctx.setDirty(false);
            creating = false;
            resolveHint = null;
            checkResult = null;
            draw();
          },
          "quiet",
        ),
      ),
    );
    if (!data.accounts.length && draft.kind !== "draft")
      form.append(
        el("p", "ws-warning", "No accounts are registered yet."),
        button("Open accounts", () => ctx.open("accounts"), "ws-link"),
      );
    if (!data.rights.cleared && draft.kind === "rehearsal")
      form.append(
        el(
          "p",
          "ws-note",
          "Rights are not cleared. Drafts and reminders can still be planned.",
        ),
      );
    return form;
  }

  function draw() {
    if (!alive() || !data) return;
    const filters = el("div", "cal-filters");
    filters.setAttribute("role", "group");
    filters.setAttribute("aria-label", "Filter by network");
    for (const key of ["all", ...CHANNELS]) {
      const label = key === "all" ? "All" : networks[key];
      const pick = button(
        label,
        () => {
          filter = key;
          draw();
        },
        "cal-filter",
      );
      if (key !== "all") pick.prepend(logo(el("span"), key));
      pick.setAttribute("aria-pressed", String(key === filter));
      filters.append(pick);
    }
    const changeWeek = (delta) => {
      weekStart =
        delta === 0
          ? mondayOf(zonedDate(Date.now(), timeZone))
          : addDays(weekStart, delta * 7);
      draw();
    };
    function arrow(name, glyph, delta) {
      const node = button("", () => changeWeek(delta), "surface square", glyph);
      node.title = name;
      node.setAttribute("aria-label", name);
      return node;
    }
    const range = new Intl.DateTimeFormat("en-GB", {
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }).formatRange(new Date(weekStart), new Date(addDays(weekStart, 6)));
    const nav = el(
      "div",
      "cal-switch",
      arrow("Previous week", "chevron-left", -1),
      button("This week", () => changeWeek(0), "surface"),
      arrow("Next week", "chevron-right", 1),
    );
    const zone = select(
      zoneNames(timeZone).map((name) => [name, zoneLabel(name)]),
      timeZone,
    );
    zone.setAttribute("aria-label", "Display zone");
    zone.onchange = () => {
      const active = mondayOf(zonedDate(Date.now(), timeZone)) === weekStart;
      timeZone = zone.value;
      if (active) weekStart = mondayOf(zonedDate(Date.now(), timeZone));
      draw();
    };
    const modes = el("div", "cal-modes");
    modes.setAttribute("role", "group");
    modes.setAttribute("aria-label", "Calendar view");
    for (const [key, label, glyph] of [
      ["week", "Week", "calendar-days"],
      ["list", "List", "list"],
    ]) {
      const pick = button(
        label,
        () => {
          view = key;
          draw();
        },
        "cal-mode",
        glyph,
      );
      pick.setAttribute("aria-pressed", String(view === key));
      modes.append(pick);
    }
    const today = zonedDate(Date.now(), timeZone);
    const preferredDay =
      view === "list"
        ? today
        : weekStart <= today && today <= addDays(weekStart, 6)
          ? today
          : weekStart;
    const create = button(
      "Plan an entry",
      () => newEntry(preferredDay),
      "primary",
      "plus",
    );
    create.disabled = Boolean(creating || moving);
    const plan = button(
      "Plan batch",
      () =>
        planDrafts({
          episode: ctx.episode,
          channels: filter === "all" ? Object.keys(networks) : [filter],
          request: ctx.request,
          zone: timeZone,
          firstDay: preferredDay,
          after: async (selection) => {
            timeZone = selection.timeZone;
            filter = "all";
            weekStart = mondayOf(selection.day);
            selected = null;
            await load();
            if (alive()) draw();
          },
        }),
      "surface",
      "layers",
    );
    plan.disabled = create.disabled;
    const review = visibleEntries().filter((entry) => entry.review);
    const heading = el(
      "div",
      "cal-head",
      el(
        "div",
        "cal-controls",
        el("h2", "", view === "week" ? range : "All entries"),
        view === "week" ? nav : "",
        modes,
        canEdit(ctx.role) ? plan : "",
        canEdit(ctx.role) ? create : "",
      ),
      el(
        "div",
        "cal-meta",
        el(
          "p",
          "cal-private",
          icon(el("span"), "hard-drive"),
          "Private calendar · Nothing is published.",
        ),
        el(
          "p",
          "cal-zone-readout",
          "Time zone ",
          el("strong", "", zoneLabel(timeZone)),
        ),
        el("label", "cal-zone", icon(el("span"), "globe"), zone),
      ),
      el("div", "cal-channel-row", filters),
      review.length
        ? el(
            "p",
            "cal-review-banner",
            review.length +
              (review.length === 1
                ? " entry needs review."
                : " entries need review."),
          )
        : "",
    );
    const selectedEntry = data.entries.find((entry) => entry.id === selected);
    const panel = selectedEntry
      ? detail(selectedEntry)
      : creating && canEdit(ctx.role)
        ? createForm()
        : null;
    if (panel) panel.classList.add(selectedEntry ? "cal-detail" : "cal-edit");
    const explanation = el(
      "div",
      "cal-explainer",
      icon(
        el(
          "span",
          "ws-note",
          "Private calendar · " +
            (canEdit(ctx.role) && view === "week"
              ? "Select an hour or drag a draft to change its time. "
              : "") +
            "Nothing is published.",
        ),
        "hard-drive",
      ),
      button(
        "Channel profiles",
        () => ctx.open("accounts"),
        "quiet",
        "arrow-up-right",
      ),
    );
    host.replaceChildren(
      heading,
      view === "week" ? weekGrid() : listView(),
      panel || "",
      view === "week" && review.length
        ? el(
            "div",
            "cal-list cal-review-list",
            el("h3", "", "Needs review"),
            ...review.map((entry) => entryCard(entry)),
          )
        : "",
      explanation,
    );
    host.style.setProperty("--cal-stick", (heading.offsetHeight || 0) + "px");
  }

  try {
    timeZone = zoneDefault;
    weekStart = mondayOf(ctx.point?.day || zonedDate(Date.now(), timeZone));
    draft = blankDraft(
      CHANNELS.includes(ctx.channel) ? ctx.channel : "instagram",
      weekStart,
      timeZone,
    );
    await load();
    if (alive()) draw();
  } catch (error) {
    if (error?.name === "AbortError" || !alive()) return;
    ctx.notify(error?.message || "Could not load the calendar.", true);
    host.replaceChildren(
      el("p", "ws-error", error?.message || "Could not load the calendar."),
    );
  }
}
