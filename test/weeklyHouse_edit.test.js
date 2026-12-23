// Semana de Casa: edición que persiste y fechas en hora local.
// Correr con TZ=America/Lima para reproducir el caso real (UTC-5).
import test from "node:test";
import assert from "node:assert/strict";

// ── Entorno mínimo: localStorage, document, window.FINANCE y state ────────────
const store = new Map();
globalThis.Storage = class Storage {
  getItem(k) { return store.get(k) ?? null; }
  setItem(k, v) { store.set(k, String(v)); }
  removeItem(k) { store.delete(k); }
  key(i) { return [...store.keys()][i] ?? null; }
  get length() { return store.size; }
  clear() { store.clear(); }
};
globalThis.localStorage = new Storage();
const inputs = {};
globalThis.document = {
  getElementById: (id) => (id in inputs ? { value: inputs[id], focus() {} } : null),
  querySelectorAll: () => [],
  createElement: () => ({}),
  head: { appendChild() {} },
};
globalThis.window = globalThis;

const movements = [];
let persisted = 0;
window.FINANCE = {
  state: { movements },
  addMovement(m) { const mv = { ...m, id: m.id || `m${movements.length}` }; delete mv.pending_price; movements.push(mv); return mv; },
  updateMovement(id, patch) { const i = movements.findIndex((m) => m.id === id); if (i < 0) return null; movements[i] = { ...movements[i], ...patch }; return movements[i]; },
  deleteMovement(id) { const i = movements.findIndex((m) => m.id === id); if (i >= 0) movements.splice(i, 1); },
};
const state = { financeAccounts: [{ id: "acc1" }], shoppingHistory: [] };
// Igual que main.js: financeLedger es una copia invertida (escribir en ella no guarda nada)
Object.defineProperty(state, "financeLedger", { get: () => movements.slice().reverse(), set: (v) => { movements.splice(0, movements.length, ...v.slice().reverse()); } });
globalThis.state = state;
window.__MC_WEEK_CTX__ = { state, persist: () => { persisted++; }, toast: () => {}, recomputeBalances: () => {} };
window.renderApp = () => {};
window.escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" })[c]); // main.js lo expone

const { renderWeeklyHouseTab } = await import("../src/finance/weeklyHouse-ui.js");
const { localDateKey, parseLocalDate, buildDayEntries, isoWeekKey } = await import("../src/finance/weeklyHouseEngine.js");

test("un día suelto 'YYYY-MM-DD' se lee como día local", () => {
  assert.equal(localDateKey(parseLocalDate("2026-12-10")), "2026-12-10");
  assert.equal(localDateKey("2026-12-10T22:30:00"), "2026-12-10");
});

test("un gasto de las 22:00 queda en su día, no en el de mañana", () => {
  const at = new Date(2026, 11, 10, 22, 0); // 10 dic, 22:00 local
  movements.push({ id: "late", type: "expense", amount: 5, date: at.toISOString(), category: "Mercado", note: "Pan" });
  const days = buildDayEntries(isoWeekKey(at), state);
  assert.ok(days["2026-12-10"].some((e) => e.id === "late"));
  assert.ok(!(days["2026-12-11"] || []).some((e) => e.id === "late"));
});

test("editar descripción, monto y fecha persiste en FINANCE", () => {
  window.weeklyHouseEditStart("late");
  Object.assign(inputs, { "wh-ei-desc": "Pan francés", "wh-ei-amt": "6.5", "wh-ei-time": "08:15", "wh-ei-date": "2026-12-09" });
  window.weeklyHouseSaveEdit("late");
  const mv = movements.find((m) => m.id === "late");
  assert.equal(mv.note, "Pan francés");
  assert.equal(mv.amount, 6.5);
  assert.equal(mv.date, "2026-12-09T08:15:00");
  assert.equal(mv.category, "Mercado", "sin tocar el tipo, la categoría se conserva");
  assert.ok(persisted > 0);
  const html = renderWeeklyHouseTab();
  assert.match(html, /Pan francés/);
});

