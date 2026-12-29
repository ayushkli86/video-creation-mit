import { openDirector } from "./director-panel.js";
import { languages, lengths } from "./director.js";
import { films } from "./films.js";
import { templateShelf, previewFilm } from "./templates.js";
import {
  projectName,
  shortcutLabels,
  $,
  el,
  icon,
  logo,
  button,
  networks,
  api,
  notify,
  report,
  modal,
  close,
  actions,
} from "./ui.js";
import { studies } from "./studies.js";
import { showcase } from "./showcase.js";
import { workspaceURL, createFromScript, prepareAgent } from "./start.js";
import { montageSession, openPhotoMontage, isPhoto } from "./photo-montage.js";

const showFeature = showcase((scene) => resolve(scene, go));

const projectList = $("contents"),
  area = $("request"),
  compact = matchMedia("(max-width:980px)");
shortcutLabels();
let access,
  projects = [],
  clips = [],
  attached = null,
  busy = false;
let channel = "instagram",
  engine = "Local studio",
  music = true,
  preferred = "signal",
  page = "home";
let layout = "grid",
  search = "",
  importAction,
  storyDraft;
const local = () => access?.mode === "local";
const canCreate = () => access && access.role !== "reviewer";
const hint = (text) => el("p", "fine", text);
const glyph = (name) => icon(el("i"), name);
const duration = (frames) => {
  const seconds = Math.ceil(frames / 30);
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
};
const shortNetworks = {
  instagram: "Reels",
  tiktok: "TikTok",
  youtube: "Shorts",
  x: "X",
};
const phone = matchMedia("(max-width:700px)");
const editLike =
  /^(?:animate|move|hide|center|try opening|title:|[rt][óí]|anima |sube |baja |prueba el inicio|oculta )/i;
function reviewState(item) {
  const n = item.approved?.length ?? 0;
  if (n === 4) return "Approved · 4/4";
  if (n) return n + "/4 approved";
  return "Draft · 0/4 approved";
}
const updated = (stamp) => {
  const minutes = Math.floor((Date.now() - stamp) / 60000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return minutes + "m ago";
  if (minutes < 1440) return Math.floor(minutes / 60) + "h ago";
  return new Date(stamp).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
};
const samples = () =>
  clips.map((clip) => ({ clip, name: studies[clip].name, frames: 240 }));
const imageURL = (item) =>
  "/api/episodes/" +
  (item.clip ? "studies/" + item.clip + ".jpg" : item.id + "/poster.jpg");
function cover(item, cls = "") {
  const img = el("img", cls);
  img.alt = "";
  img.draggable = false;
  img.loading = "lazy";
  img.src = imageURL(item);
  img.onerror = () => {
    img.hidden = true;
    img.parentElement?.classList.add("unavailable");
  };
  return img;
}
function meta(item, includeReview = true) {
  if (item.clip) return studies[item.clip].category;
  return [
    "Revision " + item.revision,
    includeReview && reviewState(item),
    updated(item.modified),
  ]
    .filter(Boolean)
    .join(" · ");
}
function info(name, label) {
  return el(
    "span",
    "tile-info",
    projectName(name),
    el("span", "tile-meta", label),
  );
}

function go(ep, opts = {}) {
  location.assign(workspaceURL(ep.id, { channel, ...opts }));
}
function progress(title, detail) {
  const bar = el("progress");
  modal(
    title,
    hint(detail),
    bar,
    hint(
      "Keep this tab open. You can close the dialog and carry on in your library.",
    ),
  );
  return () => bar.isConnected && $("dialog").open;
}
async function resolve(item, finish) {
  if (busy) return;
  if (item.id) return finish(item);
  if (!canCreate()) return notify("An owner or editor can add footage.", true);
  busy = true;
  const waiting = progress(
    item.clip ? "Opening " + item.name : "Importing recording",
    item.clip
      ? "Preparing your editable copy."
      : (local()
          ? "Processing on this computer."
          : "Uploading to your private workspace.") +
          " Your original stays intact.",
  );
  try {
    const ep = item.clip
      ? await api("/sample?clip=" + item.clip, {})
      : await api("/import?name=" + encodeURIComponent(item.name), item.file);
    if (item.clip) localStorage.setItem("vc-sample-" + item.clip, ep.id);
    if (waiting()) {
      close();
      attach(ep, false);
      await finish(ep);
    } else notify(ep.name + " is ready in Projects.");
    await refresh();
  } catch (error) {
    if (waiting()) close();
    report(error);
  } finally {
    busy = false;
  }
}

const clipMime = "application/x-video-creation-clip";
let draggingClip;
function dragFrom(node, item) {
  if (!canCreate() || (page !== "home" && node.classList.contains("tile")))
    return;
  node.draggable = true;
  node.ondragstart = (event) => {
    draggingClip = item;
    event.dataTransfer.effectAllowed = "copy";
    event.dataTransfer.setData(clipMime, item.id || item.clip);
    node.classList.add("dragging");
  };
  node.ondragend = () => {
    node.classList.remove("dragging");
    draggingClip = null;
    $("drop-zone").hidden = true;
  };
}

function tile(item, run) {
  const node = button("", () => run(item), "tile");
  dragFrom(node, item);
  const progress = el("span", "tile-progress");
  const art = el("span", "art", cover(item), progress);
  art.append(
    el("span", "length", duration(item.frames)),
    icon(el("span", "open-scene"), "arrow-up-right"),
  );
  if (!item.clip) {
    const state = el("span", "tile-state", reviewState(item));
    if (item.approved?.length) icon(state, "circle-check");
    art.append(state);
  }
  node.append(
    art,
    el(
      "span",
      "tile-line",
      info(item.name, meta(item, false)),
      glyph("arrow-up-right"),
    ),
  );
  hoverPreview(node, art, item, progress);
  return node;
}

function hoverPreview(node, art, item, progress) {
  let player, timer;
  const stop = () => {
    clearTimeout(timer);
    art.classList.remove("playing");
    if (!player) return;
    player.ontimeupdate = null;
    progress.style.transform = "scaleX(0)";
    player.pause();
    player.removeAttribute("src");
    player.load();
    player.remove();
    player = null;
  };
  const play = () => {
    if (
      navigator.connection?.saveData ||
      matchMedia("(prefers-reduced-motion: reduce)").matches ||
      !matchMedia("(hover: hover)").matches
    )
      return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!node.isConnected || player) return;
      const video = el("video");
      player = video;
      video.muted = true;
      video.loop = true;
      video.playsInline = true;
      video.setAttribute("aria-hidden", "true");
      video.tabIndex = -1;
      video.draggable = false;
      if (films[item.clip])
        video.style.objectPosition = films[item.clip].focusX * 100 + "% 50%";
      video.src =
        "/api/episodes/" +
        (item.clip ? "studies/" + item.clip + ".mp4" : item.id + "/source.mp4");
      video.ontimeupdate = () => {
        if (video.duration)
          progress.style.transform =
            "scaleX(" + video.currentTime / video.duration + ")";
      };
      art.append(video);
      video
        .play()
        .then(() => {
          if (player === video) art.classList.add("playing");
        })
        .catch(() => {
          if (player === video) stop();
        });
    }, 230);
  };
  node.onpointerenter = play;
  node.onpointerleave = node.onblur = stop;
  node.addEventListener("click", stop);
  node.addEventListener("dragstart", stop);
}

