import { W, H, sample } from "../core.js";
import { deviceCorners } from "./device.js";
import { setValue } from "./inspector.js";
import { $, held, clamp, isLive } from "./ui.js";

function outline(c, v, part, image) {
  let points;
  if (v.kind === "device") points = deviceCorners(v, part);
  else {
    let w = v.size,
      h = v.size,
      left;
    if (v.kind === "text") {
      c.save();
      c.font = "700 " + v.size + "px Studio, sans-serif";
      w = Math.max(6, c.measureText(v.text).width / 2);
      c.restore();
      h = v.size * 0.57;
      left = 0;
    }
    if (v.kind === "grid") {
      w = 572;
      h = 292;
    }
    if (v.kind === "wave") {
      w = 295;
      h = 238;
    }
    if (v.kind === "rectangle") w = (v.width ?? v.size * 2) / 2;
    if (v.kind === "shade") {
      w = W / 2;
      h = v.size / 2;
    }
    if (v.kind === "video") {
      const ratio = image ? Math.min(W / image.width, H / image.height) : 1;
      w = ((image?.width ?? W) * ratio) / 2;
      h = ((image?.height ?? H) * ratio) / 2;
    }
    left ??= -w;
    const top = v.kind === "shade" ? 0 : -h;
    points = [
      [left, top],
      [left + 2 * w, top],
      [left + 2 * w, top + 2 * h],
      [left, top + 2 * h],
    ];
  }
  const a = (v.rotation * Math.PI) / 180,
    cos = Math.cos(a),
    sin = Math.sin(a);
  return points.map(([x, y]) => [
    v.x + (cos * x - sin * y) * v.scale,
    v.y + (sin * x + cos * y) * v.scale,
  ]);
}
function contains(points, x, y) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [x0, y0] = points[i],
      [x1, y1] = points[j];
    if (y0 > y !== y1 > y && x < ((x1 - x0) * (y - y0)) / (y1 - y0) + x0)
      inside = !inside;
  }
  return inside;
}
export function transform({
  read,
  focus,
  stop,
  paint,
  inspect,
  redraw,
  commit,
}) {
  const picture = $("#picture"),
    canvas = $("canvas"),
    box = $("#selection"),
    ctx = canvas.getContext("2d");
  let drag = null,
    pan = false,
    handles = true,
    view = { x: 0, y: 0, zoom: 1 },
    images = {};
  function show(next = images) {
    images = next;
    const { l, part, frame, playing, editable } = read();
    box.hidden = !handles || playing || !l || !isLive(l, frame) || !l.visible;
    if (box.hidden) return;
    const v = sample(l, frame);
    if (v.scale === 0) {
      box.hidden = true;
      return;
    }
    const points = outline(ctx, v, part, images[l.id]);
    box
      .querySelector("polygon")
      .setAttribute("points", points.map((p) => p.join(",")).join(" "));
    function locate(el, [x, y]) {
      el.style.left = (100 * x) / W + "%";
      el.style.top = (100 * y) / H + "%";
      el.hidden = !editable || !!part || pan;
    }
    box.querySelectorAll(".resize").forEach((b, i) => locate(b, points[i]));
    locate($("#turn"), points[1]);
  }
  function updateView() {
    const area = picture.parentElement;
    const maxX = (area.clientWidth + picture.offsetWidth * view.zoom) / 2 - 36;
    const maxY =
      (area.clientHeight + picture.offsetHeight * view.zoom) / 2 - 36;
    view.x = clamp(view.x, -maxX, maxX);
    view.y = clamp(view.y, -maxY, maxY);
    picture.style.transform =
      "translate(" + view.x + "px," + view.y + "px) scale(" + view.zoom + ")";
    picture.style.setProperty("--factor", 1 / view.zoom);
    $("#fit").textContent = "Fit composition";
  }
  function zoom(ratio, x = 0, y = 0) {
    const value = clamp(view.zoom * ratio, 0.25, 5);
    const scale = value / view.zoom;
    view = {
      zoom: value,
      x: x + (view.x - x) * scale,
      y: y + (view.y - y) * scale,
    };
    updateView();
  }
  function setTool(isPan) {
    pan = isPan;
    for (const id of ["#pan-tool", "#pan-tool-bar"]) held($(id), pan);
    for (const id of ["#select-tool", "#select-tool-bar"]) held($(id), !pan);
    if (!pan) {
      handles = true;
      held($("#handles"), handles);
    }
    picture.classList.toggle("pan", pan);
    show();
  }
  for (const id of ["#pan-tool", "#pan-tool-bar"])
    $(id).onclick = () => setTool(true);
  for (const id of ["#select-tool", "#select-tool-bar"])
    $(id).onclick = () => setTool(false);
  const menu = $("#view-menu"),
    trigger = $("#view-options");
  trigger.onclick = () => {
    if (menu.matches(":popover-open")) {
      menu.hidePopover();
      return;
    }
    const rect = trigger.getBoundingClientRect();
    menu.showPopover();
    menu.style.left =
      clamp(rect.left, 8, window.innerWidth - menu.offsetWidth - 8) + "px";
    menu.style.top = Math.max(8, rect.top - menu.offsetHeight - 8) + "px";
  };
  menu.ontoggle = () =>
    trigger.setAttribute(
      "aria-expanded",
      String(menu.matches(":popover-open")),
    );
  $("#handles").onclick = () => {
    handles = !handles;
    held($("#handles"), handles);
    show();
  };
  $("#fit").onclick = () => {
    view = { x: 0, y: 0, zoom: 1 };
    updateView();
    setTool(false);
    menu.hidePopover();
  };
  $("#closer").onclick = () => zoom(1.25);
  $("#further").onclick = () => zoom(0.8);
  picture.parentElement.addEventListener(
    "wheel",
    (e) => {
      if (!e.ctrlKey && !e.metaKey && !e.altKey) return;
      e.preventDefault();
      const area = picture.parentElement.getBoundingClientRect();
      zoom(
        Math.exp(-e.deltaY * 0.008),
        e.clientX - area.left - area.width / 2,
        e.clientY - area.top - area.height / 2,
      );
    },
    { passive: false },
  );
  new ResizeObserver(updateView).observe(picture.parentElement);
  function point(e) {
    const { left, top, width, height } = canvas.getBoundingClientRect();
    return [((e.clientX - left) * W) / width, ((e.clientY - top) * H) / height];
  }
  function down(e) {
    const { busy, p, editable, frame } = read();
    if (drag || busy || ![0, 1].includes(e.button)) return;
    stop();
    const [x, y] = point(e);
    const mode =
      pan || e.button === 1
        ? "pan"
        : e.target.closest("#turn")
          ? "rotation"
          : e.target.closest(".resize")
            ? "scale"
            : "move";
    if (mode === "move") {
      const isHit = (l) =>
        l.visible &&
        isLive(l, frame) &&
        contains(outline(ctx, sample(l, frame), "", images[l.id]), x, y);
      let { l } = read();
      if (!l || !isHit(l)) {
        l = p.layers.find((l) => l.kind !== "shade" && !l.soft && isHit(l));
        if (!l) return;
        focus(l);
      }
    }
    const { l } = read();
    if (mode !== "pan" && (!editable || !l)) return;
    e.preventDefault();
    const v = l ? sample(l, frame) : null;
    drag = {
      mode,
      frame,
      v,
      l,
      copy: structuredClone(l),
      view: { ...view },
      x,
      y,
      sx: e.clientX,
      sy: e.clientY,
      pointer: e.pointerId,
    };
    picture.setPointerCapture(e.pointerId);
    picture.classList.add("dragging");
  }
  picture.onpointerdown = down;
  picture.parentElement.onpointerdown = (e) => {
    if ((pan || e.button === 1) && e.target === e.currentTarget) down(e);
  };
  picture.onpointermove = (e) => {
    if (!drag || drag.pointer !== e.pointerId) return;
    const { l, v, mode, frame } = drag;
    const dx = e.clientX - drag.sx,
      dy = e.clientY - drag.sy;
    if (!drag.moved && Math.hypot(dx, dy) < 2) return;
    drag.moved = true;
    if (mode === "pan") {
      view.x = drag.view.x + dx;
      view.y = drag.view.y + dy;
      updateView();
      return;
    }
    const [x, y] = point(e);
    if (mode === "scale") {
      const base = Math.hypot(drag.x - v.x, drag.y - v.y) || 1;
      setValue(
        l,
        frame,
        "scale",
        Math.max(
          0.01,
          Math.round(((v.scale * Math.hypot(x - v.x, y - v.y)) / base) * 1000) /
            1000,
        ),
      );
    } else if (mode === "rotation") {
      const diff =
        Math.atan2(y - v.y, x - v.x) - Math.atan2(drag.y - v.y, drag.x - v.x);
      const angle =
        v.rotation +
        (Math.atan2(Math.sin(diff), Math.cos(diff)) * 180) / Math.PI;
      const snap = e.shiftKey ? 15 : 0.1;
      setValue(l, frame, "rotation", Math.round(angle / snap) * snap);
    } else {
      setValue(l, frame, "x", Math.round(v.x + x - drag.x));
      setValue(l, frame, "y", Math.round(v.y + y - drag.y));
    }
    paint();
    inspect();
  };
  function finish(cancel, e) {
    if (!drag || (e && e.pointerId !== drag.pointer)) return;
    const last = drag;
    drag = null;
    picture.classList.remove("dragging");
    if (picture.hasPointerCapture(last.pointer))
      picture.releasePointerCapture(last.pointer);
    if (!last.moved) return;
    if (last.mode === "pan") {
      if (cancel) {
        view = last.view;
        updateView();
      }
    } else if (cancel) {
      Object.assign(last.l, last.copy);
      redraw();
    } else commit();
  }
  picture.onpointerup = (e) => finish(false, e);
  picture.onpointercancel = picture.onlostpointercapture = (e) =>
    finish(true, e);
  return {
    show,
    get dragging() {
      return !!drag;
    },
    cancel: () => finish(true),
  };
}
