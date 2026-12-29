import { voiceover } from "./narration.js";
import { reopenFilm } from "./films.js";
import { workspaceURL } from "./start.js";
import { editTitle } from "./title-editor.js";
import { previewPosts } from "./posts.js";
import { feel } from "./feel.js";
import {
  shortcutLabels,
  $,
  el,
  button,
  actions,
  close,
  modal,
  notify,
  report,
  shortcuts,
  icon,
  logo,
  networks,
  shortNetworks,
  seconds,
} from "./ui.js";
import { workspace } from "../workspace/shell.js";
import { composer } from "./composer.js";
import { createSession } from "./session.js";
import { createPlayer } from "./player.js";
import { revisionPanel } from "./review-panel.js";
import { transcript } from "./transcript.js";
import { inspector } from "./inspector.js";
import { library } from "./library.js";
import { showExports } from "./exports.js";
import { variants } from "./variants.js";
import { agentInfo, planRecording } from "./planning.js";
import { affectedApprovals } from "./review.js";
import { duration } from "./cut.js";

shortcutLabels();
let channel = "instagram";
for (const tool of document.querySelectorAll("#instruments button")) {
  const name = tool.textContent.trim();
  tool.setAttribute("aria-label", name);
  if (!tool.title) tool.title = name;
}
const access = await fetch("/api/workspace")
  .then(async (res) => {
    if (!res.ok) throw Error("Unable to read workspace permissions.");
    return res.json();
  })
  .catch((error) => {
    $("welcome-title").textContent = "Workspace unavailable";
    $("welcome-detail").textContent = "Reload to reconnect to your studio.";
    throw error;
  });
const canEdit = () => access.role !== "reviewer";
const canReview = () => access.role !== "editor";
const owner = access.role === "owner";
$("mode-label").textContent =
  (access.mode === "local" ? "Local" : "Private server") + " · " + access.role;
document.body.dataset.role = access.role;
const session = createSession({
  onChange: changed,
  onSaving: onSave,
  onFailure: failed,
  beforeEdit,
});
const getEpisode = () => session.episode,
  getChannel = () => channel;
const player = createPlayer({
  onEditTitle: openTitle,
  onTrim: (...args) => fields.trim(...args),
  onMove: (...args) => fields.move(...args),
  onFrame: (frame) => {
    captions.highlight(frame);
    fields.position(frame);
    tools.paintNotes(frame);
  },
  canEdit,
  onAnnotate: (p) => tools.open("notes", p),
  onRecover: (id, revision) => catalog.recover(id, revision),
});
const catalog = library({
  getEpisode,
  openEpisode: session.open,
  ready: session.ready,
  player,
  canEdit,
});
const fields = inspector({
  player,
  getEpisode,
  getChannel,
  commit: session.commit,
  canEdit,
});
const captions = transcript({
  getEpisode,
  commit: session.commit,
  player,
  hasSpeech: catalog.hasSpeech,
  local: access.mode === "local",
});
const review = revisionPanel({
  getEpisode,
  getChannel,
  selectChannel,
  openReview: () => tab("review"),
  player,
  restore: session.restore,
  owner,
  commit: session.commit,
  replacing: () => session.replacing,
  canReview,
});
const proposals = variants({
  session,
  getChannel,
  player,
  selectChannel,
  openReview: () => tab("review"),
  canReview,
  onChange: review.updateStatus,
});
const tools = workspace({
  session,
  player,
  getChannel,
  selectChannel,
  catalog,
  tab,
  refresh,
  access,
  proposals,
});
const director = composer({
  session,
  player,
  getChannel,
  proposals,
  tab,
  catalog,
  workspace: tools,
});
const stylePad = feel({
  session,
  getChannel,
  player,
  proposals,
  canEdit,
  tab,
  catalog,
});

function openTitle(scene = false) {
  if (
    !canEdit() ||
    player.dragging ||
    !session.episode ||
    document.querySelector("dialog[open]")
  )
    return;
  if (session.saving || fields.dirty || stylePad.busy)
    return notify("Finish the current edit before changing the title.");
  editTitle({
    scene: scene === true || player.activeScene,
    session,
    channel,
    player,
    proposals,
    onReview: () => tab("review"),
  });
}
function editVisibleText() {
  if (!player.showingTitle && !player.activeScene) player.seek(player.start());
  openTitle();
}
$("quick-title").hidden = !canEdit();
$("quick-title").onclick = editVisibleText;
$("quick-captions").onclick = () => {
  tab("captions");
  document.querySelector('[data-tab="captions"]').focus();
};

// The same view controls dock in a disclosure when the picture is narrow.
const options = $("view-options"),
  viewTools = $("view-tools");
