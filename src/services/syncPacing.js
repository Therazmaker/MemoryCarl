/**
 * syncPacing.js — Que la sincronización no se coma el servidor
 *
 * Dos frenos, porque Vercel cobra cada envío:
 *  1. Módulos (app_modules: NeuroChat "Ahora", compras, TDHA…) se suben ENTEROS. Antes cada
 *     cambio mínimo (un mensaje, un producto) reenviaba todo el módulo. Ahora cada módulo se
 *     sube como mucho cada 5 min; al pasar la app a segundo plano, cada 1 min; a mano, al momento.
 *  2. Si una tabla falla (servidor caído, error de Supabase), antes se reintentaba con cada
 *     guardado de la app. Ahora espera 30 s, 1 min, 2 min… hasta 30 min. Se reinicia al salir
 *     bien, al volver internet o al pedirlo a mano.
 * Nada se pierde: lo que espera sigue en la cola y sale en cuanto toca.
 */
export const PACING_KEY = "memorycarl_sync_pacing_v1";
export const MODULE_EVERY_MS = 5 * 60 * 1000;
export const MODULE_EVERY_URGENT_MS = 60 * 1000;
export const BACKOFF_FIRST_MS = 30 * 1000;
export const BACKOFF_MAX_MS = 30 * 60 * 1000;
const ALL = "*"; // fallo general (sin internet, clave incorrecta…)

export function emptyPacing() {
  return { modules: {}, fails: {} };
}

export function readPacing(storage) {
  try {
    const p = JSON.parse(storage?.getItem(PACING_KEY) || "null");
    if (p && typeof p === "object") return { modules: p.modules || {}, fails: p.fails || {} };
  } catch (_e) {}
  return emptyPacing();
}

export function writePacing(storage, pacing) {
  try { storage?.setItem(PACING_KEY, JSON.stringify(pacing)); } catch (_e) {}
}

/** Cuándo puede salir este elemento de la cola (ms). 0 = ya. */
export function dueAt(item, pacing, { urgent = false } = {}) {
  if (!item) return 0;
  let at = 0;
  const failAll = pacing.fails[ALL];
  if (failAll) at = Math.max(at, Number(failAll.until) || 0);
  const failTable = pacing.fails[item.t];
  if (failTable) at = Math.max(at, Number(failTable.until) || 0);
  if (item.t === "app_modules") {
    const last = Number(pacing.modules[item.id]) || 0;
    if (last) at = Math.max(at, last + (urgent ? MODULE_EVERY_URGENT_MS : MODULE_EVERY_MS));
  }
  return at;
}

/**
 * Separa la cola en lo que sale ahora y lo que espera.
 * `bypass` (a mano / subir todo): sale todo ya.
 * @returns {{ ready: Array, waiting: number, nextAt: number }}
 */
export function splitQueue(entries, pacing, { now = Date.now(), urgent = false, bypass = false } = {}) {
  if (bypass) return { ready: entries, waiting: 0, nextAt: 0 };
  const ready = [];
  let waiting = 0;
  let nextAt = 0;
  for (const entry of entries) {
    const at = dueAt(entry[1], pacing, { urgent });
    if (at <= now) ready.push(entry);
    else {
      waiting++;
      nextAt = nextAt ? Math.min(nextAt, at) : at;
    }
  }
  return { ready, waiting, nextAt };
}

export function noteModuleSent(pacing, id, now = Date.now()) {
  pacing.modules[String(id)] = now;
  return pacing;
}

export function noteFailure(pacing, table = ALL, now = Date.now()) {
  const prev = pacing.fails[table];
  const n = (prev?.n || 0) + 1;
  const wait = Math.min(BACKOFF_MAX_MS, BACKOFF_FIRST_MS * 2 ** (n - 1));
  pacing.fails[table] = { n, until: now + wait };
  return pacing;
}

export function noteSuccess(pacing, table) {
  delete pacing.fails[table];
  delete pacing.fails[ALL];
  return pacing;
}

export function clearFailures(pacing) {
  pacing.fails = {};
  return pacing;
}
