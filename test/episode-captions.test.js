import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseCaptions,
  toSrt,
  suggestStarts,
} from "../studio/episodes/captions.js";

const srt = `1
00:00:00,000 --> 00:00:01,000
Hello

2
00:00:01,000 --> 00:00:02,500
World
`;

test("parses SRT into 30 fps frames", () => {
  assert.deepEqual(parseCaptions(srt, 90), [
    { start: 0, end: 30, text: "Hello" },
    { start: 30, end: 75, text: "World" },
  ]);
});

test("parses WebVTT with BOM, ids, settings, notes and hourless stamps", () => {
  const vtt =
    "\uFEFFWEBVTT\n\nNOTE skip me\n\nSTYLE\n::cue { color: white }\n\ncue-1\n00:00.000 --> 00:01.000 align:start\nHi\n";
  assert.deepEqual(parseCaptions(vtt, 60), [{ start: 0, end: 30, text: "Hi" }]);
});

test("keeps accents, joins multiline text, strips tags and controls", () => {
  const text = `1
00:00:00,000 --> 00:00:01,000
<i>Canción</i>
segunda\u0007 línea {\\an8}
`;
  assert.deepEqual(parseCaptions(text, 30), [
    { start: 0, end: 30, text: "Canción segunda línea" },
  ]);
});

test("clips cues to the source and keeps a one-frame span", () => {
  const text = `1
00:00:00,000 --> 00:00:00,020
A

2
00:00:01,000 --> 00:00:03,000
B
`;
  assert.deepEqual(parseCaptions(text, 45), [
    { start: 0, end: 1, text: "A" },
    { start: 30, end: 45, text: "B" },
  ]);
});

test("allows adjacent cues and rejects overlap, bad stamps and empty text", () => {
  assert.equal(parseCaptions(srt, 90).length, 2);
  assert.throws(
    () =>
      parseCaptions(
        "1\n00:00:00,000 --> 00:00:02,000\nA\n\n2\n00:00:01,000 --> 00:00:03,000\nB\n",
        90,
      ),
    /overlap/,
  );
  assert.throws(
    () => parseCaptions("1\n00:00:00,000 --> 00:00:00,000\nA\n", 30),
    /after start/,
  );
  assert.throws(
    () => parseCaptions("1\n00:99:00,000 --> 00:99:01,000\nA\n", 30),
    /timestamp/,
  );
  assert.throws(
    () => parseCaptions("1\n00:00:00,000 --> 00:00:01,000\n<b></b>\n", 30),
    /empty/,
  );
  assert.throws(() => parseCaptions("not captions", 30), /SRT or WebVTT/);
  assert.throws(() => parseCaptions(srt, 0), /frame count/);
  assert.deepEqual(parseCaptions("  ", 30), []);
});

test("toSrt clips, rebases and returns empty when nothing remains", () => {
  const cues = parseCaptions(srt, 90);
  assert.equal(
    toSrt(cues, 15, 45),
    "1\n00:00:00,000 --> 00:00:00,500\nHello\n\n2\n00:00:00,500 --> 00:00:01,000\nWorld\n",
  );
  assert.equal(toSrt(cues, 80, 90), "");
  assert.equal(toSrt([], 0, 30), "");
  assert.deepEqual(parseCaptions(toSrt(cues, 0, 90), 90), cues);
});

test("toSrt rejects inverted trims and overlapping cues", () => {
  const cues = [{ start: 0, end: 10, text: "A" }];
  assert.throws(() => toSrt(cues, 10, 10), /trim/);
  assert.throws(
    () =>
      toSrt(
        [
          { start: 0, end: 10, text: "A" },
          { start: 5, end: 12, text: "B" },
        ],
        0,
        20,
      ),
    /overlap/,
  );
});

test("suggestStarts uses early phrase bounds, then even openings", () => {
  assert.deepEqual(
    suggestStarts(
      [
        { start: 0, end: 20, text: "A" },
        { start: 40, end: 70, text: "B" },
        { start: 80, end: 100, text: "C" },
      ],
      360,
    ),
    [0, 40, 80],
  );
  assert.deepEqual(
    suggestStarts([{ start: 0, end: 75, text: "Hello" }], 360),
    [0, 30, 60],
  );
  assert.deepEqual(suggestStarts([], 360), [0, 30, 60]);
});

test("suggestStarts stays in bounds on very short recordings", () => {
  assert.deepEqual(suggestStarts([], 1), [0, 0, 0]);
  assert.deepEqual(suggestStarts([], 2), [0, 1, 1]);
  const starts = suggestStarts([{ start: 1, end: 2, text: "A" }], 2);
  assert.deepEqual(starts, [0, 1, 1]);
  assert.ok(starts.every((n) => n >= 0 && n < 2));
  assert.throws(() => suggestStarts([], 0), /frame count/);
});
