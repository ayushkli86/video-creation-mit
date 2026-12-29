# Direct a short film

Open [Home](http://127.0.0.1:4617/home) and choose **Film templates**. Each film comes with four shots, two scripts, one original score and a type treatment. The eight-second edit runs at 30 fps. You can try different lines without saving anything.

![Film preview in the editor](films.png)

For a new four-shot sequence with two openings, open [Video Director](director.md). It adds graphic match cuts, kinetic type and a numerical story to the six directions below. Choose an 8, 12 or 15 second arrangement. The new tracks follow the default shot clock. Listen again after manual timing changes.

## Choose a starting point

| Category | Film ID | Shots in source order | What to listen for |
| --- | --- | --- | --- |
| Product | `modo` | Dial, pads, display, full instrument | Tactile clicks become a beat |
| Food & drink | `citrica` | Pull tab, fruit, condensation, can | A short release of gas leads into the melody |
| Music | `pulso` | Record, stylus, graphic burst, sleeve | The poster follows the kick drum |
| Architecture | `patio` | Courtyard, ceramic, arches, sea | A plucked guitar through a quieter camera move |
| Science | `eclipse` | Moon, alignment, shadow, corona | A slow build toward totality |
| Software | `cutroom` | Type, choose a shot, retitle, play | Keystrokes and clicks mark decisions |

**Try a precise comparison.** Pick Cítrica, enable sound and pause on the last shot. Switch between A and B. Change the closing line in B and check both the portrait and landscape composition. Switching scripts leaves the playhead in place. The two sets of lines stay separate while this page is open. **Reset** restores the selected script and the film's name and type treatment. Reloading discards unsaved previews.

To compare just the first sentence, choose the script with the ending you want and check **Opening only**. The player pauses in the opening shot. Switching scripts now changes the first line while shots 2–4 keep the chosen ending. **Reset** only restores that first line. **Create draft** and **Edit shots** use the four visible lines. Uncheck the option to edit either full script again.

Toggle **Safe area guides** next to the volume control and try each format. The dashed outline matches the studio and stays out of exports. It estimates the space viewers may need for playback controls. Actual controls and text overlays vary by app and device. Check longer replacement lines and the edges of moving text on your target device.

**Create draft** keeps the original camera timing and sound. It adds an independent project with editable text for Instagram Reels, TikTok, YouTube Shorts and X. Creating another draft leaves the first one untouched. On-object printing, the filmed interface, lighting and camera moves belong to the source pictures. Editing those details requires changing the production files or replacing the shot.

## Cut a different story

Choose **Edit shots**, or start from **Script to video**. For example, enter these lines together.

```text
Un vinilo.
Baja la aguja.
La pista se llena.
Viernes a las once.
```

1. Choose **Music** under **Film direction** and press **Auto cut**. The planner matches Spanish or English words to objects, avoids repeating adjacent takes and estimates reading time. Check every choice. Shorten lines that require a very slow shot. The suggestion leaves the script intact. You can undo it.
2. Select a thumbnail and check its first and last frame. A selected film shot fills the requested duration by playing more slowly or quickly. To start at an arbitrary source frame, switch to the full clip. Full library clips loop at their native speed. With **Original clip audio**, a retimed shot changes the speed and pitch of its own sound.
3. Pick a continuous score for an uninterrupted beat. The original film scores loop every eight seconds. Director tracks use the length shown in the menu. Both keep a separate clock when you change the cut. For a shot with precise sound effects, also listen to the original timing. Moving the shot may put a click or an impact on the wrong beat.
4. Save the draft. Click a line on the picture to correct it, or use **Captions**. The words are shared. The style and framing can differ per destination. Focus on the current scene to correct a crop without moving the next one.
5. For a new edit, choose **Captions → Remix shots in a new draft**. Library-only montages save a text-free shot list with the media. Reopening combines it with the current wording if the original cue boundaries still match. This also survives project transfer. Personal recordings and mixed voiceovers retain their assembled movie. Trims, manual crops, title motion, protections and approvals remain in the original project.

The editor also offers **Plan → Script to video** for mixing a personal recording with library shots. Confirm your rights to the selected material. With a continuous score, enable **Keep recording audio** and set the music level. Muting a recording excludes its sound. Only the active take is auditioned in the shot inspector. Play the full assembled draft before approving.

## Mix a voiceover

In **Captions**, choose **Add voiceover**. Pick a recording your browser can decode, for example WAV, M4A or MP3. The file limit is 128 MiB and the source limit is ten minutes. Before mixing, check the following.

- Scrub the two waveforms or enter the exact start frame. **Use playhead** places the first sample on that source frame. The entire narration must fit.
- Listen to **Lower under voice**. The green trace shows narration. The lower trace shows the predicted background level. Choose a fixed level for a steady bed, or mute the original completely.
- The mix follows the full source clock. Destination trims and skips also remove those parts of the voice. Check words at each cut. The text remains editable and is independent of the recording. Use **Transcribe** separately if needed.
- Confirm permission for each file and choose **Create voiced copy**. This sends decoded mono audio to the running studio and creates an unapproved project. The video stream is copied. The new stereo master contains the mix. Keep the original voice file to make another mix. The previous cut, approvals and protected intervals are unchanged.

![Waveforms, playback and speech controls in a separate mix](voiceover.png)

## Verify a film

The [MCP guide](mcp.md#direct-a-film) describes the read-only shot planner and draft tools. To check a new look in both shapes, use an installed H.264-capable Chrome or Chromium and an isolated workspace.

```sh
npm run test:films
npm run films:proof -- exports/films modo citrica
```

To test a single change, run `npm run films:proof -- exports/films --hook citrica`. Replace `citrica` with any film ID. It swaps just the opening for script B's first line in an isolated project. The tool checks the changed range across the four destinations, compares PNGs on both sides of the first cut in both shapes, and reopens the ZIP with both revisions. Find the alternate files under `citrica-b` in the output folder.

Omit the IDs to check all six films. The proof script creates disposable MCP drafts, checks start, center and end previews, decodes the final MP4s and compares them with the studio around the edits. It saves vertical and landscape videos, stills, an SRT of the on-screen lines and a JSON report. Reusing an output folder replaces files of the same name. The test allows small color conversion and font rendering differences. Listen to the score on speakers as well as headphones.

To compare the encoded movies, run both proofs with the same renderer, fonts, source file and FFmpeg build. Then run the comparison in that folder.

```sh
npm run films:proof -- exports/films citrica
npm run films:proof -- exports/films --hook citrica
npm run films:compare -- exports/films citrica
```

The last command checks every decoded RGB frame and the encoded audio stream. It writes JSON reports and silent, side-by-side previews to `comparisons/`. Only the changed opening plays, with A on the left. The check fails if even one later frame differs.

For library assemblies, export starts a fresh H.264 encoder at each retained shot, copies the video segments together and mixes audio once. This keeps changes to one shot from affecting compression in neighboring shots. It uses temporary disk space alongside the export. Within a shot, compression can still affect nearby frames. Recordings without an assembly use a continuous encode. The editor reviews the underlying composition before compression.

Run `npm run films:music` to rebuild the 21 additional AAC tracks from the original stereo instruments. The six eight-second film scores stay embedded in the masters. The three graphic directions each have three arrangements. Longer performances of the six films move sound effects and notes to the new shot clock. The same 48 kHz score plays through the cut in the inspector and the export.

## Production and credits

The original film artwork, scene code, synthesized music and foley ship under the project MIT license. Brand names in the examples describe fictional products, a fictional event and a fictional house. The software demo uses an isolated studio and generated media. The eclipse is a diagram with compressed distances and time. Its coastlines in [land.json](../examples/films/land.json) are rounded rings from [Natural Earth 1:110m land](https://www.naturalearthdata.com/downloads/110m-physical-vectors/110m-land/) in the [public domain](https://www.naturalearthdata.com/about/terms-of-use/). The [font credits](episodes.md#credits) apply to the editable lettering.

Playback, editing and export use the bundled movies and local fonts. Rebuilding the source footage is optional. Run the following from the repository root with Node.js, the project dependencies and FFmpeg. **Building a film replaces its bundled movie and preview images.** Keep a backup of any local artwork. The 3D shoots can take hours.

```sh
npm run films:build -- pulso eclipse
npm run films:build -- cutroom
npm run films:build -- modo citrica patio
npm run films:build -- lesson
```

- **Graphics** use the JavaScript modules in [examples/films](../examples/films). The software capture requires the existing studies and Chrome or Chromium. `VC_CHROME` can specify its executable.
- **3D films** use Blender 5 with Cycles. Set `BLENDER` to an executable path if needed. The renderer uses compatible acceleration when available. Set `VC_CPU=1` to force CPU rendering. The source is square at 1920 × 1920, keeping room for both destination crops. Sampling, hardware, software versions and browser text rendering can affect the result.
- **Audio** is synthesized locally, mastered at 48 kHz and joined to the movie before the timed type is drawn.
- **Lesson** builds an additional 24-second film about match cuts using the six finished sources and two extra Blender shots. It exports both aspect ratios and an editable project ZIP to `exports/films`, or `VC_FILM_OUTPUT`. The proof renders a new import of the archive. Add your own narration in the studio.

Use `npm run films:build` without IDs to regenerate just the six library entries. The five background studies have their own `npm run samples` command.