function toggleViewTools(open, restore = false) {
  options.setAttribute("aria-expanded", String(open));
  if (restore) options.focus({ preventScroll: true });
}
options.onclick = () =>
  toggleViewTools(options.getAttribute("aria-expanded") !== "true");
viewTools.addEventListener("click", (event) => {
  if (
    event.target.closest("button") &&
    options.getAttribute("aria-expanded") === "true"
  )
    toggleViewTools(false, true);
});
for (const type of ["pointerdown", "focusin"])
  document.addEventListener(type, (event) => {
    if (
      options.getAttribute("aria-expanded") === "true" &&
      !event.target.closest("#view-tools,#view-options")
    )
      toggleViewTools(false);
  });
function tab(name) {
  for (const node of document.querySelectorAll("[data-tab]")) {
    const on = node.dataset.tab === name;
    node.setAttribute("aria-pressed", String(on));
    $(node.dataset.tab + "-panel").hidden = !on;
  }
  review.layout();
  document.querySelector(".inspector-body").scrollTop = 0;
  if (name === "review") review.draw();
  if (name === "captions") captions.draw();
}
document
  .querySelectorAll("[data-tab]")
  .forEach((node) => (node.onclick = () => tab(node.dataset.tab)));

$("add-voiceover").onclick = async () => {
  if (!canEdit() || !getEpisode()) return;
  player.pause();
  await session.ready();
  if ($("dialog").open || fields.dirty || session.saving) return;
  voiceover(getEpisode(), channel, access.mode, (ep, active) => {
    catalog.register(ep);
    if (!active) return;
    session.open(ep);
    history.replaceState(null, "", workspaceURL(ep.id, { channel }));
  });
};
$("remix-shots").onclick = () => tools.open("storyboard", { fromFilm: true });
function destinations(compact = false) {
  const ep = getEpisode();
  return Object.entries(networks).map(([key, name]) => {
    const approved = ep.outputs[key].approved;
    const node = button(
      "",
      () => {
        close();
        selectChannel(key);
      },
      "channel",
    );
    node.setAttribute("aria-current", String(channel === key));
    node.dataset.channel = key;
    const time = seconds(duration(ep, key));
    const changed = canReview() && review.unseen(key);
    node.title =
      name +
      (approved ? " · Approved" : " · Draft") +
      (changed ? " · Changed since r" + changed.revision : "") +
      " · " +
      time;
    node.setAttribute("aria-label", node.title);
    const status =
      (key === "x" ? "16:9" : "9:16") +
      " · " +
      (approved ? "Approved" : "Draft") +
      (changed ? " · Changed" : "");
    if (changed) node.dataset.unseen = "true";
    node.append(
      logo(el("i"), key),
      compact
        ? el(
            "span",
            "destination-label",
            el("b", "", shortNetworks[key]),
            el("small", "", time),
          )
        : el("span", "", el("b", "", name), el("small", "", status)),
      icon(
        el("span", "check" + (approved ? " approved" : "")),
        approved ? "circle-check" : "circle-dashed",
      ),
    );
    return node;
  });
}
function draw() {
  const ep = getEpisode();
  logo($("channel-logo"), channel);
  $("channel-name").textContent = networks[channel];
  const focusedChannel = $("channels").contains(document.activeElement)
    ? document.activeElement.dataset.channel
    : null;
  $("channels").replaceChildren(...destinations(true));
  if (focusedChannel)
    $("channels")
      .querySelector('[data-channel="' + focusedChannel + '"]')
      ?.focus({ preventScroll: true });
  $("approved-count").textContent =
    Object.values(ep.outputs).filter((out) => out.approved).length +
    "/4 approved";
  $("ratio").textContent = channel === "x" ? "1920 × 1080" : "1080 × 1920";
  $("add-voiceover").hidden = !canEdit();
  $("remix-shots").hidden = !canEdit() || !reopenFilm(ep);
  $("undo").disabled = !owner || !session.canUndo;
  $("redo").disabled = !owner || !session.canRedo;
  fields.draw();
  review.render();
  stylePad.draw();
  director.update();
  if (!$("captions-panel").hidden) captions.draw();
  if (!canEdit())
    for (const item of document.querySelectorAll(
      "#edit-panel input,#edit-panel textarea,#font,#variant,[data-fit],#in,#out,#own-cut,#show-captions,#load-text,#speech,#add-cue,#cue-list button",
    ))
      item.disabled = true;
}
function selectChannel(key) {
  player.cancelDrag();
  channel = key;
  if (getEpisode())
    history.replaceState(null, "", workspaceURL(getEpisode().id, { channel }));
  catalog.rail(false);
  draw();
}
$("channel-title").onclick = () =>
  modal("Choose a destination", el("div", "", ...destinations()));

