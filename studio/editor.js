import { layer, draw, sample, putKey, animatedFields } from "./core.js";
import { layerCurve } from "./episodes/layer-curve.js";
import {
  $,
  esc,
  names,
  icons,
  bindTabs,
  openTab,
  refreshIcons,
  isLive,
  subject,
  clamp,
} from "./motion/ui.js";
import { splitLayer } from "./motion/timing.js";
import { editsBetween, resize, same } from "./motion/conflicts.js";
import { heldEdits } from "./motion/held.js";
import { editBezier } from "./motion/bezier.js";
import { loadSources } from "./motion/sources.js";
import { reviewRevisions } from "./motion/review.js";
import { layerTree } from "./motion/tree.js";
import { timeline } from "./motion/timeline.js";
import { transform } from "./motion/transform.js";
import { inspector } from "./motion/inspector.js";

const canvas = $("canvas"),
  ctx = canvas.getContext("2d"),
  dialog = $("#dialog");
let dialogOpener = null;
const params = new URLSearchParams(location.search);
const scene =
  params.get("scene") ?? (location.pathname === "/" ? "fitness" : "main");
const sceneQuery = scene === "fitness" ? "?scene=fitness" : "";
let timer,
  waiting,
  offline = false;
function connection(lost) {
  offline = lost;
  const unsaved = waiting?.count > 0;
  $("#status").classList.toggle("attention", lost);
  $("#status").textContent = lost
    ? "Offline"
    : (unsaved ? "Edit held · r" : "Saved · r") + p.revision;
}
function notify(msg, review = false) {
  $("#notice").textContent = msg;
  if (review) {
    const button = document.createElement("button");
    button.textContent = "Compare";
    button.onclick = compare;
    $("#notice").append(button);
  }
  $("#notice").hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => ($("#notice").hidden = true), 4200);
}
function modal(title, content) {
  stop();
  if (!dialog.open) dialogOpener = document.activeElement;
  dialog.innerHTML =
    '<h2 id="dialog-title">' +
    esc(title) +
    "</h2>" +
    content +
    '<button id="close">Close</button>';
  $("#close").onclick = () => dialog.close();
  if (!dialog.open) dialog.showModal();
  refreshIcons(dialog);
  (dialog.querySelector("button, a, input, select") ?? $("#close")).focus();
}
async function api(path, data) {
  const url = new URL(path, location.href);
  if (!path.startsWith("/api/")) url.searchParams.set("scene", scene);
  const response = await fetch(
    url,
    data === undefined
      ? {}
      : {
          method: "POST",
          headers: { "X-Studio": "1" },
          body: data instanceof File ? data : JSON.stringify(data),
        },
  );
  const result = await response.json();
  if (!response.ok)
    throw Error(result.error || "Unable to read the composition.");
  return result;
}
const [access, initial] = await Promise.all([
  api("/api/workspace"),
  api("/timeline"),
]);
const editable = access.role !== "reviewer";
for (const el of document.querySelectorAll(
  "#add,#import,#duration,#palette,#name,#effects,#shape-options,#insert,[data-add]",
))
  el.disabled = !editable;
$("#export").disabled = access.role !== "owner";
document.body.classList.toggle("readonly", !editable);
let p = initial;
const startFrame = params.has("frame")
  ? Number(params.get("frame"))
  : scene === "fitness"
    ? 55
    : 44;
let frame = clamp(
    Number.isInteger(startFrame) ? startFrame : 0,
    0,
    p.frames - 1,
  ),
  selected = (
    p.layers.find((l) => l.id === params.get("layer")) ??
    subject(p.layers, frame)
  )?.id,
  part = "",
  playing = false,
  busy = false,
  undo = [],
  redo = [],
  paintID = 0,
  raf;
const current = () => p.layers.find((l) => l.id === selected);
const read = () => ({
  p,
  l: current(),
  frame,
  selected,
  part,
  playing,
  busy,
  editable,
});
const tc = (f) =>
  [
    Math.floor(f / 108000),
    Math.floor(f / 1800) % 60,
    Math.floor(f / 30) % 60,
    f % 30,
  ]
    .map((v) => String(v).padStart(2, "0"))
    .join(":");
