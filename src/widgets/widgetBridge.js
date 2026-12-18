/**
 * widgetBridge.js — La app web y la app de widgets (APK) se hablan por aquí
 * MemoryCarl
 *
 * 1. Resumen: lo que los widgets muestran (cuentas, categorías más usadas, lo que queda hasta el
 *    cobro, ánimos del diario, tareas con hora). Se publica como módulo "widget_summary".
 * 2. Buzón: lo que registraste desde los widgets (gastos, diario, tareas hechas o pospuestas,
 *    dónde estás — Mi Día).
 *    Al abrir MemoryCarl se baja, se aplica y recién entonces se confirma al servidor.
 *    Un registro ya aplicado se recuerda aquí, así no se repite aunque la confirmación falle.
 */

import { JOURNAL_MOODS } from "../day/journal.js";
import { toggleNode, historyEntry, progress } from "../todo/magicTodoEngine.js";

const APPLIED_KEY = "memorycarl_widget_applied_v1";
const DAY = 86400000;
const DEFAULT_CATEGORIES = ["Comida", "Transporte", "Mercado", "Salud", "Casa", "Otros"];

const isOwnAccount = (a) => a && a.id && !a.archived && !String(a.id).startsWith("ext_");

/**
 * Lo que muestran los widgets.
 * @param {{ state: object, runway?: object|null, now?: Date }} o
 */
const MAX_WIDGET_PEOPLE = 120;

/**
 * ⌨️ Teclado Carl: lo justo de cada persona para reconocer el chat y responder con contexto
 * (nombre, apodos, quién es y lo último que sabes de ella). Los más cercanos primero.
 */
export function widgetPeople(people = []) {
  const clip = (v, n) => String(v || "").trim().replace(/\s+/g, " ").slice(0, n);
  const near = (p) => { const c = Number(p.closeness); return c >= 1 && c <= 3 ? c : (p.source === "user" ? 2 : 1); };
  return (Array.isArray(people) ? people : [])
    .filter((p) => p && p.id && p.name && !p.deleted)
    .sort((a, b) => near(b) - near(a) || String(a.name).localeCompare(String(b.name)))
    .slice(0, MAX_WIDGET_PEOPLE)
    .map((p) => {
      const out = { id: p.id, name: clip(p.name, 60) };
      const aliases = (p.aliases || []).map((a) => clip(a, 40)).filter(Boolean).slice(0, 6);
      if (aliases.length) out.aliases = aliases;
      if (p.relation) out.relation = clip(p.relation, 120);
      if (p.circle) out.circle = p.circle;
      if (p.note) out.note = clip(p.note, 160);
      const facts = (p.facts || []).map((f) => clip(f?.text, 140)).filter(Boolean).slice(-5);
      if (facts.length) out.facts = facts;
      const likes = (p.likes || []).map((l) => clip(l, 40)).filter(Boolean).slice(0, 5);
      if (likes.length) out.likes = likes;
      return out;
    });
}

