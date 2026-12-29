# Studio MCP

Start the server over stdio with Node. Use an absolute script path if the client starts in a different directory. Set PATH to include FFmpeg. Use one registration per client. T3 Code can register it in [Settings → Tools](https://t3.codes/docs/tools). For a machine-wide registration, review changes to this checkout before starting an agent. The registered script runs with your user permissions.

```json
{
  "mcpServers": {
    "video-creation": {
      "command": "node",
      "args": ["/absolute/path/to/video-creation/src/mcp.js"]
    }
  }
}
```

## Episode tools

The browser and this stdio process must point to the same data directory. Both default to `.local` in this checkout. If you run multiple copies, set the same absolute `VC_DATA` in the client and the server. Use trusted MCP clients. The stdio process has local file access and runs independently of the web server's role login. It never needs a social token.

### Choose a clock

- **Source frames** are zero-based, at 30 fps. Use them for preview, cuts, cues, skips, changed spans and frame locks. All intervals are half-open. `[10, 20)` contains ten frames.
- **Output frames** count only retained footage from the destination's first frame. Use them for `titleFrames`, `keys[].frame` and the exclusive `limit` on title proposals. If the cut begins at source 10 and skips `[20, 25)`, output frame 10 is source frame 25.
- Destinations are `instagram`, `tiktok`, `youtube` and `x`. An output with its own `range` uses those bounds and shares skipped intervals. A null range follows the common opening and end.

### Plan a Director cut

Use a fresh stdio connection after updating the server. These planning calls leave projects untouched. Ordinary planning works without Ollama or provider credentials.

| Tool | Inputs and behavior |
| --- | --- |
| `list_director_skills` | Send `{}` or `{"language":"es"}`. Returns the nine directions, shot roles, creative rules, example lines, alternate openings and available lengths. |
| `list_local_script_models` | Desktop only. Send `{}` to list installed Ollama candidates. Use the complete `id` returned for the chosen model. |
| `draft_local_script` | Desktop only. Send `modelId`, `brief`, `skill`, `language`, `channel` and `seconds`. Runs the selected local writer. Set `proofread` to `true` to allow one additional local correction for flagged text. Returns `model`, an editable `copy`, review `warnings` and `originalCopy` if a correction was selected. |
| `plan_director_cut` | Supply `skill`. Optional settings include `channel`, `language`, `seconds`, `variant`, `name`, `brief` and `copy`. Returns shot boundaries, camera directions, warnings, the opening interval in `changed`, a timed `footagePrompt` and a compatible `script`. |

When comparing local writers, keep all inputs except `modelId` identical. Call the writers in sequence and review their words and camera notes. Reuse each `copy` in `plan_director_cut` without `modelId`. The two Ollama tools use the fixed local listener. They cannot install models or invoke a paid provider. They are absent from MCP processes started with `VC_SELF_HOST=1`.

For a first comparison without a model, call `plan_director_cut` with this input.

```json
{
  "skill": "match",
  "language": "es",
  "channel": "instagram",
  "seconds": 8,
  "variant": "A",
  "copy": {
    "lines": ["Sigue el círculo.", "Una rodaja.", "Un vinilo.", "Un eclipse."],
    "openingB": "¿Qué los une?"
  }
}
```

Omit `copy` to try the local example. Custom copy needs four lines and one alternative opening. Optional `copy.shots` holds four directions for generating replacement footage. The planner uses `brief` to flag figures the creator did not supply. It never contacts a model. Use 8, 12 or 15 seconds and `en` or `es`.

To create the requested draft, pass only the returned `script` to `create_episode_from_script`. Two distinct opening lines produce a previous revision with the alternative and a current revision with the selected line. Compare them with `compare_episode` using the returned ID, current revision, `from` set to the previous revision and the intended channel. For this example the affected interval is `[0,45)`. Inspect frames 0, 22, 44 and 45 on both revisions using `preview_episode_frame`. Check the midpoint and last frame of the whole cut as well. If the lines match, skip the opening comparison. See [Video Director](director.md) for the corresponding studio and client skills.

### Direct a [film](films.md)

| Tool | How to use it |
| --- | --- |
| `list_film_templates` | Send `{}`. Returns six films with IDs, category, score, shot labels, timed cues and the alternate script. Reading the catalog creates nothing. |
| `plan_film_cut` | Send `lines` and an optional `film`. The planner matches Spanish or English keywords to available shots. If the subject is ambiguous, choose a film explicitly. The response includes `frames`, one-based `warningLines` for slow shots and a `script`. No project is written. |
| `create_episode_from_film` | Supply `film` and optional `name`, `variant` (`A` or `B`), `lines` (all four) or `presentation`. Changes only the new draft. The camera, printed artwork and score are part of the movie. |

For a drink spot, try `plan_film_cut` with the following input.

```json
{
  "film": "citrica",
  "lines": ["¿Sed?", "Naranja roja.", "Con burbujas.", "Pruébala."]
}
```

Read the returned `script.scenes`. Take indices are zero-based. To slow down the third shot, change `script.scenes[2].duration` to 75. Pass only `script` as the argument to `create_episode_from_script`. Read the resulting revision and preview source frames 0, 98, 172, 173 and the last frame for this example. Check the center frame too. A continuous score keeps its original tempo. Without a score, the selected take's own audio follows its speed, including pitch.

To adjust framing on one destination only, read its current `shotCrops`. An `edit` with `changes.shotCrops` replaces the whole list. Preserve unrelated spans. Each entry has integer `start` and `end` in **source** frames plus `focusX` and `focusY` from zero to one. Use up to 100 sorted, disjoint intervals within the source. Gaps follow the destination's base focus. Send `[]` to clear the overrides.

### Repeat a write safely

`create_episode_from_film`, `create_episode_from_script`, `propose_episode_title` and `propose_episode_variant` accept an optional `requestId`. Use a new UUID for each intended write. It takes 8–128 letters, digits, `.`, `_`, `:` or `-`. If the response is lost, call the same tool again with the same ID and arguments. Calls without an ID behave as before and create a new object every time.

| Repeated call | Result |
| --- | --- |
| The write finished | The original answer. No second draft or proposal. A created episode is returned at its creation revision, so read `get_episode` before editing. A proposal is returned as first created, even after a person has decided it. |
| Different arguments | An error. Use a new ID for a different request. Each tool keeps its own IDs. |
| The write failed with an error | The ID is free again. |
| Still running, or the server stopped before recording the result | An error saying that the outcome is unknown. Retry later with the same ID. If the error persists, check `list_episodes`, or `get_episode` with `includeProposals`, before using a new ID. |
| The episode has since been deleted | An error. Nothing is returned or recreated. |

The server keeps these records in `requests/` inside the data directory, across restarts and between processes that share it. They hold hashes and object IDs, without your copy or arguments. Keep the folder private and include it when moving the data directory.

### Read and propose

| Tool | Inputs and behavior |
| --- | --- |
| `list_episodes` | Start with `{}`. For more than 50 results pass the returned `nextOffset` as `offset`. Import personal footage in the browser. |
| `get_episode` | Supply `id`. Omit `revision` to read the latest snapshot. Use `includeProposals: true` for up to 40 pending `proposals` and up to 40 recent `decisions` by people, newest first. Each decision has its `status`, `reason`, changed `fields` and `changes`. Large changes are returned as `null`. Read the decisions before proposing something again. Page cues with `nextCueOffset` as `cueOffset` and the same revision. |
| `preview_episode_frame` | Supply `id`, `channel` and an absolute source `frame`. Include `revision` for repeatable comparisons. A `proposalId` requires the matching channel and base revision. Returns a PNG, downscaled when large. |
| `propose_episode_title` | Send `id`, `revision`, `channel`, `changes`, `reason` and `limit`. The greater of the old and new visible title durations must fit the limit. |
| `propose_episode_variant` | Send `id`, `revision`, `channel`, `changes`, `reason` and `allowDurationChange`. Use false unless the creator expressly permits retiming. Handles style, framing, post text and independent bounds. |
| `compare_episode` | Send `id`, `channel`, `revision` and exactly one of `from` or `proposalId`. Read changed spans, retained durations, removed or moved footage and sound changes. The comparison describes the edit model. Use decoded files to check encoding differences. |

For a draft with a 90-frame title and at least 90 retained frames, replace the example ID and revision with the values you read. This call to `propose_episode_title` replaces the full path in a pending variant. The saved cut stays unchanged.

```json
{
  "id": "00000000-0000-4000-8000-000000000001",
  "revision": 1,
  "channel": "instagram",
  "reason": "Ease the title into place during the opening.",
  "limit": 90,
  "changes": {
    "titleFrames": 90,
    "keys": [
      {"frame":0,"x":0.5,"y":0.28,"opacity":0.25,"scale":0.92,"curve":[0.18,0.84,0.26,1],"path":[0.43,0.23,0.56,0.17]},
      {"frame":45,"x":0.5,"y":0.18,"opacity":1,"scale":1,"curve":[0,0,1,1]}
    ]
  }
}
```

Keys are ordered by unique frame, with at most 120 keys. Positions and opacity run from 0 to 1. Scale runs from 0.25 to 2. Each outgoing `curve` specifies the time and progress coordinates of two cubic Bézier handles in the unit square. Keep the first time coordinate at or before the second. Optional `path` specifies two absolute, normalized image points for the outgoing spatial segment. Coordinates start at the upper left.

Compare with the returned `proposalId`. Inspect the first, midpoint and last affected source frames with and without that ID. Also inspect the next retained frame if one exists. For an untrimmed 90-frame opening these checkpoints are 0, 45, 89 and 90. Leave the proposal in **Review** for a person. If the revision changed, read it again before proposing a new edit. The browser can refresh a stale proposal for another review.

### Edit or deliver on request

| Tool | Inputs and behavior |
| --- | --- |
| `edit_episode` | Use the latest `id` and `revision` with one to 300 ordered `operations`. The server validates the batch before saving. Only draft edits, cuts, captions and renaming are available. |
| `create_episode_from_script` | Send `name` and one to 20 `scenes`. Each needs `text`, `duration` in frames and `visual` from `signal`, `daybreak`, `frequency`, `loop`, `horizon` or a film ID. Optional `offset` is 0–239, `framing` is `fill`, `fit` or the registered `match` framing returned by the Director, and `sound` is boolean. A film `take` (0–3) fits that shot to the duration. Omit `offset` or use the exact start of the take. Use at least 15 frames per scene and at most 18,000 total. Optional `presentation` includes `cards`, film treatments, `iris`, `kinetic` and `measure`. Set `alternateOpening` to keep a second first line in history. A `soundtrack` film ID or Director track ID replaces clip audio with a continuous score. Its `scoreDb` gain ranges from −36 to 0. Creates a separate draft with editable lines. |
| `get_episode_plan` | Send the current `id` and `revision` to read opening candidates, timecoded speech findings, occupied slots and `calendarVersion`. Optional `channel` includes a reading `pace` report after trims. Use each finding’s `sourceStart` to preview it. |
| `plan_episode_drafts` | Supply `id`, `revision`, `calendarVersion` and `entries`. Each entry has a unique `channel`, `local` in `YYYY-MM-DDTHH:mm` and an IANA `timeZone`. Use `offsetMinutes` for an ambiguous time. Up to four entries are added together as private drafts. |
| `export_episode` | Supply `id`, current `revision` and `channel`. Returns the review status, delivery paths, `manifestSha256` and `quality` from the MP4 manifest. Keep the fingerprint separately and run `npm run verify:delivery -- <extracted-channel-directory> <manifestSha256>` to check the four files against that delivery. `quality.pace` covers reading time. `quality.media` reports frame count, audio and possible dark or static intervals on the output clock. A null result means the scan was unavailable. Rendering preserves approvals and leaves publication to a person. |

An edit operation can look like `{"type":"edit","channel":"x","changes":{"fit":"cover","focusX":0.6}}`. A cut can change `opening`, `starts`, `end` or `skips`. A rename takes `name`. A captions operation replaces **every** cue. Read all pages at the same revision first. Include unchanged keys and cues in replacement arrays. Protected intervals and approvals are enforced. Only people in the browser can manage locks or approvals, accept proposals and restore episode revisions.

## Layer composition tools

All six tools accept an optional `scene`. The selection is explicit on each call and independent of the browser. The browser opens **Fitness App** at `/`. MCP keeps the original **Orbital study** as the default for existing clients.

| Browser | MCP arguments for `get_timeline` | Initial length |
| --- | --- | --- |
| [Fitness App](http://127.0.0.1:4617/motion?scene=fitness) | `{"scene":"fitness"}` | 435 frames |
| [Orbital study](http://127.0.0.1:4617/motion) | `{}` or `{"scene":"main"}` | 180 frames |

Read `get_timeline` first. For Fitness App, check for `"scene":"fitness"` in the result. If it is missing, reconnect the stdio process before editing. An older process can ignore the scene argument. Keep the same scene on reads, previews, writes, imports, restores and exports.

| Tool | Call |
| --- | --- |
| get_timeline | Read the current revision, layer IDs and keyframes. An optional `revision` reads an earlier snapshot for review. |
| edit_timeline | Send the current revision and ordered operations. A failed batch leaves the timeline unchanged. |
| preview_frame | Send a zero-based frame number in `frame` and an optional `revision`. Returns a 1280 × 720 PNG. |
| import_video | Send revision and file. Create inbox/ and add an ordinary MP4 or MOV using a simple filename. The import is silent and limited to the composition duration. |
| restore_revision | Send revision and from. Restore a previous snapshot as a new revision. |
| export_mp4 | Render the chosen scene as a silent H.264 MP4. Returns a path on the host. |

### Change one property interval

On a fresh Fitness App timeline, select the first phone's Y tilt. Preview frames 55, 85 and 114 with `preview_frame` using arguments such as `{"scene":"fitness","frame":85}`. Check the neighboring frames 54 and 115 as well. If the two keys still exist, pass the current revision to `edit_timeline`.

```json
{
  "scene": "fitness",
  "revision": 0,
  "operations": [
    {
      "action": "curve",
      "id": "device-1",
      "property": "tiltY",
      "frame": 55,
      "end": 114,
      "handles": [0.42, 0, 0.58, 1]
    }
  ]
}
```

Both `frame` and `end` identify keys. They must be adjacent for that property. Each coordinate in `[x1,y1,x2,y2]` is between 0 and 1. The curve changes timing between the two keys and leaves the endpoint values intact. Pass `null` for `handles` to restore the layer easing. Preview the same frames again. On a conflict, read the current scene and inspect the new revision before retrying.

The browser shows the same segment under **Animate → Tilt Y → Edit easing**. Its **Original** and **Edited** controls compare an unsaved draft with the saved motion at a common frame. An MCP `edit_timeline` call writes a revision immediately.

Press **R** in the [layer editor](tour.md#review-a-saved-change) to compare saved revisions by interval. An agent can compare frame 85 of the saved baseline with the latest version using `preview_frame` first with `{"scene":"fitness","frame":85,"revision":0}` and then with `{"scene":"fitness","frame":85}`. Neither preview changes the timeline. Read `get_timeline` without `revision` to obtain the current revision before editing. Use `restore_revision` with that scene, its current revision and the earlier revision in `from` to restore the **entire** snapshot. Review intervening edits first.

### Layer edit example

Read `get_timeline` first. Use a disposable workspace to try this `edit_timeline` example on the bundled scene. Replace the revision with the one you read. Use `preview_frame` on the beginning, midpoint and last frame of the affected interval before and after the edit. If another editor saved a revision, read it again and reconsider the change.

```json
{
  "revision": 0,
  "operations": [
    {"action":"update","id":"title","props":{"text":"Flux"}},
    {"action":"update","id":"form","props":{"twist":5,"color":"#22f1cb"}},
    {"action":"key","id":"form","frame":72,"props":{"scale":0.87,"rotation":100}},
    {"action":"key","id":"form","frame":106,"props":{"scale":1.04,"rotation":180}}
  ]
}
```

Use `add` for `text`, `disc`, `wave`, `grid`, `rectangle`, `shade` and `device`. Supply a new id, kind and props. Update changes base properties. For animated properties use key. Keys are absolute, ordered and held outside their range. Unkey removes all properties at the specified frame. Move uses a zero-based layer index with the front layer first. Remove needs the layer ID. Composition changes the name, frames and background. Trim any affected layers and keys in the same batch before shortening. Layer visibility uses `[start, end)`. X and Y are pixels. Text is anchored at the left middle. Rotation is degrees.

The device projects its screen, ring and chart using the same camera in the browser and the encoder. Animate `tiltX` (−79° to 51°), `tiltY` (−110° to 42°) and `progress` (0–1) with `key`. Use `update` for `face` (`daily` or `chart`), `goal`, `trackColor`, labels and `hiddenParts`. Layer fades use `fadeIn` and `fadeOut` in frames.

Each composition has a separate shared file, lock and revision history. The original uses `timeline.json` and Fitness App uses `fitness-timeline.json`. The browser and MCP can run independently. VC_DATA overrides the data directory for tests. The browser URL is on the host. Pairing T3 Code does not make that URL public. No remote HTTP MCP endpoint is provided.
