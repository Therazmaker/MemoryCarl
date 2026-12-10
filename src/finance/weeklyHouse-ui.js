/**
 * weeklyHouse-ui.js — Semana de Casa (UI completa)
 * MemoryCarl · Finanzas
 *
 * Vista semana completa: lunes a domingo, con timeline por hora, edición inline,
 * gráfica de barras diarias y desglose por tipo. Sin deudas ni compromisos.
 */

import {
  buildWeekSummary, buildDayEntries,
  currentWeekKey, prevWeekKey, nextWeekKey,
  weekRangeLabel, mondayOfWeek, sundayOfWeek, isoWeekKey, fmtPen,
} from "./weeklyHouseEngine.js?v=2103";

// ─── Module state ─────────────────────────────────────────────────────────────
let _weekKey = currentWeekKey();
let _dayEntriesCache = {};   // decorated entries from last render, keyed by dayKey
let _editingId = null;
let _confirmDeleteId = null;
let _expandedDays = new Set([new Date().toISOString().split("T")[0]]);
let _registerTipo = "otro";
let _registerLugar = "calle";
let _registerPerson = "me";
let _registerSinPrecio = false;
// Estado del formulario de edición inline
let _editTipo = "otro";
let _editLugar = "calle";
let _editPerson = "me";

// ─── Constants ────────────────────────────────────────────────────────────────
const DAY_NAMES = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];
const DAY_NAMES_FULL = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];
const MONTHS_SHORT = ["Ene","Feb","Mar","Abr","May","Jun","Jul","Ago","Sep","Oct","Nov","Dic"];

