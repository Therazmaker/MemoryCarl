/**
 * weeklyHouseEngine.js — Motor de la Semana de Casa
 * MemoryCarl · Finanzas
 *
 * Agrega gastos e ítems de canasta por semana ISO (lunes–domingo),
 * clasifica cada ítem en dimensiones de persona (tú / fergis / casa)
 * y tipo de gasto (desayuno / almuerzo / cena / mercado / transporte / mascota / otro),
 * con clasificación local primero y haiku como fallback para cosas no reconocidas.
 */

import { classifyProductName } from "../shopping/productGroups.js";
import { WEEK_PICKS } from "./weekPicks.js";
import { STREET_CATEGORY, mealTypeOf } from "./streetFood.js";
import { movementItemLines } from "./purchaseChat.js";
import { claudeCallParams, claudeReplyText } from "../services/claudeModels.js";
import { getClaudeSettings } from "../services/claudeClient.js";

const ANTHROPIC_API_URL = "https://api.anthropic.com/v1/messages";

// ─── Local date helpers ───────────────────────────────────────────────────────
// Las fechas son de la hora local del usuario (p. ej. Lima, UTC-5). Nunca usar
// toISOString() para sacar el día: en UTC, después de las 19:00 ya es "mañana".

/** "YYYY-MM-DD" del día local de una fecha. */
export function localDateKey(date) {
  const d = date instanceof Date ? date : parseLocalDate(date);
  if (!d || isNaN(d)) return "";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** "YYYY-MM-DDTHH:MM:00" en hora local (sin Z), para guardar fechas. */
export function localDateTimeStr(date) {
  const d = date instanceof Date ? date : parseLocalDate(date);
  if (!d || isNaN(d)) return "";
  return `${localDateKey(d)}T${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:00`;
}

/**
 * Lee una fecha guardada. Un "YYYY-MM-DD" suelto es un día local (new Date() lo
 * leería como medianoche UTC, que en Lima cae en el día anterior).
 */
export function parseLocalDate(v) {
  if (v instanceof Date) return v;
  const s = String(v || "");
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return new Date(s);
}

// ─── ISO week helpers ─────────────────────────────────────────────────────────

/** Returns "YYYY-WNN" for a date string or Date. */
export function isoWeekKey(date) {
  const d = parseLocalDate(date);
  if (!d || isNaN(d)) return null;
  // Thursday of the week (ISO week belongs to the year of its Thursday)
  // A medianoche: con la hora del día, de tarde (≥12:00) el redondeo saltaba a la semana siguiente
  const thu = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  thu.setDate(thu.getDate() - ((thu.getDay() + 6) % 7) + 3);
  const year = thu.getFullYear();
  const jan4 = new Date(year, 0, 4);
  const weekNum = Math.round(((thu - jan4) / 86400000 + ((jan4.getDay() + 6) % 7)) / 7) + 1;
  return `${year}-W${String(weekNum).padStart(2, "0")}`;
}

/** Monday of the ISO week given its key. */
export function mondayOfWeek(wk) {
  const [yearStr, wStr] = wk.split("-W");
  const year = parseInt(yearStr, 10);
  const week = parseInt(wStr, 10);
  // Jan 4 is always in week 1
  const jan4 = new Date(year, 0, 4);
  const monday = new Date(jan4);
  monday.setDate(jan4.getDate() - ((jan4.getDay() + 6) % 7) + (week - 1) * 7);
  return monday;
}

/** Sunday of the ISO week. */
export function sundayOfWeek(wk) {
  const mon = mondayOfWeek(wk);
  const sun = new Date(mon);
  sun.setDate(mon.getDate() + 6);
  return sun;
}

/** Format "YYYY-WNN" to "12 – 18 Dic 2025". */
export function weekRangeLabel(wk) {
  if (!wk) return "";
  const mon = mondayOfWeek(wk);
  const sun = sundayOfWeek(wk);
  const months = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];
  const dEnd = sun.getDate();
  const mEnd = months[sun.getMonth()];
  const yEnd = sun.getFullYear();
  const dSta = mon.getDate();
  const mSta = months[mon.getMonth()];
  if (mSta === mEnd && mon.getFullYear() === yEnd) return `${dSta} – ${dEnd} ${mEnd} ${yEnd}`;
  if (mon.getFullYear() === yEnd) return `${dSta} ${mSta} – ${dEnd} ${mEnd} ${yEnd}`;
  return `${dSta} ${mSta} ${mon.getFullYear()} – ${dEnd} ${mEnd} ${yEnd}`;
}

