/**
 * nowEditing.test.js — Todo lo de la pestaña Ahora se puede editar a mano
 */
import test from "node:test";
import assert from "node:assert/strict";

const mem = new Map();
globalThis.Storage = class Storage {
  getItem(k) { return mem.has(k) ? mem.get(k) : null; }
  setItem(k, v) { mem.set(k, String(v)); }
  removeItem(k) { mem.delete(k); }
  clear() { mem.clear(); }
  key(i) { return [...mem.keys()][i] ?? null; }
  get length() { return mem.size; }
};
globalThis.localStorage = new globalThis.Storage();
globalThis.window = globalThis.window || globalThis;

const { openThread, resolveThread, updateThread, reopenThread, getOpenThreads } = await import("../src/chat/openThreads.js");
const { addCorrection, updateCorrection, loadCorrections } = await import("../src/chat/corrections.js");
const { upsertLifeFact, endLifeFact, updateLifeFact, getLifeFacts } = await import("../src/chat/lifeFacts.js");
const { upsertPerson, loadPeople } = await import("../src/chat/peopleDirectory.js");
const log = await import("../src/chat/entityLog.js");

test("temas en curso: editar texto, área, fecha tope y nota", () => {
  localStorage.clear();
  const t = openThread({ topic: "Entrevsta el juves", category: "otro" });
  const u = updateThread(t.id, { topic: "Entrevista el jueves", category: "trabajo", dueDate: "2026-12-10", note: "en Rímac" });
  assert.equal(u.topic, "Entrevista el jueves");
  assert.equal(u.category, "trabajo");
  assert.equal(u.dueDate, "2026-12-10");
  assert.equal(u.note, "en Rímac");
  assert.equal(updateThread(t.id, { dueDate: null }).dueDate, null);
  assert.equal(updateThread(t.id, { topic: "   " }).topic, "Entrevista el jueves", "un texto vacío no borra el tema");
});

test("temas resueltos: editar cómo se resolvió y volver a abrir", () => {
  localStorage.clear();
  const t = openThread({ topic: "Esperando respuesta del banco" });
  resolveThread(t.id, { resolution: "dijeron que sí" });
  const u = updateThread(t.id, { resolution: "aprobaron el préstamo", resolvedAt: "2026-12-01" });
  assert.equal(u.resolution, "aprobaron el préstamo");
  assert.equal(u.resolvedAt, "2026-12-01");
  const r = reopenThread(t.id);
  assert.equal(r.status, "open");
  assert.equal(r.resolution, undefined);
  assert.equal(getOpenThreads({ status: "open" }).length, 1);
});

test("correcciones: se pueden editar", () => {
  localStorage.clear();
  const c = addCorrection({ wrong: "Fernanda es mi pareja", right: "Fergis es mi pareja" });
  const u = updateCorrection(c.id, { right: "Fergis Marrero es mi pareja" });
  assert.equal(u.right, "Fergis Marrero es mi pareja");
  assert.equal(u.wrong, "Fernanda es mi pareja");
  assert.equal(updateCorrection(c.id, { wrong: "", right: "" }), null, "no queda vacía");
  assert.equal(loadCorrections()[0].right, "Fergis Marrero es mi pareja");
});

test("etapas terminadas: editar hasta cuándo y cómo terminó (y vaciar la nota)", () => {
  localStorage.clear();
  const f = upsertLifeFact({ text: "Trabajo en Empresa A", category: "trabajo", since: "2025-01-01", source: "user_said" });
  endLifeFact(f.id, { until: "2026-06-30", endNote: "me despidieron" });
  let u = updateLifeFact(f.id, { text: "Trabajo en Empresa A (ventas)", until: "2026-07-15", endNote: "renuncié" });
  assert.equal(u.text, "Trabajo en Empresa A (ventas)");
  assert.equal(u.until, "2026-07-15");
  assert.equal(u.endNote, "renuncié");
  u = updateLifeFact(f.id, { text: u.text, endNote: "" });
  assert.equal(u.endNote, undefined);
  assert.equal(getLifeFacts({ status: "all" })[0].status, "ended");
});

test("personas: quién es puede ser largo, hay nota, y el usuario puede vaciar campos", () => {
  localStorage.clear();
  const long = "La señora Alberta es la mamá de Jhon y dueña del departamento que Carlos alquiló al llegar a Perú (el contrato sigue a nombre de ella hasta marzo)";
  const p = upsertPerson({ name: "Alberta", relation: long, source: "neurona" });
  assert.equal(p.relation, long, "no se corta a los 120");
  upsertPerson({ id: p.id, name: "Alberta", relation: long, note: "No le debo nada", source: "user" });
  assert.equal(loadPeople()[0].note, "No le debo nada");
  upsertPerson({ id: p.id, name: "Alberta", relation: "", note: "", source: "user" });
  assert.equal(loadPeople()[0].relation, "");
  assert.equal(loadPeople()[0].note, undefined);
  // Carl no pisa lo que el usuario escribió
  upsertPerson({ name: "Alberta", relation: "otra cosa", source: "carl" });
  assert.equal(loadPeople()[0].relation, "otra cosa", "si el usuario lo dejó vacío, Carl puede completarlo");
  upsertPerson({ id: p.id, name: "Alberta", relation: "Dueña del depa", source: "user" });
  upsertPerson({ name: "Alberta", relation: "otra cosa más", source: "carl" });
  assert.equal(loadPeople()[0].relation, "Dueña del depa");
});

test("otras líneas de tiempo: cambiar nombre y tipo (y juntar si ya existe)", () => {
  localStorage.clear();
  log.addLogEntry({ entity: { type: "empresa", name: "Rimak" }, what: "Segunda entrevista", date: "2026-09-01" });
  log.addLogEntry({ entity: { type: "empresa", name: "Rímac" }, what: "Me ofrecieron el puesto", date: "2026-10-01" });
  assert.equal(log.listOtherEntities().length, 2);
  const key = log.renameEntity("empresa:rimak", { name: "Rímac", type: "empresa" });
  assert.equal(key, "empresa:rimac");
  const groups = log.listOtherEntities();
  assert.equal(groups.length, 1);
  assert.equal(groups[0].entries.length, 2);
  assert.equal(log.renameEntity("person:x", { name: "Algo" }), null, "las personas se renombran en el directorio");
});
