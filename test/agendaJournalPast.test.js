/**
 * agendaJournalPast.test.js — Mi Día: anotar después algo que hiciste (con su duración) y rellenar huecos
 */
import test from "node:test";
import assert from "node:assert/strict";
import { dateAt, DEFAULT_SETTINGS, makeTask, addDays } from "../src/agenda/agendaEngine.js";
import { makeEntry } from "../src/agenda/journalEngine.js";
import { assignActivity, tagWorkEntry, activitySpans, typicalDurations, durationToAsk, workBlocks } from "../src/agenda/journalActivity.js";
import { dayGaps } from "../src/agenda/journalLearn.js";
import { addPastEntry, gapsToFill } from "../src/agenda/journalPast.js";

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
const SAT = "2026-12-19"; // sábado: sin jornada
const MON = "2026-12-21";

test("Anotar algo de antes con cuánto duró: queda en su hora y enseña la duración", () => {
  const d = { journal: [], activities: [], settings: S };
  add(d, SAT, 12, 30, "desayunando");
  add(d, SAT, 17, 0, "viendo una serie");
  const now = at(SAT, 18);
  const r = addPastEntry(d, { text: "Estuve limpiando el baño", day: SAT, start: "14:00", minutes: 40 }, now);
  assert.equal(r.error, undefined);
  assert.equal(r.e.ts, at(SAT, 14));
  assert.equal(r.end, at(SAT, 14, 40));
  assert.equal(r.e.endSrc, "past");
  assert.equal(r.capped, false);
  const s = span(d, r.e, now);
  assert.deepEqual([s.status, s.dur], ["ok", 40]);
  assert.equal(typicalDurations(d.journal, now)[r.e.act].median, 40);
  // Desayunar se cierra cuando empezó lo anotado (ya no queda «abierto» 4 h 30 ni se pregunta)
  assert.equal(durationToAsk(d.journal, now), null);
  assert.equal(span(d, d.journal[0], now).dur, 90);
});

test("Con hora de fin: «terminé a las» y pasada la medianoche", () => {
  const d = { journal: [], activities: [], settings: S };
  const now = at(MON, 9);
  const r = addPastEntry(d, { text: "jugando play", day: "2026-12-20", start: "23:30", end: "00:45" }, now);
  assert.equal(r.end, at(MON, 0, 45));
  assert.equal(span(d, r.e, now).dur, 75);
});

test("No pasa de lo siguiente que anotaste ni de ahora; errores claros", () => {
  const d = { journal: [], activities: [], settings: S };
  add(d, SAT, 15, 0, "cocinando");
  const now = at(SAT, 16);
  const r = addPastEntry(d, { text: "ordenando el cuarto", day: SAT, start: "14:00", end: "15:30" }, now);
  assert.equal(r.end, at(SAT, 15));
  assert.equal(r.capped, true);
  assert.equal(addPastEntry(d, { text: "", day: SAT, start: "10:00" }, now).error, "empty");
  assert.equal(addPastEntry(d, { text: "x", day: SAT, start: "25:00" }, now).error, "bad");
  assert.equal(addPastEntry(d, { text: "x", day: SAT, start: "17:00" }, now).error, "future");
  assert.equal(addPastEntry(d, { text: "x", day: SAT, start: "10:00", minutes: 20 * 60 }, now).error, "long");
});

test("Lo de antes con hora de fin puesta que se encima: se recorta", () => {
  const d = { journal: [], activities: [], settings: S };
  const a = add(d, SAT, 10, 0, "lavando la ropa");
  a.endTs = at(SAT, 12);
  const now = at(SAT, 15);
  addPastEntry(d, { text: "llamada con mamá", day: SAT, start: "11:00", minutes: 30 }, now);
  assert.equal(a.endTs, at(SAT, 11));
});

test("«Terminé el informe» con duración es una actividad; «no pude» queda como momento", () => {
  const d = { journal: [], activities: [], settings: S };
  const now = at(SAT, 20);
  const r = addPastEntry(d, { text: "Terminé el informe", day: SAT, start: "15:00", minutes: 60 }, now);
  assert.equal(r.e.kind, "now");
  assert.equal(span(d, r.e, now).dur, 60);
  const b = addPastEntry(d, { text: "No pude lavarme el cabello", day: SAT, start: "17:00", minutes: 10 }, now);
  assert.equal(b.e.kind, "blocked");
  assert.equal(b.e.endTs, undefined);
});

