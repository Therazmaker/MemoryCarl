/**
 * journalMe.js — 🧠 «Tú» y la agenda aprenden de la 📝 bitácora, aunque no agendes nada (puro, sin DOM)
 * MemoryCarl
 *
 *  - journalGuess: cuánto te acierto. Para cada día anotado calcula, solo con lo de ANTES de ese día, qué
 *    ibas a hacer y a qué hora, y lo compara con lo que anotaste. No necesita tareas.
 *  - meFacts: tu ritmo, tu trabajo y cómo eres, sacados de lo que anotas.
 *  - workDone: lo que hiciste dentro de tu jornada.
 *  - expectedDay: tu día probable (tus costumbres a su hora) para que la agenda no salga vacía.
 *  - habitHint: si agendas algo que ya sueles hacer, a qué hora te sale.
 *
 * De lo aproximado (≈, journalRecall.js) no se aprende. Nada de esto se guarda: se recalcula.
 */

import { dayKey, dateAt, minOfDay, hm, fmtMin, addDays, DEFAULT_SETTINGS } from "./agendaEngine.js";
import { liveJournal, writtenJournal, similarity } from "./journalEngine.js";
import {
  activitySpans, learnHabits, isHabitFor, dayTypeOf, isActivity, workBlocks, liveActivities, activityKey, SLEEP_ACT, WORK_ACT,
} from "./journalActivity.js";
import { learnedPromptLines } from "./journalLearn.js";

const DAY_MS = 86400000;
const MIN = 60000;
/** Acierto: lo hiciste a esta distancia (min) o menos de la hora que calculé. */
export const GUESS_NEAR = 90;

const median = (xs) => { const a = [...xs].sort((x, y) => x - y); const m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; };
const r5 = (n) => Math.round(n / 5) * 5;
const conf = (n, [b, c] = [4, 8]) => (n >= c ? 3 : n >= b ? 2 : 1);
/** «Cocinar» = «cocinando» (similarity sola no junta las formas del verbo). */
const alike = (a, b) => Math.max(similarity(a, b), similarity(activityKey(a), activityKey(b)));
const loose = (e) => !!e.est || e.endSrc === "est";

/**
 * Cuánto acierto con tu día (últimos 30 días, hasta 14 días con 3+ anotaciones, sin contar hoy).
 * Solo cuenta lo que tocaba en las horas que anotaste: si paraste de anotar, no es un fallo.
 * @returns {{ n: number, good: number, days: number }}
 */
export function journalGuess(d = {}, { now = Date.now(), settings = DEFAULT_SETTINGS } = {}) {
  const live = liveJournal(d.journal).filter((e) => e.ts <= now && now - e.ts <= 60 * DAY_MS);
  const today = dayKey(now);
  const byDay = {};
  for (const e of writtenJournal(live)) (byDay[dayKey(e.ts)] ||= []).push(e);
  const keys = Object.keys(byDay).filter((k) => k < today && k >= addDays(today, -30) && byDay[k].length >= 3).sort().slice(-14);
  let n = 0, good = 0, days = 0;
  for (const k of keys) {
    const from = dateAt(k, 0).getTime();
    const t = dayTypeOf(k, settings);
    const day = byDay[k];
    const a = minOfDay(day[0].ts) - 60, b = minOfDay(day[day.length - 1].ts) + 60;
    const before = { ...d, journal: live.filter((e) => e.ts < from) };
    let any = false;
    for (const h of learnHabits(before, { now: from - 1, settings })) {
      if (h.act === SLEEP_ACT || h.act === WORK_ACT || !isHabitFor(h, t)) continue;
      const at = h[t].at;
      if (at < a || at > b) continue;
      const did = day.filter((e) => isActivity(e) && e.act === h.act);
      if (did.length && did.every((e) => e.est && e.est.at == null)) continue; // lo hiciste, pero no sé a qué hora
      any = true;
      n++;
      if (did.some((e) => !(e.est && e.est.at == null) && Math.abs(minOfDay(e.ts) - at) <= GUESS_NEAR)) good++;
    }
    if (any) days++;
  }
  return { n, good, days };
}

