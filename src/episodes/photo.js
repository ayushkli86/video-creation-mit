// A photo becomes an ordinary local recording: one upright still, without audio
// or capture metadata. The storyboard then treats it like any other take.
import { execFile } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { ingest } from "./ingest.js";
import { sourceNameSchema } from "./store.js";

const run = promisify(execFile);
const maxBytes = 40 * 1024 ** 2;
const maxInputEdge = 8192;
const maxPixels = 50_000_000;
const maxEdge = 1920;
const channels = ["tiktok", "youtube", "x", "instagram"];
const framesInput = z.coerce.number().int().min(15).max(18000);

// EXIF orientation as filters on the stored pixels. FFmpeg's own rotation is
// disabled, because it differs between versions.
const upright = {
  2: "hflip",
  3: "hflip,vflip",
  4: "vflip",
  5: "transpose=0",
  6: "transpose=1",
  7: "transpose=3",
  8: "transpose=2",
};

function fail(message, httpStatus = 400) {
  throw Object.assign(Error(message), { httpStatus });
}

function exifOrientation(tiff) {
  const little = tiff.toString("latin1", 0, 2) === "II";
  if (!little && tiff.toString("latin1", 0, 2) !== "MM") return 1;
  const u16 = (at) => (little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
  const u32 = (at) => (little ? tiff.readUInt32LE(at) : tiff.readUInt32BE(at));
  if (tiff.length < 8 || u16(2) !== 42) return 1;
  const ifd = u32(4);
  if (ifd + 2 > tiff.length) return 1;
  for (let i = 0, n = u16(ifd); i < n; i++) {
    const entry = ifd + 2 + i * 12;
    if (entry + 12 > tiff.length) break;
    if (u16(entry) === 0x0112) {
      const value = u16(entry + 8);
      return value >= 1 && value <= 8 ? value : 1;
    }
  }
  return 1;
}

function pngHeader(data) {
  if (data.length < 33 || data.toString("latin1", 12, 16) !== "IHDR") return;
  const info = {
    format: "png_pipe",
    width: data.readUInt32BE(16),
    height: data.readUInt32BE(20),
    orientation: 1,
  };
  for (let at = 8; at + 12 <= data.length;) {
    const length = data.readUInt32BE(at);
    const type = data.toString("latin1", at + 4, at + 8);
    if (type === "acTL") fail("Choose a still photo, not an animation.");
    if (type === "eXIf")
      info.orientation = exifOrientation(
        data.subarray(at + 8, at + 8 + length),
      );
    if (type === "IDAT") return info;
    at += 12 + length;
  }
}

function jpegHeader(data) {
  let orientation = 1;
  for (let at = 2; at + 4 <= data.length;) {
    if (data[at] !== 0xff) return;
    const marker = data[at + 1];
    if (marker === 0xff) {
      at++;
      continue;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      at += 2;
      continue;
    }
    const end = at + 2 + data.readUInt16BE(at + 2);
    if (end > data.length || marker === 0xda || marker === 0xd9) return;
    if (
      marker === 0xe1 &&
      data.toString("latin1", at + 4, at + 10) === "Exif\0\0"
    )
      orientation = exifOrientation(data.subarray(at + 10, end));
    // Start of frame. C4, C8 and CC define tables, not the picture.
    if (
      marker >= 0xc0 &&
      marker <= 0xcf &&
      ![0xc4, 0xc8, 0xcc].includes(marker)
    )
      return at + 9 <= data.length
        ? {
            format: "jpeg_pipe",
            width: data.readUInt16BE(at + 7),
            height: data.readUInt16BE(at + 5),
            orientation,
          }
        : undefined;
    at = end;
  }
}

// Trust the bytes, never the file name. Dimensions are bounded before decoding.
export function inspectPhoto(data) {
  let info;
  if (data.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")))
    info = pngHeader(data);
  else if (data[0] === 0xff && data[1] === 0xd8) info = jpegHeader(data);
  if (!info) fail("Choose a JPEG or PNG photo.");
  const { width, height } = info;
  if (Math.min(width, height) < 16)
    fail("This photo is too small. Use at least 16 pixels per side.");
  if (Math.max(width, height) > maxInputEdge || width * height > maxPixels)
    fail("This photo is too large. Keep it under 50 megapixels.", 413);
  return info;
}

async function receive(req) {
  const limit = "Photo limit is 40 MiB.";
  if (Number(req.headers?.["content-length"]) > maxBytes) fail(limit, 413);
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > maxBytes) fail(limit, 413);
    chunks.push(chunk);
  }
  if (!bytes) fail("The file is empty.");
  return Buffer.concat(chunks);
}

