/**
 * journalPlan.js — Lo que Mi día aprende de la 📝 bitácora (puro, sin DOM)
 * MemoryCarl
 *
 * La bitácora no se queda sola: lo que escribes también arma tu día.
 * - 📍 Dónde estás: «en el Metropolitano», «trabajando», «llegué a casa», «a dormir» marcan tu lugar
 *   (igual que tocar el botón), así aprende a qué hora sales, cuánto dura el viaje y tu día de hoy se ve real.
 * - ⏱ Cuánto te toma: si una tarea se cumplió escribiendo la actividad («lavando la ropa»), su tiempo real
 *   es lo que duró esa actividad en la bitácora. Así el planificador calcula mejor tus tiempos.
 * - 🚧 No te pone cosas encima: lo que estás haciendo ahora (hasta lo que suele durar) y lo que sueles hacer
 *   a cierta hora (tus costumbres de ese tipo de día: cocinar a las 7, el gym…) cuentan como ocupado.
 * - 😩 «No pude…»: si fue por energía o por tiempo, esa hora te cuesta; el planificador la evita como
 *   cuando pospones.
 */

import { dayKey, minOfDay, detectPlace, uid } from "./agendaEngine.js";
import { liveJournal } from "./journalEngine.js";
import {
  isActivity, isSleep, isWorkText, isWorkEndText, activitySpans, currentActivity, typicalDurations,
  learnHabits, isHabitFor, dayTypeOf, SLEEP_ACT, WORK_ACT,
} from "./journalActivity.js";

const MIN = 60000;
const norm = (t) => String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const BUS_RE = /\b(?:metropolitano|metro|bus|combi|micro|colectivo|cust[eo]r)\b/;

/** El lugar que dice una entrada de la bitácora (o null). */
export function placeFromEntry(e) {
  if (!e || e.deleted || e.dayOff) return null;
  if (e.kind === "blocked" || e.kind === "distracted") return null;
  if (e.workEnd || isWorkEndText(e.text)) return null; // salir no dice a dónde vas
  const t = norm(e.text);
  if (isActivity(e) && isSleep(e)) return "home";
  const p = detectPlace(e.text);
  if (p) return p;
  if (isActivity(e) && isWorkText(e.text) && !/\b(?:casa|remoto|home)\b/.test(t)) return "work";
  if (isActivity(e) && BUS_RE.test(t)) return "bus";
  return null;
}

/**
 * Pasa a tus lugares lo que dice la bitácora (sin repetir: si ya marcaste ese lugar ±10 min, no lo vuelve a poner).
 * @returns {number} cuántos lugares agregó
 */
export function placesFromJournal(d = {}, { now = Date.now(), days = 45 } = {}) {
  d.places = d.places || [];
  const since = now - days * 86400000;
  const done = new Set(d.places.filter((p) => p && p.jr).map((p) => p.jr));
  let n = 0;
  // Si borraste la entrada, su lugar también se va (queda marcado como borrado para que la nube no lo reviva)
  const gone = new Set((d.journal || []).filter((e) => e && e.deleted).map((e) => e.id));
  for (const p of d.places) {
    if (p && p.jr && !p.deleted && gone.has(p.jr)) { p.deleted = true; p.updatedAt = now; n++; }
  }
  for (const e of liveJournal(d.journal)) {
    if (e.ts < since || e.ts > now || done.has(e.id)) continue;
    if (e.est && e.est.at == null) continue; // hora aproximada (≈): no dice cuándo estabas ahí
    const place = placeFromEntry(e);
    if (!place) continue;
    if (d.places.some((p) => p && !p.deleted && p.place === place && Math.abs(p.ts - e.ts) <= 10 * MIN)) continue;
    d.places.push({ id: uid("pl"), ts: e.ts, place, source: "journal", jr: e.id, updatedAt: now });
    n++;
  }
  if (n) d.places.sort((a, b) => a.ts - b.ts);
  return n;
}

/**
 * Las tareas que cumpliste escribiendo la actividad aprenden su tiempo real de lo que duró en la bitácora
 * (y se corrigen si después cambias a qué hora terminó).
 * @returns {number} cuántas tareas aprendieron
 */
export function taskMinutesFromJournal(d = {}, now = Date.now()) {
  const tasks = Object.fromEntries((d.tasks || []).filter((t) => t && !t.deleted).map((t) => [t.id, t]));
  let n = 0;
  for (const s of activitySpans(d.journal || [], now)) {
    if (s.status !== "ok" || !s.dur || s.work || s.sleep || s.e.est || s.e.endSrc === "est") continue;
    const t = s.e.taskId && tasks[s.e.taskId];
    if (!t || t.status !== "done") continue;
    // Si corriges en la bitácora a qué hora terminó, la tarea se corrige también
    if (t.actualSrc === "journal" && t.actualMinutes === s.dur) continue;
    if (s.dur < 2 || s.dur > 300) continue;
    t.actualMinutes = s.dur;
    t.actualSrc = "journal";
    t.updatedAt = now;
    n++;
  }
  return n;
}

/**
 * Lo que la bitácora dice que ya está ocupado ese día (para que el planificador no te ponga cosas encima):
 * lo que haces ahora (hasta lo que suele durar) y tus costumbres de ese tipo de día a su hora.
 * @returns {[{ kind, title, start, end }]}
 */
export function journalBusy(d = {}, key, { now = Date.now(), settings } = {}) {
  const out = [];
  const today = dayKey(now);
  const nowMin = minOfDay(now);
  if (key === today) {
    const cur = currentActivity(d.journal || [], now);
    if (cur && cur.status === "open" && !cur.work && !cur.sleep && cur.e.act) {
      const typ = typicalDurations(d.journal || [], now)[cur.e.act];
      const left = Math.max(10, (typ?.n >= 2 ? typ.median : 30) - (cur.dur || 0));
      out.push({ kind: "journal-now", title: cur.e.text, start: nowMin, end: Math.min(1440, nowMin + left) });
    }
  }
  if (key < today) return out;
  const t = dayTypeOf(key, settings);
  const doneToday = key === today ? new Set(liveJournal(d.journal).filter((e) => dayKey(e.ts) === today && e.act).map((e) => e.act)) : new Set();
  const asTask = new Set((d.tasks || []).filter((x) => x && !x.deleted && x.source?.startsWith("habit:") && x.plannedAt && dayKey(x.plannedAt) === key).map((x) => x.source.slice(6)));
  for (const h of learnHabits(d, { now, settings })) {
    if (h.act === SLEEP_ACT || h.act === WORK_ACT || !isHabitFor(h, t) || doneToday.has(h.act) || asTask.has(h.act)) continue;
    const start = h[t].at;
    const end = Math.min(1440, start + Math.min(120, h[t].dur || 30));
    if (key === today && end <= nowMin) continue;
    out.push({ kind: "habit", act: h.act, title: h.label, start, end });
  }
  return out;
}

const HOUR_REASONS = { energia: "energia", congele: "energia", abrumo: "energia", animo: "energia", tiempo: "tiempo" };

/** «No pude…» por energía o tiempo, como si fuera «no lo haré» a esa hora (para postponePenalty). */
export function journalFeedback(list = [], now = Date.now()) {
  const since = now - 30 * 86400000;
  return liveJournal(list).filter((e) => e.kind === "blocked" && e.ts >= since && e.ts <= now).map((e) => {
    const reason = (e.reasons || []).map((r) => HOUR_REASONS[r]).find(Boolean) || null;
    return reason ? { ts: e.ts, kind: "skip", reason, from: new Date(e.ts).toISOString() } : null;
  }).filter(Boolean);
}

