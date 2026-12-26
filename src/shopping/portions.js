/**
 * portions.js — Quién comió qué y cuánto se gastó (lógica pura)
 * MemoryCarl · Compras · Chef
 *
 * «Yo dos panes, Fergis dos panes, con mantequilla y queso»: nadie pesa la mantequilla. Se calcula
 *   gramos por pan × panes
 * empezando con una medida normal (mantequilla 8 g, tajada de queso 20 g…) y corrigiéndola con lo que
 * de verdad les dura cada paquete: si los 200 g se acabaron en 20 panes, son 10 g por pan.
 * Lo que el usuario corrige a mano manda siempre.
 */

import { normalizeLog, productOf, parseQty, daysBetween, EATEN_MEALS } from "./eatenLog.js?v=2146";
import { normName } from "./homeRecipes.js?v=2146";
import { isWeighed, isLoose } from "./productMatch.js?v=2146";
import { findVersion, usualVersion, normalizeSize } from "./productVersions.js?v=2146";

const round1 = (n) => Math.round((Number(n) || 0) * 10) / 10;
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

// Lo que lleva UN pan (g). Lo específico va antes que lo general.
const PER_BREAD = [
  [/\bmantequilla de mani\b/, 15], [/\b(mantequilla|margarina)\b/, 8], [/\bqueso crema\b/, 20], [/\bqueso\b/, 20],
  [/\b(jamon|jamonada|mortadela|salame)\b/, 20], [/\b(ketchup|keptchup|catsup)\b/, 15], [/\bmayonesa\b/, 12], [/\bmostaza\b/, 5],
  [/\bmermelada\b/, 15], [/\bmiel\b/, 10], [/\b(nutella|crema de avellanas?|manjar)\b/, 15], [/\bpate\b/, 20], [/\b(palta|aguacate)\b/, 40],
];
const isBread = (unit) => /^(pan|panes|tostadas?|sanguches?|sandwich(es)?)$/.test(normName(unit));

export const personName = (s) => {
  const t = String(s || "").replace(/\s+/g, " ").trim().slice(0, 30);
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : "";
};
export const cleanEaters = (list) => (Array.isArray(list) ? list : [])
  .map((e) => ({ who: personName(e?.who ?? e?.persona), n: round2(e?.n ?? e?.cantidad ?? 1) }))
  .filter((e) => e.who && e.n > 0 && e.n <= 50).slice(0, 10);
export const unitsOf = (dish) => round2((dish?.eaters || []).reduce((s, e) => s + (Number(e.n) || 0), 0));
export const eatersText = (dish) => (dish?.eaters || []).map((e) => `${e.who} ${e.n}`).join(", ");

export const portionKey = (name, unit) => `${normName(name)}|${isBread(unit) ? "pan" : normName(unit) || "u"}`;

/** Cuánto trae lo comprado en una línea: gramos o ml; 0 si no se sabe. */
function boughtAmount(it, product) {
  if (Number(it.weight_g) > 0) return it.weightEstimated ? 0 : { n: Number(it.weight_g) * (Number(it.qty) || 1), u: "g" };
  if (isWeighed(product)) return 0;
  const s = normalizeSize((findVersion(product, it.versionId) || (it.versionId ? null : usualVersion(product)))?.size);
  return s && s.u !== "u" ? { n: s.n * (Number(it.qty) || 1), u: s.u } : 0;
}

/**
 * Lo que de verdad usan, por lo que dura cada paquete. Entre una compra y la siguiente (o hasta que
 * lo anotaron en «Lo que falta») se gastó un paquete: se reparte entre lo que comieron esos días.
 * @returns {Map<string, { factor, times }>} productId → cuánto más (o menos) que la medida normal
 */
