/**
 * personThemes.js — 🔁 Temas que se repiten con una persona.
 *
 * Cada persona puede tener temas: [{ id, label, icon, createdAt }]. Los momentos de su
 * línea de tiempo pueden llevar `themeId`. Así se ve qué vuelve a salir ("💰 Dinero y
 * responsabilidades, 3 veces este mes") y se puede resolver con Carl con todo el contexto.
 *
 * Este módulo solo lee el directorio; las estadísticas reciben la bitácora como parámetro
 * (así entityLog puede importarlo sin ciclos).
 */

import { loadPeople, savePeople, normName } from "./peopleDirectory.js";
import { todayLocalStr } from "./lifeDates.js";

export const MAX_THEMES = 16;
export const SOLVE_MIN_TIMES = 3;   // veces en SOLVE_WINDOW_DAYS para sugerir 🧭
export const SOLVE_WINDOW_DAYS = 30;

const clip = (s, n) => String(s ?? "").trim().replace(/\s+/g, " ").slice(0, n);
const dayMs = 86400000;
const toUtc = (d) => { const [y, m, dd] = String(d).split("-").map(Number); return Date.UTC(y, m - 1, dd); };
const daysFrom = (a, b) => Math.round((toUtc(b) - toUtc(a)) / dayMs);

const STOP = new Set(["el", "la", "los", "las", "de", "del", "y", "e", "o", "u", "con", "en", "por", "para", "su", "sus", "mi", "mis", "un", "una", "al", "a", "que", "lo", "tema", "temas"]);
/** Palabras con sinónimos frecuentes (todas van a la misma raíz). */
const SYNONYMS = { plata: "diner", dinero: "diner", pasta: "diner", lucas: "diner", cuentas: "diner", gastos: "diner", gasto: "diner", pagos: "diner", pago: "diner", finanzas: "diner", deudas: "diner", deuda: "diner", plat: "diner", casa: "casa", hogar: "casa", depa: "casa", departamento: "casa", familia: "famil", suegra: "famil", suegros: "famil", mama: "famil", papa: "famil" };

/** Raíces de un tema (para agrupar "la plata" con "Dinero y responsabilidades"). */
export function themeRoots(label) {
  return normName(label).replace(/[^a-z0-9ñ ]+/g, " ").split(/\s+/)
    .filter((w) => w && !STOP.has(w))
    .map((w) => SYNONYMS[w] || w.slice(0, 5));
}

