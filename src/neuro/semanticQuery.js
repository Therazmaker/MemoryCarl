/**
 * semanticQuery.js — Puente entre el chat y la búsqueda por significado (Voyage)
 * MemoryCarl / NeuroChat
 *
 * - semanticSignalsFor(texto): huella del mensaje y señal 0..1 por neurona. Si Voyage no
 *   está configurado, tarda o falla, devuelve un mapa vacío y el chat sigue con palabras.
 * - ensureSemanticIndex(): indexa en segundo plano las neuronas nuevas o cambiadas.
 * - semanticMemoryScores(texto, docs): lo mismo para memorias, Diario y chat de cada día.
 * - ensureMemorySemanticIndex(docs): indexa en segundo plano esos documentos.
 *
 * La huella de cada texto se guarda unos minutos: el mensaje del usuario se pide a Voyage
 * una sola vez aunque lo usen las neuronas y las memorias.
 */

import { embedTexts, isVoyageConfigured, VOYAGE_MODEL } from "../services/voyageClient.js";
import { indexNeurons, loadSemanticIndex, semanticSignals, semanticIndexStatus } from "./semanticIndex.js";
import { dayDocsAsMemories } from "../chat/carlTools.js";
import { indexDocs, loadDocIndex, peekDocIndex, semanticDocScores, docIndexStatus, isDocIndexRunning } from "../memory/memorySemanticIndex.js";

const QUERY_TIMEOUT_MS = 3500;
let lastIndexError = null;
let cooldownUntil = 0;

export function getSemanticStatus(neurons) {
  return { configured: isVoyageConfigured(), ...semanticIndexStatus(neurons, VOYAGE_MODEL), lastError: lastIndexError };
}

// Huellas de consultas recientes (texto → vector), para no pedir dos veces lo mismo
const QUERY_CACHE_MS = 10 * 60_000;
const queryCache = new Map();

/** Huella de una consulta, o null si Voyage no está, tarda o falla. */
export async function queryVector(text) {
  const q = String(text || "").trim().slice(0, 2000);
  if (!q || !isVoyageConfigured() || Date.now() < cooldownUntil) return null;
  const hit = queryCache.get(q);
  if (hit && Date.now() - hit.at < QUERY_CACHE_MS) return hit.v;
  try {
    const { vectors } = await embedTexts([q], { inputType: "query", timeoutMs: QUERY_TIMEOUT_MS });
    queryCache.set(q, { v: vectors[0], at: Date.now() });
    if (queryCache.size > 30) queryCache.delete(queryCache.keys().next().value);
    return vectors[0];
  } catch (err) {
    // Límite por minuto: se descansa un rato para no frenar el chat
    if (err?.status === 429) cooldownUntil = Date.now() + 30_000;
    console.warn("[semantic] sin búsqueda por significado:", err?.message || err);
    return null;
  }
}

export async function semanticSignalsFor(text, { neuronIds = null } = {}) {
  if (!isVoyageConfigured() || !String(text || "").trim() || Date.now() < cooldownUntil) return new Map();
  const index = loadSemanticIndex();
  if (index.model !== VOYAGE_MODEL || Object.keys(index.items || {}).length < 3) return new Map();
  const vec = await queryVector(text);
  return vec ? semanticSignals(vec, index, neuronIds) : new Map();
}

// ---- Memorias, Diario y chat de cada día ----

/** Todo lo que Carl puede buscar: memorias guardadas + días (Diario, resumen, chat). */
export function searchableDocs(memories = [], days = []) {
  return [...(Array.isArray(memories) ? memories : []), ...dayDocsAsMemories(days)];
}

/**
 * Parecido de cada documento con el texto (0..1, solo lo que sobresale). Mapa vacío si
 * Voyage no está o el índice todavía no tiene suficientes documentos.
 * @param {string} text
 * @param {{ ids?: Set<string> }} [opts] - limitar a estos documentos (p. ej. un rango de fechas)
 */
export async function semanticMemoryScores(text, { ids = null } = {}) {
  if (!isVoyageConfigured() || !String(text || "").trim()) return new Map();
  const index = await loadDocIndex();
  if (index.model !== VOYAGE_MODEL || Object.keys(index.items || {}).length < 5) return new Map();
  const vec = await queryVector(text);
  return vec ? semanticDocScores(vec, index, ids) : new Map();
}

let memIndexError = null;
let memIndexRetryAt = 0;

export function getMemorySemanticStatus(docs = []) {
  return {
    configured: isVoyageConfigured(),
    ...docIndexStatus(docs, peekDocIndex(), VOYAGE_MODEL),
    running: isDocIndexRunning(),
    lastError: memIndexError,
  };
}

/**
 * Indexa en segundo plano las memorias y días nuevos o cambiados. Espera a que termine el
 * índice de neuronas para no pelear por el límite por minuto de Voyage. No lanza errores.
 */
export function ensureMemorySemanticIndex(docs, { onProgress, force = false, neuronsDone = null } = {}) {
  if (!isVoyageConfigured()) return Promise.resolve(null);
  if (!force && Date.now() < memIndexRetryAt) return Promise.resolve(null);
  return Promise.resolve(neuronsDone).catch(() => null).then(() => indexDocs({
    docs,
    model: VOYAGE_MODEL,
    embed: (texts) => embedTexts(texts, { inputType: "document", timeoutMs: 30_000 }),
    onProgress,
  })).then((r) => { memIndexError = null; memIndexRetryAt = 0; return r; })
    .catch((err) => {
      memIndexError = err?.message || String(err);
      memIndexRetryAt = Date.now() + (err?.status === 429 ? 2 * 60_000 : 5 * 60_000);
      console.warn("[semantic] indexado de memorias pausado:", memIndexError);
      return null;
    });
}

/** Indexa lo pendiente en segundo plano. No lanza errores. */
let indexRetryAt = 0;

export function ensureSemanticIndex(neurons, { onProgress, force = false } = {}) {
  if (!isVoyageConfigured()) return Promise.resolve(null);
  // Tras un fallo, los mensajes siguientes no reintentan enseguida (el botón sí puede)
  if (!force && Date.now() < indexRetryAt) return Promise.resolve(null);
  return indexNeurons({
    neurons,
    model: VOYAGE_MODEL,
    embed: (texts) => embedTexts(texts, { inputType: "document", timeoutMs: 30_000 }),
    onProgress,
  }).then((r) => { lastIndexError = null; indexRetryAt = 0; return r; })
    .catch((err) => {
      lastIndexError = err?.message || String(err);
      indexRetryAt = Date.now() + (err?.status === 429 ? 2 * 60_000 : 5 * 60_000);
      console.warn("[semantic] indexado pausado:", lastIndexError);
      return null;
    });
}