/** Today's ISO week key. */
export function currentWeekKey() {
  return isoWeekKey(new Date());
}

/** Prev / next week key. */
export function prevWeekKey(wk) {
  const mon = mondayOfWeek(wk);
  const prev = new Date(mon);
  prev.setDate(mon.getDate() - 7);
  return isoWeekKey(prev);
}
export function nextWeekKey(wk) {
  const mon = mondayOfWeek(wk);
  const nxt = new Date(mon);
  nxt.setDate(mon.getDate() + 7);
  return isoWeekKey(nxt);
}

// ─── Classification logic ─────────────────────────────────────────────────────

/**
 * Spending dimension: who it belongs to.
 * "me" | "fergis" | "casa"
 */
function personDimension(entry) {
  const paid = String(entry.paidBy || "").toLowerCase();
  // Explicit paidBy wins — no heuristics
  if (paid === "fergis") return "fergis";
  if (paid === "casa")   return "casa";
  if (paid === "me")     return "me";

  // Legacy entries without paidBy: infer from category/source
  const cat = String(entry.category || "").toLowerCase();
  const note = String(entry.note || "").toLowerCase();
  if (cat.includes("limpieza") || cat.includes("higiene") || cat.includes("mascotas") ||
      cat.includes("bebé") || cat.includes("bebe") || note.includes("casa") ||
      entry.source === "shopping") {
    return "casa";
  }
  return "me";
}

/**
 * Spending type: what kind of expense.
 * "desayuno" | "almuerzo" | "cena" | "mercado" | "transporte" | "mascota" | "otro"
 */
const DRINK_RE = /\b(caf[eé]s?|gaseosas?|agua|jugos?|té|refrescos?|bebidas?|energizantes?|coca|inca|inka|pepsi|cerveza|emoliente|chicha)(?![\p{L}])/iu;
const FOOD_RE = /\b(comida|almuerzo|men[uú]|desayuno|cena|pan|s[aá]nguche?s?|galletas?|snacks?|empanadas?|merienda)(?![\p{L}])/iu;
const FOOD_GROUPS = new Set(["Panadería", "Lácteos y huevos", "Carnes", "Pollo", "Pescados y mariscos", "Verduras",
  "Frutas", "Abarrotes", "Embutidos", "Snacks y dulces", "Comida preparada"]);

/** Un gasto del trabajo que llegó de los movimientos: ¿bebida, comida u otro? */
function workType(entry, productGroup) {
  const note = String(entry.note || "");
  if (productGroup === "Bebidas" || DRINK_RE.test(note)) return "trabajo_bebida";
  if (FOOD_GROUPS.has(productGroup) || FOOD_RE.test(note)) return "trabajo_comida";
  return "trabajo_otro";
}

const WEEK_TYPES = new Set([...WEEK_PICKS.map((p) => p.id), "desayuno", "almuerzo", "cena", "mercado", "transporte", "trabajo", "mascota", "casa_otros", "otro"]);

