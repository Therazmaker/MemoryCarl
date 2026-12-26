/**
 * basket-ui.js — "La Canasta": chat de compras que aprende cómo compra la casa
 * MemoryCarl · Compras
 *
 * - Pegas la lista (tuya o la que te pasa Fergis) y Carl la ordena: qué hace falta,
 *   qué puede esperar según cada cuánto lo compran, qué es gusto y qué no tiene precio.
 * - "Ya lo compré" guarda la compra (quién compró, tienda, precios reales) y de ahí aprende.
 * - Arriba, gráficos: gasto por semana contra el mínimo, lo que toca pronto y en qué se va.
 * - Preguntas libres van a Claude con el contexto de lo aprendido.
 */

import { loadDeleted, forgetDeleted } from "./deletedProducts.js?v=2155";
import { rhythmAtHome, markHave, clearHave } from "./atHome.js?v=2155";
import { parseListText, weeklyMinimum, analyzeList, weeklySpend, categorySpend, matchProduct, isWeighed, weighedLine, weighedHistoryFields, isLoose, looseLine, looseHistoryFields } from "./basketEngine.js?v=2155";
import { readReceipt } from "./receiptReader.js?v=2155";
import { storeFromText } from "../finance/purchaseChat.js?v=2155";
import { learnPurchase, editVersion, findVersion, liveVersions, identify, priceAt, unitPriceAt, setStorePrice, setPieces, versionLabel } from "./productVersions.js?v=2155";
import { versionPickerHtml, readVersionPicker, wireVersionPicker, VERSION_CSS } from "./versionPicker.js?v=2155";
import { enrichProductData } from "./productIntelligence.js";
import { callClaude } from "./shoppingAi.js";
import { getClaudeSettings } from "../services/claudeClient.js";
import { getNeuroChatSettings } from "../settings/neurochatSettings.js";
import { askBrain, brainContext, brainItemsToParsed, classifyWithAi, nameReceipt, aiFailReason } from "./basketBrain.js?v=2155";
import { SPLIT_MAIN, SPLIT_SKIP, initialChoices, rememberChoices, buildFinanceGroups, namesNote } from "./purchaseSplit.js";
import { classifyProductName, proposeGroups, groupEmoji, isGroup, GROUP_IDS } from "./productGroups.js";
import { MEAL_TYPES, mealLabel, mealEmoji, guessMealType, runway, impact, streetPatterns, streetEntries, parseSpendIntent } from "../finance/streetFood.js";
import { looksLikeRoutine, parseRoutineText, routinesOf, daysLabel, WEEKDAYS, ALL_DAYS } from "../finance/routines.js";
import { loadAgenda, updateAgenda } from "../agenda/agendaStore.js";
import { pendingPurchases, visitPrefill, linkPurchase, dismissVisit, movementsForVisit, linkedMovementIds, linkMovements, hmOf } from "../places/placesEngine.js?v=2126";
import { productOf, allPurchases, buildWeeklyList, loadEaten, saveEaten, learnFromList } from "./eatenLog.js?v=2155";
import { stockBook, leftText } from "./stock.js?v=2155";
import { loadRecipes } from "./homeRecipes.js?v=2155";
import { loadMealSchedule } from "./mealSchedule.js";
import { MISSING_KEY, normalizeMissing, addMissing, toggleGot, removeMissing, clearGot, pendingMissing, missingText, removeBought } from "./missingList.js?v=2155";

const SKIPS_KEY = "memorycarl_street_skips_v1";
// Datos de Finanzas que pasa main.js (caja real y obligaciones del mes)
let ENV = {};
const loadSkips = () => { const v = loadJson(SKIPS_KEY, []); return Array.isArray(v) ? v : []; };

function moneyNow(L) {
  try {
    const m = ENV.getMoney?.();
    if (!m) return null;
    return runway({ availableCash: m.availableCash, items: m.items, homeFoodPerWeek: L.minimum.total, routines: routinesOf(ENV.state?.products || []) });
  } catch (_e) { return null; }
}

const STATUS = {
  ok: { icon: "✅", label: "Alcanza", cls: "bkStOk" },
  justo: { icon: "⚠️", label: "Queda justo", cls: "bkStWarn" },
  no: { icon: "🛑", label: "No llegan al cobro", cls: "bkStBad" },
};

// Tarjeta siempre visible: qué hay hasta el cobro y qué pagos se descuentan (se pueden marcar pagados)
function paydayCard(rw) {
  if (!rw) {
    return `<details class="bkPay" open id="bkPay"><summary>💸 Hasta el cobro</summary><div class="bkEmpty">Agrega tus cuentas en Finanzas y aquí verás cuánto tienes libre hasta el cobro y qué pagos vienen antes.</div></details>`;
  }
  const ui = loadJson(UI_KEY, {});
  const row = (d, later) => `
    <div class="bkPayRow ${later ? "bkPayLater" : ""}">
      <div class="bkPayName">${esc(d.name)}<span class="bkPayDay">${d.dueDay ? ` · día ${esc(d.dueDay)}` : ""}</span></div>
      <div class="bkPayAmt">${esc(soles(d.amount))}</div>
      ${d.id && !later ? `<button class="bkMiniBtn" data-bk-pay="${esc(d.id)}">✅ Pagué</button>` : ""}
    </div>`;
  return `
    <details class="bkPay" ${ui.payClosed ? "" : "open"} id="bkPay">
      <summary>💸 Hasta el cobro · ${esc(rw.payday.label)} (${rw.payday.daysLeft} día${rw.payday.daysLeft === 1 ? "" : "s"}) · libre <b>${esc(soles(rw.free))}</b></summary>
      <div class="bkPayLine"><span>Tienes en tus cuentas</span><b>${esc(soles(rw.cash))}</b></div>
      <div class="bkPayLine"><span>− Pagos antes del cobro</span><b>${esc(soles(rw.pending))}</b></div>
      ${rw.dueItems.length ? rw.dueItems.map((d) => row(d, false)).join("") : `<div class="bkHint">No tienes pagos pendientes antes del cobro.</div>`}
      <div class="bkPayLine bkPayTotal"><span>= Libre hasta ${esc(rw.payday.label)}</span><b>${esc(soles(rw.free))}</b></div>
      <div class="bkPayLine"><span>− Comida de casa (aprox.)</span><b>${esc(soles(rw.homeFoodNeed))}</b></div>
      ${rw.routine?.total ? `<div class="bkPayLine"><span>− 🛡️ Tu rutina</span><b>${esc(soles(rw.routine.total))}</b></div>` : ""}
      <div class="bkPayLine bkPayTotal"><span>= Para lo demás</span><b class="${rw.extra < 0 ? "bkNeg" : ""}">${esc(soles(rw.extra))}</b></div>
      <div class="bkActions"><button class="bkBtn" data-bk-addpay>＋ Agregar un pago que viene</button></div>
      ${rw.laterItems?.length ? `<details class="bkPayLaterBox"><summary>Después del cobro (${rw.laterItems.length}) · no se descuentan ahora</summary>${rw.laterItems.map((d) => row(d, true)).join("")}</details>` : ""}
      <div class="bkDueMeta">Los pagos salen de Finanzas → Mission Control. Si ya pagaste uno, toca “Pagué” y deja de restarse.</div>
    </details>`;
}

function streetCard(state) {
  const p = streetPatterns(streetEntries(state.financeLedger || []), { skipped: loadSkips() });
  const max = Math.max(1, ...p.byType.map((t) => Math.max(t.week.total, t.typical.total)));
  const rows = p.byType.filter((t) => t.week.count || t.typical.count).map((t) => `
    <div class="bkHRow bkStreetRow" data-tip="${esc(t.label)}: esta semana ${t.week.count} (${esc(soles(t.week.total))}) · lo normal ${t.typical.count} por semana (${esc(soles(t.typical.total))})">
      <div class="bkHLabel">${t.emoji} ${esc(t.label)}</div>
      <div class="bkHTrack bkMarkTrack"><div class="bkHFill" style="width:${Math.max(2, (t.week.total / max) * 100)}%"></div>${t.typical.total ? `<div class="bkMark" style="left:${(t.typical.total / max) * 100}%"></div>` : ""}</div>
      <div class="bkHVal">${t.week.count}× ${esc(soles(t.week.total))}</div>
    </div>`).join("");
  return `
    <div class="bkCard">
      <div class="bkCardTitle">🍔 Comida en la calle esta semana · ${esc(soles(p.weekTotal))}</div>
      ${rows || `<div class="bkEmpty">Cuando usen “¿Me alcanza?” y compren, aquí verán desayunos, almuerzos, cenas, snacks y meriendas.</div>`}
      ${rows ? `<div class="bkDueMeta">La rayita amarilla es lo normal por semana (últimas 4). Este mes: ${esc(soles(p.month))} en ${p.monthCount} compra${p.monthCount === 1 ? "" : "s"}.</div>` : ""}
      ${p.insights.map((i) => `<div class="bkInsight">• ${esc(i)}</div>`).join("")}
      <div class="bkTip" data-tip-out></div>
    </div>`;
}

// Cuentas propias para registrar un gasto (las de Fergis van aparte, con "¿Quién paga?")
function myAccounts(state) {
  return (state?.financeAccounts || []).filter((a) => a && !a.archived && a.status !== "archived" && !/fergis/i.test(String(a.name || "")));
}
// La última cuenta elegida aquí (comida en la calle / compras), recordada en este teléfono
const ACC_KEY = "memorycarl_basket_accounts_v1";
const rememberAccount = (kind, id) => { if (!id) return; const v = loadJson(ACC_KEY, {}); saveJson(ACC_KEY, { ...(v && typeof v === "object" ? v : {}), [kind]: id }); };
function defaultAccountId(state, kind) {
  const ids = new Set(myAccounts(state).map((a) => a.id));
  const saved = loadJson(ACC_KEY, {}) || {};
  const pick = [saved[kind], state?.financePrimaryAccountId, state?.financeLastAccountId]
    .find((id) => id && ids.has(id));
  return pick || myAccounts(state)[0]?.id || "";
}
function accountSelect(state, selected, attr) {
  const accs = myAccounts(state);
  if (!accs.length) return "";
  const sel = accs.some((a) => a.id === selected) ? selected : accs[0].id;
  return `<label class="bkFormRow bkAccRow"><span>💳 ¿De qué cuenta?</span><select class="bkInput" ${attr}>${accs.map((a) => `<option value="${esc(a.id)}" ${a.id === sel ? "selected" : ""}>${esc(a.name || a.id)}</option>`).join("")}</select></label>`;
}

function checkCard(msg, L) {
  const d = msg.data;
  if (d.decided) {
    const what = `${mealEmoji(d.mealType)} ${esc(mealLabel(d.mealType))}${d.desc ? ` · ${esc(d.desc)}` : ""} · ${esc(soles(d.amount))}`;
    return `<div class="bkCardMsg"><div class="bkSaved ${d.decided === "skipped" ? "" : "bkSavedNeutral"}">${d.decided === "skipped" ? "💪 Mejor no" : "🍽️ Lo compraron"}: ${what}</div></div>`;
  }
  const rw = moneyNow(L);
  return `
    <div class="bkCardMsg" data-check="${esc(msg.id)}">
      <div class="bkGroupTitle">🍔 ¿Me alcanza?</div>
      <div class="bkFormRow">
        <input class="bkInput" data-c="desc" placeholder="¿Qué? (pollo, menú, galletas…)" value="${esc(d.desc || "")}"/>
        <input class="bkInput bkNum bkAmount" data-c="amount" type="number" inputmode="decimal" step="0.5" min="0" placeholder="S/" value="${esc(d.amount || "")}"/>
      </div>
      <div class="bkMeals">${MEAL_TYPES.map((m) => `<button class="bkMeal ${d.mealType === m.id ? "bkMealOn" : ""}" data-meal="${m.id}">${m.emoji} ${esc(m.label)}</button>`).join("")}</div>
      <div class="bkFormRow"><span>¿Quién paga?</span>${BUYERS.map((b) => `<button class="bkMeal ${d.who === b.id ? "bkMealOn" : ""}" data-who="${b.id}">${b.label}</button>`).join("")}</div>
      <div data-acc-wrap ${d.who === "fergis" ? "hidden" : ""}>${accountSelect(ENV.state, d.accountId || defaultAccountId(ENV.state, "street"), 'data-c="account"')}</div>
      <div class="bkImpact" data-impact>${impactHtml(rw, d.amount, d.who)}</div>
      <div class="bkActions">
        <button class="bkBtn" data-c-skip>💪 Mejor no</button>
        <button class="bkBtn bkBtnPrimary" data-c-buy>🍽️ Lo compramos</button>
      </div>
    </div>`;
}

const DAY_OPTS = [{ id: "wk", label: "Lun–Vie", days: WEEKDAYS }, { id: "all", label: "Todos los días", days: ALL_DAYS }, { id: "we", label: "Fines de semana", days: [0, 6] }];
const dayOptOf = (days) => (DAY_OPTS.find((o) => o.days.join(",") === [...days].sort().join(",")) || DAY_OPTS[0]).id;

function routineCard(msg) {
  const d = msg.data;
  if (d.saved) return `<div class="bkCardMsg"><div class="bkSaved">🛡️ Rutina protegida: ${d.items.map((i) => `${esc(i.name)} (${esc(soles(i.price * i.qty))}, ${esc(daysLabel(i.days))})`).join(" · ")}</div></div>`;
  return `
    <div class="bkCardMsg" data-routine="${esc(msg.id)}">
      <div class="bkGroupTitle">🛡️ ¿Protejo esta rutina?</div>
      <div class="bkHint">No la voy a cuestionar: la aparto hasta cada cobro para que siempre esté.</div>
      ${d.items.map((it, i) => `
        <div class="bkRoutineRow" data-i="${i}">
          <input class="bkInput" data-r="name" value="${esc(it.name)}" aria-label="Qué"/>
          <input class="bkInput bkNum" data-r="qty" type="number" min="1" step="1" value="${esc(it.qty)}" aria-label="Cantidad por día"/>
          <input class="bkInput bkNum" data-r="price" type="number" min="0" step="0.1" value="${esc(it.price)}" aria-label="Precio"/>
          <select class="bkInput" data-r="days">${DAY_OPTS.map((o) => `<option value="${o.id}" ${dayOptOf(it.days) === o.id ? "selected" : ""}>${o.label}</option>`).join("")}</select>
        </div>`).join("")}
      <div class="bkActions"><button class="bkBtn bkBtnPrimary" data-r-save>🛡️ Proteger esta rutina</button></div>
    </div>`;
}

function routinesListCard(state) {
  const list = routinesOf(state.products || []);
  const addForm = `
      <div class="bkRtAdd">
        <div class="bkGroupTitle">＋ Agregar de la biblioteca</div>
        <div class="bkFormRow">
          <input class="bkInput" data-r-add-name list="bkLibList" placeholder="Busca… (pepsi, volt)"/>
          <input class="bkInput bkNum" data-r-add-qty type="number" min="1" step="1" value="1" aria-label="Cuántas por día"/>
        </div>
        <div class="bkFormRow">
          <select class="bkInput" data-r-add-days>${DAY_OPTS.map((o) => `<option value="${o.id}">${o.label}</option>`).join("")}</select>
          <button class="bkBtn bkBtnPrimary" data-r-add>🛡️ Proteger</button>
        </div>
      </div>`;
  if (!list.length) return `<div class="bkCardMsg"><div class="bkHint">Todavía no tienes rutinas protegidas. Escríbeme algo como “Mis bebidas del trabajo: Volt 2.50 y café 3 de lunes a viernes”, o elige un producto aquí abajo.</div>${addForm}</div>`;
  return `
    <div class="bkCardMsg">
      <div class="bkGroupTitle">🛡️ Tus rutinas protegidas</div>
      ${list.map((r) => `<div class="bkItem"><div class="bkItemMain"><div class="bkItemName">${esc(r.name)}${r.qty > 1 ? ` ×${r.qty}` : ""}</div><div class="bkItemWhy">${esc(daysLabel(r.days))}${r.label ? ` · ${esc(r.label)}` : ""}</div></div><div class="bkItemPrice">${esc(soles(r.price * r.qty))}/día</div><button class="bkX" data-r-remove="${esc(r.productId)}" title="Dejar de proteger">✕</button></div>`).join("")}
      ${addForm}
    </div>`;
}

function impactHtml(rw, amount, who = "yo") {
  if (who === "fergis") return `<div class="bkHint">💜 Lo paga Fergis con su dinero: no cambia lo tuyo hasta el cobro${rw ? ` (${esc(soles(rw.free))} libres)` : ""}. Igual queda anotado para ver los patrones.</div>`;
  if (!rw) return `<div class="bkHint">Para saber si alcanza necesito tus cuentas en Finanzas.</div>`;
  if (!(Number(amount) > 0)) return `<div class="bkHint">Libre hasta ${esc(rw.payday.label)}: <b>${esc(soles(rw.free))}</b> (S/ ${rw.perDay.toFixed(2)} por día). Después de la comida de casa quedan ${esc(soles(rw.extra))}. Escribe cuánto cuesta.</div>`;
  const im = impact(rw, amount);
  const st = STATUS[im.status];
  return `
    <div class="bkVerdict ${st.cls}">${st.icon} ${st.label}</div>
    <div class="bkImpRow"><span>Libre hasta ${esc(rw.payday.label)}</span><b>${esc(soles(rw.free))} → ${esc(soles(im.freeAfter))}</b></div>
    <div class="bkImpRow"><span>Por día (${rw.payday.daysLeft} d)</span><b>S/ ${rw.perDay.toFixed(2)} → S/ ${im.perDayAfter.toFixed(2)}</b></div>
    <div class="bkImpRow"><span>Extra después de la comida de casa${rw.routine?.total ? " y tu rutina" : ""}</span><b class="${im.extraAfter < 0 ? "bkNeg" : ""}">${esc(soles(im.extraAfter))}</b></div>
    ${rw.routine?.total ? `<div class="bkRoutineLine">🛡️ Tu rutina (${esc(soles(rw.routine.total))}) ${im.extraAfter < 0 && im.freeAfter - rw.homeFoodNeed < rw.routine.total ? "se vería afectada con esta compra" : "sigue asegurada"}.</div>` : ""}
    ${im.status === "no" ? `<div class="bkHint">Si lo compran, falta${im.extraAfter < 0 ? `n ${esc(soles(-im.extraAfter))}` : ""} para la comida de casa${rw.routine?.total ? " y tu rutina" : ""} hasta el cobro.</div>` : ""}`;
}


const CHAT_KEY = "memorycarl_basket_chat_v1";
const UI_KEY = "memorycarl_basket_ui_v1";
const BUYERS = [{ id: "yo", label: "Yo" }, { id: "fergis", label: "Fergis" }];

