import { randomUUID } from "node:crypto";
import { z } from "zod";

const SECTION = "ideas";
const ROLES = ["owner", "editor", "reviewer"];
const KINDS = ["question", "result", "demonstration"];
const EVIDENCE = ["documented", "pending", "unsupported"];
const SOURCES = ["undecided", "own", "library", "generated"];
const RIGHTS = ["pending", "cleared", "blocked"];
const DECISIONS = ["hold", "ready", "discard"];
const MAX_CONCEPTS = 12;
const MAX_LINKS = 12;
const MAX_SHOTS = 24;
const MAX_DECISIONS = 80;

const uuid = z.uuid().lowercase();
const versionSchema = z.int().nonnegative();
const roleSchema = z.enum(ROLES);
const nowSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/);
const actorSchema = z.strictObject({
  id: z.string().min(1).max(80).regex(/\S/),
  role: roleSchema,
});
const episodeSchema = z.object({ id: uuid });
const text = (max) =>
  z
    .string()
    .max(max)
    .refine(
      (value) => !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value),
      "Remove control characters.",
    );
const line = (max) => text(max);
const required = (max, label) =>
  line(max).refine((value) => /\S/.test(value), "Enter " + label + ".");

const linkSchema = z.strictObject({
  id: uuid,
  url: required(500, "a link"),
  label: required(80, "a link label"),
  note: line(240),
});
const evidenceSchema = z.strictObject({
  kind: z.enum(["proof", "link", "note", "missing"]),
  ref: line(80),
  claim: line(400),
  status: z.enum(["supplied", "pending", "missing"]),
});
const angleSchema = z.strictObject({
  id: uuid,
  kind: z.enum(KINDS),
  title: required(80, "an angle title"),
  observation: line(400),
  hypothesis: line(400),
  contribution: line(400),
  material: line(240),
  discard: line(240),
  audience: line(220),
  question: line(240),
  reason: line(240),
  evidence: z.array(evidenceSchema).max(16),
  template: z.boolean(),
  grounded: z.boolean(),
});
const rightsSchema = z.strictObject({
  source: z.enum(SOURCES),
  status: z.enum(RIGHTS),
  license: line(120),
  provider: line(80),
  maxCost: line(40),
  dataSent: line(240),
});
const shotSchema = z.strictObject({
  id: uuid,
  start: z.int().min(0).max(17999),
  duration: z.int().min(1).max(18000),
  narration: line(400),
  visual: line(400),
  text: line(240),
  evidenceStatus: z.enum(EVIDENCE),
  evidenceNote: line(240),
  rights: rightsSchema,
});
const decisionSchema = z.strictObject({
  id: uuid,
  at: nowSchema,
  actorId: required(80, "an actor"),
  role: roleSchema,
  kind: z.enum([
    "create",
    "generate",
    "select",
    "develop",
    "hold",
    "ready",
    "discard",
    "save",
  ]),
  detail: line(240),
});
const conceptSchema = z.strictObject({
  id: uuid,
  title: required(80, "a concept title"),
  audience: line(220),
  goal: line(400),
  exclusions: line(400),
  proof: line(400),
  notes: line(2000),
  links: z.array(linkSchema).max(MAX_LINKS),
  angles: z.array(angleSchema).max(3),
  selectedAngleId: uuid.nullable(),
  shots: z.array(shotSchema).max(MAX_SHOTS),
  script: line(12000),
  scriptTemplate: z.boolean(),
  decisions: z.array(decisionSchema).max(MAX_DECISIONS),
  createdAt: nowSchema,
  updatedAt: nowSchema,
  updatedBy: required(80, "an actor"),
});
const notebookSchema = z.strictObject({
  concepts: z.array(conceptSchema).max(MAX_CONCEPTS),
  activeId: uuid.nullable(),
});

