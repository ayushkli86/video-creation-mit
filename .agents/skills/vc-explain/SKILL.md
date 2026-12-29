---
name: vc-explain
description: Direct a four-shot visual explainer in Video Creation. Use for a science explainer, visual lesson or an educational short built around a question and a causal explanation.
---

# Visual Explainer

Write the question and its supported answer first. Insert the mechanism and one observable consequence between them. The final image should give the viewer another look at the initial phenomenon.

Keep an observer shot distinct from a schematic. Label compressed time, simplified scale and assumptions when relevant. Cross-check causes and units against the supplied source. Remove an unsupported inference even if it makes the story more dramatic.

## Build and review

Use the video-creation MCP server. Read `list_director_skills` and call `plan_director_cut` with `skill="explain"`, the chosen channel, 8, 12 or 15 seconds and the script language (`en` or `es`). Supply `copy.lines` with four lines and `copy.openingB` with a different first line. Optional `copy.shots` holds four camera directions for replacement footage. The local cut uses the named library takes. When working without MCP, return that copy object as JSON for the Director.

Compare a direct question with an observation. Verify that the conclusion resolves both openings and that reading the captions alone preserves the chain of reasoning.

Review the timings, warnings and footage with the creator. When asked to produce the draft, pass only the chosen plan's `script` to `create_episode_from_script`. Inspect the new draft with `preview_episode_frame` at the start, midpoint and last frame. Source ranges are half-open at 30 fps. Keep existing projects and approvals intact. Rendering an existing cut requires no model call. External generation and publication need separate authorization.
