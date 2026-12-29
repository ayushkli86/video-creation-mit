// Rebuild the eight-second Signal launch film. Fully synthetic, offline.
import { createCanvas, ImageData } from "@napi-rs/canvas";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const OUT = 1080;
const SIZE = 2160;
const HALF = SIZE / 2;
const TAU = Math.PI * 2;
const FRAMES = 240;
const FOCAL = 3660;
const CAM_Z = 3.28;
const { sin, cos, abs, max, min, hypot, pow, exp, floor, PI } = Math;

const canvas = createCanvas(SIZE, SIZE);
const ctx = canvas.getContext("2d");
const frameOut = createCanvas(OUT, OUT);
const outCtx = frameOut.getContext("2d");
const bloom = createCanvas(540, 540);
const bloomCtx = bloom.getContext("2d");
const atmosphere = createCanvas(SIZE, SIZE);
const rgbaPix = new Uint8ClampedArray(SIZE * SIZE * 4);
const zbuf = new Float32Array(SIZE * SIZE);
const image = new ImageData(rgbaPix, SIZE, SIZE);

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const mix = (a, b, t) => a + (b - a) * t;
const lerp3 = (a, b, t) => [
  mix(a[0], b[0], t),
  mix(a[1], b[1], t),
  mix(a[2], b[2], t),
];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
function norm3(v) {
  const l = hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}
function hash(n) {
  const x = sin(n * 127.1 + 311.7) * 43758.5453;
  return x - floor(x);
}

function paintAtmosphere() {
  const g = atmosphere.getContext("2d");
  const sky = g.createRadialGradient(
    SIZE * 0.47,
    SIZE * 0.43,
    40,
    SIZE * 0.5,
    SIZE * 0.52,
    SIZE * 0.78,
  );
  sky.addColorStop(0, "#24186e");
  sky.addColorStop(0.22, "#16104e");
  sky.addColorStop(0.5, "#0d0a38");
  sky.addColorStop(0.78, "#080628");
  sky.addColorStop(1, "#040312");
  g.fillStyle = sky;
  g.fillRect(0, 0, SIZE, SIZE);
  const clouds = [
    [0.32, 0.27, 0.32, "rgba(16, 78, 210, 0.34)"],
    [0.67, 0.31, 0.3, "rgba(148, 28, 196, 0.26)"],
    [0.43, 0.6, 0.27, "rgba(8, 150, 210, 0.18)"],
    [0.21, 0.53, 0.21, "rgba(78, 16, 150, 0.2)"],
    [0.73, 0.19, 0.2, "rgba(32, 64, 200, 0.18)"],
    [0.5, 0.35, 0.16, "rgba(210, 48, 196, 0.12)"],
    [0.4, 0.42, 0.12, "rgba(40, 214, 255, 0.1)"],
  ];
  for (const [x, y, r, color] of clouds) {
    const c = g.createRadialGradient(
      x * SIZE,
      y * SIZE,
      10,
      x * SIZE,
      y * SIZE,
      r * SIZE,
    );
    c.addColorStop(0, color);
    c.addColorStop(1, "rgba(1, 1, 10, 0)");
    g.fillStyle = c;
    g.fillRect(0, 0, SIZE, SIZE);
  }
}

function camera(p, t) {
  const yaw = 0.46 + 0.08 * sin(t);
  const pitch = -0.18 + 0.03 * cos(t);
  const cy = cos(yaw),
    sy = sin(yaw);
  const cp = cos(pitch),
    sp = sin(pitch);
  const x1 = p[0] * cy + p[2] * sy;
  const z1 = -p[0] * sy + p[2] * cy;
  return [x1 + 0.01, p[1] * cp - z1 * sp, p[1] * sp + z1 * cp];
}

function camDir(n, t) {
  const yaw = 0.46 + 0.08 * sin(t);
  const pitch = -0.18 + 0.03 * cos(t);
  const cy = cos(yaw),
    sy = sin(yaw);
  const cp = cos(pitch),
    sp = sin(pitch);
  const x1 = n[0] * cy + n[2] * sy;
  const z1 = -n[0] * sy + n[2] * cy;
  return [x1, n[1] * cp - z1 * sp, n[1] * sp + z1 * cp];
}

