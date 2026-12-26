import test from "node:test";
import assert from "node:assert/strict";
import { normalizeSize, sizeLabel, splitSize, resolveProduct, identify, guessVersion, learnPurchase, upsertVersion, usualVersion, liveVersions, versionLabel, joinProducts, splitVersion, repeatedProducts, mergeVersions, comparePrice, bestValue, priceAt, matchVersion, editVersion, removeVersion, withMergedIds } from "../src/shopping/productVersions.js";
import { matchProduct, parseListText, analyzeList, learnRhythm } from "../src/shopping/basketEngine.js";
import { mergeProducts } from "../src/shopping/productLibrarySync.js";
import { allPurchases, productOf } from "../src/shopping/eatenLog.js";
import { tagVersions, fillPricesFromLibrary, learnFromChat, splitByItem, itemLabel, parsePurchaseReply } from "../src/finance/purchaseChat.js";
import { brainItemsToParsed, parseBrainReply, brainContext } from "../src/shopping/basketBrain.js";

const lib = () => [
  { id: "m", name: "Mantequilla", price: 9.5, unit: "u", category: "Lácteos y huevos", history: [] },
  { id: "l", name: "Leche", price: 5, unit: "u", history: [] },
  { id: "q", name: "Queso", price: 40, unit: "kg", history: [] },
  { id: "p", name: "Pan", price: 0.3, unit: "u", loose: true, history: [] },
];
// La pepsi de Carlos: 500 ml y 2 L, con precio distinto en cada tienda
const pepsi = () => ({ id: "pe", name: "Pepsi", price: 3.5, unit: "u", history: [], versions: [
  { id: "a", brand: "", size: { n: 500, u: "ml" }, price: 2.5, bought: 5, lastDate: "2026-12-10", stores: { tambo: { name: "Tambo", price: 3.6, date: "2026-12-01" }, fruteria: { name: "Frutería", price: 2.5, date: "2026-12-10" } }, history: [] },
  { id: "b", brand: "", size: { n: 1000, u: "ml" }, price: 3.5, bought: 2, lastDate: "2026-12-09", stores: { fruteria: { name: "Frutería", price: 3.5, date: "2026-12-09" } }, history: [] },
  { id: "c", brand: "", size: { n: 2000, u: "ml" }, price: 5.5, bought: 3, lastDate: "2026-12-08", stores: { tambo: { name: "Tambo", price: 5.5, date: "2026-12-08" }, fruteria: { name: "Frutería", price: 5.5, date: "2026-12-02" } }, history: [] },
] });

test("tamaños: se leen, se escriben y se sacan del nombre", () => {
  assert.deepEqual(normalizeSize("1,5 L"), { n: 1500, u: "ml" });
  assert.equal(normalizeSize("grande"), null);
  assert.equal(sizeLabel("1 kg"), "1 kg");
  assert.deepEqual(splitSize("Mantequilla Laive 200g"), { text: "Mantequilla Laive", size: { n: 200, u: "g" } });
  assert.equal(splitSize("7 leches").size, null);
});

test("otra marca es el mismo producto; otra cosa que empieza igual, no", () => {
  const r = resolveProduct({ name: "mantequilla Laive con sal 200 g" }, lib());
  assert.equal(r.product.id, "m");
  assert.equal(r.brand, "Laive con sal");
  assert.deepEqual(r.size, { n: 200, u: "g" });
  assert.equal(resolveProduct({ name: "Leche condensada Nestlé" }, lib()).product, null);
  assert.equal(resolveProduct({ name: "Leche condensada Nestlé" }, lib()).suggest, null);
  const odd = resolveProduct({ name: "Mantequilla Serranita" }, lib());
  assert.equal(odd.product, null, "una palabra desconocida se pregunta");
  assert.equal(odd.suggest.id, "m");
  assert.equal(resolveProduct({ name: "Mantequilla Serranita", brand: "Serranita" }, lib()).product.id, "m");
  assert.equal(resolveProduct({ name: "Pan Bimbo" }, lib()).product, null, "el de bolsa no es el suelto");
});