async function ffmpeg(args) {
  try {
    await run("ffmpeg", ["-v", "error", "-nostdin", "-xerror", ...args], {
      timeout: 600000,
      maxBuffer: 1024 * 1024,
    });
  } catch (error) {
    if (error.code === "ENOENT")
      fail("Install FFmpeg 7+ with ffprobe on PATH.");
    fail("Could not read this photo. Export it again as JPEG or PNG.");
  }
}

// Keep the whole picture and its shape. Only reduce what exceeds the studio.
async function normalize(data, info, frames, dir) {
  const input = join(dir, "input");
  const still = join(dir, "still.png");
  const master = join(dir, "photo.mp4");
  writeFileSync(input, data, { flag: "wx", mode: 0o600 });
  const turned = info.orientation > 4;
  const width = turned ? info.height : info.width;
  const height = turned ? info.width : info.height;
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  const even = (n) => 2 * Math.floor((n * scale) / 2);
  const size = even(width) + ":" + even(height);
  await ffmpeg([
    "-noautorotate",
    "-protocol_whitelist",
    "file",
    "-f",
    info.format,
    "-i",
    input,
    "-filter_complex",
    "[0:v]" +
      (upright[info.orientation] ? upright[info.orientation] + "," : "") +
      "scale=" +
      size +
      ":flags=lanczos,format=rgba,setsar=1[photo];" +
      "color=c=0x080a10:s=" +
      size.replace(":", "x") +
      "[stage];[stage][photo]overlay=format=rgb,format=rgb24",
    "-frames:v",
    "1",
    "-map_metadata",
    "-1",
    still,
  ]);
  await ffmpeg([
    "-protocol_whitelist",
    "file",
    "-f",
    "png_pipe",
    "-stream_loop",
    "-1",
    "-framerate",
    "30",
    "-i",
    still,
    "-vf",
    "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p," +
      "setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709",
    "-frames:v",
    String(frames),
    "-r",
    "30",
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-tune",
    "stillimage",
    "-crf",
    "17",
    "-map_metadata",
    "-1",
    "-movflags",
    "+faststart",
    "-an",
    master,
  ]);
  return master;
}

let importing = false;

// The caller authorizes the request. The name is a label and never a path.
export async function ingestPhoto(req, url) {
  const name = url.searchParams.get("name");
  if (
    !/\.(jpe?g|png)$/i.test(name ?? "") ||
    !sourceNameSchema.safeParse(name).success
  )
    fail("Choose a JPEG or PNG photo with a valid file name.");
  // Ten seconds by default, so the draft can still be lengthened later.
  const frames = framesInput.safeParse(url.searchParams.get("frames") ?? 300);
  if (!frames.success) fail("Choose a photo length between 15 and 18000.");
  if (importing) fail("Another photo is being imported.", 409);
  importing = true;
  let dir;
  try {
    const data = await receive(req);
    const info = inspectPhoto(data);
    dir = mkdtempSync(join(tmpdir(), "vc-photo-"));
    const master = await normalize(data, info, frames.data, dir);
    const base = name.slice(0, name.lastIndexOf("."));
    return await ingest(
      base.slice(0, 250) + ".mp4",
      (path) => copyFileSync(master, path),
      {
        name: base.trim().slice(0, 80).toWellFormed().trim() || "Photo",
        cues: [],
        // A file name is never drawn on the picture.
        edits: channels.map((channel) => ({
          type: "edit",
          channel,
          changes: { title: "", titleFrames: 0 },
        })),
      },
      { preserveMaster: true },
    );
  } finally {
    importing = false;
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
}
