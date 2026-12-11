/**
 * weekMealPlan.js — Tu semana de comidas (Chef + Schedule)
 * MemoryCarl · Compras
 *
 * Claude Haiku arma el plan de desayunos, almuerzos y cenas de la semana a partir de:
 *   - lo que aprendió Semana (cuántos almuerzos en la calle, cuánto sueles gastar, lo más frecuente,
 *     el tope de la semana perfecta),
 *   - La Canasta (qué hay en casa por el ritmo de compra y qué toca comprar),
 *   - las porciones caseras que ya están hechas (Memoria del Chef).
 * El plan se escribe en el Schedule, pero lo que el usuario puso a mano (o le pidió al Chef)
 * nunca se pisa: solo se reemplazan los espacios vacíos, los de la plantilla y los que ya
 * había armado la IA.
 */

import { claudeCallParams, claudeReplyText } from "../services/claudeModels.js";

export const PLAN_MODEL = "claude-haiku-5-5";
export const PLAN_SOURCE = "plan_ia";
const PLAN_KEY = "memorycarl_week_meal_plan_v1";
const ANTHROPIC_API_URL = "https://api.anthropic.com/v1/messages";

export const PLAN_DAYS = ["lunes", "martes", "miercoles", "jueves", "viernes", "sabado", "domingo"];
export const PLAN_SLOTS = ["desayuno", "almuerzo", "cena"];
export const DONDE = {
  casa:  { emoji: "🏠", label: "En casa",  origin: "Cocinado en casa" },
  tupper:{ emoji: "🥡", label: "Tupper",   origin: "Cocinado en casa" },
  calle: { emoji: "🌆", label: "Calle",    origin: "Comprado fuera" },
};

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const norm = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").trim();

// ─── Lo que se guarda ─────────────────────────────────────────────────────────

const ls = () => (typeof localStorage !== "undefined" ? localStorage : null);

/** { at, model, cocinar, comprar, consejo, total } */
export function loadMealPlan() {
  try { return JSON.parse(ls()?.getItem(PLAN_KEY) || "null"); } catch { return null; }
}
export function saveMealPlan(plan) {
  try { ls()?.setItem(PLAN_KEY, JSON.stringify(plan)); } catch {}
}

// ─── Qué se respeta del Schedule ──────────────────────────────────────────────

/** Lo puso el usuario (a mano, desde la Memoria o pidiéndoselo al Chef). */
export const isUserItem = (it) => Boolean(it && it.source !== PLAN_SOURCE && it.isCustom === true);

/** Espacios del Schedule que el usuario ya decidió: { lunes: { almuerzo: ["Menú S/ 15"] } } */
export function lockedSlots(schedule = {}) {
  const out = {};
  for (const d of PLAN_DAYS) for (const s of PLAN_SLOTS) {
    const items = (schedule?.[d]?.[s] || []).filter(isUserItem);
    if (!items.length) continue;
    (out[d] ||= {})[s] = items.map((it) => `${it.name}${Number(it.unitPrice) > 0 ? ` S/ ${round2(it.unitPrice)}` : ""}`);
  }
  return out;
}

// ─── Resumen para la IA ───────────────────────────────────────────────────────

/**
 * Junta lo aprendido en un resumen corto.
 * @param {object} p
 * @param {Array} p.blockStats - blockStats() de Semana
 * @param {object|null} p.ideal - idealWeek() de Semana
 * @param {object|null} p.learning - lo que aprendió Haiku en Semana ({ blocks, tip })
 * @param {Map} p.rhythm - learnRhythm() de La Canasta
 * @param {Array} p.bundles - comidas caseras activas (mealBundles)
 * @param {object} p.schedule - el Schedule actual
 * @param {string} p.todayKey - día de hoy ('lunes'…)
 */
export function buildPlanDigest({ blockStats = [], ideal = null, learning = null, rhythm = new Map(), bundles = [], schedule = {}, todayKey = "" } = {}) {
  const semana = {};
  for (const b of blockStats || []) {
    if (b.id !== "almuerzo" && b.id !== "desayuno_cena") continue;
    semana[b.id] = {
      esta_semana: b.current, promedio_semanal: b.avg, por_dia: b.perDay, dias_por_semana: b.daysPerWeek,
      frecuentes: (b.top || []).map((t) => `${t.name} ×${t.count} (~S/ ${t.avgPrice})`),
      ...(b.placeAvg ? { calle_vs_casa_promedio: b.placeAvg } : {}),
      ...(learning?.blocks?.[b.id] ? { aprendido: learning.blocks[b.id] } : {}),
    };
  }
  const tope = {};
  for (const b of ideal?.blocks || []) if (b.id === "almuerzo" || b.id === "desayuno_cena") tope[b.id] = b.ideal;

  const enCasa = [];
  const tocaComprar = [];
  for (const s of rhythm?.values?.() || []) {
    if (!s.name) continue;
    const line = `${s.name}${s.lastPrice ? ` (S/ ${s.lastPrice})` : ""}`;
    if (s.status === "tienes") enCasa.push(line);
    else if (s.status === "toca" || s.status === "pronto") tocaComprar.push(line);
  }

  const porciones = (bundles || []).filter((b) => b && b.status !== "completed" && Number(b.portionsRemaining) > 0)
    .map((b) => `${b.name}: ${b.portionsRemaining} porciones (S/ ${round2(b.costPerPortion)} c/u, ${b.mealType || "almuerzo"})`);

  return {
    hoy: todayKey,
    semana,
    tope_semana_perfecta: tope,
    consejo_de_semana: learning?.tip || "",
    en_casa: enCasa.slice(0, 40),
    toca_comprar: tocaComprar.slice(0, 25),
    porciones_hechas: porciones.slice(0, 10),
    ya_decidido_por_el_usuario: lockedSlots(schedule),
  };
}

