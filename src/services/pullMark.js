/**
 * pullMark.js — Desde cuándo pedir datos a /api/restore.
 *
 * Abrir la app antes bajaba la base de datos entera cada vez (y todo pasa por Vercel, que
 * cobra lo que sale de la función). Ahora se guarda la hora del SERVIDOR de la última
 * descarga y la siguiente pide solo lo escrito desde entonces (`?since=`). La mezcla con lo
 * local solo añade o actualiza, así que recibir menos filas nunca borra nada.
 *
 * Descarga completa cuando:
 *  - se pide a mano (Fusionar nube, Restaurar, Estado en Supabase…),
 *  - es la primera vez en este dispositivo o cambió la URL del servidor,
 *  - pasó una semana desde la última completa (red de seguridad).
 */
export const PULL_MARK_KEY = "memorycarl_pull_mark_v1";
export const FULL_PULL_EVERY_MS = 7 * 24 * 60 * 60 * 1000;
// Margen hacia atrás: escrituras que estaban a medio guardar justo al leer, y relojes del servidor
export const SINCE_MARGIN_MS = 10 * 60 * 1000;

export function readPullMark(storage) {
  try {
    const m = JSON.parse(storage?.getItem(PULL_MARK_KEY) || "null");
    return m && typeof m === "object" ? m : null;
  } catch (_e) {
    return null;
  }
}

export function writePullMark(storage, mark) {
  try {
    if (mark) storage?.setItem(PULL_MARK_KEY, JSON.stringify(mark));
    else storage?.removeItem(PULL_MARK_KEY);
  } catch (_e) {}
}

/** Fecha ISO para `?since=`, o null si toca descarga completa. */
export function sinceForPull(mark, { apiUrl, full = false, now = Date.now() } = {}) {
  if (full || !mark || mark.apiUrl !== apiUrl) return null;
  const sinceMs = Date.parse(mark.since || "");
  const fullAt = Number(mark.fullAt) || 0;
  if (!Number.isFinite(sinceMs) || !fullAt || now - fullAt > FULL_PULL_EVERY_MS) return null;
  return new Date(sinceMs - SINCE_MARGIN_MS).toISOString();
}

export function restoreUrl(apiUrl, since) {
  const base = `${apiUrl}/api/restore`;
  return since ? `${base}?since=${encodeURIComponent(since)}` : base;
}

/**
 * Marca a guardar tras una descarga que se mezcló bien. Si el servidor es viejo (no manda
 * `serverTime`), no se guarda nada y la próxima vez vuelve a ser completa, como antes.
 */
export function nextPullMark(prev, { apiUrl, serverTime, incremental, now = Date.now() } = {}) {
  if (!serverTime || !Number.isFinite(Date.parse(serverTime))) return null;
  const keepFullAt = incremental && prev && prev.apiUrl === apiUrl && Number(prev.fullAt);
  return { apiUrl, since: serverTime, fullAt: keepFullAt ? Number(prev.fullAt) : now };
}
