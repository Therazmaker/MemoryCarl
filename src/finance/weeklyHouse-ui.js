/**
 * weeklyHouse-ui.js — Semana de Casa (UI completa)
 * MemoryCarl · Finanzas
 *
 * Vista semana completa: lunes a domingo, con timeline por hora, edición inline,
 * gráfica de barras diarias y desglose por tipo. Sin deudas ni compromisos.
 */

import {
  buildWeekSummary, buildDayEntries, buildExcludedEntries,
  currentWeekKey, prevWeekKey, nextWeekKey,
  weekRangeLabel, mondayOfWeek, sundayOfWeek, isoWeekKey, fmtPen,
  localDateKey, parseLocalDate,
} from "./weeklyHouseEngine.js?v=2156";
import { WEEK_PICKS, WEEK_PICK_MAP } from "./weekPicks.js";
import { buildWeekBreakdown, pickTotals } from "./weekBreakdown.js?v=2156";
import {
  prepareWeeks, thermometer, blockStats, fallbackPhrase, vitalSplit, idealWeek, LABELS, LEARN_MODEL,
  loadLearning, saveLearning, loadManualLabels, setManualLabel, shouldRelearn, buildDigest, learnWithAI,
} from "./weekLearning.js?v=2156";
import {
  buildWeekPlan, comparableWeeks, gapDays, HABITS, ideaProgress, notedDays, quickButtons, weekClose, weekIdea, workDayFn,
} from "./weekPlan.js?v=2156";
import { normalizeWeekPlan } from "./weekPlanStore.js";
import { loadAgenda } from "../agenda/agendaStore.js";
import { settingsWithDays } from "../agenda/journalActivity.js";
import { getClaudeSettings } from "../services/claudeClient.js";
import { recordUsage } from "../services/tokenUsage.js";

// ─── Module state ─────────────────────────────────────────────────────────────
let _weekKey = currentWeekKey();
let _dayEntriesCache = {};   // decorated entries from last render, keyed by dayKey
let _editingId = null;
let _confirmDeleteId = null;
let _excludedOpen = false;       // lista de «no cuentan en la semana» abierta
let _expandedDays = new Set([localDateKey(new Date())]);
let _expandedItems = new Set();  // ids de gastos de compra con la lista de productos abierta
let _editingItem = null;
let _openCats = new Set();       // categorías abiertas en el clasificador
let _openGroups = new Set();     // "cat|grupo" abiertos (muestran productos)
let _renderedGroups = {};        // cat → ids de grupo en el orden dibujado (para los clics)         // "entryId:idx" del producto que se está editando
let _folds = { plata: false, dias: false };   // secciones de detalle abiertas (en la semana actual)
let _registerOpen = false;       // «＋ Otro» abierto
let _quick = [];                 // botones de un toque dibujados (para los clics)
let _lastQuick = null;           // { id, text } del último gasto anotado con un toque, para deshacer
let _lastNoSpend = null;         // día recién marcado «No gasté», para deshacer
let _planEditing = null;         // renglón del plan que se está cambiando
let _registerTipo = "otro";
let _registerPerson = "me";
let _registerSinPrecio = false;
// Estado del formulario de edición inline
let _editTipo = "otro";
let _editPerson = "me";
let _editTipoTouched = false;   // solo se re-categoriza si se tocó el tipo

// ─── Constants ────────────────────────────────────────────────────────────────
const DAY_NAMES = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];
const DAY_NAMES_FULL = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];
const MONTHS_SHORT = ["Ene","Feb","Mar","Abr","May","Jun","Jul","Ago","Sep","Oct","Nov","Dic"];

// Tipos que salen solos de los movimientos (para mostrar). A mano solo se eligen WEEK_PICKS.
const TIPO_OPTIONS = [
  { id: "desayuno",   emoji: "🌅", label: "Desayuno"  },
  { id: "almuerzo",   emoji: "🍛", label: "Almuerzo"  },
  { id: "cena",       emoji: "🍗", label: "Cena"      },
  { id: "mercado",    emoji: "🛒", label: "Mercado"   },
  { id: "transporte", emoji: "🚌", label: "Transporte"},
  { id: "trabajo",    emoji: "💼", label: "Trabajo"   },
  { id: "mascota",    emoji: "🐾", label: "Mascota"   },
  { id: "otro",       emoji: "📦", label: "Otro"      },
];
const TIPO_MAP = new Map(TIPO_OPTIONS.map(t => [t.id, t]));

const PLACE_CFG = {
  trabajo: { emoji: "💼", short: "Trabajo", label: "Para mí en el trabajo" },
  casa:    { emoji: "🏠", short: "Casa",    label: "Compras en la casa" },
};

const PERSON_CFG = {
  me:     { label: "Yo",     color: "#7c5cff", bg: "rgba(124,92,255,.18)"  },
  fergis: { label: "Fergis", color: "#f59e0b", bg: "rgba(245,158,11,.18)"  },
  casa:   { label: "Casa",   color: "#10b981", bg: "rgba(16,185,129,.18)"  },
};

