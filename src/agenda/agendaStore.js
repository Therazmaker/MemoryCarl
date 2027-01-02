/**
 * agendaStore.js — Lo que guarda "Mi Día"
 * MemoryCarl
 *
 * localStorage "memorycarl_agenda_v1" = {
 *   tasks:    [{ id, text, emoji, scope, minutes, energy, needs, due, fixedAt, plannedAt, accepted, steps[], status, actualMinutes?, doneAt?, postponed, updatedAt, deleted? }]
 *   places:   [{ id, ts, place, source: "app" | "chat" | "widget" | "journal", jr?, deleted? }]  ← dónde estabas (de aquí aprende tus horarios)
 *   checks:   [{ id, ts, level 1–5, predicted }]                          ← "¿cómo vas de energía?"
 *   facts:    [{ id, area, text, status: "proposed" | "active" | "rejected", source, ts, updatedAt, deleted? }]
 *   feedback: [{ id, ts, kind: accept|move|postpone|missed|done, taskId, from }]
 *   worklog:  [{ id, ts, text, minutes }]                                 ← lo que hiciste en el trabajo
 *   chat:     [{ id, ts, role: "user" | "carl", text, taskIds? }]
 *   trackers: [{ id, text, emoji, minutes, needs, energy, startDay, days, logs: [{ id, ts }], status, updatedAt, deleted? }]  ← 📌 seguimiento de varios días
 *   journal:  [{ id, ts, text, kind: now|start|done|blocked|distracted, thing, reasons[], note?, place?, energy?, prev?, taskId?, updatedAt, deleted? }]  ← 📝 bitácora
 *   learned:  [{ id, firstSeen, vote: 1 | -1 | 0, updatedAt }]          ← 💡 lo que la bitácora descubrió (NUEVO / 👍 / 👎)
 *   nudges:   [{ id, key, ts, answer: "done" | "no" | "skip", updatedAt }]  ← avisos de la bitácora ya respondidos
 *   activities: [{ id, label, emoji, aliases[], source: "local" | "ia", updatedAt, deleted? }]  ← actividades de la bitácora (Haiku junta «cocinando» = «estoy cocinando»)
 *   spots:    [{ id, name, kind, lat, lng, r, ts, updatedAt, deleted? }]  ← 📍 lugares que le enseñaste en el mapa (src/places)
 *   visits:   [{ id, ts, from, to, lat, lng, acc, spotId?, purchaseId?, dismissed?, updatedAt }]  ← dónde estuviste (ubicación de la APK)
 *   dayMarks: [{ id: "YYYY-MM-DD", like? | label? | none?, ask?, ts, updatedAt, deleted? }]  ← 🧩 Parecidos: qué día fue, dicho por ti (dayGroups.js)
 *   dayTypes: [{ id: "YYYY-MM-DD", name, src: "yo" | "ia", ts, updatedAt }]  ← 🧩 nombre del grupo donde está ese día
 *   settings: { wake, sleep, workStart, workEnd, workDays, commuteMin, walkMin, flexibleWork }
 * }
 * Se sube a Supabase como módulo "agenda" y se une por id al bajar.
 */

import { markAppStateChanged } from "../services/syncOutbox.js";
import { DEFAULT_SETTINGS, mergeById, uid } from "./agendaEngine.js";

export const AGENDA_KEY = "memorycarl_agenda_v1";
const LISTS = ["tasks", "places", "checks", "facts", "feedback", "worklog", "chat", "trackers", "journal", "learned", "nudges", "activities", "spots", "visits", "dayMarks", "dayTypes"];
const LIMITS = { places: 1500, checks: 800, feedback: 1500, worklog: 1500, chat: 300, facts: 300, tasks: 1500, trackers: 200, journal: 4000, learned: 200, nudges: 400, activities: 500, spots: 300, visits: 3000, dayMarks: 1500, dayTypes: 300 };

const empty = () => ({ tasks: [], places: [], checks: [], facts: [], feedback: [], worklog: [], chat: [], trackers: [], journal: [], learned: [], nudges: [], activities: [], spots: [], visits: [], dayMarks: [], dayTypes: [], settings: { ...DEFAULT_SETTINGS }, settingsAt: 0 });

export function loadAgenda() {
  try {
    const v = JSON.parse(localStorage.getItem(AGENDA_KEY) || "null") || {};
    const d = empty();
    for (const k of LISTS) d[k] = Array.isArray(v[k]) ? v[k] : [];
    d.settings = { ...DEFAULT_SETTINGS, ...(v.settings || {}) };
    d.settingsAt = Number(v.settingsAt) || 0;
    return d;
  } catch (_e) {
    return empty();
  }
}

export function saveAgenda(d, { sync = true } = {}) {
  const out = { settings: d.settings, settingsAt: d.settingsAt || 0 };
  for (const k of LISTS) {
    let arr = Array.isArray(d[k]) ? d[k] : [];
    // Lo cerrado hace mucho y lo borrado se recorta primero
    if (arr.length > LIMITS[k]) arr = arr.slice(-LIMITS[k]);
    out[k] = arr;
  }
  try {
    localStorage.setItem(AGENDA_KEY, JSON.stringify(out));
    if (sync) markAppStateChanged();
  } catch (_e) {
    console.warn("[agenda] No se pudo guardar.");
  }
  return out;
}

/** Cambia algo y guarda: update(d => { ... }) */
export function updateAgenda(fn, opts) {
  const d = loadAgenda();
  fn(d);
  return saveAgenda(d, opts);
}

export function addPlace(place, source = "app", ts = Date.now()) {
  return updateAgenda((d) => {
    const last = d.places.filter((p) => p && !p.deleted).pop();
    // Tocar dos veces lo mismo seguido no cuenta doble
    if (last && last.place === place && ts - last.ts < 10 * 60000) return;
    d.places.push({ id: uid("pl"), ts, place, source, updatedAt: ts });
  });
}

export function currentPlace(d = loadAgenda(), now = Date.now()) {
  const today = new Date(now).toDateString();
  const last = [...d.places].reverse().find((p) => p && !p.deleted && new Date(p.ts).toDateString() === today && p.ts <= now);
  return last ? last.place : null;
}

/** Lo que se sube a la nube (nada si está vacío). */
export function agendaPayload() {
  const d = loadAgenda();
  const any = LISTS.some((k) => d[k].length) || d.settingsAt;
  return any ? d : null;
}

/** Une con la copia de la nube. @returns {boolean} si cambió algo */
export function mergeAgendaFromCloud(cloud) {
  if (!cloud || typeof cloud !== "object") return false;
  const d = loadAgenda();
  let changed = false;
  for (const k of LISTS) {
    if (!Array.isArray(cloud[k])) continue;
    const r = mergeById(d[k], cloud[k]);
    if (r.changed) {
      d[k] = r.list.sort((a, b) => (a.ts || a.createdAt || 0) - (b.ts || b.createdAt || 0));
      changed = true;
    }
  }
  if (cloud.settings && (Number(cloud.settingsAt) || 0) > (d.settingsAt || 0)) {
    d.settings = { ...DEFAULT_SETTINGS, ...cloud.settings };
    d.settingsAt = Number(cloud.settingsAt);
    changed = true;
  }
  if (changed) saveAgenda(d, { sync: false });
  return changed;
}
