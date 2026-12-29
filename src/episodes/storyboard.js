import { trackIds, tracks } from "../../studio/episodes/scores.js";
import { matchWindow } from "../../studio/episodes/match.js";
import { libraryPlan } from "./stock-plan.js";
import { sceneLayouts, sceneStyle } from "../../studio/episodes/looks.js";
import {
  assemblyFocusX,
  films,
  takeTiming,
} from "../../studio/episodes/films.js";
import { studyIds } from "../../studio/episodes/studies.js";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { home, root } from "../state.js";
import { requireMediaSpace } from "../workspace/capacity.js";
import {
  createEpisode,
  initializeDraft,
  episodeDir,
  readEpisode,
} from "./store.js";
import { prepareMedia } from "./media.js";
import { rememberMedia } from "./recover.js";

const run = promisify(execFile);
const stock = z.enum(studyIds);
const footage = z.strictObject({
  id: z.uuid().lowercase(),
  revision: z.int().nonnegative(),
});
const scene = z
  .strictObject({
    text: z.string().trim().min(1).max(240),
    duration: z.int().min(15).max(18000),
    visual: z.union([stock, footage]),
    offset: z.int().min(0).max(17999).optional(),
    take: z.int().min(0).max(3).optional(),
    sound: z.boolean().default(true),
    framing: z.enum(["fill", "fit", "match"]).default("fill"),
  })
  .transform((item, ctx) => {
    try {
      const take = takeTiming(item);
      matchWindow(item);
      return { ...item, offset: take?.start ?? item.offset ?? 0 };
    } catch (error) {
      ctx.addIssue({ code: "custom", message: error.message, path: ["take"] });
      return z.NEVER;
    }
  });
export const boardSchema = z
  .strictObject({
    name: z.string().trim().min(1).max(80),
    scenes: z.array(scene).min(1).max(20),
    rightsConfirmed: z.boolean(),
    alternateOpening: z.string().trim().min(1).max(120).optional(),
    // "captions" keeps the picture clear: a lower line without a dimmed card.
    presentation: z.enum(["captions", ...sceneLayouts]).default("cards"),
    // Omitted: recordings that include a vertical take are assembled in 9:16.
    canvas: z.enum(["square", "portrait"]).optional(),
    soundtrack: z.enum(trackIds).optional(),
    scoreDb: z.number().min(-36).max(0).optional(),
    mixRecordings: z.boolean().default(false),
  })
  .refine(
    (value) => value.scenes.reduce((n, s) => n + s.duration, 0) <= 18000,
    "Keep the whole storyboard under ten minutes.",
  )
  .refine(
    (board) =>
      board.soundtrack || (!board.mixRecordings && board.scoreDb == null),
    "Choose a film score before changing the music mix.",
  )
  .refine(
    (value) =>
      value.rightsConfirmed ||
      value.scenes.every((s) => typeof s.visual === "string"),
    "Confirm that you can use the selected recordings and their sound.",
  )
  .refine(
    (value) =>
      value.canvas !== "portrait" ||
      value.scenes.some((s) => typeof s.visual !== "string"),
    "A vertical canvas needs at least one of your own recordings.",
  );

function recording(ref) {
  const snapshot = readEpisode(ref.id);
  if (snapshot.revision !== ref.revision)
    throw Object.assign(
      Error("A source episode changed. Review the storyboard again."),
      { httpStatus: 409 },
    );
  return snapshot.source;
}

// Use a fixed set of bundled movie names or a validated episode id. Never
// accept paths or filter fragments from a storyboard or a copied script.
function resolveVisual({ visual, duration, offset }) {
  if (typeof visual === "string") {
    return {
      path: join(root, "examples", visual + ".mp4"),
      start: offset % 240,
      loop: true,
      hasAudio: true,
    };
  }
  const source = recording(visual);
  if (offset + duration > source.frames)
    throw Error(
      "A scene extends past its recording. Shorten it or choose an earlier frame.",
    );
  return {
    path: join(episodeDir(visual.id), "source.mp4"),
    start: offset,
    loop: false,
    hasAudio: source.hasAudio,
    portrait: source.height > source.width,
  };
}

export function compileBoard(input) {
  const board = boardSchema.parse(input);
  let frame = 0;
  const cues = board.scenes.map(({ text, duration }) => {
    const start = frame;
    frame += duration;
    return { start, end: frame, text };
  });
  const clips = board.scenes.map(resolveVisual);
  // A square intermediate followed by the 9:16 destination crop would cut a
  // vertical take twice. Preserve it even beside a catalogue shot.
  const canvas =
    board.canvas ??
    (clips.some((clip) => clip.portrait) ? "portrait" : "square");
  return { ...board, canvas, cues, clips, frames: frame };
}