// ─── Styles ───────────────────────────────────────────────────────────────────
let _stylesInjected = false;
function ensureStyles() {
  if (_stylesInjected) return;
  _stylesInjected = true;
  const css = `
.wh { padding: 12px 10px 80px; max-width: 500px; margin: 0 auto; }

/* Nav */
.wh-nav { display:flex; align-items:center; gap:8px; margin-bottom:12px; }
.wh-nav-btn { background:rgba(124,92,255,.15); border:1px solid rgba(124,92,255,.3); color:#a78bfa; border-radius:8px; padding:6px 14px; font-size:13px; font-weight:700; cursor:pointer; flex-shrink:0; }
.wh-nav-btn:hover { background:rgba(124,92,255,.28); }
.wh-nav-btn:disabled { opacity:.35; cursor:not-allowed; }
.wh-nav-label { flex:1; text-align:center; }
.wh-nav-title { font-size:15px; font-weight:800; color:#e2e8f0; }
.wh-nav-sub { font-size:11px; color:#64748b; margin-top:1px; }

/* Chart */
.wh-chart { background:rgba(15,23,42,1); border:1px solid #1e293b; border-radius:12px; padding:14px 10px 8px; margin-bottom:10px; }
.wh-chart-title { font-size:11px; color:#64748b; text-transform:uppercase; letter-spacing:.06em; margin-bottom:8px; }
.wh-chart-legend { display:flex; gap:12px; margin-top:8px; }
.wh-chart-legend-item { display:flex; align-items:center; gap:4px; font-size:10px; color:#94a3b8; }
.wh-chart-legend-dot { width:8px; height:8px; border-radius:50%; }

/* Grand total */
.wh-grand { display:flex; align-items:center; justify-content:space-between; background:rgba(124,92,255,.1); border:1px solid rgba(124,92,255,.25); border-radius:12px; padding:12px 16px; margin-bottom:10px; }
.wh-grand-left {}
.wh-grand-label { font-size:10px; color:#64748b; text-transform:uppercase; letter-spacing:.05em; }
.wh-grand-amt { font-size:24px; font-weight:900; color:#a78bfa; }
.wh-grand-delta { font-size:12px; padding:4px 10px; border-radius:20px; font-weight:700; }
.wh-delta-down { background:rgba(16,185,129,.15); color:#10b981; }
.wh-delta-up   { background:rgba(251,191,36,.12);  color:#fbbf24; }
.wh-delta-eq   { background:rgba(100,116,139,.1); color:#94a3b8; }

/* Person chips in grand total */
.wh-person-chips { display:flex; gap:6px; margin-top:6px; flex-wrap:wrap; }
.wh-person-chip { font-size:11px; font-weight:700; padding:3px 8px; border-radius:20px; }

/* Aprende */
.wh-relearn { background:rgba(124,92,255,.15); border:1px solid rgba(124,92,255,.3); color:#a78bfa; border-radius:8px; padding:4px 10px; font-size:11px; font-weight:700; cursor:pointer; }
.wh-relearn:disabled { opacity:.4; }
.wh-th { background:#0b1220; border-radius:10px; padding:10px 12px; margin-bottom:10px; }
.wh-th-top { display:flex; justify-content:space-between; align-items:center; }
.wh-th-state { font-size:13px; font-weight:800; }
.wh-th-txt { font-size:12px; color:#cbd5e1; margin:4px 0 8px; }
.wh-th-bar, .wh-ideal-bar { position:relative; height:8px; background:#1e293b; border-radius:4px; }
.wh-th-fill { height:100%; border-radius:4px; }
.wh-th-mark { position:absolute; top:-3px; width:2px; height:14px; background:#e2e8f0; border-radius:1px; }
.wh-tip { font-size:12px; color:#e2e8f0; background:rgba(251,191,36,.08); border:1px solid rgba(251,191,36,.25); border-radius:10px; padding:8px 10px; margin-bottom:10px; }
.wh-blk { border-top:1px solid #1e293b; padding:8px 0; }
.wh-blk-top { display:flex; align-items:center; gap:8px; }
.wh-blk-name { flex:1; font-size:13px; font-weight:700; color:#e2e8f0; }
.wh-blk-amt { font-size:13px; font-weight:800; color:#e2e8f0; text-align:right; min-width:64px; }
.wh-blk-txt { font-size:12px; color:#94a3b8; margin-top:3px; line-height:1.35; }
.wh-spark { flex-shrink:0; }
.wh-vu { border-top:1px solid #1e293b; padding:10px 0 4px; }
.wh-vu-bar { display:flex; height:10px; border-radius:5px; overflow:hidden; background:#1e293b; margin-bottom:8px; }
.wh-vu-vital { background:#34d399; } .wh-vu-util { background:#fbbf24; } .wh-vu-gusto { background:#c084fc; }
.wh-vu-chips { display:flex; gap:6px; flex-wrap:wrap; margin-bottom:6px; }
.wh-vu-chip { background:#0b1220; border:1px solid #1e293b; color:#cbd5e1; border-radius:999px; padding:4px 10px; font-size:11px; font-weight:700; cursor:pointer; }
.wh-vu-chip.on { border-color:#7c5cff; color:#e2e8f0; }
.wh-ideal { border-top:1px solid #1e293b; padding:10px 0 2px; }
.wh-ideal-row { display:flex; align-items:center; gap:8px; padding:4px 0; }
.wh-ideal-lbl { font-size:11px; color:#94a3b8; min-width:112px; }
.wh-ideal-bar { flex:1; }
.wh-ideal-real { height:100%; border-radius:4px; background:#34d399; }
.wh-ideal-real.over { background:#f87171; }
.wh-ideal-amt { font-size:10px; color:#cbd5e1; min-width:92px; text-align:right; }

/* Clasificador */
.wh-cls { background:rgba(15,23,42,1); border:1px solid #1e293b; border-radius:12px; padding:14px; margin-bottom:10px; }
.wh-cls-head { display:flex; justify-content:space-between; align-items:baseline; gap:8px; margin-bottom:8px; }
.wh-cls-sub { font-size:10px; color:#64748b; text-align:right; }
.wh-ins { list-style:none; margin:0 0 12px; padding:10px 12px; background:rgba(124,92,255,.08); border-radius:10px; }
.wh-ins li { font-size:12px; color:#cbd5e1; padding:3px 0; line-height:1.35; }
.wh-cat { border-top:1px solid #1e293b; }
.wh-cat:first-of-type { border-top:none; }
.wh-cat-row, .wh-grp-row { display:flex; align-items:center; gap:8px; padding:8px 0; cursor:pointer; }
.wh-cat-name { flex:1; font-size:13px; font-weight:700; color:#e2e8f0; }
.wh-cat-meta { font-size:10px; color:#64748b; font-weight:500; margin-top:1px; }
.wh-cat-bar { height:4px; background:#0f172a; border-radius:2px; overflow:hidden; margin-top:4px; }
.wh-cat-fill { height:100%; background:#7c5cff; border-radius:2px; }
.wh-cat-amt { font-size:13px; font-weight:800; color:#e2e8f0; text-align:right; min-width:64px; }
.wh-tr { font-size:10px; font-weight:700; display:block; text-align:right; }
.wh-tr-up { color:#f87171; } .wh-tr-down { color:#34d399; } .wh-tr-eq { color:#64748b; } .wh-tr-new { color:#fbbf24; }
.wh-grps { padding:0 0 6px 22px; }
.wh-grp-row { padding:6px 0; }
.wh-grp-name { flex:1; font-size:12px; color:#cbd5e1; }
.wh-grp-amt { font-size:12px; font-weight:700; color:#e2e8f0; text-align:right; min-width:60px; }
.wh-its { padding:0 0 6px 14px; }
.wh-it { display:flex; gap:8px; font-size:11px; color:#94a3b8; padding:3px 0; }
.wh-it-name { flex:1; }
.wh-it-amt { color:#cbd5e1; min-width:56px; text-align:right; }
.wh-tw { font-size:10px; color:#64748b; width:10px; }

/* Type breakdown */
.wh-breakdown { background:rgba(15,23,42,1); border:1px solid #1e293b; border-radius:12px; padding:14px; margin-bottom:10px; }
.wh-breakdown-title { font-size:11px; font-weight:700; color:#64748b; text-transform:uppercase; letter-spacing:.06em; margin-bottom:10px; }
.wh-brow { display:flex; align-items:center; gap:8px; padding:5px 0; }
.wh-brow-emoji { width:20px; text-align:center; font-size:14px; }
.wh-brow-label { font-size:12px; color:#94a3b8; min-width:80px; }
.wh-brow-bar { flex:1; height:8px; background:#0f172a; border-radius:4px; overflow:hidden; }
.wh-brow-fill { height:100%; border-radius:4px; background:#7c5cff; }
.wh-brow-amt { font-size:12px; font-weight:700; color:#e2e8f0; min-width:60px; text-align:right; }

/* Days accordion */
.wh-day { background:rgba(15,23,42,1); border:1px solid #1e293b; border-radius:12px; margin-bottom:8px; overflow:hidden; }
.wh-day-today { border-color:rgba(124,92,255,.4); }
.wh-day-header { display:flex; align-items:center; justify-content:space-between; padding:12px 14px; cursor:pointer; user-select:none; }
.wh-day-header:hover { background:rgba(255,255,255,.02); }
.wh-day-name-block {}
.wh-day-name { font-size:14px; font-weight:700; color:#e2e8f0; }
.wh-day-name.wh-today { color:#a78bfa; }
.wh-day-date { font-size:11px; color:#475569; margin-top:1px; }
.wh-day-right { display:flex; align-items:center; gap:10px; }
.wh-day-total { font-size:14px; font-weight:700; color:#a78bfa; }
.wh-day-count { font-size:10px; color:#475569; }
.wh-day-toggle { font-size:12px; color:#475569; transition:transform .2s; }
.wh-day-toggle.open { transform:rotate(180deg); }
.wh-day-body { padding:0 12px 12px; }

/* Timeline */
.wh-timeline { margin-bottom:10px; }
.wh-entry { display:flex; align-items:center; gap:8px; padding:7px 6px; border-radius:8px; border:1px solid transparent; }
.wh-entry:hover { background:rgba(255,255,255,.02); border-color:#1e293b; }
.wh-entry-time { font-size:11px; color:#475569; min-width:36px; font-variant-numeric:tabular-nums; }
.wh-entry-emoji { font-size:16px; min-width:22px; text-align:center; }
.wh-entry-info { flex:1; min-width:0; }
.wh-entry-label { font-size:13px; color:#cbd5e1; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.wh-entry-person { display:inline-block; font-size:10px; font-weight:700; padding:1px 6px; border-radius:10px; margin-top:2px; }
.wh-entry-amt { font-size:13px; font-weight:700; color:#a78bfa; min-width:52px; text-align:right; }
.wh-entry-amt.wh-amt-zero { color:#334155; }
.wh-entry-actions { display:flex; gap:4px; opacity:0; transition:opacity .15s; }
.wh-entry:hover .wh-entry-actions { opacity:1; }
.wh-act-btn { background:none; border:1px solid #1e293b; color:#64748b; border-radius:6px; padding:3px 7px; font-size:11px; cursor:pointer; }
.wh-act-btn:hover { border-color:#334155; color:#94a3b8; }
.wh-act-del { border-color:rgba(239,68,68,.2); color:#ef4444; }
.wh-act-del:hover { background:rgba(239,68,68,.1); }
.wh-confirm-del { display:flex; align-items:center; gap:6px; padding:6px; flex-wrap:wrap; background:rgba(239,68,68,.06); border:1px solid rgba(239,68,68,.2); border-radius:8px; margin:4px 0; }
.wh-confirm-del-btns { display:flex; gap:6px; flex-wrap:wrap; }
.wh-confirm-del-skip { background:rgba(148,163,184,.12); border:1px solid #334155; color:#e2e8f0; border-radius:6px; padding:3px 10px; font-size:11px; cursor:pointer; font-weight:700; }
.wh-act-skip { border-color:#334155; }
.wh-edit-skip { background:none; border:1px solid #334155; color:#94a3b8; border-radius:7px; padding:6px 10px; font-size:12px; cursor:pointer; margin-left:auto; }
.wh-excluded { margin:10px 0; border:1px dashed #1e293b; border-radius:12px; padding:8px 10px; }
.wh-excluded-head { display:flex; justify-content:space-between; align-items:center; cursor:pointer; font-size:12px; color:#64748b; }
.wh-excluded-row { display:flex; align-items:center; gap:8px; padding:6px 0; border-top:1px solid #0f172a; font-size:12px; color:#64748b; }
.wh-excluded-row .lbl { flex:1; min-width:0; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; text-decoration:line-through; }
.wh-excluded-back { background:none; border:1px solid rgba(124,92,255,.35); color:#a78bfa; border-radius:6px; padding:3px 8px; font-size:11px; cursor:pointer; white-space:nowrap; }
.wh-confirm-del-txt { font-size:11px; color:#ef4444; }
.wh-confirm-del-yes { background:#ef4444; color:#fff; border:none; border-radius:6px; padding:3px 10px; font-size:11px; cursor:pointer; font-weight:700; }
.wh-confirm-del-no  { background:none; border:1px solid #334155; color:#94a3b8; border-radius:6px; padding:3px 10px; font-size:11px; cursor:pointer; }

/* Inline edit form */
.wh-entry-edit { background:rgba(124,92,255,.07); border:1px solid rgba(124,92,255,.2); border-radius:10px; padding:10px; margin:4px 0; }
.wh-edit-row { display:flex; gap:6px; margin-bottom:6px; flex-wrap:wrap; }
.wh-edit-input { background:#0f172a; border:1px solid #1e293b; border-radius:7px; padding:7px 10px; color:#e2e8f0; font-size:12px; outline:none; min-width:0; }
.wh-edit-input:focus { border-color:rgba(124,92,255,.5); }
.wh-edit-input-desc { flex:1; min-width:120px; }
.wh-edit-input-amt  { width:72px; }
.wh-edit-input-time { width:72px; }
.wh-edit-select { background:#0f172a; border:1px solid #1e293b; border-radius:7px; padding:6px 8px; color:#e2e8f0; font-size:12px; }
.wh-edit-actions { display:flex; gap:6px; }
.wh-edit-save { background:#7c5cff; color:#fff; border:none; border-radius:7px; padding:6px 14px; font-size:12px; font-weight:700; cursor:pointer; }
.wh-edit-cancel { background:none; border:1px solid #334155; color:#94a3b8; border-radius:7px; padding:6px 10px; font-size:12px; cursor:pointer; }
.wh-edit-delete { background:none; border:1px solid rgba(239,68,68,.3); color:#ef4444; border-radius:7px; padding:6px 10px; font-size:12px; cursor:pointer; }

/* Day quick-add */
.wh-day-add { border-top:1px solid #0f172a; padding-top:10px; }
.wh-day-add-row { display:flex; gap:6px; }
.wh-day-add-input { flex:1; background:#0f172a; border:1px solid #1e293b; border-radius:8px; padding:7px 10px; color:#e2e8f0; font-size:12px; outline:none; }
.wh-day-add-input::placeholder { color:#334155; }
.wh-day-add-input:focus { border-color:rgba(124,92,255,.4); }
.wh-day-add-amt { width:70px; }
.wh-day-add-btn { background:rgba(124,92,255,.2); border:1px solid rgba(124,92,255,.35); color:#a78bfa; border-radius:8px; padding:7px 12px; font-size:12px; font-weight:700; cursor:pointer; white-space:nowrap; }
.wh-day-add-btn:hover { background:rgba(124,92,255,.35); }

/* Register form */
.wh-register { background:rgba(15,23,42,1); border:1px solid rgba(124,92,255,.2); border-radius:14px; padding:16px; margin-top:14px; }
.wh-register-title { font-size:13px; font-weight:700; color:#a78bfa; margin-bottom:12px; }
.wh-tipo-row { display:flex; gap:6px; margin-bottom:10px; flex-wrap:wrap; }
.wh-tipo-btn { display:flex; flex-direction:column; align-items:center; gap:2px; background:#0f172a; border:1px solid #1e293b; border-radius:9px; padding:6px 10px; font-size:10px; color:#64748b; cursor:pointer; min-width:42px; }
.wh-tipo-btn span { font-size:17px; }
.wh-tipo-btn.active { background:rgba(124,92,255,.18); border-color:rgba(124,92,255,.5); color:#a78bfa; }
.wh-reg-row { display:flex; gap:8px; margin-bottom:8px; flex-wrap:wrap; }
.wh-reg-input { flex:1; min-width:0; background:#0f172a; border:1px solid #1e293b; border-radius:9px; padding:9px 12px; color:#e2e8f0; font-size:13px; outline:none; }
.wh-reg-input::placeholder { color:#334155; }
.wh-reg-input:focus { border-color:rgba(124,92,255,.5); }
.wh-reg-sm { width:78px; flex:none; }
.wh-reg-add { background:#7c5cff; color:#fff; border:none; border-radius:9px; padding:9px 18px; font-size:13px; font-weight:800; cursor:pointer; white-space:nowrap; }
.wh-reg-add:hover { background:#6d4fe0; }
.wh-pick-title { font-size:11px; font-weight:700; color:#94a3b8; margin-bottom:5px; }
.wh-pick-btn { flex:1; }
.wh-picks { display:flex; flex-wrap:wrap; gap:8px; margin-bottom:10px; }
.wh-picks-col { flex:1; min-width:130px; background:#0f172a; border:1px solid #1e293b; border-radius:12px; padding:10px 12px; }
.wh-picks-head { display:flex; justify-content:space-between; font-size:12px; font-weight:700; color:#e2e8f0; margin-bottom:6px; }
.wh-picks-row { display:flex; justify-content:space-between; font-size:12px; color:#94a3b8; padding:2px 0; }
.wh-picks-note { flex-basis:100%; font-size:11px; color:#64748b; }
.wh-person-row { display:flex; gap:6px; margin-bottom:8px; }
.wh-person-btn { flex:1; display:flex; align-items:center; justify-content:center; gap:5px; background:#0f172a; border:1px solid #1e293b; border-radius:9px; padding:8px 6px; font-size:12px; font-weight:600; color:#64748b; cursor:pointer; }
.wh-person-btn.active-me     { background:rgba(124,92,255,.18); border-color:rgba(124,92,255,.5); color:#a78bfa; }
.wh-person-btn.active-fergis { background:rgba(245,158,11,.15); border-color:rgba(245,158,11,.4); color:#f59e0b; }
.wh-person-btn.active-casa   { background:rgba(16,185,129,.15); border-color:rgba(16,185,129,.4); color:#10b981; }

.wh-empty { text-align:center; padding:20px; color:#334155; font-size:12px; }
.wh-entry-chips { display:flex; gap:4px; flex-wrap:wrap; margin-top:3px; }
.wh-cat-chip { display:inline-block; font-size:10px; font-weight:600; padding:1px 6px; border-radius:10px; background:rgba(100,116,139,.15); color:#64748b; border:1px solid rgba(100,116,139,.2); }

/* Sin precio */
.wh-entry-pending { border-color:rgba(245,158,11,.35) !important; background:rgba(245,158,11,.04); }
.wh-pending-badge { display:inline-flex; align-items:center; gap:3px; font-size:10px; font-weight:700; padding:2px 7px; border-radius:10px; background:rgba(245,158,11,.2); color:#f59e0b; border:1px solid rgba(245,158,11,.3); margin-top:2px; }
.wh-pending-amt { font-size:18px; color:#f59e0b; font-weight:900; min-width:22px; text-align:right; }
.wh-pending-banner { display:flex; align-items:center; justify-content:space-between; background:rgba(245,158,11,.1); border:1px solid rgba(245,158,11,.3); border-radius:10px; padding:10px 12px; margin-bottom:10px; }
.wh-pending-banner.urgent { background:rgba(239,68,68,.07); border-color:rgba(239,68,68,.3); }
.wh-pending-banner-left { display:flex; align-items:center; gap:8px; }
.wh-pending-dot { width:8px; height:8px; border-radius:50%; background:#f59e0b; flex-shrink:0; }
.wh-pending-dot.urgent { background:#ef4444; }
.wh-pending-title { font-size:12px; color:#fcd34d; font-weight:600; }
.wh-pending-title.urgent { color:#fca5a5; }
.wh-pending-sub { font-size:10px; color:#92400e; margin-top:1px; }
.wh-pending-sub.urgent { color:#7f1d1d; }
.wh-pending-cta { font-size:11px; font-weight:700; color:#f59e0b; background:rgba(245,158,11,.2); border:1px solid rgba(245,158,11,.4); border-radius:8px; padding:5px 10px; cursor:pointer; white-space:nowrap; }
.wh-sin-precio-toggle { width:100%; display:flex; align-items:center; justify-content:center; gap:6px; background:#0f172a; border:1px solid #1e293b; border-radius:9px; padding:9px 12px; font-size:12px; color:#64748b; cursor:pointer; margin-bottom:8px; }
.wh-sin-precio-toggle.active { background:rgba(245,158,11,.12); border-color:rgba(245,158,11,.4); color:#f59e0b; }
.wh-reg-add-sp { background:rgba(245,158,11,.2); color:#f59e0b; border:1px solid rgba(245,158,11,.4); border-radius:9px; padding:9px 18px; font-size:13px; font-weight:800; cursor:pointer; white-space:nowrap; }
/* En móvil no hay hover: los botones siempre visibles */
@media (hover: none) { .wh-entry-actions { opacity:1; } }
.wh-entry-info { cursor:pointer; }
.wh-edit-input-date { width:130px; }
.wh-edit-lbl { font-size:10px; color:#64748b; display:flex; flex-direction:column; gap:2px; }

/* De aquí al domingo */
.wh-card { background:#111a2e; border:1px solid #1e293b; border-radius:16px; padding:14px; margin-bottom:10px; }
.wh-card-t { font-size:15px; font-weight:700; color:#e2e8f0; margin-bottom:3px; }
.wh-card-t small { font-size:12px; font-weight:500; color:#94a3b8; margin-left:4px; }
.wh-card-s { font-size:13px; color:#94a3b8; line-height:1.45; }
.wh-card-m { font-size:14px; color:#e2e8f0; line-height:1.45; margin:5px 0; }
.wh-big { font-size:27px; font-weight:800; color:#a78bfa; margin:2px 0 3px; }
.wh-chips { display:flex; gap:8px; flex-wrap:wrap; margin-top:10px; }
.wh-chip { background:#1b2542; border:1px solid #33406b; color:#e2e8f0; border-radius:12px; min-height:40px; padding:8px 12px; font-size:13px; font-weight:600; cursor:pointer; }
.wh-chip.on { background:#6d4fe0; border-color:#6d4fe0; color:#fff; }
.wh-undo { margin-top:10px; font-size:13px; color:#6ee7b7; }
.wh-undo button, .wh-hid button { background:none; border:none; color:#a78bfa; font-size:13px; font-weight:700; text-decoration:underline; cursor:pointer; padding:6px; }
.wh-pds { display:grid; grid-template-columns:repeat(7,1fr); gap:5px; margin:12px 0 10px; }
.wh-pd { background:#1b2542; border:1px solid transparent; border-radius:10px; padding:7px 0 5px; text-align:center; color:#94a3b8; cursor:pointer; min-width:0; }
.wh-pd span { display:block; font-size:11px; } .wh-pd b { display:block; font-size:14px; color:#e2e8f0; margin:2px 0; } .wh-pd i { display:block; font-style:normal; font-size:11px; }
.wh-pd.now { border-color:#7c5cff; } .wh-pd.gap { background:none; border:1px dashed #64748b; }
.wh-pr { display:flex; align-items:center; gap:10px; width:100%; min-height:44px; padding:8px 0; background:none; border:none; border-top:1px solid #1e293b; color:#e2e8f0; font-size:14px; text-align:left; }
button.wh-pr { cursor:pointer; }
.wh-pr i { font-style:normal; font-size:18px; } .wh-pr span { flex:1; min-width:0; } .wh-pr small { display:block; color:#94a3b8; font-size:12px; margin-top:1px; }
.wh-pr-btns { margin:0 0 10px; } .wh-foot { padding-top:8px; border-top:1px solid #1e293b; } .wh-hid { padding-top:6px; }
.wh-fold { display:flex; justify-content:space-between; width:100%; background:none; border:1px solid #1e293b; border-radius:14px; color:#cbd5e1; font-size:14px; font-weight:600; padding:13px 14px; margin-bottom:8px; cursor:pointer; }
.wh-card .wh-register { padding:12px 0 0; margin-top:12px; background:none; border:none; border-top:1px solid #1e293b; border-radius:0; }

/* Productos de una compra */
.wh-items-chip { display:inline-block; font-size:10px; font-weight:700; padding:1px 7px; border-radius:10px; background:rgba(16,185,129,.12); color:#10b981; border:1px solid rgba(16,185,129,.3); cursor:pointer; }
.wh-items { margin:2px 0 8px 44px; border-left:2px solid rgba(16,185,129,.25); padding-left:8px; }
.wh-item { display:flex; align-items:center; gap:6px; padding:5px 4px; border-radius:6px; }
.wh-item:hover { background:rgba(255,255,255,.02); }
.wh-item-name { flex:1; min-width:0; font-size:12px; color:#cbd5e1; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; cursor:pointer; }
.wh-item-qty { font-size:10px; color:#64748b; white-space:nowrap; }
.wh-item-amt { font-size:12px; font-weight:700; color:#94a3b8; min-width:56px; text-align:right; }
.wh-item-edit { background:rgba(16,185,129,.06); border:1px solid rgba(16,185,129,.2); border-radius:8px; padding:8px; margin:3px 0; }
.wh-items-total { font-size:10px; color:#64748b; padding:4px; }
.wh-edit-amt-hint { font-size:10px; color:#f59e0b; margin-bottom:4px; display:flex; align-items:center; gap:4px; }
.wh-edit-input-amt-pending { border-color:rgba(245,158,11,.5) !important; background:rgba(245,158,11,.08) !important; color:#fcd34d !important; }
`;

  const el = document.createElement("style");
  el.id = "wh-styles-v2";
  document.head.appendChild(el);
  el.textContent = css;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function timeStr(e) {
  const s = String(e.date || "");
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return "";
  const d = parseLocalDate(s);
  if (isNaN(d)) return "";
  return `${String(d.getHours()).padStart(2,"0")}:${String(d.getMinutes()).padStart(2,"0")}`;
}

function dayLabel(isoDate) {
  const d = new Date(isoDate + "T12:00:00");
  const dow = (d.getDay() + 6) % 7; // 0=Mon
  return { full: DAY_NAMES_FULL[dow], short: DAY_NAMES[dow], date: d.getDate(), month: MONTHS_SHORT[d.getMonth()] };
}

function tipoForEntry(e) {
  const t = String(e._type || "otro");
  if (WEEK_PICK_MAP.has(t)) return WEEK_PICK_MAP.get(t);
  return TIPO_MAP.get(t) || TIPO_MAP.get("otro");
}

function personChip(person) {
  const cfg = PERSON_CFG[person] || PERSON_CFG.me;
  return `<span class="wh-entry-person" style="background:${cfg.bg};color:${cfg.color};">${cfg.label}</span>`;
}

function categoryPill(e) {
  const pick = WEEK_PICK_MAP.get(e._type);
  if (pick) return `<span class="wh-cat-chip">${pick.emoji} ${pick.label} · ${PLACE_CFG[pick.place].short}</span>`;
  const tipo = tipoForEntry(e);
  const isFood = ["desayuno", "almuerzo", "cena"].includes(tipo.id);
  const lugar = isFood ? (/en casa/i.test(String(e.category || "")) ? " · Casa" : " · Calle") : "";
  return `<span class="wh-cat-chip">${tipo.emoji} ${tipo.label}${lugar}</span>`;
}

/** Los dos grupos de botones: compras en el trabajo y compras en la casa. */
function pickButtons(selected, attr, handler) {
  return Object.entries(PLACE_CFG).map(([place, cfg]) => `
    <div class="wh-pick-title">${cfg.emoji} ${cfg.label}</div>
    <div class="wh-tipo-row">${WEEK_PICKS.filter((p) => p.place === place).map((p) => `
      <button class="wh-tipo-btn wh-pick-btn${selected === p.id ? " active" : ""}" ${attr}="${p.id}" onclick="${handler}('${p.id}')"><span>${p.emoji}</span>${p.label}</button>`).join("")}
    </div>`).join("");
}

/** Cuánto va en cada opción esta semana (lo elegido a mano y lo que se reconoce en los movimientos). */
function renderPicks(lines) {
  const { totals, unknown } = pickTotals(lines);
  return `
    <div class="wh-picks">
      ${Object.entries(PLACE_CFG).map(([place, cfg]) => {
        const picks = WEEK_PICKS.filter((p) => p.place === place);
        return `
        <div class="wh-picks-col">
          <div class="wh-picks-head"><span>${cfg.emoji} ${cfg.short}</span><b>${fmtPen(picks.reduce((s, p) => s + totals[p.id], 0))}</b></div>
          ${picks.map((p) => `<div class="wh-picks-row"><span>${p.emoji} ${p.label}</span><span>${fmtPen(totals[p.id])}</span></div>`).join("")}
        </div>`;
      }).join("")}
      ${unknown > 0 ? `<div class="wh-picks-note">${fmtPen(unknown)} de mercado sin detalle: toca ✏️ en el gasto para elegir qué fue.</div>` : ""}
    </div>`;
}

function deltaHtml(curr, prev) {
  if (!prev) return "";
  const diff = curr - prev;
  const sign = diff > 0 ? "+" : "";
  const cls = diff < 0 ? "wh-delta-down" : diff > 0 ? "wh-delta-up" : "wh-delta-eq";
  return `<span class="wh-grand-delta ${cls}">${sign}${fmtPen(Math.abs(diff))}</span>`;
}

// ─── SVG bar chart ────────────────────────────────────────────────────────────

function renderBarChart(dayEntries, weekKey) {
  const mon = mondayOfWeek(weekKey);
  const today = localDateKey(new Date());
  const W = 294, CH = 60, LH = 20, H = CH + LH;
  const barW = 28, gap = 14, x0 = 7;

  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(mon); d.setDate(mon.getDate() + i);
    return localDateKey(d);
  });

  const totals = days.map((dk) => {
    const entries = dayEntries[dk] || [];
    return { me: 0, fergis: 0, casa: 0, total: 0, entries: entries.map(e => ({ p: e._person, amt: Number(e.amount) || 0 })) };
  });
  totals.forEach((t, i) => {
    for (const e of t.entries) {
      t[e.p] = (t[e.p] || 0) + e.amt;
      t.total += e.amt;
    }
  });

  const maxT = Math.max(...totals.map(t => t.total), 1);

  const bars = days.map((dk, i) => {
    const x = x0 + i * (barW + gap);
    const t = totals[i];
    const isToday = dk === today;
    const lbl = dayLabel(dk);
    const textFill = isToday ? "#a78bfa" : "#475569";

    let barsEl = "";
    if (t.total > 0) {
      const totalH = Math.max(5, Math.round((t.total / maxT) * CH));
      let curY = CH;
      const parts = [
        { key: "me",     color: "#7c5cff" },
        { key: "casa",   color: "#10b981" },
        { key: "fergis", color: "#f59e0b" },
      ];
      for (const { key, color } of parts) {
        const h = t[key] > 0 ? Math.max(2, Math.round((t[key] / t.total) * totalH)) : 0;
        if (h > 0) { curY -= h; barsEl += `<rect x="${x}" y="${curY}" width="${barW}" height="${h}" fill="${color}" rx="3"/>`; }
      }
      // Amount label above bar
      if (totalH > 10) {
        const labelY = CH - totalH - 3;
        if (labelY > 2) {
          const amtStr = t.total >= 100 ? `${Math.round(t.total)}` : t.total.toFixed(0);
          barsEl += `<text x="${x + barW/2}" y="${labelY}" text-anchor="middle" font-size="8" fill="#94a3b8" font-family="system-ui">${amtStr}</text>`;
        }
      }
    } else {
      barsEl += `<rect x="${x}" y="${CH - 2}" width="${barW}" height="2" fill="#1e293b" rx="1"/>`;
    }
    // Today indicator dot
    const dotEl = isToday ? `<circle cx="${x + barW/2}" cy="${CH + 13}" r="2.5" fill="#7c5cff"/>` : "";
    const labelEl = `<text x="${x + barW/2}" y="${CH + (isToday ? 11 : 14)}" text-anchor="middle" font-size="${isToday ? 10 : 9}" fill="${textFill}" font-weight="${isToday ? 700 : 400}" font-family="system-ui">${lbl.short}</text>`;
    return barsEl + dotEl + labelEl;
  });

  return `
    <div class="wh-chart">
      <div class="wh-chart-title">Gasto diario</div>
      <svg viewBox="0 0 ${W} ${H}" width="100%" style="display:block;">${bars.join("")}</svg>
      <div class="wh-chart-legend">
        <div class="wh-chart-legend-item"><div class="wh-chart-legend-dot" style="background:#7c5cff"></div>Yo</div>
        <div class="wh-chart-legend-item"><div class="wh-chart-legend-dot" style="background:#10b981"></div>Casa</div>
        <div class="wh-chart-legend-item"><div class="wh-chart-legend-dot" style="background:#f59e0b"></div>Fergis</div>
      </div>
    </div>`;
}

