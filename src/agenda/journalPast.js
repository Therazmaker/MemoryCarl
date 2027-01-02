/**
 * journalPast.js — 🕑 Anotar en la 📝 bitácora algo que hiciste antes, y los huecos que conviene rellenar (puro, sin DOM)
 * MemoryCarl
 *
 * No siempre se puede anotar en el momento. Aquí escribes qué hiciste, a qué hora empezó y cuánto duró
 * (o a qué hora terminó), y queda en su lugar del día como si lo hubieras escrito entonces: con su duración,
 * así que también enseña cuánto te toma cada cosa.
 *
 * Huecos: tramos de 1 h o más (hoy y ayer) en los que no hay nada anotado. Para cada uno propone qué pudo ser:
 *  - tu jornada, si cae en tu horario de un día de trabajo y ese día no anotaste trabajo;
 *  - tareas de tu día que tenías a esa hora y siguen sin marcar;
 *  - lo que sueles hacer a esa hora ese tipo de día (semana / finde), según lo que vas anotando.
 */

import { dayKey, minOfDay, parseHM, addDays, dateAt, isOpen, isWorkDay, realMinutes, DEFAULT_SETTINGS } from "./agendaEngine.js";
import { makeEntry, liveJournal, writtenJournal } from "./journalEngine.js";
import {
  isActivity, isWork, assignActivity, tagWorkEntry, learnHabits, dayTypeOf, settingsWithDays, WORK_ACT, SLEEP_MAX_MIN, taskForActivity,
} from "./journalActivity.js";
import { dayGaps } from "./journalLearn.js";

const MIN = 60000;
/** Huecos desde 1 h (el aviso de «llevas 3 h sin anotar» es aparte). */
export const FILL_MIN = 60;
/** Atajos de duración en el formulario (min). */
export const PAST_DURATIONS = [15, 30, 45, 60, 90, 120, 180];

const toMin = (hhmm) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm ?? "").trim());
  return m && +m[1] <= 23 && +m[2] <= 59 ? +m[1] * 60 + +m[2] : null;
};

/**
 * Anota algo que ya pasó.
 * @param {object} d datos de Mi día (journal, activities, tasks, places, checks, settings)
 * @param {{ text, day: "YYYY-MM-DD", start: "HH:MM", end?: "HH:MM", minutes?: number }} p
 *   end antes que start = terminó pasada la medianoche. Sin end ni minutes: queda como un momento (sin duración).
 * @returns {{ e, isNew, end, capped, task } | { error: "empty"|"bad"|"future"|"long" }}
 */
export function addPastEntry(d, p = {}, now = Date.now()) {
  const text = String(p.text || "").trim();
  if (!text) return { error: "empty" };
  const sMin = toMin(p.start);
  if (sMin == null || !/^\d{4}-\d{2}-\d{2}$/.test(String(p.day || ""))) return { error: "bad" };
  const ts = dateAt(p.day, sMin).getTime();
  if (ts > now) return { error: "future" };
  let end = null;
  const eMin = toMin(p.end);
  if (eMin != null) {
    end = dateAt(p.day, eMin).getTime();
    if (end <= ts) end = dateAt(addDays(p.day, 1), eMin).getTime();
  } else if (Number(p.minutes) > 0) end = ts + Math.round(Number(p.minutes)) * MIN;
  if (end != null && end - ts > SLEEP_MAX_MIN * MIN) return { error: "long" };

  const settings = settingsWithDays(d.settings, d.journal || []);
  const e = makeEntry({ text, ts }, d, now);
  if (!e) return { error: "empty" };
  // «Terminé el informe» de 1 h es que estuviste en el informe esa hora
  if (e.kind === "done" && end != null) e.kind = "now";
  tagWorkEntry(e, settings);
  d.journal = d.journal || [];
  const live = liveJournal(d.journal);
  let isNew = false, capped = false;
  if (isActivity(e)) {
    isNew = assignActivity(d, e, now).isNew;
    if (end != null) {
      let cap = Math.min(end, now);
      if (!isWork(e)) {
        // Lo siguiente que anotaste lo cierra (igual que «terminé a las…»)
        const next = live.filter(isActivity).find((x) => x.ts > ts && !x.est); // las ≈ se reacomodan (arrangeDay)
        if (next && next.ts < cap) cap = next.ts;
      }
      capped = cap < end;
      e.endTs = Math.max(ts + MIN, cap);
      e.endSrc = "past";
      // Lo de antes que tenía hora de fin puesta y se encima: termina cuando empezó esto
      const prev = live.filter((x) => isActivity(x) && x.ts < ts && !isWork(x)).pop();
      if (prev && prev.endTs && prev.endTs > ts) { prev.endTs = ts; prev.updatedAt = now; }
    }
  }
  e.past = true;
  d.journal.push(e);
  d.journal.sort((a, b) => a.ts - b.ts);
  const task = isActivity(e) ? taskForActivity(d, e) : null;
  return { e, isNew, end: e.endTs || null, capped, task };
}

