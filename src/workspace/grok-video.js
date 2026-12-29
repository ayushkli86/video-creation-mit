import { createWriteStream, rmSync } from "node:fs";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { setTimeout as wait } from "node:timers/promises";
import { z } from "zod";
import { importDirection } from "../episodes/director-ingest.js";
import { keepVideoOnly } from "../episodes/media.js";
import { actualCharge } from "./providers.js";

const endpoint = "https://api.grok.com/v1/videos/";
const maxDownload = 128 * 1024 * 1024;

async function download(fetch, path, source) {
  const url = new URL(source);
  if (
    url.origin !== "https://vidgen.x.ai" ||
    url.username ||
    url.password ||
    !url.pathname.endsWith(".mp4")
  )
    throw Error("Unexpected media location");
  // The download is a separate, unauthenticated request. Signed URLs never
  // reach the browser or the job ledger. No redirects on either connection.
  const file = await fetch(url.href, {
    redirect: "error",
    signal: AbortSignal.timeout(60000),
  });
  if (
    !file.ok ||
    file.redirected ||
    !file.body ||
    Number(file.headers.get("content-length")) > maxDownload
  )
    throw Error("Missing or oversized media");
  let bytes = 0;
  const limit = new Transform({
    transform(chunk, _, next) {
      bytes += chunk.length;
      if (bytes > maxDownload) return next(Error("Video is too large"));
      next(null, chunk);
    },
  });
  await pipeline(
    file.body,
    limit,
    createWriteStream(path, { flags: "wx", mode: 0o600 }),
  );
}

export async function generateFootage(
  config,
  body,
  plan,
  details,
  { fetch, delay = wait },
) {
  const signal = AbortSignal.timeout(600000);
  async function call(path, payload) {
    const response = await fetch(endpoint + path, {
      redirect: "error",
      signal,
      headers: {
        authorization: "Bearer " + config.key,
        "content-type": "application/json",
      },
      ...(payload && { method: "POST", body: JSON.stringify(payload) }),
    });
    if (!response.ok || response.redirected)
      throw Error("Video request failed");
    return response.json();
  }
  // Start one billable generation. Only status reads may repeat.
  const job = await call("generations", body);
  details.requestId = z.uuid().parse(job.request_id);
  for (let n = 0; n < 200; n++) {
    await delay(3000, undefined, { signal });
    const result = await call(details.requestId);
    if (result.status === "pending") continue;
    const { video, model, usage } = result;
    if (
      result.status !== "done" ||
      result.error ||
      model !== config.model ||
      video?.respect_moderation !== true ||
      video.duration !== body.duration
    )
      throw Error("Invalid generation");
    const chargedMicros = actualCharge(usage, config);
    const episode = await importDirection(plan, async (path) => {
      if (body.generate_audio) return download(fetch, path, video.url);
      const source = path + ".received.mp4";
      await download(fetch, source, video.url);
      try {
        await keepVideoOnly(source, path);
      } finally {
        rmSync(source, { force: true });
      }
    });
    return {
      chargedMicros,
      finish: () => ({ episodeId: episode.id, revision: episode.revision }),
    };
  }
  throw Error("Video generation timed out");
}
