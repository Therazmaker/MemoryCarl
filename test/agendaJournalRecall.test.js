/**
 * agendaJournalRecall.test.js — Mi Día: contar de corrido lo que recuerdas y repartirlo en los huecos (≈)
 */
import test from "node:test";
import assert from "node:assert/strict";
import { dateAt, DEFAULT_SETTINGS, addDays, minOfDay, hm, dayKey } from "../src/agenda/agendaEngine.js";
import { makeEntry, liveJournal } from "../src/agenda/journalEngine.js";
import { assignActivity, tagWorkEntry, activitySpans, typicalDurations, learnHabits } from "../src/agenda/journalActivity.js";
import { placesFromJournal } from "../src/agenda/journalPlan.js";
import { addPastEntry } from "../src/agenda/journalPast.js";
import { addRecall, undoRecall, fixRecall, recallGaps, parseRecallReply, buildRecallPrompt, localRecall, arrangeDay } from "../src/agenda/journalRecall.js";

const S = { ...DEFAULT_SETTINGS, wake: "08:00", sleep: "23:00", workStart: "09:00", workEnd: "18:00", workDays: [1, 2, 3, 4, 5] };
const SAT = "2026-12-19", MON = "2026-12-21";
const at = (key, h, m = 0) => dateAt(key, h * 60 + m).getTime();
const mk = () => ({ journal: [], activities: [], tasks: [], places: [], checks: [], settings: S });
const add = (d, key, h, m, text) => {
  const e = makeEntry({ text, ts: at(key, h, m) }, d, at(key, h, m));
  tagWorkEntry(e, S); assignActivity(d, e, e.ts); d.journal.push(e); d.journal.sort((a, b) => a.ts - b.ts);
  return e;
};
/** Sábados anteriores: cocinar a las 13:00, 50 min */
const history = (d) => { for (const n of [7, 14, 21]) addPastEntry(d, { text: "cocinando", day: addDays(SAT, -n), start: "13:00", minutes: 50 }, at(SAT, 8)); };
const row = (d, id) => { const e = d.journal.find((x) => x.id === id); return `${e.text} ${hm(minOfDay(e.ts))}-${hm(minOfDay(e.endTs))}`; };
const overlaps = (d, day, now) => {
  const s = activitySpans(d.journal, now).filter((x) => dayKey(x.start) === day && !x.sub && x.dur != null);
  return s.some((a, i) => s.slice(i + 1).some((b) => a.start < b.end && b.start < a.end));
};

test("Reparte en los huecos con tu promedio y tu hora habitual; lo que no conoce, a ojo", () => {
  const d = mk(); history(d);
  const now = at(SAT, 20);
  const r = addRecall(d, SAT, [{ text: "Cocinando" }, { text: "Ordenando el cuarto", guess: 40, part: "tarde" }], now);
  assert.equal(r.added.length, 2);
  assert.equal(row(d, r.added[0]), "Cocinando 13:00-13:50");
  const o = d.journal.find((x) => x.id === r.added[1]);
  assert.equal((o.endTs - o.ts) / 60000, 40);
  assert.ok(minOfDay(o.ts) >= 720 && minOfDay(o.endTs) <= 1140);
  assert.ok(o.est);
  assert.equal(overlaps(d, SAT, now), false);
});

test("Sin costumbre: cerca de la hora típica y dentro de la parte del día", () => {
  const d = mk();
  addPastEntry(d, { text: "jugando play", day: SAT, start: "10:00", end: "11:30" }, at(SAT, 20));
  const r = addRecall(d, SAT, [{ text: "Leyendo", part: "manana", guess: 60 }, { text: "Almorzando", near: "13:00", guess: 40 }], at(SAT, 20));
  assert.equal(row(d, r.added[0]), "Leyendo 08:00-09:00");
  assert.equal(row(d, r.added[1]), "Almorzando 13:00-13:40");
});

