import { el, button, actions, networks } from "./ui.js";
import { writingPrompt, readCopy } from "./director.js";
import { jobHistory, money, providers } from "../workspace/ai.js";

export const field = (label, control) => el("label", "field", label, control);
export const note = (...parts) => el("p", "director-note", ...parts);
export function selector(label, items) {
  const menu = el("select");
  menu.setAttribute("aria-label", label);
  for (const [key, value] of items) menu.add(new Option(value, key));
  return menu;
}
export function copyText(label, get, report) {
  return button(
    label,
    async () => {
      let value;
      try {
        value = get();
      } catch (error) {
        return report(error.message, true);
      }
      try {
        await navigator.clipboard.writeText(value);
        report("Copied to the clipboard.");
      } catch {
        report("Select the text and copy it manually.", true);
      }
    },
    "surface",
    "copy",
  );
}

async function request(action, input) {
  const res = await fetch("/api/workspace/director", {
    method: "POST",
    headers: { "x-studio": "1", "content-type": "application/json" },
    body: JSON.stringify({ action, input }),
  });
  const result = await res
    .json()
    .catch(() => ({ error: "Director is unavailable." }));
  if (!res.ok || result.error)
    throw Error(result.error || "Could not check the model.");
  return result;
}

const handoff = {
  claude: "Claude Code",
  codex: "Codex",
  other: "Grok or another client",
};
function choices(menu, items, prior = menu.value) {
  menu.replaceChildren(...items.map(([id, text]) => new Option(text, id)));
  if (items.some(([id]) => id === prior)) menu.value = prior;
}
const label = (m) =>
  providers[m.provider] +
  " · " +
  m.model +
  (m.resolution ? " · " + m.resolution : "") +
  " · ≤ " +
  money(m.maximumMicros);

