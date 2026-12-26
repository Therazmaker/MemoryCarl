/**
 * pieces_stock.test.js — paquetes que traen varias piezas y cuántas quedan (datos inventados)
 */
import test from "node:test";
import assert from "node:assert/strict";
import { takePieces, setPieces, piecesIn, piecePrice, upsertVersion, joinProducts, splitVersion, mergeVersions } from "../src/shopping/productVersions.js";
import { parseListText, analyzeList } from "../src/shopping/basketEngine.js";
import { readReceipt } from "../src/shopping/receiptReader.js";
import { localParsePurchase, tagVersions, learnFromChat, splitByItem } from "../src/finance/purchaseChat.js";
import { applyPortions, markPieces, missingSizes, costOf, editCost } from "../src/shopping/portions.js";
import { addEaten, mergeEaten, looksLikeEaten, removeEaten } from "../src/shopping/eatenLog.js";
import { buildBreakdownContext } from "../src/shopping/homeRecipes.js";
import { formValues, applyForm } from "../src/shopping/libraryView.js";
import { stockBook, setLeft, leftText } from "../src/shopping/stock.js";

const fish = () => {
  const p = { id: "f", name: "Pescado", price: 15, unit: "u", category: "Pescados y mariscos" };
  const v = upsertVersion(p, { size: "500 g", price: 15 });
  v.bought = 1;
  setPieces(p, 5);
  return p;
};
const eat = (log, date, qty, name = "Pescado", extra = {}) => addEaten(log, { date, dishes: [{ name: "Pescado frito", mealType: "almuerzo", portions: 2, ingredients: [{ name, qty, cost: 3 }], ...extra }] }).log;
const buy = (date, items) => ({ id: date, date, items });
const pack = (date, more = {}) => buy(date, [{ name: "Pescado", productId: "f", qty: 1, price: 15, ...more }]);

test("lee cuántas piezas trae sin confundirlo con cuántos paquetes", () => {
  assert.deepEqual(takePieces("Pescado 500 g (5 piezas)"), { text: "Pescado 500 g", pieces: 5 });
  assert.deepEqual(takePieces("tilapia 500g, trae 5 filetes"), { text: "tilapia 500g", pieces: 5 });
  assert.equal(takePieces("3 filetes de pollo").pieces, 0);
  const [it, ...rest] = parseListText("pescado 500 g, trae 5 piezas, 15 soles");
  assert.equal(rest.length, 0);
  assert.deepEqual([it.name, it.piecesIn, it.price], ["Pescado", 5, 15]);
  assert.equal(parseListText("pan, 3 filetes de pollo").length, 2);
  const row = readReceipt("Pescado 500g 5 piezas (x2) - S/ 30.00\nArroz 1kg - S/ 4.00\nSal 1kg - S/ 2.00\nTOTAL: S/ 36.00").items[0];
  assert.deepEqual([row.name, row.qty, row.piecesIn, row.paid, row.size.n], ["Pescado", 2, 5, 30, 500]);
});

test("un paquete pesa 500 g y trae 5 piezas: cada una S/ 3 y 100 g", () => {
  const p = fish();
  assert.deepEqual([piecesIn(p), piecePrice(p), costOf(p, 1, "u"), costOf(p, 100, "g")], [5, 3, 3, 3]);
  const kilo = { id: "k", name: "Bonito", price: 20, unit: "kg" };
  setPieces(kilo, 4, { grams: 1000 });
  assert.deepEqual([costOf(kilo, 1, "u"), piecesIn(kilo)], [5, 0]);
});

test("las piezas sobreviven a unir, separar y sincronizar", () => {
  const state = { products: [{ id: "a", name: "Pescado", price: 15, unit: "u" }, { id: "b", name: "Tilapia", price: 14, unit: "u", pieces: 6 }], shoppingHistory: [] };
  const a = joinProducts(state, "a", "b", { drop: { brand: "Tilapia" }, keep: { brand: "Otro" } });
  const v = a.versions.find((x) => x.brand === "Tilapia");
  assert.equal(v.pieces, 6);
  assert.equal(splitVersion(state, "a", v.id, "n").pieces, 6);
  assert.equal(mergeVersions([{ id: "x", at: "1" }], [{ id: "x", at: "2", pieces: 5 }])[0].pieces, 5);
});

