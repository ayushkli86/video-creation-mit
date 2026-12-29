import { el, button, logo, networks } from "./ui.js";

export const statusLabels = {
  accepted: "Accepted",
  dismissed: "Dismissed",
  superseded: "Replaced",
  unrecorded: "Outcome not recorded",
};
export const restorable = (status) =>
  status === "dismissed" || status === "unrecorded";

function when(iso) {
  if (!iso) return "Date not recorded";
  const node = el(
    "time",
    "",
    new Date(iso).toLocaleString("en", {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }),
  );
  node.dateTime = iso;
  return node;
}

function who(actor) {
  if (!actor) return "";
  if (actor.id === "local") return "Local studio";
  return actor.role[0].toUpperCase() + actor.role.slice(1);
}

// A closed disclosure under the pending list. Native summary and buttons keep
// it reachable from the keyboard.
export function decisionHistory(anchor, open) {
  const sheet = el("link");
  sheet.rel = "stylesheet";
  sheet.href = "/episodes/decisions.css";
  document.head.append(sheet);
  const count = el("span", "micro");
  const list = el("div", "stack");
  const node = el(
    "details",
    "decision-history",
    el("summary", "", "Decision history ", count),
    list,
  );
  node.hidden = true;
  anchor.after(node);
  let shown, fingerprint;

  function item(episodeId, entry) {
    const control = button("", () => open(episodeId, entry), "cue decision");
    control.dataset.decision = entry.proposalId;
    control.dataset.status = entry.status;
    const meta = el("span", "micro", when(entry.decidedAt));
    const actor = who(entry.actor);
    if (actor) meta.append(" · " + actor);
    meta.append(" · from r" + entry.revision);
    if (entry.resultRevision !== null)
      meta.append(" · saved as r" + entry.resultRevision);
    if (entry.restored) meta.append(" · restored");
    control.append(
      el(
        "span",
        "row",
        logo(el("i"), entry.channel),
        networks[entry.channel],
        el("span", "space"),
        el("b", "decision-status", statusLabels[entry.status]),
      ),
      el("span", "", entry.reason),
      ...(entry.decisionNote
        ? [el("span", "", "Dismissed: " + entry.decisionNote)]
        : []),
      meta,
    );
    return control;
  }

  // A null list means the request failed. Keep what this episode already shows.
  return function render(episodeId, entries) {
    if (episodeId !== shown) {
      shown = episodeId;
      fingerprint = undefined;
      node.open = false;
      node.hidden = true;
      list.replaceChildren();
    }
    if (!entries) return;
    const key = JSON.stringify(entries);
    if (key === fingerprint) return;
    fingerprint = key;
    const focused = document.activeElement?.dataset.decision;
    node.hidden = !entries.length;
    count.textContent = String(entries.length);
    list.replaceChildren(...entries.map((entry) => item(episodeId, entry)));
    if (focused)
      Array.from(list.children)
        .find((child) => child.dataset.decision === focused)
        ?.focus({ preventScroll: true });
  };
}