const readInput = z.strictObject({});
const writeVersion = { version: versionSchema };
const createInput = z.strictObject({
  ...writeVersion,
  title: required(80, "a concept title"),
});
const idVersion = z.strictObject({ ...writeVersion, id: uuid });
const updateInput = z.strictObject({
  ...writeVersion,
  id: uuid,
  title: required(80, "a concept title"),
  audience: line(220),
  goal: line(400),
  exclusions: line(400),
  proof: line(400),
  notes: line(2000),
  links: z
    .array(
      z.strictObject({
        id: uuid.optional(),
        url: required(500, "a link"),
        label: required(80, "a link label"),
        note: line(240).optional(),
      }),
    )
    .max(MAX_LINKS),
});
const selectInput = z.strictObject({
  ...writeVersion,
  id: uuid,
  angleId: uuid,
});
const angleUpdate = z.strictObject({
  ...writeVersion,
  id: uuid,
  angleId: uuid,
  title: required(80, "an angle title"),
  observation: line(400),
  hypothesis: line(400),
  contribution: line(400),
  material: line(240),
  discard: line(240),
  question: line(240),
  reason: line(240),
});
const boardInput = z.strictObject({
  ...writeVersion,
  id: uuid,
  shots: z.array(shotSchema).max(MAX_SHOTS),
  script: line(12000),
  scriptTemplate: z.boolean(),
});
const decideInput = z.strictObject({
  ...writeVersion,
  id: uuid,
  kind: z.enum(DECISIONS),
  detail: line(240).optional(),
});

function fail(message, httpStatus = 400) {
  throw Object.assign(Error(message), { httpStatus });
}

function parse(schema, value, fallback) {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  fail(fallback || result.error.issues[0]?.message || "Invalid input.");
}

function trim(value) {
  return typeof value === "string" ? value.trim() : value;
}

function looksLikePath(value) {
  return (
    /^(?:\/|~|\.\.?\/|[a-zA-Z]:[\\/]|\\\\|file:)/i.test(value) ||
    value.includes("\\") ||
    value.includes("\0") ||
    /(^|\/)\.\.(\/|$)/.test(value)
  );
}

function looksLikeSecret(value) {
  return /(?:api[_-]?key|secret|password|bearer\s+\S+|sk-[a-z0-9]{8,}|ghp_[a-z0-9]{8,}|xox[baprs]-)/i.test(
    value,
  );
}

function cleanText(value, field) {
  const next = trim(value ?? "");
  if (looksLikePath(next))
    fail("Store a citation, not a file path, in " + field + ".");
  if (looksLikeSecret(next))
    fail("Do not store keys or tokens in " + field + ".");
  if (/^data:/i.test(next)) fail("Do not store media in " + field + ".");
  return next;
}

function safeUrl(value) {
  const raw = cleanText(value, "link");
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    fail("Enter a valid http or https link.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:")
    fail("Use an http or https link.");
  if (parsed.username || parsed.password)
    fail("Do not store credentials in a link.");
  if (
    [...parsed.searchParams.keys()].some((key) =>
      /token|secret|password|api[-_]?key|auth/i.test(key),
    )
  )
    fail("Do not store keys or tokens in a link.");
  if (parsed.href.length > 500) fail("Link is too long.");
  return parsed.href;
}

function emptyNotebook() {
  return { concepts: [], activeId: null };
}

function snapshot(db, episodeId) {
  const record = db.read(SECTION, episodeId);
  if (!record || typeof record !== "object")
    fail("Workspace store unavailable.");
  const version = versionSchema.parse(record.version);
  if (record.value == null) return { version, value: emptyNotebook() };
  return {
    version,
    value: parse(notebookSchema, record.value, "Invalid ideas notebook."),
  };
}

function rightsCleared(db, episodeId) {
  try {
    return db.read("rights", episodeId)?.value?.cleared === true;
  } catch {
    return false;
  }
}

function requireRole(actor, allowed, message) {
  if (!allowed.includes(actor.role)) fail(message, 403);
}

function requireVersion(record, version) {
  if (record.version !== version)
    fail("Ideas changed. Reload the latest version.", 409);
}

function write(db, episodeId, version, value) {
  return db.write(SECTION, episodeId, version, notebookSchema.parse(value));
}

function findConcept(notebook, id) {
  const concept = notebook.concepts.find((entry) => entry.id === id);
  if (!concept) fail("Unknown concept.");
  return concept;
}

function stamp(concept, actor, now) {
  return { ...concept, updatedAt: now, updatedBy: actor.id };
}

function decision(actor, now, kind, detail) {
  return {
    id: randomUUID(),
    at: now,
    actorId: actor.id,
    role: actor.role,
    kind,
    detail: detail || "",
  };
}

