/**
 * memorySemanticIndex.js — Búsqueda por significado en memorias, Diario y chat de cada día
 * MemoryCarl / NeuroChat
 *
 * Igual que las neuronas (neuro/semanticIndex.js), pero para lo que Carl busca con
 * buscar_memorias y para el recuerdo automático de cada mensaje: así encuentra
 * "me mudé a lo de mi viejo" aunque le pregunten por "la mudanza de papá".
 *
 * - Un vector por documento (Voyage, 256 dimensiones) + hash del texto: si el texto cambia
 *   (por ejemplo, el chat del día de hoy) se recalcula solo ese.
 * - Se guarda en IndexedDB del teléfono (pueden ser miles de entradas), no en la nube.
 * - Se indexa en segundo plano, en tandas que respetan el límite gratis de Voyage, y se
 *   puede cortar en cualquier momento: lo ya hecho queda guardado.
 * - Si Voyage no está, tarda o falla, todo sigue por palabras como antes.
 */

import { textHash, estimateTokens, semanticSignals } from "../neuro/semanticIndex.js";

const DB_NAME = "memorycarl_semantic_mem";
const STORE = "kv";
const KEY = "index_v1";
const MAX_TOKENS_PER_BATCH = 7000;
const BATCH_PAUSE_MS = 61_000;
const RATE_LIMIT_RETRIES = 2;
// Lo que se manda a Voyage por documento: título + inicio del texto (el sentido general)
const DOC_CHARS = 1500;

/** Texto que representa un documento para el embedding. */
export function memoryEmbeddingText(m) {
  const title = String(m?.title || "").trim();
  const text = String(m?.text || "").replace(/\s+/g, " ").trim().slice(0, DOC_CHARS);
  return `${title}${title && text ? ". " : ""}${text}`;
}

/** Documentos sin vector o con el texto cambiado. Los más recientes primero. */
export function pendingDocs(docs = [], index = { items: {} }, model = "") {
  const items = index?.model === model ? index.items || {} : {};
  return docs
    .filter((d) => d && d.id && String(d.text || "").trim())
    .filter((d) => items[d.id]?.h !== textHash(memoryEmbeddingText(d)))
    .sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));
}

/** Tandas que respetan el límite de tokens por llamada. */
export function makeDocBatches(docs = [], maxTokens = MAX_TOKENS_PER_BATCH, maxItems = 128) {
  const batches = [];
  let cur = [];
  let tokens = 0;
  for (const d of docs) {
    const t = estimateTokens(memoryEmbeddingText(d));
    if (cur.length && (tokens + t > maxTokens || cur.length >= maxItems)) {
      batches.push(cur);
      cur = [];
      tokens = 0;
    }
    cur.push(d);
    tokens += t;
  }
  if (cur.length) batches.push(cur);
  return batches;
}

/** Quita del índice lo que ya no existe. */
export function pruneDocIndex(index, docs = []) {
  const alive = new Set(docs.map((d) => d?.id).filter(Boolean));
  const items = {};
  for (const [id, it] of Object.entries(index?.items || {})) if (alive.has(id)) items[id] = it;
  return { ...index, items };
}

/**
 * Documentos más parecidos a la consulta: señal 0..1 relativa al resto (solo lo que
 * sobresale del promedio), restringida a `ids` si se indica.
 * @returns {Map<string, number>}
 */
export function semanticDocScores(queryVec, index, ids = null) {
  return semanticSignals(queryVec, index, ids, { margin: 0.06, span: 0.2 });
}

export function docIndexStatus(docs = [], index = { items: {} }, model = "") {
  const total = docs.filter((d) => d && d.id && String(d.text || "").trim()).length;
  const pending = pendingDocs(docs, index, model).length;
  return { total, ready: total - pending, pending };
}

// ---- Almacenamiento (IndexedDB; en memoria si no hay) ----

let cache = null;
let memoryOnly = null;

function openDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") { reject(new Error("sin IndexedDB")); return; }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function loadDocIndex() {
  if (cache) return cache;
  try {
    const db = await openDb();
    const value = await new Promise((resolve, reject) => {
      const req = db.transaction(STORE, "readonly").objectStore(STORE).get(KEY);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    db.close();
    cache = value && value.items ? value : { model: "", items: {} };
  } catch (_e) {
    cache = memoryOnly || { model: "", items: {} };
  }
  return cache;
}

/** Lo que haya en memoria ahora, sin esperar (para mostrar estado). */
export function peekDocIndex() {
  return cache || { model: "", items: {} };
}

export async function saveDocIndex(index) {
  cache = index;
  try {
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(index, KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch (_e) {
    memoryOnly = index;
  }
}

const round = (v) => v.map((x) => Math.round(x * 10000) / 10000);
let running = null;

/**
 * Calcula los vectores que faltan, en tandas con pausa. Si ya está corriendo, devuelve la
 * misma promesa.
 * @param {{ docs: Array, embed: (texts: string[]) => Promise<{vectors: number[][]}>, model: string,
 *           onProgress?: Function, sleep?: Function, shouldStop?: () => boolean }} opts
 */
export function indexDocs({ docs, embed, model, onProgress = () => {}, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), shouldStop = () => false }) {
  if (running) return running;
  running = (async () => {
    let index = pruneDocIndex(await loadDocIndex(), docs);
    if (index.model !== model) index = { model, items: {} };
    const pending = pendingDocs(docs, index, model);
    const batches = makeDocBatches(pending);
    let done = 0;
    onProgress({ done, total: pending.length });
    for (let b = 0; b < batches.length; b++) {
      if (shouldStop()) break;
      if (b > 0) await sleep(BATCH_PAUSE_MS);
      const batch = batches[b];
      const texts = batch.map(memoryEmbeddingText);
      let vectors = null;
      for (let attempt = 0; !vectors; attempt++) {
        try {
          ({ vectors } = await embed(texts));
        } catch (err) {
          if (err?.status !== 429 || attempt >= RATE_LIMIT_RETRIES) throw err;
          await sleep(BATCH_PAUSE_MS);
        }
      }
      batch.forEach((d, i) => { index.items[d.id] = { h: textHash(texts[i]), v: round(vectors[i]) }; });
      index.updatedAt = new Date().toISOString();
      await saveDocIndex(index);
      done += batch.length;
      onProgress({ done, total: pending.length });
    }
    await saveDocIndex(index);
    return { indexed: done, total: Object.keys(index.items).length };
  })().finally(() => { running = null; });
  return running;
}

export function isDocIndexRunning() {
  return Boolean(running);
}

/** Solo para pruebas. */
export function _resetDocIndexForTests() {
  cache = null;
  memoryOnly = null;
  running = null;
}
