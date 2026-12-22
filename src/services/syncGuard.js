/**
 * syncGuard.js — Que una lista vacía en el teléfono no borre la nube
 *
 * La sincronización deduce los borrados por ausencia: lo que ya se había subido y ahora no está
 * en el teléfono, se borra en Supabase. Si la lista local se perdió o aún no se cargó, eso
 * borraba también la copia buena. Si faltan 10 o más de una vez, solo se acepta cuando fue
 * pedido: se escribió BORRAR (massDelete.js) o son neuronas anotadas en el registro de borradas.
 */
import { MASS_DELETE_MIN } from "./massDelete.js";

/**
 * Separa los que faltan en borrados de verdad y ausencias sospechosas.
 * @returns {{ deletes: string[], suspicious: string[] }}
 */
export function splitMissing(missingIds, { confirmed = new Set(), allowMass = false } = {}) {
  if (allowMass) return { deletes: missingIds, suspicious: [] };
  const rest = missingIds.filter((id) => !confirmed.has(String(id)));
  if (rest.length < MASS_DELETE_MIN) return { deletes: missingIds, suspicious: [] };
  return { deletes: missingIds.filter((id) => confirmed.has(String(id))), suspicious: rest };
}

/**
 * Quita de la cola los borrados masivos que dejó una versión anterior. Los que ya pasaron por
 * `splitMissing` llevan `ok` y se respetan (p. ej. varios borrados sueltos hechos sin internet).
 * @param {object} items cola { clave: { t, id, op, ok } }
 * @returns {string[]} tablas en las que se descartaron borrados
 */
export function dropMassDeletes(items, confirmedByTable = {}) {
  const byTable = {};
  for (const [key, it] of Object.entries(items || {})) {
    if (it?.op === "d" && !it.ok && !confirmedByTable[it.t]?.has(String(it.id))) (byTable[it.t] ||= []).push(key);
  }
  const touched = [];
  for (const [table, keys] of Object.entries(byTable)) {
    if (keys.length < MASS_DELETE_MIN) continue;
    for (const key of keys) delete items[key];
    touched.push(table);
  }
  return touched;
}
