import { after, afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { suggestStarts } from "../studio/episodes/captions.js";

const temp = mkdtempSync(join(tmpdir(), "vc-store-"));
const data = join(temp, "data");
const root = join(data, "episodes");
const store = new URL("../src/episodes/store.js", import.meta.url);
const original = process.env.VC_DATA;
process.env.VC_DATA = data;
after(() => {
  if (original === undefined) delete process.env.VC_DATA;
  else process.env.VC_DATA = original;
  rmSync(temp, { recursive: true, force: true });
});
afterEach(() => rmSync(root, { force: true, recursive: true }));
const {
  createEpisode,
  editEpisode,
  episodeDir,
  listEpisodes,
  operationSchema,
  readEpisode,
  restoreEpisode,
} = await import(store);
assert.equal((await import("../src/state.js")).home, data);

const source = {
  name: "Synthetic sample.mov",
  width: 1280,
  height: 720,
  frames: 360,
  hasAudio: true,
  peaks: [0, 0.8, 1],
};
const channels = ["tiktok", "youtube", "x", "instagram"];
const human = { human: true };
const approve = (channel) => ({ type: "approve", channel, approved: true });
const edit = (channel, changes) => ({ type: "edit", channel, changes });
const rename = (name) => ({ type: "rename", name });
const captions = (cues) => ({ type: "captions", cues });
const cue = (start, end, text = "Hello") => ({ start, end, text });
const metadata = (id, revision) =>
  join(root, id, `revision-${revision}`, "episode.json");

function mediaDir() {
  const id = randomUUID();
  assert.equal(episodeDir(id), join(root, id));
  mkdirSync(episodeDir(id));
  return id;
}

function create(cues) {
  return createEpisode(mediaDir(), "Demo", source, cues);
}

test("initializes four independent outputs, suggests starts and lists latest edits first", () => {
  assert.deepEqual(listEpisodes(), []);
  assert.throws(() => createEpisode(randomUUID(), "Missing directory", source));
  const cues = [cue(0, 22), cue(22, 85), cue(89, 110)];
  const episode = create(cues);
  const { id } = episode;
  assert.deepEqual(episode.starts, suggestStarts(cues, source.frames));
  assert.equal(episode.opening, 0);
  assert.equal(episode.end, 360);
  assert.deepEqual(episode.source, source);
  assert.deepEqual(episode.cues, cues);
  for (const key of channels) {
    const output = episode.outputs[key];
    assert.equal(output.title, "Demo");
    assert.equal(output.post, "");
    assert.equal(output.titleFrames, 90);
    assert.equal(output.approved, false);
  }
  episode.outputs.x.title = "Local change";
  assert.equal(episode.outputs.instagram.title, "Demo");
  assert.equal(readEpisode(id).outputs.x.title, "Demo");
  assert.throws(() => createEpisode(id, "Again", source), /revision/i);
  const other = createEpisode(mediaDir(), "Other", { ...source, frames: 1 });
  assert.deepEqual(other.starts, [0, 0, 0]);
  utimesSync(metadata(other.id, 0), 1, 1);
  mediaDir(); // Not yet imported.
  mkdirSync(join(root, ".staging"));
  editEpisode(id, 0, [rename("Renamed")]);
  assert.deepEqual(listEpisodes(), [
    { id, revision: 1, name: "Renamed" },
    { id: other.id, revision: 0, name: "Other" },
  ]);
});

test("rejects invalid metadata and accepts the contract's upper bounds", () => {
  const id = mediaDir();
  for (const changes of [
    { frames: 0 },
    { frames: 18001 },
    { frames: 3.5 },
    { width: -1 },
    { height: Infinity },
    { hasAudio: 1 },
    { peaks: [1.01] },
    { peaks: [-0.1] },
    { peaks: Array(2049).fill(0) },
    { path: "other.mp4" },
  ]) {
    assert.throws(() => createEpisode(id, "Demo", { ...source, ...changes }));
  }
  for (const name of [
    "",
    "a".repeat(256),
    "/etc/file",
    "../take.mov",
    "..\\take.mov",
    "C:take.mp4",
    "AUX.mov",
    "a\0.mp4",
    "foo.",
    "foo ",
  ]) {
    assert.throws(() => createEpisode(id, "Demo", { ...source, name }));
  }
  assert.throws(() => createEpisode(id, " ", source));
  assert.throws(() => createEpisode(id, "Demo", source, [cue(360, 361)]));
  assert.deepEqual(readdirSync(episodeDir(id)), []);
  const cues = Array.from({ length: 3000 }, (_, i) =>
    cue(i, i + 1, "\x01".repeat(240)),
  );
  const episode = createEpisode(
    id,
    "a".repeat(80),
    {
      ...source,
      frames: 18000,
      name: "a".repeat(255),
      peaks: Array(2048).fill(1),
    },
    cues,
  );
  assert.deepEqual(readEpisode(id), episode);
  assert.equal(
    operationSchema.safeParse(captions([...cues, cue(3000, 3001)])).success,
    false,
  );
});

test("validates every operation, including overwritten fields and source-relative limits", () => {
  const initial = create();
  const { id } = initial;
  const invalid = [
    { type: "publish" },
    { type: "cut" },
    { type: "cut", opening: 3 },
    { type: "cut", starts: [1, 2] },
    { type: "cut", starts: [-1, 0, 1] },
    { type: "cut", starts: [0, 1, 3], end: 3 },
    { type: "cut", end: 3.5 },
    edit("x", {}),
    edit("x", { approved: true }),
    edit("constructor", { title: "x" }),
    edit("x", { x: 0.3, extra: true }),
    edit("x", { y: undefined }),
    edit("x", { x: NaN }),
    edit("x", { y: 1.5 }),
    edit("x", { fit: "fill" }),
    edit("x", { title: "t".repeat(121) }),
    edit("x", { post: "p".repeat(5001) }),
    edit("x", { titleFrames: 18001 }),
    edit("x", { focusX: -0.01 }),
    edit("x", { captions: 1 }),
    rename("n".repeat(81)),
    rename(""),
    { ...rename("Demo"), human: true },
    { ...approve("x"), approved: 1 },
    approve("unknown"),
    captions([cue(2, 2)]),
    captions([cue(3, 5), cue(0, 1)]),
    captions([cue(0, 3), cue(2, 4)]),
    captions([cue(1, 2, "")]),
    captions([cue(1, 2, "c".repeat(241))]),
    captions([{ ...cue(0, 1), url: "x" }]),
  ];
  for (const op of invalid) {
    assert.equal(
      operationSchema.safeParse(op).success,
      false,
      JSON.stringify(op),
    );
    assert.throws(() =>
      editEpisode(id, 0, [rename("Lost"), op, rename("Valid")], human),
    );
  }
  for (const ops of [
    [],
    [
      { type: "cut", end: 361 },
      { type: "cut", end: 360 },
    ],
    [
      { type: "cut", starts: [0, 1, 360] },
      { type: "cut", starts: [0, 1, 2] },
    ],
    [captions([cue(360, 361)]), captions([])],
  ])
    assert.throws(() => editEpisode(id, 0, ops));
  assert.deepEqual(readEpisode(id), initial);
  assert.throws(() => readEpisode(id, 1));
  const changes = {
    title: "t".repeat(120),
    post: "p".repeat(5000),
    titleFrames: 18000,
    x: 0,
    y: 1,
    fit: "contain",
    focusX: 1,
    focusY: 0,
    captions: false,
  };
  const next = editEpisode(id, 0, [
    { type: "cut", starts: [1, 1, 0], opening: 1, end: 2 },
    captions([cue(0, 1), cue(1, 360)]),
    edit("instagram", changes),
  ]);
  assert.deepEqual(next.outputs.instagram, { ...changes, approved: false });
  assert.equal(next.end, 2);
  assert.equal(next.cues.at(-1).end, 360);
});

test("one human title edit reopens only Instagram and restore appends the reviewed snapshot", () => {
  const initial = create();
  const { id } = initial;
  const approvals = channels.map(approve);
  for (const options of [
    undefined,
    { human: "true" },
    { human: 1 },
    Object.create(human),
  ])
    assert.throws(() => editEpisode(id, 0, approvals, options), /people/i);
  const reviewed = editEpisode(id, 0, approvals, human);
  const before = readFileSync(metadata(id, 1));
  const move = edit("instagram", { title: "<example>", x: 0.53 });
  assert.throws(() => editEpisode(id, 1, [rename("No"), move]), /approved/i);
  assert.throws(
    () => editEpisode(id, 1, [{ ...approve("instagram"), approved: false }]),
    /people/i,
  );
  assert.deepEqual(readEpisode(id), reviewed);
  const edited = editEpisode(id, 1, [move], human);
  const { approval, ...draft } = reviewed.outputs.instagram;
  assert.equal(approval.revision, 1);
  assert.deepEqual(edited.outputs.instagram, {
    ...draft,
    ...move.changes,
    approved: false,
  });
  for (const key of ["x", "youtube", "tiktok"]) {
    assert.equal(edited.outputs[key].approved, true);
    assert.deepEqual(edited.outputs[key], reviewed.outputs[key]);
  }
  assert.throws(() => editEpisode(id, 1, [move], human), /revision/i);
  assert.throws(() => restoreEpisode(id, 1, 0), /revision/i);
  for (const from of [2, 3, 1.5, -1, "1"])
    assert.throws(() => restoreEpisode(id, 2, from));
  const restored = restoreEpisode(id, 2, 1);
  assert.deepEqual(restored, { ...reviewed, revision: 3 });
  assert.deepEqual(readEpisode(id), restored);
  assert.deepEqual(readEpisode(id, 0), initial);
  assert.deepEqual(readEpisode(id, 1), reviewed);
  assert.deepEqual(readEpisode(id, 2), edited);
  assert.deepEqual(readFileSync(metadata(id, 1)), before);
  const revoked = editEpisode(
    id,
    3,
    [{ ...approve("x"), approved: false }],
    human,
  );
  assert.equal(revoked.outputs.x.approved, false);
  assert.equal(revoked.outputs.instagram.approved, true);
});

test("withdrawal survives repeated restores and approval evidence cannot be edited", () => {
  const { id } = create();
  const reviewer = { human: true, actorId: "sam" };
  const first = editEpisode(
    id,
    0,
    [approve("x"), approve("youtube")],
    reviewer,
  );
  assert.equal(first.outputs.x.approval.by, "sam");
  assert.equal(first.outputs.x.approval.revision, 1);
  assert.throws(() =>
    editEpisode(
      id,
      1,
      [
        edit("x", {
          approval: { ...first.outputs.x.approval, by: "forged" },
        }),
      ],
      human,
    ),
  );
  const undo = editEpisode(
    id,
    1,
    [{ ...approve("x"), approved: false }],
    reviewer,
  );
  assert.equal(undo.outputs.x.approval, undefined);
  restoreEpisode(id, 2, 0);
  const older = restoreEpisode(id, 3, 1);
  assert.equal(older.outputs.x.approved, false);
  assert.equal(older.outputs.x.approval, undefined);
  assert.deepEqual(older.outputs.youtube, first.outputs.youtube);
  const fresh = editEpisode(id, 4, [approve("x")], reviewer);
  assert.equal(fresh.outputs.x.approval.revision, 5);
  assert.equal(restoreEpisode(id, 5, 1).outputs.x.approved, false);
  assert.deepEqual(restoreEpisode(id, 6, 5).outputs.x, fresh.outputs.x);
  assert.deepEqual(readEpisode(id, 1), first);
});

test("protects the effective cut and trimmed SRT and respects approval order within one batch", () => {
  const { id } = create([cue(0, 100), cue(180, 210)]);
  const first = editEpisode(
    id,
    0,
    [
      { type: "cut", starts: [30, 30, 40], end: 180 },
      edit("x", { captions: false }),
      approve("x"),
      approve("youtube"),
      approve("instagram"),
      edit("instagram", { post: "Changed after review" }),
    ],
    human,
  );
  assert.equal(first.outputs.instagram.approved, false);
  const second = editEpisode(id, 1, [
    rename("Metadata"),
    edit("x", { title: "Demo" }),
    edit("tiktok", { title: "Draft" }),
    { type: "cut", starts: [30, 30, 45], opening: 1 },
    captions([cue(10, 100), cue(180, 210, "After the cut")]),
  ]);
  assert.equal(second.outputs.x.approved, true);
  assert.equal(second.outputs.youtube.approved, true);
  for (const op of [
    { type: "cut", opening: 2 },
    { type: "cut", end: 181 },
    { type: "cut", starts: [30, 31, 45] },
    captions([cue(30, 100, "Change")]),
  ])
    assert.throws(() => editEpisode(id, 2, [op]), /approved/i);
  const revised = editEpisode(id, 2, [captions([]), approve("youtube")], human);
  assert.equal(revised.outputs.x.approved, false);
  assert.equal(revised.outputs.youtube.approved, true);
  const cut = editEpisode(id, 3, [{ type: "cut", end: 179 }], human);
  assert.ok(channels.every((key) => !cut.outputs[key].approved));
});

test(
  "edit and restore in separate Node processes race for the same revision",
  { timeout: 15000 },
  async (t) => {
    const { id } = create();
    const prior = editEpisode(id, 0, [rename("Before")]);
    // Both writers must have staged a complete revision before we let either
    // attempt the real filesystem rename. A race before the read is insufficient.
    const worker = `
    import fs from "node:fs";
    import { syncBuiltinESMExports } from "node:module";
    import { editEpisode, restoreEpisode } from ${JSON.stringify(store.href)};
    const [, id, action] = process.argv;
    const rename = fs.renameSync;
    fs.renameSync = (...args) => {
      fs.writeSync(1, "ready");
      fs.readSync(0, Buffer.alloc(1));
      rename(...args);
    };
    syncBuiltinESMExports();
    try {
      if (action === "edit") editEpisode(id, 1, [{ type: "rename", name: "After" }]);
      else restoreEpisode(id, 1, 0);
    } catch (error) {
      if (!/latest revision/i.test(error.message)) throw error;
      process.exitCode = 2;
    }
  `;
    const writers = ["edit", "restore"].map((action) => {
      const child = spawn(
        process.execPath,
        ["--input-type=module", "-e", worker, id, action],
        {
          env: { ...process.env, VC_DATA: data },
          stdio: ["pipe", "pipe", "inherit"],
        },
      );
      t.after(() => child.kill());
      const exit = once(child, "exit").then(([code]) => code);
      const ready = Promise.race([
        once(child.stdout, "data").then(() => true),
        exit.then(() => false),
      ]);
      return { child, ready, exit };
    });
    const staged = await Promise.all(writers.map((w) => w.ready));
    assert.ok(staged.every(Boolean), "Writer exited before staging");
    assert.deepEqual(readEpisode(id), prior);
    assert.throws(() => readEpisode(id, 2));
    for (const { child } of writers) child.stdin.end("!");
    const results = await Promise.all(writers.map((w) => w.exit));
    assert.deepEqual([...results].sort(), [0, 2]);
    assert.deepEqual(readEpisode(id), {
      ...prior,
      revision: 2,
      name: results[0] === 0 ? "After" : "Demo",
    });
    assert.deepEqual(readEpisode(id, 1), prior);
    assert.deepEqual(readdirSync(episodeDir(id)).sort(), [
      "revision-0",
      "revision-1",
      "revision-2",
    ]);
  },
);

test("only canonical IDs and integer revisions address files; rejects linked directories and media", () => {
  const id = randomUUID();
  for (const bad of [
    "..",
    "../outside",
    "..\\outside",
    "/tmp/file",
    id + "\n",
    id + "/..",
    id + ":stream",
    "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA",
    {},
    [id],
    null,
  ]) {
    assert.throws(() => episodeDir(bad));
  }
  const outside = join(temp, "outside");
  mkdirSync(outside);
  symlinkSync(outside, root, "dir");
  assert.throws(() => episodeDir(id));
  assert.throws(() => listEpisodes());
  unlinkSync(root);
  const dir = episodeDir(id);
  symlinkSync(outside, dir, "dir");
  assert.throws(() => createEpisode(id, "Unsafe", source));
  assert.deepEqual(listEpisodes(), []);
  assert.deepEqual(readdirSync(outside), []);
  unlinkSync(dir);
  mkdirSync(dir);
  createEpisode(id, "Safe", source);
  for (const revision of [
    "0",
    "../0",
    null,
    -1,
    0.1,
    {},
    [0],
    Number.MAX_SAFE_INTEGER + 1,
  ]) {
    assert.throws(() => readEpisode(id, revision));
    assert.throws(() => editEpisode(id, revision, [rename("No")]));
  }
  for (const media of [
    "source.mp4",
    "poster.jpg",
    "original.mov",
    "original.mp4",
  ]) {
    const path = join(dir, media);
    symlinkSync(join(outside, "missing"), path);
    assert.throws(() => episodeDir(id));
    assert.throws(() => readEpisode(id));
    unlinkSync(path);
  }
});

test("never follows redirected history or accepts a corrupted episode from disk", () => {
  const valid = create();
  const { id } = valid;
  const file = metadata(id, 0);
  const other = join(temp, "foreign");
  mkdirSync(other);
  const foreign = join(other, "episode.json");
  writeFileSync(foreign, JSON.stringify(valid));
  unlinkSync(file);
  for (const link of [symlinkSync, linkSync]) {
    link(foreign, file);
    assert.throws(() => readEpisode(id));
    assert.throws(() => editEpisode(id, 0, [rename("No")]));
    assert.deepEqual(listEpisodes(), []);
    unlinkSync(file);
  }
  assert.deepEqual(JSON.parse(readFileSync(foreign, "utf8")), valid);
  writeFileSync(file, "private text");
  assert.throws(() => readEpisode(id), /^Error: Invalid episode metadata\.$/);
  for (const corrupt of [
    { ...valid, id: randomUUID() },
    { ...valid, revision: 1 },
    { ...valid, extra: true },
    { ...valid, end: 361 },
    { ...valid, outputs: { ...valid.outputs, x: undefined } },
    { ...valid, outputs: { ...valid.outputs, foo: valid.outputs.x } },
  ]) {
    writeFileSync(file, JSON.stringify(corrupt));
    assert.throws(() => readEpisode(id));
  }
  writeFileSync(file, JSON.stringify(valid));
  const current = editEpisode(id, 0, [rename("Next")]);
  const folder = join(root, id, "revision-0");
  rmSync(folder, { recursive: true });
  symlinkSync(other, folder, "dir");
  assert.throws(() => restoreEpisode(id, 1, 0));
  assert.throws(() => readEpisode(id, 0));
  assert.deepEqual(readEpisode(id), current);
});