// ─── Cómo se arma tu semana (aprende) ─────────────────────────────────────────

let _learnBusy = false;
let _learnError = "";
let _learnTried = false;
let _vitalOpen = "";             // "vital" | "util" | "gusto" abierto en la lista
let _vitalNames = {};            // key → nombre, para los clics

function sparkline(series) {
  const W = 84, H = 24, n = series.length;
  const max = Math.max(...series, 1);
  const pts = series.map((v, i) => `${n > 1 ? Math.round((i / (n - 1)) * (W - 4)) + 2 : W / 2},${Math.round(H - 3 - (v / max) * (H - 6))}`);
  const last = pts[pts.length - 1].split(",");
  return `<svg class="wh-spark" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><polyline points="${pts.join(" ")}" fill="none" stroke="#7c5cff" stroke-width="1.6" stroke-linejoin="round"/><circle cx="${last[0]}" cy="${last[1]}" r="2.6" fill="#a78bfa"/></svg>`;
}

function maybeLearn(prepared, force = false) {
  if (_learnBusy) return;
  const settings = getClaudeSettings();
  if (!settings.apiKey) { if (force) { _learnError = "Falta la clave de Claude en Ajustes"; rerender(); } return; }
  const learning = loadLearning();
  const withData = prepared.filter((w) => w.total > 0).length;
  if (!force && (_learnTried || withData < 2 || !shouldRelearn(learning))) return;
  _learnTried = true;
  _learnBusy = true;
  _learnError = "";
  const manual = loadManualLabels();
  const digest = buildDigest(prepared, { manual, ai: learning?.labels || {} });
  learnWithAI({
    digest, apiKey: settings.apiKey, previous: learning,
    onUsage: (usage) => recordUsage({ kind: "semana", model: LEARN_MODEL, usage }),
  }).then((res) => { saveLearning(res); })
    .catch((e) => { _learnError = e?.message || "No se pudo aprender"; })
    .finally(() => { _learnBusy = false; rerender(); });
  if (force) rerender();
}

