import { cropAt } from "./crops.js";
import { animatedScene, typeSpec } from "./looks.js";
import { paintFilmType } from "./film-type.js";
import { activeWord } from "./words.js";
import { outputFrame } from "./cut.js";
import { sampleTitle } from "./motion.js";
const CHANNELS = {
  x: { width: 1920, height: 1080 },
  tiktok: { width: 1080, height: 1920 },
  youtube: { width: 1080, height: 1920 },
  instagram: { width: 1080, height: 1920 },
};
const INK = "#ffffff";
const BACKING = "rgba(8,10,16,0.74)";
const STAGE = "#080a10";

export function dimensions(channel) {
  const size = CHANNELS[channel];
  if (!size) throw Error("Unknown channel");
  return { width: size.width, height: size.height };
}

// Editorial guides in percent, in CSS inset order. These approximate the
// space occupied by playback controls. They never clip the exported picture.
export function guideMargins(channel) {
  return channel === "x" ? [8, 8, 8, 8] : [8, 13, 18, 7];
}

export function guideInset(channel) {
  return guideMargins(channel)
    .map((value) => value + "%")
    .join(" ");
}

export function sourceRect(imageWidth, imageHeight, width, height, output) {
  if (!(imageWidth > 0) || !(imageHeight > 0) || !(width > 0) || !(height > 0))
    return { x: 0, y: 0, width: width || 0, height: height || 0 };
  const cover = output?.fit !== "contain";
  const scale = cover
    ? Math.max(width / imageWidth, height / imageHeight)
    : Math.min(width / imageWidth, height / imageHeight);
  const w = imageWidth * scale,
    h = imageHeight * scale;
  const focusX = clamp(output?.focusX ?? 0.5, 0, 1),
    focusY = clamp(output?.focusY ?? 0.5, 0, 1);
  return {
    x: (width - w) * focusX + 0,
    y: (height - h) * focusY + 0,
    width: w,
    height: h,
  };
}

export function drawEpisode(ctx, image, episode, channel, frame) {
  drawBackground(ctx, image, cropAt(episode.outputs[channel], frame));
  return drawOverlay(ctx, episode, channel, frame);
}

export function drawBackground(ctx, image, output) {
  const canvas = ctx.canvas;
  ctx.save();
  ctx.fillStyle = STAGE;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (image) {
    const size = imageSize(image);
    const rect = sourceRect(
      size.width,
      size.height,
      canvas.width,
      canvas.height,
      output,
    );
    ctx.beginPath();
    ctx.rect(0, 0, canvas.width, canvas.height);
    ctx.clip();
    ctx.drawImage(image, rect.x, rect.y, rect.width, rect.height);
  }
  ctx.restore();
}

export function drawOverlay(ctx, episode, channel, frame) {
  const output = episode.outputs[channel];
  const relative = outputFrame(episode, channel, frame);
  const inCut = relative >= 0;
  ctx.save();
  const cue =
    inCut && output.captions
      ? episode.cues.find((c) => frame >= c.start && frame < c.end)
      : null;
  let sceneBounds;
  if (cue?.text && output.presentation === "cards")
    paintScene(ctx, channel, cue, frame, output.style);
  else if (cue?.text && animatedScene(output.presentation))
    sceneBounds = paintFilmType(ctx, channel, cue, frame, output);
  if (
    inCut &&
    output.title?.trim() &&
    output.titleFrames > 0 &&
    relative >= 0 &&
    relative < output.titleFrames
  )
    paintBlock(ctx, titleLayout(ctx, episode, channel, relative), output.style);
  if (cue?.text && !animatedScene(output.presentation))
    paintBlock(
      ctx,
      captionLayout(ctx, channel, cue.text, output.style),
      output.style,
      output.presentation === "words" ? activeWord(cue, frame) : -1,
    );
  ctx.restore();
  return sceneBounds;
}

export function titleBounds(ctx, episode, channel, frame) {
  ctx.save();
  const box = titleLayout(
    ctx,
    episode,
    channel,
    frame == null ? 0 : outputFrame(episode, channel, frame),
  );
  ctx.restore();
  return { x: box.x, y: box.y, width: box.width, height: box.height };
}

