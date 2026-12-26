import test from "node:test";
import assert from "node:assert/strict";

// Navegador mínimo para cargar dbService.js
class Storage {
  #m = new Map();
  getItem(k) { return this.#m.has(String(k)) ? this.#m.get(String(k)) : null; }
  setItem(k, v) { this.#m.set(String(k), String(v)); }
  removeItem(k) { this.#m.delete(String(k)); }
  key(i) { return [...this.#m.keys()][i] ?? null; }
  get length() { return this.#m.size; }
}
// Las esperas largas (ritmo de subida) no deben dejar abierta la prueba
const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...args) => {
  const t = realSetTimeout(fn, ms, ...args);
  if (ms >= 1000) t.unref();
  return t;
};
globalThis.Storage = Storage;
globalThis.localStorage = new Storage();
globalThis.window = {
  addEventListener() {}, dispatchEvent() {}, localStorage,
  location: { origin: "http://localhost", href: "http://localhost/" },
};
await import("../src/chat/neurochat.js");
const db = await import("../src/services/dbService.js");

const queued = () => Object.keys(db.loadOfflineQueue().items);
const empty = () => { db.loadOfflineQueue().items = {}; };

test("un módulo que cambió se encola una vez y no vuelve a la cola si no cambia de nuevo", async () => {
  window.state = { products: [{ id: "p1", name: "Pepsi", price: 5 }], shoppingHistory: [], shopping: [] };
  await db.captureLocalChangesToQueue();
  empty();

  window.state.products = [{ id: "p1", name: "Pepsi", price: 6 }];
  await db.captureLocalChangesToQueue();
  assert.ok(queued().includes("app_modules:product_library"));
  empty();

  await db.captureLocalChangesToQueue();
  assert.deepEqual(queued(), []);
});

test("volver a un valor anterior también se sube", async () => {
  window.state.products = [{ id: "p1", name: "Pepsi", price: 5 }];
  await db.captureLocalChangesToQueue();
  assert.ok(queued().includes("app_modules:product_library"));
  empty();
});

test("un módulo que falta en el teléfono no se borra de la nube", async () => {
  window.state = {};
  await db.captureLocalChangesToQueue();
  assert.equal(Object.values(db.loadOfflineQueue().items).some((it) => it.op === "d"), false);
});

test("dos pedidos de subida seguidos no corren a la vez", async () => {
  let running = 0;
  let most = 0;
  localStorage.setItem("memorycarl_supabase_url", "https://x.supabase.co");
  localStorage.setItem("memorycarl_supabase_anon_key", "clave");
  localStorage.setItem("memorycarl_pull_mark_v1", "x");
  globalThis.fetch = async () => {
    running++;
    most = Math.max(most, running);
    await new Promise((r) => setTimeout(r, 15));
    running--;
    return { ok: true, status: 200, json: async () => [], text: async () => "" };
  };
  assert.equal((await db.pullFromSupabase()).ok, true);
  most = 0;
  const pay = (n) => { window.state = { financeAccounts: [{ id: "a1", name: "Efectivo", balance: n }] }; };
  pay(1);
  const first = db.scheduleSync({ immediate: true });
  const second = db.scheduleSync({ immediate: true });
  await first;
  pay(2);
  const third = db.scheduleSync({ immediate: true });
  await Promise.all([second, third]);
  assert.equal(most, 1);
});