test("Respeta lo ya anotado, el orden contado y las horas dichas", () => {
  const d = mk(); history(d);
  addPastEntry(d, { text: "jugando play", day: SAT, start: "12:30", end: "15:00" }, at(SAT, 20));
  const now = at(SAT, 20);
  const r = addRecall(d, SAT, [
    { text: "Limpiando el baño", guess: 30 },
    { text: "Caminando al parque", start: "16:00", after: true, guess: 30 },
    { text: "Leyendo", after: true, guess: 60 },
    { text: "Comprando", start: "18:30", end: "19:00" },
  ], now);
  const [a, b, c, e] = r.added.map((id) => d.journal.find((x) => x.id === id));
  assert.ok(a.endTs <= b.ts && b.endTs <= c.ts);
  assert.equal(hm(minOfDay(b.ts)), "16:00");
  assert.equal(b.est.at, 960);
  assert.equal(e.est, undefined); // hora y duración dichas: es segura
  assert.equal(row(d, e.id), "Comprando 18:30-19:00");
  assert.equal(overlaps(d, SAT, now), false);
});

test("No se aprende de lo aproximado (duración, hora ni lugar)", () => {
  const d = mk(); history(d);
  const now = at(SAT, 20);
  const t0 = JSON.stringify(typicalDurations(d.journal, now)), act = d.journal[0].act;
  const h0 = learnHabits(d, { now, settings: S }).find((h) => h.act === act).weekend.at;
  addPastEntry(d, { text: "jugando play", day: SAT, start: "08:00", end: "16:00" }, now);
  const t1 = typicalDurations(d.journal, now);
  addRecall(d, SAT, [{ text: "Cocinando" }, { text: "En el bus", guess: 30 }], now);
  assert.deepEqual(typicalDurations(d.journal, now), t1);
  assert.equal(t1[act].median, JSON.parse(t0)[act].median);
  assert.equal(learnHabits(d, { now, settings: S }).find((h) => h.act === act).weekend.at, h0);
  assert.equal(placesFromJournal(d, { now }), 0);
});

test("Corregir una la deja segura y las demás se acomodan alrededor", () => {
  const d = mk(); history(d);
  const now = at(SAT, 20);
  const r = addRecall(d, SAT, [{ text: "Cocinando" }, { text: "Comiendo", after: true, guess: 30 }], now);
  assert.equal(row(d, r.added[1]), "Comiendo 13:50-14:20");
  const f = fixRecall(d, r.added[0], { text: "Cocinando", day: SAT, start: "14:00", end: "15:10" }, now);
  assert.equal(f.error, undefined);
  assert.equal(f.e.est, undefined);
  assert.equal(row(d, r.added[0]), "Cocinando 14:00-15:10");
  assert.equal(row(d, r.added[1]), "Comiendo 15:10-15:40");
  assert.equal(fixRecall(d, r.added[0], { text: "x", day: SAT, start: "21:00" }, now).error, "future");
  // 🕑 Anotar algo seguro encima de una ≈: no se recorta y la ≈ se mueve
  const p = addPastEntry(d, { text: "llamada", day: SAT, start: "15:10", end: "16:10" }, now);
  arrangeDay(d, SAT, now);
  assert.equal(p.end, at(SAT, 16, 10));
  assert.equal(overlaps(d, SAT, now), false);
});

test("Corregir por chat (ref), quitar y deshacer", () => {
  const d = mk(); history(d);
  const now = at(SAT, 20);
  const r = addRecall(d, SAT, [{ text: "Cocinando" }, { text: "Leyendo", guess: 60 }], now);
  const p = buildRecallPrompt(d, SAT, "cociné a las 2 una hora", { now });
  const ref = Object.keys(p.refs).find((k) => p.refs[k] === r.added[0]);
  const u = addRecall(d, SAT, parseRecallReply(JSON.stringify({ items: [{ ref, start: "14:00", minutes: 60 }, { ref: "E99", text: "nada" }], reply: "ok" }), p.refs).items, now);
  assert.equal(row(d, r.added[0]), "Cocinando 14:00-15:00");
  assert.equal(u.added.length, 0);
  undoRecall(d, u.undo, now);
  assert.equal(row(d, r.added[0]), "Cocinando 13:00-13:50");
  addRecall(d, SAT, [{ ref: r.added[1], remove: true }], now);
  assert.equal(d.journal.find((x) => x.id === r.added[1]).deleted, true);
  undoRecall(d, r.undo, now);
  assert.equal(liveJournal(d.journal).filter((e) => dayKey(e.ts) === SAT).length, 0);
});

