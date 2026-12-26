import test from "node:test";
import assert from "node:assert/strict";
import { markHave, clearHave, rhythmAtHome } from "../src/shopping/atHome.js";
import { buildWeeklyList, mergeEaten, normalizeLog } from "../src/shopping/eatenLog.js";
import { analyzeList, parseListText } from "../src/shopping/basketEngine.js";
import { libraryStats } from "../src/shopping/libraryView.js";

const oil = { id: "o", name: "Aceite", price: 10, category: "Despensa" };
const buy = (date, id = "o", name = "Aceite") => ({ date, items: [{ productId: id, name, price: 10, qty: 1 }] });
const OLD = [buy("2026-08-22"), buy("2026-09-21"), buy("2026-10-21"), buy("2026-11-20")]; // cada 30 días
const at = (iso) => new Date(`${iso}T15:00:00`);
const see = (log, iso, history = OLD, products = [oil]) => rhythmAtHome(history, { log, products, now: at(iso) });

test("«Ya tengo» calla el aviso lo que suele durar y después vuelve solo", () => {
  assert.equal(see({}, "2026-12-26").rhythm.get("p:o").status, "toca");
  const log = markHave({}, oil, { today: "2026-12-26" });
  const now = see(log, "2026-12-26");
  assert.equal(now.rhythm.get("p:o").status, "tienes");
  assert.deepEqual(now.home.get("o"), { until: "2027-01-25", days: 30 });
  const after = see(log, "2027-01-25");
  assert.equal(after.rhythm.get("p:o").status, "toca");
  assert.equal(after.home.size, 0);
});

test("no cambia el ritmo aprendido aunque pasen dos meses entre compras", () => {
  const log = markHave({}, oil, { today: "2026-12-26" });
  const r = see(log, "2027-01-25", [...OLD, buy("2027-01-24")]).rhythm.get("p:o");
  assert.equal(r.intervalDays, 30);
  assert.equal(r.pausedDays, 35);
  assert.equal(r.dueInDays, 29);
});

test("comprarlo después anula la marca; «Avísame ya» también", () => {
  const log = markHave({}, oil, { today: "2026-12-26" });
  assert.equal(see(log, "2026-12-29", [...OLD, buy("2026-12-28")]).home.size, 0);
  const off = clearHave(log, oil, { today: "2026-12-26" });
  assert.equal(see(off, "2026-12-26").rhythm.get("p:o").status, "toca");
  assert.deepEqual(off.have.o.days, []);
  // Si se acabó otro día, esas semanas siguen sin contar para el ritmo
  assert.deepEqual(clearHave(log, oil, { today: "2027-01-05" }).have.o.days, ["2026-12-26"]);
});

test("sin ritmo conocido: dos semanas", () => {
  const log = markHave({}, oil, { today: "2026-12-26" });
  assert.equal(see(log, "2026-12-26", []).home.get("o").days, 14);
});

test("no sale en la compra de la semana, salvo que esté en «Lo que falta»", () => {
  const log = markHave({}, oil, { today: "2026-12-26" });
  const { rhythm, home } = see(log, "2026-12-26");
  const args = { purchases: OLD, products: [oil], today: "2026-12-26" };
  const names = (l) => l.items.map((r) => r.name);
  assert.deepEqual(names(buildWeeklyList({ ...args, log: {}, rhythm: see({}, "2026-12-26").rhythm })), ["Aceite"]);
  assert.deepEqual(names(buildWeeklyList({ ...args, log, rhythm, home })), []);
  assert.deepEqual(names(buildWeeklyList({ ...args, log, rhythm, home, missing: [{ name: "aceite" }] })).length, 1);
});

test("al revisar una lista puede esperar, y no se recuerda como olvidado", () => {
  const log = markHave({}, oil, { today: "2026-12-26" });
  const { rhythm } = see(log, "2026-12-26");
  const res = analyzeList(parseListText("aceite"), { products: [oil], history: OLD, rhythm, now: at("2026-12-26") });
  assert.equal(res.items[0].group, "espera");
  assert.match(res.items[0].reason, /ya tienes/);
  assert.equal(analyzeList(parseListText("pan"), { products: [oil], history: OLD, rhythm, now: at("2026-12-26") }).missing.length, 0);
});

test("la biblioteca deja de decir «Toca»", () => {
  const log = markHave({}, oil, { today: "2026-12-26" });
  const stat = (l) => libraryStats([oil], OLD, { log: l, now: at("2026-12-26") }).get("o");
  assert.equal(stat({}).due, true);
  assert.equal(stat(log).due, false);
  assert.equal(stat(log).home.days, 30);
});

test("se une entre teléfonos: gana lo último, y vale para un producto unido", () => {
  const a = markHave({}, oil, { today: "2026-12-26", now: 1 });
  const b = clearHave(a, oil, { today: "2026-12-26", now: 2 });
  const m = mergeEaten(a, b);
  assert.equal(normalizeLog(m.log || m).have.o.off, true);
  const joined = { id: "n", name: "Aceite", mergedFrom: [{ id: "o" }] };
  assert.equal(see(a, "2026-12-26", [], [joined]).home.has("n"), true);
});
