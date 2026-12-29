import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import {
  createWriteStream,
  mkdtempSync,
  rmSync,
  readFileSync,
  unlinkSync,
} from "node:fs";
import { join } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import {
  films,
  filmPreview,
  filmScript,
  takeFrame,
  reopenFilm,
} from "../studio/episodes/films.js";
import { directorPlan } from "../studio/episodes/director.js";
import { skillNames } from "../studio/episodes/director-skills.js";
import { planFilmCut, suggestFilm } from "../studio/episodes/film-direction.js";
import {
  drawOverlay,
  dimensions,
  guideMargins,
} from "../studio/episodes/layout.js";
import { sceneStyle, lookIds } from "../studio/episodes/looks.js";
import { filmLines } from "../studio/episodes/film-type.js";
import { reviewChanges } from "../studio/episodes/review.js";
import {
  cropAt,
  focusPatch,
  cropDifferences,
} from "../studio/episodes/crops.js";

const dir = mkdtempSync(join(tmpdir(), "vc-films-test-"));
process.env.VC_DATA = dir;
after(() => rmSync(dir, { recursive: true, force: true }));
await import("../src/episodes/encode.js");
const { makeFilm, filmInput } = await import("../src/episodes/ingest.js");
const { editEpisode, readEpisode, listEpisodes, episodeDir, restoreEpisode } =
  await import("../src/episodes/store.js");
const { recoverMedia } = await import("../src/episodes/recover.js");
const { makeEpisode, compileBoard } =
  await import("../src/episodes/storyboard.js");

test("six local films have a complete edit list and distinct seekable type treatments", () => {
  assert.deepEqual(
    Object.values(films).map((f) => f.presentation),
    lookIds,
  );
  for (const [id, film] of Object.entries(films)) {
    assert.equal(film.cues.at(-1).end, 240);
    assert.ok(
      film.cues.every(
        (c, i) =>
          c.start === (film.cues[i - 1]?.end ?? 0) &&
          c.end > c.start &&
          c.text.trim(),
      ),
    );
    assert.ok(film.cover >= 0 && film.cover < 240);
    for (const channel of ["instagram", "x"]) {
      const ep = filmPreview(id, channel);
      const { width, height } = dimensions(channel);
      const c = createCanvas(width / 4, height / 4);
      const ctx = c.getContext("2d");
      const render = (frame) => {
        ctx.clearRect(0, 0, c.width, c.height);
        drawOverlay(ctx, ep, channel, frame);
        return c.toBuffer("image/png");
      };
      const blank = c.toBuffer("image/png");
      for (const cue of film.cues) {
        const head = render(cue.start);
        assert.notDeepEqual(head, blank);
        assert.notDeepEqual(head, render(cue.start + 9));
        assert.notDeepEqual(render(cue.end - 1), blank);
        assert.deepEqual(render(cue.start), head);
      }
      assert.deepEqual(render(240), blank);
    }
  }
});
test("both scripts keep the moving letters inside the preview guides on every frame", async () => {
  const { project } = await import("../examples/films/lesson.js");
  for (const channel of ["instagram", "x"]) {
    const { width, height } = dimensions(channel);
    const [top, right, bottom, left] = guideMargins(channel);
    const ctx = createCanvas(width, height).getContext("2d");
    // Measure the actual glyphs at paint time. This catches entrance
    // overshoot, italic overhang, rotation, line stagger and outline width.
    let subject, count;
    const check = (text, x, y, pad = 0) => {
      count++;
      const m = ctx.getTransform(),
        box = ctx.measureText(text);
      for (const u of [
        x - box.actualBoundingBoxLeft - pad,
        x + box.actualBoundingBoxRight + pad,
      ]) {
        for (const v of [
          y - box.actualBoundingBoxAscent - pad,
          y + box.actualBoundingBoxDescent + pad,
        ]) {
          const px = (100 * (m.a * u + m.c * v + m.e)) / width;
          const py = (100 * (m.b * u + m.d * v + m.f)) / height;
          if (!(
            px >= left &&
            px <= 100 - right &&
            py >= top &&
            py <= 100 - bottom
          ))
            assert.fail(subject + " outside guides at " + px + "% " + py + "%");
        }
      }
    };
    // This test checks glyph geometry. Skip rasterizing full‑HD backgrounds
    // thousands of times while keeping real font metrics and transforms.
    ctx.fill = ctx.fillRect = ctx.stroke = () => {};
    ctx.fillText = check;
    ctx.strokeText = (text, x, y) => check(text, x, y, ctx.lineWidth / 2);
    function verify(label, ep) {
      for (const cue of ep.cues) {
        for (let frame = cue.start; frame < cue.end; frame++) {
          subject = [label, channel, frame, cue.text].join(" ");
          count = 0;
          drawOverlay(ctx, ep, channel, frame);
          assert.ok(count, subject);
        }
      }
    }
    for (const id of Object.keys(films)) {
      for (const variant of ["A", "B"]) {
        const ep = filmPreview(id, channel);
        ep.cues = filmScript(id, variant);
        verify(id + " " + variant, ep);
      }
    }
    for (const skill of skillNames) {
      for (const language of ["es", "en"]) {
        for (const variant of ["A", "B"]) {
          const { board, script } = directorPlan({
            skill,
            language,
            channel,
            variant,
          });
          const ep = filmPreview("modo", channel);
          ep.outputs[channel].presentation = script.presentation;
          ep.outputs[channel].style = sceneStyle(script.presentation);
          ep.cues = board.map(({ start, end }, i) => ({
            start,
            end,
            text: script.scenes[i].text,
          }));
          verify([skill, language, variant].join(" "), ep);
        }
      }
    }
    const lesson = filmPreview("modo", channel);
    lesson.cues = project.cues;
    lesson.end = project.cues.at(-1).end;
    lesson.outputs[channel] = project.edits.find(
      (op) => op.channel === channel,
    ).changes;
    verify("lesson", lesson);
  }
});

