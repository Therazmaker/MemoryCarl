/**
 * weekLearning.js — Cómo se arma tu semana (Semana de Casa)
 * MemoryCarl · Finanzas
 *
 * Aprende el ritmo de las últimas semanas:
 * - Termómetro: cuánto llevas gastado hasta hoy contra lo que sueles llevar a esta altura.
 * - Bloques (trabajo, transporte, almuerzo, desayuno y cena, mercado, otros) con su historia.
 * - Vital / Útil / Gusto para cada cosa: lo que corriges a mano manda, después lo que dijo
 *   la IA, y si no hay nada, una regla por grupo.
 * Los números se calculan aquí; la IA (Claude Haiku) solo escribe las frases y propone etiquetas,
 * a partir de un resumen corto (no del detalle crudo).
 */

import { classifyLines, MEAL_LABEL, norm } from "./weekBreakdown.js?v=2156";
import { claudeCallParams, claudeReplyText } from "../services/claudeModels.js";

export const LEARN_MODEL = "claude-haiku-5-5";
const LEARN_KEY = "memorycarl_week_learning_v1";
const MANUAL_KEY = "memorycarl_week_vital_manual_v1";
const ANTHROPIC_API_URL = "https://api.anthropic.com/v1/messages";
const RELEARN_DAYS = 6;
const FULL_WEEK_DAYS = 5;   // días anotados para que una semana sirva de comparación

export const BLOCKS = [
  { id: "trabajo",       emoji: "💼", label: "Trabajo" },
  { id: "transporte",    emoji: "🚌", label: "Transporte" },
  { id: "almuerzo",      emoji: "🍛", label: "Almuerzo" },
  { id: "desayuno_cena", emoji: "🌅", label: "Desayuno y cena" },
  { id: "mercado",       emoji: "🛒", label: "Mercado" },
  { id: "otros",         emoji: "📦", label: "Otros" },
];

export const LABELS = {
  vital: { emoji: "🟢", label: "Vital" },
  util:  { emoji: "🟡", label: "Útil" },
  gusto: { emoji: "🟣", label: "Gusto" },
};
const LABEL_IDS = Object.keys(LABELS);

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const median = (arr) => {
  const a = [...arr].sort((x, y) => x - y);
  if (!a.length) return 0;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
};

// ─── Bloques ──────────────────────────────────────────────────────────────────

export function blockOf(line) {
  if (line.top === "trabajo") return "trabajo";
  if (line.top === "transporte") return "transporte";
  if (line.group === MEAL_LABEL.almuerzo) return "almuerzo";
  if (line.group === MEAL_LABEL.desayuno || line.group === MEAL_LABEL.cena) return "desayuno_cena";
  if (line.top === "mercado" || line.top === "casa") return "mercado";
  return "otros";
}

/**
 * Prepara las semanas: líneas clasificadas y totales por día.
 * @param {Array<{weekKey: string, days: object}>} weeks - de la más vieja a la actual (buildDayEntries)
 */
export function prepareWeeks(weeks = [], ctx = {}) {
  return (weeks || []).map((w) => {
    const dayKeys = Object.keys(w.days || {}).sort();
    const lines = classifyLines(w.days, ctx);
    const byDay = dayKeys.map((dk) => round2(lines.filter((l) => l.day === dk).reduce((s, l) => s + l.amount, 0)));
    // Sin saber qué días se anotaron (ctx.noted), cuentan los que tienen algún gasto
    const notedCount = dayKeys.filter((dk) => (ctx.noted ? ctx.noted.has(dk) : (w.days[dk] || []).length > 0)).length;
    return { weekKey: w.weekKey, notedCount, dayKeys, lines, byDay, total: round2(byDay.reduce((s, x) => s + x, 0)) };
  });
}

/** Semanas anteriores que sirven para comparar: un día sin anotar no es un día de S/ 0. */
export function fairPast(prepared = []) {
  const past = prepared.slice(0, -1).filter((w) => w.total > 0);
  const full = past.filter((w) => w.notedCount >= FULL_WEEK_DAYS);
  return full.length >= 2 ? full : [];
}