function row(title, subtitle, start, fn, checked) {
  const b = button("", fn, "pick");
  b.append(start, info(title, subtitle));
  if (checked !== undefined) {
    b.setAttribute("aria-pressed", String(checked));
    if (checked) b.append(glyph("check"));
  } else b.append(glyph("chevron-right"));
  return b;
}

function shelf(title, list, label, more) {
  const head = el("div", "section-label", el("h2", "", title));
  if (label) head.append(button(label, more, "all", "chevron-right"));
  const grid = el(
    "div",
    "tiles",
    ...list.map((item) => tile(item, (x) => resolve(x, go))),
  );
  if (list.length === 4) grid.classList.add("all-scenes");
  return el("section", "", head, grid);
}

const availableFilms = () =>
  Object.keys(films).filter((id) => clips.includes(id));
function filmGallery(id, format = channel) {
  const ids = availableFilms();
  if (!ids.length || !canCreate()) return;
  if (compact.matches) rail(false);
  previewFilm({
    id: id ?? ids[0],
    ids,
    channel: format,
    open: go,
    refresh,
    customize: customFilm,
  });
}
$("templates").onclick = () => filmGallery();
const customCuts = new Map();
function customFilm({ id, variant, channel, name, presentation, cues }) {
  const key = id + variant;
  const request = JSON.stringify({ name, presentation, cues });
  const prior = customCuts.get(key);
  const draft =
    prior?.request === request
      ? prior.draft
      : {
          name,
          customName: true,
          channel,
          presentation,
          styleChosen: true,
          soundtrack: id,
          sound: true,
          text: cues.map((c) => c.text.trim()).join("\n"),
          shots: cues.map(({ start, end, text }, take) => ({
            text: text.trim(),
            visual: id,
            take,
            duration: end - start,
            fixed: true,
          })),
        };
  createFromScript({
    text: draft.text,
    clips,
    channel: draft.channel,
    mode: access.mode,
    sound: draft.sound,
    defaultClip: id,
    draft,
    refreshLibrary: refresh,
    onBack: () => filmGallery(id, channel),
    remember: (next) => customCuts.set(key, { request, draft: next }),
    open: (ep, params) => {
      customCuts.delete(key);
      go(ep, params);
    },
  });
}