function towardCam(t) {
  const yaw = 0.46 + 0.08 * sin(t);
  const pitch = -0.18 + 0.03 * cos(t);
  const cy = cos(yaw),
    sy = sin(yaw);
  const cp = cos(pitch),
    sp = sin(pitch);
  return [-(-cp) * sy, -sp, -cp * cy];
}

function project(p) {
  const z = p[2] + CAM_Z;
  const s = FOCAL / z;
  return { x: HALF + p[0] * s, y: HALF - p[1] * s, z };
}

const LIGHT = norm3([-0.46, 0.62, 0.64]);
const FILL = norm3([0.58, -0.22, 0.38]);
const PALETTE = [
  [8, 236, 255],
  [32, 88, 255],
  [128, 46, 255],
  [255, 36, 184],
  [56, 188, 255],
];

const VEILS = [
  {
    x0: -0.05,
    y0: 0.01,
    yaw: 0.28,
    len: 0.44,
    bend: 0.17,
    z: 0.16,
    w: 0.148,
    twist: 0.12,
  },
  {
    x0: 0.07,
    y0: -0.02,
    yaw: -0.36,
    len: 0.42,
    bend: -0.15,
    z: 0.08,
    w: 0.14,
    twist: -0.13,
  },
  {
    x0: 0.0,
    y0: 0.0,
    yaw: 0.06,
    len: 0.46,
    bend: 0.11,
    z: -0.12,
    w: 0.156,
    twist: 0.1,
  },
  {
    x0: -0.06,
    y0: 0.02,
    yaw: 0.78,
    len: 0.36,
    bend: 0.13,
    z: 0.02,
    w: 0.132,
    twist: 0.15,
  },
  {
    x0: 0.06,
    y0: -0.02,
    yaw: -0.72,
    len: 0.35,
    bend: -0.12,
    z: -0.03,
    w: 0.128,
    twist: -0.14,
  },
];

function opal(u, v, shade, rim, spec, id, facing, kind) {
  const view = 1 - facing;
  const irid = 0.5 + 0.5 * sin(u * 9.2 + v * 5.4 + id * 1.37 + view * 8.8);
  const band = 0.5 + 0.5 * sin(u * 4.1 - v * 3.6 - id * 1.05 + facing * 3.2);
  const silk = 0.5 + 0.5 * sin(u * 41 + v * 2.6 + id * 0.73);
  const base = PALETTE[id % PALETTE.length];
  const next = PALETTE[(id + 2) % PALETTE.length];
  let rgb = lerp3(
    base,
    next,
    clamp(0.05 + u * 0.62 + 0.16 * (0.5 + 0.5 * v), 0, 1),
  );
  rgb = lerp3(rgb, [10, 226, 255], irid * (kind ? 0.22 : 0.34));
  rgb = lerp3(
    rgb,
    [255, 40, 196],
    clamp(band * 0.3 + view * (kind ? 0.24 : 0.36), 0, 1),
  );
  rgb = lerp3(
    rgb,
    [255, 252, 255],
    clamp(spec * (kind ? 0.96 : 0.72) + silk * 0.07 * shade, 0, 1),
  );
  const emit = kind ? 0.5 + 0.5 * shade : 0.12 + 0.88 * shade;
  const hot = spec * (kind ? 1.34 : 1.02);
  return [
    clamp(rgb[0] * emit + 18 * rim + 208 * hot, 0, 255),
    clamp(rgb[1] * emit + 36 * rim + 184 * hot, 0, 255),
    clamp(rgb[2] * emit + 78 * rim + 158 * hot, 0, 255),
  ];
}

function veilCenter(id, u, t) {
  const v = VEILS[id];
  const s = (u - 0.5) * 2;
  const flow = t + id * 0.73;
  const along = s * v.len;
  const sway = v.bend * sin(s * PI + 0.1 * sin(flow));
  const lift = 0.016 * sin(s * 2.1 + flow) + 0.008 * cos(s * 3.2 - t);
  return [
    v.x0 + along * sin(v.yaw) + sway * cos(v.yaw) + 0.012 * sin(flow + s * 1.2),
    v.y0 + along * cos(v.yaw) * 0.96 + lift,
    v.z +
      0.09 * cos(s * PI + v.yaw * 0.5) +
      0.016 * sin(flow) +
      0.01 * cos(s * 2.4 - t),
  ];
}

