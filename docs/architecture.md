# Where to make a change

A browser and an MCP client can open the same workspace. Each reads a revision, submits an edit against that revision and reads the saved result. A stale write must preserve the newer work. Restoring a saved composition creates another revision.

## Entry points

| Surface | Browser | Node |
| --- | --- | --- |
| Home and film selection | [Home](../studio/episodes/home.js), [Director](../studio/episodes/director.js) | [Web server](../src/server.js), [workspace routes](../src/workspace/router.js) |
| Layer compositions | [Editor](../studio/editor.js), [timing](../studio/motion/timing.js), [comparison](../studio/motion/review.js) | [Validation and revisions](../src/state.js), [native renderer](../src/render.js) |
| Episode cuts | [Studio](../studio/episodes/app.js), [player](../studio/episodes/player.js), [review](../studio/episodes/review.js) | [HTTP](../src/episodes/http.js), [store](../src/episodes/store.js), [proposals](../src/episodes/proposals.js) |
| Agent access | [Client configuration](mcp.md) | [Stdio server](../src/mcp.js), [episode tools](../src/episodes/tools.js), [scripted demo](../scripts/agent-demo.js) |
| Delivery | [Exports](../studio/episodes/exports.js), [post previews](../studio/episodes/posts.js) | [Jobs](../src/episodes/jobs.js), [encoding](../src/episodes/encode.js), [verification](../scripts/verify-delivery.js) |

### Trace a scale key

1. Read the current composition and its revision from the layer editor or `get_timeline`. Use an explicit `scene` when switching between projects.
2. Follow the key through [the shared interpolator and drawing code](../studio/core.js), including adjacent keys on the same property. A single key can change both neighboring intervals.
3. Save through the revision check in [state](../src/state.js). Keep the held edit available for [conflict review](../studio/motion/conflicts.js) and read the current revision again before retrying.
4. Compare the same frames in browser previews, MCP PNGs and a decoded MP4. Check the first and last affected frame, a midpoint and the frames just outside the interval. Use [the parity guide](parity.md) for tolerances.

Run `npm run demo:agent` for an isolated example. It adds a key at frame 80, checks the interval `[37, 124)` and restores the original as revision 2.

### Trace an episode edit

Episodes keep source frame numbers for cuts, cues, locks and preview. Title animation uses the destination's retained output clock. Removing time moves output keys relative to source frames. See [the clocks](mcp.md#choose-a-clock) before changing either one.

Start at [the edit schema](../src/episodes/store.js). Follow the same request through the HTTP and MCP adapters. Test protected ranges, competing revisions, the destination preview and the final files. Preserve the approval attached to an earlier revision.

## Local data and trust

- The desktop server defaults to loopback. A stdio client starts its own Node process with the user's permissions. Give both the same absolute `VC_DATA` path when they should share projects.
- The default workspace is `.local/`. It includes revisions, media, jobs and [SQLite workspace data](../src/workspace/db.js). The repository's `inbox/`, `exports/` and `review/` are separate. A temporary data path alone does not isolate those folders.
- Self-hosted HTTP requests pass through [role checks](../src/workspace/auth.js). Use a separate installation and volume per customer. See [the operator guide](self-hosting.md).
- Optional model calls have separate [provider settings](../src/workspace/providers.js) and [budget checks](../src/workspace/ai-budget.js). Keep credentials out of browser payloads, logs, project archives and fixtures.
- [Delivery rehearsals](../src/workspace/rehearsal.js) stay local. Keep provider receipts, user approval and local exports distinct.

Start from [the contributor guide](../CONTRIBUTING.md) to choose tests for a particular change.
