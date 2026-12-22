/**
 * coach.js — 🧭 Carl, tu coach de dinero
 * MemoryCarl · Finanzas
 *
 * Lo que Carl sabe y dice (lógica pura, sin IA):
 * - Hoy: cuánta plata hay de verdad, qué vence antes del próximo cobro y cuánto puedes usar al día.
 * - Lo que viene: pagos (con los que moviste de fecha) y cobros (con el extra de Fergis o tuyo).
 * - De dónde sale y a dónde va: lo que entró de cada uno y en qué se fue, marcando quién pagó.
 * - Cuadrar: cuando vuelves y pones el saldo real, la diferencia no se borra: queda como
 *   «No anotado» (kind: "unrecorded") y Carl propone en qué se fue según tus semanas normales.
 * - Preguntas: un gasto que se sale de lo normal, para que le digas si fue puntual o de Fergis.
 *
 * Claude Haiku escribe el saludo del día y entiende lo que le cuentas en el chat
 * («no pagué el internet, lo pago el 2», «Fergis hizo 300 extra») y lo convierte en acciones.
 *
 * Lo que guarda Carl va en state.financeMeta.coach = { postponed, extras, answers, cuadres }.
 */

import { localDateKey, parseLocalDate } from "./weeklyHouseEngine.js?v=2128";
import { normalizePlan } from "./finance_quincena_plan.js";
import { claudeCallParams, claudeReplyText } from "../services/claudeModels.js";

export const COACH_MODEL = "claude-haiku-5-5";
const ANTHROPIC_API_URL = "https://api.anthropic.com/v1/messages";
export const UNRECORDED_KIND = "unrecorded";
export const UNRECORDED_CATEGORY = "No anotado";

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const amountOf = (m) => Math.max(0, Number(m?.amount) || 0);
const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const DAYS = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];

export function norm(s) {
  return String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim();
}
const keyOf = (v) => localDateKey(v);
function addDays(k, n) {
  const d = parseLocalDate(k);
  d.setDate(d.getDate() + n);
  return localDateKey(d);
}
export function daysBetween(a, b) {
  return Math.round((parseLocalDate(b) - parseLocalDate(a)) / 86400000);
}
function lastDayOf(y, m0) {
  return new Date(y, m0 + 1, 0).getDate();
}
const mkOf = (k) => String(k).slice(0, 7);
export function niceDay(k) {
  const d = parseLocalDate(k);
  return `${DAYS[d.getDay()]} ${d.getDate()}`;
}
export function niceDate(k) {
  const d = parseLocalDate(k);
  return `${d.getDate()} de ${MONTHS[d.getMonth()]}`;
}

/** Normaliza lo que guarda Carl. */
export function normalizeCoachMeta(raw) {
  const c = raw && typeof raw === "object" ? raw : {};
  return {
    postponed: c.postponed && typeof c.postponed === "object" ? c.postponed : {},
    extras: Array.isArray(c.extras) ? c.extras.filter((x) => x && x.id && Number(x.amount) > 0) : [],
    answers: c.answers && typeof c.answers === "object" ? c.answers : {},
    facts: Array.isArray(c.facts) ? c.facts.filter((f) => f && f.id && String(f.text || "").trim()).slice(-40) : [],
    cuadres: Array.isArray(c.cuadres) ? c.cuadres.slice(-30) : [],
    saveAccountId: typeof c.saveAccountId === "string" ? c.saveAccountId : null,
    closed: c.closed && typeof c.closed === "object" ? c.closed : {},
    day: c.day && typeof c.day === "object" && c.day.date && Array.isArray(c.day.items)
      ? { date: String(c.day.date), items: c.day.items.filter((i) => i && i.id && String(i.label || "").trim()).slice(0, 20) }
      : null,
  };
}

// ─── Cobros ──────────────────────────────────────────────────────────────────

/**
 * La ventana de plata en la que estamos: del último cobro al día antes del siguiente.
 * Se cobra el 15 y el último día del mes.
 */
export function payWindow(todayKey) {
  const d = parseLocalDate(todayKey);
  const y = d.getFullYear();
  const m = d.getMonth();
  const day = d.getDate();
  const last = lastDayOf(y, m);
  const k = (yy, mm, dd) => localDateKey(new Date(yy, mm, dd));
  if (day >= 15 && day < last) {
    return { from: k(y, m, 15), nextPay: k(y, m, last), monthKey: mkOf(todayKey), period: "q15", nextPeriod: { monthKey: mkOf(todayKey), period: "q30" } };
  }
  // Del último día del mes al 14: se vive del cobro del último
  const startMonth = day === last ? new Date(y, m, 1) : new Date(y, m - 1, 1);
  const sy = startMonth.getFullYear();
  const sm = startMonth.getMonth();
  const from = k(sy, sm, lastDayOf(sy, sm));
  const payMonth = day === last ? new Date(y, m + 1, 1) : new Date(y, m, 1);
  const nextPay = k(payMonth.getFullYear(), payMonth.getMonth(), 15);
  return { from, nextPay, monthKey: mkOf(from), period: "q30", nextPeriod: { monthKey: mkOf(nextPay), period: "q15" } };
}

function planIncome(plans, monthKey, period) {
  const p = plans?.[monthKey];
  if (!p) return { me: 0, fergis: 0 };
  const per = normalizePlan(p).periods[period];
  return { me: per.income, fergis: per.fergisIncome };
}

// ─── Quién y en qué ──────────────────────────────────────────────────────────

export function isFergis(m) {
  const p = String(m?.paidBy || "").toLowerCase();
  if (p === "fergis" || p === "wife" || m?.accountId === "ext_fergis") return true;
  // Un ingreso anotado «a nombre de Fergis» (nota, pozo, origen) es de Fergis
  if (String(m?.type || "").toLowerCase() === "income") {
    return /fergis/.test(norm(`${m.note || ""} ${m.category || ""} ${m.sourcePoolName || ""} ${m.sourceLabel || ""} ${m.counterparty || ""}`));
  }
  return false;
}

export function isUnrecorded(m) {
  return String(m?.kind || "") === UNRECORDED_KIND;
}

const GROUPS = [
  { id: "casa", label: "Casa y alquiler", re: /alquiler|renta|luz|agua|internet|cable|gas\b|casa|hogar|compromiso|servicio|telefono|celular|plan movil/ },
  { id: "deudas", label: "Deudas y tarjeta", re: /deuda|tarjeta|cuota|prestamo|credito|banco/ },
  { id: "comida", label: "Comida y mercado", re: /comida|mercado|super|almuerzo|desayuno|cena|menu|restaurant|delivery|pollo|pan|bodega|canasta|fruta|verdura|carne|calle/ },
  { id: "transporte", label: "Transporte y trabajo", re: /taxi|uber|bus|transporte|pasaje|combi|gasolina|combustible|trabajo|movilidad|cabify|indriver|metro/ },
  { id: "gustos", label: "Gustos", re: /gusto|antojo|salida|cine|ropa|juego|regalo|streaming|netflix|spotify|helado|cerveza|trago|suscripcion/ },
];

/** Grupo de un gasto para «a dónde va». */
export function groupOf(m) {
  // Lo no anotado sigue en su bolsa hasta que se reparte (después cuenta en su grupo)
  if (isUnrecorded(m) && /^(no anotado|no se)\b/.test(norm(m.category))) return "no_anotado";
  if (m?.debtId || String(m?.kind || "") === "debt_payment") return "deudas";
  if (m?.commitmentId || String(m?.kind || "") === "commitment_payment") return "casa";
  const text = norm(`${m?.category || ""} ${m?.note || ""}`);
  for (const g of GROUPS) if (g.re.test(text)) return g.id;
  return "otros";
}
export const GROUP_LABELS = Object.fromEntries([...GROUPS.map((g) => [g.id, g.label]), ["otros", "Otros"], ["no_anotado", "No anotado (salió al cuadrar)"]]);

