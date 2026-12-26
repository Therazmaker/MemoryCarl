/**
 * eatenLog.js — Lo que comieron y la semana estándar
 * MemoryCarl · Compras · Chef y La Canasta
 *
 * El usuario le cuenta al Chef qué comió ("hoy almorcé pollo guisado con arroz"). De ahí:
 *   - cada plato queda como receta de casa (homeRecipes.js) y la comida queda anotada aquí,
 *   - se cruza con las compras para ver de dónde salió cada ingrediente,
 *   - con varios días anotados se forma la semana estándar (qué plato y cuántas veces),
 *   - y de la semana estándar + lo planeado + lo que ya toca + lo que falta sale la compra.
 * La lista la corrige el usuario; lo que quita o cambia se recuerda para la próxima.
 */

import { matchProduct, itemKey, isWeighed } from "./basketEngine.js?v=2155";
import { resolveProduct, piecesIn, pieceGrams, unitPriceAt, defaultVersion, findVersion, usualVersion, normalizeSize, withMergedIds } from "./productVersions.js?v=2155";
import { normName, loadRecipes, saveRecipes, loadHabits, saveHabits } from "./homeRecipes.js?v=2155";

export const EATEN_KEY = "memorycarl_eaten_log_v1";
export const EATEN_MEALS = ["desayuno", "almuerzo", "merienda", "cena"];
export const MEAL_EMOJI = { desayuno: "☕", almuerzo: "🍛", merienda: "🍎", cena: "🌙" };
/** Con menos días anotados todavía no se puede hablar de una semana. */
export const MIN_DAYS = 5;
const WINDOW_DAYS = 28;

const DAY = 86400000;
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const isIso = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ""));
const noon = (iso) => new Date(`${String(iso).slice(0, 10)}T12:00:00`).getTime();
const isoOf = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
export const daysBetween = (a, b) => Math.round((noon(b) - noon(a)) / DAY);

// ─── Guardado ─────────────────────────────────────────────────────────────────

const ls = () => (typeof localStorage !== "undefined" ? localStorage : null);
const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});

/** entries: comidas; deleted: ids borrados; dishes: veces por semana puestas a mano; items: lo aprendido de la lista; portions: gramos por pan corregidos a mano (portions.js); stock: piezas que quedan, corregidas a mano (stock.js); have: «Ya tengo» (atHome.js) */
export function normalizeLog(v) {
  return {
    entries: (Array.isArray(v?.entries) ? v.entries : []).filter((e) => e && e.id && isIso(e.date) && Array.isArray(e.dishes)),
    deleted: { ...obj(v?.deleted) }, dishes: { ...obj(v?.dishes) }, items: { ...obj(v?.items) }, portions: { ...obj(v?.portions) }, stock: { ...obj(v?.stock) }, have: { ...obj(v?.have) },
  };
}
export function loadEaten() {
  try { return normalizeLog(JSON.parse(ls()?.getItem(EATEN_KEY) || "null")); } catch (_e) { return normalizeLog(null); }
}
export function saveEaten(log) { try { ls()?.setItem(EATEN_KEY, JSON.stringify(normalizeLog(log))); } catch (_e) { /* sin espacio */ } }

// ─── Entender "qué comí" ──────────────────────────────────────────────────────

const PAST_RE = /\b(comi|almorce|cene|desayune|merende|comimos|hemos comido|he comido|comieron|almorzaron|cenaron|desayunaron)\b/;
// «Usamos una pieza de pescado»
const USED_RE = /\b(usamos|use|uso|usaron|gastamos|gaste)\b.*\b(piezas?|filetes?|presas?|postas?|unidad(es)?|huevos?)\b/;
const NOW_OR_PAST_RE = /\b(almorzamos|cenamos|desayunamos|merendamos)\b/;
const FUTURE_RE = /\b(manana|vamos a|voy a|van a|toca|lunes|martes|miercoles|jueves|viernes|sabado|domingo)\b/;
const READY_HOUR = { desayun: 9, almorz: 14, merend: 17, cen: 20 };

/** "Ayer cené lentejas" → true. "Mañana almorzamos pollo" → false. "Hoy almorzamos…" depende de la hora. */
export function looksLikeEaten(text = "", { hour = new Date().getHours() } = {}) {
  const t = normName(text);
  if (t.length < 8 || /\?\s*$/.test(String(text)) || /\b(que|cuanto|cuando)\s+(comi|almorce|cene|desayune|comimos)\b/.test(t)) return false;
  // Con precio es un gasto: lo registra Finanzas
  if (/\bs\/\.?\s*\d|\d+(\.\d+)?\s*(soles|sol|lucas)\b/i.test(String(text))) return false;
  if (PAST_RE.test(t) || USED_RE.test(t)) return true;
  const m = t.match(NOW_OR_PAST_RE);
  if (!m) return false;
  if (/\b(ayer|anoche|anteayer)\b/.test(t)) return true;
  if (FUTURE_RE.test(t)) return false;
  const k = Object.keys(READY_HOUR).find((x) => m[0].startsWith(x));
  return hour >= (READY_HOUR[k] ?? 0);
}

