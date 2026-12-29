---
name: vc-review
description: Review an edited or generated video in Video Creation. Use when comparing two openings, testing a vertical or landscape crop, verifying subtitle timing after trims, checking continuity or examining an exported MP4 and its sound.
---

# Review a cut

Begin with the destination, the editorial promise and the exact revision. Preserve every approved interval and unrelated layer. Viewing a draft does not grant permission to edit, spend money or publish.

## Find the right clock

For an episode use `list_episodes` and `get_episode`. Read all pages of cues at that revision. Request `get_episode_plan` with `id`, `revision` and `channel` to see the reading pace after cuts. Its issue times are output frames. Use `sourceStart` for `preview_episode_frame`. For a layer composition use `get_timeline` and `preview_frame` with an explicit scene. Stop and read again if the revision changes.

## Compare the same action

1. Call `compare_episode` with `from`, `revision`, `id` and `channel`. For a proposal use its ID and base revision. Check the duration, retained spans and any change to the audio clock before looking at pixels.
2. For each changed half-open range, inspect the first, middle and last retained source frames of each version and the first retained frame after the change. A one-frame range needs one sample. Also inspect both sides of each visible hard cut. Record any jump in scale, position, eyeline or light direction.
3. For an opening test, expect the remaining images, cue timing and audio to stay identical. Flag unexpected differences with the frame number. Check the full film silently. Confirm that the last image answers both openings. Recheck units, names, product markings, subtitles and the crop at phone size.
4. Watch the intended destination and the other aspect ratio where available. Check action, text and UI clearance against the editor’s guides. Treat the guides as estimates. Listen for contact sounds, intelligible speech, missing channels and a clean ending.

## Inspect delivery

When the creator requests an export, use `export_episode` for the current revision. Inspect its `quality.pace` and `quality.media` or read them from the manifest. Look up media flags on the MP4 clock at 30 fps. A black or still interval can be intentional. Check the file at the flagged instant. A null scan means the measurement is unavailable. Never report a pass without a measurement.

For the supplied films, compare the export with the studio using the local proof command in `docs/director.md`. These proofs use fresh examples in a temporary workspace. For other footage compare the actual approved draft and the new export. Allow for compression and font rasterization. Check color, timing, crop and caption position independently.

Return a short list ordered by impact. Give the destination, revision, time or interval, observed problem, its effect on the viewer and the smallest correction. Separate measured findings from editorial preferences. Mention untested aspects explicitly. Leave approval, restoration and publication to the creator.
