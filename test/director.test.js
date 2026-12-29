import { test } from "node:test";
import assert from "node:assert/strict";
import { skillNames, directions } from "../studio/episodes/director-skills.js";
import { tracks } from "../studio/episodes/scores.js";
import {
  directorPlan,
  examples,
  writingPrompt,
  footagePrompt,
  readCopy,
  channels,
  languages,
  lengths,
} from "../studio/episodes/director.js";
import { matchWindow, cropPosition } from "../studio/episodes/match.js";
import { takeTiming, takeFrame } from "../studio/episodes/films.js";
import { stockPlan, libraryPlan } from "../src/episodes/stock-plan.js";

test("nine directions are frame-exact across languages, channels, lengths and alternate openings", () => {
  assert.equal(skillNames.length, 9);
  for (const skill of skillNames)
    for (const seconds of lengths)
      for (const channel of channels)
        for (const language of languages) {
          const settings = { skill, seconds, channel, language };
          const a = directorPlan(settings),
            b = directorPlan({ ...settings, variant: "B" });
          assert.equal(a.frames, seconds * 30);
          assert.equal(tracks[a.script.soundtrack].seconds, seconds);
          assert.deepEqual(a.board, b.board);
          assert.deepEqual(a.changed, [{ start: 0, end: a.board[0].end }]);
          assert.deepEqual(a.script.scenes.slice(1), b.script.scenes.slice(1));
          assert.equal(b.script.alternateOpening, a.script.scenes[0].text);
          assert.equal(a.script.alternateOpening, b.script.scenes[0].text);
          assert.notEqual(a.script.scenes[0].text, b.script.scenes[0].text);
          assert.equal(a.board.length, 4);
          if (seconds === 8) assert.deepEqual(a.warnings, []);
          let total = 0;
          for (const [i, { start, end, role }] of a.board.entries()) {
            const shot = a.script.scenes[i];
            assert.equal(role, directions[skill].shots[i][0]);
            assert.equal(start, total);
            assert.ok(shot.duration >= 15);
            total += shot.duration;
            assert.equal(end, total);
            const take = takeTiming(shot);
            if (take) assert.ok(takeFrame(shot, shot.duration - 1) < take.end);
          }
          assert.equal(total, a.frames);
          assert.match(footagePrompt(a), channel === "x" ? /16:9/ : /9:16/);
          const plan = libraryPlan({
            ...a.script,
            scenes: a.script.scenes.map((s) => ({
              sound: true,
              framing: "fill",
              ...s,
            })),
          });
          assert.ok(stockPlan.safeParse(plan).success);
          assert.doesNotMatch(
            JSON.stringify(plan),
            /alternateOpening|text|brief/,
          );
        }
  assert.equal(
    directorPlan({ skill: "data", seconds: 15, language: "es" }).script
      .scenes[3].text,
    "450 fotogramas.",
  );
});

test("shot allocation is stable across A/B even when only B needs more reading time", () => {
  const copy = {
    lines: ["Now", "Touch", "Turn", "Settle"],
    openingB: "Start with a much longer sentence",
  };
  const a = directorPlan({ skill: "match", copy });
  const b = directorPlan({ skill: "match", copy, variant: "B" });
  assert.ok(a.board[0].end > 45);
  assert.deepEqual(a.board, b.board);
  assert.equal(a.board.at(-1).end, 240);
  assert.equal(copy.lines[0], "Now");
  const stress = directorPlan({
    skill: "match",
    copy: { lines: Array(4).fill("a".repeat(120)), openingB: "a".repeat(120) },
  });
  assert.equal(stress.changed.length, 0);
  assert.equal(
    stress.warnings.filter((item) => item.includes("Shorten")).length,
    4,
  );
  const numbers = directorPlan({
    skill: "product",
    brief: "MODO 16 reaches only 90 BPM.",
  });
  assert.ok(numbers.warnings.some((w) => w.includes("120")));
  assert.ok(!numbers.warnings.some((w) => w.includes("16")));
});

test("review flags incomplete words, dropped figures and duplicate ideas without rewriting copy", () => {
  const copy = {
    lines: ["¿Lo oyes?", "Rodaja de n:roja.", "Burbujas.", "¿Lo oyes?"],
    openingB: "¿Silenc:?",
  };
  const food = directorPlan({
    skill: "food",
    copy,
    brief: "Una rodaja de naranja roja.",
  });
  assert.ok(food.warnings.some((w) => w.includes("n:roja")));
  assert.ok(
    food.warnings.some((w) => w.includes("Opening B") && w.includes("Silenc:")),
  );
  assert.ok(food.warnings.some((w) => w.includes("earlier line")));
  assert.equal(food.script.scenes[1].text, copy.lines[1]);
  const shortened = directorPlan({
    skill: "food",
    brief: "Naranja roja.",
    copy: {
      ...copy,
      lines: ["¿Sed?", "Rodaja de n. roja.", "Frío.", "Burbujas."],
    },
  });
  assert.ok(shortened.warnings.some((w) => w.includes("n. roja")));
  const notes = directorPlan({
    skill: "food",
    brief: "Una rodaja de naranja roja.",
    copy: {
      lines: ["¿Sed?", "Naranja roja.", "Frío.", "Burbujas."],
      openingB: "¿Lo oyes?",
      shots: ["Anilla.", "Rodaja de n. roja en la mesa.", "Gotas.", "Lata."],
    },
  });
  assert.equal(notes.warnings.length, 1);
  assert.match(notes.warnings[0], /Shot 2 .*camera direction .*n\. roja/);
  const event = directorPlan({
    skill: "poster",
    brief: "Sala 02. Viernes a las 23:00.",
    copy: {
      lines: ["Música", "En vinilo", "Sala ...", "23:00"],
      openingB: "Cae la noche",
    },
  });
  assert.ok(
    event.warnings.some((w) => w.includes("omitted") && w.includes("02")),
  );
  assert.ok(event.warnings.some((w) => w.includes("unfinished")));
  assert.ok(!event.warnings.some((w) => w.includes("23:00")));
});

