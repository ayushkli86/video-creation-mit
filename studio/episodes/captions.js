const FPS = 30;
const MAX_FRAMES = 18000;
const MAX_CUES = 3000;
const MAX_TEXT = 240;
const OPENING = 90;
const STAMP = /^(?:(\d+):)?(\d{2}):(\d{2})[.,](\d{1,3})$/;
const ARROW = /^(\S+)\s+-->\s+(\S+)(?:\s+.*)?$/;

export function parseCaptions(text, frames) {
  const limit = checkFrames(frames);
  if (typeof text !== "string") throw new Error("Captions must be text");
  const src = text
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .trim();
  if (!src) return [];
  const vtt = /^WEBVTT(?:\s|$)/.test(src);
  if (!vtt && !src.includes("-->")) throw new Error("Expected SRT or WebVTT");
  const cues = [];
  for (const block of src.split(/\n{2,}/)) {
    const lines = block.split("\n");
    if (!lines.length || !lines[0].trim()) continue;
    const head = lines[0].trim();
    if (vtt && /^(WEBVTT|NOTE|STYLE|REGION)(?:\s|$)/.test(head)) continue;
    const at = ARROW.test(lines[0].trim())
      ? 0
      : ARROW.test((lines[1] || "").trim())
        ? 1
        : -1;
    if (at < 0) throw new Error("Invalid caption cue");
    const times = lines[at].trim().match(ARROW);
    const startMs = parseStamp(times[1]);
    const endMs = parseStamp(times[2]);
    if (endMs <= startMs) throw new Error("Caption end must be after start");
    let start = msToFrame(startMs);
    let end = msToFrame(endMs);
    if (end <= start) end = start + 1;
    const body = cleanText(lines.slice(at + 1).join("\n"));
    if (!body) throw new Error("Caption text is empty");
    if (body.length > MAX_TEXT) throw new Error("Caption text is too long");
    if (start >= limit) continue;
    if (end > limit) end = limit;
    if (end <= start) continue;
    cues.push({ start, end, text: body });
    if (cues.length > MAX_CUES) throw new Error("Too many captions");
  }
  cues.sort((a, b) => a.start - b.start || a.end - b.end);
  for (let i = 1; i < cues.length; i++)
    if (cues[i].start < cues[i - 1].end) throw new Error("Captions overlap");
  return cues;
}

export function toSrt(cues, start, end) {
  checkCues(cues);
  if (
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    end <= start
  )
    throw new Error("Invalid trim range");
  const out = [];
  for (const cue of cues) {
    const a = Math.max(cue.start, start);
    const b = Math.min(cue.end, end);
    if (b <= a) continue;
    out.push(
      `${out.length + 1}\n${srtTime(a - start)} --> ${srtTime(b - start)}\n${cue.text}`,
    );
  }
  return out.length ? out.join("\n\n") + "\n" : "";
}

export function suggestStarts(cues, frames) {
  const limit = checkFrames(frames);
  if (!Array.isArray(cues)) throw new Error("Captions must be an array");
  const last = limit - 1;
  const window = Math.min(limit, OPENING);
  const even = [0, Math.round(window / 3), Math.round((2 * window) / 3)].map(
    (n) => Math.min(last, Math.max(0, n)),
  );
  const phrases = [];
  for (const cue of cues) {
    if (!cue || !Number.isInteger(cue.start) || cue.start < 0)
      throw new Error("Invalid caption cue");
    if (cue.start > 0 && cue.start <= last && !phrases.includes(cue.start))
      phrases.push(cue.start);
  }
  phrases.sort((a, b) => a - b);
  const picks = [0];
  for (const n of phrases) {
    if (picks.length === 3) break;
    picks.push(n);
  }
  for (const n of even) {
    if (picks.length === 3) break;
    if (!picks.includes(n)) picks.push(n);
  }
  while (picks.length < 3) picks.push(picks[picks.length - 1]);
  return picks.sort((a, b) => a - b);
}

function checkFrames(frames) {
  if (!Number.isInteger(frames) || frames < 1 || frames > MAX_FRAMES)
    throw new Error("Invalid frame count");
  return frames;
}

function checkCues(cues) {
  if (!Array.isArray(cues) || cues.length > MAX_CUES)
    throw new Error("Invalid captions");
  let prev = 0;
  for (const cue of cues) {
    if (
      !cue ||
      !Number.isInteger(cue.start) ||
      !Number.isInteger(cue.end) ||
      cue.start < 0 ||
      cue.end <= cue.start ||
      typeof cue.text !== "string" ||
      cue.text.length < 1 ||
      cue.text.length > MAX_TEXT
    )
      throw new Error("Invalid caption cue");
    if (cue.start < prev) throw new Error("Captions overlap");
    prev = cue.end;
  }
}

function parseStamp(value) {
  const m = String(value).match(STAMP);
  if (!m) throw new Error("Invalid caption timestamp");
  const h = m[1] ? Number(m[1]) : 0;
  const min = Number(m[2]);
  const sec = Number(m[3]);
  if (min > 59 || sec > 59) throw new Error("Invalid caption timestamp");
  const frac = (m[4] + "00").slice(0, 3);
  return ((h * 60 + min) * 60 + sec) * 1000 + Number(frac);
}

function msToFrame(ms) {
  return Math.round((ms * FPS) / 1000);
}

function srtTime(frame) {
  const ms = Math.round((frame * 1000) / FPS);
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const milli = ms % 1000;
  const pad = (n, w = 2) => String(n).padStart(w, "0");
  return `${pad(h)}:${pad(m)}:${pad(s)},${pad(milli, 3)}`;
}

function cleanText(raw) {
  return raw
    .replace(/<[^>]*>/g, "")
    .replace(/\{\\[^}]*\}/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => fromCode(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, n) => fromCode(Number(n)))
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function fromCode(n) {
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
}
