/**
 * coach-ui.js — Pestaña 🧭 Carl (coach de dinero) en Finanzas
 * MemoryCarl · Finanzas
 *
 * Tres vistas: Hoy (Carl te habla), De dónde sale y a dónde va, y Cuadrar.
 * Lo que decide Carl se guarda en state.financeMeta.coach (se sincroniza con Finanzas);
 * el saludo del día y el chat, en localStorage.
 */

import {
  buildCoachModel, buildFlow, buildCoachDigest, ruleMessage, coachDailyMessage, coachChat,
  estimateUnrecordedSplit, matchItem, normalizeCoachMeta, niceDate, niceDay, effectiveDue, COACH_MODEL, isSpendableAccount, isSavingsAccount, parseQuickSpends, quickCategory,
} from "./coach.js?v=9";
import { getClaudeSettings } from "../services/claudeClient.js";
import { recordUsage } from "../services/tokenUsage.js";

// v2: los saludos guardados antes decían «José»
const DAILY_KEY = "memorycarl_coach_daily_v3";
const CHAT_KEY = "memorycarl_coach_chat_v1";
const ui = { closeMsg: "", view: "hoy", busyDaily: false, dailyTried: "", chatBusy: false, chatError: "", dailyError: "", showWhy: false, flowOffset: 0, cuadreMsg: "", draft: "" };

const g = () => (typeof globalThis !== "undefined" ? globalThis : {});
const esc = (s) => String(s ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#039;");
const fmt = (n) => `S/ ${Math.round(Number(n) || 0).toLocaleString("es-PE")}`;
const loadJson = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || "null") ?? d; } catch { return d; } };
const saveJson = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
const rerender = () => { try { g().view?.(); } catch {} };
const newId = (p) => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

