/**
 * commitmentRecurrence.js — ¿A un compromiso le toca este mes?
 * MemoryCarl · Finanzas › Compromisos
 *
 * Mensual (y semanal/quincenal, que se pagan dentro del mes): todos los meses.
 * Trimestral (ej. arbitrios): cada 3 meses contando desde startMonth ("YYYY-MM").
 * Una vez: solo en startMonth (o en el mes en que se creó, si no tiene).
 * Lógica pura, sin estado.
 */

const MK_RE = /^(\d{4})-(\d{2})$/;

/** Meses entre dos "YYYY-MM" (b - a). null si alguno no es válido. */
export function monthsBetween(a, b) {
  const x = MK_RE.exec(String(a || ""));
  const y = MK_RE.exec(String(b || ""));
  if (!x || !y) return null;
  return (Number(y[1]) - Number(x[1])) * 12 + (Number(y[2]) - Number(x[2]));
}

/** Cada cuántos meses se repite (1 = todos). */
export function recurrenceStep(recurrence) {
  return recurrence === "quarterly" ? 3 : 1;
}

/**
 * ¿Toca en monthKey?
 * @param {{ recurrence?: string, startMonth?: string, createdAt?: string }} t
 * @param {string} monthKey "YYYY-MM"
 */
export function commitmentDueInMonth(t, monthKey) {
  const once = t?.recurrence === "once";
  const step = recurrenceStep(t?.recurrence);
  if (step === 1 && !once) return true;
  const start = MK_RE.test(String(t?.startMonth || "")) ? t.startMonth : String(t?.createdAt || "").slice(0, 7);
  const diff = monthsBetween(start, monthKey);
  if (diff == null) return true;
  if (once) return diff === 0;
  return diff >= 0 && diff % step === 0;
}

/** ¿La frecuencia necesita un mes de inicio? */
export const needsStartMonth = (recurrence) => recurrence === "quarterly" || recurrence === "once";

/** Los próximos meses en que toca, desde fromMonth (para mostrarlo en el formulario). */
export function nextDueMonths(t, fromMonth, count = 4) {
  const out = [];
  const m = MK_RE.exec(String(fromMonth || ""));
  if (!m) return out;
  let y = Number(m[1]);
  let mo = Number(m[2]);
  for (let i = 0; i < 36 && out.length < count; i++) {
    const mk = `${y}-${String(mo).padStart(2, "0")}`;
    if (commitmentDueInMonth(t, mk)) out.push(mk);
    mo++;
    if (mo > 12) { mo = 1; y++; }
  }
  return out;
}

export const RECURRENCE_LABELS = { monthly: "mensual", quarterly: "trimestral", weekly: "semanal", bimonthly: "quincenal", once: "una vez" };
