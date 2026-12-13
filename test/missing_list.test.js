import test from "node:test";
import assert from "node:assert/strict";

import { addMissing, toggleGot, removeMissing, clearGot, missingText, removeBought, normalizeMissing } from "../src/shopping/missingList.js";

test("anota una o varias cosas sin repetir", () => {
  let r = addMissing([], "leche");
  assert.deepEqual(r.added, ["Leche"]);
  r = addMissing(r.list, "arroz, 2 kg de azúcar y aceite");
  assert.deepEqual(r.added, ["Arroz", "Azúcar", "Aceite"]);
  r = addMissing(r.list, "Leche");
  assert.deepEqual(r.added, []);
  assert.deepEqual(r.repeated, ["Leche"]);
  assert.equal(r.list.length, 4);
  assert.equal(missingText(r.list), "leche\narroz\n2 kg de azúcar\naceite");
});

test("se acabó / falta: el verbo no es parte del nombre", () => {
  const r = addMissing([], "se acabó el detergente");
  assert.equal(r.list.length, 1);
  assert.match(r.list[0].name, /detergente/i);
  assert.equal(r.list[0].text, "detergente");
});

test("tachar, quitar y limpiar lo tachado", () => {
  let { list } = addMissing([], "pan\nhuevos");
  list = toggleGot(list, list[0].id);
  assert.equal(missingText(list), "huevos");
  // volver a anotar algo tachado lo deja pendiente otra vez
  const again = addMissing(list, "pan");
  assert.equal(again.list.find((x) => x.name === "Pan").got, false);
  list = clearGot(list);
  assert.equal(list.length, 1);
  list = removeMissing(list, list[0].id);
  assert.equal(list.length, 0);
});

test("al guardar la compra se quita lo que ya se compró", () => {
  const { list } = addMissing([], "leche\narroz\nsapolio");
  const products = [{ id: "p1", name: "Leche Gloria azul", price: 4.2 }];
  const r = removeBought(list, [{ name: "Leche Gloria azul", productId: "p1" }, { name: "Arroz Costeño 5kg" }], products);
  assert.deepEqual(r.removed.sort(), ["Arroz", "Leche"]);
  assert.deepEqual(r.list.map((x) => x.name), ["Sapolio"]);
});

test("lo guardado roto no rompe nada", () => {
  assert.deepEqual(normalizeMissing(null), []);
  assert.equal(normalizeMissing([null, { name: "" }, { name: "Sal" }]).length, 1);
});