function renderLearning(prepared, noted) {
  const learning = loadLearning();
  const manual = loadManualLabels();
  const products = state.products || [];
  const opts = { manual, ai: learning?.labels || {}, products };
  const cur = prepared[prepared.length - 1];
  if (!cur || !cur.lines.length) return "";

  // Termómetro
  const th = thermometer(prepared, localDateKey(new Date()));
  const thCfg = { bien: { c: "#34d399", t: "Como siempre o menos" }, atento: { c: "#fbbf24", t: "Un poco más que otras semanas" }, alto: { c: "#fbbf24", t: "Más que otras semanas" } };
  const today = localDateKey(new Date());
  const missing = cur.dayKeys.filter((dk) => dk < today && !noted.has(dk)).length;
  const thHtml = missing ? `<div class="wh-cls-sub" style="text-align:left;margin-bottom:8px">Hay ${missing} ${missing === 1 ? "día" : "días"} sin anotar en esta semana: cuando ${missing === 1 ? "lo completes" : "los completes"}, la comparo con las otras.</div>` : th ? (() => {
    const cfg = thCfg[th.status];
    const pct = Math.min(100, Math.round((th.actual / Math.max(th.weekExpected, th.actual, 1)) * 100));
    const mark = Math.min(100, Math.round((th.expected / Math.max(th.weekExpected, th.actual, 1)) * 100));
    return `
      <div class="wh-th">
        <div class="wh-th-top"><span class="wh-th-state" style="color:${cfg.c}">● ${cfg.t}</span><span class="wh-cls-sub">${DAY_NAMES_FULL[th.dayIdx]}</span></div>
        <div class="wh-th-txt">Llevas <b>${fmtPen(th.actual)}</b>; a esta altura sueles llevar ${fmtPen(th.expected)}. Semana típica: ${fmtPen(th.weekExpected)}.</div>
        <div class="wh-th-bar"><div class="wh-th-fill" style="width:${pct}%;background:${cfg.c}"></div><div class="wh-th-mark" style="left:${mark}%"></div></div>
      </div>`;
  })() : `<div class="wh-cls-sub" style="text-align:left;margin-bottom:8px">Con 2 semanas de al menos 5 días anotados las puedo comparar.</div>`;

  // Bloques
  const stats = blockStats(prepared);
  const blocksHtml = stats.map((b) => {
    const phrase = learning?.blocks?.[b.id] || fallbackPhrase(b);
    const tr = b.avg ? (b.current > b.avg * 1.15 ? `<span class="wh-tr wh-tr-up">▲ ${fmtPen(b.current - b.avg)}</span>` : b.current < b.avg * 0.85 ? `<span class="wh-tr wh-tr-down">▼ ${fmtPen(b.avg - b.current)}</span>` : `<span class="wh-tr wh-tr-eq">= normal</span>`) : "";
    return `
      <div class="wh-blk">
        <div class="wh-blk-top">
          <span class="wh-blk-name">${b.emoji} ${b.label}</span>
          ${sparkline(b.series)}
          <span class="wh-blk-amt">${fmtPen(b.current)}${tr}</span>
        </div>
        <div class="wh-blk-txt">${escapeHtml(phrase)}</div>
      </div>`;
  }).join("");

  // Vital / Útil / Gusto
  const split = vitalSplit(cur.lines, opts);
  const totalSplit = split.vital + split.util + split.gusto || 1;
  _vitalNames = {};
  const vitalHtml = `
    <div class="wh-vu">
      <div class="wh-vu-bar">${Object.keys(LABELS).map((id) => `<div style="width:${(split[id] / totalSplit) * 100}%" class="wh-vu-seg wh-vu-${id}"></div>`).join("")}</div>
      <div class="wh-vu-chips">${Object.entries(LABELS).map(([id, cfg]) => `
        <button class="wh-vu-chip ${_vitalOpen === id ? "on" : ""}" onclick="weeklyHouseVitalOpen('${id}')">${cfg.emoji} ${cfg.label} ${fmtPen(split[id])}</button>`).join("")}</div>
      ${_vitalOpen ? `<div class="wh-its">${split.items[_vitalOpen].map((it) => {
        _vitalNames[it.key] = it.name;
        return `<div class="wh-it"><span class="wh-it-name">${escapeHtml(it.name)}${it.count > 1 ? ` ×${it.count}` : ""} <span class="wh-cat-meta">${it.source === "manual" ? "· tú" : it.source === "ia" ? "· IA" : ""}</span></span><span class="wh-it-amt">${fmtPen(it.total)}</span><button class="wh-act-btn" title="Cambiar etiqueta" onclick="weeklyHouseCycleLabel(${escapeHtml(JSON.stringify(it.key))})">↻</button></div>`;
      }).join("") || `<div class="wh-cls-sub" style="text-align:left">Nada aquí esta semana.</div>`}
        <div class="wh-cls-sub" style="text-align:left;margin-top:4px">↻ cambia la etiqueta; tu corrección manda y la IA aprende de ella.</div></div>` : ""}
    </div>`;

  // Semana perfecta
  const ideal = idealWeek(prepared, opts);
  const idealHtml = ideal ? `
    <div class="wh-ideal">
      <div class="wh-blk-top"><span class="wh-blk-name">🎯 Tu semana perfecta</span><span class="wh-blk-amt">${fmtPen(ideal.total)}</span></div>
      <div class="wh-cls-sub" style="text-align:left;margin-bottom:6px">Lo vital y útil que sueles gastar, con poco margen para gustos (aprendido de ${ideal.weeks} semanas).</div>
      ${ideal.blocks.map((b) => {
        const max = Math.max(b.ideal, b.real, 1);
        const over = b.real > b.ideal;
        return `<div class="wh-ideal-row"><span class="wh-ideal-lbl">${b.emoji} ${b.label}</span>
          <div class="wh-ideal-bar"><div class="wh-ideal-real ${over ? "over" : ""}" style="width:${Math.round((b.real / max) * 100)}%"></div><div class="wh-th-mark" style="left:${Math.round((b.ideal / max) * 100)}%"></div></div>
          <span class="wh-ideal-amt">${fmtPen(b.real)} / ${fmtPen(b.ideal)}</span></div>`;
      }).join("")}
      ${ideal.trim.length ? `<div class="wh-blk-txt" style="margin-top:6px">✂️ Para acercarte: ${ideal.trim.map((t) => `${escapeHtml(t.name)} (${fmtPen(t.total)})`).join(", ")}</div>` : ""}
    </div>` : "";

  const when = learning?.at ? new Date(learning.at) : null;
  const status = _learnBusy ? "🧠 Aprendiendo…"
    : _learnError ? `⚠️ ${escapeHtml(_learnError)}`
    : when ? `Aprendido el ${when.getDate()} ${MONTHS_SHORT[when.getMonth()]}` : "Aún sin aprender con IA";
  return `
    <div class="wh-cls">
      <div class="wh-cls-head">
        <div class="wh-breakdown-title" style="margin:0">🧠 Cómo se arma tu semana</div>
        <div style="display:flex;gap:6px">
          <button class="wh-relearn" onclick="weeklyHouseOpenChef()" title="Cuéntale al Chef qué van a comer y lo desglosa">🍳 Planear comidas</button>
          <button class="wh-relearn" onclick="weeklyHouseRelearn()" ${_learnBusy ? "disabled" : ""}>🔄 Reaprender</button>
        </div>
      </div>
      <div class="wh-cls-sub" style="text-align:left;margin:-4px 0 8px">${status}</div>
      ${thHtml}
      ${learning?.tip ? `<div class="wh-tip">💡 ${escapeHtml(learning.tip)}</div>` : ""}
      ${blocksHtml}
      ${vitalHtml}
      ${idealHtml}
    </div>`;
}

// ─── Clasificador de la semana ────────────────────────────────────────────────

function trendHtml(t) {
  if (!t) return "";
  if (t.dir === "new") return `<span class="wh-tr wh-tr-new">nuevo</span>`;
  if (t.dir === "eq") return `<span class="wh-tr wh-tr-eq">= normal</span>`;
  const up = t.dir === "up";
  return `<span class="wh-tr ${up ? "wh-tr-up" : "wh-tr-down"}">${up ? "▲" : "▼"} ${fmtPen(Math.abs(t.delta))}</span>`;
}

function loadWeekClassCache() {
  try { return JSON.parse(localStorage.getItem("memorycarl_week_class_dict") || "{}") || {}; } catch { return {}; }
}

/** Árbol categoría → grupo → producto, con tendencia contra las 4 semanas anteriores. */
function renderClassifier(dayEntries, previous) {
  const b = buildWeekBreakdown(dayEntries, previous, {
    history: state.shoppingHistory || [],
    products: state.products || [],
    classCache: loadWeekClassCache(),
  });
  if (!b.cats.length) return "";
  const maxCat = b.cats[0].total || 1;
  const sub = b.weeksCompared
    ? `vs promedio de ${b.weeksCompared} semana${b.weeksCompared > 1 ? "s" : ""} (${fmtPen(b.avg)})`
    : "Aún no hay semanas anteriores para comparar";
  const qtyTxt = (it) => (it.count > 1 ? ` ×${it.count}` : "");
  return `
    <div class="wh-cls">
      <div class="wh-cls-head">
        <div class="wh-breakdown-title" style="margin:0">🔎 Dónde se fue la plata</div>
        <div class="wh-cls-sub">${sub}</div>
      </div>
      ${b.insights.length ? `<ul class="wh-ins">${b.insights.map((t) => `<li>${escapeHtml(t)}</li>`).join("")}</ul>` : ""}
      ${b.cats.map((c) => {
        _renderedGroups[c.id] = c.groups.map((g) => g.id);
        const open = _openCats.has(c.id);
        return `
          <div class="wh-cat">
            <div class="wh-cat-row" onclick="weeklyHouseToggleCat('${c.id}')">
              <span class="wh-tw">${open ? "▾" : "▸"}</span>
              <span style="font-size:16px">${c.emoji}</span>
              <div class="wh-cat-name">${escapeHtml(c.label)}
                <div class="wh-cat-meta">${c.count} ${c.count === 1 ? "gasto" : "gastos"} · ${Math.round(c.share * 100)}%</div>
                <div class="wh-cat-bar"><div class="wh-cat-fill" style="width:${Math.round((c.total / maxCat) * 100)}%"></div></div>
              </div>
              <div class="wh-cat-amt">${fmtPen(c.total)}${trendHtml(c.trend)}</div>
            </div>
            ${open ? `<div class="wh-grps">${c.groups.map((g, gi) => {
              const gOpen = _openGroups.has(`${c.id}|${g.id}`);
              return `
                <div class="wh-grp-row" onclick="weeklyHouseToggleGroup('${c.id}', ${gi})">
                  <span class="wh-tw">${gOpen ? "▾" : "▸"}</span>
                  <div class="wh-grp-name">${escapeHtml(g.label)} <span class="wh-cat-meta">· ${g.items.length} ${g.items.length === 1 ? "cosa" : "cosas"}</span></div>
                  <div class="wh-grp-amt">${fmtPen(g.total)}${trendHtml(g.trend)}</div>
                </div>
                ${gOpen ? `<div class="wh-its">${g.items.map((it) => `
                  <div class="wh-it"><span class="wh-it-name">${escapeHtml(it.name)}${qtyTxt(it)}</span><span class="wh-it-amt">${fmtPen(it.total)}</span></div>`).join("")}</div>` : ""}`;
            }).join("")}</div>` : ""}
          </div>`;
      }).join("")}
    </div>`;
}

// ─── Single entry ─────────────────────────────────────────────────────────────