function showHome({ retainScroll = false } = {}) {
  page = "home";
  $("create").hidden = !canCreate();
  const studiesOnly = samples().filter((s) => !films[s.clip]);
  showFeature(canCreate() ? studiesOnly : []);
  if (!retainScroll) $("canvas").scrollTop = 0;
  projectList.dataset.page = page;
  const children = [];
  if (projects.length && projects.length < 3 && canCreate() && clips.length) {
    const recent = el(
      "section",
      "resume",
      el(
        "div",
        "section-label",
        el("h2", "", "Continue editing"),
        button("All projects", showProjects, "all", "chevron-right"),
      ),
    );
    const rows = el("div", "resume-list");
    for (const item of projects) {
      const b = button("", () => go(item), "resume-item");
      const copy = info(item.name, meta(item) + " · " + duration(item.frames));
      b.append(cover(item), copy, glyph("arrow-up-right"));
      dragFrom(b, item);
      rows.append(b);
    }
    recent.append(rows);
    children.push(recent);
  } else if (projects.length) {
    children.push(
      shelf("Recent projects", projects.slice(0, 3), "View all", showProjects),
    );
  }
  const ids = availableFilms();
  if (ids.length && canCreate())
    children.push(templateShelf(ids, filmGallery, dragFrom, hoverPreview));
  if (studiesOnly.length && canCreate()) {
    const showAll = matchMedia("(max-width:700px)").matches;
    const action = projects.length ? "Browse all" : "All scenes";
    children.push(
      shelf(
        "Start with a scene",
        studiesOnly.slice(0, showAll ? 4 : 3),
        action,
        () =>
          choose("Motion studies", (s) => resolve(s, go), {
            studiesOnly: true,
          }),
      ),
    );
  }
  if (!children.length)
    children.push(
      el(
        "div",
        "empty-copy",
        canCreate()
          ? "Import a recording, write a script, or open a public scene. Layer compositions stay in the layer editor."
          : "An editor can add a recording for review.",
        ...(canCreate()
          ? [
              actions(
                button(
                  "Import video",
                  () => $("import-video").click(),
                  "primary",
                  "upload",
                ),
                button("Write a script", script, "surface", "text-align-start"),
              ),
            ]
          : []),
      ),
    );
  projectList.replaceChildren(...children);
  selectNav();
}

function searchBox(fn) {
  const input = el("input");
  input.type = "search";
  input.placeholder = "Search projects";
  input.setAttribute("aria-label", "Search projects");
  input.oninput = () => fn(input.value);
  const box = el("label", "search-box", input);
  icon(box, "search");
  return { box, input };
}

function showProjects() {
  page = "projects";
  $("create").hidden = true;
  showFeature([]);
  $("canvas").scrollTop = 0;
  projectList.dataset.page = page;
  const head = el("div", "section-label", el("h1", "", "Projects"));
  const content = el("div");
  function paint() {
    const matches = projects.filter((item) =>
      item.name.toLowerCase().includes(search.toLowerCase()),
    );
    list.setAttribute("aria-pressed", String(layout === "list"));
    grid.setAttribute("aria-pressed", String(layout === "grid"));
    if (!matches.length) {
      content.className = "empty-copy";
      if (projects.length) {
        const clear = () => {
          input.value = search = "";
          paint();
          input.focus();
        };
        content.replaceChildren(
          "No projects found for this search.",
          button("Clear search", clear, "surface", "x"),
        );
      } else if (canCreate()) {
        content.replaceChildren(
          el("strong", "", "No projects yet"),
          hint(
            "Import a recording or write a script to start a social cut. Open the layer editor for Fitness App and other compositions.",
          ),
          actions(
            button(
              "Import video",
              () => pickFile((item) => resolve(item, go)),
              "primary",
              "upload",
            ),
            button("Write a script", script, "surface", "text-align-start"),
            button("New video", newVideo, "surface", "plus"),
          ),
        );
      } else {
        content.replaceChildren("An editor can add a recording for review.");
      }
      return;
    }
    content.className = layout === "grid" ? "tiles" : "listing";
    content.replaceChildren(
      ...matches.map((item) =>
        layout === "grid"
          ? tile(item, go)
          : row(
              item.name,
              meta(item) + " · " + duration(item.frames),
              cover(item, "row-cover"),
              () => go(item),
            ),
      ),
    );
  }
  const { box, input } = searchBox((v) => {
    search = v;
    paint();
  });
  input.value = search;
  const view = (name, g) => {
    const b = button(
      "",
      () => {
        layout = name;
        paint();
      },
      "icon",
      g,
    );
    b.setAttribute("aria-label", name + " view");
    return b;
  };
  const grid = view("grid", "layout-grid"),
    list = view("list", "list");
  if (projects.length) head.append(el("div", "sort-row", box, grid, list));
  projectList.replaceChildren(el("section", "project-page", head, content));
  if (!projects.length && canCreate()) {
    const studies = samples().filter((s) => !films[s.clip]);
    if (studies.length)
      projectList.append(shelf("Start with a scene", studies.slice(0, 3)));
  }
  paint();
  selectNav();
  if (compact.matches) rail(false);
}

