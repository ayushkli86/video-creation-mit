# Media, credits and distribution

Use the [source manifest](../scripts/source-manifest.txt) for individual filenames and the candidate receipt for exact bytes. This guide maps those files to generators and records what to check before using a shot, song or screenshot. Making a local candidate does not grant permission to release it.

## What appears in a video

| Asset | Source and regeneration | Evidence and scope |
| --- | --- | --- |
| Comparison pair `a.mp4`, `b.mp4` and `docs/demo.gif` | [Art generator](../examples/art.js), `npm run art` | Synthetic comparison fixture. Preserve the [project MIT notice](../LICENSE) when distributing the example. |
| Loop, Signal Bloom, Daybreak, Frequency, Horizon | [Loop](../examples/loop.js), [Signal](../examples/signal.js), [studies](../examples/studies.js), [Horizon](../examples/horizon.js) and [posters](../examples/posters.js), `npm run samples` | Study masters, stills and synthesized music. The [creator guide](episodes.md#credits) identifies these as original project material under MIT. |
| Modo, Cítrica and Patio | [Modo](../examples/films/modo.py), [Cítrica](../examples/films/citrica.py), [Patio](../examples/films/patio.py) and [Blender stage](../examples/films/stage.py) | Procedural scenes and fictional subjects. See [production credits](films.md#production-and-credits) and retain the MIT notice. |
| Pulso, Eclipse and Cutroom | [Pulso](../examples/films/pulso.js), [Eclipse](../examples/films/eclipse.js), [Cutroom](../examples/films/cutroom.js) and [studio capture](../examples/films/capture.js) | Original film material under the same project terms. Eclipse uses rounded [Natural Earth land data](../examples/films/land.json), covered by [Natural Earth terms](https://www.naturalearthdata.com/about/terms-of-use/). Review any visible third-party marks. |
| Film masters, stills, shot strips and six embedded scores | [Build](../examples/films/build.js), [thumbnails](../examples/films/thumbs.js) and [sound](../examples/films/sound.js), `npm run films:build` | Derived from the six scenes above. See the [build notes](films.md#production-and-credits) for rendering dependencies. |
| All 21 `score-*.m4a` arrangements | [Track list](../studio/episodes/scores.js), [synthesis](../examples/films/score.js) and [mastering](../examples/films/build-scores.js), `npm run films:music` | Project scores and effects. Record the track identifier, duration and source version with the project. Preserve the MIT notice when redistributing music. |
| Example layer compositions | [Shared renderer](../studio/core.js) and [device drawing](../studio/motion/device.js) | Fitness is a reference-inspired exercise. Keep the original local scene editable. Its visual resemblance, UI and device references require a separate check before promotional use. |
| Documentation screenshots | Studio UI with example projects. The README cover shows the original Cítrica preview from [Film templates](films.png). | Review each capture for private text, marks, versions and identifying metadata. The reference-inspired Fitness close-ups are omitted from the source candidate. |
| Your photos, footage, music, voice, generated output, logos and fonts | Imported or generated separately by each operator | Verify the actual contributor, licence, permitted media, territories, attribution, duration and any releases. Record the evidence in Rights before authorizing a handoff. The project's licence does not clear these materials. |

For a client advertisement, retain the licence text and attribution for incorporated example material in the handoff, alongside a list of the assets used. The existing project notice is **Copyright (c) 2026 video-creation contributors**. This guide grants no additional waiver. If the planned use needs different terms, obtain them from the relevant rights holders or replace the material.

## Installed components

- Geist, IBM Plex Mono, Space Grotesk, Anton, DM Serif Display and Fraunces come from the pinned Fontsource packages. Keep their respective notices when redistributing font files. See the [SIL Open Font License](https://openfontlicense.org/open-font-license-official-text/).
- The interface uses [Lucide](https://lucide.dev/license), including inherited portions with their own notice. Retain the package licence. The Instagram, TikTok, X and YouTube SVGs come from [Simple Icons](https://github.com/simple-icons/simple-icons/blob/develop/LICENSE.md). Its [disclaimer](https://github.com/simple-icons/simple-icons/blob/develop/DISCLAIMER.md) explains the separate rights in individual symbols. Review the applicable brand rules and avoid suggesting endorsement.
- The [lockfile](../package-lock.json) identifies the JS and native packages. [Third-party notices](../THIRD_PARTY_NOTICES.md) list their versions, distributions and declared licenses. Include the notices for the packages actually installed on the target architecture, including the native Canvas binary and its dependencies.
- The server image includes Node, Debian packages, FFmpeg and libx264. [FFmpeg's distribution guide](https://ffmpeg.org/legal.html) describes build-dependent licence terms. Record the exact build configuration, versions, notices and corresponding source obligations before distributing a binary. The MIT notice for the editor covers only the project material it identifies.

See [image inspection](release.md#inspect-a-local-image) and [project identity](../TRADEMARK.md). Treat unverified provenance as an open item in the release review.
