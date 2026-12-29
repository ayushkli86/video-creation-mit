import { el, button, modal, actions, report, networks } from "./ui.js";
import { agentPrompt, recordingBrief } from "./brief.js";

const draft = {
  topic: "",
  audience: "",
  proof: "",
  language: navigator.language.startsWith("es") ? "es" : "en",
};
function choose(options, value) {
  const node = el("select");
  for (const [id, label] of Object.entries(options))
    node.add(new Option(label, id));
  node.value = value;
  return node;
}
function language() {
  return choose({ en: "English", es: "Español" }, draft.language);
}
function copy(node, label) {
  return button(
    label,
    async (ev) => {
      const target = ev.currentTarget;
      try {
        await navigator.clipboard.writeText(node.textContent);
        target.textContent = "Copied";
      } catch {
        const range = document.createRange();
        range.selectNodeContents(node);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        report(Error("Text selected. Use your keyboard to copy it."));
      }
    },
    "primary",
    "copy",
  );
}

export function planRecording() {
  const lang = language();
  const inputs = [
    ["topic", "What will you show?", "Restore a previous cut"],
    ["audience", "Who is watching?", "Creators editing their first tutorial"],
    [
      "proof",
      "What can they see on screen?",
      "A deleted scene returns with its audio",
    ],
  ].map(([key, label, placeholder]) => {
    const field = el("input");
    field.maxLength = 220;
    field.placeholder = placeholder;
    field.value = draft[key];
    field.required = true;
    field.oninput = () => (draft[key] = field.value);
    return el("label", "stack", label, field);
  });
  const create = () => {
    if (!inputs.every((label) => label.lastElementChild.reportValidity()))
      return;
    draft.language = lang.value;
    try {
      const outline = el("pre", "", recordingBrief(draft));
      modal(
        "Your recording plan",
        outline,
        el(
          "p",
          "hint",
          "Copy the outline before leaving this tab. The fields stay in memory until you reload.",
        ),
        actions(
          button("Edit plan", planRecording),
          copy(outline, "Copy outline"),
        ),
      );
    } catch (error) {
      report(error);
    }
  };
  modal(
    "Plan a recording",
    el(
      "p",
      "hint",
      "Turn your idea into a hook, a demonstration and a shot list. This outline uses a local template.",
    ),
    ...inputs,
    el("label", "stack", "Outline language", lang),
    actions(button("Create outline", create, "primary", "notebook-pen")),
  );
}

export function agentInfo(episode, channel) {
  const lang = language(),
    task = choose(
      {
        title: "Propose a title for " + networks[channel],
        openings: "Find three opening moments",
        social: "Draft posts for each destination",
      },
      "title",
    );
  const prompt = el("pre");
  const copyText = copy(prompt, "Copy prompt");
  const refresh = () => {
    draft.language = lang.value;
    prompt.textContent = episode
      ? agentPrompt(episode, channel, task.value, lang.value)
      : "Call list_episodes and ask me which recording to review.";
    prompt.scrollTop = 0;
    copyText.textContent = "Copy prompt";
  };
  refresh();
  task.onchange = lang.onchange = refresh;
  modal(
    "Work with an MCP agent",
    el(
      "p",
      "",
      "Start a session with the video-creation MCP server in this project. Copy the prompt into your agent to work on the same local episode.",
    ),
    ...(episode
      ? [
          el("label", "stack", "Task", task),
          el("label", "stack", "Prompt language", lang),
        ]
      : []),
    prompt,
    el(
      "p",
      "hint",
      "Your agent may send text or preview frames to its provider. You decide which proposals to accept in Review.",
    ),
    actions(copyText),
  );
}
