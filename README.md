# Video Creation

**A local video editor for people and MCP agents.** Shape a Bézier curve, ask an agent for a different opening, then compare both cuts on the same frame. Keep the approved intervals and edit the result by hand.

[Get started](#start-locally) · [Guided tour](docs/tour.md) · [MCP tools](docs/mcp.md) · [Self-hosting](docs/self-hosting.md) · [Contribute](CONTRIBUTING.md) · [MIT](LICENSE)

![Comparing two openings for Cítrica in the film editor](docs/films.png)

## Start locally

Use a Git checkout or the unpacked source archive. In the project directory, install **Node.js 22.23+** (see [.nvmrc](.nvmrc)) and **FFmpeg 7+** with `ffprobe`, `libx264` and the AAC encoder on your PATH. Use a recent browser with H.264 and AAC playback. See [platform coverage](CONTRIBUTING.md#platforms).

```sh
npm ci
npm run doctor
npm run dev
```

Open [Home](http://127.0.0.1:4617/home). Choose **Film templates → Cítrica**, select **Opening only** and switch between scripts A and B. **Create draft** saves a separate project. The editor, bundled media, comparison and MP4 export work locally after installation. No model, account or API key is required.

The server listens on `127.0.0.1:4617`. [The root address](http://127.0.0.1:4617/) opens the Fitness App example. Stop the server with Ctrl+C. Local projects live under `.local/` by default. [Back up your work](docs/storage.md) before moving or replacing the installation.

## Watch an agent edit and undo

```sh
npm run demo:agent
```

Open the printed `index.html` in a browser. Move the divider over the orange helix at frame 80. Check frames 36 and 124 to see where the original motion is preserved. Play the six-second MP4 or open the JSON report.

This scripted client starts the real [MCP server](src/mcp.js) in a temporary workspace. It reads the timeline, adds one scale key, checks all 180 sampled scale values, exports the edit and restores the original as a new revision. Eight PNG previews must match after restoration. The demo leaves the comparison and video in a new folder under `review/`. It never uses your projects or calls a model.

## Choose a workflow

| Goal | Start here |
| --- | --- |
| Animate individual layers | [Orbital study](http://127.0.0.1:4617/motion) opens the six-second scene. Edit timing handles, compare saved intervals and undo from [Layers](docs/tour.md#open-the-layer-editor). |
| Make a short film | [Director](docs/director.md) offers nine directions, English and Spanish scripts, alternate openings and source selection. Learn how the [six films](docs/films.md) were made. |
| Deliver social cuts | In [Studio](docs/episodes.md), trim footage, edit captions and prepare separate versions for TikTok, Instagram Reels, YouTube Shorts and X. Review, approve and verify the exported files. Scheduling and delivery rehearsals stay local. Uploads are manual. |
| Collaborate with an agent | Point a trusted MCP client at [the same workspace](docs/mcp.md). Request a proposal, inspect its changed frames and decide which version to use. |
| Run a private installation | Follow [the Compose guide](docs/self-hosting.md) for role-based access, storage and recovery. Server-side AI is optional and can incur [provider charges](docs/costs.md). |

### Work with an agent

Review [.mcp.json](.mcp.json) or [the Codex configuration](.codex/config.toml) before trusting a checkout. The stdio server runs with your local file permissions. An external agent may transmit project context to its provider. In local mode, **Agents & API** prepares an editable English or Spanish request for your own client.

> Read Signal Bloom and its current revision. Propose a quieter Instagram title entrance during the first 90 frames. Preserve the cut, audio and other destinations. Show the start, middle and last affected frame, then one frame beyond. Leave the proposal for me to review.

## Verify a change

```sh
npm test
npm run test:full
```

`npm test` covers the local APIs, renderers, CLI and MCP. `npm run test:full` includes that suite plus browser workflows, [MP4 comparisons](docs/parity.md) and audio sync. Set `VC_CHROME` to a Chrome or Chromium executable with H.264 and AAC support if needed.

For a standalone comparison of two aligned, equal-size constant-frame-rate exports, try the [included example](docs/demo.gif).

```sh
npm run demo
npm run compare -- examples/a.mp4 examples/b.mp4 --allow 96:120
```

Only frames 96–119 differ. The end frame is exclusive. The command exits with 0 for success, 1 for differences outside the permitted interval and 2 for invalid input or execution errors. It compares decoded RGB exactly, so compression noise can count as a change. Audio and rotation metadata are ignored.

## Project

Read the [contribution guide](CONTRIBUTING.md), [architecture](docs/architecture.md), [design principles](DESIGN.md) and [roadmap](docs/roadmap.md). Follow the [code of conduct](CODE_OF_CONDUCT.md). Report vulnerabilities through [the security policy](SECURITY.md).

The project is [MIT licensed](LICENSE). The `private` flag in [package.json](package.json) prevents accidental publication to npm. See [media credits](docs/assets.md), [third-party notices](THIRD_PARTY_NOTICES.md) and [project identity](TRADEMARK.md) before redistributing assets.

[Changes](CHANGELOG.md) · [How to prepare a source release](docs/release.md)
