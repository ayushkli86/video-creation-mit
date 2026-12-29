// A local, deterministic starting cut. These words describe visible objects
// in the six films. No model, network, rewriting or project write is involved.
import { films } from "./films.js";

const subjects = {
  modo: [
    "instrumento sintetizador sampler hardware controlador teclas sintetizadores synthesizer instrument controller drummachine",
    "gira girar dial rueda perilla mando knob turn twist",
    "pulsar pulsa pulsacion pads pad toca manos botones boton finger tap pads",
    "pantalla display bpm tempo velocidad contador metrónomo meter",
    "modo maquina caja ritmos ritmo drum machine studio",
  ],
  citrica: [
    "citrica bebida soda refresco naranja naranjas refrescante zumo jugo gaseosa beverage lemonade citrus drink sparkling juice",
    "sed abre abrir abres lata destapa thirst thirsty open tab",
    "fruta naranja roja rodaja sabor pulpa orange blood slice flavour flavor fruit",
    "gas frio fria burbujas gotas agua burbuja hielo frescor sparkling bubbles fizz cold dew chilled",
    "citrica lata brindar brinda prueba sirve can refresco sip",
  ],
  pulso: [
    "vinilo musica sesion musical fiesta festival concierto club music set gig party vinyl concert dance",
    "vinilo disco gira plato pulso record spindle turntable vinyl",
    "aguja ritmo mezcla pista pincha needle scratch mix dj",
    "sala volumen baile baila explota vivo live dance loud volume burst room",
    "portada noche viernes entradas sabado entrada horario cartel sleeve tonight poster tickets friday saturday",
  ],
  patio: [
    "arquitectura casa villa mediterraneo terraza hotel vacaciones residencial architecture residence villa design interior house retreat",
    "patio piscina jardin agua palmera piscina pool garden courtyard palm",
    "ceramica arcilla barro jarron cal ceramica jar clay texture ceramics pottery",
    "arco arcos sombra sombras luz pasillo arches arch shadow shadows light hallway",
    "mar horizonte playa vista costa atardecer horizonte mediterraneo sea coast sunset beach view ocean",
  ],
  eclipse: [
    "eclipse ciencia astronomia solar astros cosmico lunar moon astronomy science space",
    "eclipse sol luna cielo creciente tapa sun moon covers crescent",
    "orbita alinea alineacion entre oculta orbita alineados orbit align alignment hides",
    "tierra sombra llega planeta proyecta superficie earth planet shadow reaches",
    "corona solar totalidad total halo visible vemos luz totality atmosphere visible",
  ],
  cutroom: [
    "software editor aplicacion interfaz video edicion tutorial app workflow demo producthunt editing",
    "escribe guion escribir idea crea escribe script type write idea",
    "elige plano selecciona elegir cambia seleccion escoge toma clip choose pick select footage shot",
    "titulo texto ajusta corrige ajusta cambia edita title text edit typeface rename",
    "play resultado observa reproduce reproduccion prueba animacion final resultado reproduce preview watch playback result",
  ],
};

const words = (text) =>
  new Set(
    text
      .normalize("NFD")
      .toLowerCase()
      .replace(/\p{M}/gu, "")
      .match(/[\p{L}\d]+/gu) ?? [],
  );
// Distinctive details take precedence over a generic word elsewhere in a
// line. For instance, “the corona of the Sun” belongs on the totality shot.
const details = {
  modo: ["dial knob", "pads botones buttons", "bpm display", "modo machine"],
  citrica: ["abre abrir open", "naranja orange", "burbujas bubbles", "citrica"],
  pulso: ["vinilo vinyl", "aguja needle", "sala live", "viernes friday"],
  patio: ["patio courtyard", "barro clay", "arcos arches", "mar sea"],
  eclipse: [
    "creciente crescent",
    "alineacion alignment",
    "tierra earth",
    "corona totality",
  ],
  cutroom: ["guion script", "elige choose", "titulo title", "play reproduce"],
};
const anchors = Object.fromEntries(
  Object.entries(details).map(([id, rows]) => [id, rows.map(words)]),
);
const dictionary = Object.fromEntries(
  Object.entries(subjects).map(([id, rows]) => [id, rows.map(words)]),
);
const hits = (line, terms) =>
  Array.from(terms).reduce((n, term) => n + Number(line.has(term)), 0);

