import test from "node:test";
import assert from "node:assert/strict";
import { applyPortions, cleanEaters, editPortion, editCost, rememberPortions, learnedUse, missingSizes, onlyUsual, saysUsual, usualMeal, costOf } from "../src/shopping/portions.js";
import { addEaten, mergeEaten, normalizeLog, buildWeeklyList } from "../src/shopping/eatenLog.js";
import { recipeTotals, parseBreakdown, buildBreakdownContext } from "../src/shopping/homeRecipes.js";
import { upsertVersion } from "../src/shopping/productVersions.js";

const products = () => {
  const m = { id: "m", name: "Mantequilla", price: 10, unit: "u" };
  upsertVersion(m, { brand: "Laive", size: "200 g", price: 10 }).bought = 3;
  return [m, { id: "q", name: "Queso", price: 40, unit: "kg" }, { id: "p", name: "Pan", price: 0.3, unit: "u", loose: true }, { id: "k", name: "Ketchup", price: 6, unit: "u" }];
};
// Lo que respondería la IA a lo que escribió Carlos
const reply = JSON.stringify({ dia: "hoy", comida: "desayuno", platos: [
  { nombre: "Pan con mantequilla y queso", porciones: 4, unidad: "pan", comen: [{ persona: "yo", cantidad: 2 }, { persona: "Fergis", cantidad: 2 }], ingredientes: [
    { nombre: "Pan", cada_uno: true, entero: 1, costo: 1.2, tipo: "base" }, { nombre: "Mantequilla", cada_uno: true, gramos: 30, costo: 2, tipo: "base" }, { nombre: "Queso", cada_uno: true, gramos: 25, costo: 2, tipo: "base" }] },
  { nombre: "Pan con ketchup", porciones: 1, unidad: "pan", comen: [{ persona: "Luis", cantidad: 1 }], ingredientes: [{ nombre: "Ketchup", cada_uno: true, gramos: 15, costo: 0.2, tipo: "condimento" }] }] });
const breakfast = (prods, opts = {}) => parseBreakdown(reply).dishes.map((d) => applyPortions({ ...d, mealType: "desayuno", eaters: cleanEaters(d.eaters) }, { products: prods, ...opts }));
const dayIso = (n) => `2026-12-${String(n).padStart(2, "0")}`;

test("dos panes cada uno: gramos por pan por los panes", () => {
  const [a, b] = breakfast(products());
  assert.deepEqual(a.eaters, [{ who: "Yo", n: 2 }, { who: "Fergis", n: 2 }]);
  const [pan, mant, queso] = a.ingredients;
  assert.equal(pan.qty, "4 u");
  assert.equal(pan.cost, 1.2);
  assert.equal(mant.qty, "32 g", "8 g por pan, no lo que inventó la IA");
  assert.equal(mant.cost, 1.6, "32 g de una de 200 g a S/ 10");
  assert.equal(queso.qty, "80 g");
  assert.equal(queso.cost, 3.2);
  assert.equal(b.ingredients[0].qty, "15 g");
  assert.equal(b.ingredients[0].cost, 0.2, "sin tamaño de paquete, el costo estimado");
  assert.deepEqual(missingSizes([a, b], products()).map((x) => x.id), ["k"]);
});

test("si cambia cuántos comió, se vuelve a calcular", () => {
  const [a, b] = breakfast(products());
  a.eaters[1].n = 1;
  assert.equal(applyPortions(a, { products: products() }).ingredients[1].qty, "24 g");
  b.eaters[0].n = 3;
  assert.equal(applyPortions(b, { products: products() }).ingredients[0].cost, 0.6);
});

test("lo que corrige a mano queda como su medida", () => {
  const [a] = breakfast(products());
  a.ingredients[1].qty = "48 g";
  editPortion(a, 1);
  assert.equal(applyPortions(a, { products: products() }).ingredients[1].qty, "48 g");
  const log = rememberPortions(normalizeLog(null), [a]);
  const again = breakfast(products(), { log, use: new Map([["m", { factor: 2 }]]) })[0].ingredients[1];
  assert.equal(again.per, 12);
  assert.equal(again.how, "tuyo", "lo suyo le gana a lo aprendido");
  assert.equal(mergeEaten(null, log).portions["mantequilla|pan"].g, 12, "y viaja a la nube");
});

function month(days, { gap = 5 } = {}) {
  let log = normalizeLog(null);
  for (const n of days) log = addEaten(log, { date: dayIso(n), dishes: breakfast(products()) }).log;
  const purchases = [1, 1 + gap, 1 + gap * 2].map((n) => ({ date: dayIso(n), items: [{ name: "Mantequilla", productId: "m", qty: 1, price: 10 }] }));
  return { log, purchases };
}