/**
 * 🕳️ Huecos para rellenar (hoy y ayer), con lo que pudo ser. No incluye el tramo que sigue abierto hasta ahora
 * (de ese se encarga el aviso «llevas 3 h sin anotar»), ni días sin nada anotado (salvo hoy), ni los que descartaste.
 * @returns {[{ key, day, start, end, guesses: [{ text, emoji, start, end, act?, taskId?, why }] }]} (start/end: min del día)
 */
export function gapsToFill(d = {}, { now = Date.now(), settings = DEFAULT_SETTINGS, minGap = FILL_MIN, max = 3 } = {}) {
  const s = settingsWithDays({ ...DEFAULT_SETTINGS, ...settings }, d.journal || []);
  const today = dayKey(now);
  const nowMin = minOfDay(now);
  const live = writtenJournal(d.journal);
  const dismissed = new Set((d.nudges || []).filter((n) => n && !n.deleted).map((n) => n.key));
  let habits = null;
  const out = [];
  for (const day of [today, addDays(today, -1)]) {
    const onDay = live.filter((e) => dayKey(e.ts) === day);
    if (day !== today && !onDay.length) continue;
    const gaps = dayGaps(d, day, { now, settings: s, minGap }).gaps
      .filter((g) => !(day === today && g.end >= nowMin - 1))
      .reverse();
    for (const g of gaps) {
      const key = `fill:${day}:${g.start}`;
      if (dismissed.has(key)) continue;
      habits ||= learnHabits(d, { now, settings: s });
      out.push({ key, day, start: g.start, end: g.end, guesses: guessGap(d, day, g, { settings: s, habits, onDay, now }) });
      if (out.length >= max) return out;
    }
  }
  return out;
}

/** Qué pudo ser ese hueco (hasta 3 ideas, la más probable primero). */
function guessGap(d, day, g, { settings, habits, onDay }) {
  const ideas = [];
  const len = g.end - g.start;
  const clip = (a, dur) => {
    const st = Math.max(g.start, Math.min(a, g.end - 5));
    return { start: st, end: Math.min(g.end, st + Math.max(5, dur)) };
  };
  // 💼 Tu jornada: día de trabajo, el hueco cae en tu horario y ese día no anotaste trabajo
  const ws = parseHM(settings.workStart, 540), we = parseHM(settings.workEnd, 1080);
  if (isWorkDay(day, settings) && !onDay.some((e) => e.act === WORK_ACT || e.dayOff)) {
    const a = Math.max(g.start, ws), b = Math.min(g.end, we);
    if (b - a >= Math.min(60, len * 0.6)) ideas.push({ text: "Trabajando", emoji: "💼", act: WORK_ACT, start: a, end: b, why: "tu horario" });
  }
  // 📌 Lo que tenías en tu día a esa hora y no marcaste
  for (const t of (d.tasks || []).filter((x) => isOpen(x) && x.plannedAt && (x.accepted || x.fixedAt) && dayKey(x.plannedAt) === day)) {
    const m = minOfDay(Date.parse(t.plannedAt));
    if (m < g.start - 15 || m >= g.end) continue;
    ideas.push({ text: t.text, emoji: t.emoji || "📌", taskId: t.id, ...clip(m, realMinutes(t)), why: "lo tenías en tu día" });
  }
  // 🔁 Lo que sueles hacer a esa hora este tipo de día (y que ese día no anotaste)
  const type = dayTypeOf(day, settings);
  const doneActs = new Set(onDay.map((e) => e.act).filter(Boolean));
  const hs = habits.filter((h) => h.act !== WORK_ACT && h[type] && h[type].share >= 0.3 && !doneActs.has(h.act)
    && h[type].at >= g.start - 30 && h[type].at < g.end)
    .sort((a, b) => b[type].share - a[type].share);
  for (const h of hs) {
    ideas.push({ text: h.label, emoji: h.emoji, act: h.act, ...clip(h[type].at, h[type].dur || 30), why: `${h[type].days} de ${h[type].of} días` });
  }
  return ideas.slice(0, 3);
}