test("«usamos una pieza de pescado» manda sobre los gramos de la IA", () => {
  assert.ok(looksLikeEaten("usamos una pieza de pescado", { hour: 10 }));
  const dishes = [{ name: "Pescado frito", portions: 2, ingredients: [{ name: "Filete de pescado", qty: "400 g", cost: 12, kind: "base" }, { name: "Aceite", qty: "20 ml", cost: 0.3, kind: "aceite" }] }];
  const [d] = markPieces(dishes, "Hoy almorzamos pescado frito, usamos una pieza del paquete de pescado", { products: [fish()] });
  // En la biblioteca se llama distinto: es el pescado que se compró último
  const others = [{ id: "t", name: "Filete de tilapia", category: "Pescados y mariscos" }, { id: "j", name: "Jurel", category: "Pescados y mariscos" }];
  const bought = [buy("2026-12-01", [{ productId: "j" }]), buy("2026-12-20", [{ productId: "t" }])];
  assert.equal(markPieces([{ name: "Pescado", ingredients: [{ name: "Pescado", qty: "300 g" }] }], "usamos una pieza de pescado", { products: others, purchases: bought })[0].ingredients[0].name, "Filete de tilapia");
  const said = markPieces([{ name: "Pescado", ingredients: [{ name: "Aceite", qty: "20 ml" }, { name: "Pescado", qty: "300 g" }] }], "usamos dos filetes de tilapia", { products: others, purchases: bought })[0].ingredients;
  assert.deepEqual(said.map((i) => [i.name, i.qty]), [["Aceite", "20 ml"], ["Filete de tilapia", "2 u"]]);
  assert.deepEqual([d.ingredients[0].qty, d.ingredients[0].piece, d.ingredients[1].qty], ["1 u", true, "20 ml"]);
  assert.equal(applyPortions(d, { products: [fish()] }).ingredients[0].cost, 3);
  assert.deepEqual(missingSizes([d], [fish()]), []);
  const plain = { id: "f", name: "Pescado", price: 15, unit: "u" };
  assert.deepEqual(missingSizes([d], [plain]), [{ id: "f", name: "Pescado", units: true, pieces: true }]);
  // Por kilo se pregunta por la última compra, que ya se sabe cuánto pesó
  const kilo = { id: "f", name: "Pescado", price: 20, unit: "kg" };
  assert.deepEqual(missingSizes([d], [kilo]), []);
  assert.equal(missingSizes([d], [kilo], [pack("2026-12-20", { weight_g: 1000 })])[0].grams, 1000);
  // El costo escrito a mano no se pisa
  d.ingredients[0].cost = 2; editCost(d, 0);
  assert.equal(applyPortions(d, { products: [fish()] }).ingredients[0].cost, 2);
});

test("la IA sabe cuánto cuesta cada pieza", () => {
  assert.deepEqual(buildBreakdownContext({ text: "x", products: [fish()] }).biblioteca, ["Pescado: S/ 15 el paquete de 500 g con 5 piezas (S/ 3 cada pieza)"]);
});

test("quedan 4 de 5, y al borrar la comida vuelven a ser 5", () => {
  const p = fish();
  const of = (log, purchases = [pack("2026-12-24")]) => stockBook({ log, products: [p], purchases, today: "2026-12-26" }).of(p);
  const log = eat(null, "2026-12-25", "1 u");
  assert.equal(leftText(of(log)), "quedan 4 de 5");
  assert.equal(of(removeEaten(log, log.entries[0].id)).left, 5);
  assert.equal(of(eat(log, "2026-12-26", "200 g")).left, 2); // 200 g son dos piezas
  assert.equal(of(eat(log, "2026-12-26", "1 u", "Pescado", { leftover: true })).left, 4);
  assert.equal(of(eat(log, "2026-12-26", "1 u", "Pescado", { place: "calle" })).left, 4);
  assert.equal(of(null, []), null);
  const out = of(eat(log, "2026-12-26", "7 u"));
  assert.deepEqual([out.left, out.over, leftText(out)], [0, true, "se acabó"]);
});

