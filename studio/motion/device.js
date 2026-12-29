// A pinhole camera projects the glass, case and each screen path. World coordinates
// stay in the shared 1280 × 720 composition. Editing handles use the same projector.
const rad = Math.PI / 180;
const tau = Math.PI * 2;
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const WIDTH = 390,
  TOP = -314,
  HEIGHT = 844;
export const deviceParts = (l) => [
  ["dial", "Group", "group", "Activity ring"],
  ["trail", "Path", "spline", "Ring track", "dial"],
  ["arc", "Path", "spline", "Activity progress", "dial"],
  ...(l.face === "chart"
    ? [
        ["histogram", "Group", "group", "Activity chart"],
        ["bars", "Path", "spline", "Hourly calories", "histogram"],
        ["goal", "Ellipse", "circle", "Goal marker", "histogram"],
        ["metric", l.metric, "type", "Chart label", "histogram"],
        ["high", l.high, "type", "Upper axis label", "histogram"],
        ["low", l.low, "type", "Lower axis label", "histogram"],
      ]
    : []),
  ["screen", "Display", "image", "Screen and date"],
];

export function projection(l) {
  // The keyframed tilt is relative to the camera's three-quarter view.
  const a = clamp(l.tiltY + 34, -76, 76) * rad;
  const b = clamp(l.tiltX + 14, -65, 65) * rad;
  const ca = Math.cos(a),
    sa = Math.sin(a),
    cb = Math.cos(b),
    sb = Math.sin(b);
  return (x, y, d = 0) => {
    const z = x * sa - d * ca;
    const lens = 972 / (972 - z * cb + y * sb);
    return [
      1.15 * (x * ca + d * sa) * lens,
      -22 + (1.15 * (y * cb + z * sb) + 22) * lens,
    ];
  };
}
export function deviceCorners(l, part) {
  const pos = projection(l);
  const corners = (x, y, w, h) => [
    pos(x, y),
    pos(x + w, y),
    pos(x + w, y + h),
    pos(x, y + h),
  ];
  if (["dial", "arc", "trail"].includes(part)) {
    const chart = l.face === "chart";
    const size = chart ? l.size * 0.38 + 6 : l.size + 17;
    return corners(
      (chart ? 111 : 4) - size,
      (chart ? 122 : 0) - size,
      2 * size,
      2 * size,
    );
  }
  if (["histogram", "bars", "metric", "goal", "high", "low"].includes(part))
    return corners(-162, -153, 324, 236);
  const left = l.tiltY < -34 ? 32 : 0,
    right = 32 - left;
  return [
    pos(-WIDTH / 2, TOP, left),
    pos(WIDTH / 2, TOP, right),
    pos(WIDTH / 2, TOP + HEIGHT, right),
    pos(-WIDTH / 2, TOP + HEIGHT, left),
  ];
}
function stops(g, stops) {
  for (const [t, color] of stops) g.addColorStop(t, color);
  return g;
}