// No remote defaults. Only the exact selection returned by a preflight
// can reach confirm. Local inference and clipboard handoff are separate.
export function directorModels({
  session,
  access,
  get,
  section,
  back,
  adopt,
  audition,
  ready,
  run,
  report,
  created,
  signal,
}) {
  const owner = access.role === "owner";
  const desktop = owner && access.mode === "local";
  let state = { models: [], videoModels: [] },
    stamp = 0;
  let installed = desktop ? (session.localModels ?? []) : [],
    mirror;
  const script = selector("Script model", []),
    footage = selector("Video model", []);
  const write = button(
    "Write with AI",
    writer,
    "director-link",
    "wand-sparkles",
  );
  const history = button(
    "Job history",
    () =>
      run("Reading history…", async () => {
        await refresh();
        ledger();
      }),
    "director-link",
    "history",
  );
  history.hidden = true;
  const price = el("span", "director-price");
  const models = el(
    "div",
    "director-models",
    field("Script model", script),
    field("Video model", footage),
  );
  const options = el("div", "director-options", write, history, price);
  const apiVideo = () => state.videoModels.find((m) => m.id === footage.value);
  const apiText = () => state.models.find((m) => m.id === script.value);
  const localModel = () => installed.find((m) => m.id === script.value);
  function menus() {
    choices(
      script,
      [
        ["manual", "Manual · example"],
        ...(desktop
          ? [
              [
                "discover",
                installed.length
                  ? "Ollama · refresh models"
                  : "Ollama · find models",
              ],
            ]
          : []),
        ...installed.map((m) => [m.id, "Ollama · " + m.model]),
        ...state.models.map((m) => [m.id, label(m)]),
        ...Object.entries(handoff).map(([id, name]) => [id, name + " · paste"]),
      ],
      script.value || (desktop && session.localWriter),
    );
    // Keep an explicit local selection across Edit shots and Back. Never
    // persist a model list on disk or opt a new session into discovery.
    if (desktop) {
      session.localModels = installed;
      session.localWriter = localModel()?.id;
    }
    if (mirror?.isConnected) {
      mirror.replaceChildren(
        ...Array.from(script.options, (n) => n.cloneNode(true)),
      );
      mirror.value = script.value;
    }
    choices(footage, [
      ["library", "Studio library"],
      ...state.videoModels.map((m) => [m.id, label(m)]),
      ["import", "Any model · MP4"],
    ]);
    history.hidden = !state.budget;
    price.textContent = state.budget
      ? money(state.budget.remainingMicros) + " left"
      : "";
    if (state.budget?.needsReview)
      price.textContent = state.budget.restoreHold
        ? "Paused after restore"
        : "Verify a charge";
    write.textContent =
      script.value === "manual" ? "Write with AI" : "Draft script";
    ready();
  }
  async function refresh() {
    const token = ++stamp;
    if (!owner) return;
    const data = await request("read", { seconds: get().seconds });
    if (token !== stamp || signal.aborted) return;
    const earlier = footage.value;
    state = data;
    menus();
    if (earlier && footage.value !== earlier)
      report(
        "That video model is unavailable for this length. Check the selection before creating a draft.",
        true,
      );
  }
  function ledger() {
    if (!state.jobs) return;
    const verify = (input) =>
      run("Recording charge…", async () => {
        await request("reconcile", input);
        await refresh();
        ledger();
      });
    section(
      "Workspace budget",
      note(
        money(state.budget.spentMicros) +
          " spent · " +
          money(state.budget.reservedMicros) +
          " reserved · " +
          money(state.budget.remainingMicros) +
          " left.",
      ),
      jobHistory(state, {}, verify, history.onclick),
    );
  }
  function proposal(copy, source, chargedMicros) {
    review([
      {
        copy: readCopy(copy),
        source:
          source +
          (chargedMicros != null
            ? " · " + money(chargedMicros) + " recorded"
            : ""),
      },
    ]);
  }
  function review(results, errors = []) {
    let active = results[0],
      variant = "A";
    const choose = el("div", "director-ab director-compare");
    const sources = el("div", "director-ab director-compare director-results");
    sources.setAttribute("role", "group");
    sources.setAttribute("aria-label", "Compare local scripts");
    const combine = el("input");
    combine.type = "checkbox";
    const raw = el("input");
    raw.type = "checkbox";
    const rawLabel = el(
      "label",
      "toggle",
      raw,
      "Show first draft before proofreading",
    );
    raw.onchange = () => {
      active.raw = raw.checked;
      show(variant === "current" ? "A" : variant);
    };
    const other = () => results.find((result) => result !== active);
    const version = (result) =>
      result.raw ? result.originalCopy : result.copy;
    const selectedCopy = () =>
      combine.checked
        ? { ...version(active), openingB: version(other()).lines[0] }
        : version(active);
    combine.onchange = () => show(combine.checked ? "B" : "A");
    const pair = el(
      "label",
      "toggle",
      combine,
      "Use the other model’s first line as B",
    );
    // Both openings are timed against the selected script. The other
    // model contributes a line only, never different imagery or music.
    const summary = note();
    const lines = el("div", "director-proposal");
    lines.setAttribute("aria-live", "polite");
    const warnings = el("ul", "director-warnings");
    const use = button(
      "Use this script",
      () => {
        if (active.id) {
          script.value = active.id;
          menus();
        }
        adopt(selectedCopy(), variant);
        back();
      },
      "primary",
      "check",
    );
    function show(key) {
      try {
        rawLabel.hidden = !active.originalCopy;
        raw.checked = !!active.raw;
        pair.hidden =
          results.length < 2 ||
          version(active).lines[0] === version(other()).lines[0];
        if (pair.hidden) combine.checked = false;
        const {
          script: cut,
          warnings: issues,
          board,
          variant: opening,
        } = audition(selectedCopy(), key);
        const messages = [...errors, ...issues];
        warnings.replaceChildren(...messages.map((text) => el("li", "", text)));
        warnings.hidden = !messages.length;
        variant = key;
        summary.textContent =
          key === "current"
            ? "Current script"
            : combine.checked
              ? "A · " +
                active.model +
                "   /   B · " +
                other().model +
                " · Same shots and music"
              : active.source;
        lines.replaceChildren(
          ...cut.scenes.map(({ text }, i) =>
            el(
              "div",
              "director-suggestion",
              el("b", "", String(i + 1).padStart(2, "0") + "   " + text),
              ...(i === 0 && cut.alternateOpening
                ? [
                    note(
                      (opening === "B" ? "A" : "B") +
                        " · " +
                        cut.alternateOpening,
                    ),
                  ]
                : []),
              note(board[i].direction),
            ),
          ),
        );
        for (const node of sources.children)
          node.setAttribute(
            "aria-pressed",
            String(node.dataset.id === active.id),
          );
        for (const node of choose.children)
          node.setAttribute(
            "aria-pressed",
            String(node.dataset.key === variant),
          );
        use.disabled = variant === "current";
      } catch (error) {
        report(error.message, true);
      }
    }
    for (const result of results) {
      const option = button(result.model ?? result.source, () => {
        active = result;
        show(variant === "current" ? "A" : variant);
      });
      option.dataset.id = result.id;
      option.title = result.model ?? result.source;
      sources.append(option);
    }
    for (const [key, name] of [
      ["current", "Before"],
      ["A", "Opening A"],
      ["B", "Opening B"],
    ]) {
      const option = button(name, () => show(key));
      option.dataset.key = key;
      choose.append(option);
    }
    section(
      results.length > 1 ? "Compare scripts" : "Review script",
      ...(results.length > 1 ? [sources] : []),
      ...(results.length > 1 ? [pair] : []),
      ...(results.some((result) => result.originalCopy) ? [rawLabel] : []),
      summary,
      choose,
      lines,
      warnings,
      actions(button("Discard", back, "surface"), use),
    );
    show("A");
  }
  async function cost(input) {
    const quote = await request("preflight", input);
    const {
      version,
      maximumMicros,
      expiresAt,
      body,
      receipt,
      model,
      provider,
    } = quote;
    if (signal.aborted) return;
    if (
      !body ||
      body.model !== model ||
      !receipt ||
      !Object.hasOwn(providers, provider) ||
      !Number.isSafeInteger(maximumMicros) ||
      maximumMicros < 1 ||
      quote.task !== input.task ||
      !(input.task === "video" ? apiVideo() : apiText()) ||
      input.modelId !== (input.task === "video" ? apiVideo() : apiText()).id
    )
      throw Error("The request changed. Review the selected model.");
    const charge = money(maximumMicros),
      recipient = providers[provider] + " · " + model;
    const consent = el("input");
    consent.type = "checkbox";
    const send = button(
      "Send · up to " + charge,
      () => {
        if (!consent.checked || send.disabled) return;
        consent.checked = false;
        send.disabled = true;
        run(
          input.task === "video"
            ? "Generating footage. This may take a few minutes…"
            : "Writing the script…",
          async () => {
            try {
              const answer = await request("confirm", {
                ...input,
                version,
                maximumMicros,
                expiresAt,
                receipt,
                consent: true,
              });
              if (input.task === "video")
                return created({ id: answer.episodeId }, input.channel);
              if (!signal.aborted)
                proposal(answer.copy, recipient, answer.chargedMicros);
            } finally {
              if (!signal.aborted) await refresh().catch(() => {});
            }
          },
        );
      },
      "primary",
    );
    send.disabled = true;
    consent.onchange = () => {
      send.disabled = !consent.checked;
    };
    section(
      "Review " + (input.task === "video" ? "video" : "script") + " request",
      el("b", "", recipient),
      note(
        networks[input.channel] +
          " · " +
          input.seconds +
          "s · " +
          charge +
          " maximum",
      ),
      note(
        input.task === "video"
          ? "The preview uses library footage. A new clip will be generated with editable captions and " +
              (input.sound ? "its own soundtrack." : "no soundtrack.")
          : "Only this text goes to the provider. Review the script before using it.",
      ),
      el(
        "details",
        "director-request",
        el("summary", "", "Exact request body"),
        el("pre", "", JSON.stringify(body, null, 2)),
      ),
      note(
        "The estimate uses your configured rates. Set a matching limit with the provider. Unverified requests keep their reservation.",
      ),
      note(
        "Review expires at " + new Date(expiresAt).toLocaleTimeString() + ".",
      ),
      el(
        "label",
        "toggle",
        consent,
        "I authorize this request and up to " + charge + ".",
      ),
      actions(button("Cancel", back, "surface"), send),
    );
  }
  function prompt(summary) {
    const { instructions, input } = writingPrompt(summary);
    return instructions + "\n\n" + input;
  }
  function writer() {
    if (script.value === "discover") return find();
    const local = localModel(),
      remote = apiText();
    const brief = el("textarea");
    Object.assign(brief, {
      rows: 4,
      maxLength: 1600,
      value: session.brief,
      placeholder: "Subject, audience, proof and the result to show…",
    });
    const editor = field("Creative brief", brief);
    const update = () => {
      session.brief = brief.value;
    };
    brief.oninput = update;
    const input = () => ({
      ...get(),
      brief: brief.value.trim(),
      modelId: script.value,
    });
    const four = button(
      "Use four lines",
      () => {
        const lines = brief.value
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean);
        if (lines.length !== 4)
          return report("Enter one line per shot, four lines in total.", true);
        try {
          proposal({ lines, openingB: lines[0] }, "Your brief");
        } catch (e) {
          report(e.message, true);
        }
      },
      "surface",
      "text-align-start",
    );
    if (script.value === "manual") {
      section(
        "Write your own",
        editor,
        note(
          "Enter four lines to set the captions. You can also choose a local model or a client for a new script.",
        ),
        four,
        field("Choose a writing model", modelMirror()),
      );
    } else if (local || remote) {
      const alternatives = local
        ? installed.filter((m) => m.id !== local.id)
        : [];
      const compare = selector("Compare with", [
        ["", "One model only"],
        ...alternatives.map((m) => [m.id, m.model]),
      ]);
      const proofread = el("input");
      proofread.type = "checkbox";
      proofread.checked = session.proofread ?? true;
      proofread.onchange = () => {
        session.proofread = proofread.checked;
      };
      const runButton = button(
        local ? "Generate locally" : "Review request and cost",
        () =>
          run(local ? "Writing in Ollama…" : "Preparing a quote…", async () => {
            const selection = input();
            writingPrompt(selection);
            if (remote) return cost({ ...selection, task: "script" });
            const target = alternatives.find((m) => m.id === compare.value);
            const models = target ? [local, target] : [local];
            const results = [],
              errors = [];
            // Run in order so two large models need not fit in memory together.
            // Never repeat a generation or substitute a paid model on failure.
            for (const [index, m] of models.entries()) {
              if (signal.aborted) return;
              report(
                "Writing with " +
                  m.model +
                  " · " +
                  (index + 1) +
                  " of " +
                  models.length +
                  "…",
              );
              const start = performance.now();
              try {
                const answer = await request("local", {
                  ...selection,
                  modelId: m.id,
                  proofread: proofread.checked,
                });
                if (answer.model !== m.model)
                  throw Error("The selected model changed.");
                const time = ((performance.now() - start) / 1000).toFixed(1);
                if (answer.proofreadFailed)
                  errors.push(
                    m.model +
                      " · Proofreading was unavailable. Showing the first draft.",
                  );
                results.push({
                  ...m,
                  copy: readCopy(answer.copy),
                  ...(answer.originalCopy && {
                    originalCopy: readCopy(answer.originalCopy),
                  }),
                  source:
                    "Ollama · " + m.model + " · " + time + " s including load",
                });
              } catch (error) {
                errors.push(m.model + " · " + error.message);
              }
            }
            if (signal.aborted) return;
            if (!results.length) throw Error(errors.join(" "));
            review(results, errors);
          }),
        "primary",
        "wand-sparkles",
      );
      compare.onchange = () => {
        runButton.textContent = compare.value
          ? "Compare locally"
          : "Generate locally";
      };
      section(
        "Draft script",
        note(
          local
            ? "Ollama · " + local.model + " · on this computer"
            : label(remote),
        ),
        editor,
        ...(alternatives.length ? [field("Compare with", compare)] : []),
        ...(local
          ? [
              el(
                "label",
                "toggle",
                proofread,
                "Proofread flagged text once locally",
              ),
            ]
          : []),
        runButton,
        note(
          "Review the four lines, both openings and camera directions before using them.",
        ),
      );
    } else {
      const answer = el("textarea");
      Object.assign(answer, {
        rows: 4,
        maxLength: 10000,
        placeholder: '{"lines":[…],"openingB":"…","shots":[…]}',
        value: session.answer ?? "",
      });
      answer.oninput = () => {
        session.answer = answer.value;
      };
      const template = el("textarea");
      template.readOnly = true;
      template.rows = 4;
      const paint = () => {
        update();
        try {
          template.value = prompt(input());
        } catch {
          template.value = "";
        }
      };
      brief.oninput = paint;
      paint();
      const generate = button(
        "Review response",
        () => {
          try {
            proposal(readCopy(answer.value), handoff[script.value]);
          } catch (e) {
            report(e.message, true);
          }
        },
        "primary",
      );
      section(
        "Write in " + handoff[script.value],
        editor,
        note(
          "Copy the brief, choose the model in your client and paste its JSON below. Sharing happens in your client.",
        ),
        el(
          "details",
          "director-request",
          el("summary", "", "Prompt preview"),
          field("Client prompt", template),
        ),
        copyText("Copy prompt", () => prompt(input()), report),
        field("Model response", answer),
        generate,
      );
    }
  }
  function modelMirror() {
    const menu = script.cloneNode(true);
    mirror = menu;
    menu.setAttribute("aria-label", "Choose a writing model");
    menu.value = script.value;
    menu.onchange = () => {
      script.value = menu.value;
      script.onchange();
    };
    return menu;
  }
  function find() {
    return run("Checking installed models…", async () => {
      let detail;
      try {
        const result = await request("localModels", {});
        installed = result.models;
      } catch (error) {
        detail = error.message;
        installed = [];
      }
      if (signal.aborted) return;
      script.value = "manual";
      menus();
      section(
        "Local models",
        note(
          detail ??
            (installed.length
              ? "Choose a model installed on this computer."
              : "Ollama is running. No supported text model is installed."),
        ),
        ...installed.map((m) =>
          button(
            m.model,
            () => {
              script.value = m.id;
              menus();
              writer();
            },
            "surface",
            "bot",
          ),
        ),
        ...(installed.length
          ? []
          : [
              note(
                "To install a text model yourself, run this in Terminal, then refresh. It downloads model files.",
              ),
              el("code", "director-command", "ollama pull qwen3:4b"),
            ]),
        button("Refresh models", find, "surface", "refresh-cw"),
        note(
          "You can also use the example script or paste a response from your own client.",
        ),
      );
    });
  }
  script.onchange = () => {
    menus();
    if (script.value === "manual") back();
    else writer();
  };
  footage.onchange = () => ready();
  const reviewVideo = (plan, copy) =>
    run("Preparing a quote…", () =>
      cost({
        ...get(),
        task: "video",
        brief: session.brief,
        modelId: footage.value,
        copy,
        variant: plan.variant,
        name: plan.script.name,
        sound: session.sound,
      }),
    );
  return {
    models,
    options,
    refresh,
    init: menus,
    apiVideo,
    reviewVideo,
    writer,
    script,
    footage,
  };
}