function onSave(saving) {
  $("saved").dataset.state = saving || fields.dirty ? "busy" : "saved";
  $("saved").textContent = saving
    ? "Saving…"
    : fields.dirty
      ? "Editing…"
      : "Saved · r" + getEpisode().revision;
}
function beforeEdit(ep, operations) {
  const affected = affectedApprovals(ep, operations);
  if (!affected.length) return true;
  if (!canReview()) {
    notify(
      "Ask a reviewer to reopen the approved versions before making this edit.",
      true,
    );
    draw();
    return false;
  }
  player.pause();
  return new Promise((resolve) => {
    let apply = false;
    modal(
      "Reopen approved versions?",
      el(
        "p",
        "",
        "This edit will return the following versions to draft. Their approved copies will stay in revision " +
          ep.revision +
          ".",
      ),
      el(
        "div",
        "stack",
        ...affected.map((key) =>
          el("div", "inline", logo(el("i"), key), networks[key]),
        ),
      ),
      actions(
        button("Cancel", close),
        button(
          "Reopen and edit",
          () => {
            apply = true;
            close();
          },
          "primary",
        ),
      ),
    );
    const finished = () => {
      // Saving a caption can close the previous dialog in the same event.
      if ($("dialog").open) return;
      $("dialog").removeEventListener("close", finished);
      if (!apply) draw();
      resolve(apply);
    };
    $("dialog").addEventListener("close", finished);
  });
}
function changed(ep, previous, reason) {
  const first = reason === "open";
  if (first) {
    $("welcome").hidden = true;
    for (const id of ["monitor", "outputs", "inspector", "cut"])
      $(id).hidden = false;
    $("episode-name").disabled = !canEdit();
    $("approve").disabled = !canReview();
    $("export").disabled = $("deliveries").disabled = !owner;
    tab("edit");
  }
  if (reason === "restore") notify("Restored as revision " + ep.revision + ".");
  if (reason === "edit") {
    const reopened = Object.keys(networks).filter(
      (key) => previous.outputs[key].approved && !ep.outputs[key].approved,
    );
    if (reopened.length)
      notify(
        "Reopened " +
          reopened.map((key) => networks[key]).join(", ") +
          ". The approved version stays in r" +
          previous.revision +
          ".",
      );
  }
  document.title = ep.name + " · Video Creation";
  review.change(previous, reason);
  if (reason === "external") {
    const changed = Object.keys(networks).filter(
      (key) => canReview() && review.unseen(key),
    );
    notify(
      "Revision " +
        ep.revision +
        " received. " +
        (changed.length
          ? "Check the changes to " +
            changed.map((key) => networks[key]).join(", ") +
            " before approving."
          : "Open Review to see the changes."),
    );
  }
  proposals.refresh().catch(report);
  tools.loadNotes();
  catalog.draw();
  draw();
  onSave(session.saving);
}
function failed(error, entries, latest) {
  player.pause();
  draw();
  const ops = entries.flatMap((item) => item.operations || []);
  const changes = ops.filter((op) => op.type !== "approve");
  const decision =
    ops.length && !changes.length ? ops.find((op) => op.channel) : null;
  const buttons = [
    button(latest ? "Review latest" : "Close", () => {
      close();
      if (!latest) return;
      tab("review");
      if (decision && canReview() && review.unseen(decision.channel)) {
        selectChannel(decision.channel);
        review.showUnseen();
      }
    }),
  ];
  if (changes.length && changes.length === ops.length) {
    buttons.push(
      button(
        latest ? "Apply my changes to r" + latest.revision : "Try again",
        () => {
          close();
          session.commit(changes);
        },
        "primary",
      ),
    );
  }
  modal(
    latest ? "Another editor saved first" : "Could not save your edit",
    el(
      "p",
      "",
      latest
        ? "Revision " +
            latest.revision +
            " is loaded. " +
            (decision
              ? networks[decision.channel] +
                (decision.approved
                  ? " was not approved."
                  : " was not reopened.") +
                " Check the latest version first."
              : "Check the latest edit before applying your unsaved changes.")
        : error.message,
    ),
    ...(ops.length && !(latest && decision)
      ? [el("pre", "", JSON.stringify(ops, null, 2))]
      : []),
    actions(...buttons),
  );
}
$("undo").onclick = session.undo;
$("redo").onclick = session.redo;
$("shortcuts").onclick = () => {
  player.pause();
  shortcuts();
};
$("agent").onclick = async () => {
  player.pause();
  catalog.rail(false);
  await session.ready();
  if (!$("dialog").open) agentInfo(getEpisode(), channel);
};
$("plan").onclick = () => {
  player.pause();
  catalog.rail(false);
  planRecording();
};
$("delivery-preview").onclick = async () => {
  player.pause();
  catalog.rail(false);
  await session.ready();
  if (getEpisode() && !$("dialog").open && !tools.active)
    previewPosts({
      session,
      channel,
      player,
      access,
      selectChannel,
      tab,
      tools,
    });
};
for (const id of ["deliveries", "export"])
  $(id).onclick = async () => {
    player.pause();
    catalog.rail(false);
    await session.ready();
    if (!$("dialog").open)
      showExports(getEpisode(), channel, {
        showHistory: id === "deliveries",
        dirty: tools.dirty,
      });
  };

