// Each direction has a local casting sheet, two original openers, one
// continuous score and a brief for making new footage. Shot times are
// weights at 30 fps. Native takes land on their own accents at eight seconds.
import { films } from "./films.js";

function cast(id, roles) {
  return films[id].cues.map(({ start, end }, take) => [
    roles[take],
    id,
    take,
    end - start,
  ]);
}

export const directions = {
  match: {
    name: "Match cut",
    idea: "Follow a circle across four different worlds.",
    rule: "Keep one contour in register. Cut on movement, change the material and let the last shot settle.",
    ruleEs:
      "Enlaza cuatro objetos por una silueta común. Cambia la materia, mantén el centro y el tamaño al cortar. Resuelve la relación en el último plano.",
    subject:
      "A machined dial, a cross-section of a blood orange, a record and a solar eclipse.",
    look: "Lock the camera perpendicular to each face. Align the centres and apparent diameters. Make three hard cuts on matching edges, with no dissolves or morphing.",
    cover: "eclipse",
    presentation: "iris",
    soundtrack: "match8",
    shots: [
      ["Shape", "modo", 0, 45],
      ["Texture", "citrica", 1, 45],
      ["Motion", "pulso", 0, 60],
      ["Scale", "eclipse", 3, 90],
    ],
    direction: [
      "Macro on a circular control. Hold the centre as the dial moves.",
      "Cut to the same outline in a completely different material.",
      "Match the edge to a spinning record. Keep the centre still.",
      "Widen to a dark disc rimmed with light. Hold the silhouette.",
    ],
    en: [
      "Follow the circle.",
      "A slice.",
      "A record.",
      "An eclipse.",
      "What links these shots?",
    ],
    es: [
      "Sigue el círculo.",
      "Una rodaja.",
      "Un vinilo.",
      "Un eclipse.",
      "¿Qué los une?",
    ],
  },
  product: {
    name: "Product reveal",
    idea: "A detail, a touch, a visible result and the object.",
    rule: "Keep the materials and markings consistent. Show a physical control causing the result before the wide reveal.",
    ruleEs:
      "Muestra un detalle, un gesto, su efecto visible y por fin el objeto completo. Mantén materiales y controles. No atribuyas prestaciones nuevas.",
    subject:
      "A compact graphite drum machine with sixteen soft square pads and a single amber light.",
    look: "Let one long soft reflection travel along the edge. Keep shadows deep. Move from macro focus to a three-quarter view on a seamless studio surface.",
    cover: "modo",
    presentation: "product",
    soundtrack: "modo",
    shots: cast("modo", ["Detail", "Action", "Response", "Reveal"]),
    direction: [
      "Start tight on the control. Rake a soft light across its edge.",
      "One precise input. Keep the axis of the object fixed.",
      "Show the immediate response in focus. Hold long enough to read.",
      "Pull back to the full product with a clean outline and a still finish.",
    ],
    en: [
      "What sets the pace?",
      "Tap a pad.",
      "120 BPM.",
      "MODO 16",
      "One small turn.",
    ],
    es: [
      "¿Qué marca el ritmo?",
      "Toca un pad.",
      "120 BPM.",
      "MODO 16",
      "Un solo giro.",
    ],
  },
  food: {
    name: "Food & drink",
    idea: "Let the first sound lead to a texture you can see.",
    rule: "Build around one ingredient. Keep the same package, light direction and temperature. End on a legible product.",
    ruleEs:
      "Abre con el sonido de la acción. Haz que el ingrediente aparezca en la segunda línea, la textura en la tercera y el resultado en la cuarta. Mantén un envase idéntico.",
    subject:
      "A chilled orange soda can with a silver pull tab, a single blood orange and tiny beads of water.",
    look: "Backlight the translucent edges and use a soft bounce from the front. Keep the surface tactile. Match each droplet, crumb or bubble to gravity and the scale of the object.",
    cover: "citrica",
    presentation: "food",
    soundtrack: "citrica",
    shots: cast("citrica", ["Sound", "Ingredient", "Texture", "Pack shot"]),
    direction: [
      "Extreme close-up of the first physical action. Match the first sound to contact.",
      "Reveal the ingredient in side light. Track one edge.",
      "Follow a small change in surface texture with a restrained push in.",
      "Settle on the full product against a complementary field of colour.",
    ],
    en: [
      "Hear that?",
      "Blood orange.",
      "Cold on the outside.",
      "Bubbles inside.",
      "Thirsty?",
    ],
    es: [
      "¿Lo oyes?",
      "Naranja roja.",
      "Frío por fuera.",
      "Burbujas por dentro.",
      "¿Sed?",
    ],
  },
  poster: {
    name: "Beat poster",
    idea: "Turn the event details into a moving poster.",
    rule: "Use short type on musical accents. Reuse one graphic motif. Give the venue and time a full beat to land.",
    ruleEs:
      "El nombre del evento abre el cartel. Después marca el ritmo, el lugar y la hora. Respeta las fechas. Deja el último rótulo quieto un compás.",
    subject:
      "A midnight vinyl set. A black disc, one scarlet label and an acid yellow screen-printed sleeve.",
    look: "Shoot overhead with hard side light. Carry one ink texture through the cuts. Match the spinning disc and the next graphic accent on the beat. Reserve blank paper for type.",
    cover: "pulso",
    presentation: "music",
    soundtrack: "pulso",
    shots: cast("pulso", ["Identity", "Drop", "Venue", "When"]),
    direction: [
      "A printed disc begins to turn on a hard downbeat.",
      "Cut closer on the needle. The accent hits on contact.",
      "Burst outwards with the same ink palette. Keep a quiet area for type.",
      "Return to the sleeve. Hold a steady frame for the event details.",
    ],
    en: ["PULSO", "Vinyl set", "Room 02", "Friday 23:00", "One night."],
    es: ["PULSO", "En vinilo", "Sala 02", "Viernes 23:00", "Una noche."],
  },
  spaces: {
    name: "Space & light",
    idea: "Move through a space by following the light.",
    rule: "Establish the route, then a material, a threshold and a view. Maintain the sun direction and pace of travel.",
    ruleEs:
      "Recorre un lugar. Sitúa al espectador, acércate a un material, cruza un umbral y revela la vista. Mantén la dirección de la luz y del recorrido.",
    subject:
      "A quiet terracotta courtyard with an arched opening facing the sea and a shallow reflecting pool.",
    look: "Keep verticals straight and the horizon level. Track at walking speed with natural parallax. Use a single low sun and let texture stay visible in the highlights.",
    cover: "patio",
    presentation: "architecture",
    soundtrack: "patio",
    shots: cast("patio", ["Arrival", "Material", "Threshold", "View"]),
    direction: [
      "Enter at eye level. Use a foreground reflection to orient the viewer.",
      "Track along the surface of an object already visible in the wide shot.",
      "Tilt slowly to the opening that frames the destination.",
      "Clear the foreground and hold the horizon. Keep the light consistent.",
    ],
    en: [
      "Where is the sea?",
      "Past the clay.",
      "Through the arch.",
      "Beyond the pool.",
      "Follow the light.",
    ],
    es: [
      "¿Dónde está el mar?",
      "Tras el barro.",
      "Al cruzar el arco.",
      "Al fondo del patio.",
      "Sigue la luz.",
    ],
  },
  explain: {
    name: "Visual explainer",
    idea: "Pose a question, show the mechanism and return to it.",
    rule: "Give a visible cause for the result. Label a simulation as such. Avoid guesses about measured time, distance or scale.",
    ruleEs:
      "Plantea una pregunta concreta. Enseña primero la causa y después el efecto. Termina con la respuesta. Identifica las simulaciones y evita cifras sin fuente.",
    subject:
      "A schematic solar eclipse showing the Moon crossing the Sun, its shadow on Earth and the visible corona.",
    look: "Use a clean diagram with one moving component at a time. Preserve orientation between the diagram and the observation. Let light and occlusion explain the mechanism.",
    cover: "eclipse",
    presentation: "science",
    soundtrack: "eclipse",
    shots: cast("eclipse", ["Question", "Cause", "Effect", "Answer"]),
    direction: [
      "Show the phenomenon from the viewer’s position. Hold on the puzzling detail.",
      "Change to an explanatory diagram with a clear axis and a single cause.",
      "Follow the consequence along that axis. Use schematic scale.",
      "Return to the opening viewpoint and resolve the question visually.",
    ],
    en: [
      "That ring of light?",
      "The Moon blocks the Sun.",
      "Its shadow reaches Earth.",
      "We see the solar corona.",
      "What does the Moon reveal?",
    ],
    es: [
      "¿Qué es ese aro?",
      "La Luna tapa el Sol.",
      "Su sombra llega a la Tierra.",
      "Vemos la corona solar.",
      "¿Qué revela la Luna?",
    ],
  },
  demo: {
    name: "Software demo",
    idea: "One task, a real control and the result on screen.",
    rule: "Use the actual product capture for proof. Show one action at a time and hold the result. Never simulate claims or a customer testimonial.",
    ruleEs:
      "Primero el obstáculo, después qué seleccionar, luego el nombre real del botón y al final el efecto. Graba solo la pantalla y el puntero. No muestres manos ni personas.",
    subject:
      "A clearly illustrative video editing workspace with a shot strip, a selection and a preview.",
    look: "Use a straight-on screen view without a device surround. Keep the interface fixed through the click. One pointer and one deliberate zoom. Use real recorded footage for any product claim.",
    cover: "cutroom",
    presentation: "software",
    soundtrack: "cutroom",
    shots: cast("cutroom", ["Task", "Select", "Change", "Result"]),
    direction: [
      "Show the starting state of one task in a real capture.",
      "Keep a single pointer visible and select the relevant control.",
      "Isolate the change. Leave the old and new states readable.",
      "Play the result at normal speed and hold its most informative frame.",
    ],
    en: [
      "A video from a line?",
      "Pick a shot.",
      "Change the title.",
      "Play your edit.",
      "Start with a line.",
    ],
    es: [
      "¿Una frase basta?",
      "Elige un plano.",
      "Cambia el título.",
      "Mira el resultado.",
      "Empieza con una idea.",
    ],
  },
  type: {
    name: "Kinetic type",
    idea: "Cut a phrase to the beat. Let the last word breathe.",
    rule: "Write four compact units of meaning. A word can lead but the whole line must remain readable. Preserve the final cadence when muted.",
    ruleEs:
      "Divide una idea en cuatro golpes breves. Impulso, contraste, giro y remate. Haz que funcione en silencio. Dale espacio a la última palabra.",
    subject:
      "An abstract light pulse, refracted glass, a folded ribbon and a horizontal band of dawn light.",
    look: "Move a single highlight across a dark field. Carry its direction across each cut. Keep the middle quiet for live typography and let the final movement decelerate.",
    cover: "signal",
    presentation: "kinetic",
    soundtrack: "type8",
    shots: [
      ["Impulse", "frequency", null, 45],
      ["Counterpoint", "signal", null, 60],
      ["Turn", "loop", null, 60],
      ["Landing", "daybreak", null, 75],
    ],
    direction: [
      "A thin oscillating line grows out of black. Keep the centre clear.",
      "A refracting form catches an edge light and curls inwards.",
      "Carry the motion through a ribbon twist on the next beat.",
      "Release into a still band of light. Hold the negative space.",
    ],
    en: [
      "SOUND OFF.",
      "READ THE BEAT.",
      "FEEL THE TURN.",
      "AND BREATHE.",
      "LOOK AGAIN.",
    ],
    es: [
      "SIN SONIDO.",
      "LEE EL RITMO.",
      "SIGUE EL GIRO.",
      "RESPIRA.",
      "MIRA OTRA VEZ.",
    ],
  },
  data: {
    name: "One number",
    idea: "Make a single figure understandable in context.",
    rule: "Keep the unit, denominator and time window attached. Use only supplied figures. Name the source in the brief, or request evidence before use.",
    ruleEs:
      "Haz una pregunta concreta. Usa cada cifra del encargo una vez con su unidad, una por línea. La última responde con el resultado. No calcules cifras nuevas.",
    subject:
      "Identical frames of a moving image, isolated in sequence and then collected into one complete strip of film.",
    look: "Lock the scale while comparing quantities. Make one unit visible, repeat it in order and pull back for context. Leave all values, ticks and labels to the editor.",
    cover: "frequency",
    presentation: "measure",
    soundtrack: "data8",
    shots: [
      ["Question", "signal", null, 60],
      ["Unit", "frequency", null, 60],
      ["Measure", "loop", null, 60],
      ["Meaning", "horizon", null, 60],
    ],
    direction: [
      "Establish the subject on a dark background with room for a question.",
      "Show the unit with one repeating physical movement.",
      "Tighten to a single measurable detail. Leave space for the exact value.",
      "Return to a wider view for scale and hold on the interpretation.",
    ],
    en: [
      "How many frames?",
      "30 per second.",
      "8 seconds.",
      "240 frames.",
      "Count this film.",
    ],
    es: [
      "¿Cuántos fotogramas?",
      "30 por segundo.",
      "8 segundos.",
      "240 fotogramas.",
      "Cuenta este vídeo.",
    ],
  },
};

export const skillNames = Object.keys(directions);
export function skillFor(id) {
  if (!Object.hasOwn(directions, id)) throw Error("Choose a director skill.");
  return directions[id];
}
