import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { studio } from "../scripts/test-server.js";
import {
  prepareVoice,
  downmix,
  bedEnvelope,
} from "../studio/episodes/voice-track.js";

const tone = (seconds, amplitude = 11500) =>
  Int16Array.from(
    { length: seconds * 48000 },
    (_, i) => amplitude * Math.sin((Math.PI * 2 * 750 * i) / 48000),
  );

test("the voice monitor and the render use identical sample and music clocks", () => {
  assert.throws(() => prepareVoice(new Int16Array(48000)), /audible voice/);
  const buffer = {
    sampleRate: 48000,
    duration: 1,
    length: 48000,
    numberOfChannels: 2,
    getChannelData: (i) =>
      Float32Array.from(tone(1), (v) => (i ? v / 32767 : 0)),
  };
  const mono = downmix(buffer);
  assert.ok(Math.abs(mono[16] - 5750) <= 1);
  const { voice, activity } = prepareVoice(mono);
  assert.equal(voice.length, 48000);
  assert.equal(activity.length, 100);
  const flat = bedEnvelope(activity, 150, {
    start: 30,
    bed: "constant",
    level: -12,
  });
  const silence = bedEnvelope(activity, 150, {
    start: 30,
    bed: "mute",
    level: 0,
  });
  assert.ok(silence.every((v) => v === 0));
  assert.ok(flat.every((v) => Math.abs(v - 10 ** (-12 / 20)) < 1e-6));
  const duck = bedEnvelope(activity, 150, {
    start: 30,
    bed: "duck",
    level: -12,
  });
  assert.equal(duck[80], 1);
  assert.ok(duck[95] > 0.3 && duck[95] < 1);
  assert.ok(Math.abs(duck[145] - flat[0]) < 1e-5);
  assert.ok(Math.abs(duck[210] - flat[0]) < 1e-5);
  assert.ok(duck[225] < duck[237]);
  assert.ok(duck[235] < 0.35, "short pauses must not pump the background");
  assert.ok(duck[350] > 0.99);
});

const ffmpeg = (...args) =>
  execFileSync("ffmpeg", ["-nostdin", "-v", "error", ...args], {
    maxBuffer: 10 << 20,
  });
const elementary = (file) =>
  ffmpeg("-i", file, "-map", "0:v:0", "-c", "copy", "-f", "h264", "-");
const samples = (file) => {
  const data = ffmpeg(
    "-i",
    file,
    "-vn",
    "-ac",
    "1",
    "-ar",
    "48000",
    "-f",
    "s16le",
    "-",
  );
  return new Int16Array(data.buffer, data.byteOffset, data.byteLength / 2);
};
const band = (pcm, freq, at) => {
  let x = 0,
    y = 0;
  for (let i = at; i < at + 4800; i++) {
    const angle = (Math.PI * 2 * freq * i) / 48000;
    x += pcm[i] * Math.cos(angle);
    y += pcm[i] * Math.sin(angle);
  }
  return Math.hypot(x, y) / 4800;
};
test("isolated voice mix respects the saved cut, clips, source frames, permission and revision", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "vc-voice-"));
  const app = await studio(dir);
  t.after(async () => {
    await app.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  const root = app.url + "/api/episodes";
  const send = async (path, body, expected = 200) => {
    const res = await fetch(root + path, {
      method: "POST",
      headers: { "x-studio": "1", origin: app.url },
      body:
        body instanceof Int16Array || Buffer.isBuffer(body)
          ? body
          : JSON.stringify(body),
    });
    const data = await res.json();
    assert.equal(res.status, expected, JSON.stringify(data).slice(0, 320));
    return data;
  };
  const path = join(dir, "input.mp4");
  ffmpeg(
    "-f",
    "lavfi",
    "-i",
    "testsrc2=s=320x240:r=30:duration=4",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=250:sample_rate=48000:duration=4",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    path,
  );
  const first = await send("/import?name=Test.mp4", readFileSync(path));
  const edit = (ep, operations) =>
    send("/" + ep.id + "/edit", { revision: ep.revision, operations });
  const id = first.id;
  const changed = await edit(first, [
    {
      type: "cut",
      starts: [0, 1, 2],
      opening: 2,
      end: 117,
      skips: [{ start: 95, end: 101 }],
    },
    {
      type: "captions",
      cues: [
        { start: 0, end: 38, text: "Primer plano" },
        { start: 38, end: 120, text: "Cierre" },
      ],
    },
    {
      type: "edit",
      channel: "instagram",
      changes: {
        presentation: "architecture",
        shotCrops: [{ start: 38, end: 120, focusX: 0.68, focusY: 0.52 }],
      },
    },
    { type: "edit", channel: "x", changes: { range: { start: 0, end: 87 } } },
  ]);
  const locked = await edit(changed, [
    { type: "protect", channel: "x", ranges: [{ start: 11, end: 38 }] },
  ]);
  const original = await edit(locked, [
    { type: "approve", channel: "x", approved: true },
  ]);
  const track = tone(1);
  const options = {
    revision: original.revision,
    start: 30,
    bed: "duck",
    level: -18,
    rights: "confirmed",
  };
  const narration = (overrides = {}, data = track, status = 200) =>
    send(
      "/" +
        id +
        "/voiceover?" +
        new URLSearchParams({ ...options, ...overrides }),
      data,
      status,
    );
  await narration({ revision: 0 }, track, 409);
  await narration({ rights: "no" }, track, 400);
  await narration({ start: 95 }, track, 413);
  await narration({ level: -37 }, track, 400);
  await narration({ bed: "file" }, track, 400);
  await narration({}, Buffer.alloc(6011), 400);
  await narration({}, new Int16Array(9600), 400);
  assert.equal((await (await fetch(root)).json()).episodes.length, 1);
  const fresh = await narration();
  assert.notEqual(fresh.id, id);
  const get = async (id) => await (await fetch(root + "/" + id)).json();
  assert.deepEqual(await get(id), original);
  for (const key of ["opening", "starts", "end", "skips", "cues"])
    assert.deepEqual(fresh[key], original[key]);
  const { approval, ...xDraft } = original.outputs.x;
  assert.equal(approval.by, "local");
  assert.deepEqual(fresh.outputs, {
    ...original.outputs,
    x: { ...xDraft, approved: false },
  });
  assert.equal(fresh.protections, undefined);
  assert.equal(fresh.source.frames, 120);
  const home = (id) => join(dir, "episodes", id);
  const movie = (id) => join(home(id), "source.mp4");
  assert.ok(elementary(movie(id)).equals(elementary(movie(fresh.id))));
  assert.ok(!readdirSync(home(fresh.id)).some((f) => /\.(f32|pcm)$/.test(f)));
  const out = samples(movie(fresh.id));
  const loud = band(out, 250, 12000);
  assert.ok(loud > 800);
  const quieter = band(out, 250, 62000) / loud;
  t.diagnostic(
    "Source gain under speech " + (20 * Math.log10(quieter)).toFixed(2) + " dB",
  );
  assert.ok(quieter > 0.095 && quieter < 0.15);
  assert.ok(band(out, 250, 165000) > 0.95 * loud);
  assert.ok(band(out, 750, 45000 - 4800) < 10);
  assert.ok(band(out, 750, 48000) > 1500);
  assert.ok(band(out, 750, 97000) < 10);
  const silent = await narration({ bed: "mute", start: 90 });
  const only = samples(movie(silent.id));
  assert.ok(band(only, 250, 24000) < 5);
  assert.ok(band(only, 750, 153600) > 1500);
});
