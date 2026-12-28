// De aquí al domingo: plan, días sin anotar, botones de un toque, idea y cierre (datos inventados)
import test from "node:test";
import assert from "node:assert/strict";

const store = new Map();
globalThis.Storage = class { getItem(k) { return store.get(k) ?? null; } setItem(k, v) { store.set(k, String(v)); } removeItem(k) { store.delete(k); } key(i) { return [...store.keys()][i] ?? null; } get length() { return store.size; } };
globalThis.localStorage = new Storage();
globalThis.window = globalThis;

const P = await import("../src/finance/weekPlan.js");
const { mergeWeekPlan } = await import("../src/finance/weekPlanStore.js");
const L = await import("../src/finance/weekLearning.js");
const { buildDayEntries } = await import("../src/finance/weeklyHouseEngine.js");
const { classifyLines } = await import("../src/finance/weekBreakdown.js");

let n = 0;
const mv = (day, time, amount, category, note = "", extra = {}) => ({ id: `t${n++}`, type: "expense", amount, category, note, date: `${day}T${time}:00`, paidBy: "me", ...extra });
/** Cuatro semanas (lun 2 nov – dom 29 nov 2026): de lunes a viernes bus, menú y Pepsi; domingo pan. */
function month() {
  const out = [];
  for (let i = 0; i < 28; i++) {
    const k = P.addDays("2026-11-02", i), dow = i % 7;
    if (dow < 5) out.push(mv(k, "08:00", 3, "Transporte", "Metropolitano"), mv(k, "13:00", 12, "Comida en la Calle", "Almuerzo"), mv(k, "10:00", 3.6, "Pepsi"));
    else out.push(mv(k, "19:00", 5, "Panes", "Pan"));
  }
  return out;
}
const isWork = P.workDayFn({});
const MON = new Date(2026, 10, 30, 7, 0);   // lunes 30 nov

test("plan: suma lo que falta por día y no repite lo que hoy ya se anotó", () => {
  const p = P.buildWeekPlan({ ledger: month(), now: MON, isWork });
  assert.equal(p.ready, true);
  const row = (k) => p.rows.find((r) => r.key === k);
  assert.equal(row("almuerzo").amount, 60);
  assert.equal(row("pasajes").amount, 15);
  assert.equal(row("pan").amount, 10);
  assert.equal(p.left, p.rows.reduce((s, r) => s + r.amount, 0));
  const later = P.buildWeekPlan({ ledger: [...month(), mv("2026-11-30", "08:00", 3, "Transporte", "Metropolitano")], now: new Date(2026, 10, 30, 9, 0), isWork });
  assert.equal(later.rows.find((r) => r.key === "pasajes").amount, 12);
  assert.equal(later.spent, 3);
});

test("plan: feriados y días marcados libres no llevan pasajes ni almuerzo", () => {
  assert.equal(isWork("2026-12-08"), false);   // Inmaculada, martes
  assert.equal(isWork("2027-03-26"), false);   // Viernes Santo
  assert.equal(isWork("2027-03-24"), true);
  const plan = { work: { "2026-12-04": { v: false, at: 1 } } };
  const p = P.buildWeekPlan({ ledger: month(), plan, now: MON, isWork: P.workDayFn({ plan }) });
  assert.equal(p.rows.find((r) => r.key === "almuerzo").amount, 48);
});

test("un día sin anotar no baja el ritmo; marcarlo «No gasté» sí cuenta", () => {
  const ledger = month().filter((m) => !/2026-11-(17|18|19)/.test(m.date));
  assert.equal(P.buildWeekPlan({ ledger, now: MON, isWork }).rows.find((r) => r.key === "almuerzo").amount, 60);
  const plan = { noSpend: Object.fromEntries(["17", "18", "19"].map((d) => [`2026-11-${d}`, { v: true, at: 1 }])) };
  assert.equal(P.buildWeekPlan({ ledger, plan, now: MON, isWork }).rows.find((r) => r.key === "almuerzo").amount, 51);
});

test("monto propio: manda y baja con lo que se anota después; 0 lo saca del plan", () => {
  const at = new Date(2026, 10, 30, 7, 30).getTime();
  const over = (amount) => ({ over: { "2026-W49": { almuerzo: { amount, at } } } });
  const ledger = [...month(), mv("2026-11-30", "13:00", 15, "Comida en la Calle", "Almuerzo")];
  const p = P.buildWeekPlan({ ledger, plan: over(40), now: new Date(2026, 10, 30, 14, 0), isWork });
  assert.equal(p.rows.find((r) => r.key === "almuerzo").amount, 25);
  const none = P.buildWeekPlan({ ledger, plan: over(0), now: MON, isWork });
  assert.ok(!none.rows.some((r) => r.key === "almuerzo"));
  assert.deepEqual(none.hidden.map((r) => r.key), ["almuerzo"]);
});