function renderEntry(e, dayKey) {
  if (_editingId === e.id) return renderEntryEdit(e, dayKey);
  if (_confirmDeleteId === e.id) return renderConfirmDelete(e);

  const t = timeStr(e);
  const tipo = tipoForEntry(e);
  const amt = Number(e.amount) || 0;
  const label = String(e.note || e.category || "—");
  const isPending = !!e.pending_price;
  const hist = purchaseFor(e);
  const nItems = hist ? (hist.items || []).length : 0;
  const itemsOpen = nItems > 0 && _expandedItems.has(e.id);
  const itemsChip = nItems > 0
    ? `<span class="wh-items-chip" onclick="event.stopPropagation();weeklyHouseToggleItems('${e.id}')">🧾 ${nItems} producto${nItems > 1 ? "s" : ""} ${itemsOpen ? "▴" : "▾"}</span>`
    : "";

  return `
    <div class="wh-entry ${isPending ? "wh-entry-pending" : ""}" data-entry-id="${e.id}">
      <div class="wh-entry-time">${t || "——"}</div>
      <div class="wh-entry-emoji">${tipo.emoji}</div>
      <div class="wh-entry-info" onclick="${nItems > 0 ? `weeklyHouseToggleItems('${e.id}')` : `weeklyHouseEditStart('${e.id}')`}">
        <div class="wh-entry-label">${escapeHtml(label)}</div>
        ${isPending
          ? `<span class="wh-pending-badge">💰 Sin precio</span>`
          : `<div class="wh-entry-chips">${personChip(e._person || "me")}${categoryPill(e)}${itemsChip}</div>`}
      </div>
      ${isPending
        ? `<div class="wh-pending-amt" onclick="weeklyHouseEditStart('${e.id}')">?</div>`
        : `<div class="wh-entry-amt">${amt > 0 ? fmtPen(amt) : "s/p"}</div>`}
      <div class="wh-entry-actions">
        <button class="wh-act-btn" onclick="weeklyHouseEditStart('${e.id}')">✏️</button>
        <button class="wh-act-btn wh-act-skip" title="No contar en la semana (no se borra)" onclick="weeklyHouseSetExcluded('${e.id}',true)">🚫</button>
      </div>
    </div>
    ${itemsOpen ? renderItemsPanel(e, hist) : ""}`;
}

// ─── Productos de una compra (La Canasta) ─────────────────────────────────────

/** Compra de La Canasta ligada a un gasto (solo el gasto principal, no los "aparte"). */
function purchaseFor(e) {
  if (!e || e.source !== "shopping" || !e.sourceListId) return null;
  if (String(e.sourceListId).includes("__")) return null;
  const hist = (state.shoppingHistory || []).find(h => h && h.sourceListId === e.sourceListId);
  return hist && Array.isArray(hist.items) && hist.items.length ? hist : null;
}

function itemTotal(it) {
  return Math.round((Number(it.price) || 0) * (Number(it.qty) || 1) * 100) / 100;
}

function renderItemsPanel(e, hist) {
  const rows = hist.items.map((it, i) => {
    const key = `${e.id}:${i}`;
    const weighed = Number(it.weight_g) > 0;
    if (_editingItem === key) {
      return `
        <div class="wh-item-edit">
          <div class="wh-edit-row">
            <input class="wh-edit-input wh-edit-input-desc" id="wh-it-name" value="${escapeHtml(it.name || "")}" placeholder="Producto" />
          </div>
          <div class="wh-edit-row">
            ${weighed
              ? `<label class="wh-edit-lbl">Gramos<input class="wh-edit-input wh-edit-input-amt" id="wh-it-g" type="number" min="0" step="10" value="${Number(it.weight_g) || ""}" /></label>`
              : `<label class="wh-edit-lbl">Cant.<input class="wh-edit-input wh-edit-input-amt" id="wh-it-qty" type="number" min="0.01" step="1" value="${Number(it.qty) || 1}" /></label>`}
            <label class="wh-edit-lbl">${weighed ? "Pagado S/" : "Precio c/u S/"}<input class="wh-edit-input wh-edit-input-amt" id="wh-it-price" type="number" min="0" step="0.1" value="${Number(it.price) || ""}" /></label>
          </div>
          <div class="wh-edit-actions">
            <button class="wh-edit-save" onclick="weeklyHouseSaveItem('${e.id}',${i})">✓ Guardar</button>
            <button class="wh-edit-cancel" onclick="weeklyHouseItemCancel()">Cancelar</button>
            <button class="wh-edit-delete" onclick="weeklyHouseRemoveItem('${e.id}',${i})">🗑 Quitar</button>
          </div>
        </div>`;
    }
    const qtyTxt = weighed ? `${Number(it.weight_g)} g` : `${Number(it.qty) || 1} × ${fmtPen(it.price)}`;
    return `
      <div class="wh-item">
        <div class="wh-item-name" onclick="weeklyHouseEditItem('${e.id}',${i})">${escapeHtml(it.name || "—")}</div>
        <div class="wh-item-qty">${qtyTxt}</div>
        <div class="wh-item-amt">${fmtPen(itemTotal(it))}</div>
        <button class="wh-act-btn" onclick="weeklyHouseEditItem('${e.id}',${i})">✏️</button>
      </div>`;
  }).join("");
  const total = hist.items.reduce((s, it) => s + itemTotal(it), 0);
  return `
    <div class="wh-items">
      ${rows}
      <div class="wh-items-total">Total compra: ${fmtPen(total)}${hist.store ? ` · ${escapeHtml(hist.store)}` : ""}</div>
    </div>`;
}

function renderEntryEdit(e, dayKey) {
  const t = timeStr(e);
  const amt = Number(e.amount) || 0;
  const rawLabel = String(e.note || e.category || "");
  // Strip meal prefix like "🍽️ Desayuno · " from description
  const label = rawLabel.replace(/^🍽️\s*\w+\s*·\s*/, "").trim();

  const personBtns = [
    { id: "me",     emoji: "👤", label: "Yo"    },
    { id: "fergis", emoji: "👩", label: "Fergis" },
    { id: "casa",   emoji: "🏠", label: "Casa"   },
  ].map(p => `
    <button class="wh-person-btn ${_editPerson === p.id ? `active-${p.id}` : ""}" data-edit-p="${p.id}" onclick="weeklyHouseSetEditPerson('${p.id}')">
      ${p.emoji} ${p.label}
    </button>`).join("");

  const isPending = !!e.pending_price;

  return `
    <div class="wh-entry-edit">
      ${pickButtons(_editTipo, "data-edit-tipo", "weeklyHouseSetEditTipo")}
      <div class="wh-person-row" style="margin-bottom:10px;">${personBtns}</div>
      ${isPending ? `<div class="wh-edit-amt-hint">💰 Falta el precio — ¿cuánto costó?</div>` : ""}
      <div class="wh-edit-row">
        <input class="wh-edit-input wh-edit-input-desc" id="wh-ei-desc" value="${escapeHtml(label)}" placeholder="Descripción" />
        <input class="wh-edit-input wh-edit-input-amt ${isPending ? "wh-edit-input-amt-pending" : ""}" id="wh-ei-amt" type="number" value="${amt > 0 ? amt : ""}" placeholder="S/" min="0" step="0.5" />
      </div>
      <div class="wh-edit-row">
        <label class="wh-edit-lbl">Fecha<input class="wh-edit-input wh-edit-input-date" id="wh-ei-date" type="date" value="${localDateKey(e.date) || dayKey}" /></label>
        <label class="wh-edit-lbl">Hora<input class="wh-edit-input wh-edit-input-time" id="wh-ei-time" type="time" value="${t || ""}" /></label>
      </div>
      <div class="wh-edit-row">
        <div class="wh-edit-actions">
          <button class="wh-edit-save"   onclick="weeklyHouseSaveEdit('${e.id}')">✓ Guardar</button>
          <button class="wh-edit-cancel" onclick="weeklyHouseEditCancel()">Cancelar</button>
          <button class="wh-edit-skip" title="Sigue en Finanzas, pero no suma en la semana" onclick="weeklyHouseSetExcluded('${e.id}',true)">🚫 No contar</button>
          <button class="wh-edit-delete" title="Borra el gasto de Finanzas" onclick="weeklyHouseDeleteConfirm('${e.id}')">🗑 Borrar</button>
        </div>
      </div>
    </div>`;
}

function renderConfirmDelete(e) {
  return `
    <div class="wh-confirm-del">
      <span class="wh-confirm-del-txt">¿Borrar "${escapeHtml(String(e.note || e.category || "").substring(0,24))}" del todo? También se borra de Finanzas.</span>
      <div class="wh-confirm-del-btns">
        <button class="wh-confirm-del-skip" onclick="weeklyHouseSetExcluded('${e.id}',true)">🚫 Solo no contar</button>
        <button class="wh-confirm-del-yes" onclick="weeklyHouseDeleteDo('${e.id}')">Borrar del todo</button>
        <button class="wh-confirm-del-no"  onclick="weeklyHouseEditCancel()">Cancelar</button>
      </div>
    </div>`;
}

// ─── Day accordion ────────────────────────────────────────────────────────────

function renderDay(dayKey, entries) {
  const lbl = dayLabel(dayKey);
  const today = localDateKey(new Date());
  const isToday = dayKey === today;
  const isOpen = _expandedDays.has(dayKey);
  const dayTotal = entries.reduce((s, e) => s + (Number(e.amount) || 0), 0);
  const countTxt = entries.length > 0 ? `${entries.length} gasto${entries.length > 1 ? "s" : ""}` : "";

  return `
    <div class="wh-day ${isToday ? "wh-day-today" : ""}" id="wh-day-${dayKey}">
      <div class="wh-day-header" onclick="weeklyHouseToggleDay('${dayKey}')">
        <div class="wh-day-name-block">
          <div class="wh-day-name ${isToday ? "wh-today" : ""}">${lbl.full}${isToday ? " · hoy" : ""}</div>
          <div class="wh-day-date">${lbl.date} ${lbl.month}</div>
        </div>
        <div class="wh-day-right">
          ${dayTotal > 0 ? `<div class="wh-day-total">${fmtPen(dayTotal)}</div>` : ""}
          ${countTxt ? `<div class="wh-day-count">${countTxt}</div>` : ""}
          <div class="wh-day-toggle ${isOpen ? "open" : ""}">▾</div>
        </div>
      </div>
      ${isOpen ? `
        <div class="wh-day-body">
          <div class="wh-timeline">
            ${entries.length
              ? entries.map(e => renderEntry(e, dayKey)).join("")
              : `<div class="wh-empty">Sin gastos este día</div>`}
          </div>
          <div class="wh-day-add">
            <div class="wh-day-add-row">
              <input class="wh-day-add-input" id="wh-quick-desc-${dayKey}" placeholder="¿Qué?" />
              <input class="wh-day-add-input wh-day-add-amt" id="wh-quick-amt-${dayKey}" type="number" min="0" step="0.5" placeholder="S/" />
              <button class="wh-day-add-btn" onclick="weeklyHouseQuickAdd('${dayKey}')">+ Agregar</button>
            </div>
          </div>
        </div>
      ` : ""}
    </div>`;
}

// ─── No cuentan en la semana ──────────────────────────────────────────────────

function renderExcluded(list) {
  if (!list.length) return "";
  const total = list.reduce((s, e) => s + (Number(e.amount) || 0), 0);
  return `
    <div class="wh-excluded">
      <div class="wh-excluded-head" onclick="weeklyHouseToggleExcluded()">
        <span>🚫 No cuentan en la semana · ${list.length} · ${fmtPen(total)}</span>
        <span>${_excludedOpen ? "▴" : "▾"}</span>
      </div>
      ${_excludedOpen ? list.map((e) => {
        const lbl = dayLabel(localDateKey(e.date));
        return `
        <div class="wh-excluded-row">
          <span>${lbl.date} ${lbl.month}</span>
          <span class="lbl">${escapeHtml(String(e.note || e.category || "—"))}</span>
          <span>${fmtPen(e.amount)}</span>
          <button class="wh-excluded-back" onclick="weeklyHouseSetExcluded('${e.id}',false)">↩ Contar</button>
        </div>`;
      }).join("") : ""}
    </div>`;
}

// ─── Register form ────────────────────────────────────────────────────────────

function renderRegister() {
  const mon = mondayOfWeek(_weekKey);
  const sun = sundayOfWeek(_weekKey);
  const minDate = localDateKey(mon);
  const maxDate = localDateKey(sun);
  const todayStr = localDateKey(new Date());
  const def = todayStr >= minDate && todayStr <= maxDate ? todayStr : maxDate;
  const nowTime = new Date().toTimeString().slice(0, 5);

  const personBtns = [
    { id: "me",     emoji: "👤", label: "Yo"    },
    { id: "fergis", emoji: "👩", label: "Fergis" },
    { id: "casa",   emoji: "🏠", label: "Casa"   },
  ].map(p => `
    <button class="wh-person-btn ${_registerPerson === p.id ? `active-${p.id}` : ""}" data-p="${p.id}" onclick="weeklyHouseSetPerson('${p.id}')">
      ${p.emoji} ${p.label}
    </button>`).join("");

  return `
    <div class="wh-register">
      <div class="wh-register-title">✏️ Registrar gasto</div>
      ${pickButtons(_registerTipo, "data-tipo", "weeklyHouseSetTipo")}
      <div class="wh-person-row">${personBtns}</div>
      <div class="wh-reg-row">
        <input id="wh-reg-desc" class="wh-reg-input" placeholder="¿Qué compraste / pagaste?" autocomplete="off" />
      </div>
      <button id="wh-sin-precio-btn" class="wh-sin-precio-toggle ${_registerSinPrecio ? "active" : ""}" onclick="weeklyHouseToggleSinPrecio()">
        💰 No tengo el precio ahora
      </button>
      <div class="wh-reg-row" id="wh-reg-amt-row" style="${_registerSinPrecio ? "opacity:0.3;pointer-events:none;" : ""}">
        <input id="wh-reg-amt"  class="wh-reg-input wh-reg-sm" type="number" min="0" step="0.5" placeholder="S/" />
        <input id="wh-reg-time" class="wh-reg-input wh-reg-sm" type="time" value="${nowTime}" />
        <input id="wh-reg-date" class="wh-reg-input wh-reg-sm" type="date" value="${def}" min="${minDate}" max="${maxDate}" />
        <button id="wh-reg-add-btn" class="${_registerSinPrecio ? "wh-reg-add-sp" : "wh-reg-add"}" onclick="weeklyHouseRegister()">${_registerSinPrecio ? "📌 Guardar sin precio" : "Agregar"}</button>
      </div>
    </div>`;
}