export function learnedUse(log, { purchases = [], products = [], missing = [] } = {}) {
  const L = normalizeLog(log);
  const uses = new Map(); // productId → [{ date, base, fixed }]
  for (const e of L.entries) for (const d of e.dishes) for (const i of d.ingredients || []) {
    const each = Number(i.base) > 0 && unitsOf(d) > 0;
    const g = each ? 0 : (parseQty(i.qty)?.kg || 0) * 1000;
    if (!each && !g) continue;
    const p = productOf(i.name, products);
    if (!p) continue;
    if (!uses.has(p.id)) uses.set(p.id, []);
    uses.get(p.id).push({ date: e.date, base: each ? i.base * unitsOf(d) : 0, units: each ? unitsOf(d) : 0, fixed: g });
  }
  const logged = new Set(L.entries.map((e) => e.date));
  const out = new Map();
  for (const [id, list] of uses) {
    const product = products.find((p) => p.id === id);
    const buys = new Map(); // día → cantidad (0 = no se sabe cuánto traía)
    for (const h of purchases) for (const it of h.items || []) {
      if (it.productId !== id) continue;
      const day = String(h.date || "").slice(0, 10);
      const a = boughtAmount(it, product);
      buys.set(day, buys.has(day) && (!buys.get(day) || !a) ? 0 : (buys.get(day) || 0) + (a ? a.n : 0));
    }
    const days = [...buys.keys()].sort();
    const ended = missing.filter((m) => !m.got && m.addedAt && productOf(m.name, products)?.id === id).map((m) => { const t = new Date(m.addedAt); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`; }).sort().pop();
    const factors = [];
    for (let k = 0; k < days.length; k++) {
      const from = days[k];
      const to = days[k + 1] || (ended > from ? ended : "");
      const total = buys.get(from);
      const span = to ? daysBetween(from, to) : 0;
      if (!total || span < 3) continue;
      const inside = list.filter((u) => u.date >= from && u.date < to);
      const base = inside.reduce((s, u) => s + u.base, 0);
      // Con pocos panes o muchos días sin anotar, no se puede saber
      if (inside.reduce((s, u) => s + u.units, 0) < 6) continue;
      const cover = [...logged].filter((d) => d >= from && d < to).length / span;
      if (cover < 0.6) continue;
      const cooked = inside.reduce((s, u) => s + u.fixed, 0);
      const f = (total * Math.min(1, cover) - cooked) / base;
      if (f > 0) factors.push(Math.min(2.5, Math.max(0.4, f)));
    }
    if (!factors.length) continue;
    const last = factors.slice(-5).sort((a, b) => a - b);
    const mid = last.length % 2 ? last[(last.length - 1) / 2] : (last[last.length / 2 - 1] + last[last.length / 2]) / 2;
    // Un solo paquete puede ser casualidad: se corrige a medias y con más, del todo
    const n = factors.length;
    out.set(id, { factor: round2(1 + (mid - 1) * (n / (n + 0.6))), times: n });
  }
  return out;
}

/** Lo que cuestan esos gramos (o unidades) del producto; null si no se sabe de cuánto es el paquete. */
export function costOf(product, amount, u) {
  if (!product || !(Number(product.price) > 0)) return null;
  if (isWeighed(product)) return u === "g" ? round2((amount / 1000) * product.price) : null;
  const v = usualVersion(product);
  const s = normalizeSize(v?.size);
  // Un huevo de un paquete de 12 cuesta la doceava parte
  if (u === "u") return isLoose(product) ? round2(amount * product.price) : s?.u === "u" && Number(v.price) > 0 ? round2((amount / s.n) * v.price) : null;
  // 1 ml ≈ 1 g: la salsa se vende en los dos
  return s && s.u !== "u" && Number(v.price) > 0 ? round2((amount / s.n) * v.price) : null;
}

/**
 * Pone la cantidad y el costo de lo que va «por cada uno» según cuántos comieron. No toca lo que
 * se cocina en olla ni las cantidades que el usuario escribió en este registro.
 * @param {object} dish con eaters [{ who, n }], unit ("pan") e ingredients con each
 */
export function applyPortions(dish, { log = null, products = [], use = new Map() } = {}) {
  const units = unitsOf(dish);
  // Sin decir quién comió, lo de la IA es para todas las porciones
  if (!units) return { ...dish, ingredients: (dish.ingredients || []).map((i) => (i.each ? { ...i, forUnits: i.forUnits || dish.portions || 1 } : i)) };
  if (dish.place === "calle") return dish;
  const manual = normalizeLog(log).portions;
  const ingredients = (dish.ingredients || []).map((i) => {
    if (!i.each) return i;
    const p = productOf(i.name, products);
    // Costo que estimó la IA por cada uno, para cuando no se sabe de cuánto es el paquete
    const unitCost = i.unitCost ?? round2((Number(i.cost) || 0) / (Number(i.forUnits) || units));
    if (i.whole) {
      const n = round1((i.base || 1) * units);
      return { ...i, qty: `${n} u`, unitCost, forUnits: units, cost: (i.costByHand ? null : costOf(p, n, "u")) ?? round2(unitCost * units), how: "" };
    }
    const mine = Number(manual[portionKey(i.name, dish.unit)]?.g) || 0;
    const known = isBread(dish.unit) ? PER_BREAD.find(([re]) => re.test(normName(i.name)))?.[1] : 0;
    const base = Number(i.base) || known || Number(i.aiGrams) || 0;
    if (!base) return { ...i, unitCost, forUnits: units, cost: round2(unitCost * units) };
    const learned = p ? use.get(p.id) : null;
    const per = i.edited ? Number(i.per) || base : mine || round1(base * (learned?.factor || 1));
    const g = round1(per * units);
    return { ...i, base, per, qty: `${g} g`, unitCost, forUnits: units, cost: (i.costByHand ? null : costOf(p, g, "g")) ?? round2(unitCost * units), how: i.edited || mine ? "tuyo" : learned ? "aprendido" : "aprox" };
  });
  return { ...dish, portions: units, ingredients };
}

/** El usuario escribió la cantidad total de un ingrediente: de ahí sale lo suyo por cada uno. */
export function editPortion(dish, index) {
  const i = dish.ingredients?.[index];
  const kg = parseQty(i?.qty)?.kg;
  const units = unitsOf(dish);
  if (!i?.each || i.whole || !kg || !units) return;
  i.per = round1((kg * 1000) / units);
  i.base = i.base || i.per;
  i.edited = true;
}

/** El usuario corrigió el costo: si después cambia cuántos comieron, se reparte su costo y no el calculado. */
export function editCost(dish, index) {
  const i = dish.ingredients?.[index];
  if (!i?.each) return;
  i.unitCost = (Number(i.cost) || 0) / (unitsOf(dish) || Number(dish.portions) || 1);
  i.costByHand = true;
}

/** Al guardar: lo corregido a mano queda como la medida de esa casa. */
export function rememberPortions(log, dishes = [], { now = Date.now() } = {}) {
  const out = normalizeLog(log);
  for (const d of dishes) for (const i of d.ingredients || []) {
    if (i.each && i.edited && Number(i.per) > 0) out.portions[portionKey(i.name, d.unit)] = { g: i.per, at: now };
  }
  return out;
}

/** Ingredientes de los que falta saber el tamaño del paquete para poder calcular. */
export function missingSizes(dishes = [], products = []) {
  const out = new Map();
  for (const d of dishes) for (const i of d.ingredients || []) {
    if (!i.each || (!i.whole && !(Number(i.per) > 0))) continue;
    const p = productOf(i.name, products);
    if (!p || isWeighed(p) || isLoose(p) || normalizeSize(usualVersion(p)?.size)) continue;
    // Lo que se come entero (huevos) se cuenta por unidades; lo demás, por gramos
    out.set(p.id, { id: p.id, name: p.name, ...(i.whole ? { units: true } : {}) });
  }
  return [...out.values()];
}

// ─── «Desayunamos lo de siempre» ──────────────────────────────────────────────

const USUAL_RE = /\b(lo|la|el)\s+(mismo\s+)?(de|que)\s+siempre\b|\bcomo siempre\b|\blo usual\b/;
const MEAL_WORDS = [["desayuno", /\bdesayun/], ["almuerzo", /\balm(orz|uerz)/], ["merienda", /\bmer(end|iend)/], ["cena", /\bcen(a|o|e|amos|aron)\b/]];

export const saysUsual = (text) => USUAL_RE.test(normName(text));

/** Solo dice «lo de siempre» (y qué comida y qué día): se puede anotar sin la IA. */
export function onlyUsual(text) {
  const t = normName(text);
  if (!USUAL_RE.test(t)) return null;
  const meal = MEAL_WORDS.find(([, re]) => re.test(t))?.[0];
  if (!meal) return null;
  const rest = t.replace(USUAL_RE, " ").replace(/\b(hoy|ayer|anoche|desayun\w*|almorz\w*|almuerz\w*|merend\w*|meriend\w*|cen(a|o|e|amos|aron)|todos|comimos|de|el|en|la|lo|al|ya)\b/g, " ").trim();
  return rest ? null : { meal, day: /\b(ayer|anoche)\b/.test(t) ? "ayer" : "hoy" };
}

/**
 * Lo que suele comer cada uno en esa comida: lo que más repite, y si empata, lo último.
 * @returns {Array<{ who: string, dishes: Array<{ key, name, n }> }>}
 */
export function usualByPerson(log, meal, { today = "", days = 42 } = {}) {
  const people = new Map();
  for (const e of normalizeLog(log).entries) {
    if (e.mealType !== meal || (today && (e.date > today || daysBetween(e.date, today) > days))) continue;
    const mine = new Map();
    for (const d of e.dishes) {
      const eaters = d.eaters?.length ? d.eaters : [{ who: "", n: d.portions || 1 }];
      for (const x of eaters) { if (!mine.has(x.who)) mine.set(x.who, []); mine.get(x.who).push({ key: d.key, name: d.name, n: x.n }); }
    }
    for (const [who, list] of mine) {
      const sig = list.map((d) => `${d.key}:${d.n}`).sort().join("|");
      if (!people.has(who)) people.set(who, new Map());
      const cur = people.get(who).get(sig) || { times: 0, last: "", dishes: list };
      cur.times += 1;
      if (e.date > cur.last) cur.last = e.date;
      people.get(who).set(sig, cur);
    }
  }
  // Lo anotado sin decir quién solo sirve si nunca se dijo
  if (people.size > 1) people.delete("");
  return [...people].map(([who, sigs]) => ({ who, ...[...sigs.values()].sort((a, b) => b.times - a.times || b.last.localeCompare(a.last))[0] }))
    .map(({ who, dishes }) => ({ who, dishes }));
}

/** Los platos de «lo de siempre», juntando lo que suele comer cada uno. [] si aún no hay nada anotado. */
export function usualMeal(log, meal, opts = {}) {
  if (!EATEN_MEALS.includes(meal)) return [];
  const out = new Map();
  for (const { who, dishes } of usualByPerson(log, meal, opts)) for (const d of dishes) {
    if (!out.has(d.key)) {
      const last = normalizeLog(log).entries.filter((e) => e.mealType === meal).sort((a, b) => b.date.localeCompare(a.date)).flatMap((e) => e.dishes).find((x) => x.key === d.key);
      const units = unitsOf(last);
      out.set(d.key, {
        name: last.name, mealType: meal, portions: last.portions, place: last.place, ...(last.leftover ? { leftover: true } : {}), ...(last.unit ? { unit: last.unit } : {}), eaters: [],
        // La cantidad se vuelve a calcular: la medida pudo cambiar desde entonces
        ingredients: (last.ingredients || []).map(({ per: _p, how: _h, edited: _e, costByHand: _c, ...i }) => ({ ...i, ...(i.each && units ? { forUnits: units } : {}) })), assumptions: [],
      });
    }
    if (who) out.get(d.key).eaters.push({ who, n: d.n });
    else out.get(d.key).portions = d.n;
  }
  for (const d of out.values()) d.eaters.sort((a, b) => (b.who === "Yo") - (a.who === "Yo"));
  return [...out.values()];
}