function navigation() {
  const tabs = projects.slice(0, 3).map((item) => {
    const a = el("a", "tab", cover(item), projectName(item.name));
    a.href = workspaceURL(item.id);
    a.title = item.name;
    return a;
  });
  $("open-tabs").replaceChildren(...tabs);
  $("count").textContent = projects.length || "";
  const recent = projects.slice(0, 4).map((item) => {
    const link = el("a", "recent", cover(item), projectName(item.name));
    link.href = workspaceURL(item.id);
    link.title = item.name;
    return link;
  });
  $("recent-label").hidden = !projects.length;
  $("recents").hidden = !projects.length;
  $("recents").replaceChildren(...recent);
  const sourceNames = new Set(projects.map((p) => p.name));
  const sources = [
    ...projects,
    ...samples().filter((item) => !sourceNames.has(item.name)),
  ].slice(0, 3);
  $("media-bin").replaceChildren(
    ...sources.map((item) => {
      const add = button("", () => attach(item), "media");
      add.title = "Attach " + item.name;
      add.setAttribute("aria-label", add.title);
      add.append(cover(item));
      dragFrom(add, item);
      return add;
    }),
  );
  $("rail-library").hidden = !canCreate() || !sources.length;
}

function selectNav() {
  const root = document.querySelector(".menu a");
  const list = $("projects");
  const isHome = page === "home";
  const tab = $("library-tab");
  tab.textContent = isHome ? "Home" : "Projects";
  icon(tab, isHome ? "house" : "folder-closed");
  tab.onclick = (event) => {
    event.preventDefault();
    if (isHome) showHome();
    else showProjects();
  };
  document.title = tab.textContent + " · Video Creation";
  for (const [key, node] of [
    ["home", root],
    ["projects", list],
    ["projects", document.querySelector('[data-shortcut="projects"]')],
  ]) {
    if (key === page) node.setAttribute("aria-current", "page");
    else node.removeAttribute("aria-current");
  }
}
function rail(show) {
  if (compact.matches) {
    $("desktop").classList.toggle("expanded", show);
    $("scrim").hidden = !show;
    $("window").inert = show;
    if (show) $("fold").focus();
  } else {
    document.body.classList.toggle("folded", !show);
  }
}
$("fold").onclick = $("scrim").onclick = () => rail(false);
$("expand").onclick = () => rail(true);
compact.addEventListener("change", () => {
  document.body.classList.remove("folded");
  $("desktop").classList.remove("expanded");
  $("window").inert = false;
  $("scrim").hidden = true;
});
for (const link of document.querySelectorAll(
  '#desktop a[href="/home"]:not(#library-tab)',
)) {
  link.onclick = (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
      return;
    event.preventDefault();
    showHome();
    if (compact.matches) rail(false);
  };
}
$("projects").onclick = showProjects;
for (const shortcut of $("desk-tools").querySelectorAll("[data-shortcut]")) {
  shortcut.onclick = () => $(shortcut.dataset.shortcut).click();
}
function choose(
  title,
  action,
  { importable = false, studiesOnly = false, several = false } = {},
) {
  if (compact.matches) rail(false);
  const items = studiesOnly
    ? samples().filter((s) => !films[s.clip])
    : [...projects, ...(canCreate() ? samples() : [])];
  const list = el("div", "listing");
  const pick = (item) => {
    close();
    action(item);
  };
  function draw(value) {
    const matches = items.filter((t) =>
      t.name.toLowerCase().includes(value.toLowerCase()),
    );
    list.replaceChildren(
      ...matches.map((item) =>
        row(
          item.name,
          item.clip ? "Sample · " + meta(item) : meta(item),
          cover(item, "row-cover"),
          () => pick(item),
        ),
      ),
    );
    if (!matches.length)
      list.append(
        hint(
          items.length ? "No projects match your search." : "No projects yet.",
        ),
      );
  }
  const { box, input } = searchBox(draw);
  input.onkeydown = (e) => {
    if (e.key === "Enter") list.querySelector("button")?.click();
  };
  draw("");
  modal(
    title,
    ...(!studiesOnly ? [box] : []),
    ...(importable && canCreate()
      ? [
          button(
            "Upload MP4 or MOV",
            () => {
              close();
              pickFile(action);
            },
            "surface",
            "upload",
          ),
        ]
      : []),
    ...(several && canCreate()
      ? [
          button(
            "Several photos and clips",
            () => {
              close();
              montage();
            },
            "surface",
            "images",
          ),
        ]
      : []),
    list,
  );
  if (!studiesOnly) input.focus();
}
$("find").onclick = $("search-projects").onclick = () =>
  choose("Find a project", (item) => resolve(item, go));
