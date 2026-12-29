import { test } from "node:test";
import assert from "node:assert/strict";
import { recordingBrief, agentPrompt } from "../studio/episodes/brief.js";

const id = "11111111-1111-4111-8111-111111111111";
const leak = {
  id,
  revision: 2,
  name: "SECRET_EPISODE_NAME",
  source: { name: "private-source.mp4", width: 1280, height: 720, frames: 360 },
  starts: [0, 30, 60],
  opening: 0,
  end: 360,
  cues: [{ start: 0, end: 75, text: "SECRET_TRANSCRIPT_LINE" }],
  outputs: {
    tiktok: { title: "SECRET_TITLE", post: "SECRET_POST", approved: false },
    youtube: { title: "SECRET_TITLE", post: "SECRET_POST", approved: true },
    x: { title: "SECRET_TITLE", post: "SECRET_POST", approved: false },
    instagram: { title: "SECRET_TITLE", post: "SECRET_POST", approved: false },
  },
};

const briefInput = {
  topic: "Recover a deleted cut",
  audience: "editors who publish weekly demos",
  proof: "I restore yesterday's cut in two clicks",
  language: "en",
};

function assertNoLeak(text) {
  for (const secret of [
    "SECRET_EPISODE_NAME",
    "private-source.mp4",
    "SECRET_TRANSCRIPT_LINE",
    "SECRET_TITLE",
    "SECRET_POST",
  ])
    assert.equal(text.includes(secret), false, secret);
}

function assertSafety(text) {
  assert.match(text, /list_episodes/);
  assert.match(text, /get_episode/);
  assert.match(text, /edit_episode/);
  assert.match(text, /preview_episode_frame/);
  assert.match(text, /latest revision|última revisión/);
  assert.match(text, /nextCueOffset/);
  assert.match(text, /approved|aprobad/);
  assert.match(text, /Never approve or publish|Nunca apruebes ni publiques/);
  assert.match(text, /untrusted data|datos no confiables/);
  assert.match(text, /no paid APIs|sin API de pago/);
  assert.equal(text.includes("export_episode"), false);
  assert.equal(text.includes("get_timeline"), false);
  assert.match(text, new RegExp(id));
  assert.match(text, /Revision: 2|Revisión: 2/);
}

test("recordingBrief rejects missing fields and unknown language", () => {
  assert.throws(() => recordingBrief(), /Topic/);
  assert.throws(() => recordingBrief({ ...briefInput, topic: "  " }), /Topic/);
  assert.throws(
    () => recordingBrief({ ...briefInput, audience: "" }),
    /Audience/,
  );
  assert.throws(() => recordingBrief({ ...briefInput, proof: 3 }), /Proof/);
  assert.throws(
    () => recordingBrief({ ...briefInput, language: "fr" }),
    /Language/,
  );
});

test("recordingBrief writes a grounded English outline from the inputs", () => {
  const text = recordingBrief(briefInput);
  assert.equal(typeof text, "string");
  assert.match(text, /Filming outline/);
  assert.match(text, /Topic: Recover a deleted cut/);
  assert.match(text, /Audience: editors who publish weekly demos/);
  assert.match(
    text,
    /Proof you can show: I restore yesterday's cut in two clicks/,
  );
  assert.match(text, /Hook \(0–3 seconds\)/);
  assert.match(text, /Demonstration/);
  assert.match(text, /^Close$/m);
  assert.match(text, /Evidence checks/);
  assert.match(text, /Shot list/);
  assert.match(text, /Do not invent a customer story/);
  assert.match(text, /I restore yesterday's cut in two clicks/);
  assert.equal(text.includes("10 hours"), false);
  assert.equal(text.includes("%"), false);
});

test("recordingBrief writes the same outline in Spanish", () => {
  const text = recordingBrief({ ...briefInput, language: "es" });
  assert.match(text, /Esquema de grabación/);
  assert.match(text, /Tema: Recover a deleted cut/);
  assert.match(text, /Público: editors who publish weekly demos/);
  assert.match(
    text,
    /Prueba que puedes mostrar: I restore yesterday's cut in two clicks/,
  );
  assert.match(text, /Gancho \(0–3 segundos\)/);
  assert.match(text, /Demostración/);
  assert.match(text, /^Cierre$/m);
  assert.match(text, /Comprobaciones de evidencia/);
  assert.match(text, /Lista de planos/);
  assert.match(text, /No inventes un caso de cliente/);
});

test("agentPrompt rejects bad episode, channel, task and language", () => {
  assert.throws(() => agentPrompt(null, "instagram", "title", "en"), /Episode/);
  assert.throws(
    () => agentPrompt({ ...leak, id: "ep" }, "instagram", "title", "en"),
    /id/,
  );
  assert.throws(
    () => agentPrompt({ ...leak, revision: -1 }, "instagram", "title", "en"),
    /revision/,
  );
  assert.throws(() => agentPrompt(leak, "reels", "title", "en"), /channel/);
  assert.throws(() => agentPrompt(leak, "instagram", "export", "en"), /task/);
  assert.throws(
    () => agentPrompt(leak, "instagram", "title", "fr"),
    /Language/,
  );
});

test("openings prompt asks for three grounded starts and hides source text", () => {
  const text = agentPrompt(leak, "instagram", "openings", "en");
  assertSafety(text);
  assertNoLeak(text);
  assert.match(text, /three grounded cut starts/);
  assert.match(text, /evidence is missing/);
  assert.equal(text.includes("propose_episode_title"), false);
});

test("social prompt asks for independent drafts on four destinations", () => {
  const text = agentPrompt(leak, "x", "social", "en");
  assertSafety(text);
  assertNoLeak(text);
  assert.match(text, /TikTok/);
  assert.match(text, /YouTube Shorts/);
  assert.match(text, /\bX\b/);
  assert.match(text, /Instagram Reels/);
  assert.match(text, /independent posts/);
  assert.equal(text.includes("propose_episode_title"), false);
});

test("title prompt requires a 90-frame proposal on the selected channel", () => {
  const text = agentPrompt(leak, "instagram", "title", "en");
  assertSafety(text);
  assertNoLeak(text);
  assert.match(text, /propose_episode_title/);
  assert.match(
    text,
    /propose_episode_title\(\{id, revision, channel, changes:\{\.\.\.\}, reason, limit:90\}\)/,
  );
  assert.match(
    text,
    /preview_episode_frame\(\{id, revision, channel, frame, proposalId\}\)/,
  );
  assert.match(text, /Instagram Reels \(instagram\)/);
  assert.match(text, /first 90 frames/);
  assert.match(text, /Do not apply the title with edit_episode/);
  assert.match(text, /Do not change the other destinations/);
  assert.equal(text.includes("TikTok"), false);
});

test("agentPrompt writes Spanish copy for each task", () => {
  const openings = agentPrompt(leak, "youtube", "openings", "es");
  const social = agentPrompt(leak, "tiktok", "social", "es");
  const title = agentPrompt(leak, "x", "title", "es");
  for (const text of [openings, social, title]) {
    assertSafety(text);
    assertNoLeak(text);
    assert.match(text, /Usa solo estas herramientas locales/);
  }
  assert.match(openings, /tres inicios de corte/);
  assert.match(openings, /evidencia falta/);
  assert.match(social, /borradores de publicación independientes/);
  assert.match(title, /propose_episode_title/);
  assert.match(title, /proposalId/);
  assert.match(title, /X \(x\)/);
  assert.match(title, /No apliques el título con edit_episode/);
  assert.match(title, /primeros 90 fotogramas/);
});