function withDecision(concept, actor, now, kind, detail) {
  const decisions = [
    ...concept.decisions,
    decision(actor, now, kind, detail),
  ].slice(-MAX_DECISIONS);
  return stamp({ ...concept, decisions }, actor, now);
}

function replaceConcept(notebook, next) {
  return {
    ...notebook,
    concepts: notebook.concepts.map((entry) =>
      entry.id === next.id ? next : entry,
    ),
    activeId: next.id,
  };
}

function cleanLinks(links) {
  const seen = new Set();
  return links.map((link) => {
    const url = safeUrl(link.url);
    if (seen.has(url)) fail("Use each link once.");
    seen.add(url);
    return {
      id: link.id && uuid.safeParse(link.id).success ? link.id : randomUUID(),
      url,
      label: cleanText(link.label, "link label"),
      note: cleanText(link.note ?? "", "link note"),
    };
  });
}

function orderedShots(shots) {
  const ids = new Set();
  let previousEnd = 0;
  return shots.map((shot, index) => {
    if (ids.has(shot.id)) fail("Use each shot once.");
    ids.add(shot.id);
    if (index && shot.start < previousEnd)
      fail("Keep storyboard shots ordered and non-overlapping.");
    if (shot.start + shot.duration > 18000)
      fail("Keep shot timing inside the episode limit.");
    previousEnd = shot.start + shot.duration;
    return {
      ...shot,
      narration: cleanText(shot.narration, "narration"),
      visual: cleanText(shot.visual, "visual"),
      text: cleanText(shot.text, "on-screen text"),
      evidenceNote: cleanText(shot.evidenceNote, "evidence note"),
      rights: {
        ...shot.rights,
        license: cleanText(shot.rights.license, "license"),
        provider: cleanText(shot.rights.provider, "provider"),
        maxCost: cleanText(shot.rights.maxCost, "maximum cost"),
        dataSent: cleanText(shot.rights.dataSent, "data sent"),
      },
    };
  });
}

function evidenceFor(concept) {
  const items = [];
  if (concept.proof)
    items.push({
      kind: "proof",
      ref: "proof",
      claim: concept.proof,
      status: "supplied",
    });
  if (concept.notes)
    items.push({
      kind: "note",
      ref: "notes",
      claim: concept.notes,
      status: "supplied",
    });
  for (const link of concept.links) {
    items.push({
      kind: "link",
      ref: link.id,
      claim: link.note || "Supplied link, not opened: " + link.url,
      status: link.note ? "supplied" : "pending",
    });
  }
  if (!items.length)
    items.push({
      kind: "missing",
      ref: "",
      claim: "No proof, note or supplied link.",
      status: "missing",
    });
  return items;
}

function grounded(concept) {
  return Boolean(
    concept.proof || concept.notes || concept.links.some((link) => link.note),
  );
}

function clip(value, max) {
  return value.length <= max ? value : value.slice(0, max - 1) + "…";
}

