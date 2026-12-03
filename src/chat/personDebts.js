/**
 * personDebts.js — Deuda activa de una persona, cruzando Finanzas con el directorio.
 * Solo lectura: no toca el libro de deudas.
 *
 *  - memorycarl_debt_ledger (getActiveDebts): balance > 0 = te debe, < 0 = le debes.
 *  - state.financeDebts tipo "person_loan" activos: préstamos que el usuario RECIBIÓ → le debes.
 */

import { getActiveDebts } from "../finance/finance_debt_tracker.js";
import { normName, namesOf } from "./peopleDirectory.js";

const money = (n) => `S/ ${Math.abs(Number(n) || 0).toFixed(2)}`;

function personKeys(person) {
  return namesOf(person).map(normName).filter((k) => k.length >= 2);
}

/** ¿El texto (nombre de un préstamo) nombra a la persona como palabra completa? */
function textNamesPerson(text, keys) {
  const t = ` ${normName(text).replace(/[^\p{L}\p{N}]+/gu, " ")} `;
  return keys.some((k) => k.length >= 3 && t.includes(` ${k} `));
}

function defaultLoans() {
  try {
    const st = typeof window !== "undefined" ? window.state : null;
    return Array.isArray(st?.financeDebts) ? st.financeDebts : [];
  } catch (_) { return []; }
}

/**
 * @param {object} person persona del directorio
 * @param {{ debts?: Array, loans?: Array }} [opts] para tests; por defecto lee Finanzas
 * @returns {null | { balance: number, label: string, openedAt?: string, source: "libro"|"prestamo" }}
 */
export function personDebtSummary(person, opts = {}) {
  if (!person || person.deleted) return null;
  const keys = personKeys(person);
  if (!keys.length) return null;

  let debts;
  try { debts = opts.debts || getActiveDebts(); } catch (_) { debts = []; }
  const hit = (debts || []).find((d) => d && Math.abs(Number(d.balance) || 0) > 1 && keys.includes(normName(d.person)));
  if (hit) {
    const b = Number(hit.balance);
    return { balance: b, label: b > 0 ? `te debe ${money(b)}` : `le debes ${money(b)}`, ...(hit.openedAt ? { openedAt: String(hit.openedAt).slice(0, 10) } : {}), source: "libro" };
  }

  // Préstamos rápidos recibidos (solo si el libro no la tiene, para no duplicar)
  const loans = (opts.loans || defaultLoans()).filter((d) => d && d.type === "person_loan"
    && String(d.status || "active") === "active" && Math.abs(Number(d.balance) || 0) > 1
    && textNamesPerson(d.name || "", keys));
  if (!loans.length) return null;
  const total = loans.reduce((s, d) => s + Math.abs(Number(d.balance) || 0), 0);
  const openedAt = loans.map((d) => String(d.createdAt || "").slice(0, 10)).filter(Boolean).sort()[0];
  return { balance: -total, label: `le debes ${money(total)}`, ...(openedAt ? { openedAt } : {}), source: "prestamo" };
}

/** Línea para el bloque de bitácora de Carl (o "" si no hay deuda). */
export function personDebtLine(person, opts = {}) {
  const d = personDebtSummary(person, opts);
  if (!d) return "";
  return `💰 Deuda activa registrada en Finanzas (solo lectura): ${d.label}${d.openedAt ? ` (desde ${d.openedAt})` : ""}. Menciónala solo si el usuario habla de dinero, favores o promesas con esta persona.`;
}
