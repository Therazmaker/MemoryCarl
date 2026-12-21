/**
 * advisor-ui.js — Pestaña 🧭 Asesor en Finanzas
 * MemoryCarl · Finanzas
 *
 * Muestra los hechos de advisor.js (confianza, costo de vida, sueldo, por qué no fluye) y lo que
 * dice el asesor (Claude Haiku): diagnóstico guardado y preguntas libres.
 * Guardado local: memorycarl_finance_advisor_v1 = { advice, history: [{at,q,a}] }.
 */

import { buildAdvisorFacts, buildAdvisorDigest, adviseWithAI, askAdvisor, shouldRefreshAdvice, niceDate, ADVISOR_MODEL } from "./advisor.js?v=1";
import { getClaudeSettings } from "../services/claudeClient.js";
import { recordUsage } from "../services/tokenUsage.js";

const STORE_KEY = "memorycarl_finance_advisor_v1";
const ui = { busy: false, asking: false, error: "", askError: "", tried: false, showQuincenas: false };

const g = () => (typeof globalThis !== "undefined" ? globalThis : {});
const esc = (s) => String(s ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#039;");
const fmt = (n) => {
  const v = Math.round(Number(n) || 0);
  return `S/ ${v.toLocaleString("es-PE")}`;
};

function loadStore() {
  try { return JSON.parse(localStorage.getItem(STORE_KEY) || "{}") || {}; } catch { return {}; }
}
function saveStore(s) {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(s)); } catch {}
}
function rerender() {
  try { g().view?.(); } catch {}
}

function currentFacts() {
  const st = g().state || {};
  const d = new Date();
  const mk = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  let items = [];
  try { items = g().financeMissionControlModel?.(mk)?.items || []; } catch {}
  return buildAdvisorFacts({
    movements: g().FINANCE?.state?.movements || st.financeLedger || [],
    plans: st.financeMeta?.quincenaPlans || {},
    items,
    baselineAt: st.financeResetAt || null,
    today: d,
  });
}

function maybeAdvise(facts, force = false) {
  if (ui.busy || !facts.hasData) return;
  const settings = getClaudeSettings();
  if (!settings.apiKey) { if (force) { ui.error = "Falta la clave de Claude en Ajustes"; rerender(); } return; }
  const store = loadStore();
  if (!force && (ui.tried || !shouldRefreshAdvice(store.advice, facts))) return;
  ui.tried = true;
  ui.busy = true;
  ui.error = "";
  adviseWithAI({
    digest: buildAdvisorDigest(facts),
    apiKey: settings.apiKey,
    onUsage: (usage) => recordUsage({ kind: "asesor", model: ADVISOR_MODEL, usage }),
  }).then((advice) => {
    const s = loadStore();
    s.advice = { ...advice, score: facts.confidence.score };
    saveStore(s);
  }).catch((e) => { ui.error = e?.message || "El asesor no pudo responder"; })
    .finally(() => { ui.busy = false; rerender(); });
  if (force) rerender();
}

function confidenceHtml(c) {
  const color = c.level === "firme" ? "#34d399" : c.level === "en_camino" ? "#fbbf24" : "#fb7185";
  const label = c.level === "firme" ? "Números firmes" : c.level === "en_camino" ? "En camino" : "Provisional";
  const eta = c.remaining === 0
    ? "Ya tienes 3 meses bien anotados: estos números son de confiar."
    : `Te faltan ${c.remaining} quincena${c.remaining === 1 ? "" : "s"} bien anotada${c.remaining === 1 ? "" : "s"}. Si sigues anotando, hacia el <b>${esc(niceDate(c.etaKey))}</b> los números serán firmes.`;
  return `
    <div class="advCard">
      <div class="advHead"><span>📏 Qué tan confiables son tus números</span><b style="color:${color}">${c.score}%</b></div>
      <div class="advBar"><i style="width:${c.score}%;background:${color}"></i></div>
      <div class="advRow"><span>${label}</span><span>${c.complete}/${c.target} quincenas completas · ${c.recentDays}/${c.windowDays} días anotados</span></div>
      <div class="advText">${eta}</div>
      ${c.missing.map((m) => `<div class="advTip">👉 ${esc(m)}</div>`).join("")}
      <div class="advMuted">Una quincena cuenta si anotaste gastos al menos la mitad de sus días y tiene el cobro anotado.</div>
    </div>`;
}

