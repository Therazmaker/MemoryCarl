/**
 * weekPlan.js — De aquí al domingo (Semana de Casa)
 * MemoryCarl · Finanzas
 *
 * Semana mira hacia adelante: con lo que se repite en las últimas semanas calcula qué suele
 * faltar hasta el domingo. También arma los botones de un toque, los días sin anotar, la idea
 * para probar y el cierre de la semana.
 *
 * Regla de base: un día sin nada anotado NO es un día de S/ 0. No entra en ningún promedio
 * hasta que se anota algo o se marca «No gasté».
 *
 * Lógica pura. Lo que decide el usuario vive en state.financeMeta.weekPlan (ver weekPlanStore.js).
 */

import { classifyProductName } from "../shopping/productGroups.js";
import { normalizeWeekPlan } from "./weekPlanStore.js";
import { isSpendingEntry, localDateKey, parseLocalDate, isoWeekKey, mondayOfWeek } from "./weeklyHouseEngine.js?v=2156";

const WINDOW_DAYS = 35;        // de dónde aprende el ritmo
const WIDE_WINDOW_DAYS = 56;   // si hay pocos días anotados
const MIN_NOTED = 7;           // días anotados para poder decir algo
const BIG_BUY = 100;           // compra grande: no es de todos los días
const BIG_BUY_LASTS = 6;       // días en que la compra grande baja lo que se compra de mercado
const FULL_WEEK_DAYS = 5;      // días anotados para que una semana sirva de comparación

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
const norm = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim();
const amt = (m) => Number(m?.amount) || 0;
const sum = (list, fn = (x) => x) => list.reduce((s, x) => s + fn(x), 0);
const median = (arr) => {
  const a = [...arr].sort((x, y) => x - y);
  if (!a.length) return 0;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
};

export function addDays(key, n) {
  const d = parseLocalDate(key);
  d.setDate(d.getDate() + n);
  return localDateKey(d);
}
export const weekDays = (weekKey) => {
  const mon = localDateKey(mondayOfWeek(weekKey));
  return Array.from({ length: 7 }, (_, i) => addDays(mon, i));
};

// ─── Feriados del Perú ────────────────────────────────────────────────────────
// Fechas de la ley vigente. Para 2027 hay un proyecto que pasaría algunos a lunes; si se aprueba,
// se cambia aquí. Mientras tanto se corrige tocando el día en la pantalla.
const FIXED_HOLIDAYS = new Set(["01-01", "05-01", "06-07", "06-29", "07-23", "07-28", "07-29", "08-06", "08-30", "10-08", "11-01", "12-08", "12-09", "12-25"]);

/** Domingo de Pascua (algoritmo gregoriano anónimo). */
function easter(year) {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const t = h + l - 7 * m + 114;
  return `${year}-${String(Math.floor(t / 31)).padStart(2, "0")}-${String((t % 31) + 1).padStart(2, "0")}`;
}
export function isHoliday(dayKey) {
  if (FIXED_HOLIDAYS.has(dayKey.slice(5))) return true;
  const e = easter(Number(dayKey.slice(0, 4)));
  return dayKey === addDays(e, -3) || dayKey === addDays(e, -2);
}

// ─── Costumbres ───────────────────────────────────────────────────────────────

export const HABITS = {
  almuerzo:  { emoji: "🍛", label: "Almuerzos en el trabajo", quick: "Almuerzo" },
  pepsi:     { emoji: "🥤", label: "Pepsi", quick: "Pepsi", many: "compras de Pepsi" },
  bebidas:   { emoji: "🧃", label: "Otras bebidas", many: "compras de otras bebidas" },
  mercado:   { emoji: "🥬", label: "Pollo, verduras y mercado" },
  pasajes:   { emoji: "🚌", label: "Pasajes" },
  pan:       { emoji: "🥖", label: "Pan", quick: "Pan" },
  meriendas: { emoji: "🍪", label: "Meriendas", many: "meriendas" },
  fuera:     { emoji: "🍽️", label: "Comer en la calle", many: "comidas en la calle" },
};

/** Nombre corto de un gasto, sin lo que agregan La Canasta y Finanzas. */
export function shortName(m) {
  const raw = String(m?.note || "").replace(/\s*·?\s*\[Pagado por [^\]]*\]?/gi, "").replace(/^🍽️\s*[^·]*·\s*/u, "")
    .replace(/^[^\p{L}\p{N}]+/u, "").split(" · ")[0].trim();
  return raw || String(m?.category || "Gasto");
}