test("Anotar la jornada después: queda como jornada de trabajo de esa hora a esa hora", () => {
  const d = { journal: [], activities: [], settings: S };
  const now = at(MON, 20);
  const r = addPastEntry(d, { text: "Trabajando", day: MON, start: "09:00", end: "18:00" }, now);
  const wb = workBlocks(d.journal, now);
  assert.equal(wb.length, 1);
  assert.deepEqual([wb[0].start, wb[0].end, wb[0].open], [at(MON, 9), at(MON, 18), false]);
  // dentro de la jornada, lo de después queda como extra
  const x = addPastEntry(d, { text: "reunión con el jefe", day: MON, start: "11:00", minutes: 45 }, now);
  assert.equal(span(d, x.e, now).sub, true);
  assert.equal(r.e.act, "trabajar");
});

test("Huecos: los de 1 h o más de hoy y ayer, sin el tramo abierto hasta ahora", () => {
  const d = { journal: [], activities: [], settings: S };
  add(d, SAT, 7, 0, "desayunando");
  d.journal[0].endTs = at(SAT, 8, 30);
  add(d, SAT, 11, 0, "cocinando");
  d.journal[1].endTs = at(SAT, 12);
  const now = at(SAT, 16);
  const g = gapsToFill(d, { now, settings: S });
  // 8:30–11:00 sí; 12:00–16:00 es el de ahora (lo pregunta el otro aviso)
  assert.deepEqual(g.map((x) => [x.start, x.end]), [[510, 660]]);
  // Al rellenarlo desaparece
  addPastEntry(d, { text: "limpiando", day: SAT, start: "08:30", end: "11:00" }, now);
  assert.deepEqual(gapsToFill(d, { now, settings: S }), []);
});

test("Huecos: descartado no vuelve; ayer sin nada anotado no sale", () => {
  const d = { journal: [], activities: [], settings: S, nudges: [] };
  add(d, SAT, 7, 0, "desayunando");
  d.journal[0].endTs = at(SAT, 8, 30);
  add(d, SAT, 11, 0, "cocinando");
  const now = at(SAT, 11, 30);
  const [g] = gapsToFill(d, { now, settings: S });
  assert.ok(g);
  d.nudges.push({ id: "n", key: g.key, ts: now, answer: "skip" });
  assert.deepEqual(gapsToFill(d, { now, settings: S }), []);
  // Domingo temprano: el sábado tiene huecos (tarde y noche), el viernes sin nada no cuenta
  const sun = at(addDays(SAT, 1), 7, 30);
  assert.ok(gapsToFill(d, { now: sun, settings: S }).every((x) => x.day === SAT));
});

test("Ideas para el hueco: tu jornada, la tarea que tenías y lo que sueles hacer a esa hora", () => {
  const d = { journal: [], activities: [], settings: S, tasks: [] };
  // Costumbre: almorzar ~13:00 entre semana
  for (const k of ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17"]) {
    const e = add(d, k, 13, 0, "almorzando");
    e.endTs = at(k, 13, 40);
    const w = add(d, k, 9, 0, "trabajando");
    w.endTs = at(k, 18);
  }
  const t = makeTask({ text: "Llamar al banco", minutes: 20, at: `${MON}T15:00` }, at(MON, 7));
  t.accepted = true;
  d.tasks.push(t);
  add(d, MON, 7, 30, "desayunando");
  d.journal.find((e) => e.text === "desayunando" && e.ts === at(MON, 7, 30)).endTs = at(MON, 8);
  add(d, MON, 19, 0, "cocinando");
  const now = at(MON, 19, 30);
  const [g] = gapsToFill(d, { now, settings: S });
  assert.deepEqual([g.start, g.end], [480, 1140]);
  const texts = g.guesses.map((x) => x.text);
  assert.equal(texts[0], "Trabajando");
  assert.deepEqual([g.guesses[0].start, g.guesses[0].end], [540, 1080]);
  assert.ok(texts.includes("Llamar al banco"));
  assert.ok(g.guesses.some((x) => x.act && x.act !== "trabajar" && x.start === 780 && x.end === 820), JSON.stringify(g.guesses));
});

test("dayGaps cuenta lo anotado después como cubierto", () => {
  const d = { journal: [], activities: [], settings: S };
  add(d, SAT, 7, 0, "desayunando");
  d.journal[0].endTs = at(SAT, 8, 30);
  const now = at(SAT, 23, 30);
  addPastEntry(d, { text: "paseando", day: SAT, start: "08:30", end: "23:00" }, now);
  assert.deepEqual(dayGaps(d, SAT, { now, settings: S, minGap: 60 }).gaps, []);
});
