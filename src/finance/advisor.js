/**
 * advisor.js — 🧭 Asesor financiero
 * MemoryCarl · Finanzas
 *
 * Mira la realidad con los datos que hay (aunque sean irregulares) y responde:
 * - ¿Qué tan confiables son los números? ¿Cuánto falta para que sean firmes?
 * - ¿Cuánto cuesta vivir un mes? (fijos + cuotas + día a día)
 * - ¿Qué sueldo hace falta para cubrir, respirar y avanzar? ¿Cuánto entra hoy?
 * - ¿Por qué no fluye el dinero? (pagos antes del cobro, gastos chicos que se repiten, subidas…)
 *
 * Los números se calculan aquí, sin IA. Claude Haiku solo lee un resumen corto (buildAdvisorDigest)
 * y escribe el diagnóstico y responde preguntas, como un asesor que ve tus números.
 */

import { localDateKey, parseLocalDate, isSpendingEntry, isCommitmentEntry } from "./weeklyHouseEngine.js?v=2117";
import { computeQuincenaPlan, normalizePlan } from "./finance_quincena_plan.js";
import { claudeCallParams, claudeReplyText } from "../services/claudeModels.js";

export const ADVISOR_MODEL = "claude-haiku-5-5";
const ANTHROPIC_API_URL = "https://api.anthropic.com/v1/messages";

/** Quincenas completas que hacen falta para dar números firmes (3 meses). */
export const TARGET_QUINCENAS = 6;
/** Una quincena cuenta como bien anotada si tiene gastos en al menos la mitad de sus días. */
const MIN_RECORDED_RATIO = 0.5;
const DAYS_PER_MONTH = 30.4;
/** Colchón para imprevistos al "respirar" y parte que se ahorra al "avanzar". */
const BREATHE_MARGIN = 0.1;
const SAVE_SHARE = 0.2;
const SMALL_EXPENSE = 10;

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const round0 = (n) => Math.round(Number(n) || 0);
const amountOf = (m) => Math.max(0, Number(m?.amount) || 0);
const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

function norm(s) {
  return String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim();
}

function keyToDate(k) {
  return parseLocalDate(k);
}

function addDays(k, n) {
  const d = keyToDate(k);
  d.setDate(d.getDate() + n);
  return localDateKey(d);
}

function daysBetweenKeys(a, b) {
  return Math.round((keyToDate(b) - keyToDate(a)) / 86400000);
}

export function monthKeyOfKey(k) {
  return String(k).slice(0, 7);
}

/** Día bonito: "6 de febrero". */
export function niceDate(k) {
  const d = keyToDate(k);
  return `${d.getDate()} de ${MONTHS[d.getMonth()]}`;
}

/** La quincena (1–15 o 16–fin) que contiene un día. */
export function quincenaOf(dayKey) {
  const d = keyToDate(dayKey);
  const y = d.getFullYear();
  const m = d.getMonth();
  const mk = `${y}-${String(m + 1).padStart(2, "0")}`;
  const last = new Date(y, m + 1, 0).getDate();
  if (d.getDate() <= 15) return { key: `${mk}-a`, monthKey: mk, period: "q15", from: `${mk}-01`, to: `${mk}-15` };
  return { key: `${mk}-b`, monthKey: mk, period: "q30", from: `${mk}-16`, to: `${mk}-${String(last).padStart(2, "0")}` };
}

function nextQuincena(q) {
  return quincenaOf(addDays(q.to, 1));
}

function isIncome(m) {
  return String(m?.type || "").toLowerCase() === "income" && !m.archived && !m.isFiado;
}

function isExpense(m) {
  return String(m?.type || "").toLowerCase() === "expense" && !m.archived;
}

/** Lo que entra en el plan de quincenas para un periodo (tú + Fergis). */
function planIncomeOf(plans, monthKey, period) {
  const p = plans?.[monthKey];
  if (!p) return { me: 0, fergis: 0 };
  const per = normalizePlan(p).periods[period];
  return { me: per.income, fergis: per.fergisIncome };
}

/**
 * Hechos del asesor (lógica pura).
 * @param {object} input
 * @param {Array} input.movements - ledger de Finanzas
 * @param {object} [input.plans] - state.financeMeta.quincenaPlans
 * @param {Array} [input.items] - obligaciones del mes actual (financeMissionControlModel(mk).items)
 * @param {string|null} [input.baselineAt] - desde cuándo valen los datos (reinicio de Finanzas)
 * @param {Date} [input.today]
 */