bindTabs();
openTab($("#animate-tab"));
const curve = layerCurve({
  go: (f) => {
    if (Number.isFinite(f)) jump(f);
  },
});
dialog.addEventListener("close", () => {
  dialog.onkeydown = null;
  if (!dialog.open) dialog.replaceChildren();
  const back =
    dialogOpener?.isConnected && dialogOpener !== document.body
      ? dialogOpener
      : $("#project-menu");
  dialogOpener = null;
  back?.focus();
});
$("#edit-bezier").onclick = () => {
  if (interacting() || !editable) return;
  stop();
  editBezier({ read, modal, commit });
};
const controls = inspector({ read, commit, stop, modal, notify });
const tree = layerTree({ read, focus, commit, add });
const tracks = timeline({ read, focus, seek, stop, redraw, paint, commit });
const stage = transform({
  read,
  focus,
  stop,
  paint,
  inspect: controls.draw,
  redraw,
  commit,
});
const interacting = () => busy || tracks.dragging || stage.dragging;

async function paint() {
  const my = ++paintID;
  curve.paint(frame);
  $("#tc").textContent = tc(frame);
  $("#frames").textContent = "Frame " + frame;
  tracks.paintTime();
  const active = p.layers.filter((l) => l.visible && isLive(l, frame));
  const light = active.find((l) => l.kind === "disc" && l.soft);
  $("#viewer").style.setProperty("--light", light?.color ?? p.background);
  try {
    const images = await loadSources(active, frame);
    if (my !== paintID) return;
    draw(ctx, p, frame, images);
    stage.show(images);
    canvas.dataset.frame = frame;
  } catch {
    if (my !== paintID) return;
    stop();
    notify("Could not display this frame. Check the source footage.");
  }
}
function stop() {
  if (!playing) return;
  playing = false;
  cancelAnimationFrame(raf);
  $("#play").dataset.icon = "play";
  $("#toggle-play").dataset.icon = "circle-play";
  if (tracks.overview && !currentAtFrame()) {
    selected = subject(p.layers, frame)?.id;
    part = "";
    redraw();
  } else {
    controls.draw();
    stage.show();
  }
  refreshIcons();
}
function currentAtFrame() {
  return current() && isLive(current(), frame);
}
function seek(f) {
  frame = clamp(Math.round(f), 0, p.frames - 1);
  paint();
  if (!playing) controls.draw();
}
function jump(f) {
  if (interacting()) return;
  stop();
  const target = clamp(Math.round(f), 0, p.frames - 1);
  if (tracks.overview && current() && !isLive(current(), target)) {
    const active = subject(p.layers, target);
    if (active && isLive(active, target)) return focus(active, "", target);
  }
  seek(target);
}
function play() {
  if (playing) return stop();
  if (interacting()) return;
  playing = true;
  stage.show();
  $("#play").dataset.icon = "pause";
  $("#toggle-play").dataset.icon = "circle-pause";
  refreshIcons();
  const base = performance.now(),
    start = frame;
  function step(now) {
    if (!playing) return;
    const next = (start + Math.floor((now - base) * 0.03)) % p.frames;
    if (frame !== next) seek(next);
    raf = requestAnimationFrame(step);
  }
  raf = requestAnimationFrame(step);
}
function focus(l, piece = "", target) {
  if (busy) return;
  stop();
  selected = l.id;
  part = piece;
  frame = target ?? (isLive(l, frame) ? frame : l.start);
  if (part) openTab($("#design-tab"));
  redraw();
  tree.reveal();
}
// Returns true once the studio holds the change. A save refused because someone
// else wrote first keeps the person's edits for review instead of dropping them.
async function commit(
  url = "/timeline",
  data = p,
  mode = "edit",
  operation = undefined,
) {
  if (busy || !editable) return false;
  const base = lastSaved;
  const scenery = url === "/timeline";
  // Saving an identical scene would only add an empty revision.
  if (scenery && mode === "edit" && same(data, base)) {
    redraw();
    return true;
  }
  const importing = url.startsWith("/import");
  let kept;
  if (mode === "edit" && scenery)
    kept = { base, edits: editsBetween(base, data, operation) };
  else if (importing && mode === "edit")
    kept = {
      base,
      file: data,
      edits: [
        {
          type: "import",
          key: "import",
          title: "Import video",
          name: data.name,
        },
      ],
    };
  busy = true;
  stop();
  $("#status").textContent = "Saving…";
  $("#status").classList.add("attention");
  let written = false;
  try {
    const previous = p.revision;
    p = await api(url, data);
    written = true;
    offline = false;
    if (mode === "undo") {
      redo.push(previous);
      undo.pop();
    } else if (mode === "redo") {
      undo.push(previous);
      redo.pop();
    } else {
      undo.push(previous);
      redo = [];
    }
    if (importing) {
      selected = p.layers[0]?.id;
      part = "";
      frame = 0;
      openTab($("#file-tab"));
    }
  } catch (e) {
    const latest = await api("/timeline").catch(() => null);
    offline = !latest;
    const lostReply = e instanceof TypeError || e instanceof SyntaxError;
    // The write may have reached disk even when its reply never reached the
    // tab. Only acknowledge the exact next revision with the entire edit intact.
    if (
      scenery &&
      lostReply &&
      latest?.revision === base.revision + 1 &&
      same(latest, { ...data, revision: latest.revision })
    ) {
      p = latest;
      undo.push(base.revision);
      redo = [];
      return true;
    }
    const moved = latest && latest.revision !== base.revision;
    if (moved) {
      undo = [];
      redo = [];
    }
    p = latest ?? structuredClone(base);
    // A network failure or another writer's lock is not the person's mistake.
    const interrupted =
      !latest || moved || lostReply || e.message.includes("EEXIST");
    if (kept && interrupted)
      waiting.hold({
        ...kept,
        reason:
          !latest || lostReply
            ? "Studio could not confirm the save."
            : moved
              ? "Another editor saved r" + p.revision + " first."
              : "Studio is busy saving another edit.",
      });
    else if (moved && (mode === "undo" || mode === "redo" || url === "/undo"))
      notify(
        "Another editor saved r" + p.revision + " first. Nothing was restored.",
        true,
      );
    else if (mode !== "recover") notify(e.message);
  } finally {
    lastSaved = structuredClone(p);
    busy = false;
    redraw();
    waiting.draw();
  }
  return written;
}
let lastSaved = structuredClone(p);
function adopt(next) {
  stop();
  p = next;
  lastSaved = structuredClone(p);
  undo = [];
  redo = [];
  redraw();
}
waiting = heldEdits({
  modal,
  notify,
  changed: () => connection(offline),
  async latest() {
    const next = await api("/timeline");
    offline = false;
    if (next.revision > p.revision && !busy) adopt(next);
    return structuredClone(p);
  },
  // Replaying goes through the same revision check as any other save.
  apply(entry, merged, latest) {
    return entry.file
      ? commit(
          "/import?rev=" +
            latest.revision +
            "&name=" +
            encodeURIComponent(entry.file.name),
          entry.file,
          "recover",
        )
      : commit("/timeline", merged, "recover");
  },
});
function history(back) {
  if (interacting() || !editable) return;
  const from = (back ? undo : redo).at(-1);
  if (from !== undefined)
    commit("/undo", { revision: p.revision, from }, back ? "undo" : "redo");
}
function compare() {
  if (interacting() || !p.revision) return;
  $("#notice").hidden = true;
  reviewRevisions({ read, modal, api, commit });
}
function redraw() {
  if (!current()) {
    selected = subject(p.layers, frame)?.id;
    part = "";
  }
  frame = clamp(frame, 0, p.frames - 1);
  document.title = p.name + " · Video Creation";
  $("#name").value = p.name;
  $("#name").title = p.name + " · r" + p.revision;
  connection(offline);
  $("#undo").disabled = !undo.length;
  $("#redo").disabled = !redo.length;
  $("#history").hidden = !p.revision;
  $("#history").disabled = !p.revision;
  $("#revision").textContent = "r" + p.revision;
  $("#duration").textContent = tc(p.frames);
  $("#duration").setAttribute(
    "aria-label",
    "Composition duration and background · " + tc(p.frames),
  );
  curve.set(current(), p.frames, frame);
  tree.draw();
  tracks.draw();
  controls.draw();
  refreshIcons();
  paint();
}
$("#guide-toggle").onclick = () => {
  $("#guides").hidden = !$("#guides").hidden;
  $("#guide-toggle").setAttribute("aria-pressed", String(!$("#guides").hidden));
};
for (const tab of [$("#design-tab"), $("#animate-tab")])
  tab.addEventListener("click", controls.draw);
