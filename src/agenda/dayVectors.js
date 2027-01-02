/**
 * dayVectors.js — Huella de significado (Voyage) de cada día de la bitácora, para 🧩 Parecidos
 * MemoryCarl · Mi Día
 *
 * Misma clave y mismo modelo que las neuronas y las memorias de Carl. Un vector por día + hash del texto:
 * solo se pide lo nuevo o cambiado. Se guarda en IndexedDB del dispositivo, no en la nube.
 * Sin clave, sin red o con el límite por minuto lleno, los días se comparan por sus actividades.
 */

import { embedTexts, isVoyageConfigured, VOYAGE_MODEL } from "../services/voyageClient.js";
import { textHash } from "../neuro/semanticIndex.js";
import { makeDocBatches, memoryEmbeddingText, pendingDocs, pruneDocIndex } from "../memory/memorySemanticIndex.js";

const DB = "memorycarl_day_vectors", STORE = "kv", KEY = "index_v1", PAUSE_MS = 61_000;
let index = null, running = false;

function store(mode, fn) {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("sin IndexedDB"));
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result, tx = db.transaction(STORE, mode), r = fn(tx.objectStore(STORE));
      tx.oncomplete = () => { db.close(); resolve(r.result); };
      tx.onerror = () => { db.close(); reject(tx.error); };
    };
  });
}

/** Huellas listas ahora mismo, { iso: number[] }. */
export const dayVectors = () => Object.fromEntries(Object.entries(index?.items || {}).map(([k, x]) => [k, x.v]));
export const dayVectorsOn = () => isVoyageConfigured();

/** Carga lo guardado y pide lo que falte, sin bloquear. onChange() cuando hay huellas nuevas. */
export async function ensureDayVectors(recs, onChange = () => {}, { embed = embedTexts, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  if (running) return;
  running = true;
  try {
    if (!index) {
      const saved = await store("readonly", (s) => s.get(KEY)).catch(() => null);
      index = saved?.model === VOYAGE_MODEL && saved.items ? saved : { model: VOYAGE_MODEL, items: {} };
      if (Object.keys(index.items).length) onChange();
    }
    if (!isVoyageConfigured()) return;
    const docs = recs.filter((r) => r.noted && r.text).map((r) => ({ id: r.iso, text: r.text, date: r.iso }));
    index = pruneDocIndex(index, docs);
    const batches = makeDocBatches(pendingDocs(docs, index, VOYAGE_MODEL));
    for (let i = 0; i < batches.length; i++) {
      if (i) await sleep(PAUSE_MS);
      const texts = batches[i].map(memoryEmbeddingText), { vectors } = await embed(texts, { inputType: "document" });
      batches[i].forEach((x, j) => { index.items[x.id] = { h: textHash(texts[j]), v: vectors[j].map((n) => Math.round(n * 1e4) / 1e4) }; });
      await store("readwrite", (s) => s.put(index, KEY)).catch(() => {});
      onChange();
    }
  } catch (err) {
    console.warn("[parecidos] sin huellas de significado por ahora:", err?.message || err); // se reintenta al volver a abrir
  } finally { running = false; }
}
