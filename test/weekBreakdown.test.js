// Clasificador de la semana: árbol categoría → grupo → producto y tendencia (datos inventados)
import test from "node:test";
import assert from "node:assert/strict";
import { buildWeekBreakdown } from "../src/finance/weekBreakdown.js";

const history = [
  { sourceListId: "basket_1", date: "2026-12-07", items: [
    { name: "Pechuga de pollo", qty: 2, price: 12 },
    { name: "Tomate", qty: 1, price: 4 },
    { name: "Detergente Ariel", qty: 1, price: 14 },
    { name: "Cosa rara", qty: 1, price: 2 },
  ], financeParts: [{ key: "main", amount: 30 }, { key: "Limpieza", category: "Limpieza", amount: 14 }] },
];

const week = {
  "2026-12-07": [
    { id: "a", amount: 30, source: "shopping", sourceListId: "basket_1", _type: "mercado", note: "🧺 Pechuga…" },
    { id: "b", amount: 14, source: "shopping", sourceListId: "basket_1__Limpieza", _type: "casa_otros", category: "Limpieza", note: "➜ Detergente" },
    { id: "c", amount: 12, _type: "almuerzo", category: "Comida en la calle", note: "Menú" },
  ],
  "2026-12-08": [
    { id: "d", amount: 10, _type: "almuerzo", category: "Comida en la calle", note: "menú" },
    { id: "e", amount: 5, _type: "desayuno", category: "Desayuno en casa", note: "Pan" },
    { id: "f", amount: 3, _type: "transporte", category: "Transporte", note: "Metropolitano" },
  ],
};
const prevWeek = { "2026-11-30": [
  { id: "p1", amount: 60, _type: "almuerzo", category: "Comida en la calle", note: "Menú" },
  { id: "p2", amount: 3, _type: "transporte", category: "Transporte", note: "Metro" },
] };

test("compra de La Canasta se abre en productos y suma lo pagado (sin lo que fue aparte)", () => {
  const b = buildWeekBreakdown(week, [], { history });
  const mercado = b.cats.find((c) => c.id === "mercado");
  assert.equal(mercado.total, 30);
  assert.equal(mercado.count, 1);
  const ids = mercado.groups.map((g) => g.id).sort();
  assert.deepEqual(ids, ["Pollo", "Sin clasificar", "Verduras"]);
  assert.equal(mercado.groups.find((g) => g.id === "Pollo").total, 24);
  assert.ok(!mercado.groups.some((g) => g.id === "Limpieza"), "el detergente fue aparte");
  assert.equal(b.total, 74);
  assert.equal(b.weeksCompared, 0);
});

test("comida: calle vs casa, y los productos iguales se juntan", () => {
  const b = buildWeekBreakdown(week, [], { history });
  const calle = b.cats.find((c) => c.id === "calle");
  assert.equal(calle.total, 22);
  assert.equal(calle.count, 2);
  const alm = calle.groups[0];
  assert.equal(alm.items.length, 1);
  assert.equal(alm.items[0].count, 2);
  assert.ok(b.cats.find((c) => c.id === "casa_comida"));
});

test("tendencia contra el promedio; semanas vacías no cuentan", () => {
  const b = buildWeekBreakdown(week, [prevWeek, {}], { history });
  assert.equal(b.weeksCompared, 1);
  const calle = b.cats.find((c) => c.id === "calle");
  assert.equal(calle.trend.dir, "down");
  assert.equal(calle.trend.delta, -38);
  assert.equal(b.cats.find((c) => c.id === "transporte").trend.dir, "eq");
  assert.equal(b.cats.find((c) => c.id === "mercado").trend.dir, "new");
  assert.ok(b.insights.length >= 2 && b.insights.length <= 3);
  assert.match(b.insights[0], /Mercado/);
  assert.ok(b.insights.some((t) => t.startsWith("▼")));
});

test("lo registrado aparte se reconoce por su nota aunque la categoría sea otra", () => {
  const h = [{ sourceListId: "basket_2", date: "2026-12-07", items: [
    { name: "Arroz", qty: 1, price: 10 }, { name: "Detergente Ariel", qty: 1, price: 14 },
  ], financeParts: [{ key: "main", amount: 10 }, { key: "Hogar", category: "Hogar", amount: 14 }] }];
  const wk = { "2026-12-07": [
    { id: "m", amount: 10, source: "shopping", sourceListId: "basket_2", _type: "mercado", note: "🧺 Arroz" },
    { id: "s", amount: 14, source: "shopping", sourceListId: "basket_2__Hogar", _type: "otro", category: "Hogar", note: "➜ Detergente Ariel · Tottus" },
  ] };
  const b = buildWeekBreakdown(wk, [], { history: h });
  const mercado = b.cats.find((c) => c.id === "mercado");
  assert.deepEqual(mercado.groups.map((g) => g.id), ["Abarrotes"]);
  assert.equal(mercado.total, 10);
});

test("el tipo elegido a mano para una compra manda sobre Mercado", () => {
  const h = [{ sourceListId: "basket_3", date: "2026-12-07", items: [{ name: "Ricocan", qty: 1, price: 40 }] }];
  const wk = { "2026-12-07": [
    { id: "p", amount: 40, source: "shopping", sourceListId: "basket_3", weekType: "mascota", _type: "mascota", note: "🧺 Ricocan" },
  ] };
  const b = buildWeekBreakdown(wk, [], { history: h });
  assert.deepEqual(b.cats.map((c) => c.id), ["mascota"]);
  assert.equal(b.cats[0].groups[0].id, "Mascotas");
});
