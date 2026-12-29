// Imports, study copies and remixes share staging, rollback and media hashing.
// Only the caller that receives an upload can supply a writer. Film and study
// requests resolve a fixed catalogue key, never a path from the request.
import { randomUUID } from "node:crypto";
import { copyFileSync, mkdirSync, rmSync } from "node:fs";
import { extname, join } from "node:path";
import { z } from "zod";
import { home, root } from "../state.js";
import { requireMediaSpace } from "../workspace/capacity.js";
import {
  createEpisode,
  initializeDraft,
  episodeDir,
  sourceNameSchema,
} from "./store.js";
import { filmPlan } from "./stock-plan.js";
import { prepareMedia } from "./media.js";
import { rememberMedia } from "./recover.js";
import { sampleContent } from "./sample.js";
import { studies, studyIds } from "../../studio/episodes/studies.js";
import { films, filmScript } from "../../studio/episodes/films.js";
import { sceneLayouts, sceneStyle } from "../../studio/episodes/looks.js";

export const filmInput = z.strictObject({
  film: z.enum(Object.keys(films)),
  variant: z.enum(["A", "B"]).optional(),
  name: z.string().trim().min(1).max(80).optional(),
  lines: z.array(z.string().trim().min(1).max(240)).min(1).max(20).optional(),
  presentation: z.enum(sceneLayouts).optional(),
});

export async function makeFilm(input) {
  const { film, variant, name, lines, presentation } = filmInput.parse(input);
  const base = sampleContent[film];
  if (lines && lines.length !== base.cues.length)
    throw Error("Provide one line for each shot in this film.");
  const cues = filmScript(film, variant).map((cue, i) => ({
    ...cue,
    text: lines?.[i] ?? cue.text,
  }));
  const custom = cues.some((cue, i) => cue.text !== base.cues[i].text);
  const post = cues.map((cue) => cue.text).join("\n");
  const edits = base.edits.map((edit) => ({
    ...edit,
    changes: {
      ...edit.changes,
      ...(presentation && { presentation, style: sceneStyle(presentation) }),
      ...(custom && {
        post: edit.channel === "x" && post.length > 280 ? cues[0].text : post,
      }),
    },
  }));
  return copyStudy(film, { name, cues, edits });
}

export function copyStudy(clip, remix) {
  if (!studyIds.includes(clip)) throw Error("Unknown motion study.");
  const source = Object.hasOwn(films, clip)
    ? { preserveMaster: true, assembly: filmPlan(clip) }
    : undefined;
  return ingest(
    studies[clip].name + ".mp4",
    (path) => copyFileSync(join(root, "examples", clip + ".mp4"), path),
    remix ?? sampleContent[clip],
    source,
  );
}

export async function ingest(name, write, content, options) {
  if (!sourceNameSchema.safeParse(name).success || !/\.(mp4|mov)$/i.test(name))
    throw Error("Choose an MP4 or MOV recording with a valid file name.");
  await requireMediaSpace(home);
  const id = randomUUID(),
    dir = episodeDir(id);
  const input = join(dir, "original" + extname(name).toLowerCase());
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    await write(input);
    const source = {
      name,
      ...(await prepareMedia(input, dir, options)),
      ...(options?.assembly && { assembly: options.assembly }),
    };
    await rememberMedia(id);
    await requireMediaSpace(home);
    options?.validateSource?.(source);
    const title =
      content?.name ||
      name.slice(0, -4).trim().slice(0, 80) ||
      "Untitled episode";
    // A filename helps find the project. It is not editorial copy.
    const episode = createEpisode(id, title, source, content?.cues ?? [], {
      title: content?.name ?? "",
    });
    return content
      ? initializeDraft(episode, content.edits, content.alternateOpening)
      : episode;
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
}
