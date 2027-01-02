/**
 * agendaJournalSleep.test.js — Mi Día toma el horario de la card de sueño
 */
import test from "node:test";
import assert from "node:assert/strict";
import { dateAt, DEFAULT_SETTINGS } from "../src/agenda/agendaEngine.js";
import { makeEntry, liveJournal } from "../src/agenda/journalEngine.js";
import { assignActivity, tagWorkEntry, activitySpans, currentActivity, workBlocks, learnHabits } from "../src/agenda/journalActivity.js";
import { learnLevel, pickNudge } from "../src/agenda/journalLearn.js";
import { sleepFromLog, sleepSpan, sleepWokeOn } from "../src/agenda/journalSleep.js";

const at = (key, h, m = 0) => dateAt(key, h * 60 + m).getTime();
const S = { ...DEFAULT_SETTINGS };
const MON = "2026-12-21", TUE = "2026-12-22";
const fresh = () => ({ journal: [], activities: [], settings: S });
const add = (d, key, h, m, text) => {
  const e = makeEntry({ text, ts: at(key, h, m) }, d, at(key, h, m));
  tagWorkEntry(e, S);
  assignActivity(d, e, e.ts);
  d.journal.push(e);
  return e;
};
const night = (o = {}) => ({ id: "s1", date: TUE, start: "23:30", end: "07:00", totalMinutes: 450, ...o });
const now = at(TUE, 8);

test("La fecha de la card es la del día en que despiertas", () => {
  assert.deepEqual(sleepSpan(night()), { start: at(MON, 23, 30), end: at(TUE, 7) });
  assert.deepEqual(sleepSpan(night({ start: "00:40" })), { start: at(TUE, 0, 40), end: at(TUE, 7) });
  assert.equal(sleepSpan({ date: TUE, totalMinutes: 400 }), null);
});

test("Sin escribir nada, la noche entra sola, cierra lo anterior y no se repite", () => {
  const d = fresh();
  const tv = add(d, MON, 22, 0, "viendo una serie");
  assert.equal(sleepFromLog(d, [night()], { now }), 1);
  assert.equal(sleepFromLog(d, [night()], { now }), 0);
  const sp = activitySpans(d.journal, now);
  assert.equal(sp.find((s) => s.e.id === tv.id).dur, 90);
  const zz = sp.find((s) => s.e.slp);
  assert.equal(zz.e.act, "dormir");
  assert.equal(zz.dur, 450);
  assert.equal(currentActivity(d.journal, now), null);
  assert.equal(sleepWokeOn(d.journal, TUE).length, 1);
});

test("Si ya escribiste «me voy a dormir», esa entrada toma las horas de la card", () => {
  const d = fresh();
  const e = add(d, MON, 23, 0, "me voy a dormir");
  sleepFromLog(d, [night()], { now });
  assert.equal(liveJournal(d.journal).length, 1);
  assert.equal(e.ts, at(MON, 23, 30));
  assert.equal(e.endTs, at(TUE, 7));
  // Borrar el registro devuelve lo tuyo
  sleepFromLog(d, [night({ id: "otro", date: MON })], { now });
  assert.equal(e.ts, at(MON, 23));
  assert.equal(e.endTs, undefined);
});

test("Editar la card corrige Mi día; lo que corriges o borras en Mi día se respeta", () => {
  const d = fresh();
  sleepFromLog(d, [night()], { now });
  const e = d.journal[0];
  e.endTs = at(TUE, 6);
  sleepFromLog(d, [night()], { now });
  assert.equal(e.endTs, at(TUE, 6));
  sleepFromLog(d, [night({ end: "07:30" })], { now });
  assert.equal(e.endTs, at(TUE, 7, 30));
  e.deleted = true;
  assert.equal(sleepFromLog(d, [night({ end: "07:30" })], { now }), 0);
  assert.equal(liveJournal(d.journal).length, 0);
});

test("Borrar el registro quita la noche; si vuelve (otro celular), regresa; lista vacía no toca nada", () => {
  const d = fresh();
  sleepFromLog(d, [night()], { now });
  assert.equal(sleepFromLog(d, [], { now }), 0);
  const other = night({ id: "s0", date: MON });
  sleepFromLog(d, [other], { now });
  assert.deepEqual(liveJournal(d.journal).map((e) => e.slp), ["s0"]);
  sleepFromLog(d, [other, night()], { now });
  assert.deepEqual(liveJournal(d.journal).map((e) => e.slp), ["s0", "s1"]);
});

test("La noche automática no cuenta como que anotaste, y una siesta no acaba la jornada", () => {
  const d = fresh();
  sleepFromLog(d, [night()], { now });
  assert.equal(learnLevel(d.journal, now).entries, 0);
  assert.deepEqual(learnHabits(d, { now, settings: S }), []);
  const n = pickNudge(d, { now: at(TUE, 11), settings: S });
  assert.equal(n.kind, "gap");
  assert.equal(n.from, 7 * 60);
  const w = add(d, TUE, 9, 0, "trabajando");
  sleepFromLog(d, [night(), night({ id: "n", start: "13:00", end: "13:30" })], { now: at(TUE, 20) });
  assert.equal(workBlocks(d.journal, at(TUE, 20))[0].end, w.workUntil);
});
