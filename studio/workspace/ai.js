import { sourceRanges, duration } from "../episodes/cut.js";
import { projectLabel } from "./footage.js";
import { button, el, networks, timecode } from "../episodes/ui.js";

const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 6,
});
export const money = (micros) => usd.format(micros / 1_000_000);
export const providers = {
  openai: "OpenAI",
  anthropic: "Anthropic",
  xai: "xAI",
};

function directorLink(ctx) {
  if (ctx.role === "reviewer") return "";
  const link = el(
    "a",
    "agent-director",
    "New video · Choose a skill and model",
  );
  link.href = "/home?director=1&channel=" + encodeURIComponent(ctx.channel);
  return link;
}
const note = (text) => el("p", "ws-note", text);
const warning = (text) => el("p", "ws-warning", text);
const section = (...children) => el("section", "ws-section", ...children);
const actions = (...children) => el("div", "ws-actions", ...children);
const check = () => {
  const box = el("input");
  box.type = "checkbox";
  return box;
};

export function agentBrief(episode, channel, kind, spanish = false) {
  const prefix = spanish
    ? "Trabaja con video-creation. Lee get_episode para " +
      episode.id +
      " y comprueba la revisión " +
      episode.revision +
      ". Si cambió, vuelve a leerla y explícame el conflicto."
    : "Use video-creation. Read get_episode for " +
      episode.id +
      " and verify revision " +
      episode.revision +
      ". If it changed, read it again and describe the conflict.";
  const options = spanish
    ? {
        title:
          "Para " +
          channel +
          ", propón un rótulo distinto con propose_episode_title. Conserva el tiempo y limita el cambio a los primeros 90 fotogramas de salida.",
        cuts:
          "Consulta get_episode_plan. Sugiere hasta tres inicios distintos para " +
          channel +
          ", con una cita del original y su tiempo. Si faltan opciones fiables, indícalo. Usa propose_episode_variant con changes.range y allowDurationChange=true solo para los cortes propuestos. Conserva el final, el encuadre y los tramos protegidos.",
        copy: "Crea una propuesta de texto social para cada red con propose_episode_variant. Modifica solo changes.post y usa allowDurationChange=false. Cita como razón la frase y el tiempo del corte de cada destino que la justifican. No inventes afirmaciones.",
        calendar:
          "Consulta get_episode_plan y prepara con plan_episode_drafts una entrada privada por red para la semana que viene en TIMEZONE. Evita las horas ya ocupadas. Usa calendarVersion y deja cada nota vinculada a su destino. No repitas una semana ya preparada.",
        motion:
          "Propón una animación de entrada suave para el título de " +
          channel +
          " con propose_episode_title. Usa tres claves distintas dentro de su duración, curvas cúbicas y tangentes espaciales. Conserva texto, duración y zonas protegidas.",
      }
    : {
        title:
          "Propose a different " +
          channel +
          " title using propose_episode_title. Preserve timing. Limit the change to the first 90 output frames.",
        cuts:
          "Use get_episode_plan. Suggest up to three distinct " +
          channel +
          " openings with quotes and source times. Say if there is too little evidence. Use propose_episode_variant with changes.range and allowDurationChange=true only for those proposed trims. Preserve the end, framing and locked spans.",
        copy: "Use propose_episode_variant for each destination. Change only changes.post with allowDurationChange=false. Ground each suggestion in a retained sentence and cite its source time in the reason. Do not invent claims.",
        calendar:
          "Use get_episode_plan, then plan_episode_drafts to prepare one private entry per network for next week in TIMEZONE. Avoid occupied slots. Use calendarVersion, give each network its own note and skip any week already prepared.",
        motion:
          "Use propose_episode_title for a smooth " +
          channel +
          " entrance with three distinct keyframes within the visible title, cubic easing and spatial handles. Preserve the text, duration and protected ranges.",
      };
  if (!Object.hasOwn(options, kind)) throw Error("Choose a task.");
  const verify =
    kind === "calendar"
      ? ""
      : spanish
        ? "Usa compare_episode y preview_episode_frame al inicio, en el centro y al final del intervalo cambiado. Deja cada variante en Review."
        : "Use compare_episode and preview_episode_frame at the beginning, midpoint and end of the affected interval. Leave each variant in Review.";
  const boundary = spanish
    ? "No edites la línea de tiempo, apruebes, publiques ni conectes cuentas."
    : "Leave the timeline untouched. Do not approve, publish or connect any accounts.";
  return [
    prefix,
    options[kind].replace(
      "TIMEZONE",
      Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    ),
    verify,
    boundary,
  ]
    .filter(Boolean)
    .join("\n\n");
}

