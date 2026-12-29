---
name: vc-demo
description: Direct a four-shot software demo in Video Creation. Use for a SaaS release, software tutorial, screen recording or product walkthrough with an observable before and after.
---

# Software Demo

Describe one task from the viewer’s perspective. Show its starting state, the relevant control, one action and the changed result. Use product footage for evidence. Keep the pointer, selected control and resulting state visible in the vertical crop.

Check the release and the exact label in the current UI. Use a disposable session without credentials or customer information. The bundled Video Creation capture illustrates this editor only. Request a real capture for another product.

## Build and review

Use the video-creation MCP server. Read `list_director_skills` and call `plan_director_cut` with `skill="demo"`, the chosen channel, 8, 12 or 15 seconds and the script language (`en` or `es`). Supply `copy.lines` with four lines and `copy.openingB` with a different first line. Optional `copy.shots` holds four camera directions for replacement footage. The local cut uses the named library takes. When working without MCP, return that copy object as JSON for the Director.

Test an outcome-first opening against a task-first opening. Read the text at phone size and stop on the frame after the click. A synthetic interface may be a concept, never evidence of a shipped feature.

Review the timings, warnings and footage with the creator. When asked to produce the draft, pass only the chosen plan's `script` to `create_episode_from_script`. Inspect the new draft with `preview_episode_frame` at the start, midpoint and last frame. Source ranges are half-open at 30 fps. Keep existing projects and approvals intact. Rendering an existing cut requires no model call. External generation and publication need separate authorization.
