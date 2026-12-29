import { button, el, icon, timecode } from "../episodes/ui.js";

const SOURCES = [
  ["undecided", "Undecided"],
  ["own", "Own recording"],
  ["library", "Library"],
  ["generated", "Generated"],
];
const RIGHTS = [
  ["pending", "Pending"],
  ["cleared", "Cleared"],
  ["blocked", "Blocked"],
];
const EVIDENCE = [
  ["documented", "Documented"],
  ["pending", "Pending"],
  ["unsupported", "Unsupported"],
];

function field(label, control) {
  return el("label", "ws-field", label, control);
}

function input(value = "", max = 220) {
  const node = el("input");
  node.type = "text";
  node.value = value;
  node.maxLength = max;
  return node;
}

function area(value = "", rows = 3, max = 400) {
  const node = el("textarea");
  node.value = value;
  node.rows = rows;
  node.maxLength = max;
  return node;
}

function select(options, value) {
  const node = el("select");
  for (const [key, label] of options) {
    const option = el("option", "", label);
    option.value = key;
    node.append(option);
  }
  node.value = value;
  return node;
}

function canEdit(role) {
  return role === "owner" || role === "editor";
}

function emptyLink() {
  return { url: "", label: "", note: "" };
}

export async function mount(host, ctx) {
  const alive = () => !ctx.signal?.aborted;
  let data = null;
  let draft = null;
  let stage = 0,
    expanded,
    starting = false,
    dirty = false,
    saving = false;
  const steps = [
    ["Brief", "Name the audience, promise and proof."],
    ["Angles", "Compare three ways to tell it."],
    ["Storyboard", "Time the shots, voice and on-screen text."],
    ["Review", "Check claims and permissions."],
  ];
  const setDirty = (value) => {
    dirty = value;
    ctx.setDirty?.(value);
  };
  host.addEventListener?.(
    "input",
    (event) => {
      if (event.target.closest(".plan-content, .plan-create")) setDirty(true);
    },
    { signal: ctx.signal },
  );

  function takeDraft(concept) {
    draft = concept
      ? {
          title: concept.title,
          audience: concept.audience,
          goal: concept.goal,
          exclusions: concept.exclusions,
          proof: concept.proof,
          notes: concept.notes,
          links: (concept.links || []).map((link) => ({ ...link })),
        }
      : {
          title: "",
          audience: "",
          goal: "",
          exclusions: "",
          proof: "",
          notes: "",
          links: [],
        };
  }

  async function load() {
    data = await ctx.request("read", {});
    takeDraft(data.active);
    stage = data.active?.shots.length ? 2 : data.active?.angles.length ? 1 : 0;
  }

  async function run(action, payload) {
    if (saving || !alive()) return false;
    if (
      dirty &&
      !["create", "update", "saveBoard", "editAngle"].includes(action)
    ) {
      ctx.notify("Save your changes before continuing.", true);
      return false;
    }
    saving = true;
    host.inert = true;
    try {
      data = await ctx.request(action, payload);
      if (!alive()) return false;
      setDirty(false);
      starting = false;
      takeDraft(data.active);
      if (["create", "activate", "delete"].includes(action)) stage = 0;
      if (action === "generate") {
        stage = 1;
        expanded = undefined;
      }
      if (["select", "develop"].includes(action)) stage = 2;
      if (action === "saveBoard") stage = 3;
      draw();
      if (["editAngle", "update", "saveBoard"].includes(action))
        ctx.notify("Saved to this notebook.");
      return true;
    } catch (error) {
      if (error?.name !== "AbortError" && alive())
        ctx.notify(error?.message || "Could not save this step.", true);
      return false;
    } finally {
      saving = false;
      host.inert = false;
    }
  }

  function bind(node, key) {
    node.oninput = () => {
      draft[key] = node.value;
    };
    return node;
  }

  function linkEditor() {
    const rows = draft.links.map((link, index) => {
      const url = input(link.url, 500);
      const label = input(link.label, 80);
      const note = input(link.note, 240);
      url.oninput = () => {
        draft.links[index].url = url.value;
      };
      label.oninput = () => {
        draft.links[index].label = label.value;
      };
      note.oninput = () => {
        draft.links[index].note = note.value;
      };
      const row = el(
        "div",
        "ws-item ideas-link",
        field("Link label", label),
        field("https link", url),
        field("What you observed", note),
      );
      if (canEdit(ctx.role))
        row.append(
          button(
            "Remove link",
            () => {
              draft.links.splice(index, 1);
              setDirty(true);
              draw();
            },
            "quiet",
          ),
        );
      return row;
    });
    const box = el("div", "ws-stack", ...rows);
    if (canEdit(ctx.role))
      box.append(
        button(
          "Add link",
          () => {
            draft.links.push(emptyLink());
            setDirty(true);
            draw();
          },
          "surface",
        ),
      );
    return box;
  }

  function briefPayload(concept) {
    return {
      version: data.version,
      id: concept.id,
      title: draft.title,
      audience: draft.audience,
      goal: draft.goal,
      exclusions: draft.exclusions,
      proof: draft.proof,
      notes: draft.notes,
      links: draft.links
        .filter(
          (link) => link.url.trim() || link.label.trim() || link.note.trim(),
        )
        .map((link) => ({
          id: link.id,
          url: link.url,
          label: link.label,
          note: link.note,
        })),
    };
  }

  function briefForm(concept) {
    const title = bind(input(draft.title, 80), "title");
    const audience = bind(input(draft.audience, 220), "audience");
    const goal = bind(area(draft.goal, 2, 400), "goal");
    const exclusions = bind(area(draft.exclusions, 2, 400), "exclusions");
    const proof = bind(area(draft.proof, 2, 400), "proof");
    const notes = bind(area(draft.notes, 4, 2000), "notes");
    const writable = canEdit(ctx.role);
    for (const node of [title, audience, goal, exclusions, proof, notes])
      node.disabled = !writable;
    const save = writable
      ? button(
          "Save concept",
          () => run("update", briefPayload(concept)),
          "primary",
        )
      : "";
    const remove = writable
      ? button(
          "Delete concept",
          () => {
            if (confirm("Delete this concept, its angles and storyboard?"))
              run("delete", { version: data.version, id: concept.id });
          },
          "danger",
        )
      : "";
    return el(
      "div",
      "ws-stack",
      field("Concept title", title),
      el(
        "div",
        "ws-grid",
        field("Target audience", audience),
        field("Goal", goal),
      ),
      el(
        "div",
        "ws-grid",
        field("Proof you can show", proof),
        field("Exclusions", exclusions),
      ),
      field("Notes", notes),
      el("h3", "", "Supplied links"),
      el(
        "p",
        "ws-note",
        "Links stay closed. Add a note for anything you already observed.",
      ),
      linkEditor(),
      el("div", "ws-actions", remove, save),
    );
  }

  function angleCard(concept, angle) {
    const selected = concept.selectedAngleId === angle.id;
    const title = input(angle.title, 80);
    const observation = area(angle.observation, 2, 400);
    const hypothesis = area(angle.hypothesis, 2, 400);
    const contribution = area(angle.contribution, 2, 400);
    const question = input(angle.question, 240);
    const reason = area(angle.reason, 2, 240);
    const writable = canEdit(ctx.role);
    for (const node of [
      title,
      observation,
      hypothesis,
      contribution,
      question,
      reason,
    ])
      node.disabled = !writable;
    const chips = el(
      "div",
      "ws-row",
      el("span", "ws-chip", angle.kind),
      el("span", "ws-chip", angle.template ? "Template" : "Edited"),
      el("span", "ws-chip", angle.grounded ? "Grounded" : "Hypothesis"),
      selected ? el("span", "ws-chip", "Selected") : "",
    );
    const evidence = el(
      "div",
      "ws-stack",
      ...angle.evidence.map((item) =>
        el("p", "ws-note", item.status + ": " + item.claim),
      ),
    );
    const actions = el("div", "ws-actions");
    if (writable) {
      actions.append(
        button(
          "Save angle",
          () => {
            run("editAngle", {
              version: data.version,
              id: concept.id,
              angleId: angle.id,
              title: title.value,
              observation: observation.value,
              hypothesis: hypothesis.value,
              contribution: contribution.value,
              material: angle.material,
              discard: angle.discard,
              question: question.value,
              reason: reason.value,
            });
          },
          "surface",
        ),
        button(
          "Select",
          () =>
            run("select", {
              version: data.version,
              id: concept.id,
              angleId: angle.id,
            }),
          selected ? "quiet" : "primary",
        ),
      );
    }
    return el(
      "div",
      "ws-item ideas-angle",
      chips,
      field("Angle title", title),
      field("Question", question),
      el(
        "div",
        "ws-grid",
        field("Observation", observation),
        field("Hypothesis", hypothesis),
      ),
      el(
        "div",
        "ws-grid",
        field("Own contribution", contribution),
        field("Reason", reason),
      ),
      el("p", "ws-note", "Discard if: " + angle.discard),
      evidence,
      actions,
    );
  }

  function shotEditor(concept, shot, index) {
    const start = input(String(shot.start), 8);
    start.type = "number";
    start.min = "0";
    const duration = input(String(shot.duration), 8);
    duration.type = "number";
    duration.min = "1";
    const narration = area(shot.narration, 2, 400);
    const visual = area(shot.visual, 2, 400);
    const text = input(shot.text, 240);
    const evidenceStatus = select(EVIDENCE, shot.evidenceStatus);
    const evidenceNote = input(shot.evidenceNote, 240);
    const source = select(SOURCES, shot.rights.source);
    const status = select(RIGHTS, shot.rights.status);
    const license = input(shot.rights.license, 120);
    const provider = input(shot.rights.provider, 80);
    const maxCost = input(shot.rights.maxCost, 40);
    const dataSent = input(shot.rights.dataSent, 240);
    const writable = canEdit(ctx.role);
    for (const node of [
      start,
      duration,
      narration,
      visual,
      text,
      evidenceStatus,
      evidenceNote,
      source,
      status,
      license,
      provider,
      maxCost,
      dataSent,
    ])
      node.disabled = !writable;
    const collect = () => ({
      ...shot,
      start: Number(start.value),
      duration: Number(duration.value),
      narration: narration.value,
      visual: visual.value,
      text: text.value,
      evidenceStatus: evidenceStatus.value,
      evidenceNote: evidenceNote.value,
      rights: {
        source: source.value,
        status: status.value,
        license: license.value,
        provider: provider.value,
        maxCost: maxCost.value,
        dataSent: dataSent.value,
      },
    });
    shotEditor.collectors[index] = collect;
    return el(
      "div",
      "ws-item ideas-shot",
      el(
        "div",
        "ws-row",
        el("b", "", "Shot " + (index + 1)),
        el("span", "ws-chip", shot.evidenceStatus),
        el("span", "ws-chip", shot.rights.status),
      ),
      el(
        "div",
        "ws-grid",
        field("Start frame", start),
        field("Duration frames", duration),
      ),
      field("Narration", narration),
      field("Planned visual", visual),
      field("On-screen text", text),
      el(
        "div",
        "ws-grid",
        field("Evidence status", evidenceStatus),
        field("Evidence note", evidenceNote),
      ),
      el(
        "div",
        "ws-grid",
        field("Planned source", source),
        field("Rights status", status),
      ),
      el(
        "div",
        "ws-grid",
        field("License", license),
        field("Provider", provider),
      ),
      el(
        "div",
        "ws-grid",
        field("Maximum cost", maxCost),
        field("Data sent", dataSent),
      ),
    );
  }
  shotEditor.collectors = [];

  function boardForm(concept) {
    shotEditor.collectors = [];
    if (!concept.shots.length) {
      const angle = concept.angles.find(
        (a) => a.id === concept.selectedAngleId,
      );
      return el(
        "div",
        "ws-stack",
        el("h3", "", angle?.title || "Select an angle first"),
        el(
          "p",
          "ws-note",
          angle?.contribution ||
            "Choose a starting point for the shots and narration.",
        ),
        angle && canEdit(ctx.role)
          ? button(
              "Develop storyboard",
              () => run("develop", { version: data.version, id: concept.id }),
              "primary",
              "panels-top-left",
            )
          : button(
              "View angles",
              () => changeStage(1),
              "surface",
              "arrow-left",
            ),
      );
    }
    const script = area(concept.script || data.script, 12, 12000);
    script.disabled = !canEdit(ctx.role);
    const shots = concept.shots.length
      ? el(
          "div",
          "ws-stack",
          ...concept.shots.map((shot, index) =>
            shotEditor(concept, shot, index),
          ),
        )
      : el("p", "ws-empty", "No storyboard yet.");
    const actions = el("div", "ws-actions");
    if (canEdit(ctx.role)) {
      actions.append(
        button(
          "Rebuild storyboard",
          () => {
            if (
              confirm(
                "Replace these shots and the recording script with a new template?",
              )
            )
              run("develop", { version: data.version, id: concept.id });
          },
          "surface",
        ),
        button(
          "Save storyboard",
          () => {
            run("saveBoard", {
              version: data.version,
              id: concept.id,
              shots: shotEditor.collectors.map((collect) => collect()),
              script: script.value,
              scriptTemplate: false,
            });
          },
          "primary",
        ),
      );
    }
    actions.append(
      button(
        "Copy script",
        async () => {
          try {
            await navigator.clipboard.writeText(script.value || data.script);
            ctx.notify("Script copied.");
          } catch (error) {
            if (error?.name === "AbortError") return;
            ctx.notify("Select the script and copy it.", true);
          }
        },
        "surface",
      ),
    );
    return el(
      "div",
      "ws-stack",
      shots,
      field("Recording script", script),
      actions,
    );
  }

  function newConcept() {
    const createTitle = input("", 80);
    createTitle.placeholder = "A workflow, a discovery or a question";
    const submit = () => {
      if (!createTitle.value.trim()) {
        createTitle.focus?.();
        return ctx.notify("Give this concept a short name.", true);
      }
      return run("create", { version: data.version, title: createTitle.value });
    };
    createTitle.onkeydown = (event) => {
      if (event.key === "Enter" && !event.isComposing) {
        event.preventDefault();
        submit();
      }
    };
    return el(
      "div",
      "plan-create",
      field("New concept", createTitle),
      button("Create", submit, "primary", "plus"),
    );
  }

  function orientation() {
    const image = el("img");
    image.src = "/api/episodes/" + ctx.episode.id + "/poster.jpg";
    image.alt = "";
    image.onerror = () => (image.hidden = true);
    const writable = canEdit(ctx.role);
    const focus = el(
      "div",
      "plan-start",
      el(
        "span",
        "plan-label",
        icon(el("span"), "notebook-pen"),
        "No concepts yet",
      ),
      el("h2", "", "What’s the story?"),
      el(
        "p",
        "ws-note",
        writable
          ? "Start with a working title. Use your own research to explore three angles, select one and turn it into a shot list."
          : "The team’s briefs and storyboards will appear here.",
      ),
      writable ? newConcept() : "",
    );
    if (writable)
      focus.append(
        button(
          "Already have a script? Open Script to video",
          () => ctx.open("storyboard"),
          "quiet",
          "clapperboard",
        ),
      );
    const visual = el(
      "div",
      "plan-visual",
      image,
      el(
        "div",
        "plan-stamp",
        icon(el("span", "", ctx.episode.name), "film"),
        el("span", "", timecode(ctx.episode.source.frames)),
      ),
    );
    host.replaceChildren(
      el("section", "plan-hero", visual, focus),
      el(
        "div",
        "plan-path",
        ...steps.map(([name, detail], i) =>
          el(
            "div",
            "plan-stage",
            el("span", "plan-counter", "0" + (i + 1)),
            el("h3", "", name),
            el("p", "ws-note", detail),
          ),
        ),
      ),
      el(
        "div",
        "plan-helper",
        icon(
          el(
            "span",
            "ws-note",
            "Ideas stay in this workspace. The three angles use local templates.",
          ),
          "hard-drive",
        ),
        button(
          "Review assets & rights",
          () => ctx.open("rights"),
          "quiet",
          "badge-check",
        ),
      ),
    );
  }

  function changeStage(index) {
    if (dirty)
      return ctx.notify("Save your changes before leaving this step.", true);
    stage = index;
    draw();
  }

  function anglePicker(concept) {
    const cards = el("div", "plan-options");
    const list = concept.angles;
    if (!list.length)
      return el(
        "div",
        "ws-stack",
        el("h3", "", "Compare possible openings"),
        el(
          "p",
          "ws-note",
          "Add your audience and goal to the brief. Generate three options to compare your evidence and decide what to record.",
        ),
        button("Open brief", () => changeStage(0), "surface", "arrow-left"),
      );
    const chosen =
      list.find((item) => item.id === expanded) ||
      list.find((item) => item.id === concept.selectedAngleId) ||
      list[0];
    for (const [index, angle] of list.entries()) {
      const selected = concept.selectedAngleId === angle.id;
      const item = button(
        "",
        () => {
          if (dirty)
            return ctx.notify("Save the current angle before switching.", true);
          expanded = angle.id;
          draw();
        },
        "plan-option",
      );
      item.setAttribute("aria-pressed", String(chosen === angle));
      item.append(
        el("span", "plan-label", "0" + (index + 1) + " / " + angle.kind),
        el("b", "", angle.title),
        el("span", "ws-note", angle.question),
        selected
          ? icon(el("span", "plan-chosen", "Selected"), "circle-check")
          : "",
      );
      cards.append(item);
    }
    return el("div", "ws-stack", cards, angleCard(concept, chosen));
  }

  function decisions(concept, writable) {
    const list = el("div", "plan-checks");
    if (data.unsupported.length) {
      for (const gap of data.unsupported)
        list.append(icon(el("span", "", gap), "circle-alert"));
    } else
      list.append(
        icon(
          el("span", "plan-chosen", "All notebook checks completed."),
          "circle-check",
        ),
      );
    const actions = el(
      "div",
      "ws-actions",
      button(
        "Assets & rights",
        () => ctx.open("rights"),
        "surface",
        "badge-check",
      ),
    );
    if (writable) {
      for (const [kind, label] of [
        ["hold", "Hold"],
        ["discard", "Discard angle"],
        ["ready", "Ready to record"],
      ]) {
        const decide = button(
          label,
          () => run("decide", { version: data.version, id: concept.id, kind }),
          kind === "ready" ? "primary" : "surface",
        );
        actions.append(decide);
      }
    }
    const log = concept.decisions
      .slice()
      .reverse()
      .map((entry) =>
        el(
          "div",
          "plan-log",
          el("time", "", new Date(entry.at).toLocaleString()),
          el("b", "", entry.kind),
          el("span", "", entry.detail || ""),
        ),
      );
    return el(
      "div",
      "ws-stack",
      el("h3", "", "Before recording"),
      list,
      actions,
      el("h3", "", "Decisions"),
      ...log,
    );
  }

  function draw() {
    if (!alive() || !data) return;
    const writable = canEdit(ctx.role),
      concept = data.active;
    if (!concept) {
      orientation();
      return;
    }
    const projects = el("div", "plan-projects");
    const name = select(
      data.notebook.concepts.map((c) => [c.id, c.title]),
      concept.id,
    );
    name.setAttribute("aria-label", "Active concept");
    name.disabled = !writable || data.notebook.concepts.length === 1;
    name.onchange = () => {
      const id = name.value;
      name.value = concept.id;
      if (dirty) return ctx.notify("Save this concept before switching.", true);
      run("activate", { version: data.version, id });
    };
    projects.append(name);
    if (writable)
      projects.append(
        button(
          "New concept",
          () => {
            if (dirty) return ctx.notify("Save the current step first.", true);
            starting = !starting;
            draw();
          },
          "surface",
          "plus",
        ),
      );
    projects.append(
      el(
        "span",
        "ws-note",
        data.rightsCleared ? "Rights cleared" : "Rights pending",
      ),
    );
    if (writable)
      projects.append(
        button(
          "Script to video",
          () =>
            ctx.open(
              "storyboard",
              concept.shots.length ? { fromBoard: true } : undefined,
            ),
          "surface",
          "clapperboard",
        ),
      );
    const tabs = el("div", "plan-steps");
    steps.forEach(([label], index) => {
      const node = button("", () => changeStage(index), "plan-step");
      if (index === stage) node.setAttribute("aria-current", "step");
      node.append(
        el("span", "plan-counter", "0" + (index + 1)),
        el("b", "", label),
      );
      tabs.append(node);
    });
    let content;
    if (stage === 0) {
      const actions = el(
        "div",
        "ws-actions",
        el("span", "ws-note", "Local templates use the brief and your notes."),
      );
      if (writable)
        actions.append(
          button(
            concept.angles.length
              ? "Regenerate three angles"
              : "Generate three angles",
            async () => {
              if (!draft.audience.trim() || !draft.goal.trim())
                return ctx.notify(
                  "Add a target audience and goal first.",
                  true,
                );
              if (
                concept.angles.length &&
                !confirm("Replace all three angles and reset your selection?")
              )
                return;
              if (await run("update", briefPayload(concept)))
                await run("generate", {
                  version: data.version,
                  id: concept.id,
                });
            },
            "primary",
            "sparkles",
          ),
        );
      content = el("div", "ws-stack", briefForm(concept), actions);
    } else if (stage === 1) content = anglePicker(concept);
    else if (stage === 2) content = boardForm(concept);
    else content = decisions(concept, writable);
    host.replaceChildren(
      projects,
      starting && writable ? newConcept() : "",
      tabs,
      el("section", "ws-section plan-content", content),
    );
  }

  try {
    await load();
    if (alive()) draw();
  } catch (error) {
    if (error?.name === "AbortError" || !alive()) return;
    ctx.notify(error?.message || "Could not load ideas.", true);
    host.replaceChildren(
      el("p", "ws-error", error?.message || "Could not load ideas."),
    );
  }
}
