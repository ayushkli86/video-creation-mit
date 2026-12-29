// A refused save keeps what the person meant to change, never a whole scene.
// Each edit is compared with the version they edited (base) and with the latest
// one, then replayed on top of the latest only where that is safe or chosen.
import { animatedFields, putKey } from "../core.js";
import {
  pruneCurves,
  removeKeys,
  setCurve,
  shiftLayer,
  splitLayer,
} from "./timing.js";

export function same(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  const names = (o) => Object.keys(o).filter((k) => o[k] !== undefined);
  return (
    Array.isArray(a) === Array.isArray(b) &&
    names(a).length === names(b).length &&
    names(a).every((k) => same(a[k], b[k]))
  );
}

export function resize(project, frames) {
  for (const l of project.layers) {
    if (l.end === project.frames && l.kind !== "video") l.end = frames;
    l.end = Math.min(l.end, frames);
    l.keys = pruneCurves(l.keys.filter((k) => k.frame < frames));
  }
  project.layers = project.layers.filter((l) => l.start < l.end);
  project.frames = frames;
}

const find = (p, id) => p.layers.find((l) => l.id === id);
const pick = (l, names) => Object.fromEntries(names.map((n) => [n, l[n]]));
const count = (map) => Object.keys(map).length;
const byProp = (l, prop) => l.keys.filter((k) => k[prop] !== undefined);
const track = (l, prop) => ({
  value: l[prop],
  keys: Object.fromEntries(byProp(l, prop).map((k) => [k.frame, k[prop]])),
});
const curves = (l, prop) =>
  Object.fromEntries(
    byProp(l, prop)
      .filter((k) => k.curves?.[prop])
      .map((k) => [k.frame, k.curves[prop]]),
  );
const touched = (before, after) =>
  [...new Set([...Object.keys(before.keys), ...Object.keys(after.keys)])]
    .filter((f) => before.keys[f] !== after.keys[f])
    .map(Number);

const labels = {
  x: "Position X",
  y: "Position Y",
  tiltX: "Tilt X",
  tiltY: "Tilt Y",
  fadeIn: "Fade in",
  fadeOut: "Fade out",
  start: "In point",
  end: "Out point",
  ease: "Easing",
  trackColor: "Track color",
  hiddenParts: "Hidden parts",
};
const label = (name) => labels[name] ?? name[0].toUpperCase() + name.slice(1);
const joined = ["fadeIn", "fadeOut"];

export function editsBetween(base, mine, operation) {
  const edits = [];
  const add = (type, parts, title, data) =>
    edits.push({
      type,
      key: [type, ...parts].join(":"),
      title,
      ...structuredClone(data),
    });
  const titled = (id) => find(mine, id)?.name ?? find(base, id)?.name ?? id;

  if (operation) {
    const { type, id } = operation;
    const title = {
      split: () => titled(id) + " · Split at frame " + operation.at,
      shift: () =>
        titled(id) +
        " · Move " +
        Math.abs(operation.delta) +
        " frames " +
        (operation.delta < 0 ? "earlier" : "later"),
      retime: () =>
        titled(id) + " · Move key " + operation.from + " → " + operation.to,
    }[type]();
    add(type, [id], title, operation);
    return edits;
  }

  for (const field of ["name", "background"])
    if (base[field] !== mine[field])
      add("setting", [field], "Composition " + field, {
        field,
        before: base[field],
        after: mine[field],
      });
  // Trimming layers and keys is a consequence of the new length, so replay it.
  if (base.frames !== mine.frames) {
    add("duration", [], "Composition length", {
      before: base.frames,
      after: mine.frames,
    });
    return edits;
  }
  for (const l of base.layers)
    if (!find(mine, l.id))
      add("remove", [l.id], l.name + " · Delete layer", { id: l.id });
  for (const l of mine.layers)
    if (!find(base, l.id))
      add("add", [l.id], l.name + " · Add layer", { id: l.id, layer: l });
  const before = base.layers.map((l) => l.id).filter((id) => find(mine, id));
  const after = mine.layers.map((l) => l.id).filter((id) => find(base, id));
  if (!same(before, after)) add("order", [], "Layer order", { before, after });

  for (const l of mine.layers) {
    const old = find(base, l.id);
    if (!old || same(old, l)) continue;
    const { id, name } = l;
    const animated = animatedFields(l);
    const hidden = old.hiddenParts ?? [],
      now = l.hiddenParts ?? [];
    for (const part of new Set([...hidden, ...now]))
      if (hidden.includes(part) !== now.includes(part))
        add("part", [id, part], name + " · " + label(part) + " visibility", {
          id,
          part,
          hidden: now.includes(part),
        });
    for (const prop of animated) {
      const a = track(old, prop),
        b = track(l, prop);
      const frames = touched(a, b);
      if (!same(a, b))
        add(
          "track",
          [id, prop],
          name +
            " · " +
            label(prop) +
            (frames.length === 1 ? " key at frame " + frames[0] : ""),
          { id, prop, before: a, after: b },
        );
      if (!same(Object.keys(a.keys), Object.keys(b.keys))) continue;
      const was = curves(old, prop),
        is = curves(l, prop);
      for (const from of new Set([...Object.keys(was), ...Object.keys(is)])) {
        if (same(was[from], is[from])) continue;
        const list = byProp(l, prop).map((k) => k.frame);
        const to = list[list.indexOf(Number(from)) + 1];
        add(
          "curve",
          [id, prop, from],
          name + " · " + label(prop) + " easing, frames " + from + "–" + to,
          {
            id,
            prop,
            from: Number(from),
            to,
            before: was[from] ?? null,
            after: is[from] ?? null,
          },
        );
      }
    }
    let fields = [...new Set([...Object.keys(old), ...Object.keys(l)])].filter(
      (n) =>
        !["keys", "hiddenParts", ...animated].includes(n) &&
        !same(old[n], l[n]),
    );
    const groups = [];
    // Both ends moved together only make sense together. One moved end does not
    // claim the other, which may have changed in the latest version.
    if (fields.includes("start") && fields.includes("end")) {
      groups.push(["start", "end"]);
      fields = fields.filter((n) => n !== "start" && n !== "end");
    }
    for (const fade of joined) {
      const own = fields.filter((n) => n === fade || n === fade + "Offset");
      if (!own.length) continue;
      groups.push(own);
      fields = fields.filter((n) => !own.includes(n));
    }
    for (const names of [...groups, ...fields.map((n) => [n])])
      add(
        "field",
        [id, ...names],
        name + " · " + names.map(label).join(" and "),
        { id, names, before: pick(old, names), after: pick(l, names) },
      );
  }
  return edits;
}