test("producto nuevo con marca: se guarda el general", () => {
  const r = resolveProduct({ name: "Yogurt Gloria 1 L" }, lib());
  assert.equal(r.product, null);
  assert.equal(r.name, "Yogurt");
  assert.equal(r.brand, "Gloria");
});

test("la tienda y el precio dicen cuál es", () => {
  const p = pepsi();
  assert.equal(guessVersion(p, { price: 3.6, store: "Tambo" }).version.id, "a", "en Tambo 3.6 es la de 500 ml");
  assert.equal(guessVersion(p, { price: 3.6, store: "la frutería" }).version.id, "b", "en la frutería 3.6 es la de 1 L");
  assert.equal(guessVersion(p, { price: 6, store: "Tambo" }).version.id, "c", "subió de 5.5 a 6");
  assert.equal(guessVersion(p, { price: 12, store: "Tambo" }).version, null, "no calza con ninguna");
});

test("si dos quedan igual de cerca, se pregunta", () => {
  const p = pepsi();
  p.versions[0].stores.tambo.price = 3.5;
  p.versions[1].stores.tambo = { name: "Tambo", price: 3.7, date: "2026-12-10" };
  const g = guessVersion(p, { price: 3.6, store: "Tambo" });
  assert.equal(g.version, null);
  assert.equal(g.close.length, 2);
  assert.equal(identify({ name: "pepsi", price: 3.6 }, [p], { store: "Tambo" }).ask, true);
});

test("una subida en una tienda no cambia las demás", () => {
  const p = pepsi();
  learnPurchase(p, { versionId: "c", price: 6, store: "tambo", date: "2026-12-20" });
  const v = p.versions[2];
  assert.equal(priceAt(v, "Tambo"), 6);
  assert.equal(priceAt(v, "Fruteria"), 5.5);
  assert.equal(p.price, 2.5, "el precio del producto es el de la que más compran");
});

test("comprar otra marca no pisa el precio de la de siempre", () => {
  const p = lib()[0];
  learnPurchase(p, { brand: "Laive", size: "200 g", price: 9.5, date: "2026-12-01" });
  learnPurchase(p, { brand: "laive", size: "200 g", price: 9.8, date: "2026-12-08" });
  learnPurchase(p, { brand: "Gloria", size: "390 g", price: 15, date: "2026-12-15" });
  assert.equal(liveVersions(p).length, 2);
  assert.equal(versionLabel(usualVersion(p)), "Laive 200 g");
  assert.equal(p.price, 9.8);
  assert.equal(learnPurchase(p, { price: 30 }), null, "sin saber cuál, no se toca nada");
  assert.equal(p.price, 9.8);
  learnPurchase(p, { brand: "Laive", size: "200 g", price: 5, date: "2026-11-01" });
  assert.equal(p.price, 9.8, "una compra vieja no pisa el precio nuevo");
});

test("sin versiones, el precio se aprende como siempre", () => {
  const p = lib()[1];
  learnPurchase(p, { price: 5.7 });
  assert.equal(p.price, 5.7);
  assert.equal(p.history.length, 1);
  assert.equal(p.versions, undefined);
});

test("un tamaño nuevo no reemplaza al que está en el nombre", () => {
  const p = { id: "x", name: "Coca-Cola 3L", price: 11, unit: "u", history: [] };
  const r = identify({ name: "coca cola 1.5 L", price: 7 }, [p]);
  assert.equal(r.product.id, "x");
  learnPurchase(p, { size: r.size, price: 7, date: "2026-12-20", prior: 4 });
  assert.equal(p.price, 11);
  assert.equal(liveVersions(p).length, 2);
});

test("marca conocida con varios tamaños: el precio decide", () => {
  const p = { id: "l", name: "Leche", price: 4, unit: "u" };
  upsertVersion(p, { brand: "Gloria", size: "400 g", price: 4.2 });
  upsertVersion(p, { brand: "Gloria", size: "1 L", price: 6 });
  assert.equal(sizeLabel(identify({ name: "leche gloria", price: 5.9 }, [p]).version.size), "1 L");
  const no = identify({ name: "leche gloria", price: 20 }, [p]);
  assert.equal(no.version, null);
  assert.equal(no.ask, true);
  assert.equal(no.brand, "", "no crea una «Gloria» sin tamaño");
  assert.equal(matchVersion(p, { brand: "Laive" }), null);
});