function imageSize(image) {
  return {
    width: image.videoWidth || image.naturalWidth || image.width || 0,
    height: image.videoHeight || image.naturalHeight || image.height || 0,
  };
}

function titleLayout(ctx, episode, channel, relative) {
  const output = episode.outputs[channel];
  const pose = sampleTitle(output, relative);
  const canvas = ctx.canvas;
  const scale = (canvas.height / dimensions(channel).height) * pose.scale;
  const margin = 0.055 * Math.min(canvas.width, canvas.height);
  const maxWidth = canvas.width - margin * 2;
  const maxHeight = canvas.height * 0.28;
  const base = (channel === "x" ? 54 : 66) * scale;
  const laid = fitText(
    ctx,
    output.title || "",
    maxWidth - 36 * scale,
    maxHeight - 28 * scale,
    base,
    (22 * scale) / pose.scale,
    output.style,
  );
  const padX = 22 * scale,
    padY = 14 * scale;
  const width = Math.min(maxWidth, laid.width + padX * 2);
  const height = laid.height + padY * 2;
  let x = pose.x * canvas.width - width / 2;
  let y = pose.y * canvas.height - height / 2;
  x = clamp(x, margin, Math.max(margin, canvas.width - margin - width));
  y = clamp(y, margin, Math.max(margin, canvas.height - margin - height));
  return {
    ...laid,
    x,
    y,
    width,
    height,
    padX,
    padY,
    opacity: pose.opacity,
    radius: 16 * scale,
  };
}

// Card motion is anchored to the source scene. Splitting a trim must not
// restart the entrance or fade at each removed pause.
function paintScene(ctx, channel, cue, frame, style) {
  const { width, height } = ctx.canvas;
  const unit = Math.min(width, height) / 1080;
  const age = frame - cue.start;
  const length = cue.end - cue.start;
  const intro =
    1 -
    Math.pow(1 - Math.min(1, age / Math.min(14, Math.max(1, length * 0.3))), 3);
  const outro = Math.max(
    0,
    1 - (length - 1 - age) / Math.min(8, Math.max(1, length * 0.2)),
  );
  const size = (channel === "x" ? 114 : 102) * unit;
  ctx.save();
  ctx.globalAlpha = style?.backgroundOpacity ?? 0.48;
  ctx.fillStyle = style?.backing ?? "#060a1d";
  ctx.fillRect(0, 0, width, height);
  const box = fitText(
    ctx,
    cue.text,
    width * 0.79,
    height * 0.53,
    size,
    26 * unit,
    style,
  );
  ctx.font = box.font;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = style?.color ?? "#fff";
  ctx.shadowColor = "rgba(0,0,0,.32)";
  ctx.shadowBlur = 15 * unit;
  const cy = height * 0.48 + unit * (46 * (1 - intro) - 22 * outro * outro);
  for (const [index, line] of box.lines.entries()) {
    const linePhase = Math.max(0, intro - (1 - intro) * index * 0.1);
    ctx.globalAlpha = (0.92 + 0.08 * linePhase) * (1 - 0.32 * outro * outro);
    ctx.fillText(
      line,
      width * 0.5,
      cy +
        (index - (box.lines.length - 1) / 2) * box.lineHeight +
        unit * 10 * (1 - linePhase),
    );
  }
  ctx.restore();
}

function captionLayout(ctx, channel, text, style) {
  const canvas = ctx.canvas;
  const scale = canvas.height / dimensions(channel).height;
  const marginX = canvas.width * 0.08;
  const maxWidth = canvas.width - marginX * 2;
  const base = (channel === "x" ? 34 : 40) * scale;
  const laid = fitText(
    ctx,
    text,
    maxWidth - 32 * scale,
    canvas.height * 0.16,
    base,
    18 * scale,
    style,
  );
  const padX = 18 * scale,
    padY = 12 * scale;
  const width = Math.min(maxWidth, laid.width + padX * 2);
  const height = laid.height + padY * 2;
  const anchorY = canvas.height * (channel === "x" ? 0.86 : 0.78);
  const bottomSafe = canvas.height * (channel === "x" ? 0.06 : 0.12);
  let x = (canvas.width - width) / 2;
  let y = anchorY - height / 2;
  x = clamp(x, marginX, canvas.width - marginX - width);
  y = clamp(y, canvas.height * 0.06, canvas.height - bottomSafe - height);
  return { ...laid, x, y, width, height, padX, padY, radius: 14 * scale };
}