$("#name").onchange = (e) => {
  if (!busy) {
    p.name = e.target.value;
    commit();
  }
};
$("#undo").onclick = () => history(true);
$("#redo").onclick = () => history(false);
$("#history").onclick = compare;
$("#toggle-play").onclick = $("#play").onclick = play;
$("#prev").onclick = () => jump(frame - 1);
$("#next").onclick = () => jump(frame + 1);
$("#first").onclick = () => jump(0);
$("#last").onclick = () => jump(p.frames - 1);
$("#fullscreen").onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await $("#viewer").requestFullscreen();
  } catch {
    notify("Fullscreen is unavailable in this window.");
  }
};
$("#key").onclick = () => {
  if (interacting() || !editable || !current()) return;
  stop();
  const l = current(),
    v = sample(l, frame);
  putKey(l, frame, Object.fromEntries(animatedFields(l).map((k) => [k, v[k]])));
  tracks.expand();
  commit();
};
$("#split").onclick = () => {
  if (interacting() || !editable || !current()) return;
  stop();
  const l = current();
  if (frame <= l.start || frame >= l.end)
    return notify("Place the playhead inside the selected layer.");
  const b = splitLayer(l, frame, crypto.randomUUID());
  p.layers.splice(p.layers.indexOf(l), 0, b);
  selected = b.id;
  part = "";
  tracks.expand();
  commit("/timeline", p, "edit", {
    type: "split",
    id: l.id,
    newId: b.id,
    at: frame,
  });
};
$("#remove").onclick = () => {
  if (!interacting() && editable && current()) {
    p.layers = p.layers.filter((l) => l.id !== selected);
    part = "";
    commit();
  }
};
function add(kind, media) {
  if (interacting() || !editable) return;
  if (kind === "video" && !media) return $("#file").click();
  stop();
  selected = crypto.randomUUID();
  part = "";
  const entry = media
    ? {
        ...structuredClone(media),
        id: selected,
        name: (media.name + " copy").slice(0, 80),
      }
    : layer(kind, selected, names[kind], {
        end: p.frames,
        ...(kind === "text" ? { text: "Title", size: 100, x: 430 } : {}),
        ...(kind === "shade" ? { color: "#000000", size: 360 } : {}),
        ...(kind === "rectangle" ? { width: 400 } : {}),
        ...(kind === "device" ? { scale: 0.65, y: 280 } : {}),
      });
  p.layers.unshift(entry);
  frame = isLive(entry, frame) ? frame : entry.start;
  openTab($("#file-tab"));
  openTab($("#design-tab"));
  tracks.expand();
  commit();
}
function picker(title, kinds) {
  modal(
    title,
    kinds
      .map(
        (k) =>
          '<button data-kind="' +
          k +
          '" data-icon="' +
          icons[k] +
          '">' +
          names[k] +
          "</button>",
      )
      .join(""),
  );
  for (const b of dialog.querySelectorAll("[data-kind]"))
    b.onclick = () => {
      dialog.close();
      add(b.dataset.kind);
    };
}
$("#add").onclick = $("#insert").onclick = () =>
  picker("Add layer", [
    "text",
    "rectangle",
    "disc",
    "wave",
    "grid",
    "device",
    "shade",
    "video",
  ]);