// ─── Main render ──────────────────────────────────────────────────────────────

export function renderWeeklyHouseTab() {
  ensureStyles();

  if (typeof state === "undefined") return `<div class="wh-empty">Estado no disponible.</div>`;

  const isCurrentWeek = _weekKey === currentWeekKey();
  const prevKey = prevWeekKey(_weekKey);

  const dayEntries = buildDayEntries(_weekKey, state);
  _dayEntriesCache = dayEntries;   // keep decorated entries for edit form init
  const prevDayEntries = buildDayEntries(prevKey, state);
  // Las 7 semanas anteriores (de la más vieja a la más nueva) para aprender el ritmo
  const history = [];
  { let wk = _weekKey; for (let i = 0; i < 7; i++) { wk = prevWeekKey(wk); history.unshift({ weekKey: wk, days: i === 0 ? prevDayEntries : buildDayEntries(wk, state) }); } }
  const plan = weekPlanMeta();
  const noted = notedDays(state.financeLedger || [], plan);
  const learnCtx = { noted, history: state.shoppingHistory || [], products: state.products || [], classCache: loadWeekClassCache() };
  const prepared = prepareWeeks([...history, { weekKey: _weekKey, days: dayEntries }], learnCtx);
  if (isCurrentWeek) maybeLearn(prepared);

  const grand = Object.values(dayEntries).flat().reduce((s, e) => s + (Number(e.amount) || 0), 0);
  const prevAllEntries = Object.values(prevDayEntries).flat();
  // Solo comparar dos semanas ya terminadas y con todos sus días anotados
  const allNoted = (byDay) => Object.keys(byDay).every((k) => noted.has(k));
  const prevGrand = !isCurrentWeek && allNoted(dayEntries) && allNoted(prevDayEntries) ? prevAllEntries.reduce((s, e) => s + (Number(e.amount) || 0), 0) : 0;

  // Person totals
  const personTotals = { me: 0, fergis: 0, casa: 0 };
  for (const entries of Object.values(dayEntries)) for (const e of entries) personTotals[e._person || "me"] += Number(e.amount) || 0;

  const mon = mondayOfWeek(_weekKey);
  const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(mon); d.setDate(mon.getDate() + i); return localDateKey(d); });

  const personChips = Object.entries(personTotals).filter(([,v]) => v > 0).map(([p, v]) => {
    const cfg = PERSON_CFG[p];
    return `<span class="wh-person-chip" style="background:${cfg.bg};color:${cfg.color};">${cfg.label} ${fmtPen(v)}</span>`;
  }).join("");

  // Pending price banner
  const allEntries = Object.values(dayEntries).flat();
  const pendingEntries = allEntries.filter(e => e.pending_price);
  const pendingBanner = pendingEntries.length > 0 ? (() => {
    // Oldest pending — if more than 2h ago, go urgent
    const oldest = pendingEntries.reduce((a, b) => parseLocalDate(a.date) < parseLocalDate(b.date) ? a : b);
    const ageH = Math.max(0, (Date.now() - parseLocalDate(oldest.date)) / 3600000);
    const urgent = ageH > 2;
    const countTxt = pendingEntries.length === 1 ? "1 gasto sin precio" : `${pendingEntries.length} gastos sin precio`;
    const subTxt = urgent ? `Hace ${Math.round(ageH)}h · Completa antes de olvidar` : "Toca para completar el precio";
    return `
      <div class="wh-pending-banner ${urgent ? "urgent" : ""}">
        <div class="wh-pending-banner-left">
          <div class="wh-pending-dot ${urgent ? "urgent" : ""}"></div>
          <div>
            <div class="wh-pending-title ${urgent ? "urgent" : ""}">${countTxt}</div>
            <div class="wh-pending-sub ${urgent ? "urgent" : ""}">${subTxt}</div>
          </div>
        </div>
        <button class="wh-pending-cta" onclick="weeklyHouseEditStart('${pendingEntries[0].id}')">💰 Completar</button>
      </div>`;
  })() : "";

  const isWork = weekIsWork(plan);
  const past = prepared.slice(0, -1).map((w) => ({ weekKey: w.weekKey, total: w.total }));
  const detail = `
      ${renderBarChart(dayEntries, _weekKey)}

      <div class="wh-grand">
        <div class="wh-grand-left">
          <div class="wh-grand-label">Total semana</div>
          <div class="wh-grand-amt">${fmtPen(grand)}</div>
          <div class="wh-person-chips">${personChips}</div>
        </div>
        ${deltaHtml(grand, prevGrand)}
      </div>

      ${renderPicks(prepared[prepared.length - 1].lines)}

      ${renderLearning(prepared, noted)}

      ${renderClassifier(dayEntries, comparableWeeks(history, noted).slice(-4).map((w) => w.days))}`;
  const dayList = `
      ${days.map(dk => renderDay(dk, dayEntries[dk] || [])).join("")}

      ${renderExcluded(buildExcludedEntries(_weekKey, state))}`;

  return `
    <div class="wh">
      <div class="wh-nav">
        <button class="wh-nav-btn" onclick="weeklyHouseNav('prev')">← Ant.</button>
        <div class="wh-nav-label">
          <div class="wh-nav-title">🏠 Semana de Casa</div>
          <div class="wh-nav-sub">${weekRangeLabel(_weekKey)}</div>
        </div>
        <button class="wh-nav-btn" onclick="weeklyHouseNav('next')" ${isCurrentWeek ? "disabled" : ""}>Sig. →</button>
      </div>

      ${pendingBanner}
      ${isCurrentWeek ? `
      ${renderQuick(isWork)}
      ${renderPlan(plan, isWork)}
      ${renderGaps(noted)}
      ${renderIdea(plan, isWork)}
      ${renderCurrentClose(plan, isWork, past, grand)}
      ${renderFold("plata", "🔎 Dónde se fue la plata", detail)}
      ${renderFold("dias", "📅 Gastos día por día", dayList)}` : `
      ${renderClose(_weekKey, plan, isWork, past)}
      ${detail}
      ${dayList}
      ${renderRegister()}`}
    </div>`;
}

// ─── De aquí al domingo ───────────────────────────────────────────────────────

const soles = (n) => `S/\u00a0${Math.round(Number(n) || 0)}`;
const times = (n) => `${n} ${n === 1 ? "vez" : "veces"}`;

function weekPlanMeta() {
  return normalizeWeekPlan(state.financeMeta?.weekPlan);
}

/** Guarda una decisión de Semana (se sincroniza con Finanzas). */
function _savePlan(change) {
  const next = weekPlanMeta();
  change(next);
  state.financeMeta = { ...(state.financeMeta || {}), weekPlan: next };
  try { _ctx().persist?.(); } catch (e) { console.warn("[weeklyHouse] persist:", e); }
}

/** Qué días se trabaja: el horario y la bitácora de Mi día, los feriados y lo que se tocó aquí. */
function weekIsWork(plan) {
  let s = {};
  try { const a = loadAgenda(); s = settingsWithDays(a.settings, a.journal); } catch (_e) { /* sin agenda: lunes a viernes */ }
  return workDayFn({ plan, workDays: s.workDays, dayWork: s.dayWork });
}

function renderFold(id, title, html) {
  return `
    <button class="wh-fold" aria-expanded="${_folds[id]}" onclick="weeklyHouseFold('${id}')"><span>${title}</span><span>${_folds[id] ? "▾" : "▸"}</span></button>
    ${_folds[id] ? html : ""}`;
}

function renderQuick(isWork) {
  _quick = quickButtons(state.financeLedger || [], new Date(), isWork);
  return `
    <div class="wh-card">
      <div class="wh-card-t">Anotar con un toque</div>
      ${_quick.length ? `<div class="wh-card-s">Lo que más repites, con tu precio de siempre</div>` : ""}
      <div class="wh-chips">
        ${_quick.map((q, i) => `<button class="wh-chip" onclick="weeklyHouseQuick(${i})">${q.emoji} ${escapeHtml(q.name)} ${q.price.toFixed(2)}</button>`).join("")}
        <button class="wh-chip ${_registerOpen ? "on" : ""}" onclick="weeklyHouseToggleRegister()">＋ Otro</button>
      </div>
      ${_lastQuick ? `<div class="wh-undo">✓ ${escapeHtml(_lastQuick.text)} <button onclick="weeklyHouseQuickUndo()">Deshacer</button></div>` : ""}
      ${_registerOpen ? renderRegister() : ""}
    </div>`;
}

function renderPlan(plan, isWork) {
  const p = buildWeekPlan({ ledger: state.financeLedger || [], plan, now: new Date(), isWork });
  if (!p.ready) return `
    <div class="wh-card">
      <div class="wh-card-t">De aquí al domingo</div>
      <div class="wh-card-s">Llevas ${soles(p.spent)}. Con ${p.need} días anotados te digo qué suele faltar para cerrar la semana (vas ${p.noted}).</div>
    </div>`;
  const strip = p.days.map((d) => {
    const lbl = dayLabel(d.day);
    const free = !d.work && d.holiday ? "🎉" : "";
    const val = d.past ? (d.noted ? Math.round(d.spent) : "?") : d.today ? Math.round(d.spent) : `~${d.left}`;
    const hint = d.past ? `Ver ${lbl.full}` : `${lbl.full}: ${d.work ? "trabajas" : "libre"}. Toca para cambiarlo`;
    return `<button class="wh-pd ${d.today ? "now" : ""} ${d.past && !d.noted ? "gap" : ""} ${d.past || d.today ? "done" : ""}" title="${hint}" aria-label="${hint}" onclick="${d.past || d.today ? `weeklyHouseGoDay('${d.day}')` : `weeklyHouseToggleWork('${d.day}',${!d.work})`}">
      <span>${lbl.short}</span><b>${val}</b><i>${d.past || d.today ? "&nbsp;" : free || (d.work ? "💼" : "🏠")}</i></button>`;
  }).join("");
  const why = (r) => {
    if (r.own) return "lo pusiste tú";
    const base = r.key === "mercado" && p.bigBuy ? `menos: el ${dayLabel(p.bigBuy.day).full.toLowerCase()} hubo compra grande` : `unas ${times(r.times)}`;
    return r.fergis ? `${base} · lo suele poner Fergis` : base;
  };
  const rows = p.rows.map((r) => _planEditing === r.key ? `
      <div class="wh-pr edit">
        <i>${r.emoji}</i><span>${r.label}<small>¿Cuánto falta esta semana?</small></span>
        <input id="wh-plan-amt" class="wh-edit-input wh-edit-input-amt" type="number" min="0" step="1" value="${r.amount}" aria-label="Monto de ${r.label}">
      </div>
      <div class="wh-chips wh-pr-btns">
        <button class="wh-chip on" onclick="weeklyHousePlanSave('${r.key}')">Guardar</button>
        <button class="wh-chip" onclick="weeklyHousePlanSet('${r.key}',0)">Esta semana no</button>
        ${r.own ? `<button class="wh-chip" onclick="weeklyHousePlanSet('${r.key}',null)">Volver a ~${r.usual}</button>` : ""}
        <button class="wh-chip" onclick="weeklyHousePlanEdit('')">Cancelar</button>
      </div>` : `
      <button class="wh-pr" onclick="weeklyHousePlanEdit('${r.key}')"><i>${r.emoji}</i><span>${r.label}<small>${why(r)}</small></span><b>${r.own ? "" : "~"}${r.amount}</b></button>`).join("");
  return `
    <div class="wh-card">
      <div class="wh-card-t">De aquí al domingo</div>
      <div class="wh-big">${p.left ? `unos ${soles(p.left)}` : "Nada más por ahora"}</div>
      <div class="wh-card-s">${p.left ? `Es lo que suele faltar para cerrar la semana.${p.fergis ? ` De eso, unos ${soles(p.fergis)} los suele poner Fergis.` : ""} ` : ""}Llevas ${soles(p.spent)}.</div>
      <div class="wh-pds">${strip}</div>
      ${rows}
      ${p.hidden.length ? `<div class="wh-card-s wh-hid">Esta semana no: ${p.hidden.map((h) => `<button onclick="weeklyHousePlanSet('${h.key}',null)">${h.emoji} ${h.label} ↩</button>`).join(" ")}</div>` : ""}
      ${p.rows.length ? `<div class="wh-card-s wh-foot">Toca un renglón para cambiarlo, o un día para decir si trabajas.</div>` : ""}
    </div>`;
}

