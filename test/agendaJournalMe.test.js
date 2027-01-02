/**
 * agendaJournalMe.test.js — «Tú» y la agenda aprenden de la bitácora aunque no agendes nada
 */
import test from "node:test";
import assert from "node:assert/strict";
import { dateAt, DEFAULT_SETTINGS, makeTask, planTasks, daySegments, energyCurve, minOfDay, dayKey, addDays } from "../src/agenda/agendaEngine.js";
import { makeEntry } from "../src/agenda/journalEngine.js";
import { assignActivity, tagWorkEntry, learnHabits } from "../src/agenda/journalActivity.js";
import { journalBusy } from "../src/agenda/journalPlan.js";
import { journalGuess, meFacts, workDone, expectedDay, habitHint } from "../src/agenda/journalMe.js";

const S = { ...DEFAULT_SETTINGS, workDays: [1, 2, 3, 4, 5] };
const at = (key, h, m = 0) => dateAt(key, h * 60 + m).getTime();
const add = (d, key, h, m, text) => {
  const e = makeEntry({ text, ts: at(key, h, m) }, d, at(key, h, m));
  tagWorkEntry(e, S);
  assignActivity(d, e, e.ts);
  d.journal.push(e);
  return e;
};
/** Dos semanas (lun 14 – vie 25 dic 2026) cocinando a las 19:00; `skip` = días en que no cocinó. */
function weeks({ skip = [] } = {}) {
  const d = { journal: [], activities: [], tasks: [], places: [], checks: [], feedback: [], nudges: [], learned: [] };
  for (const k of ["14", "15", "16", "17", "18", "21", "22", "23", "24"].map((x) => `2026-12-${x}`)) {
    add(d, k, 9, 0, "trabajando");
    add(d, k, 11, 0, "reunión con el equipo");
    add(d, k, 12, 0, "almorzando");
    if (!skip.includes(k)) add(d, k, 19, 0, "cocinando");
    add(d, k, 20, 0, "viendo anime");
    add(d, k, 21, 30, "lavando platos");
  }
  return d;
}
const now = at("2026-12-25", 8);

test("Cuánto te acierto sale de la bitácora, sin ninguna tarea", () => {
  const g = journalGuess(weeks(), { now, settings: S });
  assert.ok(g.n >= 5);
  assert.equal(g.good, g.n);
  const miss = journalGuess(weeks({ skip: ["2026-12-23", "2026-12-24"] }), { now, settings: S });
  assert.equal(miss.n - miss.good, 2, "los dos días que no cocinó son fallos");
  assert.deepEqual(journalGuess({ journal: [] }, { now, settings: S }), { n: 0, good: 0, days: 0 });
});

test("Dejar de anotar a mediodía no cuenta como fallo", () => {
  const d = weeks();
  d.journal = d.journal.filter((e) => !(dayKey(e.ts) === "2026-12-24" && minOfDay(e.ts) > 13 * 60));
  const g = journalGuess(d, { now, settings: S });
  assert.equal(g.good, g.n);
});

test("De lo aproximado (≈) no se aprende ni se juzga la hora", () => {
  const d = weeks();
  for (const e of d.journal) if (dayKey(e.ts) === "2026-12-24" && e.text === "cocinando") { e.est = {}; e.ts = at("2026-12-24", 15); }
  const g = journalGuess(d, { now, settings: S });
  assert.equal(g.good, g.n);
});

test("«Tú» cuenta tu ritmo, tu trabajo y en qué se te va el tiempo", () => {
  const d = weeks();
  for (const k of ["15", "16", "17", "18"]) {
    const e = add(d, `2026-12-${k}`, 0, 30, "me voy a dormir");
    e.endTs = at(`2026-12-${k}`, 7, 30);
  }
  d.journal.sort((a, b) => a.ts - b.ts);
  const f = meFacts(d, { now, settings: S });
  const text = (a) => f.filter((x) => x.area === a).map((x) => x.text).join("\n");
  assert.match(text("ritmo"), /Te duermes ~00:30 y despiertas ~07:30/);
  assert.match(text("ritmo"), /entre semana ~19:00 \(9 de 9 días\)/);
  assert.match(text("trabajo"), /Empiezas ~09:00/);
  assert.doesNotMatch(text("trabajo"), /sales/, "la salida del horario no es algo que dijiste");
  assert.match(text("yo"), /más tiempo te lleva fuera del trabajo/);
  assert.deepEqual(meFacts({ journal: [] }, { now, settings: S }), []);
});

test("Lo que hiciste en el trabajo sale de lo anotado en la jornada", () => {
  const w = workDone(weeks(), now);
  assert.ok(w.some((x) => x.text === "reunión con el equipo"));
  assert.ok(!w.some((x) => x.text === "cocinando" || x.text === "trabajando"));
  assert.ok(w[0].ts > w[w.length - 1].ts);
});

test("El día probable aparece sin agendar, y se va si ya está hecho, agendado o descartado", () => {
  const d = weeks();
  const mon = "2026-12-28";
  const cook = (x) => x.find((h) => h.start === 19 * 60);
  const h = cook(expectedDay(d, mon, { now, settings: S }));
  assert.ok(h);
  assert.equal(cook(expectedDay(d, "2026-12-26", { now, settings: S })), undefined, "sábado: no es costumbre");
  assert.deepEqual(expectedDay(d, "2026-12-24", { now, settings: S }), [], "ayer no se predice");
  assert.equal(cook(expectedDay(d, "2026-12-25", { now: at("2026-12-25", 22), settings: S })), undefined, "hoy ya pasó");
  d.nudges.push({ id: "n", key: `habit:${h.act}:${mon}` });
  assert.equal(cook(expectedDay(d, mon, { now, settings: S })), undefined);
  d.nudges = [];
  d.tasks.push(makeTask({ text: h.label, at: `${mon}T18:00`, source: `habit:${h.act}` }, now));
  assert.equal(cook(expectedDay(d, mon, { now, settings: S })), undefined);
});

test("Si agendas algo que ya sueles hacer, cae a tu hora y no salta al replanificar", () => {
  const d = weeks();
  const habits = learnHabits(d, { now, settings: S });
  const act = habits.find((h) => h.week?.at === 19 * 60).act;
  const plan = (tasks, prefer) => {
    const seg = {};
    const segmentsFor = (k) => (seg[k] ||= daySegments(k, { settings: S, rhythm: { weekday: {} }, placeLog: [], now }));
    return planTasks(tasks, {
      now, settings: S, segmentsFor, curveFor: (k, t) => energyCurve(k, { settings: S, segments: segmentsFor(k), tasks: t || [] }),
      preferFor: (t, k) => (prefer ? habitHint(t, k, { habits, settings: S })?.at ?? null : null),
      busyFor: (k, t) => journalBusy(d, k, { now, settings: S }).filter((b) => !(prefer && t && b.act === habitHint(t, k, { habits, settings: S })?.act)),
    }).tasks;
  };
  const t = makeTask({ text: "Cocinar", minutes: 30, energy: 2, needs: "home" }, now);
  const [r] = plan([t], true);
  assert.equal(habitHint(t, "2026-12-25", { habits, settings: S }).act, act);
  assert.equal(dayKey(r.plannedAt), "2026-12-25");
  assert.ok(Math.abs(minOfDay(r.plannedAt) - 19 * 60) <= 15, r.plannedAt);
  assert.equal(plan([r], true)[0].plannedAt, r.plannedAt);
  assert.equal(habitHint(makeTask({ text: "Pagar la luz" }, now), "2026-12-25", { habits, settings: S }), null);
});
