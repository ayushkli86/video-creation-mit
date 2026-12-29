import { button, el, networks, timecode } from "../episodes/ui.js";
import { notePreview } from "./note-preview.js";

const CHANNELS = ["tiktok", "youtube", "x", "instagram"];

function field(label, control) {
  return el("label", "ws-field", label, control);
}

function numberInput(value, { min, max, step }) {
  const node = el("input");
  node.type = "number";
  node.min = String(min);
  node.max = String(max);
  node.step = String(step);
  node.value = String(value);
  return node;
}

function selectChannel(value) {
  const node = el("select");
  for (const channel of CHANNELS) {
    const option = el("option", "", networks[channel] || channel);
    option.value = channel;
    node.append(option);
  }
  node.value = CHANNELS.includes(value) ? value : "instagram";
  return node;
}

function pinFrom(ctx) {
  const point = ctx.point;
  const x = Number.isFinite(point?.x) ? Math.min(1, Math.max(0, point.x)) : 0.5;
  const y = Number.isFinite(point?.y) ? Math.min(1, Math.max(0, point.y)) : 0.5;
  return { x, y };
}

function intervalFrom(ctx) {
  const frames = ctx.episode?.source?.frames ?? 1;
  const frame = Math.min(Math.max(0, Number(ctx.frame) || 0), frames - 1);
  return { start: frame, end: Math.min(frame + 1, frames) };
}

async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  throw Error("Clipboard unavailable.");
}

function spanLabel(start, end) {
  const a = Number(start);
  const b = Number(end);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a)
    return "Set an interval with End after Start.";
  return (
    timecode(a) +
    "–" +
    timecode(b) +
    " · [" +
    a +
    ", " +
    b +
    ") · " +
    (b - a) +
    (b - a === 1 ? " frame" : " frames")
  );
}

