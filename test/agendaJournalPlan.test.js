/**
 * agendaJournalPlan.test.js — Mi día aprende de la bitácora: lugares, tiempos reales, ocupado y «no pude»
 */
import test from "node:test";
import assert from "node:assert/strict";
import { dateAt, DEFAULT_SETTINGS, postponePenalty, learnRhythm, makeTask, planTasks, daySegments, energyCurve } from "../src/agenda/agendaEngine.js";
import { makeEntry, setReasons } from "../src/agenda/journalEngine.js";
import { assignActivity, tagWorkEntry } from "../src/agenda/journalActivity.js";
import { placeFromEntry, placesFromJournal, taskMinutesFromJournal, journalBusy, journalFeedback } from "../src/agenda/journalPlan.js";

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

test("Lo que escribes marca dónde estás", () => {
  const P = (text, kind = "now") => placeFromEntry({ text, kind, ts: 1 });
  assert.equal(P("en el Metropolitano"), "bus");
  assert.equal(P("voy en el bus"), "bus");
  assert.equal(P("trabajando"), "work");
  assert.equal(P("trabajando desde casa"), null);
  assert.equal(P("llegué a casa"), "home");
  assert.equal(P("me voy a dormir"), "home");
  assert.equal(P("caminando"), "walk");
  assert.equal(P("cocinando"), null);
  assert.equal(P("salí del trabajo", "done"), null);
  assert.equal(P("No pude ir al bus", "blocked"), null);
});

test("Los lugares de la bitácora pasan a tus lugares (sin repetir) y enseñan tus horarios", () => {
  const d = { journal: [], activities: [], places: [{ id: "p0", ts: at("2026-12-14", 7, 32), place: "bus", source: "app" }] };
  for (const k of ["2026-12-14", "2026-12-15", "2026-12-16"]) {
    add(d, k, 7, 30, "en el Metropolitano");
    add(d, k, 8, 20, "trabajando");
    add(d, k, 18, 10, "en el bus");
    add(d, k, 19, 0, "llegué a casa");
  }
  const now = at("2026-12-16", 20);
  const n = placesFromJournal(d, { now });
  assert.equal(n, 11, "el bus del 14 a las 7:30 ya estaba marcado");
  assert.equal(placesFromJournal(d, { now }), 0, "la segunda vez no repite");
  const r = learnRhythm(d.places, S, now);
  assert.equal(r.weekday.busOut, 450);
});

test("La tarea que cumpliste escribiendo la actividad aprende cuánto te tomó", () => {
  const d = { journal: [], activities: [], tasks: [] };
  const t = makeTask({ text: "Lavar la ropa", minutes: 20 }, at("2026-12-16", 8));
  t.status = "done"; t.doneAt = at("2026-12-16", 10);
  d.tasks.push(t);
  const e = add(d, "2026-12-16", 10, 0, "lavando la ropa");
  e.taskId = t.id;
  add(d, "2026-12-16", 10, 50, "cocinando");
  assert.equal(taskMinutesFromJournal(d, at("2026-12-16", 11)), 1);
  assert.deepEqual([t.actualMinutes, t.actualSrc], [50, "journal"]);
  assert.equal(taskMinutesFromJournal(d, at("2026-12-16", 11)), 0);
});

test("No te pone tareas encima de lo que estás haciendo ni de tus costumbres", () => {
  const d = { journal: [], activities: [], tasks: [] };
  for (const k of ["2026-12-14", "2026-12-15", "2026-12-16"]) { add(d, k, 19, 0, "cocinando"); add(d, k, 19, 45, "viendo tiktok"); }
  // Jueves: cocinar a las 19:00 es costumbre de semana
  const now = at("2026-12-17", 12);
  const b = journalBusy(d, "2026-12-17", { now, settings: S });
  assert.ok(b.some((x) => x.kind === "habit" && x.start === 19 * 60 && x.end === 19 * 60 + 45));
  // Ahora estás lavando: ocupado desde ahora
  add(d, "2026-12-17", 11, 50, "lavando los platos");
  const b2 = journalBusy(d, "2026-12-17", { now, settings: S });
  assert.ok(b2.some((x) => x.kind === "journal-now" && x.start === 12 * 60 && x.end >= 12 * 60 + 10));
  // El planificador lo respeta
  const task = makeTask({ text: "Llamar al banco", minutes: 15, needs: "call" }, now);
  const segmentsFor = (k) => daySegments(k, { settings: S, now });
  const curveFor = (k, tasks, segs) => energyCurve(k, { settings: S, segments: segs || segmentsFor(k), tasks: tasks || [] });
  const r = planTasks([task], { now, settings: S, segmentsFor, curveFor, busyFor: (k) => journalBusy(d, k, { now, settings: S }) });
  const m = new Date(r.tasks[0].plannedAt).getHours() * 60 + new Date(r.tasks[0].plannedAt).getMinutes();
  assert.equal(r.tasks[0].plannedAt.slice(0, 10), "2026-12-17");
  assert.ok(m >= 12 * 60 + 10, `no ahora mismo (${m})`);
  assert.ok(!(m < 19 * 60 + 45 && m + 15 > 19 * 60), "no encima de cocinar");
});

test("«No pude» por energía o tiempo hace que esa hora cueste; por olvido no", () => {
  const d = { journal: [], activities: [] };
  for (const k of ["2026-12-14", "2026-12-15"]) {
    const e = add(d, k, 15, 10, "No pude hacer el informe");
    setReasons(e, ["energia"], "", e.ts);
  }
  const o = add(d, "2026-12-16", 10, 0, "No pude llamar");
  setReasons(o, ["olvido"], "", o.ts);
  const fb = journalFeedback(d.journal, at("2026-12-16", 20));
  assert.equal(fb.length, 2);
  const pen = postponePenalty(fb, at("2026-12-16", 20));
  assert.ok(pen[15] > 0);
  assert.equal(pen[10], undefined);
});

test("Si borras la entrada, su lugar también se va", async () => {
  const { placeAtTs } = await import("../src/agenda/agendaEngine.js");
  const d = { journal: [], activities: [], places: [] };
  const e = add(d, "2026-12-16", 7, 30, "en el Metropolitano");
  const now = at("2026-12-16", 9);
  assert.equal(placesFromJournal(d, { now }), 1);
  assert.equal(placeAtTs(d.places, at("2026-12-16", 8)), "bus");
  e.deleted = true;
  assert.equal(placesFromJournal(d, { now }), 1);
  assert.ok(d.places[0].deleted);
  assert.equal(placeAtTs(d.places, at("2026-12-16", 8)), null);
  assert.equal(placesFromJournal(d, { now }), 0);
});