const WEEK_KEYS = ["domingo", "lunes", "martes", "miercoles", "jueves", "viernes", "sabado"];
/** "ayer" / "martes" / "2026-12-20" → la fecha pasada más cercana (hoy si coincide). Nunca en el futuro. */
export function resolvePastDay(day = "hoy", todayIso = "") {
  if (isIso(day)) return day <= todayIso ? day : todayIso;
  const d = normName(day);
  let back = 0;
  if (d === "ayer" || d === "anoche") back = 1;
  else if (d === "anteayer" || d === "antes de ayer") back = 2;
  else if (WEEK_KEYS.includes(d)) back = (new Date(noon(todayIso)).getDay() - WEEK_KEYS.indexOf(d) + 7) % 7;
  return isoOf(noon(todayIso) - back * DAY);
}

/**
 * Anota lo que comieron. Una entrada por comida; si ese día y comida ya tienen el mismo plato, se
 * reemplaza (no se cuenta dos veces).
 * @param {Array} dishes [{ name, mealType, portions, ingredients, recipeId, place: "casa"|"calle", leftover }]
 */
export function addEaten(log, { date, text = "", dishes = [] }, { now = Date.now() } = {}) {
  const out = normalizeLog(log);
  const byMeal = new Map();
  for (const d of dishes) {
    if (!String(d?.name || "").trim()) continue;
    const meal = EATEN_MEALS.includes(d.mealType) ? d.mealType : "almuerzo";
    if (!byMeal.has(meal)) byMeal.set(meal, []);
    byMeal.get(meal).push({
      name: String(d.name).trim(),
      key: normName(d.name),
      recipeId: d.recipeId || "",
      portions: d.eaters?.length && Number(d.portions) > 0 ? round2(d.portions) : Math.max(1, Math.round(Number(d.portions) || 1)),
      place: d.place === "calle" ? "calle" : "casa",
      ...(d.leftover ? { leftover: true } : {}),
      ...(d.eaters?.length ? { eaters: d.eaters.map((x) => ({ who: String(x.who), n: Number(x.n) || 1 })), unit: String(d.unit || "") } : {}),
      // Lo de la calle y las sobras no gastan ingredientes ese día
      ingredients: d.place === "calle" || d.leftover ? [] : (d.ingredients || []).filter((i) => String(i?.name || "").trim())
        .map((i) => ({ name: String(i.name).trim(), qty: String(i.qty || "").trim(), cost: round2(i.cost), kind: i.kind || "base",
          ...(i.each ? { each: true, ...(i.whole ? { whole: true } : {}), base: Number(i.base) || 0, per: Number(i.per) || 0, unitCost: Number(i.unitCost) || 0 } : {}) })),
    });
  }
  const saved = [];
  for (const [mealType, list] of byMeal) {
    const prev = out.entries.find((e) => e.date === date && e.mealType === mealType);
    if (prev) {
      const keys = new Set(list.map((d) => d.key));
      prev.dishes = [...prev.dishes.filter((d) => !keys.has(d.key)), ...list];
      prev.updatedAt = now;
      saved.push(prev);
    } else {
      const e = { id: `et_${date}_${mealType}`, date, mealType, text: String(text).slice(0, 300), dishes: list, createdAt: now, updatedAt: now };
      delete out.deleted[e.id];
      out.entries.push(e);
      saved.push(e);
    }
  }
  out.entries.sort((a, b) => b.date.localeCompare(a.date) || EATEN_MEALS.indexOf(b.mealType) - EATEN_MEALS.indexOf(a.mealType));
  return { log: out, saved };
}

/** Por qué no hay compra de un ingrediente: "tenia" (ya lo tenían) o "regalo" (se lo dieron). "" lo olvida. */
export function setIngredientSource(log, id, name, why, { now = Date.now() } = {}) {
  const out = normalizeLog(log);
  out.entries = out.entries.map((e) => {
    if (e.id !== id) return e;
    const sources = { ...obj(e.sources) };
    if (why === "tenia" || why === "regalo") sources[normName(name)] = why; else delete sources[normName(name)];
    return { ...e, sources, updatedAt: now };
  });
  return out;
}

export function removeEaten(log, id, { now = Date.now() } = {}) {
  const out = normalizeLog(log);
  out.entries = out.entries.filter((e) => e.id !== id);
  out.deleted[id] = now;
  return out;
}

// ─── Compras de todos lados ───────────────────────────────────────────────────

const HOME_CATS = /^(alimentos|mercado|panes|hogar|cena en casa|limpieza|mascotas|despensa|supermercado)$/;

