import { $, api, canvasPalette, clamp, notify, report, icon } from "./ui.js";
import { duration, sourceFrame } from "./cut.js";

// The pad generates ordinary, editable motion keys on the destination clock.
// It never writes a revision. The same proposal review used by MCP applies it.
const unit = (value) => clamp(value, 0, 1);
const precision = (value) => Number(value.toFixed(5));
export function titleMotion(output, frames, speed, lift) {
  const end = Math.min(frames, output.titleFrames) - 1;
  if (end < 2 || !output.title.trim()) return null;
  const x = output.x,
    y = output.y;
  const stop = clamp(
    Math.round(5 + 37 * (1 - unit(speed)) ** 1.25),
    1,
    end - 1,
  );
  const amplitude = unit(lift);
  const rise = (y > 0.84 ? -1 : 1) * (0.012 + 0.117 * amplitude);
  const base = output.keys?.[0]?.scale ?? 1;
  const point = (frame, distance, scale, opacity, curve) => ({
    frame,
    x,
    y: precision(unit(y + distance)),
    scale: precision(clamp(scale, 0.25, 2)),
    opacity: precision(opacity),
    curve,
  });
  const start = point(
    0,
    rise,
    base * (1 - 0.23 * amplitude),
    0.15 + 0.65 * (1 - amplitude),
    [0.19, 0.67, 0.24, 1],
  );
  start.path = [
    precision(unit(x - 0.018 * amplitude)),
    precision(unit(y + 0.52 * rise)),
    x,
    y,
  ];
  return [
    start,
    point(stop, 0, base * (1 + 0.055 * amplitude), 1, [0.28, 0.05, 0.38, 1]),
    point(end, 0, base, 1, [0, 0, 1, 1]),
  ];
}
function nameFor(speed, lift) {
  if (lift < 0.32) return speed < 0.58 ? "Drift" : "Soft cut";
  if (lift > 0.66) return speed < 0.52 ? "Sweep" : "Pulse";
  return speed < 0.36 ? "Float" : speed > 0.67 ? "Snap" : "Glide";
}