/** ¿Es el mismo tema? Igual, uno dentro del otro o comparten la mayoría de raíces. */
export function sameTheme(a, b) {
  const na = normName(a), nb = normName(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  const ra = new Set(themeRoots(a)), rb = new Set(themeRoots(b));
  if (!ra.size || !rb.size) return false;
  let common = 0;
  for (const r of ra) if (rb.has(r)) common++;
  return common > 0 && common / Math.min(ra.size, rb.size) >= 0.5;
}

/** Emoji por defecto según de qué va el tema. */
export function guessThemeIcon(label) {
  const r = themeRoots(label).join(" ");
  const n = normName(label);
  if (/diner/.test(r) || /responsab|ahorr|sueldo|presupuesto/.test(n)) return "💰";
  if (/casa/.test(r) || /tarea|limpi|cocin|orden/.test(n)) return "🏠";
  if (/famil/.test(r) || /herman|hij/.test(n)) return "👪";
  if (/trabaj|chamba|jefe|ofici/.test(n)) return "💼";
  if (/celos|confian|infiel/.test(n)) return "🫣";
  if (/tiempo|juntos|salir|planes|viaj/.test(n)) return "⏳";
  if (/salud|medic|dormir|sueno|ansie/.test(n)) return "🩺";
  if (/sexo|intim|carin|afecto/.test(n)) return "💞";
  if (/futuro|boda|hijos|mudar/.test(n)) return "🔮";
  if (/comunic|discut|pelea|grit/.test(n)) return "🗯";
  return "🔁";
}

const newId = () => `th_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

export function themesOf(p) {
  return (Array.isArray(p?.themes) ? p.themes : []).filter((t) => t && t.id && t.label);
}

/** El tema de esa persona que se parece a `label`, o null. */
export function findTheme(p, label) {
  const l = clip(label, 60);
  if (!l) return null;
  const list = themesOf(p);
  return list.find((t) => normName(t.label) === normName(l)) || list.find((t) => sameTheme(t.label, l)) || null;
}

export function themeById(p, id) {
  return id ? themesOf(p).find((t) => t.id === id) || null : null;
}

/**
 * Devuelve el tema (lo crea si no existe uno parecido). Con opts.list no guarda.
 * @returns {{ theme: object, created: boolean }|null}
 */
export function ensurePersonTheme(personId, { label = "", icon = "" } = {}, opts = {}) {
  const l = clip(label, 48);
  if (!personId || l.length < 2) return null;
  const list = opts.list || loadPeople();
  const p = list.find((x) => x.id === personId && !x.deleted);
  if (!p) return null;
  const found = findTheme(p, l);
  if (found) return { theme: found, created: false };
  const theme = { id: newId(), label: l.charAt(0).toUpperCase() + l.slice(1), icon: clip(icon, 4) || guessThemeIcon(l), createdAt: new Date().toISOString() };
  p.themes = [...themesOf(p), theme].slice(-MAX_THEMES);
  p.updatedAt = new Date().toISOString();
  if (!opts.list) savePeople(list);
  return { theme, created: true };
}

/** Quita un tema de la persona (los momentos quedan, sin tema). */
export function removePersonTheme(personId, themeId) {
  const list = loadPeople();
  const p = list.find((x) => x.id === personId);
  if (!p) return false;
  const before = themesOf(p).length;
  p.themes = themesOf(p).filter((t) => t.id !== themeId);
  if (!p.themes.length) delete p.themes;
  if (themesOf(p).length === before) return false;
  savePeople(list);
  return true;
}

/** Une los temas de dos personas (fusión): devuelve la lista y cómo cambian los ids. */
export function mergeThemeLists(into = [], from = []) {
  const out = [...(into || [])];
  const remap = {};
  for (const t of from || []) {
    if (!t?.id) continue;
    const same = out.find((x) => x.id === t.id) || out.find((x) => sameTheme(x.label, t.label));
    if (same) { if (same.id !== t.id) remap[t.id] = same.id; continue; }
    out.push(t);
  }
  return { themes: out.slice(-MAX_THEMES), remap };
}

/* ─────────── Estadísticas ─────────── */

const personEntries = (personId, logList) => (logList || []).filter((e) => e && !e.deleted && (e.entityKey === `person:${personId}` || (e.withKeys || []).includes(`person:${personId}`)));

/**
 * Por tema: cuántas veces en los últimos 30 días, en total, la última fecha y lo abierto.
 * Ordenado por lo más reciente. Solo temas con algún momento.
 */
export function themeStats(p, logList = [], today = todayLocalStr()) {
  const entries = personEntries(p?.id, logList);
  const out = [];
  for (const t of themesOf(p)) {
    const mine = entries.filter((e) => e.themeId === t.id).sort((a, b) => b.date.localeCompare(a.date));
    if (!mine.length) continue;
    const recent = mine.filter((e) => { const d = daysFrom(e.date, today); return d >= 0 && d < SOLVE_WINDOW_DAYS; });
    out.push({
      theme: t,
      entries: mine,
      total: mine.length,
      recent: recent.length,
      last: mine[0].date,
      open: mine.filter((e) => e.status === "open").length,
    });
  }
  return out.sort((a, b) => b.last.localeCompare(a.last) || b.total - a.total);
}

/** Cuántas veces salió ese tema en los últimos 30 días (sin contar lo que todavía no se guarda). */
export function themeRecentCount(p, themeId, logList = [], today = todayLocalStr()) {
  if (!themeId) return 0;
  return personEntries(p?.id, logList).filter((e) => e.themeId === themeId && daysFrom(e.date, today) >= 0 && daysFrom(e.date, today) < SOLVE_WINDOW_DAYS).length;
}

/** 🧭 El tema que más se repite (≥3 veces en 30 días), para proponer resolverlo con Carl. */
export function solveSuggestion(p, logList = [], today = todayLocalStr()) {
  const st = themeStats(p, logList, today).filter((s) => s.recent >= SOLVE_MIN_TIMES);
  if (!st.length) return null;
  st.sort((a, b) => b.recent - a.recent || b.last.localeCompare(a.last));
  return st[0];
}

/** "1.ª", "2.ª", "3.ª"… */
export const ordinal = (n) => `${n}.ª`;

/** Línea para Carl (chat) con los temas que se repiten con esa persona, o "". */
export function themesPromptLine(p, logList = [], today = todayLocalStr()) {
  const st = themeStats(p, logList, today).slice(0, 4);
  if (!st.length) return "";
  return `Temas que se repiten con ${p.name}: ${st.map((s) => `${s.theme.icon} ${s.theme.label} (${s.recent ? `${s.recent} en 30 días` : `${s.total} en total`}, último ${s.last}${s.open ? `, ${s.open} abierto${s.open === 1 ? "" : "s"}` : ""})`).join("; ")}.`;
}

/**
 * El mensaje con el que se empieza a resolver un tema en el chat: Carl recibe lo que pasó
 * cada vez (con fecha), lo que quedó abierto y lo que el usuario pensó.
 */
export function solveBrief(p, stat, today = todayLocalStr()) {
  if (!p || !stat) return "";
  const lines = stat.entries.slice(0, 8).map((e) => `- ${e.date}: ${clip(e.what, 160)}${e.meaning ? ` (lo que sentí/pensé: ${clip(e.meaning, 140)})` : ""}${e.status === "open" ? " [sigue abierto]" : ""}`);
  const n = stat.recent || stat.total;
  return `Quiero resolver con calma un tema que se repite con ${p.name}: ${stat.theme.icon} ${stat.theme.label}. Salió ${n} ${n === 1 ? "vez" : "veces"}${stat.recent ? " en el último mes" : ""}:\n${lines.join("\n")}\n¿Me ayudas a verlo y a pensar qué hacer distinto?`;
}
