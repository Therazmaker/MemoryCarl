/**
 * closetWork.js
 * Ropa de trabajo: con pocas prendas (p. ej. 2 camisas y 2 pantalones) hay que repetir y lavar entre semana.
 * Arma la rotación de los próximos días laborables: qué ponerte cada día y qué noche lavar,
 * partiendo del estado real del clóset (limpia, puesta, en la canasta, usos desde el último lavado).
 *
 * Config en LS_CLOSET_WORK_KEY = { days: [1..5] (0 = domingo), dryNights: 1, updatedAt }
 */
import { getCategory, maxUsesOf, getDayKey } from "./closetStore.js";

export const LS_CLOSET_WORK_KEY = "memorycarl_v2_closet_work";
export const DEFAULT_WORK_CONFIG = { days: [1, 2, 3, 4, 5], dryNights: 1 };
export const WEEKDAY_SHORT = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
export const WEEKDAY_LONG = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];

export function loadWorkConfig() {
  try {
    const v = JSON.parse(localStorage.getItem(LS_CLOSET_WORK_KEY) || "null");
    if (v && Array.isArray(v.days)) {
      return { ...DEFAULT_WORK_CONFIG, ...v, days: v.days.map(Number).filter(d => d >= 0 && d <= 6) };
    }
  } catch (_e) {}
  return { ...DEFAULT_WORK_CONFIG };
}

export function saveWorkConfig(cfg) {
  const next = {
    days: [...new Set((cfg.days || []).map(Number).filter(d => d >= 0 && d <= 6))].sort(),
    dryNights: Math.max(0, Math.min(3, Number(cfg.dryNights ?? 1))),
    updatedAt: new Date().toISOString()
  };
  try { localStorage.setItem(LS_CLOSET_WORK_KEY, JSON.stringify(next)); } catch (_e) {}
  try {
    if (typeof window !== "undefined" && !window.__mcSuppressSync && window.dbService?.scheduleSync) window.dbService.scheduleSync({ immediate: false });
  } catch (_e) {}
  return next;
}

/** Une la config de la nube con la local: gana la más reciente. */
export function mergeWorkConfigFromCloud(cloud) {
  if (!cloud || !Array.isArray(cloud.days)) return false;
  let local = null;
  try { local = JSON.parse(localStorage.getItem(LS_CLOSET_WORK_KEY) || "null"); } catch (_e) {}
  if (local && String(local.updatedAt || "") >= String(cloud.updatedAt || "")) return false;
  try { localStorage.setItem(LS_CLOSET_WORK_KEY, JSON.stringify(cloud)); } catch (_e) { return false; }
  return true;
}

export function workConfigPayload() {
  try { return JSON.parse(localStorage.getItem(LS_CLOSET_WORK_KEY) || "null"); } catch (_e) { return null; }
}

function addDays(dateKey, n) {
  const d = new Date(`${dateKey}T12:00:00`);
  d.setDate(d.getDate() + n);
  return getDayKey(d);
}

function weekdayOf(dateKey) {
  return new Date(`${dateKey}T12:00:00`).getDay();
}

/** Prendas marcadas para el trabajo, agrupadas por tipo (solo los tipos que se lavan). */
export function workGroups(items) {
  const groups = new Map();
  for (const it of items || []) {
    if (!it.work) continue;
    const cat = getCategory(it.category).id;
    if (!groups.has(cat)) groups.set(cat, []);
    groups.get(cat).push(it);
  }
  return groups;
}

/**
 * Planifica los próximos días laborables.
 * @param {Array} items - prendas del clóset
 * @param {Array} log - historial de uso
 * @param {object} [opts] - { config, todayKey, horizon (días laborables, por defecto 5) }
 * @returns {{ days: Array<{dateKey, weekday, outfit: Array<item>, wornAlready: boolean, short: Array<categoryId>}>,
 *            washes: Array<{dateKey, items: Array<item>}>, hasWork: boolean }}
 *   washes[].dateKey = la noche (o tarde) en que conviene lavar.
 */