$("#shape-options").onclick = () =>
  picker("Shapes", ["rectangle", "disc", "grid", "wave"]);
$("#effects").onclick = () => picker("Effects", ["shade", "wave", "grid"]);
for (const button of document.querySelectorAll(
  "#tools [data-add],#rail [data-add]",
))
  button.onclick = () => add(button.dataset.add);
$("#file").onchange = (e) => {
  const file = e.target.files[0];
  if (!file) return;
  e.target.value = "";
  stop();
  notify("Importing visual track · trimmed to composition length");
  commit(
    "/import?rev=" + p.revision + "&name=" + encodeURIComponent(file.name),
    file,
  );
};
$("#duration").title = "Composition duration and background";
$("#duration").onclick = () => {
  modal(
    "Composition",
    '<p>Length in frames · 30 frames per second. Shortening trims layers at the end. Undo restores the previous edit.</p><input aria-label="Length" id="length" required type="number" min="1" max="900" value="' +
      p.frames +
      '"><p>Background</p><input type="color" id="bg" aria-label="Background" value="' +
      p.background +
      '"><button id="apply">Apply</button>',
  );
  $("#apply").onclick = () => {
    const n = $("#length").valueAsNumber;
    if (!Number.isInteger(n) || n < 1 || n > 900)
      return $("#length").reportValidity();
    if (n !== p.frames) resize(p, n);
    p.background = $("#bg").value;
    dialog.close();
    commit();
  };
};

