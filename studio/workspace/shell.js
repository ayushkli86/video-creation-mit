import {
  $,
  el,
  button,
  icon,
  logo,
  projectName,
  networks,
  notify,
  report,
  api,
  modal,
  actions,
  close as closeDialog,
} from "../episodes/ui.js";
import { openPalette } from "./palette.js";
import * as local from "./options.js";

const features = [
  ["ideas", "Ideas & storyboard", "notebook-pen", "Plan"],
  ["storyboard", "Script to video", "clapperboard", "Plan"],
  ["brand", "Brand kit", "swatch-book", "Plan"],
  ["rights", "Assets & rights", "badge-check", "Plan"],
  ["speech", "Openings & pauses", "audio-lines", "Edit"],
  ["motion", "Motion curves", "spline", "Edit"],
  ["intervals", "Cuts & locks", "scissors", "Edit"],
  ["copy", "Social copy", "letter-text", "Edit"],
  ["notes", "Review notes", "message-square", "Edit"],
  ["accounts", "Channel profiles", "panels-top-left", "Delivery"],
  ["calendar", "Calendar", "calendar-days", "Delivery"],
  ["rehearsal", "Delivery rehearsal", "send", "Delivery"],
  ["results", "Results", "chart-no-axes-column", "Delivery"],
  ["activity", "Activity", "history", "Workspace"],
  ["portable", "Project transfer", "archive", "Workspace", true],
  ["ai", "Agents & API", "plug", "Workspace"],
  ["costs", "Cost model", "calculator", "Workspace", true],
  ["settings", "Settings", "settings-2", "Workspace"],
];

export async function request(path, data, signal) {
  const res = await fetch(
    "/api/workspace" + path,
    data
      ? {
          signal,
          method: "POST",
          headers: { "x-studio": "1" },
          body: JSON.stringify(data),
        }
      : { signal },
  );
  const result = await res.json();
  if (!res.ok)
    throw Object.assign(Error(result.error || "Tool unavailable."), {
      status: res.status,
    });
  return result;
}

const pref = (key, value) => {
  const name = "vc-pref-" + key;
  if (value !== undefined) localStorage.setItem(name, String(value));
  const raw = localStorage.getItem(name);
  return raw === null ? key !== "guides" : raw === "true";
};