export function buildAdvisorFacts({ movements = [], plans = {}, items = [], baselineAt = null, today = new Date() } = {}) {
  const todayKey = localDateKey(today);
  const curMonth = monthKeyOfKey(todayKey);
  const valid = (movements || []).filter((m) => m && !m.archived && localDateKey(m.date) && localDateKey(m.date) <= todayKey);
  const baseKey = baselineAt ? localDateKey(baselineAt) : "";
  const inRange = valid.filter((m) => !baseKey || localDateKey(m.date) >= baseKey);
  const firstKey = inRange.map((m) => localDateKey(m.date)).sort()[0] || "";
  const startKey = [baseKey, firstKey].filter(Boolean).sort().reverse()[0] || "";

  // ── Quincenas desde que hay datos ──
  const quincenas = [];
  if (startKey) {
    for (let q = quincenaOf(startKey); q.from <= todayKey; q = nextQuincena(q)) {
      const from = q.from < startKey ? startKey : q.from;
      const to = q.to > todayKey ? todayKey : q.to;
      const days = daysBetweenKeys(from, to) + 1;
      const inQ = inRange.filter((m) => { const k = localDateKey(m.date); return k >= from && k <= to; });
      const spendDays = new Set(inQ.filter(isExpense).map((m) => localDateKey(m.date))).size;
      const variable = inQ.filter(isSpendingEntry);
      const ledgerIncome = round2(inQ.filter(isIncome).reduce((s, m) => s + amountOf(m), 0));
      const plan = planIncomeOf(plans, q.monthKey, q.period);
      const planIncome = round2(plan.me + plan.fergis);
      const done = q.to < todayKey;
      const ratio = days ? spendDays / days : 0;
      quincenas.push({
        key: q.key, monthKey: q.monthKey, period: q.period, from, to, days, done,
        partialStart: from !== q.from,
        spendDays, ratio: round2(ratio),
        variableTotal: round2(variable.reduce((s, m) => s + amountOf(m), 0)),
        variable,
        fixedPaid: round2(inQ.filter((m) => isExpense(m) && isCommitmentEntry(m)).reduce((s, m) => s + amountOf(m), 0)),
        ledgerIncome, planIncome,
        hasIncome: ledgerIncome > 0 || planIncome > 0,
        wellRecorded: ratio >= MIN_RECORDED_RATIO && days >= 7,
      });
    }
  }
  quincenas.forEach((q) => { q.complete = q.done && q.wellRecorded && q.hasIncome; });

  // ── Confianza ──
  const complete = quincenas.filter((q) => q.complete).length;
  const last14From = startKey ? [addDays(todayKey, -13), startKey].sort().reverse()[0] : todayKey;
  const window14 = startKey ? daysBetweenKeys(last14From, todayKey) + 1 : 0;
  const recent = new Set(inRange.filter((m) => isExpense(m) && localDateKey(m.date) >= last14From).map((m) => localDateKey(m.date))).size;
  const regularity = window14 ? recent / window14 : 0;
  const score = round0(100 * (0.7 * Math.min(1, complete / TARGET_QUINCENAS) + 0.3 * regularity));
  const remaining = Math.max(0, TARGET_QUINCENAS - complete);
  let etaKey = null;
  if (remaining > 0) {
    let q = quincenaOf(todayKey);
    for (let i = 1; i < remaining; i++) q = nextQuincena(q);
    etaKey = q.to;
  }
  const level = score >= 80 ? "firme" : score >= 40 ? "en_camino" : "provisional";
  const missing = [];
  if (regularity < 0.5) missing.push(`Anotaste gastos ${recent} de los últimos ${window14} días. Anota algo cada día, aunque sea chico.`);
  const doneNoIncome = quincenas.filter((q) => q.done && !q.hasIncome);
  if (doneNoIncome.length) missing.push(`${doneNoIncome.length === 1 ? "Una quincena no tiene" : `${doneNoIncome.length} quincenas no tienen`} el cobro anotado: escríbelo en Hoja de Ruta o como ingreso.`);
  const confidence = { score, level, complete, target: TARGET_QUINCENAS, remaining, etaKey, recentDays: recent, windowDays: window14, regularity: round2(regularity), startKey, missing };

  // ── Día a día (variable) ──
  const trusted = quincenas.filter((q) => q.wellRecorded);
  const basisQs = trusted.length ? trusted : quincenas;
  const basisDays = basisQs.reduce((s, q) => s + q.days, 0);
  const basisEntries = basisQs.flatMap((q) => q.variable);
  const basisTotal = basisEntries.reduce((s, m) => s + amountOf(m), 0);
  const variableMonthly = basisDays ? round2((basisTotal / basisDays) * DAYS_PER_MONTH) : 0;
  const byCat = new Map();
  for (const m of basisEntries) {
    const c = String(m.category || "Otros").trim() || "Otros";
    byCat.set(c, (byCat.get(c) || 0) + amountOf(m));
  }
  const categories = [...byCat.entries()]
    .map(([name, total]) => ({ name, monthly: basisDays ? round2((total / basisDays) * DAYS_PER_MONTH) : 0 }))
    .sort((a, b) => b.monthly - a.monthly);

  // ── Fijos (compromisos + cuotas) del mes ──
  const fixedItems = (items || []).filter((i) => i && (i.type === "commitment" || i.type === "debt"));
  const fixedList = fixedItems
    .map((i) => ({ name: i.name || "Pago", amount: round2(i.type === "debt" ? (i.quotaExpected || 0) : i.amount), type: i.type, dueDay: Number(i.dueDay) || null, pending: round2(i.pendingAmount || 0) }))
    .filter((i) => i.amount > 0)
    .sort((a, b) => b.amount - a.amount);
  const fixedMonthly = round2(fixedList.reduce((s, i) => s + i.amount, 0));
  const debtBalance = round2(fixedItems.filter((i) => i.type === "debt").reduce((s, i) => s + (Number(i.totalDebtBalance) || 0), 0));
  const debtQuota = round2(fixedList.filter((i) => i.type === "debt").reduce((s, i) => s + i.amount, 0));
  const unexpected = round2((items || []).filter((i) => i && i.type === "unexpected").reduce((s, i) => s + (Number(i.amount) || 0), 0));

  const cover = round2(fixedMonthly + variableMonthly);
  const cost = {
    fixed: fixedMonthly, variable: variableMonthly, total: cover, unexpected,
    basis: trusted.length ? "quincenas" : "pocos_dias", basisDays,
    categories: categories.slice(0, 6), fixedList: fixedList.slice(0, 8),
    debtBalance, debtQuota, debtMonths: debtQuota > 0 ? Math.ceil(debtBalance / debtQuota) : null,
  };

  // ── Lo que entra ──
  const monthsWithPlan = [...new Set(quincenas.map((q) => q.monthKey).concat(curMonth))].sort().reverse();
  let income = null;
  for (const mk of monthsWithPlan) {
    const a = planIncomeOf(plans, mk, "q15");
    const b = planIncomeOf(plans, mk, "q30");
    const me = round2(a.me + b.me);
    const fergis = round2(a.fergis + b.fergis);
    if (me + fergis > 0) { income = { me, fergis, total: round2(me + fergis), source: "plan", monthKey: mk }; break; }
  }
  if (!income) {
    const incQs = quincenas.filter((q) => q.done && q.ledgerIncome > 0);
    const days = incQs.reduce((s, q) => s + q.days, 0);
    const tot = incQs.reduce((s, q) => s + q.ledgerIncome, 0);
    const total = days ? round2((tot / days) * DAYS_PER_MONTH) : 0;
    income = { me: total, fergis: 0, total, source: total ? "ledger" : "none", monthKey: null };
  }

  // ── El sueldo que hace falta ──
  const breathe = round2(cover * (1 + BREATHE_MARGIN));
  const advance = round2(breathe / (1 - SAVE_SHARE));
  const gap = round2(income.total - cover);
  const status = !income.total ? "sin_ingreso" : income.total >= advance ? "avanza" : income.total >= breathe ? "respira" : income.total >= cover ? "justo" : "no_alcanza";
  const salary = { cover, breathe, advance, income: income.total, gap, status, shortToBreathe: round2(Math.max(0, breathe - income.total)) };

  // ── Por qué no fluye ──
  const flow = [];
  try {
    const [y, m] = curMonth.split("-").map(Number);
    const c = computeQuincenaPlan(plans?.[curMonth], items, { lastDay: new Date(y, m, 0).getDate() });
    for (const w of c.warnings || []) flow.push({ kind: "plan", level: w.level === "bad" ? "bad" : "warn", text: w.text });
  } catch (_e) { /* sin plan */ }
  const early = fixedList.filter((i) => i.dueDay && i.dueDay < 15);
  const earlyTotal = round2(early.reduce((s, i) => s + i.amount, 0));
  if (early.length && earlyTotal > 0) {
    flow.push({ kind: "timing", level: "warn", text: `S/ ${earlyTotal} en pagos vencen antes del 15 (${early.slice(0, 3).map((i) => i.name).join(", ")}): salen de lo que guardas del cobro del último.` });
  }
  const small = new Map();
  for (const m of basisEntries.filter((e) => amountOf(e) > 0 && amountOf(e) <= SMALL_EXPENSE)) {
    const k = norm((m.note || m.category || "").split(" · ")[0]).slice(0, 40) || "otros";
    const cur = small.get(k) || { name: (m.note || m.category || "Otros").split(" · ")[0].slice(0, 40), count: 0, total: 0 };
    cur.count++; cur.total += amountOf(m);
    small.set(k, cur);
  }
  const leaks = [...small.values()].filter((l) => l.count >= 4)
    .map((l) => ({ name: l.name, count: l.count, monthly: basisDays ? round2((l.total / basisDays) * DAYS_PER_MONTH) : 0 }))
    .sort((a, b) => b.monthly - a.monthly).slice(0, 3);
  for (const l of leaks) flow.push({ kind: "leak", level: "info", text: `${l.name}: ${l.count} veces, unos S/ ${l.monthly} al mes.` });
  // Subidas: última quincena bien anotada contra el promedio de las anteriores
  const doneTrusted = trusted.filter((q) => q.done);
  if (doneTrusted.length >= 3) {
    const last = doneTrusted[doneTrusted.length - 1];
    const prev = doneTrusted.slice(0, -1);
    const perDay = (qs, cat) => {
      const days = qs.reduce((s, q) => s + q.days, 0);
      const tot = qs.flatMap((q) => q.variable).filter((m) => (String(m.category || "Otros").trim() || "Otros") === cat).reduce((s, m) => s + amountOf(m), 0);
      return days ? tot / days : 0;
    };
    for (const c of categories.slice(0, 6)) {
      const a = perDay(prev, c.name);
      const b = perDay([last], c.name);
      if (a > 0 && b > a * 1.3 && (b - a) * 15 >= 30) {
        flow.push({ kind: "rise", level: "warn", text: `${c.name} subió: unos S/ ${round0(b * 15)} la última quincena contra S/ ${round0(a * 15)} de costumbre.` });
      }
    }
  }
  if (cost.debtMonths) flow.push({ kind: "debt", level: "info", text: `Deudas: S/ ${debtBalance} por pagar; con las cuotas de hoy (S/ ${debtQuota} al mes) terminas en unos ${cost.debtMonths} meses.` });

  return {
    todayKey,
    hasData: !!startKey,
    confidence,
    cost,
    income,
    salary,
    flow: flow.slice(0, 8),
    leaks,
    quincenas: quincenas.map(({ variable, ...q }) => q),
  };
}

