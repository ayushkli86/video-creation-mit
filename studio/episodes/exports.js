import {
  $,
  el,
  api,
  modal,
  close,
  actions,
  button,
  report,
  icon,
  logo,
  networks,
  seconds,
  destinationNames,
} from "./ui.js";
import { duration } from "./cut.js";
import { dimensions } from "./layout.js";
import { deliveryCheck } from "./quality-panel.js";

const files = [
  ["MP4", "video.mp4"],
  ["Cover", "cover.jpg"],
  ["SRT", "captions.srt"],
  ["Post", "post.txt"],
  ["Manifest", "manifest.json"],
];
const working = (job) => job.status === "queued" || job.status === "rendering";
const statuses = {
  complete: "Ready",
  queued: "Queued",
  rendering: "Rendering",
  failed: "Failed",
  interrupted: "Interrupted",
  cancelled: "Cancelled",
};

function link(label, path, cls = "") {
  const anchor = el("a", cls, label);
  anchor.href = "/api/episodes" + path;
  anchor.download = "";
  return anchor;
}

function progress(box, job) {
  box.querySelector("progress").value = job.progress;
  box.querySelector("output").textContent =
    Math.round(job.progress * 100) + "%";
  box.querySelector(".render-target").textContent =
    job.status === "queued"
      ? job.channels.map((key) => networks[key]).join(", ")
      : networks[job.current] || "Preparing video";
}

function record(base, job, refresh) {
  const root = base + "/" + job.id;
  const title = el(
    "h3",
    "export-heading",
    el("b", "", "Revision " + job.revision),
    el("span", "render-state", statuses[job.status]),
    el(
      "time",
      "",
      new Date(job.created).toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      }),
    ),
  );
  const box = el("section", "export-record", title);
  box.dataset.status = job.status;
  box.dataset.job = job.id;
  if (job.status === "complete") {
    for (const channel of job.channels) {
      const downloads = el("div", "downloads");
      for (const [label, file] of files) {
        const part = link(label, root + "/" + channel + "/" + file);
        part.setAttribute(
          "aria-label",
          label + " · " + networks[channel] + " · r" + job.revision,
        );
        downloads.append(part);
      }
      const pic = el("img");
      pic.loading = "lazy";
      pic.alt = "";
      pic.src = "/api/episodes" + root + "/" + channel + "/cover.jpg";
      pic.onerror = () => (pic.hidden = true);
      box.append(
        el(
          "div",
          "export-files",
          pic,
          el(
            "div",
            "",
            el("b", "", logo(el("i"), channel), networks[channel]),
            downloads,
            deliveryCheck(root, channel, job.revision),
          ),
        ),
      );
    }
    const zip = icon(
      link("Download ZIP", root + "/download.zip", "primary link-button"),
      "download",
    );
    box.append(actions(zip));
  } else if (working(job)) {
    const meter = el("progress");
    meter.max = 1;
    meter.setAttribute(
      "aria-label",
      "Export progress for revision " + job.revision,
    );
    const cancel = button(
      "Cancel export",
      async () => {
        cancel.disabled = true;
        try {
          await api(root + "/cancel", {});
          await refresh();
        } catch (error) {
          if (box.isConnected && $("dialog").open) report(error);
          cancel.disabled = false;
        }
      },
      "danger",
    );
    box.append(
      el("div", "row", el("span", "render-target"), el("output", "micro")),
      meter,
      el(
        "p",
        "hint",
        "You can keep editing while the studio renders this revision.",
      ),
      actions(button("Keep editing", close), cancel),
    );
    progress(box, job);
  } else {
    const retry = button(
      "Retry r" + job.revision,
      async () => {
        retry.disabled = true;
        try {
          await api(root + "/retry", {});
          await refresh();
        } catch (error) {
          if (box.isConnected && $("dialog").open) report(error);
        } finally {
          retry.disabled = false;
        }
      },
      "surface",
      "refresh-cw",
    );
    box.append(
      el("p", "hint", job.channels.map((c) => networks[c]).join(" · ")),
      el(
        "p",
        job.status === "failed" ? "error" : "hint",
        job.message || statuses[job.status],
      ),
      actions(retry),
    );
  }
  return box;
}

