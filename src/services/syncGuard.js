/**
 * syncGuard.js — Que una lista vacía en el teléfono no borre la nube
 *
 * La sincronización deduce los borrados por ausencia: lo que ya se había subido y ahora no está
 * en el teléfono, se borra en Supabase (y ahí no hay papelera). Si la lista local se perdió o
 * aún no se cargó, eso borraba también la copia buena. Un borrado grande solo se acepta cuando
 * fue pedido: neuronas anotadas en el registro de borradas o «Borrar todo» de Finanzas.
 */
export const MASS_DELETE_MIN = 10;

/** ¿Faltan tantos elementos que parece una pérdida y no algo que la persona borró? */
export function looksLikeLoss(missing, known) {
  return missing >= MASS_DELETE_MIN && missing > known / 2;
}

/**
 * Separa los que faltan en borrados de verdad y ausencias sospechosas.
 * @returns {{ deletes: string[], suspicious: string[] }}
 */
export function splitMissing(missingIds, knownCount, { confirmed = new Set(), allowMass = false } = {}) {
  if (allowMass) return { deletes: missingIds, suspicious: [] };
  const rest = missingIds.filter((id) => !confirmed.has(String(id)));
  if (!looksLikeLoss(rest.length, knownCount)) return { deletes: missingIds, suspicious: [] };
  return { deletes: missingIds.filter((id) => confirmed.has(String(id))), suspicious: rest };
}

/**
 * Quita de la cola los borrados masivos que dejó una versión anterior.
 * @param {object} items cola { clave: { t, id, op } }
 * @param {object} knownByTable huellas { tabla: { id: huella } } de lo que hay en el teléfono
 * @returns {string[]} tablas en las que se descartaron borrados
 */
export function dropMassDeletes(items, knownByTable = {}, confirmedByTable = {}) {
  const byTable = {};
  for (const [key, it] of Object.entries(items || {})) {
    if (it?.op === "d") (byTable[it.t] ||= []).push([key, it]);
  }
  const touched = [];
  for (const [table, list] of Object.entries(byTable)) {
    const confirmed = confirmedByTable[table] || new Set();
    const rest = list.filter(([, it]) => !confirmed.has(String(it.id)));
    const present = Object.keys(knownByTable[table] || {}).length;
    if (!looksLikeLoss(rest.length, rest.length + present)) continue;
    for (const [key] of rest) delete items[key];
    touched.push(table);
  }
  return touched;
}
