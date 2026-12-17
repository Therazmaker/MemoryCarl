/**
 * agendaJournalEnd.test.js — Mi Día: «¿a qué hora terminaste?» para lo que se te olvidó cerrar en la bitácora
 */
import test from "node:test";
import assert from "node:assert/strict";
import { dateAt, DEFAULT_SETTINGS, makeTask } from "../src/agenda/agendaEngine.js";
import { makeEntry } from "../src/agenda/journalEngine.js";
import { assignActivity, tagWorkEntry, activitySpans, currentActivity, durationToAsk, typicalDurations, setEndTime } from "../src/agenda/journalActivity.js";
import { taskMinutesFromJournal, journalBusy } from "../src/agenda/journalPlan.js";

const at = (key, h, m = 0) => dateAt(key, h * 60 + m).getTime();
const S = { ...DEFAULT_SETTINGS };
const add = (d, key, h, m, text) => {
  const e = makeEntry({ text, ts: at(key, h, m) }, d, at(key, h, m));
  tagWorkEntry(e, S);
  assignActivity(d, e, e.ts);
  d.journal.push(e);
  d.journal.sort((a, b) => a.ts - b.ts);
  return e;
};
const span = (d, e, now) => activitySpans(d.journal, now).find((s) => s.e.id === e.id);

test("Lo que quedó abierto: pones a qué hora terminó y deja de preguntar", () => {
  const d = { journal: [], activities: [] };
  const e = add(d, "2026-12-17", 9, 0, "lavando la ropa");
  const now = at("2026-12-17", 15);
  assert.equal(durationToAsk(d.journal, now)?.e.id, e.id);
  const r = setEndTime(d.journal, e.id, "09:50", now);
  assert.equal(r.end, at("2026-12-17", 9, 50));
  assert.equal(e.endSrc, "manual");
  assert.equal(durationToAsk(d.journal, now), null);
  assert.equal(currentActivity(d.journal, now), null);
  const s = span(d, e, now);
  assert.deepEqual([s.status, s.dur], ["ok", 50]);
  assert.equal(typicalDurations(d.journal, now)[e.act].median, 50);
});

test("La hora es local del día en que empezó; antes del inicio = pasó la medianoche", () => {
  const d = { journal: [], activities: [] };
  const e = add(d, "2026-12-16", 22, 30, "viendo una serie");
  const now = at("2026-12-17", 10);
  setEndTime(d.journal, e.id, "00:40", now);
  assert.equal(e.endTs, at("2026-12-17", 0, 40));
  assert.equal(span(d, e, now).dur, 130);
});

test("No acepta horas malas ni del futuro, y no pasa de lo siguiente que hiciste", () => {
  const d = { journal: [], activities: [] };
  const e = add(d, "2026-12-17", 9, 0, "cocinando");
  const now = at("2026-12-17", 10);
  assert.equal(setEndTime(d.journal, e.id, "25:00", now).error, "bad");
  assert.equal(setEndTime(d.journal, e.id, "", now).error, "bad");
  assert.equal(setEndTime(d.journal, e.id, "11:00", now).error, "future");
  assert.equal(setEndTime(d.journal, "nada", "09:30", now).error, "missing");
  assert.equal(e.endTs, undefined);
  // Con algo después (abierto demasiado), el fin no lo pasa
  const d2 = { journal: [], activities: [] };
  const a = add(d2, "2026-12-17", 8, 0, "cocinando");
  add(d2, "2026-12-17", 13, 0, "viendo tiktok");
  setEndTime(d2.journal, a.id, "14:00", at("2026-12-17", 15));
  assert.equal(a.endTs, at("2026-12-17", 13));
});

test("Quitar la hora vuelve a contar hasta lo siguiente", () => {
  const d = { journal: [], activities: [] };
  const e = add(d, "2026-12-17", 9, 0, "cocinando");
  add(d, "2026-12-17", 9, 40, "viendo tiktok");
  const now = at("2026-12-17", 10);
  setEndTime(d.journal, e.id, "09:20", now);
  assert.equal(span(d, e, now).dur, 20);
  setEndTime(d.journal, e.id, null, now);
  assert.equal(span(d, e, now).dur, 40);
});

test("La jornada se cierra a la hora que dices, sin cortarse por lo de dentro", () => {
  const d = { journal: [], activities: [] };
  const w = add(d, "2026-12-17", 9, 0, "trabajando");
  add(d, "2026-12-17", 11, 0, "reunión con el jefe");
  const now = at("2026-12-17", 19);
  setEndTime(d.journal, w.id, "17:30", now);
  const s = span(d, w, now);
  assert.equal(s.end, at("2026-12-17", 17, 30));
  assert.equal(s.status, "ok");
});

test("Mi día aprende la hora corregida: tarea, ocupado ahora", () => {
  const d = { journal: [], activities: [], tasks: [] };
  const t = makeTask({ text: "Lavar la ropa", minutes: 30 }, at("2026-12-17", 8));
  t.status = "done"; t.doneAt = new Date(at("2026-12-17", 10, 0)).toISOString();
  d.tasks.push(t);
  const e = add(d, "2026-12-17", 10, 0, "lavando la ropa");
  e.taskId = t.id;
  add(d, "2026-12-17", 10, 50, "cocinando");
  const now = at("2026-12-17", 11);
  taskMinutesFromJournal(d, now);
  assert.equal(t.actualMinutes, 50);
  // Te olvidaste: en realidad terminaste a las 10:35
  setEndTime(d.journal, e.id, "10:35", now);
  assert.equal(taskMinutesFromJournal(d, now), 1);
  assert.deepEqual([t.actualMinutes, t.actualSrc], [35, "journal"]);
  assert.equal(taskMinutesFromJournal(d, now), 0);
  // Lo que haces ahora deja de ocupar tu día cuando dices que ya terminó
  const c = add(d, "2026-12-17", 11, 0, "planchando");
  const now2 = at("2026-12-17", 11, 20);
  assert.ok(journalBusy(d, "2026-12-17", { now: now2, settings: S }).some((x) => x.kind === "journal-now"));
  setEndTime(d.journal, c.id, "11:15", now2);
  assert.ok(!journalBusy(d, "2026-12-17", { now: now2, settings: S }).some((x) => x.kind === "journal-now"));
});