let veilCache = [];
function buildVeilCache(t) {
  veilCache = [];
  for (let id = 0; id < VEILS.length; id++) {
    const pts = [];
    for (let i = 0; i <= 168; i++) pts.push(veilCenter(id, i / 168, t));
    veilCache.push(tubeFrames(pts, towardCam(t)));
  }
}

function sampleVeil(id, u, t) {
  const frames = veilCache[id];
  const x = clamp(u, 0, 1) * (frames.length - 1);
  const i = min(frames.length - 2, floor(x));
  const f = x - i;
  const a = frames[i],
    b = frames[i + 1];
  const T = norm3([
    mix(a.T[0], b.T[0], f),
    mix(a.T[1], b.T[1], f),
    mix(a.T[2], b.T[2], f),
  ]);
  let N = norm3([
    mix(a.N[0], b.N[0], f),
    mix(a.N[1], b.N[1], f),
    mix(a.N[2], b.N[2], f),
  ]);
  N = norm3(sub(N, mul(T, dot(N, T))));
  const twist = VEILS[id].twist * sin(u * 1.12 + t * 0.52 + id * 0.28);
  const B0 = norm3(cross(T, N));
  N = norm3(add(mul(N, cos(twist)), mul(B0, sin(twist))));
  const view = towardCam(t);
  let face = sub(view, mul(T, dot(view, T)));
  if (hypot(face[0], face[1], face[2]) > 1e-4) {
    face = norm3(face);
    if (dot(face, N) < 0) face = mul(face, -1);
    const edge = 1 - abs(dot(N, face));
    const k = 0.4 + 0.42 * clamp((edge - 0.22) / 0.78, 0, 1);
    N = norm3(add(mul(N, 1 - k), mul(face, k)));
    N = norm3(sub(N, mul(T, dot(N, T))));
  }
  return {
    p: [mix(a.p[0], b.p[0], f), mix(a.p[1], b.p[1], f), mix(a.p[2], b.p[2], f)],
    T,
    N,
    W: norm3(cross(T, N)),
  };
}

function filamentCenter(id, u, t) {
  const p = id * 0.71;
  if (id < 10) {
    const host = id % 5;
    const lane = id < 5 ? -0.94 : 0.94;
    const uu = clamp(u * 0.94 + 0.03, 0, 1);
    const fr = sampleVeil(host, uu, t);
    const taper = 0.46 + 0.54 * pow(sin(uu * PI), 0.5);
    const lift = 0.008 + 0.006 * sin(u * 8.6 + t + id);
    return add(
      fr.p,
      add(mul(fr.W, lane * VEILS[host].w * taper), mul(fr.N, lift)),
    );
  }
  if (id < 16) {
    const host = (id - 10) % 5;
    const uu = clamp(u * 0.88 + 0.06, 0, 1);
    const base = veilCenter(host, uu, t);
    const orbit = 0.022 + 0.008 * hash(id + 3);
    const spin = u * 6.2 + t + p;
    return [
      base[0] + orbit * sin(spin),
      base[1] + orbit * 0.5 * cos(spin * 0.92),
      base[2] + orbit * sin(spin * 0.9 + 0.4),
    ];
  }
  const host = (id - 16) % 10;
  const base = filamentCenter(host, u, t);
  return [
    base[0] + 0.009 * sin(u * 11.4 + id + t),
    base[1] + 0.007 * cos(u * 10.2 - t + id),
    base[2] + 0.008 * sin(u * 10.8 + id),
  ];
}

function tubeFrames(points, n0) {
  const frames = [];
  let N = n0 ? n0.slice() : [0.12, 0.18, 1];
  for (let i = 0; i < points.length; i++) {
    const prev = points[max(0, i - 1)];
    const next = points[min(points.length - 1, i + 1)];
    const T = norm3(sub(next, prev));
    N = sub(N, mul(T, dot(N, T)));
    if (hypot(N[0], N[1], N[2]) < 1e-4)
      N = abs(T[1]) < 0.9 ? cross(T, [0, 1, 0]) : cross(T, [1, 0, 0]);
    N = norm3(N);
    frames.push({ p: points[i], T, N, B: norm3(cross(T, N)) });
  }
  return frames;
}

