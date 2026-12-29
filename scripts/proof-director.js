// Exercise the real read-only planner and writer through stdio. Prove the
// alternate opening survives transfer without duplicating media or approving.
import assert from "node:assert/strict";
import { createWriteStream } from "node:fs";
import { join } from "node:path";

export async function proveDirection(call, skill, dir, seconds) {
  const { home } = await import("../src/state.js");
  assert.equal(home, dir);
  const { packProject, unpackProject } =
    await import("../src/workspace/portable.js");
  const { readEpisode } = await import("../src/episodes/store.js");
  const request = async (tool, args) =>
    JSON.parse((await call(tool, args)).text);
  const plan = await request("plan_director_cut", {
    skill,
    language: "es",
    seconds,
  });
  const { id, revision } = await request(
    "create_episode_from_script",
    plan.script,
  );
  const original = readEpisode(id);
  const previous = readEpisode(id, revision - 1);
  assert.equal(previous.cues[0].text, plan.script.alternateOpening);
  assert.deepEqual(original.cues.slice(1), previous.cues.slice(1));
  assert.deepEqual(original.outputs, previous.outputs);
  const reviews = {};
  for (const [channel, output] of Object.entries(original.outputs)) {
    const { ranges, durationChanged, audioChanged } = await request(
      "compare_episode",
      { id, revision, from: revision - 1, channel },
    );
    assert.deepEqual(ranges, plan.changed);
    assert.equal(durationChanged, false);
    assert.equal(audioChanged, false);
    assert.equal(output.approved, false);
    reviews[channel] = { ranges, durationChanged, audioChanged };
    if (channel !== "x" && channel !== "instagram") continue;
    const { pace } = await request("get_episode_plan", {
      id,
      revision,
      channel,
    });
    assert.equal(pace.issueCount, 0);
    assert.equal(pace.frames, seconds * 30);
    const end = original.cues[0].end;
    for (const frame of [
      0,
      Math.floor(end / 2),
      end - 1,
      end,
      Math.floor(plan.frames / 2),
      plan.frames - 1,
    ]) {
      const preview = async (revision) =>
        (await call("preview_episode_frame", { id, revision, channel, frame }))
          .data;
      const [a, b] = await Promise.all([
        preview(revision),
        preview(revision - 1),
      ]);
      if (frame >= end)
        assert.equal(a === b, true, "Frame after opening changed");
      if (frame === Math.floor(end / 2))
        assert.equal(a !== b, true, "Alternate opening is invisible");
    }
  }
  const archive = join(dir, skill + ".zip");
  await packProject(id, revision, createWriteStream(archive));
  const ep = await unpackProject(archive);
  assert.notEqual(ep.id, id);
  assert.deepEqual(ep.cues, original.cues);
  assert.deepEqual(ep.source.assembly, original.source.assembly);
  assert.deepEqual(ep.outputs, original.outputs);
  assert.deepEqual(readEpisode(ep.id, revision - 1).cues, previous.cues);
  const opening = {
    before: previous.cues[0].text,
    after: ep.cues[0].text,
    reviews,
  };
  return { ep, archive, opening, frameCount: plan.frames };
}