export function paintDevice(c, l) {
  const project = projection(l);
  let offsetY = 0;
  const pos = (x, y, d) => project(x, y + offsetY, d);
  const hidden = new Set(l.hiddenParts);
  const progress = clamp(l.progress, 0, 1);
  const white = "#e9e9ee";
  function path(points, fill, stroke, weight = 1) {
    c.beginPath();
    for (let i = 0; i < points.length; i++) {
      const [x, y] = points[i];
      if (i === 0) c.moveTo(x, y);
      else c.lineTo(x, y);
    }
    if (fill) {
      c.closePath();
      c.fillStyle = fill;
      c.fill();
    }
    if (stroke) {
      c.lineWidth = weight;
      c.strokeStyle = stroke;
      c.stroke();
    }
  }
  function rounded(x, y, w, h, r, d = 0) {
    const out = [];
    const corners = [
      [x + w - r, y + r],
      [x + w - r, y + h - r],
      [x + r, y + h - r],
      [x + r, y + r],
    ];
    for (let i = 0; i < 4; i++) {
      const [cx, cy] = corners[i];
      for (let j = 0; j <= 12; j++) {
        const a = ((i - 1 + j / 12) * tau) / 4;
        out.push(pos(cx + Math.cos(a) * r, cy + Math.sin(a) * r, d));
      }
    }
    return out;
  }
  function rect(x, y, w, h, r, fill, stroke, width = 1) {
    path(rounded(x, y, w, h, r), fill, stroke, width);
  }
  // Draw small typography in the tangent plane at its optical centre.
  function label(text, x, y, size, fill = white, align = "left", max = 300) {
    c.save();
    c.font = "700 " + size + "px Studio, sans-serif";
    const w = Math.min(max, c.measureText(text).width);
    const center =
      x + (align === "left" ? w / 2 : align === "right" ? -w / 2 : 0);
    const [ox, oy] = pos(center, y),
      [ux, uy] = pos(center + 1, y),
      [vx, vy] = pos(center, y + 1);
    c.transform(ux - ox, uy - oy, vx - ox, vy - oy, ox, oy);
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillStyle = fill;
    c.fillText(text, 0, 0, max);
    c.restore();
  }
  function disc(x, y, r, fill) {
    rect(x - r, y - r, 2 * r, 2 * r, r, fill);
  }
  // Form the band from projected inner and outer arcs to preserve perspective.
  function arc(x, y, r, width, ratio, color) {
    if (ratio <= 0) return;
    const n = Math.max(2, Math.ceil(ratio * r * 1.7));
    const pt = (i, radius) => {
      const a = (i / n) * ratio * tau;
      return pos(x + radius * Math.sin(a), y - radius * Math.cos(a));
    };
    const ps = [];
    const half = width / 2;
    for (let i = 0; i <= n; i++) ps.push(pt(i, r + half));
    for (let i = n; i >= 0; i--) ps.push(pt(i, r - half));
    path(ps, color);
    if (ratio < 1) {
      disc(x, y - r, half, color);
      disc(
        x + r * Math.sin(ratio * tau),
        y - r * Math.cos(ratio * tau),
        half,
        color,
      );
    }
  }
  function line(points, color, weight = 1) {
    path(
      points.map(([x, y]) => pos(x, y)),
      null,
      color,
      weight,
    );
  }
  function gloss(y0, y1, colors) {
    return stops(
      c.createLinearGradient(0, pos(0, y0)[1], 0, pos(0, y1)[1]),
      colors,
    );
  }
  function shell() {
    // Layered rounded bevels catch a strip light along the far edge.
    const side = l.tiltY < -34 ? -1 : 1;
    const rim = gloss(TOP, TOP + HEIGHT, [
      [0, "#09090a"],
      [0.06, "#08070b"],
      [0.083, "#45445a"],
      [0.109, "#d4d7e9"],
      [0.135, "#9798b4"],
      [0.151, "#fcfcff"],
      [0.211, "#fff9ee"],
      [0.32, "#ffffff"],
      [0.366, "#8f8faf"],
      [0.416, "#171625"],
      [0.48, "#030305"],
      [0.76, "#020203"],
      [0.95, "#4c4652"],
      [1, "#07070b"],
    ]);
    const metal = gloss(TOP, TOP + HEIGHT, [
      [0, "#09090b"],
      [0.074, "#09090c"],
      [0.123, "#938b82"],
      [0.155, "#fff5df"],
      [0.302, "#fffffc"],
      [0.343, "#b7b8ce"],
      [0.41, "#14141b"],
      [0.54, "#010103"],
      [1, "#242225"],
    ]);
    for (const [z, fill] of [
      [40, "#060507"],
      [39, "#65677a"],
      [38, rim],
      [25, rim],
      [18, metal],
      [9, "#100e0e"],
      [5, "#030304"],
    ]) {
      path(rounded(-195, TOP, WIDTH, HEIGHT, 62, z), fill);
    }
    // A pill-shaped side button and two thin antenna breaks follow the metal.
    const edge = (z, y) => pos(side * 195, y, z);
    for (const y of [-230, 416])
      path(
        [edge(8, y), edge(38, y), edge(38, y + 3), edge(8, y + 3)],
        "#07091640",
      );
    for (const [a, b] of side === 1
      ? [[-71, 24]]
      : [
          [-176, -130],
          [-106, -56],
          [-48, 1],
        ]) {
      const button = [
        edge(10, a + 6),
        edge(15, a),
        edge(21, a + 1),
        edge(23, a + 6),
        edge(23, b - 5),
        edge(20, b),
        edge(11, b - 2),
        edge(10, b - 7),
      ];
      path(
        button,
        gloss(a, b, [
          [0, "#b2b1c6"],
          [0.05, "#252634"],
          [0.7, "#0a0a11"],
          [1, "#010102"],
        ]),
        "#171622",
        1.3,
      );
    }
    const edgeLight = gloss(TOP, TOP + HEIGHT, [
      [0, "#3d3a3f"],
      [0.02, "#101016"],
      [0.08, "#030305"],
      [0.28, "#09090c"],
      [0.54, "#020203"],
      [0.93, "#040405"],
      [1, "#39333f"],
    ]);
    path(rounded(-195, TOP, WIDTH, HEIGHT, 62), "#010103", edgeLight, 2);
    const glass = gloss(TOP, TOP + HEIGHT, [
      [0, "#0b0b0d"],
      [0.138, "#0a090e"],
      [0.249, "#09090d"],
      [0.365, "#040407"],
      [0.425, "#010102"],
      [0.67, "#030304"],
      [1, "#0c0c10"],
    ]);
    path(rounded(-187, TOP + 8, 374, HEIGHT - 16, 56), glass, "#0b0b0f", 1.5);
    c.save();
    c.clip();
    const [x0, y0] = pos(-178, -82),
      [x1, y1] = pos(170, -137);
    c.fillStyle = stops(c.createLinearGradient(x0, y0, x1, y1), [
      [0, "#000003ac"],
      [0.12, "#01010344"],
      [0.49, "#21212516"],
      [0.91, "#18181b40"],
      [1, "#09090c40"],
    ]);
    c.fillRect(-1200, -1800, 2400, 3600);
    c.restore();
  }
  // A soft reflection follows the projected metal edge and fades away when
  // the glass faces the camera. It is part of the picture in both renderers.
  function edgeReflection() {
    const side = l.tiltY < -34 ? -195 : 195;
    const span =
      Math.sign(side) * (pos(side, -160, 39)[0] - pos(side, -160)[0]);
    if (span <= 0) return;
    const [x, y] = pos(side, -263, 25);
    const [u, v] = pos(side, -42, 25);
    c.save();
    c.globalAlpha *= Math.min(1, span / 24);
    c.translate((x + u) / 2, (y + v) / 2);
    c.rotate(Math.atan2(v - y, u - x));
    c.scale(Math.hypot(u - x, v - y) * 0.66, Math.min(48, span * 1.65));
    c.fillStyle = stops(c.createRadialGradient(0, 0, 0, 0, 0, 1), [
      [0, "#e5e7ff67"],
      [0.32, "#d0ddff35"],
      [0.75, "#a9b8ed09"],
      [1, "#a9b8ed00"],
    ]);
    c.fillRect(-1, -1, 2, 2);
    c.restore();
  }
  function header() {
    rect(-49, -294, 98, 31, 15, "#09090b");
    disc(34, -279, 8, "#030305");
    disc(35, -277, 3, "#090a12");
    c.save();
    c.shadowColor = "#e9eaff98";
    c.shadowBlur = 8;
    label("9:41", -143, -282, 15);
    for (let i = 0; i < 4; i++)
      rect(80 + i * 4.8, -274 - i * 2.7, 3.2, 4.2 + i * 2.7, 1.3, white);
    for (let i = 0; i < 3; i++) {
      const points = [];
      for (let j = -5; j <= 5; j++) {
        const a = (j / 5) * 0.8,
          r = 10 - i * 3.6;
        points.push([111 + Math.sin(a) * r, -272 - Math.cos(a) * r]);
      }
      line(points, white, 2.1);
    }
    rect(126, -283, 21, 11, 3.5, "#dedfe7", "#858790", 1.2);
    rect(148, -280, 1.8, 5, 0.9, "#a4a4b0");
    c.restore();
    const button = gloss(-256, -210, [
      [0, "#2b2b2fec"],
      [0.48, "#1b1b20"],
      [1, "#24242a"],
    ]);
    rect(-174, -253, 34, 34, 17, button, "#39393c");
    rect(66, -253, 97, 36, 18, button, "#39393c");
    c.save();
    c.shadowColor = "#ebedff9c";
    c.shadowBlur = 8;
    line(
      [
        [-154, -242],
        [-160, -236],
        [-154, -230],
      ],
      white,
      2.3,
    );
    label(l.text, -124, -236, 14.5, white, "left", 175);
    rect(79, -242, 17, 14, 2, null, white, 1.7);
    line(
      [
        [80, -238],
        [96, -238],
      ],
      white,
      1.5,
    );
    for (let j = 0; j < 2; j++)
      for (let i = 0; i < 4; i++) disc(82 + i * 3.4, -235 + j * 3, 1, white);
    rect(131, -239, 15, 13, 2.5, null, white, 1.6);
    line(
      [
        [138.5, -233],
        [138.5, -245],
      ],
      white,
      1.5,
    );
    line(
      [
        [135, -242],
        [138.5, -245],
        [142, -242],
      ],
      white,
      1.8,
    );
    c.restore();
  }
  function week() {
    for (let i = 0; i < 7; i++) {
      const x = -162 + i * 52;
      if (i === 2) disc(x, -201, 8, "#d5d4db");
      label(
        "MTWTFSS"[i],
        x,
        -201,
        8,
        i === 2 ? "#2d2b37" : i === 3 ? l.color : "#9f9eaa",
        "center",
      );
      arc(x, -174, 12.5, 6, 1, "#2b111b");
      if (i === 2 || i === 3)
        arc(x, -174, 12.5, 6, i === 2 ? progress : 0.012, l.color);
    }
  }
  function histogram(y, details) {
    const fg = details ? white : "#858591";
    if (!details) label("TOTAL", -156, y - 12, 9, fg);
    if (details && !hidden.has("metric"))
      label(l.metric, -156, y - 25, 13, white);
    for (let j = 0; j < 4; j++) {
      const yy = y + j * (details ? 53 : 21);
      line(
        [
          [-156, yy],
          [156, yy],
        ],
        "#313136",
        0.8,
      );
      if (details && j < 2 && !hidden.has(j ? "low" : "high"))
        label(j ? l.low : l.high, -156, yy + 9, 11, fg);
    }
    if (!hidden.has("bars"))
      for (let i = 0; i < 74; i++) {
        const x = -151 + i * 4.1;
        const pulse =
          Math.exp(-(((i - 28) / 6) ** 2)) +
          0.72 * Math.exp(-(((i - 53) / 10) ** 2));
        const h =
          3 +
          Math.max(0, Math.sin(i * 12.95) + 0.8) *
            pulse *
            81 *
            clamp(progress * 3 - i * 0.011, 0, 1);
        const bar = details ? h : h * 0.62;
        rect(x, y + (details ? 156 : 62) - bar, 2.95, bar, 1.45, l.color);
      }
    if (details && !hidden.has("goal")) disc(-35, y + 60, 4, l.color);
    for (let i = 0; i < 4; i++)
      label(
        ["00:00", "06:00", "12:00", "18:00"][i],
        -153 + 77 * i,
        y + (details ? 171 : 77),
        10,
        fg,
      );
  }
  shell();
  c.save();
  path(rounded(-181, TOP + 14, 362, HEIGHT - 28, 50), "#08080901");
  c.clip();
  if (!hidden.has("screen")) {
    offsetY = 10;
    header();
    offsetY = 19;
    week();
    offsetY = 0;
    const y = l.face === "chart" ? 101 : 149;
    label("Move", -168, y, 14, white);
    label(
      Math.round(progress * l.goal) + "/" + l.goal + "CAL",
      -168,
      y + 19,
      21,
      l.color,
    );
    if (l.face !== "chart") histogram(201, false);
    label(
      "TOTAL " + Math.round(progress * l.goal) + " CAL",
      -153,
      389,
      12,
      l.color,
    );
    rect(-64, 506, 128, 5, 2.5, white);
  }
  if (l.face === "chart" && !hidden.has("histogram")) histogram(-96, true);
  if (!hidden.has("dial")) {
    const r = l.face === "chart" ? l.size * 0.38 : l.size;
    const [x, y, width] = l.face === "chart" ? [111, 122, 12] : [4, 0, 34];
    if (!hidden.has("trail")) arc(x, y, r, width, 1, l.trackColor);
    if (!hidden.has("arc")) arc(x, y, r, width, progress, l.color);
  }
  c.restore();
  edgeReflection();
}

