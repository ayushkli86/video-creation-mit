import { test } from "node:test";
import assert from "node:assert/strict";
import { videoClock } from "../studio/episodes/video-clock.js";

test("a paused seek never combines frame 54 with the overlay for frame 89", (t) => {
  const callbacks = new Map();
  let next = 0;
  const media = {
    paused: true,
    currentTime: 54 / 30,
    decodedFrame: 54,
    requestVideoFrameCallback(fn) {
      callbacks.set(next, fn);
      return next++;
    },
    cancelVideoFrameCallback(id) {
      callbacks.delete(id);
    },
  };
  let open = 0;
  const original = globalThis.VideoFrame;
  globalThis.VideoFrame = class {
    constructor(source) {
      this.timestamp = Math.round((source.decodedFrame * 1e6) / 30);
      open++;
    }
    close() {
      open--;
    }
  };
  t.after(() => {
    if (original) globalThis.VideoFrame = original;
    else delete globalThis.VideoFrame;
  });
  const clock = videoClock(media, () => assert.fail("unexpected playback"));
  const painted = [];
  function paint() {
    if (!media.seeking && clock.ready()) painted.push(media.decodedFrame);
  }
  const present = (frame) => {
    media.decodedFrame = frame;
    const [id, callback] = callbacks.entries().next().value;
    callbacks.delete(id);
    callback(0, { mediaTime: frame / 30 });
  };
  clock.seek(89, paint);
  assert.equal(Math.floor(media.currentTime * 30), 89);
  paint(); // seeked can precede the compositor's first new sample.
  assert.deepEqual(painted, []);
  present(54);
  assert.deepEqual(painted, []);
  present(89);
  assert.deepEqual(painted, [89]);
  // The decoder may already have the requested sample, with no new callback.
  clock.seek(89, paint);
  paint();
  assert.deepEqual(painted, [89, 89]);
  assert.equal(callbacks.size, 0);
  clock.seek(2, paint);
  const late = callbacks.values().next().value;
  clock.seek(30, paint);
  late(0, { mediaTime: 2 / 30 });
  assert.equal(callbacks.size, 1);
  media.seeking = true;
  present(30);
  media.seeking = false;
  paint();
  assert.deepEqual(painted, [89, 89, 30]);
  assert.equal(open, 0);
  assert.equal(callbacks.size, 0);
});

test("seeking between kept spans preserves the running playback clock", () => {
  const callbacks = new Map();
  const media = {
    paused: false,
    seeking: false,
    requestVideoFrameCallback(fn) {
      callbacks.set(1, fn);
      return 1;
    },
    cancelVideoFrameCallback(id) {
      callbacks.delete(id);
    },
  };
  const clock = videoClock(media, () => clock.seek(90, () => assert.fail()));
  clock.start();
  const tick = callbacks.get(1);
  callbacks.clear();
  tick(0, { mediaTime: 1 });
  assert.equal(Math.floor(media.currentTime * 30), 90);
  assert.equal(callbacks.size, 1);
  clock.cancel();
});

test("playback follows the presented frame through seeks, pauses and a dropped frame", () => {
  const callbacks = new Map();
  let next = 0;
  const media = {
    currentTime: 10,
    paused: false,
    seeking: false,
    requestVideoFrameCallback(fn) {
      const id = next++;
      callbacks.set(id, fn);
      return id;
    },
    cancelVideoFrameCallback(id) {
      callbacks.delete(id);
    },
  };
  const painted = [];
  const clock = videoClock(media, (n) => {
    painted.push(n);
    if (n === 40) clock.cancel();
  });
  const present = (mediaTime) => {
    assert.equal(callbacks.size, 1);
    const [key, fn] = callbacks.entries().next().value;
    callbacks.delete(key);
    fn(0, { mediaTime });
  };
  clock.start();
  clock.start();
  const late = callbacks.get(0);
  clock.cancel();
  assert.equal(callbacks.size, 0);
  clock.start();
  late(0, { mediaTime: 7 });
  present(0);
  present(0.033333);
  media.seeking = true;
  present(0.066667);
  media.seeking = false;
  present(1.233333);
  present(1.333333);
  assert.deepEqual(painted, [0, 1, 37, 40]);
  assert.equal(callbacks.size, 0);
  media.paused = true;
  clock.start();
  assert.equal(callbacks.size, 0);
});

test("older players fall back to their media time and cancel the outstanding browser callback", (t) => {
  let callback, cancelled;
  const media = { currentTime: 89 / 30, paused: false, seeking: false };
  const frames = [];
  globalThis.requestAnimationFrame = (fn) => {
    callback = fn;
    return 0;
  };
  globalThis.cancelAnimationFrame = (id) => {
    cancelled = id;
  };
  t.after(() => {
    delete globalThis.requestAnimationFrame;
    delete globalThis.cancelAnimationFrame;
  });
  const clock = videoClock(media, (frame) => frames.push(frame));
  clock.start();
  callback(20);
  assert.deepEqual(frames, [89]);
  clock.cancel();
  assert.equal(cancelled, 0);
  media.paused = true;
  clock.seek(56, () => assert.fail());
  assert.equal(Math.floor(media.currentTime * 30), 56);
  assert.equal(clock.ready(), true);
});