const LUGAR_OPTIONS = [
  { id: "calle",   emoji: "🌆", label: "Calle"   },
  { id: "trabajo", emoji: "💼", label: "Trabajo"  },
  { id: "casa",    emoji: "🏠", label: "En casa"  },
  { id: "tienda",  emoji: "🛒", label: "Tienda"   },
];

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
.wh-delta-up   { background:rgba(239,68,68,.12);  color:#ef4444; }
.wh-delta-eq   { background:rgba(100,116,139,.1); color:#94a3b8; }

/* Person chips in grand total */
.wh-person-chips { display:flex; gap:6px; margin-top:6px; flex-wrap:wrap; }
.wh-person-chip { font-size:11px; font-weight:700; padding:3px 8px; border-radius:20px; }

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
.wh-confirm-del { display:flex; align-items:center; gap:6px; padding:4px 6px; }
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
.wh-edit-delete { background:none; border:1px solid rgba(239,68,68,.3); color:#ef4444; border-radius:7px; padding:6px 10px; font-size:12px; cursor:pointer; margin-left:auto; }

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
.wh-lugar-row { display:flex; gap:6px; margin-bottom:8px; }
.wh-lugar-btn { flex:1; display:flex; flex-direction:column; align-items:center; gap:2px; background:#0f172a; border:1px solid #1e293b; border-radius:9px; padding:6px 4px; font-size:10px; color:#64748b; cursor:pointer; }
.wh-lugar-btn span { font-size:16px; }
.wh-lugar-btn.active { background:rgba(99,102,241,.18); border-color:rgba(99,102,241,.5); color:#818cf8; }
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
  const d = new Date(s);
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
  return TIPO_MAP.get(t) || TIPO_MAP.get("otro");
}

function personChip(person) {
  const cfg = PERSON_CFG[person] || PERSON_CFG.me;
  return `<span class="wh-entry-person" style="background:${cfg.bg};color:${cfg.color};">${cfg.label}</span>`;
}

function categoryPill(e) {
  const tipo = TIPO_MAP.get(e._type || "otro") || TIPO_MAP.get("otro");
  const cat = String(e.category || "").toLowerCase();
  // Infer lugar from category
  let lugarLabel = "";
  const isFoodTipo = ["desayuno","almuerzo","cena"].includes(tipo.id);
  if (isFoodTipo) {
    if (cat.includes("en casa"))    lugarLabel = "· Casa";
    else if (cat === "trabajo")     lugarLabel = "· Trabajo";
    else                            lugarLabel = "· Calle";
  }
  return `<span class="wh-cat-chip">${tipo.emoji} ${tipo.label}${lugarLabel}</span>`;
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
  const today = new Date().toISOString().split("T")[0];
  const W = 294, CH = 60, LH = 20, H = CH + LH;
  const barW = 28, gap = 14, x0 = 7;

  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(mon); d.setDate(mon.getDate() + i);
    return d.toISOString().split("T")[0];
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

// ─── Type breakdown ───────────────────────────────────────────────────────────

function renderTypeBreakdown(dayEntries) {
  const totals = {};
  for (const entries of Object.values(dayEntries)) {
    for (const e of entries) {
      const t = e._type || "otro";
      totals[t] = (totals[t] || 0) + (Number(e.amount) || 0);
    }
  }
  const rows = Object.entries(totals).filter(([, v]) => v > 0).sort(([, a], [, b]) => b - a);
  if (!rows.length) return "";
  const maxAmt = rows[0][1];
  return `
    <div class="wh-breakdown">
      <div class="wh-breakdown-title">Por tipo</div>
      ${rows.map(([t, amt]) => {
        const cfg = TIPO_MAP.get(t) || TIPO_MAP.get("otro");
        return `
          <div class="wh-brow">
            <div class="wh-brow-emoji">${cfg.emoji}</div>
            <div class="wh-brow-label">${cfg.label}</div>
            <div class="wh-brow-bar"><div class="wh-brow-fill" style="width:${Math.round((amt/maxAmt)*100)}%"></div></div>
            <div class="wh-brow-amt">${fmtPen(amt)}</div>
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

  return `
    <div class="wh-entry ${isPending ? "wh-entry-pending" : ""}" data-entry-id="${e.id}">
      <div class="wh-entry-time">${t || "——"}</div>
      <div class="wh-entry-emoji">${tipo.emoji}</div>
      <div class="wh-entry-info">
        <div class="wh-entry-label">${escapeHtml(label)}</div>
        ${isPending
          ? `<span class="wh-pending-badge">💰 Sin precio</span>`
          : `<div class="wh-entry-chips">${personChip(e._person || "me")}${categoryPill(e)}</div>`}
      </div>
      ${isPending
        ? `<div class="wh-pending-amt" onclick="weeklyHouseEditStart('${e.id}')">?</div>`
        : `<div class="wh-entry-amt">${amt > 0 ? fmtPen(amt) : "s/p"}</div>`}
      <div class="wh-entry-actions">
        <button class="wh-act-btn" onclick="weeklyHouseEditStart('${e.id}')">✏️</button>
        <button class="wh-act-btn wh-act-del" onclick="weeklyHouseDeleteConfirm('${e.id}')">×</button>
      </div>
    </div>`;
}

function inferTipoFromEntry(e) {
  if (e._type && e._type !== "otro") return e._type;
  const note = String(e.note || "");
  if (/🍽️\s*Desayuno/i.test(note)) return "desayuno";
  if (/🍽️\s*Almuerzo/i.test(note)) return "almuerzo";
  if (/🍽️\s*Cena/i.test(note)) return "cena";
  const cat = String(e.category || "").toLowerCase();
  if (cat.includes("desayuno")) return "desayuno";
  if (cat.includes("almuerzo")) return "almuerzo";
  if (cat.includes("cena")) return "cena";
  if (cat.includes("mercado")) return "mercado";
  if (cat === "transporte" || cat.includes("transporte")) return "transporte";
  if (cat === "trabajo") return "trabajo";
  if (cat.includes("mascota")) return "mascota";
  return e._type || "otro";
}

function inferLugarFromEntry(e) {
  const cat = String(e.category || "").toLowerCase();
  if (cat === "trabajo") return "trabajo";
  if (cat.includes("en casa")) return "casa";
  if (cat === "mercado" || cat.includes("mercado")) return "tienda";
  return "calle";
}

function renderEntryEdit(e, dayKey) {
  const t = timeStr(e);
  const amt = Number(e.amount) || 0;
  const rawLabel = String(e.note || e.category || "");
  // Strip meal prefix like "🍽️ Desayuno · " from description
  const label = rawLabel.replace(/^🍽️\s*\w+\s*·\s*/, "").trim();

  const tipoBtns = TIPO_OPTIONS.map(opt => `
    <button class="wh-tipo-btn ${_editTipo === opt.id ? "active" : ""}" data-edit-tipo="${opt.id}" onclick="weeklyHouseSetEditTipo('${opt.id}')">
      <span>${opt.emoji}</span>${opt.label}
    </button>`).join("");

  const lugarBtns = LUGAR_OPTIONS.map(l => `
    <button class="wh-lugar-btn ${_editLugar === l.id ? "active" : ""}" data-edit-l="${l.id}" onclick="weeklyHouseSetEditLugar('${l.id}')">
      <span>${l.emoji}</span>${l.label}
    </button>`).join("");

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
      <div class="wh-tipo-row">${tipoBtns}</div>
      <div class="wh-lugar-row">${lugarBtns}</div>
      <div class="wh-person-row" style="margin-bottom:10px;">${personBtns}</div>
      ${isPending ? `<div class="wh-edit-amt-hint">💰 Falta el precio — ¿cuánto costó?</div>` : ""}
      <div class="wh-edit-row">
        <input class="wh-edit-input wh-edit-input-desc" id="wh-ei-desc" value="${escapeHtml(label)}" placeholder="Descripción" />
        <input class="wh-edit-input wh-edit-input-amt ${isPending ? "wh-edit-input-amt-pending" : ""}" id="wh-ei-amt" type="number" value="${amt > 0 ? amt : ""}" placeholder="S/" min="0" step="0.5" />
        <input class="wh-edit-input wh-edit-input-time" id="wh-ei-time" type="time" value="${t || ""}" />
      </div>
      <div class="wh-edit-row">
        <div class="wh-edit-actions">
          <button class="wh-edit-save"   onclick="weeklyHouseSaveEdit('${e.id}','${dayKey}')">✓ Guardar</button>
          <button class="wh-edit-cancel" onclick="weeklyHouseEditCancel()">Cancelar</button>
          <button class="wh-edit-delete" onclick="weeklyHouseDeleteConfirm('${e.id}')">🗑</button>
        </div>
      </div>
    </div>`;
}

function renderConfirmDelete(e) {
  return `
    <div class="wh-confirm-del">
      <span class="wh-confirm-del-txt">¿Eliminar "${escapeHtml(String(e.note || e.category || "").substring(0,24))}"?</span>
      <button class="wh-confirm-del-yes" onclick="weeklyHouseDeleteDo('${e.id}')">Eliminar</button>
      <button class="wh-confirm-del-no"  onclick="weeklyHouseEditCancel()">No</button>
    </div>`;
}

// ─── Day accordion ────────────────────────────────────────────────────────────

function renderDay(dayKey, entries) {
  const lbl = dayLabel(dayKey);
  const today = new Date().toISOString().split("T")[0];
  const isToday = dayKey === today;
  const isOpen = _expandedDays.has(dayKey);
  const dayTotal = entries.reduce((s, e) => s + (Number(e.amount) || 0), 0);
  const countTxt = entries.length > 0 ? `${entries.length} gasto${entries.length > 1 ? "s" : ""}` : "";

  return `
    <div class="wh-day ${isToday ? "wh-day-today" : ""}">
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

// ─── Register form ────────────────────────────────────────────────────────────

function renderRegister() {
  const mon = mondayOfWeek(_weekKey);
  const sun = sundayOfWeek(_weekKey);
  const minDate = mon.toISOString().split("T")[0];
  const maxDate = sun.toISOString().split("T")[0];
  const todayStr = new Date().toISOString().split("T")[0];
  const def = todayStr >= minDate && todayStr <= maxDate ? todayStr : maxDate;
  const nowTime = new Date().toTimeString().slice(0, 5);

  const tipoBtns = TIPO_OPTIONS.map(t => `
    <button class="wh-tipo-btn ${_registerTipo === t.id ? "active" : ""}" data-tipo="${t.id}" onclick="weeklyHouseSetTipo('${t.id}')">
      <span>${t.emoji}</span>${t.label}
    </button>`).join("");

  const lugarBtns = LUGAR_OPTIONS.map(l => `
    <button class="wh-lugar-btn ${_registerLugar === l.id ? "active" : ""}" data-l="${l.id}" onclick="weeklyHouseSetLugar('${l.id}')">
      <span>${l.emoji}</span>${l.label}
    </button>`).join("");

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
      <div class="wh-tipo-row">${tipoBtns}</div>
      <div class="wh-lugar-row">${lugarBtns}</div>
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

  const grand = Object.values(dayEntries).flat().reduce((s, e) => s + (Number(e.amount) || 0), 0);
  const prevAllEntries = Object.values(prevDayEntries).flat();
  // Solo comparar si la semana anterior tiene entradas registradas desde esta vista
  const prevHasWhData = prevAllEntries.some(e => e.source === "weekly_house");
  const prevGrand = prevHasWhData ? prevAllEntries.reduce((s, e) => s + (Number(e.amount) || 0), 0) : 0;

  // Person totals
  const personTotals = { me: 0, fergis: 0, casa: 0 };
  for (const entries of Object.values(dayEntries)) for (const e of entries) personTotals[e._person || "me"] += Number(e.amount) || 0;

  const mon = mondayOfWeek(_weekKey);
  const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(mon); d.setDate(mon.getDate() + i); return d.toISOString().split("T")[0]; });

  const personChips = Object.entries(personTotals).filter(([,v]) => v > 0).map(([p, v]) => {
    const cfg = PERSON_CFG[p];
    return `<span class="wh-person-chip" style="background:${cfg.bg};color:${cfg.color};">${cfg.label} ${fmtPen(v)}</span>`;
  }).join("");

  // Pending price banner
  const allEntries = Object.values(dayEntries).flat();
  const pendingEntries = allEntries.filter(e => e.pending_price);
  const pendingBanner = pendingEntries.length > 0 ? (() => {
    // Oldest pending — if more than 2h ago, go urgent
    const oldest = pendingEntries.reduce((a, b) => new Date(a.date) < new Date(b.date) ? a : b);
    const ageH = (Date.now() - new Date(oldest.date)) / 3600000;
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
      ${renderBarChart(dayEntries, _weekKey)}

      <div class="wh-grand">
        <div class="wh-grand-left">
          <div class="wh-grand-label">Total semana</div>
          <div class="wh-grand-amt">${fmtPen(grand)}</div>
          <div class="wh-person-chips">${personChips}</div>
        </div>
        ${deltaHtml(grand, prevGrand)}
      </div>

      ${renderTypeBreakdown(dayEntries)}

      ${days.map(dk => renderDay(dk, dayEntries[dk] || [])).join("")}

      ${renderRegister()}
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

window.weeklyHouseToggleDay = function(dayKey) {
  if (_expandedDays.has(dayKey)) _expandedDays.delete(dayKey);
  else _expandedDays.add(dayKey);
  rerender();
};

window.weeklyHouseSetTipo = function(tipo) {
  _registerTipo = tipo;
  document.querySelectorAll(".wh-tipo-btn").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.tipo === tipo);
  });
};

window.weeklyHouseSetLugar = function(lugar) {
  _registerLugar = lugar;
  document.querySelectorAll(".wh-lugar-btn").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.l === lugar);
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
  _editTipo = tipo;
  document.querySelectorAll("[data-edit-tipo]").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.editTipo === tipo);
  });
};

