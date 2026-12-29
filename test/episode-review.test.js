import { test } from "node:test";
import assert from "node:assert/strict";
import { reviewChanges, affectedApprovals } from "../studio/episodes/review.js";

const CHANNELS = ["tiktok", "youtube", "x", "instagram"];

const output = (overrides = {}) => ({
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
  ...overrides,
});

function episode(overrides = {}) {
  const base = output();
  return {
    id: "ep",
    revision: 0,
    name: "Sample",
    source: {
      name: "sample.mp4",
      width: 1280,
      height: 720,
      frames: 360,
      hasAudio: true,
      peaks: [0, 0.8],
    },
    starts: [0, 30, 60],
    opening: 1,
    end: 360,
    cues: [{ start: 0, end: 75, text: "Hello" }],
    outputs: {
      tiktok: { ...base },
      youtube: { ...base },
      x: { ...base },
      instagram: { ...base },
    },
    ...overrides,
  };
}

function clone(value) {
  return structuredClone(value);
}

function emptyReview() {
  return {
    ranges: [],
    fields: [],
    audioChanged: false,
    durationChanged: false,
  };
}

test("manual edits identify exactly which approvals would be reopened", () => {
  const ep = episode();
  ep.outputs.instagram.approved = ep.outputs.x.approved = true;
  assert.deepEqual(
    affectedApprovals(ep, [
      { type: "edit", channel: "instagram", changes: { y: 0.2 } },
    ]),
    ["instagram"],
  );
  assert.deepEqual(
    affectedApprovals(ep, [
      { type: "edit", channel: "tiktok", changes: { title: "Other" } },
    ]),
    [],
  );
  assert.deepEqual(
    affectedApprovals(ep, [{ type: "cut", starts: [1, 30, 60] }]),
    [],
  );
  assert.deepEqual(
    affectedApprovals(ep, [{ type: "cut", opening: 0 }]).sort(),
    ["instagram", "x"],
  );
  assert.deepEqual(
    affectedApprovals(ep, [{ type: "captions", cues: [] }]).sort(),
    ["instagram", "x"],
  );
  assert.deepEqual(
    affectedApprovals(ep, [{ type: "approve", channel: "x", approved: false }]),
    [],
  );
  assert.equal(ep.outputs.instagram.y, 0.24);
  assert.ok(ep.outputs.x.approved);
});

test("long transcripts handle gaps and different cue boundaries by source frame", () => {
  const cues = Array.from({ length: 3000 }, (_, i) => ({
    start: i * 6,
    end: i * 6 + 5,
    text: "Line " + i,
  }));
  const a = episode({ cues, end: 18000 });
  a.source.frames = 18000;
  const b = clone(a);
  b.cues[4].text = "Outside the cut";
  b.cues[10].start++;
  b.cues[11].end--;
  b.cues.at(-1).text = "Last line";
  assert.deepEqual(reviewChanges(a, b, "x").ranges, [
    { start: 60, end: 61 },
    { start: 70, end: 71 },
    { start: 17994, end: 17999 },
  ]);
});

test("changing Instagram y only marks the visible title window", () => {
  const before = episode();
  const after = clone(before);
  after.revision = 1;
  after.outputs.instagram.y = 0.31;
  const start = before.starts[before.opening];

  assert.deepEqual(reviewChanges(before, after, "instagram"), {
    ranges: [{ start, end: start + 90 }],
    fields: ["title position"],
    audioChanged: false,
    durationChanged: false,
  });
  for (const channel of ["tiktok", "youtube", "x"])
    assert.deepEqual(reviewChanges(before, after, channel), emptyReview());
});

test("identical revisions and unknown channels", () => {
  const before = episode();
  assert.deepEqual(
    reviewChanges(before, clone(before), "instagram"),
    emptyReview(),
  );
  assert.throws(() => reviewChanges(before, before, "reels"), /channel/i);
  assert.deepEqual(Object.keys(reviewChanges(before, before, "x")).sort(), [
    "audioChanged",
    "durationChanged",
    "fields",
    "ranges",
  ]);
});

test("metadata-only post, approval, rename and unused opening stay visually empty", () => {
  const before = episode();

  const posted = clone(before);
  posted.outputs.instagram.post = "Ship it";
  assert.deepEqual(reviewChanges(before, posted, "instagram"), {
    ranges: [],
    fields: ["post"],
    audioChanged: false,
    durationChanged: false,
  });
  assert.deepEqual(reviewChanges(before, posted, "tiktok"), emptyReview());

  const approved = clone(before);
  approved.outputs.x.approved = true;
  assert.deepEqual(reviewChanges(before, approved, "x"), {
    ranges: [],
    fields: ["approval"],
    audioChanged: false,
    durationChanged: false,
  });

  const renamed = clone(before);
  renamed.name = "Renamed";
  for (const channel of CHANNELS)
    assert.deepEqual(reviewChanges(before, renamed, channel), emptyReview());

  const unused = clone(before);
  unused.starts = [0, 30, 90];
  for (const channel of CHANNELS)
    assert.deepEqual(reviewChanges(before, unused, channel), emptyReview());
});

