/**
 * massDelete.js — Borrar de a uno es libre; borrar 10 o más de una vez pide escribir BORRAR
 *
 * También guarda el permiso que lee la sincronización (dbService.js): sin él, un borrado masivo
 * no llega a la nube. El permiso vale para esas tablas se gasta al usarse una vez y vence a los 2 min.
 */
export const MASS_DELETE_MIN = 10;
export const MASS_DELETE_WORD = "BORRAR";

const ALLOW_MS = 2 * 60 * 1000;
const allowed = new Map(); // tabla → hasta cuándo vale el permiso

export function allowMassDelete(tables = []) {
  for (const t of tables) allowed.set(t, Date.now() + ALLOW_MS);
}

export function isMassDeleteAllowed(table) {
  return Date.now() < (allowed.get(table) || 0);
}

export function consumeMassDelete(table) {
  allowed.delete(table);
}

export function isMassDeleteWord(text) {
  return String(text ?? "").trim().toUpperCase() === MASS_DELETE_WORD;
}

/** Pide la palabra. Devuelve true solo si la escribió bien. */
export function askMassDelete(message, { tables = [] } = {}) {
  if (typeof window === "undefined" || typeof window.prompt !== "function") return false;
  const answer = window.prompt(`${message}\n\nPara confirmar, escribe ${MASS_DELETE_WORD}:`, "");
  if (answer === null) return false;
  if (!isMassDeleteWord(answer)) {
    window.alert?.(`No se borró nada: hay que escribir la palabra ${MASS_DELETE_WORD}.`);
    return false;
  }
  allowMassDelete(tables);
  return true;
}

/** Pregunta normal si son pocos; la palabra si son 10 o más. */
export function confirmDelete(count, message, { tables = [] } = {}) {
  return count >= MASS_DELETE_MIN ? askMassDelete(message, { tables }) : window.confirm(message);
}

/** Cuántos elementos de `current` desaparecen si se reemplaza por `next`. */
export function countRemoved(current = [], next = []) {
  const ids = new Set((next || []).map((x) => String(x?.id)));
  return (current || []).filter((x) => x?.id && !ids.has(String(x.id))).length;
}