function costHtml(cost) {
  const prov = cost.basis !== "quincenas" ? `<span class="advPill">estimado</span>` : "";
  return `
    <div class="advCard">
      <div class="advHead"><span>🏠 Lo que cuesta vivir un mes</span><b>${fmt(cost.total)}</b></div>
      <div class="advRow"><span>Fijos (compromisos y cuotas)</span><b>${fmt(cost.fixed)}</b></div>
      <div class="advRow"><span>Día a día ${prov}</span><b>${fmt(cost.variable)}</b></div>
      ${cost.unexpected ? `<div class="advRow advMutedRow"><span>Imprevistos de este mes</span><span>${fmt(cost.unexpected)}</span></div>` : ""}
      ${cost.categories.length ? `<div class="advSub">En qué se va el día a día</div>${cost.categories.map((c) => `<div class="advRow advMutedRow"><span>${esc(c.name)}</span><span>${fmt(c.monthly)}</span></div>`).join("")}` : ""}
      ${cost.fixedList.length ? `<div class="advSub">Fijos del mes</div>${cost.fixedList.map((i) => `<div class="advRow advMutedRow"><span>${esc(i.name)}${i.dueDay ? ` · día ${i.dueDay}` : ""}</span><span>${fmt(i.amount)}</span></div>`).join("")}` : ""}
    </div>`;
}

function salaryHtml(s, income) {
  const statusText = {
    sin_ingreso: "Anota cuánto cobran tú y Fergis en la Hoja de Ruta para comparar.",
    no_alcanza: `No alcanza: faltan ${fmt(-s.gap)} al mes solo para cubrir.`,
    justo: `Cubres, pero sin colchón: te faltan ${fmt(s.shortToBreathe)} para respirar.`,
    respira: "Respiras: cubres todo y te queda colchón. El siguiente paso es ahorrar fijo.",
    avanza: "Avanzas: entra lo suficiente para ahorrar cada mes.",
  }[s.status];
  const max = Math.max(s.advance, s.income, 1);
  const bar = (v, color) => `<div class="advBar advBar--thin"><i style="width:${Math.min(100, (v / max) * 100)}%;background:${color}"></i></div>`;
  return `
    <div class="advCard">
      <div class="advHead"><span>💼 El sueldo que necesitan</span></div>
      <div class="advRow"><span>🟥 Para cubrir</span><b>${fmt(s.cover)}</b></div>${bar(s.cover, "#fb7185")}
      <div class="advRow"><span>🟨 Para respirar (+10% imprevistos)</span><b>${fmt(s.breathe)}</b></div>${bar(s.breathe, "#fbbf24")}
      <div class="advRow"><span>🟩 Para avanzar (ahorrando 20%)</span><b>${fmt(s.advance)}</b></div>${bar(s.advance, "#34d399")}
      <div class="advRow" style="margin-top:6px"><span>💰 Lo que entra hoy${income.fergis ? ` (tú ${fmt(income.me)} + Fergis ${fmt(income.fergis)})` : ""}</span><b>${fmt(s.income)}</b></div>${bar(s.income, "#7c5cff")}
      <div class="advText">${esc(statusText)}</div>
    </div>`;
}

function flowHtml(flow) {
  if (!flow.length) return "";
  return `
    <div class="advCard">
      <div class="advHead"><span>🌊 Por qué no fluye</span></div>
      ${flow.map((f) => `<div class="advFlow advFlow--${f.level}">${esc(f.text)}</div>`).join("")}
    </div>`;
}

