/**
 * atHome.js — «Ya tengo»: callar «toca comprar» de algo que ya hay en casa (lógica pura)
 * MemoryCarl · Compras
 *
 * Llegó una canasta de Navidad, o alguien lo trajo sin anotarlo. No es una compra: no crea gasto,
 * no toca precios y no cambia cada cuánto se compra. Vuelve a avisar después de lo que suele durar.
 * Se guarda en el registro de comidas (eatenLog), que ya se sincroniza.
 */

import { normalizeLog, daysBetween } from "./eatenLog.js?v=2152";
import { learnRhythm } from "./basketEngine.js?v=2152";

/** Si todavía no se sabe cada cuánto lo compran. */
const NO_RHYTHM_DAYS = 14;

const isoOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const addDays = (iso, n) => { const d = new Date(`${iso}T12:00:00`); d.setDate(d.getDate() + n); return isoOf(d); };

/** La marca de un producto; si se unió con otro, la más nueva de los dos, con los días de ambos. */
function markOf(L, product) {
  const marks = [product.id, ...(product.mergedFrom || []).map((m) => m?.id)].map((id) => L.have[id]).filter((m) => m?.date);
  if (!marks.length) return null;
  const last = marks.reduce((a, b) => ((b.at || 0) > (a.at || 0) ? b : a));
  return { ...last, days: [...new Set(marks.flatMap((m) => m.days || []))].sort() };
}

/** «Ya tengo». `days` recuerda cada vez que se dijo, para no aprender un ritmo falso de esas semanas. */
export function markHave(log, product, { today, now = Date.now() }) {
  const out = normalizeLog(log);
  const days = [...new Set([...(markOf(out, product)?.days || []), today])].slice(-20);
  out.have[product.id] = { date: today, days, at: now };
  return out;
}

/** «Avísame ya»: se acabó antes, o se tocó por error (el mismo día no queda rastro). */
export function clearHave(log, product, { today, now = Date.now() }) {
  const out = normalizeLog(log);
  const m = markOf(out, product);
  if (m) out.have[product.id] = { date: m.date, days: m.days.filter((d) => d !== today), off: true, at: now };
  return out;
}

/**
 * El ritmo de compra sabiendo lo que ya hay en casa.
 * @returns {{ rhythm: Map, home: Map<string, { until: string, days: number }> }}
 *   home = productId → hasta cuándo no se avisa. Solo lo que sigue vigente.
 */
export function rhythmAtHome(purchases, { log = null, products = [], now = new Date() } = {}) {
  const L = normalizeLog(log);
  const today = isoOf(new Date(now));
  const marks = new Map();
  for (const p of products) { const m = p?.id ? markOf(L, p) : null; if (m) marks.set(p.id, m); }
  const rhythm = learnRhythm(purchases, { now, products, had: new Map([...marks].map(([id, m]) => [id, m.days])) });
  const home = new Map();
  for (const [id, m] of marks) {
    const stat = rhythm.get(`p:${id}`);
    // Si después lo compraron, manda el ritmo de siempre
    if (m.off || m.date > today || (stat && stat.lastDate > m.date)) continue;
    const until = addDays(m.date, stat?.intervalDays || NO_RHYTHM_DAYS);
    const days = daysBetween(today, until);
    if (days > 0) home.set(id, { until, days });
    if (stat?.intervalDays && days > stat.dueInDays) {
      stat.dueInDays = days;
      stat.status = days > 0 ? "tienes" : "toca";
    }
    if (stat && days > 0) stat.home = home.get(id);
  }
  return { rhythm, home };
}
