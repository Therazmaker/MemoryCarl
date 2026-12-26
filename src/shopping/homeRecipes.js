/**
 * homeRecipes.js — Recetas de casa (Chef AI)
 * MemoryCarl · Compras
 *
 * El usuario dice lo que van a comer ("mañana almorzamos arroz con pollo frito y papas
 * precocidas fritas") y Claude Haiku lo desglosa plato por plato en ingredientes y
 * condimentos (sal, aceite para freír, Doña Gusta, sillao…), con cantidades y costos
 * sacados de la Biblioteca.
 * El usuario lo corrige; la versión corregida se guarda como receta de casa y lo que quitó
 * o agregó queda como costumbre de su cocina, para que la próxima vez salga así.
 * La receta guardada manda: si vuelve a decir el mismo plato, se usa su versión.
 */

import { usualVersion, normalizeSize, sizeLabel, piecesIn, piecePrice } from "./productVersions.js?v=2152";
import { claudeCallParams, claudeReplyText } from "../services/claudeModels.js";

export const RECIPE_MODEL = "claude-haiku-5-5";
const RECIPES_KEY = "memorycarl_home_recipes_v1";
const HABITS_KEY = "memorycarl_kitchen_habits_v1";
const ANTHROPIC_API_URL = "https://api.anthropic.com/v1/messages";

export const MEAL_TYPES = ["desayuno", "almuerzo", "cena"];
export const ING_KINDS = {
  base:      { emoji: "🥩", label: "Ingrediente" },
  condimento:{ emoji: "🧂", label: "Condimento" },
  aceite:    { emoji: "🫗", label: "Aceite / grasa" },
};

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
export const normName = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
  .replace(/[^a-z0-9ñ\s]/g, " ").replace(/\s+/g, " ").trim();

// ─── Lo que se guarda ─────────────────────────────────────────────────────────

const ls = () => (typeof localStorage !== "undefined" ? localStorage : null);
const readJson = (k, def) => { try { return JSON.parse(ls()?.getItem(k) || "null") ?? def; } catch { return def; } };
const writeJson = (k, v) => { try { ls()?.setItem(k, JSON.stringify(v)); } catch {} };

export const loadRecipes = () => { const r = readJson(RECIPES_KEY, []); return Array.isArray(r) ? r : []; };
export const saveRecipes = (r) => writeJson(RECIPES_KEY, r);
/** { removed: {nombre: veces}, added: {nombre: veces}, notes: {plato: "…"} } */
export const loadHabits = () => ({ removed: {}, added: {}, ...readJson(HABITS_KEY, {}) });
export const saveHabits = (h) => writeJson(HABITS_KEY, h);

export function findRecipe(name, recipes = loadRecipes()) {
  const k = normName(name);
  if (!k) return null;
  return recipes.find((r) => r.key === k) || null;
}

export function deleteRecipe(id) {
  saveRecipes(loadRecipes().filter((r) => r.id !== id));
}

// ─── Costumbres de la cocina ──────────────────────────────────────────────────

/**
 * Lo que la cocina usa siempre (condimentos y aceites que aparecen en varias recetas) y lo que
 * el usuario suele quitar o agregar cuando corrige.
 */
export function kitchenHabits(recipes = loadRecipes(), habits = loadHabits()) {
  const freq = new Map();
  for (const r of recipes) {
    const seen = new Set();
    for (const i of r.ingredients || []) {
      const k = normName(i.name);
      if (!k || seen.has(k) || i.kind === "base") continue;
      seen.add(k);
      const f = freq.get(k) || { name: i.name, count: 0 };
      f.count += 1;
      freq.set(k, f);
    }
  }
  const usuales = [...freq.values()].filter((f) => f.count >= 2 || recipes.length <= 2)
    .sort((a, b) => b.count - a.count).slice(0, 12).map((f) => `${f.name} (en ${f.count} de ${recipes.length} platos)`);
  const top = (obj) => Object.entries(obj || {}).filter(([, n]) => n >= 1).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, n]) => `${k} (${n} ${n === 1 ? "vez" : "veces"})`);
  return { condimentos_usuales: usuales, suele_quitar: top(habits.removed), suele_agregar: top(habits.added) };
}

