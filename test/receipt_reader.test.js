/**
 * receipt_reader.test.js — boletas largas pegadas en La Canasta y en el chat de compras (datos inventados)
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readReceipt, cleanPasted } from "../src/shopping/receiptReader.js";
import { analyzeList, parseListText } from "../src/shopping/basketEngine.js";
import { nameReceipt, aiFailReason, askBrain } from "../src/shopping/basketBrain.js";
import { localParsePurchase, buildPurchasePrompt } from "../src/finance/purchaseChat.js";

const TEXT = `Huevos de granja x12 - S/ 6.80
Suavizante Azul 1L - S/ 4.90
Fideos tornillo 250g (x2) - S/ 1.80
Caldo de gallina 6x7g - S/ 1.70
Filete de pechuga (x2) - S/ 27.00
QWERT650 (x2) - S/ 5.40

TOTAL: S/ 47.60
\`\`\`[cite: 1, 2]`;

test("boleta: el precio es del renglón, el total no es producto y la basura del copiado se va", () => {
  const r = readReceipt(TEXT);
  assert.equal(r.items.length, 6);
  assert.equal(r.sum, 47.6);
  assert.equal(r.matches, true);
  assert.deepEqual(r.unread, []);
  assert.deepEqual(r.items.map((i) => [i.name, i.qty, i.paid]).slice(2, 5), [["Fideos tornillo", 2, 1.8], ["Caldo de gallina", 1, 1.7], ["Filete de pechuga", 2, 27]]);
  assert.deepEqual(r.items[2].size, { n: 250, u: "g" });
  assert.equal(r.items[0].name, "Huevos de granja");
  assert.deepEqual([r.items[0].size, r.items[0].qty], [{ n: 12, u: "u" }, 1]);
  assert.equal(cleanPasted("pan [cite: 3]"), "pan ");
});

test("boleta: si el total dice que era por unidad, se multiplica; si no cuadra, avisa", () => {
  const u = readReceipt("Pan (x2) - S/ 3.00\nLeche - S/ 4.00\nQueso - S/ 5.00\nTotal S/ 15.00");
  assert.equal(u.items[0].paid, 6);
  assert.equal(u.matches, true);
  assert.equal(readReceipt("Pan - S/ 3.00\nLeche - S/ 4.00\nQueso - S/ 5.00\nTotal S/ 20.00").matches, false);
});

test("boleta: sin S/ también si trae total; una frase o una lista sin precios no es boleta", () => {
  const r = readReceipt("LECHE 4.90\nPAN 3 soles\nARROZ 1kg 4.20\nVUELTO 7.90\nTOTAL 12.10");
  assert.deepEqual(r.items.map((i) => i.paid), [4.9, 3, 4.2]);
  assert.equal(r.matches, true);
  assert.equal(readReceipt("arroz\nleche\npan\nqueso"), null);
  assert.equal(readReceipt("compré pan a S/ 3.00"), null);
});

test("boleta → lista: se paga lo del renglón en productos normales, por kg y sueltos", () => {
  const products = [
    { id: "a", name: "Carne molida", price: 20, unit: "kg" },
    { id: "b", name: "Pan", price: 0.3, unit: "u", loose: true },
    { id: "c", name: "Atún", price: 3.5, unit: "u" },
  ];
  const r = readReceipt("Carne molida (x2) - S/ 10.00\nPan (x10) - S/ 3.00\nAtún (x3) - S/ 10.00\nTOTAL S/ 23.00");
  const a = analyzeList(r.items, { products });
  assert.deepEqual(a.items.map((i) => i.line), [10, 3, 10]);
  assert.equal(a.items[1].pieces, 10);
  assert.equal(a.totals.all, 23);
  // Un detergente grande no es «7 detergentes chicos»: no se marca como suelto
  const [d] = analyzeList([{ name: "Detergente", qty: 1, paid: 6.9 }], { products: [{ id: "d", name: "Detergente", price: 1, unit: "u" }] }).items;
  assert.deepEqual([d.loose, d.qty, d.line], [undefined, 1, 6.9]);
});

test("nombres con IA por tandas: la que falla no arruina el resto ni toca los números", async () => {
  const items = Array.from({ length: 30 }, (_, i) => ({ raw: `Cosa ${i} (x2) - S/ 4.00`, name: `Cosa ${i}`, qty: 2, paid: 4 }));
  let calls = 0;
  const callClaude = async (msgs) => {
    calls += 1;
    const ids = msgs[1].content.split("\n").map((l) => Number(l.split(":")[0]));
    if (ids.includes(13)) throw new Error("⏱️ TIEMPO DE ESPERA AGOTADO");
    return JSON.stringify({ items: ids.map((i) => ({ i, name: `N${i}`, productId: i === 0 ? "p1" : "inventado", brand: "M", group: "Limpieza", paid: 99 })) });
  };
  const r = await nameReceipt({ items, products: [{ id: "p1", name: "Jabón", category: "Limpieza" }], claude: { apiKey: "k" }, callClaude });
  assert.equal(calls, 3);
  assert.equal(r.done, 17);
  assert.deepEqual([r.items[0].name, r.items[0].productId, r.items[1].name, r.items[1].productId, r.items[13].name], ["Jabón", "p1", "N1", undefined, "Cosa 13"]);
  assert.ok(r.items.every((i) => i.paid === 4 && i.qty === 2));
  assert.equal(aiFailReason(r.error), "tardó demasiado");
});

test("lista larga: pide espacio de sobra y dice si la respuesta llegó cortada", async () => {
  let opts;
  const text = Array.from({ length: 20 }, (_, i) => `cosa ${i}`).join("\n");
  const r = await askBrain({ text, context: "", claude: { apiKey: "k" }, callClaude: async (_m, _k, _mo, o) => { opts = o; return '{"intent":"lista","items":[{"name":"co'; } });
  assert.ok(opts.maxTokens >= 8000 && opts.timeoutMs > 30000);
  assert.equal(aiFailReason(r.error), "la respuesta llegó cortada");
  assert.equal(aiFailReason("Claude: Your credit balance is too low"), "la cuenta no tiene saldo");
  assert.equal(aiFailReason("sin clave de IA"), "falta la clave");
});

test("chat de compras de Finanzas: misma boleta, mismos números y sin cortar el texto", () => {
  const r = localParsePurchase(TEXT, [{ name: "Alimentos" }]);
  assert.equal(r.items.length, 6);
  assert.equal(r.total, 47.6);
  assert.equal(r.items[4].price, 27);
  const long = Array.from({ length: 80 }, (_, i) => `Producto número ${i} - S/ 1.00`).join("\n");
  assert.match(buildPurchasePrompt({ text: long }).user, /número 79/);
});

test("lista corta con guion y (x2): nombre limpio", () => {
  assert.deepEqual(parseListText("Atún (x2) - S/ 3.50\nTotal: S/ 7").map((i) => [i.name, i.qty, i.price]), [["Atún", 2, 3.5]]);
});
