/**
 * weekBreakdown.js — Clasificador de la semana (Semana de Casa)
 * MemoryCarl · Finanzas
 *
 * Ordena el gasto de una semana en un árbol: categoría → grupo → producto, con cuántas veces,
 * cuánto, y la comparación contra el promedio de las semanas anteriores. Las compras de
 * La Canasta se abren en sus productos (cada uno con su grupo: Carnes, Verduras, Snacks…).
 * Lógica pura: recibe los gastos ya decorados por buildDayEntries (_type respeta lo elegido a mano).
 */

import { classifyProductName, isGroup, groupEmoji } from "../shopping/productGroups.js";
import { movementItemLines } from "./purchaseChat.js";
import { WEEK_PICKS, WEEK_PICK_MAP } from "./weekPicks.js";

export const TOP_CATS = [
  { id: "mercado",    emoji: "🛒", label: "Mercado y compras" },
  { id: "casa",       emoji: "🏠", label: "Compras en la casa" },
  { id: "calle",      emoji: "🍽️", label: "Comida en la calle" },
  { id: "casa_comida", emoji: "🍲", label: "Comida en casa" },
  { id: "transporte", emoji: "🚌", label: "Transporte" },
  { id: "trabajo",    emoji: "💼", label: "Trabajo" },
  { id: "mascota",    emoji: "🐾", label: "Mascota" },
  { id: "casa_otros", emoji: "🧽", label: "Casa (limpieza, higiene)" },
  { id: "otro",       emoji: "📦", label: "Otros" },
];
const TOP_MAP = new Map(TOP_CATS.map((c) => [c.id, c]));

export const MEAL_LABEL = { desayuno: "🌅 Desayuno", almuerzo: "🍛 Almuerzo", cena: "🍗 Cena" };
export const UNCLASSIFIED = "Sin clasificar";

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
export const norm = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim();
const lineAmount = (it) => (Number(it?.price) || 0) * (Number(it?.qty) || 1);

/** Compra de La Canasta del gasto principal (no los "aparte"), con productos. */
export function purchaseForEntry(e, history = []) {
  if (!e || e.source !== "shopping" || !e.sourceListId) return null;
  if (String(e.sourceListId).includes("__")) return null;
  const h = (history || []).find((x) => x && x.sourceListId === e.sourceListId);
  return h && Array.isArray(h.items) && h.items.length ? h : null;
}

/** Grupo de un producto: biblioteca → el que trae → por nombre → lo que ya clasificó la IA. */
export function itemGroup(it, products = [], classCache = {}) {
  const prod = it?.productId ? (products || []).find((p) => p && p.id === it.productId) : null;
  if (prod && isGroup(prod.category)) return prod.category;
  if (isGroup(it?.category)) return it.category;
  const name = prod?.name || it?.name || "";
  const byName = classifyProductName(name);
  if (byName) return byName;
  const cached = classCache[String(name).toLowerCase()];
  return isGroup(cached) ? cached : UNCLASSIFIED;
}

/**
 * Productos de una compra que cuentan para ESTE gasto, con su monto.
 * Si la compra se partió (una parte "aparte" en otra categoría), se quitan esas cosas;
 * después se reparte el monto del gasto en proporción, así el árbol siempre suma lo pagado.
 */
function purchaseLines(e, hist, products, classCache, apartNotes = []) {
  let items = hist.items.map((it) => ({ it, group: itemGroup(it, products, classCache), amt: lineAmount(it) }));
  // Lo que se registró aparte: su gasto lleva los nombres de esas cosas en la nota ("➜ Detergente · Tottus")
  const notes = apartNotes.map((n) => norm(n)).filter(Boolean);
  let matched = false;
  if (notes.length) {
    const rest = items.filter((x) => { const n = norm(x.it.name); return !(n && notes.some((t) => t.includes(n))); });
    if (rest.length && rest.length < items.length) { items = rest; matched = true; }
  }
  // Si no se reconocen por la nota (o no están esos gastos), se adivina por la categoría de cada parte
  const apart = matched ? [] : (hist.financeParts || []).filter((p) => p && p.key !== "main");
  for (const p of apart) {
    const k = norm(p.key || p.category);
    const rest = items.filter((x) => !(norm(x.group) === k || norm(x.it.category) === k));
    if (rest.length && rest.length < items.length) items = rest;
  }
  const amount = Number(e.amount) || 0;
  const sum = items.reduce((s, x) => s + x.amt, 0);
  const factor = sum > 0 ? amount / sum : 0;
  if (!sum) return [{ group: UNCLASSIFIED, name: e.note || "Compra", amount, qty: 1 }];
  return items.map((x) => ({
    group: x.group,
    name: x.it.name || "—",
    amount: x.amt * factor,
    qty: Number(x.it.weight_g) > 0 ? 1 : Number(x.it.qty) || 1,
  }));
}

