/**
 * agendaTracker.test.js — Mi Día: 📌 seguimiento de cosas de varios días y su hora habitual
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  makeTracker, isTrackerOn, logTracker, unlogTracker, usualTime, isSteady, trackerSlots, trackerBusy, trackerProgress,
  trackerHistory, trackerEndDay, logsOn, trackerPromptLines,
} from "../src/agenda/trackerEngine.js";
import { dateAt, hm, DEFAULT_SETTINGS, planTasks, makeTask, daySegments, energyCurve, minOfDay, dayKey, buildAgendaPrompt } from "../src/agenda/agendaEngine.js";

const at = (key, h, m = 0) => dateAt(key, h * 60 + m).getTime();
// Sábado 5 dic 2026: todo el día en casa (más fácil de razonar)
const SAT = "2026-12-05";

test("un seguimiento de 7 días: fechas, progreso y fin", () => {
  const t = makeTracker({ text: "  Tomar   el antibiótico ", emoji: "💊", days: 7, startDay: "2026-12-01" }, at("2026-12-01", 8));
  assert.equal(t.text, "Tomar el antibiótico");
  assert.equal(trackerEndDay(t), "2026-12-07");
  assert.equal(isTrackerOn(t, "2026-11-30"), false);
  assert.equal(isTrackerOn(t, "2026-12-07"), true);
  assert.equal(isTrackerOn(t, "2026-12-08"), false);
  assert.equal(trackerProgress(t, "2026-12-03"), "Día 3 de 7");
  // Sin fin
  const s = makeTracker({ text: "Regar la planta", startDay: "2026-12-01" });
  assert.equal(trackerEndDay(s), null);
  assert.equal(isTrackerOn(s, "2027-03-01"), true);
  assert.equal(trackerProgress(s, "2026-12-10"), "Día 10");
});

test("marcar: guarda la hora, no cuenta doble un toque repetido y se puede quitar", () => {
  const t = makeTracker({ text: "Antibiótico", startDay: "2026-12-01" });
  const l = logTracker(t, at("2026-12-01", 8, 5));
  assert.ok(l);
  assert.equal(logTracker(t, at("2026-12-01", 8, 6)), null);
  assert.equal(logsOn(t, "2026-12-01").length, 1);
  assert.equal(unlogTracker(t, l.id), true);
  assert.equal(logsOn(t, "2026-12-01").length, 0);
});

test("aprende la hora habitual (mediana) y prefiere el mismo día de la semana", () => {
  const t = makeTracker({ text: "Antibiótico", startDay: "2026-11-20" });
  // Entre semana a las ~8:00
  for (const [k, m] of [["2026-11-23", 0], ["2026-11-24", 10], ["2026-11-25", 5], ["2026-11-26", 0], ["2026-11-27", 15]]) logTracker(t, at(k, 8, m));
  // Los sábados a las ~10:30
  logTracker(t, at("2026-11-21", 10, 30));
  logTracker(t, at("2026-11-28", 10, 40));
  const now = at("2026-12-02", 6);
  const wd = usualTime(t, "2026-12-02", now);
  // Solo hay un miércoles → usa todos los días: mediana de 8:00 8:00 8:05 8:10 8:15 10:30 10:40
  assert.equal(hm(wd.min), "08:10");
  assert.equal(wd.sameDow, false);
  const sat = usualTime(t, SAT, now);
  assert.equal(hm(sat.min), "10:35");
  assert.equal(sat.sameDow, true);
  assert.ok(isSteady(sat));
});

test("sin historial no hay hora; con una sola marca todavía no es 'habitual'", () => {
  const t = makeTracker({ text: "Revisar el trámite", startDay: "2026-12-01" });
  assert.equal(usualTime(t, SAT, at(SAT, 7)), null);
  logTracker(t, at("2026-12-04", 19));
  const u = usualTime(t, SAT, at(SAT, 7));
  assert.equal(u.n, 1);
  assert.equal(isSteady(u), false);
});

function ctxFor(key, now, trackers, tasks = []) {
  const settings = DEFAULT_SETTINGS;
  const segments = daySegments(key, { settings, now });
  const curve = energyCurve(key, { settings, segments, tasks });
  return { now, settings, segments, curve, blocks: [], factor: 1 };
}

test("el día pone el seguimiento a su hora de siempre y el planificador no mete tareas encima", () => {
  const t = makeTracker({ text: "Regar la planta", emoji: "🪴", minutes: 30, startDay: "2026-11-20" });
  for (const k of ["2026-11-28", "2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"]) logTracker(t, at(k, 9));
  const now = at(SAT, 8, 30);
  const slots = trackerSlots([t], SAT, ctxFor(SAT, now, [t]));
  assert.equal(slots.length, 1);
  assert.equal(slots[0].kind, "usual");
  assert.equal(hm(slots[0].start), "09:00");
  const busy = trackerBusy(slots);
  // Una tarea de 30 min, liviana: sin el seguimiento iría lo antes posible (cerca de las 9:00)
  const task = makeTask({ text: "Responder correo", minutes: 30, energy: 2, needs: "any" }, now);
  const settings = DEFAULT_SETTINGS;
  const segmentsFor = (k) => daySegments(k, { settings, now });
  const curveFor = (k, tasks, segs) => energyCurve(k, { settings, segments: segs || segmentsFor(k), tasks: tasks || [] });
  const r = planTasks([task], { now, settings, segmentsFor, curveFor, busyFor: (k) => (k === SAT ? busy : []) });
  const p = r.tasks[0];
  assert.equal(dayKey(p.plannedAt), SAT);
  const s = minOfDay(p.plannedAt);
  assert.ok(s + 30 <= 9 * 60 || s >= 9 * 60 + 30, `la tarea quedó a las ${hm(s)}, encima del seguimiento`);
});

test("hecho hoy → aparece a la hora en que lo marcaste y ya no ocupa el plan", () => {
  const t = makeTracker({ text: "Antibiótico", minutes: 5, startDay: "2026-12-01" });
  logTracker(t, at("2026-12-03", 8)); logTracker(t, at("2026-12-04", 8));
  logTracker(t, at(SAT, 8, 40));
  const slots = trackerSlots([t], SAT, ctxFor(SAT, at(SAT, 12), [t]));
  assert.equal(slots[0].kind, "done");
  assert.equal(hm(slots[0].start), "08:40");
  assert.equal(trackerBusy(slots).length, 0);
});

test("si hoy ya se pasó su hora (o no tiene), le busca un hueco desde ahora", () => {
  const t = makeTracker({ text: "Antibiótico", minutes: 5, startDay: "2026-12-01" });
  logTracker(t, at("2026-12-03", 8)); logTracker(t, at("2026-12-04", 8));
  const now = at(SAT, 15);
  const slots = trackerSlots([t], SAT, ctxFor(SAT, now, [t]));
  assert.equal(slots[0].kind, "proposed");
  assert.ok(slots[0].start >= 15 * 60);
  // Mañana sí va a su hora de siempre
  const tomorrow = trackerSlots([t], "2026-12-06", ctxFor("2026-12-06", now, [t]));
  assert.equal(tomorrow[0].kind, "usual");
  assert.equal(hm(tomorrow[0].start), "08:00");
  // Uno nuevo sin historial también recibe propuesta
  const n = makeTracker({ text: "Llamar al seguro", startDay: SAT });
  assert.equal(trackerSlots([n], SAT, ctxFor(SAT, now, [n]))[0].kind, "proposed");
});

test("puntitos de los últimos días y líneas para la IA", () => {
  const t = makeTracker({ text: "Antibiótico", emoji: "💊", days: 7, startDay: "2026-12-02" });
  logTracker(t, at("2026-12-03", 8)); logTracker(t, at("2026-12-04", 8, 10));
  const h = trackerHistory(t, SAT, 7);
  assert.deepEqual(h.map((x) => x.on), [false, false, false, true, true, true, true]);
  assert.deepEqual(h.map((x) => x.done), [false, false, false, false, true, true, false]);
  const lines = trackerPromptLines([t], at(SAT, 7));
  assert.equal(lines.length, 1);
  assert.match(lines[0], /💊 Antibiótico · día 4 de 7 · sueles ~08:05 · hoy: pendiente/);
  const p = buildAgendaPrompt({ text: "hola", now: at(SAT, 7), trackerLines: lines });
  assert.match(p.user, /Cosas que sigue varios días/);
  assert.doesNotMatch(buildAgendaPrompt({ text: "hola", now: at(SAT, 7) }).user, /Cosas que sigue varios días/);
});
