import {
  $,
  el,
  button,
  logo,
  networks,
  destinationNames,
  modal,
  close,
  actions,
  notify,
} from "../episodes/ui.js";

export function dateInZone(ms, timeZone) {
  const values = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    })
      .formatToParts(new Date(ms))
      .map((part) => [part.type, part.value]),
  );
  return values.year + "-" + values.month + "-" + values.day;
}
export function plusDays(date, days) {
  const at = new Date(date + "T12:00:00Z");
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
}
const field = (label, control) => el("label", "draft-field", label, control);
const defaultTimes = {
  instagram: "10:00",
  tiktok: "18:00",
  youtube: "16:00",
  x: "12:00",
};
export async function planDrafts({
  episode,
  channels,
  request,
  after,
  zone,
  firstDay,
  back,
}) {
  let timeZone =
    zone || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const wanted = new Set(channels);
  const zonePicker = el("select");
  zonePicker.setAttribute("aria-label", "Draft time zone");
  const names = Intl.supportedValuesOf?.("timeZone") ?? [];
  for (const name of new Set([timeZone, "UTC", ...names]))
    zonePicker.add(new Option(name.replaceAll("_", " "), name));
  const notice = el("p", "draft-error");
  notice.setAttribute("role", "alert");
  notice.hidden = true;
  const list = el("div", "draft-rows");
  const note = el("input");
  note.maxLength = 240;
  note.placeholder = "Optional reminder for this batch";
  const save = button("Save drafts", submit, "primary", "calendar-plus");
  const cancel = button(back ? "Back" : "Cancel", back ?? close, "surface");
  const count = el("p", "delivery-batch");
  const account = el(
    "p",
    "delivery-account",
    "No account selected. Nothing will be posted.",
  );
  count.setAttribute("aria-live", "polite");
  const privacy = el(
    "p",
    "delivery-private",
    episode.name + " · r" + episode.revision + " · Private drafts",
  );
  const controls = el("fieldset", "draft-controls");
  const rows = [];
  let version,
    pending = false;
  const active = () => list.isConnected && $("dialog").open;

  function message(text) {
    notice.hidden = !text;
    notice.textContent = text;
  }
  function update() {
    const selected = destinationNames(wanted);
    save.disabled = version == null || pending || wanted.size === 0;
    count.textContent = selected.length
      ? selected.length + " selected · " + selected.join(" · ")
      : "No destinations selected";
    for (const { channel, check, time, offset, row, mark } of rows) {
      const on = wanted.has(channel);
      check.checked = on;
      time.disabled = offset.disabled = !on;
      row.classList.toggle("selected", on);
      mark.hidden = !on;
    }
  }
  const today = dateInZone(Date.now(), timeZone);
  const start = firstDay && firstDay > today ? firstDay : plusDays(today, 1);
  // Only instantiate account-free draft slots. No confirmation, OAuth or
  // outbound transfer can be attached through this action.
  for (const channel of Object.keys(networks)) {
    const check = el("input");
    check.type = "checkbox";
    check.setAttribute("aria-label", "Plan " + networks[channel]);
    check.onchange = () => {
      if (check.checked) wanted.add(channel);
      else wanted.delete(channel);
      update();
    };
    const time = el("input");
    time.type = "datetime-local";
    time.step = "60";
    time.value = plusDays(start, rows.length) + "T" + defaultTimes[channel];
    time.setAttribute("aria-label", networks[channel] + " draft time");
    const offset = el("select");
    offset.setAttribute("aria-label", "UTC offset for " + networks[channel]);
    offset.hidden = true;
    time.oninput = () => {
      offset.hidden = true;
      offset.replaceChildren();
    };
    const mark = el("small", "draft-included", "Included");
    const pick = el(
      "label",
      "draft-include",
      check,
      logo(el("i"), channel),
      el("span", "", networks[channel]),
      mark,
    );
    const row = el("div", "draft-choice", pick, time, offset);
    rows.push({ channel, check, time, offset, row, mark });
    list.append(row);
  }
  zonePicker.onchange = () => {
    timeZone = zonePicker.value;
    for (const { time } of rows) time.oninput();
  };
  controls.append(field("Time zone", zonePicker), list, field("Note", note));
  const panel = el(
    "div",
    "delivery-plan",
    privacy,
    el("div", "delivery-scroll", controls),
    notice,
    el(
      "div",
      "delivery-foot",
      el("div", "delivery-meta", count, account),
      actions(cancel, save),
    ),
  );
  modal("Plan across networks", panel);
  update();
  $("modal-heading").focus({ preventScroll: true });
  try {
    const calendar = await request("read", { timeZone });
    if (!active()) return;
    version = calendar.version;
    update();
  } catch (error) {
    if (active()) message(error.message);
  }

  async function submit() {
    if (pending || save.disabled) return;
    pending = true;
    controls.disabled = cancel.disabled = true;
    update();
    message("");
    const entries = [];
    let current = "";
    try {
      for (const { channel, time, offset } of rows) {
        if (!wanted.has(channel)) continue;
        current = networks[channel] + " · ";
        if (!time.value || !time.validity.valid)
          throw Error("Choose a date and time.");
        const local = time.value.slice(0, 16);
        const input = { local, timeZone };
        if (!offset.hidden && offset.value !== "")
          input.offsetMinutes = Number(offset.value);
        const result = await request("resolve", input);
        if (!active()) return;
        if (!result.ok) {
          if (result.reason !== "ambiguous")
            throw Error(
              "This time is skipped when the clock changes. Choose another time.",
            );
          offset.hidden = false;
          offset.replaceChildren(new Option("Choose a UTC offset", ""));
          for (const choice of result.choices)
            offset.add(
              new Option("UTC" + choice.utcOffset, choice.offsetMinutes),
            );
          throw Error("This time occurs twice. Select one UTC offset.");
        }
        entries.push({ channel, ...input, note: note.value.trim() });
      }
      current = "";
      await request("drafts", { revision: episode.revision, version, entries });
      if (active()) {
        close();
        await after({
          timeZone,
          day: entries.map((e) => e.local.slice(0, 10)).sort()[0],
        });
      }
      notify(
        entries.length +
          (entries.length === 1 ? " draft saved." : " drafts saved.") +
          " Nothing was posted.",
      );
    } catch (error) {
      if (active()) message(current + error.message);
      else if (error.name !== "AbortError") notify(error.message, true);
    } finally {
      pending = false;
      controls.disabled = cancel.disabled = false;
      update();
    }
  }
}