const SYSTEM = `Eres el Chef de una casa en Lima (montos en soles, S/). Armas el plan de comidas de la semana (lunes a domingo): desayuno, almuerzo y cena.
Recibes un resumen: cómo come de verdad (semana), el tope de su "semana perfecta", lo que hay en casa, lo que toca comprar, porciones ya cocinadas y lo que el usuario ya decidió.
Devuelve SOLO un JSON válido, sin markdown, con esta forma:
{"dias": {"lunes": {"desayuno": [{"plato": "...", "donde": "casa"|"tupper"|"calle", "precio": 0}], "almuerzo": [...], "cena": [...]}, ...},
 "cocinar": [{"dia": "domingo", "plato": "...", "porciones": 4, "cubre": "almuerzo lun-mié", "ingredientes": ["..."]}],
 "comprar": [{"nombre": "...", "cantidad": "...", "precio": 0}],
 "consejo": "<frase>"}
Reglas:
- Sé realista: respeta su ritmo (si suele almorzar en la calle 3 de 5 días, no lo pases a 0 de golpe; acércalo un paso al tope). Usa sus platos frecuentes y precios del resumen; no inventes precios raros.
- "tupper" = porción cocinada en casa que se lleva o se come otro día. Usa primero las porciones ya hechas.
- Cocina en tandas (2 o 3 veces por semana como mucho) y repite platos; "cocinar" dice qué día se cocina y qué comidas cubre.
- "precio" es por plato: en casa o tupper, el costo por porción estimado; en la calle, lo que suele pagar.
- No incluyas los espacios de "ya_decidido_por_el_usuario": esos se respetan tal cual.
- "comprar": solo ingredientes que hagan falta y no estén en "en_casa"; pon primero lo de "toca_comprar" que sirva.
- "consejo": una sola frase concreta (máximo 140 caracteres).`;

// ─── Lectura de la respuesta ──────────────────────────────────────────────────

const DAY_ALIASES = { miércoles: "miercoles", sábado: "sabado" };
function dayKeyOf(k) {
  const c = norm(k);
  return PLAN_DAYS.includes(c) ? c : DAY_ALIASES[k] || null;
}

/** Valida y limpia el plan que devolvió la IA. */
export function parsePlan(text = "") {
  const m = String(text).match(/\{[\s\S]*\}/);
  if (!m) return null;
  let obj;
  try { obj = JSON.parse(m[0]); } catch { return null; }
  if (!obj || typeof obj !== "object" || typeof obj.dias !== "object" || !obj.dias) return null;
  const dias = {};
  for (const [k, slots] of Object.entries(obj.dias)) {
    const d = dayKeyOf(k);
    if (!d || !slots || typeof slots !== "object") continue;
    for (const s of PLAN_SLOTS) {
      const raw = Array.isArray(slots[s]) ? slots[s] : slots[s] ? [slots[s]] : [];
      const items = raw.map((it) => {
        const plato = String(typeof it === "string" ? it : it?.plato || it?.nombre || "").trim().slice(0, 80);
        if (!plato) return null;
        const donde = DONDE[norm(it?.donde)] ? norm(it.donde) : "casa";
        return { plato, donde, precio: Math.max(0, round2(it?.precio)) };
      }).filter(Boolean);
      if (items.length) (dias[d] ||= {})[s] = items;
    }
  }
  if (!Object.keys(dias).length) return null;
  const cocinar = (Array.isArray(obj.cocinar) ? obj.cocinar : []).map((c) => ({
    dia: dayKeyOf(c?.dia) || "",
    plato: String(c?.plato || "").trim().slice(0, 80),
    porciones: Math.max(1, Math.round(Number(c?.porciones) || 1)),
    cubre: String(c?.cubre || "").trim().slice(0, 80),
    ingredientes: (Array.isArray(c?.ingredientes) ? c.ingredientes : []).map((x) => String(x).trim()).filter(Boolean).slice(0, 12),
  })).filter((c) => c.plato).slice(0, 6);
  const comprar = (Array.isArray(obj.comprar) ? obj.comprar : []).map((c) => ({
    nombre: String(typeof c === "string" ? c : c?.nombre || "").trim().slice(0, 60),
    cantidad: String(c?.cantidad || "").trim().slice(0, 30),
    precio: Math.max(0, round2(c?.precio)),
  })).filter((c) => c.nombre).slice(0, 30);
  const consejo = typeof obj.consejo === "string" ? obj.consejo.trim().slice(0, 200) : "";
  return { dias, cocinar, comprar, consejo };
}

