import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const channels = ["tiktok", "youtube", "x", "instagram"];
const assets = [
  "video.mp4",
  "cover.jpg",
  "captions.srt",
  "post.txt",
  "manifest.json",
];
const work = mkdtempSync(join(tmpdir(), "vc-episode-http-"));
const data = join(work, "data");
let child;
let base;
let stderr = "";

function ffmpeg(args) {
  execFileSync("ffmpeg", ["-nostdin", "-v", "error", "-y", ...args], {
    stdio: "pipe",
  });
}

function probe(file) {
  return JSON.parse(
    execFileSync(
      "ffprobe",
      [
        "-v",
        "error",
        "-count_frames",
        "-show_streams",
        "-show_format",
        "-of",
        "json",
        file,
      ],
      { encoding: "utf8" },
    ),
  );
}

function clip(name) {
  const file = join(work, name);
  ffmpeg([
    "-f",
    "lavfi",
    "-i",
    "testsrc=size=320x240:rate=30:duration=0.4",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:sample_rate=48000:duration=0.4",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-shortest",
    file,
  ]);
  return file;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
    server.on("error", reject);
  });
}

async function waitFor(fn, ms, label) {
  const deadline = Date.now() + ms;
  let last;
  while (Date.now() < deadline) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (error) {
      last = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw Error(
    label + (last ? ": " + last.message : "") + (stderr ? "\n" + stderr : ""),
  );
}

async function api(path, { method = "GET", headers, body, raw } = {}) {
  const response = await fetch(base + path, { method, headers, body });
  if (raw) return response;
  const text = await response.text();
  let json;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: response.status, headers: response.headers, json, text };
}

