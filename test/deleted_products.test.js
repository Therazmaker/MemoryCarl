import test from "node:test";
import assert from "node:assert/strict";
import { deleteProducts, restoreDeleted, mergeDeleted, withoutDeleted, deletedList, forgetDeleted } from "../src/shopping/deletedProducts.js";
import { mergeProducts, rebuildFromPurchases } from "../src/shopping/productLibrarySync.js";
import { learnRhythm } from "../src/shopping/basketEngine.js";

const oil = { id: "o", name: "Aceite", price: 10, history: [], aka: ["Aceite Primor"], mergedFrom: [{ id: "o2" }] };
const rice = { id: "r", name: "Arroz", price: 5, history: [] };
const T = new Date("2026-12-26T15:00:00").getTime();
const gone = () => deleteProducts([oil, rice], ["o"], {}, { now: T });

test("lo borrado no vuelve al bajar de la nube, tampoco lo que tenía unido", () => {
  const { products, deleted, count } = gone();
  assert.equal(count, 1);
  const cloud = withoutDeleted([oil, rice, { id: "o2", name: "Aceite viejo", price: 9 }], deleted);
  assert.deepEqual(mergeProducts(products, cloud).products.map((p) => p.id), ["r"]);
});

test("otro teléfono recibe el borrado", () => {
  const there = mergeDeleted({}, gone().deleted);
  assert.deepEqual(withoutDeleted([oil, rice], there).map((p) => p.id), ["r"]);
});

test("se recupera completo, y recuperar gana al borrado anterior en los dos sentidos", () => {
  const d = gone();
  const r = restoreDeleted(d.products, "o", d.deleted, { now: T + 1000 });
  const back = r.products.find((p) => p.id === "o");
  assert.equal(back.price, 10);
  assert.deepEqual(back.aka, ["Aceite Primor"]);
  for (const m of [mergeDeleted(d.deleted, r.deleted), mergeDeleted(r.deleted, d.deleted)]) {
    assert.equal(withoutDeleted([oil], m).length, 1);
    assert.equal(deletedList(m).length, 0);
  }
});

test("se puede volver a borrar después de recuperar", () => {
  const d = gone();
  const r = restoreDeleted(d.products, "o", d.deleted, { now: T + 1000 });
  const again = deleteProducts(r.products, ["o"], r.deleted, { now: T + 2000 });
  assert.equal(withoutDeleted([oil], mergeDeleted(r.deleted, again.deleted)).length, 0);
});

const buy = (date, it) => ({ date, items: [{ price: 10, qty: 1, ...it }] });
const byId = ["2026-10-01", "2026-10-31", "2026-11-30"].map((d) => buy(d, { productId: "o", name: "Aceite" }));

test("«toca comprar» deja de nombrarlo, aunque las compras no lleven su id", () => {
  const { products, deleted } = gone();
  const now = new Date("2026-12-31T12:00:00");
  for (const history of [byId, byId.map((e) => buy(e.date, { name: "aceite" }))]) {
    const rhythm = learnRhythm(history, { now, products });
    assert.equal(rhythm.size, 1);
    assert.equal(forgetDeleted(rhythm, deleted, products).size, 0);
  }
});

test("si lo vuelve a comprar después, cuenta otra vez", () => {
  const { products, deleted } = gone();
  const now = new Date("2026-12-31T12:00:00");
  const again = { id: "n", name: "Aceite", price: 11 };
  const history = [...byId, buy("2026-12-30", { productId: "n", name: "Aceite" })];
  const keys = [...forgetDeleted(learnRhythm(history, { now, products: [...products, again] }), deleted, [...products, again]).keys()];
  assert.ok(keys.includes("p:n"));
});

test("«Reconstruir con mis compras» no lo devuelve", () => {
  const { products, deleted } = gone();
  const r = rebuildFromPurchases({ history: byId, existing: [...products, ...deletedList(deleted).map((d) => d.product)] });
  assert.equal(r.added, 0);
});