/** Nombre corto de un gasto suelto (sin el emoji ni la tienda que pone La Canasta). */
function entryName(e) {
  const raw = String(e.note || e.category || "Gasto").replace(/^[^\p{L}\p{N}]+/u, "").split(" · ")[0].trim();
  return raw || "Gasto";
}

const pickGroup = (p) => `${p.emoji} ${p.label}`;

/** Grupo de un gasto de mercado: el nombre dice más que una categoría como «Alimentos» o «Merienda». */
function marketGroup(cat, name, classCache) {
  const g = isGroup(cat) && cat !== "Otros" ? cat : classifyProductName(name) || classCache[name.toLowerCase()] || classifyProductName(cat);
  if (isGroup(g)) return g;
  return /merienda/i.test(cat) ? "Snacks y dulces" : "Compras sin detalle";
}

/** Dónde va un gasto suelto: categoría de arriba + grupo. */
function placeEntry(e, classCache) {
  const type = String(e._type || "otro");
  const cat = String(e.category || "");
  const name = entryName(e);
  const pick = WEEK_PICK_MAP.get(type);
  if (pick) return { top: pick.place, group: pickGroup(pick) };
  // Una compra (pan, pollo, Pepsi…) no es comida en la calle, salvo que se haya anotado así
  const bought = e.source === "shopping" && !e.weekType && !/comida en la calle/i.test(cat) && !/en casa/i.test(cat);
  if (bought && ["desayuno", "almuerzo", "cena"].includes(type)) return { top: "mercado", group: marketGroup(cat, name, classCache) };
  if (["desayuno", "almuerzo", "cena"].includes(type)) {
    const home = /en casa/i.test(cat);
    return { top: home ? "casa_comida" : "calle", group: MEAL_LABEL[type] };
  }
  if (type === "mercado") {
    return { top: "mercado", group: marketGroup(cat, name, classCache) };
  }
  const top = TOP_MAP.has(type) ? type : "otro";
  return { top, group: cat || "Sin categoría" };
}

function groupLabel(id) {
  if (Object.values(MEAL_LABEL).includes(id)) return id;
  if (isGroup(id)) return `${groupEmoji(id)} ${id}`;
  if (id === UNCLASSIFIED) return `❔ ${id}`;
  return id;
}

/**
 * Cada gasto de la semana como líneas clasificadas (una compra de La Canasta da una línea por producto).
 * @returns {Array<{ day, top, group, name, amount, qty, entryId, first }>} `first` marca la primera línea de cada gasto.
 */
