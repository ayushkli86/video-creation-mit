import { test } from "node:test";
import assert from "node:assert/strict";
import {
  formatTimecode,
  fuzzyScore,
  parseGoTo,
  searchCommands,
} from "../studio/workspace/palette.js";

const commands = [
  {
    id: "play",
    label: "Play",
    group: "Transport",
    shortcut: "Space",
    keywords: ["pause"],
  },
  {
    id: "save",
    label: "Save version",
    group: "File",
    shortcut: "⌘S",
    keywords: ["persist"],
  },
  {
    id: "export",
    label: "Export MP4",
    group: "File",
    keywords: ["render", "movie"],
  },
  { id: "undo", label: "Undo", group: "Edit", shortcut: "⌘Z" },
];

test("module loads in Node without touching the DOM", () => {
  assert.equal(typeof document, "undefined");
  assert.equal(typeof formatTimecode, "function");
  assert.equal(typeof fuzzyScore, "function");
  assert.equal(typeof parseGoTo, "function");
  assert.equal(typeof searchCommands, "function");
});

test("formatTimecode uses MM:SS:ff at 30 fps", () => {
  assert.equal(formatTimecode(0), "00:00:00");
  assert.equal(formatTimecode(29), "00:00:29");
  assert.equal(formatTimecode(30), "00:01:00");
  assert.equal(formatTimecode(1800), "01:00:00");
  assert.equal(formatTimecode(1875), "01:02:15");
});

test("fuzzyScore ranks prefixes and consecutive letters above scattered matches", () => {
  assert.equal(fuzzyScore("", "Export MP4"), 0);
  assert.ok(fuzzyScore("export", "Export MP4") > 0);
  assert.ok(fuzzyScore("EXPORT", "Export MP4") > 0);
  assert.ok(fuzzyScore("sv", "Save version") > 0);
  assert.ok(fuzzyScore("xyzzy", "Save version") < 0);
  assert.ok(
    fuzzyScore("exp", "Export MP4") > fuzzyScore("exp", "Example setup"),
  );
  assert.ok(fuzzyScore("save ver", "Save version") > 0);
  assert.ok(fuzzyScore("save movie", "Save version") < 0);
});

test("searchCommands matches label, keywords and group, and keeps empty-query order", () => {
  assert.deepEqual(
    searchCommands(commands, "").map((command) => command.id),
    ["play", "save", "export", "undo"],
  );
  assert.equal(searchCommands(commands, "movie")[0].id, "export");
  assert.equal(searchCommands(commands, "persist")[0].id, "save");
  assert.equal(searchCommands(commands, "transport")[0].id, "play");
  assert.deepEqual(
    searchCommands(commands, "file").map((command) => command.id),
    ["save", "export"],
  );
  assert.deepEqual(searchCommands(commands, "zzzz"), []);
  assert.equal(searchCommands(commands, "exp")[0].id, "export");
});

test("parseGoTo accepts absolute frames and MM:SS:ff inside the source", () => {
  assert.equal(parseGoTo("0", 360), 0);
  assert.equal(parseGoTo("120", 360), 120);
  assert.equal(parseGoTo("f120", 360), 120);
  assert.equal(parseGoTo("frame 120", 360), 120);
  assert.equal(parseGoTo("00:04:00", 360), 120);
  assert.equal(parseGoTo("0:04:00", 360), 120);
  assert.equal(parseGoTo("01:02:15", 3600), 1875);
  assert.equal(parseGoTo("359", 360), 359);
  assert.equal(parseGoTo("360", 360), null);
  assert.equal(parseGoTo("00:00:30", 360), null);
  assert.equal(parseGoTo("00:60:00", 360), null);
  assert.equal(parseGoTo("00:01:00", 30), null);
  assert.equal(parseGoTo("12.5", 360), null);
  assert.equal(parseGoTo("go 12", 360), null);
  assert.equal(parseGoTo("10", 0), null);
});
