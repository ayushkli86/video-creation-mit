import { z } from "zod";
import { fail } from "./ai-budget.js";

const million = 1_000_000;
const textSpec = z.strictObject({
  provider: z.enum(["openai", "anthropic", "xai"]),
  model: z.string().regex(/^[a-z0-9][a-z0-9.-]{1,79}$/),
  input: z.string(),
  output: z.string(),
});
const videoSpec = z.strictObject({
  model: z.enum(["grok-imagine-video-1.5", "grok-imagine-video-1.5-lite"]),
  resolution: z.enum(["480p", "720p", "1080p"]),
  perSecond: z.string(),
});

function dollars(value) {
  if (
    typeof value !== "string" ||
    !/^(0|[1-9]\d{0,5})(\.\d{1,6})?$/.test(value)
  )
    return 0;
  const [whole, fraction = ""] = value.split(".");
  return Number(whole) * million + Number(fraction.padEnd(6, "0"));
}

function cost(rates, input, output) {
  return Math.ceil((rates.input * input + rates.output * output) / million);
}

// An invalid catalogue disables that group. Never switch to a different
// paid provider after an error, a removed key or an expired preflight.
function catalogue(raw, schema) {
  try {
    const rows = z.array(schema).min(1).max(16).parse(JSON.parse(raw));
    if (
      new Set(rows.map((r) => [r.provider, r.model, r.resolution].join(":")))
        .size !== rows.length
    )
      return [];
    return rows;
  } catch {
    return [];
  }
}

function configured(env, spec, provider, rates, maximumMicros, extra) {
  const key = env["VC_AI_" + provider.toUpperCase() + "_API_KEY"];
  const limitMicros = dollars(env.VC_AI_BUDGET_USD);
  if (
    !limitMicros ||
    !Number.isSafeInteger(maximumMicros) ||
    maximumMicros <= 0 ||
    !Object.values(rates).every((n) => n > 0) ||
    maximumMicros > dollars(env.VC_AI_MAX_JOB_USD) ||
    typeof key !== "string" ||
    !/^[!-~]{1,512}$/.test(key)
  )
    return;
  const { model } = spec;
  return {
    id: [provider, model, ...(spec.resolution ? [spec.resolution] : [])].join(
      ":",
    ),
    provider,
    model,
    rates,
    maximumMicros,
    limitMicros,
    key,
    ...extra,
  };
}

export function textModels(env, task = "edit") {
  if (env.VC_AI_ENABLED !== "1" || env.VC_SELF_HOST !== "1") return [];
  const specs = catalogue(
    env.VC_AI_MODELS ||
      JSON.stringify([
        {
          provider: env.VC_AI_PROVIDER,
          model: env.VC_AI_MODEL,
          input: env.VC_AI_INPUT_USD_PER_MILLION,
          output: env.VC_AI_OUTPUT_USD_PER_MILLION,
        },
      ]),
    textSpec,
  );
  const inputLimit = task === "script" ? 4096 : 2000,
    outputLimit = task === "script" ? 1200 : 250;
  return specs
    .map((spec) => {
      const { provider, model } = spec;
      const prefix = { openai: "gpt-", anthropic: "claude-", xai: "grok-" }[
        provider
      ];
      if (!model.startsWith(prefix) || model.startsWith("grok-imagine-"))
        return;
      const rates = {
        input: dollars(spec.input),
        output: dollars(spec.output),
      };
      return configured(
        env,
        spec,
        provider,
        rates,
        cost(rates, inputLimit, outputLimit),
        { inputLimit, outputLimit },
      );
    })
    .filter(Boolean);
}

export function videoModels(env, seconds) {
  if (
    env.VC_AI_ENABLED !== "1" ||
    env.VC_SELF_HOST !== "1" ||
    !env.VC_VIDEO_MODELS
  )
    return [];
  return catalogue(env.VC_VIDEO_MODELS, videoSpec)
    .map((spec) => {
      const perSecond = dollars(spec.perSecond);
      return configured(env, spec, "xai", { perSecond }, perSecond * seconds, {
        resolution: spec.resolution,
      });
    })
    .filter(Boolean);
}

export function publicModel({
  id,
  model,
  provider,
  maximumMicros,
  rates,
  resolution,
}) {
  return {
    id,
    model,
    provider,
    maximumMicros,
    rates,
    ...(resolution && { resolution }),
  };
}

export function pick(models, id) {
  const model =
    id === undefined && models.length === 1
      ? models[0]
      : models.find((m) => m.id === id);
  if (!model)
    fail("Choose an available AI model and review the request again.", 409);
  return model;
}