function isExpense(m) {
  return m && !m.archived && String(m.type || "").toLowerCase() === "expense" && !(m.isFiado && m.fiadoStatus !== "paid");
}
function isIncome(m) {
  return m && !m.archived && String(m.type || "").toLowerCase() === "income";
}
/** Gasto del día a día (no pagos fijos ni deudas). */
export function isDailySpend(m) {
  if (!isExpense(m) || isUnrecorded(m)) return false;
  if (m.commitmentId || m.commitmentInstanceId || m.debtId) return false;
  const kind = String(m.kind || "");
  if (kind === "commitment_payment" || kind === "debt_payment") return false;
  const cat = norm(m.category);
  return !/^(deudas?|compromisos?|ahorros?|prestamos?|traspaso)/.test(cat);
}

// ─── Pagos que vienen ────────────────────────────────────────────────────────

/** Fecha en que se piensa pagar una obligación del mes (la movida manda). */
export function effectiveDue(item, postponed = {}) {
  const moved = postponed?.[item.id];
  if (moved) return moved;
  const [y, m] = String(item.monthKey || "").split("-").map(Number);
  if (!y || !m) return null;
  const day = Math.min(Number(item.dueDay) || 1, lastDayOf(y, m - 1));
  return localDateKey(new Date(y, m - 1, day));
}

/** Quién paga cada obligación según la Hoja de Ruta. */
function payerMap(plans, monthKey) {
  const map = {};
  const p = plans?.[monthKey];
  if (!p) return map;
  const plan = normalizePlan(p);
  for (const per of Object.values(plan.periods)) for (const r of per.rows) if (r.itemId) map[r.itemId] = r.payer;
  return map;
}

// ─── El día: lo que tienes pendiente hoy ────────────────────────────────────

const WORD_SYNS = [
  ["pasaje", "pasajes", "transporte", "movilidad", "taxi", "bus", "combi", "metro", "uber", "indriver", "cabify", "colectivo"],
  ["almuerzo", "menu", "almorzar"],
  ["cena", "cenar"],
  ["desayuno", "desayunar"],
  ["compra", "compras", "mercado", "bodega", "super", "supermercado", "canasta", "tienda"],
];
const STOP = new Set(["para", "por", "con", "regreso", "vuelta", "casa", "calle", "manana", "tarde", "noche", "llegar", "comprar", "pagar", "algo", "cosas", "esas", "este", "esta"]);
/** Las palabras de un pendiente, cada una con sus parecidas («pasaje» → taxi, movilidad…). */
function termsOf(label) {
  const words = norm(label).split(/[^a-z0-9ñ]+/).filter((w) => w.length >= 4 && !STOP.has(w));
  return words.map((w) => WORD_SYNS.find((g) => g.includes(w)) || [w]);
}
function mentions(m, terms) {
  const items = Array.isArray(m.items) ? m.items.map((i) => (typeof i === "string" ? i : i?.name || "")).join(" ") : "";
  const t = norm(`${m.note || ""} ${m.category || ""} ${items}`);
  return terms.some((w) => new RegExp(`(^|[^a-z0-9ñ])${w}`).test(t));
}

function moveTime(m) {
  const t = new Date(String(m?.date || "")).getTime();
  return Number.isFinite(t) ? t : 0;
}

/** Lo que suele costar algo («almuerzo», «pasaje»): la mediana de tus últimos 60 días. */
export function typicalCost(movements, label, todayKey) {
  const from = addDays(todayKey, -60);
  const pool = (movements || []).filter((m) => isDailySpend(m) && keyOf(m.date) >= from && keyOf(m.date) < todayKey);
  for (const terms of termsOf(label)) {
    const amts = pool.filter((m) => mentions(m, terms)).map(amountOf).filter((a) => a > 0).sort((a, b) => a - b);
    if (amts.length) return { amount: round2(amts[Math.floor(amts.length / 2)]), count: amts.length };
  }
  return null;
}

const DAILY_NEEDS = ["Almuerzo", "Pasaje", "Desayuno", "Cena", "Compra"];

const WEEKDAYS = ["domingos", "lunes", "martes", "miércoles", "jueves", "viernes", "sábados"];

/**
 * Lo que sueles tener ese día de la semana: de las últimas 8 semanas, lo que apareció
 * en la mitad o más de esos días (y al menos 2 veces), con quién lo suele poner.
 */
export function weekPattern(movements, todayKey) {
  const dow = parseLocalDate(todayKey).getDay();
  const from = addDays(todayKey, -56);
  const pool = (movements || []).filter((m) => isDailySpend(m) && keyOf(m.date) >= from && keyOf(m.date) < todayKey);
  if (!pool.length) return [];
  const firstKey = pool.map((m) => keyOf(m.date)).sort()[0];
  let sameDays = 0;
  for (let k = addDays(todayKey, -7); k >= firstKey && k >= from; k = addDays(k, -7)) sameDays++;
  if (sameDays < 2) return [];
  const out = [];
  for (const label of DAILY_NEEDS) {
    const terms = termsOf(label)[0];
    const hits = pool.filter((m) => parseLocalDate(keyOf(m.date)).getDay() === dow && mentions(m, terms));
    const days = new Set(hits.map((m) => keyOf(m.date)));
    if (days.size < 2 || days.size / sameDays < 0.5) continue;
    const byFergis = hits.filter(isFergis).length;
    const amts = hits.map(amountOf).sort((a, b) => a - b);
    out.push({ label, days: days.size, of: sameDays, payer: byFergis > hits.length / 2 ? "fergis" : "me", amount: round2(amts[Math.floor(amts.length / 2)]) });
  }
  return out.sort((a, b) => b.days - a.days);
}

/**
 * El plan de hoy: lo que Carlos dijo que tiene pendiente, cuánto suele costar y quién lo pone.
 * Un pendiente se da por hecho cuando aparece un gasto de hoy que lo nombra.
 */
export function buildDayPlan(movements, meta, todayKey, pocket) {
  const live = movements || [];
  // Si Carlos no armó el día, Carl lo arma con lo que suele pasar ese día de la semana
  const own = meta?.day && meta.day.date === todayKey;
  const pattern = own ? [] : weekPattern(live, todayKey);
  const day = own ? meta.day : { date: todayKey, items: pattern.map((p) => ({ id: `auto_${norm(p.label)}`, label: p.label, payer: p.payer, auto: true })) };
  const todayMoves = live.filter((m) => keyOf(m.date) === todayKey && isExpense(m));
  const used = new Set();
  const items = day.items.map((it) => {
    const est = Number(it.amount) > 0 ? { amount: round2(it.amount), count: 0, given: true } : typicalCost(live, it.label, todayKey);
    let done = !!it.done;
    let spent = Number(it.spent) > 0 ? round2(it.spent) : null;
    if (!done) {
      const terms = termsOf(it.label);
      // Solo cuenta un gasto anotado después de añadir el pendiente (el pasaje de la mañana no tacha el de regreso)
      const since = Number(it.addedAt) > 0 ? Number(it.addedAt) - 5 * 60000 : 0;
      const hit = todayMoves.find((m) => !used.has(m.id) && moveTime(m) >= since && terms.some((t) => mentions(m, t)));
      if (hit) { used.add(hit.id); done = true; spent = amountOf(hit); }
    }
    return { id: it.id, label: String(it.label), payer: it.payer === "fergis" ? "fergis" : "me", amount: est ? est.amount : null, learned: !!(est && !est.given), done, spent, auto: !!it.auto };
  });
  const open = items.filter((i) => !i.done);
  const sum = (list) => round2(list.reduce((s, i) => s + (i.amount || 0), 0));
  const mine = sum(open.filter((i) => i.payer === "me"));
  const fergis = sum(open.filter((i) => i.payer === "fergis"));
  const have = round2(Math.max(0, Number(pocket) || 0));
  const taken = new Set(items.map((i) => norm(i.label)));
  const suggestions = DAILY_NEEDS
    .filter((n) => ![...taken].some((t) => termsOf(t).some((g) => g.includes(norm(n)))))
    .map((n) => ({ label: n, ...(typicalCost(live, n, todayKey) || { amount: null, count: 0 }) }))
    .filter((x) => x.count >= 2)
    .sort((a, b) => b.count - a.count)
    .slice(0, 4);
  return {
    items, mine, fergis, have,
    auto: !own && items.length > 0,
    weekday: WEEKDAYS[parseLocalDate(todayKey).getDay()],
    unknown: open.filter((i) => i.amount === null).length,
    short: round2(Math.max(0, mine - have)),
    spare: round2(Math.max(0, have - mine)),
    suggestions,
  };
}