/**
 * Termómetro: lo gastado hasta hoy contra la mediana de lo que llevabas el mismo día en semanas anteriores.
 * @returns {null | { actual, expected, weekExpected, dayIdx, ratio, status: "bien"|"atento"|"alto", weeks }}
 */
export function thermometer(prepared = [], todayKey = "") {
  if (!prepared.length) return null;
  const cur = prepared[prepared.length - 1];
  const past = fairPast(prepared);
  if (!past.length) return null;
  let dayIdx = cur.dayKeys.indexOf(todayKey);
  if (dayIdx < 0) dayIdx = 6;
  const cum = (w, i) => w.byDay.slice(0, i + 1).reduce((s, x) => s + x, 0);
  const actual = round2(cum(cur, dayIdx));
  const expected = round2(median(past.map((w) => cum(w, dayIdx))));
  const weekExpected = round2(median(past.map((w) => w.total)));
  const ratio = expected > 0 ? actual / expected : actual > 0 ? 2 : 1;
  const status = ratio <= 1.05 ? "bien" : ratio <= 1.2 ? "atento" : "alto";
  return { actual, expected, weekExpected, dayIdx, ratio: round2(ratio), status, weeks: past.length };
}

/**
 * Números de cada bloque: esta semana, promedio, historia (8 semanas) y lo más frecuente.
 */
export function blockStats(prepared = []) {
  if (!prepared.length) return [];
  const cur = prepared[prepared.length - 1];
  const past = fairPast(prepared);
  return BLOCKS.map((b) => {
    const of = (w) => w.lines.filter((l) => blockOf(l) === b.id);
    const series = prepared.map((w) => round2(of(w).reduce((s, l) => s + l.amount, 0)));
    const current = series[series.length - 1];
    const pastVals = past.map((w) => of(w).reduce((s, l) => s + l.amount, 0));
    const avg = pastVals.length ? round2(pastVals.reduce((s, x) => s + x, 0) / pastVals.length) : 0;
    const activeDays = (w) => new Set(of(w).map((l) => l.day)).size;
    const perDayVals = past.map((w) => { const d = activeDays(w); return d ? of(w).reduce((s, l) => s + l.amount, 0) / d : 0; }).filter(Boolean);
    const perDay = perDayVals.length ? round2(median(perDayVals)) : 0;
    const daysPerWeek = past.length ? round2(past.reduce((s, w) => s + activeDays(w), 0) / past.length) : 0;
    // Lo más frecuente en todas las semanas
    const freq = new Map();
    for (const w of prepared) for (const l of of(w)) {
      const k = norm(l.name);
      const f = freq.get(k) || { name: l.name, count: 0, total: 0 };
      f.count += 1; f.total += l.amount;
      freq.set(k, f);
    }
    const top = [...freq.values()].sort((a, b2) => b2.count - a.count || b2.total - a.total).slice(0, 4)
      .map((f) => ({ name: f.name, count: f.count, avgPrice: round2(f.total / f.count) }));
    const extra = {};
    if (b.id === "almuerzo" || b.id === "desayuno_cena") {
      const place = (w) => { const ls = of(w).filter((l) => l.first); return { calle: ls.filter((l) => l.top === "calle").length, casa: ls.filter((l) => l.top === "casa_comida").length }; };
      extra.place = place(cur);
      extra.placeAvg = past.length ? {
        calle: round2(past.reduce((s, w) => s + place(w).calle, 0) / past.length),
        casa: round2(past.reduce((s, w) => s + place(w).casa, 0) / past.length),
      } : null;
    }
    return { ...b, current, avg, series, perDay, daysPerWeek, activeDays: activeDays(cur), top, hasData: series.some((x) => x > 0), ...extra };
  }).filter((b) => b.hasData);
}

