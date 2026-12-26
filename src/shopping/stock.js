/**
 * stock.js — Cuántas piezas quedan en casa (lógica pura)
 * MemoryCarl · Compras · Chef
 *
 * «El paquete de pescado trae 5 y usamos una»: lo que entra sale de las compras y lo que se gasta,
 * de las comidas anotadas con el Chef. No hay un inventario aparte que mantener.
 *   - No todo se anota: si entre dos compras nadie anotó que se usó, lo anterior se da por acabado.
 *   - Lo que el usuario corrige a mano manda, y desde ahí se sigue contando.
 */

import { normalizeLog, productOf, parseQty, daysBetween, allPurchases } from "./eatenLog.js?v=2150";
import { isWeighed, isLoose } from "./productMatch.js?v=2150";
import { findVersion, usualVersion, piecesIn, pieceGrams } from "./productVersions.js?v=2150";

const round1 = (n) => Math.round((Number(n) || 0) * 10) / 10;
/** Sin nada anotado, después de estos días ya no se puede asegurar cuántas quedan. */
const FRESH_DAYS = 7;

/** Piezas que entraron con una línea de compra; 0 si no se sabe. */
export function lineUnits(it, product) {
  if (Number(it?.units) > 0) return Number(it.units);
  const qty = Number(it?.qty) || 1;
  if (isLoose(product)) {
    if (Number(it?.pieces) > 0) return Number(it.pieces);
    if (qty > 1) return qty;
    return Number(product.price) > 0 ? Math.max(1, Math.round((Number(it?.price) || 0) / product.price)) : 0;
  }
  if (isWeighed(product)) return pieceGrams(product) && Number(it?.weight_g) > 0 ? round1((Number(it.weight_g) * qty) / pieceGrams(product)) : 0;
  return piecesIn(product, findVersion(product, it?.versionId) || usualVersion(product)) * qty;
}

/** Piezas que gastó un ingrediente; 0 si no se puede saber. */
export function usedUnits(ing, product) {
  const q = parseQty(ing?.qty);
  if (q?.u) return q.u;
  return q?.kg && pieceGrams(product) ? (q.kg * 1000) / pieceGrams(product) : 0;
}

const byDay = (map, id, date, n) => {
  if (!map.has(id)) map.set(id, new Map());
  const days = map.get(id);
  days.set(date, (days.get(date) || 0) + n);
};

/**
 * Prepara la cuenta de todos los productos.
 * @param {{ log, products, history?, movements?, purchases?, today }} data
 * @returns {{ of: (product) => null | { left, from, since, sure, byHand, over }, day: (product, date) => { in, out } }}
 *   left = piezas que quedan; from = las que había al empezar esta cuenta; since = desde qué día;
 *   sure = false si hace días que no se anota nada; over = se anotó más de lo que había
 */
export function stockBook({ log, products = [], history = [], movements = [], purchases = null, today = "" } = {}) {
  const L = normalizeLog(log);
  const lib = new Map(products.filter((p) => p?.id).map((p) => [p.id, p]));
  const ins = new Map();
  const outs = new Map();
  for (const e of purchases || allPurchases({ history, movements, products })) {
    const date = String(e?.date || "").slice(0, 10);
    if (!date || (today && date > today)) continue;
    for (const it of e.items || []) {
      const p = lib.get(it?.productId);
      const n = p ? lineUnits(it, p) : 0;
      if (n) byDay(ins, p.id, date, n);
    }
  }
  const names = new Map(); // el mismo nombre se repite en muchas comidas
  const find = (name) => { if (!names.has(name)) names.set(name, productOf(name, products)); return names.get(name); };
  for (const e of L.entries) {
    if (today && e.date > today) continue;
    for (const d of e.dishes) for (const i of d.ingredients || []) {
      const p = find(i.name);
      const n = p ? usedUnits(i, p) : 0;
      if (n) byDay(outs, p.id, e.date, n);
    }
  }
  const at = (map, id, date) => map.get(id)?.get(date) || 0;
  const handOf = (p) => [p.id, ...(p.mergedFrom || []).map((m) => m?.id)].map((id) => L.stock[id]).filter((s) => s && Number.isFinite(Number(s.left)) && s.date)
    .sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0))[0] || null;

  function of(p) {
    if (!p?.id) return null;
    const hand = handOf(p);
    if (!hand && !ins.has(p.id)) return null;
    let left = 0; let from = 0; let since = ""; let uses = 0; let over = false; let byHand = false;
    const spend = (n) => { over = n > left + 0.05; left = Math.max(0, left - n); uses++; };
    if (hand) {
      // Lo de ese mismo día ya estaba contado cuando corrigió; solo suma o resta lo que se anotó después
      left = Math.max(0, Number(hand.left) + (at(ins, p.id, hand.date) - (Number(hand.in) || 0)) - (at(outs, p.id, hand.date) - (Number(hand.out) || 0)));
      from = Math.max(left, Number(hand.left)); since = hand.date; byHand = true;
    }
    const days = [...new Set([...(ins.get(p.id)?.keys() || []), ...(outs.get(p.id)?.keys() || [])])].filter((d) => !hand || d > hand.date).sort();
    for (const d of days) {
      const n = at(ins, p.id, d);
      if (n) {
        const gap = since ? daysBetween(since, d) : 99;
        const keep = uses || gap <= (byHand ? FRESH_DAYS : 2) ? left : 0;
        left = keep + n; from = left; since = d; uses = 0; over = false; byHand = false;
      }
      const out = at(outs, p.id, d);
      if (out && since) spend(out);
    }
    return { left: round1(left), from: round1(from), since, byHand, over, sure: Boolean(uses) || !today || daysBetween(since, today) <= FRESH_DAYS };
  }
  return { of, day: (p, date) => ({ in: at(ins, p.id, date), out: at(outs, p.id, date) }) };
}

/** Lo que el usuario dice que queda hoy. book = stockBook con lo que ya está anotado. */
export function setLeft(log, product, left, { book, today, now = Date.now() }) {
  const out = normalizeLog(log);
  out.stock[product.id] = { left: Math.max(0, round1(left)), date: today, ...book.day(product, today), at: now };
  return out;
}

/** "quedan 4 de 5", "queda 1 de 5", "se acabó". */
export function leftText(s) {
  if (!s) return "";
  if (!(s.left > 0)) return "se acabó";
  return `${s.left <= 1 ? "queda" : "quedan"} ${s.left}${s.from > s.left ? ` de ${s.from}` : ""}`;
}