$("attach").onclick = () =>
  choose("Attach a clip", attach, { importable: true, several: true });

function newVideo() {
  if (!canCreate()) return showProjects();
  if (compact.matches) rail(false);
  if (page !== "home") showHome();
  const reset = () => {
    area.value = "";
    area.style.height = "";
    storyDraft = undefined;
    attach(null);
    $("canvas").scrollTop = 0;
    area.focus();
  };
  if (!area.value.trim() && !attached) return reset();
  modal(
    "Start a new video?",
    hint(
      "This will clear the current instruction and attachment. Saved projects will stay in your library.",
    ),
    actions(
      button("Keep writing", close, "surface"),
      button(
        "Start over",
        () => {
          close();
          reset();
        },
        "primary",
      ),
    ),
  );
}
$("new").onclick = $("add-tab").onclick = newVideo;
const ownMontage = montageSession();
function montage(files) {
  if (!canCreate()) return;
  if (compact.matches) rail(false);
  openPhotoMontage(ownMontage, {
    files,
    channel,
    mode: access.mode,
    go,
    refresh,
  });
}
$("own-montage").onclick = () => montage();
function pickFile(action = attach) {
  importAction = action;
  $("file").value = "";
  $("file").click();
}
function loadFile(file, action) {
  if (!file) return;
  if (!/\.(mp4|mov)$/i.test(file.name) || !file.size || file.size > 1024 ** 3)
    return notify("Choose one non-empty MP4 or MOV up to 1 GiB.", true);
  action({ file, name: file.name });
}
$("file").onchange = () => loadFile($("file").files[0], importAction);
$("import-video").onclick =
  $("quick-import").onclick =
  $("path-import").onclick =
    () => pickFile((item) => resolve(item, go));
$("path-write").onclick = () => $("from-script").click();
$("create-social").onclick = () => {
  if (page !== "home") showHome();
  $("canvas").scrollTop = 0;
  area.focus();
};
function attach(item, focus = true) {
  attached = item;
  if (compact.matches) rail(false);
  if (page !== "home") showHome();
  $("attachment").hidden = !item;
  promptHint();
  if (item) {
    const clear = button("", () => attach(null), "icon", "x");
    clear.setAttribute("aria-label", "Remove attachment");
    $("attachment").replaceChildren(
      item.file ? glyph("film") : cover(item),
      el("span", "picked-name", item.name),
      clear,
    );
  } else $("attachment").replaceChildren();
  if (focus) {
    $("canvas").scrollTop = 0;
    area.focus();
  }
}
function settings() {
  if (compact.matches) rail(false);
  const body = el("div", "listing");
  body.append(
    row(
      "Video options",
      "Default scene and soundtrack",
      glyph("sliders-horizontal"),
      options,
    ),
  );
  if (access.role === "owner")
    body.append(
      row(
        "Open a project archive",
        "Keep your current projects and add a separate copy",
        glyph("archive"),
        () => {
          close();
          $("bundle").value = "";
          $("bundle").click();
        },
      ),
    );
  for (const [name, label, g] of [
    ["ai", "Agents & API", "plug"],
    ["settings", "Studio preferences", "settings-2"],
  ]) {
    body.append(
      row(
        label,
        projects.length ? "Open in a project" : "Start with an editable scene",
        glyph(g),
        () => openTool(name, label),
      ),
    );
  }
  modal(
    local() ? "Local workspace" : "Private workspace",
    hint(
      (local()
        ? "Files stay on this computer."
        : "Imports go to this workspace server.") +
        " Agent briefs are shared manually. Calendar entries are private rehearsals and drafts.",
    ),
    body,
    hint("Signed in as " + access.role + "."),
  );
}
$("status").onclick =
  $("identity").onclick =
  $("preferences").onclick =
    settings;