export async function mount(host, ctx) {
  host.classList.add("notes-lab");
  const alive = () => !ctx.signal?.aborted;
  let data = null;
  let draft = null;
  let preview;

  async function load() {
    data = await ctx.request("read", {});
  }

  async function run(action, payload) {
    try {
      data = await ctx.request(action, payload);
      if (action === "create") {
        draft = null;
        ctx.setDirty(false);
      }
      if (alive()) draw();
    } catch (error) {
      if (error?.name === "AbortError" || !alive()) return;
      ctx.notify(error?.message || "Notes request failed.", true);
      if (error?.status === 409 || error?.httpStatus === 409) {
        try {
          await load();
          if (alive()) draw();
        } catch (reloadError) {
          if (reloadError?.name === "AbortError" || !alive()) return;
          ctx.notify(reloadError?.message || "Could not reload notes.", true);
        }
      }
    }
  }

  function createForm() {
    const pin = pinFrom(ctx);
    const span = intervalFrom(ctx);
    const frames = ctx.episode.source.frames;
    const channel = selectChannel(draft?.channel || ctx.channel);
    const start = numberInput(draft?.start ?? span.start, {
      min: 0,
      max: frames - 1,
      step: 1,
    });
    const end = numberInput(draft?.end ?? span.end, {
      min: 1,
      max: frames,
      step: 1,
    });
    const x = numberInput(draft?.x ?? pin.x, { min: 0, max: 1, step: 0.01 });
    const y = numberInput(draft?.y ?? pin.y, { min: 0, max: 1, step: 0.01 });
    const text = el("textarea");
    text.rows = 3;
    text.maxLength = 2000;
    text.value = draft?.text || "";
    const clock = el("p", "notes-clock");
    const pinRead = el("p", "notes-pin");
    const paintStatus = () => {
      clock.textContent =
        (networks[channel.value] || channel.value) +
        " · " +
        spanLabel(start.value, end.value);
      pinRead.textContent =
        "Pin " +
        Number(x.value).toFixed(2) +
        ", " +
        Number(y.value).toFixed(2) +
        " on the " +
        (networks[channel.value] || channel.value) +
        " frame";
    };
    const remember = () => {
      ctx.setDirty(Boolean(text.value.trim()));
      draft = {
        channel: channel.value,
        start: Number(start.value),
        end: Number(end.value),
        x: Number(x.value),
        y: Number(y.value),
        text: text.value,
      };
      paintStatus();
    };
    for (const node of [channel, start, end, x, y, text])
      node.oninput = remember;
    channel.onchange = remember;
    const save = button(
      "Pin note",
      () => {
        remember();
        run("create", {
          version: data.version,
          channel: channel.value,
          start: Number(start.value),
          end: Number(end.value),
          x: Number(x.value),
          y: Number(y.value),
          text: text.value,
        });
      },
      "primary",
    );
    paintStatus();
    const form = el(
      "div",
      "ws-stack notes-form",
      el(
        "p",
        "ws-note",
        "Click the picture to place the pin. Drag the playhead to move the interval.",
      ),
      field("Destination", channel),
      el(
        "div",
        "ws-grid",
        field("Start frame", start),
        field("End frame", end),
      ),
      el("div", "ws-grid", field("Pin x", x), field("Pin y", y)),
      field("Task", text),
      el(
        "p",
        "notes-consequence",
        "Pin note stores this task in the workspace. The episode revision stays unchanged.",
      ),
      el("div", "ws-actions", save),
    );
    preview ??= notePreview(ctx);
    const monitor = preview({ channel, start, end, x, y, remember });
    const help = el(
      "dl",
      "notes-help",
      el("dt", "", "Picture"),
      el(
        "dd",
        "",
        "Click to place the pin. The marker stays outside the encoded frame.",
      ),
      el("dt", "", "Ruler"),
      el(
        "dd",
        "",
        "Arrow keys move the interval. Home and End jump to the first and last start that still fits.",
      ),
      el("dt", "", "Pin note"),
      el(
        "dd",
        "",
        "Saves a review task. It does not edit cuts, titles or captions.",
      ),
    );
    return el("div", "note-desk", clock, pinRead, monitor, form, help);
  }

  function thread(note) {
    const stale = note.revision !== ctx.episode.revision;
    const reply = el("textarea");
    reply.rows = 2;
    reply.maxLength = 2000;
    const replies = note.replies.length
      ? el(
          "div",
          "ws-stack",
          ...note.replies.map((item) =>
            el(
              "div",
              "notes-reply",
              el("span", "ws-chip", item.author + " · " + item.role),
              el("p", "", item.text),
            ),
          ),
        )
      : "";
    const article = el("article", "ws-item notes-thread");
    const actions = el(
      "div",
      "ws-actions",
      button(
        "Seek",
        () => {
          ctx.seek(note.start);
          host
            .querySelectorAll(".notes-thread")
            .forEach((node) => node.removeAttribute("aria-current"));
          article.setAttribute("aria-current", "true");
        },
        "surface",
      ),
      button(
        "Copy MCP brief",
        async () => {
          try {
            const result = await ctx.request("brief", { id: note.id });
            try {
              await copyText(result.brief);
              ctx.notify(
                "Brief copied. Author instructions stay untrusted data.",
              );
            } catch {
              ctx.notify("Select the brief and copy it with the keyboard.");
              const box = host.querySelector("[data-brief='" + note.id + "']");
              if (box) {
                box.hidden = false;
                box.replaceChildren(result.brief);
              }
            }
          } catch (error) {
            if (error?.name === "AbortError" || !alive()) return;
            ctx.notify(error?.message || "Could not copy the brief.", true);
          }
        },
        "quiet",
      ),
      note.resolved
        ? button(
            "Reopen",
            () => run("reopen", { version: data.version, id: note.id }),
            "surface",
          )
        : button(
            "Resolve",
            () => run("resolve", { version: data.version, id: note.id }),
            "surface",
          ),
      button(
        "Reply",
        () =>
          run("reply", {
            version: data.version,
            id: note.id,
            text: reply.value,
          }),
        "primary",
      ),
    );
    const briefBox = el("pre", "notes-brief");
    briefBox.dataset.brief = note.id;
    briefBox.hidden = true;
    article.append(
      el(
        "div",
        "ws-row",
        el("span", "ws-chip", note.resolved ? "Resolved" : "Open"),
        el("span", "ws-chip", networks[note.channel] || note.channel),
        el("span", "ws-chip", "r" + note.revision),
      ),
      el("p", "notes-interval", spanLabel(note.start, note.end)),
      el("p", "ws-note", "pin " + note.x.toFixed(2) + ", " + note.y.toFixed(2)),
      el("p", "", note.text),
      el("p", "ws-note", note.author + " · " + note.role),
      stale
        ? el(
            "p",
            "ws-warning",
            "Written against revision " +
              note.revision +
              ". Current episode revision is " +
              ctx.episode.revision +
              ".",
          )
        : "",
      replies,
      field("Reply", reply),
      actions,
      briefBox,
    );
    return article;
  }

  function draw() {
    if (!alive() || !data) return;
    const open = data.notes.filter((note) => !note.resolved);
    const resolved = data.notes.filter((note) => note.resolved);
    const list = data.notes.length
      ? el(
          "div",
          "ws-stack",
          ...open.map(thread),
          ...(resolved.length
            ? [el("h3", "", "Resolved"), ...resolved.map(thread)]
            : []),
        )
      : el(
          "p",
          "ws-empty",
          "No review notes yet. Pin a point on the picture and describe the task.",
        );
    host.replaceChildren(
      el(
        "section",
        "ws-section notes-head",
        el(
          "div",
          "ws-row",
          el("span", "ws-chip", open.length + " open"),
          el("span", "ws-chip", networks[ctx.channel] || ctx.channel),
          el("span", "ws-note", "Version " + data.version),
          el(
            "span",
            "notes-clock",
            "Studio frame " + ctx.frame + " · " + timecode(ctx.frame),
          ),
        ),
        el(
          "p",
          "ws-note",
          "Notes stay in this workspace. Copying a brief does not send it or edit the episode.",
        ),
      ),
      el("section", "ws-section", el("h3", "", "New note"), createForm()),
      el("section", "ws-section", el("h3", "", "Threads"), list),
    );
  }

  try {
    await load();
    if (alive()) draw();
  } catch (error) {
    if (error?.name === "AbortError" || !alive()) return;
    ctx.notify(error?.message || "Could not load notes.", true);
    host.replaceChildren(
      el("p", "ws-error", error?.message || "Could not load notes."),
    );
  }
}