export function planWorkRotation(items, log = [], opts = {}) {
  const config = opts.config || loadWorkConfig();
  const todayKey = opts.todayKey || getDayKey();
  const horizon = opts.horizon || 5;
  const dry = Math.max(0, Number(config.dryNights ?? 1));
  const groups = workGroups(items);
  const workDays = new Set(config.days || []);
  if (!groups.size || !workDays.size) return { days: [], washes: [], hasWork: groups.size > 0 };

  const wornToday = new Set(log.filter(l => l.dateKey === todayKey).map(l => l.itemId));
  // Estado simulado de cada prenda de trabajo
  const sim = new Map();
  for (const list of groups.values()) {
    for (const it of list) {
      const max = maxUsesOf(it);
      let uses = Number(it.usesSinceWash) || 0;
      let dirty = it.status === "sucia";
      if (it.status === "usada_hoy" && !wornToday.has(it.id)) {
        // Puesta un día anterior y todavía sin pasar a la canasta
        if (!it.usesSinceWash) uses = 1;
        dirty = max > 0 && uses >= max;
      }
      const lastDay = log.filter(l => l.itemId === it.id).reduce((m, l) => (l.dateKey > m ? l.dateKey : m), "");
      sim.set(it.id, { item: it, max, uses, dirty, dirtyDay: "", readyFrom: todayKey, lastDay });
    }
  }

  const days = [];
  const washes = [];
  const washOn = (nightKey) => {
    let w = washes.find(x => x.dateKey === nightKey);
    if (!w) { w = { dateKey: nightKey, items: [] }; washes.push(w); }
    const readyFrom = addDays(nightKey, Math.max(1, dry));
    for (const s of sim.values()) {
      // Ya que lavas, va todo lo de trabajo que esté sucio
      // Solo lo que ya está sucio esa noche (no lo que se ensucia después)
      if (!s.dirty || String(s.dirtyDay || "") > nightKey) continue;
      if (s.washedFor === nightKey) continue;
      s.dirty = false;
      s.uses = 0;
      s.readyFrom = readyFrom;
      s.washedFor = nightKey;
      if (!w.items.includes(s.item)) w.items.push(s.item);
    }
  };

  let cursor = todayKey;
  let prevWorkDay = "";
  for (let guard = 0; days.length < horizon && guard < 21; guard++, cursor = addDays(cursor, 1)) {
    const wd = weekdayOf(cursor);
    if (!workDays.has(wd)) continue;
    const outfit = [];
    const short = [];
    let wornAlready = false;
    for (const [catId, list] of groups) {
      // Hoy ya te pusiste una prenda de este tipo: esa es la del día
      if (cursor === todayKey) {
        const already = list.find(i => wornToday.has(i.id));
        if (already) { outfit.push(already); wornAlready = true; continue; }
      }
      const pick = () => list
        .map(i => sim.get(i.id))
        .filter(s => !s.dirty && s.readyFrom <= cursor)
        .sort((a, b) => {
          const ra = a.lastDay === prevWorkDay ? 1 : 0;
          const rb = b.lastDay === prevWorkDay ? 1 : 0;
          if (ra !== rb) return ra - rb;               // no repetir la de ayer si hay otra
          if (a.uses !== b.uses) return a.uses - b.uses; // la menos usada desde el lavado
          return String(a.lastDay).localeCompare(String(b.lastDay));
        })[0];
      let s = pick();
      if (!s) {
        // No hay limpia: lavar lo más tarde posible para que esté seca a tiempo
        const night = addDays(cursor, -Math.max(1, dry));
        if (night >= todayKey) {
          washOn(night);
          s = pick();
        }
      }
      if (!s) { short.push(catId); continue; }
      outfit.push(s.item);
    }
    // Se usa lo del día
    for (const it of outfit) {
      const s = sim.get(it.id);
      if (!s) continue;
      if (!(cursor === todayKey && wornToday.has(it.id))) s.uses += 1;
      s.lastDay = cursor;
      if (s.max > 0 && s.uses >= s.max) { s.dirty = true; s.dirtyDay = cursor; }
    }
    days.push({ dateKey: cursor, weekday: wd, outfit, wornAlready, short });
    prevWorkDay = cursor;
  }

  washes.sort((a, b) => a.dateKey.localeCompare(b.dateKey));
  return { days, washes, hasWork: true };
}

/** Texto corto para un día relativo a hoy: "hoy", "mañana", "el jueves". */
export function dayLabel(dateKey, todayKey = getDayKey()) {
  if (dateKey === todayKey) return "hoy";
  if (dateKey === addDays(todayKey, 1)) return "mañana";
  return `el ${WEEKDAY_LONG[weekdayOf(dateKey)]}`;
}
