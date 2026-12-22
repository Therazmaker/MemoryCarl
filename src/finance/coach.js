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
    cuadres: Array.isArray(c.cuadres) ? c.cuadres.slice(-30) : [],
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
  return p === "fergis" || p === "wife" || m?.accountId === "ext_fergis";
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

// ─── Modelo de Carl ─────────────────────────────────────────────────────────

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
  const cashAccounts = (accounts || []).filter((a) => a && !a.archived && a.status !== "archived" && (a.type === "bank" || a.type === "cash" || !a.type));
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
  const nextPlan = planIncome(plans, win.nextPeriod.monthKey, win.nextPeriod.period);
  const extrasIn = (from, to) => meta.extras.filter((x) => x.date >= from && x.date <= to);
  const ledgerIncWindow = inWindow.filter(isIncome);
  const incomeWindow = {
    me: round2(curPlan.me || ledgerIncWindow.filter((m) => !isFergis(m)).reduce((s, m) => s + amountOf(m), 0)),
    fergis: round2(curPlan.fergis || ledgerIncWindow.filter(isFergis).reduce((s, m) => s + amountOf(m), 0)),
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
    overdue, upcoming, afterPayTotal, nextPlan,
    incomeWindow,
    extras: meta.extras,
    lastCuadre, unrecordedPending: unrecordedPending.map((m) => ({ id: m.id, amount: amountOf(m), type: m.type, date: keyOf(m.date), note: m.note || "" })),
    streak,
    question: findQuestion(live, meta.answers, todayKey),
  };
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
    { id: "me", label: planMe ? "Tus quincenas" : "Lo que entró a tus cuentas", amount: planMe || ledgerMe, who: "me" },
    { id: "fergis", label: "Quincenas de Fergis", amount: planFergis || ledgerFergis, who: "fergis" },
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

/** Lo que dice Carl sin IA (y lo que la IA usa de base). */
export function ruleMessage(model) {
  const lines = [];
  const w = model.window;
  if (!model.hasAccounts) return ["Crea tus cuentas (banco, efectivo) para que sepa cuánta plata tienes de verdad."];
  if (model.free < 0) lines.push(`Ojo: lo que vence antes del ${niceDate(w.nextPay)} (${fmt(model.reserved)}) es más de lo que tienes (${fmt(model.cashNow)}). Faltan ${fmt(-model.free)}: mueve algún pago o pide apoyo.`);
  else lines.push(`Te quedan ${fmt(model.free)} libres hasta el ${niceDate(w.nextPay)}: puedes usar ${fmt(model.daily)} al día.${model.spentYesterday ? ` Ayer usaste ${fmt(model.spentYesterday)}.` : ""}`);
  if (model.overdue.length) lines.push(`${model.overdue[0].name} ya venció (${fmt(model.overdue[0].amount)}). Dime cuándo piensas pagarlo y lo acomodo.`);
  else if (model.afterPayTotal > 0 && model.nextPlan.me + model.nextPlan.fergis > 0 && model.afterPayTotal > model.nextPlan.me) {
    lines.push(`Después del cobro vencen ${fmt(model.afterPayTotal)} y tu cobro es ${fmt(model.nextPlan.me)}: guarda algo desde ahora.`);
  }
  if (model.unrecordedPending.length) lines.push("Tienes un cuadre sin repartir: dime en qué se fue y tus números quedan completos.");
  return lines;
}

/** Resumen corto para Claude. */
export function buildCoachDigest(model, flow) {
  return {
    hoy: model.todayKey,
    plata_en_cuentas: model.cashNow,
    proximo_cobro: model.window.nextPay,
    dias_hasta_cobro: model.window.daysLeft,
    vence_antes_del_cobro: model.beforePay.map((i) => `${i.name}: ${i.amount} el ${i.due}${i.payer === "fergis" ? " (paga Fergis)" : ""}${i.moved ? " (movido)" : ""}`),
    libre: model.free, por_dia: model.daily, hoy_gastado: model.spentToday, ayer_gastado: model.spentYesterday,
    entro_esta_quincena: model.incomeWindow,
    proximo_cobro_plan: model.nextPlan,
    vence_despues_del_cobro: model.afterPayTotal,
    extras: model.extras.slice(-5).map((x) => `${x.person}: ${x.amount} el ${x.date}${x.note ? ` (${x.note})` : ""}`),
    racha_dias_anotando: model.streak,
    sin_repartir: model.unrecordedPending.map((u) => u.amount),
    mes: flow ? { entro: flow.totalIn, jose: flow.inMe, fergis: flow.inFergis, salio: flow.totalOut, no_anotado: flow.unrecorded, grupos: flow.groups.map((g) => `${g.label}: ${g.total} (José ${g.me}, Fergis ${g.fergis})`) } : null,
    pagos_pendientes: model.upcoming.filter((u) => u.kind === "pay" || u.kind === "late").map((u) => `${u.label} (${u.amount}) el ${u.date}`),
  };
}

const VOICE = `Eres Carl, el coach de dinero de José (Lima, Perú; soles S/). Vive con Fergis; los dos cobran el 15 y el último día del mes. Viven al día, a veces al extremo: no los juzgues, acompaña.
Hablas como un amigo que sabe de plata: cercano, directo, frases cortas, español de Perú, con montos concretos. Nada de sermones ni tecnicismos. Usa SOLO los números que te dan.`;

const DAILY_SYSTEM = `${VOICE}
Escribe el mensaje de hoy para la pantalla de inicio: 2 o 3 frases. Primero cómo va (lo libre y cuánto puede usar al día), luego lo más importante que viene, y si hace falta una acción concreta. Responde solo el texto.`;

const CHAT_SYSTEM = `${VOICE}
José te escribe. Responde corto (máximo 4 frases). Si te cuenta algo que cambia la planificación, conviértelo en acciones.
Responde SOLO un JSON:
{"respuesta":"lo que le dices","acciones":[...]}
Acciones posibles:
- {"tipo":"mover_pago","pago":"nombre del pago tal como aparece","fecha":"YYYY-MM-DD"}  (no pagó algo y dice cuándo lo paga)
- {"tipo":"extra","persona":"fergis"|"jose","monto":300,"fecha":"YYYY-MM-DD","nota":"de qué"}  (dinero extra que entra o entró)
- {"tipo":"repartir_no_anotado","partes":[{"categoria":"Comida","monto":180}]}  (dice en qué se fue lo no anotado)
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
  const prev = (history || []).slice(-4).map((h) => `José: ${h.q}\nCarl: ${h.a}`).join("\n\n");
  const user = `Números de hoy:\n${JSON.stringify(digest)}\n\n${prev ? `Lo último que hablamos:\n${prev}\n\n` : ""}José: ${q}`;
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