export function buildWidgetSummary({ state = {}, runway = null, totalBalance = null, now = new Date(), agendaTasks = [], agenda = null, people = null } = {}) {
  const ledger = (state.financeLedger || []).filter((e) => e && !e.archived && e.type === "expense");
  const since = now.getTime() - 60 * DAY;
  const counts = {};
  for (const e of ledger) {
    const t = Date.parse(e.date);
    if (!Number.isFinite(t) || t < since) continue;
    const c = String(e.category || "").trim();
    if (c) counts[c] = (counts[c] || 0) + 1;
  }
  const top = Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([c]) => c);
  const categories = [...new Set([...top, ...DEFAULT_CATEGORIES])].slice(0, 8);
  const last = [...ledger].sort((a, b) => String(b.date).localeCompare(String(a.date)))[0] || null;
  const accounts = (state.financeAccounts || []).filter(isOwnAccount).map((a) => ({ id: a.id, name: String(a.name || "Cuenta") }));
  const lastAccountId = accounts.some((a) => a.id === state.financeLastAccountId) ? state.financeLastAccountId : accounts[0]?.id || null;
  const horizon = now.getTime() + 14 * DAY;
  const tasks = (Array.isArray(state.reminders) ? state.reminders : [])
    .filter((t) => t && !t.done && t.text)
    .map((t) => {
      const p = progress(t);
      const at = t.remindAt ? Date.parse(t.remindAt) : NaN;
      return { id: t.id, text: String(t.text).slice(0, 120), ...(Number.isFinite(at) && at <= horizon ? { remindAt: new Date(at).toISOString() } : {}), ...(t.steps?.length ? { stepsDone: p.done, stepsTotal: p.total } : {}) };
    })
    // Las de Mi Día (ids "ag_…") avisan igual que las del Magic ToDo
    .concat((Array.isArray(agendaTasks) ? agendaTasks : []).filter((t) => t && t.id && t.text))
    .sort((a, b) => (a.remindAt || "9999").localeCompare(b.remindAt || "9999"))
    .slice(0, 40);
  return {
    v: 1,
    generatedAt: now.toISOString(),
    accounts,
    lastAccountId,
    // El mismo TOTAL de la pestaña Finanzas
    totalBalance: Number.isFinite(Number(totalBalance)) && totalBalance !== null ? Math.round(Number(totalBalance) * 100) / 100 : null,
    categories,
    lastExpense: last ? { amount: Number(last.amount) || 0, category: last.category || "", date: last.date } : null,
    runway: runway ? { free: runway.free, perDay: runway.perDay, daysLeft: runway.payday?.daysLeft ?? null, paydayLabel: runway.payday?.label || "" } : null,
    moods: JOURNAL_MOODS.map(({ id, emoji, label }) => ({ id, emoji, label })),
    tasks,
    // Mi Día: dónde estás y cuánto caminas a casa (para el widget "¿Dónde estás?")
    ...(agenda ? { agenda } : {}),
    // ⌨️ Teclado Carl: quién es quién (para reconocer el chat y responder con contexto)
    ...(Array.isArray(people) ? { people: widgetPeople(people) } : {}),
  };
}

function loadApplied() {
  try { const v = JSON.parse(localStorage.getItem(APPLIED_KEY) || "[]"); return Array.isArray(v) ? v : []; } catch (_e) { return []; }
}
function saveApplied(list) {
  try { localStorage.setItem(APPLIED_KEY, JSON.stringify(list.slice(-500))); } catch (_e) {}
}

/**
 * Aplica registros del buzón. handlers = { expense(data, item), journal(data, item), task(taskId) → task|null, save() }
 * @returns {{ applied: string[], skipped: string[], failed: Array<{ id, error }> , summary: string[] }}
 */