export function classifyLines(dayEntries, { history = [], products = [], classCache = {} } = {}) {
  const out = [];
  // Notas de los gastos "aparte" de cada compra (sourceListId "basket_x__Categoria")
  const apartNotes = new Map();
  for (const entries of Object.values(dayEntries || {})) for (const e of entries || []) {
    const sid = String(e?.sourceListId || "");
    const i = sid.indexOf("__");
    if (i > 0) { const base = sid.slice(0, i); apartNotes.set(base, [...(apartNotes.get(base) || []), e.note || ""]); }
  }
  for (const [day, entries] of Object.entries(dayEntries || {})) {
    for (const e of entries || []) {
      const amount = Number(e.amount) || 0;
      if (amount <= 0) continue;
      const hist = purchaseForEntry(e, history);
      if (hist) {
        // Si en Semana le cambiaste el tipo a la compra (Mascota, Trabajo…), ese tipo manda
        const placed = e.weekType && e.weekType !== "mercado" ? placeEntry(e, classCache) : null;
        const top = placed ? placed.top : "mercado";
        const picked = WEEK_PICK_MAP.has(e._type) && placed;   // Trabajo/Casa: los productos van dentro de lo elegido
        purchaseLines(e, hist, products, classCache, apartNotes.get(e.sourceListId) || []).forEach((l, i) =>
          out.push({ day, top, group: picked ? placed.group : l.group, name: l.name, amount: l.amount, qty: l.qty, entryId: e.id, first: i === 0 }));
        continue;
      }
      const { top, group } = placeEntry(e, classCache);
      // 🛒 Compra escrita en el chat de Finanzas: una línea por producto
      const parts = movementItemLines(e);
      if (parts && parts.length) {
        parts.forEach((p, i) => {
          const g = classifyProductName(p.name) || classCache[p.name.toLowerCase()];
          const asMarket = (!e.weekType || e.weekType === "mercado") && (top === "mercado" || isGroup(g));
          out.push({ day, top: asMarket ? "mercado" : top, group: asMarket ? (isGroup(g) ? g : "Compras sin detalle") : group, name: p.name, amount: p.amount, qty: Number(e.items[i]?.qty) || 1, entryId: e.id, first: i === 0 });
        });
        continue;
      }
      out.push({ day, top, group, name: entryName(e), amount, qty: 1, entryId: e.id, first: true });
    }
  }
  return out;
}

const FOOD_IN_MARKET = new Set(["Panadería", "Lácteos y huevos", "Carnes", "Pollo", "Pescados y mariscos", "Verduras",
  "Frutas", "Abarrotes", "Embutidos", "Comida preparada"]);

/** A cuál de las seis opciones (trabajo/casa) pertenece una línea, o null. */
export function pickOfLine(l) {
  if (l.top === "trabajo" || l.top === "casa") return WEEK_PICKS.find((p) => p.place === l.top && pickGroup(p) === l.group)?.id || null;
  if (l.top === "casa_comida") return "casa_comida";
  if (l.top === "mercado") {
    if (l.group === "Bebidas") return "casa_bebida";
    if (l.group === "Snacks y dulces") return "casa_merienda";
    if (FOOD_IN_MARKET.has(l.group)) return "casa_comida";
  }
  return null;
}

/** Totales de las seis opciones, más las compras de mercado que no dicen qué fueron. */
export function pickTotals(lines = []) {
  const totals = Object.fromEntries(WEEK_PICKS.map((p) => [p.id, 0]));
  let unknown = 0;
  for (const l of lines) {
    const id = pickOfLine(l);
    if (id) totals[id] += l.amount;
    else if (l.top === "mercado" && (l.group === UNCLASSIFIED || l.group === "Compras sin detalle")) unknown += l.amount;
  }
  for (const id of Object.keys(totals)) totals[id] = round2(totals[id]);
  return { totals, unknown: round2(unknown) };
}

/** Totales planos de una semana: { total, cats: {top: {total, count, groups: {g: {total, count, items: Map}}}} } */
function flatten(dayEntries, ctx = {}) {
  const out = { total: 0, cats: {} };
  for (const l of classifyLines(dayEntries, ctx)) {
    const c = (out.cats[l.top] ||= { total: 0, count: 0, groups: {} });
    const g = (c.groups[l.group] ||= { total: 0, count: 0, items: new Map() });
    c.total += l.amount; g.total += l.amount; out.total += l.amount;
    if (l.first) c.count += 1;
    g.count += 1;
    const k = norm(l.name);
    const cur = g.items.get(k) || { name: l.name, total: 0, count: 0, qty: 0 };
    cur.total += l.amount; cur.count += 1; cur.qty += l.qty;
    g.items.set(k, cur);
  }
  return out;
}

/** ¿El cambio contra el promedio vale la pena mostrarlo? */
function trend(total, avg, weeks) {
  if (!weeks) return null;
  const delta = total - avg;
  if (avg <= 0) return total > 0 ? { dir: "new", delta: round2(delta) } : null;
  if (Math.abs(delta) < Math.max(5, avg * 0.15)) return { dir: "eq", delta: round2(delta) };
  return { dir: delta > 0 ? "up" : "down", delta: round2(delta) };
}

