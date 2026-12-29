// An immutable, text-free source recipe. Only library IDs are portable.
// No file names, recording references, permissions or stale text are captured.
import { z } from "zod";
import { trackIds } from "../../studio/episodes/scores.js";
import { canMatch } from "../../studio/episodes/match.js";
import { films } from "../../studio/episodes/films.js";
import { studyIds } from "../../studio/episodes/studies.js";

const shot = z
  .strictObject({
    visual: z.enum(studyIds),
    take: z.int().min(0).max(3).optional(),
    offset: z.int().min(0).max(239),
    duration: z.int().min(15).max(18000),
    framing: z.enum(["fill", "fit", "match"]),
    sound: z.boolean(),
  })
  .refine(
    (row) =>
      (row.framing !== "match" || canMatch(row)) &&
      (row.take == null ||
        films[row.visual]?.cues[row.take]?.start === row.offset),
    "Choose the original frame for a library take.",
  );

export const stockPlan = z
  .strictObject({
    scenes: z.array(shot).min(1).max(20),
    soundtrack: z.enum(trackIds).optional(),
    scoreDb: z.number().min(-36).max(0).optional(),
  })
  .refine((plan) => plan.scoreDb == null || plan.soundtrack != null);

export function filmPlan(id) {
  return {
    scenes: films[id].cues.map(({ start, end }, take) => ({
      visual: id,
      take,
      offset: start,
      duration: end - start,
      framing: "fill",
      sound: true,
    })),
    soundtrack: id,
  };
}

export function libraryPlan({ scenes, soundtrack, scoreDb }) {
  if (scenes.some((s) => typeof s.visual !== "string")) return;
  return {
    scenes: scenes.map(({ text, offset, ...s }) => ({
      ...s,
      offset: offset % 240,
    })),
    ...(soundtrack && { soundtrack }),
    ...(scoreDb != null && { scoreDb }),
  };
}
