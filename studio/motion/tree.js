import {
  $,
  esc,
  tones,
  icons,
  names,
  openTab,
  refreshIcons,
  shots,
  subject,
  showSide,
} from "./ui.js";
import { deviceParts } from "./device.js";

export function layerTree({ read, focus, commit, add }) {
  const panel = $("#layers"),
    search = $("#filter input"),
    closed = new Set();
  function draw() {
    const { p, selected, part, editable } = read();
    const query = search.value.trim().toLowerCase();
    const match = (s) => s.toLowerCase().includes(query);
    function row({
      icon,
      label,
      tone,
      depth,
      tip = label,
      id = "",
      piece = "",
      folder,
      active = false,
      shown,
      detail = false,
    }) {
      const collapsed = closed.has(folder) && !query;
      const title = esc(tip);
      const caret = folder
        ? '<button class="caret" data-folder="' +
          folder +
          '" data-icon="' +
          (collapsed ? "chevron-right" : "chevron-down") +
          '" aria-expanded="' +
          !collapsed +
          '" title="' +
          (collapsed ? "Expand " : "Collapse ") +
          title +
          '"></button>'
        : "";
      const vis =
        shown === undefined
          ? ""
          : '<button class="visibility" ' +
            (editable ? "" : "disabled") +
            ' aria-label="' +
            (shown ? "Hide " : "Show ") +
            title +
            '" title="Toggle visibility" data-icon="' +
            (shown ? "eye" : "eye-off") +
            '"></button>';
      return (
        '<div class="row' +
        (active ? " active" : "") +
        (detail ? " child-selected" : "") +
        (shown === false ? " muted" : "") +
        '" style="--depth:' +
        depth +
        ";--tone:" +
        tone +
        (shown === undefined ? '" data-subject="' : '" data-id="') +
        id +
        '" data-piece="' +
        piece +
        '">' +
        caret +
        '<button class="select-layer" aria-pressed="' +
        active +
        '" data-icon="' +
        icon +
        '" title="' +
        title +
        '"><span>' +
        esc(label) +
        "</span></button>" +
        vis +
        "</div>"
      );
    }
    let html = "";
    for (const group of shots(p.layers)) {
      const title = "Shot " + group.shot,
        folder = "shot-" + group.shot;
      let body = "";
      for (const l of group.layers) {
        const { id, kind } = l;
        const parts = kind === "device" ? deviceParts(l) : [];
        const hit =
          match(l.name) || match(names[kind]) || (group.shot && match(title));
        if (!hit && !parts.some(([, name, , tip]) => match(name) || match(tip)))
          continue;
        const nest = !!group.shot ? 1 : 0;
        const active = selected === id;
        const open = parts.length && (!closed.has(id) || query);
        const rowBody = row({
          id,
          icon: icons[kind],
          tone: tones[kind],
          label: l.name,
          tip: l.name,
          depth: parts.length ? nest : 0,
          shown: l.visible,
          active: active && (!pieceExists(parts, part) || !open),
          folder: parts.length ? id : null,
        });
        if (!open) {
          body += rowBody;
          continue;
        }
        body +=
          '<div class="layer-family' +
          (active && !part ? " picked" : "") +
          '">' +
          rowBody;
        for (const [key, name, icon, tip, parent] of parts) {
          if (parent && closed.has(id + "-" + parent) && !query) continue;
          if (
            !hit &&
            !match(name) &&
            !match(tip) &&
            !parts.some(
              ([, child, , label, boss]) =>
                boss === key && (match(child) || match(label)),
            )
          )
            continue;
          const folder = parts.some((entry) => entry[4] === key)
            ? id + "-" + key
            : null;
          const tone =
            icon === "type"
              ? tones.text
              : icon === "spline" || icon === "circle"
                ? tones.disc
                : tones.device;
          body += row({
            id,
            icon,
            label: name,
            tone,
            tip,
            depth: nest + (["bars", "goal"].includes(key) ? 2 : 1),
            piece: key,
            folder,
            shown: !l.hiddenParts.includes(key),
            active: active && part === key,
            detail: active && !!part && part === parent,
          });
        }
        body += "</div>";
      }
      if (!body) continue;
      if (group.shot)
        html += row({
          id: subject(group.layers, group.start)?.id,
          icon: "group",
          tone: tones.device,
          label: title,
          depth: 0,
          folder,
        });
      if (!closed.has(folder) || query) html += body;
    }
    panel.innerHTML =
      html ||
      '<p class="empty">' +
        (query ? "No matching layers." : "Add a layer to begin.") +
        "</p>";
    refreshIcons(panel);
    const assets = $("#assets");
    const videos = p.layers.filter(
      (l, i, layers) =>
        l.kind === "video" &&
        layers.findIndex((o) => o.asset === l.asset) === i,
    );
    assets.innerHTML =
      '<div class="asset-section">Media</div>' +
      videos
        .map(
          (l) =>
            '<button class="media-item" data-media="' +
            l.id +
            '"><img alt="" src="/' +
            l.asset +
            "/" +
            (l.offset + 1) +
            '.jpg"><span>' +
            esc(l.name) +
            "</span></button>",
        )
        .join("") +
      '<button class="import-media" data-add="video" data-icon="image-plus">Import video</button><div class="asset-section">Components</div>' +
      ["device", "wave", "rectangle", "disc", "grid", "text", "shade"]
        .map(
          (kind) =>
            '<button data-icon="' +
            icons[kind] +
            '" data-add="' +
            kind +
            '">' +
            names[kind] +
            "</button>",
        )
        .join("");
    if (!editable)
      for (const button of assets.querySelectorAll("button"))
        button.disabled = true;
    refreshIcons(assets);
  }
  function pieceExists(parts, part) {
    return parts.some(([name]) => name === part);
  }
  $("#assets").onclick = (e) => {
    const button = e.target.closest("button");
    if (!button) return;
    const { p, busy, editable } = read();
    if (busy || !editable) return;
    const media = p.layers.find((l) => l.id === button.dataset.media);
    add(button.dataset.add ?? "video", media);
  };
  panel.onclick = (e) => {
    const row = e.target.closest(".row");
    const { p, busy, editable } = read();
    if (!row || busy) return;
    const id = row.dataset.id ?? row.dataset.subject,
      key = row.dataset.piece;
    const folder = e.target.closest("[data-folder]")?.dataset.folder;
    if (folder) {
      closed.has(folder) ? closed.delete(folder) : closed.add(folder);
      draw();
      return;
    }
    const l = p.layers.find((layer) => layer.id === id);
    if (!l) return;
    if (e.target.closest(".visibility") && editable) {
      if (key) {
        const hidden = new Set(l.hiddenParts);
        hidden.has(key) ? hidden.delete(key) : hidden.add(key);
        l.hiddenParts = [...hidden];
      } else l.visible = !l.visible;
      commit();
      return;
    }
    focus(l, key);
  };
  $("#find-layer").onclick = () => {
    showSide("stack");
    openTab($("#file-tab"));
    $("#filter").hidden = false;
    search.focus();
    search.select();
  };
  $("#clear-filter").onclick = () => {
    search.value = "";
    $("#filter").hidden = true;
    draw();
    $("#find-layer").focus();
  };
  search.oninput = draw;
  search.onkeydown = (e) => {
    if (e.key === "Escape") $("#clear-filter").click();
    if (e.key === "Enter")
      panel
        .querySelector(
          ".row:not(:has(.caret)) .select-layer, .layer-family .select-layer",
        )
        ?.click();
  };
  return {
    draw,
    reveal() {
      const row = panel.querySelector(".row.active");
      if (!row) return;
      const box = panel.getBoundingClientRect(),
        at = row.getBoundingClientRect();
      if (at.top < box.top || at.bottom > box.bottom)
        panel.scrollTop += at.top - box.top - box.height / 2;
    },
  };
}