async function assemble(
  { scenes, clips, frames, canvas, soundtrack, scoreDb, mixRecordings },
  output,
) {
  const args = [
    "-v",
    "error",
    "-nostdin",
    "-xerror",
    "-filter_complex_threads",
    "2",
  ];
  const filters = [],
    order = [];
  const seconds = (n) => (n / 30).toFixed(8);
  const side = scenes.some((scene) => Object.hasOwn(films, scene.visual))
    ? 1920
    : 1080;
  const size = canvas === "portrait" ? "1080:1920" : side + ":" + side;
  // A music bed can accompany recordings only. Never stack two catalogue
  // soundtracks. An explicitly muted recording remains silent in the mix.
  const include = scenes.map(
    (s, i) =>
      s.sound &&
      clips[i].hasAudio &&
      (!soundtrack || (mixRecordings && typeof s.visual !== "string")),
  );
  const hasTrack = include.some(Boolean);
  scenes.forEach(({ duration, framing }, i) => {
    const { path, start, loop } = clips[i];
    const take = takeTiming(scenes[i]);
    const read = take?.length ?? duration;
    if (loop) args.push("-stream_loop", "-1");
    // Seek imported recordings at their native 30 fps. For a looping study
    // trim from the start to avoid seeking across an audio loop boundary.
    if (!loop && start) args.push("-ss", seconds(start));
    const skip = loop ? start : 0;
    args.push(
      "-threads",
      "1",
      "-protocol_whitelist",
      "file",
      "-t",
      seconds(skip + read + 2),
      "-f",
      "mov",
      "-i",
      path,
    );
    const focus = assemblyFocusX(scenes[i], canvas === "portrait");
    const crop = focus === 0.5 ? "" : `:(in_w-out_w)*${focus}:(in_h-out_h)/2`;
    const box = matchWindow(scenes[i]);
    // A black surround makes room for the original subject to travel
    // through the centred aperture. Match coordinates never come from text.
    const t = "(n/" + (read - 1) + ")";
    const shift = (origin, delta, arc = 0) =>
      `2*floor((704+${origin}+(${delta})*${t}+(${4 * arc})*${t}*(1-${t}))/2)`;
    const match = box
      ? `,pad=3328:3328:704:704:color=0x060811,crop=${box.size}:${box.size}:${shift(box.x, box.dx)}:${shift(box.y, box.dy, box.arc)}`
      : "";
    const scale =
      framing !== "fit"
        ? "scale=" +
          size +
          ":out_color_matrix=bt709:force_original_aspect_ratio=increase:force_divisible_by=2,crop=" +
          size +
          crop
        : "scale=" +
          size +
          ":out_color_matrix=bt709:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=" +
          size +
          ":(ow-iw)/2:(oh-ih)/2:color=0x080a10";
    // Each input frame has an exact integer PTS. Rounding up puts frame n
    // of the output on floor(n * sourceLength / duration), like takeFrame.
    // The final sample may need to hold beyond the demuxer end timestamp.
    const retime =
      read === duration
        ? ""
        : ",settb=1/" +
          30 * read +
          ",setpts=N*" +
          duration +
          ",fps=30:round=up,tpad=stop_mode=clone:stop=" +
          duration +
          ",trim=end_frame=" +
          duration;
    filters.push(
      "[" +
        i +
        ":v:0]fps=30,trim=start_frame=" +
        skip +
        ":end_frame=" +
        (skip + read) +
        match +
        retime +
        ",setpts=N/(30*TB)," +
        scale +
        ",setsar=1,format=yuv420p[v" +
        i +
        "]",
    );
    order.push("[v" + i + "]");
    if (hasTrack) {
      const samples = duration * 1600;
      // Bound the sound before stretching it. Two integer sample rates with
      // the same ratio as the frame counts also cover very slow takes without
      // rounding the rate. Only original take audio changes pitch and speed.
      const unit = Math.floor(48000 / Math.max(duration, read));
      const rate =
        read === duration
          ? ""
          : ":end_sample=" +
            (skip + read) * 1600 +
            ",asetpts=N/SR/TB,asetrate=" +
            read * unit +
            ",aresample=" +
            duration * unit +
            ",asetrate=48000,asetpts=N/SR/TB";
      const source = include[i]
        ? "[" +
          i +
          ":a:0]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,atrim=start_sample=" +
          skip * 1600 +
          rate +
          ",apad=whole_len=" +
          samples
        : "anullsrc=r=48000:cl=stereo";
      filters.push(
        source +
          ",atrim=end_sample=" +
          samples +
          ",asetpts=N/SR/TB,afade=in:ns=240,afade=out:ss=" +
          (samples - 240) +
          ":ns=240[a" +
          i +
          "]",
      );
      order.push("[a" + i + "]");
    }
  });
  filters.push(
    order.join("") +
      "concat=n=" +
      scenes.length +
      ":v=1:a=" +
      Number(hasTrack) +
      "[out]" +
      (hasTrack ? (soundtrack ? "[recordings]" : "[sound]") : ""),
  );
  // A finished Director arrangement is already mastered for its exact
  // duration. Copy it once through the entire cut, preserving its accents.
  const copyScore =
    tracks[soundtrack]?.skill &&
    !hasTrack &&
    !mixRecordings &&
    !scoreDb &&
    tracks[soundtrack].seconds * 30 === frames;
  if (soundtrack) {
    // Loop decoded PCM instead of the AAC file: priming and container padding
    // must not accumulate on each repeat. One source clock spans
    // all camera cuts. Apply gain before the short attack and release.
    args.push(
      "-protocol_whitelist",
      "file",
      "-i",
      join(root, "examples", tracks[soundtrack].file),
    );
  }
  if (soundtrack && !copyScore) {
    const samples = frames * 1600;
    const gain = scoreDb ?? (mixRecordings ? -18 : 0);
    const loopSamples = tracks[soundtrack].seconds * 48000;
    filters.push(
      "[" +
        scenes.length +
        ":a:0]aresample=48000,atrim=end_sample=" +
        loopSamples +
        "," +
        "asetpts=N/SR/TB,aloop=loop=-1:size=" +
        loopSamples +
        ",atrim=end_sample=" +
        samples +
        ",asetpts=N/SR/TB,volume=" +
        gain +
        "dB,afade=in:ns=240,afade=out:ss=" +
        (samples - 960) +
        ":ns=960" +
        (hasTrack ? "[bed]" : "[sound]"),
    );
    if (hasTrack)
      filters.push(
        "[recordings][bed]amix=inputs=2:duration=first:normalize=0," +
          "alimiter=limit=0.87:level=false:latency=true,atrim=end_sample=" +
          samples +
          ",asetpts=N/SR/TB[sound]",
      );
  }
  args.push("-filter_complex", filters.join(";"), "-map", "[out]");
  if (copyScore) args.push("-map", scenes.length + ":a:0", "-c:a", "copy");
  else if (hasTrack || soundtrack)
    args.push(
      "-map",
      "[sound]",
      "-c:a",
      "aac",
      ...(tracks[soundtrack]?.skill ? ["-aac_coder", "fast"] : []),
      "-b:a",
      "224k",
      "-ar",
      "48000",
      "-ac",
      "2",
    );
  args.push(
    "-t",
    seconds(frames),
    "-c:v",
    "libx264",
    "-threads",
    "4",
    "-preset",
    "veryfast",
    "-crf",
    "17",
    "-pix_fmt",
    "yuv420p",
    "-colorspace",
    "bt709",
    "-color_trc",
    "bt709",
    "-color_primaries",
    "bt709",
    "-r",
    "30",
    "-movflags",
    "+faststart",
    "-n",
    output,
  );
  try {
    await run("ffmpeg", args, { timeout: 900000, maxBuffer: 1024 * 1024 });
  } catch (error) {
    if (error.code === "ENOENT")
      throw Error("Install FFmpeg 7+ with ffprobe on PATH.");
    if (error.killed)
      throw Error(
        "The storyboard took too long to render. Try a shorter scene.",
      );
    throw Error(
      "Could not assemble the selected sources. Verify that every clip and its audio are available.",
      { cause: error },
    );
  }
}

