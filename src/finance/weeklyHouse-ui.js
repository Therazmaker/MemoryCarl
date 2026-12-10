/**
 * weeklyHouse-ui.js — Semana de Casa
 * MemoryCarl · Finanzas
 *
 * Vista semanal de gastos de la casa: quién gastó qué, desglose por comida / mercado /
 * transporte, registro rápido sin precios obligatorios, comparativa semana anterior.
 */

import {
  buildWeekSummary, currentWeekKey, prevWeekKey, nextWeekKey,
  weekRangeLabel, mondayOfWeek, isoWeekKey, fmtPen
} from "./weeklyHouseEngine.js";

// ─── State (kept in JS, not in app state) ────────────────────────────────────
let _weekKey = currentWeekKey();

// ─── Styles (injected once) ───────────────────────────────────────────────────
let _stylesInjected = false;
function ensureStyles() {
  if (_stylesInjected) return;
  _stylesInjected = true;
  const css = `
.wh-wrap { padding: 12px; max-width: 480px; margin: 0 auto; }
.wh-nav { display: flex; align-items: center; justify-content: space-between; margin-bottom: 14px; gap: 8px; }
.wh-nav-btn { background: rgba(124,92,255,.15); border: 1px solid rgba(124,92,255,.3); color: #a78bfa; border-radius: 8px; padding: 6px 12px; font-size: 13px; cursor: pointer; flex-shrink: 0; }
.wh-nav-btn:hover { background: rgba(124,92,255,.25); }
.wh-nav-label { text-align: center; flex: 1; }
.wh-nav-title { font-size: 13px; font-weight: 700; color: #e2e8f0; }
.wh-nav-sub { font-size: 11px; color: #64748b; }
.wh-grand { background: linear-gradient(135deg,rgba(124,92,255,.18),rgba(99,102,241,.12)); border: 1px solid rgba(124,92,255,.3); border-radius: 12px; padding: 14px 16px; margin-bottom: 14px; display: flex; align-items: center; justify-content: space-between; }
.wh-grand-amt { font-size: 22px; font-weight: 800; color: #a78bfa; }
.wh-grand-label { font-size: 11px; color: #64748b; text-transform: uppercase; letter-spacing: .04em; }
.wh-grand-delta { font-size: 12px; padding: 3px 8px; border-radius: 20px; font-weight: 600; }
.wh-delta-down { background: rgba(16,185,129,.12); color: #10b981; }
.wh-delta-up { background: rgba(239,68,68,.12); color: #ef4444; }
.wh-delta-eq { background: rgba(100,116,139,.1); color: #94a3b8; }
.wh-persons { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 8px; margin-bottom: 14px; }
.wh-person-card { background: rgba(15,23,42,1); border: 1px solid #1e293b; border-radius: 12px; padding: 12px 10px; text-align: center; }
.wh-person-title { font-size: 11px; color: #64748b; text-transform: uppercase; letter-spacing: .05em; margin-bottom: 4px; }
.wh-person-amt { font-size: 16px; font-weight: 700; color: #e2e8f0; }
.wh-person-pct { font-size: 10px; color: #94a3b8; margin-top: 2px; }
.wh-section { background: rgba(15,23,42,1); border: 1px solid #1e293b; border-radius: 12px; padding: 14px; margin-bottom: 10px; }
.wh-section-title { font-size: 12px; font-weight: 700; color: #94a3b8; text-transform: uppercase; letter-spacing: .06em; margin-bottom: 10px; }
.wh-row { display: flex; align-items: center; gap: 8px; padding: 5px 0; border-bottom: 1px solid rgba(30,41,59,.5); }
.wh-row:last-child { border-bottom: none; }
.wh-row-emoji { width: 24px; text-align: center; font-size: 15px; }
.wh-row-label { flex: 1; font-size: 13px; color: #cbd5e1; }
.wh-row-bar { flex: 2; height: 6px; background: #1e293b; border-radius: 3px; overflow: hidden; }
.wh-row-bar-fill { height: 100%; background: #7c5cff; border-radius: 3px; }
.wh-row-amt { font-size: 12px; font-weight: 600; color: #a78bfa; min-width: 56px; text-align: right; }
.wh-compare { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 10px; }
.wh-compare-col { background: rgba(15,23,42,1); border: 1px solid #1e293b; border-radius: 10px; padding: 10px 12px; }
.wh-compare-wk { font-size: 10px; color: #64748b; margin-bottom: 6px; }
.wh-compare-row { display: flex; justify-content: space-between; align-items: center; font-size: 12px; padding: 2px 0; }
.wh-compare-key { color: #94a3b8; }
.wh-compare-val { color: #e2e8f0; font-weight: 600; }
.wh-register { background: rgba(124,92,255,.07); border: 1px solid rgba(124,92,255,.2); border-radius: 12px; padding: 14px; margin-bottom: 10px; }
.wh-register-title { font-size: 13px; font-weight: 700; color: #a78bfa; margin-bottom: 10px; }
.wh-register-row { display: flex; gap: 8px; margin-bottom: 8px; }
.wh-input { flex: 1; background: rgba(15,23,42,.8); border: 1px solid #1e293b; border-radius: 8px; padding: 8px 10px; color: #e2e8f0; font-size: 13px; outline: none; }
.wh-input::placeholder { color: #334155; }
.wh-input:focus { border-color: rgba(124,92,255,.5); }
.wh-input-sm { width: 90px; flex: none; }
.wh-select { background: rgba(15,23,42,.8); border: 1px solid #1e293b; border-radius: 8px; padding: 7px 8px; color: #e2e8f0; font-size: 13px; }
.wh-btn-add { background: #7c5cff; color: #fff; border: none; border-radius: 8px; padding: 8px 14px; font-size: 13px; font-weight: 700; cursor: pointer; white-space: nowrap; }
.wh-btn-add:hover { background: #6d4fe0; }
.wh-empty { text-align: center; padding: 24px 16px; color: #475569; font-size: 13px; }
`;
  const el = document.createElement("style");
  el.id = "wh-styles";
  document.head.appendChild(el);
  el.textContent = css;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function pct(part, total) {
  if (!total) return 0;
  return Math.round((part / total) * 100);
}

function deltaHtml(curr, prev) {
  if (!prev) return "";
  const diff = curr - prev;
  const sign = diff > 0 ? "+" : "";
  const cls = diff < 0 ? "wh-delta-down" : diff > 0 ? "wh-delta-up" : "wh-delta-eq";
  return `<span class="wh-grand-delta ${cls}">${sign}${fmtPen(Math.abs(diff))}</span>`;
}

const TYPE_EMOJI = {
  desayuno: "🌅", almuerzo: "🍛", cena: "🍗", mercado: "🛒",
  transporte: "🚌", mascota: "🐾", casa_otros: "🧽", otro: "📦",
};
const TYPE_LABEL = {
  desayuno: "Desayuno", almuerzo: "Almuerzo", cena: "Cena / noche",
  mercado: "Mercado", transporte: "Transporte", mascota: "Mascotas",
  casa_otros: "Casa / limpieza", otro: "Otros",
};
const PERSON_LABEL = { me: "Tú", fergis: "Fergis", casa: "Casa" };
const PERSON_EMOJI = { me: "👤", fergis: "👩", casa: "🏠" };

// ─── Render ───────────────────────────────────────────────────────────────────

function renderPersonCards(summary) {
  const persons = ["me", "fergis", "casa"];
  return `<div class="wh-persons">` + persons.map((p) => {
    const totals = summary[p];
    const pctVal = pct(totals.total, summary.grand);
    return `
      <div class="wh-person-card">
        <div class="wh-person-title">${PERSON_EMOJI[p]} ${PERSON_LABEL[p]}</div>
        <div class="wh-person-amt">${fmtPen(totals.total)}</div>
        <div class="wh-person-pct">${pctVal}%</div>
      </div>`;
  }).join("") + `</div>`;
}

function renderTypeBreakdown(summary, person) {
  const totals = summary[person];
  const types = ["desayuno", "almuerzo", "cena", "mercado", "transporte", "mascota", "casa_otros", "otro"];
  const rows = types.filter((t) => (totals[t] || 0) > 0);
  if (!rows.length) return "";
  const maxAmt = Math.max(...rows.map((t) => totals[t]));
  return `
    <div class="wh-section">
      <div class="wh-section-title">${PERSON_EMOJI[person]} ${PERSON_LABEL[person]}</div>
      ${rows.map((t) => `
        <div class="wh-row">
          <div class="wh-row-emoji">${TYPE_EMOJI[t] || "📦"}</div>
          <div class="wh-row-label">${TYPE_LABEL[t] || t}</div>
          <div class="wh-row-bar"><div class="wh-row-bar-fill" style="width:${pct(totals[t], maxAmt)}%"></div></div>
          <div class="wh-row-amt">${fmtPen(totals[t])}</div>
        </div>`).join("")}
    </div>`;
}

function renderCompare(currSummary, prevSummary) {
  if (!prevSummary) return "";
  const curr = weekRangeLabel(_weekKey);
  const prev = weekRangeLabel(prevWeekKey(_weekKey));
  const persons = ["me", "fergis", "casa"];

  function col(summary, label) {
    return `
      <div class="wh-compare-col">
        <div class="wh-compare-wk">${label}</div>
        ${persons.map((p) => `
          <div class="wh-compare-row">
            <span class="wh-compare-key">${PERSON_EMOJI[p]} ${PERSON_LABEL[p]}</span>
            <span class="wh-compare-val">${fmtPen(summary[p].total)}</span>
          </div>`).join("")}
        <div class="wh-compare-row" style="margin-top:4px;border-top:1px solid #1e293b;padding-top:4px;">
          <span class="wh-compare-key">Total</span>
          <span class="wh-compare-val">${fmtPen(summary.grand)}</span>
        </div>
      </div>`;
  }

  return `
    <div class="wh-section">
      <div class="wh-section-title">📊 Comparativa</div>
      <div class="wh-compare">
        ${col(prevSummary, prev)}
        ${col(currSummary, curr)}
      </div>
    </div>`;
}

function renderQuickRegister() {
  const mon = mondayOfWeek(_weekKey);
  const minDate = mon.toISOString().split("T")[0];
  const sun = new Date(mon); sun.setDate(mon.getDate() + 6);
  const maxDate = sun.toISOString().split("T")[0];
  const todayStr = new Date().toISOString().split("T")[0];
  const defaultDate = todayStr >= minDate && todayStr <= maxDate ? todayStr : maxDate;

  return `
    <div class="wh-register">
      <div class="wh-register-title">✏️ Registrar gasto</div>
      <div class="wh-register-row">
        <input id="wh-desc" class="wh-input" placeholder="¿Qué compraste?" autocomplete="off" />
      </div>
      <div class="wh-register-row">
        <input id="wh-amt" class="wh-input wh-input-sm" type="number" min="0" step="0.5" placeholder="S/ (opcional)" />
        <select id="wh-person" class="wh-select">
          <option value="me">👤 Yo</option>
          <option value="fergis">👩 Fergis</option>
          <option value="casa">🏠 Casa</option>
        </select>
        <input id="wh-date" class="wh-input wh-input-sm" type="date" value="${defaultDate}" min="${minDate}" max="${maxDate}" />
        <button class="wh-btn-add" onclick="weeklyHouseAddEntry()">+ Agregar</button>
      </div>
    </div>`;
}

// ─── Public render entry point ────────────────────────────────────────────────

export function renderWeeklyHouseTab() {
  ensureStyles();

  if (typeof state === "undefined") return `<div class="wh-empty">Estado no disponible.</div>`;

  const summary = buildWeekSummary(_weekKey, state, {
    triggerAiClassify: true,
    onClassified: () => {
      try { if (typeof renderFinance === "function") renderFinance(); } catch {}
    },
  });

  const prevKey = prevWeekKey(_weekKey);
  const prevSummary = buildWeekSummary(prevKey, state);

  const isCurrentWeek = _weekKey === currentWeekKey();
  const nextDisabled = isCurrentWeek ? 'disabled style="opacity:.4;cursor:not-allowed;"' : "";

  const html = `
    <div class="wh-wrap">
      <div class="wh-nav">
        <button class="wh-nav-btn" onclick="weeklyHouseNav('prev')">← Ant.</button>
        <div class="wh-nav-label">
          <div class="wh-nav-title">🏠 Semana de Casa</div>
          <div class="wh-nav-sub">${weekRangeLabel(_weekKey)}</div>
        </div>
        <button class="wh-nav-btn" onclick="weeklyHouseNav('next')" ${nextDisabled}>Sig. →</button>
      </div>

      <div class="wh-grand">
        <div>
          <div class="wh-grand-label">Total de la semana</div>
          <div class="wh-grand-amt">${fmtPen(summary.grand)}</div>
        </div>
        ${deltaHtml(summary.grand, prevSummary.grand)}
      </div>

      ${summary.grand === 0
        ? `<div class="wh-empty">No hay gastos registrados esta semana.<br>Usa el formulario de abajo para agregar.</div>`
        : `
          ${renderPersonCards(summary)}
          ${["me", "fergis", "casa"].map((p) => renderTypeBreakdown(summary, p)).join("")}
          ${renderCompare(summary, prevSummary)}
        `}

      ${renderQuickRegister()}
    </div>`;

  return html;
}

// ─── Global handlers (called from onclick) ───────────────────────────────────

window.weeklyHouseNav = function (dir) {
  if (dir === "prev") _weekKey = prevWeekKey(_weekKey);
  else if (dir === "next") {
    const nk = nextWeekKey ? nextWeekKey(_weekKey) : _weekKey;
    if (nk > currentWeekKey()) return;
    _weekKey = nk;
  }
  try { if (typeof renderFinance === "function") renderFinance(); } catch {}
};

window.weeklyHouseAddEntry = function () {
  const desc = (document.getElementById("wh-desc")?.value || "").trim();
  if (!desc) { document.getElementById("wh-desc")?.focus(); return; }

  const amtRaw = parseFloat(document.getElementById("wh-amt")?.value || "0");
  const amount = isNaN(amtRaw) ? 0 : amtRaw;
  const paidBy = document.getElementById("wh-person")?.value || "me";
  const dateVal = document.getElementById("wh-date")?.value || new Date().toISOString().split("T")[0];

  if (typeof state === "undefined") return;

  const id = `wh_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const entry = {
    id,
    type: "expense",
    category: "Semana de Casa",
    date: dateVal,
    amount: amount || 0,
    note: desc,
    accountId: state.financePrimaryAccountId || "",
    source: "weekly_house",
    paidBy,
    archived: false,
  };

  if (!Array.isArray(state.financeLedger)) state.financeLedger = [];
  state.financeLedger.push(entry);

  // Persist
  try { localStorage.setItem("memorycarl_v2_finance_ledger", JSON.stringify(state.financeLedger)); } catch {}

  // Clear form
  const descEl = document.getElementById("wh-desc");
  const amtEl = document.getElementById("wh-amt");
  if (descEl) descEl.value = "";
  if (amtEl) amtEl.value = "";

  try { if (typeof renderFinance === "function") renderFinance(); } catch {}
};
