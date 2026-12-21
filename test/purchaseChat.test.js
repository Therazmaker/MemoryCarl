/**
 * purchaseChat.test.js — 🛒 Chat de compras en Finanzas: productos, categorías y cuándo/dónde por la bitácora
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  parseItemLine, localParsePurchase, localCategory, storeFromText, guessPurchaseMoment, buildPurchasePrompt,
  parsePurchaseReply, resolveMoment, splitByCategory, splitByItem, allocate, itemsSummary, movementItemLines, learnCategory, localParts,
} from "../src/finance/purchaseChat.js";

const CATS = ["Alimentos", "Transporte", "Hogar", "Ocio", "Salud", "Ropa", "Mascotas", "Otros"].map((n) => ({ id: n, name: n, icon: "·" }));
const NOW = new Date(2026, 11, 16, 15, 0).getTime();
const H = 3600000;

test("Entiende una línea con cantidad, unidad y precio", () => {
  assert.deepEqual(parseItemLine("2 leches gloria 8.40"), { name: "Leches gloria", qty: 2, unit: "", price: 8.4 });
  assert.deepEqual(parseItemLine("1 kg de pollo a 12"), { name: "Pollo", qty: 1, unit: "kg", price: 12 });
  assert.deepEqual(parseItemLine("detergente Ariel S/ 15"), { name: "Detergente Ariel", qty: 1, unit: "", price: 15 });
  assert.deepEqual(parseItemLine("tres panes"), { name: "Panes", qty: 3, unit: "", price: null });
  assert.deepEqual(parseItemLine("huevos x 15"), { name: "Huevos", qty: 15, unit: "", price: null });
});

test("Sin IA separa productos y les pone categoría de Finanzas", () => {
  const r = localParsePurchase("compré 2 leches gloria 8.40, 1 kg de pollo 12 y detergente Ariel 15 en Tottus", CATS);
  assert.equal(r.items.length, 3);
  assert.deepEqual(r.items.map((i) => i.category), ["Alimentos", "Alimentos", "Hogar"]);
  assert.equal(r.where, "Tottus");
  assert.equal(localCategory("comida para perro ricocan", CATS), "Mascotas");
  assert.equal(localCategory("cable usb", CATS), "Otros");
  assert.equal(localCategory("cable usb", CATS, learnCategory({}, "Cable USB", "Hogar")), "Hogar");
});

test("Lugares de compra; «el metro» es el Metropolitano, no la tienda", () => {
  assert.equal(storeFromText("comprando en plaza vea"), "Plaza Vea");
  assert.equal(storeFromText("fui al mercadito"), "Mercado");
  assert.equal(storeFromText("compré en metro"), "Metro");
  assert.equal(storeFromText("en el metro"), null);
  assert.equal(storeFromText("llegué a casa"), null);
});

test("La bitácora dice cuándo y dónde fue la compra", () => {
  const journal = [
    { id: "a", ts: NOW - 5 * H, text: "en el Metropolitano", kind: "now" },
    { id: "b", ts: NOW - 3 * H, text: "comprando en Tottus", kind: "now" },
    { id: "c", ts: NOW - 2 * H, text: "llegué a casa", kind: "now" },
    { id: "d", ts: NOW - 40 * H, text: "fui al mercado", kind: "now" },
  ];
  const g = guessPurchaseMoment(journal, [{ name: "Pollo" }], NOW);
  assert.equal(g.entry.id, "b");
  assert.equal(g.store, "Tottus");
  // Nombrar el producto también cuenta
  const j2 = [{ id: "x", ts: NOW - H, text: "pasé por pan", kind: "now" }];
  assert.equal(guessPurchaseMoment(j2, [{ name: "Pan" }], NOW), null); // «pan» tiene 3 letras: muy corto para fiarse
  const j3 = [{ id: "y", ts: NOW - H, text: "salí por las galletas", kind: "now" }];
  assert.equal(guessPurchaseMoment(j3, [{ name: "Galletas Oreo" }], NOW).entry.id, "y");
  const m = resolveMoment({ items: [{ name: "Pollo" }], where: null, when: null, journalId: null }, journal, NOW);
  assert.equal(m.from, "bitacora");
  assert.equal(m.ts, NOW - 3 * H);
  assert.equal(m.store, "Tottus");
  assert.equal(resolveMoment({ items: [], journalId: null }, [], NOW).from, "ahora");
});

test("Haiku: prompt con categorías y bitácora; respuesta validada", () => {
  const journal = [{ id: "jr_1", ts: NOW - 2 * H, text: "en el mercado", kind: "now" }];
  const p = buildPurchasePrompt({ text: "pollo 12", categories: CATS, journal, now: NOW });
  assert.match(p.system, /Alimentos, Transporte, Hogar/);
  assert.match(p.user, /jr_1 · 2026-12-16 13:00 · en el mercado/);
  const raw = 'ok {"items":[{"name":"Pollo","qty":1,"unit":"kg","price":12,"category":"alimentos"},{"name":"Lejía","qty":1,"unit":"","price":null,"category":"Limpieza"}],"total":null,"where":"Mercado","when":null,"journalId":"jr_1"}';
  const r = parsePurchaseReply(raw, { categories: CATS, journal, now: NOW });
  assert.deepEqual(r.items.map((i) => i.category), ["Alimentos", "Hogar"]); // «Limpieza» no existe en Finanzas: la lejía va a Hogar
  assert.equal(r.journalId, "jr_1");
  assert.equal(r.where, "Mercado");
  // Ids inventados y fechas futuras no pasan
  const bad = parsePurchaseReply('{"items":[{"name":"Pan"}],"journalId":"nope","when":"2027-01-01T10:00"}', { categories: CATS, journal, now: NOW });
  assert.equal(bad.journalId, null);
  assert.equal(bad.when, null);
  const ayer = parsePurchaseReply('{"items":[{"name":"Pan"}],"when":"2026-12-15T18:30"}', { categories: CATS, journal, now: NOW });
  assert.equal(localParts(ayer.when).time, "18:30");
  // Lo corregido por José gana sobre lo que diga Haiku
  const fixed = parsePurchaseReply('{"items":[{"name":"Cable USB","category":"Ocio"}]}', { categories: CATS, learned: { "cable usb": "Hogar" }, now: NOW });
  assert.equal(fixed.items[0].category, "Hogar");
  assert.equal(parsePurchaseReply("no sé", {}), null);
});

test("Reparte el monto y arma un movimiento por categoría", () => {
  assert.deepEqual(allocate([{ price: 10 }, { price: 30 }], 40), [10, 30]);
  assert.deepEqual(allocate([{ price: 10 }, { price: 30 }], 20), [5, 15]);
  assert.deepEqual(allocate([{ price: 10 }, { price: null }, { price: null }], 20), [10, 5, 5]);
  assert.deepEqual(allocate([{ price: null }, { price: null }, { price: null }], 10), [3.34, 3.33, 3.33]);
  const items = [
    { name: "Leche", qty: 2, price: 8.4, category: "Alimentos" },
    { name: "Pollo", qty: 1, unit: "kg", price: 12, category: "Alimentos" },
    { name: "Detergente", qty: 1, price: 15, category: "Hogar" },
  ];
  const g = splitByCategory(items, 35.4);
  assert.equal(g.length, 2);
  assert.equal(g[0].category, "Alimentos");
  assert.equal(g[0].amount, 20.4);
  assert.equal(g[0].name, "Leche ×2, Pollo");
  assert.equal(g[1].amount, 15);
  assert.equal(itemsSummary(Array.from({ length: 12 }, (_, i) => ({ name: `Producto ${i}` })), 30), "Producto 0, Producto 1 +10");
});

test("Semana ve cada producto del movimiento", () => {
  const e = { amount: 20.4, items: [{ name: "Leche", amount: 8.4 }, { name: "Pollo", amount: 12 }] };
  assert.deepEqual(movementItemLines(e), [{ name: "Leche", amount: 8.4 }, { name: "Pollo", amount: 12 }]);
  // Si editaron el monto después, se reparte en proporción
  assert.deepEqual(movementItemLines({ ...e, amount: 10.2 }).map((x) => x.amount), [4.2, 6]);
  assert.equal(movementItemLines({ amount: 5, note: "taxi" }), null);
});

test("Desde Finanzas, cada producto es su propio movimiento", () => {
  const items = [
    { name: "Leche", qty: 2, price: 8.4, category: "Alimentos" },
    { name: "Pollo", qty: 1, unit: "kg", price: 12, category: "Alimentos" },
    { name: "Detergente", qty: 1, price: null, category: "Hogar" },
  ];
  const m = splitByItem(items, 35.4);
  assert.equal(m.length, 3);
  assert.deepEqual(m.map((x) => [x.name, x.category, x.amount]), [["2 Leche", "Alimentos", 8.4], ["1 kg Pollo", "Alimentos", 12], ["Detergente", "Hogar", 15]]);
  assert.equal(m[2].items.length, 1);
  assert.deepEqual(movementItemLines({ amount: m[1].amount, items: m[1].items }), [{ name: "Pollo", amount: 12 }]);
});

test("sin precio: lo saca de la biblioteca (por kg × peso, o precio de uno × cuántos)", async () => {
  const { fillPricesFromLibrary, localParsePurchase } = await import("../src/finance/purchaseChat.js");
  const products = [{ id: "pa", name: "Pan de aceitunas", price: 40, unit: "kg" }, { id: "l", name: "Leche Gloria", price: 4.5 }];
  const cats = [{ name: "Alimentos" }, { name: "Otros" }];
  const items = fillPricesFromLibrary(localParsePurchase("Pan de aceitunas 150g, 2 leche gloria, pan de aceitunas 150g 7", cats).items, products);
  assert.equal(items[0].name, "Pan de aceitunas");
  assert.equal(items[0].price, 6);
  assert.equal(items[1].price, 9);
  assert.equal(items[2].price, 7); // lo escrito manda
  // Por kg sin peso: no adivina
  assert.equal(fillPricesFromLibrary([{ name: "Pan de aceitunas", qty: 1, unit: "", price: null }], products)[0].price, null);
});