/**
 * Compras guardadas en La Canasta + productos anotados en el Chat de compras de Finanzas.
 * De Finanzas solo entra lo de la casa (no almuerzos en la calle ni la gaseosa del trabajo) y que
 * esté en la biblioteca. Lo que registró La Canasta en Finanzas no trae `items`: no se duplica.
 */
export function allPurchases({ history = [], movements = [], products = [] } = {}) {
  const extra = [];
  for (const m of movements || []) {
    if (m?.type !== "expense" || !Array.isArray(m.items) || !m.items.length || m.archived) continue;
    if (!HOME_CATS.test(normName(m.category))) continue;
    const items = m.items.map((it) => {
      const r = resolveProduct({ name: it?.name, brand: it?.brand, size: it?.size, productId: it?.productId }, products);
      const p = r.product;
      if (!p) return null;
      const paid = Number(it.amount) || Number(it.price) || 0;
      const base = { name: p.name, productId: p.id, category: p.category || "", qty: 1, price: paid, ...(Number(it.units) > 0 ? { units: Number(it.units) } : {}) };
      if (isWeighed(p)) {
        const kg = it.unit === "kg" ? Number(it.qty) : it.unit === "g" ? Number(it.qty) / 1000 : unitPriceAt(p, null, m.store) > 0 ? paid / unitPriceAt(p, null, m.store) : 0;
        return kg > 0 ? { ...base, weight_g: Math.round(kg * 1000) } : base;
      }
      const qty = Math.max(1, Number(it.qty) || 1);
      const each = round2(paid / qty);
      const v = findVersion(p, it.versionId) || r.version || (r.brand || r.size ? null : defaultVersion(p, each, m.store));
      return { ...base, qty, price: each, ...(v ? { versionId: v.id } : {}) };
    }).filter(Boolean);
    if (items.length) extra.push({ id: `fin_${m.id}`, date: isoOf(new Date(m.date).getTime()), store: m.store || "", buyer: "", items, fromFinance: true });
  }
  return [...withMergedIds(history || [], products), ...extra];
}

// ─── Cruce: lo que comieron con lo que compraron ──────────────────────────────

const cleanIng = (name) => String(name || "").replace(/\(.*?\)/g, " ")
  .replace(/\s+(para|al gusto|picad[oa]s?|cocid[oa]s?|rallad[oa]s?|fresc[oa]s?|molid[oa] fresc[oa])\b.*$/i, "").trim();
/** El producto de la biblioteca de un ingrediente ("Aceite para freír" → "Aceite"). */
export const productOf = (name, products = []) => matchProduct(name, products) || matchProduct(cleanIng(name), products) || resolveProduct({ name: cleanIng(name) }, products).product;

/** Cuántos días antes se busca la compra: lo fresco dura poco, los condimentos y el aceite, meses. */
const lookback = (ing) => (ing.kind === "base" ? 21 : 75);

/** Compras por producto: clave → [{ date, name }] de la más nueva a la más vieja. */
function purchaseIndex(purchases) {
  const idx = new Map();
  for (const e of purchases || []) {
    const date = String(e?.date || "").slice(0, 10);
    if (!isIso(date)) continue;
    for (const it of e.items || []) {
      if (!it?.name) continue;
      const k = itemKey(it);
      if (!idx.has(k)) idx.set(k, { name: it.name, category: it.category || "", productId: it.productId || "", dates: [] });
      idx.get(k).dates.push(date);
    }
  }
  for (const v of idx.values()) v.dates.sort((a, b) => b.localeCompare(a));
  return idx;
}

function findBought(ing, products, idx) {
  const p = productOf(ing.name, products);
  if (p && idx.has(`p:${p.id}`)) return idx.get(`p:${p.id}`);
  const rows = [...idx.values()];
  return matchProduct(cleanIng(ing.name), rows);
}

/**
 * De dónde salió cada ingrediente de una comida: la última compra antes de ese día.
 * @returns {Array<{ name, kind, bought: string|null, daysBefore: number|null, why: "tenia"|"regalo"|"" }>}
 *   why = lo que dijo el usuario cuando no aparece la compra
 */
export function crossEntry(entry, { purchases = [], products = [], index = null } = {}) {
  const idx = index || purchaseIndex(purchases);
  const seen = new Map();
  for (const d of entry?.dishes || []) for (const ing of d.ingredients || []) {
    const k = normName(ing.name);
    if (!k || seen.has(k)) continue;
    const row = findBought(ing, products, idx);
    const date = row?.dates.find((x) => x <= entry.date && daysBetween(x, entry.date) <= lookback(ing)) || null;
    seen.set(k, { name: ing.name, kind: ing.kind, bought: date, daysBefore: date ? daysBetween(date, entry.date) : null, why: date ? "" : entry.sources?.[k] || "" });
  }
  return [...seen.values()];
}