// ─── Lo que guardas ─────────────────────────────────────────────────────────

const isTransfer = (m) => m && !m.archived && String(m.type || "").toLowerCase() === "transfer";

/**
 * Dónde guarda Carlos: la cuenta que eligió (o "none"), las de tipo ahorro, o la que aprende Carl:
 * una cuenta que recibió 2 o más transferencias chicas (≤ S/ 20) en los últimos 30 días.
 */
export function savingsIds(movements, accounts, todayKey, chosen = null) {
  const active = (accounts || []).filter((a) => a && !a.archived && a.status !== "archived");
  if (chosen === "none") return { ids: new Set(), learned: false };
  if (chosen && active.some((a) => a.id === chosen)) return { ids: new Set([chosen]), learned: false };
  const ids = new Set(active.filter(isSavingsAccount).map((a) => a.id));
  if (ids.size) return { ids, learned: false };
  const from = addDays(todayKey, -30);
  const count = new Map();
  for (const m of movements || []) {
    if (!isTransfer(m) || !m.toAccountId || m.toAccountId === m.accountId) continue;
    const k = keyOf(m.date);
    if (k < from || k > todayKey || amountOf(m) > 20 || amountOf(m) <= 0) continue;
    count.set(m.toAccountId, (count.get(m.toAccountId) || 0) + 1);
  }
  const best = [...count.entries()].filter(([id, n]) => n >= 2 && active.some((a) => a.id === id && a.type !== "crypto")).sort((a, b) => b[1] - a[1])[0];
  return best ? { ids: new Set([best[0]]), learned: true } : { ids, learned: false };
}

/**
 * Lo que Carlos mueve a su cuenta de guardar: hoy, desde el cobro y en el mes (lo que saca se resta),
 * y cuánto suele guardar cada vez (mediana de 60 días).
 */
export function buildSavings(movements, accounts, todayKey, fromKey, pick = { ids: new Set(), learned: false }) {
  const savIds = pick.ids;
  const acc = (accounts || []).find((a) => savIds.has(a.id));
  const out = { has: savIds.size > 0, id: acc?.id || null, name: savIds.size > 1 ? "tus ahorros" : acc?.name || "", learned: !!pick.learned, today: 0, window: 0, month: 0, times: 0, balance: 0, typical: 0, last: null };
  if (!savIds.size) return out;
  out.balance = round2((accounts || []).filter((a) => savIds.has(a.id)).reduce((s, a) => s + (Number(a.balance) || 0), 0));
  const mk = mkOf(todayKey);
  const from60 = addDays(todayKey, -60);
  const days = new Set();
  const amounts = [];
  for (const m of movements || []) {
    if (!isTransfer(m)) continue;
    const into = savIds.has(m.toAccountId) && !savIds.has(m.accountId);
    const outOf = savIds.has(m.accountId) && !savIds.has(m.toAccountId);
    if (!into && !outOf) continue;
    const k = keyOf(m.date);
    const v = into ? amountOf(m) : -amountOf(m);
    if (k === todayKey) out.today += v;
    if (k >= fromKey && k <= todayKey) { out.window += v; if (into) days.add(k); }
    if (mkOf(k) === mk && k <= todayKey) out.month += v;
    if (into && k >= from60 && k < todayKey) amounts.push(amountOf(m));
    if (into && (!out.last || k > out.last.date)) out.last = { date: k, amount: amountOf(m) };
  }
  out.today = round2(out.today); out.window = round2(out.window); out.month = round2(out.month);
  out.times = days.size;
  amounts.sort((a, b) => a - b);
  out.typical = amounts.length ? round2(amounts[Math.floor(amounts.length / 2)]) : 0;
  return out;
}

/** Cuánto le sugiere guardar hoy: lo que suele guardar (o S/ 1), sin pasarse de lo que de verdad le sobra. */
export function suggestSave(savings, spare) {
  if (!savings || !savings.has || savings.today > 0) return 0;
  const room = Math.floor(Math.max(0, Number(spare) || 0));
  if (room < 2) return 0;
  return Math.max(1, Math.min(room - 1, Math.round(savings.typical || 1)));
}

// ─── Cerrar el día ──────────────────────────────────────────────────────────

/**
 * El cierre del día: lo anotado ese día, lo que quedó del plan sin anotar y si ya se cerró.
 * Se ofrece desde las 6 pm para hoy, y para ayer si quedó abierto.
 */
export function dayClose(movements, meta, key, plan = null) {
  const lines = (movements || []).filter((m) => keyOf(m.date) === key && isExpense(m) && !isUnrecorded(m));
  const pending = plan ? plan.items.filter((i) => !i.done) : [];
  return {
    date: key,
    closed: !!meta?.closed?.[key],
    lines: lines.map((m) => ({ id: m.id, label: (m.note || m.category || "Gasto").split(" · ")[0].slice(0, 40), amount: amountOf(m), fergis: isFergis(m) })),
    total: round2(lines.filter((m) => !isFergis(m)).reduce((s, m) => s + amountOf(m), 0)),
    fergisTotal: round2(lines.filter(isFergis).reduce((s, m) => s + amountOf(m), 0)),
    pending: pending.map((i) => ({ id: i.id, label: i.label, amount: i.amount, payer: i.payer })),
  };
}

/** Días seguidos cerrados hasta ayer (u hoy si ya se cerró). */
export function closedStreak(meta, todayKey) {
  const closed = meta?.closed || {};
  let n = 0;
  for (let k = closed[todayKey] ? todayKey : addDays(todayKey, -1); closed[k]; k = addDays(k, -1)) n++;
  return n;
}

/**
 * «gaseosa 3, pan 2.50 y taxi 8 (Fergis)» → [{label, amount, payer}]. Lo que no trae monto se ignora.
 */
export function parseQuickSpends(text = "") {
  const out = [];
  for (const raw of String(text).split(/,|;|\n|\s+y\s+|\s+\+\s+/i)) {
    const seg = raw.trim();
    if (!seg) continue;
    const num = seg.match(/(?:s\/\.?\s*)?(\d+(?:[.,]\d{1,2})?)/i);
    if (!num) continue;
    const amount = round2(Number(num[1].replace(",", ".")));
    if (!(amount > 0)) continue;
    const payer = /fergis/i.test(seg) ? "fergis" : "me";
    const label = seg.replace(num[0], "").replace(/\(?\s*(lo puso|pag[oó]|puso)?\s*fergis\s*\)?/i, "").replace(/\b(soles?|s\/)\b/gi, "").replace(/\s+/g, " ").replace(/^[\s:·-]+|[\s:·-]+$/g, "").trim();
    out.push({ label: label ? label[0].toUpperCase() + label.slice(1, 50) : "Gasto", amount, payer });
  }
  return out;
}

/** Categoría de Finanzas para algo anotado rápido. */
export function quickCategory(label) {
  const g = groupOf({ category: "", note: label });
  return g === "comida" ? "Comida" : g === "transporte" ? "Transporte" : g === "gustos" ? "Gustos" : "Otros";
}

// ─── Modelo de Carl ─────────────────────────────────────────────────────────