function local(ctx) {
  const { episode, channel } = ctx;
  let kind = "title";
  const drafts = new Map(),
    copied = new Map();
  const target = el("span", "agent-target");
  const status = el("span", "ws-note");
  const request = el("textarea", "agent-request");
  request.rows = 8;
  request.maxLength = 8000;
  request.setAttribute("aria-label", "Editable agent request");
  const language = el("select");
  language.setAttribute("aria-label", "Request language");
  for (const [code, label] of [
    ["en", "English"],
    ["es", "Español"],
  ]) {
    const item = el("option", "", label);
    item.value = code;
    language.append(item);
  }
  language.value = navigator.language.startsWith("es") ? "es" : "en";
  const nav = el("div", "agent-templates");
  const choices = [
    ["title", "New title", "type"],
    ["cuts", "Compare openings", "scissors"],
    ["motion", "Animate", "spline"],
    ["copy", "Four posts", "letter-text"],
    ["calendar", "Plan next week", "calendar-days"],
  ];
  const current = () => kind + "/" + language.value;
  const initial = () =>
    agentBrief(episode, channel, kind, language.value === "es");
  function changed() {
    ctx.setDirty?.([...drafts].some(([key, text]) => copied.get(key) !== text));
    const key = current();
    status.replaceChildren(
      copied.get(key) === request.value
        ? "Copied"
        : drafts.has(key)
          ? "Edited here"
          : "Local template",
    );
    copy.disabled = !request.value.trim();
  }
  request.oninput = () => {
    if (request.value === initial()) drafts.delete(current());
    else drafts.set(current(), request.value);
    changed();
  };
  const refresh = () => {
    request.value = drafts.get(current()) ?? initial();
    target.replaceChildren(
      kind === "calendar"
        ? "Four private drafts"
        : kind === "copy"
          ? "Four destinations"
          : networks[channel],
    );
    changed();
    for (const node of nav.querySelectorAll("button"))
      node.setAttribute("aria-pressed", String(node.dataset.key === kind));
  };
  for (const [key, name, glyph] of choices) {
    const select = button(
      name,
      () => {
        kind = key;
        refresh();
      },
      "surface",
      glyph,
    );
    select.dataset.key = key;
    nav.append(select);
  }
  language.onchange = refresh;
  const copy = button(
    "Copy request",
    async () => {
      try {
        const text = request.value,
          key = current();
        await navigator.clipboard.writeText(text);
        if (ctx.signal.aborted) return;
        copied.set(key, text);
        changed();
        ctx.notify("Request copied. Paste it into your agent session.");
      } catch {
        request.focus();
        request.select();
        ctx.notify("Select and copy the request.", true);
      }
    },
    "primary",
    "copy",
  );
  refresh();
  return el(
    "div",
    "agent-desk",
    el(
      "div",
      "agent-lead",
      el("h2", "", "Work with Claude Code or Codex"),
      el("span", "ws-chip", "Server AI off"),
    ),
    note(
      "Choose a task, edit the request and paste it into your agent session with video-creation MCP connected.",
    ),
    el(
      "div",
      "agent-columns",
      el("aside", "agent-menu", projectLabel(episode), nav),
      el(
        "section",
        "ws-section agent-sheet",
        el(
          "div",
          "agent-lead",
          el("h3", "", "Agent request"),
          target,
          language,
        ),
        request,
        el("div", "agent-controls", status, copy),
      ),
    ),
    el(
      "details",
      "agent-setup",
      el("summary", "", "Connection and privacy"),
      note(
        "Register node with the absolute path to src/mcp.js on the studio host. Reconnect after an update. Episodes and the MCP server must use the same VC_DATA folder.",
      ),
      note(
        "Server AI is off. Your agent may send prompts and selected frames to its provider. Check its permissions and your subscription limits before sending.",
      ),
    ),
    directorLink(ctx),
    ctx.mode === "local"
      ? ""
      : warning(
          "The desktop MCP server only sees files on its own host. Transfer this project to your local workspace before using a desktop agent.",
        ),
  );
}

