---
name: vc-match
description: Direct a four-shot match cut in Video Creation. Use for graphic match cuts, transitions between circular objects or a visual rhyme across different materials.
---

# Match Cut

Choose one repeated contour. Mark its centre and apparent diameter at the end of one shot and the start of the next. Match the silhouette, direction and movement before grading. Preserve a clear exit to the last image.

The registered library takes are the MODO dial, Cítrica slice, Pulso record and eclipse corona. Use their returned match framing unchanged for the calibrated crop. For new source material measure its own anchors. Keep the words outside the main contour.

## Build and review

Use the video-creation MCP server. Read `list_director_skills` and call `plan_director_cut` with `skill="match"`, the chosen channel, 8, 12 or 15 seconds and the script language (`en` or `es`). Supply `copy.lines` with four lines and `copy.openingB` with a different first line. Optional `copy.shots` holds four camera directions for replacement footage. The local cut uses the named library takes. When working without MCP, return that copy object as JSON for the Director.

Inspect the frames just before and after every cut, plus the first, midpoint and last frame in both portrait and landscape. Check for an off-centre jump, an exposed frame border or a hidden corona.

Review the timings, warnings and footage with the creator. When asked to produce the draft, pass only the chosen plan's `script` to `create_episode_from_script`. Inspect the new draft with `preview_episode_frame` at the start, midpoint and last frame. Source ranges are half-open at 30 fps. Keep existing projects and approvals intact. Rendering an existing cut requires no model call. External generation and publication need separate authorization.