export function workspace({
  session,
  player,
  getChannel,
  selectChannel,
  catalog,
  tab,
  refresh,
  access,
  proposals,
}) {
  let active = null,
    opener = null,
    turn = 0;
  let notes = [],
    markers = "",
    notesTurn = 0;
  const root = $("workspace"),
    nav = $("workspace-nav");
  const isOwner = access.role === "owner";
  const available = features.filter(
    ([name, , , , restricted]) =>
      (!restricted || isOwner) &&
      (name !== "storyboard" || access.role !== "reviewer"),
  );
  const picker = $("tool-picker");
  let group;
  for (const [key, name, glyph, section] of available) {
    if (group?.label !== section) {
      nav.append(el("h2", "", section));
      group = el("optgroup");
      group.label = section;
      picker.append(group);
    }
    group.append(new Option(name, key));
    const link = button(name, () => open(key), "tool-nav", glyph);
    link.dataset.name = key;
    nav.append(link);
  }
  picker.onchange = () => {
    const key = picker.value;
    // Keep the original label while a pending edit is being confirmed.
    picker.value = active.key;
    open(key);
  };
  function preference(key, value) {
    const checked = pref(key, value);
    if (key === "guides") {
      $("safe-overlay").hidden = !checked;
      $("safe-toggle").setAttribute("aria-pressed", String(checked));
    }
    if (key === "ambient") $("stage").classList.toggle("ambient", checked);
    if (key === "pins") $("pins").hidden = !checked;
    return checked;
  }
  for (const key of ["guides", "ambient", "pins"]) preference(key);
  $("safe-toggle").addEventListener("click", () =>
    pref("guides", !$("safe-overlay").hidden),
  );

  function revealTool() {
    const item = nav.querySelector("[aria-current]");
    if (item && nav.clientHeight)
      item.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  // The grouped picker takes the place of the sidebar on small screens.
  new ResizeObserver(revealTool).observe(nav);
  function highlight(key) {
    const desc = available.find(([name]) => name === key);
    const top =
      desc?.[3] === "Plan"
        ? "ideas"
        : key === "results"
          ? "results"
          : desc?.[3] === "Delivery"
            ? "calendar"
            : key
              ? null
              : "studio";
    for (const node of document.querySelectorAll("#modes button")) {
      if ((node.dataset.tool ?? "studio") === top)
        node.setAttribute("aria-current", "page");
      else node.removeAttribute("aria-current");
    }
    for (const node of document.querySelectorAll("#instruments [data-tool]")) {
      if (node.dataset.tool === key) node.setAttribute("aria-current", "page");
      else node.removeAttribute("aria-current");
    }
    $("media").title = key
      ? "Return to episode library"
      : "Toggle episode library";
    $("media").setAttribute(
      "aria-pressed",
      String(!key && !document.body.classList.contains("library-hidden")),
    );
    for (const n of nav.querySelectorAll("button")) {
      if (n.dataset.name === key) n.setAttribute("aria-current", "page");
      else n.removeAttribute("aria-current");
    }
    if (key) {
      picker.value = key;
      revealTool();
    }
  }
  function confirmLeave(callback) {
    if (!active?.dirty) return false;
    modal(
      active.key === "motion" ? "Leave motion editing?" : "Leave this tool?",
      el(
        "p",
        "",
        active.key === "motion"
          ? "This path has unsaved edits. Apply the keys or save a proposal before leaving to keep them."
          : "You have unsaved edits in this view.",
      ),
      actions(
        button(
          "Discard edits",
          () => {
            active.dirty = false;
            closeDialog();
            callback();
          },
          "danger",
        ),
        button("Keep editing", closeDialog, "primary"),
      ),
    );
    return true;
  }
  window.addEventListener("beforeunload", (e) => {
    if (active?.dirty) {
      e.preventDefault();
      e.returnValue = true;
    }
  });
  function close() {
    if (confirmLeave(close)) return;
    turn++;
    if (!active) return;
    const last = active.key;
    $("episode-name").disabled = access.role === "reviewer";
    active.controller.abort();
    active = null;
    document.body.classList.remove("tool-open");
    root.hidden = true;
    $("workspace-panel").replaceChildren();
    highlight(null);
    if (last === "notes") loadNotes();
    const back =
      opener?.isConnected &&
      opener.getClientRects().length &&
      opener !== document.body
        ? opener
        : $("channel-title");
    back.focus({ preventScroll: true });
    refresh();
  }
  async function open(key, point) {
    const feature = available.find(([id]) => id === key);
    if (!feature)
      return notify("This tool is unavailable for your role.", true);
    if (!session.episode) return notify("Open an episode first.");
    if (confirmLeave(() => open(key, point))) return;
    const id = ++turn;
    if (document.fullscreenElement) await document.exitFullscreen();
    player.pause();
    player.cancelDrag();
    catalog.rail(false);
    await session.ready();
    if (turn !== id || $("dialog").open) return;
    if (!active) opener = document.activeElement;
    active?.controller.abort();
    const controller = new AbortController();
    const { signal } = controller;
    active = { key, controller };
    $("episode-name").disabled = true;
    document.body.classList.add("tool-open");
    root.hidden = false;
    const channel =
      key === "accounts" && Object.hasOwn(networks, point?.channel)
        ? point.channel
        : getChannel();
    const host = el("div", "tool-body");
    host.dataset.panel = key;
    const showHeading = (target = channel) => {
      const ep = session.episode;
      const dest = ep.outputs[target];
      const project = projectName(ep.name, "tool-project");
      const badge = el("span", "tool-version", "r" + ep.revision);
      badge.title = "Saved revision " + ep.revision;
      const state = icon(
        el("span", "tool-state", dest.approved ? "Approved" : "Draft"),
        dest.approved ? "circle-check" : "circle-dashed",
      );
      state.classList.toggle("approved", Boolean(dest.approved));
      $("tool-group").replaceChildren(
        project,
        badge,
        el("span", "tool-destination", logo(el("i"), target), networks[target]),
        state,
      );
    };
    showHeading();
    $("tool-title").textContent = feature[1];
    $("workspace-panel").replaceChildren(host);
    $("workspace-scroll").scrollTop = 0;
    $("tool-title").focus({ preventScroll: true });
    highlight(key);
    const ctx = {
      episode: session.episode,
      role: access.role,
      mode: access.mode,
      channel,
      frame: player.frame,
      point,
      signal,
      notify,
      open,
      close,
      showHeading,
      hasSpeech: catalog.hasSpeech,
      preference,
      setDirty(value) {
        if (!signal.aborted) active.dirty = value;
      },
      reviewSaved() {
        if (signal.aborted || confirmLeave(ctx.reviewSaved)) return;
        close();
        $("review-status").click();
      },
      async reviewProposal(id) {
        if (signal.aborted) return;
        close();
        tab("review");
        await proposals.inspect({ id, episodeId: ctx.episode.id });
        await proposals.refresh();
      },
      async propose(changes, reason, { adaptation = false } = {}) {
        if (signal.aborted || ctx.episode !== session.episode)
          throw Error("Refresh the episode before proposing motion.");
        const { id, revision, outputs } = ctx.episode;
        const scope = adaptation
          ? { kind: "adaptation", allowDurationChange: false }
          : { limit: Math.max(1, outputs[channel].titleFrames) };
        const proposal = await api("/" + id + "/proposals", {
          revision,
          channel,
          changes,
          reason,
          ...scope,
        });
        if (signal.aborted) return;
        active.dirty = false;
        close();
        tab("review");
        await proposals.inspect(proposal);
        await proposals.refresh();
      },
      seek(frame) {
        if (confirmLeave(() => ctx.seek(frame))) return;
        close();
        player.seek(frame);
      },
      mediaRestored() {
        if (!signal.aborted) {
          player.reload();
          catalog.draw();
        }
      },
      notebook() {
        const { id, revision } = ctx.episode;
        return request(
          "/ideas",
          { id, revision, action: "read", input: {} },
          signal,
        );
      },
      imported(ep, message) {
        if (!signal.aborted) {
          close();
          session.open(ep);
          history.replaceState(null, "", "#" + ep.id);
        } else catalog.register(ep);
        notify(message ?? ep.name + " restored as a separate episode.");
      },
      async request(action = "read", input = {}) {
        const { id, revision } = ctx.episode;
        try {
          const data = await request(
            "/" + key,
            { id, revision, action, input },
            action === "read" ? signal : undefined,
          );
          if (signal.aborted)
            throw new DOMException("Tool closed", "AbortError");
          return data;
        } catch (error) {
          if (
            !signal.aborted &&
            error.status === 409 &&
            !$("conflict-banner")
          ) {
            const banner = el(
              "div",
              "ws-warning ws-row",
              "This view has changed. Copy unsaved text before refreshing.",
              button(
                "Reload latest",
                async () => {
                  try {
                    const ep = await api("/" + id);
                    if (!signal.aborted) {
                      if (ep.revision !== revision) session.open(ep);
                      await open(key);
                    }
                  } catch (error) {
                    report(error);
                  }
                },
                "surface",
                "refresh-cw",
              ),
            );
            banner.id = "conflict-banner";
            $("workspace-panel").prepend(banner);
            $("workspace-scroll").scrollTop = 0;
          }
          throw error;
        }
      },
      async edit(operations) {
        if (signal.aborted) return null;
        if (ctx.episode !== session.episode) {
          notify("Reopen the tool to review the latest revision.", true);
          return null;
        }
        const next = await session.commit(operations);
        if (next && !signal.aborted) {
          ctx.episode = next;
          showHeading();
        }
        return next ?? null;
      },
    };
    host.append(el("progress"));
    try {
      const mount = Object.hasOwn(local, key)
        ? local[key]
        : (await import("./" + key + ".js")).mount;
      if (!signal.aborted) await mount(host, ctx);
    } catch (error) {
      if (signal.aborted) return;
      host.replaceChildren(
        el("p", "ws-error", error.message),
        button("Try again", () => open(key), "surface", "refresh-cw"),
      );
    }
  }

  function paintNotes(frame) {
    const ep = session.episode;
    if (!ep) return;
    const visible = notes.filter(
      (n) =>
        !n.resolved &&
        n.channel === getChannel() &&
        n.start <= frame &&
        n.end > frame,
    );
    const mark = visible
      .map((n) => n.id + "-" + n.revision + "-" + ep.revision)
      .join();
    if (mark === markers) return;
    markers = mark;
    $("pins").replaceChildren(
      ...visible.map((n, i) => {
        const pin = button(
          String(i + 1),
          () => open("notes", { x: n.x, y: n.y }),
          "note-pin",
        );
        pin.title = n.text;
        pin.setAttribute(
          "aria-label",
          "Review note " + (i + 1) + " · " + n.text,
        );
        pin.classList.toggle("old", n.revision !== ep.revision);
        pin.style.left = n.x * 100 + "%";
        pin.style.top = n.y * 100 + "%";
        return pin;
      }),
    );
  }
  async function loadNotes() {
    const ep = session.episode;
    if (!ep) return;
    const seq = ++notesTurn;
    try {
      const data = await request("/notes", {
        action: "read",
        id: ep.id,
        revision: ep.revision,
        input: {},
      });
      if (seq === notesTurn && ep === session.episode) {
        notes = data.notes;
        paintNotes(player.frame);
      }
    } catch (error) {
      if (error.status !== 409 && seq === notesTurn) report(error);
    }
  }
  function palette() {
    player.pause();
    const commands = available.map(([id, label, icon, group]) => ({
      id,
      label,
      group,
      icon,
      run: () => open(id),
    }));
    const studio = (label, glyph, run, shortcut) =>
      commands.push({
        id: "studio-" + label,
        label,
        icon: glyph,
        group: "Studio",
        shortcut,
        run: () => {
          if (
            confirmLeave(() => {
              close();
              run();
            })
          )
            return;
          close();
          run();
        },
      });
    studio("Return to studio", "panels-top-left", () => {});
    if (access.role !== "reviewer") {
      studio("Choose a recording", "folder-open", () => $("import").click());
      studio("Plan a recording", "notebook-pen", () => $("plan").click());
    }
    studio(
      document.body.classList.contains("compact-timeline")
        ? "Expand timeline"
        : "Review picture",
      "panel-bottom-close",
      () => $("focus-mode").click(),
      "Shift F",
    );
    studio("Preview posts", "smartphone", () => $("delivery-preview").click());
    studio("Compare revisions", "columns-2", () => {
      tab("review");
      if (!$("stage").classList.contains("comparing")) $("compare").click();
    });
    studio("Edit captions", "captions", () => tab("captions"));
    studio("Prepare an MCP prompt", "plug", () => $("agent").click());
    studio("Pin a note", "message-square-plus", () => $("annotate").click());
    if (isOwner) studio("Export video", "download", () => $("export").click());
    for (const [id, name] of Object.entries(networks))
      studio("Switch to " + name, "monitor-play", () => selectChannel(id));
    openPalette({
      commands,
      frame: player.frame,
      frames: session.episode?.source.frames ?? 0,
      seek: (f) => {
        if (
          confirmLeave(() => {
            close();
            player.seek(f);
          })
        )
          return;
        close();
        player.seek(f);
      },
    });
  }
  $("commands").onclick = palette;
  $("find-tool").onclick = () => {
    catalog.rail(false);
    palette();
  };
  $("home-mode").onclick = $("return-studio").onclick = close;
  $("media").onclick = () => {
    if (active) {
      if (confirmLeave($("media").onclick)) return;
      document.body.classList.remove("library-hidden");
      return close();
    }
    if (innerWidth <= 1050) return catalog.rail(true);
    const hidden = document.body.classList.toggle("library-hidden");
    $("media").setAttribute("aria-pressed", String(!hidden));
  };
  document
    .querySelectorAll("[data-tool]")
    .forEach((node) => (node.onclick = () => open(node.dataset.tool)));
  document.addEventListener("keydown", (event) => {
    if ($("dialog").open || event.defaultPrevented) return;
    if (event.key.toLowerCase() === "k" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      palette();
    }
    if (
      event.key === "Escape" &&
      active &&
      !document.querySelector("dialog[open]")
    ) {
      event.preventDefault();
      close();
    }
  });
  return {
    open,
    close,
    paintNotes,
    loadNotes,
    get active() {
      return Boolean(active);
    },
    get dirty() {
      return Boolean(active?.dirty);
    },
  };
}