test("caption review distinguishes production directions from product information", () => {
  const copy = {
    lines: ["¿Qué hay?", "Naranja.", "Sin azúcar.", "Burbujas sin marcas."],
    openingB: "No logos",
    shots: ["Sin marcas.", "Rodaja.", "Gotas.", "No logos."],
  };
  const flagged = directorPlan({
    skill: "food",
    brief: "Refresco sin azúcar. Sin marcas ni precios. No logos.",
    copy,
  });
  assert.equal(flagged.warnings.length, 2);
  assert.match(flagged.warnings[0], /Opening B .*production notes .*no logos/);
  assert.match(flagged.warnings[1], /Shot 4 .*production notes .*sin marcas/);
  assert.deepEqual(
    directorPlan({ skill: "food", brief: "Sin azúcar.", copy }).warnings,
    [],
  );
});

test("registered crops are even, follow the arc and cannot select another take", () => {
  const scenes = directorPlan({ skill: "match" }).script.scenes;
  for (const row of scenes) {
    const window = matchWindow(row);
    const { length } = takeTiming(row);
    for (let i = 0; i < length; i++) {
      const rect = cropPosition(window, i, length);
      assert.ok(rect.every((n) => Number.isSafeInteger(n) && n % 2 === 0));
      assert.equal(rect[2], rect[3]);
    }
    assert.throws(() => matchWindow({ ...row, take: 2 }), /Match/);
    assert.equal(matchWindow({ ...row, framing: "fill" }), undefined);
  }
  const orange = matchWindow(scenes[1]);
  const [, y] = cropPosition(orange, 26, 53);
  assert.ok(y < orange.y + orange.dy / 2 - 140);
});

test("the director keeps the user's subject, flags weak opening pairs and protects units and signs", () => {
  const stock = directorPlan({ skill: "food" });
  assert.match(footagePrompt(stock), /orange soda/);
  const custom = footagePrompt(stock, "Iced coffee in a clear glass");
  assert.match(custom, /Iced coffee/);
  assert.doesNotMatch(custom, /orange soda/);
  const plan = directorPlan({
    skill: "data",
    brief: "Change of −20 % in April.",
    copy: {
      lines: ["¿Qué cambio?", "-20%", "12", "Abril"],
      openingB: "Qué cambio!",
    },
  });
  assert.ok(plan.warnings.some((w) => w.includes("are the same")));
  assert.ok(plan.warnings.some((w) => w.includes("unit beside")));
  assert.ok(!plan.warnings.some((w) => w.includes("-20%")));
  const growth = directorPlan({
    skill: "data",
    brief: "Change of −20 % in April.",
    copy: {
      lines: ["¿Qué cambio?", "+20%", "En abril", "Mira la cifra"],
      openingB: "Mira la cifra.",
    },
  });
  assert.ok(growth.warnings.some((w) => w.includes("+20%")));
  assert.ok(growth.warnings.some((w) => w.includes("later line")));
});

test("a model can supply copy and camera notes only, never a path, price or action", () => {
  const sample = examples("explain", "es", 8);
  const valid = { ...sample, shots: directions.explain.direction };
  assert.deepEqual(readCopy(JSON.stringify(valid)), valid);
  assert.deepEqual(
    readCopy("\x60\x60\x60json\n" + JSON.stringify(valid) + "\n\x60\x60\x60"),
    valid,
  );
  for (const invalid of [
    { ...sample, model: "other" },
    { ...valid, approve: true },
    { ...sample, scenes: [] },
    { ...valid, lines: ["x"] },
    { ...sample, lines: Array(4) },
    { ...sample, openingB: " " },
    { ...sample, openingB: "\u200B" },
    { ...sample, openingB: "\ud800" },
    { ...sample, openingB: "hidden\nline" },
    { ...sample, shots: [1, 2, 3, 4] },
    { ...sample, shots: ["a", "b", "c", "x".repeat(201)] },
    "no json",
  ]) {
    assert.throws(() => readCopy(invalid));
  }
  const args = {
    skill: "demo",
    channel: "youtube",
    language: "es",
    seconds: 12,
    brief: "Use my own words.",
  };
  const { instructions, input } = writingPrompt(args);
  assert.match(instructions, /Spanish/);
  assert.match(instructions, /Task \/ Select \/ Change \/ Result/);
  assert.doesNotMatch(instructions, /Use my own words/);
  assert.deepEqual(JSON.parse(input), { brief: args.brief });
  assert.throws(() => writingPrompt({ ...args, brief: "   " }));
  for (const invalid of [
    { skill: "constructor" },
    { channel: "linkedin" },
    { language: "free" },
    { seconds: 50 },
    { variant: "c" },
  ])
    assert.throws(() => directorPlan({ ...args, ...invalid }));
});