// Mirror the server's structural rules, so an impossible replay is explained
// before anything is sent.
export function invalid(p) {
  if (p.layers.length > 32) return "A composition holds 32 layers at most.";
  if (new Set(p.layers.map((l) => l.id)).size !== p.layers.length)
    return "Two layers would share the same identifier.";
  for (const l of p.layers) {
    if (l.start >= l.end || l.end > p.frames)
      return l.name + " would not fit inside the composition.";
    const later = new Set();
    for (let i = l.keys.length - 1; i >= 0; i--) {
      const k = l.keys[i];
      if (k.frame >= p.frames || (i && k.frame <= l.keys[i - 1].frame))
        return l.name + " would have keys out of order or out of range.";
      if (Object.keys(k.curves ?? {}).some((n) => !later.has(n)))
        return l.name + " would have an easing without a following key.";
      for (const n of Object.keys(k)) later.add(n);
    }
  }
  return null;
}

function trim(l, frames) {
  l.end = Math.min(l.end, frames);
  l.keys = pruneCurves(l.keys.filter((k) => k.frame < frames));
  return l;
}

function perform(edit, base, target) {
  const { type, id } = edit;
  if (type === "setting") target[edit.field] = edit.after;
  else if (type === "duration") resize(target, edit.after);
  else if (type === "add")
    target.layers.unshift(trim(structuredClone(edit.layer), target.frames));
  else if (type === "remove")
    target.layers = target.layers.filter((l) => l.id !== id);
  else if (type === "order") {
    const wanted = edit.after.map((key) => find(target, key)).filter(Boolean);
    let next = 0;
    target.layers = target.layers.map((l) =>
      edit.after.includes(l.id) ? wanted[next++] : l,
    );
  } else if (type !== "import") {
    let l = find(target, id);
    if (!l) {
      // Only reached after the person chose to bring a removed layer back.
      const index = base.layers.findIndex((o) => o.id === id);
      l = trim(structuredClone(base.layers[index]), target.frames);
      target.layers.splice(index, 0, l);
    }
    if (type === "field")
      for (const n of edit.names) {
        if (edit.after[n] === undefined) delete l[n];
        else l[n] = structuredClone(edit.after[n]);
      }
    else if (type === "part") {
      const parts = new Set(l.hiddenParts);
      edit.hidden ? parts.add(edit.part) : parts.delete(edit.part);
      l.hiddenParts = [...parts];
    } else if (type === "track") {
      const { prop, before, after } = edit;
      const frames = touched(before, after);
      const cleared = count(before.keys) > 0 && !count(after.keys);
      const moved = before.value !== after.value;
      if (cleared || (moved && !frames.length)) removeKeys(l, [prop]);
      if (moved) l[prop] = after.value;
      if (!cleared)
        for (const f of frames) {
          if (after.keys[f] === undefined) removeKeys(l, [prop], f);
          else putKey(l, f, { [prop]: after.keys[f] });
        }
    } else if (type === "curve")
      setCurve(l, edit.prop, edit.from, edit.to, edit.after);
    else if (type === "shift")
      Object.assign(l, shiftLayer(l, edit.delta, target.frames));
    else if (type === "retime")
      l.keys.find((k) => k.frame === edit.from).frame = edit.to;
    else if (type === "split") {
      const second = splitLayer(l, edit.at, edit.newId);
      target.layers.splice(target.layers.indexOf(l), 0, second);
    }
  }
}

