export const $ = (selector) => document.querySelector(selector);
export const esc = (value) =>
  String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll('"', "&quot;");
export const icons = {
  text: "type",
  wave: "audio-lines",
  device: "group",
  rectangle: "square",
  disc: "circle",
  grid: "grid-3x3",
  video: "film",
  shade: "panel-left",
};
export const names = {
  text: "Text",
  wave: "Helix",
  device: "Device",
  rectangle: "Rectangle",
  disc: "Circle",
  grid: "Grid",
  video: "Import video",
  shade: "Shading",
};
export const tones = {
  text: "#e03ba5",
  wave: "#398bff",
  device: "#398bff",
  rectangle: "#5b36fb",
  disc: "#5334f9",
  grid: "#788599",
  video: "#318dff",
  shade: "#98cf06",
};
export const held = (el, value) =>
  el.setAttribute("aria-pressed", String(value));
export const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
export function refreshIcons(root = document) {
  for (const el of root.querySelectorAll("[data-icon]")) {
    const url = "url(/icons/" + el.dataset.icon + ".svg)";
    if (el.style.getPropertyValue("--icon") !== url)
      el.style.setProperty("--icon", url);
    if (
      el.tagName === "BUTTON" &&
      el.title &&
      !el.textContent.trim() &&
      !el.hasAttribute("aria-label")
    )
      el.setAttribute("aria-label", el.title.split(" · ")[0]);
  }
}
export function openTab(tab) {
  for (const item of tab.parentElement.querySelectorAll('[role="tab"]')) {
    item.tabIndex = item === tab ? 0 : -1;
    item.setAttribute("aria-selected", String(item === tab));
    document.getElementById(item.getAttribute("aria-controls")).hidden =
      item !== tab;
  }
}
export function bindTabs() {
  for (const tab of document.querySelectorAll('[role="tab"]')) {
    tab.onclick = () => openTab(tab);
    tab.onkeydown = (e) => {
      if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(e.key)) return;
      e.stopPropagation();
      e.preventDefault();
      const other =
        e.key === "Home"
          ? tab.parentElement.firstElementChild
          : e.key === "End"
            ? tab.parentElement.lastElementChild
            : tab.nextElementSibling || tab.previousElementSibling;
      openTab(other);
      other.focus();
    };
  }
  for (const group of document.querySelectorAll(".panel-tabs"))
    openTab(group.querySelector('[aria-selected="true"]'));
  for (const button of document.querySelectorAll("#side-switch button")) {
    button.onclick = () => {
      for (const choice of document.querySelectorAll("#side-switch button"))
        held(choice, choice === button);
      document.body.classList.toggle(
        "inspect",
        button.getAttribute("aria-controls") === "inspector",
      );
    };
  }
}
export function showSide(side) {
  $('#side-switch [aria-controls="' + side + '"]').click();
}
export const isLive = (l, frame) => frame >= l.start && frame < l.end;
export function shots(layers) {
  const groups = new Map();
  for (const l of layers) {
    const id = l.shot ?? 0;
    if (!groups.has(id))
      groups.set(id, { shot: id, start: l.start, end: l.end, layers: [] });
    const group = groups.get(id);
    group.layers.push(l);
    group.start = Math.min(l.start, group.start);
    group.end = Math.max(l.end, group.end);
  }
  return [...groups.values()];
}
export function subject(layers, frame) {
  return (
    layers.find((l) => l.kind === "device" && l.visible && isLive(l, frame)) ??
    layers.find((l) => l.kind === "wave" && l.visible && isLive(l, frame)) ??
    layers.find((l) => l.visible && isLive(l, frame)) ??
    layers[0]
  );
}
