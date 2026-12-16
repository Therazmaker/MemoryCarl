/**
 * agendaJournalWork.test.js — Mi Día: el trabajo va por tu horario y lo de dentro no lo parte
 */
import test from "node:test";
import assert from "node:assert/strict";
import { dateAt, DEFAULT_SETTINGS, isWorkDay, predictedSegments } from "../src/agenda/agendaEngine.js";
import { makeEntry } from "../src/agenda/journalEngine.js";
import { dayGaps } from "../src/agenda/journalLearn.js";
import {
  assignActivity, activitySpans, currentActivity, durationToAsk, stopCurrent, stopWork, timeStats, learnHabits,
  isWorkText, isWorkEndText, isDayOffText, tagWorkEntry, stampWork, workBlocks, dayWorkMap, settingsWithDays, workToday,
  applyActivityReply, taskForActivity, WORK_ACT,
} from "../src/agenda/journalActivity.js";

const at = (key, h, m = 0) => dateAt(key, h * 60 + m).getTime();
const S = { ...DEFAULT_SETTINGS, workStart: "09:00", workEnd: "18:00", workDays: [1, 2, 3, 4, 5] };
const add = (d, key, h, m, text) => {
  const e = makeEntry({ text, ts: at(key, h, m) }, d, at(key, h, m));
  tagWorkEntry(e, S);
  assignActivity(d, e, e.ts);
  d.journal.push(e);
  return e;
};
const WED = "2026-12-16"; // miércoles
const SAT = "2026-12-19";

test("Reconoce trabajar, salir, no ir y el camino al trabajo", () => {
  for (const t of ["trabajando", "Estoy trabajando", "llegué al trabajo", "en la oficina", "empecé a trabajar", "chambeando"]) assert.ok(isWorkText(t), t);
  for (const t of ["voy al trabajo", "camino a la oficina", "salí del trabajo", "terminé de trabajar", "hoy no trabajo", "no fui a trabajar"]) assert.ok(!isWorkText(t), t);
  for (const t of ["salí del trabajo", "Terminé de trabajar", "fin de la jornada", "me voy de la oficina"]) assert.ok(isWorkEndText(t), t);
  for (const t of ["hoy no trabajo", "No fui a trabajar", "no pude ir al trabajo", "día libre", "descanso médico"]) assert.ok(isDayOffText(t), t);
  for (const t of ["mañana no voy a trabajar", "el lunes no voy al trabajo", "la próxima semana tengo día libre"]) assert.ok(!isDayOffText(t), t);
});

test("La jornada va de «trabajando» hasta tu hora de salida, y lo de dentro no la parte", () => {
  const d = { journal: [], activities: [] };
  const w = add(d, WED, 9, 5, "trabajando");
  assert.equal(w.act, WORK_ACT);
  assert.equal(w.workUntil, at(WED, 18));
  const meet = add(d, WED, 11, 0, "reunión con el jefe");
  add(d, WED, 11, 40, "terminé el informe");
  add(d, WED, 13, 0, "almorzando");
  add(d, WED, 14, 0, "trabajando"); // volví
  // A las 15:00 sigue la jornada: no pregunta «¿cuánto?» aunque lleve 6 h
  let now = at(WED, 15);
  let sp = activitySpans(d.journal, now);
  const work = sp.find((x) => x.work);
  assert.equal(sp.filter((x) => x.work).length, 1, "una sola jornada");
  assert.deepEqual([work.status, work.dur], ["open", 355]);
  const m = sp.find((x) => x.e.id === meet.id);
  assert.ok(m.sub);
  assert.deepEqual([m.status, m.dur], ["ok", 40], "la reunión dura hasta lo siguiente que anotaste");
  assert.equal(durationToAsk(d.journal, now), null);
  const cur = currentActivity(d.journal, now);
  assert.ok(cur.work);
  // Después de tu hora de salida se cierra sola, sin preguntar
  now = at(WED, 20);
  sp = activitySpans(d.journal, now);
  assert.deepEqual([sp[0].status, sp[0].dur], ["ok", 535]);
  assert.equal(durationToAsk(d.journal, now), null);
  // En el tiempo total no cuenta doble lo de dentro
  const ts = timeStats(d, now, 1);
  assert.equal(ts.total, 535);
  assert.ok(ts.rows.some((r) => r.act === WORK_ACT && r.min === 535));
  // Ni huecos dentro de la jornada
  assert.ok(!dayGaps(d, WED, { now, settings: S }).gaps.some((g) => g.start >= 9 * 60 + 5 && g.end <= 18 * 60));
});

test("«Salí del trabajo» cierra la jornada; lo de después ya no va dentro", () => {
  const d = { journal: [], activities: [] };
  add(d, WED, 9, 0, "llegué al trabajo");
  const out = add(d, WED, 17, 0, "salí del trabajo");
  assert.equal(out.kind, "done");
  const bus = add(d, WED, 17, 10, "en el bus");
  const sp = activitySpans(d.journal, at(WED, 17, 30));
  assert.deepEqual([sp[0].work, sp[0].status, sp[0].dur], [true, "ok", 480]);
  const b = sp.find((x) => x.e.id === bus.id);
  assert.ok(!b.sub);
  assert.equal(b.status, "open");
});