export function suggestFilm(lines, available = Object.keys(films)) {
  const script = words(lines.join(" "));
  const rated = available
    .filter((id) => Object.hasOwn(dictionary, id))
    .map((id) => {
      const [theme, ...shots] = dictionary[id];
      const main = hits(script, theme);
      const detail = shots.reduce((n, shot) => n + hits(script, shot), 0);
      return { id, main, weight: 4 * main + detail };
    })
    .sort((a, b) => b.weight - a.weight);
  const best = rated[0];
  if (!best || best.weight < 3 || best.weight === rated[1]?.weight) return null;
  return best.id;
}

// Score the whole sequence. This avoids spending a hero shot on an unrelated
// early line, and keeps adjacent lines on different shots. Strong subject
// matches outrank story order. Four neutral lines retain the authored rhythm.
function arrange(lines, film) {
  const sets = dictionary[film].slice(1);
  const takes = films[film].cues;
  let paths = [{ last: -1, weight: 0, takes: [] }];
  for (const [i, text] of lines.entries()) {
    const line = words(text);
    const preferred =
      lines.length === 1
        ? takes.findIndex(
            (q) => films[film].cover >= q.start && films[film].cover < q.end,
          )
        : i === lines.length - 1
          ? 3
          : lines.length <= 4
            ? Math.round((i * 3) / (lines.length - 1))
            : i % 4;
    paths = sets.map((terms, take) => {
      const local =
        (take === preferred ? 4 : 0) +
        10 * hits(line, terms) +
        8 * hits(line, anchors[film][take]) +
        (text === takes[take].text ? 50 : 0);
      let best;
      for (const path of paths) {
        if (path.last === take) continue;
        const flow = path.last < 0 ? 0 : take === (path.last + 1) % 4 ? 2 : 0;
        const weight = path.weight + local + flow;
        if (!best || weight > best.weight)
          best = { last: take, weight, takes: [...path.takes, take] };
      }
      return best;
    });
  }
  return paths.sort((a, b) => b.weight - a.weight)[0].takes;
}

export function planFilmCut(lines, film = suggestFilm(lines)) {
  if (!Object.hasOwn(films, film))
    throw Error("Choose a film category for this script.");
  if (
    lines.length < 1 ||
    lines.length > 20 ||
    lines.some((s) => !s.trim() || s.length > 240)
  )
    throw Error("Keep one to twenty lines, up to 240 characters each.");
  const source = films[film];
  const shots = arrange(lines, film);
  const warningLines = [];
  let frames = 0;
  const scenes = shots.map((take, i) => {
    const text = lines[i].trim();
    const cue = source.cues[take],
      length = cue.end - cue.start;
    const reading = Math.max(
      Array.from(text).length * 1.65,
      text.split(/\s+/).length * 9.5,
    );
    // Keep the original foley cues when they fit. When the copy needs room,
    // land the extended shot on the next half-second of the score.
    const duration =
      text === cue.text || reading <= length
        ? length
        : Math.min(900, Math.ceil((frames + reading) / 15) * 15 - frames);
    frames += duration;
    if (duration > 2 * length) warningLines.push(i + 1);
    return { visual: film, text, take, offset: cue.start, duration };
  });
  return {
    film,
    fps: 30,
    frames,
    warningLines,
    script: {
      name: lines[0].trim().slice(0, 80).toWellFormed(),
      presentation: source.presentation,
      soundtrack: film,
      scenes,
    },
  };
}
