import { sampleCurve } from "../episodes/motion.js";

// An override belongs to one outgoing property segment. Unkeying either end
// must not silently apply the old handles to a longer interval.
export function interpolate(ease, t, handles) {
  if (handles) return sampleCurve(handles, t);
  if (ease === "smooth") return t * t * (3 - 2 * t);
  if (ease === "out") return 1 - (1 - t) ** 4;
  if (ease === "expo") return t === 1 ? 1 : 1 - 2 ** (-10 * t);
  if (ease === "spring")
    return t === 1 ? 1 : 1 - Math.exp(-7 * t) * Math.cos(11 * t);
  return t;
}

export function segmentAt(l, property, frame) {
  const keys = l.keys.filter((k) => k[property] !== undefined);
  if (keys.length < 2) return null;
  let i = keys.findIndex((k) => k.frame > frame);
  if (i === -1) i = keys.length - 1;
  if (i === 0) i = 1;
  return { a: keys[i - 1], b: keys[i] };
}
function clearHandle(key, prop) {
  if (!key?.curves) return;
  delete key.curves[prop];
  if (!Object.keys(key.curves).length) delete key.curves;
}
export function setCurve(l, prop, frame, end, handles) {
  const pair = segmentAt(l, prop, frame);
  if (!pair || pair.a.frame !== frame || pair.b.frame !== end)
    throw Error("Choose adjacent property keys for the curve.");
  if (handles === null) clearHandle(pair.a, prop);
  else {
    pair.a.curves ??= {};
    pair.a.curves[prop] = [...handles];
  }
}
export function removeKeys(l, fields, frame) {
  for (const prop of fields) {
    let before;
    for (const key of l.keys) {
      if (key[prop] === undefined) continue;
      if (frame === undefined || key.frame === frame) {
        clearHandle(before, prop);
        clearHandle(key, prop);
        delete key[prop];
      } else before = key;
    }
  }
  l.keys = l.keys.filter((k) => Object.keys(k).length > 1);
}
export function pruneCurves(keys) {
  const later = new Set();
  for (let i = keys.length - 1; i >= 0; i--) {
    const k = keys[i];
    for (const prop of Object.keys(k.curves ?? {})) {
      if (!later.has(prop) || k[prop] === undefined) clearHandle(k, prop);
    }
    for (const prop of Object.keys(k)) later.add(prop);
  }
  return keys;
}

export function shiftLayer(layer, delta, frames) {
  const keys = layer.keys
    .map((k) => ({ ...structuredClone(k), frame: k.frame + delta }))
    .filter((k) => k.frame >= 0 && k.frame < frames);
  return {
    start: layer.start + delta,
    end: layer.end + delta,
    keys: pruneCurves(keys),
  };
}

// The tangents shown for an easing without handles are only a starting point.
// Until one actually moves, the saved easing (a spring, say) stays in place.
export function curveDraft(saved, opened, handles, reset) {
  const untouched = !reset && handles.every((n, i) => n === opened[i]);
  const next = reset ? null : untouched ? (saved ?? null) : [...handles];
  const changed =
    next === null ? !!saved : !saved || next.some((n, i) => n !== saved[i]);
  return { next, changed };
}

// Keep absolute keys and the elapsed portion of a fade on either side of a
// split. Resetting the fade clock at the cut would create a visible flash.
export function splitLayer(layer, frame, id) {
  if (!Number.isInteger(frame) || frame <= layer.start || frame >= layer.end)
    throw Error("Place the playhead inside the selected layer.");
  const second = {
    ...structuredClone(layer),
    id,
    start: frame,
    offset: layer.offset + frame - layer.start,
    name: layer.name.slice(0, 74) + " / 2",
  };
  const continueFade = (part, key, elapsed) => {
    if (!part[key]) return;
    const offset = key + "Offset";
    const n = (part[offset] ?? 0) + elapsed;
    if (n < part[key]) part[offset] = n;
    else {
      delete part[key];
      delete part[offset];
    }
  };
  continueFade(second, "fadeIn", frame - layer.start);
  continueFade(layer, "fadeOut", layer.end - frame);
  layer.end = frame;
  return second;
}
