import { $, icon } from "./ui.js";

// Only public studies appear in the monitor. Opening a scene makes a copy.
export function showcase(open) {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const wrap = $("showcase"),
    video = $("film"),
    toggle = $("film-toggle"),
    seek = $("feature-seek"),
    edit = $("feature-open");
  const autoplay = () => !reduced.matches && !navigator.connection?.saveData;
  let scenes = [],
    current,
    visible = false,
    wantsPlay = autoplay();

  function label() {
    icon(toggle, video.paused ? "play" : "pause");
    toggle.title = video.paused ? "Play scene preview" : "Pause scene preview";
    toggle.setAttribute("aria-label", toggle.title);
  }
  function load() {
    if (!video.hasAttribute("src")) {
      video.src = "/api/episodes/studies/" + current.clip + ".mp4";
      video.muted = true;
    }
  }
  function update() {
    if (
      !scenes.length ||
      !visible ||
      document.hidden ||
      $("dialog").open ||
      !wantsPlay
    ) {
      video.pause();
      return;
    }
    load();
    video.play().catch(label);
  }
  function progress(seconds) {
    seek.value = seconds;
    seek.style.setProperty("--played", (100 * seconds) / seek.max + "%");
    const time =
      Math.floor(seconds / 60) +
      ":" +
      String(Math.floor(seconds % 60)).padStart(2, "0");
    $("feature-time").textContent = time;
    seek.setAttribute("aria-valuetext", time);
  }
  function select(scene) {
    if (scene.clip !== current?.clip) {
      video.pause();
      video.poster = "/api/episodes/studies/" + scene.clip + ".jpg";
      if (video.hasAttribute("src")) {
        video.removeAttribute("src");
        video.load();
      }
      seek.max = scene.frames / 30;
      seek.disabled = toggle.disabled = false;
      progress(0);
    }
    current = scene;
    edit.textContent = "Edit " + scene.name;
    edit.title = "Open an editable copy of " + scene.name;
    update();
  }
  const move = (offset) =>
    select(
      scenes[
        (scenes.indexOf(current) + offset + scenes.length) % scenes.length
      ],
    );
  $("feature-prev").onclick = () => move(-1);
  $("feature-next").onclick = () => move(1);
  edit.onclick = () => open(current);
  video.onplay = video.onpause = label;
  video.ontimeupdate = () => progress(video.currentTime);
  video.onloadedmetadata = () => {
    if (Number.isFinite(video.duration)) seek.max = video.duration;
  };
  video.onerror = () => {
    seek.disabled = toggle.disabled = true;
  };
  toggle.onclick = () => {
    wantsPlay = video.paused;
    update();
  };
  seek.oninput = () => {
    wantsPlay = false;
    video.pause();
    const seconds = Number(seek.value);
    load();
    video.preload = "auto";
    video.currentTime = seconds;
    progress(seconds);
  };
  document.addEventListener("visibilitychange", update);
  new MutationObserver(update).observe($("dialog"), {
    attributes: true,
    attributeFilter: ["open"],
  });
  reduced.addEventListener("change", () => {
    wantsPlay = autoplay();
    update();
  });
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    update();
  }).observe(wrap);
  label();
  return (list) => {
    scenes = list;
    wrap.hidden = !scenes.length;
    $("feature-prev").hidden = $("feature-next").hidden = scenes.length < 2;
    if (!scenes.length) return update();
    select(
      scenes.find((s) => s.clip === (current?.clip ?? "horizon")) ?? scenes[0],
    );
  };
}