/** Anota lo que el usuario cambió respecto a lo que propuso la IA. */
export function learnCorrections(proposed = [], final = [], habits = loadHabits()) {
  const p = new Set(proposed.map((i) => normName(i.name)).filter(Boolean));
  const f = new Set(final.map((i) => normName(i.name)).filter(Boolean));
  const out = { removed: { ...(habits.removed || {}) }, added: { ...(habits.added || {}) } };
  for (const k of p) if (!f.has(k)) { out.removed[k] = (out.removed[k] || 0) + 1; delete out.added[k]; }
  for (const k of f) if (!p.has(k)) { out.added[k] = (out.added[k] || 0) + 1; delete out.removed[k]; }
  return { ...habits, ...out };
}

// ─── Costos ───────────────────────────────────────────────────────────────────

export function recipeTotals(ingredients = [], portions = 1) {
  const total = round2(ingredients.reduce((s, i) => s + (Number(i.cost) || 0), 0));
  const p = Number(portions) > 0 ? Number(portions) : 1; // pan y medio son 1.5
  return { total, perPortion: round2(total / p) };
}

/**
 * Guarda (o actualiza) la receta corregida y aprende de las correcciones.
 * @returns {object} la receta guardada
 */
export function saveRecipeFromDish(dish, { proposed = null, now = Date.now(), eaten = false } = {}) {
  const recipes = loadRecipes();
  const key = normName(dish.name);
  const ingredients = (dish.ingredients || []).filter((i) => i && String(i.name || "").trim()).map((i) => ({
    name: String(i.name).trim(),
    qty: String(i.qty ?? "").trim(),
    cost: Math.max(0, round2(i.cost)),
    kind: ING_KINDS[i.kind] ? i.kind : "base",
  }));
  const portions = dish.eaters?.length && Number(dish.portions) > 0 ? round2(dish.portions) : Math.max(1, Math.round(Number(dish.portions) || 1));
  const { total, perPortion } = recipeTotals(ingredients, portions);
  const existing = recipes.find((r) => r.key === key);
  const recipe = {
    id: existing?.id || `rc_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    key,
    name: String(dish.name).trim(),
    mealType: EATEN_MEAL_RE.test(dish.mealType) ? dish.mealType : "almuerzo",
    method: String(dish.method || existing?.method || "").trim(),
    portions,
    ingredients,
    totalCost: total,
    costPerPortion: perPortion,
    timesPlanned: (existing?.timesPlanned || 0) + (eaten ? 0 : 1),
    timesEaten: (existing?.timesEaten || 0) + (eaten ? 1 : 0),
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };
  const next = existing ? recipes.map((r) => (r.id === existing.id ? recipe : r)) : [recipe, ...recipes];
  saveRecipes(next);
  if (proposed) saveHabits(learnCorrections(proposed, ingredients));
  return recipe;
}

// ─── ¿Es un plan de comida? ───────────────────────────────────────────────────

const WHEN_RE = /\b(manana|hoy|pasado manana|lunes|martes|miercoles|jueves|viernes|sabado|domingo|esta noche)\b/;
const FUTURE_RE = /\b(vamos a|voy a|van a|vamos|haremos|hare|cocinare|cocinaremos|preparare|prepararemos|toca|pensamos)\b.*\b(almorzar|almuerzo|cenar|cena|desayunar|desayuno|comer|cocinar|preparar|hacer)\b|\b(almorzamos|cenamos|desayunamos|almuerzo sera|cena sera)\b/;

/** "Mañana vamos a almorzar arroz con pollo" → true; "almorcé un menú de 15" → false. */
export function looksLikeMealPlan(text = "") {
  const t = normName(text);
  if (!t || t.length < 8) return false;
  // Con precio es un gasto ("hoy almorzamos menú de 15 soles"), no algo para cocinar
  if (/\bs\/?\.?\s*\d|\d+(\.\d+)?\s*(soles|sol|lucas)\b/i.test(String(text))) return false;
  return WHEN_RE.test(t) && FUTURE_RE.test(t);
}

// ─── IA ───────────────────────────────────────────────────────────────────────

/** «S/ 6.8 el paquete de 12 u (S/ 0.57 cada uno)»: sin eso la IA toma el paquete por un solo huevo. */
function packPrice(p) {
  const each = piecePrice(p) > 0 ? `S/ ${round2(piecePrice(p))} cada pieza` : "";
  if (/kg|kilo/i.test(String(p.unit || ""))) return each ? `S/ ${round2(p.price)} por kg (${each})` : "";
  if (p.loose) return "";
  const v = usualVersion(p);
  const s = normalizeSize(v?.size);
  if (!s && piecesIn(p)) return `S/ ${round2(p.price)} el paquete de ${piecesIn(p)} piezas (${each})`;
  if (!s || !(Number(v.price) > 0)) return "";
  if (s.u !== "u" && piecesIn(p)) return `S/ ${round2(v.price)} el paquete de ${sizeLabel(s)} con ${piecesIn(p)} piezas (${each})`;
  const one = s.u === "u" ? `S/ ${round2(v.price / s.n)} cada uno` : `S/ ${round2((v.price / s.n) * 100)} por 100 ${s.u}`;
  return `S/ ${round2(v.price)} el paquete de ${sizeLabel(s)} (${one})`;
}

/** Contexto corto para la IA: precios de la Biblioteca, recetas guardadas y costumbres. */
export function buildBreakdownContext({ text, products = [], recipes = loadRecipes(), habits = loadHabits(), today = "", eaten = false, usual = null } = {}) {
  const lib = (products || []).filter((p) => p && p.name && Number(p.price) > 0).slice(0, 220)
    .map((p) => `${p.name}: ${packPrice(p) || `S/ ${round2(p.price)}${p.unit ? ` por ${p.unit}` : ""}`}`);
  const guardadas = recipes.slice(0, 25).map((r) => ({
    plato: r.name, porciones: r.portions,
    ingredientes: r.ingredients.map((i) => `${i.name}${i.qty ? ` ${i.qty}` : ""} (S/ ${i.cost})`),
  }));
  return { hoy: today, ...(eaten ? { modo: "ya_comido" } : {}), ...(usual ? { lo_de_siempre: usual } : {}), pedido: text, recetas_de_la_casa: guardadas, costumbres: kitchenHabits(recipes, habits), biblioteca: lib };
}

const SYSTEM = `Eres el Chef de una casa en Lima (soles, S/). El usuario te dice qué van a comer y tú desglosas cada plato en lo que de verdad lleva al cocinarlo en su casa.
Devuelve SOLO un JSON válido, sin markdown:
{"dia": "hoy"|"manana"|"lunes"|…|"domingo", "comida": "desayuno"|"almuerzo"|"cena",
 "platos": [{"nombre": "Pollo frito", "metodo": "frito", "porciones": 2,
   "ingredientes": [{"nombre": "Pollo", "cantidad": "500 g", "costo": 7.5, "tipo": "base"|"condimento"|"aceite"}],
   "supuestos": ["Supuse que va empanizado"]}],
 "nota": "<frase corta>"}
Reglas:
- Separa cada plato (el arroz, el pollo, las papas…). Incluye TODO lo que se usa: sal, ajo, aceite para freír, condimentos.
- Si un plato está en "recetas_de_la_casa", usa esa receta tal cual (es la versión del usuario), ajustando solo la cantidad a las porciones.
- Sigue "costumbres": usa sus condimentos usuales (por ejemplo Doña Gusta, sillao) donde encajen; nunca pongas lo que "suele_quitar"; agrega lo que "suele_agregar" si encaja.
- Si algo no está claro (¿va empanizado?), elige lo más probable según sus costumbres y dilo en "supuestos".
- "costo" = lo que cuesta la cantidad usada, con los precios de "biblioteca" (precio por unidad, por kg o por paquete; si dice de cuánto es el paquete, cobra solo la parte usada). Para sal, condimentos y aceite pon la fracción que se gasta (céntimos). Si no está en la biblioteca, estima un precio normal de Lima.
- "porciones": si el usuario no dice, 2. "dia" y "comida" salen del pedido ("mañana almorzamos" → manana, almuerzo).
- Si "modo" es "ya_comido", el usuario cuenta lo que YA comieron. "dia" es "hoy", "ayer", "anteayer" o el día pasado que diga ("anoche" → ayer); si escribe una fecha AAAA-MM-DD, devuelve esa fecha. Puede contar varias comidas juntas: agrega a CADA plato "comida": "desayuno"|"almuerzo"|"merienda"|"cena". Agrega también "lugar": "calle" si lo compraron hecho (menú, delivery, restaurante, puesto) o "casa" si lo cocinaron, y "sobras": true si dice que era lo que quedó de otra comida. Para "calle" deja "ingredientes" vacío.
- En "ya_comido", si dice quién comió qué ("yo dos panes, Fergis dos, ambos con mantequilla y queso; Luis un pan con ketchup"), haz un plato por cada preparación distinta ("Pan con mantequilla y queso", "Pan con ketchup") y agrégale "unidad": "pan"|"vaso"|"plato"|… y "comen": [{"persona": "yo", "cantidad": 2}, {"persona": "Fergis", "cantidad": 2}]. "Ambos" o "los dos" son las personas que nombró justo antes. "porciones" es la suma. Si no dice quién ni cuántos, no pongas "comen".
- En platos con "comen", a lo que lleva CADA unidad (mantequilla, queso, ketchup, el azúcar del café) ponle "cada_uno": true y "gramos": los gramos de UNA sola unidad; a lo que es la unidad misma (el pan, el huevo) ponle "cada_uno": true y "entero": 1. Lo que se cocina en olla va normal. "costo" siempre es el total de todas.
- Si cuenta lo que usaron por piezas ("usamos una pieza de pescado", "dos filetes de pollo", "3 huevos"), "cantidad" es ese número con "u" ("1 u", "2 u"), no gramos, y "costo" el de esas piezas. No repitas el número por las porciones. Si ese producto está en "biblioteca" con otro nombre ("Filete de tilapia" para el pescado), usa el de la biblioteca.
- Si dice que alguien comió "lo de siempre", sus platos están en "lo_de_siempre".`;

const EATEN_MEAL_RE = /^(desayuno|almuerzo|merienda|cena)$/;

/** Valida y limpia el desglose. */
export function parseBreakdown(text = "") {
  const m = String(text).match(/\{[\s\S]*\}/);
  if (!m) return null;
  let obj;
  try { obj = JSON.parse(m[0]); } catch { return null; }
  const platos = (Array.isArray(obj?.platos) ? obj.platos : []).map((p) => {
    const nombre = String(p?.nombre || "").trim().slice(0, 80);
    if (!nombre) return null;
    const ingredients = (Array.isArray(p.ingredientes) ? p.ingredientes : []).map((i) => {
      const name = String(typeof i === "string" ? i : i?.nombre || "").trim().slice(0, 60);
      if (!name) return null;
      const kind = String(i?.tipo || "").toLowerCase();
      return { name, qty: String(i?.cantidad || "").trim().slice(0, 30), cost: Math.max(0, round2(i?.costo)), kind: ING_KINDS[kind] ? kind : "base",
        ...(i?.cada_uno === true ? { each: true, ...(Number(i.entero) > 0 ? { whole: true, base: Number(i.entero) } : { aiGrams: Math.max(0, Math.min(1000, Number(i.gramos) || 0)) }) } : {}) };
    }).filter(Boolean).slice(0, 25);
    return {
      name: nombre,
      method: String(p.metodo || "").trim().slice(0, 30),
      portions: Math.max(1, Math.round(Number(p.porciones) || 2)),
      ingredients,
      ...(EATEN_MEAL_RE.test(normName(p.comida)) ? { mealType: normName(p.comida) } : {}),
      ...(normName(p.lugar) === "calle" ? { place: "calle" } : {}),
      ...(p.sobras === true ? { leftover: true } : {}),
      ...(Array.isArray(p.comen) && p.comen.length ? { eaters: p.comen, unit: String(p.unidad || "").trim().slice(0, 20) } : {}),
      assumptions: (Array.isArray(p.supuestos) ? p.supuestos : []).map((s) => String(s).trim()).filter(Boolean).slice(0, 4),
    };
  }).filter(Boolean).slice(0, 10);
  if (!platos.length) return null;
  const comida = MEAL_TYPES.includes(normName(obj.comida)) ? normName(obj.comida) : "almuerzo";
  return { day: /^\d{4}-\d{2}-\d{2}$/.test(String(obj.dia || "").trim()) ? String(obj.dia).trim() : normName(obj.dia) || "hoy", mealType: comida, dishes: platos, note: String(obj.nota || "").trim().slice(0, 200) };
}

/**
 * Pide a Claude Haiku el desglose. Devuelve el desglose leído o lanza un error con un mensaje
 * para mostrar.
 */
export async function breakdownMeal({ context, apiKey, fetchImpl = fetch, onUsage = null }) {
  if (!apiKey) throw new Error("Falta la clave de Claude (Ajustes)");
  const { body, timeoutMs } = claudeCallParams(RECIPE_MODEL, { maxTokens: 4000, effort: "low" });
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let resp;
  let data;
  try {
    resp = await fetchImpl(ANTHROPIC_API_URL, {
      method: "POST",
      signal: ctrl.signal,
      headers: {
        "content-type": "application/json",
        "x-api-key": String(apiKey).trim(),
        "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true",
      },
      body: JSON.stringify({ model: RECIPE_MODEL, ...body, system: SYSTEM, messages: [{ role: "user", content: JSON.stringify(context) }] }),
    });
    if (!resp.ok) throw new Error(`Claude respondió ${resp.status}`);
    // El tiempo límite cubre también la lectura del cuerpo (si se queda colgado, se corta)
    data = await resp.json();
  } catch (e) {
    if (e?.name === "AbortError") throw new Error("Claude tardó demasiado; intenta de nuevo");
    throw e;
  } finally {
    clearTimeout(timer);
  }
  if (onUsage && data?.usage) { try { onUsage(data.usage); } catch {} }
  const parsed = parseBreakdown(claudeReplyText(data));
  if (!parsed) throw new Error("La respuesta de Claude no se pudo leer");
  return parsed;
}

// ─── Schedule ─────────────────────────────────────────────────────────────────

/**
 * Agenda los platos en el Schedule para un día concreto (forDate), como decisión del usuario.
 * Reemplaza lo que ya hubiera agendado para esa misma fecha y comida desde recetas.
 */
export function scheduleDishes(schedule = {}, { dayKey, mealType, forDate, recipes = [] }) {
  const out = JSON.parse(JSON.stringify(schedule || {}));
  out[dayKey] ||= { desayuno: [], almuerzo: [], cena: [], bebidas: [] };
  const slot = Array.isArray(out[dayKey][mealType]) ? out[dayKey][mealType] : [];
  const kept = slot.filter((it) => !(it.recipeId && it.forDate === forDate));
  // La plantilla por defecto (no la puso el usuario) se reemplaza por lo que sí van a comer
  const userItems = kept.filter((it) => it.isCustom === true);
  out[dayKey][mealType] = [...userItems, ...recipes.map((r) => ({
    name: r.name,
    portions: 1,
    qty: 1,
    unit: "porción",
    unitPrice: r.costPerPortion,
    estimatedPrice: r.costPerPortion,
    origin: "Cocinado en casa",
    notes: `${r.portions} porciones · S/ ${r.totalCost.toFixed(2)} en total`,
    isCustom: true,
    recipeId: r.id,
    forDate,
  }))];
  return out;
}

/** Quita lo agendado desde recetas para fechas que ya pasaron (antes de `todayIso`). */
export function pruneExpiredDishes(schedule = {}, todayIso = "") {
  let changed = false;
  const out = JSON.parse(JSON.stringify(schedule || {}));
  for (const d of Object.keys(out)) for (const s of Object.keys(out[d] || {})) {
    if (!Array.isArray(out[d][s])) continue;
    const before = out[d][s].length;
    out[d][s] = out[d][s].filter((it) => !(it?.forDate && todayIso && it.forDate < todayIso));
    if (out[d][s].length !== before) changed = true;
  }
  return { schedule: out, changed };
}

const WEEK_KEYS = ["domingo", "lunes", "martes", "miercoles", "jueves", "viernes", "sabado"];

/**
 * "hoy" / "manana" / "jueves" → { dayKey, iso } usando la fecha local de hoy (YYYY-MM-DD).
 * Un día de la semana es el próximo (hoy si coincide).
 */
export function resolvePlanDay(day = "hoy", todayIso = "") {
  const base = new Date(`${todayIso}T12:00:00`);
  if (Number.isNaN(base.getTime())) return null;
  const d = normName(day).replace(/\s+/g, " ");
  let add = 0;
  if (d === "manana") add = 1;
  else if (d === "pasado manana") add = 2;
  else if (WEEK_KEYS.includes(d)) add = (WEEK_KEYS.indexOf(d) - base.getDay() + 7) % 7;
  const t = new Date(base);
  t.setDate(base.getDate() + add);
  const iso = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`;
  return { dayKey: WEEK_KEYS[t.getDay()], iso };
}
