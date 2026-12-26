/**
 * unit_packs.test.js — paquetes que se cuentan por unidades: huevos x12 (datos inventados)
 */
import test from "node:test";
import assert from "node:assert/strict";
import { typedSize, upsertVersion } from "../src/shopping/productVersions.js";
import { applyPortions, costOf, missingSizes } from "../src/shopping/portions.js";
import { buildBreakdownContext } from "../src/shopping/homeRecipes.js";
import { buildWeeklyList, plannedDishes } from "../src/shopping/eatenLog.js";

const eggs = (size = "12 u") => {
  const p = { id: "h", name: "Huevo", price: 7.2, unit: "u" };
  if (size) upsertVersion(p, { brand: "Granja", size, price: 7.2 }).bought = 1;
  return p;
};

test("tamaño escrito a mano: 12, x12, docena… y un número grande solo no se adivina", () => {
  for (const t of ["12", "x12", "x 12", "12 u", "12 unidades", "12 huevos", "docena", "Pack de 12", "12 und"]) assert.deepEqual(typedSize(t), { n: 12, u: "u" }, t);
  assert.deepEqual(typedSize("media docena"), { n: 6, u: "u" });
  assert.deepEqual(typedSize("200 g"), { n: 200, u: "g" });
  for (const t of ["200", "", "grande", "0"]) assert.equal(typedSize(t), null, t);
});

test("cada huevo cuesta su parte del paquete", () => {
  assert.equal(costOf(eggs(), 3, "u"), 1.8);
  assert.equal(costOf(eggs(""), 3, "u"), null);
  const dish = { name: "Huevos fritos", unit: "huevo", eaters: [{ who: "Yo", n: 2 }, { who: "Luis", n: 1 }], ingredients: [{ name: "Huevo", each: true, whole: true, base: 1, cost: 21.6 }] };
  const d = applyPortions(dish, { products: [eggs()] });
  assert.deepEqual([d.ingredients[0].qty, d.ingredients[0].cost], ["3 u", 1.8]);
  assert.deepEqual(missingSizes([d], [eggs("")]), [{ id: "h", name: "Huevo", units: true }]);
  assert.deepEqual(missingSizes([d], [eggs()]), []);
});

test("la IA recibe el precio de un huevo, no solo el del paquete", () => {
  const { biblioteca } = buildBreakdownContext({ text: "huevos", products: [eggs(), { id: "a", name: "Arroz", price: 4, unit: "kg" }] });
  assert.deepEqual(biblioteca, ["Huevo: S/ 7.2 el paquete de 12 u (S/ 0.6 cada uno)", "Arroz: S/ 4 por kg"]);
});

test("compra de la semana: 17 huevos son dos paquetes de 12", () => {
  const recipes = [{ id: "r", key: "tortilla", name: "Tortilla", ingredients: [{ name: "Huevo", qty: "17 huevos", cost: 1, kind: "base" }] }];
  const schedule = { lunes: { almuerzo: [{ recipeId: "r", forDate: "2026-12-28" }] } };
  assert.equal(plannedDishes(schedule, { today: "2026-12-26", recipes }).length, 1);
  const { items } = buildWeeklyList({ log: null, recipes, schedule, products: [eggs()], today: "2026-12-26" });
  assert.equal(items.find((i) => i.productId === "h").qty, 2);
});