/** Resumen corto (sin detalle crudo) para Claude. */
export function buildAdvisorDigest(facts) {
  if (!facts) return null;
  const { confidence: c, cost, income, salary } = facts;
  return {
    hoy: facts.todayKey,
    confianza: {
      puntaje: c.score, nivel: c.level, quincenas_completas: c.complete, meta: c.target,
      faltan: c.remaining, firme_hacia: c.etaKey, dias_anotados_ultimos: `${c.recentDays}/${c.windowDays}`, falta_anotar: c.missing,
    },
    costo_mensual: {
      fijos: cost.fixed, dia_a_dia: cost.variable, total: cost.total, base: cost.basis === "quincenas" ? "quincenas bien anotadas" : "pocos días (estimado)",
      categorias: cost.categories.map((x) => `${x.name}: ${x.monthly}`),
      fijos_detalle: cost.fixedList.map((x) => `${x.name}: ${x.amount}${x.dueDay ? ` (día ${x.dueDay})` : ""}`),
      deuda_total: cost.debtBalance, cuotas_deuda: cost.debtQuota, meses_para_salir: cost.debtMonths, imprevistos_mes: cost.unexpected,
    },
    ingreso_mensual: { jose: income.me, fergis: income.fergis, total: income.total, de_donde: income.source },
    sueldo: { cubrir: salary.cover, respirar: salary.breathe, avanzar: salary.advance, sobra_o_falta: salary.gap, estado: salary.status },
    no_fluye: facts.flow.map((f) => f.text),
    quincenas: facts.quincenas.slice(-6).map((q) => `${q.from}→${q.to}: ${q.spendDays}/${q.days} días anotados, día a día S/${q.variableTotal}, fijos pagados S/${q.fixedPaid}, ingreso S/${q.planIncome || q.ledgerIncome}${q.complete ? " ✓" : ""}`),
  };
}

