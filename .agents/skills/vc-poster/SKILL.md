---
name: vc-poster
description: Direct a four-shot beat poster in Video Creation. Use for a music teaser, event poster, DJ announcement or concert short with typography on musical accents.
---

# Beat Poster

Write the verified event name, what is happening, venue and local date or time. Place each in its own visual phrase. Check spelling, ticket terms and time zone with the brief. Leave missing details out of the public copy.

Build on the pulse. Cut on an accent, hold across the next accent and reserve the last downbeat for the most useful detail. Use a continuous score when retiming. Keep a single record, needle or graphic motif in motion.

## Build and review

Use the video-creation MCP server. Read `list_director_skills` and call `plan_director_cut` with `skill="poster"`, the chosen channel, 8, 12 or 15 seconds and the script language (`en` or `es`). Supply `copy.lines` with four lines and `copy.openingB` with a different first line. Optional `copy.shots` holds four camera directions for replacement footage. The local cut uses the named library takes. When working without MCP, return that copy object as JSON for the Director.

Check the venue and time on a phone while muted. Choose the arrangement matching the cut length. Check every downbeat after changing a shot’s duration. Keep the final detail readable through the last frame.

Review the timings, warnings and footage with the creator. When asked to produce the draft, pass only the chosen plan's `script` to `create_episode_from_script`. Inspect the new draft with `preview_episode_frame` at the start, midpoint and last frame. Source ranges are half-open at 30 fps. Keep existing projects and approvals intact. Rendering an existing cut requires no model call. External generation and publication need separate authorization.