/**
 * Cuentas con plata que Carlos puede gastar: las mismas que suma el total de Finanzas
 * (activas, sin las excluidas del total ni la de Fergis), y sin cripto/Binance.
 */
/** Cuenta marcada como de ahorro por su tipo. La de guardar también se elige o se aprende (savingsIds). */
export function isSavingsAccount(a) {
  if (!a || a.archived || a.status === "archived") return false;
  return a.type === "savings";
}

export function isSpendableAccount(a) {
  if (!a || a.archived || a.status === "archived") return false;
  if (isSavingsAccount(a)) return false;
  if (a.excludeFromTotal) return false;
  if (a.type && a.type !== "bank" && a.type !== "cash") return false;
  const name = norm(a.name || "");
  if (a.id === "ext_fergis" || name.includes("fergis")) return false;
  if (/binance|usdt|btc|bitcoin|crypto|cripto/.test(name)) return false;
  return true;
}

/**
 * @param {object} input
 * @param {Array} input.movements - ledger
 * @param {Array} [input.accounts] - cuentas (balance ya recalculado)
 * @param {object} [input.plans] - quincenaPlans
 * @param {Array} [input.items] - obligaciones de este mes y el siguiente (financeMissionControlModel)
 * @param {object} [input.coach] - state.financeMeta.coach
 * @param {Date} [input.today]
 */
export function buildCoachModel({ movements = [], accounts = [], plans = {}, items = [], coach = {}, today = new Date() } = {}) {
  const meta = normalizeCoachMeta(coach);
  const todayKey = keyOf(today);
  const live = (movements || []).filter((m) => m && !m.archived && keyOf(m.date));
  const win = payWindow(todayKey);
  const daysLeft = Math.max(1, daysBetween(todayKey, win.nextPay));
  const dayOfWindow = daysBetween(win.from, todayKey) + 1;

  // Plata de verdad en cuentas (bancos y efectivo)
  const savePick = savingsIds(live, accounts, todayKey, meta.saveAccountId);
  const cashAccounts = (accounts || []).filter((a) => isSpendableAccount(a) && !savePick.ids.has(a.id));
  const cashNow = round2(cashAccounts.reduce((s, a) => s + (Number(a.balance) || 0), 0));

  // Obligaciones pendientes, con la fecha en que se piensan pagar
  const payers = { ...payerMap(plans, mkOf(todayKey)), ...payerMap(plans, mkOf(win.nextPay)) };
  const seen = new Set();
  const pending = (items || [])
    .filter((i) => i && i.id && !seen.has(i.id) && seen.add(i.id) && (i.type === "commitment" || i.type === "debt") && i.status !== "paid")
    .map((i) => {
      const owed = Math.max(0, Number(i.pendingAmount ?? i.amount) || 0);
      return { id: i.id, name: i.name || "Pago", amount: round2(owed), due: effectiveDue(i, meta.postponed), moved: !!meta.postponed[i.id], type: i.type, payer: payers[i.id] || "me" };
    })
    .filter((i) => i.amount > 0 && i.due);
  const beforePay = pending.filter((i) => i.due < win.nextPay);
  const myBeforePay = beforePay.filter((i) => i.payer !== "fergis");
  const reserved = round2(myBeforePay.reduce((s, i) => s + i.amount, 0));
  const overdue = beforePay.filter((i) => i.due < todayKey);

  // Gastado en el día a día desde el cobro, y hoy
  const inWindow = live.filter((m) => { const k = keyOf(m.date); return k >= win.from && k <= todayKey; });
  const spentWindow = round2(inWindow.filter(isDailySpend).filter((m) => !isFergis(m)).reduce((s, m) => s + amountOf(m), 0));
  const todayLines = live.filter((m) => keyOf(m.date) === todayKey && isDailySpend(m) && !isFergis(m));
  const spentToday = round2(todayLines.reduce((s, m) => s + amountOf(m), 0));
  const yesterdayKey = addDays(todayKey, -1);
  const spentYesterday = round2(live.filter((m) => keyOf(m.date) === yesterdayKey && isDailySpend(m) && !isFergis(m)).reduce((s, m) => s + amountOf(m), 0));

  // Lo libre: lo que hay menos lo que vence (tuyo) antes del cobro. Lo de hoy ya salió de la cuenta.
  const free = round2(cashNow - reserved);
  const dailyRaw = (free + spentToday) / daysLeft;
  const daily = round2(Math.max(0, dailyRaw));

  // Cobros
  const curPlan = planIncome(plans, win.monthKey, win.period);
  const nextPlanRaw = planIncome(plans, win.nextPeriod.monthKey, win.nextPeriod.period);
  const learnedNext = learnIncome(live, todayKey, win.nextPeriod.period);
  const nextPlan = {
    me: nextPlanRaw.me || learnedNext.me,
    fergis: nextPlanRaw.fergis || learnedNext.fergis,
    learnedMe: !nextPlanRaw.me && learnedNext.me > 0,
    learnedFergis: !nextPlanRaw.fergis && learnedNext.fergis > 0,
  };
  const extrasIn = (from, to) => meta.extras.filter((x) => x.date >= from && x.date <= to);
  const ledgerIncWindow = inWindow.filter((m) => isIncome(m) && !isUnrecorded(m));
  // Lo anotado como ingreso y lo escrito en la Hoja de Ruta no se suman: vale el mayor
  const incomeWindow = {
    me: round2(Math.max(curPlan.me, ledgerIncWindow.filter((m) => !isFergis(m)).reduce((s, m) => s + amountOf(m), 0))),
    fergis: round2(Math.max(curPlan.fergis, ledgerIncWindow.filter(isFergis).reduce((s, m) => s + amountOf(m), 0))),
    extras: round2(extrasIn(win.from, todayKey).reduce((s, x) => s + Number(x.amount), 0)),
  };
  incomeWindow.total = round2(incomeWindow.me + incomeWindow.fergis + incomeWindow.extras);

  // Lo que viene (14 días): pagos y cobros
  const horizon = addDays(todayKey, 14);
  const upcoming = [
    ...pending.filter((i) => i.due >= todayKey && i.due <= horizon).map((i) => ({ kind: "pay", date: i.due, label: i.name, amount: i.amount, payer: i.payer, moved: i.moved, id: i.id })),
    ...overdue.map((i) => ({ kind: "late", date: i.due, label: i.name, amount: i.amount, payer: i.payer, moved: i.moved, id: i.id })),
    { kind: "payday", date: win.nextPay, label: "Cobran", amount: round2(nextPlan.me + nextPlan.fergis), me: nextPlan.me, fergis: nextPlan.fergis },
    ...meta.extras.filter((x) => x.date > todayKey && x.date <= horizon).map((x) => ({ kind: "extra", date: x.date, label: `Extra de ${x.person === "fergis" ? "Fergis" : "ti"}${x.note ? ` · ${x.note}` : ""}`, amount: Number(x.amount), id: x.id })),
  ].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  // Si el cobro que viene no alcanza para lo que vence justo después
  const nextWin = payWindow(win.nextPay);
  const afterPay = pending.filter((i) => i.due >= win.nextPay && i.due < nextWin.nextPay && i.payer !== "fergis");
  const afterPayTotal = round2(afterPay.reduce((s, i) => s + i.amount, 0));

  // Cómo llegar al cobro: lo que sueles gastar al día en vivir (comer, moverte…)
  const normFrom = addDays(todayKey, -30);
  const firstKey = live.map((m) => keyOf(m.date)).sort()[0] || todayKey;
  const normDays = Math.max(1, Math.min(30, daysBetween(firstKey > normFrom ? firstKey : normFrom, todayKey)));
  const normSpend = live.filter((m) => isDailySpend(m) && !isFergis(m) && keyOf(m.date) >= normFrom && keyOf(m.date) < todayKey).reduce((s, m) => s + amountOf(m), 0);
  const dailyNorm = round2(normSpend / normDays);
  const survivalNeed = round2(dailyNorm * daysLeft);
  const survivalGap = round2(Math.max(0, survivalNeed - free));

  // El cobro que viene: cuánto entra y qué compromisos salen de ahí
  const nextDays = Math.max(1, daysBetween(win.nextPay, nextWin.nextPay));
  // Lo que vence antes del cobro y no se pagó también sale del cobro (Carlos paga el último o antes)
  const myBills = [...myBeforePay, ...afterPay];
  const myBillsTotal = round2(myBills.reduce((s, i) => s + i.amount, 0));
  const fergisBills = pending.filter((i) => i.due < nextWin.nextPay && i.payer === "fergis");
  const carry = 0;
  // Sin saber cuánto entra no se puede decir cuánto queda
  const payLeft = nextPlan.me > 0 ? round2(nextPlan.me - myBillsTotal) : null;
  const payday = {
    date: win.nextPay, until: nextWin.nextPay, days: nextDays,
    me: round2(nextPlan.me), fergis: round2(nextPlan.fergis), learnedMe: nextPlan.learnedMe, learnedFergis: nextPlan.learnedFergis,
    bills: myBills.map((i) => ({ name: i.name, amount: i.amount, due: i.due, moved: i.moved })).sort((a, b) => (a.due < b.due ? -1 : 1)),
    billsTotal: myBillsTotal,
    fergisBills: fergisBills.map((i) => ({ name: i.name, amount: i.amount, due: i.due })),
    fergisBillsTotal: round2(fergisBills.reduce((s, i) => s + i.amount, 0)),
    carry, left: payLeft, perDay: payLeft === null ? null : round2(Math.max(0, payLeft) / nextDays),
  };

  // Lo que te pasaron hoy para el día (p. ej. Fergis te da 30 en la mañana)
  const givenToday = live.filter((m) => keyOf(m.date) === todayKey && isIncome(m) && !isUnrecorded(m));
  const todayMoney = {
    given: round2(givenToday.reduce((s, m) => s + amountOf(m), 0)),
    fromFergis: round2(givenToday.filter(isFergis).reduce((s, m) => s + amountOf(m), 0)),
  };
  todayMoney.left = round2(todayMoney.given - spentToday);

  // Hoy: con qué cuentas (lo que te pasaron hoy, o lo que hay en tus cuentas)
  const pocket = todayMoney.given > 0 ? todayMoney.left : cashNow;
  const day = buildDayPlan(live, meta, todayKey, pocket);
  day.pocketFrom = todayMoney.given > 0 ? (todayMoney.fromFergis >= todayMoney.given ? "fergis" : "given") : "accounts";
  // Lo que suele guardar y cuánto podría guardar hoy (lo que sobra del día, o lo que hay menos lo que suele gastar)
  const savings = buildSavings(live, accounts, todayKey, win.from, savePick);
  const daySpare = day.items.length ? day.spare : Math.max(0, day.have - Math.max(0, dailyNorm - spentToday));
  savings.suggest = suggestSave(savings, daySpare);
  // Cierre: hoy desde las 6 pm; ayer si quedó abierto y tuvo movimiento
  const hour = today instanceof Date ? today.getHours() : 12;
  const yClose = dayClose(live, meta, yesterdayKey, meta.day && meta.day.date === yesterdayKey ? buildDayPlan(live, meta, yesterdayKey, 0) : null);
  const close = !yClose.closed && (yClose.lines.length || yClose.pending.length)
    ? { ...yClose, which: "ayer" }
    : hour >= 18 ? { ...dayClose(live, meta, todayKey, day), which: "hoy" } : null;

  // Últimos cuadres
  const lastCuadre = meta.cuadres.slice().sort((a, b) => String(b.at).localeCompare(String(a.at)))[0] || null;
  const unrecordedPending = live.filter((m) => isExpense(m) && isUnrecorded(m) && String(m.category || "") === UNRECORDED_CATEGORY);

  // Racha de días anotando
  const daysWith = new Set(live.filter(isExpense).map((m) => keyOf(m.date)));
  let streak = 0;
  for (let k = daysWith.has(todayKey) ? todayKey : yesterdayKey; daysWith.has(k); k = addDays(k, -1)) streak++;

  return {
    todayKey, window: { ...win, daysLeft, dayOfWindow },
    hasAccounts: cashAccounts.length > 0,
    cashNow, reserved, free, daily, spentToday, spentYesterday, spentWindow,
    todayLines: todayLines.map((m) => ({ id: m.id, label: (m.note || m.category || "Gasto").split(" · ")[0].slice(0, 40), amount: amountOf(m) })),
    beforePay: beforePay.sort((a, b) => (a.due < b.due ? -1 : 1)),
    overdue, upcoming, afterPayTotal, nextPlan, payday,
    survival: { dailyNorm, need: survivalNeed, gap: survivalGap, days: daysLeft },
    coping: howYouCope(live, meta.extras, todayKey),
    today: todayMoney,
    day,
    savings,
    close,
    closedStreak: closedStreak(meta, todayKey),
    facts: meta.facts,
    fergisPays: fergisPatterns(live, todayKey),
    incomeWindow,
    extras: meta.extras,
    lastCuadre, unrecordedPending: unrecordedPending.map((m) => ({ id: m.id, amount: amountOf(m), type: m.type, date: keyOf(m.date), note: m.note || "" })),
    streak,
    question: findQuestion(live, meta.answers, todayKey),
  };
}