/** Frase que se muestra si la IA todavía no aprendió (o no hay clave). */
export function fallbackPhrase(b) {
  const s = (n) => `S/ ${Math.round(Number(n) || 0)}`;
  const topTxt = b.top.length ? ` Lo más frecuente: ${b.top.slice(0, 2).map((t) => t.name).join(", ")}.` : "";
  if (b.place) {
    const p = b.place;
    return `Esta semana: ${p.calle} en la calle, ${p.casa} en casa.${b.avg ? ` Sueles gastar ${s(b.avg)} a la semana.` : ""}${topTxt}`;
  }
  if (b.perDay && b.daysPerWeek) return `Sueles gastar ~${s(b.perDay)} los días que hay gasto (${b.daysPerWeek} días por semana).${topTxt}`;
  return `${s(b.current)} esta semana.${topTxt}`;
}

// ─── Vital / Útil / Gusto ─────────────────────────────────────────────────────

const VITAL_GROUPS = new Set(["Verduras", "Frutas", "Carnes", "Pollo", "Pescados y mariscos", "Lácteos y huevos",
  "Panadería", "Abarrotes", "Limpieza", "Higiene personal", "Bebé y niños", "Mascotas"]);
const TREAT_RE = /\b(gaseosa|coca|cola|inca|inka|pepsi|fanta|sprite|cerveza|pilsen|cristal|cusquena|vino|pisco|ron|whisky|vodka|energizante|monster|volt|red bull|helado|chocolate|galleta|golosina|chips|papitas|doritos|antojo)\b/;

/** Etiqueta por regla, cuando no hay ni corrección ni IA. */
export function ruleLabel(line, products = []) {
  const name = norm(line.name);
  const prod = (products || []).find((p) => p && norm(p.name) === name);
  if (prod?.essential) return "vital";
  if (/gusto|premio|premium/.test(String(prod?.tier || ""))) return "gusto";
  if (TREAT_RE.test(` ${name} `) || line.group === "Snacks y dulces") return "gusto";
  if (/\bagua\b/.test(name)) return "vital";
  if (VITAL_GROUPS.has(line.group)) return "vital";
  if (line.top === "transporte" || line.top === "mascota" || line.top === "casa_comida") return "vital";
  if (line.top === "casa" && /Comida$/.test(line.group)) return "vital";
  return "util";
}

/** Etiqueta final: corrección a mano → IA → regla. */
export function labelFor(line, { manual = {}, ai = {}, products = [] } = {}) {
  const k = norm(line.name);
  if (LABEL_IDS.includes(manual[k])) return { label: manual[k], source: "manual" };
  if (LABEL_IDS.includes(ai[k])) return { label: ai[k], source: "ia" };
  return { label: ruleLabel(line, products), source: "regla" };
}

/** Cuánto fue vital, útil y gusto en la semana, con las cosas de cada uno. */
export function vitalSplit(lines = [], opts = {}) {
  const out = { vital: 0, util: 0, gusto: 0, items: { vital: [], util: [], gusto: [] } };
  const byKey = new Map();
  for (const l of lines) {
    const { label, source } = labelFor(l, opts);
    out[label] += l.amount;
    const k = norm(l.name);
    const cur = byKey.get(k) || { key: k, name: l.name, label, source, total: 0, count: 0 };
    cur.total += l.amount; cur.count += 1;
    byKey.set(k, cur);
  }
  for (const it of byKey.values()) out.items[it.label].push({ ...it, total: round2(it.total) });
  for (const id of LABEL_IDS) { out[id] = round2(out[id]); out.items[id].sort((a, b) => b.total - a.total); }
  return out;
}

// ─── Lo que se guarda ─────────────────────────────────────────────────────────

const ls = () => (typeof localStorage !== "undefined" ? localStorage : null);
const readJson = (k, def) => { try { return JSON.parse(ls()?.getItem(k) || "null") ?? def; } catch { return def; } };
const writeJson = (k, v) => { try { ls()?.setItem(k, JSON.stringify(v)); } catch {} };

