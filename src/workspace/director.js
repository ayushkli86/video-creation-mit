import { z } from "zod";
import {
  directorPlan,
  lengths,
  footagePrompt,
  readCopy,
  writingPrompt,
} from "../../studio/episodes/director.js";
import {
  clockSettings,
  clipSettings,
  promptText,
  modelId,
  scriptSettings,
  localScriptSettings,
} from "../episodes/director-ingest.js";
import {
  fail,
  parse,
  confirmation,
  state,
  reconcile,
  paidRequest,
} from "./ai-budget.js";
import {
  pick,
  textModels,
  videoModels,
  publicModel,
  textRequest,
  sendText,
} from "./providers.js";
import { installed, localScript } from "./ollama.js";
import { generateFootage } from "./grok-video.js";

const read = z.strictObject({ seconds: clockSettings.seconds });
const script = scriptSettings.extend({ task: z.literal("script") });
const video = clipSettings.extend({
  task: z.literal("video"),
  brief: promptText,
  modelId,
  sound: z.boolean().default(true),
});

export async function handleDirector(
  ctx,
  { env = process.env, fetch = globalThis.fetch, delay } = {},
) {
  const { action, input, actor, now } = ctx;
  if (actor.role !== "owner")
    fail("Only the workspace owner can authorize model requests.", 403);
  const local = env.VC_SELF_HOST !== "1";
  if (action === "read") {
    const { seconds } = parse(read, input);
    const models = textModels(env, "script"),
      footage = videoModels(env, seconds);
    // Keep history reachable even if only shorter generations fit the limit.
    const currency =
      models[0] ??
      footage[0] ??
      videoModels(env, lengths[0])[0] ??
      textModels(env)[0];
    return {
      local,
      models: models.map(publicModel),
      videoModels: footage.map(publicModel),
      ...state(ctx, currency),
    };
  }
  if (action === "localModels" || action === "local") {
    if (!local)
      fail("Local models are only available on the desktop workspace.", 403);
    if (action === "localModels") {
      parse(z.strictObject({}), input);
      return { models: await installed(fetch) };
    }
    return localScript(fetch, parse(localScriptSettings, input));
  }
  if (local) fail("API calls are disabled on the desktop workspace.", 403);
  if (action === "reconcile") return reconcile(ctx, Date.parse(now));
  if (action !== "preflight" && action !== "confirm")
    fail("Unknown director action.");
  const schema = input?.task === "video" ? video : script;
  const quote = parse(
    action === "preflight" ? schema : schema.extend(confirmation),
    input,
  );
  const { task, channel, skill, language, seconds, modelId, brief } = quote;
  const models =
    task === "video" ? videoModels(env, seconds) : textModels(env, "script");
  if (!models.length)
    fail("No model is configured within this request limit.", 403);
  const config = pick(models, modelId);
  const context = { channel, skill, language, seconds };
  if (task === "video") {
    let plan;
    try {
      plan = directorPlan(quote);
    } catch {
      fail("Review the four shots and both openings.");
    }
    const body = {
      model: config.model,
      duration: seconds,
      aspect_ratio: channel === "x" ? "16:9" : "9:16",
      resolution: config.resolution,
      generate_audio: quote.sound,
      prompt: footagePrompt(plan, brief),
    };
    // Authorize both the outbound prompt and the exact local overlay. No
    // captions, files or project id are shared in the video request.
    const request = {
      task,
      context: {
        ...context,
        variant: quote.variant,
        copy: quote.copy,
        name: plan.script.name,
      },
      body,
    };
    return paidRequest(ctx, config, request, quote, (details) =>
      generateFootage(config, body, plan, details, { fetch, delay }),
    );
  }
  const request = textRequest(config, task, context, writingPrompt(quote));
  return paidRequest(ctx, config, request, quote, async (details) => {
    const { text, chargedMicros } = await sendText(
      config,
      request,
      details,
      fetch,
    );
    const copy = readCopy(text);
    return { chargedMicros, finish: () => ({ copy, model: config.model }) };
  });
}