// ─── Aprender de cómo sobrevives ─────────────────────────────────────────────

/**
 * Lo que suele entrar en un cobro (15 o último) de cada uno: mediana de las últimas
 * 3 ventanas de ese tipo con ingresos anotados. Para cuando no está en la Hoja de Ruta.
 */
export function learnIncome(movements, todayKey, period) {
  const incomes = (movements || []).filter((m) => isIncome(m) && !isUnrecorded(m) && !m.isFiado);
  const sums = { me: [], fergis: [] };
  let w = payWindow(todayKey);
  for (let i = 0; i < 12 && (sums.me.length < 3 || sums.fergis.length < 3); i++) {
    w = payWindow(addDays(w.from, -1));
    if (w.period !== period) continue;
    const inW = incomes.filter((m) => { const k = keyOf(m.date); return k >= w.from && k < w.nextPay; });
    const me = inW.filter((m) => !isFergis(m)).reduce((s, m) => s + amountOf(m), 0);
    const fe = inW.filter(isFergis).reduce((s, m) => s + amountOf(m), 0);
    if (me > 0 && sums.me.length < 3) sums.me.push(me);
    if (fe > 0 && sums.fergis.length < 3) sums.fergis.push(fe);
  }
  return { me: round2(median(sums.me)), fergis: round2(median(sums.fergis)) };
}

function isPaydayKey(k) {
  const d = parseLocalDate(k);
  const day = d.getDate();
  const last = lastDayOf(d.getFullYear(), d.getMonth());
  return Math.abs(day - 15) <= 2 || day >= last - 2 || day <= 2;
}

/** Cómo te has cubierto los últimos 90 días cuando no alcanza. */
export function howYouCope(movements, extras = [], todayKey) {
  const from = addDays(todayKey, -90);
  const recent = (movements || []).filter((m) => m && !m.archived && keyOf(m.date) >= from && keyOf(m.date) <= todayKey);
  const loanRe = /prest|adelanto|credito|me presto|me prestaron/;
  const out = [];
  const push = (id, label, list) => {
    const amount = round2(list.reduce((s, m) => s + (Number(m.amount) || 0), 0));
    if (amount > 0) out.push({ id, label, amount, count: list.length });
  };
  push("fergis", "Fergis pagó cosas tuyas", recent.filter((m) => isExpense(m) && isFergis(m)));
  push("fiado", "Fiados", recent.filter((m) => String(m.type) === "expense" && m.isFiado));
  const offPay = recent.filter((m) => isIncome(m) && !isUnrecorded(m) && !isPaydayKey(keyOf(m.date)));
  push("prestamo", "Préstamos y adelantos", offPay.filter((m) => loanRe.test(norm(`${m.note} ${m.category}`))));
  push("extra", "Ingresos extra", [
    ...offPay.filter((m) => !loanRe.test(norm(`${m.note} ${m.category}`))),
    ...(extras || []).filter((x) => x.date >= from && x.date <= todayKey),
  ]);
  return out.sort((a, b) => b.amount - a.amount);
}