function renderGaps(noted) {
  const gaps = gapDays(noted, localDateKey(new Date())).slice(-4);
  if (!gaps.length && !_lastNoSpend) return "";
  const name = (k) => { const l = dayLabel(k); return `${l.full} ${l.date}`; };
  return `
    <div class="wh-card">
      <div class="wh-card-t">Días sin nada anotado</div>
      <div class="wh-card-s">Mientras estén vacíos no los cuento como días sin gasto.</div>
      ${gaps.map((k) => `
      <div class="wh-pr"><i>❔</i><span>${name(k)}</span>
        <button class="wh-chip" onclick="weeklyHouseNoSpend('${k}',true)">No gasté</button>
        <button class="wh-chip" onclick="weeklyHouseGoDay('${k}')">Anotar</button></div>`).join("")}
      ${_lastNoSpend ? `<div class="wh-undo">✓ ${name(_lastNoSpend)}: no gastaste <button onclick="weeklyHouseNoSpend('${_lastNoSpend}',false)">Deshacer</button></div>` : ""}
    </div>`;
}

function renderIdea(plan, isWork) {
  const ledger = state.financeLedger || [];
  const idea = weekIdea({ ledger, plan, now: new Date(), isWork });
  if (!idea) return "";
  if (idea.status === "on") {
    const g = ideaProgress(idea, { ledger, plan, weekKey: currentWeekKey(), todayKey: localDateKey(new Date()), isWork });
    return `
    <div class="wh-card">
      <div class="wh-card-t">Lo que estás probando</div>
      <div class="wh-card-m">${idea.emoji} Menos ${idea.label === HABITS.fuera.label ? "comida en la calle" : idea.label.toLowerCase().replace("pepsi", "Pepsi")}: llevas ${times(g.n)}, ${soles(g.amount)}. ${g.days ? `A esta altura sueles llevar unas ${g.usualN}, ${soles(g.usualAmount)}.` : ""}</div>
      <div class="wh-chips"><button class="wh-chip" onclick="weeklyHouseIdea('off','${idea.key}')">Ya no quiero probarlo</button></div>
    </div>`;
  }
  const small = idea.small ? ` ${idea.small.n} fueron de unos ${fmtPen(idea.small.price)}.` : "";
  const what = idea.big
    ? `Idea: si la de ${fmtPen(idea.big.price)} es más grande, llevar de esa dos días y ver cuánto cambia.`
    : `Idea: dos veces menos esta semana y ver si se siente la diferencia.`;
  return `
    <div class="wh-card">
      <div class="wh-card-t">Una cosa para probar esta semana</div>
      <div class="wh-card-m">${idea.emoji} En las últimas 4 semanas hubo ${idea.n} ${idea.many}: ${soles(idea.total)}.${small}</div>
      <div class="wh-card-s">${what}</div>
      <div class="wh-chips">
        <button class="wh-chip on" onclick="weeklyHouseIdea('on','${idea.key}')">Lo pruebo</button>
        ${idea.more ? `<button class="wh-chip" onclick="weeklyHouseIdea('skip','${idea.key}')">Otra idea</button>` : ""}
        <button class="wh-chip" onclick="weeklyHouseIdea('never','${idea.key}')">Esta no la toques</button>
      </div>
    </div>`;
}

/** Domingo: el cierre de esta semana. Lunes y martes: el de la que acaba de terminar. */
function renderCurrentClose(plan, isWork, past, grand) {
  const dow = new Date().getDay();
  if (dow === 0 && grand > 0) return renderClose(_weekKey, plan, isWork, past);
  if (dow === 1 || dow === 2) return renderClose(prevWeekKey(_weekKey), plan, isWork, past.slice(0, -1));
  return "";
}

function renderClose(weekKey, plan, isWork, past) {
  const c = weekClose({ ledger: state.financeLedger || [], plan, weekKey, past, todayKey: localDateKey(new Date()), isWork });
  if (!c) return "";
  const diff = c.typical ? c.total - c.typical : 0;
  const compare = !c.typical ? "" : Math.abs(diff) < c.typical * 0.1 ? "Parecida a tus otras semanas." : `${soles(Math.abs(diff))} ${diff > 0 ? "más" : "menos"} que tu semana típica (${soles(c.typical)}).`;
  const ok = c.idea && c.idea.n < c.idea.usualN;
  return `
    <div class="wh-card">
      <div class="wh-card-t">Cierre de la semana <small>${weekRangeLabel(weekKey)}</small></div>
      <div class="wh-big">${soles(c.total)}</div>
      ${compare ? `<div class="wh-card-s">${compare}</div>` : ""}
      ${c.big.map((b) => `<div class="wh-pr"><i>🛒</i><span>Compra grande del ${dayLabel(b.day).full.toLowerCase()}${b.fergis ? "<small>la puso Fergis</small>" : ""}</span><b>${Math.round(b.amount)}</b></div>`).join("")}
      ${c.big.length ? `<div class="wh-pr"><i>🧾</i><span>Todo lo demás</span><b>${Math.round(c.total) - c.big.reduce((s, b) => s + Math.round(b.amount), 0)}</b></div>` : ""}
      ${c.gaps.length ? `<div class="wh-pr"><i>❔</i><span>${c.gaps.length} ${c.gaps.length === 1 ? "día" : "días"} sin anotar<small>la comparo cuando ${c.gaps.length === 1 ? "lo completes" : "los completes"}</small></span></div>` : ""}
      ${c.idea ? `<div class="wh-pr"><i>${c.idea.emoji}</i><span>Lo que probaste: ${times(c.idea.n)}, ${soles(c.idea.amount)}<small>lo de siempre: unas ${c.idea.usualN}, ${soles(c.idea.usualAmount)}${ok ? " · funcionó 👏" : ""}</small></span></div>` : ""}
    </div>`;
}

// ─── Global handlers ──────────────────────────────────────────────────────────

function rerender() {
  try {
    if (typeof window.renderApp === "function") window.renderApp();
    else if (typeof renderFinance === "function") renderFinance();
  } catch(e) { console.error("[weeklyHouse] rerender failed:", e); }
}

window.weeklyHouseNav = function(dir) {
  if (dir === "prev") _weekKey = prevWeekKey(_weekKey);
  else if (dir === "next" && _weekKey < currentWeekKey()) _weekKey = nextWeekKey(_weekKey);
  _editingId = null; _confirmDeleteId = null;
  rerender();
};

window.weeklyHouseRelearn = function() {
  const entries = [];
  let wk = _weekKey;
  for (let i = 0; i < 8; i++) { entries.unshift({ weekKey: wk, days: buildDayEntries(wk, state) }); wk = prevWeekKey(wk); }
  const ctx = { noted: notedDays(state.financeLedger || [], weekPlanMeta()), history: state.shoppingHistory || [], products: state.products || [], classCache: loadWeekClassCache() };
  maybeLearn(prepareWeeks(entries, ctx), true);
};

window.weeklyHouseOpenChef = function() {
  state.tab = "shopping";
  state.shoppingSubtab = "ai";
  rerender();
};

window.weeklyHouseVitalOpen = function(id) {
  _vitalOpen = _vitalOpen === id ? "" : id;
  rerender();
};

window.weeklyHouseCycleLabel = function(key) {
  const name = _vitalNames[key];
  if (!name) return;
  const order = ["vital", "util", "gusto"];
  const current = _vitalOpen || "util";   // está en la lista de su etiqueta actual
  setManualLabel(name, order[(order.indexOf(current) + 1) % order.length]);
  rerender();
};

window.weeklyHouseToggleCat = function(id) {
  if (_openCats.has(id)) _openCats.delete(id); else _openCats.add(id);
  rerender();
};

window.weeklyHouseToggleGroup = function(catId, idx) {
  const gid = (_renderedGroups[catId] || [])[idx];
  if (gid == null) return;
  const key = `${catId}|${gid}`;
  if (_openGroups.has(key)) _openGroups.delete(key); else _openGroups.add(key);
  rerender();
};

window.weeklyHouseToggleDay = function(dayKey) {
  if (_expandedDays.has(dayKey)) _expandedDays.delete(dayKey);
  else _expandedDays.add(dayKey);
  rerender();
};

window.weeklyHouseSetTipo = function(tipo) {
  tipo = _registerTipo === tipo ? "otro" : tipo;   // tocar la elegida la quita
  _registerTipo = tipo;
  document.querySelectorAll("[data-tipo]").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.tipo === tipo);
  });
};

window.weeklyHouseSetPerson = function(person) {
  _registerPerson = person;
  document.querySelectorAll(".wh-person-btn").forEach(btn => {
    btn.className = `wh-person-btn${btn.dataset.p === person ? ` active-${person}` : ""}`;
  });
};

window.weeklyHouseToggleSinPrecio = function() {
  _registerSinPrecio = !_registerSinPrecio;
  const btn = document.getElementById("wh-sin-precio-btn");
  const amtRow = document.getElementById("wh-reg-amt-row");
  const addBtn = document.getElementById("wh-reg-add-btn");
  if (btn) btn.classList.toggle("active", _registerSinPrecio);
  if (amtRow) amtRow.style.opacity = _registerSinPrecio ? "0.3" : "1";
  if (amtRow) amtRow.style.pointerEvents = _registerSinPrecio ? "none" : "";
  if (addBtn) {
    addBtn.textContent = _registerSinPrecio ? "📌 Guardar sin precio" : "Agregar";
    addBtn.className = _registerSinPrecio ? "wh-reg-add-sp" : "wh-reg-add";
  }
};

window.weeklyHouseSetEditTipo = function(tipo) {
  tipo = _editTipo === tipo ? "" : tipo;   // sin elegir: vuelve a salir solo del movimiento
  _editTipo = tipo;
  _editTipoTouched = true;
  document.querySelectorAll("[data-edit-tipo]").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.editTipo === tipo);
  });
};

window.weeklyHouseSetEditPerson = function(person) {
  _editPerson = person;
  document.querySelectorAll("[data-edit-p]").forEach(btn => {
    btn.className = `wh-person-btn${btn.dataset.editP === person ? ` active-${person}` : ""}`;
  });
};

window.weeklyHouseEditStart = function(id) {
  _editingId = id; _confirmDeleteId = null; _editingItem = null;
  _editTipoTouched = false;
  // Prefer decorated entry (has _type/_person) over raw ledger entry
  const decorated = Object.values(_dayEntriesCache).flat().find(e => e.id === id);
  const raw = (state?.financeLedger || []).find(e => e.id === id);
  const entry = decorated || raw;
  if (entry) {
    _editTipo = entry._type || entry.weekType || "otro";   // si salió solo (Mercado, Transporte…) no se marca ninguna opción
    _editPerson = (entry._person && ["me","fergis","casa"].includes(entry._person))
      ? entry._person
      : (["me","fergis","casa"].includes(entry.paidBy) ? entry.paidBy : "me");
    const dk = localDateKey(entry.date);
    if (dk) _expandedDays.add(dk);
  }
  _folds.dias = true;   // el formulario de edición vive en la lista de días
  rerender();
};

window.weeklyHouseEditCancel = function() {
  _editingId = null; _confirmDeleteId = null; rerender();
};

// ─── De aquí al domingo: handlers ─────────────────────────────────────────────

window.weeklyHouseFold = function(id) { _folds[id] = !_folds[id]; rerender(); };
window.weeklyHouseToggleRegister = function() { _registerOpen = !_registerOpen; rerender(); };

/** Anota con un toque: copia la cuenta y la categoría de la última vez. */
window.weeklyHouseQuick = function(i) {
  const q = _quick[i];
  if (!q || !_finReady()) return;
  const now = new Date();
  const time = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  const t = q.template || {};
  const id = _saveEntry({ desc: q.name, amt: q.price, dayKey: localDateKey(now), time, person: t.paidBy || "me", tipo: t.weekType || "", category: t.category, accountId: t.accountId });
  if (!id) return;
  _lastQuick = { id, text: `${q.name} ${fmtPen(q.price)} anotado` };
  _toast(`✓ ${q.name} ${fmtPen(q.price)}`, "ok");
  rerender();
};

window.weeklyHouseQuickUndo = function() {
  if (!_lastQuick || !_finReady()) return;
  window.FINANCE.deleteMovement(_lastQuick.id);
  _lastQuick = null;
  _finCommit();
  rerender();
};

/** Abre un día en la lista de gastos (aunque sea de otra semana). */
window.weeklyHouseGoDay = function(dayKey) {
  _showDay(dayKey);
  rerender();
  setTimeout(() => document.getElementById(`wh-day-${dayKey}`)?.scrollIntoView?.({ block: "center" }), 60);
};

window.weeklyHouseToggleWork = function(dayKey, works) {
  _savePlan((p) => { p.work[dayKey] = { v: !!works, at: Date.now() }; });
  _toast(`${dayLabel(dayKey).full}: ${works ? "trabajas" : "libre"}`, "ok");
  rerender();
};

window.weeklyHouseNoSpend = function(dayKey, on) {
  _savePlan((p) => { p.noSpend[dayKey] = { v: !!on, at: Date.now() }; });
  _lastNoSpend = on ? dayKey : null;
  rerender();
};

window.weeklyHousePlanEdit = function(key) { _planEditing = key || null; rerender(); };
window.weeklyHousePlanSave = function(key) {
  const raw = String(document.getElementById("wh-plan-amt")?.value ?? "").trim();
  const v = Number(raw);
  if (!raw || !Number.isFinite(v) || v < 0) { _toast("Escribe un monto", "err"); return; }
  window.weeklyHousePlanSet(key, v);
};
/** Monto propio para lo que falta esta semana: 0 = esta semana no, null = volver a lo de siempre. */
window.weeklyHousePlanSet = function(key, amount) {
  const wk = currentWeekKey();
  _savePlan((p) => { p.over[wk] = { ...(p.over[wk] || {}), [key]: { amount, at: Date.now() } }; });
  _planEditing = null;
  rerender();
};