function typeDimension(entry, productGroup) {
  // El tipo que el usuario eligió a mano en Semana gana siempre. Sin esto, una compra
  // con "comida de perro" en la nota volvía a salir como Mascota al redibujar.
  const chosen = String(entry.weekType || "");
  if (chosen === "trabajo") return workType(entry, productGroup); // elegido antes de separar bebida/comida/otro
  if (WEEK_TYPES.has(chosen)) return chosen;

  const cat = String(entry.category || "").toLowerCase();
  const note = String(entry.note || "").toLowerCase();

  // Street food — use existing meal classification
  if (cat.includes("comida en la calle") || cat === STREET_CATEGORY.toLowerCase()) {
    const mt = mealTypeOf(entry);
    if (mt === "desayuno") return "desayuno";
    if (mt === "almuerzo") return "almuerzo";
    if (mt === "cena") return "cena";
    return "cena"; // snack/otro → cena bucket for now
  }

  // Transport
  if (cat.includes("transporte") || note.includes("metro") || note.includes("bus") ||
      note.includes("taxi") || note.includes("uber") || note.includes("metropolitano")) {
    return "transporte";
  }

  // Work expenses
  if (cat.includes("trabajo") || note.includes("trabajo") || note.includes("oficina") ||
      note.includes("chamba") || note.includes("almuerzo trabajo") || note.includes("snack trabajo")) {
    return workType(entry, productGroup);
  }

  // Pets
  if (cat.includes("mascotas") || productGroup === "Mascotas") return "mascota";

  // Comidas en casa (registradas desde Semana de Casa con lugar=casa/tienda)
  if (cat.includes("desayuno en casa")) return "desayuno";
  if (cat.includes("almuerzo en casa")) return "almuerzo";
  if (cat.includes("cena en casa"))     return "cena";

  // Shopping / mercado
  if (entry.source === "shopping") {
    if (!productGroup) return "mercado";
    if (["Panadería", "Lácteos y huevos", "Bebidas"].includes(productGroup)) return "desayuno";
    if (["Carnes", "Pollo", "Pescados y mariscos", "Verduras", "Frutas", "Abarrotes",
         "Comida preparada"].includes(productGroup)) return "almuerzo";
    if (["Snacks y dulces", "Embutidos"].includes(productGroup)) return "cena";
    if (["Limpieza", "Higiene personal", "Bebé y niños"].includes(productGroup)) return "casa_otros";
    return "mercado";
  }

  // Finance ledger categories
  if (cat.includes("mercado") || cat.includes("supermercado") || cat.includes("canasta")) return "mercado";
  if (cat.includes("comida") || cat.includes("restaurante") || cat.includes("almuerzo")) return "almuerzo";
  if (cat.includes("desayuno")) return "desayuno";
  if (cat.includes("cena")) return "cena";

  // Categorías de Finanzas de todos los días: antes caían todas en «Otros»
  if (/\b(merienda|pepsi|gaseosas?|bebidas?)\b/.test(cat) || productGroup === "Bebidas" || productGroup === "Snacks y dulces") {
    // Una bebida o merienda suya en horario de trabajo es del trabajo (se corrige con ✏️)
    const at = parseLocalDate(entry.date);
    const atWork = at.getDay() >= 1 && at.getDay() <= 5 && at.getHours() >= 8 && at.getHours() < 18;
    if (atWork && personDimension(entry) === "me") return /merienda/.test(cat) || productGroup === "Snacks y dulces" ? "trabajo_comida" : "trabajo_bebida";
    return "mercado";
  }
  if (/\b(alimentos|abarrotes|panes?|viveres)\b/.test(cat) || FOOD_GROUPS.has(productGroup)) return "mercado";

  return "otro";
}

// ─── AI classification cache ──────────────────────────────────────────────────

const CACHE_KEY = "memorycarl_week_class_dict";

function loadClassCache() {
  try { return JSON.parse(localStorage.getItem(CACHE_KEY) || "{}"); } catch { return {}; }
}
function saveClassCache(dict) {
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(dict)); } catch {}
}