test("⏹ en el trabajo cierra lo extra, 🏁 cierra la jornada", () => {
  const d = { journal: [], activities: [] };
  add(d, WED, 9, 0, "trabajando");
  const x = add(d, WED, 10, 0, "revisando correos");
  const now = at(WED, 10, 30);
  let cur = currentActivity(d.journal, now);
  assert.equal(cur.extra.e.id, x.id);
  assert.equal(stopCurrent(d.journal, now).stopped.id, x.id);
  cur = currentActivity(d.journal, at(WED, 10, 40));
  assert.ok(cur.work && !cur.extra);
  assert.equal(stopCurrent(d.journal, at(WED, 10, 40)), null, "⏹ sin nada extra no cierra la jornada");
  stopWork(d.journal, at(WED, 16));
  const sp = activitySpans(d.journal, at(WED, 17));
  assert.deepEqual([sp[0].status, sp[0].dur], ["ok", 420]);
  assert.equal(currentActivity(d.journal, at(WED, 17)), null);
});

test("Lo extra que queda sin cerrar mucho rato no pregunta: queda como nota", () => {
  const d = { journal: [], activities: [] };
  add(d, WED, 9, 0, "trabajando");
  const x = add(d, WED, 9, 30, "reunión");
  const sp = activitySpans(d.journal, at(WED, 19));
  const s = sp.find((y) => y.e.id === x.id);
  assert.equal(s.status, "note");
  assert.equal(durationToAsk(d.journal, at(WED, 19)), null);
});

test("«Hoy no trabajo» marca el día libre y el plan lo trata como fin de semana", () => {
  const d = { journal: [], activities: [] };
  assert.ok(isWorkDay(WED, settingsWithDays(S, d.journal)));
  const e = add(d, WED, 7, 30, "hoy no trabajo, estoy enfermo");
  assert.equal(e.kind, "off");
  assert.ok(e.dayOff);
  const s = settingsWithDays(S, d.journal);
  assert.equal(isWorkDay(WED, s), false);
  assert.deepEqual(predictedSegments(WED, s).map((g) => g.place), ["home"]);
  assert.ok(workToday(d.journal, at(WED, 10), S).off);
  // «No pude ir al trabajo» también, y sigue preguntando qué te frenó
  const d2 = { journal: [], activities: [] };
  const b = add(d2, WED, 8, 0, "no pude ir al trabajo");
  assert.equal(b.kind, "blocked");
  assert.equal(dayWorkMap(d2.journal)[WED], false);
});

test("Trabajar un sábado lo marca como día de trabajo; el trabajo no es «costumbre» para sugerir", () => {
  const d = { journal: [], activities: [] };
  add(d, SAT, 10, 0, "trabajando");
  assert.equal(isWorkDay(SAT, settingsWithDays(S, d.journal)), true);
  for (const k of ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17"]) add(d, k, 9, 0, "trabajando");
  assert.ok(!learnHabits(d, { now: at("2026-12-18", 8), settings: S }).some((h) => h.act === WORK_ACT));
});

test("Entradas de antes sin hora de salida se completan; Haiku no junta lo extra con «Trabajar»", () => {
  const d = { journal: [], activities: [] };
  const e = makeEntry({ text: "trabajando", ts: at(WED, 9) }, d, at(WED, 9));
  d.journal.push(e);
  assert.equal(workBlocks(d.journal, at(WED, 12)).length, 0);
  assert.ok(stampWork(d.journal, S));
  assert.equal(workBlocks(d.journal, at(WED, 12)).length, 1);
  // Trabajar a las 20:00 (después de tu salida) es una actividad normal
  const late = makeEntry({ text: "trabajando", ts: at(WED, 20) }, d, at(WED, 20));
  tagWorkEntry(late, S);
  assert.equal(late.workUntil, undefined);
  // Haiku dice que «reunión» es «trabajar»: no se junta
  const d2 = { journal: [], activities: [] };
  add(d2, WED, 9, 0, "trabajando");
  const r = add(d2, WED, 10, 0, "reunión con el equipo");
  assert.equal(applyActivityReply(d2, r.id, { id: WORK_ACT, label: "Trabajar", emoji: "💼" }), false);
  assert.notEqual(r.act, WORK_ACT);
});

test("Empezar a trabajar no da por hecha «Trabajar en el informe»", () => {
  const d = { journal: [], activities: [], tasks: [{ id: "t1", text: "Trabajar en el informe", status: "pending" }] };
  const e = add(d, WED, 9, 0, "trabajando");
  assert.equal(taskForActivity(d, e), null);
});