test("la lista: 200g es el tamaño, no 200 mantequillas", () => {
  const products = lib();
  const [a] = analyzeList(parseListText("mantequilla laive 200g"), { products }).items;
  assert.equal(a.qty, 1);
  assert.equal(a.productId, "m");
  assert.equal(a.versionLabel, "Laive 200 g");
  const [b] = parseListText("2 mantequillas de 200 g");
  assert.equal(b.qty, 2);
  assert.deepEqual(b.size, { n: 200, u: "g" });
  const [q] = analyzeList(parseListText("queso 200g"), { products }).items;
  assert.equal(q.qty, 0.2, "lo que va por kg sigue siendo peso");
  const [arroz] = analyzeList(parseListText("arroz 2kg"), { products: [{ id: "a", name: "Arroz", price: 4, unit: "u" }] }).items;
  assert.equal(arroz.qty, 2);
});

test("la lista con tienda: pepsi 3.6 en la frutería", () => {
  const [x] = analyzeList([{ name: "pepsi", price: 3.6 }], { products: [pepsi()], store: "frutería" }).items;
  assert.equal(x.versionId, "b");
  assert.equal(x.price, 3.6);
  const [y] = analyzeList([{ name: "pepsi" }], { products: [pepsi()], store: "Tambo" }).items;
  assert.equal(y.versionId, "a");
  assert.equal(y.price, 3.6, "sin precio, el de esa tienda");
});

test("IA: marca y tamaño llegan a la lista", () => {
  const products = lib();
  const r = parseBrainReply(JSON.stringify({ intent: "compra", items: [{ name: "Mantequilla", productId: "m", brand: "Laive", size: "200 g", qty: 1, unit: "u", price: 9.5 }, { name: "Mantequilla", productId: "m", qty: 390, unit: "g", paid: 15 }] }));
  const { items } = analyzeList(brainItemsToParsed(r.items, products), { products });
  assert.equal(items[0].versionLabel, "Laive 200 g");
  assert.equal(items[1].qty, 1);
  assert.equal(items[1].price, 15);
  assert.equal(items[1].versionLabel, "390 g");
  assert.match(brainContext({ products: [pepsi()] }), /500 ml 2.5; 1 L 3.5/);
});

test("unir los repetidos: versiones, compras y precio; y la nube no los devuelve", () => {
  const state = {
    products: [{ id: "l1", name: "Leche", price: 2.9, unit: "u", history: [] }, { id: "l2", name: "Leche", price: 5.7, unit: "u", history: [] }],
    shoppingHistory: [
      { date: "2026-12-01", store: "Tottus", items: [{ name: "Leche", productId: "l2", price: 5.7, qty: 1 }] },
      { date: "2026-12-08", store: "Tottus", items: [{ name: "Leche", productId: "l2", price: 5.7, qty: 1 }] },
      { date: "2026-12-09", store: "Bodega", items: [{ name: "Leche", productId: "l1", price: 2.9, qty: 1 }] },
    ],
  };
  const cloud = JSON.parse(JSON.stringify(state.products));
  const old = JSON.parse(JSON.stringify(state.shoppingHistory));
  assert.equal(repeatedProducts(state.products).length, 1);
  const p = joinProducts(state, "l1", "l2", { drop: { brand: "Gloria", size: "1 L" }, now: "2026-12-20T00:00:00Z" });
  assert.equal(state.products.length, 1);
  assert.equal(p.price, 5.7);
  assert.deepEqual(liveVersions(p).map(versionLabel), ["De S/ 2.90", "Gloria 1 L"]);
  assert.ok(state.shoppingHistory.every((e) => e.items[0].productId === "l1" && e.items[0].versionId));
  assert.equal(priceAt(p.versions[1], "Tottus"), 5.7);
  assert.equal(mergeProducts(state.products, cloud).products.length, 1);
  // Otro teléfono que todavía los tiene separados
  const other = mergeProducts(cloud, state.products);
  assert.equal(other.products.length, 1);
  assert.ok(other.updated > 0);
  assert.equal(learnRhythm(old, { products: other.products, now: new Date("2026-12-20T12:00:00") }).get("p:l1").purchases, 3);
  assert.equal(withMergedIds(old, other.products)[0].items[0].versionId, p.versions[1].id);
});

