/**
 * weekPlanStore.js — Lo que se decide en Semana (state.financeMeta.weekPlan) y cómo se une con la nube
 * MemoryCarl · Finanzas. Aparte de weekPlan.js para que la sincronización no cargue el motor.
 */

const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});

/**
 * { noSpend: {día: {v, at}}, work: {día: {v, at}}, over: {semana: {costumbre: {amount, at}}},
 *   ideas: {semana: {key, status, base, skipped, at}}, never: {costumbre: {v, at}} }
 */
export function normalizeWeekPlan(raw) {
  const r = obj(raw);
  return { noSpend: { ...obj(r.noSpend) }, work: { ...obj(r.work) }, over: { ...obj(r.over) }, ideas: { ...obj(r.ideas) }, never: { ...obj(r.never) } };
}

/** Une lo de este teléfono con lo de la nube: en cada cosa gana lo último que se tocó. */
export function mergeWeekPlan(local, cloud) {
  const a = normalizeWeekPlan(local), b = normalizeWeekPlan(cloud);
  const newest = (x, y) => {
    const out = { ...x };
    for (const [k, v] of Object.entries(y)) if (!out[k] || (Number(v?.at) || 0) > (Number(out[k]?.at) || 0)) out[k] = v;
    return out;
  };
  const over = { ...a.over };
  for (const [wk, v] of Object.entries(b.over)) over[wk] = newest(obj(over[wk]), obj(v));
  return { noSpend: newest(a.noSpend, b.noSpend), work: newest(a.work, b.work), over, ideas: newest(a.ideas, b.ideas), never: newest(a.never, b.never) };
}
