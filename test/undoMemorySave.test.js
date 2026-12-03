/**
 * undoMemorySave.test.js — "Deshacer" en el aviso de lo que Carl guardó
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
const { loadCorrections } = await import("../src/chat/corrections.js");
const { applyMemoryActions } = await import("../src/chat/grounding.js");
const { loadLog } = await import("../src/chat/entityLog.js");

test("Deshacer: borra a la persona nueva y la corrección, pero nunca a alguien que ya existía", async () => {
  upsertPerson({ name: "Fergis", relation: "compañero", source: "user" });
  const saved = applyMemoryActions([
    { type: "upsertPerson", person: { name: "Fergis", aliases: ["Fer"] } },
    { type: "upsertPerson", person: { name: "Ana", relation: "prima" } },
    { type: "correction", wrong: "Ana es mi hermana", right: "Ana es mi prima" },
    { type: "logEvent", entity: { type: "person", name: "Ana" }, event: { what: "Me prestó su auto", kind: "favor" } },
  ]);
  localStorage.setItem("memorycarl_neurochat_history", JSON.stringify([
    { role: "user", content: "hola", messageId: "u1", ts: 1 },
    { role: "assistant", content: "ok", messageId: "a1", ts: 2, memorySaved: saved },
  ]));
  const { undoMessageMemorySave, undoMessageLogSave, getChatHistory } = await import("../src/chat/neurochat.js");
  const [fergis, ana, corr, entry] = saved;

  assert.equal(undoMessageMemorySave("a1", "person", fergis.id), false, "Fergis ya existía");
  assert.ok(loadPeople().find((p) => p.id === fergis.id && !p.deleted));

  assert.equal(undoMessageLogSave("a1", entry.id), true);
  assert.ok(loadLog().find((e) => e.id === entry.id).deleted);

  assert.equal(undoMessageMemorySave("a1", "person", ana.id), true);
  assert.ok(loadPeople().find((p) => p.id === ana.id).deleted);

  assert.equal(undoMessageMemorySave("a1", "correction", corr.id), true);
  assert.ok(loadCorrections().find((c) => c.id === corr.id).deleted);

  const msg = getChatHistory().find((m) => m.messageId === "a1");
  assert.deepEqual(msg.memorySaved.map((s) => Boolean(s.undone)), [false, true, true, true]);
  assert.equal(undoMessageMemorySave("a1", "correction", corr.id), false, "no se deshace dos veces");
});
