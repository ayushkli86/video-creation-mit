import { execFile } from "node:child_process";
import { inspectDelivery } from "./quality.js";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { toSrt } from "../../studio/episodes/captions.js";
import { frameMap, payloadFiles, payloadHashes } from "./proof.js";
import pkg from "../../package.json" with { type: "json" };
import { cutCues, keptSpans, duration } from "../../studio/episodes/cut.js";
const exec = promisify(execFile);
const FILES = [...payloadFiles, "manifest.json"];

export async function packageDelivery(
  episode,
  channel,
  videoPath,
  dir,
  { signal, onQuality, media, cover } = {},
) {
  const output = episode.outputs?.[channel];
  if (!output) throw Error("Unknown channel.");
  if (!existsSync(videoPath)) throw Error("Missing delivery video.");
  const spans = keptSpans(episode, channel);
  const start = spans[0]?.start,
    end = spans.at(-1)?.end,
    frames = duration(episode, channel);
  if (!(end > start)) throw Error("Empty trim.");
  if (cover) writeFileSync(join(dir, "cover.jpg"), cover);
  else
    await exec(
      "ffmpeg",
      [
        "-y",
        "-v",
        "error",
        "-nostdin",
        "-i",
        videoPath,
        "-frames:v",
        "1",
        "-q:v",
        "2",
        join(dir, "cover.jpg"),
      ],
      { signal },
    );
  const quality = await inspectDelivery(episode, channel, videoPath, signal);
  onQuality?.(quality);
  writeFileSync(
    join(dir, "captions.srt"),
    toSrt(cutCues(episode, channel), 0, frames),
    "utf8",
  );
  writeFileSync(join(dir, "post.txt"), output.post ?? "", "utf8");
  const { stdout } = await exec("ffmpeg", ["-version"], { signal });
  const evidence = {
    version: 1,
    renderer: {
      app: pkg.version,
      node: process.versions.node,
      ffmpeg: /^ffmpeg version ([\w.+-]+)/.exec(stdout)?.[1] ?? "unknown",
    },
    sourceSha256: media?.sourceSha256 ?? null,
    originalSha256: media?.originalSha256 ?? null,
    sha256: await payloadHashes(dir, signal),
    ...frameMap(spans, episode.protections?.[channel]),
    // Keep individual reviewer names inside the workspace.
    approval:
      output.approved && output.approval
        ? { revision: output.approval.revision, at: output.approval.at }
        : null,
  };
  writeFileSync(
    join(dir, "manifest.json"),
    JSON.stringify(
      {
        revision: episode.revision,
        id: episode.id,
        name: episode.name,
        channel,
        trim: {
          start,
          end,
          frames,
          fps: 30,
          ...(spans.length > 1 ? { spans } : {}),
        },
        output: {
          title: output.title,
          post: output.post ?? "",
          titleFrames: output.titleFrames,
          x: output.x,
          y: output.y,
          fit: output.fit,
          focusX: output.focusX,
          focusY: output.focusY,
          shotCrops: output.shotCrops,
          captions: output.captions,
          presentation: output.presentation,
          approved: output.approved,
          keys: output.keys,
          style: output.style,
          range: output.range,
        },
        quality,
        evidence,
        files: FILES,
      },
      null,
      2,
    ) + "\n",
  );
  return FILES.slice();
}