const SYSTEM = `Eres el asesor financiero personal de José (Lima, Perú; soles S/). Vive con Fergis; los dos cobran el 15 y el último día del mes.
Recibes SOLO números ya calculados por la app (no inventes otros). Si la confianza es baja, dilo y da lo que sí se puede afirmar.
Habla como un asesor cercano y directo, en español de Perú, frases cortas, sin tecnicismos ni sermones.
Responde SOLO un JSON:
{"diagnostico":"2-3 frases: cómo está de verdad","prioridades":["3 acciones concretas para esta quincena, con montos"],"sueldo":"1-2 frases: cuánto debería entrar y qué hacer si no llega","consistencia":"1 frase: qué hacer para que los números sean firmes y cuándo"}`;

const ASK_SYSTEM = `Eres el asesor financiero personal de José (Lima, Perú; soles S/). Vive con Fergis; los dos cobran el 15 y el último.
Te llega un resumen de sus números (ya calculados, no inventes otros) y una pregunta. Responde como un asesor cercano y directo, en español de Perú, máximo 6 frases, con montos concretos cuando se pueda. Si los datos no alcanzan para responder bien, dilo y di qué anotar.`;

/** Lee la respuesta JSON del diagnóstico. null si no se puede leer. */
export function parseAdvice(text = "") {
  const m = String(text).match(/\{[\s\S]*\}/);
  if (!m) return null;
  let obj;
  try { obj = JSON.parse(m[0]); } catch { return null; }
  const s = (v, n) => (typeof v === "string" ? v.trim().slice(0, n) : "");
  const out = {
    diagnosis: s(obj.diagnostico, 500),
    priorities: (Array.isArray(obj.prioridades) ? obj.prioridades : []).filter((p) => typeof p === "string" && p.trim()).map((p) => p.trim().slice(0, 220)).slice(0, 4),
    salary: s(obj.sueldo, 300),
    consistency: s(obj.consistencia, 250),
  };
  return out.diagnosis || out.priorities.length ? out : null;
}