/** ¿A qué costumbre pertenece un gasto? null = no se repite de una forma que ayude a planear. */
export function habitOf(m, isWork = () => true) {
  const cat = norm(m?.category);
  const text = norm(`${m?.category || ""} ${m?.note || ""}`);
  const type = String(m?.weekType || "");
  if (cat.includes("transporte") || type === "transporte" || /\b(metropolitano|pasajes?|bus|combi)\b/.test(text)) {
    return /\b(taxi|uber|cabify|indriver|didi)\b/.test(text) ? null : "pasajes";
  }
  if (cat.includes("comida en la calle") || type === "trabajo_comida") {
    const hour = parseLocalDate(m.date).getHours();
    const lunch = /\b(almuerzo|menu)\b/.test(text) || (hour >= 11 && hour < 16 && !/pepsi/.test(text));
    if (lunch && isWork(localDateKey(m.date))) return "almuerzo";
    return /pepsi/.test(text) ? "pepsi" : "fuera";
  }
  if (/^🧺/u.test(String(m?.note || "").trim())) return "mercado";
  if (/\bpepsi\b/.test(text)) return "pepsi";
  if (cat === "panes" || /\bpan(es)?\b/.test(text)) return "pan";
  const group = classifyProductName(shortName(m));
  if (cat.includes("merienda") || type === "casa_merienda" || group === "Snacks y dulces") return "meriendas";
  if (group === "Bebidas" || type === "trabajo_bebida" || type === "casa_bebida") return "bebidas";
  if (m?.source === "shopping" || type === "mercado" || type === "casa_comida" || /\b(alimentos|mercado|abarrotes|canasta)\b/.test(cat)) return "mercado";
  return null;
}

// ─── Días anotados ────────────────────────────────────────────────────────────

/**
 * Días con algo anotado (cualquier gasto, también los que no cuentan en Semana) o marcados «No gasté».
 */
export function notedDays(ledger = [], plan = {}) {
  const out = new Set();
  for (const m of ledger || []) {
    if (!m || m.archived || String(m.type || "expense").toLowerCase() !== "expense" || String(m.kind || "") === "unrecorded") continue;
    const k = localDateKey(m.date);
    if (k) out.add(k);
  }
  for (const [k, v] of Object.entries(obj(plan.noSpend))) if (v?.v) out.add(k);
  return out;
}

/** Días de la última semana sin nada anotado (hasta ayer). Nada si recién se empieza a usar. */
export function gapDays(noted, todayKey, back = 7) {
  const first = [...noted].sort()[0];
  if (!first) return [];
  const out = [];
  for (let i = back; i >= 1; i--) { const k = addDays(todayKey, -i); if (k > first && !noted.has(k)) out.push(k); }
  return out;
}

/**
 * Semanas que sirven para comparar: con al menos 5 días anotados. Si hay menos de dos, ninguna
 * comparación es justa todavía y se devuelve [].
 * @param {Array<{weekKey}>} weeks
 */
export function comparableWeeks(weeks = [], noted = new Set()) {
  const ok = weeks.filter((w) => weekDays(w.weekKey).filter((k) => noted.has(k)).length >= FULL_WEEK_DAYS);
  return ok.length >= 2 ? ok : [];
}

// ─── De aquí al domingo ───────────────────────────────────────────────────────

/** ¿Ese día se trabaja? Lo que se tocó en la pantalla → la bitácora y el horario → feriado. */
export function workDayFn({ plan = {}, workDays = [1, 2, 3, 4, 5], dayWork = {} } = {}) {
  return (k) => {
    const own = obj(plan.work)[k];
    if (own && typeof own.v === "boolean") return own.v;
    if (typeof dayWork[k] === "boolean") return dayWork[k];
    return workDays.includes(parseLocalDate(k).getDay()) && !isHoliday(k);
  };
}

const spendingBefore = (ledger, fromKey, toKey) => (ledger || []).filter((m) => {
  if (!isSpendingEntry(m) || amt(m) <= 0) return false;
  const k = localDateKey(m.date);
  return k >= fromKey && k < toKey;
});