function adviceHtml(facts) {
  const store = loadStore();
  const a = store.advice;
  const hasKey = !!getClaudeSettings().apiKey;
  const when = a?.at ? new Date(a.at).toLocaleDateString("es-PE", { day: "numeric", month: "short" }) : "";
  let body;
  if (ui.busy && !a) body = `<div class="advText">🧭 El asesor está mirando tus números…</div>`;
  else if (a) body = `
      <div class="advDiag">${esc(a.diagnosis)}</div>
      ${a.priorities?.length ? `<div class="advSub">Para esta quincena</div><ol class="advList">${a.priorities.map((p) => `<li>${esc(p)}</li>`).join("")}</ol>` : ""}
      ${a.salary ? `<div class="advTip">💼 ${esc(a.salary)}</div>` : ""}
      ${a.consistency ? `<div class="advTip">📏 ${esc(a.consistency)}</div>` : ""}`;
  else if (!hasKey) body = `<div class="advText">Pon tu clave de Claude en Ajustes para que el asesor te hable.</div>`;
  else body = `<div class="advText">Toca «Volver a mirar» para que el asesor revise tus números.</div>`;
  return `
    <div class="advCard advCard--ai">
      <div class="advHead"><span>🧭 Lo que dice tu asesor</span>${when ? `<span class="advMuted">${esc(when)}${ui.busy ? " · mirando…" : ""}</span>` : ""}</div>
      ${body}
      ${ui.error ? `<div class="advFlow advFlow--bad">${esc(ui.error)}</div>` : ""}
      <button type="button" class="advBtn" ${ui.busy ? "disabled" : ""} onclick="advisorRefresh()">🔄 Volver a mirar</button>
    </div>`;
}

function askHtml() {
  const hist = (loadStore().history || []).slice(-4).reverse();
  return `
    <div class="advCard">
      <div class="advHead"><span>💬 Pregúntale</span></div>
      <div class="advAsk">
        <input id="advAskInput" class="advInput" placeholder="¿Cuánto guardo del 15? ¿Me alcanza para…?" onkeydown="if(event.key==='Enter')advisorAsk()" ${ui.asking ? "disabled" : ""}/>
        <button type="button" class="advBtn advBtn--solid" ${ui.asking ? "disabled" : ""} onclick="advisorAsk()">${ui.asking ? "…" : "Preguntar"}</button>
      </div>
      ${ui.askError ? `<div class="advFlow advFlow--bad">${esc(ui.askError)}</div>` : ""}
      ${hist.map((h) => `<div class="advQA"><div class="advQ">${esc(h.q)}</div><div class="advA">${esc(h.a)}</div></div>`).join("")}
    </div>`;
}

function quincenasHtml(qs) {
  if (!qs.length) return "";
  return `
    <button type="button" class="advLink" onclick="advisorToggleQuincenas()">${ui.showQuincenas ? "Ocultar" : "Ver"} quincena por quincena</button>
    ${ui.showQuincenas ? `<div class="advCard">${qs.slice().reverse().map((q) => `
      <div class="advRow advMutedRow"><span>${q.complete ? "✅" : q.done ? "⚪" : "⏳"} ${esc(niceDate(q.from))} – ${esc(niceDate(q.to))}</span><span>${q.spendDays}/${q.days} días · ${fmt(q.variableTotal)}${q.hasIncome ? "" : " · sin cobro"}</span></div>`).join("")}</div>` : ""}`;
}

export function renderAdvisorTab() {
  const facts = currentFacts();
  if (!facts.hasData) {
    return `<section class="card homeCard homeWide">${css()}<div class="advWrap"><div class="advCard"><div class="advHead"><span>🧭 Asesor</span></div><div class="advText">Todavía no hay movimientos. Anota tus gastos y cobros, y aquí verás cuánto cuesta vivir y qué sueldo necesitan.</div></div></div></section>`;
  }
  setTimeout(() => maybeAdvise(facts), 0);
  return `
    <section class="card homeCard homeWide">
      ${css()}
      <div class="advWrap">
        ${adviceHtml(facts)}
        ${confidenceHtml(facts.confidence)}
        ${salaryHtml(facts.salary, facts.income)}
        ${costHtml(facts.cost)}
        ${flowHtml(facts.flow)}
        ${askHtml()}
        ${quincenasHtml(facts.quincenas)}
      </div>
    </section>`;
}

function advisorRefresh() {
  maybeAdvise(currentFacts(), true);
}

function advisorAsk() {
  if (ui.asking) return;
  const input = document.getElementById("advAskInput");
  const question = String(input?.value || "").trim();
  if (!question) return;
  const settings = getClaudeSettings();
  if (!settings.apiKey) { ui.askError = "Falta la clave de Claude en Ajustes"; rerender(); return; }
  ui.asking = true;
  ui.askError = "";
  const store = loadStore();
  askAdvisor({
    digest: buildAdvisorDigest(currentFacts()),
    question,
    history: store.history || [],
    apiKey: settings.apiKey,
    onUsage: (usage) => recordUsage({ kind: "asesor", model: ADVISOR_MODEL, usage }),
  }).then((qa) => {
    const s = loadStore();
    s.history = [...(s.history || []), qa].slice(-20);
    saveStore(s);
  }).catch((e) => { ui.askError = e?.message || "El asesor no pudo responder"; })
    .finally(() => { ui.asking = false; rerender(); });
  rerender();
}

