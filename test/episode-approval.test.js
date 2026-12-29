import { test } from "node:test";
import assert from "node:assert/strict";
import { reviewMarkers, unseenSummary } from "../studio/episodes/approval.js";

const CHANNELS = ["tiktok", "youtube", "x", "instagram"];

function episode() {
  const output = {
    title: "Example",
    post: "",
    titleFrames: 90,
    x: 0.5,
    y: 0.24,
    fit: "cover",
    focusX: 0.5,
    focusY: 0.5,
    captions: true,
    approved: false,
  };
  return {
    id: "ep",
    revision: 1,
    name: "Sample",
    source: { frames: 360, hasAudio: false },
    starts: [0, 30, 60],
    opening: 0,
    end: 360,
    cues: [{ start: 0, end: 75, text: "Hello" }],
    outputs: Object.fromEntries(CHANNELS.map((key) => [key, { ...output }])),
  };
}

function next(previous, change) {
  const ep = structuredClone(previous);
  ep.revision++;
  change?.(ep);
  return ep;
}

const unseen = (markers, ep) =>
  CHANNELS.filter((key) => markers.unseen(ep, key));

function opened() {
  const markers = reviewMarkers();
  const first = episode();
  markers.follow(first, undefined, "open");
  return { markers, first };
}

test("only destinations another writer changed need another look", () => {
  const { markers, first } = opened();
  const external = next(first, (ep) => (ep.outputs.youtube.title = "New"));
  markers.follow(external, first, "external");
  assert.deepEqual(unseen(markers, external), ["youtube"]);
  assert.equal(markers.unseen(external, "youtube").revision, 1);
  const renamed = next(external, (ep) => (ep.name = "Renamed"));
  markers.follow(renamed, external, "external");
  assert.deepEqual(unseen(markers, renamed), ["youtube"]);
  assert.equal(markers.unseen(renamed, "youtube").revision, 1);
});

test("this tab's edits do not acknowledge another writer's change", () => {
  const { markers, first } = opened();
  const external = next(first, (ep) => (ep.outputs.x.title = "Agent"));
  markers.follow(external, first, "external");
  const own = next(external, (ep) => {
    ep.outputs.x.post = "Mine";
    ep.outputs.tiktok.post = "Mine";
  });
  markers.follow(own, external, "edit");
  assert.deepEqual(unseen(markers, own), ["x"]);
  markers.acknowledge(own, "x");
  assert.deepEqual(unseen(markers, own), []);
});

test("approval decisions and shared cuts count as changes", () => {
  const { markers, first } = opened();
  const approved = next(first, (ep) => (ep.outputs.x.approved = true));
  markers.follow(approved, first, "external");
  assert.deepEqual(unseen(markers, approved), ["x"]);
  markers.acknowledge(approved, "x");
  const receipt = next(approved, (ep) => {
    ep.outputs.x.approval = { by: "reviewer", revision: 3 };
  });
  markers.follow(receipt, approved, "external");
  assert.deepEqual(unseen(markers, receipt), []);
  const cut = next(approved, (ep) => (ep.end = 300));
  markers.follow(cut, approved, "external");
  assert.deepEqual(unseen(markers, cut), CHANNELS);
});

test("a reverted change and a reopened project keep an accurate marker", () => {
  const { markers, first } = opened();
  const external = next(first, (ep) => (ep.outputs.instagram.title = "Other"));
  // Switching back to a project must not forget what was last seen.
  markers.follow(external, undefined, "open");
  assert.deepEqual(unseen(markers, external), ["instagram"]);
  const reverted = next(external, (ep) => {
    ep.outputs.instagram.title = "Example";
  });
  markers.follow(reverted, external, "external");
  assert.deepEqual(unseen(markers, reverted), []);
});

test("the summary quotes short text changes", () => {
  const before = episode();
  const after = next(before, (ep) => (ep.outputs.x.post = "Hello"));
  assert.deepEqual(unseenSummary(before, after, "x"), {
    fields: ["post text"],
    texts: [{ label: "Post text", from: "", to: "Hello" }],
  });
});
