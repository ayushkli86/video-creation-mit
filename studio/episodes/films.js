import { looks, sceneStyle } from "./looks.js";

// Shot labels and score names belong to the editor, never to the picture.
const index = {
  product: {
    shots: ["Dial", "Pads", "Display", "Reveal"],
    score: "Analog beat",
  },
  food: {
    shots: ["Pull tab", "Orange", "Dew", "Pack shot"],
    score: "Citrus pop",
  },
  music: { shots: ["Vinyl", "Needle", "Burst", "Sleeve"], score: "Club set" },
  architecture: {
    shots: ["Patio", "Ceramic", "Arches", "Sea view"],
    score: "Coastal guitar",
  },
  science: { shots: ["Moon", "Orbit", "Shadow", "Corona"], score: "Totality" },
  software: {
    shots: ["Script", "Select", "Retitle", "Play"],
    score: "Studio keys",
  },
};

// Only editable copy lives here. The bundled media holds the original pictures,
// on-object printing, interface capture and score. Timing is in source frames.
function film(name, presentation, description, focusX, cover, script, post) {
  return {
    name,
    presentation,
    category: looks[presentation].name,
    description,
    focusX,
    cover,
    ...index[presentation],
    cues: script.map(([start, text], i) => ({
      start,
      end: script[i + 1]?.[0] ?? 240,
      text,
    })),
    post,
  };
}

export const films = {
  modo: film(
    "MODO 16",
    "product",
    "From a single dial to a full rhythm machine.",
    0.785,
    195,
    [
      [0, "Gira el dial."],
      [53, "Marca el pulso."],
      [105, "120 BPM"],
      [150, "MODO 16"],
    ],
    "Gira el dial y marca el pulso. MODO 16, un instrumento imaginario a 120 BPM.",
  ),
  citrica: film(
    "Cítrica",
    "food",
    "A can opens. Blood orange and sparkling water take over.",
    0.76,
    222,
    [
      [0, "¿Sed?"],
      [45, "Naranja roja."],
      [98, "Con burbujas."],
      [150, "Pruébala."],
    ],
    "Naranja roja y agua con gas. Una lata de Cítrica recién abierta.",
  ),
  pulso: film(
    "Pulso",
    "music",
    "A record sleeve becomes a moving club poster.",
    0.77,
    21,
    [
      [0, "PULSO"],
      [45, "DJ SET"],
      [105, "SALA 02"],
      [165, "VIERNES 23:00"],
    ],
    "PULSO · Sesión de vinilo el viernes a las 23 h en la sala 02. Cartel para una sesión ficticia.",
  ),
  patio: film(
    "Casa Sal",
    "architecture",
    "Follow the light through a villa by the sea.",
    0.55,
    37,
    [
      [0, "Casa Sal"],
      [63, "Barro y cal"],
      [117, "Arcos de luz"],
      [168, "Frente al mar"],
    ],
    "Casa Sal. Un patio imaginario entre la luz del Mediterráneo y el agua.",
  ),
  eclipse: film(
    "Eclipse",
    "science",
    "Why the Sun’s corona appears during totality.",
    0.76,
    203,
    [
      [0, "¿Un eclipse total?"],
      [55, "La Luna oculta el Sol."],
      [116, "Su sombra llega a la Tierra."],
      [173, "Vemos la corona solar."],
    ],
    "Durante un eclipse total, la Luna oculta el disco solar y deja ver la corona. Simulación esquemática con tiempo y distancias comprimidos.",
  ),
  cutroom: film(
    "Video Creation",
    "software",
    "From an editable script to a finished clip in the actual studio.",
    0.76,
    96,
    [
      [0, "Escribe el guion."],
      [57, "Elige un plano."],
      [119, "Ajusta el texto."],
      [173, "Dale al play."],
    ],
    "De un guion al vídeo. Así se elige el plano y se ajusta el texto en Video Creation.",
  ),
};

// Two editorial approaches over the very same pictures. Cue timings stay
// fixed for direct comparisons, including a switch in the middle of playback.
const alternate = {
  modo: ["¿Cómo suena?", "Dieciséis pasos.", "Un solo pulso.", "MODO 16"],
  citrica: ["¿Lo oyes?", "Naranja roja.", "Así suena el gas.", "Cítrica"],
  pulso: ["DOS CARAS", "UNA AGUJA", "TODA LA NOCHE", "PULSO"],
  patio: ["¿Oyes el mar?", "Sigue la luz.", "Cruza el arco.", "Ahí está."],
  eclipse: [
    "¿Qué es ese aro?",
    "La Luna tapa el Sol.",
    "Su sombra cruza la Tierra.",
    "Es la corona del Sol.",
  ],
  cutroom: ["Una frase.", "Un plano.", "Una palabra.", "Tu vídeo."],
};
export function filmScript(id, variant = "A") {
  return films[id].cues.map((cue, i) => ({
    ...cue,
    text: variant === "B" ? alternate[id][i] : cue.text,
  }));
}

// A mixed board can bake the catalogue's authored crop directly into 9:16.
// Horizon's 16:9 master first frames the rightmost square. Placing the 9:16
// window at 82% of the available travel gives the same centre in one crop.
export function assemblyFocusX({ visual, framing }, portrait) {
  if (typeof visual !== "string" || framing === "match" || framing === "fit")
    return 0.5;
  if (visual === "horizon") return portrait ? 0.82 : 1;
  return portrait ? (films[visual]?.focusX ?? 0.5) : 0.5;
}

export function filmOutput(clip, channel) {
  const entry = films[clip];
  return {
    title: entry.name,
    titleFrames: 0,
    captions: true,
    post: entry.post,
    style: sceneStyle(entry.presentation),
    focusX: channel === "x" ? 0.5 : entry.focusX,
    focusY: 0.5,
    fit: "cover",
    presentation: entry.presentation,
  };
}

// Read-only catalogue previews never open or write an episode on disk.
export function filmPreview(clip, channel) {
  return {
    starts: [0, 0, 0],
    opening: 0,
    end: 240,
    cues: films[clip].cues,
    outputs: { [channel]: filmOutput(clip, channel) },
  };
}
// With a take ID, duration changes the playback rate of this shot only.
// A plain offset keeps the original unbounded, looping catalogue behaviour.
export function takeTiming(scene) {
  if (scene.take == null) return null;
  const cue = films[scene.visual]?.cues?.[scene.take];
  if (!cue || !Number.isInteger(scene.take))
    throw Error("Choose a shot from the selected film.");
  if (scene.offset != null && scene.offset !== cue.start)
    throw Error("A film take must start at its own source frame.");
  const length = cue.end - cue.start;
  return {
    start: cue.start,
    end: cue.end,
    length,
    speed: length / scene.duration,
  };
}

export function takeFrame(scene, frame) {
  const shot = takeTiming(scene);
  if (!shot) return (scene.offset ?? 0) + frame;
  return (
    shot.start +
    Math.floor(
      (Math.max(0, Math.min(scene.duration - 1, frame)) * shot.length) /
        scene.duration,
    )
  );
}
// Keep the recipe independent of mutable captions. A new transcript with
// different timing must never be silently paired with the old shot order.
export function reopenFilm(episode) {
  const plan = episode.source.assembly;
  if (!plan || plan.scenes.length !== episode.cues.length) return null;
  let frame = 0;
  const scenes = [];
  for (const [i, shot] of plan.scenes.entries()) {
    const cue = episode.cues[i];
    if (cue.start !== frame || cue.end !== frame + shot.duration) return null;
    scenes.push({ ...shot, text: cue.text });
    frame = cue.end;
  }
  return { ...plan, scenes };
}
