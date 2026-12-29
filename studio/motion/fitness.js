import { layer } from "../core.js";

// The four takes share a model, not an edit history. All times are source frames.
export function fitness() {
  const layers = [];
  function take(shot, start, end, props, poses, style) {
    const add = (kind, name, options) =>
      layers.push(
        layer(kind, kind + "-" + shot, name, { start, end, shot, ...options }),
      );
    add("shade", "Effects", {
      y: style.shade,
      color: "#000000",
      opacity: style.opacity,
      size: 360,
    });
    if (shot !== 2)
      add("rectangle", "Rectangle", {
        x: 640,
        y: 360,
        size: 360,
        width: 1280,
        soft: true,
        opacity: 0.38,
        color: "#000000",
      });
    add("device", "Group", {
      ease: "expo",
      ...props,
      keys: poses.map(
        ([frame, x, y, scale, rotation, tiltX, tiltY, progress]) => ({
          frame,
          x,
          y,
          scale,
          rotation,
          tiltX,
          tiltY,
          progress,
        }),
      ),
    });
    add("disc", "Ellipse", {
      soft: true,
      size: style.radius,
      x: style.x,
      y: style.y,
      color: style.color,
    });
  }
  take(
    1,
    0,
    115,
    {},
    [
      [0, 660, 454, 0.86, -4, -8, 26, 0.012],
      [55, 610, 404, 1, 0, 0, 8, 0.184],
      [114, 605, 393, 1.05, 1, 3, -3, 0.34],
    ],
    {
      x: 641,
      y: 136,
      radius: 600,
      shade: 366,
      opacity: 0.94,
      color: "#7a0124",
    },
  );
  take(
    2,
    115,
    234,
    { face: "chart" },
    [
      [115, 565, 560, 1.52, 6, 2, -44, 0.34],
      [187, 648, 436, 1.32, -3, 8, -57, 0.53],
      [233, 675, 418, 1.3, -4, 9, -59, 0.58],
    ],
    {
      x: 842,
      y: 337,
      radius: 571,
      shade: 550,
      opacity: 0.68,
      color: "#4e0019",
    },
  );
  take(
    3,
    234,
    328,
    {},
    [
      [234, 774, 365, 1.94, -13, 4, 11, 0.58],
      [286, 664, 327, 1.64, -5, -9, -24, 0.72],
      [327, 648, 325, 1.55, -4, -10, -29, 0.83],
    ],
    {
      x: 535,
      y: 236,
      radius: 559,
      shade: 574,
      opacity: 0.78,
      color: "#a10030",
    },
  );
  take(
    4,
    328,
    435,
    {},
    [
      [328, 688, 305, 0.84, -8, -14, -56, 0.83],
      [388, 640, 280, 0.625, 0, -14, -36, 0.97],
      [434, 640, 280, 0.62, 0, -14, -34, 1],
    ],
    {
      x: 640,
      y: 355,
      radius: 486,
      shade: 622,
      opacity: 0.55,
      color: "#870321",
    },
  );
  return {
    scene: "fitness",
    revision: 0,
    name: "Fitness App",
    frames: 435,
    background: "#010101",
    layers,
  };
}