export async function makeEpisode(input) {
  const plan = compileBoard(input);
  await requireMediaSpace(home);
  const id = randomUUID(),
    dir = episodeDir(id);
  const original = join(dir, "original.mp4");
  mkdirSync(dir, { mode: 0o700 });
  try {
    await assemble(plan, original);
    if (statSync(original).size > 1024 ** 3)
      throw Error("This composition exceeds 1 GiB. Try a shorter storyboard.");
    const assembly = libraryPlan(plan);
    const source = {
      name: "Storyboard.mp4",
      ...(assembly && { assembly }),
      ...(await prepareMedia(original, dir, { preserveMaster: true })),
    };
    if (source.frames !== plan.frames)
      throw Error("The assembled video does not match the scene timings.");
    await rememberMedia(id);
    await requireMediaSpace(home);
    for (const { visual } of plan.scenes)
      if (typeof visual !== "string") recording(visual);
    const ep = createEpisode(id, plan.name, source, plan.cues);
    // Each scene keeps its authored subject position. The wide destination
    // sees the full square width. Arbitrary recordings default to the centre.
    // A vertical master is shown whole in the landscape destination.
    const crops = plan.cues.flatMap(({ start, end }, index) => {
      const shot = plan.scenes[index];
      const film = shot.framing === "match" ? null : films[shot.visual];
      return film ? [{ start, end, focusX: film.focusX, focusY: 0.5 }] : [];
    });
    const post = plan.cues.map((c) => c.text).join("\n");
    return initializeDraft(
      ep,
      Object.keys(ep.outputs).map((channel) => ({
        type: "edit",
        channel,
        changes: {
          titleFrames: 0,
          captions: true,
          presentation: plan.presentation,
          ...(plan.canvas !== "portrait" && channel !== "x" && crops.length
            ? { shotCrops: crops }
            : {}),
          ...(channel === "x" && plan.canvas === "portrait"
            ? { fit: "contain" }
            : {}),
          post: channel === "x" && post.length > 280 ? plan.cues[0].text : post,
          style: sceneStyle(plan.presentation),
        },
      })),
      plan.alternateOpening,
    );
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
}
