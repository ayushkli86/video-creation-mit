# From a first cut to four deliverables

[Run the editor](../README.md#start-locally) and open [Home](http://127.0.0.1:4617/home). Each episode keeps a source recording, an editable cut and four versions. The [layer editor](tour.md#open-the-layer-editor) keeps separate histories for Fitness App and Orbital study.

![Home with a direction field, a public scene preview and six film templates](home.png)

Choose [**AI Director**](director.md) to compare two openings, select the script and video models, and start an 8, 12 or 15 second cut with four editable shots.

Choose **Create for social** for a recording or a script, or **Edit layers** for a motion composition. Use **Projects** to search your library or switch between [thumbnails](projects.png) and a list. The label keeps the end of long project names visible. Returning to **Home** from Projects keeps the direction you were typing while the page is open.

## Choose a starting point

- **Photos & clips.** On Home, combine JPEG or PNG photographs with MOV or MP4 recordings. Review the order, text, timing, framing, sound and rights before importing. A photo is limited to 40 MiB and 50 megapixels. The library stores a normalized video source for each photo. Retain the original image separately. A portrait recording keeps the storyboard vertical by default, including when mixed with catalog shots. **Fit** keeps the whole picture. **Fill** crops it to the frame. The landscape X version shows a vertical master in full. Direct recording imports start with a blank visible title.

- **Footage.** Drop one MP4 or MOV on the direction field, or choose **Import video**. Use recordings up to 1 GiB and ten minutes. Keep a separate copy of the original. The workspace retains the input and builds a constant 30 fps working copy with audio when available.
- **An idea.** Open **Ideas & storyboard** in a project. Record your audience, promise and evidence. Compare three suggested angles, choose one and plan your shots. The local suggestions use templates. Check each claim and mark missing evidence before recording.
- **A short film.** In [Film templates](films.md), audition two scripts against the same pictures and score. Choose **Edit shots** for timing and music, or **Create draft** to start with the original shot list.
- **A script.** Write one scene per line. Choose **Script to video** to preview the order, text, backgrounds, timing and sound. Try a different scene in the preview before creating an episode. From a project, you can reuse a part of an existing recording after confirming permission. Assembly creates a new episode. Scene text remains editable. The assembled background is a single video. For library-only projects with the original cue boundaries, use **Captions → Remix shots in a new draft** to return to the shot list.
- **An example.** Use the arrows below the player to browse Horizon, Signal Bloom, Daybreak, Frequency and Kinetic loop. Scrub or play the scene, then choose **Edit** beside its name to open a workspace copy. The bundled media stays intact.

![Script with three editable shots and an output preview](storyboard.png)

The **Local studio** option works without a model key. Use **Claude Code** or **Codex** to prepare a brief, check the exact content and copy it to your connected client. [Working with MCP](mcp.md) explains the tools. The client may send project context to its provider. Optional [server AI](self-hosting.md#optional-server-ai) has separate settings and requires explicit confirmation.

## Cut and caption the recording

The ruler follows the source. Times are minutes, seconds and frames. In and Out refer to source frames. Out is exclusive. A range of `[0, 90)` contains 90 frames and ends on frame 89. The cut clock skips removed spans. A title key at cut frame 12 may correspond to a different source frame for each network. Focus a caption on the timeline to read its full text below the tracks.

1. Choose an opening, scrub the waveform and adjust the handles. **Openings & pauses** offers candidates when the recording provides enough evidence. Listen before removing a pause or repeat. In [Cuts & locks](intervals.png), move the playhead and choose **Set in** or **Set out**. Both include the frame under the playhead. **Show in Studio** takes you to that frame. Only **Protect** or **Remove section** saves the new interval. A lock covers the selected destination. A shared cut affects all four.
2. Open **Captions**. Enter cues manually, import SRT or WebVTT, or review the output from local transcription. Check proper names, negations and word timing. Correcting text leaves audio intact. Choose captions, scene cards, word highlighting or a film style. Click an animated line in the viewer to edit the shared wording. Check which destinations use it.
3. Switch destinations. Instagram Reels, TikTok and YouTube Shorts use 1080 × 1920. X uses 1920 × 1080. Use **Pick subject** or the focus sliders. Choose a scene to override the crop for that interval. Applying a single crop to the whole video clears its scene overrides. Review each framing and choose which drafts receive a correction. For a moving subject, check the entire cut.
4. In **Brand kit**, scrub the recording and select **Text** or **Backing**. Pick a color sampled from the visible crop or enter a hex value. Compare **Saved** with **Brand**. Store a profile for this episode or for future pieces. Saving the profile leaves the rendered video alone. **Compare** creates a proposal for the current channel. **Apply style** changes that draft.

![Brand kit sampling six colors from the current frame](brand.png)

To enable optional offline transcription, supply an installed whisper.cpp CLI with full JSON output and a compatible local model. Point these variables to readable files and restart the server. You can also put both assignments in `.local/whisper.env`. The process environment takes precedence. The repository excludes local models.

```sh
VC_WHISPER_BIN=/absolute/path/to/whisper-cli \
VC_WHISPER_MODEL=/absolute/path/to/model.bin \
npm run dev
```

## Animate a title

Click the title in the viewer or press **T**. Type directly below the selection, check the rendered line breaks and choose **Compare** to make a pending proposal. Enter applies the edit. Escape cancels it. Changing the font or text color also affects captions on that destination.

![Editing the opening title directly in the viewer](title.png)

Drag the title to move it or use a side handle to change its scale. Hold Alt or Option to bypass centering. Escape cancels the gesture. Use the dot in **Title motion** to test speed and lift. Choose **Review style** to inspect the proposed animation.

In **Motion curves**, pick a key. The left plot controls position. The right plot sets the easing of the outgoing segment. Drag handles or enter numerical values. Insert a key to split a segment, change individual parameters or play the motion. Compare before applying when the saved version matters.

![Spatial Bézier handles next to the timing curve](curves.png)

## Review a change

Click the **Draft** or **Approved** status above the picture to review the current destination. **History** compares saved revisions. Each proposal identifies its base revision and destination. Compare both pictures on one source frame. Use **Wipe** to drag a divider across the picture. **Changes only** plays the affected intervals. Step to the last affected frame and one beyond it, particularly after cutting speech. A greyed-out frame outside a cut has no corresponding delivery frame.

![Saved and proposed title motion on the same frame](compare.png)

- **Close and keep** leaves the proposal pending. **Dismiss proposal** moves the suggestion to **Decision history**, where a reviewer can inspect the reason and restore a pending copy. **Use this variant** creates a new revision. Protected intervals stay enforced.
- The approval action names the network and revision. When a collaborator changed that destination, inspect the differences and acknowledge the new version before approving it. On a phone, **Back to changes** returns to the interval you selected. Reopening withdraws the approval. Restoring an older snapshot cannot undo that withdrawal. A shared cut or caption can affect multiple outputs. Check the affected list before reopening them.
- In [Review notes](notes.png), select a destination and click the picture to place a pin. Use the slider to move the note in time or enter the interval and position directly. Choose **Pin note** to save. If the project advances, review the new revision before applying older work. Restoring a saved revision appends to history.
- The owner can undo or redo recent changes. Temporary motion edits have their own undo and redo controls before applying.

| Key | Studio action |
| --- | --- |
| Space | Play or pause |
| Shift + F | Switch between **Review picture** and **Full timeline** at the same frame |
| T | Edit the opening title on the picture |
| Left or right arrow | Step one source frame |
| Shift and an arrow | Step one second |
| Home or End | Jump to the first or last retained frame |
| `[` or `]` | Jump to the previous or next title key |
| Command or Control + K | Search tools and jump to a frame |
| Command or Control + Z | Undo |
| Add Shift to undo | Redo |
| Escape | Cancel a drag or dismiss a dialog |

Small screens put the project library in a drawer and the inspector under the timeline. Open **Project and tools**, then **All tools** to find a tool. Use **Switch tool** inside the workspace. See [Home on a phone](phone-home.png) and [Studio on a phone](phone-studio.png).

## Prepare delivery

**Preview posts** plays each version inside an approximate feed. Selecting a row changes the preview. Its checkbox controls the batch. You can watch X while preparing only Instagram Reels. Check **Included** before exporting or planning private drafts. Network controls, safe areas, markers and handles stay outside the MP4.

![Previewing a TikTok version with four destinations selected](feed.png)

**Export** renders the saved revision shown in the dialog. Unsaved tool edits stay open and are excluded. Check the duration, aspect ratio and approval for each destination. Each package includes `video.mp4`, `cover.jpg` from the first rendered frame, `captions.srt` timed to the retained footage, `post.txt` and `manifest.json`. Inspect the file on the target device. Check whether captions are already burned in before uploading a subtitle track. Review and retry interrupted jobs from **Export history**.

**Plan drafts** stores dates in the private calendar. Pick the time zone, check the date and choose the intended offset if the local time repeats. Drag an entry and confirm the new time, or use its editing controls. Profiles and delivery rehearsal help check settings, rights and handoff. Publishing is manual. No social login or upload occurs. Record actual metrics in **Results** with the correct account, revision and measurement window. Leave unknown figures blank.

![Private calendar with four draft times and network filters](calendar.png)

### Verify an export

Under **Export history**, open **Review MP4** and choose **Verify files**. The server checks the saved manifest against its workspace record, then recomputes SHA-256 for the MP4, cover, SRT and post. Older exports without a receipt can be re-exported. A protected interval links to its position in the finished MP4. Source and output frames start at zero and the end frame is exclusive. A removed pause splits a protected range into its retained pieces.

The manifest records the working source hash, original import hash when available, rendering versions, cut mapping and the revision and time of any recorded approval. Individual reviewer names stay in the workspace. An approval is a creative decision. A delivery rehearsal records separate consent for an account, route, settings and time. Choose **Attach reviewed export** to bind the rehearsal to the exact MP4, or rehearse settings only. The server checks a bound file again before confirming. Reconcile a lost response before trying again, even if an unrelated destination has since changed. Local rehearsals make no network post.

To check a downloaded package independently, extract it and select the directory for one network. Keep the expected manifest hash from the trusted job record or MCP reply separately.

```sh
npm run verify:delivery -- /path/to/instagram "$expected_manifest_sha256"
```

Omitting the last argument checks only that the four files match the enclosed manifest. A matching checksum cannot prove who created a package. See [export parity](parity.md) for the automated picture and audio checks.

## Recover or move work

Use **Project transfer** to inspect the contents before downloading an editable ZIP. It can contain private originals, the working copy, revision history, pending variants, approvals, fonts and project notes. Protect this file. Importing creates a separate project. Check any omitted records and confirm rights again. Creative locks travel with the project. Local reviewer receipts, decision history, account credentials, API keys and publication permissions stay out of the archive.

For missing media, use the retained original to rebuild the working copy. If the original is gone, relink a byte-identical file. Keep a separate [cold backup](self-hosting.md#cold-backup) for the entire installation.

## Credits

The five original studies and their synthesized soundtracks ship under the project MIT license. Regenerate them with `npm run samples`. Review local changes first because this replaces the example files. [The six original films](films.md#production-and-credits) have separate production scripts, soundtracks and asset credits.

Interface icons come from [Lucide](https://lucide.dev/license) under ISC with inherited MIT portions. Network symbols come from [Simple Icons](https://github.com/simple-icons/simple-icons). Check [the rights in individual symbols](https://github.com/simple-icons/simple-icons/blob/develop/DISCLAIMER.md). Trademarks belong to the respective owners. Geist, IBM Plex Mono, Space Grotesk, Anton, DM Serif Display and Fraunces are packaged through Fontsource under the SIL Open Font License. Font and icon packages include their license texts. FFmpeg and its codecs have their own licenses.
