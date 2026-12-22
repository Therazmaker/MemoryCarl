/**
 * tokenUsage.js — 🔢 Cuántos tokens (y cuántos dólares) se van en cada llamada a la IA.
 *
 * - recordUsage: cada llamada a Claude anota lo que devolvió la API en `usage` (números exactos).
 * - startUsageTurn / endUsageTurn: junta las llamadas de un mensaje del chat (recepcionista,
 *   Carl y sus búsquedas) para mostrarlas debajo de la respuesta.
 * - Resumen por día y por función (chat, recepcionista, Contar algo, entrevista, hitos).
 *
 * Se guarda solo en este teléfono (no se sincroniza). Los precios son los de la API de
 * Anthropic por millón de tokens; si cambian, se actualizan en PRICES.
 */

import { todayLocalStr } from "../chat/lifeDates.js";

export const USAGE_KEY = "memorycarl_token_usage_v1";
const KEEP_DAYS = 60;

/**
 * USD por millón de tokens: entrada, salida y lectura de caché.
 * Escribir en caché (5 min) cuesta 1,25× la entrada.
 */
export const PRICES = {
  "claude-fable-5-2": { in: 8, out: 40, cacheRead: 0.2 },
  "claude-fable-5-1": { in: 10, out: 50, cacheRead: 1 },
  "claude-fable-5": { in: 10, out: 50, cacheRead: 1 },
  "claude-opus-5-5": { in: 4, out: 20, cacheRead: 0.2 },
  "claude-opus-5": { in: 5, out: 25, cacheRead: 0.5 },
  "claude-opus-4-8": { in: 5, out: 25, cacheRead: 0.5 },
  "claude-opus-4-7": { in: 5, out: 25, cacheRead: 0.5 },
  "claude-opus-4-6": { in: 5, out: 25, cacheRead: 0.5 },
  "claude-sonnet-5-5": { in: 2, out: 10, cacheRead: 0.1 },
  "claude-sonnet-5": { in: 2, out: 10, cacheRead: 0.2 },
  "claude-sonnet-4-6": { in: 3, out: 15, cacheRead: 0.3 },
  "claude-haiku-5-5": { in: 0.1, out: 0.5, cacheRead: 0.01 },
  "claude-haiku-4-5": { in: 1, out: 5, cacheRead: 0.1 },
};
const CACHE_WRITE_FACTOR = 1.25;

/** Para qué se usó la IA (lo que se muestra en el resumen). */
export const USAGE_KINDS = {
  chat: { icon: "💬", label: "Chat con Carl" },
  receptionist: { icon: "🛎", label: "Recepcionista" },
  story: { icon: "📝", label: "Contar algo" },
  interview: { icon: "🎙", label: "Entrevista" },
  hitos: { icon: "✨", label: "Sugerir hitos" },
  semana: { icon: "🧠", label: "Aprender la semana" },
  comidas: { icon: "🍳", label: "Desglosar comidas" },
  coach: { icon: "🧭", label: "Carl, coach de dinero" },
  otro: { icon: "🔧", label: "Otros" },
};

const num = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.round(Number(v)) : 0);

/** El precio de un modelo (acepta ids con fecha o sufijos). null si no se conoce. */
export function priceOf(model) {
  const m = String(model || "").trim().toLowerCase().replace(/\[.*\]$/, "");
  if (PRICES[m]) return PRICES[m];
  const key = Object.keys(PRICES).sort((a, b) => b.length - a.length).find((k) => m.startsWith(k));
  return key ? PRICES[key] : null;
}

/**
 * Normaliza el `usage` de la API. Claude cuenta aparte lo que no se cacheó (input_tokens),
 * lo que se leyó del caché y lo que se escribió en caché.
 */
export function normalizeUsage(usage = {}) {
  return {
    input: num(usage.input_tokens ?? usage.prompt_tokens ?? usage.promptTokenCount ?? usage.prompt_eval_count),
    cacheRead: num(usage.cache_read_input_tokens),
    cacheWrite: num(usage.cache_creation_input_tokens),
    output: num(usage.output_tokens ?? usage.completion_tokens ?? usage.candidatesTokenCount ?? usage.eval_count),
  };
}

/** Dólares de una llamada (o null si el modelo no tiene precio conocido). */
export function costOf(u, model) {
  const p = priceOf(model);
  if (!p) return null;
  return (u.input * p.in + u.cacheWrite * p.in * CACHE_WRITE_FACTOR + u.cacheRead * p.cacheRead + u.output * p.out) / 1e6;
}

/** Total de entrada (nuevo + caché leído + caché escrito). */
export const inputTotal = (u) => (u?.input || 0) + (u?.cacheRead || 0) + (u?.cacheWrite || 0);

/* ─────────── Guardar ─────────── */