function studio(path, body) {
  return api(path, {
    method: "POST",
    headers: { "x-studio": "1", "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function stopServer() {
  if (!child || child.exitCode !== null) return;
  child.kill("SIGTERM");
  const exited = once(child, "exit");
  const timer = setTimeout(() => child.kill("SIGKILL"), 2000);
  await exited;
  clearTimeout(timer);
}

before(async () => {
  const port = await freePort();
  base = "http://127.0.0.1:" + port;
  child = spawn(process.execPath, ["src/server.js"], {
    cwd: root,
    env: { ...process.env, PORT: String(port), VC_DATA: data },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", () => {});
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
  });
  child.on("exit", (code) => {
    if (code) stderr += "\nserver exited " + code;
  });
  await waitFor(
    async () => (await fetch(base + "/timeline")).ok,
    10000,
    "Server did not start",
  );
});

after(async () => {
  await stopServer();
  rmSync(work, { recursive: true, force: true });
});

test(
  "local episode HTTP workflow stays isolated from Orbit",
  { timeout: 120000 },
  async () => {
    const orbit = await api("/timeline");
    assert.equal(orbit.status, 200);
    assert.equal(
      orbit.json.layers.find((layer) => layer.id === "title").text,
      "Orbit",
    );
    const orbitRevision = orbit.json.revision;

    const listed = await api("/api/episodes");
    assert.equal(listed.status, 200);
    assert.deepEqual(listed.json.episodes, []);

    const denied = await api("/api/episodes/import?name=take.mp4", {
      method: "POST",
      body: readFileSync(clip("denied.mp4")),
    });
    assert.equal(denied.status, 403);

    const badName = await api("/api/episodes/import?name=notes.txt", {
      method: "POST",
      headers: { "x-studio": "1" },
      body: readFileSync(join(work, "denied.mp4")),
    });
    assert.equal(badName.status, 400);
    assert.match(String(badName.json.error), /MP4|MOV/i);

    const empty = await api("/api/episodes/import?name=empty.mp4", {
      method: "POST",
      headers: { "x-studio": "1" },
      body: Buffer.alloc(0),
    });
    assert.equal(empty.status, 400);
    assert.deepEqual((await api("/api/episodes")).json.episodes, []);

    const sourceFile = clip("take.mp4");
    const imported = await api("/api/episodes/import?name=take.mp4", {
      method: "POST",
      headers: { "x-studio": "1", "content-type": "video/mp4" },
      body: readFileSync(sourceFile),
      raw: true,
    });
    assert.equal(imported.status, 200, await imported.clone().text());
    let episode = await imported.json();
    const { id } = episode;
    assert.equal(episode.revision, 0);
    assert.equal(episode.source.hasAudio, true);
    assert.equal(episode.source.frames, 12);
    assert.equal(episode.source.name, "take.mp4");
    assert.equal(episode.name, "take");
    for (const version of Object.values(episode.outputs)) {
      assert.equal(version.title, "", "The filename must not be burned in");
      assert.equal(version.post, "");
    }
    const capture = (await api("/api/episodes/" + id + "/recording")).json;
    assert.equal(capture.codec, "h264");
    assert.equal(capture.audio.codec, "aac");
    assert.equal(capture.bytes, readFileSync(sourceFile).length);
    assert.equal("tags" in capture, false);
    assert.equal((await api("/api/episodes")).json.episodes[0].id, id);

    const source = await api("/api/episodes/" + id + "/source.mp4", {
      raw: true,
    });
    assert.equal(source.status, 200);
    assert.equal(source.headers.get("accept-ranges"), "bytes");
    assert.equal(source.headers.get("content-type"), "video/mp4");
    const sourceBytes = Buffer.from(await source.arrayBuffer());
    assert.ok(sourceBytes.length > 32);
    assert.equal(sourceBytes.subarray(4, 8).toString(), "ftyp");

    const ranged = await api("/api/episodes/" + id + "/source.mp4", {
      headers: { range: "bytes=0-15" },
      raw: true,
    });
    assert.equal(ranged.status, 206);
    assert.equal(
      ranged.headers.get("content-range"),
      "bytes 0-15/" + sourceBytes.length,
    );
    assert.deepEqual(
      Buffer.from(await ranged.arrayBuffer()),
      sourceBytes.subarray(0, 16),
    );

    const unsatisfiable = await api("/api/episodes/" + id + "/source.mp4", {
      headers: { range: "bytes=999999-9999999" },
      raw: true,
    });
    assert.equal(unsatisfiable.status, 416);

    const poster = await api("/api/episodes/" + id + "/poster.jpg", {
      raw: true,
    });
    assert.equal(poster.status, 200);
    const posterBytes = Buffer.from(await poster.arrayBuffer());
    assert.equal(posterBytes[0], 0xff);
    assert.equal(posterBytes[1], 0xd8);

    const edited = await studio("/api/episodes/" + id + "/edit", {
      revision: 0,
      operations: [
        {
          type: "captions",
          cues: [{ start: 0, end: 8, text: "Hello episode" }],
        },
        { type: "edit", channel: "tiktok", changes: { post: "TikTok copy" } },
        { type: "edit", channel: "youtube", changes: { post: "YouTube copy" } },
        { type: "edit", channel: "x", changes: { post: "X copy" } },
        {
          type: "edit",
          channel: "instagram",
          changes: { post: "Instagram copy", title: "Hold" },
        },
      ],
    });
    assert.equal(edited.status, 200, edited.text);
    episode = edited.json;
    assert.equal(episode.revision, 1);
    assert.equal(episode.outputs.instagram.title, "Hold");
    assert.equal(episode.outputs.tiktok.post, "TikTok copy");
    assert.equal(episode.outputs.x.title, "");

    const stale = await studio("/api/episodes/" + id + "/edit", {
      revision: 0,
      operations: [{ type: "rename", name: "Stale" }],
    });
    assert.equal(stale.status, 409);
    assert.equal((await api("/api/episodes/" + id)).json.revision, 1);

    const approved = await studio("/api/episodes/" + id + "/edit", {
      revision: 1,
      operations: channels.map((channel) => ({
        type: "approve",
        channel,
        approved: true,
      })),
    });
    assert.equal(approved.status, 200, approved.text);
    episode = approved.json;
    assert.equal(episode.revision, 2);
    for (const channel of channels) {
      assert.equal(episode.outputs[channel].approved, true);
      assert.equal(episode.outputs[channel].approval.by, "local");
      assert.equal(episode.outputs[channel].approval.revision, 2);
      assert.ok(
        Number.isFinite(Date.parse(episode.outputs[channel].approval.at)),
      );
    }

    const moved = await studio("/api/episodes/" + id + "/edit", {
      revision: 2,
      operations: [
        {
          type: "edit",
          channel: "instagram",
          changes: { title: "Moved title", x: 0.53 },
        },
      ],
    });
    assert.equal(moved.status, 200, moved.text);
    episode = moved.json;
    assert.equal(episode.revision, 3);
    assert.equal(episode.outputs.instagram.approved, false);
    assert.equal(episode.outputs.instagram.approval, undefined);
    assert.equal(episode.outputs.instagram.title, "Moved title");
    for (const channel of ["tiktok", "youtube", "x"]) {
      assert.equal(episode.outputs[channel].approved, true);
      assert.equal(episode.outputs[channel].title, "");
      assert.deepEqual(
        episode.outputs[channel].approval,
        approved.json.outputs[channel].approval,
      );
    }
    assert.equal(episode.outputs.youtube.post, "YouTube copy");

    const staleRestore = await studio("/api/episodes/" + id + "/restore", {
      revision: 2,
      from: 1,
    });
    assert.equal(staleRestore.status, 409);

    const restored = await studio("/api/episodes/" + id + "/restore", {
      revision: 3,
      from: 2,
    });
    assert.equal(restored.status, 200, restored.text);
    episode = restored.json;
    assert.equal(episode.revision, 4);
    assert.equal(episode.outputs.instagram.title, "Hold");
    assert.equal(episode.outputs.instagram.approved, true);
    assert.deepEqual(
      (await api("/api/episodes/" + id + "?revision=2")).json.outputs,
      approved.json.outputs,
    );
    assert.equal(
      (await api("/api/episodes/" + id + "?revision=3")).json.outputs.instagram
        .title,
      "Moved title",
    );

    const trimmed = await studio("/api/episodes/" + id + "/edit", {
      revision: 4,
      operations: [{ type: "cut", starts: [0, 1, 2], opening: 0, end: 4 }],
    });
    assert.equal(trimmed.status, 200, trimmed.text);
    episode = trimmed.json;
    assert.equal(episode.end - episode.starts[episode.opening], 4);
    for (const channel of channels)
      assert.equal(episode.outputs[channel].approved, false);

    const unknown = await studio("/api/episodes/" + id + "/exports", {
      revision: episode.revision,
      channels: ["linkedin"],
    });
    assert.equal(unknown.status, 400);

    const started = await studio("/api/episodes/" + id + "/exports", {
      revision: episode.revision,
      channels,
    });
    assert.equal(started.status, 200, started.text);
    const job = started.json;
    assert.equal(job.status, "rendering");
    assert.deepEqual(job.channels, channels);

    async function assertNoPartial(jobId) {
      const working = await api(
        "/api/episodes/" +
          id +
          "/exports/.working-" +
          jobId +
          "/tiktok/video.mp4",
        { raw: true },
      );
      assert.notEqual(working.status, 200);

      const zip = await api(
        "/api/episodes/" + id + "/exports/" + jobId + "/download.zip",
        {
          raw: true,
        },
      );
      if (zip.status === 200) {
        const bytes = Buffer.from(await zip.arrayBuffer());
        assert.equal(bytes.subarray(0, 2).toString(), "PK");
        for (const channel of channels)
          for (const file of assets)
            assert.ok(
              bytes.includes(Buffer.from(channel + "/" + file)),
              channel + "/" + file,
            );
      } else {
        assert.match(zip.headers.get("content-type") || "", /json/);
      }

      const video = await api(
        "/api/episodes/" + id + "/exports/" + jobId + "/tiktok/video.mp4",
        { raw: true },
      );
      if (video.status === 200) {
        const out = join(work, "partial-check.mp4");
        writeFileSync(out, Buffer.from(await video.arrayBuffer()));
        const stream = probe(out).streams.find(
          (item) => item.codec_type === "video",
        );
        assert.equal(Number(stream.nb_read_frames || stream.nb_frames), 4);
      } else {
        assert.match(video.headers.get("content-type") || "", /json/);
      }

      // The encoder atomically renames its directory. It can finish while an
      // earlier HTTP response is in transit, so bracket the response with disk
      // observations. A visible directory must already contain the whole set.
      const deliveries = join(data, "episodes", id, "deliveries");
      const visibleBefore =
        existsSync(deliveries) && readdirSync(deliveries).includes(jobId);
      const current = (await api("/api/episodes/" + id + "/exports")).json.find(
        (item) => item.id === jobId,
      );
      if (visibleBefore) assert.equal(current?.status, "complete");
      const visibleAfter = existsSync(join(deliveries, jobId));
      if (current?.status === "complete") assert.ok(visibleAfter);
      if (visibleAfter) {
        for (const channel of channels)
          for (const file of assets)
            assert.ok(
              existsSync(join(deliveries, jobId, channel, file)),
              channel + "/" + file,
            );
      }
    }

    await assertNoPartial(job.id);
    const deadline = Date.now() + 90000;
    let ready;
    while (Date.now() < deadline) {
      const listedJobs = await api("/api/episodes/" + id + "/exports");
      assert.equal(listedJobs.status, 200);
      const current = listedJobs.json.find((item) => item.id === job.id);
      if (current?.status === "failed" || current?.status === "cancelled")
        throw Error(current.message || current.status);
      if (current?.status === "complete") {
        ready = current;
        break;
      }
      await assertNoPartial(job.id);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.ok(ready, "Export did not become ready");
    assert.equal(ready.status, "complete");
    assert.equal(ready.progress, 1);
    assert.equal(ready.revision, episode.revision);
    const checked = await api(
      "/api/episodes/" + id + "/exports/" + job.id + "/tiktok/verify",
    );
    assert.equal(checked.status, 200);
    assert.equal(checked.json.manifestSha256, ready.manifests.tiktok);
    assert.match(checked.json.videoSha256, /^[a-f0-9]{64}$/);

    const zipResponse = await api(
      "/api/episodes/" + id + "/exports/" + job.id + "/download.zip",
      {
        raw: true,
      },
    );
    assert.equal(zipResponse.status, 200);
    assert.equal(zipResponse.headers.get("content-type"), "application/zip");
    const zip = Buffer.from(await zipResponse.arrayBuffer());
    assert.equal(zip.subarray(0, 2).toString(), "PK");
    for (const channel of channels) {
      for (const file of assets) {
        assert.ok(
          zip.includes(Buffer.from(channel + "/" + file)),
          channel + "/" + file,
        );
        const downloaded = await api(
          "/api/episodes/" +
            id +
            "/exports/" +
            job.id +
            "/" +
            channel +
            "/" +
            file,
          { raw: true },
        );
        assert.equal(downloaded.status, 200, channel + "/" + file);
        const bytes = Buffer.from(await downloaded.arrayBuffer());
        assert.ok(bytes.length > 0, channel + "/" + file);
        if (file === "video.mp4") {
          const rangedVideo = await api(
            "/api/episodes/" +
              id +
              "/exports/" +
              job.id +
              "/" +
              channel +
              "/video.mp4",
            { headers: { range: "bytes=0-7" }, raw: true },
          );
          assert.equal(rangedVideo.status, 206);
          assert.deepEqual(
            Buffer.from(await rangedVideo.arrayBuffer()),
            bytes.subarray(0, 8),
          );
          const out = join(work, channel + ".mp4");
          writeFileSync(out, bytes);
          const info = probe(out);
          const video = info.streams.find(
            (stream) => stream.codec_type === "video",
          );
          const audio = info.streams.find(
            (stream) => stream.codec_type === "audio",
          );
          assert.equal(video.codec_name, "h264");
          assert.equal(Number(video.nb_read_frames || video.nb_frames), 4);
          assert.equal(audio.codec_name, "aac");
          const size = channel === "x" ? [1920, 1080] : [1080, 1920];
          assert.deepEqual([video.width, video.height], size);
        }
        if (file === "cover.jpg") {
          assert.equal(bytes[0], 0xff);
          assert.equal(bytes[1], 0xd8);
        }
        if (file === "captions.srt")
          assert.match(bytes.toString(), /Hello episode/);
        if (file === "post.txt") {
          const expected = {
            tiktok: "TikTok copy",
            youtube: "YouTube copy",
            x: "X copy",
            instagram: "Instagram copy",
          };
          assert.equal(bytes.toString(), expected[channel]);
        }
        if (file === "manifest.json") {
          const manifest = JSON.parse(bytes.toString());
          assert.equal(manifest.channel, channel);
          assert.equal(manifest.trim.frames, 4);
          assert.equal(manifest.id, id);
        }
      }
    }

    const leftover = join(data, "episodes", id, "deliveries");
    assert.deepEqual(
      readdirSync(leftover).filter((name) => name.startsWith(".working-")),
      [],
    );
    const missing = await api(
      "/api/episodes/" + id + "/exports/" + job.id + "/tiktok/secret.env",
      { raw: true },
    );
    assert.notEqual(missing.status, 200);

    const afterOrbit = await api("/timeline");
    assert.equal(afterOrbit.json.revision, orbitRevision);
    assert.equal(
      afterOrbit.json.layers.find((layer) => layer.id === "title").text,
      "Orbit",
    );
    assert.equal(afterOrbit.json.name, "Orbital study");
  },
);