function localKey(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function monthKeyShift(offset) {
  const d = new Date();
  const x = new Date(d.getFullYear(), d.getMonth() + offset, 1);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}`;
}

// ─── Datos ───────────────────────────────────────────────────────────────────

function coachMeta() {
  return normalizeCoachMeta(g().state?.financeMeta?.coach);
}
function saveCoach(next) {
  const st = g().state;
  if (!st) return;
  st.financeMeta = { ...(st.financeMeta || {}), coach: { ...(st.financeMeta?.coach || {}), ...next } };
  try { g().persist?.(); } catch {}
}

function movements() {
  const st = g().state || {};
  const list = g().FINANCE?.state?.movements || st.financeLedger || [];
  const fergisAcc = new Set((st.financeAccounts || []).filter((a) => /fergis/i.test(String(a.name || ""))).map((a) => a.id));
  return fergisAcc.size ? list.map((m) => (m && fergisAcc.has(m.accountId) && !m.paidBy ? { ...m, paidBy: "fergis" } : m)) : list;
}

function missionItems() {
  const fn = g().financeMissionControlModel;
  if (typeof fn !== "function") return [];
  const out = [];
  for (const off of [0, 1]) {
    try { out.push(...(fn(monthKeyShift(off)).items || [])); } catch {}
  }
  // Mission Control también muestra lo atrasado del mes anterior
  try { out.push(...(fn(monthKeyShift(-1)).items || []).filter((i) => i.status !== "paid")); } catch {}
  return out;
}

function currentModel() {
  const st = g().state || {};
  try { g().financeRecomputeBalances?.(); } catch {}
  const items = missionItems();
  const model = buildCoachModel({
    movements: movements(), accounts: st.financeAccounts || [], plans: st.financeMeta?.quincenaPlans || {},
    items, coach: st.financeMeta?.coach, today: new Date(),
  });
  return { model, items };
}

function currentFlow(offset = 0) {
  const st = g().state || {};
  return buildFlow({ movements: movements(), plans: st.financeMeta?.quincenaPlans || {}, coach: st.financeMeta?.coach, monthKey: monthKeyShift(offset) });
}

// ─── IA ──────────────────────────────────────────────────────────────────────

function dailySig(model) {
  const d = model.day || { items: [] };
  return `${d.items.map((i) => `${i.id}${i.done ? "+" : ""}${i.payer[0]}`).join(",")}|${model.savings?.today || 0}|${model.overdue.length}|${model.unrecordedPending.length}|${model.today?.given || 0}|${(model.facts || []).length}`;
}

function maybeDaily(model, force = false) {
  if (ui.busyDaily) return;
  const key = getClaudeSettings().apiKey;
  if (!key) return;
  const saved = loadJson(DAILY_KEY, null);
  const sig = dailySig(model);
  if (!force && saved && saved.date === model.todayKey && saved.sig === sig) return;
  if (!force && ui.dailyTried === `${model.todayKey}|${sig}`) return;
  ui.dailyTried = `${model.todayKey}|${sig}`;
  ui.busyDaily = true;
  ui.dailyError = "";
  coachDailyMessage({
    digest: buildCoachDigest(model, currentFlow(0)), apiKey: key,
    onUsage: (usage) => recordUsage({ kind: "coach", model: COACH_MODEL, usage }),
  }).then((text) => saveJson(DAILY_KEY, { date: model.todayKey, sig, text, at: Date.now() }))
    .catch((e) => { ui.dailyError = e?.message || "Carl no pudo hablar ahora"; })
    .finally(() => { ui.busyDaily = false; rerender(); });
}

// ─── Acciones ────────────────────────────────────────────────────────────────

function applyActions(actions, items, model) {
  const applied = [];
  const meta = coachMeta();
  for (const a of actions) {
    if (a.type === "postpone") {
      const item = matchItem(items, a.item);
      if (!item) { applied.push({ label: `No encontré «${a.item}» entre tus pagos pendientes` }); continue; }
      const prev = meta.postponed[item.id] || null;
      meta.postponed = { ...meta.postponed, [item.id]: a.date };
      applied.push({ label: `${item.name}: lo pagas el ${niceDate(a.date)}`, undo: { type: "postpone", id: item.id, prev } });
    } else if (a.type === "extra") {
      const x = { id: newId("ex"), person: a.person, amount: a.amount, date: a.date || model.todayKey, note: a.note || "" };
      meta.extras = [...meta.extras, x].slice(-60);
      applied.push({ label: `Extra de ${a.person === "fergis" ? "Fergis" : "ti"}: ${fmt(a.amount)} el ${niceDate(x.date)}`, undo: { type: "extra", id: x.id } });
    } else if (a.type === "received") {
      const acc = pickCashAccount(model);
      if (!acc) { applied.push({ label: "No tienes cuentas para anotar lo que te pasaron" }); continue; }
      const fromFergis = a.person === "fergis";
      const d = new Date();
      const date = `${model.todayKey}T${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:00`;
      const entry = g().addFinanceEntry?.({
        type: "income", amount: a.amount, accountId: acc.id, category: fromFergis ? "De Fergis" : "Ingreso",
        note: `${fromFergis ? "Me pasó Fergis" : "Recibí"}${a.note ? ` · ${a.note}` : ""}`, date, paidBy: fromFergis ? "fergis" : "me",
      });
      applied.push({ label: `Anoté ${fmt(a.amount)} ${fromFergis ? "que te pasó Fergis" : "que recibiste"} en ${acc.name || "tu cuenta"}`, undo: entry?.id ? { type: "entry", id: entry.id } : null });
    } else if (a.type === "today") {
      const day = meta.day && meta.day.date === model.todayKey ? meta.day : { date: model.todayKey, items: [] };
      const added = [];
      for (const it of a.items) {
        const same = day.items.find((x) => x.label.toLowerCase() === it.label.toLowerCase());
        if (same) { same.payer = it.payer; if (it.amount) same.amount = it.amount; continue; }
        const x = { id: newId("hd"), label: it.label, amount: it.amount || null, payer: it.payer, done: false, addedAt: Date.now() };
        day.items.push(x);
        added.push(x);
      }
      meta.day = { date: day.date, items: day.items.slice(0, 20) };
      applied.push({ label: `Para hoy: ${a.items.map((i) => `${i.label.toLowerCase()}${i.payer === "fergis" ? " (Fergis)" : ""}`).join(", ")}`, undo: added.length ? { type: "day", ids: added.map((x) => x.id) } : null });
    } else if (a.type === "learn") {
      const f = { id: newId("lf"), text: a.text, at: Date.now() };
      meta.facts = [...meta.facts.filter((x) => x.text.toLowerCase() !== a.text.toLowerCase()), f].slice(-40);
      applied.push({ label: `Aprendí: ${a.text}`, undo: { type: "fact", id: f.id } });
    } else if (a.type === "split") {
      const u = model.unrecordedPending.find((p) => p.type === "expense");
      if (!u) { applied.push({ label: "No hay nada sin repartir" }); continue; }
      splitUnrecorded(u.id, fitParts(a.parts, u.amount));
      applied.push({ label: `Repartí los ${fmt(u.amount)} no anotados` });
    }
  }
  saveCoach({ postponed: meta.postponed, extras: meta.extras, facts: meta.facts, day: meta.day });
  return applied;
}

/** Cuenta donde anotar lo del día: efectivo, la principal o un banco (nunca la de guardar). */
function pickCashAccount(model) {
  const st = g().state || {};
  const saveId = model?.savings?.id;
  const accs = (st.financeAccounts || []).filter((a) => isSpendableAccount(a) && a.id !== saveId);
  return accs.find((x) => x.type === "cash") || accs.find((x) => x.id === st.financePrimaryAccountId) || accs.find((x) => x.type === "bank") || accs[0] || null;
}

/** Anota un gasto del día (de cierre o de un pendiente). */
function addDaySpend(model, dateKey, { label, amount, payer }) {
  const acc = pickCashAccount(model);
  if (!acc) return null;
  const d = new Date();
  const time = dateKey === model.todayKey ? `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}` : "20:00";
  return g().addFinanceEntry?.({
    type: "expense", amount, accountId: acc.id, category: quickCategory(label), note: label,
    date: `${dateKey}T${time}:00`, paidBy: payer === "fergis" ? "fergis" : "me",
  }) || null;
}

/** Ajusta las partes al monto: lo que falta va a «No sé»; si se pasan, se recortan. */
function fitParts(parts, total) {
  let left = Math.round(total * 100) / 100;
  const out = [];
  for (const p of parts) {
    const v = Math.min(left, Number(p.amount) || 0);
    if (v > 0) { out.push({ category: p.category, amount: Math.round(v * 100) / 100 }); left -= v; }
  }
  if (left >= 0.5) out.push({ category: "No sé", amount: Math.round(left * 100) / 100 });
  return out;
}

function splitUnrecorded(movementId, parts) {
  const m = (movements() || []).find((x) => x && x.id === movementId);
  if (!m || !parts.length) return;
  for (const p of parts) {
    g().addFinanceEntry?.({
      type: "expense", amount: p.amount, accountId: m.accountId, category: p.category,
      note: `No anotado · ${p.category === "No sé" ? "sin saber en qué" : "estimado"}`, date: m.date, kind: "unrecorded",
    });
  }
  g().deleteFinanceEntry?.(movementId);
}

function undo(op) {
  const meta = coachMeta();
  if (op.type === "postpone") {
    const next = { ...meta.postponed };
    if (op.prev) next[op.id] = op.prev; else delete next[op.id];
    saveCoach({ postponed: next });
  } else if (op.type === "extra") {
    saveCoach({ extras: meta.extras.filter((x) => x.id !== op.id) });
  } else if (op.type === "fact") {
    saveCoach({ facts: meta.facts.filter((x) => x.id !== op.id) });
  } else if (op.type === "day") {
    if (meta.day) saveCoach({ day: { ...meta.day, items: meta.day.items.filter((x) => !op.ids.includes(x.id)) } });
  } else if (op.type === "entry") {
    try { g().deleteFinanceEntry?.(op.id); } catch {}
  }
}

// ─── Vistas ──────────────────────────────────────────────────────────────────

function carlBadge(label = "Carl, tu coach") {
  return `<div class="cchWho"><span class="cchAvatar">C</span><span>${esc(label)}</span></div>`;
}

function hoyHtml(model) {
  const saved = loadJson(DAILY_KEY, null);
  const fresh = saved && saved.date === model.todayKey;
  const rules = ruleMessage(model);
  const text = fresh ? `<p class="cchSay">${esc(saved.text)}</p>` : rules.map((l, i) => `<p class="${i ? "cchSaySub" : "cchSay"}">${esc(l)}</p>`).join("");
  const w = model.window;
  const q = model.question;
  const chat = loadJson(CHAT_KEY, []).slice(-4).reverse();
  return `
    <div class="cchHead">
      <div class="cchKicker">${esc(niceDay(model.todayKey).toUpperCase())} · DÍA ${w.dayOfWindow} DESDE EL COBRO</div>
      ${model.streak >= 2 ? `<div class="cchStreak">${model.streak} días anotando</div>` : ""}
    </div>
    <div class="cchCard cchCard--carl">
      ${carlBadge()}
      ${text}
      ${ui.busyDaily && !fresh ? `<div class="cchMuted">Carl está mirando tus números…</div>` : ""}
      ${ui.dailyError ? `<div class="cchMuted">${esc(ui.dailyError)}</div>` : ""}
      <div class="cchRow cchRow--btns">
        <button type="button" class="cchBtn cchBtn--ghost" onclick="coachToggleWhy()">${ui.showWhy ? "Ocultar" : "¿De dónde sale?"}</button>
        ${getClaudeSettings().apiKey ? `<button type="button" class="cchBtn cchBtn--ghost" ${ui.busyDaily ? "disabled" : ""} onclick="coachRefreshDaily()">Otra mirada</button>` : ""}
      </div>
      ${ui.showWhy ? whyHtml(model) : ""}
    </div>

    ${closeHtml(model)}
    ${dayHtml(model)}

    ${savingsHtml(model)}

    ${q ? `
    <div class="cchCard">
      <div class="cchLabel">CARL TE PREGUNTA</div>
      <p class="cchText cchText--big">${esc(q.text)}</p>
      <div class="cchRow cchRow--btns">
        <button type="button" class="cchChip" onclick="coachAnswer('${esc(q.id)}','puntual')">Sí, puntual</button>
        <button type="button" class="cchChip" onclick="coachAnswer('${esc(q.id)}','seguido')">Ahora es seguido</button>
        <button type="button" class="cchChip" onclick="coachAnswer('${esc(q.id)}','fergis')">Era de Fergis</button>
      </div>
    </div>` : ""}

    ${model.unrecordedPending.length ? `
    <div class="cchCard cchCard--warn">
      <div class="cchLabel">SIN REPARTIR</div>
      <p class="cchText">Tienes ${fmt(model.unrecordedPending.reduce((s, u) => s + u.amount, 0))} de un cuadre sin repartir.</p>
      <button type="button" class="cchBtn" onclick="coachSetView('cuadre')">Repartir ahora</button>
    </div>` : ""}

    <div class="cchCard">
      <div class="cchLabel">ESTA QUINCENA</div>
      <div class="cchGrid3">
        <div class="cchStat"><span>Entró</span><b>${fmt(model.incomeWindow.total)}</b></div>
        <div class="cchStat"><span>En cuentas</span><b>${fmt(model.cashNow)}</b></div>
        <div class="cchStat"><span>Gastado</span><b>${fmt(model.spentWindow)}</b></div>
      </div>
      <button type="button" class="cchLink" onclick="coachSetView('rio')">Ver de dónde sale y a dónde va →</button>
    </div>

    ${survivalHtml(model)}
    ${paydayHtml(model)}
    ${upcomingHtml(model)}

    ${learnedHtml(model)}

    <div class="cchCard">
      <div class="cchLabel">CUÉNTALE A CARL</div>
      <div class="cchMuted">«Hoy tengo almuerzo en la calle y pasaje; la compra la pone Fergis» · «Fergis me pasó 30 para el día» · «No pagué el internet, lo pago el 2» · «Fergis hizo 300 extra»</div>
      <div class="cchAsk">
        <label for="cchInput" class="cchSr">Escríbele a Carl</label>
        <input id="cchInput" class="cchInput" placeholder="Escríbele a Carl…" value="${esc(ui.draft)}" ${ui.chatBusy ? "disabled" : ""} onkeydown="if(event.key==='Enter')coachSend()"/>
        <button type="button" class="cchBtn" ${ui.chatBusy ? "disabled" : ""} onclick="coachSend()">${ui.chatBusy ? "…" : "Enviar"}</button>
      </div>
      ${ui.chatError ? `<div class="cchFlow cchFlow--bad">${esc(ui.chatError)}</div>` : ""}
      ${chat.map((h) => `
        <div class="cchQA">
          <div class="cchQ">${esc(h.q)}</div>
          <div class="cchA">${esc(h.a)}</div>
          ${(h.applied || []).map((a, i) => `<div class="cchApplied">✓ ${esc(a.label)}${a.undo && !a.undone ? ` <button type="button" class="cchLink cchLink--sm" onclick="coachUndo('${esc(h.id)}',${i})">Deshacer</button>` : a.undone ? " · deshecho" : ""}</div>`).join("")}
        </div>`).join("")}
    </div>`;
}

function learnedHtml(model) {
  const facts = model.facts || [];
  const pays = model.fergisPays || [];
  return `
    <div class="cchCard">
      <div class="cchLabel">LO QUE CARL SABE DE TI</div>
      ${facts.length ? facts.slice().reverse().map((f) => `<div class="cchRowBetween"><span>${esc(f.text)}</span><button type="button" class="cchLink cchLink--sm" aria-label="Olvidar: ${esc(f.text)}" onclick="coachForget('${esc(f.id)}')">Olvidar</button></div>`).join("") : `<div class="cchMuted">Todavía nada. Cuéntale cómo se organizan (quién pone qué, cuándo te pasan plata) y lo guarda aquí.</div>`}
      ${pays.length ? `<div class="cchSub">LO QUE VE EN TUS MOVIMIENTOS</div><div class="cchMuted">Fergis suele pagar: ${esc(pays.map((x) => `${x.label.toLowerCase()} (${x.count} veces)`).join(", "))}.</div>` : ""}
    </div>`;
}

function dayHtml(model) {
  const d = model.day || { items: [], suggestions: [] };
  const w = model.window;
  const from = d.pocketFrom === "fergis" ? "de lo que te pasó Fergis" : d.pocketFrom === "given" ? "de lo que te pasaron" : "en tus cuentas";
  const row = (i) => `
    <div class="cchDay${i.done ? " cchDay--done" : ""}">
      <button type="button" class="cchCheck" aria-label="${i.done ? "Desmarcar" : "Marcar hecho"}: ${esc(i.label)}" onclick="coachDayToggle('${esc(i.id)}')">${i.done ? "✓" : ""}</button>
      <span class="cchDayLabel">${esc(i.label)}</span>
      <span class="cchMuted">${i.done && i.spent ? fmt(i.spent) : i.amount ? `~${fmt(i.amount)}` : "¿cuánto?"}</span>
      <button type="button" class="cchChip cchChip--sm${i.payer === "fergis" ? " cchChip--on" : ""}" aria-label="Quién lo pone: ${i.payer === "fergis" ? "Fergis" : "tú"}" onclick="coachDayPayer('${esc(i.id)}')">${i.payer === "fergis" ? "Fergis" : "Tú"}</button>
      <button type="button" class="cchLink cchLink--sm" aria-label="Quitar ${esc(i.label)}" onclick="coachDayRemove('${esc(i.id)}')">×</button>
    </div>`;
  const mineOpen = d.items.some((i) => !i.done && i.payer === "me");
  return `
    <div class="cchCard">
      <div class="cchRowBetween"><span class="cchLabel">HOY</span><span class="cchMuted">${w.daysLeft} día${w.daysLeft === 1 ? "" : "s"} para el cobro (${esc(niceDate(w.nextPay))})</span></div>
      ${d.auto ? `<div class="cchMuted">Lo armé con lo que sueles hacer los ${esc(d.weekday)}. Cámbialo si hoy es distinto.</div>` : ""}
      ${d.items.length ? d.items.map(row).join("") : `<p class="cchText">¿Qué tienes pendiente hoy? Añádelo y Carl te dice cuánto suele costar.</p>`}
      ${mineOpen ? `<div class="cchRowBetween cchTop"><span>Lo tuyo</span><b>~${fmt(d.mine)}${d.unknown ? " + ¿?" : ""}</b></div>
      <div class="cchRowBetween"><span>Tienes ${esc(from)}</span><b>${fmt(d.have)}</b></div>
      <div class="cchMuted">${d.short > 0 ? `Faltan ~${fmt(d.short)}: lo puede poner Fergis (toca «Tú» para pasárselo).` : `Te alcanza${d.spare >= 1 ? `, sobran ~${fmt(d.spare)}` : ""}.`}</div>` : ""}
      ${d.fergis ? `<div class="cchMuted">Pone Fergis: ~${fmt(d.fergis)}.</div>` : ""}
      <div class="cchAsk">
        <label for="cchDayInput" class="cchSr">Añadir pendiente de hoy</label>
        <input id="cchDayInput" class="cchInput" placeholder="Almuerzo, pasaje, compra…" onkeydown="if(event.key==='Enter')coachDayAdd()"/>
        <button type="button" class="cchBtn cchBtn--ghost" onclick="coachDayAdd()">Añadir</button>
      </div>
      ${d.suggestions.length ? `<div class="cchRow cchRow--btns">${d.suggestions.map((x) => `<button type="button" class="cchChip" onclick="coachDayAdd('${esc(x.label)}')">+ ${esc(x.label)} ~${fmt(x.amount)}</button>`).join("")}</div>` : ""}
      <div class="cchText">${model.spentToday ? `Llevas ${fmt(model.spentToday)} hoy${model.todayLines.length ? ` · ${esc(model.todayLines.slice(0, 3).map((l) => l.label.toLowerCase()).join(", "))}` : ""}` : "Hoy todavía no anotas gastos."}</div>
      ${model.today?.given ? `<div class="cchRowBetween"><span>Hoy te pasaron${model.today.fromFergis ? (model.today.fromFergis === model.today.given ? " (Fergis)" : ` (Fergis ${fmt(model.today.fromFergis)})`) : ""}</span><b class="cchGood">${fmt(model.today.given)}</b></div>` : ""}
    </div>`;
}

function closeHtml(model) {
  const c = model.close;
  if (!c || c.closed) {
    return ui.closeMsg ? `<div class="cchCard"><div class="cchApplied">✓ ${esc(ui.closeMsg)}</div>${model.closedStreak >= 2 ? `<div class="cchMuted">${model.closedStreak} días cerrados seguidos.</div>` : ""}</div>` : "";
  }
  const when = c.which === "ayer" ? `AYER (${niceDay(c.date).toUpperCase()}) QUEDÓ ABIERTO` : "CERRAR EL DÍA";
  return `
    <div class="cchCard cchCard--carl">
      ${carlBadge()}
      <div class="cchLabel">${esc(when)}</div>
      ${c.lines.length ? `<p class="cchText">${c.which === "ayer" ? "Ayer" : "Hoy"} anotaste:</p>${c.lines.map((l) => `<div class="cchRowBetween cchMutedRow"><span>${esc(l.label)}${l.fergis ? " (Fergis)" : ""}</span><span>${fmt(l.amount)}</span></div>`).join("")}
      <div class="cchRowBetween cchTop"><span>Lo tuyo</span><b>${fmt(c.total)}</b></div>${c.fergisTotal ? `<div class="cchRowBetween"><span>Lo de Fergis</span><b>${fmt(c.fergisTotal)}</b></div>` : ""}` : `<p class="cchText">${c.which === "ayer" ? "Ayer" : "Hoy"} no anotaste gastos.</p>`}
      ${c.pending.map((p) => `
        <div class="cchDay">
          <span class="cchDayLabel">¿${esc(p.label)}${p.payer === "fergis" ? " (Fergis)" : ""}?</span>
          ${p.amount ? `<button type="button" class="cchChip cchChip--sm" onclick="coachClosePending('${esc(c.date)}','${esc(p.id)}',true)">Sí, ${fmt(p.amount)}</button>` : ""}
          <button type="button" class="cchChip cchChip--sm" onclick="coachClosePending('${esc(c.date)}','${esc(p.id)}',false)">No pasó</button>
        </div>`).join("")}
      <div class="cchAsk">
        <label for="cchCloseInput" class="cchSr">Lo que faltó anotar</label>
        <input id="cchCloseInput" class="cchInput" placeholder="¿Algo más? gaseosa 3, pan 2 (Fergis)" onkeydown="if(event.key==='Enter')coachCloseAdd('${esc(c.date)}')"/>
        <button type="button" class="cchBtn cchBtn--ghost" onclick="coachCloseAdd('${esc(c.date)}')">Anotar</button>
      </div>
      ${ui.closeMsg ? `<div class="cchApplied">✓ ${esc(ui.closeMsg)}</div>` : ""}
      <button type="button" class="cchBtn" onclick="coachCloseDone('${esc(c.date)}')">Eso fue todo, cerrar ${c.which === "ayer" ? "ayer" : "el día"}</button>
    </div>`;
}

function savingsHtml(model) {
  const sv = model.savings;
  const st = g().state || {};
  const chosen = coachMeta().saveAccountId;
  const accs = (st.financeAccounts || []).filter((a) => a && !a.archived && a.status !== "archived" && a.type !== "crypto" && a.type !== "card");
  const picker = `
    <label class="cchRowBetween cchTop"><span class="cchMuted">${sv && sv.has ? (sv.learned ? "Carl vio que guardas aquí" : "Guardas en") : "¿Dónde guardas?"}</span>
      <select class="cchInput cchInput--sm" onchange="coachSaveAccount(this.value)">
        <option value="" ${!chosen ? "selected" : ""}>${sv && sv.learned ? `Que aprenda Carl (${esc(sv.name)})` : "Que aprenda Carl"}</option>
        ${accs.map((a) => `<option value="${esc(a.id)}" ${chosen === a.id ? "selected" : ""}>${esc(a.name || a.id)}</option>`).join("")}
        <option value="none" ${chosen === "none" ? "selected" : ""}>No guardo</option>
      </select>
    </label>`;
  if (!sv || !sv.has) {
    if (chosen === "none") return "";
    return `
    <div class="cchCard">
      <div class="cchLabel">LO QUE GUARDAS</div>
      <p class="cchText">Cuando muevas algo a una cuenta para guardar (aunque sea S/ 1), Carl lo aprende y te dirá cuánto puedes guardar cada día.</p>
      ${picker}
    </div>`;
  }
  const where = esc(sv.name || "tu ahorro");
  return `
    <div class="cchCard">
      <div class="cchLabel">LO QUE GUARDAS · ${where.toUpperCase()}</div>
      ${sv.today > 0 ? `<p class="cchText cchText--big">Hoy guardaste <b class="cchGood">${fmt(sv.today)}</b>. Día asegurado y algo guardado.</p>`
        : sv.suggest > 0 ? `<p class="cchText cchText--big">Hoy puedes guardar <b class="cchGood">${fmt(sv.suggest)}</b> y el día sigue cubierto.</p>`
        : `<p class="cchText">Hoy mejor no mover nada: lo que hay es para el día.</p>`}
      <div class="cchGrid3">
        <div class="cchStat"><span>Desde el cobro</span><b class="cchGood">${fmt(Math.max(0, sv.window))}</b></div>
        <div class="cchStat"><span>Días guardando</span><b>${sv.times}</b></div>
        <div class="cchStat"><span>Sueles guardar</span><b>${sv.typical ? fmt(sv.typical) : "—"}</b></div>
      </div>
      ${picker}
    </div>`;
}

function whyHtml(model) {
  return `
    <div class="cchWhy">
      <div class="cchMuted">Lo que suele costar cada cosa es la mediana de lo que anotaste en los últimos 60 días. Un pendiente se marca solo cuando anotas un gasto de hoy que lo nombra.</div>
      <div class="cchMuted">«Tienes» es lo que te pasaron hoy (menos lo gastado) o, si nadie te pasó nada, lo que hay en tus cuentas visibles. Las cuentas del mes no se descuentan de hoy: salen del cobro.</div>
    </div>`;
}

function survivalHtml(model) {
  const sv = model.survival;
  if (!sv || !sv.dailyNorm) return "";
  const cope = model.coping || [];
  return `
    <div class="cchCard">
      <div class="cchLabel">HASTA EL ${esc(niceDate(model.window.nextPay).toUpperCase())}</div>
      <div class="cchRowBetween"><span>En vivir (comer, moverte…) sueles gastar al día</span><b>${fmt(sv.dailyNorm)}</b></div>
      <div class="cchRowBetween"><span>Para ${sv.days} día${sv.days === 1 ? "" : "s"}, más o menos</span><b>${fmt(sv.need)}</b></div>
      ${cope.length ? `<div class="cchSub">ASÍ SE HAN CUBIERTO (90 DÍAS)</div>${cope.map((c) => `<div class="cchRowBetween cchMutedRow"><span>${esc(c.label)} · ${c.count} vez${c.count === 1 ? "" : "es"}</span><span>${fmt(c.amount)}</span></div>`).join("")}` : ""}
    </div>`;
}

function paydayHtml(model) {
  const p = model.payday;
  if (!p) return "";
  const learned = p.learnedMe || p.learnedFergis;
  return `
    <div class="cchCard">
      <div class="cchLabel">EL ${esc(niceDate(p.date).toUpperCase())} ENTRA</div>
      <div class="cchRowBetween"><span>Tú${p.learnedMe ? " (lo de siempre)" : ""}</span><b class="cchGood">${p.me ? `+ ${fmt(p.me)}` : "¿?"}</b></div>
      ${p.fergis ? `<div class="cchRowBetween"><span>Fergis${p.learnedFergis ? " (lo de siempre)" : ""}</span><b class="cchGood">+ ${fmt(p.fergis)}</b></div>` : ""}
      ${p.bills.length ? `<div class="cchSub">TU PARTE DE LAS CUENTAS</div>${p.bills.map((b) => `<div class="cchRowBetween cchMutedRow"><span>${esc(b.name)} · ${esc(niceDay(b.due))}${b.moved ? " (movido)" : ""}</span><span>${fmt(b.amount)}</span></div>`).join("")}` : ""}
      ${p.fergisBills.length ? `<div class="cchMuted">La parte de Fergis: ${esc(p.fergisBills.map((b) => b.name).join(", "))} (${fmt(p.fergisBillsTotal)}).</div>` : ""}
      ${p.left !== null ? (p.left >= 0
        ? `<div class="cchRowBetween cchTop"><span>Te queda para vivir hasta el ${esc(niceDate(p.until))}</span><b class="cchGood">${fmt(p.left)}</b></div><div class="cchMuted">Unos ${fmt(p.perDay)} al día por ${p.days} días.</div>`
        : `<div class="cchRowBetween cchTop"><span>Tu cobro cubre</span><b>${fmt(p.me)} de ${fmt(p.billsTotal)}</b></div><div class="cchMuted">Los ${fmt(-p.left)} que no entran: muévelos de fecha o pásale alguno a Fergis en Hoja de Ruta.</div>`)
        : `<div class="cchMuted">No sé cuánto cobras: anota tus cobros o ponlos en Hoja de Ruta.</div>`}
      ${learned ? `<div class="cchMuted">«Lo de siempre» lo aprendí de tus cobros anteriores; escríbelo en Hoja de Ruta si cambia.</div>` : ""}
      <button type="button" class="cchLink" onclick="coachSetView('pagos')">Ver y cambiar compromisos y deudas →</button>
    </div>`;
}

function pagosHtml(items) {
  const meta = coachMeta();
  const list = items.filter((i) => i && (i.type === "commitment" || i.type === "debt"));
  const seen = new Set();
  const uniq = list.filter((i) => !seen.has(i.id) && seen.add(i.id));
  const byMonth = new Map();
  for (const i of uniq) {
    const mk = i.monthKey || "";
    if (!byMonth.has(mk)) byMonth.set(mk, []);
    byMonth.get(mk).push({ ...i, due: effectiveDue(i, meta.postponed) });
  }
  const months = [...byMonth.keys()].sort();
  const monthName = (mk) => { const [y, m] = mk.split("-").map(Number); return new Date(y, m - 1, 1).toLocaleDateString("es-PE", { month: "long", year: "numeric" }); };
  const row = (i) => {
    const paid = i.status === "paid";
    const amt = i.type === "debt" ? (i.quotaExpected || i.amount) : i.amount;
    const pend = Number(i.pendingAmount ?? amt) || 0;
    const sid = esc(i.id);
    return `
      <div class="cchPay${paid ? " cchPay--paid" : ""}">
        <div class="cchRowBetween"><span><b>${esc(i.name)}</b>${i.type === "debt" ? ` <span class="cchTag">deuda</span>` : ""}</span><b>${fmt(amt)}</b></div>
        <div class="cchRowBetween cchMutedRow"><span>${paid ? "✓ Pagado" : `${esc(niceDay(i.due))}${meta.postponed[i.id] ? " (movido)" : ""}${pend && pend < amt ? ` · faltan ${fmt(pend)}` : ""}`}</span>${i.type === "debt" && i.totalDebtBalance ? `<span>debes ${fmt(i.totalDebtBalance)}</span>` : ""}</div>
        <div class="cchRow cchRow--btns">
          ${paid ? "" : `<button type="button" class="cchChip" onclick="coachPayItem('${sid}')">Pagar</button>`}
          <button type="button" class="cchChip" onclick="coachEditItem('${sid}')">Editar</button>
          ${paid ? "" : `<label class="cchSr" for="mv_${sid}">Nueva fecha para ${esc(i.name)}</label><input id="mv_${sid}" class="cchInput cchInput--date" type="date" value="${esc(i.due)}" onchange="coachMoveItem('${sid}', this.value)"/>`}
          ${meta.postponed[i.id] ? `<button type="button" class="cchLink cchLink--sm" onclick="coachMoveItem('${sid}', '')">Volver a su fecha</button>` : ""}
        </div>
      </div>`;
  };
  return `
    <div class="cchTitle">Compromisos y deudas</div>
    <p class="cchText cchMutedText">Pagar, editar o mover la fecha. Carl usa la fecha nueva para calcular cuánto puedes usar.</p>
    <div class="cchRow cchRow--btns">
      <button type="button" class="cchBtn cchBtn--ghost" onclick="openFinanceCommitmentModal&&openFinanceCommitmentModal()">+ Compromiso</button>
      <button type="button" class="cchBtn cchBtn--ghost" onclick="openFinanceDebtModal&&openFinanceDebtModal()">+ Deuda</button>
    </div>
    ${months.length ? months.map((mk) => `
      <div class="cchCard">
        <div class="cchLabel">${esc(monthName(mk).toUpperCase())}</div>
        ${byMonth.get(mk).sort((a, b) => (a.status === "paid") - (b.status === "paid") || (a.due < b.due ? -1 : 1)).map(row).join("")}
      </div>`).join("") : `<div class="cchCard"><div class="cchText">No tienes compromisos ni deudas activas.</div></div>`}`;
}

function upcomingHtml(model) {
  if (!model.upcoming.length) return "";
  const row = (u) => {
    if (u.kind === "payday") {
      return `<div class="cchRowBetween"><span>${esc(niceDay(u.date))} · Cobran</span><b class="cchGood">${u.amount ? `+ ${fmt(u.amount)}` : "cobro"}</b></div>${u.fergis ? `<div class="cchMuted cchIndent">tú ${fmt(u.me)} + Fergis ${fmt(u.fergis)}</div>` : ""}`;
    }
    if (u.kind === "extra") return `<div class="cchRowBetween"><span>${esc(niceDay(u.date))} · ${esc(u.label)}</span><b class="cchGood">+ ${fmt(u.amount)}</b></div>`;
    const late = u.kind === "late";
    return `<div class="cchRowBetween"><span>${late ? "⚠ Venció " : ""}${esc(niceDay(u.date))} · ${esc(u.label)}${u.payer === "fergis" ? " (paga Fergis)" : ""}${u.moved ? " (movido)" : ""}</span><b${late ? ' class="cchBad"' : ""}>${fmt(u.amount)}</b></div>`;
  };
  return `<div class="cchCard"><div class="cchLabel">LO QUE VIENE</div>${model.upcoming.map(row).join("")}</div>`;
}

function rioHtml() {
  const f = currentFlow(ui.flowOffset);
  const [y, m] = f.monthKey.split("-").map(Number);
  const monthName = new Date(y, m - 1, 1).toLocaleDateString("es-PE", { month: "long", year: "numeric" });
  const max = Math.max(1, ...f.groups.map((x) => x.total));
  const seg = (v, color) => (v > 0 ? `<i style="flex:${v};background:${color}"></i>` : "");
  const srcColor = { me: "#7c5cff", fergis: "#f0abfc", unrec: "#f59e0b" };
  const talk = [];
  if (f.totalIn) talk.push(`Tú pones el ${f.shareMe}% de lo que entra${f.inFergis ? ` y Fergis el ${100 - f.shareMe}%` : ""}.`);
  const topFergis = f.groups.filter((x) => x.fergis > 0).sort((a, b) => b.fergis - a.fergis)[0];
  if (topFergis) talk.push(`Fergis cubre ${Math.round((topFergis.fergis / topFergis.total) * 100)}% de ${topFergis.label.toLowerCase()}.`);
  if (f.unrecorded > 0) talk.push(`Hay ${fmt(f.unrecorded)} que se fueron sin anotar: si los repartes, sabrás dónde está el agujero.`);
  if (f.totalIn && f.left < 0) talk.push(`Salió ${fmt(-f.left)} más de lo que entró.`);
  return `
    <div class="cchRowBetween">
      <button type="button" class="cchBtn cchBtn--ghost" onclick="coachFlowMonth(-1)" aria-label="Mes anterior">◀</button>
      <div class="cchTitle">${esc(monthName)}</div>
      <button type="button" class="cchBtn cchBtn--ghost" onclick="coachFlowMonth(1)" aria-label="Mes siguiente" ${ui.flowOffset >= 0 ? "disabled" : ""}>▶</button>
    </div>
    <div class="cchLegend"><span><i style="background:#7c5cff"></i>Carlos</span><span><i style="background:#f0abfc"></i>Fergis</span><span><i style="background:#f59e0b"></i>No anotado</span></div>
    <div class="cchCard">
      <div class="cchRowBetween"><span class="cchLabel">ENTRÓ</span><b>${fmt(f.totalIn)}</b></div>
      ${f.sources.length ? `<div class="cchStack">${f.sources.map((s) => seg(s.amount, srcColor[s.who])).join("")}</div>` : `<div class="cchMuted">No hay cobros anotados este mes. Ponlos en Hoja de Ruta o dile a Carl.</div>`}
      ${f.sources.map((s) => `<div class="cchRowBetween"><span>${esc(s.label)}</span><b>${fmt(s.amount)}</b></div>`).join("")}
    </div>
    <div class="cchCard">
      <div class="cchRowBetween"><span class="cchLabel">SE FUE EN</span><b>${fmt(f.totalOut)}</b></div>
      ${f.groups.map((x) => `
        <div class="cchGroup">
          <div class="cchRowBetween"><span>${esc(x.label)}</span><b${x.id === "no_anotado" ? ' class="cchWarn"' : ""}>${fmt(x.total)}</b></div>
          <div class="cchStack cchStack--thin">${seg(x.me, "#7c5cff")}${seg(x.fergis, "#f0abfc")}${seg(x.unrec, "#f59e0b")}${seg(max - x.total, "rgba(255,255,255,.07)")}</div>
        </div>`).join("")}
      <div class="cchRowBetween cchTop"><span>Quedó</span><b style="color:${f.left < 0 ? "#fb7185" : "#34d399"}">${fmt(f.left)}</b></div>
    </div>
    ${talk.length ? `<div class="cchCard cchCard--carl">${carlBadge("Lo que ve Carl")}${talk.map((t) => `<p class="cchText">${esc(t)}</p>`).join("")}</div>` : ""}`;
}

function cuadreHtml(model) {
  const st = g().state || {};
  const accs = (st.financeAccounts || []).filter((a) => isSpendableAccount(a) || isSavingsAccount(a) || a.id === model.savings?.id);
  const pending = model.unrecordedPending.filter((u) => u.type === "expense");
  const meta = coachMeta();
  const hist = meta.cuadres.slice(-5).reverse();
  return `
    <div class="cchTitle">Cuadrar sin empezar de cero</div>
    <p class="cchText cchMutedText">Volviste después de días sin anotar. Escribe cuánto hay de verdad y Carl hace el resto. Nada se borra.</p>
    ${pending.map((u) => {
      const parts = estimateUnrecordedSplit(movements(), u.amount, model.todayKey);
      return `
      <div class="cchCard cchCard--carl">
        ${carlBadge("Carl")}
        <p class="cchSay">Se fueron ${fmt(u.amount)} sin anotar. No lo borro: queda guardado. Mirando tus días normales, creo que fue así:</p>
        ${parts.map((p) => `<div class="cchPart"><span>${esc(p.category)}</span><b>${fmt(p.amount)}</b></div>`).join("")}
        <div class="cchRow cchRow--btns">
          <button type="button" class="cchBtn" onclick="coachSplitGuess('${esc(u.id)}')">Sí, repártelo así</button>
          <button type="button" class="cchBtn cchBtn--ghost" onclick="coachTellSplit(${Math.round(u.amount)})">Te cuento yo</button>
        </div>
      </div>`;
    }).join("")}
    ${accs.length ? accs.map((a) => `
      <div class="cchCard">
        <label class="cchLabel" for="cq_${esc(a.id)}">¿CUÁNTO HAY HOY EN ${esc(String(a.name || "la cuenta").toUpperCase())}?</label>
        <div class="cchRowBetween cchMutedRow"><span>Según lo anotado</span><span>${fmt(a.balance)}</span></div>
        <div class="cchAsk">
          <input id="cq_${esc(a.id)}" class="cchInput cchInput--big" type="number" inputmode="decimal" step="0.01" placeholder="${esc(String(Math.round(Number(a.balance) || 0)))}"/>
          <button type="button" class="cchBtn" onclick="coachCuadrar('${esc(a.id)}')">Cuadrar</button>
        </div>
      </div>`).join("") : `<div class="cchCard"><div class="cchText">Primero crea tus cuentas en Finanzas.</div></div>`}
    ${ui.cuadreMsg ? `<div class="cchFlow">${esc(ui.cuadreMsg)}</div>` : ""}
    ${hist.length ? `
    <div class="cchCard">
      <div class="cchLabel">TU HISTORIA SIGUE ENTERA</div>
      ${hist.map((c) => `<div class="cchRowBetween cchMutedRow"><span>${esc(niceDate(String(c.at).slice(0, 10)))} · ${esc(c.accountName || "Cuenta")}${c.fromKey ? ` (desde el ${esc(niceDate(c.fromKey))})` : ""}</span><span>${Math.abs(c.diff) < 0.5 ? "cuadraba" : `${c.diff > 0 ? "se fue" : "entró"} ${fmt(Math.abs(c.diff))}`}</span></div>`).join("")}
    </div>` : ""}`;
}

export function renderCoachTab() {
  const { model, items } = currentModel();
  if (ui.view === "hoy") setTimeout(() => maybeDaily(model), 0);
  const tab = (id, label) => `<button type="button" class="${ui.view === id ? "on" : ""}" onclick="coachSetView('${id}')">${label}</button>`;
  const body = ui.view === "rio" ? rioHtml() : ui.view === "cuadre" ? cuadreHtml(model) : ui.view === "pagos" ? pagosHtml(items) : hoyHtml(model);
  return `
    <section class="card homeCard homeWide cchWrap">
      ${css()}
      <div class="cchTabs">${tab("hoy", "Hoy")}${tab("rio", "Entra y sale")}${tab("pagos", "Pagos")}${tab("cuadre", `Cuadrar${model.unrecordedPending.length ? " •" : ""}`)}</div>
      ${body}
    </section>`;
}

// ─── Handlers ────────────────────────────────────────────────────────────────

function coachSetView(v) { ui.view = v; ui.cuadreMsg = ""; rerender(); }
function coachToggleWhy() { ui.showWhy = !ui.showWhy; rerender(); }
function coachFlowMonth(d) { ui.flowOffset = Math.min(0, ui.flowOffset + d); rerender(); }
function coachRefreshDaily() { maybeDaily(currentModel().model, true); rerender(); }

function coachAnswer(id, kind) {
  const meta = coachMeta();
  saveCoach({ answers: { ...meta.answers, [id]: kind } });
  if (kind === "fergis") {
    try { g().updateFinanceEntry?.(id, { paidBy: "fergis" }); } catch {}
  }
  rerender();
}

function coachSend() {
  if (ui.chatBusy) return;
  const input = document.getElementById("cchInput");
  const text = String(input?.value || "").trim();
  if (!text) return;
  const key = getClaudeSettings().apiKey;
  if (!key) { ui.chatError = "Falta la clave de Claude en Ajustes"; rerender(); return; }
  ui.chatBusy = true;
  ui.chatError = "";
  ui.draft = text;
  const { model, items } = currentModel();
  const history = loadJson(CHAT_KEY, []);
  coachChat({
    digest: buildCoachDigest(model, currentFlow(0)), message: text, history, apiKey: key,
    onUsage: (usage) => recordUsage({ kind: "coach", model: COACH_MODEL, usage }),
  }).then((res) => {
    const applied = applyActions(res.actions, items, model);
    const h = loadJson(CHAT_KEY, []);
    h.push({ id: newId("ch"), at: Date.now(), q: text, a: res.reply || "Listo.", applied });
    saveJson(CHAT_KEY, h.slice(-30));
    ui.draft = "";
    // Lo que cambió puede cambiar el saludo de hoy
    ui.dailyTried = "";
  }).catch((e) => { ui.chatError = e?.message || "Carl no pudo responder"; })
    .finally(() => { ui.chatBusy = false; rerender(); });
  rerender();
}

function coachUndo(chatId, idx) {
  const h = loadJson(CHAT_KEY, []);
  const item = h.find((x) => x.id === chatId);
  const a = item?.applied?.[idx];
  if (!a?.undo || a.undone) return;
  undo(a.undo);
  a.undone = true;
  saveJson(CHAT_KEY, h);
  rerender();
}

function findItem(id) {
  return missionItems().find((i) => i && i.id === id) || null;
}

function coachPayItem(id) {
  const i = findItem(id);
  if (!i) return;
  if (i.type === "debt") g().openFinanceDebtPayModal?.(i.refId);
  else g().openFinanceCommitmentPayModal?.(i.refId || i.templateId);
}

function coachEditItem(id) {
  const i = findItem(id);
  if (!i) return;
  if (i.type === "debt") g().openFinanceDebtModalById?.(i.refId);
  else if (i.templateId && g().openFinanceCommitmentForMonth) g().openFinanceCommitmentForMonth(i.templateId, i.monthKey);
  else g().openFinanceCommitmentModalById?.(i.templateId);
}

function coachMoveItem(id, date) {
  const meta = coachMeta();
  const next = { ...meta.postponed };
  if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) next[id] = date; else delete next[id];
  saveCoach({ postponed: next });
  ui.dailyTried = "";
  rerender();
}

function dayEdit(fn) {
  const meta = coachMeta();
  const today = localKey();
  const shown = meta.day && meta.day.date === today ? null : currentModel().model.day;
  const day = shown
    ? { date: today, items: (shown.items || []).map((x) => ({ id: x.id, label: x.label, amount: null, payer: x.payer, done: !!x.done })) }
    : { date: today, items: meta.day.items.map((x) => ({ ...x })) };
  fn(day);
  saveCoach({ day: { date: today, items: day.items.slice(0, 20) } });
  rerender();
}
function coachDayAdd(label) {
  const el = typeof document !== "undefined" ? document.getElementById("cchDayInput") : null;
  const raw = String(label || el?.value || "").trim().slice(0, 60);
  if (!raw) return;
  // «pasaje en bus 2.5» → Pasaje en bus, S/ 2.50
  const parsed = parseQuickSpends(raw)[0];
  const text = (parsed ? parsed.label : raw[0].toUpperCase() + raw.slice(1)).slice(0, 50);
  dayEdit((day) => {
    if (day.items.some((x) => x.label.toLowerCase() === text.toLowerCase())) return;
    day.items.push({ id: newId("hd"), label: text, amount: parsed ? parsed.amount : null, payer: parsed?.payer || "me", done: false, addedAt: Date.now() });
  });
  if (el) el.value = "";
}
function coachDayToggle(id) {
  const shown = currentModel().model.day?.items.find((x) => x.id === id);
  dayEdit((day) => { const it = day.items.find((x) => x.id === id); if (it) it.done = !(shown ? shown.done : it.done); });
}
function coachDayPayer(id) {
  dayEdit((day) => { const it = day.items.find((x) => x.id === id); if (it) it.payer = it.payer === "fergis" ? "me" : "fergis"; });
}
function coachDayRemove(id) {
  dayEdit((day) => { day.items = day.items.filter((x) => x.id !== id); });
}

function coachCloseAdd(dateKey) {
  const el = typeof document !== "undefined" ? document.getElementById("cchCloseInput") : null;
  const items = parseQuickSpends(el?.value || "");
  if (!items.length) { ui.closeMsg = "Escribe qué y cuánto, por ejemplo: gaseosa 3, pan 2"; rerender(); return; }
  const model = currentModel().model;
  const done = items.filter((it) => addDaySpend(model, dateKey, it));
  if (el) el.value = "";
  ui.closeMsg = done.length ? `Anoté ${done.map((it) => `${it.label.toLowerCase()} ${fmt(it.amount)}${it.payer === "fergis" ? " (Fergis)" : ""}`).join(", ")}` : "No tienes una cuenta para anotar";
  rerender();
}

function coachClosePending(dateKey, id, happened) {
  const model = currentModel().model;
  const item = model.close?.pending.find((p) => p.id === id);
  if (!item) return;
  if (happened && item.amount) addDaySpend(model, dateKey, { label: item.label, amount: item.amount, payer: item.payer });
  const meta = coachMeta();
  if (dateKey === model.todayKey) {
    dayEdit((day) => { const it = day.items.find((x) => x.id === id); if (it) it.done = true; });
  } else if (meta.day && meta.day.date === dateKey) {
    saveCoach({ day: { ...meta.day, items: meta.day.items.map((x) => (x.id === id ? { ...x, done: true } : x)) } });
  }
  ui.closeMsg = happened ? `Anoté ${item.label.toLowerCase()} ${fmt(item.amount)}` : `${item.label}: no pasó`;
  rerender();
}

function coachCloseDone(dateKey) {
  const closed = { ...coachMeta().closed, [dateKey]: Date.now() };
  const keep = Object.keys(closed).sort().slice(-60);
  saveCoach({ closed: Object.fromEntries(keep.map((k) => [k, closed[k]])) });
  ui.closeMsg = `Día cerrado. Tus números de ${dateKey === localKey() ? "hoy" : "ayer"} quedan completos.`;
  rerender();
}

function coachSaveAccount(id) {
  saveCoach({ saveAccountId: id || null });
  rerender();
}

function coachForget(id) {
  const meta = coachMeta();
  saveCoach({ facts: meta.facts.filter((f) => f.id !== id) });
  ui.dailyTried = "";
  rerender();
}

function coachCuadrar(accountId) {
  const v = document.getElementById(`cq_${accountId}`)?.value;
  if (v === undefined || v === null || String(v).trim() === "") return;
  const cq = g().financeCuadrarCuenta?.(accountId, Number(v));
  if (!cq) { ui.cuadreMsg = "No se pudo cuadrar esa cuenta"; rerender(); return; }
  ui.cuadreMsg = Math.abs(cq.diff) < 0.5
    ? "¡Cuadraba perfecto! Tus números están al día."
    : cq.diff > 0 ? `Listo: ${fmt(cq.diff)} quedaron como «No anotado». Dime en qué se fueron.` : `Listo: entraron ${fmt(-cq.diff)} sin anotar. Quedan guardados como ingreso no anotado.`;
  rerender();
}

function coachSplitGuess(movementId) {
  const { model } = currentModel();
  const u = model.unrecordedPending.find((x) => x.id === movementId);
  if (!u) return;
  splitUnrecorded(movementId, estimateUnrecordedSplit(movements(), u.amount, model.todayKey));
  ui.cuadreMsg = "Repartido. Si algo no cuadra, lo cambias en Movimientos.";
  rerender();
}

function coachTellSplit(amount) {
  ui.view = "hoy";
  ui.draft = `Los S/ ${amount} no anotados fueron en `;
  rerender();
  setTimeout(() => { const el = document.getElementById("cchInput"); if (el) { el.focus(); el.setSelectionRange?.(el.value.length, el.value.length); } }, 30);
}

try {
  Object.assign(window, { coachForget, coachSaveAccount, coachCloseAdd, coachClosePending, coachCloseDone, coachDayAdd, coachDayToggle, coachDayPayer, coachDayRemove, coachPayItem, coachEditItem, coachMoveItem, coachSetView, coachToggleWhy, coachFlowMonth, coachRefreshDaily, coachAnswer, coachSend, coachUndo, coachCuadrar, coachSplitGuess, coachTellSplit });
} catch {}

function css() {
  return `<style id="cchStyles">
  .cchWrap { display: flex; flex-direction: column; gap: 12px; }
  .cchTabs { display: flex; gap: 6px; }
  .cchTabs button { flex: 1; min-width: 0; padding: 0 4px; min-height: 40px; border-radius: 12px; border: 1px solid rgba(255,255,255,.12); background: rgba(255,255,255,.05); color: #d1d5db; font-size: 13px; font-weight: 700; cursor: pointer; }
  .cchTabs button.on { background: #7c5cff; border-color: #7c5cff; color: #fff; }
  .cchHead { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
  .cchKicker { font-size: 12px; font-weight: 700; color: #a59fc0; letter-spacing: .4px; }
  .cchStreak { font-size: 11.5px; font-weight: 700; color: #34d399; background: rgba(52,211,153,.12); padding: 3px 8px; border-radius: 8px; }
  .cchTitle { font-size: 20px; font-weight: 800; color: #fff; text-transform: capitalize; }
  .cchCard { background: rgba(255,255,255,.04); border: 1px solid rgba(255,255,255,.08); border-radius: 18px; padding: 14px; display: flex; flex-direction: column; gap: 9px; }
  .cchCard--carl { background: #1c1730; border-color: #3b3166; }
  .cchCard--warn { border-color: rgba(245,158,11,.4); background: rgba(245,158,11,.08); }
  .cchWho { display: flex; align-items: center; gap: 9px; font-size: 13px; font-weight: 700; color: #c4b5fd; }
  .cchAvatar { width: 32px; height: 32px; border-radius: 10px; background: #7c5cff; color: #fff; display: inline-flex; align-items: center; justify-content: center; font-weight: 800; }
  .cchSay { margin: 0; font-size: 15.5px; line-height: 1.5; color: #fff; }
  .cchSaySub, .cchText { margin: 0; font-size: 14px; line-height: 1.5; color: #e5e1f5; }
  .cchText--big { font-size: 15px; color: #fff; }
  .cchMutedText { color: #a59fc0; }
  .cchLabel { font-size: 12px; font-weight: 800; color: #a59fc0; letter-spacing: .4px; }
  .cchMuted { font-size: 12.5px; color: #a59fc0; line-height: 1.4; }
  .cchIndent { margin: -4px 0 0 0; }
  .cchBig { font-size: 38px; font-weight: 800; color: #fff; line-height: 1; }
  .cchBar { height: 10px; border-radius: 6px; background: rgba(255,255,255,.08); overflow: hidden; }
  .cchBar i { display: block; height: 100%; border-radius: 6px; }
  .cchRow { display: flex; gap: 8px; }
  .cchRow--btns { flex-wrap: wrap; }
  .cchRowBetween { display: flex; justify-content: space-between; align-items: center; gap: 10px; font-size: 13.5px; color: #ece9f7; }
  .cchRowBetween b { white-space: nowrap; }
  .cchMutedRow { color: #b9b3d1; font-size: 13px; }
  .cchTop { border-top: 1px solid rgba(255,255,255,.08); padding-top: 8px; }
  .cchGood { color: #34d399; } .cchBad { color: #fb7185; } .cchWarn { color: #fbbf24; }
  .cchBtn { min-height: 44px; padding: 0 16px; border-radius: 14px; border: none; background: #7c5cff; color: #fff; font-size: 14px; font-weight: 700; cursor: pointer; }
  .cchBtn--ghost { background: transparent; border: 1px solid #4a3f7a; color: #c4b5fd; }
  .cchBtn[disabled] { opacity: .5; }
  .cchChip { min-height: 44px; padding: 0 14px; border-radius: 14px; border: 1px solid #4a3f7a; background: #221c38; color: #ece9f7; font-size: 13.5px; font-weight: 600; cursor: pointer; }
  .cchInput.cchInput--sm { max-width: 55%; min-height: 40px; padding: 0 8px; }
  .cchChip--sm { min-height: 36px; padding: 0 10px; font-size: 12.5px; }
  .cchChip--on { background: #3b2f63; border-color: #8b7be0; }
  .cchDay { display: flex; align-items: center; gap: 8px; padding: 6px 0; border-bottom: 1px solid rgba(255,255,255,.06); }
  .cchDay--done .cchDayLabel { text-decoration: line-through; opacity: .6; }
  .cchDayLabel { flex: 1; font-size: 14.5px; }
  .cchCheck { width: 32px; height: 32px; flex: 0 0 32px; border-radius: 10px; border: 1px solid #4a3f7a; background: transparent; color: #34d399; font-weight: 800; cursor: pointer; }
  .cchGrid3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
  .cchStat { background: rgba(255,255,255,.04); border-radius: 12px; padding: 9px; display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  .cchStat span { font-size: 11.5px; color: #a59fc0; } .cchStat b { font-size: 16px; color: #fff; white-space: nowrap; }
  .cchLink { align-self: flex-start; background: none; border: none; color: #c4b5fd; font-size: 14px; font-weight: 700; cursor: pointer; padding: 8px 0; }
  .cchLink--sm { font-size: 12.5px; padding: 0 4px; }
  .cchWhy { display: flex; flex-direction: column; gap: 6px; background: rgba(0,0,0,.2); border-radius: 12px; padding: 10px; }
  .cchAsk { display: flex; gap: 8px; }
  .cchInput { flex: 1; min-width: 0; background: rgba(0,0,0,.3); border: 1px solid #4a3f7a; color: #fff; border-radius: 12px; padding: 10px 12px; font-size: 15px; }
  .cchInput--big { font-size: 20px; font-weight: 800; }
  .cchSr { position: absolute; left: -9999px; }
  .cchQA { border-top: 1px solid rgba(255,255,255,.07); padding-top: 8px; display: flex; flex-direction: column; gap: 4px; }
  .cchQ { font-size: 13px; font-weight: 700; color: #c4b5fd; }
  .cchA { font-size: 14px; color: #ece9f7; line-height: 1.45; white-space: pre-wrap; }
  .cchApplied { font-size: 12.5px; color: #34d399; }
  .cchFlow { font-size: 13px; padding: 9px 11px; border-radius: 12px; background: rgba(255,255,255,.05); color: #e5e1f5; }
  .cchFlow--bad { background: rgba(244,63,94,.12); color: #fda4af; }
  .cchLegend { display: flex; gap: 14px; font-size: 12.5px; color: #d9d4ee; }
  .cchLegend span { display: inline-flex; align-items: center; gap: 6px; }
  .cchLegend i { width: 12px; height: 12px; border-radius: 4px; display: inline-block; }
  .cchStack { display: flex; gap: 2px; height: 22px; border-radius: 8px; overflow: hidden; }
  .cchStack--thin { height: 11px; border-radius: 6px; }
  .cchStack i { display: block; min-width: 2px; }
  .cchGroup { display: flex; flex-direction: column; gap: 5px; }
  .cchSub { font-size: 11px; font-weight: 800; color: #a59fc0; letter-spacing: .4px; margin-top: 4px; }
  .cchPay { display: flex; flex-direction: column; gap: 6px; padding: 10px 0; border-top: 1px solid rgba(255,255,255,.07); }
  .cchPay:first-of-type { border-top: none; }
  .cchPay--paid { opacity: .6; }
  .cchTag { font-size: 10.5px; padding: 1px 6px; border-radius: 6px; background: rgba(251,113,133,.15); color: #fda4af; font-weight: 700; }
  .cchInput--date { flex: none; width: 150px; font-size: 14px; padding: 8px 10px; min-height: 44px; box-sizing: border-box; color-scheme: dark; }
  .cchPart { display: flex; justify-content: space-between; background: #221c38; border-radius: 12px; padding: 10px 12px; font-size: 14px; color: #fff; }
  </style>`;
}