export function feel({
  session,
  getChannel,
  player,
  proposals,
  canEdit,
  tab,
  catalog,
}) {
  const colors = canvasPalette();
  const canvas = $("feel-map"),
    ctx = canvas.getContext("2d");
  let x = 0.48,
    y = 0.47,
    drag = null,
    staged = null,
    updating = false,
    home = null,
    enabled = false;
  const saved = () => session.episode;
  const pad = () => ({ w: canvas.clientWidth, h: canvas.clientHeight });
  const inset = 22;
  function paint() {
    const { w, h } = pad();
    if (!w || !h) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (
      canvas.width !== Math.floor(w * dpr) ||
      canvas.height !== Math.floor(h * dpr)
    ) {
      canvas.width = w * dpr;
      canvas.height = h * dpr;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const px = inset + x * (w - inset * 2),
      py = inset + y * (h - inset * 2);
    const count = Math.max(9, Math.round((w - 2 * inset) / 11));
    const rows = Math.max(4, Math.round((h - 2 * inset) / 11));
    function spot(a, b, r, color) {
      ctx.beginPath();
      ctx.arc(a, b, r, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
    }
    const aura = ctx.createRadialGradient(px, py, 0, px, py, 48);
    aura.addColorStop(0, colors.blue + "4a");
    aura.addColorStop(1, colors.blue + "00");
    if (enabled) spot(px, py, 48, aura);
    for (let i = 0; i <= count; i++)
      for (let j = 0; j <= rows; j++) {
        const a = inset + ((w - inset * 2) * i) / count,
          b = inset + ((h - inset * 2) * j) / rows;
        const d = Math.hypot(a - px, b - py);
        const near = enabled ? Math.exp(-(d * d) / 1340) : 0;
        ctx.globalAlpha = 0.22 + 0.78 * near;
        spot(a, b, 1.14 + 2.35 * near, colors.link);
      }
    ctx.globalAlpha = 1;
    if (enabled) {
      spot(px, py, 9, colors.shell);
      spot(px, py, 7.3, colors.blue);
      spot(px, py, 4.7, colors.fg);
    }
  }
  function reset(restore = true) {
    const was = staged;
    staged = null;
    drag = null;
    if (
      restore &&
      was &&
      saved() === was.original &&
      getChannel() === was.channel
    ) {
      player.pause();
      player.preview(saved());
      if (home != null) player.seek(home);
    }
    home = null;
    x = 0.48;
    y = 0.47;
    const ep = saved();
    if (!ep) return;
    const channel = getChannel(),
      output = ep.outputs[channel];
    $("feel").hidden = !canEdit();
    enabled = Boolean(
      canEdit() &&
      output.title.trim() &&
      Math.min(output.titleFrames, duration(ep, channel)) >= 3,
    );
    $("feel-name").textContent = output.keys?.length ? "Custom" : "Still";
    $("feel-pad").hidden = $("feel-controls").hidden = !enabled;
    $("feel-hint").textContent = enabled
      ? "Drag the dot or use arrow keys to try a style."
      : "Add a title lasting at least three frames to explore motion.";
    $("feel-reset").disabled = $("feel-compare").disabled = true;
    canvas.setAttribute("aria-valuenow", "48");
    canvas.setAttribute("aria-valuetext", "No style preview");
    document.body.classList.remove("trying-style");
    paint();
  }
  function preview() {
    if (!enabled || updating) return;
    const original = saved(),
      channel = getChannel();
    const out = original.outputs[channel];
    const keys = titleMotion(out, duration(original, channel), x, 1 - y);
    if (!keys) return;
    if (!staged) {
      home = player.frame;
      player.pause();
      player.seek(sourceFrame(original, channel, 0));
    }
    const name = nameFor(x, 1 - y);
    staged = { original, channel, keys, name };
    $("feel-name").textContent = name;
    canvas.setAttribute("aria-valuenow", String(Math.round(x * 100)));
    canvas.setAttribute(
      "aria-valuetext",
      name +
        ", " +
        Math.round(x * 100) +
        "% speed, " +
        Math.round((1 - y) * 100) +
        "% movement",
    );
    $("feel-reset").disabled = $("feel-compare").disabled = false;
    $("feel-hint").textContent =
      "Preview only. Review to compare both versions.";
    document.body.classList.add("trying-style");
    player.preview({
      ...original,
      outputs: { ...original.outputs, [channel]: { ...out, keys } },
    });
    paint();
  }
  function place(e) {
    const r = canvas.getBoundingClientRect();
    x = unit((e.clientX - r.left - inset) / (r.width - 2 * inset));
    y = unit((e.clientY - r.top - inset) / (r.height - 2 * inset));
    preview();
  }
  function play() {
    const ep = saved(),
      channel = getChannel();
    player.seek(sourceFrame(ep, channel, 0));
    player.play();
  }
  new ResizeObserver(paint).observe(canvas);
  canvas.onpointerdown = (e) => {
    if (!enabled || drag !== null || e.button !== 0 || updating) return;
    player.pause();
    canvas.setPointerCapture(e.pointerId);
    drag = e.pointerId;
    place(e);
  };
  canvas.onpointermove = (e) => {
    if (drag === e.pointerId) place(e);
  };
  canvas.onpointerup = (e) => {
    if (drag !== e.pointerId) return;
    drag = null;
    if (staged) play();
  };
  canvas.onpointercancel = () => reset();
  canvas.onlostpointercapture = () => (drag = null);
  canvas.onkeydown = (e) => {
    if (e.key === "Escape") {
      reset();
      return;
    }
    if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      play();
      return;
    }
    const delta = {
      ArrowDown: [0, 1],
      ArrowUp: [0, -1],
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
    }[e.key];
    if (!delta) return;
    e.preventDefault();
    player.pause();
    const step = e.shiftKey ? 0.15 : 0.04;
    x = unit(x + delta[0] * step);
    y = unit(y + delta[1] * step);
    preview();
  };
  $("feel-play").onclick = play;
  $("preview-label").onclick = $("feel-reset").onclick = () => reset();
  $("feel-compare").onclick = async () => {
    if (!staged || updating) return;
    const { original, keys, name, channel } = staged;
    player.pause();
    updating = true;
    $("feel-compare").disabled = true;
    try {
      const data = await api("/" + original.id + "/proposals", {
        channel,
        revision: original.revision,
        changes: { keys },
        limit: original.outputs[channel].titleFrames,
        reason:
          name +
          " · replace the opening title motion with three editable keys.",
      });
      if (
        saved() !== original ||
        getChannel() !== channel ||
        !staged ||
        $("dialog").open
      ) {
        notify("Style saved as a proposal. Open Review to compare it.");
        return;
      }
      reset();
      catalog.rail(false);
      tab("review");
      // The button that opened the proposal is now disabled. Give the
      // native dialog a stable control to return to when it closes.
      const returnTo = $("feel-map").getClientRects().length
        ? $("feel-map")
        : $("review-status").hidden
          ? $("library-toggle")
          : $("review-status");
      returnTo.focus({ preventScroll: true });
      await proposals.inspect(data);
      await proposals.refresh();
    } catch (error) {
      report(error);
    } finally {
      updating = false;
      $("feel-compare").disabled = !staged;
    }
  };
  // Preview is temporary. Do not mix it with on-canvas edits or export.
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (staged && !e.target.closest("#feel,#transport,#preview-label"))
        reset();
    },
    true,
  );
  document.addEventListener("focusin", (e) => {
    if (staged && !e.target.closest("#feel,#transport,#preview-label")) reset();
  });
  document.addEventListener("keydown", (e) => {
    if (staged && e.key === "Escape") reset();
  });
  $("focus-mode").onclick = () => {
    const active = document.body.classList.toggle("compact-timeline");
    icon(
      $("focus-mode"),
      active ? "panel-bottom-open" : "panel-bottom-close",
    ).setAttribute("aria-pressed", String(active));
    const label = active ? "Full timeline" : "Review picture";
    $("focus-mode").querySelector("span").textContent = label;
    $("focus-mode").setAttribute(
      "aria-label",
      active ? "Expand timeline" : "Review picture with compact timeline",
    );
    $("focus-mode").title = label + " · Shift F";
  };
  return {
    draw: () => reset(false),
    get busy() {
      return drag !== null || updating;
    },
  };
}
