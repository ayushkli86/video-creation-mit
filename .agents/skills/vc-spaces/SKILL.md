---
name: vc-spaces
description: Direct a four-shot architectural walkthrough in Video Creation. Use for architecture, property, interior or hospitality films where viewers need to understand how spaces connect.
---

# Space and Light

Draw a route before choosing details. Establish one landmark, move to a material already visible, cross a threshold, then reveal the destination. Repeat a shadow, a reflection or a vanishing line to keep the route intelligible.

Hold the horizon and the direction of daylight. Avoid jumping across an axis or implying adjacent rooms without evidence. Casa Sal is an imagined study. Keep a real listing grounded in its own authorised views.

## Build and review

Use the video-creation MCP server. Read `list_director_skills` and call `plan_director_cut` with `skill="spaces"`, the chosen channel, 8, 12 or 15 seconds and the script language (`en` or `es`). Supply `copy.lines` with four lines and `copy.openingB` with a different first line. Optional `copy.shots` holds four camera directions for replacement footage. The local cut uses the named library takes. When working without MCP, return that copy object as JSON for the Director.

Try a question about the destination and an invitation to follow the light. Check both crops for chopped doorways, drifting verticals and the landmark disappearing during the payoff.

Review the timings, warnings and footage with the creator. When asked to produce the draft, pass only the chosen plan's `script` to `create_episode_from_script`. Inspect the new draft with `preview_episode_frame` at the start, midpoint and last frame. Source ranges are half-open at 30 fps. Keep existing projects and approvals intact. Rendering an existing cut requires no model call. External generation and publication need separate authorization.