export function applyInboxItems(items = [], handlers = {}, opts = {}) {
  const applied = [];
  const skipped = [];
  const failed = [];
  const summary = [];
  const done = new Set(opts.appliedIds || loadApplied());
  for (const it of items || []) {
    if (!it?.id) continue;
    if (done.has(it.id)) { skipped.push(it.id); continue; }
    const d = it.data || {};
    try {
      if (it.kind === "expense") {
        const ok = handlers.expense?.({ ...d, date: it.client_ts || new Date().toISOString() }, it);
        if (!ok) throw new Error("No se pudo anotar el gasto");
        summary.push(`💸 S/ ${Number(d.amount).toFixed(2)} ${d.category || ""}`.trim());
      } else if (it.kind === "journal") {
        const ok = handlers.journal?.({ text: d.text, mood: d.mood || null, ts: Date.parse(it.client_ts) || Date.now() }, it);
        if (!ok) throw new Error("No se pudo guardar en el diario");
        summary.push("📓 diario");
      } else if (it.kind === "scales") {
        const ok = handlers.scales?.(d.date, d.values || {}, it);
        if (!ok) throw new Error("No se pudo anotar en la Bitácora");
        summary.push("📓 Bitácora");
      } else if (it.kind === "energy") {
        const ok = handlers.energy?.(Number(d.level), Date.parse(it.client_ts) || Date.now(), it);
        if (!ok) throw new Error("No se pudo anotar la energía");
        summary.push(`🔋 ${d.level}`);
      } else if (it.kind === "place") {
        const ok = handlers.place?.(d.place, Date.parse(it.client_ts) || Date.now(), it);
        if (!ok) throw new Error("No se pudo anotar el lugar");
        summary.push(`📍 ${d.place}`);
      } else if (it.kind === "visit") {
        // 📍 Mis lugares: una estadía que la APK vio con la ubicación
        const r = handlers.visit?.(d, it);
        if (!r) throw new Error("No se pudo anotar la visita");
        // Solo se cuenta en el aviso si ya sabe qué lugar es y acabas de llegar
        if (d.to == null) summary.push(r.spotName ? `📍 ${r.spotName}` : "📍 ubicación");
      } else if (it.kind === "chat_note") {
        // ⌨️ Teclado Carl: alguien que no está en Personas no se guarda (y no traba el buzón)
        const r = handlers.chatNote?.(d, it);
        if (r?.facts) summary.push(`👤 ${r.person.name}: ${r.facts} dato${r.facts === 1 ? "" : "s"} nuevo${r.facts === 1 ? "" : "s"}`);
      } else if (it.kind === "person_new") {
        const p = handlers.personNew?.(d, it);
        if (!p) throw new Error("No se pudo registrar a la persona");
        summary.push(`👤 ${p.name} en Personas`);
      } else if ((it.kind === "task_done" || it.kind === "task_snooze") && String(d.taskId || "").startsWith("ag_") && handlers.agendaTask) {
        // Tarea de Mi Día
        const t = handlers.agendaTask(it.kind, d, Date.parse(it.client_ts) || Date.now());
        if (t) summary.push(`${it.kind === "task_done" ? "✅" : "⏰"} ${t.text}`);
      } else if (it.kind === "task_done" || it.kind === "task_snooze") {
        const task = handlers.task?.(d.taskId);
        // Una tarea que ya no existe (la borraste) no bloquea el buzón
        if (task) {
          if (it.kind === "task_done") {
            if (!task.done) {
              const { completed } = toggleNode(task, task.id, true, { now: Date.parse(it.client_ts) || Date.now() });
              if (completed) handlers.history?.(historyEntry(task));
            }
            summary.push(`✅ ${task.text}`);
          } else {
            task.remindAt = d.remindAt;
            task.updatedAt = Date.now();
            summary.push(`⏰ ${task.text}`);
          }
        }
      } else {
        throw new Error(`Tipo desconocido: ${it.kind}`);
      }
      applied.push(it.id);
      done.add(it.id);
    } catch (e) {
      failed.push({ id: it.id, error: e?.message || String(e) });
    }
  }
  if (applied.length) {
    handlers.save?.();
    if (!opts.appliedIds) saveApplied([...done]);
  }
  return { applied, skipped, failed, summary };
}

/** URL y clave del servidor (las mismas de Ajustes de NeuroChat). */
const DEFAULT_SERVER = "https://memorycarl.vercel.app";
const OLD_SERVER_RE = /^https?:\/\/memory-carl\.vercel\.app$/i;
const STATUS_KEY = "memorycarl_widget_sync_status";

/**
 * Servidor y clave para el buzón: lo mismo que usa la sincronización con la nube.
 * Si no guardaste URL en Ajustes, usa esta misma web (cuando corre en Vercel) o el servidor por defecto.
 */
export function serverConfig(loc = typeof window !== "undefined" ? window.location : null) {
  try {
    let url = (localStorage.getItem("memorycarl_api_url") || localStorage.getItem("memorycarl_script_url") || "").trim().replace(/\/+$/, "");
    const key = (localStorage.getItem("memorycarl_api_key") || localStorage.getItem("memorycarl_script_api_key") || "").trim();
    if (OLD_SERVER_RE.test(url)) url = DEFAULT_SERVER;
    if (!url) {
      const origin = loc && /^https?:\/\//i.test(loc.origin || "") ? loc.origin : "";
      url = origin && /\.vercel\.app$|^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin) ? origin : DEFAULT_SERVER;
    }
    return key ? { url, key } : null;
  } catch (_e) {
    return null;
  }
}

