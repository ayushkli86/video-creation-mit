---
name: vc-type
description: Direct a four-shot kinetic typography sequence in Video Creation. Use for kinetic typography, a word-led brand ident, a short manifesto or a music-driven text animation.
---

# Kinetic Type

Read the copy aloud and mark the stressed words. Give each phrase its own beat. Let one phrase push against the rhythm. Land the full line before moving on. Preserve punctuation and intentional casing.

Use a quiet area of the frame and a single family of related movements. Try a short impulse, counterpoint, turn and hold. Change the footage or adjust the line break when background detail erodes contrast.

## Build and review

Use the video-creation MCP server. Read `list_director_skills` and call `plan_director_cut` with `skill="type"`, the chosen channel, 8, 12 or 15 seconds and the script language (`en` or `es`). Supply `copy.lines` with four lines and `copy.openingB` with a different first line. Optional `copy.shots` holds four camera directions for replacement footage. The local cut uses the named library takes. When working without MCP, return that copy object as JSON for the Director.

Compare two first lines at the same clock. Watch the piece muted and inspect the first readable and final frames of every phrase. Check accents, long words and safe areas in both crops.

Review the timings, warnings and footage with the creator. When asked to produce the draft, pass only the chosen plan's `script` to `create_episode_from_script`. Inspect the new draft with `preview_episode_frame` at the start, midpoint and last frame. Source ranges are half-open at 30 fps. Keep existing projects and approvals intact. Rendering an existing cut requires no model call. External generation and publication need separate authorization.
