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

test("continuidad: si sigue hablando con pronombres, la línea de quien venía nombrando sigue en el prompt", () => {
  localStorage.clear();
  upsertPerson({ name: "Lucas", relation: "amigo", source: "user" });
  log.addLogEntry({ entity: { name: "Lucas" }, date: "2026-11-02", what: "Me pidió prestado S/ 200", kind: "favor" }, { today: TODAY });
  const history = [
    { role: "user", content: "Hoy hablé con Lucas" },
    { role: "assistant", content: "¿Y cómo estaba?\n---NEURON_ACTIONS---\n{}" },
    { role: "user", content: "sí, y ahora me pidió plata otra vez" },
  ];
  // Sin historial, nada (como antes)
  assert.equal(log.buildEntityLogBlock("sí, y ahora me pidió plata otra vez", { today: TODAY }), "");
  const block = log.buildEntityLogBlock("sí, y ahora me pidió plata otra vez", { today: TODAY, history });
  assert.match(block, /### 👤 Lucas/);
  assert.match(block, /S\/ 200/);
  // Lo nombrado en el mensaje va primero que lo del historial
  upsertPerson({ name: "Fergis", relation: "compañero", source: "user" });
  log.addLogEntry({ entity: { name: "Fergis" }, date: "2026-11-10", what: "Se quedó con mi idea", kind: "conflicto" }, { today: TODAY });
  const keys = log.findLoggedMentions("Fergis también", { history });
  assert.equal(keys.length, 2);
  assert.match(keys[0], /^person:/);
  assert.equal(loadPeople().find((p) => `person:${p.id}` === keys[0]).name, "Fergis");
});

test("rol único: 'mi jefe' resuelve si hay un solo jefe; 'mi hermano' con dos hermanos no adivina", () => {
  localStorage.clear();
  const jefe = upsertPerson({ name: "Ricardo", relation: "jefe", source: "user" });
  upsertPerson({ name: "Mateo", relation: "hermano", source: "user" });
  upsertPerson({ name: "Tomás", relation: "hermano menor", source: "user" });
  upsertPerson({ name: "Inés", relation: "mamá de Lucas", source: "user" });
  log.addLogEntry({ entity: { name: "Ricardo" }, date: "2026-11-20", what: "Prometió revisar mi aumento", kind: "promesa" }, { today: TODAY });
  log.addLogEntry({ entity: { name: "Mateo" }, date: "2026-11-21", what: "Me ayudó con la mudanza", kind: "favor" }, { today: TODAY });
  log.addLogEntry({ entity: { name: "Inés" }, date: "2026-11-22", what: "Me invitó a almorzar", kind: "hecho" }, { today: TODAY });
  assert.deepEqual(log.findLoggedMentions("Mi jefe otra vez con lo mismo"), [`person:${jefe.id}`]);
  assert.match(log.buildEntityLogBlock("mi jefe no me dijo nada", { today: TODAY }), /Prometió revisar mi aumento/);
  assert.deepEqual(log.findLoggedMentions("mi hermano me llamó"), []);
  assert.deepEqual(log.findLoggedMentions("mi mamá me llamó"), [], "la mamá de otro no es 'mi mamá'");
});

test("el recepcionista también suma entidades (por clave, por nombre y por referencias)", () => {
  localStorage.clear();
  const papa = upsertPerson({ name: "Papá", aliases: ["mi viejo"], relation: "padre", source: "user" });
  log.addLogEntry({ entity: { name: "Papá" }, date: "2026-10-01", what: "Dijo que me ayudaría con la mudanza", kind: "promesa" }, { today: TODAY });
  log.addLogEntry({ entity: { type: "empresa", name: "Rimac" }, date: "2026-11-01", what: "Primera entrevista", kind: "hecho" }, { today: TODAY });
  assert.equal(log.buildEntityLogBlock("¿y eso cómo lo ves?", { today: TODAY }), "");
  const b1 = log.buildEntityLogBlock("¿y eso cómo lo ves?", { today: TODAY, reception: { entityKeys: ["empresa:rimac"], names: ["Papá"] } });
  assert.match(b1, /🏢 Rimac/);
  assert.match(b1, /👤 Papá/);
  const b2 = log.buildEntityLogBlock("¿y eso?", { today: TODAY, reception: { names: [], references: "'eso' = la mudanza con Papá" } });
  assert.match(b2, /👤 Papá/);
  assert.ok(papa);
});

test("renombrar a una persona actualiza su bitácora y el encabezado del prompt", () => {
  localStorage.clear();
  const p = upsertPerson({ name: "Fergis", relation: "compañero", source: "user" });
  log.addLogEntry({ entity: { name: "Fergis" }, date: "2026-11-01", what: "Me cubrió en la reunión", kind: "favor" }, { today: TODAY });
  log.addLogEntry({ entity: { name: "Fergis" }, date: "2026-11-02", what: "Llegó tarde", kind: "hecho" }, { today: TODAY });
  upsertPerson({ id: p.id, name: "Fergus", relation: "compañero", source: "user" });
  // Aunque la bitácora tenga el nombre viejo, el prompt usa el del directorio
  assert.match(log.buildEntityLogBlock("Fergus otra vez", { today: TODAY }), /### 👤 Fergus/);
  assert.equal(log.syncPersonNameInLog(p.id, "Fergus"), 2);
  assert.ok(log.personEntries(p.id).every((e) => e.entityName === "Fergus"));
  assert.equal(log.syncPersonNameInLog(p.id, "Fergus"), 0, "si no cambia nada, no guarda");
});

test("sugerencias: también del Diario y días, con origen, y sin repetir lo ya sumado", () => {
  localStorage.clear();
  const p = upsertPerson({ name: "Lucas", source: "user" });
  const key = `person:${p.id}`;
  const sources = [
    { id: "m1", date: "2026-10-01", title: "Cumple de Lucas", text: "Fuimos al cumple de Lucas" },
    { id: "jr_abc", date: "2026-11-02", title: "Diario 2026-11-02", text: "Lucas me pidió plata otra vez", source: "diario" },
    { id: "dia_2026-11-03", date: "2026-11-03", title: "Resumen del día", text: "Habló con Lucas", source: "dia" },
    { id: "jr_zzz", date: "2026-11-04", text: "Nada que ver", source: "diario" },
  ];
  const sug = log.suggestFromMemories(key, sources);
  assert.deepEqual(sug.map((m) => m.id), ["dia_2026-11-03", "jr_abc", "m1"]);
  assert.deepEqual(sug.map(log.memorySourceKind), ["dia", "diario", "memoria"]);
  assert.deepEqual(log.suggestFromMemories(key, sources, { sources: ["diario"] }).map((m) => m.id), ["jr_abc"]);
  log.addLogEntry({ entity: { personId: p.id }, what: "Me pidió plata otra vez", date: "2026-11-02", kind: "favor", source: "memoria", sourceMemoryId: "jr_abc" }, { today: TODAY });
  assert.deepEqual(log.suggestFromMemories(key, sources).map((m) => m.id), ["dia_2026-11-03", "m1"]);
});

test("lo que Carl guarda trae id, clave y si la persona es nueva", () => {
  localStorage.clear();
  upsertPerson({ name: "Fergis", relation: "compañero", source: "user" });
  const saved = applyMemoryActions([
    { type: "upsertPerson", person: { name: "Fergis", relation: "jefe" } },
    { type: "upsertPerson", person: { name: "Ana", relation: "prima" } },
    { type: "correction", wrong: "Ana es mi hermana", right: "Ana es mi prima" },
    { type: "logEvent", entity: { type: "person", name: "Ana" }, event: { what: "Me prestó su auto", kind: "favor" } },
  ]);
  const [fergis, ana, corr, entry] = saved;
  assert.equal(fergis.created, false);
  assert.equal(ana.created, true);
  assert.equal(ana.entityKey, `person:${ana.id}`);
  assert.ok(corr.id.startsWith("corr_"));
  assert.equal(corr.created, true);
  assert.equal(entry.kind, "log");
  assert.equal(entry.entityKey, ana.entityKey);
});