window.weeklyHouseSetEditLugar = function(lugar) {
  _editLugar = lugar;
  document.querySelectorAll("[data-edit-l]").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.editL === lugar);
  });
};

window.weeklyHouseSetEditPerson = function(person) {
  _editPerson = person;
  document.querySelectorAll("[data-edit-p]").forEach(btn => {
    btn.className = `wh-person-btn${btn.dataset.editP === person ? ` active-${person}` : ""}`;
  });
};

window.weeklyHouseEditStart = function(id) {
  _editingId = id; _confirmDeleteId = null;
  // Prefer decorated entry (has _type/_person) over raw ledger entry
  const decorated = Object.values(_dayEntriesCache).flat().find(e => e.id === id);
  const raw = (state?.financeLedger || []).find(e => e.id === id);
  const entry = decorated || raw;
  if (entry) {
    // _type on decorated entry is already computed by the engine — trust it
    _editTipo = (entry._type && entry._type !== "otro")
      ? entry._type
      : inferTipoFromEntry(entry);
    _editLugar = inferLugarFromEntry(entry);
    _editPerson = (entry._person && ["me","fergis","casa"].includes(entry._person))
      ? entry._person
      : (["me","fergis","casa"].includes(entry.paidBy) ? entry.paidBy : "me");
    const dk = String(entry.date || "").split("T")[0];
    if (dk) _expandedDays.add(dk);
  }
  rerender();
};