function loadStore() {
  try {
    if (typeof localStorage === "undefined") return { days: {} };
    const v = JSON.parse(localStorage.getItem(USAGE_KEY) || "{}");
    return v && typeof v === "object" && v.days ? v : { days: {} };
  } catch (_e) {
    return { days: {} };
  }
}

function saveStore(store) {
  try {
    if (typeof localStorage === "undefined") return;
    const days = {};
    for (const d of Object.keys(store.days).sort().slice(-KEEP_DAYS)) days[d] = store.days[d];
    localStorage.setItem(USAGE_KEY, JSON.stringify({ days }));
  } catch (_e) {}
}

const turns = new Set();

/** Empieza a juntar las llamadas de un mensaje del chat. */
export function startUsageTurn() {
  const t = { calls: [] };
  turns.add(t);
  return t;
}

/** Termina y devuelve el resumen del mensaje (o null si no hubo llamadas con conteo). */
export function endUsageTurn(t) {
  if (!t) return null;
  turns.delete(t);
  return summarizeCalls(t.calls);
}

/** Resumen compacto de varias llamadas (lo que se guarda en el mensaje). */
export function summarizeCalls(calls = []) {
  if (!calls.length) return null;
  const sum = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, usd: 0, calls: calls.length, priced: true, parts: [] };
  for (const c of calls) {
    sum.input += c.input; sum.cacheRead += c.cacheRead; sum.cacheWrite += c.cacheWrite; sum.output += c.output;
    if (c.usd == null) sum.priced = false; else sum.usd += c.usd;
    let part = sum.parts.find((p) => p.kind === c.kind && p.model === c.model);
    if (!part) sum.parts.push(part = { kind: c.kind, model: c.model, calls: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0, usd: 0 });
    part.calls++; part.input += c.input; part.cacheRead += c.cacheRead; part.cacheWrite += c.cacheWrite; part.output += c.output; part.usd += c.usd || 0;
  }
  return sum;
}

/**
 * Anota una llamada. Nunca lanza.
 * @param {{ kind: string, model: string, usage: object, today?: string }} input
 * @returns {object|null} la llamada normalizada
 */
export function recordUsage({ kind = "otro", model = "", usage = null, today = todayLocalStr() } = {}) {
  try {
    if (!usage) return null;
    const u = normalizeUsage(usage);
    if (!inputTotal(u) && !u.output) return null;
    const k = USAGE_KINDS[kind] ? kind : "otro";
    const call = { kind: k, model: String(model || ""), ...u, usd: costOf(u, model) };
    for (const t of turns) t.calls.push(call);
    const store = loadStore();
    const day = store.days[today] || (store.days[today] = { kinds: {} });
    const agg = day.kinds[k] || (day.kinds[k] = { calls: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0, usd: 0 });
    agg.calls++; agg.input += u.input; agg.cacheRead += u.cacheRead; agg.cacheWrite += u.cacheWrite; agg.output += u.output; agg.usd += call.usd || 0;
    saveStore(store);
    return call;
  } catch (_e) {
    return null;
  }
}

/* ─────────── Consultas ─────────── */

const addDays = (d, n) => { const [y, m, dd] = d.split("-").map(Number); const t = new Date(Date.UTC(y, m - 1, dd + n)); return t.toISOString().slice(0, 10); };

/** Total de un día: { calls, input, cacheRead, cacheWrite, output, usd, kinds }. */
export function dayUsage(date = todayLocalStr(), store = loadStore()) {
  const day = store.days[date] || { kinds: {} };
  const tot = { calls: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0, usd: 0, kinds: day.kinds };
  for (const a of Object.values(day.kinds)) {
    tot.calls += a.calls; tot.input += a.input; tot.cacheRead += a.cacheRead; tot.cacheWrite += a.cacheWrite; tot.output += a.output; tot.usd += a.usd;
  }
  return tot;
}

/** Los últimos `n` días (del más viejo a hoy). */
export function lastDaysUsage(n = 7, today = todayLocalStr()) {
  const store = loadStore();
  return Array.from({ length: n }, (_, i) => { const d = addDays(today, i - (n - 1)); return { date: d, ...dayUsage(d, store) }; });
}

/** "6.4k", "182", "1.2M". */
export function fmtTokens(n) {
  const v = Number(n) || 0;
  if (v >= 1e6) return `${(v / 1e6).toFixed(v >= 1e7 ? 0 : 1)}M`;
  if (v >= 1000) return `${(v / 1000).toFixed(v >= 1e5 ? 0 : 1)}k`;
  return String(Math.round(v));
}

/** "$0.012", "$1.24", "<$0.001". */
export function fmtUsd(v) {
  const x = Number(v) || 0;
  if (x === 0) return "$0";
  if (x < 0.001) return "<$0.001";
  if (x < 1) return `$${x.toFixed(3)}`;
  return `$${x.toFixed(2)}`;
}

/** "claude-opus-5-5" → "opus-5-5". */
export const shortModel = (m) => String(m || "").replace(/^claude-/, "") || "—";