test("long copy stays in the text area, including a single 240-character token", () => {
  const ctx = createCanvas(1080, 1920).getContext("2d");
  for (const id of lookIds) {
    for (const text of [
      "Águila aquí ¿Ya llegó?",
      "W".repeat(240),
      "Un cambio muy importante. ".repeat(9),
    ]) {
      const box = filmLines(ctx, text, sceneStyle(id).font, 166, 520, 260);
      assert.ok(box.height <= 260);
      assert.ok(box.width <= 521);
      assert.equal(
        box.lines.join("").replace(/\s/g, ""),
        text.replace(/\s/g, ""),
      );
    }
  }
});
test("remixing preserves the master, separate drafts, audio, cut timing and exact recovery", async () => {
  for (const request of [
    { film: "../private" },
    { film: "pulso", lines: [" "] },
    { film: "pulso", presentation: "unknown" },
    { film: "pulso", approved: true },
    { film: "pulso", variant: "C" },
  ]) {
    assert.ok(!filmInput.safeParse(request).success);
  }
  await assert.rejects(
    makeFilm({ film: "pulso", lines: ["Solo una línea"] }),
    /one line/,
  );
  assert.equal(listEpisodes().length, 0);
  const alternate = await makeFilm({ film: "pulso", variant: "B" });
  assert.deepEqual(alternate.cues, filmScript("pulso", "B"));
  assert.equal(
    alternate.outputs.x.post,
    alternate.cues.map((c) => c.text).join("\n"),
  );
  const a = await makeFilm({ film: "pulso" });
  assert.deepEqual(
    reopenFilm(alternate).scenes.map((s) => s.text),
    alternate.cues.map((c) => c.text),
  );
  assert.deepEqual(
    reopenFilm(a).scenes.map((s) => s.take),
    [0, 1, 2, 3],
  );
  const { packProject, unpackProject } =
    await import("../src/workspace/portable.js");
  const archive = join(dir, "film.zip");
  await packProject(a.id, a.revision, createWriteStream(archive));
  const copy = await unpackProject(archive);
  assert.notEqual(copy.id, a.id);
  assert.deepEqual(reopenFilm(copy), reopenFilm(a));
  const lines = ["Amanecer", "Sesión en vivo", "Sala 07", "Domingo a las ocho"];
  const b = await makeFilm({
    film: "pulso",
    name: "Mi sesión",
    lines,
    presentation: "architecture",
  });
  assert.notEqual(a.id, b.id);
  assert.deepEqual(readEpisode(a.id), a);
  assert.deepEqual(a.cues, films.pulso.cues);
  assert.deepEqual(
    b.cues,
    a.cues.map((cue, i) => ({ ...cue, text: lines[i] })),
  );
  assert.equal(b.source.frames, 240);
  assert.ok(b.source.hasAudio && b.source.peaks.some((n) => n > 0));
  for (const [channel, out] of Object.entries(b.outputs)) {
    assert.equal(out.presentation, "architecture");
    assert.equal(out.focusX, channel === "x" ? 0.5 : films.pulso.focusX);
    assert.deepEqual(out.style, sceneStyle("architecture"));
    assert.equal(out.post, lines.join("\n"));
    assert.equal(out.approved, false);
  }
  const proxy = join(episodeDir(b.id), "source.mp4");
  const original = readFileSync("examples/pulso.mp4");
  assert.ok(original.equals(readFileSync(proxy)));
  unlinkSync(proxy);
  unlinkSync(join(episodeDir(b.id), "poster.jpg"));
  const recovery = await recoverMedia(b.id, b.revision);
  assert.equal(recovery.restored.length, 2);
  assert.ok(original.equals(readFileSync(proxy)));
  assert.deepEqual(readEpisode(b.id), b);
});
test("per-scene framing splits, rejoins and clears overrides without affecting hidden source spans", () => {
  const base = {
    fit: "cover",
    focusX: 0.5,
    focusY: 0.5,
    shotCrops: [{ start: 0, end: 120, focusX: 0.8, focusY: 0.5 }],
  };
  const span = { start: 25, end: 64 };
  const update = { ...base, ...focusPatch(base, { focusX: 0.13 }, span) };
  assert.deepEqual(
    update.shotCrops.map(({ start, end, focusX }) => [start, end, focusX]),
    [
      [0, 25, 0.8],
      [25, 64, 0.13],
      [64, 120, 0.8],
    ],
  );
  assert.equal(cropAt(update, 24).focusX, 0.8);
  assert.equal(cropAt(update, 25).focusX, 0.13);
  assert.equal(cropAt(update, 64).focusX, 0.8);
  assert.equal(cropAt(update, 120).focusX, 0.5);
  assert.equal(cropAt({ ...update, fit: "contain" }, 25).focusX, 0.5);
  assert.deepEqual(
    cropDifferences(base, update, [
      { start: 12, end: 27 },
      { start: 52, end: 119 },
    ]),
    [
      { start: 25, end: 27 },
      { start: 52, end: 64 },
    ],
  );
  assert.deepEqual(
    focusPatch(update, { focusX: 0.8 }, span).shotCrops,
    base.shotCrops,
  );
  assert.deepEqual(
    focusPatch(update, { fit: "cover", focusX: 0.4, focusY: 0.46 }, null)
      .shotCrops,
    [],
  );
});
test("a protected scene is unchanged by an adjacent framing or copy edit, including through undo", async () => {
  const orig = await makeFilm({ film: "eclipse" });
  const channel = "instagram";
  const first = { start: 0, end: 55 },
    next = { start: 55, end: 116 };
  const ep = editEpisode(
    orig.id,
    orig.revision,
    [{ type: "protect", channel, ranges: [first] }],
    { human: true },
  );
  const apply = (ep, span) =>
    editEpisode(ep.id, ep.revision, [
      {
        type: "edit",
        channel,
        changes: focusPatch(ep.outputs[channel], { focusX: 0.37 }, span),
      },
    ]);
  assert.throws(() => apply(ep, { start: 54, end: 59 }), /protected/);
  const updated = apply(ep, next);
  assert.deepEqual(reviewChanges(ep, updated, channel).ranges, [next]);
  assert.deepEqual(
    cropAt(updated.outputs[channel], 54).focusX,
    cropAt(ep.outputs[channel], 54).focusX,
  );
  assert.notDeepEqual(
    cropAt(updated.outputs[channel], 55).focusX,
    cropAt(ep.outputs[channel], 55).focusX,
  );
  assert.deepEqual(ep.outputs.x, updated.outputs.x);
  const cues = structuredClone(ep.cues);
  cues[1].text = "La Luna pasa delante del Sol.";
  const copy = editEpisode(ep.id, updated.revision, [
    { type: "captions", cues },
  ]);
  assert.deepEqual(reviewChanges(updated, copy, channel).ranges, [next]);
  cues[0].end = 54;
  assert.throws(
    () => editEpisode(ep.id, copy.revision, [{ type: "captions", cues }]),
    /protected/,
  );
  const before = restoreEpisode(ep.id, copy.revision, ep.revision);
  assert.deepEqual(before.cues, ep.cues);
  assert.deepEqual(before.outputs, ep.outputs);
  assert.deepEqual(before.protections, ep.protections);
  assert.deepEqual(readEpisode(ep.id, copy.revision), copy);
  const shot = { start: 30, end: 55, focusX: 0.13, focusY: 0.8 };
  for (const shotCrops of [
    [{ ...shot, end: 241 }],
    [{ ...shot, start: 55 }],
    [shot, shot],
    [{ ...shot, focusX: 1.1 }],
  ]) {
    assert.throws(() =>
      editEpisode(ep.id, before.revision, [
        { type: "edit", channel, changes: { shotCrops } },
      ]),
    );
  }
  assert.equal(readEpisode(ep.id).revision, before.revision);
});
test("mixed-film scripts keep the native resolution and the subject of every portrait shot", async () => {
  const board = {
    name: "De la ciencia a la música",
    presentation: "software",
    rightsConfirmed: false,
    scenes: [
      {
        duration: 16,
        text: "Cuando cae la noche",
        visual: "eclipse",
        offset: 199,
      },
      { duration: 21, text: "Suena el vinilo", visual: "pulso", offset: 51 },
    ],
  };
  const ep = await makeEpisode(board);
  assert.equal(ep.source.width, 1920);
  assert.equal(ep.source.height, 1920);
  assert.equal(ep.source.frames, 37);
  for (const k of ["youtube", "tiktok", "instagram"]) {
    assert.equal(ep.outputs[k].presentation, "software");
    assert.equal(cropAt(ep.outputs[k], 15).focusX, films.eclipse.focusX);
    assert.equal(cropAt(ep.outputs[k], 16).focusX, films.pulso.focusX);
  }
  assert.equal(ep.outputs.x.shotCrops, undefined);
  assert.deepEqual(ep.outputs.x.style, sceneStyle("software"));
});
function pcm(file) {
  const b = execFileSync(
    "ffmpeg",
    [
      "-nostdin",
      "-v",
      "error",
      "-i",
      file,
      "-map",
      "0:a:0",
      "-ac",
      "1",
      "-ar",
      "48000",
      "-f",
      "f32le",
      "pipe:1",
    ],
    { maxBuffer: 4 << 20 },
  );
  return new Float32Array(b.buffer, b.byteOffset, b.length / 4);
}
function thumbnail(file, frame) {
  return execFileSync("ffmpeg", [
    "-nostdin",
    "-v",
    "error",
    "-ss",
    (frame / 30).toFixed(7),
    "-i",
    file,
    "-frames:v",
    "1",
    "-vf",
    "scale=116:116:flags=area",
    "-f",
    "rawvideo",
    "-pix_fmt",
    "rgb24",
    "pipe:1",
  ]);
}
test("a retimed take never plays the next shot, with sample-aligned music over both cuts and loops", async () => {
  const board = {
    name: "Deep cut",
    presentation: "product",
    soundtrack: "modo",
    rightsConfirmed: false,
    scenes: [
      { duration: 105, text: "Tempo", visual: "modo", take: 0 },
      { duration: 18, text: "One turn", visual: "pulso", take: 1 },
      {
        duration: 128,
        text: "Un eclipse",
        visual: "eclipse",
        take: 3,
        sound: false,
      },
    ],
  };
  const plan = compileBoard(board);
  assert.deepEqual(
    plan.clips.map((c) => c.start),
    [0, 45, 173],
  );
  for (const entry of [
    { soundtrack: "../private" },
    { soundtrack: "signal" },
    { scenes: [{ ...board.scenes[0], take: 4 }] },
    { scenes: [{ ...board.scenes[0], take: 0, offset: 51 }] },
    { scenes: [{ ...board.scenes[0], visual: "loop" }] },
  ])
    assert.throws(() => compileBoard({ ...board, ...entry }));
  const ep = await makeEpisode(board);
  assert.equal(ep.source.frames, 251);
  const reopened = reopenFilm(ep);
  assert.deepEqual(reopened.scenes, plan.scenes);
  assert.equal(reopened.soundtrack, plan.soundtrack);
  assert.equal(reopenFilm({ ...ep, cues: ep.cues.slice(1) }), null);
  const edited = structuredClone(ep);
  edited.cues[1].text = "Current text";
  assert.equal(reopenFilm(edited).scenes[1].text, "Current text");
  edited.cues[1].start++;
  assert.equal(reopenFilm(edited), null);
  const target = join(episodeDir(ep.id), "source.mp4");
  let offset = 0;
  for (const scene of board.scenes) {
    for (const frame of [
      0,
      Math.floor(scene.duration / 2),
      scene.duration - 1,
    ]) {
      const expected = thumbnail(
        "examples/" + scene.visual + ".mp4",
        takeFrame(scene, frame),
      );
      const actual = thumbnail(target, offset + frame);
      assert.equal(actual.length, expected.length);
      const error =
        actual.reduce((total, x, i) => total + Math.abs(x - expected[i]), 0) /
        actual.length;
      assert.ok(
        error < 2.8,
        "unexpected frame " + (offset + frame) + " error " + error,
      );
    }
    offset += scene.duration;
  }
  const score = pcm("examples/modo.mp4"),
    mix = pcm(target);
  assert.ok(mix.length >= 251 * 1600);
  for (const frame of [2, 104, 121, 220, 239, 243]) {
    let ab = 0,
      aa = 0,
      bb = 0;
    for (let i = frame * 1600; i < (frame + 5) * 1600; i++) {
      const a = score[i % 384000],
        b = mix[i];
      ab += a * b;
      aa += a * a;
      bb += b * b;
    }
    const similarity = ab / Math.sqrt(aa * bb);
    assert.ok(
      similarity > 0.97,
      "score drift near frame " + frame + " (" + similarity + ")",
    );
  }
});
test("local direction preserves copy, respects explicit categories and gives long lines reading time", () => {
  for (const [id, film] of Object.entries(films)) {
    const lines = film.cues.map((c) => c.text);
    assert.equal(suggestFilm(lines), id);
    const plan = planFilmCut(lines);
    assert.equal(plan.frames, 240);
    assert.deepEqual(
      plan.script.scenes.map((s) => s.offset),
      film.cues.map((c) => c.start),
    );
    assert.deepEqual(
      plan.script.scenes.map((s) => s.duration),
      film.cues.map((c) => c.end - c.start),
    );
    assert.equal(plan.script.soundtrack, id);
  }
  assert.equal(
    suggestFilm(["Ábrela. Una bebida con sabor a naranja."]),
    "citrica",
  );
  assert.equal(suggestFilm(["A villa with a pool and a sea view."]), "patio");
  assert.equal(suggestFilm(["A villa with a pool."], ["modo", "pulso"]), null);
  assert.equal(suggestFilm(["Maybe tomorrow."]), null);
  const lines = [
    "La corona del sol",
    "La sombra en la Tierra",
    "Alineación",
    "Cielo",
  ].map((s) => s.toUpperCase());
  const plan = planFilmCut(lines, "eclipse");
  assert.deepEqual(
    plan.script.scenes.map((s) => s.take),
    [3, 2, 1, 0],
  );
  assert.deepEqual(
    plan.script.scenes.map((s) => s.text),
    lines,
  );
  const mixed = Array(20).fill("X ".repeat(120).trim());
  const long = planFilmCut(mixed, "pulso");
  assert.equal(long.warningLines.length, 20);
  assert.equal(
    compileBoard({ ...long.script, rightsConfirmed: false }).frames,
    long.frames,
  );
  assert.ok(long.frames <= 18000);
  assert.ok(
    long.script.scenes.every(
      (item, i, all) => !i || item.take !== all[i - 1].take,
    ),
  );
});
test("mix a continuous score under a recording without unmuting the next scene or moving the audio clock", async () => {
  const recording = await makeFilm({ film: "modo" });
  const visual = { id: recording.id, revision: recording.revision };
  const board = {
    name: "Production sound",
    rightsConfirmed: true,
    soundtrack: "pulso",
    scoreDb: -15,
    mixRecordings: true,
    scenes: [
      { text: "Play", visual, offset: 22, duration: 44, sound: true },
      { text: "Listen", visual, offset: 98, duration: 35, sound: false },
    ],
  };
  assert.throws(
    () => compileBoard({ ...board, rightsConfirmed: false }),
    /Confirm/,
  );
  assert.throws(() => compileBoard({ ...board, scoreDb: 3 }));
  assert.throws(() => compileBoard({ ...board, soundtrack: undefined }));
  const cut = await makeEpisode(board);
  assert.equal(cut.source.frames, 79);
  assert.equal(cut.source.assembly, undefined);
  const decoded = pcm(join(episodeDir(cut.id), "source.mp4"));
  const score = pcm("examples/pulso.mp4"),
    input = pcm("examples/modo.mp4");
  for (const [from, to] of [
    [2, 42],
    [46, 77],
  ]) {
    let residual = 0,
      energy = 0;
    for (let i = from * 1600; i < to * 1600; i++) {
      const expected =
        (from < 44 ? input[i + 22 * 1600] : 0) + score[i] * 10 ** (-15 / 20);
      residual += (decoded[i] - expected) ** 2;
      energy += expected ** 2;
    }
    assert.ok(energy > 1);
    assert.ok(
      residual / energy < 0.015,
      "unwanted speech or misaligned score at " +
        from +
        " (" +
        residual / energy +
        ")",
    );
  }
  assert.deepEqual(readEpisode(recording.id), recording);
});
test("original sound stretches with its exact shot and never borrows audio from the next one", async () => {
  const plan = {
    name: "Dial and closeup",
    rightsConfirmed: false,
    scenes: [
      { text: "Gira", visual: "modo", take: 0, duration: 106 },
      { text: "Pulsa", visual: "modo", take: 1, duration: 26 },
      { text: "Ritmo", visual: "modo", take: 2, duration: 67 },
    ],
  };
  const draft = await makeEpisode(plan);
  const output = pcm(join(episodeDir(draft.id), "source.mp4"));
  const original = pcm("examples/modo.mp4");
  let offset = 0;
  for (const scene of plan.scenes) {
    const cue = films.modo.cues[scene.take];
    const speed = (cue.end - cue.start) / scene.duration;
    let cross = 0,
      from = 0,
      to = 0;
    for (let i = 960; i < scene.duration * 1600 - 960; i++) {
      const index = cue.start * 1600 + i * speed;
      const n = Math.floor(index);
      const ref = original[n] + (index - n) * (original[n + 1] - original[n]);
      const value = output[offset + i];
      cross += ref * value;
      from += ref ** 2;
      to += value ** 2;
    }
    const similarity = cross / Math.sqrt(from * to);
    assert.ok(
      similarity > 0.91,
      "audio speed " + speed + " at " + offset + " measured " + similarity,
    );
    offset += scene.duration * 1600;
  }
});