document.addEventListener("keydown", (event) => {
  if (
    event.defaultPrevented ||
    document.querySelector("dialog[open]") ||
    tools.active
  )
    return;
  if (event.key === "Escape") {
    if (options.getAttribute("aria-expanded") === "true") {
      toggleViewTools(false, true);
      return;
    }
    player.cancelDrag();
    catalog.rail(false);
    return;
  }
  if (
    !getEpisode() ||
    event.target.matches("input,textarea,select,[contenteditable]")
  )
    return;
  if (event.ctrlKey || event.metaKey) {
    if (event.key.toLowerCase() !== "z" || !owner) return;
    if (event.shiftKey) session.redo();
    else session.undo();
  } else if (event.key === " ") {
    if (event.target.matches("button:focus-visible")) return;
    player.toggle();
  } else if (
    event.key.toLowerCase() === "f" &&
    event.shiftKey &&
    !event.altKey
  ) {
    $("focus-mode").click();
  } else if (event.key.toLowerCase() === "t" && !event.altKey && canEdit()) {
    editVisibleText();
  } else if (event.key === "[") $("previous-title-key").click();
  else if (event.key === "]") $("next-title-key").click();
  else if (event.key === "Home") player.seek(player.start());
  else if (event.key === "End") player.seek(player.end() - 1);
  else if (event.key === "ArrowLeft" || event.key === "ArrowRight")
    player.seek(
      player.frame +
        (event.shiftKey ? 30 : 1) * (event.key === "ArrowLeft" ? -1 : 1),
    );
  else return;
  event.preventDefault();
});
window.addEventListener("beforeunload", (event) => {
  if (!session.saving && !fields.dirty) return;
  event.preventDefault();
  event.returnValue = true;
});

let connectionLost = false;
const canRefresh = () =>
  !tools.active &&
  !stylePad.busy &&
  !document.hidden &&
  !catalog.busy &&
  !player.dragging &&
  !fields.dirty &&
  !document.querySelector("dialog[open]") &&
  !document.activeElement?.matches("textarea,input,select") &&
  !$("strip").matches(":active");
async function refresh() {
  try {
    await session.check(canRefresh);
    if (canRefresh() && !session.saving)
      await Promise.all([proposals.refresh(), catalog.sync()]);
    if (connectionLost && canRefresh() && getEpisode()) {
      connectionLost = false;
      onSave(session.saving);
    }
  } catch (error) {
    if (!connectionLost) {
      connectionLost = true;
      report(error);
    }
    $("saved").dataset.state = "offline";
    $("saved").textContent = "Offline";
  }
}
setInterval(refresh, 1500);
window.addEventListener("focus", refresh);
if (!canEdit())
  for (const id of [
    "import",
    "script-tool",
    "file",
    "first-import",
    "first-demo",
    "demo",
    "instruction",
    "direct",
    "agent-examples",
  ])
    $(id).disabled = true;
await catalog.start();
if (getEpisode()) {
  const launch = new URLSearchParams(location.search);
  const target = launch.get("channel");
  if (Object.hasOwn(networks, target)) selectChannel(target);
  const key = "vc-direct-" + getEpisode().id;
  const handoff = sessionStorage.getItem(key);
  if (handoff && canEdit()) {
    sessionStorage.removeItem(key);
    try {
      const data = JSON.parse(handoff);
      $("instruction").value = String(data.instruction).slice(0, 800);
      if (data.revision === getEpisode().revision && data.channel === channel) {
        $("composer").requestSubmit();
      } else
        notify(
          "This project changed. Review your direction before submitting it.",
          true,
        );
    } catch {
      notify("Could not read the previous direction.", true);
    }
  } else if (launch.has("tool")) await tools.open(launch.get("tool"));
  if (launch.has("tool"))
    history.replaceState(null, "", workspaceURL(getEpisode().id, { channel }));
}