test("unir dos que son exactamente lo mismo: uno solo, sin versiones y con el nombre viejo reconocido", () => {
  const make = () => ({
    products: [{ id: "a", name: "Crema dental", price: 2.5, unit: "u", history: [{ date: "2026-12-01", price: 2.5 }] }, { id: "b", name: "Pasta dentífrica", price: 5.5, unit: "u", history: [{ date: "2026-12-10", price: 5.5 }] }, { id: "c", name: "Pasta", price: 2.2, unit: "u" }],
    shoppingHistory: [{ date: "2026-12-01", store: "Tottus", items: [{ productId: "a", name: "Crema dental", price: 2.5, qty: 1 }] }, { date: "2026-12-10", store: "Bodega", items: [{ productId: "b", name: "Pasta dentífrica", price: 5.5, qty: 1 }] }],
  });
  let s = make();
  const cloud = JSON.parse(JSON.stringify(s.products));
  let p = joinProducts(s, "a", "b", { same: true });
  assert.deepEqual([s.products.length, p.price, p.history.length, liveVersions(p).length, p.aka], [2, 5.5, 2, 0, ["Pasta dentífrica"]]);
  assert.ok(s.shoppingHistory.every((e) => e.items[0].productId === "a" && !("versionId" in e.items[0])));
  assert.equal(matchProduct("pasta dentífrica", s.products).id, "a");
  assert.equal(resolveProduct({ name: "Pasta dentífrica" }, s.products).product.id, "a");
  assert.equal(matchProduct("pasta", s.products).id, "c");
  assert.equal(mergeProducts(cloud, s.products).products.length, 2);
  // Con marca escrita: una sola versión con las dos compras y el precio de cada tienda
  s = make();
  p = joinProducts(s, "a", "b", { same: true, keep: { brand: "Colgate", size: "75 ml" } });
  assert.deepEqual(liveVersions(p).map((v) => [versionLabel(v), v.bought]), [["Colgate 75 ml", 2]]);
  assert.deepEqual([priceAt(p.versions[0], "Tottus"), priceAt(p.versions[0], "Bodega"), p.price], [2.5, 5.5, 5.5]);
  // El otro ya tenía versiones: entra en la de siempre
  s = make();
  learnPurchase(s.products[1], { brand: "Dento", size: "90 g", price: 5.5 });
  p = joinProducts(s, "a", "b", { same: true });
  assert.equal(liveVersions(p).length, 1);
  assert.ok(s.shoppingHistory[0].items[0].versionId === liveVersions(p)[0].id);
});

test("no se une lo que va por kg con lo que va por unidad", () => {
  const state = { products: [{ id: "a", name: "Queso", price: 40, unit: "kg" }, { id: "b", name: "Queso Laive", price: 9, unit: "u" }] };
  assert.equal(joinProducts(state, "a", "b"), null);
  assert.equal(repeatedProducts(state.products).length, 0);
});

test("separar lo que se juntó mal", () => {
  const state = { products: [lib()[0]], shoppingHistory: [] };
  const v = learnPurchase(state.products[0], { brand: "Gloria", size: "390 g", price: 15 });
  state.shoppingHistory.push({ items: [{ productId: "m", versionId: v.id, name: "Mantequilla" }] });
  const out = splitVersion(state, "m", v.id, "nuevo");
  assert.equal(out.name, "Mantequilla Gloria 390 g");
  assert.equal(state.shoppingHistory[0].items[0].productId, "nuevo");
  assert.equal(liveVersions(state.products[0]).length, 0);
});

