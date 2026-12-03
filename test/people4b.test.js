/**
 * people4b.test.js — Quién más estuvo, fusionar personas y pasar cosas a persona.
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

const dir = await import("../src/chat/peopleDirectory.js");
const log = await import("../src/chat/entityLog.js");
const { mergePreviewText } = await import("../src/chat/people-ui.js");

const TODAY = "2026-12-03";
const key = (p) => `person:${p.id}`;

test("una entrada con más gente aparece en la línea de cada una, sin duplicarse", () => {
  localStorage.clear();
  const lucas = dir.upsertPerson({ name: "Lucas", source: "user" });
  const ana = dir.upsertPerson({ name: "Ana", source: "user" });
  const e = log.addLogEntry({ entity: { personId: lucas.id }, kind: "favor", direction: "to_me", date: "2026-11-28", what: "Me ayudaron con la mudanza", withKeys: [key(ana), key(ana), key(lucas), "cosa:x"] });
  assert.deepEqual(e.withKeys, [key(ana)]);
  assert.equal(log.loadLog().length, 1);
  assert.equal(log.entriesFor(key(ana)).length, 1);
  assert.equal(log.entriesFor(key(lucas)).length, 1);
  assert.equal(log.lastActivityByPerson()[ana.id], "2026-11-28");
  // Carl lo ve desde Ana, con la línea de origen
  const block = log.buildEntityLogBlock("hablé con Ana", { today: TODAY, debts: [], loans: [] });
  assert.match(block, /### 👤 Ana\n- 🤝 .*\[con: Lucas\]: Me ayudaron con la mudanza/);
  const fromLucas = log.buildEntityLogBlock("hablé con Lucas", { today: TODAY, debts: [], loans: [] });
  assert.match(fromLucas, /\[con: Ana\]: Me ayudaron/);
  // Editar: quitar a Ana
  log.updateLogEntry(e.id, { withKeys: [] });
  assert.equal(log.entriesFor(key(ana)).length, 0);
});

test("Carl puede decir con quién, solo con nombres del directorio", () => {
  localStorage.clear();
  const lucas = dir.upsertPerson({ name: "Lucas", source: "user" });
  const ana = dir.upsertPerson({ name: "Ana", source: "user" });
  const done = log.applyEntityLogActions([{ type: "logEvent", entity: { name: "Lucas" }, event: { what: "Fuimos al cine", kind: "hecho", with: ["Ana", "Desconocido"] } }]);
  assert.equal(done.length, 1);
  const e = log.loadLog()[0];
  assert.equal(e.entityKey, key(lucas));
  assert.deepEqual(e.withKeys, [key(ana)]);
  assert.equal(dir.loadPeople().length, 2);
  assert.match(log.ENTITY_LOG_ACTIONS_PROMPT, /"with"/);
});

test("fusionar: apodos, entradas, vínculos y fechas pasan a la otra persona", () => {
  localStorage.clear();
  const fergis = dir.upsertPerson({ name: "Fergis", relation: "compañero", keyDates: [{ label: "Cumpleaños", date: "03-10" }], source: "user" });
  const fer = dir.upsertPerson({ name: "Fer", aliases: ["Ferchito"], note: "Le gusta el fútbol", closeness: 3, keyDates: [{ label: "Santo", date: "05-30" }], source: "carl" });
  const ana = dir.upsertPerson({ name: "Ana", links: [{ personId: fer.id, label: "amiga" }], source: "user" });
  log.addLogEntry({ entity: { personId: fer.id }, date: "2026-11-01", what: "Me prestó su laptop", kind: "favor" });
  log.addLogEntry({ entity: { personId: fer.id }, date: "2026-11-02", what: "Llegó tarde otra vez", kind: "hecho" });
  log.addLogEntry({ entity: { personId: fergis.id }, date: "2026-11-03", what: "Reunión", kind: "hecho" });
  log.addLogEntry({ entity: { personId: ana.id }, date: "2026-11-04", what: "Almuerzo", kind: "hecho", withKeys: [key(fer), key(fergis)] });

  const res = log.mergePersonInto(fer.id, fergis.id);
  assert.equal(res.moved, 2);
  const into = res.into;
  assert.deepEqual(into.aliases, ["Fer", "Ferchito"]);
  assert.equal(into.relation, "compañero");
  assert.equal(into.note, "Le gusta el fútbol");
  assert.equal(into.closeness, 3);
  assert.deepEqual(into.keyDates.map((d) => d.date), ["03-10", "05-30"]);

  const people = dir.loadPeople();
  const gone = people.find((p) => p.id === fer.id);
  assert.equal(gone.deleted, true);
  assert.equal(gone.mergedInto, fergis.id);
  assert.deepEqual(people.find((p) => p.id === ana.id).links, [{ personId: fergis.id, label: "amiga" }]);

  assert.equal(log.entriesFor(key(fergis)).length, 4);
  assert.equal(log.entriesFor(key(fer)).length, 0);
  const almuerzo = log.loadLog().find((e) => e.what === "Almuerzo");
  assert.deepEqual(almuerzo.withKeys, [key(fergis)]);
  assert.ok(log.loadLog().filter((e) => e.entityKey === key(fergis)).every((e) => e.entityName === "Fergis"));
  // "Fer" ahora se reconoce como Fergis
  assert.equal(dir.findPerson("fer").id, fergis.id);
  assert.equal(log.mergePersonInto(fergis.id, fergis.id), null);
});

test("reconciliar: entradas que llegan de otro dispositivo se corrigen (también en cadena)", () => {
  const people = [
    { id: "a", name: "A", deleted: true, mergedInto: "b" },
    { id: "b", name: "B", deleted: true, mergedInto: "c" },
    { id: "c", name: "Carla" },
    { id: "x", name: "X", deleted: true },
  ];
  const list = [
    { id: "1", entityKey: "person:a", entityType: "person", entityName: "A", what: "uno" },
    { id: "2", entityKey: "person:x", entityType: "person", entityName: "X", what: "dos" },
    { id: "3", entityKey: "person:c", entityType: "person", entityName: "Carla", what: "tres", withKeys: ["person:b"] },
  ];
  const r = log.reconcileMergedPeopleInLog(list, people);
  assert.equal(r.changed, true);
  assert.equal(r.list[0].entityKey, "person:c");
  assert.equal(r.list[0].entityName, "Carla");
  assert.ok(r.list[0].updatedAt);
  assert.equal(r.list[1], list[1]);
  assert.equal(r.list[2].withKeys, undefined);
  assert.equal(log.reconcileMergedPeopleInLog(r.list, people).changed, false);
});

test("pasar una cosa a persona mueve su línea (y se junta si ya existía)", () => {
  localStorage.clear();
  log.addLogEntry({ entity: { type: "cosa", name: "Don Julio" }, date: "2026-11-20", what: "Me fió el pan", kind: "favor" });
  const p = log.convertThingToPerson("cosa:don julio");
  assert.equal(p.name, "Don Julio");
  assert.equal(p.source, "user");
  assert.equal(log.listOtherEntities().length, 0);
  assert.equal(log.entriesFor(key(p))[0].entityType, "person");

  log.addLogEntry({ entity: { type: "lugar", name: "Ana" }, date: "2026-11-21", what: "Fue algo raro", kind: "hecho" });
  const ana = dir.upsertPerson({ name: "Ana", source: "user" });
  const same = log.convertThingToPerson("lugar:ana");
  assert.equal(same.id, ana.id);
  assert.equal(log.convertThingToPerson(key(ana)), null);
});

test("texto de vista previa de la fusión", () => {
  assert.equal(mergePreviewText("Fer", 2, "Fergis", 7),
    "“Fer” queda como apodo de Fergis. Sus 2 entradas pasan a la línea de Fergis (9 en total). Vínculos, fechas y notas se suman sin perder nada. En tus otros dispositivos se corrige solo al sincronizar. No se puede deshacer con un toque.");
});