window.weeklyHouseEditCancel = function() {
  _editingId = null; _confirmDeleteId = null; rerender();
};

window.weeklyHouseSaveEdit = function(id, dayKey) {
  if (!Array.isArray(state?.financeLedger)) return;
  const idx = state.financeLedger.findIndex(e => e.id === id);
  if (idx < 0) return;

  const desc = document.getElementById("wh-ei-desc")?.value.trim() || "";
  const amt  = parseFloat(document.getElementById("wh-ei-amt")?.value || "0") || 0;
  const tVal = document.getElementById("wh-ei-time")?.value || "";

  let dateStr = dayKey;
  if (tVal) dateStr = `${dayKey}T${tVal}:00`;

  const { category, note } = _tipoToCategory(_editTipo, _editLugar);

  const wasRaw = state.financeLedger[idx];
  state.financeLedger[idx] = {
    ...wasRaw,
    note: typeof note === "function" ? note(desc) : desc,
    amount: amt,
    paidBy: _editPerson,
    category,
    date: dateStr,
    source: "weekly_house",
    // Clear pending flag once a price is provided
    pending_price: amt > 0 ? undefined : (wasRaw.pending_price || undefined),
  };
  try { localStorage.setItem("memorycarl_v2_finance_ledger", JSON.stringify(state.financeLedger)); } catch {}
  console.log("[weeklyHouse] saved entry:", { id, _editTipo, _editLugar, _editPerson, amt, desc, category, note: state.financeLedger[idx].note });
  _editingId = null;
  try { window.__MC_WEEK_CTX__?.toast?.("✓ Guardado", "ok"); } catch(_e) {}
  rerender();
};

