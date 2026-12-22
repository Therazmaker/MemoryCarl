import test from "node:test";
import assert from "node:assert/strict";

// Un Storage mínimo (unlimitedStorage.js parchea su prototipo al cargarse)
class Storage {
  #m = new Map();
  getItem(k) { return this.#m.has(String(k)) ? this.#m.get(String(k)) : null; }
  setItem(k, v) { this.#m.set(String(k), String(v)); }
  removeItem(k) { this.#m.delete(String(k)); }
  key(i) { return [...this.#m.keys()][i] ?? null; }
  get length() { return this.#m.size; }
}
globalThis.Storage = Storage;
globalThis.localStorage = new Storage();

const { splitMissing, dropMassDeletes } = await import("../src/services/syncGuard.js");
const { mergeHiddenCopy } = await import("../src/services/unlimitedStorage.js");

const ids = (n, p = "n") => Array.from({ length: n }, (_, i) => `${p}${i}`);

test("borrar unas pocas neuronas se sube sin pedir nada", () => {
  assert.equal(splitMissing(ids(9)).deletes.length, 9);
});

test("si faltan 10 o más de golpe, no se borra en la nube", () => {
  const r = splitMissing(ids(10));
  assert.equal(r.deletes.length, 0);
  assert.equal(r.suspicious.length, 10);
});

test("un borrado masivo pedido sí se sube", () => {
  assert.equal(splitMissing(ids(198), { confirmed: new Set(ids(198)) }).deletes.length, 198);
  assert.equal(splitMissing(ids(50), { allowMass: true }).deletes.length, 50);
});

test("de la cola salen solo los borrados masivos sin revisar", () => {
  const items = {};
  for (const id of ids(150)) items[`neurons:${id}`] = { t: "neurons", id, op: "d" };
  for (const id of ids(15)) items[`memories:${id}`] = { t: "memories", id, op: "d", ok: 1 };
  items["neurons:x"] = { t: "neurons", id: "x", op: "u" };
  items["finance_ledger:m1"] = { t: "finance_ledger", id: "m1", op: "d" };
  assert.deepEqual(dropMassDeletes(items), ["neurons"]);
  assert.equal(Object.keys(items).length, 17);
});

test("borrado masivo: hay que escribir BORRAR; el permiso es de esa tabla y de una sola vez", async () => {
  const m = await import("../src/services/massDelete.js");
  let answer = "si";
  let prompts = 0;
  let confirms = 0;
  globalThis.window = { prompt: () => { prompts++; return answer; }, confirm: () => { confirms++; return true; }, alert() {} };
  try {
    assert.equal(m.askMassDelete("¿Borrar?", { tables: ["neurons"] }), false);
    answer = null;
    assert.equal(m.askMassDelete("¿Borrar?", { tables: ["neurons"] }), false);
    assert.equal(m.isMassDeleteAllowed("neurons"), false);
    answer = " borrar ";
    assert.equal(m.askMassDelete("¿Borrar?", { tables: ["neurons"] }), true);
    assert.equal(m.isMassDeleteAllowed("neurons"), true);
    assert.equal(m.isMassDeleteAllowed("memories"), false);
    m.consumeMassDelete("neurons");
    assert.equal(m.isMassDeleteAllowed("neurons"), false);
    prompts = 0;
    assert.equal(m.confirmDelete(9, "¿Borrar?"), true);
    assert.deepEqual([prompts, confirms], [0, 1], "pocos: pregunta normal");
    m.confirmDelete(10, "¿Borrar?");
    assert.deepEqual([prompts, confirms], [1, 1], "10 o más: la palabra");
    assert.equal(m.countRemoved([{ id: 1 }, { id: 2 }], [{ id: 2 }]), 1);
  } finally {
    delete globalThis.window;
  }
});

test("la lista escondida vuelve y lo nuevo no se pierde", () => {
  const merged = mergeHiddenCopy([{ id: "nueva" }, { id: "n1", v: 2 }], ids(120).map((id) => ({ id, v: 1 })), ["n5"]);
  assert.equal(merged.length, 120, "119 viejas (sin la borrada a propósito) + 1 nueva");
  assert.equal(merged.find((n) => n.id === "n1").v, 2, "lo visible gana");
  assert.ok(!merged.some((n) => n.id === "n5"));
});

test("una copia apenas atrasada no revive lo borrado", () => {
  assert.equal(mergeHiddenCopy(ids(95).map((id) => ({ id })), ids(100).map((id) => ({ id }))), null);
  assert.equal(mergeHiddenCopy([], ids(5).map((id) => ({ id }))), null);
});

test("de un día repetido se unen los mensajes", () => {
  const old = ids(12).map((_, i) => ({ id: `a${i}`, date: `2026-12-${10 + i}`, summary: "s", rawChat: [{ role: "user", ts: i }] }));
  const merged = mergeHiddenCopy([{ id: "b", date: "2026-12-21", summary: "", rawChat: [{ role: "user", ts: 99 }] }], old);
  const day = merged.find((d) => d.date === "2026-12-21");
  assert.equal(merged.length, 12);
  assert.equal(day.rawChat.length, 2);
  assert.equal(day.summary, "s");
});

test("el aviso dice cuántas faltan y que la nube sigue intacta", async () => {
  const { lossText } = await import("../src/services/lossNotice.js");
  assert.equal(lossText(198, "neuronas"), "Faltan 198 neuronas en este teléfono. No borré nada en la nube.");
});