/** Ritmo de cada costumbre en días de trabajo y libres: qué tan seguido y cuánto ese día. */
function rhythm(ledger, noted, todayKey, isWork) {
  let from = addDays(todayKey, -WINDOW_DAYS);
  let days = [...noted].filter((k) => k >= from && k < todayKey);
  if (days.length < MIN_NOTED * 2) { from = addDays(todayKey, -WIDE_WINDOW_DAYS); days = [...noted].filter((k) => k >= from && k < todayKey); }
  if (days.length < MIN_NOTED) return null;
  const moves = spendingBefore(ledger, from, todayKey);
  const out = {};
  for (const key of Object.keys(HABITS)) {
    const mine = moves.filter((m) => habitOf(m, isWork) === key);
    const stat = (list) => {
      const perDay = list.map((k) => round2(sum(mine.filter((m) => localDateKey(m.date) === k), amt))).filter((x) => x > 0 && !(key === "mercado" && x >= BIG_BUY));
      return list.length ? { freq: perDay.length / list.length, amount: median(perDay) } : null;
    };
    const work = stat(days.filter(isWork)), off = stat(days.filter((k) => !isWork(k)));
    out[key] = { work: work || off, off: off || work, fergis: mine.filter((m) => m.paidBy === "fergis").length > mine.length / 2 };
  }
  return { habits: out, noted: days.length };
}

/** La última compra grande de mercado (S/ 100 o más el mismo día), si todavía dura. */
export function recentBigBuy(ledger, todayKey, isWork) {
  const from = addDays(todayKey, -BIG_BUY_LASTS);
  const byDay = {};
  for (const m of spendingBefore(ledger, from, addDays(todayKey, 1))) if (habitOf(m, isWork) === "mercado") { const k = localDateKey(m.date); byDay[k] = (byDay[k] || 0) + amt(m); }
  const day = Object.keys(byDay).filter((k) => byDay[k] >= BIG_BUY).sort().pop();
  return day ? { day, amount: round2(byDay[day]) } : null;
}

/**
 * Lo que suele faltar desde ahora hasta el domingo.
 * @returns {{ ready, noted, spent, left, days: Array, rows: Array, bigBuy }}
 */
export function buildWeekPlan({ ledger = [], plan = {}, now = new Date(), isWork = workDayFn({ plan }) } = {}) {
  const p = normalizeWeekPlan(plan);
  const todayKey = localDateKey(now);
  const weekKey = isoWeekKey(now);
  const days = weekDays(weekKey);
  const noted = notedDays(ledger, p);
  const inWeek = (ledger || []).filter((m) => isSpendingEntry(m) && days.includes(localDateKey(m.date)));
  const spentOn = (k) => round2(sum(inWeek.filter((m) => localDateKey(m.date) === k), amt));
  const strip = days.map((k) => ({ day: k, past: k < todayKey, today: k === todayKey, spent: spentOn(k), noted: noted.has(k), work: isWork(k), holiday: isHoliday(k), left: 0 }));
  const spent = round2(sum(strip, (d) => d.spent));
  const r = rhythm(ledger, noted, todayKey, isWork);
  if (!r) return { ready: false, weekKey, noted: [...noted].filter((k) => k < todayKey).length, need: MIN_NOTED, spent, left: 0, days: strip, rows: [], hidden: [], bigBuy: null };

  const bigBuy = recentBigBuy(ledger, todayKey, isWork);
  const over = obj(p.over[weekKey]);
  const hour = now.getHours();
  const rows = [], hidden = [];
  for (const [key, h] of Object.entries(HABITS)) {
    const perDay = strip.map((d) => {
      if (d.past) return 0;
      const s = d.work ? r.habits[key].work : r.habits[key].off;
      if (!s) return 0;
      if (d.today) {
        if (hour >= 22 || (key === "almuerzo" && hour >= 16)) return 0;
        if (inWeek.some((m) => localDateKey(m.date) === d.day && habitOf(m, isWork) === key)) return 0;   // hoy ya está
      }
      const still = key === "mercado" && bigBuy && d.day <= addDays(bigBuy.day, BIG_BUY_LASTS) ? 0.5 : 1;
      return s.freq * s.amount * still;
    });
    const usual = sum(perDay);
    const typical = Math.max(r.habits[key].work?.amount || 0, r.habits[key].off?.amount || 0);
    const own = over[key] && over[key].amount != null ? over[key] : null;
    let amount = usual;
    if (own) {
      // Lo que puso a mano va bajando con lo que anota después
      const after = inWeek.filter((m) => habitOf(m, isWork) === key && parseLocalDate(m.date).getTime() >= Math.floor(own.at / 60000) * 60000);
      amount = Math.max(0, own.amount - sum(after, amt));
    }
    const row = { key, ...h, amount: Math.round(amount), usual: Math.round(usual), times: typical ? Math.max(1, Math.round(usual / typical)) : 0, own: !!own, fergis: r.habits[key].fergis };
    if (own && own.amount === 0) { hidden.push(row); continue; }
    if (!own && usual < 2.5) continue;
    rows.push(row);
    // El reparto por día sigue al monto de la fila
    const open = strip.filter((d) => !d.past);
    strip.forEach((d, i) => { if (!d.past) d.left += usual > 0 ? perDay[i] * (amount / usual) : amount / open.length; });
  }
  rows.sort((a, b) => b.amount - a.amount);
  for (const d of strip) d.left = Math.round(d.left);
  return { ready: true, weekKey, noted: r.noted, spent, left: sum(rows, (x) => x.amount), fergis: sum(rows.filter((x) => x.fergis), (x) => x.amount), days: strip, rows, hidden, bigBuy };
}

