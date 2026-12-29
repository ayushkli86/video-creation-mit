# Take a tour

[Start the local editor](../README.md#start-locally). To follow along without changing any saved work, use the [isolated workspace](../CONTRIBUTING.md#work-in-isolation).

## Make a short video

Open [AI Director](http://127.0.0.1:4617/home?director=1) and choose one of nine directions. Try **Match cut**, switch between the two openings on the same frame and play the full edit. Choose the script and footage sources independently. The bundled pictures, scores, editing and export work offline.

![Video Director with an editable food spot and two openings](director.png)

[Choose a skill, change the model and review a finished MP4](director.md)

## Open the layer editor

1. In [Fitness App](http://127.0.0.1:4617/motion?scene=fitness), play the four shots with Space. Select the phone to drag it. Drag a corner to scale or the blue handle to rotate. Hold Shift to snap to 15°. Escape cancels a drag.
2. Press **L** to switch between shots and individual layers. Use **[** and **]** to find keys, then Alt + Left or Right to move a key by one frame. **Design** edits the display, ring and chart. **Animate** controls tilt, fades and easing.
3. At [frame 55](http://127.0.0.1:4617/motion?scene=fitness&frame=55&layer=device-1), press **G**, select **Tilt Y** and choose **Edit easing**. Drag either handle or type its coordinates. Scrub frames 55–114 and alternate between **Original** and **Edited**. **Apply curve** saves only that property segment. Cancel leaves it untouched. Use Cmd/Ctrl + Z to undo.

[Orbital study](http://127.0.0.1:4617/motion) keeps the original six-second composition and its own revision history. The browser and an MCP agent can work on either timeline. Include `"scene": "fitness"` on every [layer tool call](mcp.md#layer-composition-tools) to target Fitness App. Omitting the scene selects the original.

![Orbit with its five original layers and sampled scale curve](editor.png)

### Review a saved change

If a save is interrupted or another editor saves first, keep the tab open. Choose **Review my edit** to compare your changes with the latest version. For each overlap, choose **Keep latest** or **Use mine**. Applying the result creates a revision that you can undo. A held edit lives only in this tab until it is applied or discarded.

After an edit, press **R** or open **Project menu → Compare revisions**. Pick a saved revision and scrub the two previews together. The blue sections mark changes in render settings, including frames outside a shortened timeline. Choose an interval and jump to its start, middle or end. A layer hidden behind another can still have changed settings. Check the pictures before restoring.

**Restore** copies the entire earlier composition into a new revision after confirmation. The intervening revisions remain available after reload. If a collaborator saved another revision in the meantime, the editor loads their change and asks you to review again.

**Export** renders the selected composition without guides or sound. From a terminal, use `npm run render -- fitness` for Fitness App or `npm run render` for the original. The layer editor supports 32 layers and 30 seconds at 1280 × 720, 30 fps. Video import is limited to 128 MiB. Use the episode studio for audio and longer recordings.

## Direct a film

From [Home](http://127.0.0.1:4617/home), open **Film templates** and choose **Cítrica**. Play the score, write a closing line and check **Opening only**. Switch between scripts A and B to compare just the first question. Use **Create draft** to keep the original timing. To call up a different close-up, change its length or mix music with a recording, choose **Edit shots**. Each route creates a separate project.

[Shot list, script examples and production notes](films.md)

For your own media, choose **Photos & clips** in Home. Order JPEG, PNG, MP4 and MOV files, set timing, framing and sound, then review the result for each destination. A direct recording import keeps the filename as the project name and leaves the visible title empty.

## Try a reversible edit

1. Open **Signal Bloom**. Press Space, pause and select a diamond on the title track. Click the title to edit it in place. Drag it to move it or drag a side handle to resize. Escape cancels the gesture.
2. Move the dot in **Title motion**. Try a slower lift, choose **Review style** and play the highlighted frames. Use **Wipe** to compare the two titles in place.
3. Choose **Use this variant**. In **Motion curves**, shape the path and adjust the easing handles. Compare again or apply the keys. Undo restores the previous edit as another revision.
4. Switch between Instagram Reels, TikTok, YouTube Shorts and X. In **Preview posts**, click a network to watch it and check the destinations to include. Confirm the names beside **Export** or **Plan drafts**. Exports stay local and calendar entries stay private.

![Signal Bloom in the studio with an editable title, four destinations and a frame timeline](studio.png)

Press **Shift + F** to enlarge the picture while keeping the current frame. The status beside the destination opens **Review** with the saved revision, approval and pending proposals. On a phone, open **Project and tools** and choose **All tools**. See the [creator guide](episodes.md) for source intervals, captions, approvals and delivery.

If a collaborator changes the cut you are about to approve, Studio shows the affected destination and revision for review. In Layers, choose **Review my edit** to compare a conflicting edit with the latest saved version. In Studio, **Decision history** lets a reviewer recover a dismissed variant. **Review MP4 → Verify files** checks the video, cover, captions and post against the completed render. See [delivery verification](episodes.md#verify-an-export).
