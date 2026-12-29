import { shiftLayer } from "./timing.js";
import {
  $,
  esc,
  tones,
  icons,
  clamp,
  refreshIcons,
  shots,
  subject,
  held,
} from "./ui.js";

export function timeline({ read, focus, seek, stop, redraw, paint, commit }) {
  const tracks = $("#tracks"),
    zoom = $("#zoom"),
    switcher = $("#switch-tracks");
  let overview = !!read().p.scene,
    drag = null;
  function paintTime() {
    const { p, frame, playing } = read();
    const needle = $("#needle");
    if (!needle) return;
    const time =
      Math.floor(frame / 30) + ":" + String(frame % 30).padStart(2, "0");
    needle.dataset.time = time;
    needle.style.left = (100 * frame) / p.frames + "%";
    needle.classList.toggle(
      "edge",
      frame / p.frames < 0.018 / Number(zoom.value),
    );
    if (playing || !drag) {
      const offset = needle.offsetLeft + needle.parentElement.offsetLeft;
      if (
        offset < tracks.scrollLeft ||
        offset > tracks.scrollLeft + tracks.clientWidth - 4
      )
        tracks.scrollLeft = Math.max(0, offset - tracks.clientWidth * 0.3);
    }
  }
  function draw() {
    const { p, selected } = read();
    const prevX = tracks.scrollLeft,
      prevY = tracks.scrollTop;
    const pct = (f) => (100 * f) / p.frames + "%";
    const scale = Number(zoom.value);
    const groups = shots(p.layers);
    if (!groups.some((group) => group.shot)) overview = false;
    switcher.hidden = !groups.some((group) => group.shot);
    held(switcher, !overview);
    switcher.title = (overview ? "Show layer tracks" : "Show shots") + " · L";
    switcher.setAttribute("aria-label", switcher.title.split(" · ")[0]);
    $("#timeline").classList.toggle("overview", overview);
    const width = Math.max(
      200,
      (tracks.clientWidth - (overview ? 64 : 118)) * scale,
    );
    const step =
      [1, 2, 5, 10, 15, 30, 60, 90, 120, 150, 300].find(
        (n) => (n * width) / p.frames >= 44,
      ) ?? 300;
    const unit = step < 30 && scale === 1 ? 30 : step;
    const labels = [];
    for (let f = 0; f < p.frames - 1; f += unit) {
      const name = f % 30 === 0 ? f / 30 + "s" : f + "f";
      labels.push('<i style="left:' + pct(f) + '">' + name + "</i>");
    }
    const ruler =
      '<div class="track ruler"><span>30 fps</span><div class="lane">' +
      labels.join("") +
      "</div></div>";
    let body = "";
    if (overview) {
      // Shots are real source ranges. A separate row handles overlapping takes.
      const rows = [];
      for (const group of groups.sort((a, b) => a.start - b.start)) {
        if (!group.shot) continue;
        let row = rows.find((list) => list.at(-1).end <= group.start);
        if (!row) {
          row = [];
          rows.push(row);
        }
        row.push(group);
      }
      body = rows
        .map(
          (row) =>
            '<div class="track sequence"><div class="lane">' +
            row
              .map((g) => {
                const label =
                  "Shot " + g.shot + " · frames " + g.start + "–" + (g.end - 1);
                return (
                  '<button class="clip shot" data-shot="' +
                  g.shot +
                  '" title="' +
                  label +
                  '" aria-label="' +
                  label +
                  '" style="left:' +
                  pct(g.start) +
                  ";width:" +
                  pct(g.end - g.start) +
                  '"></button>'
                );
              })
              .join("") +
            "</div></div>",
        )
        .join("");
    } else {
      body = p.layers
        .map((l) => {
          const keys = l.keys.filter(
            (k) => k.frame >= l.start && k.frame < l.end,
          );
          return (
            '<div class="track' +
            (l.id === selected ? " selected" : "") +
            '" data-id="' +
            l.id +
            '" style="--tone:' +
            tones[l.kind] +
            '"><span data-icon="' +
            icons[l.kind] +
            '"><b title="' +
            esc(l.name) +
            '">' +
            esc(l.name) +
            '</b></span><div class="lane"><div class="clip" title="' +
            esc(l.name) +
            " · " +
            l.start +
            "–" +
            (l.end - 1) +
            '" style="left:' +
            pct(l.start) +
            ";width:" +
            pct(l.end - l.start) +
            '"></div>' +
            keys
              .map(
                (k) =>
                  '<i class="diamond" title="Drag key at frame ' +
                  k.frame +
                  '" data-frame="' +
                  k.frame +
                  '" style="left:' +
                  pct(k.frame) +
                  '"></i>',
              )
              .join("") +
            "</div></div>"
          );
        })
        .join("");
    }
    tracks.innerHTML =
      '<div class="track-content" style="width:' +
      scale * 100 +
      "%;--unit:" +
      pct(unit) +
      '">' +
      ruler +
      body +
      '<div class="play-range"><div id="needle"></div>' +
      (overview
        ? '<span class="end-mark" title="End of composition">End</span>'
        : "") +
      "</div></div>";
    refreshIcons(tracks);
    tracks.scrollLeft = prevX;
    tracks.scrollTop = prevY;
    paintTime();
  }
  let lastWidth = tracks.clientWidth;
  new ResizeObserver(() => {
    if (lastWidth === tracks.clientWidth || drag) return;
    lastWidth = tracks.clientWidth;
    draw();
  }).observe(tracks);
  switcher.onclick = () => {
    if (switcher.hidden || drag) return;
    overview = !overview;
    draw();
    if (!overview)
      tracks.querySelector(".selected")?.scrollIntoView({ block: "nearest" });
  };
  zoom.oninput = () => {
    const { frame, p } = read();
    const range = document.querySelector(".play-range");
    const cursor =
      range.offsetLeft +
      (range.offsetWidth * frame) / p.frames -
      tracks.scrollLeft;
    draw();
    const next = document.querySelector(".play-range");
    tracks.scrollLeft =
      next.offsetLeft + (next.offsetWidth * frame) / p.frames - cursor;
  };
  function at(e) {
    return clamp(
      Math.round(((e.clientX - drag.left) / drag.width) * read().p.frames),
      0,
      read().p.frames - 1,
    );
  }
  function keyFrame(l, index, wanted) {
    return clamp(
      wanted,
      Math.max(l.start, (l.keys[index - 1]?.frame ?? -1) + 1),
      Math.min(l.end - 1, (l.keys[index + 1]?.frame ?? l.end) - 1),
    );
  }
  function nudge(delta) {
    const { l, frame, editable, busy } = read();
    if (!editable || busy || drag || !l || frame < l.start || frame >= l.end)
      return;
    const i = l.keys.findIndex((key) => key.frame === frame);
    if (i < 0) return;
    const target = keyFrame(l, i, frame + delta);
    if (target === frame) return;
    stop();
    l.keys[i].frame = target;
    seek(target);
    retimed(l, frame, target);
  }
  function retimed(l, from, to) {
    commit("/timeline", read().p, "edit", {
      type: "retime",
      id: l.id,
      from,
      to,
    });
  }
  tracks.onpointerdown = (e) => {
    if (e.button !== 0 || drag || read().busy) return;
    stop();
    const { p, editable } = read();
    const lane = e.target.closest(".lane");
    const l = p.layers.find(
      (l) => l.id === e.target.closest("[data-id]")?.dataset.id,
    );
    if (!lane) {
      if (l) focus(l);
      return;
    }
    const { left, width } = lane.getBoundingClientRect();
    const clip = e.target.closest(".clip");
    drag = {
      left,
      width,
      x: e.clientX,
      frame: read().frame,
      pointer: e.pointerId,
    };
    tracks.setPointerCapture(e.pointerId);
    if (e.target.matches(".diamond") && l && editable) {
      const f = Number(e.target.dataset.frame);
      const index = l.keys.findIndex((key) => key.frame === f);
      focus(l, "", f);
      Object.assign(drag, {
        l,
        index,
        origin: f,
        handle: tracks.querySelector('.selected [data-frame="' + f + '"]'),
      });
      return;
    }
    if (clip && l && editable) {
      Object.assign(drag, { original: structuredClone(l), l, clip, lane });
      return;
    }
    const clicked = Number(e.target.dataset.frame ?? at(e));
    const selected = overview ? subject(p.layers, clicked) : l;
    if (selected) focus(selected, "", clicked);
    else seek(clicked);
  };
  tracks.onpointermove = (e) => {
    if (!drag || drag.pointer !== e.pointerId) return;
    if (drag.handle) {
      const { l, index, origin, handle } = drag;
      const n = keyFrame(
        l,
        index,
        origin +
          Math.round(((e.clientX - drag.x) * read().p.frames) / drag.width),
      );
      if (n === l.keys[index].frame) return;
      l.keys[index].frame = n;
      handle.style.left = (100 * n) / read().p.frames + "%";
      seek(n);
      return;
    }
    if (!drag.original) {
      seek(at(e));
      return;
    }
    if (!drag.moved && Math.abs(e.clientX - drag.x) < 4) return;
    drag.moved = true;
    const { p } = read();
    const { l, original, clip, lane } = drag;
    const delta = clamp(
      Math.round(((e.clientX - drag.x) / drag.width) * p.frames),
      -original.start,
      p.frames - original.end,
    );
    Object.assign(l, shiftLayer(original, delta, p.frames));
    clip.style.left = (100 * l.start) / p.frames + "%";
    for (const node of lane.querySelectorAll(".diamond"))
      node.style.left =
        (100 * (Number(node.dataset.frame) + delta)) / p.frames + "%";
    paint();
  };
  function finish(cancel, e) {
    if (!drag || (e && drag.pointer !== e.pointerId)) return;
    const before = drag;
    const pos = e ? at(e) : before.frame;
    drag = null;
    if (tracks.hasPointerCapture(before.pointer))
      tracks.releasePointerCapture(before.pointer);
    if (cancel) {
      if (before.handle) before.l.keys[before.index].frame = before.origin;
      if (before.original) Object.assign(before.l, before.original);
      seek(before.frame);
      redraw();
    } else if (before.handle) {
      const to = before.l.keys[before.index].frame;
      if (to !== before.origin) retimed(before.l, before.origin, to);
    } else if (before.original) {
      const delta = before.l.start - before.original.start;
      if (before.moved && delta)
        commit("/timeline", read().p, "edit", {
          type: "shift",
          id: before.l.id,
          delta,
        });
      else focus(before.l, "", pos);
    } else if (overview) {
      const { p, frame } = read();
      const l = subject(p.layers, frame);
      if (l && l.id !== read().selected) focus(l, "", frame);
    }
  }
  tracks.onpointerup = (e) => finish(false, e);
  tracks.onpointercancel = tracks.onlostpointercapture = (e) => finish(true, e);
  tracks.onclick = (e) => {
    const button = e.target.closest("[data-shot]");
    if (!button || e.detail) return;
    const group = shots(read().p.layers).find(
      (g) => g.shot === Number(button.dataset.shot),
    );
    if (group) focus(subject(group.layers, group.start), "", group.start);
  };
  return {
    draw,
    paintTime,
    nudge,
    cancel: () => finish(true),
    get dragging() {
      return !!drag;
    },
    get overview() {
      return overview;
    },
    expand() {
      if (overview) switcher.click();
    },
  };
}
