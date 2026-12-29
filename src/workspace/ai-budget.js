import {
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { z } from "zod";
const lifetime = 5 * 60_000;
const signingKeys = new WeakMap();
const amount = z.int().min(0).max(999_999_999_999);
const version = z.int().nonnegative();
export const confirmation = {
  version,
  consent: z.literal(true),
  maximumMicros: amount.positive(),
  expiresAt: z.int().positive(),
  receipt: z.string().regex(/^[a-f0-9]{64}$/),
};
const reconciliation = z.strictObject({
  version,
  jobId: z.uuid(),
  verified: z.literal(true),
  chargedMicros: amount,
});

export function fail(message, httpStatus = 400) {
  throw Object.assign(Error(message), { httpStatus });
}

export function parse(schema, value) {
  const result = schema.safeParse(value);
  if (!result.success)
    fail("Invalid AI request. Review the selection and maximum charge.");
  return result.data;
}

// Bind the exact payload, owner, configuration, price and workspace revision without
// storing a copy of the input. A restart invalidates outstanding previews.
function receipt({ db, actor, episode }, config, request, version, expiresAt) {
  if (!signingKeys.has(db)) signingKeys.set(db, randomBytes(32));
  return createHmac("sha256", signingKeys.get(db))
    .update(
      JSON.stringify([
        actor.id,
        episode?.id,
        episode?.revision,
        config,
        request,
        version,
        expiresAt,
      ]),
    )
    .digest("hex");
}

function read(db, expected) {
  const { version, value } = db.read("ai", "global");
  if (expected !== undefined && expected !== version)
    fail(
      "Workspace budget changed. Review the latest balance and request.",
      409,
    );
  if (value === null) return { version, spentMicros: 0, jobs: [] };
  if (
    !Number.isSafeInteger(value.spentMicros) ||
    value.spentMicros < 0 ||
    !Array.isArray(value.jobs) ||
    value.jobs.some(
      (job) =>
        !["reserved", "held"].includes(job.status) ||
        !Number.isSafeInteger(job.maximumMicros) ||
        job.maximumMicros <= 0 ||
        !Number.isFinite(Date.parse(job.createdAt)),
    )
  )
    fail("Check the workspace AI ledger before continuing.");
  if (
    "restoreHold" in value &&
    !z.iso.datetime().safeParse(value.restoreHold).success
  )
    fail("Check the recovery hold before continuing.");
  return {
    version,
    spentMicros: value.spentMicros,
    jobs: value.jobs,
    ...(value.restoreHold && { restoreHold: value.restoreHold }),
  };
}

// Keep only open reservations in the changing global row. Archive each finished
// job once in the same transaction so SQLite history does not grow quadratically.
function save(db, { version, jobs, spentMicros, restoreHold }) {
  const pending = [];
  for (const job of jobs) {
    if (job.status === "reserved" || job.status === "held") pending.push(job);
    else {
      db.write("ai", job.id, 0, job);
      spentMicros += job.chargedMicros;
    }
  }
  if (!Number.isSafeInteger(spentMicros))
    fail("Workspace AI spending exceeds the ledger limit.");
  return db.write("ai", "global", version, {
    jobs: pending,
    spentMicros,
    ...(restoreHold && { restoreHold }),
  });
}

// Only the offline recovery command calls these operations. There is no
// HTTP or MCP method to clear a restore hold or adjust historical spend.
export function recoveryStatus(db) {
  const { version, jobs, spentMicros, restoreHold } = read(db);
  return {
    version,
    spentMicros,
    heldSince: restoreHold ?? null,
    pending: jobs.map(({ id, maximumMicros, createdAt }) => ({
      id,
      maximumMicros,
      createdAt,
    })),
  };
}

export function holdAfterRestore(db) {
  return db.transaction(() => {
    const ledger = read(db);
    if (!ledger.restoreHold) {
      ledger.restoreHold = new Date().toISOString();
      for (const job of ledger.jobs) job.status = "held";
      save(db, ledger);
    }
    return recoveryStatus(db);
  });
}

export function releaseAfterRestore(db, expected, verifiedTotalMicros) {
  return db.transaction(() => {
    const ledger = read(db, version.parse(expected));
    if (!ledger.restoreHold) fail("There is no recovery hold.", 409);
    if (ledger.jobs.length)
      fail("Reconcile all outstanding charges first.", 409);
    if (
      !Number.isSafeInteger(verifiedTotalMicros) ||
      verifiedTotalMicros < ledger.spentMicros
    )
      fail("The verified lifetime total cannot reduce recorded spending.");
    const log = db.read("ai-recovery", "global");
    db.write("ai-recovery", "global", log.version, {
      heldSince: ledger.restoreHold,
      reconciledAt: new Date().toISOString(),
      previousMicros: ledger.spentMicros,
      verifiedTotalMicros,
      version: ledger.version,
    });
    ledger.spentMicros = verifiedTotalMicros;
    delete ledger.restoreHold;
    save(db, ledger);
    return recoveryStatus(db);
  });
}

function needsReview(job, time) {
  // A process interrupted after reserving must never silently release its hold.
  return (
    job.status === "held" ||
    (job.status === "reserved" &&
      time - Date.parse(job.createdAt) >=
        (job.task === "video" ? 15 * 60_000 : lifetime))
  );
}

function balance({ jobs, spentMicros, restoreHold }, limitMicros, time) {
  const reservedMicros = jobs.reduce((sum, job) => sum + job.maximumMicros, 0);
  const used = spentMicros + reservedMicros;
  if (!Number.isSafeInteger(used) || used < 0)
    fail("Check the workspace AI ledger before continuing.");
  return {
    limitMicros,
    spentMicros,
    reservedMicros,
    remainingMicros: Math.max(0, limitMicros - used),
    alert: used >= Math.ceil((limitMicros * 4) / 5),
    needsReview: !!restoreHold || jobs.some((job) => needsReview(job, time)),
    ...(restoreHold && { restoreHold }),
  };
}

function available(ledger, config, time) {
  if (ledger.restoreHold)
    fail(
      "Paid requests are paused after recovery. Reconcile provider charges before resuming.",
      409,
    );
  const budget = balance(ledger, config.limitMicros, time);
  if (budget.needsReview)
    fail("Verify the outstanding charge before making another request.", 409);
  if (budget.remainingMicros < config.maximumMicros)
    fail("Insufficient workspace AI budget.", 409);
}

function reserve(ctx, config, quote, time) {
  const { db, episode, now } = ctx;
  const { provider, model, maximumMicros, rates } = config;
  return db.transaction(() => {
    const ledger = read(db, quote.version);
    available(ledger, config, time);
    const job = {
      id: randomUUID(),
      ...(episode && { episodeId: episode.id, revision: episode.revision }),
      ...(config.resolution && {
        resolution: config.resolution,
        seconds: quote.seconds,
      }),
      channel: quote.channel,
      task: quote.task ?? "title",
      createdAt: now,
      provider,
      model,
      rates,
      maximumMicros,
      status: "reserved",
    };
    ledger.jobs.push(job);
    save(db, ledger);
    return job.id;
  });
}

export function reconcile({ db, input }, time) {
  const { version, jobId, chargedMicros } = parse(reconciliation, input);
  return db.transaction(() => {
    const ledger = read(db, version);
    const job = ledger.jobs.find((item) => item.id === jobId);
    if (!job || !needsReview(job, time))
      fail("This job cannot be reconciled.", 409);
    Object.assign(job, { status: "reconciled", chargedMicros });
    return { version: save(db, ledger).version };
  });
}

export function state({ db, actor, now }, config) {
  const time = Date.parse(now);
  const ledger = read(db);
  if (!config) return { version: ledger.version };
  const { limitMicros } = config;
  const jobs =
    actor.role === "owner"
      ? [
          ...ledger.jobs,
          ...db
            .list("ai")
            .filter((row) => row.scope !== "global")
            .map((row) => row.value),
        ].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      : [];
  return {
    version: ledger.version,
    budget: balance(ledger, limitMicros, time),
    jobs: jobs.map((job) => ({
      ...job,
      canReconcile: needsReview(job, time),
    })),
  };
}
// Both the episode editor and a new script use one reservation and receipt.
// No credentials, full prompts or output text are recorded in the ledger.
export async function paidRequest(ctx, config, request, quote, perform) {
  const { db, action, actor, now } = ctx;
  const time = Date.parse(now);
  if (!Number.isFinite(time)) fail("Invalid workspace time.");
  if (actor.role !== "owner")
    fail("Only the workspace owner can authorize AI charges.", 403);
  if (action === "preflight") {
    const ledger = read(db);
    available(ledger, config, time);
    const { version } = ledger;
    const expiresAt = time + lifetime;
    return {
      version,
      expiresAt,
      provider: config.provider,
      model: config.model,
      maximumMicros: config.maximumMicros,
      ...request,
      receipt: receipt(ctx, config, request, version, expiresAt),
    };
  }
  if (action !== "confirm" || quote.consent !== true)
    fail("Review and confirm this request first.");
  const expected = receipt(
    ctx,
    config,
    request,
    quote.version,
    quote.expiresAt,
  );
  if (
    time >= quote.expiresAt ||
    quote.maximumMicros !== config.maximumMicros ||
    !timingSafeEqual(Buffer.from(quote.receipt), Buffer.from(expected))
  )
    fail(
      "Request expired or changed. Review the text and maximum charge again.",
      409,
    );
  const jobId = reserve(ctx, config, { ...quote, task: request.task }, time);
  const details = {};
  try {
    const { chargedMicros, finish } = await perform(details);
    if (
      !Number.isSafeInteger(chargedMicros) ||
      chargedMicros < 0 ||
      chargedMicros > config.maximumMicros
    )
      throw Error("Unverified charge");
    return db.transaction(() => {
      const ledger = read(db);
      const job = ledger.jobs.find((item) => item.id === jobId);
      if (job?.status !== "reserved") fail("Reservation changed.", 409);
      const result = finish();
      Object.assign(job, details, {
        status: "settled",
        chargedMicros,
        ...(result.proposalId && { proposalId: result.proposalId }),
        ...(result.episodeId && {
          episodeId: result.episodeId,
          revision: result.revision,
        }),
      });
      return {
        jobId,
        chargedMicros,
        task: request.task,
        ...result,
        version: save(db, ledger).version,
      };
    });
  } catch (error) {
    db.transaction(() => {
      const ledger = read(db);
      const job = ledger.jobs.find((item) => item.id === jobId);
      if (job?.status !== "reserved") return;
      Object.assign(job, details, { status: "held" });
      save(db, ledger);
    });
    // Never surface provider bodies, validation errors containing model text or credentials.
    fail(
      (error?.httpStatus === 409
        ? "Revision or reservation changed. "
        : "No verified result. ") +
        "Check the job history and verify the provider charge. The maximum stays reserved until reconciliation.",
      error?.httpStatus === 409 ? 409 : 502,
    );
  }
}
