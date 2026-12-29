---
name: vc-data
description: Direct a four-shot story about a single figure in Video Creation. Use for a data story, a metric-led explainer or a numerical comparison where units and evidence are essential.
---

# One Number

Extract the measured value, unit, denominator, population, dates, source and uncertainty. Check any arithmetic independently. Ask for missing evidence or turn the comparison into a question. Keep units attached and avoid animating invented intermediate numbers.

Write a question, define the unit, show the measured figure and translate it into a consequence the source supports. The moving ruler tracks elapsed time. Keep it separate from the quantity being explained. The example uses the length of the film multiplied by 30 fps.

## Build and review

Use the video-creation MCP server. Read `list_director_skills` and call `plan_director_cut` with `skill="data"`, the chosen channel, 8, 12 or 15 seconds and the script language (`en` or `es`). Supply `copy.lines` with four lines and `copy.openingB` with a different first line. Optional `copy.shots` holds four camera directions for replacement footage. The local cut uses the named library takes. When working without MCP, return that copy object as JSON for the Director.

Change the first question and hold every figure fixed. Check that the exact tokens, signs and decimal separators survive typography and export. Recompute any runtime example if the duration changes.

Review the timings, warnings and footage with the creator. When asked to produce the draft, pass only the chosen plan's `script` to `create_episode_from_script`. Inspect the new draft with `preview_episode_frame` at the start, midpoint and last frame. Source ranges are half-open at 30 fps. Keep existing projects and approvals intact. Rendering an existing cut requires no model call. External generation and publication need separate authorization.
