import { trackIds } from "../../studio/episodes/scores.js";
import {
  directions,
  skillNames,
} from "../../studio/episodes/director-skills.js";
import {
  directorPlan,
  examples,
  footagePrompt,
  languages,
  lengths,
} from "../../studio/episodes/director.js";
import { planFilmCut } from "../../studio/episodes/film-direction.js";
import { films, filmScript } from "../../studio/episodes/films.js";
import { sceneLayouts } from "../../studio/episodes/looks.js";
import { makeFilm, filmInput } from "./ingest.js";
import { studyIds } from "../../studio/episodes/studies.js";
import { lstat, mkdir, mkdtemp, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { z } from "zod";
import { home } from "../state.js";
import { requireMediaSpace } from "../workspace/capacity.js";
import { openWorkspace } from "../workspace/db.js";
import {
  appendDrafts,
  draftEntriesSchema,
  readDraftPlan,
} from "../workspace/calendar.js";
import { handle as analyzeSpeech } from "../workspace/speech.js";
import { installed, localScript } from "../workspace/ollama.js";
import { localScriptSettings } from "./director-ingest.js";
import {
  editEpisode,
  episodeDir,
  listEpisodes,
  operationSchema,
  titleKeysSchema,
  readEpisode,
} from "./store.js";
import { encodeEpisode, previewEpisode } from "./encode.js";
import { packageDelivery } from "./delivery.js";
import { fileHash, mediaFingerprint } from "./proof.js";
import {
  proposeTitle,
  readProposal,
  proposedEpisode,
  proposeAdaptation,
  adaptationRequest,
  listProposals,
  listProposalDecisions,
} from "./proposals.js";
import { once, requestIdSchema } from "./requests.js";
import { reviewChanges, cutTransitions } from "../../studio/episodes/review.js";
import { duration } from "../../studio/episodes/cut.js";
import { cutChecks } from "../../studio/episodes/quality.js";
import { boardSchema, makeEpisode } from "./storyboard.js";

const id = z.uuid().lowercase();
const revision = z.int().nonnegative();
const requestId = requestIdSchema.optional();
const channel = z.enum(["tiktok", "youtube", "x", "instagram"]);
// Keep human operations out of both validation and the advertised MCP schema.
const agentOperation = z.discriminatedUnion(
  "type",
  operationSchema.options.filter((op) =>
    ["edit", "cut", "captions", "rename"].includes(op.shape.type.value),
  ),
);

function json(value) {
  return { content: [{ type: "text", text: JSON.stringify(value) }] };
}

function episodePage(
  { source, cues, ...episode },
  cueOffset = 0,
  includeProposals = false,
) {
  const { peaks, ...metadata } = source;
  const page = cues.slice(cueOffset, cueOffset + 40);
  const next = cueOffset + page.length;
  return json({
    ...episode,
    ...(includeProposals
      ? {
          proposals: listProposals(episode.id)
            .slice(0, 40)
            .map(({ id, revision, channel, reason, kind }) => ({
              proposalId: id,
              revision,
              channel,
              reason,
              kind: kind ?? "title",
            })),
          decisions: listProposalDecisions(episode.id),
        }
      : {}),
    source: metadata,
    cues: page,
    cueCount: cues.length,
    nextCueOffset: next < cues.length ? next : null,
  });
}

async function preview({ id, revision, channel, frame, proposalId }) {
  let episode = readEpisode(id, revision);
  if (proposalId) {
    const proposal = readProposal(id, proposalId);
    if (channel !== proposal.channel)
      throw Error("Choose the proposal's destination.");
    episode = proposedEpisode(episode, proposal);
  }
  if (frame >= episode.source.frames) throw Error("Frame outside source.");
  const source = join(episodeDir(id), "source.mp4");
  let png = await previewEpisode(episode, channel, source, frame);
  // Keep the base64 response below 1 MiB even for noisy camera footage.
  if (png.length > 700 * 1024) {
    const image = await loadImage(png);
    const scale = 512 / Math.max(image.width, image.height);
    const canvas = createCanvas(
      Math.round(image.width * scale),
      Math.round(image.height * scale),
    );
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    png = canvas.toBuffer("image/png");
  }
  return {
    content: [
      { type: "image", mimeType: "image/png", data: png.toString("base64") },
    ],
  };
}

async function exportChannel({ id, revision, channel }, { signal }) {
  await requireMediaSpace(home);
  const episode = readEpisode(id);
  if (episode.revision !== revision)
    throw Error("Episode changed. Read the latest revision with get_episode.");
  const source = join(episodeDir(id), "source.mp4");
  const root = resolve(home, "exports");
  await mkdir(root, { recursive: true, mode: 0o700 });
  if (!(await lstat(root)).isDirectory())
    throw Error("Expected an ordinary exports directory.");
  const dir = await mkdtemp(join(root, `${id}-${channel}-r${revision}-`));
  try {
    const video = join(dir, "video.mp4");
    const media = await mediaFingerprint(id, source, signal);
    let cover;
    await encodeEpisode(episode, channel, source, video, {
      signal,
      onCover: (value) => {
        cover = value;
      },
    });
    signal.throwIfAborted();
    let quality;
    const names = await packageDelivery(episode, channel, video, dir, {
      signal,
      media,
      cover,
      onQuality: (value) => {
        quality = value;
      },
    });
    await requireMediaSpace(home);
    signal.throwIfAborted();
    return json({
      id,
      revision,
      channel,
      approved: episode.outputs[channel].approved,
      manifestSha256: await fileHash(join(dir, "manifest.json"), signal),
      quality,
      dir,
      files: names.map((name) => join(dir, name)),
    });
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    throw error;
  }
}

function currentEpisode(id, revision) {
  const ep = readEpisode(id);
  if (ep.revision !== revision)
    throw Error("Episode changed. Read the latest revision with get_episode.");
  return ep;
}

// A repeated request reads the live store, so deleted episodes stay deleted.
function requested(id, revision) {
  try {
    return readEpisode(id, revision);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    throw Error(
      "The episode from this requestId is no longer available. Nothing was recreated.",
    );
  }
}

async function createDraft(tool, requestId, params, make) {
  const ref = await once(tool, requestId, params, async () => {
    const { id, revision } = await make();
    return { id, revision };
  });
  return episodePage(requested(ref.id, ref.revision));
}

// The arguments already describe the proposal. Log only its identity.
async function createProposal(tool, requestId, id, revision, input, propose) {
  const ref = await once(tool, requestId, { id, revision, ...input }, () => {
    const { id: proposalId, created } = propose(id, revision, input);
    return { proposalId, created };
  });
  requested(id, revision);
  const { proposalId, created } = ref;
  return json({ id, proposalId, revision, ...input, created });
}

export function registerEpisodeTools(
  server,
  { fetch = globalThis.fetch, env = process.env } = {},
) {
  server.registerTool(
    "get_episode_plan",
    {
      description:
        "Read opening candidates, speech findings and occupied calendar slots. Pass channel to check title and caption pace after trims. No account data or notes. Use calendarVersion to prepare private drafts.",
      inputSchema: z.strictObject({
        id,
        revision,
        channel: channel.optional(),
      }),
    },
    async ({ id, revision, channel }) => {
      const episode = currentEpisode(id, revision);
      const db = openWorkspace(home);
      try {
        const { starts, insufficient, silences, repeats } = await analyzeSpeech(
          {
            action: "read",
            episode,
            input: {},
            actor: { role: "editor", id: "mcp" },
            db,
            now: new Date().toISOString(),
          },
        );
        return json({
          ...readDraftPlan(db, episode),
          ...(channel && { pace: cutChecks(episode, channel) }),
          starts,
          insufficient,
          silences: silences.slice(0, 20),
          repeats: repeats.slice(0, 20),
        });
      } finally {
        db.close();
      }
    },
  );
  server.registerTool(
    "plan_episode_drafts",
    {
      description:
        "Add 1–4 private calendar drafts atomically. Read get_episode_plan first. Use one entry per channel, YYYY-MM-DDTHH:mm and IANA timeZone. For ambiguous local times supply offsetMinutes. No accounts, permissions, uploads or reminders.",
      inputSchema: z.strictObject({
        id,
        revision,
        calendarVersion: revision,
        entries: draftEntriesSchema,
      }),
    },
    ({ id, revision, calendarVersion, entries }) => {
      const db = openWorkspace(home);
      try {
        const episode = currentEpisode(id, revision);
        return json(
          appendDrafts(
            db,
            episode,
            { version: calendarVersion, revision, entries },
            new Date().toISOString(),
          ),
        );
      } finally {
        db.close();
      }
    },
  );
  server.registerTool(
    "list_episodes",
    {
      description:
        "List local episodes newest first. Import footage in the browser. Pass nextOffset as offset for the next page.",
      inputSchema: z.strictObject({ offset: z.int().nonnegative().optional() }),
    },
    ({ offset = 0 }) => {
      const all = listEpisodes();
      const episodes = all.slice(offset, offset + 50);
      const next = offset + episodes.length;
      return json({ episodes, nextOffset: next < all.length ? next : null });
    },
  );
  server.registerTool(
    "get_episode",
    {
      description:
        "Read a local episode (latest unless revision is specified). Cuts and cues use absolute 30 fps source frames [start,end). Pass nextCueOffset as cueOffset at the same revision for more cues. Waveform omitted.",
      inputSchema: z.strictObject({
        id,
        revision: revision.optional(),
        cueOffset: z.int().nonnegative().optional(),
        includeProposals: z.boolean().optional(),
      }),
    },
    ({ id, revision, cueOffset, includeProposals }) =>
      episodePage(readEpisode(id, revision), cueOffset, includeProposals),
  );
  server.registerTool(
    "list_director_skills",
    {
      description:
        "List local creative directions, shot functions and two sample openings. Read only. No account or model required.",
      inputSchema: z.strictObject({
        language: z.enum(languages).default("en"),
      }),
    },
    ({ language }) =>
      json({
        fps: 30,
        seconds: lengths,
        skills: skillNames.map((skill) => {
          const {
            name,
            idea,
            rule,
            ruleEs,
            look,
            presentation,
            soundtrack,
            shots,
          } = directions[skill];
          return {
            skill,
            name,
            idea,
            rule: language === "es" ? ruleEs : rule,
            look,
            presentation,
            soundtrack,
            roles: shots.map(([role]) => role),
            example: examples(skill, language, 8),
          };
        }),
      }),
  );
  // Only an explicit desktop tool call can reach the fixed Ollama listener.
  // Ordinary planning, listing skills and opening projects stay offline.
  if (env.VC_SELF_HOST !== "1") {
    server.registerTool(
      "list_local_script_models",
      {
        description:
          "List on-disk Ollama candidates on this desktop. No model download or generation. Use a returned id only if the creator wants a local writer.",
        inputSchema: z.strictObject({}),
      },
      async () => json({ models: await installed(fetch) }),
    );
    server.registerTool(
      "draft_local_script",
      {
        description:
          "Draft four captions, a second opening and shot notes with a selected local Ollama model. Pass modelId from list_local_script_models, skill, language, channel, seconds and brief. Optional proofread allows one local revision if checks flag issues. Returns copy, warnings and originalCopy when revised. No provider API, project write or publication. Review the text and pass copy to plan_director_cut.",
        inputSchema: localScriptSettings,
      },
      async (input) => {
        const draft = await localScript(fetch, input);
        const { warnings } = directorPlan({ ...input, copy: draft.copy });
        return json({ ...draft, warnings });
      },
    );
  }
  server.registerTool(
    "plan_director_cut",
    {
      description:
        "Plan a four-shot draft with a fixed A/B opening interval. Use a skill from list_director_skills. Omit copy for the sample, or provide four lines, openingB and optionally four camera directions. Optional brief checks figures. Pass only script to create_episode_from_script after review. Local, no model call or write.",
      inputSchema: z.strictObject({
        skill: z.enum(skillNames),
        channel: channel.optional(),
        language: z.enum(languages).optional(),
        seconds: z.union(lengths.map((n) => z.literal(n))).optional(),
        variant: z.enum(["A", "B"]).optional(),
        name: z.string().trim().min(1).max(80).optional(),
        brief: z.string().max(1600).optional(),
        copy: z
          .strictObject({
            lines: z.array(z.string().trim().min(1).max(120)).length(4),
            openingB: z.string().trim().min(1).max(120),
            shots: z
              .array(z.string().trim().min(1).max(200))
              .length(4)
              .optional(),
          })
          .optional(),
      }),
    },
    (input) => {
      const plan = directorPlan(input);
      return json({ ...plan, footagePrompt: footagePrompt(plan, input.brief) });
    },
  );
  server.registerTool(
    "list_film_templates",
    {
      description:
        "Inspect six original local films, their categories, editable lines and exact shot intervals. Read only.",
      inputSchema: z.strictObject({}),
    },
    () =>
      json({
        fps: 30,
        films: Object.entries(films).map(
          ([
            film,
            { name, category, description, presentation, shots, score, cues },
          ]) => ({
            film,
            name,
            category,
            description,
            presentation,
            shots,
            score,
            cues,
            variantB: filmScript(film, "B").map((cue) => cue.text),
          }),
        ),
      }),
  );
  server.registerTool(
    "plan_film_cut",
    {
      description:
        "Read-only. Build a local shot list for 1–20 on-screen lines. Choose film explicitly or suggest it from Spanish or English vocabulary. Review the shots, shorten long lines listed in warningLines, then pass script to create_episode_from_script. No project is created.",
      inputSchema: z.strictObject({
        film: z.enum(Object.keys(films)).optional(),
        lines: z.array(z.string().trim().min(1).max(240)).min(1).max(20),
      }),
    },
    ({ lines, film }) => json(planFilmCut(lines, film)),
  );
  server.registerTool(
    "create_episode_from_film",
    {
      description:
        "Create a separate local draft from a film template. Choose variant A or B. Optionally replace all lines in shot order and choose a text layout. Preserves camera framing, score and shot timing. Preview first, middle and last frames.",
      inputSchema: filmInput.extend({ requestId }),
    },
    ({ requestId, ...input }) =>
      createDraft(
        "create_episode_from_film",
        requestId,
        { variant: "A", ...input },
        () => makeFilm(input),
      ),
  );
  server.registerTool(
    "create_episode_from_script",
    {
      description:
        "Create a separate local draft from 1–20 scenes using bundled clips. Choose a film style with presentation. For a film, set take to the zero-based shot index from list_film_templates to fit the complete shot to duration. Omit take to play at normal speed from offset. Use framing match only with the four registered shots returned by plan_director_cut. Text is editable timed overlay copy, not speech. Durations are 30 fps frames. No existing project changes. Preview first, middle and last frames before handing off.",
      inputSchema: z.strictObject({
        name: z.string().trim().min(1).max(80),
        presentation: z.enum(sceneLayouts).optional(),
        alternateOpening: z
          .string()
          .trim()
          .min(1)
          .max(120)
          .optional()
          .describe(
            "Keep a second first caption as the previous draft revision for interval comparison.",
          ),
        soundtrack: z
          .enum(trackIds)
          .optional()
          .describe(
            "Replace clip audio with a continuous score. Director arrangements are 8, 12 or 15 seconds. The score loops to fill longer cuts.",
          ),
        scoreDb: z
          .number()
          .min(-36)
          .max(0)
          .optional()
          .describe("Gain for a selected score in dB. Defaults to 0."),
        scenes: z
          .array(
            z.strictObject({
              text: z.string().trim().min(1).max(240),
              duration: z.int().min(15).max(18000),
              visual: z.enum(studyIds),
              offset: z.int().min(0).max(239).optional(),
              take: z.int().min(0).max(3).optional(),
              framing: z.enum(["fill", "fit", "match"]).optional(),
              sound: z.boolean().optional(),
            }),
          )
          .min(1)
          .max(20),
        requestId,
      }),
    },
    ({ requestId, ...input }) => {
      const board = { ...input, rightsConfirmed: false };
      return createDraft(
        "create_episode_from_script",
        requestId,
        // Spelling out a default does not make a different request.
        requestId && boardSchema.parse(board),
        () => makeEpisode(board),
      );
    },
  );
  server.registerTool(
    "propose_episode_variant",
    {
      description:
        "Propose edits to ONE destination's framing, title path, on-screen text style, post or independent source range without changing the saved cut. Set allowDurationChange only for an explicitly requested duration change. Respects frame protections. A person reviews in the studio.",
      inputSchema: adaptationRequest
        .omit({ kind: true })
        .extend({ id, revision, requestId }),
    },
    ({ id, revision, requestId, ...options }) =>
      createProposal(
        "propose_episode_variant",
        requestId,
        id,
        revision,
        { kind: "adaptation", ...options },
        proposeAdaptation,
      ),
  );
  server.registerTool(
    "compare_episode",
    {
      description:
        "Compare one channel between revisions or against a pending proposal at its base revision. Returns source-frame spans, duration, moved or removed footage, picture and audio changes. Request get_episode with includeProposals to see recent pending IDs.",
      inputSchema: z.strictObject({
        id,
        channel,
        revision,
        from: revision.optional(),
        proposalId: id.optional(),
      }),
    },
    ({ id, channel, revision, from, proposalId }) => {
      if ((from === undefined) === !proposalId)
        throw Error("Choose either from or proposalId.");
      const base = readEpisode(id, from ?? revision);
      const proposal = proposalId && readProposal(id, proposalId);
      if (proposal && proposal.channel !== channel)
        throw Error("Choose the proposal's destination.");
      const next = proposal
        ? proposedEpisode(base, proposal)
        : readEpisode(id, revision);
      return json({
        id,
        channel,
        from: base.revision,
        revision,
        ...(proposalId ? { proposalId } : {}),
        beforeFrames: duration(base, channel),
        afterFrames: duration(next, channel),
        ...reviewChanges(base, next, channel),
        transitions: cutTransitions(base, next, channel),
      });
    },
  );
  server.registerTool(
    "edit_episode",
    {
      description:
        "Atomically edit drafts at the latest get_episode revision. titleFrames and keys[].frame use the 30 fps output clock after skips. A keys array replaces the title path, with normalized x, y, opacity, scale 0.25–2 and outgoing cubic easing curve [x1,y1,x2,y2]. Optional path [x1,y1,x2,y2] gives spatial handles in normalized image coordinates. Read protections first. A captions operation replaces ALL cues, including those on other pages. Only people can approve in the browser.",
      inputSchema: z.strictObject({
        id,
        revision,
        operations: z.array(agentOperation).min(1).max(300),
      }),
    },
    ({ id, revision, operations }) =>
      episodePage(editEpisode(id, revision, operations)),
  );
  server.registerTool(
    "propose_episode_title",
    {
      description:
        "Create a pending title or Bézier path variant on a draft or approved output. Never edits the episode. Set limit to the exclusive end in frames relative to the selected cut start. Use the returned proposalId with preview_episode_frame. A person reviews in the studio.",
      inputSchema: z.strictObject({
        id,
        revision,
        channel,
        changes: z.strictObject({
          keys: titleKeysSchema.optional(),
          title: z.string().max(120).optional(),
          x: z.number().min(0).max(1).optional(),
          y: z.number().min(0).max(1).optional(),
          titleFrames: z.int().min(0).max(18000).optional(),
        }),
        reason: z.string().trim().min(1).max(300),
        limit: z.int().min(1).max(18000),
        requestId,
      }),
    },
    ({ id, revision, requestId, ...input }) =>
      createProposal(
        "propose_episode_title",
        requestId,
        id,
        revision,
        input,
        proposeTitle,
      ),
  );
  server.registerTool(
    "preview_episode_frame",
    {
      description:
        "Preview a channel as PNG at an absolute zero-based source frame (30 fps). Defaults to the latest revision. Supply proposalId and its base revision to inspect a pending variant. Large images are scaled down.",
      inputSchema: z.strictObject({
        id,
        revision: revision.optional(),
        channel,
        frame: z.int().min(0).max(17999),
        proposalId: id.optional(),
      }),
    },
    preview,
  );
  server.registerTool(
    "export_episode",
    {
      description:
        "Render one channel at the current revision to a fresh local directory. Returns file paths, review status and quality checks on the final MP4. Does not approve or publish.",
      inputSchema: z.strictObject({ id, revision, channel }),
    },
    exportChannel,
  );
}