/**
 * Árbol de la semana.
 * @param {object} current - buildDayEntries de la semana
 * @param {object[]} previous - buildDayEntries de las semanas anteriores (las vacías no cuentan en el promedio)
 * @returns {{ total, avg, weeksCompared, trend, cats: Array, insights: string[] }}
 */
export function buildWeekBreakdown(current, previous = [], ctx = {}) {
  const now = flatten(current, ctx);
  const prev = (previous || []).map((p) => flatten(p, ctx)).filter((p) => p.total > 0);
  const n = prev.length;
  const avgOf = (fn) => (n ? prev.reduce((s, p) => s + fn(p), 0) / n : 0);

  const cats = Object.entries(now.cats).map(([id, c]) => {
    const meta = TOP_MAP.get(id) || TOP_MAP.get("otro");
    const avg = avgOf((p) => p.cats[id]?.total || 0);
    const groups = Object.entries(c.groups).map(([gid, g]) => {
      const gAvg = avgOf((p) => p.cats[id]?.groups[gid]?.total || 0);
      const items = [...g.items.values()]
        .map((it) => ({ name: it.name, total: round2(it.total), count: it.count, qty: round2(it.qty) }))
        .sort((a, b) => b.total - a.total);
      return { id: gid, label: groupLabel(gid), total: round2(g.total), count: g.count, avg: round2(gAvg), trend: trend(g.total, gAvg, n), items };
    }).sort((a, b) => b.total - a.total);
    return { id, emoji: meta.emoji, label: meta.label, total: round2(c.total), count: c.count, share: now.total ? c.total / now.total : 0, avg: round2(avg), trend: trend(c.total, avg, n), groups };
  }).sort((a, b) => b.total - a.total);

  // Lo que bajó a cero esta semana también es noticia
  const missing = [];
  if (n) {
    const ids = new Set(prev.flatMap((p) => Object.keys(p.cats)));
    for (const id of ids) if (!now.cats[id]) {
      const avg = avgOf((p) => p.cats[id]?.total || 0);
      if (avg >= 10) missing.push({ id, label: (TOP_MAP.get(id) || TOP_MAP.get("otro")).label, avg: round2(avg) });
    }
  }

  const avg = avgOf((p) => p.total);
  return {
    total: round2(now.total),
    avg: round2(avg),
    weeksCompared: n,
    trend: trend(now.total, avg, n),
    cats,
    missing,
    insights: buildInsights(cats, missing, n),
  };
}

const soles = (n) => `S/ ${Math.abs(Number(n) || 0).toFixed(0)}`;

/** Hasta 3 frases cortas: dónde se fue la plata y qué cambió. */
export function buildInsights(cats, missing = [], weeks = 0) {
  const out = [];
  if (!cats.length) return out;
  const top = cats[0];
  out.push(`${top.emoji} ${top.label} se llevó ${Math.round(top.share * 100)}% (${soles(top.total)})`);

  const groups = cats.flatMap((c) => c.groups.map((g) => ({ ...g, cat: c })));
  if (weeks) {
    const ups = groups.filter((g) => g.trend?.dir === "up").sort((a, b) => b.trend.delta - a.trend.delta);
    const downs = groups.filter((g) => g.trend?.dir === "down").sort((a, b) => a.trend.delta - b.trend.delta);
    if (ups[0]) out.push(`▲ ${ups[0].label}: ${soles(ups[0].trend.delta)} más que tu promedio`);
    if (downs[0]) out.push(`▼ ${downs[0].label}: ${soles(downs[0].trend.delta)} menos que tu promedio`);
    else if (missing[0]) out.push(`▼ Sin ${missing[0].label.toLowerCase()} esta semana (promedio ${soles(missing[0].avg)})`);
  }
  if (out.length < 3) {
    const calle = cats.find((c) => c.id === "calle");
    if (calle && calle !== top) out.push(`🍽️ Comiste ${calle.count} ${calle.count === 1 ? "vez" : "veces"} en la calle: ${soles(calle.total)}`);
  }
  if (out.length < 3) {
    const unc = groups.find((g) => g.id === UNCLASSIFIED);
    if (unc) out.push(`❔ ${unc.items.length} producto${unc.items.length === 1 ? "" : "s"} sin grupo (${soles(unc.total)}): clasifícalos en La Canasta`);
  }
  return out.slice(0, 3);
}
