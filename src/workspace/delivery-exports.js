// The workspace owns the render record. A client can name a job, never a path,
// a file size, an approval identity or an alleged digest of its own.
import { lstatSync } from "node:fs";
import { readEpisode } from "../episodes/store.js";
import {
  deliveries,
  deliveryFile,
  findDelivery,
  verifyExport,
} from "../episodes/jobs.js";
import { contentHash } from "./delivery-identity.js";

function eligible(episode, job, channel, snapshot) {
  return (
    job.manifests?.[channel] &&
    job.channels.includes(channel) &&
    contentHash(snapshot, channel) === contentHash(episode, channel)
  );
}

export function exportChoices(episode) {
  const versions = new Map([[episode.revision, episode]]);
  const rows = [];
  for (const job of deliveries(episode.id)) {
    if (job.status !== "complete" || !job.manifests) continue;
    try {
      if (!versions.has(job.revision))
        versions.set(job.revision, readEpisode(episode.id, job.revision));
      for (const channel of job.channels) {
        if (eligible(episode, job, channel, versions.get(job.revision)))
          rows.push({
            jobId: job.id,
            channel,
            revision: job.revision,
            created: job.created,
            manifestSha256: job.manifests[channel],
          });
      }
    } catch {
      // An unreadable historical export is never offered as a verified file.
    }
  }
  return rows;
}

export async function resolveExport(episode, channel, jobId) {
  const { id } = episode;
  const job = findDelivery(id, jobId);
  if (!eligible(episode, job, channel, readEpisode(id, job.revision)))
    throw Error(
      "This export belongs to another cut. Export the reviewed version first.",
    );
  const { videoSha256, manifestSha256 } = await verifyExport(
    id,
    jobId,
    channel,
  );
  const bytes = lstatSync(deliveryFile(id, jobId, channel, "video.mp4")).size;
  if (readEpisode(id).revision !== episode.revision)
    throw Object.assign(
      Error("Episode changed during file verification. Review it again."),
      { httpStatus: 409 },
    );
  return { jobId, manifestSha256, videoSha256, bytes, revision: job.revision };
}
