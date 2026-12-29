import { cutCues, duration, sourceFrame } from "./cut.js";

// An editorial estimate shared by the draft planner and post-trim review.
// Treat the longer of word time and character time as the limiting factor.
export function readingFrames(s) {
  const clean = s.trim().replace(/\s+/gu, " ");
  return clean
    ? Math.ceil(
        Math.max(
          Array.from(clean).length * 1.65,
          clean.split(" ").length * 9.5,
        ),
      )
    : 0;
}

// A partially removed caption may have very little reading time left. Measure
// on output time, preserving a source coordinate for the editor and MCP.
export function cutChecks(ep, channel) {
  const output = ep.outputs[channel];
  const frames = duration(ep, channel);
  const cues = cutCues(ep, channel);
  const issues = [];
  let peak = 0;
  function check(text, start, end, kind, line) {
    const targetFrames = readingFrames(text);
    if (!targetFrames || end <= start) return;
    const cps =
      (Array.from(text.trim().replace(/\s+/gu, " ")).length * 30) /
      (end - start);
    peak = Math.max(peak, cps);
    if (end - start < targetFrames)
      issues.push({
        kind,
        ...(line && { line }),
        start,
        end,
        sourceStart: sourceFrame(ep, channel, start),
        targetFrames,
      });
  }
  if (output.title && output.titleFrames > 0)
    check(output.title, 0, Math.min(frames, output.titleFrames), "title");
  cues.forEach(({ text, start, end }, i) =>
    check(text, start, end, "caption", i + 1),
  );
  return {
    channel,
    frames,
    burnedIn: output.captions,
    lines: cues.length,
    peakCps: Math.round(peak * 10) / 10,
    issueCount: issues.length,
    issues: issues.slice(0, 20),
  };
}