const NOT_FOOD = /limpieza|higiene|mascota|beb[eé]|bebida|otros|snack|preparada/i;
/** Comida comprada hace 3 a 14 días que no aparece en ninguna comida anotada desde entonces. */
export function unusedPurchases(log, { purchases = [], products = [], today = "" } = {}) {
  const entries = normalizeLog(log).entries;
  if (!entries.length) return [];
  const first = entries.reduce((a, e) => (e.date < a ? e.date : a), today);
  const out = [];
  for (const row of purchaseIndex(purchases).values()) {
    const last = row.dates.find((d) => d <= today);
    const ago = last ? daysBetween(last, today) : 99;
    const cat = products.find((p) => p.id === row.productId)?.category || row.category;
    // Antes de la primera comida anotada no se puede saber si se usó
    if (ago < 3 || ago > 14 || last < first || NOT_FOOD.test(cat)) continue;
    const used = entries.some((e) => e.date >= last && e.dishes.some((d) => (d.ingredients || []).some((i) => {
      const p = productOf(i.name, products);
      return p && row.productId ? p.id === row.productId : Boolean(matchProduct(cleanIng(i.name), [row]));
    })));
    if (!used) out.push({ name: row.name, date: last, daysAgo: ago });
  }
  return out.sort((a, b) => b.daysAgo - a.daysAgo).slice(0, 6);
}

// ─── Semana estándar ──────────────────────────────────────────────────────────

/**
 * Qué comen en una semana normal, según los últimos 28 días. Los días sin anotar no cuentan como
 * "no comieron": las veces por semana se calculan sobre los días anotados.
 * Lo que el usuario fijó a mano (log.dishes[clave].perWeek) manda; 0 lo saca.
 */
export function standardWeek(log, { today = "", recipes = [] } = {}) {
  const L = normalizeLog(log);
  const recent = L.entries.filter((e) => e.date <= today && daysBetween(e.date, today) < WINDOW_DAYS);
  const daysLogged = new Set(recent.map((e) => e.date)).size;
  const map = new Map();
  let street = 0;
  for (const e of recent) for (const d of e.dishes) {
    if (d.place === "calle") { street++; continue; }
    const k = `${e.mealType}|${d.key}`;
    const cur = map.get(k) || { id: k, key: d.key, name: d.name, mealType: e.mealType, times: 0, cooked: 0, last: "" };
    cur.times += 1;
    if (!d.leftover) cur.cooked += 1;
    if (e.date >= cur.last) cur.last = e.date;
    // La receta guardada (la última corrección) manda; si no está, lo anotado ese día
    if (!d.leftover && (!cur.date || e.date > cur.date)) { cur.date = e.date; cur.ingredients = d.ingredients; cur.portions = d.portions; }
    map.set(k, cur);
  }
  const ready = daysLogged >= MIN_DAYS;
  const dishes = [...map.values()].map((d) => {
    const manual = L.dishes[d.id];
    const fixed = Number.isFinite(manual?.perWeek);
    // Menos de una vez cada dos semanas y pico no es parte de la semana normal (queda en "de vez en cuando")
    const rate = daysLogged ? (d.times * 7) / Math.max(7, daysLogged) : 0;
    const auto = rate < 0.4 ? 0 : Math.min(7, Math.max(1, Math.round(rate)));
    const r = recipes.find((x) => x.key === d.key);
    const ingredients = r?.ingredients?.length ? r.ingredients : d.ingredients || [];
    const cost = round2(ingredients.reduce((s, i) => s + (Number(i.cost) || 0), 0));
    return { id: d.id, key: d.key, name: r?.name || d.name, mealType: d.mealType, times: d.times, last: d.last, perWeek: fixed ? manual.perWeek : auto, fixed,
      // Si parte de las veces fueron sobras, esas no se vuelven a cocinar
      cookShare: d.times ? d.cooked / d.times : 1, ingredients, cost };
  }).sort((a, b) => EATEN_MEALS.indexOf(a.mealType) - EATEN_MEALS.indexOf(b.mealType) || b.perWeek - a.perWeek || b.times - a.times || a.name.localeCompare(b.name));
  const active = dishes.filter((d) => d.perWeek > 0);
  return {
    ready, daysLogged, missingDays: Math.max(0, MIN_DAYS - daysLogged), street,
    dishes: active, hidden: dishes.filter((d) => d.perWeek === 0),
    cost: round2(active.reduce((s, d) => s + d.cost * d.perWeek * d.cookShare, 0)),
  };
}

export function setDishPerWeek(log, id, perWeek, { now = Date.now() } = {}) {
  const out = normalizeLog(log);
  if (perWeek == null) out.dishes[id] = { perWeek: null, at: now };
  else out.dishes[id] = { perWeek: Math.max(0, Math.min(14, Math.round(Number(perWeek) || 0))), at: now };
  return out;
}

// ─── La compra de la semana ───────────────────────────────────────────────────