function vert(p, n, u, v, id, kind, t) {
  const cam = camera(p, t);
  const nn = camDir(n, t);
  const pr = project(cam);
  return {
    x: pr.x,
    y: pr.y,
    z: pr.z,
    nx: nn[0],
    ny: nn[1],
    nz: nn[2],
    u,
    v,
    id,
    kind,
  };
}

function collectTris(t) {
  const tris = [];
  const pushQuad = (a, b, c, d) => {
    tris.push(a, b, c, a, c, d);
  };

  buildVeilCache(t);
  const along = 160;
  const across = 28;
  for (let id = 0; id < VEILS.length; id++) {
    const width = VEILS[id].w;
    const thick = 0.02 + 0.006 * hash(id + 8);
    const grid = [];
    for (let i = 0; i <= along; i++) {
      const u = i / along;
      const fr = sampleVeil(id, u, t);
      const taper = 0.42 + 0.58 * pow(sin(u * PI), 0.48);
      const row = [];
      for (let j = 0; j <= across; j++) {
        const v = (j / across) * 2 - 1;
        const billow = 0.04 * sin(u * 2.7 + v * 0.9 + t + id) * (1 - v * v);
        const fold = 0.012 * sin(u * 5.0 - v * 1.3 + id) * (1 - v * v);
        const ridge = thick * (1 - v * v);
        row.push(
          add(
            fr.p,
            add(mul(fr.W, v * width * taper), mul(fr.N, billow + fold + ridge)),
          ),
        );
      }
      grid.push(row);
    }
    const verts = [];
    for (let i = 0; i <= along; i++) {
      const u = i / along;
      const row = [];
      for (let j = 0; j <= across; j++) {
        const v = (j / across) * 2 - 1;
        const du = sub(grid[min(along, i + 1)][j], grid[max(0, i - 1)][j]);
        const dv = sub(grid[i][min(across, j + 1)], grid[i][max(0, j - 1)]);
        row.push(vert(grid[i][j], norm3(cross(du, dv)), u, v, id, 0, t));
      }
      verts.push(row);
    }
    for (let i = 0; i < along; i++) {
      for (let j = 0; j < across; j++) {
        pushQuad(
          verts[i][j],
          verts[i][j + 1],
          verts[i + 1][j + 1],
          verts[i + 1][j],
        );
      }
    }
  }

  const addTube = (id, segs, sides, radius, centerFn) => {
    const pts = [];
    for (let i = 0; i <= segs; i++) pts.push(centerFn(id, i / segs, t));
    const frames = tubeFrames(pts, towardCam(t));
    const rings = frames.map((fr, i) => {
      const u = i / segs;
      const r = radius * pow(sin(u * PI), 0.38);
      const ring = [];
      for (let k = 0; k <= sides; k++) {
        const a = (k / sides) * TAU;
        const n = add(mul(fr.N, cos(a)), mul(fr.B, sin(a)));
        ring.push(vert(add(fr.p, mul(n, r)), n, u, a, id, 1, t));
      }
      return ring;
    });
    for (let i = 0; i < segs; i++) {
      for (let k = 0; k < sides; k++) {
        pushQuad(
          rings[i][k],
          rings[i][k + 1],
          rings[i + 1][k + 1],
          rings[i + 1][k],
        );
      }
    }
  };

  for (let id = 0; id < 10; id++)
    addTube(id, 168, 12, 0.0062 + 0.0013 * hash(id + 4), filamentCenter);
  for (let id = 10; id < 16; id++)
    addTube(id, 148, 10, 0.004 + 0.001 * hash(id + 11), filamentCenter);
  for (let id = 16; id < 24; id++)
    addTube(id, 124, 8, 0.0024 + 0.0007 * hash(id + 21), filamentCenter);

  const packed = [];
  for (let i = 0; i < tris.length; i += 3) {
    packed.push([
      tris[i],
      tris[i + 1],
      tris[i + 2],
      (tris[i].z + tris[i + 1].z + tris[i + 2].z) / 3,
    ]);
  }
  packed.sort((a, b) => b[3] - a[3]);
  const ordered = [];
  for (const tri of packed) ordered.push(tri[0], tri[1], tri[2]);
  return ordered;
}