$("bundle").onchange = async () => {
  const file = $("bundle").files[0];
  if (!file || busy) return;
  if (!file.size || file.size > 3200 * 1024 ** 2)
    return notify("Choose a project ZIP up to 3,200 MiB.", true);
  const waiting = progress(
    "Opening an editable copy",
    "Checking the archive, media and revision history.",
  );
  busy = true;
  try {
    const res = await fetch("/api/project", {
      method: "POST",
      headers: { "x-studio": "1" },
      body: file,
    });
    const result = await res.json();
    if (!res.ok) throw Error(result.error || "Unable to open the project.");
    if (waiting()) go(result);
    else await refresh();
  } catch (error) {
    if (waiting()) close();
    report(error);
  } finally {
    busy = false;
  }
};

function options() {
  const cards = el("div", "preview-grid");
  const sound = el("input");
  sound.type = "checkbox";
  sound.checked = music;
  const pick = (clip) => {
    preferred = clip;
    for (const n of cards.children)
      n.setAttribute("aria-pressed", String(n.dataset.clip === clip));
  };
  for (const item of samples()) {
    const b = button("", () => pick(item.clip));
    b.dataset.clip = item.clip;
    b.append(cover(item), el("span", "", item.name));
    cards.append(b);
  }
  pick(preferred);
  sound.onchange = () => (music = sound.checked);
  modal(
    "Video options",
    hint(
      "Choose a starting scene for text-only drafts. You can change the footage and timing before creating a video.",
    ),
    cards,
    el("label", "toggle", sound, "Include the scene’s soundtrack"),
    actions(button("Done", close, "primary")),
  );
}
$("examples").onclick = options;
function openTool(tool, title) {
  const next = (item) => resolve(item, (ep) => go(ep, { tool }));
  if (attached && !["ai", "settings", "calendar", "results"].includes(tool))
    return next(attached);
  if (projects.length === 1) return next(projects[0]);
  choose(title + " · choose a project", next, {
    importable: tool === "speech",
  });
}
for (const node of document.querySelectorAll("[data-tool]"))
  node.onclick = () => openTool(node.dataset.tool, node.textContent);
for (const key of ["calendar", "results"])
  document.querySelector('[data-nav="' + key + '"]').onclick = () =>
    openTool(key, key === "calendar" ? "Calendar" : "Results");
$("rough-cut").onclick = () => openTool("speech", "Openings & pauses");
$("animate").onclick = () => {
  const edit = (item) =>
    resolve(item, (ep) => openEditor(ep, "Animate the title"));
  if (attached) return edit(attached);
  choose("Choose a video to animate", edit, { importable: true });
};
function goCopy() {
  if (engine !== "Local studio") return "Prepare brief";
  const text = area.value.trim();
  if (attached) return "Open editor";
  if (!text) return "Choose clip";
  if (editLike.test(text)) return "Choose video";
  return "View script";
}
function promptHint() {
  const localEdit = engine === "Local studio";
  area.placeholder = localEdit
    ? attached
      ? "Describe an edit or press Enter to open…"
      : "Describe your video, paste a script or drop a clip…"
    : "Describe the " +
      (attached ? "edit" : "video") +
      " for " +
      engine +
      ". Review the brief before sharing it…";
  const label = goCopy();
  $("go-label").textContent = label;
  $("go").title =
    engine === "Local studio" ? label : "Prepare brief for " + engine;
  $("go").setAttribute("aria-label", $("go").title);
}

// Keep the film, prompt and active destination visible while choosing.
function picker(anchor, title, list, description) {
  const dialog = $("dialog");
  dialog.classList.add("picker");
  function position() {
    const b = anchor.getBoundingClientRect(),
      width = dialog.offsetWidth,
      height = dialog.offsetHeight;
    const top =
      b.bottom + height + 20 <= innerHeight ? b.bottom + 8 : b.top - height - 8;
    dialog.style.left =
      Math.max(10, Math.min(innerWidth - width - 10, b.left - 3)) + "px";
    dialog.style.top =
      Math.max(10, Math.min(innerHeight - height - 10, top)) + "px";
    dialog.style.transformOrigin = top > b.top ? "top left" : "bottom left";
  }
  function outside(e) {
    if (e.target !== dialog) return;
    const r = dialog.getBoundingClientRect();
    if (
      e.clientX < r.left ||
      e.clientX > r.right ||
      e.clientY < r.top ||
      e.clientY > r.bottom
    )
      close();
  }
  function keys(e) {
    const choices = Array.from(list.querySelectorAll("button"));
    const n = choices.indexOf(document.activeElement);
    const target = {
      ArrowDown: (n + 1) % choices.length,
      ArrowUp: (n + choices.length - 1) % choices.length,
      Home: 0,
      End: choices.length - 1,
    };
    if (Object.hasOwn(target, e.key)) {
      choices[target[e.key]].focus();
      e.preventDefault();
    }
  }
  anchor.setAttribute("aria-expanded", "true");
  modal(title, list, hint(description));
  position();
  list.querySelector("[aria-pressed=true]")?.focus({ preventScroll: true });
  const controller = new AbortController();
  const options = { signal: controller.signal };
  dialog.addEventListener("keydown", keys, options);
  dialog.addEventListener("click", outside, options);
  window.addEventListener("resize", position, options);
  dialog.addEventListener(
    "close",
    () => {
      controller.abort();
      anchor.setAttribute("aria-expanded", "false");
      dialog.classList.remove("picker");
      for (const prop of ["left", "top", "transform-origin"])
        dialog.style.removeProperty(prop);
    },
    { once: true },
  );
}
function network(key) {
  channel = key;
  logo($("network-icon"), key);
  $("network-name").textContent = networks[key];
  $("network-short").textContent = shortNetworks[key];
  $("format").setAttribute("aria-label", "Format for " + networks[key]);
}
network(channel);
phone.addEventListener("change", () => network(channel));
$("format").onclick = () => {
  const list = el("div", "listing");
  for (const [key, name] of Object.entries(networks)) {
    list.append(
      row(
        name,
        key === "x" ? "Landscape · 1920 × 1080" : "Portrait · 1080 × 1920",
        logo(el("i"), key),
        () => {
          network(key);
          close();
        },
        key === channel,
      ),
    );
  }
  picker(
    $("format"),
    "First destination",
    list,
    "All four versions stay editable. Choose which one opens first.",
  );
};
const directorSession = {};
function direct() {
  if (!canCreate()) return;
  if (compact.matches) rail(false);
  openDirector({
    session: directorSession,
    access,
    channel,
    clips,
    brief: area.value,
    go,
    refresh,
  });
}
$("director").onclick = direct;