const esc = (v) => String(v ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const soles = (n) => `S/ ${(Math.round((Number(n) || 0) * 100) / 100).toFixed(2)}`;
const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const mid = () => `bk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

function loadJson(key, fallback) {
  try { const v = JSON.parse(localStorage.getItem(key) || "null"); return v ?? fallback; } catch (_e) { return fallback; }
}
function saveJson(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch (_e) { /* sin espacio */ }
}
const loadChat = () => { const c = loadJson(CHAT_KEY, []); return Array.isArray(c) ? c : []; };
const saveChat = (c) => saveJson(CHAT_KEY, c.slice(-60));

function learn(state) {
  const history = Array.isArray(state.shoppingHistory) ? state.shoppingHistory : [];
  const products = Array.isArray(state.products) ? state.products : [];
  // El ritmo también aprende de lo anotado en el Chat de compras de Finanzas (el gasto por semana no)
  const purchases = allPurchases({ history, movements: state.financeLedger || [], products });
  const { rhythm: all, home } = rhythmAtHome(purchases, { log: loadEaten(), products });
  const rhythm = forgetDeleted(all, loadDeleted(), products);
  return { history, purchases, products, rhythm, home, minimum: weeklyMinimum(rhythm) };
}

// ---------- Gráficos (SVG simple, una sola serie, con detalle al tocar) ----------

function weeksChart(weeks, minimum) {
  if (!weeks.some((w) => w.total > 0)) return `<div class="bkEmpty">Cuando guarden compras, aquí verás cuánto gastan cada semana comparado con el mínimo.</div>`;
  const W = 320; const H = 150; const padL = 34; const padB = 22; const padT = 10;
  const max = Math.max(minimum || 0, ...weeks.map((w) => w.total), 1) * 1.15;
  const bw = (W - padL - 8) / weeks.length;
  const y = (v) => padT + (H - padT - padB) * (1 - v / max);
  const ticks = [0, max / 2, max].map((v) => Math.round(v));
  const bars = weeks.map((w, i) => {
    const x = padL + i * bw + bw * 0.18;
    const h = Math.max(0, H - padB - y(w.total));
    const d = new Date(`${w.start}T12:00:00`);
    const label = `${d.getDate()}/${d.getMonth() + 1}`;
    const isLast = i === weeks.length - 1;
    return `
      <g class="bkBar" data-tip="Semana del ${esc(label)}: ${esc(soles(w.total))}${Object.keys(w.byBuyer).length ? ` · ${Object.entries(w.byBuyer).map(([k, v]) => `${k === "fergis" ? "Fergis" : k === "yo" ? "Tú" : "?"} ${soles(v)}`).join(" · ")}` : ""}">
        <rect x="${x - bw * 0.18}" y="${padT}" width="${bw}" height="${H - padT - padB}" fill="transparent"/>
        <rect x="${x}" y="${y(w.total)}" width="${bw * 0.64}" height="${h}" rx="4" class="${isLast ? "bkBarNow" : "bkBarFill"}"/>
        <text x="${x + bw * 0.32}" y="${H - 6}" class="bkAxis" text-anchor="middle">${esc(label)}</text>
      </g>`;
  }).join("");
  const minLine = minimum ? `
    <line x1="${padL}" x2="${W - 4}" y1="${y(minimum)}" y2="${y(minimum)}" class="bkMinLine"/>
    <text x="${W - 6}" y="${y(minimum) - 4}" class="bkMinText" text-anchor="end">mínimo ${esc(soles(minimum))}</text>` : "";
  return `
    <svg viewBox="0 0 ${W} ${H}" class="bkSvg" role="img" aria-label="Gasto en compras por semana">
      ${ticks.map((t) => `<line x1="${padL}" x2="${W - 4}" y1="${y(t)}" y2="${y(t)}" class="bkGrid"/><text x="${padL - 4}" y="${y(t) + 3}" class="bkAxis" text-anchor="end">${t}</text>`).join("")}
      ${bars}
      ${minLine}
    </svg>`;
}

// Grupo de una cosa comprada: el de su producto en la biblioteca, el que traía, o por su nombre.
// Nunca "Sin categoría": si no se sabe, devuelve "" y queda para clasificar (IA o a mano).
function groupOfItem(it, products = []) {
  const prod = it?.productId ? products.find((p) => p && p.id === it.productId) : null;
  if (prod && isGroup(prod.category)) return prod.category;
  if (isGroup(it?.category)) return it.category;
  return classifyProductName(prod?.name || it?.name) || (prod?.category || it?.category || "").trim();
}
const pendingKey = (x) => (x.productId ? `p:${x.productId}` : `n:${String(x.name || "").toLowerCase().trim()}`);

function pendingGroupsCard(pending = [], busy = false) {
  if (!pending.length) return "";
  const total = pending.reduce((s, x) => s + x.total, 0);
  return `
    <div class="bkPendGroups">
      <div class="bkGroupTitle">❓ Elige el grupo <span class="bkCount">${pending.length}</span> <span class="bkItemWhy">${esc(soles(total))}</span></div>
      <div class="bkHint">${busy ? "🧠 La IA los está ordenando…" : "No supe dónde va esto. Elígelo una vez y lo corrijo en todas tus compras y en la biblioteca."}</div>
      ${pending.slice(0, 12).map((x) => `
        <div class="bkSplitRow">
          <span class="bkSplitName">${esc(x.name)} <span class="bkQty">${esc(soles(x.total))}</span></span>
          <select class="bkInput" data-bk-group-for="${esc(pendingKey(x))}" data-name="${esc(x.name)}" data-pid="${esc(x.productId || "")}">
            <option value="">Elegir grupo…</option>
            ${GROUP_IDS.map((g) => `<option value="${esc(g)}">${groupEmoji(g)} ${esc(g)}</option>`).join("")}
          </select>
        </div>`).join("")}
    </div>`;
}

function categoryChart(cats) {
  if (!cats.length && !(cats.pending || []).length) return `<div class="bkEmpty">Todavía no hay compras en los últimos 30 días.</div>`;
  if (!cats.length) return pendingGroupsCard(cats.pending, AI_GROUPING.busy);
  const top = cats.slice(0, 6);
  const max = Math.max(...top.map((c) => c.total), 1);
  return top.map((c) => `
    <div class="bkHRow" data-tip="${esc(c.category)}: ${esc(soles(c.total))}">
      <div class="bkHLabel">${esc(c.category)}</div>
      <div class="bkHTrack"><div class="bkHFill" style="width:${Math.max(3, (c.total / max) * 100)}%"></div></div>
      <div class="bkHVal">${esc(soles(c.total))}</div>
    </div>`).join("") + pendingGroupsCard(cats.pending, AI_GROUPING.busy);
}
// La IA ordena sola lo que no tiene grupo (una vez por cosa en cada sesión)
const AI_GROUPING = { busy: false, tried: new Set() };

/** Lo que dijeron que ya tienen: cuándo vuelve a avisar, y cómo adelantarlo. */
function haveList({ home, products }) {
  const rows = [...home].map(([id, h]) => ({ p: products.find((x) => x.id === id), h })).filter((x) => x.p).sort((a, b) => a.h.days - b.h.days);
  if (!rows.length) return "";
  return `<details class="bkHaveList" ${HAVE_OPEN ? "open" : ""}><summary>🏠 Ya tienes ${rows.length}</summary>${rows.map(({ p, h }) => `<div class="bkMissRow bkHaveRow"><span>${esc(p.name)} <span class="bkItemWhy">te aviso en ${h.days} día${h.days === 1 ? "" : "s"}</span></span><button class="bkMiniBtn" data-bk-unhave="${esc(p.id)}">Avísame ya</button></div>`).join("")}</details>`;
}
let HAVE_OPEN = false;

function dueList(rhythm) {
  const rows = [...rhythm.values()]
    .filter((s) => s.intervalDays && s.confidence !== "baja" && !s.home && s.dueInDays <= 5)
    .sort((a, b) => a.dueInDays - b.dueInDays)
    .slice(0, 8);
  if (!rows.length) {
    const learning = [...rhythm.values()].filter((s) => s.purchases >= 1).length;
    return `<div class="bkEmpty">${learning ? `Estoy aprendiendo el ritmo de ${learning} producto${learning === 1 ? "" : "s"}. Con 2 o 3 compras de cada uno ya sé cuándo toca.` : "Guarda tus compras y aprendo cada cuánto compran cada cosa."}</div>`;
  }
  return rows.map((s) => {
    const pct = Math.min(100, Math.round((s.daysSince / s.intervalDays) * 100));
    const label = s.dueInDays < 0 ? `⚠️ tocaba hace ${-s.dueInDays} d` : s.dueInDays === 0 ? "🛒 toca hoy" : `⏳ en ${s.dueInDays} d`;
    return `
      <div class="bkDue" data-tip="${esc(s.name)}: cada ~${s.intervalDays} días · última compra hace ${s.daysSince} días · ${esc(soles(s.lastPrice))}">
        <div class="bkDueTop"><span class="bkDueName">${esc(s.name)}</span><span class="bkDueWhen">${label}</span></div>
        <div class="bkDueTrack"><div class="bkDueFill ${s.dueInDays <= 0 ? "bkDueFillNow" : ""}" style="width:${pct}%"></div></div>
        <div class="bkDueMeta"><span>cada ~${s.intervalDays} días · ${esc(soles(s.lastPrice))}${s.confidence === "alta" ? "" : " · aprendiendo"}</span>${s.productId ? `<button class="bkHave" data-bk-have="${esc(s.productId)}">✓ Ya tengo</button>` : ""}</div>
      </div>`;
  }).join("");
}

function renderDashboard(state, L, hasChat = false) {
  const ui = loadJson(UI_KEY, {});
  const weeks = weeksChart(weeklySpend(L.history, { weeks: 8 }), L.minimum.total);
  const thisWeek = weeklySpend(L.history, { weeks: 1 })[0];
  const now = new Date();
  const monthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const month = { yo: 0, fergis: 0, otro: 0 };
  for (const e of L.history) {
    if (!String(e?.date || "").startsWith(monthKey)) continue;
    const t = Number(e.totals?.total) || 0;
    if (e.buyer === "yo") month.yo += t; else if (e.buyer === "fergis") month.fergis += t; else month.otro += t;
  }
  const minConf = { ninguna: "sin datos aún", baja: "estimación inicial", media: "confiable" }[L.minimum.confidence] || "";
  return `
    <details class="bkDash" ${(ui.dashClosed ?? hasChat) ? "" : "open"} id="bkDash">
      <summary>📊 Cómo compramos</summary>
      <div class="bkTiles">
        <div class="bkTile"><div class="bkTileVal">${L.minimum.total ? esc(soles(L.minimum.total)) : "—"}</div><div class="bkTileLbl">Mínimo para pasar la semana</div><div class="bkTileSub">${esc(minConf)}</div></div>
        <div class="bkTile"><div class="bkTileVal">${esc(soles(thisWeek?.total || 0))}</div><div class="bkTileLbl">Llevan esta semana</div><div class="bkTileSub">${L.minimum.total ? (thisWeek.total > L.minimum.total ? `+${soles(thisWeek.total - L.minimum.total)} sobre el mínimo` : `${soles(L.minimum.total - thisWeek.total)} bajo el mínimo`) : ""}</div></div>
        <div class="bkTile"><div class="bkTileVal">${esc(soles(month.yo + month.fergis + month.otro))}</div><div class="bkTileLbl">Este mes</div><div class="bkTileSub">Tú ${esc(soles(month.yo))} · Fergis ${esc(soles(month.fergis))}</div></div>
      </div>
      ${streetCard(state)}
      <div class="bkCard">
        <div class="bkCardTitle">Gasto por semana</div>
        ${weeks}
        <div class="bkTip" data-tip-out>Toca una barra para ver el detalle. La barra con borde es esta semana.</div>
      </div>
      <div class="bkCard">
        <div class="bkCardTitle">Lo que toca pronto</div>
        ${dueList(L.rhythm)}
        ${haveList(L)}
      </div>
      <div class="bkCard">
        <div class="bkCardTitle">En qué se va (últimos 30 días)</div>
        ${categoryChart(categorySpend(L.history, { days: 30, resolve: (it) => groupOfItem(it, L.products) }))}
      </div>
    </details>`;
}

// ---------- 📝 Lo que falta (se anota en casa, se muestra al ir a comprar) ----------

let MF_KEEP_SCROLL = false; // tocar la lista no debe saltar al final del chat
const loadMissing = () => normalizeMissing(loadJson(MISSING_KEY, []));
const saveMissing = (list) => saveJson(MISSING_KEY, normalizeMissing(list));

// ---------- 📆 La compra de la semana ----------

/**
 * Arma la compra de los próximos 7 días (semana estándar + lo planeado con el Chef + lo que ya toca
 * + "Lo que falta") y la deja en el chat para corregirla. También la llama el Chef.
 * @returns {boolean} false si todavía no hay nada que poner
 */
export function pushWeeklyList(state) {
  const L = learn(state);
  const { items: rows, sources } = buildWeeklyList({
    log: loadEaten(), recipes: loadRecipes(), schedule: loadMealSchedule(), purchases: L.purchases,
    rhythm: L.rhythm, missing: pendingMissing(loadMissing()), products: L.products, today: todayISO(), home: L.home,
  });
  const say = (m) => { const c = loadChat(); c.push({ id: mid(), ts: Date.now(), ...m }); saveChat(c); };
  if (!rows.length) {
    say({ role: "carl", type: "text", text: "Todavía no tengo con qué armar la semana. Cuéntale al Chef lo que van comiendo y guarda tus compras aquí." });
    return false;
  }
  // Lo que se cuenta por piezas: saber cuántas quedan ayuda a decidir si hace falta
  const book = stockBook({ log: loadEaten(), products: L.products, purchases: L.purchases, today: todayISO() });
  for (const r of rows) {
    const s = book.of(L.products.find((p) => p.id === r.productId));
    if (s?.sure && (s.byHand || s.left < s.from)) r.why += ` · ${leftText(s)}`;
  }
  const a = analyzeList(rows.map((r) => ({ raw: r.name, name: r.name, qty: r.qty, unit: r.unit })), { products: L.products, rhythm: L.rhythm });
  const weekly = {};
  const off = [];
  a.items.forEach((it, i) => {
    const r = rows[i];
    weekly[it.id] = { key: r.key, qty: r.qty };
    it.reason = it.group === "espera" ? `${r.why} · ${it.reason}` : r.why;
    if (r.missing && it.group !== "sinprecio") it.group = "falta";
    if (r.off) off.push(it.id);
  });
  const from = [
    sources.standard ? `${sources.standard} platos de su semana estándar` : "",
    sources.planned ? `${sources.planned} plato${sources.planned === 1 ? "" : "s"} que planearon` : "",
    "lo que ya les toca",
  ].filter(Boolean).join(", ");
  const learning = sources.missingDays ? ` Aún no uso lo que comen: me falta${sources.missingDays === 1 ? "" : "n"} ${sources.missingDays} día${sources.missingDays === 1 ? "" : "s"} anotado${sources.missingDays === 1 ? "" : "s"} con el Chef.` : "";
  say({ role: "carl", type: "analysis", text: `Compra para 7 días, con ${from}.${learning} Quita, agrega o cambia cantidades: cuando guardes la compra aprendo de lo que corregiste.`, data: { ...a, missing: [], off, weekly } });
  const ui = loadJson(UI_KEY, {}); ui.dashClosed = true; delete ui.view; saveJson(UI_KEY, ui);
  return true;
}

/** Una compra que se olvidó anotar: deja el producto en el chat con "Ya lo compré" abierto y la fecha de esa comida. */
export function pushForgottenPurchase(state, name, date) {
  const L = learn(state);
  const product = productOf(name, L.products);
  const label = product?.name || name;
  const a = analyzeList([{ raw: label, name: label }], { products: L.products, rhythm: L.rhythm });
  a.items.forEach((it) => { it.group = it.group === "sinprecio" ? "sinprecio" : "falta"; it.reason = "La usaron y no estaba anotada"; });
  const c = loadChat();
  c.push({ id: mid(), ts: Date.now(), role: "carl", type: "analysis", text: `Anotemos la compra de ${label}. Corrige el precio y el día si no fue el mismo de la comida.`, data: { ...a, missing: [], off: [], prefill: { date }, autoBuy: true } });
  saveChat(c);
  const ui = loadJson(UI_KEY, {}); ui.dashClosed = true; delete ui.view; saveJson(UI_KEY, ui);
}

// ---------- 📍 Estuviste en una tienda (de la ubicación de la app de widgets) ----------

function pendingVisits(now = Date.now()) {
  try { return pendingPurchases(loadAgenda(), { now }); } catch (_e) { return []; }
}

/**
 * La visita que se vincula a la compra que estás anotando: la que elegiste en la tarjeta,
 * o si no, la más reciente de las últimas 12 horas.
 */
export function visitForPurchase(pend = pendingVisits(), pickedId = "", now = Date.now()) {
  if (pickedId) { const v = pend.find((x) => x.id === pickedId); if (v) return v; }
  return pend.find((v) => now - (v.to ?? now) <= 12 * 3600000) || null;
}

/** Los gastos de Finanzas de ese día que pueden ser esta compra (para "🔗 Ya la anoté"). */
function visitMovements(v, now = Date.now()) {
  try {
    return movementsForVisit(v, ENV.state?.financeLedger || [], { linked: linkedMovementIds(loadAgenda()), now });
  } catch (_e) { return []; }
}

function movementRow(vid, g, primary = false) {
  return `
          <div class="bkVisitMov">
            <span class="bkVisitMovTxt">${esc(g.label)}${g.count > 1 ? ` <span class="bkItemWhy">(${g.count} productos)</span>` : ""} · <b>${esc(soles(g.amount))}</b> <span class="bkItemWhy">${esc(hmOf(g.ts))}</span></span>
            <button class="bkMiniBtn ${primary ? "bkMiniBtnOn" : ""}" data-bk-visit-link="${esc(vid)}" data-ids="${esc(g.ids.join(","))}">🔗 ${primary ? "Es esta" : "Vincular"}</button>
          </div>`;
}

function visitsCard() {
  const pend = pendingVisits();
  if (!pend.length) return "";
  const now = Date.now();
  return `
    <div class="bkCard bkVisits">
      <div class="bkCardTitle">🛒 Compras por anotar · ${pend.length}</div>
      ${pend.slice(0, 4).map((v) => {
        const pre = visitPrefill(v, now);
        const day = pre.date === todayISO() ? "hoy" : new Date(v.from).toLocaleDateString("es-PE", { weekday: "short", day: "numeric" });
        return `
        <div class="bkVisit">
          <div class="bkVisitMain"><b>${esc(pre.label)}</b><span class="bkItemWhy">${esc(day)}${v.open ? " · todavía estás ahí" : ""}</span></div>
          <button class="bkMiniBtn" data-bk-visit-buy="${esc(v.id)}">🧾 Anotar</button>
          <button class="bkMiniBtn" data-bk-visit-no="${esc(v.id)}" title="No compré nada">No compré</button>
        </div>${(() => {
          const movs = visitMovements(v, now);
          if (!movs.length) return "";
          const best = movs[0].storeMatch ? movs[0] : null;
          const rest = best ? movs.slice(1) : movs;
          return `
        <div class="bkVisitLinks">
          ${best ? `<div class="bkItemWhy">¿Ya la anotaste? En Finanzas está:</div>${movementRow(v.id, best, true)}` : ""}
          ${rest.length ? `<details class="bkVisitMore"${best ? "" : " open"}><summary class="bkItemWhy">${best ? "¿Era otro gasto?" : "¿Ya la anotaste en Finanzas? Gastos de ese día"} (${rest.length})</summary>${rest.slice(0, 8).map((g) => movementRow(v.id, g)).join("")}</details>` : ""}
        </div>`;
        })()}`;
      }).join("")}
      <div class="bkDueMeta">Lo sé por tu ubicación. Al guardar la compra queda vinculada a la visita: tienda, día y hora salen de ahí aunque la anotes tarde. Si ya la anotaste en Finanzas, toca 🔗 en el gasto que es.</div>
    </div>`;
}

function missingCard() {
  const list = loadMissing();
  const pending = list.filter((x) => !x.got);
  const got = list.length - pending.length;
  const rows = list.map((x) => `
    <div class="bkMf ${x.got ? "bkMfGot" : ""}">
      <button class="bkMfName" data-mf-toggle="${esc(x.id)}" title="${x.got ? "Volver a poner" : "Tachar (ya lo tengo en el carrito)"}">${x.got ? "☑" : "☐"} ${esc(x.text || x.name)}</button>
      <button class="bkX" data-mf-remove="${esc(x.id)}" title="Quitar de la lista">✕</button>
    </div>`).join("");
  return `
    <div class="bkCard bkMissing" id="bkMissing">
      <div class="bkCardTitle">📝 Lo que falta${pending.length ? ` · ${pending.length}` : ""}</div>
      <div class="bkFormRow">
        <input class="bkInput" id="bkMfInput" list="bkLibList" placeholder="Se acabó algo… (leche, arroz, sapolio)" autocomplete="off"/>
        <button class="bkBtn bkBtnPrimary" data-mf-add aria-label="Anotar">＋</button>
      </div>
      ${list.length ? `<div class="bkMfList">${rows}</div>` : `<div class="bkHint">Cuando algo se acabe en casa, anótalo aquí. Queda guardado y te lo muestro cuando vayas a comprar.</div>`}
      ${list.length ? `<div class="bkActions">
        ${pending.length ? `<button class="bkBtn bkBtnPrimary" data-mf-shop>🛒 Voy a comprar</button>` : ""}
        ${got ? `<button class="bkBtn" data-mf-clear>🧹 Quitar tachados (${got})</button>` : ""}
      </div>
      <div class="bkDueMeta">En la tienda toca cada cosa para tacharla. Al guardar la compra con “🧾 Ya lo compré”, lo comprado sale solo de la lista.</div>` : ""}
    </div>`;
}

// ---------- Mensajes ----------

const GROUPS = [
  { id: "falta", title: "✅ Hace falta", hint: "" },
  { id: "sinprecio", title: "❓ Sin precio todavía", hint: "Pon el precio cuando compres y lo aprendo." },
  { id: "espera", title: "⏳ Puede esperar", hint: "Según cada cuánto lo compran, todavía no toca." },
  { id: "gusto", title: "🎁 Gustos", hint: "No está mal: solo para que se vea aparte." },
];

function analysisCard(msg) {
  const d = msg.data;
  const off = new Set(d.off || []);
  const picked = d.items.filter((it) => !off.has(it.id));
  const total = picked.reduce((s, it) => s + (Number(it.price) || 0) * (Number(it.qty) || 1), 0);
  const groups = GROUPS.map((g) => {
    const items = d.items.filter((it) => it.group === g.id);
    if (!items.length) return "";
    return `
      <div class="bkGroup">
        <div class="bkGroupTitle">${g.title} <span class="bkCount">${items.length}</span></div>
        ${g.hint ? `<div class="bkGroupHint">${g.hint}</div>` : ""}
        ${items.map((it) => d.editing === it.id && !d.saved ? `
          <div class="bkItem bkItemEdit" data-edit-row="${esc(msg.id)}" data-item="${esc(it.id)}">
            <input class="bkInput" data-e="name" value="${esc(it.name)}" aria-label="Producto"/>
            <input class="bkInput bkNum" type="number" step="0.01" min="0" data-e="qty" value="${esc(it.loose ? (it.pieces && !it.piecesEstimated ? it.pieces : "") : (it.qty || 1))}" placeholder="${it.loose ? "¿cuántos?" : ""}" aria-label="Cantidad"/>
            <input class="bkInput bkNum" type="number" step="0.01" min="0" data-e="price" value="${esc((it.weighed || it.loose) && it.paid ? it.paid : (it.price || ""))}" placeholder="${it.weighed || it.loose ? "Pagué S/" : "S/ c/u"}" aria-label="Precio"/>
            <button class="bkMiniBtn" data-e-save>✓</button><button class="bkMiniBtn" data-e-cancel>✕</button>
            <div class="bkLibPick">
              <span>📦 Es de la biblioteca:</span>
              <input class="bkInput" data-e="lib" list="bkLibList" placeholder="Busca… (pepsi, leche)" value="${esc(it.productId ? it.name : "")}" aria-label="Producto de la biblioteca"/>
              <label class="bkChip"><input type="checkbox" data-e="new" ${it.forceNew ? "checked" : ""}/> Es nuevo</label>
            </div>
          </div>` : `
          <label class="bkItem ${off.has(it.id) ? "bkItemOff" : ""}">
            <input type="checkbox" data-bk-toggle="${esc(msg.id)}" data-item="${esc(it.id)}" ${off.has(it.id) ? "" : "checked"} ${d.saved ? "disabled" : ""}/>
            <div class="bkItemMain">
              <div class="bkItemName">${esc(it.name)}${it.versionLabel ? ` <span class="bkQty">${esc(it.versionLabel)}</span>` : it.askVersion ? ` <span class="bkQty">❓ ¿cuál?</span>` : ""}${it.loose && it.pieces ? ` <span class="bkQty">× ${it.piecesEstimated ? "≈" : ""}${esc(it.pieces)}</span>` : it.qty && it.qty !== 1 ? ` <span class="bkQty">× ${esc(it.qty)}${esc(it.unit ? ` ${it.unit}` : "")}</span>` : ""}</div>
              <div class="bkItemWhy">${esc(it.reason)}</div>
            </div>
            <div class="bkItemPrice">${it.price ? esc(soles(it.price * it.qty)) : "—"}</div>
            ${d.weekly && !d.saved && it.productId && !off.has(it.id) ? `<button class="bkHave" data-bk-have="${esc(it.productId)}" data-msg="${esc(msg.id)}" data-item="${esc(it.id)}">✓ Ya tengo</button>` : ""}
            ${d.saved ? "" : `<button class="bkEditBtn" data-bk-edit-item="${esc(msg.id)}" data-item="${esc(it.id)}" title="Corregir nombre, cantidad o precio">✏️</button>`}
          </label>`).join("")}
      </div>`;
  }).join("");
  const missing = !d.saved && d.missing?.length ? `
    <div class="bkMissing">
      <div class="bkGroupTitle">🔔 ¿No se olvidan de esto? Ya les toca</div>
      ${d.missing.map((m) => `<div class="bkMissRow bkHaveRow"><span>• ${esc(m.name)} <span class="bkItemWhy">(cada ~${m.intervalDays} días${m.overdue > 0 ? `, tocaba hace ${m.overdue}` : ""})</span></span>${m.productId ? `<button class="bkHave" data-bk-have="${esc(m.productId)}" data-msg="${esc(msg.id)}">✓ Ya tengo</button>` : ""}</div>`).join("")}
      <button class="bkBtn" data-bk-addmissing="${esc(msg.id)}">➕ Agregarlos</button>
    </div>` : "";
  const waitNote = d.totals.wait > 0 && !d.saved ? `<div class="bkSave">💡 Si dejas lo que puede esperar, hoy gastas ${esc(soles(d.totals.wait))} menos.</div>` : "";
  const footer = d.saved
    ? `<div class="bkSaved">✅ Compra guardada: ${esc(soles(d.savedTotal))}${d.savedBuyer ? ` · compró ${esc(d.savedBuyer === "fergis" ? "Fergis" : "Tú")}` : ""}${d.savedStore ? ` · ${esc(d.savedStore)}` : ""}</div>`
    : `<div class="bkTotalRow"><span>Lo marcado</span><b>${esc(soles(total))}</b></div>
       ${d.weekly ? `<div class="bkFormRow"><input class="bkInput" data-bk-additem-in="${esc(msg.id)}" list="bkLibList" placeholder="Agregar algo… (huevos, 2 leches)" autocomplete="off"/><button class="bkBtn" data-bk-additem="${esc(msg.id)}">＋</button></div>` : ""}
       <div class="bkActions">
         <button class="bkBtn bkBtnPrimary" data-bk-buy="${esc(msg.id)}">🧾 Ya lo compré</button>
       </div>
       <div class="bkBuyForm" id="bkBuy_${esc(msg.id)}" hidden></div>`;
  return `<div class="bkCardMsg">${groups}${missing}${waitNote}${footer}</div>`;
}

// ---- El gasto en Finanzas: se ve y se elige antes de guardar (categoría, motivo, nota, hora, cuenta) ----
const FIN_KEY = "memorycarl_basket_finance_v1";
const REASON_LABEL = { planificado: "📋 Planificado", normal: "🙂 Normal", impulso: "⚡ Impulso", emergencia: "🚨 Emergencia" };
const nowHM = () => { const d = new Date(); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
export function purchaseNote(items = [], store = "") {
  const names = items.map((it) => [it.name, it.versionLabel].filter(Boolean).join(" ").trim()).filter(Boolean);
  const list = names.slice(0, 6).join(", ") + (names.length > 6 ? ` y ${names.length - 6} más` : "");
  return `🧺 ${list || "Compra"}${store ? ` · ${store}` : ""}`;
}
function financeBlock(state, picked, store = "", time = "") {
  const saved = loadJson(FIN_KEY, {}) || {};
  const cats = (state.financeEntryCategories || []).map((c) => c && (c.name || c.id)).filter(Boolean);
  const cat = cats.includes(saved.category) ? saved.category : (cats.find((c) => /aliment|mercado|comida/i.test(c)) || cats[0] || "Alimentos");
  const reasons = (state.financeReasons || ["planificado", "normal", "impulso", "emergencia"]);
  const reason = reasons.includes(saved.reason) ? saved.reason : "planificado";
  return `
    <label class="bkFormRow"><input type="checkbox" data-f="finance" ${saved.off ? "" : "checked"}/> Registrar el gasto en Finanzas</label>
    <div class="bkFinBox" data-fin-box ${saved.off ? "hidden" : ""}>
      <div class="bkFormRow"><span>Categoría</span><select class="bkInput" data-f="category">${cats.map((c) => `<option ${c === cat ? "selected" : ""}>${esc(c)}</option>`).join("")}</select></div>
      <div class="bkFormRow"><span>Motivo</span><select class="bkInput" data-f="reason">${reasons.map((r) => `<option value="${esc(r)}" ${r === reason ? "selected" : ""}>${esc(REASON_LABEL[r] || r)}</option>`).join("")}</select></div>
      <div class="bkFormRow"><input class="bkInput" data-f="note" data-auto="1" data-base="${esc(purchaseNote(picked))}" value="${esc(purchaseNote(picked, store))}" aria-label="Nota en Finanzas"/></div>
      <div class="bkFormRow"><span>Hora</span><input class="bkInput" type="time" data-f="time" value="${time || nowHM()}"/></div>
      <div data-fin-acc>${accountSelect(state, defaultAccountId(state, "market"), 'data-f="account"')}</div>
      <div class="bkHint" data-fin-fergis hidden>Si compró Fergis, se anota como pagado por ella (no descuenta tus cuentas).</div>
      ${splitSection(state, picked, cats)}
    </div>`;
}

// ---- Finanzas por partes: cada cosa va con la compra, aparte (en su categoría) o ya está anotada ----
const SPLIT_KEY = "memorycarl_basket_split_v1";
const itemLine = (it) => Math.round(((it.weighed && it.paid) ? it.paid : (Number(it.price) || 0) * (Number(it.qty) || 1)) * 100) / 100;
function splitSection(state, picked, cats) {
  const habits = loadJson(SPLIT_KEY, {}) || {};
  const { choices, dupes } = initialChoices(picked.map((it) => ({ ...it, price: itemLine(it), qty: 1 })), { ledger: state.financeLedger || [], habits, categories: cats });
  const opt = (v, label, sel) => `<option value="${esc(v)}" ${sel ? "selected" : ""}>${esc(label)}</option>`;
  return `
    <div class="bkSplitBox">
      <div class="bkSplitTitle">📊 ¿Algo va aparte en Finanzas?</div>
      <div class="bkSplitSum" data-fin-summary></div>
      <div class="bkHint">Cambia “Con la compra” por una categoría para registrarlo como gasto aparte (lo de la misma categoría se junta). Lo recuerdo para la próxima.</div>
      ${picked.map((it) => {
        const c = choices[it.id];
        const dup = dupes[it.id];
        return `
        <div class="bkSplitRow" data-split-row="${esc(it.id)}">
          <span class="bkSplitName">${esc(it.name)} <span class="bkQty">${esc(soles(itemLine(it)))}</span></span>
          <select class="bkInput" data-split="${esc(it.id)}">
            ${opt(SPLIT_MAIN, "🧺 Con la compra", c === SPLIT_MAIN)}
            ${cats.map((k) => opt(k, `➜ Aparte: ${k}`, c === k)).join("")}
            ${opt(SPLIT_SKIP, "✅ Ya está en Finanzas", c === SPLIT_SKIP)}
          </select>
          ${dup ? `<div class="bkDupHint">⚠️ Parece que ya lo anotaste: ${esc(soles(dup.amount))} · ${esc(new Date(dup.date).toLocaleString("es-PE", { weekday: "short", hour: "2-digit", minute: "2-digit" }))}${dup.note ? ` · “${esc(String(dup.note).slice(0, 40))}”` : ""}. No lo sumo otra vez.</div>` : ""}
        </div>`;
      }).join("")}
    </div>`;
}

// 🛡️ Marcar a mano qué de esta compra es rutina (lo que ya es rutina viene marcado)
function routineSection(state, picked) {
  const prodOf = (it) => (it.productId ? (state.products || []).find((p) => p.id === it.productId) : null);
  return `
    <details class="bkRtBox" ${picked.some((it) => prodOf(it)?.routine) ? "open" : ""}>
      <summary>🛡️ ¿Algo de esto es tu rutina?</summary>
      <div class="bkHint">Márcalo y lo aparto hasta cada cobro, como tus bebidas del trabajo.</div>
      ${picked.map((it) => {
        const r = prodOf(it)?.routine;
        return `
        <div class="bkSplitRow">
          <label class="bkChip"><input type="checkbox" data-rt-item="${esc(it.id)}" ${r ? "checked" : ""}/> ${esc(it.name)}</label>
          <select class="bkInput" data-rt-days="${esc(it.id)}">${DAY_OPTS.map((o) => `<option value="${o.id}" ${r && dayOptOf(r.days) === o.id ? "selected" : ""}>${o.label}</option>`).join("")}</select>
        </div>`;
      }).join("")}
    </details>`;
}

function buyForm(msg, ctx) {
  const d = msg.data;
  const off = new Set(d.off || []);
  const picked = d.items.filter((it) => !off.has(it.id));
  const hasFinance = (ctx.state.financeAccounts || []).length > 0;
  // 📍 La visita a la tienda (si la hay): pone tienda, día y hora de salida
  // Una compra olvidada trae su propia fecha: no es la visita de hoy
  const visit = d.prefill?.date ? null : visitPrefill(visitForPurchase(pendingVisits(), loadJson(UI_KEY, {})?.visitPick || ""));
  const store = d.prefill?.store || visit?.store || "";
  const picker = (it) => versionPickerHtml(it, { products: ctx.state.products || [], store });
  return `
    ${visit ? `<div class="bkFormRow bkVisitChip" data-visit-chip><input type="hidden" data-f="visit" value="${esc(visit.visitId)}"/><span>📍 Vinculada a tu visita: <b>${esc(visit.label)}</b></span><button class="bkMiniBtn" data-visit-off title="No es esta visita">✕</button></div>` : ""}
    <div class="bkFormRow">
      <span>¿Quién compró?</span>
      ${BUYERS.map((b, i) => `<label class="bkChip"><input type="radio" name="bkBuyer_${esc(msg.id)}" value="${b.id}" ${(d.prefill?.buyer ? d.prefill.buyer === b.id : i === 0) ? "checked" : ""}/> ${b.label}</label>`).join("")}
    </div>
    <div class="bkFormRow"><input class="bkInput" data-f="store" placeholder="Tienda (opcional)" value="${esc(store)}"/><input class="bkInput" type="date" data-f="date" value="${esc(d.prefill?.date || visit?.date || todayISO())}"/></div>
    <div class="bkFormHint">Corrige precio y cantidad si cambiaron: así aprendo el precio real.</div>
    ${picked.map((it) => it.weighed ? `
      <div class="bkFormItem bkWeighed" data-item="${esc(it.id)}" data-ppk="${esc(it.ppk ?? it.price ?? 0)}">
        <span class="bkFormName">${esc(it.name)} <span class="bkQty">por kg</span></span>
        <input class="bkInput bkNum" type="number" step="0.001" min="0" data-f="kg" placeholder="¿kg?" value="${it.kgWritten ? esc(it.qty) : ""}" aria-label="Kilos (si lo sabes)"/>
        <input class="bkInput bkNum" type="number" step="0.01" min="0" data-f="paid" placeholder="Pagué S/" value="${esc(it.paid || "")}" aria-label="Lo que pagaste"/>
        <span class="bkWeighHint" data-weigh-hint>${(it.ppk ?? it.price) ? `Pon lo que pagaste; los kg son opcionales (S/ ${esc(it.ppk ?? it.price)}/kg)` : "Pon lo que pagaste y los kg para aprender el precio por kg"}</span>
        ${picker(it)}
      </div>` : it.loose ? `
      <div class="bkFormItem bkWeighed bkLoose" data-item="${esc(it.id)}" data-upp="${esc(it.upp || 0)}">
        <span class="bkFormName">${esc(it.name)} <span class="bkQty">suelto</span></span>
        <input class="bkInput bkNum" type="number" step="1" min="0" data-f="count" placeholder="¿cuántos?" value="${it.pieces && !it.piecesEstimated ? esc(it.pieces) : ""}" aria-label="Cuántos (si lo sabes)"/>
        <input class="bkInput bkNum" type="number" step="0.01" min="0" data-f="paid" placeholder="Pagué S/" value="${esc(it.paid || "")}" aria-label="Lo que pagaste en total"/>
        <span class="bkWeighHint" data-loose-hint>${it.upp ? `Pon lo que pagaste en total; cuántos es opcional (S/ ${esc(Number(it.upp).toFixed(2))} c/u)` : "Pon lo que pagaste y cuántos, para aprender el precio de uno"}</span>
        ${picker(it)}
      </div>` : `
      <div class="bkFormItem" data-item="${esc(it.id)}">
        <input class="bkInput bkFormName" data-f="name" value="${esc(it.name)}" aria-label="Producto"/>
        <input class="bkInput bkNum" type="number" step="0.01" min="0" data-f="qty" value="${esc(it.qty || 1)}" aria-label="Cantidad"/>
        <input class="bkInput bkNum" type="number" step="0.01" min="0" data-f="price" value="${esc(it.price || "")}" placeholder="S/" aria-label="Precio por unidad"/>
        ${picker(it)}
      </div>`).join("")}
    ${routineSection(ctx.state, picked)}
    ${hasFinance ? financeBlock(ctx.state, picked, store, visit?.time) : ""}
    <button class="bkBtn bkBtnPrimary" data-bk-save="${esc(msg.id)}">Guardar compra</button>`;
}

function messageHtml(msg) {
  if (msg.role === "user") return `<div class="bkMsg bkMsgUser"><div class="bkBubble">${esc(msg.text).replace(/\n/g, "<br>")}</div></div>`;
  if (msg.type === "routine") return `<div class="bkMsg bkMsgCarl">${routineCard(msg)}</div>`;
  if (msg.type === "routines") return `<div class="bkMsg bkMsgCarl">${routinesListCard(ENV.state || {})}</div>`;
  if (msg.type === "check") return `<div class="bkMsg bkMsgCarl">${checkCard(msg, learn(ENV.state || {}))}</div>`;
  const body = msg.type === "analysis" ? analysisCard(msg) : `<div class="bkBubble">${esc(msg.text).replace(/\n/g, "<br>")}${(msg.due || []).map((d) => `<div class="bkHaveRow"><span><b>${esc(d.name)}</b> <span class="bkItemWhy">${esc(d.why)}</span></span>${d.have ? `<span class="bkItemWhy">✓ Ya tienes</span>` : d.id ? `<button class="bkHave" data-bk-have="${esc(d.id)}" data-msg="${esc(msg.id)}">✓ Ya tengo</button>` : ""}</div>`).join("")}</div>`;
  return `<div class="bkMsg bkMsgCarl">${msg.type === "analysis" && msg.text ? `<div class="bkBubble">${esc(msg.text)}</div>` : ""}${body}</div>`;
}

const DOW = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
const buyerLabel = (b) => (b === "fergis" ? "Fergis" : b === "yo" ? "Tú" : "¿Quién?");
const entryTotal = (e) => Number(e?.totals?.total) || (e?.items || []).reduce((s, it) => s + (Number(it.price) || 0) * (Number(it.qty) || 1), 0);

// Anotada solo con el total cuando todavía no iba por kilo: aquí se le puede poner el peso
const missingKg = (it) => !(Number(it.weight_g) > 0) && it.productId && isWeighed((ENV.state?.products || []).find((p) => p.id === it.productId));
const linePaid = (it) => Math.round((Number(it.price) || 0) * (Number(it.qty) || 1) * 100) / 100;

function purchaseEditor(e) {
  return `
    <div class="bkFormRow"><span>¿Quién compró?</span>
      ${BUYERS.map((b) => `<label class="bkChip"><input type="radio" name="bkEdBuyer_${esc(e.id)}" value="${b.id}" ${e.buyer === b.id ? "checked" : ""}/> ${b.label}</label>`).join("")}
    </div>
    <div class="bkFormRow"><input class="bkInput" data-f="store" placeholder="Tienda" value="${esc(e.store || "")}"/><input class="bkInput" type="date" data-f="date" value="${esc(e.date || todayISO())}"/></div>
    ${(e.items || []).map((it, i) => missingKg(it) ? `
      <div class="bkFormItem bkEdItem" data-idx="${i}" data-weighed="1">
        <span class="bkFormName">${esc(it.name)} ${esc(it.versionLabel || "")} <span class="bkQty">kg · pagado</span></span>
        <input class="bkInput bkNum" type="number" step="0.001" min="0" data-f="kg" placeholder="kg" aria-label="Kilos"/>
        <span class="bkPriceCell"><input class="bkInput bkNum" type="number" step="0.01" min="0" data-f="price" value="${esc(linePaid(it))}" aria-label="Pagado"/><button class="bkX" data-bk-rmitem="${i}" title="Quitar">✕</button></span>
      </div>` : Number(it.weight_g) > 0 ? `
      <div class="bkFormItem bkEdItem" data-idx="${i}" data-weighed="1">
        <span class="bkFormName">${esc(it.name)} ${esc(it.versionLabel || "")} <span class="bkQty">${it.weightEstimated ? "≈" : ""}kg · pagado</span></span>
        <input class="bkInput bkNum" type="number" step="0.001" min="0" data-f="kg" value="${it.weightEstimated ? "" : esc(Number(it.weight_g) / 1000)}" placeholder="${esc(Math.round(Number(it.weight_g)) / 1000)}" aria-label="Kilos"/>
        <span class="bkPriceCell"><input class="bkInput bkNum" type="number" step="0.01" min="0" data-f="price" value="${esc(it.price ?? 0)}" aria-label="Pagado"/><button class="bkX" data-bk-rmitem="${i}" title="Quitar">✕</button></span>
      </div>` : Number(it.pieces) > 0 ? `
      <div class="bkFormItem bkEdItem" data-idx="${i}" data-loose="1">
        <span class="bkFormName">${esc(it.name)} ${esc(it.versionLabel || "")} <span class="bkQty">${it.piecesEstimated ? "≈" : ""}${esc(it.pieces)} u · pagado</span></span>
        <input class="bkInput bkNum" type="number" step="1" min="0" data-f="count" value="${it.piecesEstimated ? "" : esc(it.pieces)}" placeholder="${esc(it.pieces)}" aria-label="Cuántos"/>
        <span class="bkPriceCell"><input class="bkInput bkNum" type="number" step="0.01" min="0" data-f="price" value="${esc(it.price ?? 0)}" aria-label="Pagado"/><button class="bkX" data-bk-rmitem="${i}" title="Quitar">✕</button></span>
      </div>` : `
      <div class="bkFormItem bkEdItem" data-idx="${i}">
        <span class="bkFormName">${esc(it.name)} ${esc(it.versionLabel || "")}</span>
        <input class="bkInput bkNum" type="number" step="0.01" min="0" data-f="qty" value="${esc(it.qty ?? 1)}" aria-label="Cantidad"/>
        <span class="bkPriceCell"><input class="bkInput bkNum" type="number" step="0.01" min="0" data-f="price" value="${esc(it.price ?? 0)}" aria-label="Precio"/><button class="bkX" data-bk-rmitem="${i}" title="Quitar">✕</button></span>
      </div>`).join("")}
    <div class="bkActions">
      <button class="bkBtn" data-bk-edcancel>Cancelar</button>
      <button class="bkBtn bkBtnPrimary" data-bk-edsave="${esc(e.id)}">Guardar cambios</button>
    </div>`;
}

function renderPurchases(state, ui) {
  const hist = [...(Array.isArray(state.shoppingHistory) ? state.shoppingHistory : [])]
    .sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));
  const shown = hist.slice(0, ui.purchasesAll ? hist.length : 40);
  if (!hist.length) return `<div class="bkEmpty">Todavía no hay compras guardadas. Cuando toques “Ya lo compré”, aparecen aquí.</div>`;
  const noBuyer = hist.filter((e) => !e.buyer).length;
  return `
    <div class="bkHint">Estas son las compras de las que aprendo. Si alguna tiene un precio mal, está repetida o falta quién compró, corrígela aquí.</div>
    ${noBuyer ? `<div class="bkHint">👤 ${noBuyer} compra${noBuyer === 1 ? "" : "s"} sin “quién compró”: puedes asignarlo editándolas.</div>` : ""}
    ${shown.map((e) => {
      const d = new Date(`${e.date}T12:00:00`);
      const label = Number.isNaN(d.getTime()) ? esc(e.date || "sin fecha") : `${DOW[d.getDay()]} ${d.getDate()}/${d.getMonth() + 1}/${String(d.getFullYear()).slice(2)}`;
      const items = e.items || [];
      return `
        <div class="bkPurchase" data-pid="${esc(e.id)}">
          <div class="bkPTop">
            <div><b>${label}</b> · <span class="bkBuyerChip ${e.buyer ? "" : "bkBuyerNone"}">${buyerLabel(e.buyer)}</span>${e.store ? ` · ${esc(e.store)}` : ""}</div>
            <b>${esc(soles(entryTotal(e)))}</b>
          </div>
          <div class="bkPItems">${items.slice(0, 6).map((it) => `${esc(it.name)}${it.versionLabel ? ` ${esc(it.versionLabel)}` : ""}${Number(it.qty) && Number(it.qty) !== 1 ? ` ×${esc(it.qty)}` : ""}`).join(" · ")}${items.length > 6 ? ` · +${items.length - 6} más` : ""}</div>
          <div class="bkActions">
            <button class="bkBtn" data-bk-edit="${esc(e.id)}">✏️ Editar</button>
            <button class="bkBtn" data-bk-del="${esc(e.id)}">🗑️ Borrar</button>
          </div>
          <div class="bkBuyForm" id="bkEd_${esc(e.id)}" hidden></div>
        </div>`;
    }).join("")}
    ${hist.length > shown.length ? `<button class="bkBtn" data-bk-allpurch>Ver las ${hist.length}</button>` : ""}`;
}

export function renderBasket(state, env = {}) {
  ENV = { ...env, state };
  const L = learn(state);
  const chat = loadChat();
  const ui = loadJson(UI_KEY, {});
  if (ui.view === "purchases") {
    return `
    ${css()}
    <div class="bkWrap">
      <div class="bkHead">
        <button class="bkBack" data-bk-back>←</button>
        <div><div class="bkTitle">🧺 La Canasta</div><div class="bkSub">Compras guardadas</div></div>
      </div>
      <div class="bkTabs"><button class="bkTab" data-bk-view="chat">💬 Chat</button><button class="bkTab bkTabOn" data-bk-view="purchases">🧾 Compras guardadas (${(state.shoppingHistory || []).length})</button></div>
      ${renderPurchases(state, ui)}
    </div>`;
  }
  const intro = !chat.length ? `
    <div class="bkMsg bkMsgCarl"><div class="bkBubble">Hola 👋 Pega aquí la lista de compras (la tuya o la que te pasa Fergis, como venga) y te digo qué hace falta, qué puede esperar y cuánto sale. Cuando compren, toca “Ya lo compré” y así aprendo cada cuánto compran cada cosa.</div></div>` : "";
  return `
    ${css()}
    <div class="bkWrap">
      <div class="bkHead">
        <button class="bkBack" data-bk-back>←</button>
        <div><div class="bkTitle">🧺 La Canasta</div><div class="bkSub">Pega la lista, yo aprendo cómo compran</div></div>
      </div>
      <div class="bkTabs"><button class="bkTab bkTabOn" data-bk-view="chat">💬 Chat</button><button class="bkTab" data-bk-view="purchases">🧾 Compras guardadas (${(state.shoppingHistory || []).length})</button></div>
      <datalist id="bkLibList">${(state.products || []).filter((p) => p && p.name).slice(0, 500).map((p) => `<option value="${esc(p.name)}">${esc(soles(p.price))}${/kg|kilo/i.test(String(p.unit || "")) ? "/kg" : p.loose ? " c/u" : ""}</option>`).join("")}</datalist>
      ${visitsCard()}
      ${missingCard()}
      ${paydayCard(moneyNow(L))}
      ${renderDashboard(state, L, chat.length > 0)}
      <div class="bkLog" id="bkLog">${intro}${chat.map(messageHtml).join("")}<div class="bkTyping" id="bkTyping" hidden>Carl está pensando…</div></div>
      <div class="bkQuick">
        <button class="bkChipBtn bkChipHot" data-bk-quick="week">📆 Compra de la semana</button>
        <button class="bkChipBtn bkChipHot" data-bk-quick="check">🍔 ¿Me alcanza?</button>
        <button class="bkChipBtn" data-bk-quick="routines">🛡️ Mi rutina</button>
        <button class="bkChipBtn" data-bk-quick="due">🔔 ¿Qué toca comprar?</button>
        <button class="bkChipBtn" data-bk-quick="min">📉 ¿Cuánto es lo mínimo?</button>
        ${chat.length ? `<button class="bkChipBtn" data-bk-quick="clear">🧹 Limpiar chat</button>` : ""}
      </div>
      <div class="bkComposer">
        <textarea id="bkInput" class="bkTextarea" rows="2" placeholder="Pega la lista o pregúntame algo…"></textarea>
        <button class="bkSend" id="bkSend" aria-label="Enviar">➤</button>
      </div>
    </div>`;
}

// ---------- Lógica del chat ----------

function looksLikeList(text) {
  const t = text.trim();
  if (/\?\s*$/.test(t) && !t.includes("\n")) return false;
  const parsed = parseListText(t);
  if (t.includes("\n")) return parsed.length >= 1;
  // Una sola cosa cuenta si dice que se compró o trae precio: "Compré leche a 4.20"
  const bought = /^\s*(?:ya\s+)?(?:me\s+|nos\s+)?(?:compr[ée]|compramos|compraron|traje|trajimos)(?=\s|$)/i.test(t);
  return parsed.length >= 2 || (parsed.length === 1 && (bought || parsed[0].price > 0));
}

/** «¿Qué toca comprar?»: cada cosa trae su botón «Ya tengo». */
function dueMessage(L) {
  const due = [...L.rhythm.values()].filter((s) => s.intervalDays && s.confidence !== "baja" && !s.home && s.dueInDays <= 3).sort((a, b) => a.dueInDays - b.dueInDays);
  const msg = { role: "carl", type: "text" };
  if (!due.length) return { ...msg, text: "Por lo que aprendí, ahora no les toca nada básico. Si quieres, pega lo que piensan comprar y lo reviso." };
  return {
    ...msg,
    text: "Según cada cuánto compran, esto ya toca o toca en estos días. Si algo ya hay en casa, tócalo y no te aviso por un tiempo. Si quieres te armo la lista: escribe “armar”.",
    due: due.map((s) => ({ id: s.productId || "", name: s.name, why: `${s.dueInDays <= 0 ? "ya toca" : `en ${s.dueInDays} día${s.dueInDays === 1 ? "" : "s"}`} · ~${soles(s.lastPrice)}` })),
  };
}

function minimumText(L) {
  if (!L.minimum.items.length) return "Todavía no tengo suficientes compras para calcular el mínimo. Guarda 2 o 3 compras y lo calculo.";
  return `Para pasar una semana, con lo básico que consumen, necesitan como mínimo ${soles(L.minimum.total)}${L.minimum.confidence === "baja" ? " (estimación inicial, mejora con más compras)" : ""}.\nLo que más pesa:\n${L.minimum.items.slice(0, 6).map((i) => `• ${i.name}: ${soles(i.cost)}/semana`).join("\n")}`;
}

function contextForClaude(L, chat) {
  const rhythm = [...L.rhythm.values()].filter((s) => s.purchases >= 1).sort((a, b) => (a.dueInDays ?? 99) - (b.dueInDays ?? 99)).slice(0, 40)
    .map((s) => `${s.name}: ${s.intervalDays ? `cada ~${s.intervalDays} días` : "ritmo desconocido"}, última hace ${s.daysSince} días${s.home ? " (ya tiene en casa, no hace falta)" : ""}, ${soles(s.lastPrice)}${s.tier ? `, ${s.tier}` : ""}`).join("\n");
  const weeks = weeklySpend(L.history, { weeks: 8 }).map((w) => `${w.start}: ${soles(w.total)}`).join(", ");
  const last = [...chat].reverse().find((m) => m.type === "analysis");
  const list = last ? last.data.items.map((it) => `${it.name} ×${it.qty} ${soles(it.price * it.qty)} [${it.group}]`).join("; ") : "";
  const rw = moneyNow(L);
  const fmtD = (d) => d.toISOString().slice(0, 10);
  const money = rw
    ? `Dinero (de Finanzas, dato real): caja disponible ${soles(rw.cash)}; próximo cobro ${rw.payday.label} (${fmtD(rw.payday.date)}, faltan ${rw.payday.daysLeft} días); pagos pendientes antes del cobro ${soles(rw.pending)}${rw.dueItems.length ? ` (${rw.dueItems.slice(0, 6).map((i) => `${i.name} ${soles(i.amount)}`).join(", ")})` : ""}; libre ${soles(rw.free)} (${soles(rw.perDay)}/día); comida de casa hasta el cobro ${soles(rw.homeFoodNeed)}; rutinas apartadas ${soles(rw.routine.total)}; extra después de todo ${soles(rw.extra)}.`
    : "Dinero: Finanzas no tiene cuentas cargadas; si el usuario dice cuánto tiene y cuándo cobra, usa eso.";
  const routines = routinesOf(ENV.state?.products || []).map((r) => `${r.name} ${soles(r.price)} × ${r.qty} (${daysLabel(r.days)})`).join("; ");
  const sp = streetPatterns(streetEntries(ENV.state?.financeLedger || []), { skipped: loadSkips() });
  return `${money}\n${routines ? `Rutinas protegidas (no se cuestionan): ${routines}\n` : ""}Comida en la calle: esta semana ${soles(sp.weekTotal)} (lo normal ${soles(sp.typicalTotal)}/semana), este mes ${soles(sp.month)}.\n\nRitmo de compra aprendido (de su historial):\n${rhythm || "sin datos"}\n\nMínimo semanal estimado: ${soles(L.minimum.total)} (${L.minimum.confidence})\nGasto en compras por semana: ${weeks}\n${list ? `Última lista analizada: ${list}` : ""}`;
}

const SYSTEM = `Eres Carl dentro de "La Canasta", el chat de compras de una familia en Perú (compran él y su pareja, Fergis; moneda soles). El objetivo no es prohibir, es que el dinero alcance hasta el próximo cobro: ayudas a decidir qué comprar ahora, qué puede esperar, cantidades justas y sustitutos más baratos, usando SOLO los datos de abajo (no inventes precios). El dinero disponible, el próximo cobro y los pagos pendientes ya están abajo: no preguntes por ellos, úsalos (si el usuario da otra cifra, usa la suya). Las rutinas protegidas no se cuestionan. Para un gasto concreto di claro si alcanza o no y cómo queda el resto hasta el cobro. Responde en español, corto y concreto (máximo 6 líneas o una lista breve), sin sermones ni preguntas innecesarias.`;

async function askClaude(text, L, chat) {
  const s = getClaudeSettings();
  if (!s.apiKey) return "Para preguntas libres necesito la clave de Claude (Ajustes de NeuroChat). Mientras tanto puedo: analizar una lista pegada, decirte qué toca comprar o cuánto es lo mínimo.";
  const history = chat.filter((m) => m.type !== "analysis").slice(-6).map((m) => ({ role: m.role === "user" ? "user" : "assistant", content: m.text || "" })).filter((m) => m.content);
  const messages = [{ role: "system", content: `${SYSTEM}\n\n${contextForClaude(L, chat)}` }, ...history, { role: "user", content: text }];
  try {
    const out = await callClaude(messages, s.apiKey, s.model);
    return String(out?.text ?? out ?? "").trim() || "No me llegó respuesta, intenta de nuevo.";
  } catch (err) {
    return `No pude consultar a Claude: ${err?.message || "error"}`;
  }
}

/**
 * Conecta los eventos. ctx = { state, persist, view, toast, uid, recordFinance }
 */
/** Texto que otra pantalla deja para pegar en el chat de La Canasta. */
export const BASKET_DRAFT_KEY = "memorycarl_basket_draft_v1";

export function wireBasket(root, ctx) {
  const { state } = ctx;
  const log = root.querySelector("#bkLog");
  const input = root.querySelector("#bkInput");
  // Lista que manda el plan de comidas de la semana (Schedule → "Revisar en La Canasta")
  try {
    const draft = localStorage.getItem(BASKET_DRAFT_KEY);
    if (draft && input) { input.value = draft; localStorage.removeItem(BASKET_DRAFT_KEY); setTimeout(() => input.focus(), 60); }
  } catch (_e) { /* sin localStorage */ }
  // Al volver a dibujar, se muestra lo último del chat (la página entera se desplaza)
  const scrollDown = () => {
    const last = log?.querySelector(".bkMsg:last-of-type");
    if (MF_KEEP_SCROLL) { MF_KEEP_SCROLL = false; return; }
    if (last && loadChat().length) last.scrollIntoView({ block: "start", behavior: "auto" });
  };
  setTimeout(scrollDown, 30);

  const rerender = () => { ctx.view(); };
  const aiFellBackRef = { v: "" }; // por qué no ayudó la IA
  const push = (msg) => {
    const c = loadChat();
    // Si la IA no respondió, lo que contestan las reglas lo dice
    const m = aiFellBackRef.v && msg.role === "carl" && typeof msg.text === "string" ? { ...msg, text: `${msg.text} · ⚙️ sin IA (${aiFellBackRef.v})` } : msg;
    c.push({ id: mid(), ts: Date.now(), ...m });
    saveChat(c);
  };
  const update = (id, fn) => { const c = loadChat(); const m = c.find((x) => x.id === id); if (m) { fn(m); saveChat(c); } };

  root.querySelector("[data-bk-back]")?.addEventListener("click", () => { state.shoppingSubtab = "lists"; ctx.view(); });
  root.querySelectorAll("[data-bk-view]").forEach((b) => b.addEventListener("click", () => {
    const ui = loadJson(UI_KEY, {}); ui.view = b.dataset.bkView; saveJson(UI_KEY, ui); ctx.view();
  }));
  root.querySelector("[data-bk-allpurch]")?.addEventListener("click", () => {
    const ui = loadJson(UI_KEY, {}); ui.purchasesAll = true; saveJson(UI_KEY, ui); ctx.view();
  });
  const findEntry = (id) => (state.shoppingHistory || []).find((e) => e.id === id);
  root.querySelectorAll("[data-bk-del]").forEach((b) => b.addEventListener("click", () => {
    const e = findEntry(b.dataset.bkDel);
    if (!e) return;
    const hasFin = typeof ctx.financeForPurchase === "function" && ctx.financeForPurchase(e.sourceListId);
    if (!confirm(`¿Borrar la compra del ${e.date} (${soles(entryTotal(e))})?${hasFin ? "\n\nTambién se borrará su gasto en Finanzas." : ""}`)) return;
    state.shoppingHistory = (state.shoppingHistory || []).filter((x) => x.id !== e.id);
    if (hasFin) ctx.deleteFinanceForPurchase?.(e.sourceListId);
    ctx.persist();
    ctx.toast?.("Compra borrada");
    ctx.view();
  }));
  root.querySelectorAll("[data-bk-edit]").forEach((b) => b.addEventListener("click", () => {
    const e = findEntry(b.dataset.bkEdit);
    const box = root.querySelector(`#bkEd_${CSS.escape(b.dataset.bkEdit)}`);
    if (!e || !box) return;
    const draft = JSON.parse(JSON.stringify(e));
    const draw = () => {
      box.innerHTML = purchaseEditor(draft);
      box.hidden = false;
      // Mantener lo escrito al quitar una fila
      const readRows = () => box.querySelectorAll(".bkEdItem").forEach((row) => {
        const it = draft.items[Number(row.dataset.idx)];
        if (!it) return;
        if (row.dataset.loose) {
          // Suelto: precio = lo pagado; los cuántos escritos son reales, si no se estiman
          const paid = Math.max(0, Number(row.querySelector('[data-f="price"]').value) || 0);
          const product = (state.products || []).find((p) => p.id === it.productId);
          const line = looseLine({ unitPrice: Number(it.unitPrice) || Number(product?.price) || 0, paid, count: row.querySelector('[data-f="count"]').value });
          if (line) {
            const { piecesEstimated: _drop, ...rest } = it;
            Object.assign(it, { ...rest, ...looseHistoryFields(line) });
          } else { it.price = paid; it.qty = 1; }
          return;
        }
        if (row.dataset.weighed) {
          // Por peso: precio = lo pagado; los kg escritos son reales, si no se estiman
          const paid = Math.max(0, Number(row.querySelector('[data-f="price"]').value) || 0);
          const product = (state.products || []).find((p) => p.id === it.productId);
          // Si no se tocó, una compra vieja se queda como estaba
          if (missingKg(it) && !(Number(row.querySelector('[data-f="kg"]').value) > 0) && paid === linePaid(it)) return;
          const line = weighedLine({ pricePerKg: Number(it.pricePerKg) || Number(product?.price) || 0, paid, kg: row.querySelector('[data-f="kg"]').value });
          if (line) {
            const { weightEstimated: _drop, ...rest } = it;
            Object.assign(it, { ...rest, ...weighedHistoryFields(line) });
            if (!line.estimated) delete it.weightEstimated;
          } else { it.price = paid; it.qty = 1; }
          return;
        }
        const packs = Math.max(0.01, Number(row.querySelector('[data-f="qty"]').value) || 1);
        if (Number(it.units) > 0) it.units = Math.round((it.units / (Number(it.qty) || 1)) * packs * 100) / 100;
        it.qty = packs;
        it.price = Math.max(0, Number(row.querySelector('[data-f="price"]').value) || 0);
      });
      box.querySelectorAll("[data-bk-rmitem]").forEach((x) => x.addEventListener("click", () => {
        readRows();
        draft.buyer = box.querySelector(`input[name="bkEdBuyer_${CSS.escape(e.id)}"]:checked`)?.value || draft.buyer || "";
        draft.store = box.querySelector('[data-f="store"]').value.trim();
        draft.date = box.querySelector('[data-f="date"]').value || draft.date;
        draft.items.splice(Number(x.dataset.bkRmitem), 1);
        draw();
      }));
      box.querySelector("[data-bk-edcancel]")?.addEventListener("click", () => { box.hidden = true; box.innerHTML = ""; });
      box.querySelector("[data-bk-edsave]")?.addEventListener("click", () => {
        readRows();
        if (!draft.items.length) { ctx.toast?.("Una compra sin productos: mejor bórrala."); return; }
        const target = findEntry(e.id);
        if (!target) return;
        target.buyer = box.querySelector(`input[name="bkEdBuyer_${CSS.escape(e.id)}"]:checked`)?.value || "";
        target.store = box.querySelector('[data-f="store"]').value.trim();
        target.date = box.querySelector('[data-f="date"]').value || target.date;
        // Con versiones, el precio corregido es solo de la que se compró
        const fixVersionPrice = (product, it, price, entry) => {
          if (!liveVersions(product).length) return false;
          const v = findVersion(product, it.versionId);
          if (v && String(entry.date) >= String(v.lastDate || "")) editVersion(product, v.id, { price, store: entry.store, date: entry.date });
          return true;
        };
        // Si es la compra más reciente de un producto, el precio corregido pasa a la biblioteca
        const before = new Map((target.items || []).map((it) => [it.id, Number(it.price) || 0]));
        for (const it of draft.items) {
          if (Number(it.pieces) > 0) {
            // Suelto: solo se aprende el precio por unidad si se sabe cuántos (y nunca el total pagado)
            if (!it.productId || it.piecesEstimated || !(it.unitPrice > 0)) continue;
            const newerL = (state.shoppingHistory || []).some((h) => h.id !== target.id && String(h.date) > String(target.date) && (h.items || []).some((x) => x.productId === it.productId));
            const prodL = (state.products || []).find((p) => p.id === it.productId);
            if (fixVersionPrice(prodL, it, it.unitPrice, target)) continue;
            if (newerL || !prodL || Math.abs(Number(prodL.price || 0) - it.unitPrice) < 0.01) continue;
            prodL.history = Array.isArray(prodL.history) ? prodL.history : [];
            prodL.history.push({ price: prodL.price, date: new Date().toISOString() });
            prodL.price = it.unitPrice;
            continue;
          }
          if (Number(it.weight_g) > 0) {
            // Por peso: solo se aprende el precio por kg si los kg son reales
            if (!it.productId || it.weightEstimated || !(it.pricePerKg > 0)) continue;
            const newerW = (state.shoppingHistory || []).some((h) => h.id !== target.id && String(h.date) > String(target.date) && (h.items || []).some((x) => x.productId === it.productId));
            const prodW = (state.products || []).find((p) => p.id === it.productId);
            setStorePrice(prodW, { store: target.store, price: it.pricePerKg, date: target.date });
            if (fixVersionPrice(prodW, it, it.pricePerKg, target)) continue;
            if (newerW || !prodW || Math.abs(Number(prodW.price || 0) - it.pricePerKg) < 0.01) continue;
            prodW.history = Array.isArray(prodW.history) ? prodW.history : [];
            prodW.history.push({ price: prodW.price, date: new Date().toISOString() });
            prodW.price = it.pricePerKg;
            continue;
          }
          if (!it.productId || before.get(it.id) === it.price || !(it.price > 0)) continue;
          if (isLoose((state.products || []).find((p) => p.id === it.productId))) continue; // un total viejo no es el precio de uno
          const newer = (state.shoppingHistory || []).some((h) => h.id !== target.id && String(h.date) > String(target.date) && (h.items || []).some((x) => x.productId === it.productId));
          const product = (state.products || []).find((p) => p.id === it.productId);
          if (fixVersionPrice(product, it, it.price, target)) continue;
          if (newer || !product || Math.abs(Number(product.price || 0) - it.price) < 0.01) continue;
          product.history = Array.isArray(product.history) ? product.history : [];
          product.history.push({ price: product.price, date: new Date().toISOString() });
          product.price = it.price;
        }
        target.items = draft.items;
        const total = Math.round(target.items.reduce((sum, it) => sum + it.price * it.qty, 0) * 100) / 100;
        const byCategory = {};
        for (const it of target.items) { const c = it.category || "Other"; byCategory[c] = Math.round(((byCategory[c] || 0) + it.price * it.qty) * 100) / 100; }
        target.totals = { ...(target.totals || {}), total, itemsCount: target.items.length, byCategory };
        ctx.updateFinanceForPurchase?.(target.sourceListId, { amount: total, dateISO: `${target.date}T12:00:00` });
        ctx.persist();
        ctx.toast?.("Compra actualizada");
        ctx.view();
      });
    };
    draw();
  }));

  const aiKeys = () => {
    const c = getClaudeSettings() || {};
    let g = {};
    try { g = getNeuroChatSettings() || {}; } catch (_e) {}
    return { claude: { apiKey: c.apiKey || "", model: c.model }, gemini: { apiKey: (g.apiKey || "").trim().length > 8 ? g.apiKey : "", model: g.model } };
  };
  // ---- Grupos: aplicar a todas las compras con esa cosa y a su producto en la biblioteca ----
  const applyGroup = (key, name, pid, group) => {
    if (!group) return;
    const low = String(name || "").toLowerCase().trim();
    const match = (it) => (pid ? it.productId === pid : (!it.productId && String(it.name || "").toLowerCase().trim() === low));
    for (const e of state.shoppingHistory || []) for (const it of e.items || []) if (match(it)) it.category = group;
    const prod = pid ? (state.products || []).find((p) => p.id === pid) : (state.products || []).find((p) => String(p.name || "").toLowerCase().trim() === low);
    if (prod && !isGroup(prod.category)) prod.category = group;
  };
  root.querySelectorAll("[data-bk-group-for]").forEach((sel) => sel.addEventListener("change", () => {
    if (!sel.value) return;
    applyGroup(sel.dataset.bkGroupFor, sel.dataset.name, sel.dataset.pid, sel.value);
    ctx.persist();
    ctx.toast?.(`${groupEmoji(sel.value)} ${sel.dataset.name} → ${sel.value}`);
    rerender();
  }));
  {
    const Lg = learn(state);
    const pend = (categorySpend(Lg.history, { days: 30, resolve: (it) => groupOfItem(it, Lg.products) }).pending || [])
      .filter((x) => !AI_GROUPING.tried.has(pendingKey(x)));
    const keys = aiKeys();
    if (pend.length && !AI_GROUPING.busy && (keys.claude.apiKey || keys.gemini.apiKey)) {
      AI_GROUPING.busy = true;
      pend.forEach((x) => AI_GROUPING.tried.add(pendingKey(x)));
      classifyWithAi({ products: pend.map((x) => ({ id: pendingKey(x), name: x.name })), claude: keys.claude, gemini: keys.gemini, callClaude })
        .then((map) => {
          let n = 0;
          for (const x of pend) { const g = map[pendingKey(x)]; if (g) { applyGroup(pendingKey(x), x.name, x.productId, g); n++; } }
          if (n) { ctx.persist(); ctx.toast?.(`🧠 Ordené ${n} cosa${n === 1 ? "" : "s"} en su grupo`); }
        })
        .catch(() => {})
        .finally(() => { AI_GROUPING.busy = false; rerender(); });
    }
  }
  root.querySelector("#bkPay")?.addEventListener("toggle", (e) => { const ui = loadJson(UI_KEY, {}); ui.payClosed = !e.target.open; saveJson(UI_KEY, ui); });
  root.querySelectorAll("[data-bk-pay]").forEach((b) => b.addEventListener("click", (e) => { e.preventDefault(); ctx.openPay?.(b.dataset.bkPay); }));
  root.querySelector("[data-bk-addpay]")?.addEventListener("click", (e) => { e.preventDefault(); ctx.addPayment?.(); });
  root.querySelector("#bkDash")?.addEventListener("toggle", (e) => { const ui = loadJson(UI_KEY, {}); ui.dashClosed = !e.target.open; saveJson(UI_KEY, ui); });

  // Detalle al tocar barras y filas de los gráficos
  root.querySelectorAll("[data-tip]").forEach((el) => {
    el.addEventListener("click", () => {
      const card = el.closest(".bkCard");
      const out = card?.querySelector("[data-tip-out]");
      if (out) out.textContent = el.dataset.tip;
      else ctx.toast?.(el.dataset.tip);
      card?.querySelectorAll(".bkSel").forEach((x) => x.classList.remove("bkSel"));
      el.classList.add("bkSel");
    });
  });

  // 🧾 Boleta o lista larga con precios: los números se leen aquí, la IA solo ayuda con los nombres
  const readPastedReceipt = async (t, L) => {
    const r = readReceipt(t);
    if (!r) return false;
    rerender();
    const n = r.items.length;
    const typing = document.getElementById("bkTyping");
    if (typing) { typing.hidden = false; typing.textContent = `🧾 Leí ${n} productos. Reconociendo cuáles son…`; }
    const keys = aiKeys();
    const named = await nameReceipt({ items: r.items, products: L.products, claude: keys.claude, gemini: keys.gemini, callClaude });
    if (named.error) console.warn("[La Canasta] Nombres sin IA:", named.error);
    const store = storeFromText(t) || "";
    const a = analyzeList(named.items, { products: L.products, rhythm: L.rhythm, store });
    const check = r.matches ? " Coincide con el total que pegaste."
      : r.matches === false ? ` ⚠️ El total que pegaste dice ${soles(r.total)}: hay ${soles(Math.abs(r.total - r.sum))} de diferencia, revisa los precios.` : "";
    const lost = r.unread.length ? ` No pude leer: ${r.unread.slice(0, 5).join("; ")}.` : "";
    const ai = named.done ? ` · 🧠 ${named.provider}${named.done < n ? ` (reconoció ${named.done} de ${n})` : ""}`
      : ` Los nombres quedaron como los pegaste: sin IA (${aiFailReason(named.error)}).`;
    push({
      role: "carl", type: "analysis",
      text: `Leí ${n} productos, ${soles(r.sum)}.${check}${lost}${ai}`,
      data: { ...a, off: [], prefill: { buyer: "", store }, autoBuy: r.total != null, brain: named.provider },
    });
    rerender();
    return true;
  };

  const understandWithAi = async (t, L) => {
    aiFellBackRef.v = "";
    const keys = aiKeys();
    if (!keys.claude.apiKey && !keys.gemini.apiKey) return false;
    rerender();
    const typing = document.getElementById("bkTyping");
    if (typing) { typing.hidden = false; typing.textContent = "🧠 Carl está entendiendo…"; }
    const context = brainContext({
      products: L.products, rhythm: L.rhythm, runway: moneyNow(L),
      routines: routinesOf(state.products || []), chat: loadChat().slice(0, -1),
      apartHabits: Object.entries(loadJson(SPLIT_KEY, {}) || {}).slice(0, 30).map(([k, cat]) => {
        const id = k.startsWith("p:") ? k.slice(2) : null;
        const name = id ? (state.products || []).find((p) => p.id === id)?.name : k.slice(2);
        return name ? `${name} → ${cat}` : "";
      }).filter(Boolean).join("; "),
    });
    const { result: r, provider, error } = await askBrain({ text: t, context, claude: keys.claude, gemini: keys.gemini, callClaude });
    if (!r) {
      console.warn("[La Canasta] IA no disponible, uso reglas:", error);
      aiFellBackRef.v = aiFailReason(error);
      return false;
    }
    const tag = provider ? ` · 🧠 ${provider}` : "";
    if ((r.intent === "compra" || r.intent === "lista") && r.items.length) {
      const parsed = brainItemsToParsed(r.items, L.products);
      const a = analyzeList(parsed, { products: L.products, rhythm: L.rhythm, store: r.store || "" });
      push({
        role: "carl", type: "analysis",
        text: (r.reply || `Revisé ${a.items.length} cosa${a.items.length === 1 ? "" : "s"}. Total ${soles(a.totals.all)}.`) + tag,
        data: { ...a, off: [], prefill: { buyer: r.buyer || "", store: r.store || "" }, autoBuy: r.intent === "compra", brain: provider },
      });
    } else if (r.intent === "me_alcanza" && r.spend) {
      push({ role: "carl", type: "check", data: { amount: r.spend.amount, desc: r.spend.desc, mealType: r.spend.mealType, who: r.spend.who, decided: null } });
      if (r.reply) push({ role: "carl", type: "text", text: r.reply + tag });
    } else if (r.intent === "rutina" && r.routine.length) {
      const label = /trabajo|oficina|chamba/i.test(t) ? "Trabajo" : "";
      push({ role: "carl", type: "routine", data: { items: r.routine.map((x) => ({ ...x, label })), saved: false } });
    } else {
      push({ role: "carl", type: "text", text: (r.reply || "No te entendí bien, ¿me lo dices de otra forma?") + tag });
    }
    rerender();
    return true;
  };

  const send = async (text) => {
    const t = String(text || "").trim();
    if (!t) return;
    aiFellBackRef.v = "";
    const L = learn(state);
    push({ role: "user", text: t });
    const lower = t.toLowerCase();
    if (/^(arma(r|me)?\s+)?(la\s+)?(compra|lista)s?\s+(de\s+(la|esta)\s+semana|semanal(es)?)\b/.test(lower)) { pushWeeklyList(state); rerender(); return; }
    if (/^(armar|arma la lista|armala)/.test(lower)) {
      const due = [...L.rhythm.values()].filter((s) => s.intervalDays && s.confidence !== "baja" && !s.home && s.dueInDays <= 3);
      const parsed = due.map((s) => ({ raw: s.name, name: s.name, qty: s.avgQty, unit: "" }));
      if (!parsed.length) push({ role: "carl", type: "text", text: "No hay nada básico que ya toque. ¡Bien!" });
      else push({ role: "carl", type: "analysis", text: "Armé la lista con lo que ya toca:", data: { ...analyzeList(parsed, { products: L.products, rhythm: L.rhythm }), off: [] } });
      rerender();
      return;
    }
    if (await readPastedReceipt(t, L)) return;
    // 🧠 Primero la IA (Claude y, si falla, Gemini) con el contexto real; las reglas quedan de respaldo
    if (await understandWithAi(t, L)) return;
    // "Voy a comprar almuerzo… cuesta 12.10 más una Pepsi a 2.90" → ¿Me alcanza? con el total
    const spend = parseSpendIntent(t, new Date());
    const futureIntent = /\b(voy a|vamos a|quiero|queremos|me provoca|nos provoca|pienso|puedo|podemos|estoy por|me alcanza|nos alcanza)\b/.test(lower);
    if (spend && (futureIntent || !looksLikeRoutine(t))) {
      push({ role: "carl", type: "check", data: { amount: spend.amount, desc: spend.desc, mealType: spend.mealType, who: "yo", decided: null } });
      rerender();
      return;
    }
    if (looksLikeRoutine(t)) {
      const items = parseRoutineText(t);
      if (items.length) {
        push({ role: "carl", type: "routine", data: { items, saved: false } });
        rerender();
        return;
      }
    }
    if (looksLikeList(t)) {
      const parsed = parseListText(t);
      const a = analyzeList(parsed, { products: L.products, rhythm: L.rhythm });
      const counts = GROUPS.map((g) => [g, a.items.filter((i) => i.group === g.id).length]).filter(([, n]) => n);
      const WORDS = { falta: ["hace falta", "hacen falta"], sinprecio: ["sin precio", "sin precio"], espera: ["puede esperar", "pueden esperar"], gusto: ["gusto", "gustos"] };
      const bought = /^\s*(?:ya\s+)?(?:me\s+|nos\s+)?(?:compr[ée]|compramos|compraron|traje|trajimos)(?=\s|$)/i.test(t);
      const text = `Revisé ${a.items.length} cosa${a.items.length === 1 ? "" : "s"}: ${counts.map(([g, n]) => `${n} ${WORDS[g.id][n === 1 ? 0 : 1]}`).join(", ")}. Total ${bought ? "" : "estimado "}${soles(a.totals.all)}.${bought ? " Si está bien, toca “🧾 Ya lo compré” para guardarlo (con ✏️ corriges cualquier cosa)." : ""}`;
      push({ role: "carl", type: "analysis", text, data: { ...a, off: [] } });
      rerender();
      return;
    }
    const alc = lower.match(/me alcanza(?: para)?\s*(.*?)\s*(?:s\/\s*)?(\d+(?:[.,]\d+)?)\s*(?:soles)?\s*\??$/);
    if (alc) {
      const desc = alc[1].replace(/\b(un|una|unos)\b/g, "").trim();
      push({ role: "carl", type: "check", data: { amount: Number(alc[2].replace(",", ".")), desc, mealType: guessMealType(desc, new Date()), who: "yo", decided: null } });
      rerender();
      return;
    }
    // Solo la pregunta ("¿qué toca?", "qué falta comprar"), no frases como "así que faltan 15 días"
    if (/^\s*¿?\s*(y\s+)?qu[eé] (nos |me |les )?(toca|falta|hace falta|hay que comprar)\b/.test(lower)) { push(dueMessage(L)); rerender(); return; }
    if (/m[ií]nimo/.test(lower)) { push({ role: "carl", type: "text", text: minimumText(L) }); rerender(); return; }
    rerender();
    const typing = document.getElementById("bkTyping");
    if (typing) typing.hidden = false;
    const answer = await askClaude(t, L, loadChat());
    push({ role: "carl", type: "text", text: answer });
    rerender();
  };

  root.querySelector("#bkSend")?.addEventListener("click", () => send(input?.value));
  input?.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(input.value); } });

  // ✓ Ya tengo: deja de avisar por lo que suele durar. No es una compra
  root.querySelectorAll("[data-bk-have], [data-bk-unhave]").forEach((b) => b.addEventListener("click", (e) => {
    e.preventDefault(); e.stopPropagation();
    const have = b.dataset.bkHave;
    const p = (state.products || []).find((x) => x.id === (have || b.dataset.bkUnhave));
    if (!p) return;
    saveEaten((have ? markHave : clearHave)(loadEaten(), p, { today: todayISO() }));
    HAVE_OPEN = !have;
    if (have && b.dataset.msg) update(b.dataset.msg, (m) => {
      if (m.due) { m.due = m.due.map((d) => (d.id === p.id ? { ...d, have: true } : d)); return; }
      m.data.missing = (m.data.missing || []).filter((x) => x.productId !== p.id);
      if (!b.dataset.item) return;
      m.data.off = [...new Set([...(m.data.off || []), b.dataset.item])];
      // Esta vez no hace falta: no es que quieran quitarlo siempre
      if (m.data.weekly) delete m.data.weekly[b.dataset.item];
    });
    ctx.persist();
    const h = learn(state).home.get(p.id);
    ctx.toast?.(have ? `✓ ${p.name}: te aviso de nuevo en ${h?.days || 0} días` : `${p.name} vuelve a salir cuando toque`);
    MF_KEEP_SCROLL = true;
    rerender();
  }));

  // 📝 Lo que falta
  const mfInput = root.querySelector("#bkMfInput");
  const mfAdd = () => {
    const t = String(mfInput?.value || "").trim();
    if (!t) { mfInput?.focus(); return; }
    const r = addMissing(loadMissing(), t);
    saveMissing(r.list);
    if (r.added.length) ctx.toast?.(`📝 Anotado: ${r.added.join(", ")}`);
    else if (r.repeated.length) ctx.toast?.(`Ya estaba en la lista: ${r.repeated.join(", ")}`);
    MF_KEEP_SCROLL = true;
    rerender();
    setTimeout(() => document.getElementById("bkMfInput")?.focus({ preventScroll: true }), 40);
  };
  root.querySelector("[data-mf-add]")?.addEventListener("click", mfAdd);
  mfInput?.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); mfAdd(); } });
  root.querySelectorAll("[data-mf-toggle]").forEach((b) => b.addEventListener("click", () => { saveMissing(toggleGot(loadMissing(), b.dataset.mfToggle)); MF_KEEP_SCROLL = true; rerender(); }));
  root.querySelectorAll("[data-mf-remove]").forEach((b) => b.addEventListener("click", () => { saveMissing(removeMissing(loadMissing(), b.dataset.mfRemove)); MF_KEEP_SCROLL = true; rerender(); }));
  root.querySelector("[data-mf-clear]")?.addEventListener("click", () => { saveMissing(clearGot(loadMissing())); MF_KEEP_SCROLL = true; rerender(); });
  // 🛒 Compras por anotar (de tus visitas a tiendas)
  root.querySelectorAll("[data-bk-visit-no]").forEach((b) => b.addEventListener("click", () => {
    updateAgenda((d) => { dismissVisit(d, b.dataset.bkVisitNo); });
    ctx.toast?.("Listo, esa visita ya no pide compra");
    rerender();
  }));
  root.querySelectorAll("[data-bk-visit-link]").forEach((b) => b.addEventListener("click", () => {
    const ids = String(b.dataset.ids || "").split(",").filter(Boolean);
    let linked = null;
    updateAgenda((d) => { linked = linkMovements(d, b.dataset.bkVisitLink, ids); });
    ctx.toast?.(linked ? "🔗 Listo, la compra quedó vinculada a la visita" : "No encontré esa visita");
    rerender();
  }));
  root.querySelectorAll("[data-bk-visit-buy]").forEach((b) => b.addEventListener("click", () => {
    const ui = loadJson(UI_KEY, {}); ui.visitPick = b.dataset.bkVisitBuy; saveJson(UI_KEY, ui);
    // Con "Lo que falta" anotado, se arma la compra desde ahí; si no, escribes lo que compraste
    if (pendingMissing(loadMissing()).length && root.querySelector("[data-mf-shop]")) { root.querySelector("[data-mf-shop]").click(); return; }
    const v = pendingVisits().find((x) => x.id === b.dataset.bkVisitBuy);
    const inp = document.getElementById("bkInput");
    if (inp) {
      inp.placeholder = `¿Qué compraste${v?.spot?.name ? ` en ${v.spot.name}` : ""}? (pega la lista o escribe "compré…")`;
      inp.scrollIntoView({ block: "center" });
      inp.focus();
    }
  }));
  root.querySelector("[data-mf-shop]")?.addEventListener("click", () => {
    const text = missingText(loadMissing());
    if (!text) return;
    // Directo a la revisión (sin IA de por medio): precios, qué hace falta y “Ya lo compré”
    const L = learn(state);
    const a = analyzeList(parseListText(text), { products: L.products, rhythm: L.rhythm });
    if (!a.items.length) { ctx.toast?.("No pude leer la lista."); return; }
    const n = pendingMissing(loadMissing()).length;
    push({ role: "user", text: `🛒 Voy a comprar. Lo que falta (${n}):\n${text}` });
    const noPrice = a.items.filter((i) => i.group === "sinprecio").length;
    push({ role: "carl", type: "analysis", text: `Esto es lo que anotaron que falta: ${a.items.length} cosa${a.items.length === 1 ? "" : "s"}, unos ${soles(a.totals.all)}${noPrice ? ` (${noPrice} sin precio todavía)` : ""}. Cuando terminen, toca “🧾 Ya lo compré” y lo comprado sale de la lista.`, data: { ...a, off: [] } });
    const ui = loadJson(UI_KEY, {}); ui.dashClosed = true; saveJson(UI_KEY, ui);
    rerender();
  });

  root.querySelectorAll("[data-bk-quick]").forEach((b) => b.addEventListener("click", () => {
    const q = b.dataset.bkQuick;
    const L = learn(state);
    if (q === "clear") { if (confirm("¿Limpiar el chat? Las compras guardadas no se borran.")) { saveChat([]); rerender(); } return; }
    if (q === "week") { pushWeeklyList(state); rerender(); return; }
    if (q === "routines") { push({ role: "carl", type: "routines" }); rerender(); return; }
    if (q === "check") {
      push({ role: "carl", type: "check", data: { amount: "", desc: "", mealType: guessMealType("", new Date()), who: "yo", decided: null } });
      rerender();
      return;
    }
    push({ role: "user", text: q === "due" ? "¿Qué toca comprar?" : "¿Cuánto es lo mínimo para la semana?" });
    push(q === "due" ? dueMessage(L) : { role: "carl", type: "text", text: minimumText(L) });
    rerender();
  }));

  root.querySelectorAll("[data-routine]").forEach((card) => {
    const id = card.dataset.routine;
    card.querySelector("[data-r-save]")?.addEventListener("click", () => {
      const items = [...card.querySelectorAll(".bkRoutineRow")].map((row) => ({
        name: row.querySelector('[data-r="name"]').value.trim(),
        qty: Math.max(1, Math.round(Number(row.querySelector('[data-r="qty"]').value) || 1)),
        price: Math.max(0, Number(row.querySelector('[data-r="price"]').value) || 0),
        days: (DAY_OPTS.find((o) => o.id === row.querySelector('[data-r="days"]').value) || DAY_OPTS[0]).days,
      })).filter((it) => it.name && it.price > 0);
      if (!items.length) { ctx.toast?.("Pon al menos un precio."); return; }
      const label = loadChat().find((x) => x.id === id)?.data?.items?.[0]?.label || "";
      if (!Array.isArray(state.products)) state.products = [];
      for (const it of items) {
        let p = matchProduct(it.name, state.products);
        if (!p) {
          p = enrichProductData({ id: ctx.uid("p"), name: it.name, price: it.price, category: label === "Trabajo" ? "Trabajo" : "", history: [] });
          state.products.push(p);
        } else if (!liveVersions(p).length && Math.abs(Number(p.price || 0) - it.price) > 0.009) {
          p.history = Array.isArray(p.history) ? p.history : [];
          p.history.push({ price: p.price, date: new Date().toISOString() });
          p.price = it.price;
        }
        p.routine = { qty: it.qty, days: it.days, label };
        // Una rutina es básica, no un gusto
        if (/gusto|premio|premium/.test(String(p.tier || ""))) p.tier = "base_diario";
      }
      update(id, (m) => { m.data = { items, saved: true }; });
      const rw = moneyNow(learn(state));
      push({ role: "carl", type: "text", text: rw
        ? `Listo 🛡️ Tu rutina queda protegida: aparto ${soles(rw.routine.total)} hasta ${rw.payday.label}. Cuando uses “¿Me alcanza?” la tengo en cuenta primero.`
        : "Listo 🛡️ Tu rutina queda protegida. Cuando estén tus cuentas en Finanzas, la aparto hasta cada cobro." });
      ctx.persist();
      rerender();
    });
  });
  // Proteger a mano un producto de la biblioteca (por si no se detectó como rutina)
  root.querySelectorAll("[data-r-add]").forEach((b) => b.addEventListener("click", () => {
    const box = b.closest(".bkRtAdd");
    const name = box?.querySelector("[data-r-add-name]")?.value?.trim() || "";
    const low = name.toLowerCase();
    const p = (state.products || []).find((x) => String(x.name || "").trim().toLowerCase() === low) || (name ? matchProduct(name, state.products || []) : null);
    if (!p) { ctx.toast?.("Elige un producto de la biblioteca (o regístralo primero con una compra)."); return; }
    const qty = Math.max(1, Math.round(Number(box.querySelector("[data-r-add-qty]")?.value) || 1));
    const days = (DAY_OPTS.find((o) => o.id === box.querySelector("[data-r-add-days]")?.value) || DAY_OPTS[0]).days;
    p.routine = { qty, days, label: p.routine?.label || "" };
    if (/gusto|premio|premium/.test(String(p.tier || ""))) p.tier = "base_diario";
    ctx.persist();
    ctx.toast?.(`🛡️ ${p.name} protegida (${daysLabel(days)})`);
    rerender();
  }));
  root.querySelectorAll("[data-r-remove]").forEach((b) => b.addEventListener("click", () => {
    const p = (state.products || []).find((x) => x.id === b.dataset.rRemove);
    if (!p || !confirm(`¿Dejar de proteger “${p.name}”?`)) return;
    delete p.routine;
    ctx.persist();
    rerender();
  }));

  root.querySelectorAll("[data-check]").forEach((card) => {
    const id = card.dataset.check;
    const read = () => ({
      desc: card.querySelector('[data-c="desc"]').value.trim(),
      amount: Number(card.querySelector('[data-c="amount"]').value) || 0,
    });
    const refresh = () => {
      const { amount } = read();
      const who = loadChat().find((x) => x.id === id)?.data?.who || "yo";
      const box = card.querySelector("[data-impact]");
      if (box) box.innerHTML = impactHtml(moneyNow(learn(state)), amount, who);
    };
    card.querySelector('[data-c="amount"]')?.addEventListener("input", refresh);
    card.querySelector('[data-c="desc"]')?.addEventListener("change", () => {
      // Si escribe "lonchera", "pollo a la brasa"… se ajusta el tipo de comida
      const { desc } = read();
      if (!desc) return;
      const guess = guessMealType(desc, new Date());
      update(id, (m) => { m.data.desc = desc; m.data.amount = read().amount; m.data.mealType = guess; });
      card.querySelectorAll("[data-meal]").forEach((b) => b.classList.toggle("bkMealOn", b.dataset.meal === guess));
    });
    card.querySelectorAll("[data-meal]").forEach((b) => b.addEventListener("click", () => {
      update(id, (m) => { m.data.mealType = b.dataset.meal; });
      card.querySelectorAll("[data-meal]").forEach((x) => x.classList.toggle("bkMealOn", x === b));
    }));
    card.querySelectorAll("[data-who]").forEach((b) => b.addEventListener("click", () => {
      update(id, (m) => { m.data.who = b.dataset.who; });
      card.querySelectorAll("[data-who]").forEach((x) => x.classList.toggle("bkMealOn", x === b));
      const accWrap = card.querySelector("[data-acc-wrap]");
      if (accWrap) accWrap.hidden = b.dataset.who === "fergis";
      refresh();
    }));
    const decide = (decision) => {
      const { desc, amount } = read();
      if (!(amount > 0)) { ctx.toast?.("Escribe cuánto cuesta."); return; }
      const msg = loadChat().find((x) => x.id === id);
      const mealType = msg?.data?.mealType || guessMealType(desc, new Date());
      const who = msg?.data?.who || "yo";
      const rw = moneyNow(learn(state));
      const im = rw && who !== "fergis" ? impact(rw, amount) : null;
      if (decision === "bought") {
        const accountId = card.querySelector('[data-c="account"]')?.value || "";
        if (who !== "fergis") rememberAccount("street", accountId);
        const ok = ctx.recordStreetExpense?.({ amount, desc, mealType, who, accountId });
        if (ok === false) { ctx.toast?.("No pude registrarlo: revisa tus cuentas en Finanzas."); return; }
      } else {
        const skips = loadSkips();
        skips.push({ ts: Date.now(), amount, desc, mealType });
        saveJson(SKIPS_KEY, skips.slice(-300));
      }
      update(id, (m) => { m.data = { ...m.data, desc, amount, mealType, who, decided: decision }; });
      const p = streetPatterns(streetEntries(state.financeLedger || []), { skipped: loadSkips() });
      const tail = p.insights[0] ? `\n${p.insights[0]}` : "";
      push({ role: "carl", type: "text", text: decision === "bought"
        ? `Anotado en Finanzas (${mealLabel(mealType).toLowerCase()}, ${soles(amount)}).${im ? ` Quedan ${soles(im.freeAfter)} libres hasta ${rw.payday.label}: S/ ${im.perDayAfter.toFixed(2)} por día.` : ""}${tail}`
        : `Bien ahí 💪 Esos ${soles(amount)} siguen en casa.${rw ? ` Libre hasta ${rw.payday.label}: ${soles(rw.free)}.` : ""}${tail}` });
      ctx.persist();
      rerender();
    };
    card.querySelector("[data-c-buy]")?.addEventListener("click", () => decide("bought"));
    card.querySelector("[data-c-skip]")?.addEventListener("click", () => decide("skipped"));
  });

  root.querySelectorAll("[data-bk-toggle]").forEach((cb) => cb.addEventListener("change", () => {
    update(cb.dataset.bkToggle, (m) => {
      const off = new Set(m.data.off || []);
      if (cb.checked) off.delete(cb.dataset.item); else off.add(cb.dataset.item);
      m.data.off = [...off];
    });
    rerender();
  }));

  // 📆 Agregar algo a la compra de la semana
  root.querySelectorAll("[data-bk-additem]").forEach((b) => {
    const inp = root.querySelector(`[data-bk-additem-in="${CSS.escape(b.dataset.bkAdditem)}"]`);
    const add = () => {
      const text = inp?.value.trim();
      if (!text) return;
      const L = learn(state);
      let parsed = parseListText(text);
      if (!parsed.length) parsed = [{ raw: text, name: text }];
      const a = analyzeList(parsed, { products: L.products, rhythm: L.rhythm });
      update(b.dataset.bkAdditem, (m) => {
        for (const it of a.items) {
          const same = m.data.items.find((x) => (it.productId ? x.productId === it.productId && (!it.told || x.versionId === it.versionId) : x.name.toLowerCase() === it.name.toLowerCase()));
          if (same) { m.data.off = (m.data.off || []).filter((x) => x !== same.id); continue; }
          m.data.items.push({ ...it, id: mid(), group: it.group === "sinprecio" ? "sinprecio" : "falta", reason: "Lo agregaste tú" });
        }
      });
      rerender();
    };
    b.addEventListener("click", add);
    inp?.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); add(); } });
  });

  // Corregir un producto de la lista (nombre, cantidad, precio) antes de comprar
  root.querySelectorAll("[data-bk-edit-item]").forEach((b) => b.addEventListener("click", (e) => {
    e.preventDefault(); e.stopPropagation();
    update(b.dataset.bkEditItem, (m) => { m.data.editing = b.dataset.item; });
    rerender();
  }));
  root.querySelectorAll("[data-edit-row]").forEach((row) => {
    const id = row.dataset.editRow;
    row.querySelector("[data-e-cancel]")?.addEventListener("click", () => { update(id, (m) => { delete m.data.editing; }); rerender(); });
    // Al elegir un producto de la biblioteca, el nombre se completa solo
    const libInput = row.querySelector('[data-e="lib"]');
    const findLib = (v) => { const t = String(v || "").trim().toLowerCase(); return t ? (state.products || []).find((p) => String(p.name || "").trim().toLowerCase() === t) : null; };
    libInput?.addEventListener("change", () => {
      const p = findLib(libInput.value);
      if (p) { row.querySelector('[data-e="name"]').value = p.name; row.querySelector('[data-e="new"]').checked = false; }
    });
    row.querySelector("[data-e-save]")?.addEventListener("click", () => {
      const name = row.querySelector('[data-e="name"]').value.trim();
      const rawQty = Math.max(0, Number(row.querySelector('[data-e="qty"]').value) || 0);
      const qty = Math.max(0.01, rawQty || 1);
      const price = Math.max(0, Number(row.querySelector('[data-e="price"]').value) || 0);
      const forceNew = Boolean(row.querySelector('[data-e="new"]')?.checked);
      const lib = forceNew ? null : findLib(libInput?.value);
      if (lib) {
        // Unido a mano a un producto de la biblioteca: se vuelve a analizar con ese producto
        const L = learn(state);
        const weighed = /kg|kilo/i.test(String(lib.unit || ""));
        update(id, (m) => {
          const idx = m.data.items.findIndex((x) => x.id === row.dataset.item);
          if (idx < 0) return;
          const old = m.data.items[idx];
          const paidOrUnit = price > 0 ? price : null;
          const a = analyzeList([{ raw: lib.name, name: lib.name, qty: weighed ? null : lib.loose ? (rawQty || null) : qty, unit: "", ...(paidOrUnit ? { price: paidOrUnit } : {}) }], { products: L.products, rhythm: L.rhythm });
          const fresh = a.items[0];
          if (fresh) m.data.items[idx] = { ...fresh, id: old.id, productId: lib.id, linkedByHand: true };
          delete m.data.editing;
        });
        rerender();
        return;
      }
      update(id, (m) => {
        const it = m.data.items.find((x) => x.id === row.dataset.item);
        if (it && forceNew) { it.forceNew = true; it.productId = ""; it.weighed = false; for (const k of ["paid", "ppk", "versionId", "versionLabel", "askVersion", "told", "brand", "size", "suggestId"]) delete it[k]; }
        if (it && it.loose && (forceNew || (name && name !== it.name))) {
          for (const k of ["loose", "paid", "pieces", "upp", "piecesEstimated", "looseGuess"]) delete it[k];
        }
        if (it && it.loose) {
          // Suelto: el precio es lo pagado en total; cuántos es opcional
          const l = looseLine({ unitPrice: it.upp, paid: price, count: rawQty });
          if (l) Object.assign(it, { paid: l.paid, pieces: l.count, upp: l.unitPrice, qty: 1, price: l.paid, line: l.paid, piecesEstimated: l.estimated, writtenPrice: true });
          else if (price > 0) Object.assign(it, { paid: Math.round(price * 100) / 100, pieces: 0, qty: 1, price: Math.round(price * 100) / 100, line: Math.round(price * 100) / 100 });
          delete m.data.editing;
          return;
        }
        if (it) {
          if (name && name !== it.name) {
            for (const k of ["versionId", "versionLabel", "askVersion", "told", "brand", "size", "suggestId"]) delete it[k];
            const r = forceNew ? null : identify({ name, price }, state.products || []);
            it.name = r?.product?.name || r?.name || name; it.written = name; it.productId = r?.product?.id || "";
            if (r) Object.assign(it, { ...(r.version ? { versionId: r.version.id } : {}), ...(r.brand ? { brand: r.brand } : {}), ...(r.size ? { size: r.size } : {}), ...(r.label ? { versionLabel: r.label } : {}), ...(r.told ? { told: true } : {}), ...(r.suggest ? { suggestId: r.suggest.id } : {}) });
          }
          it.qty = qty;
          it.price = Math.round(price * 100) / 100;
          it.line = Math.round(it.price * qty * 100) / 100;
          if (it.price > 0) {
            it.writtenPrice = true;
            if (it.group === "sinprecio") { it.group = "falta"; it.reason = "Precio que escribiste (lo agrego a la biblioteca al guardar)"; }
          }
        }
        delete m.data.editing;
      });
      rerender();
    });
  });

  root.querySelectorAll("[data-bk-addmissing]").forEach((b) => b.addEventListener("click", () => {
    const L = learn(state);
    update(b.dataset.bkAddmissing, (m) => {
      const parsed = [...m.data.items.map((it) => ({ raw: it.written, name: it.written, qty: it.qty, unit: it.unit,
          ...(it.productId ? { productId: it.productId } : {}), ...(it.versionId ? { versionId: it.versionId } : {}), ...(it.brand ? { brand: it.brand } : {}), ...(it.size ? { size: it.size } : {}), ...(it.piecesIn ? { piecesIn: it.piecesIn } : {}),
          // Por peso, lo escrito es lo pagado (no el precio por kg)
          ...(it.loose ? { qty: it.pieces && !it.piecesEstimated ? it.pieces : null } : {}),
          ...((it.weighed || it.loose) && it.paid ? { price: it.paid } : it.writtenPrice && !it.weighed ? { price: it.price } : {}) })),
        ...m.data.missing.map((x) => ({ raw: x.name, name: x.name, qty: x.qty, unit: "" }))];
      const a = analyzeList(parsed, { products: L.products, rhythm: L.rhythm });
      m.data = { ...a, missing: [], off: [], ...(m.data.prefill ? { prefill: m.data.prefill } : {}), ...(m.data.brain ? { brain: m.data.brain } : {}) };
    });
    rerender();
  }));

  root.querySelectorAll("[data-bk-buy]").forEach((b) => b.addEventListener("click", () => {
    const msg = loadChat().find((x) => x.id === b.dataset.bkBuy);
    const box = root.querySelector(`#bkBuy_${CSS.escape(b.dataset.bkBuy)}`);
    if (!msg || !box) return;
    box.innerHTML = buyForm(msg, ctx);
    box.hidden = false;
    b.hidden = true;
    // Por peso: muestra al momento cuántos kg salen de lo pagado (o el precio real por kg)
    box.querySelectorAll(".bkLoose").forEach((row) => {
      const hint = row.querySelector("[data-loose-hint]");
      const upd = () => {
        const l = looseLine({ unitPrice: Number(row.dataset.upp) || 0, paid: row.querySelector('[data-f="paid"]').value, count: row.querySelector('[data-f="count"]').value });
        if (!hint) return;
        if (!l) { if (Number(row.querySelector('[data-f="paid"]').value) > 0) hint.textContent = "Sin precio por unidad todavía: pon también cuántos"; return; }
        hint.textContent = l.estimated
          ? `≈ ${l.count} a S/ ${l.unitPrice.toFixed(2)} c/u (estimado)`
          : `${l.count} · S/ ${l.paid} · S/ ${l.unitPrice.toFixed(2)} c/u${Math.abs(l.unitPrice - (Number(row.dataset.upp) || 0)) > 0.009 ? " (lo aprendo)" : ""}`;
      };
      row.querySelectorAll("input").forEach((x) => x.addEventListener("input", upd));
    });
    box.querySelectorAll(".bkWeighed:not(.bkLoose)").forEach((row) => {
      const hint = row.querySelector("[data-weigh-hint]");
      const upd = () => {
        const l = weighedLine({ pricePerKg: Number(row.dataset.ppk) || 0, paid: row.querySelector('[data-f="paid"]').value, kg: row.querySelector('[data-f="kg"]').value });
        if (!hint) return;
        if (!l) { if (Number(row.querySelector('[data-f="paid"]').value) > 0) hint.textContent = "Sin precio por kg todavía: pon también los kg"; return; }
        hint.textContent = l.estimated
          ? `≈ ${l.kg} kg a S/ ${l.pricePerKg}/kg (estimado)`
          : `${l.kg} kg · S/ ${l.paid} · S/ ${l.pricePerKg}/kg${Math.abs(l.pricePerKg - (Number(row.dataset.ppk) || 0)) > 0.009 ? " (lo aprendo)" : ""}`;
      };
      row.querySelectorAll("input").forEach((x) => x.addEventListener("input", upd));
      // Sin marcas ni tamaños, el precio del kilo cambia con la tienda
      const storeEl = box.querySelector('[data-f="store"]');
      const follow = () => {
        const it = msg.data.items.find((x) => x.id === row.dataset.item);
        const p = it?.productId ? (state.products || []).find((x) => x.id === it.productId) : null;
        if (!p || liveVersions(p).length || !(unitPriceAt(p, null, storeEl?.value || "") > 0)) return;
        row.dataset.ppk = unitPriceAt(p, null, storeEl?.value || "");
        upd();
      };
      storeEl?.addEventListener("change", follow);
      follow();
    });
    // Cuál versión es: sigue a la tienda y al precio hasta que se elige a mano
    const pickers = msg.data.items.map((it) => {
      const row = box.querySelector(`.bkFormItem[data-item="${CSS.escape(it.id)}"]`);
      const verBox = row?.querySelector("[data-ver]");
      if (!verBox) return null;
      const val = (f) => Number(row.querySelector(`[data-f="${f}"]`)?.value) || 0;
      const priceEl = row.querySelector('[data-f="price"]');
      let written = Boolean(it.writtenPrice);
      priceEl?.addEventListener("input", (e) => { if (e.isTrusted) written = true; });
      const w = wireVersionPicker(verBox, {
        products: () => state.products || [],
        getStore: () => box.querySelector('[data-f="store"]')?.value || "",
        getPack: () => (it.weighed ? val("paid") : val("price")),
        getPrice: () => (it.weighed ? (val("kg") ? val("paid") / val("kg") : 0) : it.loose ? (val("count") ? val("paid") / val("count") : 0) : written ? val("price") : 0),
        onPick: (v) => {
          const price = priceAt(v, box.querySelector('[data-f="store"]')?.value || "");
          if (!price) return;
          if (it.weighed) row.dataset.ppk = price;
          else if (it.loose) row.dataset.upp = price;
          else if (!written) priceEl.value = price;
          (priceEl || row.querySelector('[data-f="paid"]')).dispatchEvent(new Event("input", { bubbles: true }));
        },
      });
      row.querySelectorAll('[data-f="price"], [data-f="paid"], [data-f="kg"], [data-f="count"]').forEach((x) => x.addEventListener("change", w.refresh));
      return w;
    }).filter(Boolean);
    box.querySelector('[data-f="store"]')?.addEventListener("change", () => pickers.forEach((w) => w.refresh()));

    // 📍 "No es esta visita": la compra se guarda sin vincular (y sin la hora de la visita)
    box.querySelector("[data-visit-off]")?.addEventListener("click", () => {
      const chip = box.querySelector("[data-visit-chip]");
      if (chip) chip.remove();
      const tm = box.querySelector('[data-f="time"]');
      if (tm) tm.value = nowHM();
    });
    const finCb = box.querySelector('[data-f="finance"]');
    const finBox = box.querySelector("[data-fin-box]");
    finCb?.addEventListener("change", () => { if (finBox) finBox.hidden = !finCb.checked; });
    // La nota sigue a la tienda mientras no la escribas tú
    const noteEl = box.querySelector('[data-f="note"]');
    noteEl?.addEventListener("input", () => { noteEl.dataset.auto = "0"; });
    box.querySelector('[data-f="store"]')?.addEventListener("input", (e) => {
      if (noteEl && noteEl.dataset.auto === "1") { const st = e.target.value.trim(); noteEl.value = `${noteEl.dataset.base}${st ? ` · ${st}` : ""}`; }
    });
    pickers.forEach((w) => w.refresh()); // la tienda pudo venir de la visita
    const syncBuyer = () => {
      const fergis = box.querySelector(`input[name="bkBuyer_${CSS.escape(msg.id)}"]:checked`)?.value === "fergis";
      const acc = box.querySelector("[data-fin-acc]"); if (acc) acc.hidden = fergis;
      const fh = box.querySelector("[data-fin-fergis]"); if (fh) fh.hidden = !fergis;
    };
    box.querySelectorAll(`input[name="bkBuyer_${CSS.escape(msg.id)}"]`).forEach((r) => r.addEventListener("change", syncBuyer));
    syncBuyer();
    // Resumen en vivo de cómo queda en Finanzas
    const sumEl = box.querySelector("[data-fin-summary]");
    const liveAmount = (itemId) => {
      const row = box.querySelector(`.bkFormItem[data-item="${CSS.escape(itemId)}"]`);
      if (!row) return 0;
      if (row.classList.contains("bkLoose")) {
        const l = looseLine({ unitPrice: Number(row.dataset.upp) || 0, paid: row.querySelector('[data-f="paid"]')?.value, count: row.querySelector('[data-f="count"]')?.value });
        return l ? l.paid : 0;
      }
      if (row.classList.contains("bkWeighed")) return Number(row.querySelector('[data-f="paid"]')?.value) || 0;
      return (Number(row.querySelector('[data-f="qty"]')?.value) || 1) * (Number(row.querySelector('[data-f="price"]')?.value) || 0);
    };
    const refreshSplit = () => {
      if (!sumEl) return;
      const parts = new Map();
      let skipped = 0;
      box.querySelectorAll("[data-split]").forEach((sel) => {
        const a = liveAmount(sel.dataset.split);
        if (sel.value === SPLIT_SKIP) { skipped += a; return; }
        const k = sel.value === SPLIT_MAIN ? "🧺 Compra" : `➜ ${sel.value}`;
        parts.set(k, (parts.get(k) || 0) + a);
      });
      const txt = [...parts].filter(([, a]) => a > 0).map(([k, a]) => `${k} ${soles(a)}`).join(" · ");
      sumEl.textContent = `${parts.size > 1 || skipped ? `${parts.size} gasto${parts.size === 1 ? "" : "s"}: ` : ""}${txt}${skipped ? ` · ✅ ya anotado ${soles(skipped)}` : ""}`;
    };
    box.querySelectorAll("[data-split]").forEach((sel) => sel.addEventListener("change", refreshSplit));
    box.querySelectorAll(".bkFormItem input").forEach((inp) => inp.addEventListener("input", refreshSplit));
    refreshSplit();
    box.querySelector("[data-bk-save]")?.addEventListener("click", () => saveBuy(msg.id, box));
  }));
  // Si la IA entendió que ya compraste, el formulario de "Ya lo compré" se abre solo (una vez)
  {
    const pending = loadChat().filter((m) => m.type === "analysis" && m.data?.autoBuy && !m.data?.saved && !m.data?.autoOpened).pop();
    if (pending) {
      update(pending.id, (m) => { m.data.autoOpened = true; });
      root.querySelector(`[data-bk-buy="${CSS.escape(pending.id)}"]`)?.click();
    }
  }

  const saveBuy = (id, box) => {
    const msg = loadChat().find((x) => x.id === id);
    if (!msg) return;
    const off = new Set(msg.data.off || []);
    const buyer = box.querySelector(`input[name="bkBuyer_${CSS.escape(id)}"]:checked`)?.value || "";
    const store = box.querySelector('[data-f="store"]')?.value?.trim() || "";
    const date = box.querySelector('[data-f="date"]')?.value || todayISO();
    const sourceListId = `basket_${id}`;
    const items = [];
    const looseLearned = [];
    // El precio va a la versión comprada (y a esa tienda); sin versiones, al producto como siempre
    const learnBuy = (product, pick, price) => {
      const v = learnPurchase(product, {
        ...pick, price, store, date,
        prior: (state.shoppingHistory || []).filter((h) => (h.items || []).some((x) => x.productId === product.id && !x.versionId)).length,
      });
      return v ? { versionId: v.id, versionLabel: versionLabel(v) } : {};
    };
    // «Trae 5 piezas»: se recuerda en el producto y cuántas entraron queda en la compra
    const learnPieces = (product, chosen, ver, { packs = 1, grams = 0 } = {}) => {
      if (!product || chosen.piecesIn === undefined) return {};
      if (chosen.piecesIn || !grams) setPieces(product, chosen.piecesIn, { versionId: ver.versionId, grams });
      return chosen.piecesIn ? { units: Math.round(chosen.piecesIn * packs * 100) / 100 } : {};
    };
    const productFor = (it, pick) => (state.products || []).find((p) => p.id === (pick.productId || it.productId)) || null;
    for (const it of msg.data.items.filter((x) => !off.has(x.id))) {
      const row = box.querySelector(`.bkFormItem[data-item="${CSS.escape(it.id)}"]`);
      let pick = readVersionPicker(row?.querySelector("[data-ver]"));
      const chosen = pick;
      if (it.loose) {
        // Suelto: lo pagado es el total; con cuántos también aprende el precio real de uno
        const product = productFor(it, pick) || matchProduct(it.name, state.products || []);
        const line = looseLine({
          unitPrice: priceAt(findVersion(product, pick.versionId), store) || Number(product?.price) || it.upp,
          paid: row?.querySelector('[data-f="paid"]')?.value,
          count: row?.querySelector('[data-f="count"]')?.value,
        });
        if (!line) {
          if (Number(row?.querySelector('[data-f="paid"]')?.value) > 0) {
            ctx.toast?.(`Pon también cuántos ${product?.name || it.name}: aún no sé el precio de uno.`);
            return;
          }
          continue;
        }
        const ver = product ? learnBuy(product, pick, line.estimated ? 0 : line.unitPrice) : {};
        // Se anotó el total de varios: la biblioteca lo recuerda como suelto y no pisa el precio de uno
        if (product && !product.loose && it.looseGuess) {
          product.loose = true;
          if (!/kg|kilo/i.test(String(product.unit || ""))) product.unit = "u";
          looseLearned.push(`${product.name} (S/ ${Number(product.price).toFixed(2)} c/u)`);
        }
        items.push({
          id: ctx.uid("i"), srcId: it.id, name: product?.name || it.name, ...ver, bought: true, ...looseHistoryFields(line),
          productId: product?.id || "", category: groupOfItem({ productId: product?.id, name: product?.name || it.name, category: it.category }, state.products || []), essential: Boolean(product?.essential), unit: "u", sourceListId,
        });
        continue;
      }
      if (it.weighed) {
        // Por peso: basta con lo pagado; con los kg también aprende el precio real por kg
        const product = productFor(it, pick) || matchProduct(it.name, state.products || []);
        const line = weighedLine({
          pricePerKg: unitPriceAt(product, findVersion(product, pick.versionId), store) || it.price,
          paid: row?.querySelector('[data-f="paid"]')?.value,
          kg: row?.querySelector('[data-f="kg"]')?.value,
        });
        if (!line) {
          if (Number(row?.querySelector('[data-f="paid"]')?.value) > 0) {
            ctx.toast?.(`Pon también los kg de ${product?.name || it.name}: aún no sé su precio por kg.`);
            return;
          }
          continue;
        }
        const ver = product ? learnBuy(product, pick, line.estimated ? 0 : line.pricePerKg) : {};
        items.push({
          id: ctx.uid("i"), srcId: it.id, name: product?.name || it.name, ...ver, ...learnPieces(product, chosen, ver, { grams: line.kg * 1000 }), bought: true, ...weighedHistoryFields(line),
          productId: product?.id || "", category: groupOfItem({ productId: product?.id, name: product?.name || it.name, category: it.category }, state.products || []), essential: Boolean(product?.essential), sourceListId,
        });
        continue;
      }
      const qty = Math.max(0.01, Number(row?.querySelector('[data-f="qty"]')?.value) || it.qty || 1);
      const price = Math.max(0, Number(row?.querySelector('[data-f="price"]')?.value) || 0);
      // La biblioteca aprende el precio real (o el producto nuevo)
      const typedName = row?.querySelector('[data-f="name"]')?.value?.trim() || it.name;
      const renamed = typedName !== it.name;
      let product = null;
      let newName = typedName;
      if (!renamed && (pick.productId || it.productId)) product = productFor(it, pick);
      else if (!it.forceNew) {
        // Otro nombre escrito a mano: se vuelve a mirar qué producto y cuál versión es
        const r = identify({ name: typedName, price }, state.products || [], { store });
        product = r.product;
        if (renamed && r.version) pick = { versionId: r.version.id };
        else if (renamed && (r.brand || r.size)) pick = { brand: r.brand, size: r.size };
        else if (pick.versionId && product?.id !== it.productId) pick = {};
        if (!product && !r.suggest) newName = r.name;
      }
      if (!product && price > 0) {
        // Producto nuevo: entra a la biblioteca ya en su grupo (Bebidas, Frutas, Pollo…)
        product = enrichProductData({ id: ctx.uid("p"), name: newName, price, category: it.category || classifyProductName(newName) || "", history: [], store });
        if (!Array.isArray(state.products)) state.products = [];
        state.products.push(product);
      }
      const ver = product ? learnBuy(product, pick, price) : {};
      items.push({
        id: ctx.uid("i"), srcId: it.id, name: product?.name || typedName, ...ver, ...learnPieces(product, chosen, ver, { packs: qty }), price, qty, bought: true,
        productId: product?.id || "", category: groupOfItem({ productId: product?.id, name: product?.name || typedName, category: it.category }, state.products || []), essential: Boolean(product?.essential), unit: it.unit || "", sourceListId,
      });
    }
    if (!items.length) { ctx.toast?.("No hay nada marcado para guardar."); return; }
    // 🛡️ Rutinas marcadas a mano en esta compra
    for (const x of items) {
      const cb = box.querySelector(`[data-rt-item="${CSS.escape(x.srcId || "")}"]`);
      if (!cb) continue;
      const prod = x.productId ? (state.products || []).find((p) => p.id === x.productId) : null;
      if (!prod) continue;
      if (cb.checked) {
        const days = (DAY_OPTS.find((o) => o.id === box.querySelector(`[data-rt-days="${CSS.escape(x.srcId)}"]`)?.value) || DAY_OPTS[0]).days;
        const qty = Number(x.weight_g) > 0 ? 1 : Math.max(1, Math.round(Number(x.qty) || 1));
        prod.routine = { qty: prod.routine?.qty || qty, days, label: prod.routine?.label || "" };
        if (/gusto|premio|premium/.test(String(prod.tier || ""))) prod.tier = "base_diario";
      } else if (prod.routine) {
        delete prod.routine;
      }
    }
    // 📆 Compra de la semana: aprende lo que quitó y las cantidades que cambió
    if (msg.data.weekly) {
      const bought = new Map(items.map((x) => [x.srcId, Number(x.pieces) || (Number(x.weight_g) > 0 ? x.weight_g / 1000 : Number(x.qty) || 0)]));
      saveEaten(learnFromList(loadEaten(), Object.entries(msg.data.weekly).map(([itemId, w]) => ({ ...w, off: !bought.has(itemId), boughtQty: bought.get(itemId) }))));
    }
    const total = Math.round(items.reduce((s, it) => s + it.price * it.qty, 0) * 100) / 100;
    const byCategory = {};
    for (const it of items) { const c = it.category || "Other"; byCategory[c] = Math.round(((byCategory[c] || 0) + it.price * it.qty) * 100) / 100; }
    if (!Array.isArray(state.shoppingHistory)) state.shoppingHistory = [];
    state.shoppingHistory.unshift({ id: ctx.uid("sh"), date, store, notes: "La Canasta", sourceListId, buyer, items, totals: { total, itemsCount: items.length, byCategory } });
    // 📍 Vincular con la visita a la tienda (la elegida, o la de ese día con ese nombre)
    try {
      const chosen = box.querySelector('[data-f="visit"]')?.value || "";
      let linked = null;
      updateAgenda((d) => { linked = linkPurchase(d, { visitId: chosen, date, store: chosen ? "" : store, purchaseId: sourceListId }); });
      if (linked) state.shoppingHistory[0].visitId = linked.id;
      const ui = loadJson(UI_KEY, {}); if (ui.visitPick) { delete ui.visitPick; saveJson(UI_KEY, ui); }
    } catch (_e) { /* sin Mi Día: la compra se guarda igual */ }
    // 📝 Lo comprado sale de "Lo que falta"
    const mf = removeBought(loadMissing(), items, state.products || []);
    if (mf.removed.length) saveMissing(mf.list);
    const wantFinance = Boolean(box.querySelector('[data-f="finance"]')?.checked);
    if (box.querySelector('[data-f="finance"]')) saveJson(FIN_KEY, { ...(loadJson(FIN_KEY, {}) || {}), off: !wantFinance });
    if (wantFinance && typeof ctx.recordFinance === "function") {
      const accountId = box.querySelector('[data-f="account"]')?.value || "";
      const category = box.querySelector('[data-f="category"]')?.value || "";
      const reason = box.querySelector('[data-f="reason"]')?.value || "planificado";
      const time = box.querySelector('[data-f="time"]')?.value || nowHM();
      const note = box.querySelector('[data-f="note"]')?.value?.trim() || purchaseNote(items, store);
      const when = new Date(`${date}T${time}:00`);
      if (buyer !== "fergis") rememberAccount("market", accountId);
      saveJson(FIN_KEY, { ...(loadJson(FIN_KEY, {}) || {}), category, reason, off: false });
      // Por partes: con la compra, aparte por categoría, o ya anotado (no se suma)
      const choices = {};
      box.querySelectorAll("[data-split]").forEach((sel) => { choices[sel.dataset.split] = sel.value; });
      const finItems = items.map((x) => ({ ...x, id: x.srcId || x.id }));
      const noteAuto = box.querySelector('[data-f="note"]')?.dataset.auto === "1";
      const mainItems = finItems.filter((x) => (choices[x.id] || SPLIT_MAIN) === SPLIT_MAIN);
      const groups = buildFinanceGroups(finItems, choices, { mainCategory: category, store, mainNote: noteAuto ? namesNote(mainItems, store) : note });
      const dateISO = Number.isFinite(when.getTime()) ? when.toISOString() : new Date().toISOString();
      for (const g of groups) {
        ctx.recordFinance({
          sourceListId: g.key === "main" ? sourceListId : `${sourceListId}__${g.key}`,
          accountId, amount: g.amount, store, category: g.category, reason, note: g.note, dateISO,
          byFergis: buyer === "fergis",
        });
      }
      saveJson(SPLIT_KEY, rememberChoices(loadJson(SPLIT_KEY, {}) || {}, finItems, choices));
      const hist = state.shoppingHistory.find((h) => h.sourceListId === sourceListId);
      if (hist) hist.financeParts = groups.map((g) => ({ key: g.key, category: g.category, amount: g.amount }));
    }
    update(id, (m) => { m.data.saved = true; m.data.savedTotal = total; m.data.savedBuyer = buyer; m.data.savedStore = store; });
    const L = learn(state);
    const extra = L.minimum.total ? ` El mínimo semanal ahora es ${soles(L.minimum.total)}.` : "";
    const mfText = mf.removed.length ? ` Taché de “Lo que falta”: ${mf.removed.join(", ")}.` : "";
    push({ role: "carl", type: "text", text: `Listo, guardé la compra (${soles(total)}). Con esto ya conozco mejor su ritmo.${extra}${mfText}` });
    ctx.persist();
    ctx.toast?.(looseLearned.length ? `🧺 Compra guardada · 🥖 Anoté el total, no el precio de uno: ${looseLearned.join(", ")} quedan como sueltos en la biblioteca` : "🧺 Compra guardada");
    rerender();
  };
}