function raster(tris) {
  rgbaPix.fill(0);
  zbuf.fill(1e9);
  for (let i = 0; i < tris.length; i += 3) {
    const a = tris[i],
      b = tris[i + 1],
      c = tris[i + 2];
    const minX = max(0, floor(min(a.x, b.x, c.x)));
    const maxX = min(SIZE - 1, floor(max(a.x, b.x, c.x)));
    const minY = max(0, floor(min(a.y, b.y, c.y)));
    const maxY = min(SIZE - 1, floor(max(a.y, b.y, c.y)));
    let area = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    if (abs(area) < 0.08) continue;
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const px = x + 0.5,
          py = y + 0.5;
        let w0 = (b.x - px) * (c.y - py) - (b.y - py) * (c.x - px);
        let w1 = (c.x - px) * (a.y - py) - (c.y - py) * (a.x - px);
        let w2 = (a.x - px) * (b.y - py) - (a.y - py) * (b.x - px);
        if (area < 0) {
          w0 = -w0;
          w1 = -w1;
          w2 = -w2;
        }
        if (w0 < -0.02 || w1 < -0.02 || w2 < -0.02) continue;
        const inv = 1 / abs(area);
        w0 *= inv;
        w1 *= inv;
        w2 *= inv;
        const z = a.z * w0 + b.z * w1 + c.z * w2;
        const idx = y * SIZE + x;
        if (z >= zbuf[idx] + 0.0008) continue;
        let nx = a.nx * w0 + b.nx * w1 + c.nx * w2;
        let ny = a.ny * w0 + b.ny * w1 + c.ny * w2;
        let nz = a.nz * w0 + b.nz * w1 + c.nz * w2;
        const nl = hypot(nx, ny, nz) || 1;
        nx /= nl;
        ny /= nl;
        nz /= nl;
        const back = nz < 0;
        if (back) {
          nx = -nx;
          ny = -ny;
          nz = -nz;
        }
        const u = a.u * w0 + b.u * w1 + c.u * w2;
        const v = a.v * w0 + b.v * w1 + c.v * w2;
        const ndotl = nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2];
        const ndotf = nx * FILL[0] + ny * FILL[1] + nz * FILL[2];
        const facing = abs(nz);
        const lambert = clamp(ndotl, 0, 1) * 0.86 + clamp(ndotf, 0, 1) * 0.14;
        const rim = pow(1 - facing, 1.55);
        let spec, shade, core;
        if (a.kind) {
          core = pow(facing, 2.6) * 0.62;
          spec = pow(clamp(ndotl, 0, 1), 36) * (0.24 + 0.76 * facing) + core;
          shade = 0.16 + 0.84 * lambert * (0.26 + 0.74 * facing);
          if (back) shade *= 0.42;
        } else {
          core = pow(1 - abs(v), 2.4) * 0.18 + pow(abs(v), 5.4) * 0.34;
          spec = pow(clamp(ndotl, 0, 1), 20) * (0.18 + 0.82 * facing) + core;
          shade = 0.04 + 0.96 * lambert * (0.1 + 0.9 * facing);
          if (back) shade *= 0.3;
        }
        const rgb = opal(u, v, shade, rim, spec, a.id, facing, a.kind);
        const fog = clamp((z - 2.55) / 2.3, 0, 0.72);
        let alpha = a.kind ? 1 : 0.94 + 0.04 * (1 - v * v) + 0.02 * rim;
        if (!a.kind) alpha *= 0.28 + 0.72 * pow(sin(clamp(u, 0, 1) * PI), 0.62);
        const o = idx * 4;
        const srcA = clamp(alpha * (1 - fog * 0.1), 0, 1);
        const dstA = rgbaPix[o + 3] / 255;
        const outA = srcA + dstA * (1 - srcA);
        const mixc = (s, d) => (s * srcA + d * dstA * (1 - srcA)) / (outA || 1);
        rgbaPix[o] = mixc(mix(rgb[0], 5, fog), rgbaPix[o]);
        rgbaPix[o + 1] = mixc(mix(rgb[1], 3, fog), rgbaPix[o + 1]);
        rgbaPix[o + 2] = mixc(mix(rgb[2], 24, fog), rgbaPix[o + 2]);
        rgbaPix[o + 3] = outA * 255;
        if (a.kind || srcA > 0.55) zbuf[idx] = min(zbuf[idx], z);
      }
    }
  }
}