test("registrar un gasto lo guarda de verdad (no en una copia)", () => {
  const n = movements.length;
  Object.assign(inputs, { "wh-reg-desc": "Gas", "wh-reg-amt": "40", "wh-reg-time": "21:30", "wh-reg-date": "2026-12-10" });
  window.weeklyHouseRegister();
  assert.equal(movements.length, n + 1);
  assert.equal(movements.at(-1).date, "2026-12-10T21:30:00");
});

test("compra de varios productos: editar y quitar un producto actualiza el gasto", () => {
  movements.push({ id: "buy", type: "expense", amount: 30, date: new Date(2026, 11, 10, 21, 40).toISOString(), category: "Mercado", note: "Shopping · Tottus", source: "shopping", sourceListId: "basket_x" });
  state.shoppingHistory.push({ id: "sh1", date: "2026-12-10", sourceListId: "basket_x", store: "Tottus", items: [
    { name: "Arroz", price: 10, qty: 1 }, { name: "Leche", price: 5, qty: 2 }, { name: "Pollo", price: 10, qty: 1 },
  ] });
  window.weeklyHouseToggleItems("buy");
  const html = renderWeeklyHouseTab();
  assert.match(html, /3 productos/);
  assert.match(html, /Leche/);

  window.weeklyHouseEditItem("buy", 1);
  Object.assign(inputs, { "wh-it-name": "Leche Gloria", "wh-it-qty": "3", "wh-it-price": "4.5" });
  window.weeklyHouseSaveItem("buy", 1);
  assert.equal(state.shoppingHistory[0].items[1].name, "Leche Gloria");
  assert.equal(movements.find((m) => m.id === "buy").amount, 33.5);

  window.weeklyHouseRemoveItem("buy", 2);
  assert.equal(state.shoppingHistory[0].items.length, 2);
  assert.equal(movements.find((m) => m.id === "buy").amount, 23.5);
});

test("cambiar la fecha de una compra mueve también la compra", () => {
  window.weeklyHouseEditStart("buy");
  Object.assign(inputs, { "wh-ei-desc": "Shopping · Tottus", "wh-ei-amt": "23.5", "wh-ei-time": "21:40", "wh-ei-date": "2026-12-10" });
  inputs["wh-ei-date"] = "2026-12-08";
  window.weeklyHouseSaveEdit("buy");
  assert.equal(movements.find((m) => m.id === "buy").date, "2026-12-08T21:40:00");
  assert.equal(movements.find((m) => m.id === "buy").source, "shopping");
  assert.equal(state.shoppingHistory[0].date, "2026-12-08");
});

test("borrar un gasto lo quita de FINANCE", () => {
  window.weeklyHouseDeleteDo("late");
  assert.ok(!movements.some((m) => m.id === "late"));
});

test("la semana ISO no salta a la siguiente por la tarde", () => {
  assert.equal(isoWeekKey(new Date(2026, 11, 10, 9, 0)), "2026-W50");
  assert.equal(isoWeekKey(new Date(2026, 11, 10, 22, 0)), "2026-W50");
  assert.equal(isoWeekKey(new Date(2026, 11, 13, 23, 59)), "2026-W50");
  assert.equal(isoWeekKey(new Date(2026, 11, 14, 0, 1)), "2026-W51");
  assert.equal(isoWeekKey("2026-01-01"), "2026-W01");
  assert.equal(isoWeekKey("2027-01-01T20:00:00"), "2026-W53");
});

