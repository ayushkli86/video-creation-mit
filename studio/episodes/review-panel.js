import {
  $,
  el,
  api,
  button,
  report,
  promptAction,
  notify,
  icon,
  logo,
  networks,
  timecode,
} from "./ui.js";
import { reviewChanges, cutTransitions } from "./review.js";
import { reviewPace } from "./quality-panel.js";
import { reviewMarkers, unseenSummary } from "./approval.js";
import { changeReturn } from "./change-return.js";

export function revisionPanel({
  getEpisode,
  getChannel,
  selectChannel,
  openReview,
  player,
  restore,
  owner,
  commit,
  replacing,
  canReview,
}) {
  let before = null,
    comparing = false,
    selected = null,
    shown = null;
  const markers = reviewMarkers();
  const selector = $("history");
  const status = $("review-status");
  const compact = matchMedia("(max-width: 760px)");
  let pending = [];

  // Use one approval control so review permissions and keyboard behavior
  // are identical in the inspector and the narrow, stacked layout.
  const returns = changeReturn({
    compact,
    openReview,
    find: (key) =>
      $("differences").querySelector('[data-return="' + key + '"]'),
  });
  function layout() {
    if ($("review-panel").hidden) returns.hide();
    const approval = $("approval");
    if (compact.matches && !$("review-panel").hidden) {
      if (approval.parentNode !== $("review-panel"))
        $("review-decision").after(approval);
    } else if (approval.parentNode !== $("inspector"))
      $("inspector").append(approval);
  }
  compact.addEventListener("change", layout);
  status.onclick = () => {
    openReview();
    $("review-decision").focus({ preventScroll: true });
    if (compact.matches) $("tabs").scrollIntoView({ block: "start" });
  };

  function updateStatus(entries = pending) {
    pending = entries;
    const ep = getEpisode();
    if (!ep) return;
    const key = getChannel(),
      approved = ep.outputs[key].approved;
    const count = pending.filter((p) => p.channel === key).length;
    const state = approved ? "Approved" : "Draft";
    const version = networks[key] + " · r" + ep.revision;
    const proposalLabel = count + (count === 1 ? " proposal" : " proposals");
    status.hidden = false;
    status.dataset.state = approved ? "approved" : "draft";
    if (count) status.dataset.pending = String(count);
    else delete status.dataset.pending;
    icon(status, approved ? "circle-check" : "circle-dashed");
    status.textContent =
      state + " · r" + ep.revision + (count ? " · " + count : "");
    status.title =
      "Review " +
      version +
      " · " +
      state +
      (count ? " · " + proposalLabel : "");
    status.setAttribute("aria-label", status.title);
    $("review-version").textContent = version + " · " + state;
    const base = updateApproval(ep, key);
    if (base) {
      status.dataset.unseen = "true";
      icon(status, "circle-alert");
      status.textContent = "Changed · r" + ep.revision;
      status.title =
        "Review " +
        version +
        " · " +
        state +
        " · Changed since r" +
        base.revision;
      status.setAttribute("aria-label", status.title);
    } else delete status.dataset.unseen;
    const receipt = ep.outputs[key].approval;
    $("review-guidance").textContent = base
      ? networks[key] +
        " changed since r" +
        base.revision +
        ". Check it before deciding."
      : count
        ? proposalLabel + " for this destination. Compare before applying."
        : approved
          ? receipt
            ? "Approved by " +
              receipt.by +
              " on r" +
              receipt.revision +
              " · " +
              new Date(receipt.at).toLocaleString() +
              ". Protected from agent edits."
            : "Protected from agent edits. No local reviewer recorded."
          : $("approve").disabled
            ? "A reviewer can approve this destination."
            : "Approval protects this version from agent edits.";
  }

  // The action always names its destination and revision. A destination that
  // another writer changed asks for a look before it can be approved or reopened.
  function updateApproval(ep, key) {
    const approve = $("approve"),
      approved = ep.outputs[key].approved,
      name = networks[key],
      revision = "r" + ep.revision;
    const base = canReview() ? markers.unseen(ep, key) : null;
    approve.textContent = base
      ? "Check " + name + " changes · " + revision
      : approved
        ? name + " " + revision + " approved · Reopen"
        : "Approve " + name + " · " + revision;
    approve.title = base
      ? name + " changed since r" + base.revision + ". Show the changes first."
      : approved
        ? "Allow an agent to edit this version again"
        : "Protect this version against agent edits";
    icon(approve, base ? "circle-alert" : "circle-check");
    if (base) {
      approve.removeAttribute("aria-pressed");
      approve.dataset.unseen = "true";
    } else {
      approve.setAttribute("aria-pressed", String(approved));
      delete approve.dataset.unseen;
    }
    $("seen-gate").hidden = !base;
    if (!base) return null;
    const summary = unseenSummary(base, ep, key);
    const revealed = shown?.channel === key && shown.revision === ep.revision;
    $("seen-summary").textContent =
      name +
      " changed between r" +
      base.revision +
      " and " +
      revision +
      ": " +
      summary.fields.join(", ") +
      ".";
    const quote = (value) =>
      value === "" ? "empty" : "“" + String(value) + "”";
    $("seen-texts").replaceChildren(
      ...summary.texts.map(({ label, from, to }) =>
        el("li", "", label + ": " + quote(from) + " → " + quote(to)),
      ),
    );
    $("seen-show").hidden = revealed;
    $("seen-ack").hidden = !revealed;
    $("seen-ack").textContent = "I reviewed " + name + " " + revision;
    return base;
  }

  // Compare against the last version this person saw, which may be several
  // revisions back.
  function showUnseen() {
    const ep = getEpisode(),
      key = getChannel(),
      base = markers.unseen(ep, key);
    if (!base) return;
    selected = base.revision;
    before = base;
    comparing = true;
    shown = { channel: key, revision: ep.revision };
    openReview();
    render();
    const gate = $("seen-gate");
    gate.scrollIntoView({ block: compact.matches ? "center" : "nearest" });
    gate.focus({ preventScroll: true });
  }

  function acknowledge() {
    const ep = getEpisode(),
      key = getChannel();
    if (shown?.channel !== key || shown.revision !== ep.revision) return;
    markers.acknowledge(ep, key);
    shown = selected = null;
    comparing = false;
    render();
    $("approve").scrollIntoView({ block: "nearest" });
    $("approve").focus({ preventScroll: true });
  }

  function decide() {
    const ep = getEpisode(),
      key = getChannel();
    if (!ep) return;
    if (markers.unseen(ep, key)) return showUnseen();
    if (replacing())
      return notify("Wait for the new revision to appear, then approve it.");
    commit([
      { type: "approve", channel: key, approved: !ep.outputs[key].approved },
    ]);
  }

  // A double click or a held Enter key must not carry into the next decision.
  for (const [id, action] of [
    ["approve", decide],
    ["seen-show", showUnseen],
    ["seen-ack", acknowledge],
  ]) {
    $(id).onclick = (event) => {
      if (event.detail <= 1) action();
    };
    $(id).onkeydown = (event) => {
      if (event.repeat && event.key === "Enter") event.preventDefault();
    };
  }

  function draw() {
    const ep = getEpisode();
    reviewPace(ep, getChannel(), (frame) => {
      comparing = false;
      player.update(ep, getChannel(), null);
      player.seek(frame);
    });
    $("compare").disabled = !ep.revision || !before;
    selector.disabled = !ep.revision;
    $("restore").disabled = !owner || !before;
    if (
      selector.dataset.id !== ep.id ||
      selector.dataset.revision !== String(ep.revision)
    ) {
      selector.dataset.id = ep.id;
      selector.dataset.revision = ep.revision;
      selector.replaceChildren();
      if (!ep.revision) selector.add(new Option("No previous revisions", ""));
      for (let i = ep.revision - 1; i >= 0; i--)
        selector.add(
          new Option(
            "Revision " +
              i +
              (i === 0
                ? " · Original"
                : i === ep.revision - 1
                  ? " · Previous"
                  : ""),
            String(i),
          ),
        );
    }
    $("review-tip").textContent = ep.revision
      ? "Restoring replaces all four destinations, including approvals. The current edit stays in history."
      : "Your first edit will create a saved revision.";
    const list = $("differences");
    const focused = list.contains(document.activeElement)
      ? document.activeElement.dataset.return
      : null;
    const opened = [...list.querySelectorAll("details[open]")].map(
      (node) => node.dataset.channel,
    );
    list.replaceChildren();
    if (!before) return;
    selector.value = String(before.revision);
    if (before.name !== ep.name)
      list.append(el("p", "hint", "Renamed from " + before.name));
    if (
      before.starts.some((v, i) => v !== ep.starts[i]) ||
      before.opening !== ep.opening
    )
      list.append(el("p", "hint", "Opening choices changed."));
    for (const [key, name] of Object.entries(networks)) {
      const change = reviewChanges(before, ep, key);
      const box = el(
        "div",
        "change" + (getChannel() === key ? " selected" : ""),
      );
      const target = button("", () => selectChannel(key), "change-title");
      target.dataset.return = "destination:" + key;
      target.append(logo(el("i"), key), el("b", "", name));
      box.append(target);
      if (!change.fields.length) box.append(el("span", "hint", "Unchanged"));
      else {
        const labels = change.fields.map((field) => {
          if (field !== "sidecar captions") return field;
          return ep.outputs[key].captions && before.outputs[key].captions
            ? "on-screen captions and SRT"
            : "SRT subtitles";
        });
        if (change.audioChanged) labels.push("audio trim");
        if (change.durationChanged) labels.push("duration");
        box.append(el("span", "hint", labels.join(" · ")));
        if (change.fields.includes("cut")) {
          const shifted = cutTransitions(before, ep, key);
          const info = el(
            "details",
            "cut-effects",
            el(
              "summary",
              "",
              "Source timing · " + shifted.length + " intervals",
            ),
          );
          info.dataset.channel = key;
          info.open = opened.includes(key);
          info.firstChild.dataset.return = "timing:" + key;
          for (const row of shifted) {
            const description =
              row.to == null
                ? "Removed"
                : row.from == null
                  ? "Added"
                  : (row.to - row.from > 0 ? "+" : "") +
                    (row.to - row.from) +
                    " frames";
            const origin = "cut:" + key + ":" + row.start;
            const item = button(
              "[" + row.start + ", " + row.end + ")  " + description,
              () => visit(key, origin, () => player.seek(row.start)),
              "quiet micro",
            );
            item.dataset.return = origin;
            info.append(item);
          }
          box.append(info);
        }
        if (!change.ranges.length)
          box.append(el("span", "micro", "No picture change"));
        for (const range of change.ranges) {
          const span = key + ":" + range.start + ":" + range.end;
          const jump = button(
            "[" + range.start + ", " + range.end + ")",
            () => visit(key, "jump:" + span, () => player.seek(range.start)),
            "quiet micro",
            "locate-fixed",
          );
          jump.dataset.return = "jump:" + span;
          jump.title = "Jump to source frame " + range.start;
          const play = button(
            "",
            () => visit(key, "play:" + span, () => player.play(range)),
            "square",
            "play",
          );
          play.dataset.return = "play:" + span;
          play.setAttribute(
            "aria-label",
            "Play " +
              name +
              " changes from " +
              timecode(range.start) +
              " to " +
              timecode(range.end),
          );
          box.append(el("div", "row interval", jump, play));
        }
      }
      list.append(box);
    }
    if (focused)
      list
        .querySelector('[data-return="' + focused + '"]')
        ?.focus({ preventScroll: true });
  }

  function visit(channel, origin, move) {
    comparing = true;
    selectChannel(channel);
    move();
    returns.show(origin);
  }

  async function load(revision) {
    const ep = getEpisode();
    const version = await api("/" + ep.id + "?revision=" + revision);
    if (ep !== getEpisode() || revision !== (selected ?? ep.revision - 1))
      return;
    before = version;
    render();
  }
  function change(previous, reason) {
    const ep = getEpisode();
    markers.follow(ep, previous, reason);
    if (reason === "open") {
      shown = null;
      returns.hide();
      pending = [];
      selected = null;
      comparing = false;
      before = null;
    }
    if (selected === null) {
      before = previous?.id === ep.id ? previous : null;
      if (!before && ep.revision > 0) load(ep.revision - 1).catch(report);
    }
  }
  function render() {
    updateStatus();
    player.update(getEpisode(), getChannel(), comparing ? before : null);
    $("compare").disabled = !getEpisode().revision || !before;
    if (!$("review-panel").hidden) draw();
  }
  selector.onchange = () => {
    const revision = Number(selector.value);
    selected = revision;
    shown = null;
    comparing = true;
    load(revision).catch(report);
  };
  $("compare").onclick = () => {
    comparing = !comparing;
    if (comparing) openReview();
    render();
  };
  $("restore").onclick = () => {
    if (!before) return;
    const target = before.revision;
    promptAction(
      "Restore revision " + target + "?",
      "This replaces all four versions, the cut, captions and approvals. The current revision stays in history.",
      "Restore revision",
      () => restore(target),
    );
  };
  const unseen = (channel) => markers.unseen(getEpisode(), channel);
  return { change, render, draw, layout, updateStatus, showUnseen, unseen };
}
