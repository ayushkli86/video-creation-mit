const FPS = 30;
const RECENTS_MAX = 8;
const recents = [];

const pad = (n) => String(n).padStart(2, "0");

export function formatTimecode(frame) {
  const f = Math.max(0, Math.floor(Number(frame) || 0));
  return [Math.floor(f / (FPS * 60)), Math.floor(f / FPS) % 60, f % FPS]
    .map(pad)
    .join(":");
}

function lastFrame(frames) {
  const total = Math.floor(Number(frames));
  return Number.isFinite(total) && total > 0 ? total - 1 : -1;
}

export function parseGoTo(query, frames) {
  const last = lastFrame(frames);
  if (last < 0) return null;
  const q = String(query ?? "").trim();
  if (!q) return null;

  let n = null;
  const frame = q.match(/^(?:f|frame\s+)?(\d+)$/i);
  if (frame) n = Number(frame[1]);
  else {
    const stamp = q.match(/^(\d{1,3}):(\d{2}):(\d{2})$/);
    if (!stamp) return null;
    const mm = Number(stamp[1]);
    const ss = Number(stamp[2]);
    const ff = Number(stamp[3]);
    if (ss > 59 || ff > 29) return null;
    n = mm * FPS * 60 + ss * FPS + ff;
  }
  if (!Number.isInteger(n) || n < 0 || n > last) return null;
  return n;
}

function boundary(text, i) {
  if (i <= 0) return true;
  const prev = text[i - 1];
  return (
    prev === " " || prev === "-" || prev === "_" || prev === "/" || prev === "."
  );
}

function scoreToken(token, text) {
  const t = String(text ?? "").toLowerCase();
  if (!token || !t) return -1;

  const sub = t.indexOf(token);
  if (sub !== -1) {
    let score = 220 + token.length * 6 - sub;
    if (sub === 0) score += 48;
    else if (boundary(t, sub)) score += 26;
    if (sub + token.length === t.length) score += 10;
    return score;
  }

  let score = 0;
  let from = 0;
  let first = -1;
  let prev = -2;
  let streak = 0;
  for (let qi = 0; qi < token.length; qi++) {
    const ch = token[qi];
    let found = -1;
    for (let i = from; i < t.length; i++) {
      if (t[i] !== ch) continue;
      if (found < 0) found = i;
      if (boundary(t, i)) {
        found = i;
        break;
      }
    }
    if (found < 0) return -1;
    if (first < 0) first = found;
    streak = found === prev + 1 ? streak + 1 : 1;
    score += 9 + streak * 7;
    if (boundary(t, found)) score += 12;
    prev = found;
    from = found + 1;
  }
  return score - first * 2 - Math.max(0, t.length - token.length);
}

export function fuzzyScore(query, text) {
  const tokens = String(query ?? "")
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (!tokens.length) return 0;
  let total = 0;
  for (const token of tokens) {
    const score = scoreToken(token, text);
    if (score < 0) return -1;
    total += score;
  }
  return total;
}

function commandScore(command, query) {
  const fields = [
    [command?.label, 1],
    [Array.isArray(command?.keywords) ? command.keywords.join(" ") : "", 0.9],
    [command?.group, 0.55],
    [command?.shortcut, 0.45],
    [command?.id, 0.35],
  ];
  let best = -1;
  for (const [text, weight] of fields) {
    if (!text) continue;
    const score = fuzzyScore(query, text);
    if (score >= 0) best = Math.max(best, score * weight);
  }
  return best;
}

export function searchCommands(commands, query) {
  const list = Array.isArray(commands) ? commands.filter(Boolean) : [];
  const q = String(query ?? "").trim();
  if (!q) return list.slice();
  return list
    .map((command, index) => ({
      command,
      index,
      score: commandScore(command, q),
    }))
    .filter((row) => row.score >= 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((row) => row.command);
}

function remember(id) {
  const i = recents.indexOf(id);
  if (i >= 0) recents.splice(i, 1);
  recents.unshift(id);
  if (recents.length > RECENTS_MAX) recents.pop();
}

function el(tag, cls, ...children) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  for (const child of children) {
    if (child == null || child === false) continue;
    node.append(
      child instanceof Node ? child : document.createTextNode(String(child)),
    );
  }
  return node;
}