$("engine").onclick = () => {
  const list = el("div", "listing");
  for (const [name, subtitle, g] of [
    [
      "Local studio",
      "Edit a clip or turn lines of text into scenes",
      "audio-lines",
    ],
    ["AI Director", "Choose a skill, script model and footage", "clapperboard"],
    ["Claude Code", "Write an editable MCP brief for Claude", "asterisk"],
    ["Codex", "Write an editable MCP brief for Codex", "terminal"],
  ])
    list.append(
      row(
        name,
        subtitle,
        glyph(g),
        () => {
          if (name === "AI Director") {
            $("dialog").addEventListener("close", direct, { once: true });
            close();
            return;
          }
          engine = name;
          $("engine-name").textContent = name;
          icon(document.querySelector(".studio-icon"), g);
          promptHint();
          close();
        },
        name === engine,
      ),
    );
  picker(
    $("engine"),
    "Work with",
    list,
    "Claude Code and Codex run in your client. You decide when to share a brief.",
  );
};

function script() {
  createFromScript({
    text: area.value,
    clips,
    channel,
    open: go,
    mode: access.mode,
    sound: music,
    defaultClip: preferred,
    draft: storyDraft,
    refreshLibrary: refresh,
    remember: (next) => {
      storyDraft = next;
      if (next.text !== area.value) {
        area.value = next.text;
        area.oninput();
      }
      if (next.channel !== channel) network(next.channel);
      preferred = next.visual;
      music = next.sound;
    },
  });
}
$("from-script").onclick = script;
function openEditor(ep, instruction) {
  if (instruction) {
    if (instruction.length > 800)
      return notify("Keep an editing direction under 801 characters.", true);
    sessionStorage.setItem(
      "vc-direct-" + ep.id,
      JSON.stringify({ revision: ep.revision, channel, instruction }),
    );
  }
  go(ep);
}
$("brief").onsubmit = async (e) => {
  e.preventDefault();
  if (busy || !canCreate()) return;
  const text = area.value.trim();
  if (engine !== "Local studio") {
    const agent = (ep) =>
      prepareAgent({
        engine,
        channel,
        ep,
        instruction: text,
        brief: go,
        defaultClip: preferred,
      });
    if (attached) await resolve(attached, agent);
    else agent();
    return;
  }
  if (attached) {
    if (text.length > 800)
      return notify(
        "Keep an editing direction to 800 characters or less.",
        true,
      );
    return resolve(attached, (ep) => openEditor(ep, text));
  }
  if (!text)
    return choose("Choose a starting clip", (item) => resolve(item, go), {
      importable: true,
    });
  if (editLike.test(text))
    return choose(
      "Choose a video to edit",
      (item) => resolve(item, (ep) => openEditor(ep, text)),
      { importable: true },
    );
  script();
};

