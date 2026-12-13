/**
 * trackerEngine.js — "📌 Seguimiento" dentro de Mi Día
 * MemoryCarl
 *
 * Cosas que hay que seguir varios días (un antibiótico, regar una planta, revisar un trámite…).
 * Cada vez que las marcas queda la hora; con eso el día aprende cuándo sueles hacerlas
 * y las pone en tu línea de tiempo a esa hora, para que el planificador no meta otra cosa ahí.
 * Si todavía no hay hora habitual (o hoy ya se pasó), les busca un hueco como a una tarea.
 *
 * tracker = { id, text, emoji, minutes, needs, energy, startDay "YYYY-MM-DD", days (0 = sin fin),
 *             logs: [{ id, ts }], status: "active" | "done", createdAt, updatedAt, deleted? }
 *
 * Lógica pura: fechas de día locales (Lima), horas en minutos desde la medianoche local.
 */

import { NEED_IDS, clamp, dayKey, addDays, minOfDay, dateAt, uid, bestSlot, realMinutes } from "./agendaEngine.js";

const DAY_MS = 86400000;
const pad = (n) => String(n).padStart(2, "0");
const hmm = (min) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;

/** Crea un seguimiento limpio. */
export function makeTracker(raw = {}, now = Date.now()) {
  const startDay = /^\d{4}-\d{2}-\d{2}$/.test(String(raw.startDay || "")) ? raw.startDay : dayKey(now);
  return {
    id: raw.id || uid("trk"),
    text: String(raw.text || "").trim().replace(/\s+/g, " ").slice(0, 120) || "Seguimiento",
    emoji: String(raw.emoji || "").trim().slice(0, 4) || "📌",
    minutes: clamp(Math.round(Number(raw.minutes) || 10), 2, 240),
    needs: NEED_IDS.includes(raw.needs) ? raw.needs : "any",
    energy: clamp(Math.round(Number(raw.energy) || 1), 1, 5),
    startDay,
    days: clamp(Math.round(Number(raw.days) || 0), 0, 365),
    logs: [],
    status: "active",
    createdAt: now,
    updatedAt: now,
  };
}

/** Último día del seguimiento ("YYYY-MM-DD") o null si no tiene fin. */
export const trackerEndDay = (t) => (t && t.days > 0 ? addDays(t.startDay, t.days - 1) : null);

/** Día N del seguimiento (1 = el primero). */
export function trackerDayN(t, key) {
  const a = dateAt(t.startDay, 720).getTime();
  const b = dateAt(key, 720).getTime();
  return Math.round((b - a) / DAY_MS) + 1;
}

/** ¿Toca seguirlo ese día? */
export function isTrackerOn(t, key) {
  if (!t || t.deleted || t.status !== "active") return false;
  if (key < t.startDay) return false;
  const end = trackerEndDay(t);
  return !end || key <= end;
}

export const liveLogs = (t) => (Array.isArray(t?.logs) ? t.logs.filter((l) => l && Number.isFinite(l.ts) && !l.deleted) : []);
export const logsOn = (t, key) => liveLogs(t).filter((l) => dayKey(l.ts) === key).sort((a, b) => a.ts - b.ts);

/** Marca que lo hiciste (a ts; por defecto ahora). Dos toques seguidos no cuentan doble. */
export function logTracker(t, ts = Date.now(), now = Date.now()) {
  if (!t) return null;
  t.logs = Array.isArray(t.logs) ? t.logs : [];
  if (liveLogs(t).some((l) => Math.abs(l.ts - ts) < 2 * 60000)) return null;
  const l = { id: uid("tl"), ts };
  t.logs.push(l);
  t.logs.sort((a, b) => a.ts - b.ts);
  if (t.logs.length > 400) t.logs = t.logs.slice(-400);
  t.updatedAt = now;
  return l;
}

export function unlogTracker(t, logId, now = Date.now()) {
  if (!t || !Array.isArray(t.logs)) return false;
  const before = t.logs.length;
  t.logs = t.logs.filter((l) => l && l.id !== logId);
  if (t.logs.length === before) return false;
  t.updatedAt = now;
  return true;
}

const median = (arr) => { const s = [...arr].sort((a, b) => a - b); const i = Math.floor(s.length / 2); return s.length % 2 ? s[i] : Math.round((s[i - 1] + s[i]) / 2); };

/**
 * A qué hora sueles hacerlo: mediana de tus marcas de los últimos 45 días, sin contar el día que se mira.
 * Si hay al menos 2 marcas del mismo día de la semana, usa esas (el sábado puede ser distinto).
 * @returns {{ min: number, n: number, sameDow: boolean, spread: number } | null}
 */
export function usualTime(t, key, now = Date.now()) {
  const since = now - 45 * DAY_MS;
  const logs = liveLogs(t).filter((l) => l.ts >= since && dayKey(l.ts) !== key);
  if (!logs.length) return null;
  // Una marca por día (la primera) para que un día con varias no pese más
  const byDay = {};
  for (const l of logs.sort((a, b) => a.ts - b.ts)) byDay[dayKey(l.ts)] ??= l;
  const firsts = Object.values(byDay);
  const dow = dateAt(key, 720).getDay();
  const same = firsts.filter((l) => new Date(l.ts).getDay() === dow);
  const pick = same.length >= 2 ? same : firsts;
  const mins = pick.map((l) => minOfDay(l.ts));
  const m = Math.round(median(mins) / 5) * 5;
  // Qué tan parejo es: diferencia típica con la mediana
  const spread = median(mins.map((x) => Math.abs(x - m)));
  return { min: clamp(m, 0, 1435), n: pick.length, sameDow: pick === same, spread };
}