// ponytail: three fixed angle templates filled only from supplied fields; upgrade when a local model writes freer drafts.
function anglesFor(concept) {
  const evidence = evidenceFor(concept);
  const ready = grounded(concept);
  const audience = concept.audience;
  const goal = concept.goal;
  const proof = concept.proof || "a proof you still need to supply";
  const exclusion = concept.exclusions || "anything you cannot show";
  const observation = clip(evidence.map((item) => item.claim).join(" · "), 400);
  const shared = {
    observation,
    audience,
    material: "Plan your own recording. Supplied links stay closed.",
    discard: clip(
      "Drop this angle if the recording cannot show " +
        proof +
        ", or if it needs " +
        exclusion +
        ".",
      240,
    ),
    evidence,
    template: true,
    grounded: ready,
  };
  return [
    {
      id: randomUUID(),
      kind: "question",
      title: "Question opening",
      hypothesis: clip(
        "Opening with the question " +
          audience +
          " already has may make this goal easier to follow: " +
          goal +
          ".",
        400,
      ),
      contribution: clip(
        concept.proof
          ? "Show this supplied proof on screen: " + concept.proof
          : "Add a proof you can show before recording.",
        400,
      ),
      question: clip(
        "How can " + audience + " reach this goal: " + goal + "?",
        240,
      ),
      reason: ready
        ? "Uses only the audience, goal and evidence you supplied."
        : "Hypothesis only: no supplied proof or noted link yet.",
      ...shared,
    },
    {
      id: randomUUID(),
      kind: "result",
      title: "Result first",
      hypothesis: clip(
        "Showing the result first may let " +
          audience +
          " see why the clip is worth watching.",
        400,
      ),
      contribution: clip("Open on the finished proof: " + proof + ".", 400),
      question: clip(
        "What does the finished result look like for " + audience + "?",
        240,
      ),
      reason: concept.proof
        ? "The result is the proof you said you can show."
        : "No proof was supplied, so the result stays unsupported.",
      ...shared,
    },
    {
      id: randomUUID(),
      kind: "demonstration",
      title: "Demonstration",
      hypothesis: clip(
        "Walking through the visible step may let " +
          audience +
          " repeat the result.",
        400,
      ),
      contribution: clip(
        concept.notes
          ? "Use only this supplied note: " + concept.notes
          : "Record the steps that produce the proof.",
        400,
      ),
      question: clip("Which visible step produces the result?", 240),
      reason: concept.notes
        ? "The demonstration stays inside the note you supplied."
        : "No personal note was supplied, so this stays a planned demonstration.",
      ...shared,
    },
  ];
}

function pendingRights() {
  return {
    source: "undecided",
    status: "pending",
    license: "",
    provider: "",
    maxCost: "",
    dataSent: "No data sent. Links are stored locally and not opened.",
  };
}

// ponytail: four-shot template from the selected angle; upgrade when creators need custom beat structures.
function shotsFor(concept, angle) {
  const proof = concept.proof;
  const documented = Boolean(proof);
  const hookEvidence = grounded(concept) ? "documented" : "pending";
  return [
    {
      id: randomUUID(),
      start: 0,
      duration: 90,
      narration:
        angle.kind === "question"
          ? angle.question
          : angle.kind === "result"
            ? "Here is the result: " + (proof || concept.goal)
            : "Watch the step that produces the result.",
      visual:
        angle.kind === "result"
          ? "Open on the finished result, readable with the sound off."
          : "Open on the problem or the first visible control.",
      text: concept.title,
      evidenceStatus: hookEvidence,
      evidenceNote: grounded(concept)
        ? "Grounded in the proof, note or link text you supplied."
        : "No supplied proof or noted link yet.",
      rights: pendingRights(),
    },
    {
      id: randomUUID(),
      start: 90,
      duration: 90,
      narration:
        "This is for " +
        concept.audience +
        ". The goal is " +
        concept.goal +
        ".",
      visual: "Keep the subject or control large enough to follow.",
      text: concept.goal,
      evidenceStatus:
        concept.audience && concept.goal ? "documented" : "unsupported",
      evidenceNote:
        "Audience and goal come from this notebook, not from a remote source.",
      rights: pendingRights(),
    },
    {
      id: randomUUID(),
      start: 180,
      duration: 180,
      narration: proof
        ? "Show the proof: " + proof + "."
        : "Do not claim a result until a proof is supplied.",
      visual: proof
        ? "Record the demonstration that produces: " + proof + "."
        : "Hold on the missing proof. Do not invent a result.",
      text: proof || "Proof pending",
      evidenceStatus: documented ? "documented" : "unsupported",
      evidenceNote: documented
        ? "Matches the proof field in this concept."
        : "No proof was supplied.",
      rights: pendingRights(),
    },
    {
      id: randomUUID(),
      start: 360,
      duration: 90,
      narration: proof
        ? "Stop on the demonstrated result. Do not add extra claims."
        : "Stop. Do not promise a result that is not on screen.",
      visual: "Hold the finished result long enough to read.",
      text: "Result",
      evidenceStatus: documented ? "documented" : "pending",
      evidenceNote: documented
        ? "Close on the supplied proof only."
        : "Close stays pending until a proof is supplied.",
      rights: pendingRights(),
    },
  ];
}

function formatTime(frames) {
  const pad = (n) => String(n).padStart(2, "0");
  return [Math.floor(frames / 1800), Math.floor(frames / 30) % 60, frames % 30]
    .map(pad)
    .join(":");
}

