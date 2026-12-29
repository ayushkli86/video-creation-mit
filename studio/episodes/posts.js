import {
  $,
  el,
  button,
  logo,
  networks,
  shortNetworks,
  destinationNames,
  modal,
  close,
  icon,
  timecode,
  seconds,
  report,
} from "./ui.js";
import { duration, outputFrame, sourceFrame, keptSpans } from "./cut.js";
import { dimensions, drawEpisode } from "./layout.js";
import { videoClock } from "./video-clock.js";
import { showExports } from "./exports.js";
import { request } from "../workspace/shell.js";
import { planDrafts } from "../workspace/drafts.js";

// Approximate the space occupied by feed controls. They never reach the canvas
// or encoder. Each channel uses its own cut and its own output clock.
export function previewPosts(
  { session, channel, player, access, selectChannel, tab, tools },
  selection = [channel],
) {
  const ep = session.episode;
  const chosen = new Set(selection);
  const channelButtons = new Map();
  const list = el("div", "post-destinations");
  const owner = access.role === "owner",
    canPlan = access.role !== "reviewer";
  const canvas = el("canvas"),
    ctx = canvas.getContext("2d", { alpha: false });
  const video = el("video");
  video.preload = "auto";
  video.playsInline = true;
  video.muted = true;
  const iconFor = (name) => icon(el("i"), name);
  const play = button("", toggle, "square", "play"),
    mute = button(
      "",
      () => {
        video.muted = !video.muted;
        icon(mute, video.muted ? "volume-x" : "volume-2").setAttribute(
          "aria-label",
          video.muted ? "Unmute post" : "Mute post",
        );
      },
      "square",
      "volume-x",
    );
  play.setAttribute("aria-label", "Play post");
  mute.setAttribute("aria-label", "Unmute post");
  mute.disabled = !ep.source.hasAudio;
  const seek = el("input");
  seek.type = "range";
  seek.min = 0;
  seek.step = 1;
  seek.value = 0;
  seek.setAttribute("aria-label", "Post frame");
  const clock = el("output", "micro");
  const activeLogo = el("i"),
    name = el("strong"),
    body = el("p"),
    fullText = el("p", "post-fulltext");
  const icons = el("div", "post-icons");
  const avatar = el("img");
  avatar.src = "/episodes/mark.svg";
  avatar.alt = "";
  const overlay = el(
    "div",
    "post-chrome",
    el("div", "post-byline", avatar, el("b", "", ep.name)),
    body,
  );
  const face = el("div", "post-face", canvas, overlay, icons);
  const frame = el(
    "div",
    "post-phone",
    el(
      "div",
      "post-app",
      activeLogo,
      name,
      el("div", "space"),
      iconFor("ellipsis"),
    ),
    face,
  );
  const controls = el("div", "post-controls", play, seek, clock, mute);
  const monitor = el(
    "section",
    "post-screen",
    frame,
    controls,
    el("p", "hint", "Feed layout is approximate. Only the video is exported."),
  );
  const viewing = el("p", "delivery-viewing");
  viewing.setAttribute("aria-live", "polite");
  const privacy = icon(
    el("p", "delivery-private", "r" + ep.revision + " · Private preview"),
    "lock-keyhole",
  );
  const account = el(
    "p",
    "delivery-account",
    "No account selected. Nothing will be posted.",
  );
  const batch = el("p", "delivery-batch");
  batch.setAttribute("aria-live", "polite");
  const copyTitle = el("strong", "", "Post text");
  const modify = button(
    "Edit text",
    () => {
      dispose();
      close();
      selectChannel(channel);
      tab("edit");
      $("post").scrollIntoView({ block: "center" });
      $("post").focus();
    },
    "quiet",
    "pencil",
  );
  modify.hidden = !canPlan;
  const copy = button(
    "Copy",
    async () => {
      try {
        await navigator.clipboard.writeText(ep.outputs[channel].post);
        copy.textContent = "Copied";
      } catch {
        const range = document.createRange();
        range.selectNodeContents(fullText);
        window.getSelection().removeAllRanges();
        window.getSelection().addRange(range);
        copy.textContent = "Use keyboard";
      }
    },
    "quiet",
    "copy",
  );
  const openPlan = () => {
    dispose();
    planDrafts({
      episode: ep,
      channels: [...chosen],
      request: (action, input) =>
        request("/calendar", {
          id: ep.id,
          revision: ep.revision,
          action,
          input,
        }),
      after: (options) => tools.open("calendar", options),
      back: () =>
        previewPosts(
          { session, channel, player, access, selectChannel, tab, tools },
          [...chosen],
        ),
    }).catch(report);
  };
  const bundle = button(
    "Export",
    () => {
      dispose();
      showExports(ep, channel, { selection: [...chosen] });
    },
    "surface",
    "arrow-up-from-line",
  );
  bundle.hidden = !owner;
  const drafts = button("Plan drafts", openPlan, "primary", "calendar-days");
  drafts.hidden = !canPlan;
  const all = button(
    "Select all",
    () => {
      for (const [key, { check }] of channelButtons) {
        check.checked = true;
        chosen.add(key);
      }
      update();
    },
    "quiet",
  );
  all.hidden = !canPlan;
  const right = el(
    "section",
    "post-side",
    el("div", "row", el("h2", "", "Destinations"), all),
    list,
  );
  const copyPanel = el(
    "div",
    "post-txt",
    el("div", "row", copyTitle, el("span", "space"), modify, copy),
    fullText,
  );
  const panel = el(
    "div",
    "delivery-preview",
    el("div", "delivery-banner", viewing, privacy),
    el("div", "post-grid", monitor, right, copyPanel),
    el(
      "div",
      "delivery-foot",
      el("div", "delivery-meta", batch, account),
      el("div", "row", bundle, drafts),
    ),
  );
  const playback = videoClock(video, tick);
  let disposed = false,
    at = 0;
  let length = 0;
  const available = () => !disposed && panel.isConnected && $("dialog").open;

  function update() {
    const names = destinationNames(chosen);
    for (const [key, { check, row, mark }] of channelButtons) {
      const on = check.checked;
      row.classList.toggle("armed", on);
      mark.hidden = !on;
    }
    viewing.textContent = "Viewing " + networks[channel];
    batch.textContent = names.length
      ? "Included · " + names.join(", ")
      : "No destinations included";
    drafts.disabled = bundle.disabled = !chosen.size;
    all.disabled = chosen.size === 4;
  }
  function stop() {
    video.pause();
    playback.cancel();
    icon(play, "play").setAttribute("aria-label", "Play post");
  }
  function draw() {
    if (
      !available() ||
      video.readyState < 2 ||
      video.seeking ||
      !playback.ready()
    )
      return;
    const source = sourceFrame(ep, channel, at);
    drawEpisode(ctx, video, ep, channel, source);
    clock.textContent = timecode(at);
    seek.value = at;
  }
  function jump(index) {
    at = index;
    if (video.readyState >= 1)
      playback.seek(sourceFrame(ep, channel, index), draw);
    draw();
  }
  function tick(source) {
    if (!available()) return stop();
    const relative = outputFrame(ep, channel, source);
    if (relative < 0) {
      const nextSpan = keptSpans(ep, channel).find((s) => s.start > source);
      if (!nextSpan) {
        stop();
        jump(length - 1);
        return;
      }
      jump(outputFrame(ep, channel, nextSpan.start));
    } else if (at !== relative) {
      at = relative;
      draw();
    }
  }
  function toggle() {
    if (!video.paused) return stop();
    if (at >= length - 1) jump(0);
    icon(play, "pause").setAttribute("aria-label", "Pause post");
    video
      .play()
      .then(playback.start)
      .catch((error) => {
        if (available() && error.name !== "AbortError") {
          stop();
          report(error);
        }
      });
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    stop();
    video.onerror = null;
    video.removeAttribute("src");
    video.load();
    $("dialog").removeEventListener("close", dispose);
  }
  function change(key) {
    stop();
    channel = key;
    const output = ep.outputs[channel];
    frame.dataset.channel = key;
    canvas.setAttribute("aria-label", networks[key] + " preview");
    name.textContent = networks[key];
    logo(activeLogo, key);
    Object.assign(canvas, dimensions(key));
    length = duration(ep, key);
    seek.max = length - 1;
    body.textContent = output.post;
    fullText.textContent =
      output.post || "No post text for this destination yet.";
    copy.disabled = !output.post;
    copy.textContent = "Copy";
    icons.replaceChildren(
      ...(key === "x"
        ? ["message-circle", "repeat-2", "heart", "send"]
        : key === "youtube"
          ? ["thumbs-up", "thumbs-down", "message-square", "share-2"]
          : ["heart", "message-circle", "send", "bookmark"]
      ).map(iconFor),
    );
    for (const [id, { watch, row, eye }] of channelButtons) {
      const on = key === id;
      watch.setAttribute("aria-pressed", String(on));
      row.classList.toggle("is-viewing", on);
      eye.hidden = !on;
    }
    update();
    jump(0);
  }
  for (const [key, title] of Object.entries(networks)) {
    const check = el("input");
    check.type = "checkbox";
    check.checked = chosen.has(key);
    check.disabled = !canPlan;
    check.setAttribute("aria-label", "Include " + title);
    check.onchange = () => {
      if (check.checked) chosen.add(key);
      else chosen.delete(key);
      update();
    };
    const watch = button("", () => change(key), "post-watch");
    watch.title = "Preview " + title;
    watch.setAttribute("aria-label", watch.title);
    watch.dataset.preview = key;
    const approved = ep.outputs[key].approved;
    const eye = el("small", "post-viewing", "Viewing");
    const mark = el("small", "post-included", "Included");
    const include = el("label", "post-include", check, mark);
    watch.append(
      logo(el("i"), key),
      el(
        "span",
        "",
        el("b", "post-long", title),
        el("b", "post-short", shortNetworks[key]),
        el(
          "small",
          "",
          (key === "x" ? "16:9" : "9:16") + " · " + seconds(duration(ep, key)),
        ),
      ),
      el("div", "space"),
      eye,
      el(
        "small",
        "post-state" + (approved ? " approved" : ""),
        approved ? "Approved" : "Draft",
      ),
    );
    const row = el("div", "post-choice", watch, include);
    list.append(row);
    channelButtons.set(key, { check, watch, row, eye, mark });
  }
  seek.oninput = () => {
    stop();
    jump(seek.valueAsNumber);
  };
  video.onloadedmetadata = () => jump(at);
  video.onloadeddata = video.onseeked = draw;
  video.onended = () => {
    stop();
    jump(length - 1);
  };
  video.onerror = () => {
    if (available())
      report(
        Error("Recording missing. Restore the preview in Project transfer."),
      );
  };
  player.pause();
  modal("Preview posts", panel);
  $("dialog").addEventListener("close", dispose, { once: true });
  video.src = "/api/episodes/" + ep.id + "/source.mp4";
  change(channel);
  $("modal-heading").focus({ preventScroll: true });
}
