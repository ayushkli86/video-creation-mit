import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join, dirname } from "node:path";
import { rmSync, writeFileSync, statSync } from "node:fs";
import { z } from "zod";
import { episodeDir, readEpisode } from "./store.js";
import { ingest } from "./ingest.js";
import {
  prepareVoice,
  bedEnvelope,
  controlsPerSecond,
  samplesPerFrame,
} from "../../studio/episodes/voice-track.js";

const run = promisify(execFile);
const integer = z
  .string()
  .regex(/^-?\d+$/)
  .transform(Number)
  .pipe(z.int());
const options = z.strictObject({
  revision: integer.pipe(z.int().nonnegative()),
  start: integer.pipe(z.int().min(0).max(17999)),
  bed: z.enum(["constant", "duck", "mute"]),
  level: integer.pipe(z.int().min(-36).max(0)),
  rights: z.literal("confirmed"),
});

function error(message, httpStatus = 400) {
  throw Object.assign(Error(message), { httpStatus });
}

// Require precisely sized signed 16-bit mono PCM. Never let a browser supply
// paths or filter expressions to FFmpeg.
async function receive(req, frames) {
  const size = Number(req.headers["content-length"]);
  if (!Number.isSafeInteger(size) || size % 2 || size < 2 * samplesPerFrame)
    error("Provide a voice track at 48 kHz.");
  if (size > frames * 2 * samplesPerFrame)
    error(
      "The voice extends past the source. Start earlier or use a shorter recording.",
      413,
    );
  const bytes = Buffer.alloc(size);
  let offset = 0;
  for await (const chunk of req) {
    if (offset + chunk.length > size)
      error("Unexpected voice track size.", 413);
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  if (offset !== size) error("Incomplete voice track.");
  return new Int16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2);
}

async function mix(ep, file, voice, curve, settings) {
  const { start, bed } = settings;
  const samples = ep.source.frames * samplesPerFrame;
  const source = join(episodeDir(ep.id), "source.mp4");
  const dry = join(dirname(file), "voice.pcm");
  const control = join(dirname(file), "gain.f32");
  const background = bed !== "mute" && ep.source.hasAudio;
  const filters = [
    "[1:a]pan=stereo|c0=c0|c1=c0,adelay=" +
      start * samplesPerFrame +
      "S:all=1,apad=whole_len=" +
      samples +
      ",atrim=end_sample=" +
      samples +
      ",asetpts=N/SR/TB[narrator]",
  ];
  const args = [
    "-v",
    "error",
    "-nostdin",
    "-xerror",
    "-protocol_whitelist",
    "file",
    "-f",
    "mov",
    "-i",
    source,
    "-f",
    "s16le",
    "-ar",
    "48000",
    "-ac",
    "1",
    "-i",
    dry,
  ];
  try {
    writeFileSync(dry, voice, { flag: "wx", mode: 0o600 });
    if (background) {
      writeFileSync(control, curve, { flag: "wx", mode: 0o600 });
      args.push(
        "-f",
        "f32le",
        "-ar",
        String(controlsPerSecond),
        "-ac",
        "1",
        "-i",
        control,
      );
      filters.push(
        "[2:a]aresample=48000,pan=stereo|c0=c0|c1=c0,apad=whole_len=" +
          samples +
          "[gain]",
        "[0:a:0]aresample=48000,aformat=channel_layouts=stereo,asetpts=N/SR/TB,apad=whole_len=" +
          samples +
          ",atrim=end_sample=" +
          samples +
          "[original]",
        "[original][gain]amultiply[bed]",
        "[narrator][bed]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.86:level=false:latency=true,apad=whole_len=" +
          samples +
          ",atrim=end_sample=" +
          samples +
          "[mix]",
      );
    }
    await run(
      "ffmpeg",
      args.concat([
        "-filter_complex",
        filters.join(";"),
        "-map",
        "0:v:0",
        "-map",
        background ? "[mix]" : "[narrator]",
        "-c:v",
        "copy",
        "-c:a",
        "aac",
        "-b:a",
        "224k",
        "-movflags",
        "+faststart",
        "-n",
        file,
      ]),
      { timeout: 180000 },
    );
    if (statSync(file).size > 1024 ** 3)
      error("Mixed recording exceeds 1 GiB.");
  } catch (cause) {
    if (cause.httpStatus) throw cause;
    throw Error(
      "The audio mix failed. Check the original video and try again.",
      { cause },
    );
  } finally {
    rmSync(dry, { force: true });
    rmSync(control, { force: true });
  }
}

export async function narrate(req, id, params) {
  const settings = options.parse(Object.fromEntries(params));
  const { revision, start } = settings;
  const check = () => {
    const ep = readEpisode(id);
    if (ep.revision !== revision)
      error(
        "Episode changed. Review the latest revision and realign your voice.",
        409,
      );
    return ep;
  };
  const ep = check();
  if (start >= ep.source.frames) error("Choose a start within the source.");
  const pcm = await receive(req, ep.source.frames - start);
  const { voice, activity } = prepareVoice(pcm);
  const curve = bedEnvelope(activity, ep.source.frames, settings);
  const { starts, opening, end, skips } = ep;
  const content = {
    name: ep.name.slice(0, 68).toWellFormed().trimEnd() + " · Voiceover",
    cues: ep.cues,
    edits: [
      { type: "cut", starts, opening, end, ...(skips && { skips }) },
      ...Object.entries(ep.outputs).map(
        ([channel, { approved, approval, ...changes }]) => ({
          type: "edit",
          channel,
          changes,
        }),
      ),
    ],
  };
  // No permission, approval, lock, raw audio or source reference follows the
  // new mix. A stock assembly would lose the narration on remix, so omit it.
  return ingest(
    "Voiceover.mp4",
    (file) => mix(ep, file, voice, curve, settings),
    content,
    {
      preserveMaster: true,
      validateSource(source) {
        check();
        if (
          source.frames !== ep.source.frames ||
          source.width !== ep.source.width ||
          source.height !== ep.source.height ||
          !source.hasAudio
        )
          error("The new mix does not match the source timing or dimensions.");
      },
    },
  );
}