function paintIcon(node, name) {
  const icon = String(name ?? "").trim();
  if (!icon) return;
  if (/^[a-z0-9-]+$/.test(icon)) {
    node.dataset.icon = icon;
    node.style.setProperty("--vc-palette-icon", "url(/icons/" + icon + ".svg)");
  } else {
    node.textContent = icon;
  }
}

function usable(commands) {
  return (Array.isArray(commands) ? commands : []).filter(
    (command) =>
      command &&
      command.id &&
      command.label &&
      typeof command.run === "function",
  );
}

let ui = null;

function ensureUi() {
  if (ui) return ui;

  const dialog = el("dialog", "vc-palette");
  dialog.setAttribute("aria-label", "Command palette");

  const shell = el("div", "vc-palette-shell");
  const head = el("div", "vc-palette-head");
  const title = el("h2", "vc-palette-title", "Commands");
  const now = el("p", "vc-palette-now");
  now.setAttribute("aria-live", "polite");
  const closeBtn = el("button", "vc-palette-close", "Close");
  closeBtn.type = "button";
  closeBtn.setAttribute("aria-label", "Close command palette");

  const form = el("form", "vc-palette-form");
  form.setAttribute("action", "");
  const label = el(
    "label",
    "vc-palette-label",
    "Search commands or go to a frame",
  );
  label.htmlFor = "vc-palette-query";
  const input = el("input", "vc-palette-input");
  input.id = "vc-palette-query";
  input.type = "search";
  input.autocomplete = "off";
  input.spellcheck = false;
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-expanded", "true");
  input.setAttribute("aria-controls", "vc-palette-list");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-label", "Search commands or go to a frame");

  const list = el("div", "vc-palette-list");
  list.id = "vc-palette-list";
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", "Command results");

  const status = el("p", "vc-palette-status");
  status.setAttribute("role", "status");

  const foot = el("div", "vc-palette-foot");
  foot.append(
    el("span", "", "↑↓ Select"),
    el("span", "", "Enter Run"),
    el("span", "", "Esc Close"),
    el("span", "vc-palette-foot-hint", "Frame or MM:SS:ff to go"),
  );

  head.append(title, now, closeBtn);
  form.append(label, input);
  shell.append(head, form, list, status, foot);
  dialog.append(shell);
  document.body.append(dialog);

  ui = {
    dialog,
    input,
    list,
    now,
    status,
    closeBtn,
    state: null,
    rows: [],
    active: 0,
  };

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    runActive();
  });
  input.addEventListener("input", () => render());
  dialog.addEventListener("keydown", onKey);
  closeBtn.addEventListener("click", closePalette);
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) closePalette();
  });
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    closePalette();
  });
  dialog.addEventListener("close", () => {
    ui.input.value = "";
    ui.rows = [];
  });

  return ui;
}

function closePalette() {
  if (ui?.dialog.open) ui.dialog.close();
}

function onKey(event) {
  if (!ui?.dialog.open) return;
  if (
    event.target === ui.closeBtn &&
    (event.key === "Enter" || event.key === " ")
  )
    return;
  if (event.key === "ArrowDown") {
    event.preventDefault();
    move(1);
  } else if (event.key === "ArrowUp") {
    event.preventDefault();
    move(-1);
  } else if (event.key === "Enter") {
    event.preventDefault();
    runActive();
  } else if (event.key === "Escape") {
    event.preventDefault();
    closePalette();
  }
}

function move(delta) {
  if (!ui.rows.length) return;
  setActive((ui.active + delta + ui.rows.length) % ui.rows.length);
}

function setActive(index) {
  if (!ui.rows.length) {
    ui.active = 0;
    ui.input.removeAttribute("aria-activedescendant");
    return;
  }
  ui.active = Math.max(0, Math.min(index, ui.rows.length - 1));
  ui.rows.forEach((row, i) => {
    const on = i === ui.active;
    row.node.setAttribute("aria-selected", on ? "true" : "false");
    row.node.classList.toggle("is-active", on);
  });
  const current = ui.rows[ui.active].node;
  ui.input.setAttribute("aria-activedescendant", current.id);
  current.scrollIntoView({ block: "nearest" });
}

function runActive() {
  const row = ui.rows[ui.active];
  if (!row) return;
  const { seek } = ui.state;
  closePalette();
  if (row.kind === "goto") seek(row.frame);
  else {
    remember(row.command.id);
    row.command.run();
  }
}

