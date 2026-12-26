import test from "node:test";
import assert from "node:assert/strict";
import { pictureOf, libraryStats, lastPriceChange, wentUp, oddName, reviewReasons, selectProducts, groupSections, applyForm, formValues, agoText } from "../src/shopping/libraryView.js";
import { PICS } from "../src/shopping/productIconData.js";
import { PRODUCT_GROUPS } from "../src/shopping/productGroups.js";
import { liveVersions, versionLabel, usualVersion } from "../src/shopping/productVersions.js";
import { readFileSync } from "node:fs";

const now = new Date("2026-12-26T12:00:00");
const buy = (date, items, store = "Mass") => ({ date, store, items });

test("dibujos: por el nombre, y si no lo reconoce por el grupo", () => {
  assert.equal(pictureOf({ name: "Jugo de maracuyá" }), "beverage-box");
  assert.equal(pictureOf({ name: "Limón" }), "lemon");
  assert.equal(pictureOf({ name: "Piña" }), "pineapple");
  assert.equal(pictureOf({ name: "Harina Pan" }), "ear-of-corn");
  assert.equal(pictureOf({ name: "Crema dental" }), "toothbrush");
  assert.equal(pictureOf({ name: "XYZ", category: "Limpieza" }), "sponge");
  assert.equal(pictureOf({}), "package");
});

test("todos los dibujos que se usan existen", () => {
  const src = readFileSync(new URL("../src/shopping/libraryView.js", import.meta.url), "utf8");
  const names = [...src.matchAll(/^ {2}(?:"[^"]+": )?\["([a-z-]+)", /gm)].map((m) => m[1]);
  assert.ok(names.length > 80);
  assert.deepEqual(names.filter((n) => !PICS[n]), []);
  for (const g of PRODUCT_GROUPS) assert.ok(PICS[pictureOf({ category: g.id })], g.id);
});

test("costumbre: solo avisa que toca con tres compras o más", () => {
  const products = [{ id: "a", name: "Leche", price: 5 }, { id: "b", name: "Arroz", price: 3 }];
  const history = [
    buy("2026-12-05", [{ productId: "a", name: "Leche", price: 4, qty: 2 }]),
    buy("2026-12-12", [{ productId: "a", name: "Leche", price: 4.5, qty: 1 }, { productId: "b", name: "Arroz", price: 3, qty: 1 }]),
    buy("2026-12-19", [{ name: "leche", price: 5, qty: 1 }], "Frutería"),
    buy("2026-12-19", [{ productId: "a", name: "Leche", price: 5, qty: 1 }], "Frutería"),
  ];
  const s = libraryStats(products, history, { now });
  assert.equal(s.get("a").due, true);
  assert.equal(s.get("a").intervalDays, 7);
  assert.equal(s.get("a").spent, 22.5);
  assert.deepEqual(s.get("a").stores.map((x) => [x.name, x.price]), [["Mass", 4.5], ["Frutería", 5]]);
  assert.equal(s.get("b").due, false);
  assert.equal(s.get("b").intervalDays, null);
});

test("precio: subió hace poco, y no compara entre tamaños distintos", () => {
  const p = { name: "Azúcar", price: 4, history: [{ price: 3.5, date: "2026-12-20" }] };
  assert.deepEqual(lastPriceChange(p, { now }), { from: 3.5, to: 4, percent: 14, days: 6 });
  assert.equal(wentUp(p, { now }), true);
  assert.equal(wentUp({ ...p, price: 3 }, { now }), false);
  assert.equal(lastPriceChange({ ...p, versions: [{ id: "x", brand: "A" }, { id: "y", brand: "B" }] }, { now }), null);
});

test("por ordenar: códigos de boleta, sin precio o sin grupo", () => {
  assert.ok(oddName("VALLEBEXT650"));
  assert.ok(oddName("NU P B N 4"));
  assert.ok(!oddName("Coca-Cola"));
  assert.ok(!oddName("SAL"));
  assert.deepEqual(reviewReasons({ name: "Pan", price: 0, category: "Pan" }), ["Sin precio", "Sin grupo"]);
});

test("buscar sin tildes, por marca y por el nombre viejo", () => {
  const list = [{ id: "1", name: "Limón", category: "Frutas" }, { id: "2", name: "Leche", versions: [{ id: "v", brand: "Laive" }], aka: ["Lechecita"] }, { id: "3", name: "Raro", category: "Pan" }];
  assert.deepEqual(selectProducts(list, { q: "limon" }).map((p) => p.id), ["1"]);
  assert.deepEqual(selectProducts(list, { q: "laive leche" }).map((p) => p.id), ["2"]);
  assert.deepEqual(selectProducts(list, { cat: "Otros" }).map((p) => p.id), ["2", "3"]);
  assert.deepEqual(groupSections(list).map((g) => [g.id, g.products.length]), [["Frutas", 1], ["Otros", 2]]);
});

test("formulario: marca y tamaño crean la primera versión y se corrigen después", () => {
  const p = { id: "a", name: "Leche", price: 4.9, unit: null, history: [], versions: [] };
  applyForm(p, { ...formValues(p), brand: "Gloria", size: { n: 400, u: "g" }, price: "5.2", category: "Lácteos y huevos" }, { buys: 4 });
  assert.equal(versionLabel(usualVersion(p)), "Gloria 400 g");
  assert.equal(usualVersion(p).bought, 4);
  assert.equal(p.price, 5.2);
  assert.deepEqual(p.history.map((h) => h.price), [4.9]);
  applyForm(p, { ...formValues(p), brand: "Laive", size: { n: 1000, u: "ml" }, price: "6" });
  assert.equal(liveVersions(p).length, 1);
  assert.equal(versionLabel(usualVersion(p)), "Laive 1 L");
  assert.deepEqual(p.history.map((h) => h.price), [4.9, 5.2]);
  applyForm(p, { ...formValues(p), brand: "", size: null });
  assert.equal(liveVersions(p).length, 0);
  assert.equal(p.price, 6);
});

test("formulario: con varios tipos solo cambia el precio de la de siempre", () => {
  const p = { id: "a", name: "Pepsi", price: 3, unit: "u", history: [], versions: [{ id: "x", brand: "", size: { n: 500, u: "ml" }, price: 3, bought: 5, history: [] }, { id: "y", brand: "", size: { n: 2000, u: "ml" }, price: 6, bought: 1, history: [] }] };
  applyForm(p, { ...formValues(p), brand: undefined, price: 3.5 });
  assert.deepEqual(p.versions.map((v) => [v.price, v.size.n]), [[3.5, 500], [6, 2000]]);
  assert.equal(p.price, 3.5);
});

test("formulario: recuerda el nombre de la boleta y pasa los cambios al inventario", () => {
  const p = { id: "a", name: "VALLEBEXT650", price: 2.7, unit: "kg" };
  const inventory = [{ productId: "a", name: "VALLEBEXT650", unit: "kg" }, { productId: "b", name: "Otro" }];
  applyForm(p, { ...formValues(p), name: "Bebida Valle", kind: "loose" }, { inventory });
  assert.deepEqual(p.aka, ["VALLEBEXT650"]);
  assert.equal(p.unit, "u");
  assert.equal(p.loose, true);
  assert.equal(inventory[0].name, "Bebida Valle");
  assert.equal(inventory[1].name, "Otro");
  assert.equal(applyForm(p, { ...formValues(p), name: " " }), null);
});

test("hace cuánto", () => {
  assert.deepEqual([0, 1, 5, 21, 90].map(agoText), ["hoy", "ayer", "hace 5 días", "hace 3 semanas", "hace 3 meses"]);
});