const FRACTIONS = { "½": 0.5, "¼": 0.25, "¾": 0.75, "⅓": 1 / 3 };
/** "600 g" → {kg:0.6}; "1/2 kg" → {kg:0.5}; "3" / "3 unidades" → {u:3}; "1 taza" → null */
export function parseQty(q) {
  const t = String(q || "").toLowerCase().replace(/[½¼¾⅓]/g, (c) => ` ${FRACTIONS[c]}`).replace(",", ".").trim();
  const m = t.match(/^(\d+)\s*\/\s*(\d+)\s*([a-zñ]*)/) ;
  let n; let unit;
  if (m && Number(m[2])) { n = Number(m[1]) / Number(m[2]); unit = m[3]; }
  else { const s = t.match(/^(\d+(?:\.\d+)?)\s*([a-zñ]*)/); if (!s) return null; n = Number(s[1]); unit = s[2]; }
  if (!(n > 0)) return null;
  if (/^(kg|kgs|kilos?)$/.test(unit)) return { kg: n };
  if (/^(g|gr|grs|gramos?)$/.test(unit)) return { kg: n / 1000 };
  if (!unit || /^(u|und|unid|unidad|unidades|huevos?|piezas?|pzas?|filetes?|presas?|postas?)$/.test(unit)) return { u: n };
  return null;
}

/** Platos agendados con el Chef de hoy a 6 días, desde el Schedule. */
export function plannedDishes(schedule = {}, { today = "", recipes = [] } = {}) {
  const out = [];
  for (const day of Object.values(schedule || {})) for (const slot of Object.values(day || {})) {
    if (!Array.isArray(slot)) continue;
    for (const it of slot) {
      if (!it?.recipeId || !isIso(it.forDate) || it.forDate < today || daysBetween(today, it.forDate) > 6) continue;
      const r = recipes.find((x) => x.id === it.recipeId);
      if (r) out.push({ name: r.name, key: r.key, ingredients: r.ingredients || [], date: it.forDate });
    }
  }
  return out;
}

/**
 * Suma los ingredientes de un grupo de platos por producto.
 * El costo dividido entre el precio de la biblioteca dice cuántos hay que comprar.
 */
function addNeeds(needs, dishes, products) {
  for (const d of dishes) for (const i of d.ingredients || []) {
    const p = productOf(i.name, products);
    const k = p ? `p:${p.id}` : `n:${normName(cleanIng(i.name))}`;
    if (k === "n:") continue;
    const n = needs.get(k) || { key: k, product: p, name: p?.name || cleanIng(i.name), kind: i.kind, cost: 0, kg: 0, u: 0, dishes: new Set() };
    const times = d.times ?? 1;
    const q = parseQty(i.qty);
    n.cost += (Number(i.cost) || 0) * times;
    if (q?.kg) n.kg += q.kg * times;
    if (q?.u) n.u += q.u * times;
    if (!q?.kg) n.loosely = true; // "1 taza": los gramos no cuentan todo
    if (!q?.u) n.notCounted = true; // ni las unidades
    if (i.kind === "base") n.kind = "base";
    n.dishes.add(d.name);
    needs.set(k, n);
  }
  return needs;
}

function buyQty(n) {
  const price = Number(n.product?.price) || 0;
  // «2 piezas de pescado»: con lo que pesa o trae cada una se sabe cuánto comprar
  const each = n.u && !n.kg && !n.notCounted ? pieceGrams(n.product) : 0;
  if (each && isWeighed(n.product)) return round2((n.u * each) / 1000) || 0.1;
  if (n.product && isWeighed(n.product)) return round2(n.kg || (price ? n.cost / price : 0)) || 1;
  if (n.product?.loose && n.u) return Math.ceil(n.u);
  // Se sabe de cuánto es el paquete y cuántos gramos van: 120 g de una de 200 g es una
  const size = normalizeSize(usualVersion(n.product)?.size);
  if (size && size.u !== "u" && n.kg && !n.loosely) return Math.max(1, Math.ceil((n.kg * 1000) / size.n - 0.15));
  // 17 huevos en paquetes de 12 son dos
  if (size?.u === "u" && n.u && !n.notCounted) return Math.max(1, Math.ceil(n.u / size.n - 0.15));
  if (n.u && !n.notCounted && piecesIn(n.product)) return Math.max(1, Math.ceil(n.u / piecesIn(n.product) - 0.15));
  // Se tolera un pequeño exceso: 1.1 paquetes no obliga a comprar dos
  if (price && n.cost) return Math.max(1, Math.ceil(n.cost / price - 0.15));
  return 1;
}

/** Cuánto compran por semana de verdad: todo lo comprado repartido en el tiempo observado. */
function weeklyRate(stat, purchases, today) {
  const first = purchases.reduce((a, e) => { const d = String(e?.date || "").slice(0, 10); return isIso(d) && d < a ? d : a; }, today);
  return (stat.purchases * stat.avgQty * 7) / Math.max(14, daysBetween(first, today) + 1 - (stat.pausedDays || 0));
}