/** Hora habitual "confiable": al menos 2 días y sin variar más de ~2 h. */
export const isSteady = (u) => !!u && u.n >= 2 && u.spread <= 120;

/** Como tarea, para buscarle hueco con el planificador. */
export const trackerAsTask = (t, key) => ({
  id: `trk:${t.id}:${key}`, text: t.text, emoji: t.emoji, minutes: t.minutes, energy: t.energy, needs: t.needs,
  scope: "personal", status: "pending", createdAt: t.createdAt || 0,
});

/**
 * Los seguimientos de un día, con su hora:
 * - hecho  → la hora en que lo marcaste
 * - habitual → a la hora que sueles (si todavía no pasó)
 * - propuesto → un hueco libre (sin hora habitual, o hoy ya se te pasó)
 * @returns {Array<{ tracker, start, end, kind: "done"|"usual"|"proposed"|"none", usual, dayN }>}
 */
export function trackerSlots(trackers = [], key, { now = Date.now(), segments = [], curve = [], blocks = [], settings, factor = 1, hourPenalty = {} } = {}) {
  const today = dayKey(now);
  const nowMin = minOfDay(now);
  const out = [];
  const taken = [...blocks];
  const pending = [];
  for (const t of trackers) {
    if (!isTrackerOn(t, key)) continue;
    const dur = realMinutes(t, factor);
    const usual = usualTime(t, key, now);
    const dayN = trackerDayN(t, key);
    const done = logsOn(t, key);
    if (done.length) {
      const start = minOfDay(done[done.length - 1].ts);
      out.push({ tracker: t, start, end: start + dur, kind: "done", usual, dayN, doneAt: done[done.length - 1].ts });
      continue;
    }
    if (key < today) { out.push({ tracker: t, start: null, end: null, kind: "none", usual, dayN }); continue; }
    if (isSteady(usual) && (key > today || usual.min + dur >= nowMin)) {
      const slot = { tracker: t, start: usual.min, end: usual.min + dur, kind: "usual", usual, dayN };
      out.push(slot);
      taken.push({ start: slot.start, end: slot.end });
      continue;
    }
    pending.push({ t, usual, dayN, dur });
  }
  // Los que no tienen hora habitual: el mejor hueco (si hay una hora aproximada, cerca de esa)
  for (const p of pending) {
    const task = trackerAsTask(p.t, key);
    const fromMin = key === today ? nowMin + 5 : 0;
    const near = p.usual && p.usual.min >= fromMin ? p.usual.min : null;
    const pen = { ...hourPenalty };
    if (near != null) for (let h = 0; h < 24; h++) pen[h] = (pen[h] || 0) + Math.abs(h - Math.floor(near / 60)) * 4;
    const slot = segments.length ? bestSlot(task, key, { segments, curve, blocks: taken, settings, factor, fromMin, hourPenalty: pen }) : null;
    if (slot) {
      out.push({ tracker: p.t, start: slot.start, end: slot.start + p.dur, kind: "proposed", usual: p.usual, dayN: p.dayN });
      taken.push({ start: slot.start, end: slot.start + p.dur });
    } else {
      out.push({ tracker: p.t, start: null, end: null, kind: "none", usual: p.usual, dayN: p.dayN });
    }
  }
  return out.sort((a, b) => (a.start ?? 9999) - (b.start ?? 9999));
}

/** Bloques que el planificador de tareas no debe pisar (lo pendiente de seguir ese día). */
export const trackerBusy = (slots = []) => slots
  .filter((s) => s.start != null && (s.kind === "usual" || s.kind === "proposed"))
  .map((s) => ({ kind: "tracker", id: s.tracker.id, title: s.tracker.text, start: s.start, end: s.end }));

/** Últimos n días (para los puntitos): [{ key, done, on }] */
export function trackerHistory(t, endKey, n = 7) {
  return [...Array(n)].map((_, i) => {
    const key = addDays(endKey, i - (n - 1));
    return { key, on: key >= t.startDay && (!trackerEndDay(t) || key <= trackerEndDay(t)), done: logsOn(t, key).length > 0 };
  });
}

/** "Día 3 de 7" · "Día 12" */
export function trackerProgress(t, key) {
  const n = trackerDayN(t, key);
  return t.days > 0 ? `Día ${clamp(n, 1, t.days)} de ${t.days}` : `Día ${Math.max(1, n)}`;
}

/** Texto corto de la hora habitual. */
export function usualLabel(u) {
  if (!u) return "todavía no sé a qué hora lo haces";
  if (u.n < 2) return `la última vez ~${hmm(u.min)}`;
  return `sueles ~${hmm(u.min)}${u.sameDow ? " este día" : ""}${u.spread > 120 ? " (varía mucho)" : ""}`;
}

/** Líneas para el prompt de la IA. */
export function trackerPromptLines(trackers = [], now = Date.now()) {
  const key = dayKey(now);
  return trackers.filter((t) => isTrackerOn(t, key)).slice(0, 15).map((t) => {
    const u = usualTime(t, key, now);
    const done = logsOn(t, key).length > 0;
    return `- ${t.emoji} ${t.text} · ${trackerProgress(t, key).toLowerCase()} · ${u ? usualLabel(u) : "sin hora habitual"} · hoy: ${done ? "hecho" : "pendiente"}`;
  });
}