/** Classify unknown product names with haiku. Returns updated cache dict. */
async function classifyWithAI(names) {
  if (!names.length) return {};
  const settings = getClaudeSettings();
  if (!settings.apiKey) return {};

  const model = "claude-haiku-5-5";
  const { body, timeoutMs } = claudeCallParams(model, { maxTokens: 512, effort: "low" });

  const groups = ["Panadería", "Lácteos y huevos", "Bebidas", "Carnes", "Pollo",
    "Pescados y mariscos", "Verduras", "Frutas", "Abarrotes", "Embutidos",
    "Snacks y dulces", "Comida preparada", "Limpieza", "Higiene personal",
    "Bebé y niños", "Mascotas", "Otros"];

  const prompt = `Clasifica estos productos en uno de los grupos: ${groups.join(", ")}.
Responde solo con JSON: {"nombre exacto": "Grupo"}.
Productos: ${names.map((n) => `"${n}"`).join(", ")}`;

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const resp = await fetch(ANTHROPIC_API_URL, {
      method: "POST",
      signal: ctrl.signal,
      headers: { "content-type": "application/json", "x-api-key": settings.apiKey, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" },
      body: JSON.stringify({ model, ...body, messages: [{ role: "user", content: prompt }] }),
    });
    clearTimeout(timer);
    if (!resp.ok) return {};
    const data = await resp.json();
    const text = claudeReplyText(data);
    const match = text.match(/\{[\s\S]*\}/);
    if (!match) return {};
    return JSON.parse(match[0]);
  } catch {
    return {};
  }
}

// ─── Main aggregation ─────────────────────────────────────────────────────────

/**
 * Line item in the weekly breakdown.
 * @typedef {{ label: string, amount: number, group: string, person: string, type: string, source: string, date: string }} WeekLine
 */

/**
 * Weekly summary totals for a person / type dimension.
 * @typedef {{ total: number, desayuno: number, almuerzo: number, cena: number, mercado: number, transporte: number, mascota: number, otro: number }} TypeTotals
 */

/**
 * Full weekly aggregation result.
 * @typedef {{ weekKey: string, me: TypeTotals, fergis: TypeTotals, casa: TypeTotals, grand: number, lines: WeekLine[] }} WeekSummary
 */

function emptyTotals() {
  return { total: 0, desayuno: 0, almuerzo: 0, cena: 0, mercado: 0, transporte: 0, mascota: 0, casa_otros: 0, otro: 0 };
}

function addToTotals(totals, type, amount) {
  const t = type in totals ? type : "otro";
  totals[t] = (totals[t] || 0) + amount;
  totals.total = (totals.total || 0) + amount;
}

/**
 * Builds the weekly summary from state.financeLedger + state.inventoryLots.
 * Returns synchronously from the rule-based classifier; call with `triggerAiClassify` to
 * also kick off a background AI pass for unknowns (updates the cache and re-renders).
 *
 * @param {string} weekKey - ISO week key e.g. "2025-W50"
 * @param {object} state - app state
 * @param {{ triggerAiClassify?: boolean, onClassified?: () => void }} [opts]
 * @returns {WeekSummary}
 */