/**
 * Arma la compra de los próximos 7 días.
 * @returns {{ items: Array<{ key, name, productId, unit, qty, why: string, off: boolean }>, sources }}
 *   home = productos con «Ya tengo» vigente (rhythmAtHome): no se ponen, salvo que estén en «Lo que falta»
 *   off = sale sin marcar (la quitaste dos veces seguidas, o es un condimento que tal vez queda)
 */
export function buildWeeklyList({ log, recipes = [], schedule = {}, purchases = [], rhythm = new Map(), missing = [], products = [], today = "", home = new Map() } = {}) {
  const L = normalizeLog(log);
  const week = standardWeek(L, { today, recipes });
  const planned = plannedDishes(schedule, { today, recipes });
  const std = addNeeds(new Map(), week.ready ? week.dishes.map((d) => ({ ...d, times: d.perWeek * d.cookShare })) : [], products);
  const plan = addNeeds(new Map(), planned, products);
  const idx = purchaseIndex(purchases);
  const rows = new Map();

  for (const k of new Set([...std.keys(), ...plan.keys()])) {
    // Lo planeado suele ser parte de la semana normal: se toma lo mayor, no la suma
    const a = std.get(k); const b = plan.get(k);
    const n = !a ? b : !b ? a : (b.cost > a.cost ? b : a);
    const names = [...new Set([...(a?.dishes || []), ...(b?.dishes || [])])];
    if (home.has(n.product?.id)) continue;
    const last = (idx.get(k) || findBought(n, products, idx))?.dates.find((d) => d <= today);
    const ago = last ? daysBetween(last, today) : null;
    const pantry = n.kind !== "base";
    // Condimentos y aceite comprados hace menos de un mes: todavía deben quedar
    if (pantry && ago != null && ago <= 30) continue;
    const amount = n.kg ? `≈ ${round2(n.kg)} kg` : n.u ? `≈ ${round2(n.u)} u` : "";
    rows.set(k, {
      key: k, name: n.name, productId: n.product?.id || "", unit: n.product && isWeighed(n.product) ? "kg" : "", qty: buyQty(n),
      why: `Para ${names.slice(0, 3).join(", ")}${names.length > 3 ? "…" : ""}${amount ? ` (${amount})` : ""}${ago != null && ago <= 3 ? ` · compraste hace ${ago} d` : ""}`,
      off: pantry && ago == null,
    });
  }

  for (const s of rhythm.values()) {
    if (rows.has(s.key) || home.has(s.productId) || !s.intervalDays || s.confidence === "baja" || s.dueInDays > 6) continue;
    const p = products.find((x) => x.id === s.productId);
    const rate = weeklyRate(s, purchases, today);
    const qty = p && isWeighed(p) ? Math.max(0.1, Math.round(rate * 10) / 10) : Math.max(1, Math.round(rate));
    rows.set(s.key, { key: s.key, name: s.name, productId: s.productId || "", unit: p && isWeighed(p) ? "kg" : "", qty,
      why: s.dueInDays <= 0 ? `Ya les toca (cada ~${s.intervalDays} d)` : `Les toca en ${s.dueInDays} d`, off: false });
  }

  for (const x of missing) {
    const p = matchProduct(x.name, products);
    const k = p ? `p:${p.id}` : `n:${normName(x.name)}`;
    const cur = rows.get(k);
    if (cur) { cur.off = false; cur.why = `📝 Se acabó · ${cur.why}`; cur.missing = true; continue; }
    rows.set(k, { key: k, name: p?.name || x.name, productId: p?.id || "", unit: p && isWeighed(p) ? "kg" : "", qty: 1, why: "📝 Lo anotaste en “Lo que falta”", off: false, missing: true });
  }

  // Lo que el usuario corrigió en listas anteriores
  for (const r of rows.values()) {
    const m = L.items[r.key];
    if (!m) continue;
    if (m.qty > 0) { r.qty = m.qty; r.why += " · tu cantidad"; }
    if ((m.skips || 0) >= 2 && !r.missing) { r.off = true; r.why += " · la sueles quitar"; }
  }
  return { items: [...rows.values()], sources: { standard: week.ready ? week.dishes.length : 0, planned: planned.length, daysLogged: week.daysLogged, missingDays: week.missingDays } };
}

/**
 * Aprende de una lista semanal ya comprada: lo que quitó cuenta como salto, lo que compró lo borra,
 * y si cambió la cantidad se recuerda la suya.
 * @param {Array<{ key, qty, off: boolean, boughtQty?: number }>} rows
 */