// ─── Anotar con un toque ──────────────────────────────────────────────────────

/** Junta precios parecidos (hasta 20% más) y se queda con el más repetido de cada grupo. */
function priceClusters(moves) {
  const out = [];
  for (const m of [...moves].sort((a, b) => amt(a) - amt(b))) {
    const c = out[out.length - 1];
    if (c && amt(m) <= c.min * 1.2) c.moves.push(m); else out.push({ min: amt(m), moves: [m] });
  }
  return out.map((c) => {
    const last = [...c.moves].sort((a, b) => (parseLocalDate(a.date) < parseLocalDate(b.date) ? 1 : -1));
    const count = new Map();
    for (const m of last) count.set(amt(m), (count.get(amt(m)) || 0) + 1);
    const price = [...count.entries()].sort((a, b) => b[1] - a[1])[0][0];   // empate: el más reciente
    return { price, n: c.moves.length, total: round2(sum(c.moves, amt)), last: last[0], template: last.find((m) => amt(m) === price) };
  });
}

/**
 * Lo que más se repite, con su precio de siempre.
 * @returns {Array<{ id, emoji, name, price, template }>}
 */
export function quickButtons(ledger = [], now = new Date(), isWork = () => true, max = 5) {
  const today = localDateKey(now);
  const recent = addDays(today, -21);
  const groups = new Map();
  for (const m of spendingBefore(ledger, addDays(today, -WINDOW_DAYS), addDays(today, 1))) {
    const h = habitOf(m, isWork);
    if (!h || h === "mercado" || m.paidBy === "fergis") continue;
    const name = HABITS[h].quick || shortName(m);
    const k = `${h}|${norm(name)}`;
    if (!groups.has(k)) groups.set(k, { h, name, moves: [] });
    groups.get(k).moves.push(m);
  }
  const all = [];
  for (const g of groups.values()) {
    // El almuerzo casi nunca cuesta igual: va con su precio del medio
    const mid = Math.round(median(g.moves.map(amt)) * 10) / 10;
    const newest = [...g.moves].sort((a, b) => parseLocalDate(b.date) - parseLocalDate(a.date))[0];
    const clusters = g.h === "almuerzo" ? [{ price: mid, n: g.moves.length, last: newest, template: newest }] : priceClusters(g.moves);
    for (const c of clusters.sort((a, b) => b.n - a.n).slice(0, g.h === "pepsi" ? 2 : 1)) {
      if (c.n < 3 || localDateKey(c.last.date) < recent) continue;
      all.push({ id: `${g.h}|${norm(g.name)}|${c.price}`, emoji: HABITS[g.h].emoji, name: g.name, price: c.price, n: c.n, template: c.template });
    }
  }
  return all.sort((a, b) => b.n - a.n).slice(0, max);
}

// ─── Una cosa para probar ─────────────────────────────────────────────────────

const IDEA_HABITS = ["pepsi", "bebidas", "meriendas", "fuera"];