async function callClaude({ apiKey, system, user, maxTokens, fetchImpl, onUsage }) {
  if (!apiKey) throw new Error("Falta la clave de Claude (Ajustes)");
  const { body, timeoutMs } = claudeCallParams(ADVISOR_MODEL, { maxTokens, effort: "low" });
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
      body: JSON.stringify({ model: ADVISOR_MODEL, ...body, system, messages: [{ role: "user", content: user }] }),
    });
  } finally {
    clearTimeout(timer);
  }
  if (!resp.ok) throw new Error(`Claude respondió ${resp.status}`);
  const data = await resp.json();
  if (onUsage && data?.usage) { try { onUsage(data.usage); } catch {} }
  return claudeReplyText(data);
}

/** Diagnóstico del asesor con Claude Haiku. */
export async function adviseWithAI({ digest, apiKey, fetchImpl = fetch, onUsage = null }) {
  const text = await callClaude({ apiKey, system: SYSTEM, user: JSON.stringify(digest), maxTokens: 1500, fetchImpl, onUsage });
  const parsed = parseAdvice(text);
  if (!parsed) throw new Error("La respuesta de Claude no se pudo leer");
  return { at: Date.now(), model: ADVISOR_MODEL, ...parsed };
}

/** Pregunta libre al asesor, con los números de fondo y las últimas preguntas. */
export async function askAdvisor({ digest, question, history = [], apiKey, fetchImpl = fetch, onUsage = null }) {
  const q = String(question || "").trim().slice(0, 500);
  if (!q) throw new Error("Escribe tu pregunta");
  const prev = (history || []).slice(-3).map((h) => `P: ${h.q}\nR: ${h.a}`).join("\n\n");
  const user = `Mis números:\n${JSON.stringify(digest)}\n\n${prev ? `Antes te pregunté:\n${prev}\n\n` : ""}Pregunta: ${q}`;
  const answer = (await callClaude({ apiKey, system: ASK_SYSTEM, user, maxTokens: 900, fetchImpl, onUsage })).trim();
  if (!answer) throw new Error("Claude no respondió");
  return { at: Date.now(), q, a: answer.slice(0, 1500) };
}

/** ¿Toca pedir un diagnóstico nuevo? Cada 3 días o si cambió mucho la confianza. */
export function shouldRefreshAdvice(saved, facts, now = Date.now()) {
  if (!saved || !saved.at) return true;
  if (now - saved.at > 3 * 86400000) return true;
  return Math.abs((saved.score ?? -100) - (facts?.confidence?.score ?? 0)) >= 15;
}
