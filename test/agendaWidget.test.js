/**
 * agendaWidget.test.js — Mi Día ↔ app de widgets: tareas con hora en el resumen, lugar y hecho desde el widget
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { buildWidgetSummary, applyInboxItems } from "../src/widgets/widgetBridge.js";

const require = createRequire(import.meta.url);
const { validateInboxItem } = require("../api/src/widget/widgetInbox.js");

test("el resumen junta las tareas de Mi Día con las del Magic ToDo, por hora", () => {
  const s = buildWidgetSummary({
    state: { reminders: [{ id: "m1", text: "Magic", remindAt: "2026-12-02T20:00:00.000Z" }] },
    agendaTasks: [{ id: "ag_1", text: "💡 Pagar la luz", remindAt: "2026-12-02T18:20:00.000Z", needs: "phone", minutes: 5 }],
    agenda: { walkMin: 12, commuteMin: 40, place: "bus" },
    now: new Date("2026-12-02T12:00:00Z"),
  });
  assert.deepEqual(s.tasks.map((t) => t.id), ["ag_1", "m1"]);
  assert.equal(s.tasks[0].needs, "phone");
  assert.equal(s.agenda.walkMin, 12);
});

test("el buzón manda lugares y tareas ag_ a Mi Día", () => {
  const got = [];
  const r = applyInboxItems([
    { id: "w_place0001", kind: "place", client_ts: "2026-12-02T23:10:00Z", data: { place: "walk" } },
    { id: "w_done00001", kind: "task_done", client_ts: "2026-12-02T23:12:00Z", data: { taskId: "ag_luz" } },
    { id: "w_done00002", kind: "task_done", client_ts: "2026-12-02T23:12:00Z", data: { taskId: "ag_borrada" } },
  ], {
    place: (p, ts) => { got.push(["place", p, ts]); return true; },
    agendaTask: (kind, d) => { got.push([kind, d.taskId]); return d.taskId === "ag_luz" ? { text: "Pagar la luz" } : null; },
    task: () => { throw new Error("no debe ir al Magic ToDo"); },
    save: () => {},
  }, { appliedIds: [] });
  assert.equal(r.applied.length, 3, "una tarea borrada no bloquea el buzón");
  assert.equal(got[0][1], "walk");
  assert.equal(got[0][2], Date.parse("2026-12-02T23:10:00Z"));
  assert.deepEqual(got[1], ["task_done", "ag_luz"]);
  assert.ok(r.summary.includes("✅ Pagar la luz"));
});

test("el servidor acepta lugares válidos y rechaza los raros", () => {
  assert.equal(validateInboxItem({ id: "w_abc12345", kind: "place", data: { place: "bus" } }).item.data.place, "bus");
  assert.equal(validateInboxItem({ id: "w_abc12345", kind: "place", data: { place: "luna" } }).ok, false);
});

test("energía desde el widget: el servidor la valida y el buzón la manda a Mi Día", () => {
  assert.equal(validateInboxItem({ id: "w_abc12345", kind: "energy", data: { level: 4 } }).item.data.level, 4);
  assert.equal(validateInboxItem({ id: "w_abc12345", kind: "energy", data: { level: 9 } }).ok, false);
  const got = [];
  const r = applyInboxItems([{ id: "w_ener0001", kind: "energy", client_ts: "2026-12-02T23:10:00Z", data: { level: 2 } }],
    { energy: (lvl, ts) => { got.push([lvl, ts]); return true; }, save: () => {} }, { appliedIds: [] });
  assert.equal(r.applied.length, 1);
  assert.deepEqual(got[0], [2, Date.parse("2026-12-02T23:10:00Z")]);
});
