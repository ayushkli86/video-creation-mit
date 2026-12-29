import { fail } from "./ai-budget.js";
import {
  directorPlan,
  readCopy,
  writingPrompt,
} from "../../studio/episodes/director.js";

// The local listener is fixed. Never forward a browser URL, bearer token,
// tool list or a cloud-backed model to the chat endpoint.
const origin = "http://127.0.0.1:11434/api/";
const shape = {
  type: "object",
  additionalProperties: false,
  required: ["lines", "openingB", "shots"],
  properties: {
    lines: {
      type: "array",
      minItems: 4,
      maxItems: 4,
      items: { type: "string" },
    },
    openingB: { type: "string" },
    shots: {
      type: "array",
      minItems: 4,
      maxItems: 4,
      items: { type: "string" },
    },
  },
};

async function query(fetch, path, body) {
  try {
    const response = await fetch(origin + path, {
      redirect: "error",
      signal: AbortSignal.timeout(
        path === "chat" ? 120000 : path === "show" ? 8000 : 2500,
      ),
      ...(body && {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    });
    if (!response.ok || response.redirected) throw Error();
    return await response.json();
  } catch {
    fail(
      path === "tags"
        ? "Start Ollama on this computer, then find local models again."
        : "Ollama could not complete the request. Check the installed model or try a shorter brief.",
      502,
    );
  }
}

function onDisk(row) {
  return (
    row &&
    !row.remote_host &&
    !row.remote_model &&
    !row.details?.remote_host &&
    !row.details?.remote_model
  );
}

export async function installed(fetch) {
  const { models } = await query(fetch, "tags");
  if (!Array.isArray(models))
    fail("Cannot read the installed Ollama models.", 502);
  return models
    .filter(
      (m) =>
        onDisk(m) &&
        !/cloud/i.test(m.name) &&
        typeof m.name === "string" &&
        /^[a-z0-9][a-z0-9./_:-]{0,119}$/i.test(m.name) &&
        typeof m.digest === "string" &&
        /^(?:sha256:)?[0-9a-f]{64}$/i.test(m.digest) &&
        m.size > 1_000_000 &&
        ["gguf", "safetensors"].includes(m.details?.format),
    )
    .slice(0, 128)
    .map((m) => ({ model: m.name, id: m.name + "@" + m.digest }));
}

// A short, separate exchange demonstrates an opening pair and legible
// line lengths without mixing the example into the creator's brief.
function sample(language) {
  const es = language === "es";
  const brief = es
    ? "Abrir las cortinas para leer un libro sin luz eléctrica."
    : "Open the curtains to read a book by daylight.";
  const copy = es
    ? {
        lines: [
          "¿Falta luz?",
          "Corre la cortina.",
          "Entra el sol.",
          "Ahora se lee.",
        ],
        openingB: "Mira la página.",
        shots: [
          "Cenital del libro a oscuras.",
          "Primer plano de la mano al correr la cortina.",
          "Sigue la franja de luz sobre la mesa.",
          "El mismo libro a plena luz.",
        ],
      }
    : {
        lines: [
          "Too dark?",
          "Draw the curtains.",
          "Sunlight spills in.",
          "The words appear.",
        ],
        openingB: "Watch the page.",
        shots: [
          "Overhead view of a book in shadow.",
          "Close on a hand drawing the curtain.",
          "Follow a band of sunlight across the table.",
          "Hold on the same book in daylight.",
        ],
      };
  return [
    {
      role: "user",
      content: JSON.stringify({ [es ? "encargo" : "brief"]: brief }),
    },
    { role: "assistant", content: JSON.stringify(copy) },
  ];
}

async function write(fetch, id, messages, format, options) {
  const found = (await installed(fetch)).find((m) => m.id === id);
  if (!found) fail("The local model changed. Find local models again.", 409);
  const { model } = found;
  const info = await query(fetch, "show", { model });
  if (
    !onDisk(info) ||
    !Array.isArray(info.capabilities) ||
    !info.capabilities.includes("completion") ||
    !["gguf", "safetensors"].includes(info.details?.format)
  )
    fail("Choose an installed text model without a cloud connection.");
  const answer = await query(fetch, "chat", {
    model,
    stream: false,
    format,
    ...(info.capabilities.includes("thinking") && { think: false }),
    options,
    messages,
  });
  if (
    !onDisk(answer) ||
    answer.model !== model ||
    answer.done !== true ||
    answer.message?.role !== "assistant" ||
    typeof answer.message.content !== "string"
  )
    fail("Ollama did not return a complete answer.", 502);
  // Validate length after decoding. A string limit in the generation
  // grammar can silently cut the last word of a caption in half.
  try {
    return { model, copy: readCopy(answer.message.content) };
  } catch {
    fail(
      "The model did not return four usable shots. Your draft is unchanged.",
      502,
    );
  }
}

const captions = {
  type: "object",
  additionalProperties: false,
  required: ["lines", "openingB"],
  properties: {
    lines: shape.properties.lines,
    openingB: shape.properties.openingB,
  },
};

export async function localScript(fetch, selection) {
  const { modelId, language, brief } = selection;
  const { instructions, input } = writingPrompt(selection, {
    structured: true,
  });
  const example = sample(language);
  const draft = await write(
    fetch,
    modelId,
    [
      { role: "system", content: instructions },
      ...example,
      { role: "user", content: input },
    ],
    shape,
    { num_predict: 850, temperature: 0.35, repeat_penalty: 1 },
  );
  const { copy } = draft;
  const reference = JSON.parse(example[1].content);
  const echoed = [...copy.lines, copy.openingB, ...(copy.shots ?? [])].filter(
    (line) =>
      !brief.includes(line) &&
      [...reference.lines, reference.openingB, ...reference.shots].includes(
        line,
      ),
  );
  if (echoed.length > 1)
    fail(
      "The model repeated its example. Give it a more specific brief or choose another writer.",
      502,
    );
  if (!selection.proofread) return draft;
  const issues = ({ lines, openingB }) =>
    directorPlan({ ...selection, copy: { lines, openingB } }).warnings;
  const warnings = issues(copy);
  if (!warnings.length) return draft;

  // A single optional local pass may propose better captions. A failed
  // pass cannot replace the first draft or change its camera instructions.
  const instruction =
    language === "es"
      ? "Revisa los rótulos del vídeo. Corrige el texto en español conservando los hechos y las cifras del encargo. Sustituye cualquier palabra truncada por la palabra completa tomada del encargo. Cada cifra lleva su unidad. Haz que cada rótulo sea breve y distinto de todos los demás. Omite en los rótulos las instrucciones de cámara y los elementos excluidos del vídeo. Evita abreviaturas, frases incompletas y comentarios de edición. Devuelve únicamente JSON."
      : "Proofread the captions in English. Use only facts from the brief. Complete fragments, keep numbers with their units, and make both openings and each line short and distinct. Omit production notes and excluded elements from captions. Return JSON only.";
  try {
    const request = {
      brief,
      lines: copy.lines,
      openingB: copy.openingB,
      warnings,
    };
    const revision = await write(
      fetch,
      modelId,
      [
        { role: "system", content: instruction },
        { role: "user", content: JSON.stringify(request) },
      ],
      captions,
      { num_predict: 480, temperature: 0.25, repeat_penalty: 1 },
    );
    // A small model may rewrite every line to repair one typo. Consider
    // individual edits, trying the alternative before the main hook.
    let revised = copy;
    let remaining = warnings;
    for (let i = copy.lines.length; i >= 0 && remaining.length; i--) {
      const candidate =
        i === copy.lines.length
          ? { ...revised, openingB: revision.copy.openingB }
          : {
              ...revised,
              lines: revised.lines.with(i, revision.copy.lines[i]),
            };
      const next = issues(candidate);
      if (
        next.length < remaining.length &&
        next.every((warning) => remaining.includes(warning))
      ) {
        revised = candidate;
        remaining = next;
      }
    }
    if (revised !== copy)
      return { model: draft.model, copy: revised, originalCopy: copy };
  } catch {
    // The local model may have been unloaded or removed in the meantime.
    return { ...draft, proofreadFailed: true };
  }
  return draft;
}
