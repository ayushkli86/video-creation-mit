// Measured centres on the 1920-square originals. A crop is expressed in
// even pixels for 4:2:0 and applied before speed changes in both players.
// Values are [side, first x, first y, last x, last y, mid-arc correction] in source pixels.
const windows = {
  "modo:0": [2104, 1146, 878, 1196, 874],
  "citrica:1": [2536, 818, 1200, 1114, 720, -152],
  "pulso:0": [2232, 1214, 1092, 1214, 1092],
  "eclipse:3": [2480, 1134, 908, 1194, 866],
};

export function canMatch(scene) {
  return (
    typeof scene.visual === "string" &&
    Object.hasOwn(windows, scene.visual + ":" + scene.take)
  );
}

export function matchWindow(scene) {
  if (scene.framing !== "match") return;
  if (!canMatch(scene))
    throw Error("Match framing needs the dial, orange, vinyl or corona take.");
  const [size, x, y, x1, y1, arc = 0] =
    windows[scene.visual + ":" + scene.take];
  return {
    size,
    x: x - size / 2,
    y: y - size / 2,
    dx: x1 - x,
    dy: y1 - y,
    arc,
  };
}

export function cropPosition(box, frame, length) {
  const t = frame / (length - 1);
  const even = (v) => 2 * Math.floor(v / 2);
  return [
    even(box.x + box.dx * t),
    even(box.y + box.dy * t + 4 * box.arc * t * (1 - t)),
    box.size,
    box.size,
  ];
}