function saveStatus(st) {
  try { localStorage.setItem(STATUS_KEY, JSON.stringify({ at: new Date().toISOString(), ...st })); } catch (_e) {}
}
/** Último resultado del buzón: { at, ok, status?, error?, applied? } */
export function widgetSyncStatus() {
  try { return JSON.parse(localStorage.getItem(STATUS_KEY) || "null"); } catch (_e) { return null; }
}
const statusError = (status) =>
  status === 401 ? "La API key no coincide con API_SECRET_KEY del servidor"
  : status === 503 ? "Al servidor le falta configurar API_SECRET_KEY o Supabase"
  : status === 404 ? "Ese servidor no tiene el buzón de widgets (¿URL equivocada?)"
  : `El servidor respondió ${status}`;

let running = null;
let lastRun = 0;

/**
 * Baja el buzón, lo aplica y confirma. Se puede llamar seguido: corre de a uno y como mucho
 * cada 30 segundos (salvo force).
 * @returns {Promise<{ applied: number, summary: string[] } | null>}
 */
export async function syncWidgetInbox(handlers, opts = {}) {
  const cfg = opts.config || serverConfig();
  if (!cfg) { saveStatus({ ok: false, error: "Falta la API key del servidor en Ajustes → Carl API" }); return null; }
  if (running) return running;
  if (!opts.force && Date.now() - lastRun < 30000) return null;
  lastRun = Date.now();
  const fetchFn = opts.fetch || fetch;
  running = (async () => {
    try {
      const headers = { Authorization: `Bearer ${cfg.key}`, "Content-Type": "application/json" };
      const res = await fetchFn(`${cfg.url}/api/widget/inbox/pending`, { headers });
      if (!res.ok) {
        const error = statusError(res.status);
        console.warn("[widgets] Buzón:", res.status, error);
        saveStatus({ ok: false, status: res.status, error, url: cfg.url });
        return { applied: 0, summary: [], error, status: res.status };
      }
      const json = await res.json();
      const items = Array.isArray(json?.data) ? json.data : [];
      if (!items.length) { saveStatus({ ok: true, applied: 0, pending: 0, url: cfg.url }); return { applied: 0, summary: [] }; }
      const r = applyInboxItems(items, handlers);
      const toAck = [...r.applied, ...r.skipped];
      if (toAck.length) {
        await fetchFn(`${cfg.url}/api/widget/inbox/ack`, { method: "POST", headers, body: JSON.stringify({ ids: toAck }) }).catch(() => {});
      }
      if (r.failed.length) console.warn("[widgets] No se aplicaron:", r.failed);
      saveStatus({ ok: true, applied: r.applied.length, failed: r.failed.length, pending: items.length, kinds: [...new Set(items.map((x) => x.kind))].join(","), firstError: r.failed[0]?.error || "", url: cfg.url });
      return { applied: r.applied.length, summary: r.summary };
    } catch (e) {
      console.warn("[widgets] Buzón:", e?.message || e);
      saveStatus({ ok: false, error: `Sin conexión con ${cfg.url}`, url: cfg.url });
      return null;
    } finally {
      running = null;
    }
  })();
  return running;
}

// El resumen lo arma main.js (tiene Finanzas); dbService lo publica con los demás módulos
let provider = null;
export function setWidgetSummaryProvider(fn) { provider = typeof fn === "function" ? fn : null; }
export function currentWidgetSummary() {
  try { return provider ? provider() : null; } catch (_e) { return null; }
}

/** Para comparar resúmenes sin contar la hora en que se armaron. */
export function summaryForHash(p) {
  if (!p || typeof p !== "object") return p;
  const { generatedAt, ...rest } = p;
  return rest;
}