test("elegir Comida de la casa se mantiene aunque la compra tenga comida de perro", () => {
  movements.push({ id: "dog", type: "expense", amount: 80, date: new Date(2026, 11, 10, 20, 0).toISOString(), category: "Mascotas", note: "Comida de perro, arroz, leche", source: "shopping", sourceListId: "basket_dog" });
  const wk = isoWeekKey(new Date(2026, 11, 10));
  const typeOf = () => buildDayEntries(wk, state)["2026-12-10"].find((e) => e.id === "dog")._type;
  assert.equal(typeOf(), "mascota");
  window.weeklyHouseEditStart("dog");
  window.weeklyHouseSetEditTipo("casa_comida");
  Object.assign(inputs, { "wh-ei-desc": "Comida de perro, arroz, leche", "wh-ei-amt": "80", "wh-ei-time": "20:00", "wh-ei-date": "2026-12-10" });
  window.weeklyHouseSaveEdit("dog");
  const mv = movements.find((m) => m.id === "dog");
  assert.equal(mv.weekType, "casa_comida");
  assert.equal(mv.category, "Mascotas", "la categoría de Finanzas no cambia");
  assert.equal(typeOf(), "casa_comida");
  // Reabrir el editor muestra lo elegido
  window.weeklyHouseEditStart("dog");
  assert.match(renderWeeklyHouseTab(), /class="wh-tipo-btn wh-pick-btn active" data-edit-tipo="casa_comida"/);
  window.weeklyHouseEditCancel();
});

test("pasar una compra de Fergis a Casa se mantiene", () => {
  movements.push({ id: "fg", type: "expense", amount: 50, date: new Date(2026, 11, 10, 19, 0).toISOString(), category: "Mercado", note: "Arroz, leche · [Pagado por Fergis]", accountId: "ext_fergis", paidBy: "fergis", noAccountDebit: true, isExternalPayment: true, source: "shopping", sourceListId: "basket_fg" });
  // Igual que financeRecomputeBalances(): la nota con "Pagado por Fergis" fuerza paidBy
  window.__MC_WEEK_CTX__.recomputeBalances = () => { for (const m of movements) if (String(m.note || "").includes("Pagado por Fergis")) m.paidBy = "fergis"; };
  window.weeklyHouseEditStart("fg");
  window.weeklyHouseSetEditPerson("casa");
  Object.assign(inputs, { "wh-ei-desc": "Arroz, leche · [Pagado por Fergis]", "wh-ei-amt": "50", "wh-ei-time": "19:00", "wh-ei-date": "2026-12-10" });
  window.weeklyHouseSaveEdit("fg");
  const mv = movements.find((m) => m.id === "fg");
  assert.equal(mv.paidBy, "casa");
  assert.equal(mv.note, "Arroz, leche");
  const wk = isoWeekKey(new Date(2026, 11, 10));
  assert.equal(buildDayEntries(wk, state)["2026-12-10"].find((e) => e.id === "fg")._person, "casa");
  window.__MC_WEEK_CTX__.recomputeBalances = () => {};
});

test("clasificador: la compra se abre en grupos y productos al tocar", () => {
  movements.push({ id: "cl1", type: "expense", amount: 20, date: new Date(2026, 11, 9, 10, 0).toISOString(), category: "Mercado", note: "Varios", source: "shopping", sourceListId: "basket_cl" });
  state.shoppingHistory.push({ id: "sh_cl", date: "2026-12-09", sourceListId: "basket_cl", items: [
    { name: "Pechuga de pollo", price: 15, qty: 1 }, { name: "Tomate", price: 5, qty: 1 },
  ] });
  let html = renderWeeklyHouseTab();
  assert.match(html, /Dónde se fue la plata/);
  assert.match(html, /Mercado y compras/);
  window.weeklyHouseToggleCat("mercado");
  html = renderWeeklyHouseTab();
  assert.match(html, /🍗 Pollo/);
  const idx = [...html.matchAll(/weeklyHouseToggleGroup\('mercado', (\d+)\)/g)].length;
  assert.ok(idx > 0);
  for (let i = 0; i < idx; i++) window.weeklyHouseToggleGroup("mercado", i);
  html = renderWeeklyHouseTab();
  assert.match(html, /Pechuga de pollo/);
});

