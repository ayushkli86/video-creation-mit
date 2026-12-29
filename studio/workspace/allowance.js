// An isolated scenario model for the private pilot. It has no provider,
// payment, project deletion or credential interfaces.
export function simulatePlan(allowances, events) {
  let period = -1,
    state = "inactive",
    accessUntil = null;
  const seen = new Set(),
    artifacts = new Set();
  const cap = {
    ai: Math.floor(allowances.aiUsd * 1e6),
    output: Math.floor(allowances.outputMinutes * 1800),
    speech: Math.floor(allowances.transcriptionMinutes * 1800),
  };
  const blank = () => ({ ai: 0, output: 0, speech: 0 });
  let used = blank();
  const history = [];
  function apply(e) {
    if (seen.has(e.id)) return "duplicate";
    seen.add(e.id);
    if (e.period < period) return "stale";
    if (e.type === "paid") {
      if (e.period === period && state !== "failed") return "already credited";
      if (period !== e.period || state === "failed") {
        state = "active";
        period = e.period;
        used = blank();
        accessUntil = null;
        return "renewed";
      }
    }
    if (e.type === "failed" || e.type === "ended") {
      if (e.type === "failed" && e.period === period && state !== "failed")
        return "already credited";
      if (state !== "failed" && state !== "ended") accessUntil = e.day + 30;
      period = e.period;
      state = e.type;
      return "jobs paused";
    }
    if (e.type === "download") {
      if (!artifacts.has(e.artifact)) return "unknown delivery";
      if (state === "active" || (accessUntil !== null && e.day < accessUntil))
        return "free download";
      return "download window closed";
    }
    if (e.type !== "job") throw Error("Unknown simulation event.");
    if (e.period !== period || state !== "active") return "paused";
    if (artifacts.has(e.artifact)) return "existing delivery";
    for (const key of Object.keys(cap)) {
      if (!Number.isSafeInteger(e.cost[key]) || e.cost[key] < 0)
        throw Error("Invalid simulated usage.");
      if (used[key] + e.cost[key] > cap[key]) return key + " limit";
    }
    for (const key of Object.keys(cap)) used[key] += e.cost[key];
    artifacts.add(e.artifact);
    return "counted";
  }
  for (const event of events) {
    const status = apply(event);
    history.push({
      id: event.id,
      type: event.type,
      status,
      period,
      state,
      used: { ...used },
      day: event.day,
    });
  }
  return {
    state,
    period,
    history,
    used,
    cap,
    accessUntil,
    remaining: Object.fromEntries(
      Object.keys(cap).map((key) => [key, cap[key] - used[key]]),
    ),
  };
}

export function pilotSequence(assumptions, computed) {
  const job = {
    type: "job",
    artifact: "first",
    cost: {
      ai: Math.round(computed.ai.perEpisodeUsd * 1e6),
      speech: Math.round(assumptions.sourceMinutes * 1800),
      output: Math.round(
        assumptions.outputsPerEpisode * assumptions.outputMinutesEach * 1800,
      ),
    },
  };
  return [
    {
      id: "payment-1",
      type: "paid",
      period: 1,
      day: 0,
      label: "First payment",
    },
    { ...job, id: "edit-1", period: 1, day: 1, label: "Render an episode" },
    {
      id: "payment-1",
      type: "paid",
      period: 1,
      day: 2,
      label: "Receive the same notice again",
    },
    {
      id: "download-1",
      type: "download",
      artifact: "first",
      period: 1,
      day: 3,
      label: "Download the ZIP again",
    },
    {
      id: "payment-2",
      type: "paid",
      period: 2,
      day: 30,
      label: "Renew for month two",
    },
    {
      id: "failed-3",
      type: "failed",
      period: 3,
      day: 60,
      label: "Month three payment fails",
    },
    {
      ...job,
      id: "edit-3",
      artifact: "second",
      period: 3,
      day: 61,
      label: "Request another render",
    },
    {
      id: "download-2",
      type: "download",
      artifact: "first",
      period: 3,
      day: 89,
      label: "Download during the 30-day window",
    },
    {
      id: "download-3",
      type: "download",
      artifact: "first",
      period: 3,
      day: 90,
      label: "End of the download window",
    },
  ];
}