export function buildWeekSummary(weekKey, state, opts = {}) {
  const mon = mondayOfWeek(weekKey);
  const sun = sundayOfWeek(weekKey);
  sun.setHours(23, 59, 59, 999);
  const inWeek = (d) => { const dt = parseLocalDate(d); return dt >= mon && dt <= sun; };

  const classCache = loadClassCache();
  const result = { weekKey, me: emptyTotals(), fergis: emptyTotals(), casa: emptyTotals(), grand: 0, lines: [] };

  const unknowns = new Set();

  // ─── Finance ledger entries ─────────────────────────────────────────────────
  const ledger = Array.isArray(state.financeLedger) ? state.financeLedger : [];
  for (const e of ledger) {
    if (e.archived) continue;
    if (isWeekExcluded(e)) continue;
    const amount = Number(e.amount) || 0;
    if (amount <= 0) continue;
    if (!inWeek(e.date)) continue;

    // 🛒 Compras escritas en el chat de Finanzas: un renglón por producto (así Semana ve el detalle)
    const parts = movementItemLines(e) || [{ name: String(e.note || e.category || ""), amount }];
    for (const part of parts) {
      const name = part.name;
      const pg = classifyProductName(name) || classCache[name.toLowerCase()] || null;
      if (!pg && name) unknowns.add(name.toLowerCase());

      const person = personDimension(e);
      const type = e.items ? typeDimension({ ...e, note: name, source: "shopping" }, pg) : typeDimension(e, pg);
      const bucket = result[person] || result.me;
      addToTotals(bucket, type, part.amount);
      result.grand += part.amount;
      result.lines.push({ label: name || e.category, amount: part.amount, group: pg || "Otros", person, type, source: "ledger", date: e.date });
    }
  }

  // ─── Inventory lots (basket items) ─────────────────────────────────────────
  const lots = Array.isArray(state.inventoryLots) ? state.inventoryLots : [];
  // Lots don't carry amount directly, group by sourceListId → find ledger entry for price
  // Build a map: sourceListId → ledger entry amount
  const listAmountMap = new Map();
  const excludedLists = new Set();   // compras marcadas «no contar»: sus productos tampoco cuentan
  for (const e of ledger) {
    if (e.source === "shopping" && e.sourceListId && isWeekExcluded(e)) { excludedLists.add(e.sourceListId); continue; }
    if (e.source === "shopping" && e.sourceListId) {
      listAmountMap.set(e.sourceListId, (listAmountMap.get(e.sourceListId) || 0) + (Number(e.amount) || 0));
    }
  }

  // Build a count map per sourceListId to split amount equally
  const listCountMap = new Map();
  for (const lot of lots) {
    if (lot.sourceListId) listCountMap.set(lot.sourceListId, (listCountMap.get(lot.sourceListId) || 0) + 1);
  }

  for (const lot of lots) {
    if (!inWeek(lot.boughtAt)) continue;
    if (lot.sourceListId && excludedLists.has(lot.sourceListId) && !listAmountMap.has(lot.sourceListId)) continue;
    const name = String(lot.name || "");
    const pg = classifyProductName(name) || lot.category || classCache[name.toLowerCase()] || null;
    if (!pg && name) unknowns.add(name.toLowerCase());

    // Approximate per-item amount
    const totalListAmt = listAmountMap.get(lot.sourceListId) || 0;
    const listCount = listCountMap.get(lot.sourceListId) || 1;
    const amount = totalListAmt > 0 ? Math.round((totalListAmt / listCount) * 100) / 100 : 0;

    const mockEntry = { paidBy: "me", category: pg || lot.category || "", source: "shopping", note: name, sourceListId: lot.sourceListId };
    const person = personDimension(mockEntry);
    const type = typeDimension(mockEntry, pg);
    const bucket = result[person] || result.me;
    addToTotals(bucket, type, amount);
    result.grand += amount;
    result.lines.push({ label: name, amount, group: pg || lot.category || "Otros", person, type, source: "basket", date: lot.boughtAt });
  }

  // ─── Kick off AI classification for unknowns ────────────────────────────────
  if (opts.triggerAiClassify && unknowns.size > 0 && opts.onClassified) {
    const newUnknowns = [...unknowns].filter((n) => !(n in classCache));
    if (newUnknowns.length > 0) {
      classifyWithAI(newUnknowns.slice(0, 20)).then((aiResult) => {
        const updated = { ...classCache };
        for (const [k, v] of Object.entries(aiResult)) updated[k.toLowerCase()] = v;
        saveClassCache(updated);
        opts.onClassified();
      });
    }
  }

  return result;
}

// ─── Spending filter ─────────────────────────────────────────────────────────

/** Pagos de Compromisos o cuotas de deudas: son gastos fijos, no del día a día. */
export function isCommitmentEntry(e) {
  if (!e) return false;
  const kind = String(e.kind || "").toLowerCase();
  if (["commitment_payment", "debt_payment"].includes(kind)) return true;
  if (e.commitmentId || e.commitmentInstanceId || e.debtId) return true;
  // Movimientos guardados antes de que se guardara el origen: solo queda la nota que pone la app
  const note = String(e.note || "").trim();
  return /^compromisos? ·/i.test(note) || /^\[mission control\] pago (de|cuota)\b/i.test(note);
}

