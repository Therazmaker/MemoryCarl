/**
 * missingList.js — "Lo que falta": la lista que se va anotando en casa cuando algo se acaba.
 * MemoryCarl · Compras · La Canasta
 *
 * Funciones puras (sin DOM ni localStorage) para que se puedan probar:
 * - addMissing: agrega una o varias cosas ("leche", "arroz, 2 kg azúcar y aceite") sin repetir.
 * - toggleGot / removeMissing / clearGot: tachar en la tienda, quitar, limpiar lo tachado.
 * - missingText: la lista como texto para que Carl la revise al ir a comprar.
 * - removeBought: al guardar una compra, se quitan solas las cosas que ya se compraron.
 */

import { parseListText, matchProduct } from "./basketEngine.js?v=2149";

export const MISSING_KEY = "memorycarl_basket_missing_v1";

const fold = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim();
const newId = () => `mf_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

/** Lo guardado puede venir de otra versión: se queda solo lo que tiene nombre. */
export function normalizeMissing(list) {
  return (Array.isArray(list) ? list : [])
    .filter((x) => x && typeof x === "object" && String(x.name || "").trim())
    .map((x) => ({ id: String(x.id || newId()), text: String(x.text || x.name).trim(), name: String(x.name).trim(), addedAt: Number(x.addedAt) || 0, got: Boolean(x.got) }));
}

const cleanText = (raw) => String(raw || "")
  .replace(/^\s*(?:[-*•·▪◦✓✔☐☑✅⬜]|\[\s?[xX]?\s?\]|\d+[.)]\s)\s*/, "")
  .replace(/^(?:yo\s+|ya\s+)?(?:se\s+(?:acab[óo]|termin[óo])\s+(?:el|la|los|las)?\s*|(?:nos\s+|me\s+)?faltan?\s+|falta\s+|necesito\s+|necesitamos\s+|hay que comprar\s+|comprar\s+)/i, "")
  .trim();

/**
 * Agrega lo escrito. Si ya estaba (pendiente o tachado), no se duplica: vuelve a quedar pendiente
 * y se actualiza la cantidad si la nueva la trae.
 * @returns {{ list: Array, added: string[], repeated: string[] }}
 */
export function addMissing(list, text, { now = Date.now() } = {}) {
  const out = normalizeMissing(list);
  const added = [];
  const repeated = [];
  let parsed = parseListText(text);
  // Una sola palabra rara que el lector de listas no toma ("Sapolio"): igual se anota
  if (!parsed.length && /[a-zñáéíóú]/i.test(String(text || ""))) {
    const t = cleanText(text);
    if (t) parsed = [{ raw: t, name: t.charAt(0).toUpperCase() + t.slice(1) }];
  }
  for (const p of parsed) {
    const name = String(p.name || "").trim();
    if (!name) continue;
    const t = cleanText(p.raw) || name;
    const prev = out.find((x) => fold(x.name) === fold(name));
    if (prev) {
      prev.got = false;
      if (fold(t) !== fold(prev.name)) prev.text = t;
      repeated.push(prev.name);
      continue;
    }
    out.push({ id: newId(), text: t, name, addedAt: now, got: false });
    added.push(name);
  }
  return { list: out, added, repeated };
}

export const toggleGot = (list, id) => normalizeMissing(list).map((x) => (x.id === id ? { ...x, got: !x.got } : x));
export const removeMissing = (list, id) => normalizeMissing(list).filter((x) => x.id !== id);
export const clearGot = (list) => normalizeMissing(list).filter((x) => !x.got);
export const pendingMissing = (list) => normalizeMissing(list).filter((x) => !x.got);

/** La lista (solo lo pendiente) como texto, una cosa por línea. */
export function missingText(list) {
  return pendingMissing(list).map((x) => x.text || x.name).join("\n");
}

/**
 * Quita de la lista lo que se acaba de comprar.
 * @param {Array<{name:string, productId?:string}>} boughtItems
 * @param {Array} products biblioteca, para que "leche" se reconozca en "Leche Gloria 1L"
 * @returns {{ list: Array, removed: string[] }}
 */
export function removeBought(list, boughtItems = [], products = []) {
  const items = normalizeMissing(list);
  const bought = (Array.isArray(boughtItems) ? boughtItems : []).filter((b) => b && b.name);
  if (!bought.length) return { list: items, removed: [] };
  const boughtIds = new Set(bought.map((b) => b.productId).filter(Boolean));
  const removed = [];
  const keep = items.filter((x) => {
    const asBought = matchProduct(x.name, bought) || bought.find((b) => fold(b.name) === fold(x.name));
    const inLibrary = boughtIds.size ? matchProduct(x.name, products) : null;
    const hit = asBought || (inLibrary && boughtIds.has(inLibrary.id));
    if (hit) removed.push(x.name);
    return !hit;
  });
  return { list: keep, removed };
}