area.oninput = () => {
  area.style.height = "auto";
  area.style.height = area.scrollHeight + "px";
  promptHint();
};
area.onkeydown = (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    $("brief").requestSubmit();
  }
};
$("dismiss").onclick = close;
document.addEventListener("keydown", (e) => {
  if ($("dialog").open || e.defaultPrevented) return;
  if (e.key === "Escape" && compact.matches) rail(false);
  if (!(e.ctrlKey || e.metaKey)) return;
  if (e.key.toLowerCase() === "k") {
    e.preventDefault();
    $("find").click();
  }
  if (e.key.toLowerCase() === "n") {
    e.preventDefault();
    newVideo();
  }
});
let dragTimer;
window.ondragover = (e) => {
  const internal = draggingClip && e.dataTransfer.types.includes(clipMime);
  if (!internal && !e.dataTransfer.types.includes("Files")) return;
  e.preventDefault();
  if (!canCreate() || $("dialog").open) return;
  if (internal && page !== "home") return;
  if (internal && e.target.closest?.("#brief") == null) {
    $("drop-zone").hidden = true;
    return;
  }
  if (page !== "home") showHome();
  $("drop-zone").querySelector("span").textContent = internal
    ? "Attach " + draggingClip.name
    : "Drop your photos or clips";
  $("drop-zone").hidden = false;
  clearTimeout(dragTimer);
  dragTimer = setTimeout(() => ($("drop-zone").hidden = true), 250);
};
window.ondrop = (e) => {
  const internal = draggingClip && e.dataTransfer.types.includes(clipMime);
  if (!internal && !e.dataTransfer.types.includes("Files")) return;
  e.preventDefault();
  $("drop-zone").hidden = true;
  if (!canCreate()) return;
  const files = [...e.dataTransfer.files];
  if ($("dialog").open) {
    if (!internal && ownMontage.node?.isConnected) ownMontage.add(files);
    return;
  }
  if (internal) {
    const item = draggingClip;
    draggingClip = null;
    if (e.target.closest?.("#brief")) attach(item);
    return;
  }
  if (files.length > 1 || files.some(isPhoto)) return montage(files);
  loadFile(files[0], attach);
};

async function refresh() {
  const catalog = await api("?details=1");
  const alert = $("storage-warning");
  const storage = catalog.storage;
  alert.hidden = !storage?.warning;
  if (storage?.warning) {
    const percent = Math.floor((100 * storage.used) / storage.limit);
    alert.textContent =
      "Storage " +
      percent +
      "% used. " +
      (storage.full
        ? "Free space or raise the quota before importing or exporting. Your projects remain editable."
        : "Check available space before a large import or export.");
  }
  projects = catalog.episodes;
  clips = catalog.studies;
  $("templates").hidden = !canCreate() || !availableFilms().length;
  for (const id of ["templates", "quick-import", "from-script"]) {
    document.querySelector('[data-shortcut="' + id + '"]').hidden =
      !canCreate() || $(id).hidden;
  }
  if (!clips.includes(preferred)) preferred = clips[0];
  promptHint();
  navigation();
  if (page === "home") showHome();
  else showProjects();
}
async function start() {
  try {
    const response = await fetch("/api/workspace");
    if (!response.ok) throw Error("Unable to load your workspace.");
    access = await response.json();
    $("workspace-name").textContent = local()
      ? "Local workspace"
      : "Private workspace";
    $("role").textContent = access.role;
    $("status").querySelector("span").textContent = local()
      ? "Local mode"
      : "Private server";
    $("status").dataset.ready = "true";
    if (!local())
      $("subtitle").textContent = "Your imports go to this private workspace.";
    $("director").disabled =
      $("new").disabled =
      $("add-tab").disabled =
      $("create-social").disabled =
      $("path-import").disabled =
      $("path-write").disabled =
      $("own-montage").disabled =
        !canCreate();
    $("tools-label").hidden = $("create-tools").hidden = !canCreate();
    if (!canCreate()) page = "projects";
    await refresh();
    const params = new URLSearchParams(location.search);
    if (canCreate() && params.get("director") === "1") {
      if (Object.hasOwn(networks, params.get("channel")))
        network(params.get("channel"));
      if (languages.includes(params.get("language")))
        directorSession.language = params.get("language");
      if (lengths.includes(Number(params.get("seconds"))))
        directorSession.seconds = Number(params.get("seconds"));
      directorSession.skill = params.get("skill");
      directorSession.initialVariant =
        params.get("variant") === "B" ? "B" : "A";
      direct();
    }
    window.addEventListener("pageshow", (e) => {
      if (e.persisted) refresh().catch(report);
    });
  } catch (error) {
    $("status").querySelector("span").textContent = "Offline";
    delete $("status").dataset.ready;
    projectList.replaceChildren(
      el(
        "div",
        "empty-copy",
        error.message,
        button("Try again", start, "surface", "refresh-cw"),
      ),
    );
  }
}
matchMedia("(max-width:700px)").addEventListener("change", () => {
  if (access && page === "home") showHome({ retainScroll: true });
});
start();
