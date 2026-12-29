# Video Director

Open [Director](http://127.0.0.1:4617/home?director=1) from **Home → AI Director**. Choose a film, edit four shots, then compare two opening lines against the same pictures and score. Start with the local library to see and hear a complete example. A script model and a video model are separate choices.

![Four editable lines, two openings, the music selector and a vertical food spot](director.png)

## Try a cut

1. Open [Match cut in Spanish](http://127.0.0.1:4617/home?director=1&skill=match&language=es). Select 8, 12 or 15 seconds. Instagram, TikTok and YouTube start in portrait. X starts in landscape. The first destination determines the preview and the requested shape of new footage. Every project keeps four editable destinations.
2. Use **Play from start** to hear the entire sequence. Scrub across all four shots. Pause on the first shot and alternate **A** and **B**. Turn on **Safe area guides** to check room for a phone interface. These guides are estimates and stay out of exports.
3. Edit the captions or request a new script. Both openings share a clock based on the longer reading time. Check any pace, repetition or figure warnings. **Reset** replaces the script with the example. **Undo** restores the previous script and selected opening after a replacement.
4. **Shot list & prompt** edits the camera directions for generating new footage. **Edit shots** changes the library takes, framing, timing and soundtrack. Captions are overlays. Camera notes alone cannot change a recorded object, its label or a filmed interface.
5. **Create draft** creates a new project. With distinct first lines the alternate opening is saved as revision 1 and the selected version as revision 2. Compare them in **Review**. If the lines match, there is one scripted revision. Check the post text independently before using it. Edits to the Director preview live in the current Home session until you create a project.
6. Use **Review → Reading pace** to revisit fast lines after trims. Activate a time to jump to the corresponding source frame. **Exports → Review MP4** opens the actual delivery, including the final AAC track when present. Its timecodes use the exported clock.

## Pick a direction

The local examples use original films and studies. A named device, event or property in an example is illustrative. Substitute cleared footage when making a claim about a real product.

| Director | Agent skill | Four shots | What to check |
| --- | --- | --- | --- |
| [Match cut](http://127.0.0.1:4617/home?director=1&skill=match) | `vc-match` | Dial, orange slice, vinyl, eclipse | Compare the edge and centre on either side of every cut. |
| [Product reveal](http://127.0.0.1:4617/home?director=1&skill=product) | `vc-product` | Detail, action, response, reveal | The display changes after the action. |
| [Food & drink](http://127.0.0.1:4617/home?director=1&skill=food) | `vc-food` | Sound, ingredient, texture, pack | The opening sound has a visible cause. |
| [Beat poster](http://127.0.0.1:4617/home?director=1&skill=poster) | `vc-poster` | Name, accent, venue, time | Leave time to read the last line. |
| [Space & light](http://127.0.0.1:4617/home?director=1&skill=spaces) | `vc-spaces` | Arrival, material, threshold, view | Keep the route and light direction consistent. |
| [Visual explainer](http://127.0.0.1:4617/home?director=1&skill=explain) | `vc-explain` | Question, cause, effect, answer | Identify diagrams and verify the mechanism. |
| [Software demo](http://127.0.0.1:4617/home?director=1&skill=demo) | `vc-demo` | Task, selection, change, result | Show a real control and the state after the click. |
| [Kinetic type](http://127.0.0.1:4617/home?director=1&skill=type) | `vc-type` | Impulse, counterpoint, turn, landing | Watch once muted and read the complete phrase. |
| [One number](http://127.0.0.1:4617/home?director=1&skill=data) | `vc-data` | Question, unit, value, meaning | Keep units adjacent and verify the source and arithmetic. |

Use `vc-review` on an existing cut and `vc-writers` to compare two installed Ollama models on the same brief. In a repository-aware Codex session try `$vc-match` and `$vc-review`. The corresponding Claude Code project skills are `/vc-match` and `/vc-review`. See [the MCP workflow](mcp.md#plan-a-director-cut) for clients that use tools directly.

## Change the model

**Script model** controls who drafts the four captions, the alternate first line and the camera directions. Switch between options without giving a model editing or publication permissions.

- **Manual · example** works offline. Edit one line per shot or use **Write with AI → Use four lines** with a four-line brief. Set a different first line in B if needed.
- **Ollama · find models** is available to the owner on the local desktop. Start Ollama and choose a compatible installed text model. The selected local writer stays available when you return from **Edit shots** in the same Home session. The studio checks the model again before generation, uses structured output on the loopback API and excludes cloud entries. It never installs weights. If you choose to install a model yourself, see [Ollama’s model library](https://ollama.com/library/qwen3:4b), [installed models](https://docs.ollama.com/api/tags) and [structured outputs](https://docs.ollama.com/capabilities/structured-outputs).
- **Claude Code**, **Codex** and **Grok or another client** provide a text handoff. Write the brief, review the prompt, copy it into your client, choose a model there and paste the JSON back. That client controls its own transmission, permissions, usage and billing. The editor does not sign in to a personal subscription.
- On a [configured private server](self-hosting.md#optional-server-ai), the owner can select an OpenAI, Anthropic or xAI text model. Review the exact request, expiry and budget before authorizing. Change the model for editing an existing cut in **Agents & API → Proposal model**.

With two installed Ollama models, choose the first under **Script model → Ollama · find models**. Enter a single brief. Under **Compare with**, select the second model and click **Compare locally**. Both models receive the same request in sequence. The displayed time includes model loading. Switch models while keeping the same opening selected, preview the full cut, then choose which version to use. Choose **Use the other model’s first line as B** to compare the two leads with the selected script’s pictures, body and soundtrack. Otherwise the other script stays out of the project. If one model fails, the other result remains available. This comparison never calls an API provider.

**Proofread flagged text once locally** is on by default in the desktop writer. If checks flag a caption, the editor can ask the same local model for one revision. It evaluates each proposed line separately, keeping only changes that clear warnings without adding new ones. The original camera directions remain intact. Check abbreviated words and production notes that the model may have mistaken for slogans. **Show first draft before proofreading** restores the original candidate for inspection. Check both versions for meaning and factual accuracy.

Select **Before**, **Opening A** and **Opening B** on the response screen. Keep the candidate with **Use this script** or choose **Discard**. The editor accepts text only. It rejects extra properties, paths masquerading as operations, invalid lengths and incomplete arrays. Review the meaning and numerical claims yourself.

A client can reply with the following object. `shots` is optional and contains one camera instruction per shot. Each line is limited to 120 characters and each direction to 200.

```json
{
  "lines": ["Hear that?", "Blood orange.", "Cold on the outside.", "Bubbles inside."],
  "openingB": "Thirsty?",
  "shots": [
    "Hold on a silver pull tab as the seal breaks.",
    "Follow the cut edge of the orange in side light.",
    "Move closer as a bead of condensation slips down the can.",
    "Pull back and hold the complete can on a warm backdrop."
  ]
}
```

**Video model** chooses the pictures. **Studio library** cuts bundled footage. **Any model · MP4** provides a timed prompt for a tool of your choice. Import a cleared clip of exactly the selected duration at the normalized 30 fps clock. Its own sound is retained. An integrated server option can generate a new clip through Grok Imagine after a separate cost review. Only the text request is sent. The library preview illustrates the timing and overlay style. A generated clip can depart from the requested cuts, subject or motion. Inspect the result and reframe each destination as needed.

## What the checks measure

The reading estimate uses the longer of 1.65 frames per visible character and 9.5 frames per word, including clipped captions in the SRT file. It is an editorial hint. An MP4 check decodes the final file and counts frames. It measures integrated loudness and true peak when available. It flags peaks above −1 dBTP, very quiet mixes below −30 LUFS and silent tracks. It also suggests looking at near-black intervals of roughly a quarter second and near-static intervals of at least 1.5 seconds. The image scan uses a reduced-size copy. A deliberate hold or fade can trigger a useful review.

Reports include at most the first 20 items in each group and the full count. A missing measurement appears as unavailable. Review flags do not block export, alter an edit or approve a destination. The same results are available under `quality` in the delivery manifest.

## Reproduce the examples

Use an installed browser with H.264 and AAC support. These commands create private demonstration projects in temporary workspaces and write their deliveries to the chosen folder.

```sh
npm run test:director
npm run films:proof -- exports/director --director
npm run films:proof -- exports/director --director --seconds=12
npm run films:proof -- exports/director --director --seconds=15
npm run films:gallery -- exports/director
```

Open `exports/director/index.html` locally. The Spanish gallery includes both openings, both shapes, subtitle files and the project ZIP for each duration present. For a smaller set, run a single proof command and append the desired skills, such as `food match data`, before building the gallery. The gallery command verifies every decoded frame after the opening and compares complete audio streams. Use `--resume` after the gallery folder to reuse existing alternate encodes from the same run. A normal run rebuilds the alternates.

The proof uses a fresh stdio MCP session. It compares all four destinations, verifies the project ZIP round trip, checks the beginning, midpoint and end of the opening, tests the next frame and samples both sides of each cut against the browser. H.264 compression and rasterization introduce small pixel differences. The original source, protected ranges and existing projects stay untouched.

## Production references

- [m0dest’s match-cut process](https://x.com/m0dest___/status/2127242470102544478) and [Luma’s first and last frame exercise](https://x.com/LumaLabsAI/status/1849828822990102678) informed the registration checks.
- [Rahll on storyboards](https://x.com/Rahll/status/2062282855833870383), [a product motion process by Nelson](https://x.com/nelsonnn000/status/2042753890592883116) and [Mike Futia on camera planning](https://x.com/mikefutia/status/1952746751590277397) informed the separation of action, camera and final styling.
- [Francesco’s production breakdown](https://x.com/francescoweb88/status/2109248400294117608) and [Tuteth’s screen recording workflow](https://x.com/Tuteth_/status/2131553060694471008) informed the checks for figures, demonstration footage and mobile legibility.
- [Runway’s movement guide](https://help.runwayml.com/hc/en-us/articles/39789879462419-Gen-4-Video-Prompting-Guide) and [Google’s video prompting guide](https://cloud.google.com/blog/products/ai-machine-learning/ultimate-prompting-guide-for-veo-3-1) give further examples of concrete shot descriptions.
