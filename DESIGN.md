# Video Creation design

## Purpose

Let a creator move from a direction to a precise edit without losing sight of the picture, the selected destination or the saved revision. [Product context](PRODUCT.md) describes the audience and operating modes.

## Visual language

Home, Projects, Studio, the layer editor and workspace tools share [one interface palette](studio/workspace/theme.css). Use black (#080809) behind the work, near-black navigation (#0e0e10), charcoal panels (#18181b), raised fields (#1e1e22) and thin dividers. Let the footage supply the color. Keep the screen edge and the top of the viewer clear of decorative elements.

Electric blue (#0b72ff) marks the playhead, handles and active tools. Use a deeper blue (#0969e8) behind small white labels. Violet separates shots and title keys. Amber marks protected frames. Pair state colors with a label, shape or icon. Keep selection handles, comments and other controls above the art. The renderer owns all colors and fonts inside the picture.

Geist carries controls and headings. Use medium weight for the project name and compact tool headings. Reserve large, tightly spaced type for the creation prompt. IBM Plex Mono is for frame indices, timecodes and numerical readouts. Rendered text uses the same packaged fonts and line-breaking code across clients. Keep the original composition independent of the application font.

## Composition

- Open the motion editor on the picture. At 1470 × 787, reserve 40 px for tools, 193 px for layers and 219 px for the inspector. Place the shot ruler directly under the viewer and float inserts along the lower edge of the picture. Switch between the shot overview and editable key lanes without losing the current frame. At phone widths, put the layer tree and inspector behind tabs below the ruler.
- Keep the tool rail, navigation and active selection in the same positions across Home and the workspace. On Home, place the direction field next to a player for public scenes. Keep private recordings out of that player. Show a poster until the creator asks for playback when reduced motion or data saving is on. Keep the current direction when browsing Projects.
- A film preview should make a creative decision visible. Switch scripts at a fixed frame, use the same type layout as the export, and show actual takes in the order they will play. Keep music opt-in while browsing. Give sample films their own palettes and typography inside the picture.
- Studio keeps the source in the middle, tools beside the picture, the inspector on the right and a common source ruler below. Align the timeline with the viewer on large screens. Let the track expand below the side panels on tablets. On a phone, move the library into a drawer and stack the inspector after the timeline.
- Use the artwork itself for previews and thumbnails. Controls, guides, comments, phone chrome and comparison dividers must stay outside the encoded frame.
- Use a single shared source frame to compare revisions. Mark missing footage and show the clock for each delivery. Highlight disjoint changes separately. Keep the saved version available until the creator accepts.
- Group workspace tools by planning, editing, delivery and administration. On narrow screens use the grouped tool picker. Give each view a route back to the same project and frame. Preserve the client or version suffix of long project names.
- Keep the network, revision and approval visible beside the picture. Use a single approval control across screen sizes. Repeat the affected destinations at the action for shared edits. Keep the private delivery summary and the actions visible while scrolling through a batch.
- Show the first retained frame of the relevant revision for a delivery. Previewing a channel and including it in a batch are independent actions. Keep unrecorded figures distinct from a measured zero. Label simulated costs alongside the amount.

## Motion and interaction

Keep tool transitions brief and interruptible. The preview carries sustained motion. Pause background playback when a dialog obscures it. Keep keyboard focus visible, restore focus on close and use native controls alongside canvas gestures. Round a drag into a single history entry. Escape and pointer cancellation must restore the starting geometry.

Keep the current frame when switching between the full timeline and picture review. When a dialog changes steps, move focus to the new heading and reset the scroll position. Update export progress in place to preserve keyboard focus. A request to close an edited tool must offer a way to keep editing.

## Checks for visual changes

Run `npm run test:design` for the touch, keyboard and cross-tool journeys. Check Home with zero, one and several projects. Try long filenames, supported permissions, missing media, an unsaved draft and a new external revision. Validate desktop and handheld widths down to 320 CSS pixels. Confirm the original layer composition and the selected episode can be opened independently. Run `npm run test:full` to check preview and MP4 at both sides of affected boundaries.

See [Film templates](docs/films.png), [Layer editor](docs/editor.png), [Home](docs/home.png), [Projects](docs/projects.png), [Studio](docs/studio.png), [Curves](docs/curves.png), [Comparison](docs/compare.png) and the [phone layout](docs/phone-studio.png).