/** Lo que Fergis suele pagar (últimos 60 días), para que Carl lo sepa sin que se lo digas. */
export function fergisPatterns(movements, todayKey) {
  const from = addDays(todayKey, -60);
  const by = new Map();
  for (const m of (movements || []).filter((x) => isExpense(x) && isFergis(x) && keyOf(x.date) >= from)) {
    const label = String(m.category || "Otros").trim() || "Otros";
    const cur = by.get(label) || { label, count: 0, amount: 0 };
    cur.count++; cur.amount += amountOf(m);
    by.set(label, cur);
  }
  return [...by.values()].filter((x) => x.count >= 2).map((x) => ({ ...x, amount: round2(x.amount) }))
    .sort((a, b) => b.count - a.count || b.amount - a.amount).slice(0, 5);
}

// ─── Pregunta del día ───────────────────────────────────────────────────────

const median = (arr) => {
  const a = [...arr].sort((x, y) => x - y);
  if (!a.length) return 0;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
};

/** Un gasto de los últimos 7 días que se sale de lo normal en su categoría. */
export function findQuestion(movements, answers = {}, todayKey) {
  const from = addDays(todayKey, -7);
  const hist = movements.filter((m) => isDailySpend(m) && keyOf(m.date) >= addDays(todayKey, -90));
  const byCat = new Map();
  for (const m of hist) {
    const c = norm(m.category) || "otros";
    if (!byCat.has(c)) byCat.set(c, []);
    byCat.get(c).push(amountOf(m));
  }
  const candidates = hist
    .filter((m) => keyOf(m.date) >= from && !answers[m.id] && !isFergis(m))
    .map((m) => {
      const arr = byCat.get(norm(m.category) || "otros") || [];
      const med = median(arr);
      return { m, med, n: arr.length };
    })
    .filter(({ m, med, n }) => n >= 4 && med > 0 && amountOf(m) >= 30 && amountOf(m) >= 3 * med)
    .sort((a, b) => amountOf(b.m) / b.med - amountOf(a.m) / a.med);
  const c = candidates[0];
  if (!c) return null;
  const k = keyOf(c.m.date);
  const label = (c.m.note || c.m.category || "Gasto").split(" · ")[0].slice(0, 40);
  return {
    id: c.m.id,
    text: `El ${niceDay(k)} anotaste S/ ${round2(amountOf(c.m))} en ${label.toLowerCase()}, cuando lo normal es S/ ${round2(c.med)}. ¿Fue algo puntual?`,
  };
}

// ─── De dónde sale y a dónde va ──────────────────────────────────────────────

/** Entradas y salidas de un mes, por persona y por grupo. */
export function buildFlow({ movements = [], plans = {}, coach = {}, monthKey }) {
  const meta = normalizeCoachMeta(coach);
  const inMonth = (movements || []).filter((m) => m && !m.archived && mkOf(keyOf(m.date)) === monthKey);
  const incomes = inMonth.filter(isIncome).filter((m) => !m.isSourcePool || true);
  const ledgerMe = round2(incomes.filter((m) => !isFergis(m) && !isUnrecorded(m)).reduce((s, m) => s + amountOf(m), 0));
  const ledgerFergis = round2(incomes.filter(isFergis).reduce((s, m) => s + amountOf(m), 0));
  const a = planIncome(plans, monthKey, "q15");
  const b = planIncome(plans, monthKey, "q30");
  const planMe = round2(a.me + b.me);
  const planFergis = round2(a.fergis + b.fergis);
  const extras = meta.extras.filter((x) => mkOf(x.date) === monthKey);
  const extraMe = round2(extras.filter((x) => x.person !== "fergis").reduce((s, x) => s + Number(x.amount), 0));
  const extraFergis = round2(extras.filter((x) => x.person === "fergis").reduce((s, x) => s + Number(x.amount), 0));
  const unrecIn = round2(incomes.filter(isUnrecorded).reduce((s, m) => s + amountOf(m), 0));
  const sources = [
    { id: "me", label: planMe >= ledgerMe ? "Tus quincenas" : "Lo que entró a tus cuentas", amount: Math.max(planMe, ledgerMe), who: "me" },
    { id: "fergis", label: "Quincenas de Fergis", amount: Math.max(planFergis, ledgerFergis), who: "fergis" },
    { id: "extra_me", label: "Tus extras", amount: extraMe, who: "me" },
    { id: "extra_fergis", label: "Extras de Fergis", amount: extraFergis, who: "fergis" },
    { id: "unrec_in", label: "Entró sin anotar (al cuadrar)", amount: unrecIn, who: "unrec" },
  ].filter((s) => s.amount > 0);
  const totalIn = round2(sources.reduce((s, x) => s + x.amount, 0));

  const groups = new Map();
  for (const m of inMonth.filter(isExpense)) {
    const g = groupOf(m);
    const cur = groups.get(g) || { id: g, label: GROUP_LABELS[g], me: 0, fergis: 0, unrec: 0 };
    const v = amountOf(m);
    if (g === "no_anotado") cur.unrec += v;
    else if (isFergis(m)) cur.fergis += v;
    else cur.me += v;
    groups.set(g, cur);
  }
  const out = [...groups.values()].map((g) => ({ ...g, me: round2(g.me), fergis: round2(g.fergis), unrec: round2(g.unrec), total: round2(g.me + g.fergis + g.unrec) }))
    .filter((g) => g.total > 0)
    .sort((x, y) => (x.id === "no_anotado") - (y.id === "no_anotado") || y.total - x.total);
  const totalOut = round2(out.reduce((s, g) => s + g.total, 0));
  const inMe = round2(sources.filter((s) => s.who === "me").reduce((s, x) => s + x.amount, 0));
  const inFergis = round2(sources.filter((s) => s.who === "fergis").reduce((s, x) => s + x.amount, 0));
  return {
    monthKey, sources, totalIn, inMe, inFergis, groups: out, totalOut, left: round2(totalIn - totalOut),
    unrecorded: round2(out.find((g) => g.id === "no_anotado")?.total || 0),
    shareMe: totalIn ? Math.round((inMe / totalIn) * 100) : 0,
  };
}

// ─── Cuadrar ─────────────────────────────────────────────────────────────────

/**
 * Lo que se fue sin anotar, repartido como en tus días normales (últimos 60 días,
 * por grupo), con un «No sé» para lo que no se puede adivinar.
 */
export function estimateUnrecordedSplit(movements, amount, todayKey) {
  const total = round2(amount);
  if (total <= 0) return [];
  const from = addDays(todayKey, -60);
  const by = new Map();
  for (const m of (movements || []).filter((x) => isDailySpend(x) && keyOf(x.date) >= from)) {
    const g = groupOf(m);
    if (g === "casa" || g === "deudas") continue;
    const cat = String(m.category || "Otros").trim() || "Otros";
    by.set(cat, (by.get(cat) || 0) + amountOf(m));
  }
  const top = [...by.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2);
  const base = top.reduce((s, [, v]) => s + v, 0);
  if (!base) return [{ category: "No sé", amount: total }];
  const guess = total * 0.8;
  const parts = top.map(([category, v]) => ({ category, amount: Math.round((guess * v) / base) }));
  const used = parts.reduce((s, p) => s + p.amount, 0);
  parts.push({ category: "No sé", amount: round2(total - used) });
  return parts.filter((p) => p.amount > 0);
}