test("title text, empty titles and titleFrames respect the visible window", () => {
  const before = episode();
  const start = 30;

  const titled = clone(before);
  titled.outputs.instagram.title = "New title";
  assert.deepEqual(reviewChanges(before, titled, "instagram").ranges, [
    { start, end: start + 90 },
  ]);

  const shorter = clone(before);
  shorter.outputs.instagram.titleFrames = 40;
  assert.deepEqual(reviewChanges(before, shorter, "instagram"), {
    ranges: [{ start: start + 40, end: start + 90 }],
    fields: ["title frames"],
    audioChanged: false,
    durationChanged: false,
  });

  const blank = episode({
    outputs: {
      tiktok: output({ title: "  " }),
      youtube: output({ title: "  " }),
      x: output({ title: "  " }),
      instagram: output({ title: "  " }),
    },
  });
  const moved = clone(blank);
  moved.outputs.instagram.y = 0.4;
  moved.outputs.instagram.titleFrames = 12;
  assert.deepEqual(reviewChanges(blank, moved, "instagram"), {
    ranges: [],
    fields: ["title frames", "title position"],
    audioChanged: false,
    durationChanged: false,
  });
});

test("crop and fit changes cover the current cut", () => {
  const before = episode();
  const after = clone(before);
  after.outputs.youtube.fit = "contain";
  after.outputs.youtube.focusX = 0.2;
  assert.deepEqual(reviewChanges(before, after, "youtube"), {
    ranges: [{ start: 30, end: 360 }],
    fields: ["fit", "crop"],
    audioChanged: false,
    durationChanged: false,
  });
  assert.deepEqual(reviewChanges(before, after, "instagram"), emptyReview());
});

test("caption display and sidecar changes follow the trim", () => {
  const before = episode();

  const rewritten = clone(before);
  rewritten.cues = [{ start: 0, end: 75, text: "Hi" }];
  assert.deepEqual(reviewChanges(before, rewritten, "instagram"), {
    ranges: [{ start: 30, end: 75 }],
    fields: ["sidecar captions"],
    audioChanged: false,
    durationChanged: false,
  });

  const hidden = clone(before);
  hidden.outputs.instagram.captions = false;
  const hiddenRewrite = clone(hidden);
  hiddenRewrite.cues = [{ start: 0, end: 75, text: "Hi" }];
  assert.deepEqual(reviewChanges(hidden, hiddenRewrite, "instagram"), {
    ranges: [],
    fields: ["sidecar captions"],
    audioChanged: false,
    durationChanged: false,
  });
  assert.deepEqual(reviewChanges(before, hidden, "instagram").ranges, [
    { start: 30, end: 75 },
  ]);

  const outside = clone(before);
  outside.cues = [
    { start: 0, end: 75, text: "Hello" },
    { start: 400, end: 420, text: "Later" },
  ];
  outside.source.frames = 420;
  assert.deepEqual(reviewChanges(before, outside, "instagram"), emptyReview());
});

test("cut changes cover both trims and flag audio only when the source has it", () => {
  const before = episode();
  const shifted = clone(before);
  shifted.starts = [0, 50, 60];
  shifted.end = 380;
  shifted.source.frames = 380;
  assert.deepEqual(reviewChanges(before, shifted, "instagram"), {
    ranges: [{ start: 30, end: 380 }],
    fields: ["cut", "sidecar captions"],
    audioChanged: true,
    durationChanged: false,
  });

  const silent = episode({
    source: {
      name: "sample.mp4",
      width: 1280,
      height: 720,
      frames: 360,
      hasAudio: false,
      peaks: [],
    },
    cues: [],
  });
  const shorter = clone(silent);
  shorter.end = 300;
  const review = reviewChanges(silent, shorter, "x");
  assert.deepEqual(review.ranges, [{ start: 30, end: 360 }]);
  assert.equal(review.audioChanged, false);
  assert.equal(review.durationChanged, true);
  assert.ok(review.fields.includes("cut"));
  assert.equal(
    review.fields.some((field) => CHANNELS.includes(field)),
    false,
  );

  const split = clone(before);
  split.opening = 0;
  split.starts = [0, 30, 60];
  split.end = 20;
  const splitReview = reviewChanges(before, split, "tiktok");
  assert.deepEqual(splitReview.ranges, [
    { start: 0, end: 20 },
    { start: 30, end: 360 },
  ]);
  assert.equal(splitReview.audioChanged, true);
  assert.equal(splitReview.durationChanged, true);
});