test("una compra grande reciente baja lo que se espera de mercado", () => {
  const base = [...month()];
  for (let i = 0; i < 28; i += 2) base.push(mv(P.addDays("2026-11-02", i), "20:00", 20, "Alimentos", "🧺 Pollo", { source: "shopping" }));
  const amount = (l) => P.buildWeekPlan({ ledger: l, now: MON, isWork }).rows.find((r) => r.key === "mercado").amount;
  assert.ok(amount([...base, mv("2026-11-29", "20:00", 200, "Alimentos", "🧺 Todo", { source: "shopping" })]) < amount(base) * 0.7);
});

test("días sin anotar: solo la última semana y nunca antes de empezar a usarla", () => {
  const ledger = month().filter((m) => !m.date.startsWith("2026-11-26"));
  assert.deepEqual(P.gapDays(P.notedDays(ledger), "2026-11-30"), ["2026-11-26"]);
  assert.deepEqual(P.gapDays(P.notedDays([mv("2026-11-29", "10:00", 1, "Panes")]), "2026-11-30"), []);
  assert.deepEqual(P.gapDays(new Set(), "2026-11-30"), []);
});

test("un toque: lo que más se repite, con el precio de siempre, y nada de lo que paga Fergis", () => {
  const q = P.quickButtons([...month(), ...[1, 2, 3, 4].map((i) => mv(`2026-11-2${i}`, "21:00", 9, "Merienda", "Torta", { paidBy: "fergis" }))], MON, isWork);
  assert.deepEqual(q.map((x) => `${x.name} ${x.price}`).sort(), ["Almuerzo 12", "Metropolitano 3", "Pan 5", "Pepsi 3.6"]);
});

test("idea: aparece el gusto repetido, se puede vetar y se mide contra lo de siempre", () => {
  const ledger = month();
  const idea = P.weekIdea({ ledger, now: MON, isWork });
  assert.equal(idea.key, "pepsi");
  assert.equal(idea.n, 20);
  assert.equal(idea.base.n, 5);
  assert.equal(P.weekIdea({ ledger, plan: { never: { pepsi: { v: true, at: 1 } } }, now: MON, isWork }), null);
  const g = P.ideaProgress(idea, { ledger: [...ledger, mv("2026-11-30", "10:00", 3.6, "Pepsi")], weekKey: "2026-W49", todayKey: "2026-11-30", isWork });
  assert.deepEqual([g.n, g.usualN, g.days], [1, 1, 1]);
});

test("cierre: no compara mientras haya días sin anotar", () => {
  const ledger = month();
  const past = ["2026-W45", "2026-W46", "2026-W47"].map((weekKey) => ({ weekKey, total: 103 }));
  const args = { weekKey: "2026-W48", past, todayKey: "2026-11-30", isWork };
  assert.equal(P.weekClose({ ledger, ...args }).typical, 103);
  assert.equal(P.weekClose({ ledger, ...args, todayKey: "2026-11-29" }).typical, null, "el domingo todavía no termina");
  const c = P.weekClose({ ledger: ledger.filter((m) => !m.date.startsWith("2026-11-26")), ...args });
  assert.deepEqual(c.gaps, ["2026-11-26"]);
  assert.equal(c.typical, null);
});

test("termómetro: las semanas a medio anotar no bajan lo típico", () => {
  const ledger = month().filter((m) => !/2026-11-(1[2-5]|2[6-9])/.test(m.date));   // W46 y W48 con 3 días
  const noted = P.notedDays(ledger);
  const weeks = ["2026-W45", "2026-W46", "2026-W47", "2026-W48", "2026-W49"].map((weekKey) => ({ weekKey, days: buildDayEntries(weekKey, { financeLedger: ledger }) }));
  const th = L.thermometer(L.prepareWeeks(weeks, { noted }), "2026-12-06");
  assert.equal(th.weeks, 2);
  assert.equal(th.weekExpected, 103);
});

test("Alimentos, Panes, Pepsi y Merienda ya no caen en «Otros»", () => {
  const D = "2026-11-24";
  const ledger = [mv(D, "20:00", 1, "Alimentos"), mv(D, "19:00", 1, "Panes", "Panes"), mv(D, "10:00", 1, "Pepsi"), mv(D, "20:30", 1, "Pepsi"), mv(D, "10:30", 1, "Merienda"), mv(D, "21:00", 1, "Merienda", "Helado"),
    mv(D, "21:30", 1, "Pollo", "➜ Pollo", { source: "shopping" }), mv(D, "22:00", 1, "Entel")];
  const lines = classifyLines(buildDayEntries("2026-W48", { financeLedger: ledger }));
  assert.deepEqual(lines.map((l) => l.top), ["trabajo", "trabajo", "mercado", "mercado", "mercado", "mercado", "mercado", "otro"]);
  assert.equal(lines.find((l) => l.name === "Helado").group, "Snacks y dulces");
});

test("nube: en cada cosa gana lo último que se tocó", () => {
  const m = mergeWeekPlan({ noSpend: { a: { v: false, at: 5 } }, over: { w: { pan: { amount: 3, at: 1 } } } }, { noSpend: { a: { v: true, at: 2 }, b: { v: true, at: 1 } }, over: { w: { pan: { amount: 9, at: 4 } } } });
  assert.equal(m.noSpend.a.v, false);
  assert.equal(m.noSpend.b.v, true);
  assert.equal(m.over.w.pan.amount, 9);
});