export function paintSurface(c, l) {
  const size = l.size,
    w = l.width ?? 2 * size;
  if (l.kind === "shade") {
    c.fillStyle = stops(c.createLinearGradient(0, 0, 0, size), [
      [0, l.color + "00"],
      [0.53, l.color + "54"],
      [1, l.color],
    ]);
    c.fillRect(-2400, 0, 4800, 2400);
  } else if (l.kind === "rectangle") {
    if (l.soft)
      c.fillStyle = stops(
        c.createRadialGradient(0, 0, size * 0.35, 0, 0, Math.max(w / 2, size)),
        [
          [0, l.color + "00"],
          [0.67, l.color + "30"],
          [1, l.color],
        ],
      );
    c.fillRect(-w / 2, -size, w, 2 * size);
  } else if (l.kind === "disc") {
    if (l.soft) {
      // Cool the edges of a soft light as it falls off into the background.
      const tint = (mix, alpha) => {
        const channels = [94, 140, 176].map((cool, i) => {
          const value = Number.parseInt(
            l.color.slice(i * 2 + 1, i * 2 + 3),
            16,
          );
          return Math.round(value + (cool - value) * mix);
        });
        return "rgba(" + channels.join(",") + "," + alpha + ")";
      };
      c.fillStyle = stops(c.createRadialGradient(0, 0, 0, 0, 0, size), [
        [0, l.color],
        [0.35, tint(0.022, 0.77)],
        [0.65, tint(0.1, 0.38)],
        [0.9, tint(0.15, 0.09)],
        [1, l.color + "00"],
      ]);
    }
    c.beginPath();
    c.arc(0, 0, size, 0, tau);
    c.fill();
  }
}
