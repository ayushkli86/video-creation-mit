import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { join } from "node:path";
import { lstatSync } from "node:fs";
import {
  read,
  readRevision,
  save,
  restore,
  values,
  curveHandles,
  animatedProperty,
  changes,
  id,
  sceneId,
  shapes,
  home,
  root,
  ingest,
} from "./state.js";
import { setCurve, removeKeys } from "../studio/motion/timing.js";
import { layer, putKey } from "../studio/core.js";
import { paint, render } from "./render.js";
import { registerEpisodeTools } from "./episodes/tools.js";
const server = new McpServer({ name: "video-creation", version: "0.1.0" });
const scene = sceneId
  .optional()
  .describe(
    "Use fitness for the independent Fitness App composition. Omit for the original timeline.",
  );
const revision = z.int().nonnegative(),
  frame = z.int().min(0).max(899);
function tool(name, description, inputSchema, fn) {
  server.registerTool(name, { description, inputSchema }, async (args) => {
    const result = await fn(args);
    return {
      content: [
        Buffer.isBuffer(result)
          ? {
              type: "image",
              mimeType: "image/png",
              data: result.toString("base64"),
            }
          : { type: "text", text: JSON.stringify(result) },
      ],
    };
  });
}
const snapshot = {
  scene,
  revision: revision
    .optional()
    .describe(
      "For review only. Omit to read the latest saved revision before editing.",
    ),
};
tool(
  "get_timeline",
  "Read local layers (front first), frame ranges [start,end), absolute keyframes and revision. 1280x720, 30 fps.",
  snapshot,
  ({ scene, revision }) => readRevision(scene, revision),
);
tool(
  "preview_frame",
  "Inspect a rendered PNG at a zero-based frame.",
  { frame, ...snapshot },
  async ({ frame, scene, revision }) =>
    (await paint(readRevision(scene, revision), frame)).toBuffer("image/png"),
);
const op = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("add"),
    id,
    kind: z.enum(shapes),
    props: changes,
  }),
  z.object({ action: z.literal("update"), id, props: changes }),
  z.object({ action: z.literal("key"), id, frame, props: values }),
  z.object({ action: z.literal("unkey"), id, frame }),
  z.object({
    action: z.literal("curve"),
    id,
    frame,
    end: frame,
    property: animatedProperty,
    handles: curveHandles.nullable(),
  }),
  z.object({ action: z.literal("move"), id, index: z.int().min(0).max(31) }),
  z.object({ action: z.literal("remove"), id }),
  z.object({
    action: z.literal("composition"),
    background: z.string().optional(),
    frames: z.int().optional(),
    name: z.string().optional(),
  }),
]);
tool(
  "edit_timeline",
  "Apply ordered operations atomically at the revision from get_timeline. Use key to animate x, y, scale, rotation (degrees), opacity, speed, twist or device tiltX, tiltY and progress. Use curve between adjacent keys of one property with [x1,y1,x2,y2] in 0..1, or null to reset. The first layer is on top.",
  { scene, revision, operations: z.array(op).min(1).max(300) },
  ({ scene, revision, operations }) => {
    const p = read(scene);
    p.revision = revision;
    for (const o of operations) {
      if (o.action === "composition") {
        for (const k of ["name", "frames", "background"])
          if (o[k] !== undefined) p[k] = o[k];
        continue;
      }
      const idx = p.layers.findIndex((l) => l.id === o.id),
        l = p.layers[idx];
      if (o.action === "add") {
        if (l) throw Error("Layer exists.");
        p.layers.unshift(
          layer(o.kind, o.id, o.id, { end: p.frames, ...o.props }),
        );
        continue;
      }
      if (!l) throw Error("Unknown layer " + o.id);
      if (o.action === "update") {
        for (const fade of ["fadeIn", "fadeOut"])
          if (fade in o.props) delete l[fade + "Offset"];
        Object.assign(l, o.props);
      }
      if (o.action === "key") putKey(l, o.frame, o.props);
      if (o.action === "curve")
        setCurve(l, o.property, o.frame, o.end, o.handles);
      if (o.action === "unkey")
        removeKeys(l, animatedProperty.options, o.frame);
      if (o.action === "remove") p.layers.splice(idx, 1);
      if (o.action === "move") {
        p.layers.splice(idx, 1);
        p.layers.splice(o.index, 0, l);
      }
    }
    return save(p, scene);
  },
);
tool(
  "restore_revision",
  "Restore a prior revision as a new edit.",
  { scene, revision, from: revision },
  (a) => restore(a.revision, a.from, a.scene),
);
tool(
  "import_video",
  "Import the first video track (silent) from a named MP4 or MOV inside the project inbox directory, trimmed to composition length.",
  {
    scene,
    revision,
    file: z.string().regex(/^[a-zA-Z0-9 _-]{1,100}\.(mp4|mov)$/i),
  },
  (a) => {
    const folder = join(root, "inbox"),
      file = join(folder, a.file);
    if (
      !lstatSync(folder).isDirectory() ||
      !lstatSync(file).isFile() ||
      lstatSync(file).size > 128 * 1024 * 1024
    )
      throw Error("Use an ordinary file in inbox up to 128 MiB.");
    return ingest(file, a.file, a.revision, a.scene);
  },
);
tool(
  "export_mp4",
  "Render the saved timeline as a new silent H.264 file.",
  { scene },
  async ({ scene }) => ({
    path: join(home, "exports", await render(read(scene))),
  }),
);
registerEpisodeTools(server);
await server.connect(new StdioServerTransport());