function scriptFor(concept, unsupported) {
  if (concept.script && !concept.scriptTemplate) return concept.script;
  const angle = concept.angles.find(
    (entry) => entry.id === concept.selectedAngleId,
  );
  const lines = [
    "Recording script",
    "Template: " + (concept.scriptTemplate || !concept.script ? "yes" : "no"),
    "Concept: " + concept.title,
    "Audience: " + (concept.audience || "—"),
    "Goal: " + (concept.goal || "—"),
    "Exclusions: " + (concept.exclusions || "—"),
    "Proof: " + (concept.proof || "—"),
    "Angle: " +
      (angle ? angle.title + " (" + angle.kind + ")" : "none selected"),
    "",
  ];
  if (!concept.shots.length) lines.push("No storyboard yet.");
  for (const [index, shot] of concept.shots.entries()) {
    const end = shot.start + shot.duration;
    lines.push(
      "Shot " +
        (index + 1) +
        " [" +
        formatTime(shot.start) +
        ", " +
        formatTime(end) +
        ")",
      "Narration: " + (shot.narration || "—"),
      "Visual: " + (shot.visual || "—"),
      "Text: " + (shot.text || "—"),
      "Evidence: " +
        shot.evidenceStatus +
        (shot.evidenceNote ? " — " + shot.evidenceNote : ""),
      "Rights: " +
        shot.rights.status +
        " — source " +
        shot.rights.source +
        (shot.rights.license ? " — license " + shot.rights.license : "") +
        (shot.rights.provider ? " — provider " + shot.rights.provider : "") +
        (shot.rights.maxCost ? " — max cost " + shot.rights.maxCost : "") +
        (shot.rights.dataSent ? " — data " + shot.rights.dataSent : ""),
      "",
    );
  }
  lines.push("Unsupported before recording:");
  if (!unsupported.length) lines.push("- None listed.");
  else for (const item of unsupported) lines.push("- " + item);
  return lines.join("\n");
}

function unsupportedFor(concept, cleared) {
  if (!concept) return ["Create a concept."];
  const list = [];
  if (!concept.audience) list.push("Add the target audience.");
  if (!concept.goal) list.push("Add the goal.");
  if (!concept.proof) list.push("Add a proof you can show.");
  for (const link of concept.links) {
    if (!link.note)
      list.push("Link not opened and has no supplied note: " + link.label);
  }
  if (concept.angles.length !== 3)
    list.push("Generate three angles from the supplied input.");
  if (concept.angles.some((angle) => angle.template))
    list.push("Generated angles are templates until you edit them.");
  if (!concept.selectedAngleId) list.push("Select an angle.");
  if (!concept.shots.length)
    list.push("Develop the selected angle into a storyboard.");
  for (const [index, shot] of concept.shots.entries()) {
    const n = index + 1;
    if (shot.evidenceStatus !== "documented")
      list.push("Shot " + n + " evidence is " + shot.evidenceStatus + ".");
    if (shot.rights.status !== "cleared")
      list.push("Shot " + n + " rights are " + shot.rights.status + ".");
    if (shot.rights.source === "undecided")
      list.push("Shot " + n + " has no planned source.");
    if (
      (shot.rights.source === "library" ||
        shot.rights.source === "generated") &&
      (!shot.rights.license ||
        !shot.rights.provider ||
        !shot.rights.maxCost ||
        !shot.rights.dataSent)
    )
      list.push(
        "Shot " + n + " needs license, provider, maximum cost and data sent.",
      );
    // ponytail: substring match on the exclusion text; upgrade when exclusions become a term list.
    if (
      concept.exclusions &&
      shot.narration.toLowerCase().includes(concept.exclusions.toLowerCase())
    )
      list.push("Shot " + n + " narration includes an exclusion.");
  }
  if (concept.shots.length && concept.scriptTemplate)
    list.push("The script is still a template.");
  if (!cleared) list.push("Episode rights are not cleared.");
  return list;
}