export function textRequest(config, task, context, { instructions, input }) {
  const { provider, model, inputLimit, outputLimit } = config;
  const body =
    provider === "anthropic"
      ? {
          model,
          system: instructions,
          messages: [{ role: "user", content: input }],
          max_tokens: outputLimit,
        }
      : {
          model,
          instructions,
          input,
          max_output_tokens: outputLimit,
          store: false,
        };
  const inputBytes = Buffer.byteLength(JSON.stringify(body));
  if (inputBytes + 512 > inputLimit)
    fail("Select less text to stay within the input limit.");
  return { task, context, body, inputBytes, inputLimit, outputLimit };
}

// Grok returns 10^10 ticks per dollar. Round up to a ledger microdollar.
export function actualCharge(usage, config) {
  const ticks = usage?.cost_in_usd_ticks;
  if (
    !Number.isSafeInteger(ticks) ||
    ticks < 0 ||
    Math.ceil(ticks / 10000) > config.maximumMicros
  )
    throw Error("Unverified charge");
  return Math.ceil(ticks / 10000);
}

const endpoints = {
  openai: "https://api.openai.com/v1/responses",
  anthropic: "https://api.anthropic.com/v1/messages",
  xai: "https://api.grok.com/v1/responses",
};
export async function sendText(config, request, details, fetch) {
  const responses = config.provider !== "anthropic",
    grok = config.provider === "xai";
  const auth = responses
    ? { authorization: "Bearer " + config.key }
    : { "x-api-key": config.key, "anthropic-version": "2023-06-01" };
  const response = await fetch(endpoints[config.provider], {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(request.task === "script" ? 90000 : 30000),
    headers: { "content-type": "application/json", ...auth },
    body: JSON.stringify(request.body),
  });
  const requestId = response.headers?.get(
    responses ? "x-request-id" : "request-id",
  );
  if (
    requestId &&
    /^(req_[a-zA-Z0-9_-]{1,100}|[a-f0-9-]{32,36})$/.test(requestId)
  )
    details.requestId = requestId;
  if (!response.ok || response.redirected) throw Error("Request failed");
  const data = await response.json();
  if (
    typeof data?.id === "string" &&
    (grok
      ? /^(?:resp_[\w-]{1,100}|[a-f0-9-]{36})$/i
      : responses
        ? /^resp_[\w-]{1,100}$/
        : /^msg_[\w-]{1,100}$/
    ).test(data.id)
  )
    details.responseId = data.id;
  const usage = data?.usage,
    input = usage?.input_tokens,
    output = usage?.output_tokens;
  if (
    !Number.isSafeInteger(input) ||
    input < 1 ||
    input > config.inputLimit ||
    !Number.isSafeInteger(output) ||
    output < 1 ||
    output > config.outputLimit ||
    (usage.total_tokens !== undefined &&
      usage.total_tokens !== input + output) ||
    (usage.server_tool_use &&
      Object.values(usage.server_tool_use).some((n) => n !== 0)) ||
    usage.num_server_side_tools_used ||
    (!grok && usage.input_tokens_details?.cached_tokens) ||
    usage.cache_creation_input_tokens ||
    usage.cache_read_input_tokens ||
    (responses &&
      data.service_tier != null &&
      data.service_tier !== "default") ||
    (!responses &&
      usage.service_tier !== undefined &&
      usage.service_tier !== "standard") ||
    data.error ||
    data.model !== config.model ||
    !details.responseId
  )
    throw Error("Unverified usage");
  details.usage = { input, output };
  let text;
  if (responses) {
    const messages = data.output.filter((item) => item.type !== "reasoning");
    const [message] = messages;
    if (
      data.status !== "completed" ||
      messages.length !== 1 ||
      message.type !== "message" ||
      (message.status !== undefined && message.status !== "completed") ||
      message.role !== "assistant" ||
      !Array.isArray(message.content) ||
      message.content.length !== 1 ||
      message.content[0].type !== "output_text"
    )
      throw Error("Invalid response");
    text = message.content[0].text;
  } else {
    if (
      data.stop_reason !== "end_turn" ||
      data.role !== "assistant" ||
      !Array.isArray(data.content) ||
      data.content.length !== 1 ||
      data.content[0].type !== "text"
    )
      throw Error("Invalid message");
    text = data.content[0].text;
  }
  if (
    typeof text !== "string" ||
    text.length > (request.task === "script" ? 10000 : 1024)
  )
    throw Error("Invalid answer");
  return {
    text,
    chargedMicros: grok
      ? actualCharge(usage, config)
      : cost(config.rates, input, output),
  };
}
