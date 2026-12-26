/**
 * deletedProducts.js — Borrar un producto de la biblioteca sin que vuelva
 * MemoryCarl · Compras
 *
 * Al bajar de la nube los productos se unen, así que quitar uno de la lista no basta: hay que
 * recordar que se borró. Se guarda el producto entero para poder recuperarlo. El registro viaja
 * con las compras (módulo "shopping"); entre teléfonos gana lo último que se hizo.
 *
 * Lo que ya se compró no se toca: el historial y los gastos siguen igual.
 */

import { itemKey } from "./basketEngine.js?v=2155";

export const DELETED_KEY = "memorycarl_products_deleted_v1";

const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
const live = (rec) => Object.values(obj(rec)).filter((d) => d?.id && !d.back);
const localDay = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

export function loadDeleted() {
  try { return obj(JSON.parse(localStorage.getItem(DELETED_KEY) || "{}")); } catch (_e) { return {}; }
}
export function saveDeleted(rec) {
  try { localStorage.setItem(DELETED_KEY, JSON.stringify(obj(rec))); } catch (_e) { /* sin espacio */ }
}

/** Une dos registros: en cada producto gana lo último (borrar o recuperar). */
export function mergeDeleted(a, b) {
  const out = { ...obj(a) };
  for (const [id, d] of Object.entries(obj(b))) if (d?.id && (!out[id] || (d.at || 0) > (out[id].at || 0))) out[id] = d;
  return out;
}

/** Borra productos de la lista y los anota. @returns {{ products, deleted, count }} */
export function deleteProducts(products = [], ids = [], deleted = {}, { now = Date.now() } = {}) {
  const gone = new Set(ids.map(String));
  const out = { ...obj(deleted) };
  let count = 0;
  for (const p of products) {
    if (!p?.id || !gone.has(String(p.id))) continue;
    out[p.id] = { id: p.id, at: now, product: p };
    count++;
  }
  return { products: products.filter((p) => !gone.has(String(p?.id))), deleted: out, count };
}

/** Recupera un producto borrado, tal como estaba. */
export function restoreDeleted(products = [], id, deleted = {}, { now = Date.now() } = {}) {
  const d = obj(deleted)[id];
  if (!d || d.back || !d.product) return { products, deleted, restored: null };
  const restored = { ...d.product, updatedAt: new Date(now).toISOString() };
  return {
    products: products.some((p) => p?.id === id) ? products : [...products, restored],
    deleted: { ...deleted, [id]: { id, at: now, back: true } },
    restored,
  };
}

/** Los borrados, el último primero. */
export const deletedList = (deleted) => live(deleted).filter((d) => d.product?.name).sort((a, b) => (b.at || 0) - (a.at || 0));

/** Quita lo borrado, y también lo que se había unido a un producto borrado. */
export function withoutDeleted(products = [], deleted = {}) {
  const ids = new Set(live(deleted).flatMap((d) => [d.id, ...(d.product?.mergedFrom || []).map((m) => m?.id)]).filter(Boolean).map(String));
  if (!ids.size) return products;
  const out = products.filter((p) => !ids.has(String(p?.id)));
  return out.length === products.length ? products : out;
}

/**
 * Las compras viejas siguen enseñando su ritmo: sin esto, «toca comprar» seguiría nombrando lo borrado.
 * Si lo volvieron a comprar después de borrarlo, cuenta otra vez.
 */
export function forgetDeleted(rhythm, deleted = {}, products = []) {
  const alive = new Set(products.flatMap((p) => [`p:${p?.id}`, itemKey({ name: p?.name })]));
  const drop = new Map();
  for (const d of live(deleted)) {
    const p = d.product || {};
    const day = localDay(d.at || 0);
    for (const id of [d.id, ...(p.mergedFrom || []).map((m) => m?.id)]) if (id) drop.set(`p:${id}`, day);
    for (const name of [p.name, ...(p.aka || [])]) if (name) drop.set(itemKey({ name }), day);
  }
  if (!drop.size) return rhythm;
  return new Map([...rhythm].filter(([k, s]) => {
    const day = alive.has(k) ? undefined : drop.get(k) ?? drop.get(itemKey({ name: s?.name }));
    return day === undefined || String(s?.lastDate || "") > day;
  }));
}