function budgetView({ budget, provider, model, maximumMicros }) {
  const view = section(
    el("h2", "", "Workspace AI budget"),
    el("div", "ws-stat", money(budget.remainingMicros) + " available"),
    note(
      money(budget.spentMicros) +
        " spent · " +
        money(budget.reservedMicros) +
        " reserved · " +
        money(budget.limitMicros) +
        " limit",
    ),
    el(
      "p",
      "",
      providers[provider] +
        " · " +
        model +
        " · " +
        money(maximumMicros) +
        " maximum per request",
    ),
  );
  if (budget.alert)
    view.append(
      warning("Spending and reservations have reached 80% of the limit."),
    );
  if (budget.restoreHold)
    view.append(
      warning(
        "Paid requests paused after a restore. Check pending jobs, then reconcile the workspace total with the provider using the recovery command.",
      ),
    );
  else if (budget.needsReview)
    view.append(
      warning(
        "New requests are paused. Verify the outstanding charge in the job history.",
      ),
    );
  else if (budget.remainingMicros < maximumMicros)
    view.append(
      warning(
        "There is too little available for another request. You can still edit and export locally.",
      ),
    );
  return view;
}

const tasks = {
  title: "Opening title",
  post: "Social post",
  opening: "Later opening",
};
function chooseContext(ctx, review, task = "title") {
  const { episode, channel } = ctx;
  const output = episode.outputs[channel];
  const visible =
    task === "title"
      ? Math.min(duration(episode, channel), output.titleFrames)
      : duration(episode, channel);
  const ranges = sourceRanges(episode, channel, 0, visible);
  const start = ranges[0]?.start,
    end = ranges.at(-1)?.end;
  const switcher = el("div", "ws-row");
  const view = section(
    el("h2", "", "Propose a change to " + networks[channel]),
    switcher,
  );
  for (const [key, label] of Object.entries(tasks)) {
    const select = button(
      label,
      () => view.replaceWith(chooseContext(ctx, review, key)),
      "surface",
    );
    select.setAttribute("aria-pressed", String(key === task));
    switcher.append(select);
  }
  if (!ranges.length || (task === "title" && visible > 90)) {
    view.append(
      warning(
        "Set the visible title duration to 1–90 frames in the editor first.",
      ),
    );
    return view;
  }
  view.append(
    note(
      "Select text from " +
        timecode(start) +
        " to " +
        timecode(end) +
        " (out excluded). No footage, audio or account details will be sent.",
    ),
  );
  const title = check(),
    captions = [],
    trim = check();
  const lines = el("div", "ws-stack agent-lines");
  if (output.title.trim())
    view.append(el("label", "ws-row", title, "Title · " + output.title));
  episode.cues.forEach((cue, index) => {
    if (
      !ranges.some((r) => cue.start >= r.start && cue.end <= r.end) ||
      (task === "opening" && cue.start <= start)
    )
      return;
    const box = check();
    captions.push({ box, index });
    lines.append(
      el(
        "label",
        "ws-row",
        box,
        timecode(cue.start) + " – " + timecode(cue.end) + " · " + cue.text,
      ),
    );
  });
  if (captions.length) view.append(lines);
  if ((task !== "title" || !output.title.trim()) && !captions.length) {
    view.append(
      warning(
        task === "title"
          ? "Add a title or a complete caption inside this interval first."
          : "Add a complete caption inside the cut to use as evidence.",
      ),
    );
    return view;
  }
  if (task === "opening")
    view.append(
      el(
        "label",
        "ws-row",
        trim,
        "Allow a shorter proposal starting at one of these caption times.",
      ),
    );
  if (task === "post")
    view.append(
      note(
        "The proposed post must cite one selected caption. Check the claim against the recording before using it.",
      ),
    );
  const next = button(
    "Review text and cost",
    () =>
      review({
        channel,
        task,
        allowDurationChange: trim.checked,
        includeTitle: title.checked,
        cues: captions.filter((c) => c.box.checked).map((c) => c.index),
      }),
    "primary",
  );
  next.disabled = true;
  view.onchange = () => {
    next.disabled =
      (!captions.some((c) => c.box.checked) &&
        !(task === "title" && title.checked)) ||
      (task === "opening" && !trim.checked);
  };
  view.append(actions(next));
  return view;
}

