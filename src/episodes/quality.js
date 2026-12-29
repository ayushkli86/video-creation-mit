import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { cutChecks } from "../../studio/episodes/quality.js";

const exec = promisify(execFile);

// Read the final AAC and H.264 streams, after all trims and encoding. Static
// designs and dark establishing shots are valid, so these are review hints.
function inspect({ stdout, stderr }, expected, expectsAudio) {
  const frames = Number([...stdout.matchAll(/^frame=(\d+)/gm)].at(-1)?.[1]);
  if (!Number.isSafeInteger(frames) || frames < 1)
    throw Error("Frame count unavailable.");
  const flags = [];
  const frame = (s) =>
    Math.min(frames, Math.max(0, Math.round(Number(s) * 30)));
  if (frames !== expected) flags.push({ kind: "duration", expected });
  for (const [, start, end] of stderr.matchAll(
    /black_start:([\d.]+)\s+black_end:([\d.]+)/g,
  )) {
    flags.push({ kind: "black", start: frame(start), end: frame(end) });
  }
  let frozen;
  for (const [, edge, time] of stderr.matchAll(
    /lavfi\.freezedetect\.freeze_(start|end):\s*([\d.]+)/g,
  )) {
    if (edge === "start") frozen = frame(time);
    else if (frozen !== undefined) {
      flags.push({ kind: "still", start: frozen, end: frame(time) });
      frozen = undefined;
    }
  }
  if (frozen !== undefined)
    flags.push({ kind: "still", start: frozen, end: frames });
  const summary = stderr.slice(stderr.lastIndexOf("Summary:"));
  const peak = /True peak:\s+Peak:\s+(-inf|[-\d.]+) dB/.exec(summary)?.[1];
  const integrated = /Integrated loudness:\s+I:\s+([-\d.]+) LUFS/.exec(
    summary,
  )?.[1];
  let audio = null;
  if (peak != null && integrated != null) {
    const truePeakDb = peak === "-inf" ? null : Number(peak);
    const lufs = frames >= 12 ? Number(integrated) : null;
    audio = { lufs, truePeakDb };
    if (truePeakDb == null) flags.push({ kind: "silent" });
    else {
      if (truePeakDb > -1) flags.push({ kind: "headroom" });
      if (lufs !== null && lufs < -30) flags.push({ kind: "quiet" });
    }
  } else if (expectsAudio) flags.push({ kind: "missing-audio" });
  return {
    frames,
    audio,
    issueCount: flags.length,
    issues: flags.slice(0, 20),
  };
}

export async function inspectDelivery(episode, channel, path, signal) {
  const pace = cutChecks(episode, channel);
  try {
    const log = await exec(
      "ffmpeg",
      [
        "-nostdin",
        "-hide_banner",
        "-nostats",
        "-progress",
        "pipe:1",
        "-protocol_whitelist",
        "file",
        "-i",
        path,
        "-map",
        "0:v:0",
        "-map",
        "0:a:0?",
        "-vf",
        "scale=256:-2,blackdetect=d=0.25:pix_th=0.07:pic_th=0.99,freezedetect=n=-50dB:d=1.5",
        "-af",
        "ebur128=peak=true:framelog=verbose",
        "-f",
        "null",
        "-",
      ],
      {
        signal,
        timeout: 120_000,
        maxBuffer: 4 * 1024 * 1024,
        env: { ...process.env, LC_ALL: "C", AV_LOG_FORCE_NOCOLOR: "1" },
      },
    );
    return { pace, media: inspect(log, pace.frames, episode.source.hasAudio) };
  } catch {
    // Older FFmpeg builds may lack one of the analysis filters. A missing
    // measurement is never a clean bill of health or a failed delivery.
    signal?.throwIfAborted();
    return { pace, media: null };
  }
}