/** A qué hora te duermes y (si la registras en la card de sueño) despiertas. Sin siestas. */
export function sleepTimes(spans = []) {
  const bed = [], wake = [];
  for (const s of spans) {
    if (s.e.act !== SLEEP_ACT || loose(s.e) || s.status !== "ok" || s.dur < 180) continue;
    const m = minOfDay(s.start);
    if (m >= 8 * 60 && m < 19 * 60) continue;
    bed.push(m < 12 * 60 ? m + 1440 : m); // 00:30 va después de 23:30
    if (s.e.endTs) wake.push(minOfDay(s.end));
  }
  return { n: bed.length, bed: bed.length >= 3 ? r5(median(bed)) % 1440 : null, wake: wake.length >= 3 ? r5(median(wake)) : null };
}

/**
 * Lo que la bitácora dice de ti, con la misma forma que autoFacts.
 * `core` = no llega al asistente por otro lado (se le pasa junto a autoFacts).
 * @returns {[{ area: "ritmo"|"trabajo"|"yo", text, confidence, core? }]}
 */
export function meFacts(d = {}, { now = Date.now(), settings = DEFAULT_SETTINGS } = {}) {
  const out = [];
  const since = now - 28 * DAY_MS;
  const spans = activitySpans(d.journal || [], now).filter((s) => s.start >= since);

  const sl = sleepTimes(spans);
  if (sl.bed != null) out.push({ area: "ritmo", core: true, confidence: conf(sl.n), text: `😴 Te duermes ~${hm(sl.bed)}${sl.wake != null ? ` y despiertas ~${hm(sl.wake)}` : ""}` });
  const habits = learnHabits(d, { now, settings }).filter((h) => h.act !== SLEEP_ACT && (isHabitFor(h, "week") || isHabitFor(h, "weekend")));
  for (const h of habits.slice(0, 6)) {
    const parts = [["week", "entre semana"], ["weekend", "los días libres"]].filter(([t]) => isHabitFor(h, t))
      .map(([t, l]) => `${l} ~${hm(h[t].at)} (${h[t].days} de ${h[t].of} días)`);
    out.push({ area: "ritmo", confidence: conf((h.week?.days || 0) + (h.weekend?.days || 0)), text: `${h.emoji} ${h.label}: ${parts.join(", ")}` });
  }

  const blocks = workBlocks(d.journal || [], now).filter((b) => b.start >= since && !loose(b.e));
  if (blocks.length >= 3) {
    // La hora de salida solo cuenta si la dijiste (si no, es la de tu horario)
    const ends = blocks.filter((b) => !b.open && b.end !== b.e.workUntil).map((b) => minOfDay(b.end));
    out.push({ area: "trabajo", core: true, confidence: conf(blocks.length), text: `💼 Empiezas ~${hm(r5(median(blocks.map((b) => minOfDay(b.start)))))}${ends.length >= 3 ? ` y sales ~${hm(r5(median(ends)))}` : ""}` });
  }
  const acts = Object.fromEntries(liveActivities(d).map((a) => [a.id, a]));
  const extra = {}, mins = {};
  for (const s of spans) {
    if (!s.e.act || loose(s.e) || s.work || s.sleep || s.e.act === SLEEP_ACT || s.status !== "ok") continue;
    if (s.sub) { (extra[s.e.act] ||= new Set()).add(dayKey(s.start)); continue; }
    (mins[s.e.act] ||= { min: 0, days: new Set() }).min += s.dur;
    mins[s.e.act].days.add(dayKey(s.start));
  }
  const name = (id) => `${acts[id]?.emoji || "⏺️"} ${acts[id]?.label || id}`;
  const ex = Object.entries(extra).filter(([, v]) => v.size >= 3).sort((a, b) => b[1].size - a[1].size).slice(0, 2);
  for (const [id, v] of ex) out.push({ area: "trabajo", core: true, confidence: conf(v.size), text: `${name(id)}: lo haces durante el trabajo (${v.size} días)` });

  const top = Object.entries(mins).filter(([, v]) => v.days.size >= 3).sort((a, b) => b[1].min - a[1].min)[0];
  if (top) out.push({ area: "yo", core: true, confidence: conf(top[1].days.size), text: `${name(top[0])} es lo que más tiempo te lleva fuera del trabajo: unos ${fmtMin(Math.max(5, r5(top[1].min / top[1].days.size)))} cada día que lo haces` });
  for (const l of learnedPromptLines(d, { now, settings }).slice(0, 4)) out.push({ area: "yo", confidence: 2, text: l.replace(/^- /, "") });
  return out;
}

