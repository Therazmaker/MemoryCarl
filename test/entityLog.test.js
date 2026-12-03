/**
 * entityLog.test.js — Línea de tiempo de cada persona o cosa (bitácora)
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

const { upsertPerson, loadPeople } = await import("../src/chat/peopleDirectory.js");
const log = await import("../src/chat/entityLog.js");
const { applyMemoryActions, GROUNDING_RULES } = await import("../src/chat/grounding.js");

const TODAY = "2026-12-03";

test("anotar a una persona del directorio y verla en el prompt cuando la nombran", () => {
  localStorage.clear();
  const fergis = upsertPerson({ name: "Fergis", relation: "compañero del trabajo", source: "user" });
  upsertPerson({ name: "Fernanda", relation: "prima", source: "user" });
  const e = log.addLogEntry({
    entity: { name: "Fergis" },
    date: "2026-10-14",
    what: "Le contó a Ana lo de mi renuncia",
    meaning: "Podría usarlo en mi contra más adelante",
    kind: "vigilar",
  }, { today: TODAY });
  assert.equal(e.entityKey, `person:${fergis.id}`);
  assert.equal(e.status, "open");
  assert.ok(log.isOpenEntry(e));

  const block = log.buildEntityLogBlock("Hoy Fergis me habló raro en la reunión", { today: TODAY });
  assert.match(block, /Fergis/);
  assert.match(block, /Le contó a Ana lo de mi renuncia/);
  assert.match(block, /interpretación, NO hecho/);
  assert.match(block, new RegExp(`ABIERTO · id ${e.id}`));
  assert.match(block, /hace 1 mes/);

  // Nombrar a otra persona (parecida) no trae la línea de Fergis
  assert.equal(log.buildEntityLogBlock("Fernanda me llamó", { today: TODAY }), "");
});

test("lo abierto siempre va en el prompt aunque haya muchas entradas nuevas", () => {
  localStorage.clear();
  upsertPerson({ name: "Lucas", source: "user" });
  log.addLogEntry({ entity: { name: "Lucas" }, date: "2025-01-10", what: "Prometió devolverme los 200 soles", kind: "promesa" }, { today: TODAY });
  for (let i = 1; i <= 10; i++) {
    log.addLogEntry({ entity: { name: "Lucas" }, date: `2026-11-${String(i).padStart(2, "0")}`, what: `Salimos a correr la vez ${i}`, kind: "hecho" }, { today: TODAY });
  }
  const block = log.buildEntityLogBlock("¿Qué tal Lucas?", { today: TODAY });
  assert.match(block, /200 soles/);
  assert.match(block, /11 entradas/);
});

test("no se duplica lo mismo el mismo día y no acepta fechas futuras", () => {
  localStorage.clear();
  upsertPerson({ name: "Rosa", source: "user" });
  const a = log.addLogEntry({ entity: { name: "Rosa" }, date: "2026-12-01", what: "Me ayudó con la mudanza", kind: "favor" }, { today: TODAY });
  const b = log.addLogEntry({ entity: { name: "rosa" }, date: "2026-12-01", what: "me ayudó con la mudanza", kind: "favor" }, { today: TODAY });
  assert.equal(a.id, b.id);
  const c = log.addLogEntry({ entity: { name: "Rosa" }, date: "2027-05-01", what: "Algo raro", kind: "hecho" }, { today: TODAY });
  assert.equal(c.date, TODAY);
  assert.equal(log.personEntries(loadPeople()[0].id).length, 2);
});

test("cerrar lo vigilado: pasó / no pasó, y reabrir", () => {
  localStorage.clear();
  upsertPerson({ name: "Fergis", source: "user" });
  const e = log.addLogEntry({ entity: { name: "Fergis" }, what: "Sabe lo de la renuncia", kind: "vigilar" }, { today: TODAY });
  assert.equal(e.dateApprox, true);
  const closed = log.closeLogEntry(e.id, { outcome: "no_paso", note: "Nunca lo mencionó" }, { today: TODAY });
  assert.equal(closed.outcome, "no_paso");
  assert.equal(log.isOpenEntry(closed), false);
  assert.match(log.buildEntityLogBlock("Fergis", { today: TODAY }), /cerrado 2026-12-03: no pasó — Nunca lo mencionó/);
  assert.equal(log.closeLogEntry(e.id, { outcome: "paso" }).outcome, "paso");
  const re = log.reopenLogEntry(e.id);
  assert.equal(re.status, "open");
  assert.equal(re.outcome, undefined);
});

test("cosas que no son personas: proyectos, empresas…", () => {
  localStorage.clear();
  log.addLogEntry({ entity: { type: "empresa", name: "Rímac" }, date: "2026-09-01", what: "Me llamaron para la segunda entrevista", kind: "hecho" }, { today: TODAY });
  log.addLogEntry({ entity: { type: "empresa", name: "rimac" }, date: "2026-09-20", what: "Quedaron en responder en octubre", kind: "promesa" }, { today: TODAY });
  const groups = log.listOtherEntities();
  assert.equal(groups.length, 1);
  assert.equal(groups[0].entityName, "Rímac");
  assert.equal(groups[0].entries.length, 2);
  assert.match(log.buildEntityLogBlock("Me escribieron de Rimac", { today: TODAY }), /segunda entrevista/);
  assert.equal(loadPeople().length, 0, "una empresa no entra al directorio de personas");
});

test("Carl anota con logEvent y lo cierra con closeLogEntry (y se puede deshacer)", () => {
  localStorage.clear();
  upsertPerson({ name: "Fergis", source: "user" });
  assert.match(GROUNDING_RULES, /logEvent/);
  const saved = applyMemoryActions([
    { type: "logEvent", entity: { type: "person", name: "Fergis" }, event: { date: "2026-12-02", what: "Se llevó el crédito de mi informe", meaning: "Lo hace para quedar bien con el jefe", kind: "conflicto" } },
  ]);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].kind, "log");
  assert.match(saved[0].text, /^Fergis: Se llevó el crédito/);
  const entry = log.loadLog()[0];
  assert.equal(entry.source, "carl");
  assert.equal(entry.kind, "conflicto");

  log.undoEntityLogSaves(saved);
  assert.equal(log.personEntries(loadPeople()[0].id).length, 0);

  const w = log.addLogEntry({ entity: { name: "Fergis" }, what: "Podría contar lo de la renuncia", kind: "vigilar" });
  const closed = applyMemoryActions([{ type: "closeLogEntry", id: w.id, outcome: "paso", note: "Se lo dijo al jefe" }]);
  assert.equal(closed[0].kind, "logClosed");
  assert.equal(log.loadLog().find((e) => e.id === w.id).outcome, "paso");
  log.undoEntityLogSaves(closed);
  assert.equal(log.loadLog().find((e) => e.id === w.id).status, "open");
});

test("logEvent con una persona nueva la agrega al directorio", () => {
  localStorage.clear();
  applyMemoryActions([{ type: "logEvent", entity: { name: "Maribel" }, event: { what: "Me prestó su laptop", kind: "favor" } }]);
  const p = loadPeople().find((x) => x.name === "Maribel");
  assert.ok(p);
  assert.equal(p.source, "carl");
  assert.equal(log.personEntries(p.id).length, 1);
});

test("sugerencias desde memorias viejas y fusión con la nube", () => {
  localStorage.clear();
  const p = upsertPerson({ name: "Fergis", aliases: ["Fer"], source: "user" });
  const memories = [
    { id: "m1", date: "2026-03-01", title: "Almuerzo con Fergis", text: "" },
    { id: "m2", date: "2026-04-01", title: "Fer me ayudó con el Excel", text: "" },
    { id: "m3", date: "2026-05-01", title: "Fernanda vino de visita", text: "" },
  ];
  const key = log.entityKeyOf("person", p.id);
  assert.deepEqual(log.suggestFromMemories(key, memories).map((m) => m.id), ["m2", "m1"]);
  log.addLogEntry({ entity: { personId: p.id }, what: "Almuerzo con Fergis", date: "2026-03-01", sourceMemoryId: "m1" });
  assert.deepEqual(log.suggestFromMemories(key, memories).map((m) => m.id), ["m2"]);

  const local = log.loadLog();
  const r = log.mergeLog(local, [{ ...local[0], what: "Almuerzo largo", updatedAt: "2999-01-01" }, { id: "x", entityKey: "empresa:rimac", entityName: "Rímac", entityType: "empresa", date: "2026-01-01", what: "ok", kind: "hecho" }]);
  assert.equal(r.changed, true);
  assert.equal(r.list.length, 2);
  assert.equal(r.list.find((e) => e.id === local[0].id).what, "Almuerzo largo");
});

test("normaliza tipos de entrada y de entidad", () => {
  assert.equal(log.normalizeKind("cuidado"), "vigilar");
  assert.equal(log.normalizeKind("a vigilar"), "vigilar");
  assert.equal(log.normalizeKind("prometió"), "promesa");
  assert.equal(log.normalizeKind("pelea"), "conflicto");
  assert.equal(log.normalizeKind("???"), "hecho");
  assert.equal(log.normalizeEntityType("project"), "proyecto");
  assert.equal(log.normalizeEntityType("trabajo"), "empresa");
});

test("editar una entrada: corregir el nombre, la interpretación y el tipo", () => {
  localStorage.clear();
  upsertPerson({ name: "Fergis Marrero", source: "user" });
  const e = log.addLogEntry({ entity: { name: "Fergis Marrero" }, date: "2026-12-03", what: "Fermis envió un audio", meaning: "Fernanda está construyendo un argumento", kind: "conflicto", source: "carl" }, { today: TODAY });
  const u = log.updateLogEntry(e.id, { what: "Fergis envió un audio", meaning: "", kind: "vigilar", date: "2026-12-02" });
  assert.equal(u.what, "Fergis envió un audio");
  assert.equal(u.meaning, undefined);
  assert.equal(u.kind, "vigilar");
  assert.equal(u.status, "open");
  assert.equal(u.date, "2026-12-02");
  assert.equal(u.source, "user");
});