function extractBloom() {
  bloomCtx.clearRect(0, 0, 540, 540);
  bloomCtx.drawImage(canvas, 0, 0, 540, 540);
  const pix = bloomCtx.getImageData(0, 0, 540, 540);
  const d = pix.data;
  for (let i = 0; i < d.length; i += 4) {
    const l = d[i] * 0.24 + d[i + 1] * 0.46 + d[i + 2] * 0.3;
    const k = l > 58 ? (l - 58) / 197 : 0;
    d[i] *= k;
    d[i + 1] *= k;
    d[i + 2] *= k;
  }
  bloomCtx.putImageData(pix, 0, 0);
}

function paint(frame) {
  const t = ((frame + 150) / FRAMES) * TAU;
  raster(collectTris(t));
  ctx.drawImage(atmosphere, 0, 0);
  const halo = ctx.createRadialGradient(
    HALF,
    HALF + 4,
    20,
    HALF,
    HALF,
    SIZE * 0.32,
  );
  halo.addColorStop(0, "rgba(108, 88, 255, 0.28)");
  halo.addColorStop(0.4, "rgba(24, 186, 240, 0.14)");
  halo.addColorStop(0.72, "rgba(186, 46, 210, 0.08)");
  halo.addColorStop(1, "rgba(6, 4, 22, 0)");
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, SIZE, SIZE);
  ctx.drawImage(createCanvasFromPixels(), 0, 0);

  extractBloom();
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.filter = "blur(26px)";
  ctx.globalAlpha = 0.58;
  ctx.drawImage(bloom, 0, 0, SIZE, SIZE);
  ctx.filter = "blur(7px)";
  ctx.globalAlpha = 0.36;
  ctx.drawImage(bloom, 0, 0, SIZE, SIZE);
  ctx.restore();

  const vig = ctx.createRadialGradient(
    HALF,
    HALF,
    SIZE * 0.34,
    HALF,
    HALF,
    SIZE * 0.78,
  );
  vig.addColorStop(0, "rgba(5,4,18,0)");
  vig.addColorStop(0.8, "rgba(5,4,18,0.1)");
  vig.addColorStop(1, "rgba(3,2,12,0.46)");
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, SIZE, SIZE);

  outCtx.imageSmoothingEnabled = true;
  outCtx.imageSmoothingQuality = "high";
  outCtx.drawImage(canvas, 0, 0, OUT, OUT);
  const graded = outCtx.getImageData(0, 0, OUT, OUT);
  const gd = graded.data;
  for (let i = 0; i < gd.length; i += 4) {
    let r = gd[i],
      g = gd[i + 1],
      b = gd[i + 2];
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    r = y + (r - y) * 1.18;
    g = y + (g - y) * 1.18;
    b = y + (b - y) * 1.18;
    gd[i] = clamp((r - 2) * 1.04, 0, 255);
    gd[i + 1] = clamp((g - 2) * 1.03, 0, 255);
    gd[i + 2] = clamp((b - 1) * 1.05, 0, 255);
  }
  outCtx.putImageData(graded, 0, 0);
}

const layer = createCanvas(SIZE, SIZE);
const layerCtx = layer.getContext("2d");
function createCanvasFromPixels() {
  layerCtx.putImageData(image, 0, 0);
  return layer;
}

