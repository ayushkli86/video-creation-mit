---
name: vc-food
description: Direct a four-shot food or drink spot in Video Creation. Use for a food or drink film, beverage launch, restaurant short or ingredient-led product close-up.
---

# Food and Drink

Start on a specific physical sound with a visible cause, such as a can tab lifting. Reveal the ingredient, move closer to texture, then hold the finished product. Keep condensation, light direction, label and serving size consistent.

Write concrete sensory words. Use the actual ingredient list and preserve qualifiers. Avoid attributing taste, nutritional effects or provenance to stock imagery. The Cítrica can is a fictional prop.

## Build and review

Use the video-creation MCP server. Read `list_director_skills` and call `plan_director_cut` with `skill="food"`, the chosen channel, 8, 12 or 15 seconds and the script language (`en` or `es`). Supply `copy.lines` with four lines and `copy.openingB` with a different first line. Optional `copy.shots` holds four camera directions for replacement footage. The local cut uses the named library takes. When working without MCP, return that copy object as JSON for the Director.

Compare a sensory question with an immediate invitation. Scrub on both sides of the action and check that the story works silently. If a cue drifts, retime the image or use the original take with sound.

Review the timings, warnings and footage with the creator. When asked to produce the draft, pass only the chosen plan's `script` to `create_episode_from_script`. Inspect the new draft with `preview_episode_frame` at the start, midpoint and last frame. Source ranges are half-open at 30 fps. Keep existing projects and approvals intact. Rendering an existing cut requires no model call. External generation and publication need separate authorization.
