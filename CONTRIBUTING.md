# Contributing

Start with [the setup guide](README.md#start-locally) and [code of conduct](CODE_OF_CONDUCT.md). Use Node.js 22.23+, FFmpeg 7+ with libx264, AAC and ffprobe. Run `npm ci`, `npm run doctor` and `npm test`. Open the editor with `npm run dev`.

## Send a first change

1. Reproduce the problem with a bundled scene. Check the [architecture map](docs/architecture.md) and existing issues. For a larger proposal, describe the intended edit, how to review it and how to undo it before writing code.
2. Create a branch from the default branch in your fork. Keep the change focused, add a regression test and update the English documentation where behavior changes. Public comments and logs should omit personal paths, customer information and credentials.
3. Run the relevant checks below and `npm run source:check`. After committing, run `npm run source:tracked` in your clean checkout. Inspect the diff, including new files, before opening a pull request.
4. Describe the user-visible result, the platforms tested and any checks skipped. Project maintainers review the change, check reproducibility and decide whether to merge it. Changes to exported pixels, approval or recovery need before and after evidence from redistributable examples.

Contribute only material you are entitled to share under the [project MIT license](LICENSE). Identify separately licensed material and preserve its notices. A generated patch needs the same review and tests as a handwritten patch.

## Platforms

| Environment | Coverage |
| --- | --- |
| macOS, Apple silicon | Local development, unit tests, Chrome workflows and MP4 checks. CI is configured for macOS. |
| Linux, Debian Trixie | CI is configured for the core suite and Chromium workflows as a non-root user. The Linux job also exercises workspace creation under a group-writable default umask. |
| Linux arm64, Docker | Local Compose checks cover login, MP4 render, verification, cold backup and restore with paid requests paused. Verify the image and run the doctor for each build. |
| Linux desktop, Windows and other architectures | Unverified. Record your results and any checks you skipped. |

Check your tools before reporting a rendering issue.

```sh
node --version
ffmpeg -version
ffprobe -version
ffmpeg -hide_banner -encoders | grep -E 'libx264| aac '
```

For a small first exercise, try `npm run render -- fitnes`. The command exits with status 2 and lists both valid scenes. Run `node --test test/export-cli.test.js` to check the error path without writing a render. For a visual example, run `npm run demo:agent`.

## Work in isolation

Use synthetic or redistributable footage. A temporary data directory keeps your saved projects out of the way. This example uses a second port so a running editor can stay open.

```sh
VC_DATA="$(mktemp -d)" PORT=4620 npm run dev
```

The MCP server reads `VC_DATA` from the environment of the client that starts it. Set it before starting the client and read `get_timeline` or `get_episode` to confirm you are in the empty workspace. `VC_DATA` does not move the repository's `inbox/` and `exports/` folders. For a fully separate tree, work in a [source candidate](docs/release.md).

Keep original recordings, local workspaces, credentials and generated exports out of Git.

## Reproduce the change

Describe the creator's action, the project revision, the affected frames and the expected and observed result. Include a small regression test. The comparison examples come from `npm run art` and the five scene studies from `npm run samples`. Both overwrite tracked example files, so commit their output only when the change needs it.

## Choose the checks

`npm test` runs with or without a browser. A few tests require Chrome, Python 3, Git metadata or Compose and report skips when those are unavailable. The full browser suite requires a browser with H.264 and AAC support.

| What you changed                         | Also run                                           |
| ---------------------------------------- | -------------------------------------------------- |
| Layer editor or shared renderer          | `npm run test:layers` and `npm run test:parity`    |
| Concurrent layer edits | `npm run test:conflicts` |
| Photo and recording montages | `npm run test:montage` |
| Approvals or mobile review | `npm run test:approvals` |
| Home or library                          | `npm run test:home`                                |
| Episode studio                           | `npm run test:studio` and `npm run test:workspace` |
| Films or Director                        | `npm run test:films` and `npm run test:director`   |
| Audio or timing                          | `npm run test:sync`                                |
| Layout or styles                         | `npm run test:design`                              |
| Rendering, MCP, storage or several areas | `npm run test:full`                                |
| Added, renamed or removed a file         | `node scripts/source-candidate.js check`           |

Report the commands you ran, their results and anything you skipped.

## Check it in a browser

The browser checks need Chrome or Chromium with H.264 and AAC playback. They look for an installed Chrome. Set `VC_CHROME` to the executable if it is elsewhere. Each check starts its own server with a temporary workspace.

Automated checks do not replace looking at the result. With the isolated editor above, open it in the browser and repeat the creator's action. Inspect the first, middle and last frame of the edit, one frame on each side of it and the exported MP4. For agent edits use `preview_frame` or `preview_episode_frame` at the same points.

## Editing and rendering

Keep the schema, browser, native renderer and MCP tools consistent. Preserve older files or document a migration. Check stale revisions, protected ranges, undo and the effect on other destinations. Use both a silent source and a source with audio. For motion changes, check non-integer scale.

The episode workspace uses absolute source frames for review and retained output frames for title keys. See [the MCP guide](docs/mcp.md). The independent layer composition uses [the shared renderer](studio/core.js).

## Interface changes

Follow [the design guide](DESIGN.md). Check a fresh library and a returning project. Test the narrowest supported layout, keyboard focus, touch input and reduced motion. Verify that controls, selection outlines, safe areas and notes stay out of exported frames. Only use project-owned material in public screenshots.

## Files and licences

New files are listed one by one. Follow [Keep the list current](docs/release.md#keep-the-list-current). For new pictures, sound, fonts or footage, state where each one came from and the terms that allow redistribution.

When modifying dependencies, include the updated lockfile, run `npm run notices` and review [the inventory](THIRD_PARTY_NOTICES.md). Explain why each new dependency is needed. Leave local model weights and generated output out of source control.

## Security

Report vulnerabilities as described in [Security](SECURITY.md).
