import { studies as studyMetadata } from "../episodes/studies.js";
import {
  $,
  el,
  api,
  modal,
  close,
  actions,
  button,
  report,
  seconds,
  notify,
  projectName,
} from "./ui.js";

export function library({ getEpisode, openEpisode, ready, player, canEdit }) {
  let projects = [],
    busy = false,
    speech = false,
    studies = [],
    lastSync = 0;
  const drawer = matchMedia("(max-width: 1050px)");
  const toggle = $("library-toggle");
  function rail(open) {
    const panel = $("library");
    const wasOpen = panel.classList.contains("open");
    if (open === wasOpen) return;
    $("curtain").hidden = !open;
    panel.classList.toggle("open", open);
    toggle.setAttribute("aria-expanded", String(open));
    for (const neighbor of document.querySelectorAll(
      "#top, #instruments, #layout > main, #inspector, #cut",
    ))
      neighbor.inert = open;
    if (open) {
      panel.scrollTop = 0;
      $("close-rail").focus({ preventScroll: true });
    } else if (drawer.matches) toggle.focus({ preventScroll: true });
  }
  toggle.onclick = () => rail(true);
  $("close-rail").onclick = $("curtain").onclick = () => rail(false);
  drawer.addEventListener("change", () => rail(false));

  function draw() {
    const ep = getEpisode();
    if (ep) {
      const row = { id: ep.id, name: ep.name, revision: ep.revision };
      const index = projects.findIndex((p) => p.id === ep.id);
      if (index === -1) projects.unshift(row);
      else projects[index] = row;
    }
    $("projects").replaceChildren(
      ...projects.map((proj) => {
        const active = proj.id === ep?.id;
        const item = button(
          "",
          () => {
            if (active) $("switch-project").click();
            else load(proj.id);
          },
          "project",
        );
        const image = el("img");
        image.src = "/api/episodes/" + proj.id + "/poster.jpg";
        image.loading = "lazy";
        image.alt = "";
        image.onerror = () => {
          if (!item.isConnected) return;
          image.hidden = true;
          const repair = button(
            "Recover thumbnail",
            () => recover(proj.id, proj.revision),
            "quiet repair",
            "refresh-cw",
          );
          item.after(repair);
        };
        const detail =
          (active ? seconds(ep.source.frames) + " · " : "") +
          "r" +
          proj.revision;
        item.append(
          image,
          el(
            "span",
            "",
            projectName(proj.name, "", "b"),
            el("small", "", detail),
          ),
        );
        item.setAttribute("aria-current", String(active));
        item.title = proj.name;
        return item;
      }),
    );
  }

  $("switch-project").onclick = () => {
    player.pause();
    const list = el("div", "stack project-choices");
    const search = el("input");
    search.type = "search";
    search.placeholder = "Search projects";
    search.setAttribute("aria-label", "Search projects");
    function results() {
      const matches = projects.filter((item) =>
        item.name.toLowerCase().includes(search.value.trim().toLowerCase()),
      );
      list.replaceChildren(
        ...matches.map((item) => {
          const pick = button(
            "",
            () => {
              close();
              if (item.id !== getEpisode()?.id) load(item.id);
              else rail(false);
            },
            "project",
          );
          const img = el("img");
          img.loading = "lazy";
          img.src = "/api/episodes/" + item.id + "/poster.jpg";
          img.alt = "";
          img.onerror = () => (img.hidden = true);
          pick.append(
            img,
            el(
              "span",
              "",
              el("b", "", item.name),
              el("small", "", "r" + item.revision),
            ),
          );
          pick.setAttribute(
            "aria-current",
            String(item.id === getEpisode()?.id),
          );
          pick.title = item.name + " · r" + item.revision;
          return pick;
        }),
      );
      if (!matches.length)
        list.append(el("p", "hint", "No matching projects."));
    }
    search.oninput = results;
    results();
    modal("Switch project", search, list);
    search.focus();
  };

  function empty(message) {
    $("welcome-mark").classList.remove("sample-loading");
    $("welcome-mark").style.backgroundImage = "";
    $("welcome-title").textContent = canEdit()
      ? "Start a video"
      : "Waiting for a project";
    $("welcome-detail").textContent =
      message ||
      "Choose an MP4 or MOV up to 10 minutes and 1 GiB. You can also drop it here.";
    $("welcome-actions").hidden = !canEdit();
  }

  async function recover(id, revision) {
    if (busy) return;
    player.pause();
    busy = true;
    const meter = el("progress");
    modal(
      "Recovering local media",
      meter,
      el(
        "p",
        "hint",
        "Verifying the original recording and rebuilding missing files. Keep the studio running.",
      ),
    );
    try {
      const { restored } = await api("/" + id + "/recover", { revision });
      if (meter.isConnected) close();
      if (getEpisode()?.id === id) player.reload();
      draw();
      notify(
        restored.length
          ? "Recovered " + restored.join(" and ") + "."
          : "Local files are intact. Retrying playback.",
      );
    } catch (error) {
      meter.remove();
      report(
        Error(
          error.message +
            " To relink a missing original, open Tools → Project transfer as the owner.",
        ),
      );
    } finally {
      busy = false;
    }
  }

  async function load(id, file, sampleId = "signal", firstVisit = false) {
    if (!id && !canEdit())
      return empty(
        "An editor or owner can import recordings into this workspace.",
      );
    if (busy) return;
    if (
      file &&
      (!/\.(mp4|mov)$/i.test(file.name) || file.size > 1024 ** 3 || !file.size)
    )
      return report(Error("Choose a non-empty MP4 or MOV up to 1 GiB."));
    busy = true;
    const importing = !id;
    const sample = !id && !file;
    try {
      await ready();
      if ($("dialog").open) return;
      rail(false);
      player.pause();
      if (importing && getEpisode()) {
        modal(
          sample ? "Opening the sample" : "Importing recording",
          el("p", "", file?.name || studyMetadata[sampleId].name),
          el("progress"),
          el(
            "p",
            "hint",
            "Building the 30 fps preview and waveform. Your original stays intact.",
          ),
          actions(button("Keep editing", close)),
        );
      }
      const waiting = $("modal-body").firstChild;
      const episode = id
        ? await api("/" + id)
        : sample
          ? await api(
              "/sample?clip=" + sampleId + (firstVisit ? "&initial=1" : ""),
              {},
            )
          : await api("/import?name=" + encodeURIComponent(file.name), file);
      if (sample) localStorage.setItem("vc-sample-" + sampleId, episode.id);
      if (
        importing &&
        getEpisode() &&
        (!$("dialog").open || $("modal-body").firstChild !== waiting)
      ) {
        projects.unshift(episode);
        draw();
        notify(episode.name + " is ready in Episodes.");
        return;
      }
      close();
      openEpisode(episode);
      history.replaceState(null, "", "#" + episode.id);
    } catch (error) {
      if (!getEpisode()) empty(error.message);
      else report(error);
    } finally {
      busy = false;
    }
  }

  function sample() {
    player.pause();
    const choose = (sampleId) => {
      close();
      const saved = localStorage.getItem("vc-sample-" + sampleId);
      const entry = projects.find((row) => row.id === saved);
      load(entry?.id, undefined, sampleId);
    };
    const grid = el("div", "sample-grid");
    for (const id of studies) {
      const { name, category } = studyMetadata[id];
      const saved = localStorage.getItem("vc-sample-" + id);
      const project = projects.find((row) => row.id === saved);
      const pick = button("", () => choose(id), "sample-option");
      const image = el("img");
      image.src = "/api/episodes/studies/" + id + ".jpg";
      image.alt = "";
      pick.append(
        image,
        el(
          "span",
          "",
          el("b", "", name),
          el(
            "small",
            "",
            project ? "Resume · r" + project.revision : category + " · 8s",
          ),
        ),
      );
      grid.append(pick);
    }
    const home = el(
      "a",
      "sample-option sample-blank",
      el("b", "", "New from script"),
      el("small", "", "Open Home"),
    );
    home.href = "/home";
    grid.append(home);
    modal(
      "Open a sample",
      el(
        "p",
        "hint",
        studies.length
          ? "Choose a study with editable text and sound. Resume opens your saved version."
          : "Rebuild the included studies with npm run samples, then reload.",
      ),
      grid,
    );
  }

  async function start() {
    try {
      const data = await api();
      projects = data.episodes;
      speech = data.transcription;
      studies = data.studies;
      draw();
      const requested = new URLSearchParams(location.search).get("sample");
      const sampleRequest = canEdit() && studies.includes(requested);
      const target = projects.find(
        (item) => item.id === location.hash.slice(1),
      );
      const saved = sampleRequest
        ? localStorage.getItem("vc-sample-" + requested)
        : null;
      const last =
        target ||
        (sampleRequest ? projects.find((p) => p.id === saved) : projects[0]);
      if (!last && !studies.length) return empty();
      const sampleId = sampleRequest ? requested : studies[0];
      if (!last && canEdit()) {
        $("welcome-title").textContent =
          "Preparing " + studyMetadata[sampleId].name;
        $("welcome-detail").textContent =
          "Building a preview, timeline and waveform…";
        $("welcome-mark").style.backgroundImage =
          "url(/api/episodes/studies/" + sampleId + ".jpg)";
        $("welcome-mark").classList.add("sample-loading");
      }
      await load(
        last?.id,
        undefined,
        sampleId,
        !sampleRequest && !projects.length,
      );
    } catch (error) {
      empty(error.message);
    }
  }

  $("demo").onclick = $("first-demo").onclick = sample;
  $("import").onclick = $("first-import").onclick = () => $("file").click();
  $("file").onchange = (event) => {
    const file = event.target.files[0];
    event.target.value = "";
    if (file) load(null, file);
  };
  window.addEventListener("dragover", (event) => {
    if (event.dataTransfer.types.includes("Files")) event.preventDefault();
  });
  window.addEventListener("drop", (event) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    if ($("dialog").open || busy || !canEdit() || !$("workspace").hidden)
      return;
    if (event.dataTransfer.files.length !== 1)
      return report(Error("Import one recording at a time."));
    load(null, event.dataTransfer.files[0]);
  });
  function register(ep) {
    if (!projects.some((p) => p.id === ep.id)) projects.unshift(ep);
    draw();
  }
  async function sync() {
    if (busy || Date.now() - lastSync < 6000) return;
    lastSync = Date.now();
    const data = await api();
    if (busy) return;
    const ids = new Map(projects.map((row) => [row.id, row.revision]));
    if (data.episodes.some((row) => ids.get(row.id) !== row.revision)) {
      const fresh = data.episodes.find((row) => !ids.has(row.id));
      projects = data.episodes;
      draw();
      if (fresh) notify(fresh.name + " is ready in Episodes.");
    }
  }
  return {
    start,
    draw,
    rail,
    recover,
    register,
    sync,
    hasSpeech: () => speech,
    get busy() {
      return busy;
    },
  };
}
