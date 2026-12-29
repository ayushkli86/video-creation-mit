import { z } from "zod";
import { initial, layer } from "../studio/core.js";
import { fitness } from "../studio/motion/fitness.js";
import { requireMediaSpace } from "./workspace/capacity.js";
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  renameSync,
  existsSync,
  unlinkSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
export const root = fileURLToPath(new URL("../", import.meta.url));
export const home = process.env.VC_DATA || join(root, ".local");
mkdirSync(home, { recursive: true, mode: 0o700 });
export const sceneId = z.enum(["main", "fitness"]);
function files(scene) {
  const prefix = sceneId.parse(scene) === "main" ? "" : "fitness-";
  return {
    state: join(home, prefix + "timeline.json"),
    backup: (revision) => join(home, prefix + "revision-" + revision + ".json"),
  };
}
const color = z.string().regex(/^#[0-9a-f]{6}$/i),
  frame = z.int().min(0).max(900);
const props = {
  x: z.number().min(-4000).max(4000),
  y: z.number().min(-4000).max(4000),
  scale: z.number().min(0).max(10),
  rotation: z.number().min(-3600).max(3600),
  opacity: z.number().min(0).max(1),
  speed: z.number().min(-8).max(8),
  twist: z.number().min(1).max(12),
};
const motionProps = {
  tiltX: z.number().min(-79).max(51),
  tiltY: z.number().min(-110).max(42),
  progress: z.number().min(0).max(1),
};
const deviceProps = {
  ...motionProps,
  face: z.enum(["daily", "chart"]),
  trackColor: color,
  goal: z.int().min(1).max(9999),
  metric: z.string().max(28),
  high: z.string().max(8),
  low: z.string().max(8),
  hiddenParts: z
    .array(
      z.enum([
        "dial",
        "arc",
        "trail",
        "histogram",
        "metric",
        "high",
        "low",
        "goal",
        "bars",
        "screen",
      ]),
    )
    .max(10),
};
const deviceSchema = z.object(deviceProps);
export const values = z.strictObject({ ...props, ...motionProps }).partial();
const unit = z.number().min(0).max(1);
export const curveHandles = z.tuple([unit, unit, unit, unit]);
export const animatedProperty = z.enum(Object.keys(values.shape));
const curves = z.partialRecord(animatedProperty, curveHandles);
const key = values.extend({ frame, curves: curves.optional() });
export const id = z.string().regex(/^[a-zA-Z0-9_-]{1,60}$/);
const asset = z.string().uuid();
export const shapes = [
  "text",
  "wave",
  "grid",
  "disc",
  "rectangle",
  "device",
  "shade",
];
const item = z.strictObject({
  id,
  kind: z.enum([...shapes, "video"]),
  shot: z.int().min(1).max(32).optional(),
  fadeIn: frame.optional(),
  fadeOut: frame.optional(),
  fadeInOffset: frame.optional(),
  fadeOutOffset: frame.optional(),
  width: z.number().min(1).max(4000).optional(),
  soft: z.boolean().optional(),
  ...deviceSchema.partial().shape,
  name: z.string().min(1).max(80),
  start: frame,
  end: frame,
  offset: frame,
  ...props,
  color,
  visible: z.boolean(),
  text: z.string().max(250),
  size: z.number().min(1).max(600),
  ease: z.enum(["linear", "smooth", "out", "spring", "expo"]),
  keys: z.array(key).max(900),
  asset: asset.optional(),
});
export const changes = item
  .omit({
    id: true,
    kind: true,
    keys: true,
    asset: true,
    fadeInOffset: true,
    fadeOutOffset: true,
  })
  .partial();
export const schema = z
  .strictObject({
    revision: z.int().nonnegative(),
    scene: z.literal("fitness").optional(),
    name: z.string().min(1).max(80),
    frames: z.int().min(1).max(900),
    background: color,
    layers: z.array(item).max(32),
  })
  .superRefine((p, c) => {
    const ids = new Set();
    for (const l of p.layers) {
      if (
        ids.has(l.id) ||
        (l.kind === "device" &&
          (!deviceSchema.safeParse(l).success ||
            l.size < 20 ||
            l.size > 137)) ||
        l.end <= l.start ||
        l.end > p.frames ||
        l.keys.some(
          (k, i) =>
            k.frame >= p.frames || (i && k.frame <= l.keys[i - 1].frame),
        ) ||
        (l.kind === "video" &&
          (!l.asset || !existsSync(imagePath(l, l.end - 1))))
      )
        c.addIssue({
          code: "custom",
          message:
            "Check unique layer IDs, ordered keyframes and available footage for " +
            l.id,
        });
      const later = new Set();
      for (let i = l.keys.length - 1; i >= 0; i--) {
        const k = l.keys[i];
        for (const prop of Object.keys(k.curves ?? {})) {
          if (k[prop] === undefined || !later.has(prop))
            c.addIssue({
              code: "custom",
              message: "A curve needs two adjacent keys for " + prop + ".",
            });
        }
        for (const prop of Object.keys(k)) later.add(prop);
      }
      ids.add(l.id);
    }
  });
export const imagePath = (l, f) =>
  join(home, l.asset, String(f - l.start + l.offset + 1) + ".jpg");
export function read(scene = "main") {
  const { state } = files(scene);
  if (!existsSync(state)) return scene === "fitness" ? fitness() : initial();
  return readFile(state, scene);
}
function readFile(path, scene) {
  const project = schema.parse(JSON.parse(readFileSync(path, "utf8")));
  if ((project.scene ?? "main") !== scene) throw Error("Wrong composition.");
  return project;
}
export function readRevision(scene = "main", revision) {
  const current = read(scene);
  if (revision === undefined || revision === current.revision) return current;
  if (
    !Number.isSafeInteger(revision) ||
    revision < 0 ||
    revision > current.revision
  )
    throw Error("Choose a saved revision.");
  const snapshot = readFile(files(scene).backup(revision), scene);
  if (snapshot.revision !== revision) throw Error("Wrong revision.");
  return snapshot;
}
export function save(project, scene = "main") {
  const { state, backup } = files(scene);
  const next = schema.parse(project);
  if ((next.scene ?? "main") !== scene) throw Error("Wrong composition.");
  const lock = state + ".lock";
  writeFileSync(lock, "", { flag: "wx" });
  try {
    const current = read(scene);
    if (current.revision !== next.revision)
      throw Error("Timeline changed. Reload the latest revision.");
    writeFileSync(backup(current.revision), JSON.stringify(current));
    next.revision++;
    writeFileSync(state + ".tmp", JSON.stringify(next, null, 2));
    renameSync(state + ".tmp", state);
    return next;
  } finally {
    unlinkSync(lock);
  }
}
export function restore(revision, from, scene = "main") {
  if (!Number.isSafeInteger(from) || from < 0 || from >= revision)
    throw Error("Choose an earlier revision.");
  return save({ ...readRevision(scene, from), revision }, scene);
}
export async function ingest(path, name, revision, scene = "main") {
  const p = read(scene);
  if (revision !== p.revision) throw Error("Reload before importing.");
  await requireMediaSpace(home);
  const uuid = randomUUID(),
    dir = join(home, uuid);
  mkdirSync(dir);
  try {
    await promisify(execFile)(
      "ffmpeg",
      [
        "-v",
        "error",
        "-nostdin",
        "-protocol_whitelist",
        "file",
        "-f",
        "mov",
        "-i",
        path,
        "-an",
        "-vf",
        "fps=30,scale=1280:720:force_original_aspect_ratio=decrease",
        "-frames:v",
        String(p.frames),
        "-q:v",
        "2",
        join(dir, "%d.jpg"),
      ],
      { timeout: 90000 },
    );
    const end = readdirSync(dir).filter((n) => n.endsWith(".jpg")).length;
    if (!end) throw Error("No video frames.");
    p.layers.unshift(
      layer("video", uuid, name.slice(0, 80), { asset: uuid, end }),
    );
    await requireMediaSpace(home);
    return save(p, scene);
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
}