test("aprende de lo que dura el paquete", () => {
  // 200 g en 5 días de 4 panes: 10 g por pan, no 8
  const { log, purchases } = month([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  const use = learnedUse(log, { purchases, products: products() });
  assert.equal(use.get("m").times, 2);
  assert.ok(use.get("m").factor > 1.15 && use.get("m").factor <= 1.25);
  const m = breakfast(products(), { log, use })[0].ingredients[1];
  assert.equal(m.how, "aprendido");
  assert.ok(m.per > 9 && m.per <= 10);
  assert.equal(use.has("q"), false, "del queso no hay compras");
});

test("con pocos días anotados no se aprende nada", () => {
  const { log, purchases } = month([1, 6]);
  assert.equal(learnedUse(log, { purchases, products: products() }).size, 0);
});

test("anotarlo en «Lo que falta» también cuenta como que se acabó", () => {
  const { log } = month([1, 2, 3, 4, 5]);
  const purchases = [{ date: dayIso(1), items: [{ name: "Mantequilla", productId: "m", qty: 1 }] }];
  const missing = [{ name: "Mantequilla", addedAt: new Date("2026-12-06T09:00:00").getTime() }];
  assert.equal(learnedUse(log, { purchases, products: products(), missing }).get("m").times, 1);
  assert.equal(learnedUse(log, { purchases, products: products() }).size, 0, "el paquete sigue abierto");
});

test("desayunamos lo de siempre", () => {
  assert.deepEqual(onlyUsual("Desayunamos lo de siempre"), { meal: "desayuno", day: "hoy" });
  assert.deepEqual(onlyUsual("ayer cenamos lo de siempre"), { meal: "cena", day: "ayer" });
  assert.equal(onlyUsual("Yo desayuné lo de siempre y Fergis solo café"), null, "eso lo lee la IA");
  assert.equal(saysUsual("Yo desayuné lo de siempre y Fergis solo café"), true);
  assert.equal(onlyUsual("Desayunamos pan"), null);
  assert.deepEqual(usualMeal(null, "desayuno"), []);
  let { log } = month([1, 2, 3]);
  // Un día Fergis comió otra cosa: lo de siempre no cambia
  log = addEaten(log, { date: dayIso(4), dishes: [{ name: "Avena", mealType: "desayuno", unit: "plato", eaters: [{ who: "Fergis", n: 1 }], ingredients: [] }] }).log;
  const usual = usualMeal(log, "desayuno", { today: dayIso(5) }).map((d) => applyPortions(d, { products: products() }));
  assert.deepEqual(usual.map((d) => [d.name, d.eaters]), [
    ["Pan con mantequilla y queso", [{ who: "Yo", n: 2 }, { who: "Fergis", n: 2 }]], ["Pan con ketchup", [{ who: "Luis", n: 1 }]]]);
  assert.equal(usual[0].ingredients[1].qty, "32 g");
  assert.equal(usual[1].ingredients[0].cost, 0.2);
});

test("sin decir quién comió, todo sigue como antes", () => {
  const d = { name: "Lentejas", portions: 4, mealType: "almuerzo", eaters: [], ingredients: [{ name: "Lentejas", qty: "500 g", cost: 4, kind: "base" }] };
  assert.deepEqual(applyPortions(d, { products: products() }).ingredients, d.ingredients);
  const { log } = addEaten(null, { date: dayIso(1), dishes: [d] });
  assert.equal("eaters" in log.entries[0].dishes[0], false);
});

test("la compra de la semana cuenta paquetes por gramos", () => {
  const { log } = month([1, 2, 3, 4, 5, 6, 7]);
  const list = buildWeeklyList({ log, products: products(), today: dayIso(7) });
  // 32 g × 7 días = 224 g: con el margen, un paquete de 200 g
  assert.equal(list.items.find((i) => i.productId === "m").qty, 1);
  assert.equal(list.items.find((i) => i.productId === "p").qty, 28);
});

test("costo: ml y gramos valen igual, y sin tamaño no se inventa", () => {
  const k = { id: "k", name: "Ketchup", price: 6, unit: "u" };
  assert.equal(costOf(k, 15, "g"), null);
  upsertVersion(k, { size: "300 ml", price: 6 });
  assert.equal(costOf(k, 15, "g"), 0.3);
  assert.deepEqual(buildBreakdownContext({ text: "x", eaten: true, recipes: [], habits: {}, usual: { desayuno: [] } }).lo_de_siempre, { desayuno: [] });
});

test("pan y medio: el costo por pan sale de 1.5", () => {
  const [a] = breakfast(products());
  a.eaters = [{ who: "Yo", n: 1.5 }];
  const d = applyPortions(a, { products: products() });
  assert.equal(d.portions, 1.5);
  assert.equal(addEaten(null, { date: dayIso(1), dishes: [d] }).log.entries[0].dishes[0].portions, 1.5);
  assert.equal(recipeTotals([{ cost: 3 }], 1.5).perPortion, 2);
});

test("el costo corregido a mano no se pierde al cambiar cuántos comieron", () => {
  const [a] = breakfast(products());
  a.ingredients[1].cost = 4;
  editCost(a, 1);
  a.eaters[1].n = 1;
  assert.equal(applyPortions(a, { products: products() }).ingredients[1].cost, 3);
});
