/**
 * agendaSkip.test.js — Mi Día: "No lo haré" con el porqué (opcional), para aprender
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  makeTask, isOpen, skipTask, unskipTask, skipStats, skipReasonLabel, postponePenalty, buildAgendaPrompt, nowTask, dateAt,
} from "../src/agenda/agendaEngine.js";

const NOW = dateAt("2026-12-03", 18 * 60).getTime();

test("No lo haré: sale del día, guarda el motivo y la nota, y se puede deshacer", () => {
  const d = { tasks: [], feedback: [] };
  const t = makeTask({ text: "Ordenar los papeles del seguro", minutes: 30, energy: 3 }, NOW);
  t.plannedAt = new Date(NOW + 3600000).toISOString();
  d.tasks.push(t);
  skipTask(d, t, { reason: "energia", note: "  Llegué muerto del trabajo  " }, NOW);
  assert.equal(t.status, "skipped");
  assert.equal(isOpen(t), false);
  assert.equal(t.plannedAt, null);
  assert.equal(t.skipReason, "energia");
  assert.equal(t.skipNote, "Llegué muerto del trabajo");
  assert.ok(t.skippedFrom);
  assert.equal(d.feedback.at(-1).kind, "skip");
  assert.equal(nowTask(d.tasks, { now: NOW }), null, "no vuelve a aparecer en Ahora toca");

  unskipTask(t, NOW + 1000);
  assert.equal(t.status, "pending");
  assert.equal(t.skipReason, undefined);
  assert.equal(isOpen(t), true);
});

test("el porqué es opcional", () => {
  const d = { tasks: [], feedback: [] };
  const t = makeTask({ text: "Llamar al banco" }, NOW);
  skipTask(d, t, {}, NOW);
  assert.equal(t.status, "skipped");
  assert.equal(t.skipReason, undefined);
  assert.equal(t.skipNote, undefined);
  skipTask(d, makeTask({ text: "x" }, NOW), { reason: "inventado" }, NOW);
  assert.equal(d.feedback.at(-1).reason, undefined, "un motivo desconocido no se guarda");
});

test("resumen: cuántas por motivo y las últimas", () => {
  const d = { tasks: [], feedback: [] };
  const mk = (text, reason, daysAgo) => { const t = makeTask({ text }, NOW); d.tasks.push(t); skipTask(d, t, { reason }, NOW - daysAgo * 86400000); };
  mk("A", "energia", 1); mk("B", "energia", 2); mk("C", "evite", 3); mk("D", "", 4); mk("Viejo", "energia", 45);
  const st = skipStats(d.tasks, NOW, 30);
  assert.equal(st.total, 4);
  assert.deepEqual(st.byReason[0], { id: "energia", label: skipReasonLabel("energia"), n: 2 });
  assert.equal(st.recent[0].text, "A");
  assert.ok(st.byReason.some((r) => r.id === "sin"));
});

test("la IA de la agenda ve lo que no se hizo y por qué", () => {
  const d = { tasks: [], feedback: [] };
  const t = makeTask({ text: "Ir al gimnasio", emoji: "🏋️" }, NOW);
  t.plannedAt = dateAt("2026-12-02", 20 * 60).toISOString();
  d.tasks.push(t);
  skipTask(d, t, { reason: "evite", note: "me da flojera ir solo" }, NOW - 3600000);
  const { system, user } = buildAgendaPrompt({ text: "hola", now: NOW, tasks: d.tasks });
  assert.match(user, /Lo que decidió no hacer/);
  assert.match(user, /Ir al gimnasio \(era para 2026-12-02 20:00\): Lo estuve evitando — me da flojera ir solo/);
  assert.match(system, /Nunca le reproches/);
});

test("no lo haré por energía o tiempo cuenta contra esa hora; por otro motivo no", () => {
  const from = dateAt("2026-12-02", 20 * 60).toISOString();
  const fb = (reason) => ({ ts: NOW - 86400000, kind: "skip", from, reason });
  assert.equal(postponePenalty([fb("energia"), fb("tiempo")], NOW)[20], 8);
  assert.equal(postponePenalty([fb("importante"), fb("olvido")], NOW)[20], undefined);
});
