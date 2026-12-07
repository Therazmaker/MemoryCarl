/**
 * personMentions.test.js — 💭 Menciones: se anotan solas, Carl les pone frase, se deshacen,
 * se sincronizan, siguen a las fusiones y alimentan la ficha y el prompt.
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
const store = await import("../src/chat/mentionStore.js");
const pm = await import("../src/chat/personMentions.js");
const pp = await import("../src/chat/personProfile.js");
const ui = await import("../src/chat/personProfile-ui.js");

const TODAY = "2026-12-07";
const dayBefore = (n) => { const d = new Date(Date.UTC(2026, 11, 7 - n)); return d.toISOString().slice(0, 10); };

test("nombrar a alguien lo anota solo: una mención por persona y día", () => {
  localStorage.clear();
  const mathi = dir.upsertPerson({ name: "Mathi", aliases: ["Matías"], relation: "mi hermano menor", source: "user" });
  dir.upsertPerson({ name: "Ana", relation: "mi jefa", source: "user" });
  const s1 = pm.recordMentions("Hoy pensé bastante en Mathi. Me acordé del parque los domingos.", { messageId: "m1", today: TODAY });
  assert.equal(s1.length, 1);
  assert.equal(s1[0].created, true);
  assert.match(s1[0].text, /^Mathi · Hoy pensé bastante en Mathi/);
  // Por apodo y por rol único ("mi jefa"), el mismo día suma
  const s2 = pm.recordMentions("Matías me escribió y mi jefa también", { messageId: "m2", today: TODAY });
  assert.deepEqual(s2.map((x) => x.name).sort(), ["Ana", "Mathi"]);
  const m = store.mentionOn(mathi.id, TODAY);
  assert.equal(m.count, 2);
  assert.equal(m.bits.length, 2);
  // El mismo mensaje no cuenta dos veces (reintento)
  assert.equal(pm.recordMentions("Matías me escribió", { messageId: "m2", today: TODAY }).length, 0);
  // Nadie del directorio → nada
  assert.deepEqual(pm.recordMentions("fui al mercado", { messageId: "m3", today: TODAY }), []);
});

test("Carl cambia la frase automática por un resumen corto", () => {
  localStorage.clear();
  const mathi = dir.upsertPerson({ name: "Mathi", source: "user" });
  const pre = pm.recordMentions("hoy pensé bastante en Mathi y en el parque", { messageId: "m1", today: TODAY });
  const done = log.applyEntityLogActions([{ type: "mention", name: "Mathi", what: "pensaste en él: el parque" }], { today: TODAY });
  assert.equal(done[0].kind, "mention");
  const merged = pm.mergeMentionSaves(pre, done);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].text, "Mathi · pensaste en él: el parque");
  assert.equal(merged[0].created, true);
  assert.equal(store.mentionOn(mathi.id, TODAY).bits[0].s, "carl");
  // La acción está explicada en el prompt de Carl
  assert.ok(log.ENTITY_LOG_ACTIONS_PROMPT.includes('"type": "mention"'));
});

test("deshacer: borra la mención nueva o deja la de hoy como estaba", () => {
  localStorage.clear();
  const mathi = dir.upsertPerson({ name: "Mathi", source: "user" });
  const a = pm.recordMentions("vi a Mathi", { messageId: "m1", today: TODAY })[0];
  const b = pm.recordMentions("Mathi otra vez", { messageId: "m2", today: TODAY })[0];
  assert.equal(b.created, false);
  store.restoreMention(b.id, b.prev);
  assert.equal(store.mentionOn(mathi.id, TODAY).count, 1);
  store.deleteMention(a.id);
  assert.equal(store.mentionOn(mathi.id, TODAY), null);
});

test("ficha: última vez que lo nombraste, gráfica, aviso 💡 y pasar a momento", () => {
  localStorage.clear();
  const mathi = dir.upsertPerson({ name: "Mathi", closeness: 3, source: "user" });
  log.addLogEntry({ entity: { name: "Mathi" }, date: dayBefore(22), what: "Fuimos al parque" }, { today: TODAY });
  for (let i = 0; i < 4; i++) pm.recordMentions(`pensé en Mathi ${i}`, { messageId: `m${i}`, today: dayBefore(i) });
  assert.equal(store.mentionCount(mathi.id, { today: TODAY }), 4);
  assert.deepEqual(store.weeklyMentionCounts(mathi.id, { weeks: 2, today: TODAY }), [0, 4]);
  const n = pp.mentionNudge(mathi, { today: TODAY });
  assert.match(n.text, /4 veces esta semana y hace 22 días que no hablan/);
  // En ✨ Hoy con tu gente sale como 💭 (y no repetido como 💤)
  const att = pp.peopleAttention({ today: TODAY, debtFn: () => null });
  assert.deepEqual(att.filter((x) => x.personId === mathi.id).map((x) => x.kind), ["thinking"]);
  // Hablar hoy apaga el aviso
  const html = ui.renderPersonProfile(dir.findPerson("Mathi"), { logList: log.loadLog(), today: TODAY });
  for (const t of ["última vez que lo nombraste", "Lo nombraste", "💡", "ncPpSpark"]) assert.ok(html.includes(t), t);
  const m = store.mentionOn(mathi.id, TODAY);
  const e = pp.mentionToMoment(m, { today: TODAY });
  assert.equal(e.kind, "hecho");
  assert.equal(store.loadMentions().find((x) => x.id === m.id).momentId, e.id);
  assert.equal(pp.mentionToMoment(store.loadMentions().find((x) => x.id === m.id), { today: TODAY }), null);
  assert.equal(pp.mentionNudge(dir.findPerson("Mathi"), { today: TODAY }), null);
});

test("Carl ve las últimas menciones de quien nombras", () => {
  localStorage.clear();
  dir.upsertPerson({ name: "Mathi", source: "user" });
  pm.recordMentions("me preocupa el examen de Mathi", { messageId: "a", today: dayBefore(1) });
  const block = dir.buildPeopleBlockParts("hoy hablé con Mathi", { today: TODAY }).dynamic;
  assert.ok(block.includes("Últimas veces que te habló de Mathi: ayer (me preocupa el examen de Mathi)"), block);
});

test("sincronización y fusión de personas", () => {
  localStorage.clear();
  const a = dir.upsertPerson({ name: "Mathi", source: "user" });
  const b = dir.upsertPerson({ name: "Matías", source: "user" });
  pm.recordMentions("vi a Mathi", { messageId: "1", today: TODAY });
  pm.recordMentions("vi a Matías", { messageId: "2", today: TODAY });
  pm.recordMentions("Matías ayer", { messageId: "3", today: dayBefore(1) });
  log.mergePersonInto(b.id, a.id);
  const list = store.mentionsFor(a.id);
  assert.equal(list.length, 2);
  assert.equal(list[0].count, 2);
  assert.equal(store.mentionsFor(b.id).length, 0);
  // Nube: gana lo más nuevo
  const local = [{ id: "x", personId: a.id, date: TODAY, count: 1, updatedAt: "2026-12-07T10:00:00Z" }];
  const cloud = [{ id: "x", personId: a.id, date: TODAY, count: 3, updatedAt: "2026-12-07T11:00:00Z" }, { id: "y", personId: a.id, date: TODAY }];
  const r = store.mergeMentions(local, cloud);
  assert.equal(r.changed, true);
  assert.equal(r.list.find((m) => m.id === "x").count, 3);
  assert.equal(r.list.length, 2);
});
