const LINEAR = [0, 0, 1, 1];
export const MAX_TITLE_KEYS = 120;
export const MAX_TITLE_FRAME = 17999;

const clamp01 = (n) => (n < 0 ? 0 : n > 1 ? 1 : n);
const lerp = (a, b, t) => a + (b - a) * t;

function bezier(t, a, b) {
  const mt = 1 - t;
  return 3 * mt * mt * t * a + 3 * mt * t * t * b + t * t * t;
}

function bezierDeriv(t, a, b) {
  const mt = 1 - t;
  return 3 * mt * mt * a + 6 * mt * t * (b - a) + 3 * t * t * (1 - b);
}

function solveX(x1, x2, x) {
  let t = x;
  for (let i = 0; i < 8; i++) {
    const err = bezier(t, x1, x2) - x;
    if (Math.abs(err) < 1e-12) return t;
    const d = bezierDeriv(t, x1, x2);
    if (Math.abs(d) < 1e-6) break;
    t -= err / d;
  }
  let lo = 0;
  let hi = 1;
  t = x;
  for (let i = 0; i < 44; i++) {
    const est = bezier(t, x1, x2);
    if (Math.abs(est - x) < 1e-12) return t;
    if (x > est) lo = t;
    else hi = t;
    t = (lo + hi) / 2;
  }
  return t;
}

function curveOf(curve) {
  if (!Array.isArray(curve) || curve.length !== 4) return LINEAR;
  const x1 = Number(curve[0]);
  const y1 = Number(curve[1]);
  const x2 = Number(curve[2]);
  const y2 = Number(curve[3]);
  if (![x1, y1, x2, y2].every(Number.isFinite)) return LINEAR;
  return [clamp01(x1), clamp01(y1), clamp01(x2), clamp01(y2)];
}

export function sampleCurve(curve, t) {
  const x = clamp01(Number(t) || 0);
  if (x === 0 || x === 1) return x;
  const [x1, y1, x2, y2] = curveOf(curve);
  if (x1 === y1 && x2 === y2) return x;
  return bezier(solveX(x1, x2, x), y1, y2);
}

function poseOf(key) {
  return { x: key.x, y: key.y, opacity: key.opacity, scale: key.scale };
}

export function sampleTitle(output, relativeFrame) {
  const keys = output?.keys;
  if (!Array.isArray(keys) || keys.length === 0) {
    return { x: output?.x, y: output?.y, opacity: 1, scale: 1 };
  }
  const list = keys; // The store requires strictly ordered, unique frame indices.
  const frame = Number(relativeFrame);
  if (!(frame > list[0].frame)) return poseOf(list[0]);
  const last = list[list.length - 1];
  if (frame >= last.frame) return poseOf(last);
  let i = 1,
    right = list.length - 1;
  while (i < right) {
    const mid = (i + right) >>> 1;
    if (list[mid].frame < frame) i = mid + 1;
    else right = mid;
  }
  const b = list[i];
  if (b.frame === frame) return poseOf(b);
  const a = list[i - 1];
  const span = b.frame - a.frame;
  const t = span > 0 ? (frame - a.frame) / span : 1;
  const e = sampleCurve(a.curve, t);
  return {
    x: a.path ? cubic(a.x, a.path[0], a.path[2], b.x, e) : lerp(a.x, b.x, e),
    y: a.path ? cubic(a.y, a.path[1], a.path[3], b.y, e) : lerp(a.y, b.y, e),
    opacity: lerp(a.opacity, b.opacity, e),
    scale: lerp(a.scale, b.scale, e),
  };
}

function finite(n, label) {
  const v = Number(n);
  if (!Number.isFinite(v)) throw Error(label + " must be a finite number.");
  return v;
}

function unit(n, label) {
  const v = finite(n, label);
  if (v < 0 || v > 1) throw Error(label + " must be between 0 and 1.");
  return v;
}

export function validateKeys(keys) {
  if (!Array.isArray(keys)) throw Error("Title keys must be a list.");
  if (keys.length > MAX_TITLE_KEYS)
    throw Error("Use at most " + MAX_TITLE_KEYS + " title keys.");
  const out = [];
  let prev = -1;
  for (const key of keys) {
    if (!key || typeof key !== "object" || Array.isArray(key))
      throw Error("Each title key must be an object.");
    const frame = key.frame;
    if (!Number.isInteger(frame) || frame < 0 || frame > MAX_TITLE_FRAME)
      throw Error("Title key frames must be integers from 0 to 17999.");
    if (frame <= prev)
      throw Error("Title keys must be sorted by unique frames.");
    prev = frame;
    const scale = finite(key.scale, "Scale");
    if (scale < 0.25 || scale > 2)
      throw Error("Scale must be between 0.25 and 2.");
    const curve = key.curve;
    if (!Array.isArray(curve) || curve.length !== 4)
      throw Error("Each title key needs a cubic curve [x1, y1, x2, y2].");
    const x1 = unit(curve[0], "Curve x1");
    const y1 = unit(curve[1], "Curve y1");
    const x2 = unit(curve[2], "Curve x2");
    const y2 = unit(curve[3], "Curve y2");
    if (x1 > x2) throw Error("Curve x1 must be less than or equal to x2.");
    if (
      key.path !== undefined &&
      (!Array.isArray(key.path) || key.path.length !== 4)
    )
      throw Error("Supply two normalized spatial handles.");
    out.push({
      ...(key.path
        ? { path: key.path.map((n) => unit(n, "Spatial handle")) }
        : {}),
      frame,
      x: unit(key.x, "X"),
      y: unit(key.y, "Y"),
      opacity: unit(key.opacity, "Opacity"),
      scale,
      curve: [x1, y1, x2, y2],
    });
  }
  return out;
}