test("cómo se arma tu semana: bloques y cambiar una etiqueta a mano", () => {
  let html = renderWeeklyHouseTab();
  assert.match(html, /Cómo se arma tu semana/);
  assert.match(html, /🛒 Mercado/);
  window.weeklyHouseVitalOpen("vital");
  html = renderWeeklyHouseTab();
  assert.match(html, /Pechuga de pollo/);
  const m = html.match(/weeklyHouseCycleLabel\(&quot;([^&]+)&quot;\)/);
  assert.ok(m, "hay botón para cambiar etiqueta");
  window.weeklyHouseCycleLabel(m[1]);
  const manual = JSON.parse(localStorage.getItem("memorycarl_week_vital_manual_v1"));
  assert.equal(manual[m[1]], "util");
});

test("los pagos de Compromisos y cuotas no cuentan en Semana", async () => {
  const { isSpendingEntry } = await import("../src/finance/weeklyHouseEngine.js");
  const at = new Date(2026, 11, 8, 12, 21).toISOString();
  movements.push(
    { id: "c1", type: "expense", amount: 1000, date: at, category: "Servicios", note: "Compromisos · Alquiler" },
    { id: "c2", type: "expense", amount: 55, date: at, category: "Servicios", note: "Internet", kind: "commitment_payment", commitmentId: "t1" },
    { id: "c3", type: "expense", amount: 139, date: at, category: "Deudas", note: "[Mission Control] Pago cuota: Tarjeta" },
    { id: "h1", type: "expense", amount: 4.8, date: at, category: "Hogar", note: "Hogar" },
  );
  const day = buildDayEntries(isoWeekKey(new Date(2026, 11, 8)), state)["2026-12-08"].map((e) => e.id);
  assert.ok(day.includes("h1"));
  for (const id of ["c1", "c2", "c3"]) assert.ok(!day.includes(id), id);
  assert.equal(isSpendingEntry({ amount: 10, category: "Compromisos" }), false);
  const html = renderWeeklyHouseTab();
  assert.ok(!/Alquiler/.test(html));
});

test("«no contar» saca un gasto de Semana sin borrarlo, y se puede volver a contar", async () => {
  const { buildExcludedEntries, buildWeekSummary } = await import("../src/finance/weeklyHouseEngine.js");
  const at = "2026-12-09T10:00:00";
  const wk = isoWeekKey(new Date(2026, 11, 9));
  movements.push({ id: "sub1", type: "expense", amount: 37.9, date: at, category: "Suscripciones", note: "Netflix" });
  const dayIds = () => buildDayEntries(wk, state)["2026-12-09"].map((e) => e.id);
  assert.ok(dayIds().includes("sub1"));
  const before = buildWeekSummary(wk, state).grand;

  window.weeklyHouseSetExcluded("sub1", true);
  assert.ok(movements.some((m) => m.id === "sub1"), "sigue en Finanzas");
  assert.equal(movements.find((m) => m.id === "sub1").weekExcluded, true);
  assert.ok(!dayIds().includes("sub1"));
  assert.ok(Math.abs(buildWeekSummary(wk, state).grand - (before - 37.9)) < 1e-9);
  assert.deepEqual(buildExcludedEntries(wk, state).map((e) => e.id), ["sub1"]);
  window.weeklyHouseToggleExcluded();
  const html = renderWeeklyHouseTab();
  assert.match(html, /No cuentan en la semana · 1/);
  assert.match(html, /weeklyHouseSetExcluded\('sub1',false\)/);

  window.weeklyHouseSetExcluded("sub1", false);
  assert.ok(dayIds().includes("sub1"));
  assert.equal(buildExcludedEntries(wk, state).length, 0);
});

test("borrar desde Semana avisa que borra del todo y ofrece solo no contar", () => {
  window.weeklyHouseDeleteConfirm("sub1");
  const html = renderWeeklyHouseTab();
  assert.match(html, /del todo\? También se borra de Finanzas/);
  assert.match(html, /Solo no contar/);
  window.weeklyHouseEditCancel();
});