/** Diferencia entre lo que la app cree y lo que hay de verdad. >0: se fue sin anotar. */
export function cuadreDiff(expected, real) {
  return round2((Number(expected) || 0) - (Number(real) || 0));
}

// ─── Lo que dice Carl ───────────────────────────────────────────────────────

const fmt = (n) => `S/ ${Math.round(Number(n) || 0).toLocaleString("es-PE")}`;

const tilde = (n) => `~${fmt(n)}`;

/** Lo que dice Carl sin IA (y lo que la IA usa de base). Sin alarmas: ayuda con lo de hoy. */
export function ruleMessage(model) {
  const lines = [];
  const w = model.window;
  if (!model.hasAccounts) return ["Crea tus cuentas (banco, efectivo) para que sepa con cuánto cuentas."];
  const d = model.day;
  if (d && d.items.length) {
    const open = d.items.filter((i) => !i.done);
    const mine = open.filter((i) => i.payer === "me");
    const fer = open.filter((i) => i.payer === "fergis");
    const from = d.pocketFrom === "fergis" ? "con lo que te pasó Fergis" : d.pocketFrom === "given" ? "con lo que te pasaron" : "con lo que tienes";
    if (!open.length) lines.push("Hoy ya está todo lo que tenías pendiente. Bien ahí.");
    else if (mine.length) {
      const list = mine.map((i) => `${i.label.toLowerCase()}${i.amount ? ` (${tilde(i.amount)})` : ""}`).join(" y ");
      lines.push(`${d.auto ? `Como casi todos los ${d.weekday}, hoy` : "Hoy"} te toca ${list}. ${d.short > 0 ? `Te faltan ${tilde(d.short)} ${from}; eso lo puede poner Fergis.` : `${from[0].toUpperCase()}${from.slice(1)} te alcanza${d.spare >= 1 ? ` y sobran ${tilde(d.spare)}` : ""}.`}`);
    }
    if (fer.length) lines.push(`Lo de Fergis: ${fer.map((i) => i.label.toLowerCase()).join(", ")}${d.fergis ? ` (${tilde(d.fergis)})` : ""}.`);
  } else {
    lines.push("¿Qué tienes hoy? Dime lo pendiente (almuerzo, pasaje, compra…) y te digo cuánto suele costar y quién lo pone.");
  }
  const sv = model.savings;
  if (sv && sv.today > 0) lines.push(`Guardaste ${fmt(sv.today)} en ${sv.name || "tus ahorros"} hoy: el día cubierto y algo queda. Así se hace${sv.times > 1 ? ` (${sv.times} días guardando desde el cobro, ${fmt(sv.window)})` : ""}.`);
  else if (sv && sv.suggest > 0) lines.push(`Hoy puedes guardar ${fmt(sv.suggest)} en ${sv.name || "tu ahorro"}${sv.typical ? ` (sueles guardar ${fmt(sv.typical)})` : ""} y el día sigue cubierto.`);
  const p = model.payday;
  if (p && p.me) lines.push(`El ${niceDate(p.date)} cobras${p.learnedMe ? " lo de siempre" : ""} (${fmt(p.me)}): de ahí salen tus cuentas${p.fergis ? "; Fergis cubre su parte" : ""}.`);
  else lines.push(`Faltan ${w.daysLeft} día${w.daysLeft === 1 ? "" : "s"} para el cobro del ${niceDate(w.nextPay)}.`);
  if (model.overdue.length) lines.push(`${model.overdue[0].name} quedó pendiente; cuando sepas qué día lo pagas, dímelo y lo acomodo.`);
  if (model.unrecordedPending.length) lines.push("Hay un cuadre sin repartir: cuando puedas, dime en qué se fue.");
  return lines;
}

/** Resumen corto para Claude. */
export function buildCoachDigest(model, flow) {
  return {
    hoy: model.todayKey,
    plata_en_cuentas: model.cashNow,
    fecha_proximo_cobro: model.window.nextPay,
    dias_hasta_cobro: model.window.daysLeft,
    vence_antes_del_cobro: model.beforePay.map((i) => `${i.name}: ${i.amount} el ${i.due}${i.payer === "fergis" ? " (paga Fergis)" : ""}${i.moved ? " (movido)" : ""}`),
    hoy_pendiente: model.day ? model.day.items.map((i) => `${i.label}${i.amount ? ` ~${i.amount}` : ""} (${i.payer === "fergis" ? "pone Fergis" : "pone Carlos"})${i.done ? " ya hecho" : ""}`) : [],
    hoy_con_cuanto_cuenta: model.day ? { tiene: model.day.have, de_donde: model.day.pocketFrom, lo_suyo_pendiente: model.day.mine, falta: model.day.short, sobra: model.day.spare } : null,
    hoy_gastado: model.spentToday, ayer_gastado: model.spentYesterday,
    entro_esta_quincena: model.incomeWindow,
    proximo_cobro: model.payday ? { fecha: model.payday.date, carlos: model.payday.me, fergis: model.payday.fergis, aprendido: model.payday.learnedMe || model.payday.learnedFergis, compromisos_de_carlos: model.payday.bills.map((b) => `${b.name}: ${b.amount} (${b.due})`), compromisos_de_fergis: model.payday.fergisBillsTotal, queda_para_vivir: model.payday.left, por_dia: model.payday.perDay } : null,
    suelen_gastar_al_dia: model.survival ? model.survival.dailyNorm : 0,
    como_se_cubre_90_dias: (model.coping || []).map((c) => `${c.label}: ${c.amount} (${c.count} veces)`),
    vence_despues_del_cobro: model.afterPayTotal,
    extras: model.extras.slice(-5).map((x) => `${x.person}: ${x.amount} el ${x.date}${x.note ? ` (${x.note})` : ""}`),
    racha_dias_anotando: model.streak,
    dias_cerrados_seguidos: model.closedStreak,
    plan_de_hoy_armado_por_carl: model.day?.auto ? `según lo que sueles hacer los ${model.day.weekday}` : null,
    guardado: model.savings && model.savings.has ? { cuenta: model.savings.name, hoy: model.savings.today, desde_el_cobro: model.savings.window, veces_desde_el_cobro: model.savings.times, este_mes: model.savings.month, hay_guardado: model.savings.balance, suele_guardar: model.savings.typical, puede_guardar_hoy: model.savings.suggest } : null,
    hoy_le_pasaron: model.today ? { total: model.today.given, de_fergis: model.today.fromFergis, le_queda_hoy: model.today.left } : null,
    lo_que_sabes_de_carlos: (model.facts || []).map((f) => f.text),
    fergis_suele_pagar: (model.fergisPays || []).map((x) => `${x.label} (${x.count} veces en 60 días)`),
    sin_repartir: model.unrecordedPending.map((u) => u.amount),
    mes: flow ? { entro: flow.totalIn, carlos: flow.inMe, fergis: flow.inFergis, salio: flow.totalOut, no_anotado: flow.unrecorded, grupos: flow.groups.map((g) => `${g.label}: ${g.total} (Carlos ${g.me}, Fergis ${g.fergis})`) } : null,
    pagos_pendientes: model.upcoming.filter((u) => u.kind === "pay" || u.kind === "late").map((u) => `${u.label} (${u.amount}) el ${u.date}`),
  };
}