export function learnFromList(log, rows = [], { now = Date.now() } = {}) {
  const out = normalizeLog(log);
  for (const r of rows) {
    if (!r?.key) continue;
    const cur = out.items[r.key] || {};
    if (r.off) { out.items[r.key] = { ...cur, skips: (cur.skips || 0) + 1, at: now }; continue; }
    const next = { ...cur, skips: 0, at: now };
    if (Number(r.boughtQty) > 0 && Math.abs(r.boughtQty - r.qty) > 0.001) next.qty = round2(r.boughtQty);
    if (cur.skips || next.qty !== cur.qty) out.items[r.key] = next;
  }
  return out;
}

// ─── Nube (módulo "kitchen"): comidas anotadas + recetas y costumbres ─────────

export function kitchenPayload() {
  const eaten = loadEaten();
  const recipes = loadRecipes();
  const touched = Object.keys(eaten.deleted).length + Object.keys(eaten.dishes).length + Object.keys(eaten.items).length + Object.keys(eaten.portions).length + Object.keys(eaten.stock).length + Object.keys(eaten.have).length;
  if (!eaten.entries.length && !recipes.length && !touched) return null; // nunca pisa la copia buena
  return { eaten, recipes, habits: loadHabits() };
}

const newer = (a, b, f) => (Number(b?.[f]) || 0) > (Number(a?.[f]) || 0);
function mergeMap(local, cloud, f) {
  const out = { ...obj(local) };
  let changed = false;
  for (const [k, v] of Object.entries(obj(cloud))) if (!out[k] || newer(out[k], v, f)) { out[k] = v; changed = true; }
  return { out, changed };
}

/** Une dos registros: gana lo más reciente y lo borrado no vuelve. */
export function mergeEaten(local, cloud) {
  const a = normalizeLog(local); const b = normalizeLog(cloud);
  let changed = false;
  const deleted = { ...a.deleted };
  for (const [id, t] of Object.entries(b.deleted)) if (!(deleted[id] >= t)) { deleted[id] = t; changed = true; }
  const byId = new Map(a.entries.map((e) => [e.id, e]));
  for (const e of b.entries) if (!byId.has(e.id) ? !(deleted[e.id] >= (e.updatedAt || 0)) : newer(byId.get(e.id), e, "updatedAt")) { byId.set(e.id, e); changed = true; }
  const entries = [...byId.values()].filter((e) => !(deleted[e.id] >= (e.updatedAt || 0)))
    .sort((x, y) => y.date.localeCompare(x.date) || EATEN_MEALS.indexOf(y.mealType) - EATEN_MEALS.indexOf(x.mealType));
  const dishes = mergeMap(a.dishes, b.dishes, "at");
  const items = mergeMap(a.items, b.items, "at");
  const portions = mergeMap(a.portions, b.portions, "at");
  const stock = mergeMap(a.stock, b.stock, "at");
  const have = mergeMap(a.have, b.have, "at");
  return { entries, deleted, dishes: dishes.out, items: items.out, portions: portions.out, stock: stock.out, have: have.out, changed: changed || dishes.changed || items.changed || portions.changed || stock.changed || have.changed };
}

export function mergeKitchenFromCloud(p) {
  if (!p || typeof p !== "object") return false;
  const m = mergeEaten(loadEaten(), p.eaten);
  if (m.changed) saveEaten(m);
  // Recetas: por plato, gana la última corrección; las borradas aquí no vuelven
  const gone = obj(m.deleted);
  const local = loadRecipes();
  const byKey = new Map(local.map((r) => [r.key, r]));
  let changed = false;
  for (const r of Array.isArray(p.recipes) ? p.recipes : []) {
    if (!r?.key || !Array.isArray(r.ingredients) || gone[`rc:${r.key}`] >= (r.updatedAt || 0)) continue;
    const mine = byKey.get(r.key);
    if (!mine || newer(mine, r, "updatedAt")) { byKey.set(r.key, mine ? { ...r, id: mine.id } : r); changed = true; }
  }
  const kept = [...byKey.values()].filter((r) => !(gone[`rc:${r.key}`] >= (r.updatedAt || 0)));
  if (changed || kept.length !== local.length) { saveRecipes(kept); changed = true; }
  const h = loadHabits();
  if (!Object.keys(h.removed).length && !Object.keys(h.added).length && p.habits && (Object.keys(obj(p.habits.removed)).length || Object.keys(obj(p.habits.added)).length)) { saveHabits(p.habits); changed = true; }
  return m.changed || changed;
}

/** Recuerda que se borró una receta, para que no vuelva de la nube. */
export function markRecipeDeleted(key, { now = Date.now() } = {}) {
  const log = loadEaten();
  log.deleted[`rc:${key}`] = now;
  saveEaten(log);
}

// ─── Calendario ───────────────────────────────────────────────────────────────