test("dos teléfonos: cada versión se conserva y lo borrado no vuelve", () => {
  const a = lib()[0]; const b = lib()[0];
  upsertVersion(a, { brand: "Laive", size: "200 g", price: 9, now: "2026-12-01" });
  upsertVersion(b, { brand: "Laive", size: "200 g", price: 9.5, now: "2026-12-02" });
  upsertVersion(b, { brand: "Gloria", price: 8, now: "2026-12-02" });
  let m = mergeVersions(a.versions, b.versions);
  assert.equal(m.length, 2);
  assert.equal(m[0].price, 9.5);
  removeVersion(a, a.versions[0].id, "2026-12-03");
  m = mergeVersions(a.versions, b.versions);
  assert.equal(m.filter((v) => !v.gone).length, 1);
});

test("precio por 100 g para comparar", () => {
  const p = lib()[0];
  upsertVersion(p, { brand: "Laive", size: "200 g", price: 10 });
  const big = upsertVersion(p, { brand: "Gloria", size: "400 g", price: 16 });
  assert.equal(comparePrice(big).value, 4);
  assert.equal(bestValue(p).id, big.id);
  editVersion(p, big.id, { price: 30 });
  assert.notEqual(bestValue(p).id, big.id);
});

test("chat de Finanzas: reconoce, guarda y aprende la versión", () => {
  const products = [pepsi(), ...lib()];
  let items = tagVersions([{ name: "Pepsi", qty: 1, unit: "", price: 3.6, category: "Alimentos" }, { name: "Mantequilla Laive", qty: 200, unit: "g", price: 9.5 }], products, "Frutería");
  assert.equal(items[0].versionId, "b");
  assert.equal(itemLabel(items[0]), "Pepsi 1 L");
  assert.equal(items[1].qty, 1);
  assert.equal(items[1].brand, "Laive");
  assert.equal(learnFromChat(items, products, { store: "Frutería", date: "2026-12-26" }), 2);
  assert.equal(priceAt(products[0].versions[1], "fruteria"), 3.6);
  assert.equal(liveVersions(products[1]).length, 1);
  const [g] = splitByItem(items, 13.1);
  assert.equal(g.items[0].versionId, "b");
  const [e] = allPurchases({ movements: [{ id: "x", type: "expense", category: "Alimentos", date: "2026-12-26T10:00:00", store: "Frutería", items: g.items }], products });
  assert.equal(e.items[0].versionId, "b");
  // Sin precio: el de esa tienda; al cambiar la tienda se vuelve a mirar
  items = fillPricesFromLibrary(tagVersions([{ name: "Pepsi", qty: 2, unit: "", price: null }], products, "Tambo"), products, "Tambo");
  assert.equal(items[0].price, 7.2);
});

test("chat de Finanzas: lo dicho se conserva al volver a mirar", () => {
  const products = [pepsi()];
  const once = tagVersions([{ name: "Pepsi", qty: 2, unit: "l", price: 3.6 }], products, "Frutería");
  assert.equal(once[0].versionId, "c", "2 L escrito manda sobre el precio");
  assert.equal(tagVersions(once, products, "Tambo")[0].versionId, "c");
  const r = parsePurchaseReply('{"items":[{"name":"Mantequilla","brand":"Laive","size":"200 g","qty":1,"price":9.5,"category":"Alimentos"}]}', { categories: [{ name: "Alimentos" }] });
  assert.deepEqual(r.items[0].size, { n: 200, u: "g" });
});

test("receta que dice la marca encuentra el producto", () => {
  assert.equal(productOf("Mantequilla Gloria", lib()).id, "m");
});

test("por kg: el precio que falta es el de esa marca en esa tienda", () => {
  const q = { id: "q", name: "Queso", price: 40, unit: "kg" };
  learnPurchase(q, { brand: "Laive", price: 40, store: "Tambo", date: "2026-12-01" });
  learnPurchase(q, { brand: "Laive", price: 40, store: "Tambo", date: "2026-12-05" });
  learnPurchase(q, { brand: "Gloria", price: 60, store: "Tambo", date: "2026-12-10" });
  const fill = (brand) => fillPricesFromLibrary(tagVersions([{ name: "Queso", brand, qty: 500, unit: "g", price: null }], [q], "Tambo"), [q], "Tambo")[0];
  assert.equal(fill("Gloria").price, 30);
  assert.equal(fill("Laive").price, 20);
  assert.equal(fill("Braedt").price, null, "de una marca nueva no se inventa");
});