/** { at, model, blocks: {id: frase}, labels: {nombre: etiqueta}, tip } */
export const loadLearning = () => readJson(LEARN_KEY, null);
export const saveLearning = (v) => writeJson(LEARN_KEY, v);
export const loadManualLabels = () => readJson(MANUAL_KEY, {});

/** Guarda una corrección a mano (o la quita con label vacío). */
export function setManualLabel(name, label) {
  const m = loadManualLabels();
  const k = norm(name);
  if (LABEL_IDS.includes(label)) m[k] = label; else delete m[k];
  writeJson(MANUAL_KEY, m);
  return m;
}

/** ¿Toca volver a aprender? (nunca aprendió, o pasó casi una semana) */
export function shouldRelearn(learning, now = Date.now()) {
  if (!learning || !learning.at) return true;
  return now - Number(learning.at) > RELEARN_DAYS * 86400000;
}

// ─── IA ───────────────────────────────────────────────────────────────────────

/** Resumen corto de las semanas para mandar a la IA (sin el detalle crudo). */
export function buildDigest(prepared = [], opts = {}) {
  const stats = blockStats(prepared);
  const weeks = prepared.filter((w) => w.total > 0).map((w) => {
    const per = {};
    for (const b of BLOCKS) { const v = round2(w.lines.filter((l) => blockOf(l) === b.id).reduce((s, l) => s + l.amount, 0)); if (v) per[b.id] = v; }
    return { semana: w.weekKey, dias_anotados: w.notedCount, total: w.total, ...per };
  });
  const bloques = {};
  for (const b of stats) {
    bloques[b.id] = {
      esta_semana: b.current, promedio: b.avg, por_dia_activo: b.perDay, dias_por_semana: b.daysPerWeek,
      frecuentes: b.top.map((t) => `${t.name} ×${t.count} (~S/ ${t.avgPrice})`),
      ...(b.place ? { calle_vs_casa_esta_semana: b.place, calle_vs_casa_promedio: b.placeAvg } : {}),
    };
  }
  const manual = opts.manual || {};
  const ai = opts.ai || {};
  const names = new Map();
  for (const w of prepared) for (const l of w.lines) { const k = norm(l.name); if (!names.has(k)) names.set(k, l.name); }
  const sinEtiqueta = [...names.entries()].filter(([k]) => !manual[k] && !ai[k]).map(([, n]) => n).slice(0, 60);
  const correcciones = Object.entries(manual).slice(0, 30).map(([k, v]) => `${names.get(k) || k}: ${v}`);
  return { semanas: weeks, bloques, sin_etiqueta: sinEtiqueta, correcciones_del_usuario: correcciones };
}

const SYSTEM = `Eres el analista de gastos de una familia en Lima (montos en soles, S/). Recibes un resumen de sus últimas semanas por bloques: trabajo, transporte, almuerzo, desayuno_cena, mercado, otros.
Devuelve SOLO un JSON válido, sin markdown, con esta forma:
{"bloques": {"<bloque>": "<frase>"}, "etiquetas": {"<nombre exacto>": "vital" | "util" | "gusto"}, "consejo": "<frase>"}
Reglas:
- "dias_anotados" es de 7: un día sin anotar no es un día sin gasto, así que no compares semanas incompletas.
- Una frase por bloque que tenga datos, de máximo 120 caracteres, en segunda persona ("sueles…", "casi siempre…"), que diga cómo se resuelve ese bloque con montos del resumen. No inventes montos ni productos.
- "etiquetas": solo para los nombres de "sin_etiqueta". vital = necesario para comer, moverse, la casa o trabajar; util = ayuda pero se puede ajustar; gusto = antojo o se puede dejar. Sigue el criterio de "correcciones_del_usuario".
- "consejo": una sola frase concreta para organizar mejor la próxima semana.`;

