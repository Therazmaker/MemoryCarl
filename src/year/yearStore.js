/**
 * yearStore.js — Lo que marcas en 📈 Mi año
 * MemoryCarl · Más › Mi año
 *
 * localStorage "memorycarl_year_line_v1" = { days: { "YYYY-MM-DD": { fix, note, f, fnote, updatedAt } } }
 *   fix: 1 | -1  ← corregiste lo que dijo la app        note: lo que la app no sabe de tu día
 *   f:   1 | -1  ← cómo estuvo el día de Fergis         fnote: qué lo hizo así
 * El veredicto de la app no se guarda: se calcula de tus registros (yearEngine.js).
 * Se sube a Supabase como módulo "year_line" y se une por día (gana el más reciente).
 */

import { markAppStateChanged } from "../services/syncOutbox.js";

export const YEAR_KEY = "memorycarl_year_line_v1";

export function loadYear() {
  try {
    const v = JSON.parse(localStorage.getItem(YEAR_KEY) || "null");
    return { days: v?.days && typeof v.days === "object" ? v.days : {} };
  } catch (_e) { return { days: {} }; }
}

export function saveYear(d) {
  try { localStorage.setItem(YEAR_KEY, JSON.stringify({ days: d.days || {} })); return true; }
  catch (_e) { console.warn("[mi año] No se pudo guardar."); return false; }
}

/** Cambia un día. Quitar algo lo deja en null (con fecha), para que la nube no lo devuelva. */
export function setYearDay(iso, patch, now = new Date()) {
  const d = loadYear();
  const cur = { ...(d.days[iso] || {}) };
  for (const k of ["fix", "f"]) if (k in patch) cur[k] = patch[k] === 1 || patch[k] === -1 ? patch[k] : null;
  for (const k of ["note", "fnote"]) if (k in patch) cur[k] = String(patch[k] || "").slice(0, 300);
  cur.updatedAt = now.toISOString();
  d.days[iso] = cur;
  const ok = saveYear(d);
  if (ok) markAppStateChanged();
  return ok;
}

/** Lo que se sube a la nube (null si está vacío: así no pisa la copia buena). */
export function yearPayload() {
  const d = loadYear();
  return Object.keys(d.days).length ? d : null;
}

export function mergeYear(local, cloud) {
  const days = { ...(local?.days || {}) };
  let changed = false;
  for (const [iso, v] of Object.entries(cloud?.days || {})) {
    if (!v || typeof v !== "object") continue;
    if (!days[iso] || String(v.updatedAt || "") > String(days[iso].updatedAt || "")) { days[iso] = v; changed = true; }
  }
  return { days, changed };
}