$("#palette").onclick = () => $("#duration").click();
function projectMenu() {
  const target = scene === "fitness" ? "/motion" : "/motion?scene=fitness";
  modal(
    p.name,
    '<p id="count">' +
      p.layers.length +
      " layers · " +
      tc(p.frames) +
      " · 30 fps · r" +
      p.revision +
      "</p>" +
      '<div class="project-links"><a href="' +
      target +
      '" data-icon="' +
      (scene === "fitness" ? "orbit" : "smartphone") +
      '">' +
      (scene === "fitness" ? "Original composition" : "Fitness App") +
      "</a>" +
      '<a class="episode-link" href="/episodes" data-icon="panels-top-left">Episode studio</a><a href="/home" data-icon="house">Home · create for social</a></div>' +
      (p.revision
        ? '<button id="review-revisions" data-icon="history">Compare revisions</button>'
        : "") +
      '<button id="mcp" data-icon="plug">Connect to MCP</button>' +
      (editable
        ? '<button id="settings" data-icon="settings-2">Duration and background</button>'
        : "") +
      '<button id="shortcuts" data-icon="keyboard">Keyboard shortcuts</button>',
  );
  $("#mcp").onclick = () =>
    modal(
      "MCP · Local studio",
      "<p>Read the current revision with video-creation before making any change. Use the same scene on every call.</p><code>get_timeline(" +
        esc(JSON.stringify({ scene })) +
        ")</code>" +
        (scene === "fitness"
          ? '<p>Check that the result includes <code>"scene":"fitness"</code>. If missing, reconnect the MCP server before editing.</p>'
          : "") +
        "<p>Use preview_frame to check the start, middle and end of the interval before and after edit_timeline. Press R to compare saved revisions.</p>",
    );
  if ($("#settings")) $("#settings").onclick = () => $("#duration").click();
  if ($("#review-revisions")) $("#review-revisions").onclick = compare;
  $("#shortcuts").onclick = () => $("#help").click();
}
$("#switch-scene").onclick = $("#project-menu").onclick = projectMenu;
$("#help").onclick = () =>
  modal(
    "Keyboard shortcuts",
    '<div class="help-list">' +
      [
        ["Play or pause", "Space"],
        ["Previous or next frame", "←  →"],
        ["First or last frame", "Home  End"],
        ["Previous or next key", "[  ]"],
        ["Move key one frame", "⌥ ← / →"],
        ["Show curves", "G"],
        ["Compare saved revisions", "R"],
        ...(p.layers.some((l) => l.shot) ? [["Shots or layers", "L"]] : []),
        ["Select or pan", "V  H"],
        ["Fit canvas", "0"],
        ["Find a layer", "⌘ F"],
        ["Undo / Redo", "⌘ Z  /  ⇧ ⌘ Z"],
        ["Cancel drag", "Esc"],
      ]
        .map(
          ([label, key]) => "<span>" + label + "</span><kbd>" + key + "</kbd>",
        )
        .join("") +
      "</div><p>Drag a corner to scale, or drag the blue handle to rotate. Hold Shift to snap to 15°. Home keeps this composition saved.</p>",
  );