function cubic(a, b, c, d, t) {
  const u = 1 - t;
  return u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d;
}

function segments(a, b, c, d, t) {
  const ab = lerp(a, b, t),
    bc = lerp(b, c, t),
    cd = lerp(c, d, t);
  const mid1 = lerp(ab, bc, t),
    mid2 = lerp(bc, cd, t);
  return [ab, mid1, lerp(mid1, mid2, t), mid2, cd];
}

export function spatialHandles(a, b) {
  if (a.path) return a.path.slice();
  return [
    lerp(a.x, b.x, 1 / 3),
    lerp(a.y, b.y, 1 / 3),
    lerp(a.x, b.x, 2 / 3),
    lerp(a.y, b.y, 2 / 3),
  ];
}

// Split both curves at the playhead. Merely adding a key preserves the
// existing trajectory, timing, opacity and scale on either side.
export function insertKey(output, frame) {
  const keys = structuredClone(output.keys ?? []);
  if (keys.some((k) => k.frame === frame)) return keys;
  if (keys.length >= MAX_TITLE_KEYS)
    throw Error("Select an existing key or remove one before adding motion.");
  const key = { frame, ...sampleTitle(output, frame), curve: [...LINEAR] };
  let index = keys.findIndex((k) => k.frame > frame);
  if (index < 0) index = keys.length;
  const a = keys[index - 1],
    b = keys[index];
  if (a && b) {
    const t = (frame - a.frame) / (b.frame - a.frame);
    const [x1, y1, x2, y2] = a.curve;
    const param = solveX(x1, x2, t);
    const [ax, bx, x, cx, dx] = segments(0, x1, x2, 1, param);
    const [ay, by, y, cy, dy] = segments(0, y1, y2, 1, param);
    if (x > 0 && x < 1 && y > 0 && y < 1) {
      a.curve = [ax / x, ay / y, bx / x, by / y].map(clamp01);
      key.curve = [
        (cx - x) / (1 - x),
        (cy - y) / (1 - y),
        (dx - x) / (1 - x),
        (dy - y) / (1 - y),
      ].map(clamp01);
    }
    if (a.path) {
      const [px, qx, , rx, sx] = segments(a.x, a.path[0], a.path[2], b.x, y);
      const [py, qy, , ry, sy] = segments(a.y, a.path[1], a.path[3], b.y, y);
      a.path = [px, py, qx, qy];
      key.path = [rx, ry, sx, sy];
    }
  }
  keys.splice(index, 0, key);
  return keys;
}

function translate(path, offset, dx, dy) {
  path[offset] = clamp01(path[offset] + dx);
  path[offset + 1] = clamp01(path[offset + 1] + dy);
}

export function moveKey(keys, index, coords) {
  const key = keys[index];
  const dx = (coords.x ?? key.x) - key.x,
    dy = (coords.y ?? key.y) - key.y;
  if (key.path) translate(key.path, 0, dx, dy);
  if (keys[index - 1]?.path) translate(keys[index - 1].path, 2, dx, dy);
  Object.assign(key, coords);
}

// Scale belongs to the title pose, so a first resize creates a held key.
// Inserting between keys splits both the easing and the spatial curve first.
export function scaleAt(output, frame, scale) {
  if (frame < 0 || frame >= output.titleFrames)
    throw Error("Seek to a visible title frame to resize.");
  if (!Number.isFinite(scale) || scale < 0.25 || scale > 2)
    throw Error("Use a title scale from 25% to 200%.");
  const keys = insertKey(output, frame);
  keys.find((key) => key.frame === frame).scale = scale;
  return { keys };
}

export function positionAt(output, frame, coords) {
  if (!output.keys?.length) return coords;
  if (frame < 0 || frame >= output.titleFrames)
    throw Error("Seek to a visible title frame to edit the path.");
  const keys = insertKey(output, frame);
  moveKey(
    keys,
    keys.findIndex((k) => k.frame === frame),
    coords,
  );
  return { keys };
}

export function outputPatch(output, changes) {
  if (
    !output.keys?.length ||
    changes.keys ||
    !("x" in changes || "y" in changes)
  )
    return changes;
  const dx = (changes.x ?? output.x) - output.x,
    dy = (changes.y ?? output.y) - output.y;
  const keys = structuredClone(output.keys);
  for (const key of keys) {
    key.x = clamp01(key.x + dx);
    key.y = clamp01(key.y + dy);
    if (key.path) {
      translate(key.path, 0, dx, dy);
      translate(key.path, 2, dx, dy);
    }
  }
  return { ...changes, keys };
}