function history(episode, base, back, firstJob) {
  const list = el("div", "export-jobs");
  const heading = el(
    "div",
    "export-nav",
    el("b", "", episode.name),
    button("New export", back, "surface", "plus"),
  );
  const connected = () => list.isConnected && $("dialog").open;
  let timer,
    turn = 0;
  function show(jobs) {
    // Update meters in place. Replacing the list on every progress tick
    // would steal keyboard focus from Cancel or an earlier download.
    for (const notice of list.querySelectorAll(":scope > :not([data-job])"))
      notice.remove();
    const existing = new Map(
      Array.from(list.children, (n) => [n.dataset.job, n]),
    );
    let cursor = list.firstElementChild;
    for (const job of jobs) {
      let node = existing.get(job.id);
      if (node?.dataset.status === job.status) {
        if (working(job)) progress(node, job);
      } else {
        const focused = node?.contains(document.activeElement);
        const next = record(base, job, refresh);
        if (node === cursor) cursor = next;
        node?.replaceWith(next);
        node = next;
        if (focused)
          node.querySelector("button,a")?.focus({ preventScroll: true });
      }
      if (node !== cursor) list.insertBefore(node, cursor);
      cursor = node.nextElementSibling;
      existing.delete(job.id);
    }
    for (const obsolete of existing.values()) obsolete.remove();
    if (!jobs.length)
      list.append(el("p", "hint", "No exports for this episode yet."));
    if (jobs.some(working)) timer = setTimeout(refresh, 650);
  }
  async function refresh() {
    clearTimeout(timer);
    if (!connected()) return;
    const run = ++turn;
    try {
      const jobs = await api(base);
      if (connected() && run === turn) show(jobs);
    } catch (error) {
      if (!connected() || run !== turn) return;
      report(error);
      if (!list.querySelector(".retry-history"))
        list.append(
          button(
            "Reload exports",
            refresh,
            "surface retry-history",
            "refresh-cw",
          ),
        );
    }
  }
  modal("Exports", heading, list);
  if (firstJob) show([firstJob]);
  $("dialog").addEventListener("close", () => clearTimeout(timer), {
    once: true,
  });
  refresh();
}

export function showExports(
  episode,
  channel,
  { showHistory = false, selection = [channel], dirty = false } = {},
) {
  const base = "/" + episode.id + "/exports";
  const chosen = new Set(selection);
  const back = () =>
    showExports(episode, channel, { selection: [...chosen], dirty });
  if (showHistory) return history(episode, base, back);
  const connected = () => panel.isConnected && $("dialog").open;
  const options = el("fieldset", "export-destinations");
  const panel = el("div", "export-panel");
  const poster = el("img");
  poster.src = "/api/episodes/" + episode.id + "/poster.jpg";
  poster.alt = "";
  poster.onerror = () => (poster.hidden = true);
  const context = el(
    "div",
    "export-context",
    poster,
    el(
      "div",
      "",
      el("strong", "", episode.name + " · r" + episode.revision),
      el(
        "p",
        "micro",
        "H.264" +
          (episode.source.hasAudio ? " + AAC" : " · Silent") +
          " · 30 fps",
      ),
    ),
  );
  const batch = el("p", "delivery-batch");
  batch.setAttribute("aria-live", "polite");
  const launch = button(
    "Export selected",
    async () => {
      launch.disabled = options.disabled = past.disabled = true;
      try {
        const channels = Object.keys(networks).filter((key) => chosen.has(key));
        const job = await api(base, { revision: episode.revision, channels });
        if (connected()) history(episode, base, back, job);
      } catch (error) {
        if (connected()) {
          report(error);
          launch.disabled = options.disabled = past.disabled = false;
        }
      }
    },
    "primary",
    "arrow-up-from-line",
  );
  const past = button(
    "Export history",
    () => history(episode, base, back),
    "quiet",
    "history",
  );
  const all = button(
    "Select all",
    () => {
      for (const check of options.querySelectorAll("input")) {
        check.checked = true;
        chosen.add(check.value);
      }
      update();
    },
    "quiet",
  );
  function update() {
    const names = destinationNames(chosen);
    batch.textContent = names.length
      ? "Included · " + names.join(", ")
      : "No destinations included";
    launch.textContent =
      "Export " + names.length + (names.length === 1 ? " video" : " videos");
    launch.disabled = !names.length;
    all.disabled = names.length === Object.keys(networks).length;
  }
  options.setAttribute("aria-label", "Destinations");
  options.append(el("div", "row", el("b", "", "Destinations"), all));
  for (const [key, name] of Object.entries(networks)) {
    const check = el("input");
    check.type = "checkbox";
    check.value = key;
    check.checked = chosen.has(key);
    check.setAttribute("aria-label", "Export " + name);
    check.onchange = () => {
      if (check.checked) chosen.add(key);
      else chosen.delete(key);
      update();
    };
    const approved = episode.outputs[key].approved;
    const { width, height } = dimensions(key);
    options.append(
      el(
        "label",
        "export-option",
        check,
        logo(el("i"), key),
        el(
          "span",
          "export-cut",
          el("b", "", name),
          el(
            "small",
            "",
            (width > height ? "16:9" : "9:16") +
              " · " +
              width +
              " × " +
              height +
              " · " +
              seconds(duration(episode, key)),
          ),
        ),
        icon(
          el(
            "span",
            approved ? "approved" : "draft",
            approved ? "Approved" : "Draft",
          ),
          approved ? "circle-check" : "circle-dashed",
        ),
      ),
    );
  }
  panel.append(
    context,
    dirty
      ? el(
          "p",
          "ws-warning",
          "This export uses saved revision r" +
            episode.revision +
            ". Unsaved tool edits stay open and are excluded.",
        )
      : "",
    options,
    el(
      "p",
      "export-contents",
      "Each version includes the video, cover, subtitles, post text and manifest.",
    ),
    el(
      "div",
      "delivery-foot",
      el(
        "div",
        "delivery-meta",
        batch,
        el(
          "p",
          "delivery-account",
          "Files stay in this workspace. Nothing will be posted.",
        ),
      ),
      actions(past, launch),
    ),
  );
  update();
  modal("Export locally", panel);
}
