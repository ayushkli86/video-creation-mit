import { interpolate } from "./motion/timing.js";
import { paintDevice, paintSurface } from "./motion/device.js";

export const FPS = 30,
  W = 1280,
  H = 720;
export const fields = [
  "x",
  "y",
  "scale",
  "rotation",
  "opacity",
  "speed",
  "twist",
];
const deviceFields = [...fields, "tiltX", "tiltY", "progress"];
export function animatedFields(l) {
  if (l.kind === "device")
    return deviceFields.filter((k) => k !== "speed" && k !== "twist");
  return l.kind === "wave" ? fields : fields.slice(0, 5);
}
export function layer(kind, id, name, overrides = {}) {
  return {
    kind,
    id,
    name,
    start: 0,
    end: 180,
    offset: 0,
    x: 640,
    y: 360,
    scale: 1,
    rotation: 0,
    opacity: 1,
    speed: 1,
    twist: 3,
    visible: true,
    text: "Orbit",
    size: 150,
    color: "#f6f7fa",
    ease: "smooth",
    keys: [],
    ...(kind === "device"
      ? {
          tiltX: 0,
          tiltY: 8,
          progress: 0.184,
          goal: 250,
          size: 90,
          face: "daily",
          color: "#ee0045",
          trackColor: "#260911",
          text: "Wednesday, Sep 24,…",
          metric: "CALORIES/DAY",
          high: "225",
          low: "195",
          hiddenParts: [],
        }
      : {}),
    ...overrides,
  };
}
export function initial() {
  return {
    revision: 0,
    name: "Orbital study",
    frames: 180,
    background: "#080a10",
    layers: [
      layer("text", "caption", "Field notes", {
        text: "MOTION    /    STUDY   01",
        x: 84,
        y: 216,
        size: 21,
        color: "#c0c8d3",
        keys: [
          { frame: 0, opacity: 0 },
          { frame: 20, opacity: 1 },
        ],
      }),
      layer("text", "title", "Orbit", {
        text: "Orbit",
        x: 74,
        y: 338,
        size: 184,
        keys: [
          { frame: 0, x: -420, opacity: 0 },
          { frame: 26, x: 74, opacity: 1 },
          { frame: 152, x: 74, opacity: 1 },
          { frame: 179, x: 140, opacity: 0 },
        ],
      }),
      layer("text", "note", "Coordinates", {
        text: "FIG. 01    +    KINETIC FORM",
        size: 17,
        x: 84,
        y: 478,
        color: "#acb2c2",
        keys: [
          { frame: 8, opacity: 0 },
          { frame: 28, opacity: 1 },
        ],
      }),
      layer("wave", "form", "Helix", {
        x: 877,
        y: 360,
        color: "#ff6036",
        keys: [
          { frame: 0, scale: 0.34, rotation: -70 },
          { frame: 36, scale: 1, rotation: -16 },
          { frame: 124, scale: 1.04, rotation: 18 },
          { frame: 179, scale: 0.72, rotation: 88 },
        ],
      }),
      layer("grid", "grid", "Registration marks", {
        color: "#718198",
        opacity: 0.48,
      }),
    ],
  };
}
export function sample(l, f) {
  const v = { ...l };
  for (const key of l.kind === "device" ? deviceFields : fields) {
    const keys = l.keys.filter((k) => k[key] !== undefined);
    if (!keys.length) continue;
    const hi = keys.findIndex((k) => k.frame >= f);
    if (hi <= 0) {
      v[key] = keys[hi === 0 ? 0 : keys.length - 1][key];
      continue;
    }
    const a = keys[hi - 1],
      b = keys[hi];
    const t = interpolate(
      l.ease,
      (f - a.frame) / (b.frame - a.frame),
      a.curves?.[key],
    );
    v[key] = a[key] + (b[key] - a[key]) * t;
  }
  return v;
}
export function putKey(l, frame, props) {
  const key = l.keys.find((k) => k.frame === frame);
  if (key) Object.assign(key, props);
  else l.keys.push({ frame, ...props });
  l.keys.sort((a, b) => a.frame - b.frame);
}
const tau = 2 * Math.PI;
function wave(c, l, f) {
  const time = (f / 30) * l.speed,
    twist = l.twist;
  const curves = [];
  for (let i = 0; i < 122; i++) {
    const u = (tau * i) / 122,
      points = [];
    let depth = 0;
    for (let j = 0; j <= 138; j++) {
      const t = (tau * j) / 138,
        z0 = twist * t + time * 1.6;
      const p = u + 2 * t - time,
        r = 207 + 54 * Math.cos(z0) + 67 * Math.cos(p);
      const X = r * Math.cos(t),
        Y = r * Math.sin(t),
        Z = 78 * Math.sin(z0) + 83 * Math.sin(p);
      const a = 0.82 + 0.4 * Math.sin(time),
        y = Y * Math.cos(a) - Z * Math.sin(a),
        z = Y * Math.sin(a) + Z * Math.cos(a);
      const d = 995 / (1090 - z);
      points.push([X * d, y * d]);
      depth += z;
    }
    curves.push({ points, depth, u });
  }
  curves.sort((a, b) => a.depth - b.depth);
  const gradient = c.createLinearGradient(-230, -225, 214, 258);
  for (const [n, col] of [
    [0, "#ffded1"],
    [0.23, "#ffbd77"],
    [0.47, l.color],
    [0.72, "#e83872"],
    [1, "#6743ff"],
  ])
    gradient.addColorStop(n, col);
  const alpha = c.globalAlpha;
  for (const { points, u } of curves) {
    c.beginPath();
    for (const [x, y] of points) c.lineTo(x, y);
    c.strokeStyle = gradient;
    c.lineWidth = 1.65;
    c.globalAlpha = alpha * (0.62 + 0.3 * Math.cos(u * 2 + time));
    c.stroke();
  }
}
export function frameOpacity(l, f) {
  const fadeIn = l.fadeIn
    ? (f - l.start + (l.fadeInOffset ?? 0)) / l.fadeIn
    : 1;
  const fadeOut = l.fadeOut
    ? (l.end - 1 - f + (l.fadeOutOffset ?? 0)) / l.fadeOut
    : 1;
  return Math.max(0, Math.min(l.opacity, 1)) * Math.min(1, fadeIn, fadeOut);
}
export function draw(c, project, f, images = {}) {
  c.fillStyle = project.background;
  c.fillRect(0, 0, W, H);
  for (const item of [...project.layers].reverse()) {
    if (!item.visible || f < item.start || f >= item.end) continue;
    const l = sample(item, f);
    c.save();
    c.translate(l.x, l.y);
    c.scale(l.scale, l.scale);
    c.rotate((l.rotation * Math.PI) / 180);
    c.globalAlpha = frameOpacity(l, f);
    c.fillStyle = l.color;
    if (l.kind === "text") {
      c.font = "700 " + l.size + "px Studio, sans-serif";
      c.textBaseline = "middle";
      c.fillText(l.text, 0, 0);
    }
    if (l.kind === "wave") wave(c, l, f - l.start + l.offset);
    if (l.kind === "grid") {
      for (let x = -560; x <= 560; x += 80)
        for (let y = -280; y <= 280; y += 80) c.fillRect(x - 1, y - 1, 2, 2);
      for (const x of [-560, 560])
        for (const y of [-280, 280]) {
          c.fillRect(x - 10, y, 21, 1);
          c.fillRect(x, y - 10, 1, 21);
        }
    }
    if (l.kind === "device") paintDevice(c, l);
    if (["rectangle", "disc", "shade"].includes(l.kind)) paintSurface(c, l);
    if (l.kind === "video" && images[l.id]) {
      const img = images[l.id],
        s = Math.min(W / img.width, H / img.height);
      c.drawImage(
        img,
        (-img.width * s) / 2,
        (-img.height * s) / 2,
        img.width * s,
        img.height * s,
      );
    }
    c.restore();
  }
}
