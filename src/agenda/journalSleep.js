/**
 * journalSleep.js — 😴 El horario de la card de sueño, en la 📝 bitácora (puro, sin DOM)
 * MemoryCarl
 *
 * Lo que registras en la card de sueño del Home (hora en que te dormiste y despertaste) entra solo a Mi día
 * como «Dormir». Si ya habías escrito «me voy a dormir», no se repite: esa entrada toma las horas de la card.
 *
 * La fecha del registro es la del día en que despiertas («Anoche» = hoy): 23:30–07:00 empezó el día anterior.
 *
 * Entrada: slp (id del registro de sueño), slpAt (horas de la card ya aplicadas: si luego corriges la entrada
 *   en Mi día, se respeta hasta que cambies la card), source: "sleep" si la puso la card, slpWas (cómo estaba
 *   lo que escribiste, para devolverlo si borras el registro), slpGone (se fue porque borraste el registro).
 */

import { addDays, dateAt, dayKey } from "./agendaEngine.js";
import { liveJournal, makeEntry } from "./journalEngine.js";
import { assignActivity, isSleep, SLEEP_MAX_MIN } from "./journalActivity.js";

const MIN = 60000;
/** «Me voy a dormir» hasta 3 h antes de dormirte es esa misma noche. */
const NEAR_MIN = 180;

const toMin = (hhmm) => {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(hhmm ?? "").trim());
  return m && +m[1] <= 23 && +m[2] <= 59 ? +m[1] * 60 + +m[2] : null;
};

/** De un registro de la card a { start, end } en ms, o null si no tiene horas. */
export function sleepSpan(rec) {
  const date = String(rec?.date || "").slice(0, 10);
  const s = toMin(rec?.start), e = toMin(rec?.end);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || s == null || e == null || s === e) return null;
  const end = dateAt(date, e).getTime();
  const start = dateAt(s < e ? date : addDays(date, -1), s).getTime();
  return end - start > SLEEP_MAX_MIN * MIN ? null : { start, end };
}

const recId = (rec) => String(rec.id || `${String(rec.date).slice(0, 10)}_${rec.start}`);

/**
 * Pone en la bitácora lo que dice la card de sueño (últimos `days` días), y lo cambia o quita si cambia la card.
 * @returns {number} cuántas entradas cambió
 */
export function sleepFromLog(d = {}, sleepLog = [], { now = Date.now(), days = 14 } = {}) {
  // Sin registros puede ser que todavía no cargan: no se toca nada
  if (!Array.isArray(sleepLog) || !sleepLog.length) return 0;
  d.journal = d.journal || [];
  let n = 0;
  const touch = (e) => { e.updatedAt = now; n++; };

  const spans = new Map();
  for (const rec of sleepLog) {
    const sp = rec && sleepSpan(rec);
    if (sp) spans.set(recId(rec), sp);
  }

  // Borraste el registro (o le quitaste las horas): se va lo que puso la card y vuelve lo que tú escribiste
  for (const e of d.journal) {
    if (!e || e.deleted || !e.slp || spans.has(e.slp)) continue;
    if (e.source === "sleep") { e.deleted = true; e.slpGone = true; }
    else {
      const was = e.slpWas || {};
      if (was.ts) e.ts = was.ts;
      delete e.endTs; delete e.endSrc;
      if (was.endTs) { e.endTs = was.endTs; e.endSrc = was.endSrc; }
      delete e.slp; delete e.slpAt; delete e.slpWas;
    }
    touch(e);
  }

  for (const [id, { start, end }] of spans) {
    const linked = d.journal.filter((e) => e && e.slp === id);
    let e = linked.find((x) => !x.deleted && x.source !== "sleep") || linked.find((x) => !x.deleted);
    // Dos celulares: la tuya y la de la card para la misma noche → queda la tuya
    for (const x of linked) if (e && x !== e && !x.deleted) { x.deleted = true; touch(x); }
    const at = `${start}-${end}`;
    if (e && e.slpAt === at) continue;
    if (!e) {
      if (end > now || end < now - days * 1440 * MIN) continue;
      const back = linked.find((x) => x.slpGone);
      if (linked.length && !back) continue; // la borraste tú en Mi día
      if (back) { e = back; delete e.deleted; delete e.slpGone; }
      else {
        e = liveJournal(d.journal)
          .filter((x) => isSleep(x) && !x.slp && x.ts >= start - NEAR_MIN * MIN && x.ts < end && !(x.endTs && x.endTs <= start))
          .sort((a, b) => Math.abs(a.ts - start) - Math.abs(b.ts - start))[0];
        if (e) e.slpWas = { ts: e.ts, ...(e.endTs ? { endTs: e.endTs, endSrc: e.endSrc } : {}) };
        else {
          e = makeEntry({ text: "Dormir", kind: "now", ts: start }, d, now);
          e.id = `jr_slp_${id}`; // el mismo en todos tus dispositivos
          e.source = "sleep";
          assignActivity(d, e, now);
          d.journal.push(e);
        }
        e.slp = id;
      }
    }
    e.ts = start;
    e.endTs = end;
    e.endSrc = "sleep";
    e.slpAt = at;
    delete e.durUnknown;
    touch(e);
  }
  if (n) d.journal.sort((a, b) => a.ts - b.ts);
  return n;
}

/** Noches que empezaron el día anterior y terminaron este día (para verlas también el día en que despiertas). */
export const sleepWokeOn = (list, key) => liveJournal(list).filter((e) => e.slp && e.endTs && dayKey(e.endTs) === key && dayKey(e.ts) !== key);