$("#share").onclick = async () => {
  stop();
  const url = new URL("/motion" + sceneQuery, location.origin);
  url.searchParams.set("frame", frame);
  if (selected) url.searchParams.set("layer", selected);
  try {
    await navigator.clipboard.writeText(url.href);
    notify("Frame link copied · opens the latest revision on this server");
  } catch {
    modal(
      "Copy frame link",
      '<p>Opens the latest revision on this server.</p><input readonly aria-label="Frame link" value="' +
        esc(url.href) +
        '">',
    );
    $("dialog input").select();
  }
};
$("#export").onclick = async () => {
  if (interacting()) return;
  stop();
  const button = $("#export");
  button.disabled = true;
  button.textContent = "Rendering…";
  try {
    const { url } = await api("/export", { revision: p.revision });
    const link = document.createElement("a");
    link.href = url;
    link.download = url.split("/").pop();
    link.click();
    notify("MP4 ready · 720p, 30 fps, no audio");
  } catch (e) {
    notify(e.message);
  } finally {
    button.disabled = false;
    button.textContent = "Export";
  }
};
async function leaveHome(event) {
  const link = event.target.closest("a[href]");
  if (!link || event.defaultPrevented || event.button) return;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const url = new URL(link.href, location.href);
  if (url.origin !== location.origin || url.pathname !== "/home") return;
  if (busy) {
    event.preventDefault();
    notify("Wait until this edit is saved.");
    return;
  }
  if (waiting.count) {
    event.preventDefault();
    notify("Apply or discard your held edit before leaving.");
    return;
  }
  if (editable && $("#name").value !== p.name) {
    event.preventDefault();
    p.name = $("#name").value;
    if (await commit()) location.href = url.href;
  }
}
document.addEventListener("click", leaveHome);
window.addEventListener("beforeunload", (event) => {
  if (busy || waiting.count) event.preventDefault();
});
window.onkeydown = (e) => {
  if (dialog.open) return;
  if (stage.dragging || tracks.dragging) {
    if (e.key === "Escape") {
      stage.cancel();
      tracks.cancel();
    }
    return;
  }
  if (/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) return;
  const key = e.key.toLowerCase();
  if (e.metaKey || e.ctrlKey) {
    if (key === "z") {
      e.preventDefault();
      history(!e.shiftKey);
    }
    if (key === "f") {
      e.preventDefault();
      $("#find-layer").click();
    }
    return;
  }
  if (e.altKey && ["arrowleft", "arrowright"].includes(key)) {
    e.preventDefault();
    tracks.nudge((key === "arrowleft" ? -1 : 1) * (e.shiftKey ? 10 : 1));
    return;
  }
  if (e.altKey || busy) return;
  if (e.code === "Space") {
    if (e.target.matches("button:focus-visible")) return;
    e.preventDefault();
    play();
    return;
  }
  const shortcuts = {
    "[": "previous-key",
    "]": "next-key",
    arrowleft: "prev",
    arrowright: "next",
    home: "first",
    end: "last",
    v: "select-tool",
    h: "pan-tool",
    0: "fit",
    g: "curve-mode",
    r: "history",
    l: "switch-tracks",
    "?": "help",
  };
  if (Object.hasOwn(shortcuts, key)) {
    e.preventDefault();
    $("#" + shortcuts[key]).click();
  }
};
function canSync() {
  return (
    !interacting() &&
    !dialog.open &&
    !document.activeElement.matches('select,input:not([type="range"])')
  );
}
let checking = false;
setInterval(async () => {
  if (!canSync() || checking) return;
  checking = true;
  try {
    const next = await api("/timeline");
    if (!canSync()) return;
    if (offline) connection(false);
    if (next.revision > p.revision) {
      adopt(next);
      notify("Updated from another editor · revision " + p.revision, true);
    }
  } catch {
    if (!busy) connection(true);
  } finally {
    checking = false;
  }
}, 1200);
await document.fonts.load("700 32px Studio");
redraw();
tree.reveal();