test("otra compra suma lo que quedaba solo si se venía contando", () => {
  const p = fish();
  const of = (log, days) => stockBook({ log, products: [p], purchases: days.map((d) => pack(d)), today: "2026-12-26" }).of(p);
  assert.equal(of(eat(null, "2026-12-15", "1 u"), ["2026-12-14", "2026-12-24"]).left, 9);
  assert.equal(of(null, ["2026-12-10", "2026-12-17", "2026-12-24"]).left, 5);
  assert.equal(of(null, ["2026-12-10"]).sure, false);
});

test("corregir a mano manda y se sigue contando desde ahí", () => {
  const p = fish();
  const purchases = [pack("2026-12-24")];
  const book = (log, more = []) => stockBook({ log, products: [p], purchases: [...purchases, ...more], today: "2026-12-27" });
  let log = eat(null, "2026-12-26", "1 u");
  log = setLeft(log, p, 2, { book: book(log), today: "2026-12-26", now: 5 });
  assert.equal(book(log).of(p).left, 2);
  // Lo que se anota después, aunque sea ese mismo día, sí descuenta
  const later = addEaten(log, { date: "2026-12-26", dishes: [{ name: "Ceviche", mealType: "cena", ingredients: [{ name: "Pescado", qty: "1 u" }] }] }).log;
  assert.equal(book(later).of(p).left, 1);
  assert.equal(book(log, [pack("2026-12-27")]).of(p).left, 7);
  // En la nube gana la corrección más nueva
  const other = setLeft(log, p, 3, { book: book(log), today: "2026-12-26", now: 9 });
  assert.equal(mergeEaten(log, other).stock.f.left, 3);
  assert.equal(mergeEaten(other, log).changed, false);
});

test("huevos x12 y pan suelto también se cuentan", () => {
  const egg = { id: "h", name: "Huevo", price: 7.2, unit: "u" };
  upsertVersion(egg, { size: "12 u", price: 7.2 }).bought = 1;
  const bread = { id: "p", name: "Pan", price: 0.3, unit: "u", loose: true };
  const log = addEaten(null, { date: "2026-12-25", dishes: [{ name: "Huevos con pan", mealType: "desayuno", ingredients: [{ name: "Huevo", qty: "5 u" }, { name: "Pan", qty: "4 u" }] }] }).log;
  const b = stockBook({ log, products: [egg, bread], today: "2026-12-25", purchases: [buy("2026-12-25", [{ productId: "h", name: "Huevo", qty: 1, price: 7.2 }, { productId: "p", name: "Pan", qty: 1, price: 3, pieces: 10 }])] });
  assert.deepEqual([leftText(b.of(egg)), leftText(b.of(bread))], ["quedan 7 de 12", "quedan 6 de 10"]);
});

test("Chat de compras: pone el total y las piezas, y queda en el movimiento", () => {
  const products = [{ id: "f", name: "Pescado", price: 15, unit: "u" }];
  let { items } = localParsePurchase("pescado, trae 5 piezas, 15 soles", ["Alimentos"]);
  items = tagVersions(items, products, "Mercado");
  assert.deepEqual([items.length, items[0].piecesIn, items[0].price], [1, 5, 15]);
  assert.equal(learnFromChat(items, products, {}), 1);
  assert.equal(products[0].pieces, 5);
  assert.equal(splitByItem(items, 15)[0].items[0].units, 5);
});

test("en lo suelto las piezas son cuántas llevó", () => {
  const products = [{ id: "p", name: "Empanada", price: 3, unit: "u", loose: true }];
  const [it] = analyzeList(parseListText("5 piezas de empanada 15 soles"), { products }).items;
  assert.deepEqual([it.loose, it.pieces, it.paid, it.upp, it.piecesIn], [true, 5, 15, 3, undefined]);
});

test("formulario de la biblioteca: guarda las piezas, y por kilo lo que pesa cada una", () => {
  const p = fish();
  assert.equal(formValues(p).pieces, 5);
  applyForm(p, { ...formValues(p), size: { n: 500, u: "g" }, pieces: "4" });
  assert.equal(piecesIn(p), 4);
  applyForm(p, { ...formValues(p), size: { n: 500, u: "g" }, pieces: "" });
  assert.equal(piecesIn(p), 0);
  const k = { id: "k", name: "Bonito", price: 20, unit: "kg" };
  applyForm(k, { ...formValues(k), pieces: "4" }, { grams: 800 });
  assert.equal(k.pieceG, 200);
  assert.equal(formValues(k, { grams: 800 }).pieces, 4);
});