/** Marcado a mano en Semana como «no contar» (p. ej. suscripciones): sigue en Finanzas, pero no en la semana. */
export function isWeekExcluded(e) {
  return !!(e && e.weekExcluded);
}

/** True if the ledger entry is a real day-to-day expense (not a debt/commitment). */
export function isSpendingEntry(e) {
  if (!e || e.archived) return false;
  if (isWeekExcluded(e)) return false;
  // Lo que salió al cuadrar (no anotado) no es un gasto de un día concreto
  if (String(e.kind || "") === "unrecorded") return false;
  // Allow pending_price entries even with amount=0
  if (Number(e.amount) <= 0 && !e.pending_price) return false;
  const type = String(e.type || "").toLowerCase();
  if (type === "income" || type === "transfer") return false;
  const src = String(e.source || "").toLowerCase();
  if (["debt", "commitment", "fiado", "savings", "transfer"].includes(src)) return false;
  if (isCommitmentEntry(e)) return false;
  const cat = String(e.category || "").toLowerCase();
  if (/^(deudas?|compromisos?|fiados?|ahorros?|pr[eé]stamos?)\b/.test(cat)) return false;
  return true;
}

/**
 * Entries grouped by ISO date string for each day of the given week.
 * Each entry is decorated with _person, _type, _group computed fields.
 * @returns {{ [isoDate: string]: object[] }} — 7 keys, Mon to Sun
 */
export function buildDayEntries(weekKey, state) {
  const mon = mondayOfWeek(weekKey);
  const days = {};
  for (let i = 0; i < 7; i++) {
    const d = new Date(mon); d.setDate(mon.getDate() + i);
    days[localDateKey(d)] = [];
  }

  const classCache = loadClassCache();
  const ledger = Array.isArray(state.financeLedger) ? state.financeLedger : [];

  for (const e of ledger) {
    if (!isSpendingEntry(e)) continue;
    const dt = parseLocalDate(e.date);
    if (isNaN(dt)) continue;
    const dk = localDateKey(dt);
    if (!(dk in days)) continue;
    const name = String(e.note || e.category || "");
    const pg = classifyProductName(name) || classCache[name.toLowerCase()] || null;
    days[dk].push({ ...e, _person: personDimension(e), _type: typeDimension(e, pg), _group: pg || "Otros" });
  }

  for (const dk of Object.keys(days)) {
    days[dk].sort((a, b) => parseLocalDate(a.date) - parseLocalDate(b.date));
  }
  return days;
}

/**
 * Gastos de la semana marcados «no contar»: no suman en nada, pero se listan
 * aparte para poder volver a contarlos.
 */
export function buildExcludedEntries(weekKey, state) {
  const mon = mondayOfWeek(weekKey);
  const sun = sundayOfWeek(weekKey);
  sun.setHours(23, 59, 59, 999);
  const ledger = Array.isArray(state.financeLedger) ? state.financeLedger : [];
  return ledger
    .filter((e) => {
      if (!isWeekExcluded(e) || e.archived) return false;
      const dt = parseLocalDate(e.date);
      return !isNaN(dt) && dt >= mon && dt <= sun;
    })
    .sort((a, b) => parseLocalDate(a.date) - parseLocalDate(b.date));
}

/** Returns sorted array of distinct ISO week keys that have data in the ledger. */
export function weeksWithData(state) {
  const ledger = Array.isArray(state.financeLedger) ? state.financeLedger : [];
  const lots = Array.isArray(state.inventoryLots) ? state.inventoryLots : [];
  const keys = new Set();
  for (const e of ledger) { const wk = isoWeekKey(e.date); if (wk) keys.add(wk); }
  for (const lot of lots) { const wk = isoWeekKey(lot.boughtAt); if (wk) keys.add(wk); }
  return [...keys].sort((a, b) => (a < b ? 1 : -1)); // newest first
}

/** Format currency. */
export const fmtPen = (n) => `S/ ${(Number(n) || 0).toFixed(2)}`;
