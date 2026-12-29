export const $ = (id) => document.getElementById(id);
// Canvas controls cannot consume CSS variables as fillStyle or strokeStyle.
// Read the interface palette when a control mounts, outside the paint loop.
export function canvasPalette() {
  const style = getComputedStyle(document.documentElement);
  const colors = [
    "black",
    "shell",
    "border",
    "rule",
    "strong",
    "fg",
    "label",
    "dim",
    "blue",
    "focus",
    "link",
  ];
  return Object.fromEntries(
    colors.map((key) => [key, style.getPropertyValue("--vc-" + key).trim()]),
  );
}

export const networks = {
  instagram: "Instagram Reels",
  tiktok: "TikTok",
  youtube: "YouTube Shorts",
  x: "X",
};
export const shortNetworks = {
  instagram: "Reels",
  tiktok: "TikTok",
  youtube: "Shorts",
  x: "X",
};
export function destinationNames(selected) {
  return Object.keys(networks)
    .filter((key) => selected.has(key))
    .map((key) => networks[key]);
}

// Keep the differentiating suffix in narrow project lists. The full name
// stays in the DOM, so the accessible name and clipboard never lose it.
export function projectName(name, cls = "tile-title", tag = "span") {
  const node = el(tag, cls + " project-name");
  node.title = name;
  const chars = Array.from(name);
  if (chars.length <= 14) {
    node.textContent = name;
    return node;
  }
  const last = name.match(/(?:^|\s)\S+\s+\S+$/u)?.[0];
  const tail =
    last && last.length < name.length && last.length <= 16
      ? last
      : chars.slice(-11).join("");
  node.append(
    el("span", "name-head", name.slice(0, -tail.length)),
    el("span", "name-tail", tail),
  );
  return node;
}

export function shortcutLabels() {
  const apple = /Mac|iPhone|iPad/.test(navigator.platform);
  for (const key of document.querySelectorAll("button kbd")) {
    if (!apple) key.textContent = key.textContent.replace("⌘", "Ctrl");
    const control = key.closest("button"),
      label = control.getAttribute("aria-label");
    if (label)
      control.setAttribute("aria-label", label + " · " + key.textContent);
  }
}
export function icon(el, name) {
  el.dataset.icon = name;
  el.style.setProperty("--icon", "url(/icons/" + name + ".svg)");
  return el;
}
export function logo(el, channel) {
  el.className = "logo " + channel;
  el.setAttribute("aria-hidden", "true");
  el.style.setProperty("--brand", "url(/episodes/brands/" + channel + ".svg)");
  return el;
}
export function el(tag, cls = "", ...children) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  node.append(...children);
  return node;
}
export function button(text, action, cls = "", glyph) {
  const node = el("button", cls, text);
  if (glyph) icon(node, glyph);
  node.type = "button";
  node.onclick = action;
  return node;
}
export const pad = (n) => String(n).padStart(2, "0");
export const timecode = (f) =>
  [Math.floor(f / 1800), Math.floor(f / 30) % 60, f % 30].map(pad).join(":");
export const seconds = (f) => Number((f / 30).toFixed(2)) + "s";
export const startOf = (episode) => episode.starts[episode.opening];
export const clamp = (n, min, max) => Math.min(max, Math.max(min, n));

let timer;
export function notify(message, error = false) {
  const box = $("toast");
  clearTimeout(timer);
  box.hidden = false;
  box.classList.toggle("error", error);
  box.textContent = message;
  timer = setTimeout(() => (box.hidden = true), error ? 6500 : 3200);
}
export function report(error) {
  if (error?.name === "AbortError") return;
  const message = error?.message || "Something went wrong. Please try again.";
  if (!$("dialog").open) return notify(message, true);
  $("modal-body").querySelector(".error")?.remove();
  const p = el("p", "error", message);
  p.role = "alert";
  $("modal-body").append(p);
  p.scrollIntoView({ block: "nearest" });
}
export async function api(path = "", payload, signal) {
  const init = { signal };
  if (payload !== undefined)
    Object.assign(init, {
      method: "POST",
      headers: { "x-studio": "1" },
      body: payload instanceof File ? payload : JSON.stringify(payload),
    });
  const res = await fetch("/api/episodes" + path, init);
  if (res.status === 204) return null;
  const data = await res
    .json()
    .catch(() => ({ error: "No response from the episode service." }));
  if (!res.ok || data.error)
    throw Object.assign(Error(data.error || "Request failed."), {
      status: res.status,
    });
  return data;
}
export function close() {
  if ($("dialog").open) $("dialog").close();
}
export function modal(title, ...children) {
  const dialog = $("dialog"),
    heading = $("modal-heading");
  heading.textContent = title;
  $("modal-body").replaceChildren(...children);
  // Several flows replace the contents of the same native dialog. A short
  // second step must never inherit the scroll offset of a longer first step.
  if (!dialog.open) dialog.showModal();
  else {
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  }
  dialog.scrollTop = $("modal-body").scrollTop = 0;
}
export function actions(...buttons) {
  return el("div", "actions", ...buttons);
}
export function promptAction(title, message, cta, run) {
  modal(
    title,
    el("p", "", message),
    actions(
      button("Cancel", close),
      button(
        cta,
        () => {
          close();
          run();
        },
        "primary",
      ),
    ),
  );
}

export function shortcuts() {
  const rows = [
    ["Search commands or go to a frame", "⌘ K"],
    ["Play / pause", "Space"],
    ["Review picture / expand timeline", "Shift + F"],
    ["Previous / next frame", "←  →"],
    ["Jump one second", "Shift + ← / →"],
    ["Edit the opening title on the canvas", "T"],
    ["Previous / next title key", "[ / ]"],
    ["Cut start / last frame", "Home / End"],
    ["Undo / redo", "⌘ Z / ⇧ ⌘ Z"],
    ["Cancel a drag or close a dialog", "Esc"],
  ];
  modal(
    "Keyboard shortcuts",
    ...rows.map(([text, key]) => el("div", "row", text, el("kbd", "", key))),
    el(
      "p",
      "hint",
      "Use Ctrl instead of ⌘ on Windows and Linux. Times are minutes, seconds and frames at 30 fps. The Out frame is excluded.",
    ),
  );
}

if (typeof document !== "undefined") {
  $("dismiss").onclick = close;
  document
    .querySelectorAll("[data-icon]")
    .forEach((node) => icon(node, node.dataset.icon));
}
