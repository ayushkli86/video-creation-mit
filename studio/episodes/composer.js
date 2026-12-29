import {
  $,
  el,
  button,
  modal,
  close,
  report,
  actions,
  networks,
  api,
  notify,
} from "./ui.js";
import { direction } from "./direction.js";
import { agentPrompt } from "./brief.js";

export function composer({
  session,
  player,
  getChannel,
  proposals,
  tab,
  catalog,
  workspace,
}) {
  const field = $("instruction"),
    form = $("composer"),
    submit = $("direct");
  function update() {
    const text = field.value.trim();
    let local = true;
    try {
      if (text && session.episode)
        local = Boolean(direction(session.episode, getChannel(), text));
    } catch {
      // Incomplete local commands are validated on submit, never sent out.
    }
    submit.textContent = local ? "Preview" : "MCP brief";
    submit.title = local
      ? "Prepare a local proposal for review"
      : "Open an editable brief for your agent";
    submit.setAttribute("aria-label", submit.title);
    submit.disabled =
      !text ||
      field.disabled ||
      !session.episode ||
      form.hasAttribute("aria-busy");
  }
  field.addEventListener("input", update);
  update();
  $("agent-examples").onclick = () => {
    player.pause();
    const examples = [
      "Move the title up 5%",
      "Baja el título un 8%",
      "Animate the title",
      "Title: A new perspective",
      "Center the title",
      "Hide the title",
      "Try opening B",
      "Prueba el inicio C",
      "Fit inside",
    ];
    const list = el(
      "div",
      "stack",
      ...examples.map((text) =>
        button(
          text,
          () => {
            field.value = text;
            update();
            close();
            field.focus();
          },
          "surface",
        ),
      ),
    );
    modal(
      "Local commands",
      el(
        "p",
        "",
        "Choose an example or type a direction. A local command prepares a variant for review. Other directions open an editable MCP brief.",
      ),
      list,
      actions(
        button(
          "Agent settings",
          () => {
            close();
            workspace.open("ai");
          },
          "quiet",
          "settings-2",
        ),
        button("Close", close, "surface"),
      ),
    );
  };
  field.onkeydown = (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      form.requestSubmit();
    }
  };
  form.onsubmit = async (event) => {
    event.preventDefault();
    const instruction = field.value.trim();
    if (
      !instruction ||
      !session.episode ||
      field.disabled ||
      form.hasAttribute("aria-busy")
    )
      return;
    player.pause();
    form.setAttribute("aria-busy", "true");
    update();
    try {
      await session.ready();
      if ($("dialog").open) return;
      const ep = session.episode,
        channel = getChannel();
      const request = direction(ep, channel, instruction);
      if (request) {
        const proposal = await api("/" + ep.id + "/proposals", request);
        if (field.value.trim() === instruction) field.value = "";
        catalog.rail(false);
        if (session.episode.id === ep.id && !$("dialog").open) {
          tab("review");
          await proposals.inspect(proposal);
          await proposals.refresh();
        } else notify("Your proposal is available in Review.");
        return;
      }
      const brief = el("textarea");
      brief.rows = 10;
      brief.setAttribute("aria-label", "MCP brief");
      const lang = navigator.language.startsWith("es") ? "es" : "en";
      const draft = () => {
        if (/^(?:title|t[ií]tulo|r[oó]tulo)\s*:/i.test(instruction))
          throw Error("Use a nonempty title of up to 120 characters.");
        return [
          "Use video-creation MCP. First call get_episode for " +
            ep.id +
            " and confirm revision " +
            ep.revision +
            ".",
          "Current destination " +
            channel +
            " · source frame " +
            player.frame +
            " at 30 fps.",
          "Creator direction",
          instruction,
          "Propose only this change. Preserve approved versions, locks and unrelated layers. For title or path edits use propose_episode_title. For other destination edits use propose_episode_variant, with allowDurationChange set to false unless I requested a timing change. Check compare_episode. Inspect the first, middle and last affected frames. Never approve or publish.",
        ].join("\n\n");
      };
      brief.value = draft();
      const copy = button(
        "Copy brief",
        async () => {
          try {
            await navigator.clipboard.writeText(brief.value);
            copy.textContent = "Copied";
          } catch {
            brief.focus();
            brief.select();
            report(Error("Use your keyboard to copy the selected brief."));
          }
        },
        "primary",
        "copy",
      );
      modal(
        "Prepare an MCP brief",
        el("p", "", networks[channel] + " · r" + ep.revision),
        el(
          "p",
          "hint",
          "This instruction needs an agent. Review the brief, then paste it into Claude Code or Codex with video-creation connected. The agent may share context with its provider.",
        ),
        brief,
        actions(
          button(
            "Title template",
            () => {
              brief.value = agentPrompt(ep, channel, "title", lang);
            },
            "quiet",
          ),
          copy,
        ),
      );
    } catch (error) {
      report(error);
    } finally {
      form.removeAttribute("aria-busy");
      update();
    }
  };
  return { update };
}