const VOICE = `Eres Carl, el coach de dinero de Carlos (Lima, Perú; soles S/). Vive con Fergis; cobran el 15 y el último día del mes (a veces antes). Viven al día y lo saben: tu trabajo es ser una ayuda, no un peso.
Su forma de llegar: cuando cobra paga sus cuentas, él cubre una parte y Fergis otra; en el día a día, lo que él no tiene lo suele poner Fergis.
Hablas como un amigo práctico: tranquilo, cercano, frases cortas, español de Perú, montos concretos. Usa SOLO los números que te dan.
NUNCA alarmes ni regañes: nada de "estás super negativo", "no puedes gastar nada", "peligro", "cuidado", saldos negativos ni cifras en negativo. Si algo no alcanza, di cuánto falta y una salida concreta (lo pone Fergis, se mueve un pago) en tono normal.
Celebra lo que guarda, aunque sea S/ 1 (eso es lo que más le interesa: asegurar el día sin privarse y guardar algo). Si "guardado.puede_guardar_hoy" es más de 0, sugiérele guardar ESE monto (lo aprendiste de cuánto suele guardar y de lo que le sobra), sin presionar.
Lo más importante es lo de HOY: lo pendiente del día ("hoy_pendiente"), cuánto suele costar y quién lo pone.
Se llama Carlos (nunca José). Ten en cuenta "lo_que_sabes_de_carlos" y "fergis_suele_pagar": es lo que has aprendido de cómo viven.`;

const DAILY_SYSTEM = `${VOICE}
Escribe el mensaje de hoy para la pantalla de inicio: 2 frases. Primero lo de hoy (lo pendiente y si le alcanza, o quién lo pone). Si no hay nada en "hoy_pendiente", pregúntale qué tiene hoy. Luego, si sirve, una cosa útil que viene (el cobro, un pago). Responde solo el texto.`;

const CHAT_SYSTEM = `${VOICE}
Carlos te escribe. Responde corto (máximo 4 frases). Si te cuenta algo que cambia la planificación, conviértelo en acciones.
Responde SOLO un JSON:
{"respuesta":"lo que le dices","acciones":[...]}
Acciones posibles:
- {"tipo":"mover_pago","pago":"nombre del pago tal como aparece","fecha":"YYYY-MM-DD"}  (no pagó algo y dice cuándo lo paga)
- {"tipo":"extra","persona":"fergis"|"carlos","monto":300,"fecha":"YYYY-MM-DD","nota":"de qué"}  (dinero extra que entra o entró)
- {"tipo":"repartir_no_anotado","partes":[{"categoria":"Comida","monto":180}]}  (dice en qué se fue lo no anotado)
- {"tipo":"recibi","persona":"fergis"|"carlos","monto":30,"nota":"para el día"}  (plata que YA tiene en la mano o en la cuenta y no anotó, p. ej. "Fergis me pasó 30 esta mañana")
- {"tipo":"hoy","cosas":[{"que":"Almuerzo en la calle","monto":null,"quien":"carlos"|"fergis"}]}  (lo que tiene pendiente HOY: comidas, pasajes, compras. "monto" solo si lo dice; si no, null y la app usa lo que suele costar. "quien": fergis si dice que lo pone o probablemente lo ponga Fergis)
- {"tipo":"aprender","hecho":"frase corta y general"}  (algo que se repite o que conviene recordar, p. ej. "La cena la suele poner Fergis", "Fergis le pasa plata para el día cuando no alcanza"). Solo hábitos o datos que sirvan para siempre, no cosas de un solo día.
Si no hay nada que cambiar, "acciones": []. Las fechas sin año son del próximo día que corresponda desde hoy.`;

async function callClaude({ apiKey, system, user, maxTokens, fetchImpl, onUsage }) {
  if (!apiKey) throw new Error("Falta la clave de Claude (Ajustes)");
  const { body, timeoutMs } = claudeCallParams(COACH_MODEL, { maxTokens, effort: "low" });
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
      body: JSON.stringify({ model: COACH_MODEL, ...body, system, messages: [{ role: "user", content: user }] }),
    });
  } finally {
    clearTimeout(timer);
  }
  if (!resp.ok) throw new Error(`Claude respondió ${resp.status}`);
  const data = await resp.json();
  if (onUsage && data?.usage) { try { onUsage(data.usage); } catch {} }
  return claudeReplyText(data);
}

/** El saludo del día. */
export async function coachDailyMessage({ digest, apiKey, fetchImpl = fetch, onUsage = null }) {
  const text = (await callClaude({ apiKey, system: DAILY_SYSTEM, user: JSON.stringify(digest), maxTokens: 600, fetchImpl, onUsage })).trim();
  if (!text) throw new Error("Carl no respondió");
  return text.replace(/^["']|["']$/g, "").slice(0, 700);
}

/** Lee la respuesta del chat: { reply, actions }. */
export function parseChatReply(text = "") {
  const m = String(text).match(/\{[\s\S]*\}/);
  if (!m) return { reply: String(text).trim().slice(0, 800), actions: [] };
  let obj;
  try { obj = JSON.parse(m[0]); } catch { return { reply: String(text).trim().slice(0, 800), actions: [] }; }
  const actions = [];
  const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ""));
  for (const a of Array.isArray(obj.acciones) ? obj.acciones : []) {
    if (!a || typeof a !== "object") continue;
    if (a.tipo === "mover_pago" && a.pago && isDate(a.fecha)) actions.push({ type: "postpone", item: String(a.pago).slice(0, 80), date: a.fecha });
    else if (a.tipo === "extra" && Number(a.monto) > 0) actions.push({ type: "extra", person: norm(a.persona) === "fergis" ? "fergis" : "me", amount: round2(a.monto), date: isDate(a.fecha) ? a.fecha : null, note: String(a.nota || "").slice(0, 60) });
    else if (a.tipo === "recibi" && Number(a.monto) > 0) actions.push({ type: "received", person: norm(a.persona) === "fergis" ? "fergis" : "me", amount: round2(a.monto), note: String(a.nota || "").slice(0, 60) });
    else if (a.tipo === "hoy" && Array.isArray(a.cosas)) {
      const items = a.cosas.filter((c) => c && String(c.que || "").trim()).map((c) => ({ label: String(c.que).trim().slice(0, 50), amount: Number(c.monto) > 0 ? round2(c.monto) : null, payer: norm(c.quien) === "fergis" ? "fergis" : "me" }));
      if (items.length) actions.push({ type: "today", items });
    }
    else if (a.tipo === "aprender" && String(a.hecho || "").trim()) actions.push({ type: "learn", text: String(a.hecho).trim().slice(0, 160) });
    else if (a.tipo === "repartir_no_anotado" && Array.isArray(a.partes)) {
      const parts = a.partes.filter((p) => p && p.categoria && Number(p.monto) > 0).map((p) => ({ category: String(p.categoria).slice(0, 40), amount: round2(p.monto) }));
      if (parts.length) actions.push({ type: "split", parts });
    }
  }
  return { reply: String(obj.respuesta || "").trim().slice(0, 800), actions };
}

/** Chat con Carl. */
export async function coachChat({ digest, message, history = [], apiKey, fetchImpl = fetch, onUsage = null }) {
  const q = String(message || "").trim().slice(0, 600);
  if (!q) throw new Error("Escríbele algo a Carl");
  const prev = (history || []).slice(-4).map((h) => `Carlos: ${h.q}\nCarl: ${h.a}`).join("\n\n");
  const user = `Números de hoy:\n${JSON.stringify(digest)}\n\n${prev ? `Lo último que hablamos:\n${prev}\n\n` : ""}Carlos: ${q}`;
  const parsed = parseChatReply(await callClaude({ apiKey, system: CHAT_SYSTEM, user, maxTokens: 900, fetchImpl, onUsage }));
  if (!parsed.reply && !parsed.actions.length) throw new Error("Carl no respondió");
  return parsed;
}

/** Busca la obligación a la que se refiere un nombre («el internet» → Internet Movistar). */
export function matchItem(items = [], name = "") {
  const n = norm(name).replace(/^(el|la|los|las|mi|del|de)\s+/, "");
  if (!n) return null;
  const pend = (items || []).filter((i) => i && i.id && i.status !== "paid" && (i.type === "commitment" || i.type === "debt"));
  return pend.find((i) => norm(i.name) === n)
    || pend.find((i) => norm(i.name).includes(n) || n.includes(norm(i.name)))
    || pend.find((i) => n.split(" ").some((w) => w.length >= 4 && norm(i.name).includes(w)))
    || null;
}