/** Valida y limpia lo que devolvió la IA. */
export function parseLearning(text = "") {
  const m = String(text).match(/\{[\s\S]*\}/);
  if (!m) return null;
  let obj;
  try { obj = JSON.parse(m[0]); } catch { return null; }
  if (!obj || typeof obj !== "object") return null;
  const blocks = {};
  for (const b of BLOCKS) { const v = obj.bloques?.[b.id]; if (typeof v === "string" && v.trim()) blocks[b.id] = v.trim().slice(0, 160); }
  const labels = {};
  for (const [k, v] of Object.entries(obj.etiquetas || {})) { const l = norm(v).replace("ú", "u"); if (LABEL_IDS.includes(l)) labels[norm(k)] = l; }
  const tip = typeof obj.consejo === "string" ? obj.consejo.trim().slice(0, 200) : "";
  return { blocks, labels, tip };
}

/**
 * Le pide a Claude Haiku que aprenda los patrones. Devuelve lo aprendido (ya mezclado con las
 * etiquetas anteriores) o lanza un error con un mensaje para mostrar.
 */
export async function learnWithAI({ digest, apiKey, previous = null, fetchImpl = fetch, onUsage = null }) {
  if (!apiKey) throw new Error("Falta la clave de Claude (Ajustes)");
  const { body, timeoutMs } = claudeCallParams(LEARN_MODEL, { maxTokens: 2000, effort: "low" });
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
      body: JSON.stringify({ model: LEARN_MODEL, ...body, system: SYSTEM, messages: [{ role: "user", content: JSON.stringify(digest) }] }),
    });
  } finally {
    clearTimeout(timer);
  }
  if (!resp.ok) throw new Error(`Claude respondió ${resp.status}`);
  const data = await resp.json();
  if (onUsage && data?.usage) { try { onUsage(data.usage); } catch {} }
  const parsed = parseLearning(claudeReplyText(data));
  if (!parsed) throw new Error("La respuesta de Claude no se pudo leer");
  return {
    at: Date.now(),
    model: LEARN_MODEL,
    blocks: parsed.blocks,
    labels: { ...(previous?.labels || {}), ...parsed.labels },
    tip: parsed.tip,
  };
}

// ─── Semana perfecta ──────────────────────────────────────────────────────────

/**
 * La semana ideal aprendida: por bloque, lo que sueles gastar en lo vital y lo útil (mediana de
 * las semanas anteriores) más un margen chico para gustos (30% de tu gasto típico en gustos).
 * Al lado, lo real de esta semana y qué gustos recortar primero.
 * @returns {null | { total, real, blocks: Array<{id, emoji, label, ideal, real}>, trim: Array<{name, total}>, weeks }}
 */
export function idealWeek(prepared = [], opts = {}) {
  if (!prepared.length) return null;
  const cur = prepared[prepared.length - 1];
  const past = fairPast(prepared);
  if (past.length < 2) return null;
  const GUSTO_ALLOWANCE = 0.3;
  const blocks = BLOCKS.map((b) => {
    const parts = past.map((w) => {
      const p = { base: 0, gusto: 0 };
      for (const l of w.lines) if (blockOf(l) === b.id) {
        if (labelFor(l, opts).label === "gusto") p.gusto += l.amount; else p.base += l.amount;
      }
      return p;
    });
    const ideal = round2(median(parts.map((p) => p.base)) + GUSTO_ALLOWANCE * median(parts.map((p) => p.gusto)));
    const real = round2(cur.lines.filter((l) => blockOf(l) === b.id).reduce((s, l) => s + l.amount, 0));
    return { id: b.id, emoji: b.emoji, label: b.label, ideal, real };
  }).filter((b) => b.ideal > 0 || b.real > 0);
  const gustos = vitalSplit(cur.lines, opts).items.gusto;
  return {
    total: round2(blocks.reduce((s, b) => s + b.ideal, 0)),
    real: round2(blocks.reduce((s, b) => s + b.real, 0)),
    blocks,
    trim: gustos.slice(0, 3).map((g) => ({ name: g.name, total: g.total, count: g.count })),
    weeks: past.length,
  };
}