test("El chat no recorta una actividad con su hora de fin ya puesta", () => {
  const d = mk(), now = at(SAT, 20);
  addPastEntry(d, { text: "jugando play", day: SAT, start: "10:00", end: "13:00" }, now);
  const r = addRecall(d, SAT, [{ text: "Llamando a mamá", start: "11:00" }, { text: "Leyendo", start: "13:00", minutes: 30 }], now);
  assert.deepEqual(r.skipped, [{ text: "Llamando a mamá", why: "inside" }]);
  assert.equal(r.added.length, 1);
  assert.equal(d.journal[0].endTs, at(SAT, 13));
});

test("Día lleno: encoge lo estimado; lo que no cabe se dice y no se guarda", () => {
  const d = mk();
  const now = at(SAT, 9, 30);
  const r = addRecall(d, SAT, [{ text: "Leyendo", guess: 60 }, { text: "Ordenando", guess: 60 }, { text: "Estudiando", minutes: 300 }], now);
  assert.deepEqual(r.skipped, [{ text: "Estudiando", why: "full" }]);
  assert.equal(r.added.length, 2);
  assert.equal(overlaps(d, SAT, now), false);
  assert.equal(addRecall(d, SAT, [{ text: "Cenando", start: "20:00" }], now).skipped[0].why, "future");
});

test("Trabajo: la jornada va por tu horario, y lo demás queda fuera o dentro si diste la hora", () => {
  const d = mk();
  const now = at(MON, 22);
  const r = addRecall(d, MON, [{ text: "Trabajando" }, { text: "Cocinando", after: true, guess: 45 }, { text: "Reunión con el jefe", start: "15:00", guess: 60 }], now);
  assert.equal(r.skipped.length, 0);
  assert.equal(row(d, r.added[0]), "Trabajando 09:00-18:00");
  assert.ok(d.journal.find((x) => x.id === r.added[1]).ts >= at(MON, 18));
  assert.equal(activitySpans(d.journal, now).find((s) => s.e.id === r.added[2]).sub, true);
  assert.equal(addRecall(d, MON, [{ text: "Trabajando" }], now).skipped[0].why, "work");
  assert.equal(addRecall(d, MON, [{ text: "Me fui a dormir" }], now).skipped[0].why, "night");
});

test("Lo que quedó abierto se cierra con su promedio, y se deshace", () => {
  const d = mk(); history(d);
  const c = add(d, SAT, 10, 0, "cocinando"); // y nada más hasta las 20:00
  const now = at(SAT, 20);
  const r = addRecall(d, SAT, [{ text: "Leyendo", guess: 60 }], now);
  assert.equal(c.endTs, at(SAT, 10, 50));
  assert.equal(c.endSrc, "est");
  assert.equal(overlaps(d, SAT, now), false);
  assert.ok(recallGaps(d, SAT, { now }).length);
  undoRecall(d, r.undo, now);
  assert.equal(d.journal.find((x) => x.id === c.id).endTs, undefined);
});

test("Sin IA: separa y entiende horas, duraciones y partes del día", () => {
  const { items } = localRecall("Desayuné pan y café, luego limpié el cuarto media hora y vi una serie en la noche. Jugué play de 3 a 5, cociné a las 7 pm");
  assert.deepEqual(items.map((i) => i.text), ["Desayuné pan y café", "Limpié el cuarto", "Vi una serie", "Jugué play", "Cociné"]);
  assert.deepEqual(items.map((i) => [i.start, i.end, i.minutes, i.part, i.after]), [
    [null, null, null, "manana", false], [null, null, 30, null, true], [null, null, null, "noche", false],
    ["15:00", "17:00", null, null, false], ["19:00", null, null, null, false]]);
  assert.equal(parseRecallReply("no sé"), null);
});
