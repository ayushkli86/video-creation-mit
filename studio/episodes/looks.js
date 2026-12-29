// Stored IDs are shared with the episode and portable-project validators.
// Font weights correspond to actual local files on both sides of the renderer.
export const typefaces = {
  Studio: { name: "Space Grotesk", weight: "700" },
  Mono: { name: "IBM Plex Mono", weight: "400" },
  Anton: { name: "Anton", weight: "400" },
  Fraunces: { name: "Fraunces Black Italic", weight: "italic 900" },
  DMSerif: { name: "DM Serif Display Italic", weight: "italic 400" },
};
export const typefaceIds = Object.keys(typefaces);

export function typeSpec(font, size) {
  const id = Object.hasOwn(typefaces, font) ? font : "Studio";
  return (
    typefaces[id].weight +
    " " +
    size +
    "px " +
    id +
    (id === "Mono" ? ", monospace" : ", sans-serif")
  );
}

export function loadTypefaces() {
  return Promise.all(
    typefaceIds.map((id) => document.fonts.load(typeSpec(id, 66))),
  );
}

const look = (name, label, font, color, backing, backgroundOpacity) => ({
  name,
  label,
  style: { font, color, backing, backgroundOpacity },
});
const filmLooks = {
  product: look(
    "Product",
    "Product · Shutter",
    "Studio",
    "#fffdf8",
    "#101116",
    0.84,
  ),
  food: look(
    "Food & drink",
    "Food & drink · Pop",
    "Fraunces",
    "#fff8d8",
    "#9d230e",
    0.93,
  ),
  music: look("Music", "Music · Poster", "Anton", "#e0ff35", "#101112", 0.98),
  architecture: look(
    "Architecture",
    "Architecture · Editorial",
    "DMSerif",
    "#fff4df",
    "#251d18",
    0.72,
  ),
  science: look(
    "Science",
    "Science · Diagram",
    "Studio",
    "#f7f5ed",
    "#050b17",
    0.86,
  ),
  software: look(
    "Software",
    "Software · Reveal",
    "Studio",
    "#f8fbff",
    "#0c1123",
    0.81,
  ),
};
// The original six looks correspond one-to-one with the six source films.
// Director layouts work on any footage, including recordings.
export const lookIds = Object.keys(filmLooks);
export const looks = {
  ...filmLooks,
  iris: look(
    "Match cut",
    "Match cut · Iris",
    "DMSerif",
    "#fff4dc",
    "#100e12",
    1,
  ),
  kinetic: look(
    "Kinetic type",
    "Kinetic type · Offset",
    "Anton",
    "#fcffed",
    "#090719",
    0.54,
  ),
  measure: look(
    "One number",
    "One number · Scale",
    "Studio",
    "#dcffbb",
    "#080e16",
    0.87,
  ),
};
export const sceneLayouts = ["cards", ...Object.keys(looks)];
export const presentations = ["captions", "words", ...sceneLayouts];
export const animatedScene = (mode) => sceneLayouts.includes(mode);

export function sceneStyle(mode) {
  return {
    ...(looks[mode]?.style ?? {
      font: "Studio",
      color: "#ffffff",
      backing: "#060a1d",
      backgroundOpacity: 0.48,
    }),
  };
}

export function addLookOptions(select) {
  const group = document.createElement("optgroup");
  group.label = "Film styles";
  for (const [id, look] of Object.entries(looks))
    group.append(new Option(look.label, id));
  select.append(group);
}
