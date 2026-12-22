/**
 * lossNotice.js — Aviso cuando una lista baja de golpe
 *
 * syncGuard.js ya evita que esa pérdida borre la nube; esto hace que se vea el mismo día, y
 * deja elegir: traerlas de la nube, o confirmar que se borraron a propósito.
 */
import { askMassDelete } from "./massDelete.js";

const BANNER_ID = "mc-loss-notice";
const SNOOZE_KEY = "memorycarl_loss_notice_snooze_v1";
const SNOOZE_MS = 24 * 60 * 60 * 1000;

export function lossText(count, label) {
  return `Faltan ${count} ${label} en este teléfono. No borré nada en la nube.`;
}

function snoozed(table) {
  try { return Date.now() < Number(JSON.parse(localStorage.getItem(SNOOZE_KEY) || "{}")[table] || 0); } catch (_e) { return false; }
}

function snooze(table) {
  try {
    const all = JSON.parse(localStorage.getItem(SNOOZE_KEY) || "{}");
    all[table] = Date.now() + SNOOZE_MS;
    localStorage.setItem(SNOOZE_KEY, JSON.stringify(all));
  } catch (_e) {}
}

/** @param {{ table: string, count: number, label: string, onRecover: Function, onConfirmDelete: Function }} o */
export function showLossNotice({ table, count, label, onRecover, onConfirmDelete }) {
  if (typeof document === "undefined" || !document.body) return false;
  if (document.getElementById(BANNER_ID) || snoozed(table)) return false;

  const box = document.createElement("div");
  box.id = BANNER_ID;
  box.setAttribute("role", "alert");
  box.style.cssText = "position:fixed;left:12px;right:12px;bottom:96px;z-index:10050;max-width:460px;margin:0 auto;padding:14px 16px;border-radius:16px;background:#1e293b;border:1px solid rgba(251,191,36,.45);color:#e2e8f0;font-size:14px;line-height:1.4;box-shadow:0 8px 24px rgba(0,0,0,.45);";
  const text = document.createElement("div");
  text.textContent = lossText(count, label);
  const row = document.createElement("div");
  row.style.cssText = "display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;";
  const button = (name, main, run) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = name;
    b.style.cssText = `min-height:40px;padding:8px 14px;border-radius:10px;font-size:13px;font-weight:700;border:1px solid ${main ? "rgba(52,211,153,.5)" : "rgba(148,163,184,.35)"};background:${main ? "rgba(52,211,153,.18)" : "transparent"};color:${main ? "#34d399" : "#cbd5e1"};`;
    b.addEventListener("click", () => { box.remove(); run(); });
    row.appendChild(b);
  };
  button("Traerlas de la nube", true, onRecover);
  button("Las borré yo", false, () => {
    if (askMassDelete(`¿Borrar también de la nube ${count} ${label}?`, { tables: [table] })) onConfirmDelete();
    else snooze(table);
  });
  button("Ahora no", false, () => snooze(table));
  box.append(text, row);
  document.body.appendChild(box);
  return true;
}
