import test from "node:test";
import assert from "node:assert/strict";

import {
  memoryEmbeddingText, pendingDocs, makeDocBatches, semanticDocScores, indexDocs, loadDocIndex, docIndexStatus, _resetDocIndexForTests,
} from "../src/memory/memorySemanticIndex.js";
import { searchMemories, fuseRankings } from "../src/memory/lifeSearch.js";
import { runCarlToolAsync } from "../src/chat/carlTools.js";

const doc = (id, date, title, text) => ({ id, date, title, text, tags: [], linkedNeurons: [] });
const docs = [
  doc("m1", "2024-03-10", "Mudanza", "Me fui a vivir a lo de mi viejo porque no me alcanzaba el alquiler."),
  doc("m2", "2024-05-02", "Trabajo", "Empecé en la tienda nueva, me siento con energía."),
  doc("m3", "2023-01-15", "Deudas", "Pagué parte de la deuda con Marta."),
  doc("vacio", "2023-01-01", "Nada", "   "),
];

test("texto para Voyage: título + inicio del texto, recortado", () => {
  assert.equal(memoryEmbeddingText(docs[0]), "Mudanza. Me fui a vivir a lo de mi viejo porque no me alcanzaba el alquiler.");
  assert.ok(memoryEmbeddingText(doc("x", "", "T", "a".repeat(5000))).length < 1600);
});

test("pendientes: sin vector o con texto cambiado; ignora vacíos; recientes primero", () => {
  const first = pendingDocs(docs, { model: "v", items: {} }, "v");
  assert.deepEqual(first.map((d) => d.id), ["m2", "m1", "m3"]);
  const idx = { model: "v", items: {} };
  // m1 indexado con su texto actual → ya no está pendiente
  return import("../src/neuro/semanticIndex.js").then(({ textHash: h }) => {
    idx.items.m1 = { h: h(memoryEmbeddingText(docs[0])), v: [1] };
    idx.items.m2 = { h: "viejo", v: [1] };
    assert.deepEqual(pendingDocs(docs, idx, "v").map((d) => d.id), ["m2", "m3"]);
    // Otro modelo: todo pendiente
    assert.equal(pendingDocs(docs, idx, "otro").length, 3);
    assert.deepEqual(docIndexStatus(docs, idx, "v"), { total: 3, ready: 1, pending: 2 });
  });
});

test("tandas: respetan el límite de tokens", () => {
  const many = Array.from({ length: 30 }, (_, i) => doc(`d${i}`, "2024-01-01", "t", "palabra ".repeat(180)));
  const batches = makeDocBatches(many, 2000);
  assert.ok(batches.length > 1);
  assert.equal(batches.flat().length, 30);
});

test("indexado con un embed falso: guarda vectores y es reanudable", async () => {
  _resetDocIndexForTests();
  const calls = [];
  const embed = async (texts) => { calls.push(texts.length); return { vectors: texts.map((t) => [t.length % 7, 1, 0]) }; };
  const r1 = await indexDocs({ docs, embed, model: "v", sleep: async () => {} });
  assert.equal(r1.indexed, 3);
  const idx = await loadDocIndex();
  assert.deepEqual(Object.keys(idx.items).sort(), ["m1", "m2", "m3"]);
  const r2 = await indexDocs({ docs, embed, model: "v", sleep: async () => {} });
  assert.equal(r2.indexed, 0); // nada nuevo
  assert.equal(calls.length, 1);
  // Si un documento desaparece, sale del índice
  await indexDocs({ docs: docs.slice(1), embed, model: "v", sleep: async () => {} });
  assert.ok(!("m1" in (await loadDocIndex()).items));
});

test("parecido: solo lo que sobresale del promedio", () => {
  const index = { items: {
    a: { v: [1, 0, 0] }, b: { v: [0, 1, 0] }, c: { v: [0, 0, 1] }, d: { v: [0, 0.7071, 0.7071] }, e: { v: [0, 1, 0] },
  } };
  const s = semanticDocScores([1, 0, 0], index);
  assert.deepEqual([...s.keys()], ["a"]);
});

test("fusión de rankings: lo que está en las dos listas sube", () => {
  const f = fuseRankings(["x", "y"], ["y", "z"]);
  assert.equal(f[0].id, "y");
  assert.equal(f[0].por, "palabras y significado");
  assert.deepEqual(f.map((r) => r.id).sort(), ["x", "y", "z"]);
  assert.equal(f.find((r) => r.id === "z").por, "significado");
});

test("buscar memorias: encuentra por significado aunque no coincida ninguna palabra", () => {
  const sinVoyage = searchMemories(docs, { query: "mudanza papá" });
  assert.deepEqual(sinVoyage.map((r) => r.id), ["m1"]); // "mudanza" está en el título
  const soloSignificado = searchMemories(docs, { query: "casa de mi padre", semantic: new Map([["m1", 0.9]]) });
  assert.deepEqual(soloSignificado.map((r) => r.id), ["m1"]);
  assert.equal(soloSignificado[0].por, "significado");
  // respeta el rango de fechas aunque el significado diga otra cosa
  const filtrado = searchMemories(docs, { query: "casa de mi padre", from: "2024-04", semantic: new Map([["m1", 0.9]]) });
  assert.equal(filtrado.length, 0);
});

test("herramienta: usa el parecido de Voyage y sigue por palabras si falla", async () => {
  const ok = await runCarlToolAsync("buscar_memorias", { consulta: "casa de mi padre" }, { memories: docs, semanticSearch: async () => new Map([["m1", 0.8]]) });
  assert.deepEqual(JSON.parse(ok.content).resultados.map((r) => r.id), ["m1"]);
  const falla = await runCarlToolAsync("buscar_memorias", { consulta: "deuda" }, { memories: docs, semanticSearch: async () => { throw new Error("sin red"); } });
  assert.deepEqual(JSON.parse(falla.content).resultados.map((r) => r.id), ["m3"]);
});