test("una compra de La Canasta marcada «no contar» no suma por sus productos", async () => {
  const { buildWeekSummary } = await import("../src/finance/weeklyHouseEngine.js");
  const wk = isoWeekKey(new Date(2026, 11, 9));
  movements.push({ id: "cana1", type: "expense", amount: 50, date: "2026-12-09T09:00:00", category: "Alimentos", note: "Compra", source: "shopping", sourceListId: "L-ex" });
  state.inventoryLots = [{ name: "Arroz", boughtAt: "2026-12-09T09:00:00", sourceListId: "L-ex" }, { name: "Aceite", boughtAt: "2026-12-09T09:00:00", sourceListId: "L-ex" }];
  const before = buildWeekSummary(wk, state).grand;
  window.weeklyHouseSetExcluded("cana1", true);
  const after = buildWeekSummary(wk, state);
  assert.ok(Math.abs(after.grand - (before - 100)) < 1e-9, `${before} → ${after.grand}`);
  assert.ok(!after.lines.some((l) => l.label === "Arroz"));
  window.weeklyHouseSetExcluded("cana1", false);
  delete state.inventoryLots;
});

test("registrar: solo las seis opciones de trabajo y casa, y cada una suma en su sitio", async () => {
  const { pickTotals, classifyLines } = await import("../src/finance/weekBreakdown.js");
  const html = renderWeeklyHouseTab();
  assert.deepEqual([...html.matchAll(/ data-tipo="(\w+)"/g)].map((m) => m[1]),
    ["trabajo_bebida", "trabajo_comida", "trabajo_otro", "casa_comida", "casa_bebida", "casa_merienda"]);
  const add = (tipo, desc, amt) => {
    window.weeklyHouseSetTipo(tipo);
    Object.assign(inputs, { "wh-reg-desc": desc, "wh-reg-amt": String(amt), "wh-reg-time": "10:00", "wh-reg-date": "2026-11-04" });
    window.weeklyHouseRegister();
  };
  add("trabajo_bebida", "Café", 5);
  add("trabajo_comida", "Menú", 12);
  add("casa_merienda", "Galletas", 3);
  const at = "2026-11-04T18:00:00";
  movements.push(
    { id: "w1", type: "expense", amount: 4, date: at, category: "Trabajo", note: "Gaseosa" },
    { id: "w2", type: "expense", amount: 7, date: at, category: "Mercado", note: "Gaseosa" },
    { id: "w3", type: "expense", amount: 9, date: at, category: "Mercado", note: "Varios xyz" },
    { id: "w4", type: "expense", amount: 2, date: at, category: "Transporte", note: "Bus" },
  );
  const r = pickTotals(classifyLines(buildDayEntries("2026-W45", state)));
  assert.deepEqual(r, { totals: { trabajo_bebida: 9, trabajo_comida: 12, trabajo_otro: 0, casa_comida: 0, casa_bebida: 7, casa_merienda: 3 }, unknown: 9 });
});

test("tocar otra vez la opción elegida la quita y el gasto vuelve a clasificarse solo", () => {
  const typeOf = () => buildDayEntries("2026-W50", state)["2026-12-10"].find((e) => e.id === "dog")._type;
  assert.equal(typeOf(), "casa_comida");
  window.weeklyHouseEditStart("dog");
  window.weeklyHouseSetEditTipo("casa_comida");
  Object.assign(inputs, { "wh-ei-desc": "Comida de perro", "wh-ei-amt": "80", "wh-ei-time": "20:00", "wh-ei-date": "2026-12-10" });
  window.weeklyHouseSaveEdit("dog");
  assert.equal(typeOf(), "mascota");
});

test("«te» (pronombre) no cuenta como bebida; «té» sí", () => {
  const at = "2026-10-07T13:00:00";
  movements.push(
    { id: "te1", type: "expense", amount: 12, date: at, category: "Trabajo", note: "te compré menú" },
    { id: "te2", type: "expense", amount: 3, date: at, category: "Trabajo", note: "té" },
  );
  const day = buildDayEntries(isoWeekKey(at), state)["2026-10-07"];
  assert.deepEqual(["te1", "te2"].map((id) => day.find((e) => e.id === id)._type), ["trabajo_comida", "trabajo_bebida"]);
});