const EMOJIS = [
  [/sopa|caldo|aguadito|crema de|menestron/, "🍲"], [/pollo|pechuga|alita|gallina/, "🍗"], [/pescado|atun|ceviche|trucha|bonito/, "🐟"], [/hamburgues/, "🍔"], [/pizza/, "🍕"],
  [/perro caliente|hot dog|salchi/, "🌭"], [/arepa|hayaca|tamal|empanad|tequeno/, "🫓"], [/tallarin|pasta|fideo|spaghetti|lasana/, "🍝"],
  [/lentej|frejol|frijol|garbanzo|pallar|menestra/, "🫘"], [/ensalada|verdura/, "🥗"],
  [/avena|cereal|granola/, "🥣"], [/huevo|tortilla|omelette/, "🍳"], [/carne|bistec|lomo|res|cerdo|chancho|guiso/, "🥩"],
  [/papa|pure|camote|yuca/, "🥔"], [/arroz|chaufa/, "🍚"], [/pan|sandwich|sanguche|tostada/, "🥪"], [/queso/, "🧀"],
  [/helado/, "🍨"], [/galleta|dulce|torta|queque|keke|postre|chocolate/, "🍪"], [/yogur|leche/, "🥛"], [/cafe/, "☕"],
  [/platano|banana/, "🍌"], [/fruta|manzana|fresa|mango|uva|papaya|naranja/, "🍎"], [/jugo|batido|licuado/, "🧃"],
];
export function dishEmoji(name) {
  const t = normName(name);
  return EMOJIS.find(([re]) => new RegExp(`\\b(?:${re.source})`).test(t))?.[1] || "🍽️";
}

/** Lunes de la semana de una fecha. */
export function mondayOf(iso) {
  const dow = (new Date(noon(iso)).getDay() + 6) % 7;
  return isoOf(noon(iso) - dow * DAY);
}

/**
 * Reparte la semana estándar en los días: cada plato va al día en que más lo comen y junto a los
 * platos con los que lo suelen comer.
 * @returns {Array<Object<string, Array>>} 7 días (lunes primero) → comida → platos
 */
export function placeStandard(log, week, { today = "" } = {}) {
  const days = Array.from({ length: 7 }, () => Object.fromEntries(EATEN_MEALS.map((m) => [m, []])));
  const recent = normalizeLog(log).entries.filter((e) => e.date <= today && daysBetween(e.date, today) < WINDOW_DAYS);
  for (const meal of EATEN_MEALS) {
    const eaten = recent.filter((e) => e.mealType === meal).map((e) => ({ dow: (new Date(noon(e.date)).getDay() + 6) % 7, keys: new Set(e.dishes.map((d) => d.key)) }));
    const together = (a, b) => eaten.some((e) => e.keys.has(a) && e.keys.has(b));
    // Primero los platos menos frecuentes (los que marcan el día); el arroz de siempre los acompaña
    for (const d of week.dishes.filter((x) => x.mealType === meal).sort((a, b) => a.perWeek - b.perWeek)) {
      const score = days.map((cells, i) => {
        const cell = cells[meal];
        const own = eaten.filter((e) => e.dow === i && e.keys.has(d.key)).length;
        const mates = cell.reduce((s, x) => s + (together(x.key, d.key) ? 2 : -4), 0);
        return { i, s: own * 3 + mates };
      }).sort((a, b) => b.s - a.s || a.i - b.i);
      for (const { i } of score.slice(0, Math.min(7, d.perWeek))) days[i][meal].push(d);
    }
  }
  return days;
}

/**
 * La semana como calendario: lo registrado, lo que planearon con el Chef y, donde no hay nada,
 * lo que sugiere su semana estándar.
 * @param {number} offset 0 = esta semana, -1 = la pasada…
 */
export function weekCalendar(log, { today = "", recipes = [], schedule = {}, offset = 0 } = {}) {
  const L = normalizeLog(log);
  const week = standardWeek(L, { today, recipes });
  const ideal = placeStandard(L, week, { today });
  const monday = isoOf(noon(mondayOf(today)) + offset * 7 * DAY);
  let filled = 0;
  const days = ideal.map((std, i) => {
    const iso = isoOf(noon(monday) + i * DAY);
    const meals = {};
    for (const meal of EATEN_MEALS) {
      const e = L.entries.find((x) => x.date === iso && x.mealType === meal);
      const planned = Object.values(schedule || {}).flatMap((d) => (Array.isArray(d?.[meal]) ? d[meal] : [])).filter((x) => x?.recipeId && x.forDate === iso);
      if (e?.dishes.length) { filled++; meals[meal] = { kind: "real", id: e.id, dishes: e.dishes }; }
      else if (planned.length && iso >= today) meals[meal] = { kind: "plan", dishes: planned.map((x) => ({ name: x.name })) };
      else if (std[meal].length && iso >= today) meals[meal] = { kind: "idea", dishes: std[meal] };
      else meals[meal] = { kind: "empty", dishes: [] };
    }
    return { iso, isToday: iso === today, isFuture: iso > today, meals };
  });
  return { monday, days, ideal, week, filled };
}
