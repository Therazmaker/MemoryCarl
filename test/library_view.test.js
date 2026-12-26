import test from "node:test";
import assert from "node:assert/strict";
import { pictureOf, libraryStats, lastPriceChange, wentUp, oddName, reviewReasons, selectProducts, groupSections, applyForm, formValues, agoText, purchasesWithoutKg, fixPurchases, maybeByKilo, pricePoints, chartsPaid, solesAsKilos } from "../src/shopping/libraryView.js";
import { PICS } from "../src/shopping/productIconData.js";
import { PRODUCT_GROUPS } from "../src/shopping/productGroups.js";
import { analyzeList, parseListText, learnRhythm } from "../src/shopping/basketEngine.js";
import { liveVersions, versionLabel, usualVersion, unitPriceAt, learnPurchase, storeKey, untaggedGroups, assignPurchases, versionOfPurchase } from "../src/shopping/productVersions.js";
import { readFileSync } from "node:fs";

const now = new Date("2026-12-26T12:00:00");
const buy = (date, items, store = "Mass") => ({ date, store, items });

test("dibujos: por el nombre, y si no lo reconoce por el grupo", () => {
  assert.equal(pictureOf({ name: "Jugo de maracuyá" }), "beverage-box");
  assert.equal(pictureOf({ name: "Limón" }), "lemon");
  assert.equal(pictureOf({ name: "Tomate" }), "tomato");
  assert.equal(pictureOf({ name: "Salchichas" }), "hot-dog");
  assert.equal(pictureOf({ name: "Doña Gusta" }), "salt");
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

test("por kilo: el limón anotado con el total queda con su precio por kilo y sus pesos", () => {
  const p = { id: "l", name: "Limón", price: 1.55, category: "Frutas", unit: null, history: [{ price: 2.36, date: "2026-12-13" }] };
  assert.equal(maybeByKilo(p), true);
  applyForm(p, { ...formValues(p), kind: "kg", price: "5", store: "Frutería", storePrices: [{ store: "Mass", price: 6.2 }, { store: "Tambo", price: 0 }] });
  assert.equal(p.price, 5);
  assert.equal(unitPriceAt(p, null, "fruteria"), 5);
  assert.equal(unitPriceAt(p, null, "Mass"), 6.2);
  assert.equal(unitPriceAt(p, null, "Tambo"), 5);
  assert.equal(maybeByKilo(p), false);
  // El total de antes no se compara con el kilo de ahora
  assert.equal(lastPriceChange(p), null);
  assert.equal(pricePoints(p).length, 1);
  const history = [
    { id: "a", date: "2026-12-26", store: "Frutería", items: [{ productId: "z", name: "Otro", price: 9, qty: 1 }, { productId: "l", name: "Limón", price: 1.55, qty: 1 }] },
    { id: "b", date: "2026-12-13", store: "Mass", items: [{ productId: "l", name: "Limón", price: 1.24, qty: 1 }] },
    { id: "c", date: "2026-12-01", store: "", items: [{ productId: "l", name: "Limón", price: 1, qty: 2 }] },
  ];
  const rows = purchasesWithoutKg(p, history);
  assert.deepEqual(rows.map((r) => [r.key, r.paid]), [["a|1", 1.55], ["b|0", 1.24], ["c|0", 2]]);
  assert.equal(fixPurchases(p, rows, new Map([["c|0", 0.5]])), 3);
  const [a, b, c] = [history[0].items[1], history[1].items[0], history[2].items[0]];
  assert.deepEqual([a.price, a.qty, a.weight_g, a.weightEstimated], [1.55, 1, 310, true]);
  assert.equal(b.weight_g, 200);
  assert.deepEqual([c.price, c.qty, c.weight_g, c.pricePerKg, c.weightEstimated], [2, 1, 500, 4, undefined]);
  assert.equal(purchasesWithoutKg(p, history).length, 0);
  assert.equal(history[0].items[0].weight_g, undefined);
});

test("por kilo: La Canasta calcula el peso con el precio de esa tienda y aprende el nuevo", () => {
  const p = { id: "l", name: "Limón", price: 5, unit: "kg", history: [], stores: { [storeKey("Mass")]: { name: "Mass", price: 6.2, date: "2026-12-01" } } };
  const at = (store) => analyzeList(parseListText("limón 1.55"), { products: [p], store }).items[0];
  assert.equal(at("Mass").qty, 0.25);
  assert.equal(at("Frutería").qty, 0.31);
  learnPurchase(p, { price: 5.5, store: "Mass", date: "2026-12-27" });
  assert.equal(unitPriceAt(p, null, "Mass"), 5.5);
  assert.equal(p.price, 5.5);
});

test("por kilo: el ritmo cuenta kilos aunque la compra vieja solo tenga el total", () => {
  const p = { id: "l", name: "Limón", price: 5, unit: "kg" };
  const r = learnRhythm([{ date: "2026-12-26", items: [{ productId: "l", name: "Limón", price: 1.55, qty: 1 }] }], { products: [p], now });
  assert.equal(r.get("p:l").avgQty, 0.31);
});

test("por kilo: el gráfico muestra lo pagado cada vez y los totales viejos no pasan por precio del kilo", () => {
  // Pasó a kilo sin que quedara la fecha del cambio: el historial guarda los totales
  const p = { id: "l", name: "Limón", price: 5, unit: "kg", category: "Frutas", history: [{ price: 0.68, date: "2026-11-17T00:00:00Z" }, { price: 4.5, date: "2026-12-01T00:00:00Z" }, { price: 1.55, date: "2026-12-26T00:00:00Z" }] };
  const line = (price, more = {}) => ({ productId: "l", name: "Limón", price, qty: 1, ...more });
  const history = [
    { id: "c", date: "2026-12-26", store: "Frutería", items: [line(1.55, { weight_g: 310, pricePerKg: 5, weightEstimated: true })] },
    { id: "b", date: "2026-12-13", store: "", items: [line(2, { weight_g: 400, pricePerKg: 5 }), line(1, { weight_g: 200, pricePerKg: 5 })] },
    { id: "a", date: "2026-11-13", store: "Frutería", items: [line(0.68)] },
  ];
  const s = libraryStats([p], history, { now: new Date("2026-12-26T20:00:00Z") }).get("l");
  assert.deepEqual(s.paid, [
    { date: "2026-11-13", paid: 0.68, estimated: false, kg: 0 },
    { date: "2026-12-13", paid: 3, estimated: false, kg: 0.6 },
    { date: "2026-12-26", paid: 1.55, estimated: true, kg: 0.31 },
  ]);
  assert.equal(chartsPaid(p), true);
  assert.equal(chartsPaid({ name: "Arroz", unit: "u" }), false);
  assert.deepEqual(pricePoints(p, s).map((x) => x.price), [4.5, 5]);
  assert.equal(lastPriceChange(p, s).from, 4.5);
});

test("por kilo: los soles escritos en el lugar de los kilos se reconocen y se corrigen", () => {
  const p = { id: "v", name: "Vainita", price: 14, unit: "kg", history: [] };
  const line = (price, more) => ({ productId: "v", name: "Vainita", price, qty: 1, unit: "g", ...more });
  const history = [
    { id: "a", date: "2026-12-26", store: "Frutería", items: [line(2.8, { weight_g: 2800, pricePerKg: 1 })] },
    { id: "b", date: "2026-12-20", store: "Frutería", items: [line(3, { weight_g: 250, pricePerKg: 12 })] },
    { id: "c", date: "2026-12-10", store: "Frutería", items: [line(1.4)] },
  ];
  assert.deepEqual(libraryStats([p], history).get("v").stores.map((s) => s.price), [12]);
  const [g] = solesAsKilos([p, { id: "b1", name: "Barato", price: 1, unit: "kg" }], history);
  assert.deepEqual(g.rows.map((r) => [r.key, Math.round(r.kg * 1000)]), [["a|0", 200]]);
  assert.equal(fixPurchases(p, g.rows), 1);
  assert.deepEqual([history[0].items[0].price, history[0].items[0].weight_g, history[0].items[0].pricePerKg, history[0].items[0].weightEstimated], [2.8, 200, 14, true]);
  assert.equal(history[1].items[0].weight_g, 250);
  assert.equal(solesAsKilos([p], history).length, 0);
  // Y si en el formulario se vuelve a escribir lo pagado, no se toma como peso
  fixPurchases(p, purchasesWithoutKg(p, history), new Map([["c|0", 1.4]]));
  assert.equal(history[2].items[0].weight_g, 100);
});

test("tamaños: la de otro tamaño no sale como más barata y las compras viejas se reparten", () => {
  const p = { id: "g", name: "Gaseosa", price: 5.5, unit: "u", history: [{ price: 3.8, date: "2026-11-17T00:00:00Z" }], versions: [{ id: "v_2l", brand: "Marca", size: { n: 2000, u: "ml" }, price: 5.5, bought: 6, history: [], lastDate: "" }] };
  const buy = (id, date, store, price) => ({ id, date, store, items: [{ productId: "g", name: "Gaseosa", price, qty: 1 }] });
  const history = [buy("1", "2026-11-13", "Frutería", 5.5), buy("2", "2026-11-14", "", 5.5), buy("3", "2026-11-17", "Oficina", 3.8), buy("4", "2026-11-18", "", 3.8), buy("5", "2026-12-20", "Oficina", 4), buy("6", "2026-12-26", "Frutería", 6)];
  let s = libraryStats([p], history).get("g");
  assert.equal(s.unclear, 3);
  assert.deepEqual(s.stores, []);
  assert.deepEqual(s.byVersion.get("v_2l").stores.map((x) => [x.name, x.price]), [["Frutería", 6]]);
  assert.equal(lastPriceChange(p), null);

  const groups = untaggedGroups(p, history);
  assert.deepEqual(groups.map((g) => [g.price, g.store, g.rows.length, g.guess]), [[6, "Frutería", 1, "v_2l"], [5.5, "Frutería", 1, "v_2l"], [5.5, "", 1, "v_2l"], [4, "Oficina", 1, ""], [3.8, "Oficina", 1, ""], [3.8, "", 1, ""]]);
  const small = { brand: "Marca", size: { n: 500, u: "ml" } };
  assert.equal(assignPurchases(p, groups.slice(1).map((g) => ({ rows: g.rows, ...(g.guess ? { versionId: g.guess } : small) })), history), 5);
  const v = p.versions[1];
  assert.deepEqual([p.versions.length, v.price, v.bought, v.lastDate, v.stores.oficina.price, v.history.map((h) => h.price)], [2, 4, 3, "2026-12-20", 4, [3.8]]);
  assert.deepEqual([p.versions[0].price, p.versions[0].bought], [5.5, 3]);
  assert.equal(history[2].items[0].price, 3.8);
  s = libraryStats([p], history).get("g");
  assert.equal(s.unclear, 0);
  assert.deepEqual(s.byVersion.get(v.id).prices.map((x) => x.price), [3.8, 3.8, 4]);
  assert.equal(untaggedGroups(p, history).length, 1);
  // La próxima en la oficina ya se reconoce sola
  assert.equal(versionOfPurchase(p, { productId: "g", price: 4, qty: 1 }, "Oficina").id, v.id);
});
