import { z } from "zod";
import {
  directorPlan,
  channels,
  languages,
  lengths,
} from "../../studio/episodes/director.js";
import { skillNames } from "../../studio/episodes/director-skills.js";
import { sceneStyle } from "../../studio/episodes/looks.js";
import { ingest } from "./ingest.js";

export const clockSettings = {
  seconds: z.union(lengths.map((n) => z.literal(n))),
  channel: z.enum(channels),
  skill: z.enum(skillNames),
  language: z.enum(languages),
};
export const promptText = z
  .string()
  .trim()
  .max(1600)
  .refine((s) => s.isWellFormed());
export const modelId = z.string().min(1).max(220);
export const scriptSettings = z.strictObject({
  ...clockSettings,
  brief: promptText.min(1),
  modelId,
});
export const localScriptSettings = scriptSettings.extend({
  proofread: z.boolean().default(false),
});
export const clipSettings = z.strictObject({
  ...clockSettings,
  variant: z.enum(["A", "B"]),
  name: z.string().trim().min(1).max(80).optional(),
  copy: z.strictObject({
    lines: z.array(z.string()).length(4),
    openingB: z.string(),
    shots: z.array(z.string()).length(4).optional(),
  }),
});

// Generated and hand-carried clips have the same editing semantics.
// Treat both as external media, never as trusted masters or library shots.
export function importDirection(plan, write) {
  const { name, scenes, presentation, alternateOpening } = plan.script;
  const cues = plan.board.map(({ start, end }, i) => ({
    start,
    end,
    text: scenes[i].text,
  }));
  const post = cues.map((c) => c.text).join("\n");
  const edits = channels.map((channel) => ({
    channel,
    type: "edit",
    changes: {
      titleFrames: 0,
      captions: true,
      presentation,
      style: sceneStyle(presentation),
      post: channel === "x" && post.length > 280 ? cues[0].text : post,
    },
  }));
  return ingest(
    "Generated.mp4",
    write,
    { name, cues, edits, alternateOpening },
    {
      validateSource(source) {
        if (source.frames !== plan.frames)
          throw Error(
            "The clip has " +
              source.frames +
              " frames at 30 fps. Choose a clip of exactly " +
              plan.frames / 30 +
              " seconds.",
          );
      },
    },
  );
}

const upload = clipSettings.extend({ rightsConfirmed: z.literal(true) });
// A single JSON line followed by the unmodified file. Bound the text before
// parsing it and hand the remaining stream to the regular upload limiter.
export async function uploadDirection(req, receive) {
  let header = Buffer.alloc(0);
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    const eol = chunk.indexOf(10);
    if (header.length + (eol < 0 ? chunk.length : eol) > 16_384)
      throw Error("Director settings are too large.");
    header = Buffer.concat([header, eol < 0 ? chunk : chunk.subarray(0, eol)]);
    if (eol < 0) continue;
    const selection = upload.parse(JSON.parse(header.toString("utf8")));
    const plan = directorPlan(selection);
    if (eol + 1 < chunk.length) req.unshift(chunk.subarray(eol + 1));
    return importDirection(plan, (path) => receive(req, path));
  }
  throw Error("Choose an MP4 and confirm permission to use it.");
}