function confirmView(quote, selection, cancel, send) {
  const {
    provider,
    model,
    context,
    body,
    inputBytes,
    inputLimit,
    outputLimit,
    maximumMicros,
    version,
    expiresAt,
    receipt,
  } = quote;
  if (
    !Object.hasOwn(providers, provider) ||
    !receipt ||
    !model ||
    !body ||
    !Number.isSafeInteger(maximumMicros) ||
    maximumMicros <= 0 ||
    !context ||
    context.channel !== selection.channel ||
    (selection.task ?? "title") !== quote.task
  )
    throw Error("The recipient, text or maximum charge could not be verified.");
  const recipient = providers[provider],
    maximum = money(maximumMicros);
  const consent = check();
  const confirm = button(
    "Send to " + recipient + " · up to " + maximum,
    () => {
      if (consent.checked)
        return send({
          ...selection,
          version,
          expiresAt,
          receipt,
          maximumMicros,
          consent: true,
        });
    },
    "primary",
  );
  confirm.disabled = true;
  consent.onchange = () => {
    confirm.disabled = !consent.checked;
  };
  return section(
    el("h2", "", "Review request · " + tasks[quote.task]),
    el(
      "p",
      "",
      recipient + " · " + model + " · " + networks[selection.channel],
    ),
    el("div", "ws-stat", maximum + " maximum"),
    note(
      inputBytes +
        " request bytes · up to " +
        inputLimit +
        " input and " +
        outputLimit +
        " output tokens · no tools",
    ),
    el(
      "h3",
      "",
      timecode(context.start) +
        " – " +
        timecode(context.endExclusive) +
        " · 30 fps",
    ),
    ...(context.title ? [el("p", "", "Title · " + context.title)] : []),
    ...context.captions.map((cue) =>
      el(
        "p",
        "",
        timecode(cue.start) +
          " – " +
          timecode(cue.endExclusive) +
          " · " +
          cue.text,
      ),
    ),
    el(
      "details",
      "",
      el("summary", "", "Exact request body"),
      el("pre", "", JSON.stringify(body, null, 2)),
    ),
    note(
      "Only this text request leaves the workspace. A person reviews the proposal before any edit.",
    ),
    note(
      "No temporary media copies are created. The provider’s deletion schedule depends on the server agreement and is unverified here.",
    ),
    warning(
      "The full maximum is reserved before sending. If the result is uncertain, it stays reserved until you verify the charge.",
    ),
    note(
      "Confirm by " +
        new Date(expiresAt).toLocaleTimeString() +
        " or review the request again.",
    ),
    el(
      "label",
      "ws-row",
      consent,
      "I authorize this request and a charge of up to " + maximum + ".",
    ),
    actions(button("Back to selection", cancel, "surface"), confirm),
  );
}

function verifyCharge(job, version, reconcile) {
  const field = el("input");
  Object.assign(field, {
    type: "number",
    min: "0",
    max: "999999.999999",
    step: "0.000001",
    required: true,
  });
  const verified = check();
  const submit = button(
    "Record verified charge",
    () => {
      if (!verified.checked || !field.reportValidity()) return;
      return reconcile({
        version,
        jobId: job.id,
        verified: true,
        chargedMicros: Math.round(field.valueAsNumber * 1_000_000),
      });
    },
    "surface",
  );
  submit.disabled = true;
  verified.onchange = () => {
    submit.disabled = !verified.checked;
  };
  return el(
    "div",
    "ws-stack",
    warning(
      "Check the provider’s billing record first. Enter zero only if there was no charge.",
    ),
    el("label", "ws-field", "Verified charge in USD", field),
    el(
      "label",
      "ws-row",
      verified,
      "I verified the final charge for this job.",
    ),
    actions(submit),
  );
}

export function jobHistory({ jobs, version }, ctx, reconcile, refresh) {
  const view = section(
    el(
      "div",
      "ws-row",
      el("h2", "", "Job history"),
      button("Refresh", refresh, "quiet"),
    ),
  );
  if (!jobs.length) view.append(el("p", "ws-empty", "No server requests yet."));
  for (const job of jobs) {
    const project = !job.episodeId
      ? "Director"
      : job.episodeId === ctx.episode?.id
        ? "This episode"
        : "Episode " + job.episodeId.slice(0, 8);
    const item = el(
      "div",
      "ws-item",
      el(
        "h3",
        "",
        project +
          (job.revision === undefined ? "" : " · r" + job.revision) +
          " · " +
          networks[job.channel],
      ),
      note(
        { script: "Four-shot script", video: "Generated footage" }[job.task] ??
          tasks[job.task || "title"],
      ),
      el(
        "p",
        "",
        job.status +
          " · " +
          money(job.chargedMicros ?? job.maximumMicros) +
          " · " +
          providers[job.provider] +
          " · " +
          job.model,
      ),
      note(new Date(job.createdAt).toLocaleString() + " · Job " + job.id),
      note(
        job.rates.perSecond
          ? money(job.rates.perSecond) +
              " per second · " +
              job.seconds +
              "s · " +
              job.resolution
          : money(job.rates.input) +
              " input and " +
              money(job.rates.output) +
              " output per million tokens",
      ),
    );
    if (job.requestId) item.append(note("Provider request " + job.requestId));
    if (job.responseId)
      item.append(note("Provider response " + job.responseId));
    if (job.usage)
      item.append(
        note(
          job.usage.input + " input · " + job.usage.output + " output tokens",
        ),
      );
    if (job.canReconcile) item.append(verifyCharge(job, version, reconcile));
    view.append(item);
  }
  return view;
}