window.weeklyHouseDeleteConfirm = function(id) {
  _confirmDeleteId = id; _editingId = null; rerender();
};

window.weeklyHouseDeleteDo = function(id) {
  if (!Array.isArray(state?.financeLedger)) return;
  state.financeLedger = state.financeLedger.filter(e => e.id !== id);
  try { localStorage.setItem("memorycarl_v2_finance_ledger", JSON.stringify(state.financeLedger)); } catch {}
  _confirmDeleteId = null;
  rerender();
};

window.weeklyHouseQuickAdd = function(dayKey) {
  const descEl = document.getElementById(`wh-quick-desc-${dayKey}`);
  const amtEl  = document.getElementById(`wh-quick-amt-${dayKey}`);
  const desc   = descEl?.value.trim() || "";
  if (!desc) { descEl?.focus(); return; }

  const amt = parseFloat(amtEl?.value || "0") || 0;
  _saveEntry({ desc, amt, dayKey, time: "", person: "me", tipo: "otro" });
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
  const date = document.getElementById("wh-reg-date")?.value || new Date().toISOString().split("T")[0];

  _saveEntry({ desc, amt, dayKey: date, time, person: _registerPerson, tipo: _registerTipo, lugar: _registerLugar, sinPrecio: _registerSinPrecio });

  document.getElementById("wh-reg-desc").value = "";
  if (!_registerSinPrecio) { const a = document.getElementById("wh-reg-amt"); if (a) a.value = ""; }
  _registerSinPrecio = false;
  if (!_expandedDays.has(date)) _expandedDays.add(date);
  rerender();
};

function _tipoToCategory(tipo, lugar = "calle") {
  // Comidas: si es en la calle o trabajo → "Comida en la calle" con emoji
  // Si es en casa o tienda → categoría de casa
  const enCalle = lugar === "calle" || lugar === "trabajo";

  if (tipo === "desayuno") {
    if (enCalle) return { category: "Comida en la calle", note: (d) => `🍽️ Desayuno · ${d}` };
    return { category: "Desayuno en casa", note: (d) => d };
  }
  if (tipo === "almuerzo") {
    if (enCalle) return { category: "Comida en la calle", note: (d) => `🍽️ Almuerzo · ${d}` };
    return { category: "Almuerzo en casa", note: (d) => d };
  }
  if (tipo === "cena") {
    if (enCalle) return { category: "Comida en la calle", note: (d) => `🍽️ Cena · ${d}` };
    return { category: "Cena en casa", note: (d) => d };
  }
  if (tipo === "mercado")    return { category: "Mercado",    note: (d) => d };
  if (tipo === "transporte") return { category: "Transporte", note: (d) => d };
  if (tipo === "trabajo")    return { category: "Trabajo",    note: (d) => d };
  if (tipo === "mascota")    return { category: "Mascotas",   note: (d) => d };
  return { category: "Semana de Casa", note: (d) => d };
}

function _saveEntry({ desc, amt, dayKey, time, person, tipo, lugar, sinPrecio }) {
  if (!Array.isArray(state?.financeLedger)) state.financeLedger = [];
  const { category, note } = _tipoToCategory(tipo || "otro", lugar || "calle");
  const dateStr = time ? `${dayKey}T${time}:00` : dayKey;
  const entry = {
    id: `wh_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    type: "expense",
    category,
    date: dateStr,
    amount: sinPrecio ? 0 : amt,
    note: note(desc),
    accountId: state.financePrimaryAccountId || "",
    source: "weekly_house",
    paidBy: person,
    archived: false,
  };
  if (sinPrecio) entry.pending_price = true;
  state.financeLedger.push(entry);
  try { localStorage.setItem("memorycarl_v2_finance_ledger", JSON.stringify(state.financeLedger)); } catch {}
}
