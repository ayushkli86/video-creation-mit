# Video Creation

The product is a visual motion editor controlled by people and MCP agents. Keep visual edits reversible. Read get_timeline before calling edit_timeline. On conflict, inspect the new revision. Use preview_frame at the beginning, midpoint and end of an edit. Preserve unrelated layers.

The shared renderer is studio/core.js. Server state is in src/state.js. Run npm test and check npm run dev after changes. Keep .local, inbox, planning, secrets and private footage out of commits. Keep public docs in English.
