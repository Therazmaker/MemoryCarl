/**
 * yearEngine.js — 📈 Mi año: días buenos y malos (puro, sin DOM)
 * MemoryCarl
 *
 * La app decide cada día con lo que registraste: sueño, ánimo, lo que terminaste o no pudiste, escalas 1–10 y gasto.
 * Un día casi sin anotar se promedia con tus últimos días iguales (mismo día de la semana): mueve la línea,
 * pero no se usa para aprender ni para predecir, o la app aprendería de sus propias suposiciones.
 *
 * Día: { iso, v, k, y }  v = cuánto mueve la línea (±1, o el promedio) · y = línea acumulada
 *   k: "n" lo decidió la app · "c" lo corregiste tú · "a" promediado
 */

import { addDays, dateAt, dayKey } from "../agenda/agendaEngine.js";
import { liveJournal } from "../agenda/journalEngine.js";
import { liveActivities, SLEEP_ACT, WORK_ACT } from "../agenda/journalActivity.js";
import { isSpendingEntry, localDateKey, parseLocalDate } from "../finance/weeklyHouseEngine.js";

/** Con menos días anotados no se predice nada. */
export const MIN_DAYS = 30;
/** Un tema tiene que aparecer estos días para decir algo de él. */
export const MIN_TAG = 8;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const avg = (a) => a.reduce((s, n) => s + n, 0) / a.length;
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : 0; };
export const weekday = (iso) => dateAt(iso, 720).getDay();
const isWeekend = (iso) => weekday(iso) % 6 === 0;

/** Junta lo registrado por día. @returns {Map<iso, facts>} */
export function collectFacts({ sleepLog = [], moodDaily = {}, moodScoreOf = () => null, agenda = {}, magic = [], scales = {}, ledger = [], now = Date.now() } = {}) {
  const today = dayKey(now), by = new Map();
  const day = (iso) => {
    if (!ISO.test(iso) || iso > today) return null;
    if (!by.has(iso)) by.set(iso, { sleep: null, moods: [], done: 0, blocked: 0, phone: 0, entries: 0, spend: 0, tags: new Set() });
    return by.get(iso);
  };
  const at = (ts) => { const t = typeof ts === "number" ? ts : Date.parse(ts); return Number.isFinite(t) ? day(dayKey(t)) : null; };

  for (const e of sleepLog) {
    const min = Number(e?.totalMinutes) || 0, f = min > 0 && day(String(e.date || "").slice(0, 10));
    if (f) f.sleep = (f.sleep || 0) + min;
  }
  for (const [iso, raw] of Object.entries(moodDaily || {})) {
    const f = raw && day(iso);
    if (!f) continue;
    for (const m of Array.isArray(raw) ? raw : [raw]) {
      const s = Number(moodScoreOf(m?.spriteId));
      if (s > 0) f.moods.push(s);
      for (const a of m?.activities || []) { const l = m.activityMeta?.[a]?.label; if (l) f.tags.add(l); }
      if (/\bfergis\b/i.test(m?.note || "")) f.tags.add("Con Fergis");
    }
  }
  const acts = new Map(liveActivities(agenda).map((a) => [a.id, a.label]));
  const doneTasks = new Set();
  for (const t of agenda.tasks || []) if (t && !t.deleted && t.status === "done" && t.doneAt) {
    const f = at(t.doneAt);
    if (f) { f.done++; doneTasks.add(t.id); }
  }
  for (const h of magic) if (h && !h.deleted) { const f = at(h.doneAt || h.completedAt || NaN); if (f) f.done++; }
  for (const e of liveJournal(agenda.journal)) {
    if (e.source === "sleep") continue;
    const f = at(e.ts);
    if (!f) continue;
    f.entries++;
    if (e.kind === "done" && !doneTasks.has(e.taskId)) f.done++; // la misma tarea no cuenta dos veces
    if (e.kind === "blocked") f.blocked++;
    if (e.kind === "distracted") f.phone++;
    if (e.act && e.act !== SLEEP_ACT && e.act !== WORK_ACT && e.kind !== "blocked" && acts.get(e.act)) f.tags.add(acts.get(e.act));
    if (/\bfergis\b/i.test(e.text || "")) f.tags.add("Con Fergis");
  }
  for (const [iso, s] of Object.entries(scales?.days || {})) {
    const f = s && Object.keys(s).some((k) => k !== "updatedAt") && day(iso);
    if (f) for (const k of ["energy", "stress", "body"]) if (Number(s[k]) > 0) f[k] = Number(s[k]);
  }
  for (const e of ledger) if (isSpendingEntry(e)) {
    const d = parseLocalDate(e.date);
    const f = !isNaN(d) && day(localDateKey(d));
    if (f) f.spend += Number(e.amount) || 0;
  }
  for (const f of by.values()) { f.mood = f.moods.length ? avg(f.moods) : null; if (f.phone) f.tags.add("Distracciones"); f.tags = [...f.tags]; }
  return by;
}

