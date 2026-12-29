// An isolated editorial test. Change exactly the opening line, verify both
// clocks, then render a freshly restored project so both versions travel.
import assert from "node:assert/strict";
import { createWriteStream } from "node:fs";
import { join } from "node:path";

export async function tryOpening(call, template, dir) {
  const { home } = await import("../src/state.js");
  assert.equal(home, dir);
  const { packProject, unpackProject } =
    await import("../src/workspace/portable.js");
  const { readEpisode } = await import("../src/episodes/store.js");
  const request = async (tool, args) =>
    JSON.parse((await call(tool, args)).text);
  const { film, variantB } = template;
  const { id } = await request("create_episode_from_film", { film });
  const base = await request("get_episode", { id });
  assert.equal(base.cueCount, base.cues.length);
  assert.equal(base.nextCueOffset, null);
  const first = base.cues[0];
  const frames = [
    first.start,
    Math.floor((first.start + first.end) / 2),
    first.end - 1,
    first.end,
    120,
    239,
  ];
  const sample = async (revision, channel, frame) => {
    const image = await call("preview_episode_frame", {
      id,
      revision,
      channel,
      frame,
    });
    assert.equal(image.mimeType, "image/png");
    return image.data;
  };
  const photos = new Map();
  for (const key of ["instagram", "x"]) {
    for (const frame of frames)
      photos.set(key + frame, await sample(base.revision, key, frame));
  }
  const cues = structuredClone(base.cues);
  cues[0].text = variantB[0];
  assert.notEqual(cues[0].text, first.text);
  const next = await request("edit_episode", {
    id,
    revision: base.revision,
    operations: [{ type: "captions", cues }],
  });
  const reviews = {};
  for (const channel of Object.keys(base.outputs)) {
    const report = await request("compare_episode", {
      id,
      from: base.revision,
      revision: next.revision,
      channel,
    });
    const { ranges, durationChanged, audioChanged } = report;
    assert.equal(durationChanged, false);
    assert.equal(audioChanged, false);
    assert.deepEqual(ranges, [{ start: first.start, end: first.end }]);
    reviews[channel] = { ranges, durationChanged, audioChanged };
    for (const frame of frames) {
      const original = photos.get(channel + frame);
      if (!original) continue;
      const after = await sample(next.revision, channel, frame);
      assert.equal(
        original === after,
        frame >= first.end,
        channel + " at frame " + frame,
      );
    }
  }
  const archive = join(dir, film + "-b.zip");
  await packProject(id, next.revision, createWriteStream(archive));
  const ep = await unpackProject(archive);
  assert.notEqual(id, ep.id);
  assert.deepEqual(ep.cues, cues);
  assert.deepEqual(ep.outputs, base.outputs);
  assert.deepEqual(readEpisode(ep.id, base.revision).cues, base.cues);
  const opening = { before: first.text, after: cues[0].text, frames, reviews };
  console.log("Verified opening", film, JSON.stringify(opening));
  return { ep, archive, opening };
}
