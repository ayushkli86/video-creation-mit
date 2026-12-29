---
name: vc-product
description: Direct a four-shot product reveal in Video Creation. Use for a tactile hardware spot, a product reveal or a short announcement where a mechanism or material is the evidence.
---

# Product Reveal

Ask what a viewer should understand about the object after a single viewing. Choose a control or surface they can actually see. Start at its edge, show an intervention, cut to the visible response, then reveal the full object. Preserve the same manufacturing details, labels and light direction.

In a hardware spot, line up the dial movement and first sound. Check that the display responds after the action. Replace unrelated product art with cleared footage. The MODO 16 sampler is a fictional example, never proof of a different device.

## Build and review

Use the video-creation MCP server. Read `list_director_skills` and call `plan_director_cut` with `skill="product"`, the chosen channel, 8, 12 or 15 seconds and the script language (`en` or `es`). Supply `copy.lines` with four lines and `copy.openingB` with a different first line. Optional `copy.shots` holds four camera directions for replacement footage. The local cut uses the named library takes. When working without MCP, return that copy object as JSON for the Director.

Compare an opening framed as a question with one naming the action. Check the last frame for a recognisable silhouette and readable name.

Review the timings, warnings and footage with the creator. When asked to produce the draft, pass only the chosen plan's `script` to `create_episode_from_script`. Inspect the new draft with `preview_episode_frame` at the start, midpoint and last frame. Source ranges are half-open at 30 fps. Keep existing projects and approvals intact. Rendering an existing cut requires no model call. External generation and publication need separate authorization.