const sleepText = (m) => { m = Math.round(m); return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60}` : ""}`; };

/** Por qué fue bueno o malo: [{ s, label, short }], s = cuánto pesa (el ánimo que marcaste pesa doble). */
export function reasonsOf(f, usualSpend = 0) {
  const r = [];
  if (!f) return r;
  const add = (s, label, short) => r.push({ s, label, short });
  if (f.sleep != null) { const t = sleepText(f.sleep); add(f.sleep >= 420 ? 1 : f.sleep < 360 ? -1 : 0, `Dormiste ${t}`, `dormiste ${f.sleep < 360 ? "solo " : ""}${t}`); }
  if (f.mood != null) {
    const w = f.mood >= 8 ? "muy bueno" : f.mood >= 6 ? "bueno" : f.mood > 4 ? "regular" : f.mood > 2 ? "bajo" : "por el suelo";
    add(f.mood >= 6 ? 2 : f.mood <= 4 ? -2 : 0, `Ánimo ${w}`, `tu ánimo estuvo ${w}`);
  }
  if (f.done || f.blocked) {
    const cosas = (n) => `${n} ${n === 1 ? "cosa" : "cosas"}`;
    if (f.done > f.blocked) add(1, `Terminaste ${cosas(f.done)}`, `terminaste ${cosas(f.done)}`);
    else if (f.blocked > f.done) add(-1, `No pudiste con ${cosas(f.blocked)}`, `no pudiste con ${cosas(f.blocked)}`);
    else add(0, `Terminaste ${cosas(f.done)} y no pudiste con ${f.blocked}`, "");
  }
  if (f.energy) add(f.energy >= 7 ? 1 : f.energy <= 3 ? -1 : 0, `Energía ${f.energy} de 10`, `tu energía estuvo en ${f.energy}`);
  if (f.stress) add(f.stress >= 7 ? -1 : f.stress <= 3 ? 1 : 0, `Estrés ${f.stress} de 10`, `tu estrés estuvo en ${f.stress}`);
  if (f.body >= 6) add(-1, `Dolor ${f.body} de 10`, `tuviste dolor (${f.body} de 10)`);
  if (usualSpend > 0 && f.spend > usualSpend * 2 && f.spend - usualSpend >= 20) r.push({ s: -1, label: `Gastaste S/ ${Math.round(f.spend)}, más de lo usual`, short: "gastaste más de lo usual", soft: true });
  return r;
}

/** 1, -1 o null si no alcanza para decidir (casi sin anotar, o salió parejo). El gasto solo no decide un día. */
export function verdictOf(reasons) {
  const own = reasons.filter((x) => !x.soft);
  if (own.length < 2 && !own.some((x) => Math.abs(x.s) === 2)) return null;
  const s = reasons.reduce((t, x) => t + x.s, 0);
  return s ? Math.sign(s) : null;
}

/** Todos los días desde tu primer registro hasta hoy, con su veredicto. */
export function judgeDays(facts, store = {}, now = Date.now()) {
  const today = dayKey(now), marks = store.days || {};
  const isos = [...facts.keys(), ...Object.keys(marks).filter((i) => ISO.test(i) && i <= today && (marks[i].fix || marks[i].f))].sort();
  if (!isos.length) return [];
  const out = [], spends = [], sameDay = [[], [], [], [], [], [], []];
  for (let iso = isos[0]; iso <= today; iso = addDays(iso, 1)) {
    const f = facts.get(iso) || null, m = marks[iso] || {};
    const reasons = reasonsOf(f, spends.length >= 10 ? median(spends.slice(-60)) : 0);
    if (f?.spend > 0) spends.push(f.spend);
    const app = verdictOf(reasons), same = sameDay[weekday(iso)].slice(-8);
    const d = { iso, f, reasons, app, fix: m.fix || null, ferg: m.f || 0, same };
    if (m.fix) { d.k = "c"; d.v = m.fix; }
    else if (app) { d.k = "n"; d.v = app; }
    else { d.k = "a"; d.v = iso === today || !same.length ? 0 : avg(same); }
    if (d.k !== "a") sameDay[weekday(iso)].push(d.v);
    out.push(d);
  }
  return out;
}

/** La línea de un año, para ti y para Fergis. Empieza en tu primer registro si fue a mitad de año. */
export function yearLine(days, year) {
  let y = 0, fy = 0;
  return days.filter((d) => d.iso.startsWith(`${year}-`)).map((d) => ({ ...d, y: (y += d.v), fy: (fy += d.ferg) }));
}