function advisorToggleQuincenas() {
  ui.showQuincenas = !ui.showQuincenas;
  rerender();
}

try {
  window.advisorRefresh = advisorRefresh;
  window.advisorAsk = advisorAsk;
  window.advisorToggleQuincenas = advisorToggleQuincenas;
} catch {}

function css() {
  return `<style id="advStyles">
  .advWrap { display: flex; flex-direction: column; gap: 10px; padding: 2px; }
  .advCard { background: rgba(255,255,255,.04); border: 1px solid rgba(255,255,255,.08); border-radius: 16px; padding: 12px 14px; display: flex; flex-direction: column; gap: 6px; }
  .advCard--ai { background: rgba(124,92,255,.08); border-color: rgba(124,92,255,.28); }
  .advHead { display: flex; justify-content: space-between; align-items: center; gap: 8px; font-size: 14px; font-weight: 800; color: #fff; }
  .advHead b { font-size: 17px; }
  .advRow { display: flex; justify-content: space-between; gap: 10px; font-size: 13px; color: #e5e7eb; }
  .advRow b { white-space: nowrap; }
  .advMutedRow { color: rgba(255,255,255,.6); font-size: 12.5px; }
  .advMutedRow span:last-child { white-space: nowrap; }
  .advBar { height: 8px; border-radius: 6px; background: rgba(255,255,255,.08); overflow: hidden; }
  .advBar--thin { height: 5px; }
  .advBar i { display: block; height: 100%; border-radius: 6px; }
  .advText { font-size: 13px; color: #e5e7eb; line-height: 1.45; }
  .advDiag { font-size: 14px; color: #fff; line-height: 1.5; }
  .advTip { font-size: 12.5px; color: #c4b5fd; line-height: 1.4; }
  .advMuted { font-size: 11.5px; color: rgba(255,255,255,.45); font-weight: 600; }
  .advSub { font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: .5px; color: rgba(255,255,255,.5); margin-top: 6px; }
  .advPill { font-size: 10.5px; padding: 1px 6px; border-radius: 8px; background: rgba(251,191,36,.18); color: #fde68a; margin-left: 4px; }
  .advList { margin: 0; padding-left: 20px; font-size: 13px; color: #e5e7eb; line-height: 1.45; display: flex; flex-direction: column; gap: 3px; }
  .advFlow { font-size: 12.5px; padding: 8px 10px; border-radius: 11px; line-height: 1.4; }
  .advFlow--warn { background: rgba(251,191,36,.12); border: 1px solid rgba(251,191,36,.3); color: #fde68a; }
  .advFlow--bad { background: rgba(244,63,94,.12); border: 1px solid rgba(244,63,94,.3); color: #fda4af; }
  .advFlow--info { background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.1); color: #d1d5db; }
  .advBtn { align-self: flex-start; margin-top: 4px; border-radius: 12px; border: 1px solid rgba(124,92,255,.5); background: transparent; color: #c4b5fd; padding: 7px 12px; font-size: 12.5px; font-weight: 700; cursor: pointer; }
  .advBtn--solid { background: #7c5cff; border-color: #7c5cff; color: #fff; margin-top: 0; flex: none; }
  .advBtn[disabled] { opacity: .5; }
  .advAsk { display: flex; gap: 6px; }
  .advInput { flex: 1; min-width: 0; background: rgba(0,0,0,.3); border: 1px solid rgba(124,92,255,.45); color: #fff; border-radius: 10px; padding: 8px 10px; font-size: 14px; }
  .advQA { border-top: 1px solid rgba(255,255,255,.07); padding-top: 6px; margin-top: 2px; }
  .advQ { font-size: 12.5px; font-weight: 700; color: #c4b5fd; }
  .advA { font-size: 13px; color: #e5e7eb; line-height: 1.45; white-space: pre-wrap; }
  .advLink { align-self: flex-start; background: none; border: none; color: #a78bfa; font-size: 12.5px; font-weight: 700; cursor: pointer; padding: 2px; }
  </style>`;
}