window.weeklyHouseIdea = function(action, key) {
  const wk = currentWeekKey();
  const plan = weekPlanMeta();
  const idea = weekIdea({ ledger: state.financeLedger || [], plan, now: new Date(), isWork: weekIsWork(plan) });
  _savePlan((p) => {
    const cur = p.ideas[wk] || {};
    const at = Date.now();
    if (action === "never") p.never[key] = { v: true, at };
    else if (action === "on") p.ideas[wk] = { ...cur, key, status: "on", base: idea?.base || { n: 0, amount: 0 }, at };
    else p.ideas[wk] = { key: "", status: "new", skipped: [...new Set([...(cur.skipped || []), key])], at };
  });
  rerender();
};

// ─── Guardado en Finanzas ─────────────────────────────────────────────────────
// state.financeLedger es una COPIA (getter sobre window.FINANCE.state.movements):
// cambiarla no guarda nada. Todo pasa por window.FINANCE.

function _ctx() { return window.__MC_WEEK_CTX__ || {}; }
function _toast(msg, kind) { try { _ctx().toast?.(msg, kind === "err" ? 3200 : 2200); } catch (_e) {} }

function _finReady() {
  if (window.FINANCE?.updateMovement) return true;
  console.error("[weeklyHouse] window.FINANCE no está listo: no se puede guardar");
  _toast("No se pudo guardar: Finanzas aún no cargó", "err");
  return false;
}

function _finCommit() {
  const c = _ctx();
  try { c.recomputeBalances?.(); } catch (e) { console.warn("[weeklyHouse] recompute:", e); }
  try { c.persist?.(); } catch (e) { console.warn("[weeklyHouse] persist:", e); }
  try { window.financePushToSupabase?.(); } catch (_e) {}
}

function _findMovement(id) {
  return (state?.financeLedger || []).find(e => e.id === id) || null;
}

/** Lleva la vista a la semana y al día de una fecha. */
function _showDay(dayKey) {
  const wk = isoWeekKey(dayKey);
  if (wk) _weekKey = wk;
  _folds.dias = true;
  _expandedDays.add(dayKey);
}

window.weeklyHouseSaveEdit = function(id) {
  if (!_finReady()) return;
  const raw = _findMovement(id);
  if (!raw) { _toast("No encontré ese gasto", "err"); return; }

  const desc = document.getElementById("wh-ei-desc")?.value.trim() || "";
  const amt  = parseFloat(document.getElementById("wh-ei-amt")?.value || "0") || 0;
  const tVal = document.getElementById("wh-ei-time")?.value || "";
  const dVal = document.getElementById("wh-ei-date")?.value || "";

  const dayKey = /^\d{4}-\d{2}-\d{2}$/.test(dVal) ? dVal : (localDateKey(raw.date) || localDateKey(new Date()));
  // Fecha en hora local, sin "Z": así no salta al día siguiente después de las 19:00 (Lima)
  const dateStr = `${dayKey}T${tVal || "12:00"}:00`;

  // Elegir trabajo/casa solo cambia cómo cuenta en Semana (weekType). La categoría de Finanzas
  // se conserva, salvo en los gastos creados aquí, que la reciben de esta misma elección.
  let category = raw.category;
  let note;
  if (_editTipoTouched && String(id).startsWith("wh_")) {
    category = _tipoToCategory(_editTipo);
    note = desc;
  } else {
    const prefix = (String(raw.note || "").match(/^🍽️\s*\w+\s*·\s*/) || [""])[0];
    note = (!raw.note && desc === String(raw.category || "")) ? "" : prefix + desc;
  }

  // La nota "[Pagado por Fergis]" hace que financeRecomputeBalances() vuelva a poner
  // paidBy = "fergis" en cada guardado: si ya no es de Fergis, se quita de la nota.
  if (_editPerson !== "fergis") {
    note = String(note || "").replace(/\s*·?\s*\[?Pagado por Fergis\]?/gi, "").trim();
  }

  const oldDay = localDateKey(raw.date);
  window.FINANCE.updateMovement(id, {
    note,
    amount: amt,
    paidBy: _editPerson,
    category,
    date: dateStr,
    source: raw.source || "weekly_house",
    ...(_editTipoTouched ? { weekType: _editTipo } : {}),
    pending_price: amt > 0 ? undefined : (raw.pending_price || undefined),
  });

  // Compra de La Canasta: la fecha va también a la compra y a sus gastos "aparte"
  if (raw.source === "shopping" && raw.sourceListId && dayKey !== oldDay) {
    const base = String(raw.sourceListId).split("__")[0];
    const hist = (state.shoppingHistory || []).find(h => h && h.sourceListId === base);
    if (hist) hist.date = dayKey;
    for (const mv of (state.financeLedger || [])) {
      if (mv.id === id || mv.archived || mv.source !== "shopping") continue;
      if (mv.sourceListId !== base && !String(mv.sourceListId || "").startsWith(`${base}__`)) continue;
      const t = timeStr(mv);
      window.FINANCE.updateMovement(mv.id, { date: `${dayKey}T${t || "12:00"}:00` });
    }
  }

  _finCommit();
  _editingId = null;
  _showDay(dayKey);
  const moved = dayKey !== oldDay;
  const lbl = dayLabel(dayKey);
  _toast(moved ? `✓ Guardado · movido al ${lbl.full.toLowerCase()} ${lbl.date} ${lbl.month}` : "✓ Guardado", "ok");
  rerender();
};

// ─── Productos de una compra: handlers ────────────────────────────────────────

window.weeklyHouseToggleItems = function(id) {
  if (_expandedItems.has(id)) _expandedItems.delete(id);
  else _expandedItems.add(id);
  _editingItem = null;
  rerender();
};

window.weeklyHouseEditItem = function(id, idx) {
  _editingItem = `${id}:${idx}`;
  _editingId = null; _confirmDeleteId = null;
  _expandedItems.add(id);
  rerender();
};

window.weeklyHouseItemCancel = function() { _editingItem = null; rerender(); };

/** Recalcula la compra y pasa el total al gasto en Finanzas (menos lo registrado aparte). */
function _syncPurchase(entry, hist) {
  const total = Math.round(hist.items.reduce((s, it) => s + itemTotal(it), 0) * 100) / 100;
  const byCategory = {};
  for (const it of hist.items) { const c = it.category || "Other"; byCategory[c] = Math.round(((byCategory[c] || 0) + itemTotal(it)) * 100) / 100; }
  hist.totals = { ...(hist.totals || {}), total, itemsCount: hist.items.length, byCategory };
  const apart = (state.financeLedger || [])
    .filter(mv => !mv.archived && mv.source === "shopping" && String(mv.sourceListId || "").startsWith(`${entry.sourceListId}__`))
    .reduce((s, mv) => s + (Number(mv.amount) || 0), 0);
  window.FINANCE.updateMovement(entry.id, { amount: Math.max(0, Math.round((total - apart) * 100) / 100) });
  _finCommit();
}

window.weeklyHouseSaveItem = function(id, idx) {
  if (!_finReady()) return;
  const entry = _findMovement(id);
  const hist = purchaseFor(entry);
  const it = hist?.items?.[idx];
  if (!it) { _toast("No encontré ese producto", "err"); return; }

  const name = document.getElementById("wh-it-name")?.value.trim();
  const price = Math.max(0, parseFloat(document.getElementById("wh-it-price")?.value || "0") || 0);
  if (name) it.name = name;
  if (Number(it.weight_g) > 0) {
    const g = Math.max(0, parseFloat(document.getElementById("wh-it-g")?.value || "0") || 0);
    if (g > 0) it.weight_g = Math.round(g);
    it.price = price; it.qty = 1;
    if (it.weight_g > 0 && price > 0) it.pricePerKg = Math.round((price / (it.weight_g / 1000)) * 100) / 100;
  } else {
    it.qty = Math.max(0.01, parseFloat(document.getElementById("wh-it-qty")?.value || "1") || 1);
    it.price = price;
  }
  _syncPurchase(entry, hist);
  _editingItem = null;
  _toast("✓ Producto actualizado", "ok");
  rerender();
};

window.weeklyHouseRemoveItem = function(id, idx) {
  if (!_finReady()) return;
  const entry = _findMovement(id);
  const hist = purchaseFor(entry);
  if (!hist?.items?.[idx]) return;
  if (hist.items.length <= 1) { _toast("Es el único producto: mejor borra el gasto completo", "err"); return; }
  hist.items.splice(idx, 1);
  _syncPurchase(entry, hist);
  _editingItem = null;
  _toast("Producto quitado", "ok");
  rerender();
};

window.weeklyHouseToggleExcluded = function() { _excludedOpen = !_excludedOpen; rerender(); };

/** Marca o desmarca «no contar en la semana». No borra nada: el gasto sigue en Finanzas. */
window.weeklyHouseSetExcluded = function(id, on) {
  if (!_finReady()) return;
  const done = window.FINANCE.updateMovement(id, { weekExcluded: !!on });
  if (!done) { _toast("No se encontró el gasto", "err"); return; }
  _finCommit();
  _editingId = null; _confirmDeleteId = null;
  _toast(on ? "🚫 Ya no cuenta en la semana (sigue en Finanzas)" : "↩ Vuelve a contar en la semana", "ok");
  rerender();
};

window.weeklyHouseDeleteConfirm = function(id) {
  _confirmDeleteId = id; _editingId = null; rerender();
};

window.weeklyHouseDeleteDo = function(id) {
  if (!_finReady()) return;
  window.FINANCE.deleteMovement(id);
  _finCommit();
  _expandedItems.delete(id);
  _confirmDeleteId = null;
  rerender();
};

window.weeklyHouseQuickAdd = function(dayKey) {
  const descEl = document.getElementById(`wh-quick-desc-${dayKey}`);
  const amtEl  = document.getElementById(`wh-quick-amt-${dayKey}`);
  const desc   = descEl?.value.trim() || "";
  if (!desc) { descEl?.focus(); return; }

  const amt = parseFloat(amtEl?.value || "0") || 0;
  // Con hora local siempre (un día "suelto" otras pantallas lo leen en UTC → día anterior)
  const now = new Date();
  const time = dayKey === localDateKey(now) ? `${String(now.getHours()).padStart(2,"0")}:${String(now.getMinutes()).padStart(2,"0")}` : "12:00";
  if (!_saveEntry({ desc, amt, dayKey, time, person: "me", tipo: "otro" })) return;
  if (descEl) descEl.value = "";
  if (amtEl)  amtEl.value = "";
  if (!_expandedDays.has(dayKey)) _expandedDays.add(dayKey);
  rerender();
};

window.weeklyHouseRegister = function() {
  const desc = document.getElementById("wh-reg-desc")?.value.trim() || "";
  if (!desc) { document.getElementById("wh-reg-desc")?.focus(); return; }

  const amt  = _registerSinPrecio ? 0 : (parseFloat(document.getElementById("wh-reg-amt")?.value || "0") || 0);
  const time = document.getElementById("wh-reg-time")?.value || "";
  const date = document.getElementById("wh-reg-date")?.value || localDateKey(new Date());

  if (!_saveEntry({ desc, amt, dayKey: date, time: time || "12:00", person: _registerPerson, tipo: _registerTipo, sinPrecio: _registerSinPrecio })) return;

  document.getElementById("wh-reg-desc").value = "";
  if (!_registerSinPrecio) { const a = document.getElementById("wh-reg-amt"); if (a) a.value = ""; }
  _registerSinPrecio = false;
  _registerTipo = "otro";
  _registerOpen = false;
  if (!_expandedDays.has(date)) _expandedDays.add(date);
  rerender();
};

/** Categoría de Finanzas para un gasto registrado desde Semana. */
function _tipoToCategory(tipo) {
  if (tipo === "trabajo_comida") return "Comida en la calle"; // así sigue contando en «¿Me alcanza?»
  if (tipo.startsWith("trabajo_")) return "Trabajo";
  if (tipo.startsWith("casa_")) return "Mercado";
  return "Semana de Casa";
}

function _saveEntry({ desc, amt, dayKey, time, person, tipo, sinPrecio, category: ownCategory, accountId }) {
  if (!_finReady()) return false;
  const category = ownCategory || _tipoToCategory(tipo || "otro");
  const dateStr = time ? `${dayKey}T${time}:00` : dayKey;
  const entry = {
    id: `wh_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    type: "expense",
    category,
    date: dateStr,
    amount: sinPrecio ? 0 : amt,
    note: desc,
    accountId: accountId || state.financePrimaryAccountId || state.financeLastAccountId || (state.financeAccounts || [])[0]?.id || "",
    source: "weekly_house",
    paidBy: person,
    archived: false,
  };
  const wt = ownCategory ? tipo : tipo || "otro";   // con un toque: si no tenía tipo, sale solo de la categoría
  const mv = window.FINANCE.addMovement(entry);
  // addMovement solo copia campos conocidos: el tipo elegido y "sin precio" van aparte
  if (mv?.id) window.FINANCE.updateMovement(mv.id, { ...(wt ? { weekType: wt } : {}), ...(sinPrecio ? { pending_price: true } : {}) });
  _finCommit();
  return mv?.id || entry.id;
}