function show(value) {
  if (value === undefined || value === null) return "None";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") return String(Number(value.toFixed(3)));
  if (Array.isArray(value)) return value.map(show).join(", ");
  return String(value);
}
const fieldText = (names, values) =>
  names
    .filter((n) => !n.endsWith("Offset"))
    .map((n) => show(values[n]))
    .join(" – ");
const easing = (value) => (value ? show(value) : "Layer easing");

const out = (status, values = {}, note = "") => ({ status, note, ...values });
// done: already there. clean: only the person changed it. overlap: both did.
const three = (before, after, latest, values, note) =>
  same(latest, after)
    ? out("done", values)
    : same(latest, before)
      ? out("clean", values)
      : out("overlap", values, note);

function judge(edit, base, latest) {
  const { type, id } = edit;
  const both = "Both versions changed this.";
  if (type === "setting")
    return three(
      edit.before,
      edit.after,
      latest[edit.field],
      {
        was: show(edit.before),
        yours: show(edit.after),
        latest: show(latest[edit.field]),
      },
      both,
    );
  if (type === "import")
    return out(latest.layers.length < 32 ? "clean" : "blocked", {
      yours: edit.name,
    });
  if (type === "duration") {
    const n = edit.after;
    const values = {
      was: edit.before + " frames",
      yours: n + " frames",
      latest: latest.frames + " frames",
    };
    const lost = (p) =>
      p.layers
        .filter((l) => l.end > n)
        .map((l) =>
          l.start >= n
            ? l
            : {
                id: l.id,
                end: l.end,
                keys: l.keys.filter((k) => k.frame >= n),
              },
        );
    if (latest.frames === n) return out("done", values);
    if (latest.frames !== edit.before) return out("overlap", values, both);
    return same(lost(latest), lost(base))
      ? out("clean", values)
      : out(
          "overlap",
          values,
          "Yours trims work the latest version did after frame " + n + ".",
        );
  }
  if (type === "add") {
    const there = find(latest, id);
    if (there) return out(same(there, edit.layer) ? "done" : "blocked");
    return edit.layer.end > latest.frames
      ? out(
          "overlap",
          {},
          "The composition is shorter now. Yours is added trimmed to fit.",
        )
      : out("clean");
  }
  if (type === "order") {
    const present = (ids) => ids.filter((key) => find(latest, key));
    const now = latest.layers
      .map((l) => l.id)
      .filter((key) => edit.after.includes(key));
    return three(
      present(edit.before),
      present(edit.after),
      now,
      {},
      "The latest version also reordered these layers.",
    );
  }
  const old = find(base, id),
    there = find(latest, id);
  if (type === "remove") {
    if (!there) return out("done");
    return same(old, there)
      ? out("clean")
      : out(
          "overlap",
          {},
          "The latest version changed this layer. Deleting discards that work.",
        );
  }
  if (type === "split" && find(latest, edit.newId)) return out("done");
  if (!there)
    return out(
      "overlap",
      { latest: "Layer deleted" },
      "Using yours brings the deleted layer back with this change.",
    );
  if (type === "field") {
    const now = pick(there, edit.names);
    return three(
      edit.before,
      edit.after,
      now,
      {
        was: fieldText(edit.names, edit.before),
        yours: fieldText(edit.names, edit.after),
        latest: fieldText(edit.names, now),
      },
      both,
    );
  }
  if (type === "part") {
    const hidden = !!there.hiddenParts?.includes(edit.part);
    const values = {
      yours: edit.hidden ? "Hidden" : "Shown",
      latest: hidden ? "Hidden" : "Shown",
    };
    return out(hidden === edit.hidden ? "done" : "clean", values);
  }
  if (type === "track") {
    const { prop, before, after } = edit;
    const now = track(there, prop),
      frames = touched(before, after);
    const cleared = count(before.keys) > 0 && !count(after.keys);
    const moved = before.value !== after.value;
    const text = (t) =>
      frames.length === 1 && t.keys[frames[0]] !== undefined
        ? show(t.keys[frames[0]])
        : count(t.keys)
          ? count(t.keys) + (count(t.keys) === 1 ? " key" : " keys")
          : show(t.value);
    const values = {
      was: text(before),
      yours: text(after),
      latest: text(now),
    };
    const done =
      (!moved || now.value === after.value) &&
      (cleared
        ? !count(now.keys)
        : frames.every((f) => now.keys[f] === after.keys[f]));
    if (done) return out("done", values);
    const reshaped = !same(Object.keys(before.keys), Object.keys(after.keys));
    const clash =
      (moved && now.value !== before.value && now.value !== after.value) ||
      frames.some(
        (f) => now.keys[f] !== before.keys[f] && now.keys[f] !== after.keys[f],
      ) ||
      count(now.keys) > 0 !== count(before.keys) > 0 ||
      // A first key would mask a static value changed in the latest version.
      (!count(before.keys) &&
        count(after.keys) > 0 &&
        now.value !== before.value) ||
      (cleared && !same(now.keys, before.keys)) ||
      (reshaped && !same(curves(there, prop), curves(old, prop)));
    return out(clash ? "overlap" : "clean", values, clash ? both : "");
  }
  if (type === "curve") {
    const list = byProp(there, edit.prop);
    const i = list.findIndex((k) => k.frame === edit.from);
    const now = list[i]?.curves?.[edit.prop] ?? null;
    const values = {
      was: easing(edit.before),
      yours: easing(edit.after),
      latest: easing(now),
    };
    if (i < 0 || list[i + 1]?.frame !== edit.to)
      return out(
        "blocked",
        values,
        "The keys around this interval changed in the latest version.",
      );
    return three(edit.before, edit.after, now, values, both);
  }
  if (type === "split") {
    if (edit.at <= there.start || edit.at >= there.end)
      return out(
        "blocked",
        {},
        "The layer no longer covers frame " + edit.at + ".",
      );
    return ["start", "end", "offset"].every((n) => there[n] === old[n])
      ? out("clean")
      : out("overlap", {}, "The latest version also changed its timing.");
  }
  if (type === "shift") {
    const { delta } = edit;
    const span = (l) => l.start + "–" + l.end;
    const values = {
      was: span(old),
      yours: span({ start: old.start + delta, end: old.end + delta }),
      latest: span(there),
    };
    if (there.start === old.start + delta && there.end === old.end + delta)
      return out("done", values);
    if (there.start + delta < 0 || there.end + delta > latest.frames)
      return out("blocked", values, "The move no longer fits the composition.");
    const lost = (l) =>
      l.keys.filter(
        (k) => k.frame + delta < 0 || k.frame + delta >= latest.frames,
      );
    return there.start === old.start &&
      there.end === old.end &&
      same(lost(there), lost(old))
      ? out("clean", values)
      : out(
          "overlap",
          values,
          "The latest version also changed its timing or keys.",
        );
  }
  const { from, to } = edit;
  const origin = old.keys.find((k) => k.frame === from);
  const key = there.keys.find((k) => k.frame === from);
  const landed = there.keys.find((k) => k.frame === to);
  if (!key) {
    return landed && same({ ...landed, frame: from }, origin)
      ? out("done")
      : out("blocked", {}, "The latest version removed or moved that key.");
  }
  const [low, high] = [Math.min(from, to), Math.max(from, to)];
  if (
    to < there.start ||
    to >= there.end ||
    there.keys.some((k) => k !== key && k.frame >= low && k.frame <= high)
  )
    return out("blocked", {}, "Another key or the layer edge is in the way.");
  return same(key, origin)
    ? out("clean")
    : out("overlap", {}, "Yours moves the key with its latest values.");
}

export function evaluate(edit, base, latest) {
  const result = judge(edit, base, latest);
  if (result.status !== "clean" && result.status !== "overlap") return result;
  const trial = structuredClone(latest);
  perform(edit, base, trial);
  const problem = invalid(trial);
  return problem ? { ...result, status: "blocked", note: problem } : result;
}

// Without an explicit "mine", an overlap keeps the latest version.
export function applyEdits(latest, base, edits, choices = {}) {
  const target = structuredClone(latest);
  for (const edit of edits) {
    const { status } = evaluate(edit, base, latest);
    if (
      status === "clean" ||
      (status === "overlap" && choices[edit.key] === "mine")
    )
      perform(edit, base, target);
  }
  const problem = invalid(target);
  if (problem) throw Error(problem);
  return target;
}