function score() {
  const sr = 48000;
  const n = 8 * sr;
  const pcm = Buffer.alloc(n * 4);
  const hz = (m) => 440 * 2 ** ((m - 69) / 12);
  const chords = [
    [38, 50, 57, 62, 65, 69],
    [36, 48, 55, 60, 64, 67],
    [41, 53, 57, 60, 65, 72],
    [33, 45, 52, 57, 60, 64],
  ];
  let nse = 90210;
  const noise = () => {
    nse = (1664525 * nse + 1013904223) >>> 0;
    return nse / 2 ** 32;
  };
  for (let i = 0; i < n; i++) {
    const time = i / sr;
    const chord = chords[floor(time / 2) % 4];
    const env = min(1, time * 2.4) * min(1, (8 - time) * 2.0);
    let left = 0,
      right = 0;
    const drone = hz(chord[0]);
    const d =
      0.18 * sin(TAU * drone * time) +
      0.09 * sin(TAU * drone * 2.003 * time) +
      0.05 * sin(TAU * hz(chord[1]) * time);
    left += d;
    right += d * 0.96;
    for (let v = 2; v < chord.length; v++) {
      const f = hz(chord[v]);
      const swell =
        0.05 * (0.6 + 0.4 * sin(TAU * (0.07 + v * 0.01) * time + v));
      const pad =
        swell *
        (sin(TAU * f * time + v) +
          0.45 * sin(TAU * f * 1.002 * time) +
          0.22 * sin(TAU * f * 2 * time));
      left += pad * (v % 2 ? 0.68 : 1);
      right += pad * (v % 2 ? 1 : 0.68);
    }
    const step = floor(time * 4);
    const note = chord[2 + (step % 4)];
    const pulse = time % 0.25;
    const bell =
      0.11 *
      sin(TAU * hz(note + 12) * pulse) *
      exp(-7.4 * pulse) *
      min(1, pulse * 90);
    const pan = 0.5 + 0.38 * sin(step * 1.7);
    left += bell * (1 - pan);
    right += bell * pan;
    const air =
      (noise() * 2 - 1) * 0.015 * (0.4 + 0.6 * sin(TAU * 0.25 * time) ** 2);
    left += air;
    right += air * 0.8 + (noise() * 2 - 1) * 0.005;
    const hit = time % 2;
    const boom =
      0.2 *
      sin(TAU * (42 + 18 * exp(-18 * hit)) * hit) *
      exp(-5.5 * hit) *
      min(1, hit * 40);
    left += boom;
    right += boom;
    const shimmer =
      0.032 *
      sin(TAU * hz(81) * time + 2 * sin(TAU * 0.5 * time)) *
      (0.5 + 0.5 * sin((TAU * time) / 8));
    left += shimmer * 0.7;
    right += shimmer;
    const fade = env * 0.84;
    pcm.writeInt16LE(clamp(left * fade * 28000, -32767, 32767) | 0, i * 4);
    pcm.writeInt16LE(clamp(right * fade * 28000, -32767, 32767) | 0, i * 4 + 2);
  }
  return pcm;
}

paintAtmosphere();

const target = fileURLToPath(new URL("./signal.mp4", import.meta.url));
const dir = mkdtempSync(target + ".build-");
const output = join(dir, "video.mp4");
const audio = join(dir, "synth.raw");
try {
  writeFileSync(audio, score());
  const child = spawn(
    "ffmpeg",
    [
      "-nostdin",
      "-v",
      "error",
      "-y",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgba",
      "-s",
      OUT + "x" + OUT,
      "-r",
      "30",
      "-i",
      "pipe:0",
      "-f",
      "s16le",
      "-ar",
      "48000",
      "-ac",
      "2",
      "-i",
      audio,
      "-c:v",
      "libx264",
      "-preset",
      "medium",
      "-crf",
      "18",
      "-g",
      "30",
      "-vf",
      "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p",
      "-colorspace",
      "bt709",
      "-color_primaries",
      "bt709",
      "-color_trc",
      "bt709",
      "-color_range",
      "tv",
      "-x264-params",
      "colorprim=bt709:transfer=bt709:colormatrix=bt709",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-b:a",
      "160k",
      "-ar",
      "48000",
      "-movflags",
      "+faststart",
      output,
    ],
    { stdio: ["pipe", "ignore", "inherit"] },
  );
  const done = once(child, "close");
  for (let f = 0; f < FRAMES; f++) {
    paint(f);
    if (!child.stdin.write(Buffer.from(frameOut.data())))
      await once(child.stdin, "drain");
  }
  child.stdin.end();
  if ((await done)[0] !== 0) throw Error("Signal encoding failed.");
  renameSync(output, target);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