export async function mount(host, ctx) {
  const { signal } = ctx;
  let busy = false,
    modelId;
  const run = async (label, action) => {
    if (busy || signal.aborted) return;
    busy = true;
    const status = note(label);
    status.role = "status";
    host.replaceChildren(status);
    try {
      await action();
    } catch (error) {
      if (signal.aborted) return;
      const message = el(
        "p",
        "ws-error",
        error.message || "Unable to verify this request.",
      );
      message.role = "alert";
      host.replaceChildren(
        section(
          message,
          actions(button("Check workspace status", refresh, "surface")),
        ),
      );
    } finally {
      busy = false;
    }
  };

  async function show(result) {
    const state = await ctx.request("read", {});
    if (signal.aborted) return;
    if (state.mode === "local") return host.replaceChildren(local(ctx));
    if (state.mode !== "server")
      throw Error("Server AI status is unavailable.");
    const models = state.models ?? [state];
    const current = models.find((item) => item.id === modelId) ?? models[0];
    modelId = current.id;
    const cost = el(
      "div",
      "ws-model-cost",
      budgetView({ ...state, ...current }),
    );
    const views = [cost];
    if (result) {
      views.unshift(
        section(
          el("h2", "", (tasks[result.task] || "Variant") + " ready for review"),
          el(
            "p",
            "",
            result.title ??
              result.post ??
              "New opening at " + timecode(result.start),
          ),
          note(
            money(result.chargedMicros) +
              " recorded against the budget. Open Review in the editor to compare or dismiss the proposal.",
          ),
          actions(
            button(
              "Compare proposal",
              () => ctx.reviewProposal(result.proposalId),
              "primary",
            ),
          ),
        ),
      );
    }
    if (ctx.role === "owner") {
      const context = chooseContext(ctx, review);
      const choose = (option) => {
        modelId = option.id;
        cost.replaceChildren(budgetView({ ...state, ...option }));
        context.hidden =
          state.budget.needsReview ||
          state.budget.remainingMicros < option.maximumMicros;
      };
      if (models.length > 1) {
        const selector = el("select");
        for (const m of models) {
          const item = el(
            "option",
            "",
            providers[m.provider] + " · " + m.model,
          );
          item.value = m.id;
          selector.append(item);
        }
        selector.value = modelId;
        selector.onchange = () =>
          choose(models.find((m) => m.id === selector.value));
        views.unshift(el("label", "ws-field", "Proposal model", selector));
        choose(current);
        views.push(context);
      } else if (
        !state.budget.needsReview &&
        state.budget.remainingMicros >= current.maximumMicros
      )
        views.push(context);
      views.push(jobHistory(state, ctx, reconcile, refresh));
    } else
      views.push(
        note("Only the workspace owner can authorize a server request."),
      );
    host.replaceChildren(...views, directorLink(ctx));
  }

  const refresh = () => run("Checking workspace status…", () => show());
  const reconcile = (input) =>
    run("Recording verified charge…", async () => {
      await ctx.request("reconcile", input);
      if (!signal.aborted) await show();
    });
  const send = (input) =>
    run("Requesting a proposal for review…", async () => {
      const result = await ctx.request("confirm", input);
      if (!signal.aborted) await show(result);
    });
  const review = (selection) =>
    run("Preparing the request locally…", async () => {
      if (modelId) selection = { ...selection, modelId };
      const quote = await ctx.request("preflight", selection);
      if (!signal.aborted)
        host.replaceChildren(confirmView(quote, selection, refresh, send));
    });
  await refresh();
}