export const yearsOf = (days) => [...new Set(days.map((d) => +d.iso.slice(0, 4)))];

/** Días de los que sí se aprende: los anotados de los 365 que terminan en `end`. */
export function learnPool(days, end) {
  const from = addDays(end, -364);
  return days.filter((d) => d.k !== "a" && d.iso >= from && d.iso <= end);
}

const good = (a) => a.filter((d) => d.v > 0).length;
/** % de buenos, acercado a 50 % cuando hay pocos días. */
export const rate = (a) => (good(a) + 2) / (a.length + 4);

/** Qué hay en tus días buenos y malos: [{ tag, n, good }], del mejor al peor. */
export function tagStats(pool) {
  const m = new Map();
  for (const d of pool) for (const t of d.f?.tags || []) { const c = m.get(t) || { tag: t, n: 0, good: 0 }; c.n++; if (d.v > 0) c.good++; m.set(t, c); }
  const a = [...m.values()].filter((t) => t.n >= MIN_TAG).sort((x, y) => y.good / y.n - x.good / x.n);
  return a.length > 10 ? [...a.slice(0, 5), ...a.slice(-5)] : a;
}

/** Lo que puedes mover mañana. has: sí / no / null si ese día no se sabe. */
export function leversOf(pool) {
  const list = [
    { id: "sleep", label: "Dormir 7 horas o más", has: (d) => (d.f?.sleep == null ? null : d.f.sleep >= 420) },
    { id: "done", label: "Terminar algo que quieres", has: (d) => (!d.f || (!d.f.done && !d.f.blocked) ? null : d.f.done > d.f.blocked) },
    { id: "phone", label: "Un día sin distracciones", has: (d) => (!d.f ? null : d.f.phone ? false : d.f.entries >= 3 ? true : null) },
  ];
  const best = tagStats(pool)[0];
  if (best && best.tag !== "Distracciones" && best.good / best.n > good(pool) / pool.length + 0.1) list.push({ id: `tag:${best.tag}`, label: best.tag, has: (d) => !!d.f?.tags.includes(best.tag) });
  return list.map((l) => {
    const yes = pool.filter((d) => l.has(d) === true), no = pool.filter((d) => l.has(d) === false);
    return { ...l, yes: rate(yes), no: rate(no), ok: yes.length >= MIN_TAG && no.length >= MIN_TAG };
  }).filter((l) => l.ok);
}

/** Probabilidad de que mañana sea bueno; con `on` (ids), según los días en que hiciste todo eso. */
export function forecast(pool, tomorrow, on = []) {
  if (pool.length < MIN_DAYS) return null;
  const chosen = leversOf(pool).filter((l) => on.includes(l.id));
  const set = chosen.length ? pool.filter((d) => chosen.every((l) => l.has(d) === true)) : pool.filter((d) => isWeekend(d.iso) === isWeekend(tomorrow));
  return { p: rate(set), n: set.length, good: good(set), levers: chosen.length, weekend: isWeekend(tomorrow) };
}

/** ¿Le habría atinado? Cada día se predice solo con los anteriores, sabiendo cómo dormiste. */
export function backtest(pool) {
  const c = { true: [0, 0], false: [0, 0] };
  let seen = 0, n = 0, hit = 0, always = 0;
  for (const d of pool) {
    if (d.f?.sleep == null) continue;
    const k = c[d.f.sleep >= 420];
    if (seen >= MIN_DAYS) { n++; if (((k[1] + 2) / (k[0] + 4) >= 0.5) === d.v > 0) hit++; if (d.v > 0) always++; }
    seen++; k[0]++; if (d.v > 0) k[1]++;
  }
  return n >= 10 ? { n, hit, always } : null;
}

/** Cómo cerraría el año: si sigues igual (con margen de 8 de cada 10 veces) y con un día por semana de malo a bueno. */
export function project(pool, y0, today) {
  const end = `${today.slice(0, 4)}-12-31`;
  const n = Math.round((dateAt(end, 720) - dateAt(today, 720)) / 86400000);
  if (pool.length < MIN_DAYS || n < 1) return null;
  const m = avg(pool.map((d) => d.v)), mid = y0 + m * n, e = 1.28 * Math.sqrt(n * (1 - m * m));
  return { n, mid, lo: Math.max(y0 - n, mid - e), hi: Math.min(y0 + n, mid + e), up: Math.min(y0 + n, mid + 2 * Math.floor(n / 7)) };
}

/** Saldo de cada mes: [{ m, v }] */
export function monthTotals(line, key = "v") {
  const by = new Map();
  for (const d of line) { const m = +d.iso.slice(5, 7) - 1; by.set(m, (by.get(m) || 0) + d[key]); }
  return [...by].map(([m, v]) => ({ m, v }));
}
