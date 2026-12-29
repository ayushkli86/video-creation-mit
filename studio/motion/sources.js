import { isLive } from "./ui.js";

export async function loadSources(layers, frame) {
  const images = Object.create(null);
  await Promise.all(
    layers
      .filter((l) => l.kind === "video" && l.visible && isLive(l, frame))
      .map(async (l) => {
        const img = new Image();
        img.src =
          "/" + l.asset + "/" + (frame - l.start + l.offset + 1) + ".jpg";
        await img.decode();
        images[l.id] = img;
      }),
  );
  return images;
}