function visitCss() {
  return `.bkVisits{border-left:4px solid #16a34a}
  .bkVisit{display:flex;align-items:center;gap:6px;padding:6px 0;border-top:1px solid rgba(100,116,139,.15)}
  .bkVisitMain{display:flex;flex-direction:column;flex:1;min-width:0}
  .bkVisitLinks{padding:0 0 6px}
  .bkVisitMov{display:flex;align-items:center;gap:6px;padding:4px 0 4px 8px;border-left:2px solid rgba(22,163,74,.35);margin:3px 0}
  .bkVisitMovTxt{flex:1;min-width:0;font-size:13px;overflow-wrap:anywhere}
  .bkVisitMore summary{cursor:pointer;padding:2px 0}
  .bkMiniBtn.bkMiniBtnOn{background:#16a34a;color:#fff;border-color:#16a34a}
  .bkVisitChip{background:rgba(22,163,74,.1);border-radius:10px;padding:6px 8px;font-size:13px;justify-content:space-between}`;
}

function css() {
  return `<style id="bkStyles">
  ${visitCss()}
  .bkWrap { display:flex; flex-direction:column; gap:10px; }
  .bkHead { display:flex; align-items:center; gap:10px; }
  .bkBack { background:rgba(255,255,255,.06); border:1px solid rgba(255,255,255,.1); color:inherit; border-radius:10px; width:36px; height:36px; font-size:18px; cursor:pointer; }
  .bkTitle { font-size:18px; font-weight:800; }
  .bkSub { font-size:12px; opacity:.65; }
  .bkFinBox { border-left:2px solid rgba(124,92,255,.4); padding-left:8px; margin:4px 0 8px; display:grid; gap:6px; }
  .bkFinBox .bkFormRow > span { min-width:70px; font-size:12px; opacity:.8; }
  .bkEditBtn { background:none; border:none; cursor:pointer; font-size:14px; padding:2px 4px; opacity:.75; }
  .bkItem.bkItemEdit { display:grid; grid-template-columns: 1fr 56px 70px auto auto; gap:6px; align-items:center; cursor:default; }
  .bkRtBox { margin-top:6px; font-size:12.5px; }
  .bkRtBox > summary { cursor:pointer; font-weight:700; }
  .bkRtAdd { margin-top:10px; padding-top:8px; border-top:1px solid rgba(255,255,255,.08); display:grid; gap:6px; }
  .bkPendGroups { margin-top:8px; padding:8px; border:1px dashed rgba(251,191,36,.5); border-radius:10px; }
  .bkSplitBox { margin-top:6px; font-size:12.5px; border-top:1px solid rgba(255,255,255,.08); padding-top:8px; }
  .bkSplitTitle { font-weight:700; }
  .bkSplitSum { opacity:.8; font-size:12px; margin:2px 0 4px; }
  .bkSplitRow { display:grid; grid-template-columns: 1fr 1fr; gap:6px; align-items:center; padding:4px 0; }
  .bkSplitName { font-size:12px; }
  .bkDupHint { grid-column:1 / -1; font-size:11px; color:#fbbf24; }
  .bkLibPick { grid-column: 1 / -1; display:flex; flex-wrap:wrap; gap:6px; align-items:center; font-size:12px; }
  .bkLibPick .bkInput { flex:1; min-width:140px; }
  .bkPay { background:rgba(124,92,255,.07); border:1px solid rgba(124,92,255,.3); border-radius:14px; padding:10px 12px; margin-bottom:8px; }
  .bkPay > summary { cursor:pointer; font-weight:700; font-size:14px; }
  .bkPayLine { display:flex; justify-content:space-between; font-size:13px; padding:4px 0; }
  .bkPayTotal { border-top:1px solid rgba(255,255,255,.1); margin-top:2px; padding-top:6px; }
  .bkPayRow { display:grid; grid-template-columns:1fr auto auto; gap:8px; align-items:center; font-size:12.5px; padding:4px 0 4px 10px; opacity:.95; }
  .bkPayLater { opacity:.6; }
  .bkPayDay { opacity:.6; font-size:11px; }
  .bkPayAmt { font-weight:600; }
  .bkMiniBtn { font-size:11px; padding:3px 8px; border-radius:8px; border:1px solid rgba(255,255,255,.18); background:rgba(255,255,255,.06); color:inherit; cursor:pointer; }
  .bkPayLaterBox { margin-top:6px; font-size:12px; }
  .bkPayLaterBox > summary { cursor:pointer; opacity:.75; }
  .bkDash { background:rgba(255,255,255,.03); border:1px solid rgba(255,255,255,.08); border-radius:14px; padding:10px 12px; }
  .bkDash > summary { cursor:pointer; font-weight:700; font-size:14px; }
  .bkTiles { display:grid; grid-template-columns:repeat(3, minmax(0,1fr)); gap:8px; margin:10px 0; }
  .bkTile { background:rgba(255,255,255,.04); border-radius:12px; padding:9px 10px; }
  .bkTileVal { font-size:17px; font-weight:800; color:#f1f5f9; }
  .bkTileLbl { font-size:11px; opacity:.75; margin-top:2px; }
  .bkTileSub { font-size:10.5px; opacity:.55; margin-top:2px; }
  @media (max-width: 420px) { .bkTileVal { font-size:15px; } }
  .bkCard { background:rgba(255,255,255,.03); border-radius:12px; padding:10px; margin-top:8px; }
  .bkCardTitle { font-size:12.5px; font-weight:700; opacity:.85; margin-bottom:6px; }
  .bkSvg { width:100%; height:auto; display:block; }
  .bkGrid { stroke:rgba(255,255,255,.07); stroke-width:1; }
  .bkAxis { fill:rgba(226,232,240,.55); font-size:9px; }
  .bkBarFill { fill:#8b5cf6; }
  .bkBarNow { fill:#a78bfa; stroke:#ede9fe; stroke-width:1.5; }
  .bkBar { cursor:pointer; }
  .bkBar.bkSel rect:nth-child(2) { stroke:#fff; stroke-width:2; }
  .bkMinLine { stroke:#fbbf24; stroke-width:2; stroke-dasharray:5 4; }
  .bkMinText { fill:#fbbf24; font-size:9.5px; font-weight:700; }
  .bkTip { font-size:12px; opacity:.75; margin-top:4px; min-height:16px; }
  .bkHRow { display:grid; grid-template-columns: 92px 1fr auto; gap:8px; align-items:center; margin:5px 0; cursor:pointer; font-size:12px; }
  .bkHLabel { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; opacity:.85; }
  .bkHTrack, .bkDueTrack { height:8px; background:rgba(255,255,255,.07); border-radius:6px; overflow:hidden; }
  .bkHFill { height:100%; background:#8b5cf6; border-radius:6px; }
  .bkHVal { font-variant-numeric: tabular-nums; opacity:.85; }
  .bkDue { margin:7px 0; cursor:pointer; }
  .bkDueTop { display:flex; justify-content:space-between; gap:8px; font-size:12.5px; }
  .bkDueName { font-weight:600; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .bkDueWhen { white-space:nowrap; opacity:.85; }
  .bkDueFill { height:100%; background:#8b5cf6; border-radius:6px; }
  .bkDueFillNow { background:#fbbf24; }
  .bkDueMeta { font-size:10.5px; opacity:.55; margin-top:2px; }
  .bkEmpty { font-size:12px; opacity:.65; padding:4px 0; }
  .bkLog { display:flex; flex-direction:column; gap:8px; min-height:120px; }
  .bkMsg { display:flex; flex-direction:column; gap:6px; }
  .bkMsgUser { align-items:flex-end; }
  .bkBubble { max-width:88%; padding:9px 12px; border-radius:14px; font-size:13.5px; line-height:1.45; background:rgba(255,255,255,.06); }
  .bkMsgUser .bkBubble { background:rgba(124,92,255,.28); }
  .bkCardMsg { background:rgba(255,255,255,.04); border:1px solid rgba(255,255,255,.08); border-radius:14px; padding:10px; }
  .bkGroup { margin-bottom:8px; }
  .bkGroupTitle { font-size:12.5px; font-weight:700; margin:4px 0; }
  .bkCount { font-size:10.5px; padding:1px 7px; border-radius:99px; background:rgba(124,92,255,.22); }
  .bkGroupHint { font-size:11px; opacity:.6; margin-bottom:4px; }
  .bkItem { display:flex; gap:8px; align-items:flex-start; padding:7px 4px; border-bottom:1px solid rgba(255,255,255,.05); cursor:pointer; }
  .bkItem input { margin-top:3px; width:17px; height:17px; accent-color:#8b5cf6; flex:none; }
  .bkItem.bkItemEdit input.bkInput { width:auto; height:auto; margin-top:0; }
  .bkItem.bkItemEdit .bkChip input { width:16px; height:16px; margin-top:0; }
  .bkItemMain { flex:1; min-width:0; }
  .bkItemName { font-size:13.5px; font-weight:600; }
  .bkQty { font-weight:500; opacity:.7; }
  .bkItemWhy { font-size:11px; opacity:.6; }
  .bkItemPrice { font-size:13px; font-variant-numeric: tabular-nums; white-space:nowrap; }
  .bkItemOff { opacity:.45; }
  .bkItemOff .bkItemName { text-decoration: line-through; }
  .bkHave { font:inherit; font-size:12px; font-weight:600; color:#86efac; background:rgba(74,222,128,.1); border:1px solid rgba(74,222,128,.35); border-radius:9px; padding:5px 10px; min-height:32px; white-space:nowrap; cursor:pointer; }
  .bkDueMeta:has(.bkHave) { display:flex; align-items:center; justify-content:space-between; gap:8px; margin-top:5px; }
  .bkHaveRow { display:flex; align-items:center; justify-content:space-between; gap:8px; margin:5px 0; }
  .bkHaveList { margin-top:10px; font-size:13px; } .bkHaveList summary { cursor:pointer; padding:6px 0; }
  .bkMissing { background:rgba(251,191,36,.08); border-radius:10px; padding:8px 10px; margin:6px 0; font-size:12.5px; }
  .bkMissRow { margin:2px 0; }
  .bkSave { font-size:12px; color:#fde68a; margin:6px 0; }
  .bkTotalRow { display:flex; justify-content:space-between; font-size:14px; padding:8px 4px 4px; border-top:1px solid rgba(255,255,255,.08); }
  .bkActions { display:flex; gap:8px; margin-top:6px; }
  .bkBtn { padding:9px 12px; border-radius:10px; border:1px solid rgba(255,255,255,.12); background:rgba(255,255,255,.06); color:inherit; font-weight:600; font-size:13px; cursor:pointer; }
  .bkBtnPrimary { background:#7c5cff; border-color:#7c5cff; color:#fff; flex:1; }
  .bkSaved { font-size:13px; color:#86efac; padding-top:6px; }
  .bkBuyForm { margin-top:8px; display:flex; flex-direction:column; gap:7px; }
  .bkFormRow { display:flex; gap:8px; align-items:center; flex-wrap:wrap; font-size:12.5px; }
  .bkFormHint { font-size:11px; opacity:.6; }
  .bkFormItem { display:grid; grid-template-columns: 1fr 64px 76px; gap:6px; align-items:center; font-size:12.5px; }
  ${VERSION_CSS}
  .bkWeighHint { grid-column: 1 / -1; font-size:11px; opacity:.7; margin-top:-2px; }
  .bkFormName { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .bkInput { background:rgba(255,255,255,.06); border:1px solid rgba(255,255,255,.12); color:inherit; border-radius:8px; padding:7px 8px; font-size:13px; min-width:0; flex:1; }
  .bkNum { text-align:right; }
  .bkChip { display:inline-flex; gap:4px; align-items:center; padding:4px 10px; border-radius:99px; background:rgba(255,255,255,.06); }
  .bkMfList { display:flex; flex-direction:column; gap:4px; margin:8px 0 4px; }
  .bkMf { display:flex; align-items:center; gap:6px; }
  .bkMfName { flex:1; text-align:left; background:none; border:0; color:inherit; font:inherit; padding:6px 2px; cursor:pointer; }
  .bkMfGot .bkMfName { text-decoration:line-through; opacity:.5; }
  .bkQuick { display:flex; gap:6px; flex-wrap:wrap; }
  .bkChipBtn { padding:6px 10px; border-radius:99px; border:1px solid rgba(255,255,255,.12); background:rgba(255,255,255,.04); color:inherit; font-size:12px; cursor:pointer; }
  .bkComposer { display:flex; gap:8px; align-items:flex-end; position:sticky; bottom:84px; z-index:5; background:#0f0d1a; padding:8px; border-radius:14px; border:1px solid rgba(255,255,255,.1); box-shadow:0 -8px 18px rgba(0,0,0,.35); }
  .bkTextarea { flex:1; resize:vertical; min-height:44px; max-height:220px; background:rgba(255,255,255,.05); border:1px solid rgba(255,255,255,.1); color:inherit; border-radius:10px; padding:9px 10px; font-size:14px; font-family:inherit; }
  .bkSend { width:44px; height:44px; border-radius:12px; border:none; background:#7c5cff; color:#fff; font-size:18px; cursor:pointer; }
  .bkTyping { font-size:12px; opacity:.6; }
  .bkTabs { display:flex; gap:6px; }
  .bkRoutineLine { font-size:12px; color:#a7f3d0; margin:4px 0; }
  .bkRoutineRow { display:grid; grid-template-columns: 1fr 52px 70px 1fr; gap:6px; margin:6px 0; }
  @media (max-width: 420px) { .bkRoutineRow { grid-template-columns: 1fr 48px 64px; } .bkRoutineRow select { grid-column: 1 / -1; } }
  .bkChipHot { background:rgba(251,191,36,.14); border-color:rgba(251,191,36,.4); color:#fde68a; font-weight:700; }
  .bkRunNums { display:grid; grid-template-columns:1fr 1fr; gap:8px; margin-bottom:8px; }
  .bkNeg { color:#fca5a5 !important; }
  .bkSplit { height:10px; border-radius:6px; background:#8b5cf6; overflow:hidden; margin:4px 0 6px; }
  .bkSplitHome { height:100%; background:rgba(255,255,255,.22); }
  .bkMarkTrack { position:relative; overflow:visible; }
  .bkMark { position:absolute; top:-3px; width:3px; height:14px; background:#fbbf24; border-radius:2px; transform:translateX(-1px); }
  .bkInsight { font-size:12px; color:#fde68a; margin-top:5px; line-height:1.4; }
  .bkMeals { display:flex; flex-wrap:wrap; gap:6px; margin:6px 0; }
  .bkMeal { padding:6px 10px; border-radius:99px; border:1px solid rgba(255,255,255,.12); background:rgba(255,255,255,.04); color:inherit; font-size:12px; cursor:pointer; }
  .bkMealOn { background:rgba(124,92,255,.3); border-color:#8b5cf6; color:#fff; }
  .bkAmount { max-width:96px; font-size:16px; font-weight:700; }
  .bkImpact { background:rgba(255,255,255,.03); border-radius:10px; padding:8px 10px; margin:6px 0; display:flex; flex-direction:column; gap:4px; }
  .bkVerdict { font-weight:800; font-size:15px; }
  .bkStOk { color:#86efac; } .bkStWarn { color:#fde68a; } .bkStBad { color:#fca5a5; }
  .bkImpRow { display:flex; justify-content:space-between; gap:8px; font-size:12.5px; }
  .bkSavedNeutral { color:#e2e8f0; }
  .bkTab { flex:1; padding:8px 10px; border-radius:10px; border:1px solid rgba(255,255,255,.1); background:rgba(255,255,255,.03); color:inherit; font-size:12.5px; font-weight:600; cursor:pointer; opacity:.7; }
  .bkTabOn { background:rgba(124,92,255,.25); color:#c4b5fd; opacity:1; }
  .bkHint { font-size:12px; opacity:.7; }
  .bkPurchase { background:rgba(255,255,255,.04); border:1px solid rgba(255,255,255,.08); border-radius:12px; padding:10px; }
  .bkPTop { display:flex; justify-content:space-between; gap:8px; font-size:13px; }
  .bkPItems { font-size:12px; opacity:.7; margin:4px 0 6px; line-height:1.4; }
  .bkBuyerChip { font-size:11px; padding:1px 8px; border-radius:99px; background:rgba(124,92,255,.22); }
  .bkBuyerNone { background:rgba(251,191,36,.15); color:#fde68a; }
  .bkPriceCell { display:flex; gap:4px; align-items:center; }
  .bkX { border:none; background:rgba(255,255,255,.06); color:inherit; border-radius:8px; width:28px; height:30px; cursor:pointer; flex:none; }
  .bkFormItem.bkEdItem { grid-template-columns: 1fr 60px 112px; }
  </style>`;
}