function fitText(ctx, text, maxWidth, maxHeight, size, minSize, style) {
  let fontSize = size;
  let laid = layoutLines(ctx, text, maxWidth, fontSize, style);
  while (
    fontSize > minSize &&
    (laid.width > maxWidth + 0.5 || laid.height > maxHeight)
  ) {
    fontSize *= 0.92;
    laid = layoutLines(ctx, text, maxWidth, fontSize, style);
  }
  return laid;
}

function layoutLines(ctx, text, maxWidth, fontSize, style) {
  const font = typeSpec(style?.font, fontSize);
  ctx.font = font;
  const lines = wrap(ctx, String(text), Math.max(1, maxWidth));
  const lineHeight = fontSize * 1.16;
  let width = 0;
  for (const line of lines)
    width = Math.max(width, ctx.measureText(line).width);
  return {
    lines,
    width,
    height: Math.max(lineHeight, lines.length * lineHeight),
    lineHeight,
    fontSize,
    font,
  };
}

function wrap(ctx, text, maxWidth) {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [""];
  const lines = [];
  let line = "";
  const take = (word) => {
    if (ctx.measureText(word).width <= maxWidth) {
      const next = line ? line + " " + word : word;
      if (!line || ctx.measureText(next).width <= maxWidth) line = next;
      else {
        lines.push(line);
        line = word;
      }
      return;
    }
    if (line) {
      lines.push(line);
      line = "";
    }
    let chunk = "";
    for (const ch of word) {
      const next = chunk + ch;
      if (chunk && ctx.measureText(next).width > maxWidth) {
        lines.push(chunk);
        chunk = ch;
      } else chunk = next;
    }
    line = chunk;
  };
  for (const word of words) take(word);
  if (line) lines.push(line);
  return lines;
}

function paintBlock(ctx, box, style, wordIndex = -1) {
  ctx.save();
  ctx.globalAlpha = box.opacity ?? 1;
  const alpha = Math.round(255 * (style?.backgroundOpacity ?? 0.74))
    .toString(16)
    .padStart(2, "0");
  ctx.fillStyle = style?.backing ? style.backing + alpha : BACKING;
  ctx.beginPath();
  if (ctx.roundRect)
    ctx.roundRect(box.x, box.y, box.width, box.height, box.radius);
  else ctx.rect(box.x, box.y, box.width, box.height);
  ctx.fill();
  ctx.fillStyle = style?.color ?? INK;
  ctx.font = box.font;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const cx = box.x + box.width / 2;
  let y = box.y + box.padY + box.lineHeight / 2;
  let cursor = 0;
  for (const line of box.lines) {
    ctx.fillText(line, cx, y);
    const words = line.split(" ");
    if (wordIndex >= cursor && wordIndex < cursor + words.length) {
      const offset = wordIndex - cursor;
      const prefix = offset ? words.slice(0, offset).join(" ") + " " : "";
      const token = words[offset];
      const x =
        cx - ctx.measureText(line).width / 2 + ctx.measureText(prefix).width;
      const width = ctx.measureText(token).width;
      const pad = box.fontSize * 0.085;
      ctx.save();
      ctx.fillStyle = "#82ffe2";
      ctx.beginPath();
      if (ctx.roundRect)
        ctx.roundRect(
          x - pad,
          y - box.lineHeight * 0.46,
          width + 2 * pad,
          box.lineHeight * 0.92,
          box.fontSize * 0.11,
        );
      else
        ctx.rect(
          x - pad,
          y - box.lineHeight * 0.46,
          width + 2 * pad,
          box.lineHeight * 0.92,
        );
      ctx.fill();
      ctx.fillStyle = "#0a1620";
      ctx.textAlign = "left";
      ctx.fillText(token, x, y);
      ctx.restore();
    }
    cursor += words.length;
    y += box.lineHeight;
  }
  ctx.restore();
}

function clamp(n, min, max) {
  return Math.min(max, Math.max(min, n));
}