// ─── Escribir en el Schedule ──────────────────────────────────────────────────

/**
 * Escribe el plan en el Schedule. Un espacio se reemplaza solo si no tiene nada del usuario.
 * Las bebidas no se tocan.
 * @returns {{ schedule: object, filled: number, kept: number }}
 */
export function applyPlanToSchedule(schedule = {}, plan) {
  const out = JSON.parse(JSON.stringify(schedule || {}));
  let filled = 0;
  let kept = 0;
  for (const d of PLAN_DAYS) {
    out[d] ||= { desayuno: [], almuerzo: [], cena: [], bebidas: [] };
    for (const s of PLAN_SLOTS) {
      const current = Array.isArray(out[d][s]) ? out[d][s] : [];
      if (current.some(isUserItem)) { kept += 1; continue; }
      const items = plan?.dias?.[d]?.[s];
      if (!items?.length) continue;
      out[d][s] = items.map((it) => ({
        name: it.plato,
        portions: 1,
        qty: 1,
        unit: "plato",
        unitPrice: it.precio,
        estimatedPrice: it.precio,
        origin: DONDE[it.donde].origin,
        donde: it.donde,
        notes: it.donde === "tupper" ? "Tupper de casa" : "",
        isCustom: false,
        source: PLAN_SOURCE,
      }));
      filled += 1;
    }
  }
  return { schedule: out, filled, kept };
}

/** Saca del Schedule todo lo que armó la IA (lo del usuario queda). */
export function clearPlanFromSchedule(schedule = {}) {
  const out = JSON.parse(JSON.stringify(schedule || {}));
  for (const d of Object.keys(out)) for (const s of PLAN_SLOTS) {
    if (Array.isArray(out[d]?.[s])) out[d][s] = out[d][s].filter((it) => it?.source !== PLAN_SOURCE);
  }
  return out;
}

/** Cuántas comidas de la semana son en casa, tupper o calle, y lo que suman (según el Schedule). */
export function planCounts(schedule = {}) {
  const c = { casa: 0, tupper: 0, calle: 0, total: 0, almuerzoCalle: 0, almuerzos: 0 };
  for (const d of PLAN_DAYS) for (const s of PLAN_SLOTS) {
    for (const it of schedule?.[d]?.[s] || []) {
      const donde = it.donde || (/fuera/i.test(it.origin || "") ? "calle" : /tupper/i.test(it.notes || "") ? "tupper" : "casa");
      c[donde] = (c[donde] || 0) + 1;
      c.total += round2((Number(it.unitPrice ?? it.estimatedPrice) || 0) * (Number(it.portions ?? it.qty) || 1));
      if (s === "almuerzo") { c.almuerzos += 1; if (donde === "calle") c.almuerzoCalle += 1; }
    }
  }
  c.total = round2(c.total);
  return c;
}

/** Lista para pegar en La Canasta. */
export function shoppingListText(plan) {
  return (plan?.comprar || []).map((c) => `${c.nombre}${c.cantidad ? ` ${c.cantidad}` : ""}`).join("\n");
}

// ─── IA ───────────────────────────────────────────────────────────────────────

/**
 * Le pide a Claude Haiku el plan de la semana. Devuelve el plan leído o lanza un error con un
 * mensaje para mostrar.
 */
export async function planWithAI({ digest, apiKey, fetchImpl = fetch, onUsage = null }) {
  if (!apiKey) throw new Error("Falta la clave de Claude (Ajustes)");
  const { body, timeoutMs } = claudeCallParams(PLAN_MODEL, { maxTokens: 4000, effort: "low" });
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let resp;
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
      body: JSON.stringify({ model: PLAN_MODEL, ...body, system: SYSTEM, messages: [{ role: "user", content: JSON.stringify(digest) }] }),
    });
  } finally {
    clearTimeout(timer);
  }
  if (!resp.ok) throw new Error(`Claude respondió ${resp.status}`);
  const data = await resp.json();
  if (onUsage && data?.usage) { try { onUsage(data.usage); } catch {} }
  const plan = parsePlan(claudeReplyText(data));
  if (!plan) throw new Error("La respuesta de Claude no se pudo leer");
  return plan;
}