function optionNode(row, index) {
  const node = el("div", "vc-palette-item");
  node.id = "vc-palette-opt-" + index;
  node.setAttribute("role", "option");
  node.tabIndex = -1;

  const icon = el("span", "vc-palette-icon");
  icon.setAttribute("aria-hidden", "true");
  if (row.kind === "goto") icon.dataset.goto = "1";
  else paintIcon(icon, row.command.icon);

  const text = el("span", "vc-palette-copy");
  const label = el(
    "span",
    "vc-palette-label-text",
    row.kind === "goto" ? row.label : row.command.label,
  );
  text.append(label);
  if (row.kind === "goto") {
    text.append(el("span", "vc-palette-group", "Go to"));
  } else if (row.command.group) {
    text.append(el("span", "vc-palette-group", row.command.group));
  }

  node.append(icon, text);
  if (row.kind !== "goto" && row.command.shortcut) {
    node.append(el("kbd", "vc-palette-shortcut", row.command.shortcut));
  } else if (row.kind === "goto") {
    node.append(el("kbd", "vc-palette-shortcut", formatTimecode(row.frame)));
  }

  node.addEventListener("mouseenter", () => setActive(index));
  node.addEventListener("click", () => {
    setActive(index);
    runActive();
  });
  return node;
}

function grouped(commands) {
  const recentIds = recents.filter((id) =>
    commands.some((command) => command.id === id),
  );
  const recentSet = new Set(recentIds);
  const blocks = [];
  if (recentIds.length) {
    blocks.push({
      group: "Recent",
      commands: recentIds
        .map((id) => commands.find((command) => command.id === id))
        .filter(Boolean),
    });
  }
  const seen = new Set();
  for (const command of commands) {
    if (recentSet.has(command.id)) continue;
    const group = command.group || "Commands";
    if (!seen.has(group)) {
      seen.add(group);
      blocks.push({ group, commands: [] });
    }
    blocks.find((block) => block.group === group).commands.push(command);
  }
  return blocks;
}

function render() {
  const { commands, frame, frames } = ui.state;
  const query = ui.input.value;
  const target = parseGoTo(query, frames);
  const matches = searchCommands(commands, query);
  const rows = [];

  ui.now.textContent =
    "Frame " +
    frame +
    " · " +
    formatTimecode(frame) +
    " / " +
    frames +
    " · " +
    formatTimecode(Math.max(0, frames - 1));

  if (target != null) {
    rows.push({
      kind: "goto",
      frame: target,
      label: "Go to frame " + target + " · " + formatTimecode(target),
    });
  }

  const searching = Boolean(query.trim());
  if (!searching) {
    for (const block of grouped(commands)) {
      rows.push({ kind: "group", group: block.group });
      for (const command of block.commands)
        rows.push({ kind: "command", command });
    }
  } else {
    for (const command of matches) rows.push({ kind: "command", command });
  }

  const selectable = rows.filter((row) => row.kind !== "group");
  ui.list.replaceChildren();
  ui.rows = [];

  if (!selectable.length) {
    const empty = query.trim()
      ? "No matching commands. Try a name, or a frame / MM:SS:ff inside this source."
      : "No commands available.";
    ui.status.textContent = empty;
    ui.status.hidden = false;
    ui.input.removeAttribute("aria-activedescendant");
    return;
  }

  ui.status.hidden = true;
  ui.status.textContent =
    selectable.length + (selectable.length === 1 ? " result" : " results");

  let index = 0;
  for (const row of rows) {
    if (row.kind === "group") {
      ui.list.append(el("div", "vc-palette-section", row.group));
      continue;
    }
    const node = optionNode(row, index);
    ui.list.append(node);
    ui.rows.push({ ...row, node });
    index += 1;
  }
  setActive(0);
}

export function openPalette({ commands, frame, frames, seek } = {}) {
  if (typeof document === "undefined")
    throw Error("openPalette needs a document.");
  if (typeof seek !== "function") throw Error("openPalette needs seek(frame).");

  const total = Math.max(0, Math.floor(Number(frames) || 0));
  const current = Math.max(
    0,
    Math.min(Math.floor(Number(frame) || 0), Math.max(0, total - 1)),
  );
  const view = ensureUi();
  view.state = {
    commands: usable(commands),
    frame: current,
    frames: total,
    seek,
  };
  view.input.value = "";
  render();
  if (!view.dialog.open) view.dialog.showModal();
  view.input.focus();
  return { close: closePalette };
}