/** Lo que hiciste en el trabajo según la bitácora (lo anotado dentro de tu jornada), de lo más nuevo a lo más viejo. */
export function workDone(d = {}, now = Date.now(), max = 8) {
  const since = now - 14 * DAY_MS;
  const spans = Object.fromEntries(activitySpans(d.journal || [], now).map((s) => [s.e.id, s]));
  const blocks = workBlocks(d.journal || [], now).filter((b) => b.end >= since);
  return liveJournal(d.journal).filter((e) => e.ts <= now && e.ts >= since
    && (isActivity(e) || e.kind === "done") && e.kind !== "distracted" && !e.workEnd && !e.dayOff && e.act !== WORK_ACT && e.act !== SLEEP_ACT
    && blocks.some((b) => e.ts > b.start && e.ts < b.end))
    .reverse().filter((e, i, xs) => !e.act || xs.findIndex((x) => x.act === e.act) === i) // lo que se repite, solo la última vez
    .slice(0, max)
    .map((e) => ({ ts: e.ts, text: e.text, minutes: !loose(e) && spans[e.id]?.status === "ok" ? spans[e.id].dur : null }));
}

/**
 * Tu día probable: lo que sueles hacer ese tipo de día a su hora y que no está hecho, agendado ni descartado.
 * Hoy, solo lo que todavía puede pasar.
 * @returns {[{ act, label, emoji, start, end, days, of }]}
 */
export function expectedDay(d = {}, key, { now = Date.now(), settings = DEFAULT_SETTINGS, habits = null } = {}) {
  const today = dayKey(now);
  if (key < today) return [];
  const t = dayTypeOf(key, settings);
  const did = new Set(liveJournal(d.journal).filter((e) => e.act && dayKey(e.ts) === key).map((e) => e.act));
  const no = new Set((d.nudges || []).filter((n) => n && !n.deleted).map((n) => n.key));
  const tasks = (d.tasks || []).filter((x) => x && !x.deleted && [x.plannedAt, x.doneAt, x.skippedAt].some((v) => v && dayKey(v) === key));
  return (habits || learnHabits(d, { now, settings }))
    .filter((h) => h.act !== SLEEP_ACT && h.act !== WORK_ACT && isHabitFor(h, t) && !did.has(h.act) && !no.has(`habit:${h.act}:${key}`)
      && !tasks.some((x) => x.source === `habit:${h.act}` || alike(x.text, h.label) >= 0.5))
    .map((h) => ({ act: h.act, label: h.label, emoji: h.emoji, start: h[t].at, end: Math.min(1440, h[t].at + Math.min(120, h[t].dur || 30)), days: h[t].days, of: h[t].of }))
    .filter((h) => key !== today || h.start + 30 >= minOfDay(now))
    .sort((a, b) => a.start - b.start);
}

/** La costumbre que nombra esta tarea y a qué hora te sale ese día, o null. */
export function habitHint(task, key, { habits = [], settings = DEFAULT_SETTINGS } = {}) {
  const t = dayTypeOf(key, settings);
  let best = null, bestS = 0;
  for (const h of habits) {
    if (h.act === SLEEP_ACT || h.act === WORK_ACT || !(h[t]?.days >= 2)) continue;
    const s = task.source === `habit:${h.act}` ? 2 : alike(task.text, h.label);
    if (s >= 0.6 && s > bestS) { best = { act: h.act, at: h[t].at }; bestS = s; }
  }
  return best;
}