/** Ideas posibles, la de más plata primero. Solo de gustos que se repiten; nunca lo necesario. */
export function ideaOptions({ ledger = [], plan = {}, now = new Date(), isWork = () => true } = {}) {
  const p = normalizeWeekPlan(plan);
  const mon = weekDays(isoWeekKey(now))[0];   // hasta el domingo pasado: la idea no cambia durante la semana
  const from = addDays(mon, -28);
  const days = [...notedDays(ledger, p)].filter((k) => k >= from && k < mon).length;
  if (days < MIN_NOTED) return [];
  const moves = spendingBefore(ledger, from, mon);
  return IDEA_HABITS.filter((k) => !p.never[k]?.v).map((key) => {
    const mine = moves.filter((m) => habitOf(m, isWork) === key);
    if (mine.length < 5) return null;
    const cl = priceClusters(mine);
    // Pepsi: la chica del día contra la grande de la casa (dos precios bien separados)
    const top = key === "pepsi" ? [...cl].reverse().find((c) => c.n >= 3) : null;
    const chicas = top ? mine.filter((m) => amt(m) <= top.price / 1.3) : [];
    const two = chicas.length >= 4;
    const common = [...cl].sort((a, b) => b.n - a.n).find((c) => c.n >= 4);
    const small = two ? { price: median(chicas.map(amt)), n: chicas.length } : common;
    const big = two ? top : null;
    const total = round2(sum(mine, amt));
    return {
      key, emoji: HABITS[key].emoji, many: HABITS[key].many, n: mine.length, total,
      small: small ? { price: small.price, n: small.n } : null, big: big ? { price: big.price } : null,
      base: { n: round2((mine.length / days) * 7), amount: round2((total / days) * 7) },
    };
  }).filter(Boolean).sort((a, b) => b.total - a.total);
}

/** La idea de la semana: la aceptada, o la primera que no se saltó. */
export function weekIdea(opts = {}) {
  const p = normalizeWeekPlan(opts.plan);
  const saved = p.ideas[isoWeekKey(opts.now || new Date())];
  const options = ideaOptions(opts);
  if (saved?.status === "on") return { status: "on", key: saved.key, ...HABITS[saved.key], base: saved.base };
  const skipped = saved?.skipped || [];
  const next = options.find((o) => !skipped.includes(o.key));
  return next ? { status: "new", ...next, more: options.filter((o) => o.key !== next.key && !skipped.includes(o.key)).length } : null;
}

/** Cómo va lo que se está probando, contra lo de siempre en los mismos días anotados. */
export function ideaProgress(idea, { ledger = [], plan = {}, weekKey, todayKey, isWork = () => true }) {
  const days = weekDays(weekKey).filter((k) => k <= todayKey);
  const noted = notedDays(ledger, plan);
  const counted = days.filter((k) => noted.has(k));
  const mine = (ledger || []).filter((m) => isSpendingEntry(m) && counted.includes(localDateKey(m.date)) && habitOf(m, isWork) === idea.key);
  const share = counted.length / 7;
  return { n: mine.length, amount: round2(sum(mine, amt)), usualN: Math.round((idea.base?.n || 0) * share), usualAmount: Math.round((idea.base?.amount || 0) * share), days: counted.length };
}

// ─── Cierre de la semana ──────────────────────────────────────────────────────

/**
 * Qué pasó en una semana: total, compra grande, resto, días sin anotar y comparación justa.
 * @param {Array<{weekKey, total}>} past - semanas anteriores
 */
export function weekClose({ ledger = [], plan = {}, weekKey, past = [], todayKey, isWork = () => true }) {
  const p = normalizeWeekPlan(plan);
  const days = weekDays(weekKey);
  const moves = (ledger || []).filter((m) => isSpendingEntry(m) && amt(m) > 0 && days.includes(localDateKey(m.date)));
  if (!moves.length) return null;
  const noted = notedDays(ledger, p);
  const total = round2(sum(moves, amt));
  const big = days.map((k) => {
    const list = moves.filter((m) => localDateKey(m.date) === k && habitOf(m, isWork) === "mercado");
    return { day: k, amount: round2(sum(list, amt)), fergis: list.length > 0 && list.every((m) => m.paidBy === "fergis") };
  }).filter((b) => b.amount >= BIG_BUY);
  const gaps = days.filter((k) => k < todayKey && !noted.has(k));
  const fair = comparableWeeks(past, noted).filter((w) => w.total > 0);
  const typical = fair.length >= 2 ? round2(median(fair.map((w) => w.total))) : null;
  const saved = p.ideas[weekKey];
  const idea = saved?.status === "on" ? { ...HABITS[saved.key], key: saved.key, ...ideaProgress(saved, { ledger, plan: p, weekKey, todayKey, isWork }) } : null;
  return { total, big, rest: round2(total - sum(big, (b) => b.amount)), gaps, typical: gaps.length || todayKey <= days[6] ? null : typical, idea }; // el domingo aún puede sumar gastos
}