function present(db, episodeId, version, notebook, actor) {
  const active =
    notebook.concepts.find((entry) => entry.id === notebook.activeId) ||
    notebook.concepts[0] ||
    null;
  const cleared = rightsCleared(db, episodeId);
  const unsupported = unsupportedFor(active, cleared);
  return {
    version,
    notebook: {
      ...notebook,
      activeId: active ? active.id : null,
    },
    active,
    unsupported,
    script: active ? scriptFor(active, unsupported) : "",
    rightsCleared: cleared,
    canWrite: actor.role === "owner" || actor.role === "editor",
  };
}

function saveNotebook(db, episode, record, notebook, actor) {
  const saved = write(db, episode.id, record.version, notebook);
  return present(db, episode.id, saved.version, saved.value, actor);
}

export async function handle({ action, input, episode, actor, db, now }) {
  if (!db || typeof db.read !== "function" || typeof db.write !== "function")
    fail("Workspace store unavailable.");
  actor = parse(actorSchema, actor, "Invalid actor.");
  episode = parse(episodeSchema, episode, "Invalid episode.");
  now = parse(nowSchema, now, "Use an ISO 8601 UTC timestamp.");
  if (looksLikePath(actor.id) || looksLikeSecret(actor.id))
    fail("Invalid actor.");

  const record = snapshot(db, episode.id);

  if (action === "read") {
    parse(readInput, input ?? {}, "Read takes no input.");
    return present(db, episode.id, record.version, record.value, actor);
  }

  requireRole(
    actor,
    ["owner", "editor"],
    "Only an owner or editor can change ideas.",
  );

  if (action === "create") {
    const body = parse(createInput, input, "Invalid concept.");
    requireVersion(record, body.version);
    if (record.value.concepts.length >= MAX_CONCEPTS)
      fail("This notebook is full.");
    const concept = {
      id: randomUUID(),
      title: cleanText(body.title, "title"),
      audience: "",
      goal: "",
      exclusions: "",
      proof: "",
      notes: "",
      links: [],
      angles: [],
      selectedAngleId: null,
      shots: [],
      script: "",
      scriptTemplate: false,
      decisions: [decision(actor, now, "create", body.title)],
      createdAt: now,
      updatedAt: now,
      updatedBy: actor.id,
    };
    if (!concept.title) fail("Enter a concept title.");
    return saveNotebook(
      db,
      episode,
      record,
      { concepts: [...record.value.concepts, concept], activeId: concept.id },
      actor,
    );
  }

  if (action === "activate") {
    const body = parse(idVersion, input, "Invalid concept.");
    requireVersion(record, body.version);
    findConcept(record.value, body.id);
    return saveNotebook(
      db,
      episode,
      record,
      { ...record.value, activeId: body.id },
      actor,
    );
  }

  if (action === "update") {
    const body = parse(updateInput, input, "Invalid concept.");
    requireVersion(record, body.version);
    const current = findConcept(record.value, body.id);
    const next = withDecision(
      {
        ...current,
        title: cleanText(body.title, "title"),
        audience: cleanText(body.audience, "audience"),
        goal: cleanText(body.goal, "goal"),
        exclusions: cleanText(body.exclusions, "exclusions"),
        proof: cleanText(body.proof, "proof"),
        notes: cleanText(body.notes, "notes"),
        links: cleanLinks(body.links),
      },
      actor,
      now,
      "save",
      "Updated concept brief.",
    );
    if (!next.title) fail("Enter a concept title.");
    return saveNotebook(
      db,
      episode,
      record,
      replaceConcept(record.value, next),
      actor,
    );
  }

  if (action === "delete") {
    const body = parse(idVersion, input, "Invalid concept.");
    requireVersion(record, body.version);
    findConcept(record.value, body.id);
    const concepts = record.value.concepts.filter(
      (entry) => entry.id !== body.id,
    );
    return saveNotebook(
      db,
      episode,
      record,
      { concepts, activeId: concepts[0]?.id ?? null },
      actor,
    );
  }

  if (action === "generate") {
    const body = parse(idVersion, input, "Invalid concept.");
    requireVersion(record, body.version);
    const current = findConcept(record.value, body.id);
    if (!current.audience || !current.goal)
      fail("Add the target audience and goal before generating angles.");
    const next = withDecision(
      {
        ...current,
        angles: anglesFor(current),
        selectedAngleId: null,
      },
      actor,
      now,
      "generate",
      "Generated three local template angles.",
    );
    return saveNotebook(
      db,
      episode,
      record,
      replaceConcept(record.value, next),
      actor,
    );
  }

  if (action === "select") {
    const body = parse(selectInput, input, "Invalid angle.");
    requireVersion(record, body.version);
    const current = findConcept(record.value, body.id);
    if (!current.angles.some((angle) => angle.id === body.angleId))
      fail("Unknown angle.");
    const next = withDecision(
      { ...current, selectedAngleId: body.angleId },
      actor,
      now,
      "select",
      body.angleId,
    );
    return saveNotebook(
      db,
      episode,
      record,
      replaceConcept(record.value, next),
      actor,
    );
  }

  if (action === "editAngle") {
    const body = parse(angleUpdate, input, "Invalid angle.");
    requireVersion(record, body.version);
    const current = findConcept(record.value, body.id);
    const angle = current.angles.find((entry) => entry.id === body.angleId);
    if (!angle) fail("Unknown angle.");
    const edited = {
      ...angle,
      title: cleanText(body.title, "angle title"),
      observation: cleanText(body.observation, "observation"),
      hypothesis: cleanText(body.hypothesis, "hypothesis"),
      contribution: cleanText(body.contribution, "contribution"),
      material: cleanText(body.material, "material"),
      discard: cleanText(body.discard, "discard"),
      question: cleanText(body.question, "question"),
      reason: cleanText(body.reason, "reason"),
      template: false,
    };
    const next = withDecision(
      {
        ...current,
        angles: current.angles.map((entry) =>
          entry.id === edited.id ? edited : entry,
        ),
      },
      actor,
      now,
      "save",
      "Edited angle " + edited.title + ".",
    );
    return saveNotebook(
      db,
      episode,
      record,
      replaceConcept(record.value, next),
      actor,
    );
  }

  if (action === "develop") {
    const body = parse(idVersion, input, "Invalid concept.");
    requireVersion(record, body.version);
    const current = findConcept(record.value, body.id);
    const angle = current.angles.find(
      (entry) => entry.id === current.selectedAngleId,
    );
    if (!angle) fail("Select an angle before developing a storyboard.");
    const shots = shotsFor(current, angle);
    const draft = { ...current, shots, scriptTemplate: true, script: "" };
    const unsupported = unsupportedFor(draft, rightsCleared(db, episode.id));
    const next = withDecision(
      { ...draft, script: scriptFor(draft, unsupported) },
      actor,
      now,
      "develop",
      "Developed a template storyboard from " + angle.title + ".",
    );
    return saveNotebook(
      db,
      episode,
      record,
      replaceConcept(record.value, next),
      actor,
    );
  }

  if (action === "saveBoard") {
    const body = parse(boardInput, input, "Invalid storyboard.");
    requireVersion(record, body.version);
    const current = findConcept(record.value, body.id);
    const next = withDecision(
      {
        ...current,
        shots: orderedShots(body.shots),
        script: cleanText(body.script, "script"),
        scriptTemplate: body.scriptTemplate,
      },
      actor,
      now,
      "save",
      "Saved storyboard and script.",
    );
    return saveNotebook(
      db,
      episode,
      record,
      replaceConcept(record.value, next),
      actor,
    );
  }

  if (action === "decide") {
    const body = parse(decideInput, input, "Invalid decision.");
    requireVersion(record, body.version);
    const current = findConcept(record.value, body.id);
    if (body.kind === "ready") {
      const gaps = unsupportedFor(
        current,
        rightsCleared(db, episode.id),
      ).filter(
        (item) =>
          item !== "Generated angles are templates until you edit them.",
      );
      if (gaps.length) fail("Unsupported items remain: " + gaps[0]);
    }
    if (body.kind === "discard") {
      const next = withDecision(
        { ...current, selectedAngleId: null },
        actor,
        now,
        "discard",
        cleanText(body.detail ?? "", "decision"),
      );
      return saveNotebook(
        db,
        episode,
        record,
        replaceConcept(record.value, next),
        actor,
      );
    }
    const next = withDecision(
      current,
      actor,
      now,
      body.kind,
      cleanText(body.detail ?? "", "decision"),
    );
    return saveNotebook(
      db,
      episode,
      record,
      replaceConcept(record.value, next),
      actor,
    );
  }

  fail("Unknown ideas action.");
}
