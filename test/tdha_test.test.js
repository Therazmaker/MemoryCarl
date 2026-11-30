/**
 * tdha_test.test.js — 🧪 Test guiado de TDHA (datos inventados)
 */
import test from "node:test";
import assert from "node:assert/strict";
import { dayRows, dataContrasts, buildDataDigest, pastQuestions, buildTestTurn, parseTestReply, insightsPromptBlock, testSystemPrompt } from "../src/tdha/tdhaTest.js";
import { mergeTdha } from "../src/tdha/tdhaStore.js";

const now = new Date(2026, 10, 30, 15);
const isoBack = (n) => { const d = new Date(now); d.setDate(d.getDate() - n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

// 10 días: los de poco sueño tienen estrés alto y enfoque bajo
const sleepLog = [];
const scales = { days: {} };
for (let i = 0; i < 10; i++) {
  const short = i % 2 === 0;
  sleepLog.push({ date: isoBack(i), totalMinutes: short ? 300 : 480, quality: short ? 2 : 4 });
  scales.days[isoBack(i)] = { stress: short ? 8 : 4, focus: short ? 3 : 7, energy: short ? 4 : 7 };
}
const moodDaily = { [isoBack(0)]: [{ spriteId: "feliz", label: "Contento" }] };
const journalDays = [{ date: isoBack(1), journal: [{ id: "j1", ts: 1, text: "Discutí con mi papá por la plata" }, { id: "j2", ts: 2, text: "borrada", deleted: true }] }];
const input = { scales, sleepLog, moodDaily, moodScoreOf: (id) => (id === "feliz" ? 8 : null), entries: [], journalDays, now };

test("filas por día: junta sueño, bitácora, ánimo y diario", () => {
  const rows = dayRows(input);
  assert.equal(rows.length, 30);
  const today = rows.at(-1);
  assert.equal(today.date, isoBack(0));
  assert.equal(today.sleepH, 5);
  assert.equal(today.stress, 8);
  assert.equal(today.mood, 8);
  assert.deepEqual(rows.at(-2).journal, ["Discutí con mi papá por la plata"]);
});

test("contrastes: ve que con poco sueño sube el estrés y baja el enfoque", () => {
  const c = dataContrasts(dayRows(input));
  assert.ok(c.some((x) => /menos de 6 h.*estrés promedió 8 vs 4/.test(x.text)), JSON.stringify(c));
  assert.ok(c.some((x) => /enfoque promedió 3 vs 7/.test(x.text)));
});

test("resumen de datos: incluye contrastes, días con fecha y el diario, sin borradas", () => {
  const d = buildDataDigest(input);
  assert.match(d, /Lo que se ve en los números/);
  assert.match(d, new RegExp(isoBack(1)));
  assert.match(d, /papá por la plata/);
  assert.ok(!d.includes("borrada"));
  assert.match(buildDataDigest({ now }), /Todavía no hay datos/);
  assert.ok(buildDataDigest(input, { maxChars: 400 }).length < 1200, "respeta el tope");
});

test("turno: lleva el foco, lo respondido, preguntas pasadas y descartes", () => {
  const tests = [
    { id: "t1", startedAt: 1, qa: [{ q: "¿Alguien te dice que interrumpes?", answer: "Mi pareja" }] },
    { id: "t2", startedAt: 2, focus: "otros", qa: [{ q: "¿Qué haces cuando llegas a casa?", answer: "Celular" }, { q: "Pendiente" }] },
  ];
  const past = pastQuestions(tests, "t2");
  assert.equal(past.length, 1);
  const turn = buildTestTurn({ test: tests[1], digest: "DATOS", past, insights: [{ kind: "desregula", text: "El ruido", status: "no" }, { kind: "regula", text: "Caminar", status: "si" }] });
  assert.match(turn, /Lo que otros ven en mí/);
  assert.match(turn, /interrumpes\?.*Mi pareja/);
  assert.match(turn, /Persona: Celular/);
  assert.ok(!turn.includes("Persona: undefined"), "la pregunta sin responder no va");
  assert.match(turn, /DESCARTÓ[\s\S]*El ruido/);
  assert.match(turn, /Caminar \(la persona lo confirmó\)/);
  const many = { id: "x", qa: Array.from({ length: 10 }, (_, i) => ({ q: `p${i}`, answer: "a" })) };
  assert.match(buildTestTurn({ test: many }), /Termina ahora/);
  assert.match(testSystemPrompt(), /NO detecta nada/);
});

test("lee pregunta y cierre; valida ids", () => {
  const q = parseTestReply('```json\n{"done":false,"question":"¿Qué pasó el 21?","options":["Trabajo","No sé","Trabajo"],"multi":true,"why":"tu estrés fue 9"}\n```');
  assert.deepEqual(q, { done: false, question: "¿Qué pasó el 21?", options: ["Trabajo", "No sé"], multi: true, why: "tu estrés fue 9" });
  const f = parseTestReply(JSON.stringify({ done: true, summary: "Resumen", findings: [
    { kind: "senal", text: "Tomas mucha agua antes de explotar", evidence: "respuesta 3", confidence: "media", factor: "inventado", signal: "sed" },
    { kind: "raro", text: "Algo", confidence: "x" },
    { kind: "regula", text: "" },
  ], next_focus: "la noche" }));
  assert.equal(f.done, true);
  assert.equal(f.findings.length, 2);
  assert.equal(f.findings[0].signal, "sed");
  assert.equal(f.findings[0].factor, null);
  assert.equal(f.findings[1].kind, "senal");
  assert.equal(f.findings[1].confidence, "baja");
  assert.equal(f.nextFocus, "la noche");
  assert.equal(parseTestReply("hola"), null);
  assert.equal(parseTestReply('{"done":false}'), null);
});

test("lo aprendido va al chat sin lo descartado", () => {
  const b = insightsPromptBlock([{ kind: "regula", text: "Caminar", status: "si" }, { kind: "desregula", text: "Ruido", status: "no" }, { kind: "senal", text: "Sed", status: null }]);
  assert.match(b, /✅ Te regula: Caminar/);
  assert.match(b, /Señal de alerta: Sed/);
  assert.ok(!b.includes("Ruido"));
  assert.equal(insightsPromptBlock([]), "");
});

test("nube: tests y hallazgos se unen por id, gana el más reciente", () => {
  const local = { entries: [], chat: [], hooks: [], forgets: [], tests: [{ id: "t1", startedAt: 1, updatedAt: "2026-11-01" }], insights: [{ id: "i1", ts: 1, status: null, updatedAt: "2026-11-01" }] };
  const cloud = { tests: [{ id: "t2", startedAt: 2, updatedAt: "2026-11-02" }], insights: [{ id: "i1", ts: 1, status: "si", updatedAt: "2026-11-05" }] };
  const r = mergeTdha(local, cloud);
  assert.equal(r.changed, true);
  assert.deepEqual(r.tests.map((t) => t.id), ["t1", "t2"]);
  assert.equal(r.insights[0].status, "si");
  assert.equal(mergeTdha(r, cloud).changed, false);
});

test("tienda: empezar, preguntar, responder, terminar y confirmar", async () => {
  const mem = new Map();
  globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
  const s = await import("../src/tdha/tdhaStore.js");
  const t = s.startTest("otros");
  assert.equal(s.activeTest().id, t.id);
  s.addTestQuestion(t.id, { question: "¿Quién te dice que estás acelerado?", options: ["Mi pareja", "Nadie"] });
  s.answerTestQuestion(t.id, "Mi pareja");
  s.addTestQuestion(t.id, { question: "Sin responder" });
  s.finishTest(t.id, { summary: "Ok", findings: [{ kind: "otros", text: "Tu pareja nota cuando vas acelerado" }] });
  assert.equal(s.activeTest(), null);
  const d = s.loadTdha();
  assert.equal(d.tests[0].qa.length, 1, "la pregunta sin responder se descarta");
  assert.equal(d.insights.length, 1);
  s.setInsightStatus(d.insights[0].id, "si");
  assert.equal(s.loadTdha().insights[0].status, "si");
  assert.equal(s.tdhaPayload().insights.length, 1);
  // Empezar otro cancela el que quedó abierto
  const a = s.startTest("libre");
  s.startTest("regula");
  assert.equal(s.loadTdha().tests.find((x) => x.id === a.id).cancelled, true);
  s.deleteInsight(d.insights[0].id);
  assert.equal(s.loadTdha().insights[0].deleted, true);
  delete globalThis.localStorage;
});
