/**
 * agenda-ui.js — Pestaña "🗓️ Mi Día" (reemplaza a Rutinas en el menú de abajo)
 * MemoryCarl
 *
 * Le cuentas lo que tienes que hacer y dónde estás; la IA arma el ABC (pasos, tiempo, energía, lugar)
 * y el planificador le busca hora según tu batería y tus lugares. Tres vistas:
 *   día  → semana, "⚡ Ahora toca", línea de tiempo con la ola de energía y los lugares
 *   chat → la conversación con el asistente y las tarjetas de lo que entendió
 *   parecidos → días que se parecen entre sí y tus pausas rellenadas con pistas (dayGroups.js)
 *   tú   → "Lo que sé de ti": lo aprendido (editable), parecido, horario y registro del trabajo
 * ctx = { state, persist, view, toast, duePayments?: () => [{ id, name, amount, dueDay, monthKey }] }
 */

import { resolveGeminiModel } from "../ai/geminiModels.js";
import {
  PLACES, PLACE_IDS, NEEDS, DEFAULT_SETTINGS, makeTask, isOpen, realMinutes, daySegments, learnRhythm, energyCurve,
  energyAt, planTasks, fixedBlocks, nowTask, dayLoad, durationFactor, postponePenalty, learnEnergyBias, autoFacts,
  agendaHits, learnPlaceDrain, energyStats, placeAtTs, levelToEnergy, STAT_HOURS, buildAgendaPrompt, parseAgendaReply, localParse, similarFact, dayKey, dateAt, minOfDay, addDays, hm,
  parseHM, fmtMin, uid, clamp, isWorkDay, SKIP_REASONS, skipReasonLabel, skipTask, unskipTask, skipStats,
} from "./agendaEngine.js";
import { loadAgenda, saveAgenda, addPlace, currentPlace } from "./agendaStore.js";
import {
  makeTracker, isTrackerOn, logsOn, liveLogs, logTracker, unlogTracker, trackerSlots, trackerBusy, trackerHistory,
  trackerProgress, usualLabel, trackerEndDay, trackerPromptLines,
} from "./trackerEngine.js";
import {
  KINDS, BLOCK_REASONS, QUICK, makeEntry, setReasons, entriesOn, contextBits, shortReason, blockStats, journalPromptLines,
} from "./journalEngine.js";
import {
  dayGaps, pickNudge, GAP_ANSWERS, learnLevel, journalCalendar, discoveries, rememberSeen, voteLearned, answerNudge, learnedPromptLines,
} from "./journalLearn.js";
import {
  isActivity, assignActivity, buildActivityPrompt, parseActivityReply, applyActivityReply, ACTIVITY_MODEL, activitySpans, currentActivity,
  durationToAsk, durationOptions, answerDuration, stopCurrent, setEndTime, typicalDurations, timeStats, liveActivities,
  learnHabits, isHabitFor, habitSuggestions, habitPromptLines, DAY_TYPE_LABEL,
  dayTypeOf, isImportant, toggleImportant, isStrongHabit, importantToSchedule, taskForActivity, importantPromptLines,
  settingsWithDays, stampWork, tagWorkEntry, stopWork, workToday, WORK_ACT, dedupeActivities,
} from "./journalActivity.js";
import { placesFromJournal, taskMinutesFromJournal, journalBusy, journalFeedback } from "./journalPlan.js";
import { journalGuess, meFacts, workDone, expectedDay, habitHint } from "./journalMe.js";
import { addPastEntry, gapsToFill, PAST_DURATIONS } from "./journalPast.js";
import {
  addRecall, undoRecall, fixRecall, arrangeDay, recallGaps, recallWhy, estWhy, buildRecallPrompt, parseRecallReply, localRecall,
} from "./journalRecall.js";
import { sleepFromLog, sleepWokeOn } from "./journalSleep.js";
import { whatToAsk } from "../trackers/mediaEngine.js";
import { whatAskHtml, wireWhatAsk, keepWhatInput } from "../trackers/whatAsk.js";
import { applyVisit, visitSpot, spotsForWidget } from "../places/placesEngine.js";
import { viewPlaces, wirePlaces } from "../places/places-ui.js";
import { alikeSubtitle, viewAlike, wireAlike } from "./dayGroups-ui.js";
import { callClaude } from "../shopping/shoppingAi.js";
import { geminiJson } from "../shopping/basketBrain.js?v=2155";
import { getClaudeSettings } from "../services/claudeClient.js";
import { getNeuroChatSettings } from "../settings/neurochatSettings.js";
import { loadTdha } from "../tdha/tdhaStore.js";

const ui = {
  view: "day",        // day | chat | learn | alike | places | me
  day: null,          // "YYYY-MM-DD" que se mira
  scope: "all",       // all | work | personal
  open: null,         // id de tarea abierta (hoja de detalle)
  abc: false,         // pasos visibles en "Ahora toca"
  busy: false,
  error: "",
  draft: "",
  editFact: null,
  addingFact: false,
  lastPlan: 0,
  openCheck: null,    // id del chequeo con su explicación abierta
  statsWeeks: 1,      // 1 = esta semana · 4 = 4 semanas
  forceAsk: false,
  chatAll: false,     // false = solo lo de hoy
  skipping: null,     // id de la tarea en "No lo haré" (formulario abierto)
  openTrk: null,      // id del seguimiento abierto (hoja de detalle)
  addingTrk: false,   // formulario "＋ Seguir algo" abierto
  jrDraft: "",        // 📝 lo que va escribiendo en la bitácora
  blocking: null,     // id de la entrada «no pude» con los motivos abiertos
  jrAll: false,       // ver todas las entradas del día
  jrAt: null,         // ts al que va la próxima entrada (si se anota a otra hora)
  openPin: null,      // id de la entrada abierta en el gráfico
  ending: null,       // id de la actividad con el modal «¿a qué hora terminaste?»
  endErr: "",
  endVal: "",
  past: null,         // 🕑 «algo que hice antes»: { day, start, end, text, taskId?, gapKey?, editId?, err? }
  recall: null,       // 💬 «recordar mi día»: { day, msgs: [{ role, text, ids?, skipped?, undo? }], draft, busy }
};

/** Mensajes visibles (los vaciados quedan como marca para que la nube no los devuelva). */
const liveChat = (d) => d.chat.filter((m) => m && !m.deleted);

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const WEEK = ["D", "L", "M", "X", "J", "V", "S"];
const PX_PER_MIN = 1.1;

// ---------------------------------------------------------------- contexto calculado

function lastSleepHours(state, now = Date.now()) {
  const log = Array.isArray(state.sleepLog) ? state.sleepLog : [];
  const recent = log
    .filter((e) => e && e.date && Number(e.totalMinutes) > 0)
    .filter((e) => now - Date.parse(`${e.date}T12:00:00`) < 2.2 * 86400000)
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
  return recent[0] ? Number(recent[0].totalMinutes) / 60 : null;
}
function avgSleepHours(state) {
  const log = (Array.isArray(state.sleepLog) ? state.sleepLog : []).filter((e) => e && Number(e.totalMinutes) > 0).slice(-7);
  return log.length ? log.reduce((a, e) => a + Number(e.totalMinutes), 0) / log.length / 60 : null;
}
function tdhaToday(now = Date.now()) {
  try {
    const today = new Date(now).toDateString();
    const e = loadTdha().entries.filter((x) => x && x.state && new Date(x.ts).toDateString() === today).sort((a, b) => b.ts - a.ts)[0];
    return e ? e.state : null;
  } catch (_e) { return null; }
}

/** Todo lo que el planificador y la vista necesitan, calculado una vez. */
function buildCtx(d, state, now = Date.now()) {
  // Tu horario + lo que dijiste en la bitácora («hoy no trabajo», trabajar un sábado)
  const settings = settingsWithDays(d.settings, d.journal || []);
  stampWork(d.journal || [], settings);
  const rhythm = learnRhythm(d.places, settings, now);
  const factor = durationFactor(d.tasks);
  const bias = learnEnergyBias(d.checks, now);
  const today = dayKey(now);
  const sleepToday = lastSleepHours(state, now);
  const sleepAvg = avgSleepHours(state);
  const tdha = tdhaToday(now);
  const routines = (state.routines || []).filter((r) => r && r.active !== false);
  // Las horas que te cuestan: lo que pospones y tus «no pude» por energía o tiempo
  const hourPenalty = postponePenalty([...d.feedback, ...journalFeedback(d.journal || [], now)], now);
  const placeAdj = learnPlaceDrain(d.checks, d.places, now);
  const segCache = {};
  const segmentsFor = (key) => (segCache[key] ||= daySegments(key, { settings, rhythm, placeLog: d.places, now }));
  const curveFor = (key, tasks = d.tasks, segments = segmentsFor(key), { withChecks = true } = {}) => energyCurve(key, {
    settings, segments, tasks, bias, checks: withChecks ? d.checks : [], factor, placeAdj,
    sleepHours: key === today ? (sleepToday ?? sleepAvg) : sleepAvg,
    tdhaState: key === today ? tdha : null,
  });
  // 📌 Seguimientos: a su hora habitual (o un hueco libre); el planificador no pone tareas encima
  const trkCache = {};
  const trackers = (d.trackers || []).filter((t) => t && !t.deleted);
  const trackerSlotsFor = (key) => (trkCache[key] ||= trackers.some((t) => isTrackerOn(t, key)) ? trackerSlots(trackers, key, {
    now, settings, factor, hourPenalty,
    segments: segmentsFor(key),
    curve: curveFor(key),
    blocks: [
      ...fixedBlocks(key, { routines, tasks: d.tasks, settings, factor }),
      ...d.tasks.filter((t) => isOpen(t) && t.plannedAt && dayKey(t.plannedAt) === key).map((t) => ({ start: minOfDay(t.plannedAt), end: minOfDay(t.plannedAt) + realMinutes(t, factor) })),
    ],
  }) : []);
  // Ocupado: seguimientos a su hora + lo que haces ahora y tus costumbres (bitácora)
  const jrBusy = {};
  // Si la tarea es algo que ya sueles hacer, va a esa hora: su propia costumbre no le quita el sitio
  let habits = null;
  const habitsNow = () => (habits ||= learnHabits(d, { now, settings }));
  const hintFor = (t, key) => habitHint(t, key, { habits: habitsNow(), settings });
  const preferFor = (t, key) => hintFor(t, key)?.at ?? null;
  const busyFor = (key, t = null) => {
    const act = t ? hintFor(t, key)?.act : null;
    return [...trackerBusy(trackerSlotsFor(key)), ...(jrBusy[key] ||= journalBusy(d, key, { now, settings })).filter((b) => !act || b.act !== act)];
  };
  return { state, now, today, settings, rhythm, factor, bias, placeAdj, sleepToday, tdha, routines, hourPenalty, segmentsFor, curveFor, trackerSlotsFor, busyFor, preferFor, habitsNow };
}

const lastCheck = (d) => d.checks.reduce((m, c) => (c && (!m || c.ts > m.ts) ? c : m), null);

/** Anota un chequeo de energía con lo que yo calculaba a esa hora y dónde estabas (de ahí aprende). */
function addCheck(d, C, level, ts = Date.now(), source = "app") {
  const key = dayKey(ts);
  const before = { ...d, checks: d.checks.filter((c) => c.ts < ts) };
  const Cb = before === d ? C : buildCtx(before, C.state, ts);
  const predicted = energyAt(Cb.curveFor(key), minOfDay(ts));
  const place = placeAtTs(d.places, ts);
  d.checks.push({ id: uid("ck"), ts, level: clamp(Math.round(level), 1, 5), predicted, ...(place ? { place } : {}), source, updatedAt: ts });
  d.checks.sort((a, b) => a.ts - b.ts);
}

/** Vuelve a ubicar lo que no tiene hora (o se quedó atrás). Guarda si cambió algo. */
function replan(d, C, { save = true } = {}) {
  const r = planTasks(d.tasks, { now: C.now, settings: C.settings, routines: C.routines, factor: C.factor, segmentsFor: C.segmentsFor, curveFor: C.curveFor, hourPenalty: C.hourPenalty, busyFor: C.busyFor, preferFor: C.preferFor });
  for (const m of r.moved) d.feedback.push({ id: uid("fb"), ts: C.now, kind: "missed", taskId: m.id, from: m.from, updatedAt: C.now });
  const before = JSON.stringify(d.tasks.map((t) => [t.id, t.plannedAt]));
  d.tasks = r.tasks;
  ui.lastPlan = C.now;
  const changed = before !== JSON.stringify(d.tasks.map((t) => [t.id, t.plannedAt])) || r.moved.length;
  if (changed && save) saveAgenda(d);
  return r;
}

const energyNow = (C) => energyAt(C.curveFor(C.today), minOfDay(C.now));

/** ⭐ Lo importante de hoy entra solo a tu día, a su hora (una vez por día). @returns {boolean} si agregó algo */
function ensureImportant(d, now = Date.now()) {
  const settings = settingsWithDays(d.settings, d.journal || []);
  const list = importantToSchedule(d, { now, settings });
  if (!list.length) return false;
  const today = dayKey(now);
  const soon = Math.ceil((minOfDay(now) + 5) / 5) * 5;
  for (const h of list) {
    const at = Math.min(Math.max(h.at, soon), 23 * 60 + 55);
    const t = makeTask({ text: h.label, emoji: h.emoji, minutes: h.dur, energy: 2, at: `${today}T${hm(at)}`, source: `habit:${h.act}` }, now);
    t.important = true;
    d.tasks.push(t);
    d.nudges = d.nudges || [];
    d.nudges.push({ id: uid("nd"), key: h.key, ts: now, answer: "auto", updatedAt: now });
  }
  return true;
}

const meCache = {};
/**
 * Cuánto me parezco a ti: las horas que aceptas o cumples de la agenda + lo que calculo de tu día y sí haces
 * (bitácora). Así crece aunque no agendes. pct = null con menos de 5 datos.
 */
function likeMe(d, C) {
  const k = `${C.today}|${(d.journal || []).length}|${(d.journal || []).reduce((m, e) => Math.max(m, e?.updatedAt || 0), 0)}|${(d.activities || []).reduce((m, a) => Math.max(m, a?.updatedAt || 0), 0)}|${d.settingsAt || 0}`;
  if (meCache.k !== k) { meCache.k = k; meCache.g = journalGuess(d, { now: C.now, settings: C.settings }); }
  const a = agendaHits(d.feedback, C.now), g = meCache.g;
  const n = a.n + g.n;
  return { pct: n >= 5 ? Math.round(((a.good + g.good) / n) * 100) : null, agenda: a, journal: g };
}

// ---------------------------------------------------------------- piezas de la vista

const batteryColor = (e) => (e >= 60 ? "#36d399" : e >= 35 ? "#fbbf24" : "#fb7185");
function battery(e, attrs = "") {
  return `<button class="agBattery" ${attrs} aria-label="Energía ${e} de 100">
    <span class="agBat"><i style="width:${clamp(e, 4, 100)}%;background:${batteryColor(e)}"></i></span><b>${e}</b></button>`;
}

function whenLabel(iso, now = Date.now()) {
  if (!iso) return "sin hora";
  const k = dayKey(iso);
  const t = hm(minOfDay(iso));
  if (k === dayKey(now)) return `hoy ${t}`;
  if (k === addDays(dayKey(now), 1)) return `mañana ${t}`;
  return `${new Date(iso).toLocaleDateString("es-PE", { weekday: "short", day: "numeric" })} ${t}`;
}

function taskTags(t, C, { place = true } = {}) {
  const tags = [`⏱ ${fmtMin(realMinutes(t, C.factor))}`, `🔋 ${["", "poca", "poca", "media", "alta", "mucha"][t.energy]} energía`];
  if (t.important) tags.unshift("⭐ importante hoy");
  if (place && t.needs !== "any") tags.push(`${NEEDS[t.needs]?.emoji || ""} ${NEEDS[t.needs]?.label || t.needs}`);
  if (t.due) tags.push(`📅 vence ${new Date(dateAt(t.due, 720)).toLocaleDateString("es-PE", { weekday: "short", day: "numeric" })}`);
  if (t.scope === "work") tags.push("💼 trabajo");
  if (t.postponed >= 2) tags.push(`↻ ${t.postponed}`);
  return tags.map((x) => `<span class="agTag">${esc(x)}</span>`).join("");
}

function meter(n) {
  return `<span class="agMeter" aria-label="Energía ${n} de 5">${[1, 2, 3, 4, 5].map((i) => `<i class="${i <= n ? "f" : ""}"></i>`).join("")}</span>`;
}

function stepsList(t) {
  if (!t.steps?.length) return `<div class="agMuted">Sin pasos todavía.</div>`;
  return `<div class="agAbc">${t.steps.map((s, i) => `
    <label class="agStep${s.done ? " done" : ""}">
      <input type="checkbox" data-ag="step" data-id="${esc(t.id)}" data-i="${i}" ${s.done ? "checked" : ""}/>
      <span class="agStepL">${"ABCDEF"[i]}</span><span>${esc(s.t)}</span>
    </label>`).join("")}</div>`;
}

function weekStrip(d, C) {
  const sel = ui.day || C.today;
  const base = dateAt(sel, 720);
  const monday = new Date(base); monday.setDate(base.getDate() - ((base.getDay() + 6) % 7));
  const days = [...Array(7)].map((_, i) => { const x = new Date(monday); x.setDate(monday.getDate() + i); return dayKey(x); });
  const colors = { free: "rgba(255,255,255,.18)", light: "#36d399", medium: "#fbbf24", heavy: "#fb7185" };
  return `<div class="agWeek">
    <button class="agWkNav" data-ag="week" data-n="-7" aria-label="Semana anterior">‹</button>
    ${days.map((k) => {
      const dt = dateAt(k, 720);
      return `<button class="agD${k === sel ? " on" : ""}${k === C.today ? " today" : ""}" data-ag="day" data-k="${k}">
        <small>${WEEK[dt.getDay()]}</small><b>${dt.getDate()}</b><span class="agDot" style="background:${colors[dayLoad(d.tasks, k, C.factor)]}"></span></button>`;
    }).join("")}
    <button class="agWkNav" data-ag="week" data-n="7" aria-label="Semana siguiente">›</button>
  </div>`;
}

/** "No lo haré": por qué (opcional), para aprender. */
function skipForm(t) {
  return `<div class="agSkip" data-skip-card="${esc(t.id)}">
    <div class="agK">🚫 No lo haré · ¿por qué? <span class="agMuted">(opcional)</span></div>
    <div class="agSkipChips">${SKIP_REASONS.map((r) => `<button type="button" class="agChip" data-ag="skip-reason" data-r="${r.id}">${esc(r.label)}</button>`).join("")}</div>
    <textarea class="agIn" rows="2" maxlength="300" data-skip-note placeholder="Escríbelo con tus palabras: qué pasó, qué te frenó…"></textarea>
    <div class="agBtns">
      <button class="agB" data-ag="skip-cancel">Cancelar</button>
      <button class="agB p" data-ag="skip-save" data-id="${esc(t.id)}">Guardar</button>
    </div>
  </div>`;
}

function nowCard(d, C, place) {
  const t = nowTask(d.tasks, { now: C.now, place, factor: C.factor });
  if (!t) {
    const open = d.tasks.filter(isOpen).length;
    return `<div class="agNow agNow--empty"><div class="agK">⚡ Ahora toca</div>
      <div class="agH">${open ? "Nada por ahora 😌" : "Libre. Cuéntame qué tienes pendiente 👇"}</div>
      ${open ? `<div class="agMuted">Lo siguiente aparece aquí cuando sea su hora.</div>` : ""}</div>`;
  }
  const started = t.startedAt && C.now - t.startedAt < 8 * 3600000;
  const soon = Date.parse(t.plannedAt) <= C.now + 30 * 60000;
  return `<div class="agNow${t.scope === "work" ? " work" : ""}">
    <div class="agK">${soon ? "⚡ Ahora toca" : "⏭ Lo siguiente"} · ${esc(whenLabel(t.plannedAt, C.now))}${started ? ` · ▶ empezaste ${hm(minOfDay(t.startedAt))}` : ""}</div>
    <div class="agH">${esc(t.emoji)} ${esc(t.text)}</div>
    <div class="agTags">${taskTags(t, C)}</div>
    ${ui.abc ? stepsList(t) : ""}
    ${ui.skipping === t.id ? skipForm(t) : `
    <div class="agBtns">
      <button class="agB" data-ag="abc">${ui.abc ? "Ocultar" : "Ver ABC"}</button>
      ${started ? "" : `<button class="agB" data-ag="start" data-id="${esc(t.id)}">▶ Empezar</button>`}
      <button class="agB" data-ag="later" data-id="${esc(t.id)}">Más tarde</button>
      <button class="agB p" data-ag="done" data-id="${esc(t.id)}">✓ Hecho</button>
    </div>
    <div class="agBtns"><button class="agB agBNo" data-ag="skip-open" data-id="${esc(t.id)}">🚫 No lo haré</button></div>`}
  </div>`;
}

function energyAsk(d, C) {
  const nowMin = minOfDay(C.now);
  const s = C.settings;
  if (!ui.forceAsk && (nowMin < parseHM(s.wake) + 30 || nowMin > parseHM(s.sleep) - 30)) return "";
  const last = lastCheck(d);
  if (!ui.forceAsk && last && C.now - last.ts < (Number(s.askEvery) || 3) * 3600000) return "";
  const q = ui.forceAsk === "home" ? "🏠 ¿Cómo llegas de energía?" : "🔋 ¿Cómo vas de energía?";
  return `<div class="agAsk"><span>${q}${last ? `<small class="agMuted"> · última: ${last.level} a las ${hm(minOfDay(last.ts))}</small>` : ""}</span>
    <div class="agLevels">${[1, 2, 3, 4, 5].map((n) => `<button class="agLvl" data-ag="energy" data-n="${n}">${n}</button>`).join("")}</div></div>`;
}

function proposalCard(d) {
  const f = d.facts.find((x) => x && !x.deleted && x.status === "proposed");
  if (!f) return "";
  return `<div class="agNew">💡 <b>Noté algo:</b> ${esc(f.text)}
    <div class="agBtns"><button class="agB" data-ag="fact-no" data-id="${esc(f.id)}">No es así</button><button class="agB p" data-ag="fact-yes" data-id="${esc(f.id)}">Sí, apréndelo</button></div></div>`;
}

function paymentsCard(d, ctx, C) {
  let pays = [];
  try { pays = (ctx.duePayments?.() || []); } catch (_e) { pays = []; }
  const nowD = new Date(C.now);
  const soon = pays.filter((p) => {
    if (!p || !p.dueDay) return false;
    if (d.tasks.some((t) => t.source === `finance:${p.id}` && !t.deleted)) return false;
    const due = new Date(nowD.getFullYear(), nowD.getMonth(), Number(p.dueDay));
    const days = Math.round((due - new Date(nowD.getFullYear(), nowD.getMonth(), nowD.getDate())) / 86400000);
    p._days = days;
    return days >= -3 && days <= 5;
  }).slice(0, 3);
  if (!soon.length) return "";
  return `<div class="agPays"><div class="agK">💳 Pagos que vencen pronto</div>
    ${soon.map((p) => `<div class="agPay"><span>${esc(p.name)}${p.amount ? ` · S/ ${Number(p.amount).toFixed(2)}` : ""}<small>${p._days < 0 ? `venció hace ${-p._days} d` : p._days === 0 ? "vence hoy" : `vence en ${p._days} d`}</small></span>
      <button class="agB p" data-ag="pay" data-id="${esc(p.id)}" data-name="${esc(p.name)}" data-day="${esc(p.dueDay)}">＋ Agendar</button></div>`).join("")}</div>`;
}

/** Línea de tiempo del día con la ola de energía y los lugares. */
function timeline(d, C, key) {
  const s = C.settings;
  const wakeH = Math.floor(parseHM(s.wake, 420) / 60) * 60;
  // Hoy: desde una hora antes de ahora (lo de la mañana ya pasó)
  // …salvo que hayas marcado tu energía antes: entonces desde tu primera marca, para verla
  const firstCheck = d.checks.filter((c) => c && dayKey(c.ts) === key).reduce((m, c) => Math.min(m, minOfDay(c.ts)), 1440);
  // …y si anotaste algo en la bitácora, desde tu primera entrada, para ver el día completo
  const dayEntries = entriesOn(d.journal || [], key);
  const firstEntry = dayEntries.length ? minOfDay(dayEntries[0].ts) : 1440;
  const startMin0 = key === C.today ? Math.max(wakeH, Math.min(Math.floor(minOfDay(C.now) / 60) * 60 - 60, Math.ceil((parseHM(s.sleep, 1380) || 1440) / 60) * 60 - 180, Math.floor(firstCheck / 60) * 60)) : wakeH;
  const startMin = Math.min(startMin0, Math.floor(firstEntry / 60) * 60);
  const endMin = Math.ceil((parseHM(s.sleep, 1380) || 1440) / 60) * 60;
  const H = (endMin - startMin) * PX_PER_MIN;
  const y = (m) => (m - startMin) * PX_PER_MIN;
  const segs = C.segmentsFor(key);
  const curve = C.curveFor(key);
  let bottomExtra = 0;
  // Ola de energía (de derecha a izquierda: más energía = más ancho)
  const W = 100;
  const curveV = curve.filter((p) => p.min >= startMin);
  const pts = curveV.map((p) => `${(W - p.e * 0.9).toFixed(1)},${y(p.min).toFixed(1)}`);
  const wave = pts.length ? `<svg class="agWave" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
      <defs><linearGradient id="agEg" x1="1" y1="0" x2="0" y2="0"><stop offset="0" stop-color="#36d399" stop-opacity=".28"/><stop offset="1" stop-color="#36d399" stop-opacity="0"/></linearGradient></defs>
      <path d="M${W},${y(curveV[0].min)} L${pts.join(" L")} L${W},${y(curveV[curveV.length - 1].min)} Z" fill="url(#agEg)"/>
      <polyline points="${pts.join(" ")}" fill="none" stroke="#36d399" stroke-opacity=".55" stroke-width="1.6" vector-effect="non-scaling-stroke"/></svg>` : "";
  // Lo que yo calculaba sin tus marcas (punteado) y tus marcas (puntitos)
  const dayChecks = d.checks.filter((c) => c && dayKey(c.ts) === key && minOfDay(c.ts) >= startMin);
  let calcLine = "";
  if (dayChecks.length) {
    const calc = C.curveFor(key, d.tasks, segs, { withChecks: false }).filter((p) => p.min >= startMin);
    calcLine = `<svg class="agWave" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><polyline points="${calc.map((p) => `${(W - p.e * 0.9).toFixed(1)},${y(p.min).toFixed(1)}`).join(" ")}" fill="none" stroke="#fff" stroke-opacity=".35" stroke-width="1.3" stroke-dasharray="4 4" vector-effect="non-scaling-stroke"/></svg>`;
  }
  const lvlColor = ["", "#fb7185", "#fb923c", "#fbbf24", "#a3e635", "#36d399"];
  const dots = dayChecks.map((c) => {
    const m = minOfDay(c.ts);
    const e = levelToEnergy(c.level);
    const x = `calc(38px + (100% - 38px) * ${((W - e * 0.9) / W).toFixed(3)})`;
    const open = ui.openCheck === c.id;
    const pl = (c.predicted + 10) / 20;
    const diff = Number.isFinite(c.predicted) ? Math.round((c.level - pl) * 10) / 10 : null;
    const why = diff == null ? "" : Math.abs(diff) < 0.5 ? "justo lo que calculaba 👌" : diff < 0 ? `yo calculaba ${Math.round(pl)} → bajo la ola` : `yo calculaba ${Math.round(pl)} → subo la ola`;
    return `<button class="agDotC" data-ag="check" data-id="${esc(c.id)}" style="left:${x};top:${y(m)}px;background:${lvlColor[c.level]}" aria-label="Marcaste ${c.level} a las ${hm(m)}">${c.level}</button>
      ${open ? `<div class="agTip" style="top:${y(m) + 14}px">${c.level <= 2 ? "😮‍💨" : c.level >= 4 ? "💪" : "🙂"} Marcaste <b>${c.level}</b> a las ${hm(m)}${c.place ? ` ${esc(PLACES[c.place]?.verb || "")}` : ""}<br/>${why}</div>` : ""}`;
  }).join("");
  const hours = [];
  for (let m = startMin; m <= endMin; m += 60) hours.push(`<div class="agHr" style="top:${y(m) - 6}px">${hm(m)}</div><div class="agHl" style="top:${y(m)}px"></div>`);
  const placeColor = { work: "#38bdf8", bus: "#22d3ee", walk: "#a78bfa", home: "#f472b6", out: "#fbbf24" };
  const ctxBars = segs.filter((g) => g.end > startMin).map((g) => ({ ...g, start: Math.max(g.start, startMin) })).map((g) => `<div class="agCtx${g.real ? " real" : ""}" style="top:${y(g.start)}px;height:${Math.max(3, (g.end - g.start) * PX_PER_MIN - 2)}px;background:${placeColor[g.place]}" title="${esc(PLACES[g.place].label)} ${hm(g.start)}–${hm(g.end)}"></div>
    ${(g.end - g.start) >= 25 && g.place !== "home" ? `<div class="agCtxL" style="top:${y(g.start) + 2}px">${PLACES[g.place].emoji} ${esc(PLACES[g.place].label.toLowerCase())}${g.learned ? " · aprendido" : ""}</div>` : ""}`).join("");
  const blocks = [];
  for (const b of fixedBlocks(key, { routines: C.routines, tasks: [], settings: s })) {
    blocks.push({ start: b.start, end: b.end, html: (top, h) => `<div class="agBlk fix" style="top:${top}px;height:${h}px">🔁 <div>${esc(b.title)}<small>${hm(b.start)} · rutina</small></div></div>` });
  }
  if (ui.scope !== "work") {
    for (const sl of C.trackerSlotsFor(key)) {
      if (sl.start == null) continue;
      const tr = sl.tracker;
      const done = sl.kind === "done";
      const note = done ? "hecho" : sl.kind === "usual" ? "a tu hora de siempre" : "propuesta";
      blocks.push({ start: sl.start, end: sl.end, html: (top, h) => `<button class="agBlk trk${done ? " done" : ""}${sl.kind === "proposed" ? " soft" : ""}" data-ag="trk-open" data-id="${esc(tr.id)}" style="top:${top}px;height:${h}px">
        <span class="agBlkE">${done ? "✓" : esc(tr.emoji)}</span><div>${esc(tr.text)}<small>${hm(sl.start)} · 📌 ${esc(trackerProgress(tr, key).toLowerCase())} · ${note}</small></div></button>` });
    }
  }
  // 🔮 Tu día probable: lo que sueles hacer, a su hora, aunque no agendes nada (tocar = agendarlo)
  if (ui.scope !== "work") {
    for (const h of expectedDay(d, key, { now: C.now, settings: s, habits: C.habitsNow() })) {
      blocks.push({ start: h.start, end: h.end, html: (top, hh) => `<button class="agBlk hab" data-ag="habit-add" data-k="${esc(key)}" data-act="${esc(h.act)}" data-l="${esc(h.label)}" data-e="${esc(h.emoji)}" data-m="${h.start}" data-d="${h.end - h.start}" style="top:${top}px;height:${hh}px" aria-label="${esc(h.label)}, sueles a las ${hm(h.start)}. Toca para agendarlo">
        <span class="agBlkE">${esc(h.emoji)}</span><div>${esc(h.label)}<small>~${hm(h.start)} · sueles hacerlo (${h.days} de ${h.of} días) · toca para agendar</small></div></button>` });
    }
  }
  const tasks = d.tasks.filter((t) => isOpen(t) && t.plannedAt && dayKey(t.plannedAt) === key && (ui.scope === "all" || t.scope === ui.scope));
  const done = d.tasks.filter((t) => t && !t.deleted && t.status === "done" && t.doneAt && dayKey(t.doneAt) === key && (ui.scope === "all" || t.scope === ui.scope));
  for (const t of tasks) {
    const st = minOfDay(t.plannedAt);
    const dur = realMinutes(t, C.factor);
    const cls = t.source?.startsWith("finance:") || /pagar|pago/i.test(t.text) ? "pay" : t.scope === "work" ? "work" : "ai";
    blocks.push({ start: st, end: st + dur, html: (top, h) => `<button class="agBlk ${cls}${t.accepted || t.fixedAt ? "" : " soft"}" data-ag="open" data-id="${esc(t.id)}" style="top:${top}px;height:${h}px">
      <span class="agBlkE">${esc(t.emoji)}</span><div>${esc(t.text)}<small>${hm(st)} · ${esc(PLACES[t.plannedPlace || ""]?.verb || NEEDS[t.needs]?.label || "")} · ${fmtMin(dur)}${t.accepted || t.fixedAt ? "" : " · propuesta"}</small></div></button>` });
  }
  for (const t of done) {
    const st = minOfDay(t.doneAt) - Math.min(realMinutes(t, C.factor), t.actualMinutes || realMinutes(t, C.factor));
    if (minOfDay(t.doneAt) < startMin) continue;
    blocks.push({ start: Math.max(startMin, st), end: minOfDay(t.doneAt), html: (top, h) => `<button class="agBlk done" data-ag="open" data-id="${esc(t.id)}" style="top:${top}px;height:${h}px">✓ <div>${esc(t.text)}</div></button>` });
  }
  const nowLine = key === C.today ? `<div class="agNowLine" style="top:${y(minOfDay(C.now))}px"></div>` : "";
  // 📝 Bitácora: etiquetas a su hora (sin encimarse) y los huecos sin anotar, rayados
  // Actividades con su duración: barras a la derecha, de su inicio a su fin
  const spans = activitySpans(d.journal || [], C.now);
  const spanById = Object.fromEntries(spans.map((x) => [x.e.id, x]));
  const actBars = spans.filter((x) => (x.status === "ok" || x.status === "open") && (dayKey(x.start) === key || dayKey(x.end) === key)).map((x) => {
    const a0 = dayKey(x.start) === key ? minOfDay(x.start) : 0;
    const b0 = dayKey(x.end) === key ? minOfDay(x.end) : 1440;
    if (b0 <= startMin) return "";
    const a1 = Math.max(a0, startMin);
    const h = Math.max(18, (b0 - a1) * PX_PER_MIN - 2);
    const ac = actOf(d, x.e);
    return `<button class="agAct${x.e.kind === "distracted" ? " d" : ""}${x.sub ? " sub" : ""}${x.work ? " w" : ""}${x.status === "open" ? " open" : ""}${x.e.est ? " est" : ""}" data-ag="jr-pin" data-id="${esc(x.e.id)}" style="top:${y(a1)}px;height:${h}px" title="${esc(x.e.text)}">
      <span>${esc(ac?.emoji || "⏺️")} ${esc(ac?.label || x.e.text)}</span>${h >= 30 ? `<small>${x.e.est ? "≈ " : ""}${hm(a0)}–${x.status === "open" ? (x.work ? `ahora · sales ${hm(minOfDay(x.until))}` : "ahora") : hm(b0)} · ${fmtDur(x.dur)}</small>` : ""}</button>`;
  }).join("");
  let pinBottom = -99;
  const pins = dayEntries.filter((e) => minOfDay(e.ts) >= startMin && !(isActivity(e) && spanById[e.id] && (spanById[e.id].status === "ok" || spanById[e.id].status === "open"))).map((e) => {
    const m = minOfDay(e.ts);
    const top = Math.max(y(m) - 9, pinBottom + 2);
    pinBottom = top + 18;
    const cls = e.kind === "blocked" ? " b" : e.kind === "distracted" ? " d" : "";
    const short = e.kind === "blocked" ? `No pude: ${e.thing || e.text}` : `${e.text}${spanById[e.id]?.status === "ask" ? " · ¿cuánto?" : ""}`;
    const open = ui.openPin === e.id;
    return `<button class="agPin${cls}" data-ag="jr-pin" data-id="${esc(e.id)}" style="top:${top}px" title="${esc(e.text)}">${KINDS[e.kind]?.emoji ? `${KINDS[e.kind].emoji} ` : ""}${hm(m)} ${esc(short.length > 26 ? `${short.slice(0, 25)}…` : short)}</button>
      ${open ? `<div class="agTip agPinTip${cls}" style="top:${top + 22}px"><b>${esc(e.text)}</b>${(e.reasons || []).length ? `<br/>${e.reasons.map((r) => esc(shortReason(r).toLowerCase())).join(" · ")}` : ""}${e.note ? `<br/>“${esc(e.note)}”` : ""}${contextBits(e, PLACES).length ? `<br/><span class="agMuted">${esc(contextBits(e, PLACES).join(" · "))}</span>` : ""}</div>` : ""}`;
  }).join("");
  if (pinBottom > 0) bottomExtra = pinBottom;
  const openSpan = ui.openPin && spanById[ui.openPin] && (spanById[ui.openPin].status === "ok" || spanById[ui.openPin].status === "open") ? spanById[ui.openPin] : null;
  const actTip = openSpan && (dayKey(openSpan.start) === key) ? `<div class="agTip agPinTip" style="top:${y(Math.max(minOfDay(openSpan.start), startMin)) + 20}px"><b>${esc(actName(d, openSpan.e))}</b> · ${fmtDur(openSpan.dur)}<br/>«${esc(openSpan.e.text)}» ${hm(minOfDay(openSpan.start))}–${openSpan.status === "open" ? "ahora" : hm(minOfDay(openSpan.end))}${contextBits(openSpan.e, PLACES).length ? `<br/><span class="agMuted">${esc(contextBits(openSpan.e, PLACES).join(" · "))}</span>` : ""}</div>` : "";
  const showGaps = dayEntries.length || key === C.today;
  const gaps = showGaps ? dayGaps(d, key, { now: C.now, settings: s }).gaps.filter((g) => g.end > startMin).map((g) => {
    const a = Math.max(g.start, startMin);
    const mid = Math.round((g.start + g.end) / 2);
    return `<button class="agGap" data-ag="past-open" data-k="${esc(key)}" data-s="${hm(g.start)}" data-e="${hm(g.end)}" data-m="${mid}" style="top:${y(a)}px;height:${Math.max(16, (g.end - a) * PX_PER_MIN)}px"><span>🕳️ ${hm(g.start)}–${hm(g.end)} sin anotar${key === C.today || key === addDays(C.today, -1) ? `<small>toca para contarme qué hiciste</small>` : ""}</span></button>`;
  }).join("") : "";
  // Las cortas tienen un alto mínimo: si se encimarían, van lado a lado (en su hora real)
  const items = blocks.filter((b) => b.end > startMin).sort((a, b) => a.start - b.start).map((b) => {
    const top = y(Math.max(b.start, startMin));
    return { b, top, h: Math.max(28, (b.end - b.start) * PX_PER_MIN - 3) };
  });
  const laid = [];
  let bottom = 0;
  for (let i = 0; i < items.length;) {
    // Un grupo: bloques que se tocan visualmente
    const group = [items[i]];
    let gEnd = items[i].top + items[i].h;
    let j = i + 1;
    while (j < items.length && items[j].top < gEnd + 2) { group.push(items[j]); gEnd = Math.max(gEnd, items[j].top + items[j].h); j++; }
    const lanes = [];
    for (const it of group) {
      let l = lanes.findIndex((end) => end <= it.top + 1);
      if (l < 0) { l = lanes.length; lanes.push(0); }
      lanes[l] = it.top + it.h + 2;
      it.lane = l;
    }
    const n = Math.min(lanes.length, 3);
    for (const it of group) {
      const html = it.b.html(it.top, it.h);
      const lane = Math.min(it.lane, n - 1);
      laid.push(n > 1 ? html.replace('style="', `style="left:calc(48px + (100% - 52px) * ${lane}/${n});right:auto;width:calc((100% - 52px) / ${n} - 4px);`) : html);
    }
    bottom = Math.max(bottom, gEnd);
    i = j;
  }
  return `<div class="agTl" style="height:${Math.max(H, bottom, bottomExtra) + 12}px">${wave}${calcLine}${hours.join("")}${ctxBars}${gaps}${laid.join("")}${actBars}${nowLine}${dots}${pins}${actTip}</div>`;
}

// ---------------------------------------------------------------- 📌 seguimiento (cosas de varios días)

function trackerForm() {
  return `<form class="agTrkForm" data-ag-form="newtrk">
    <div class="agRowF" style="margin-top:0">
      <label style="flex:0 0 56px;min-width:56px">Emoji <input class="agIn" name="emoji" maxlength="4" placeholder="📌"/></label>
      <label style="flex:3">¿Qué quieres seguir? <input class="agIn" name="text" maxlength="120" required placeholder="Tomar el antibiótico, regar la planta…"/></label>
    </div>
    <div class="agRowF">
      <label>Días <input class="agIn" name="days" type="number" min="0" max="365" placeholder="sin fin"/></label>
      <label>Desde <input class="agIn" name="start" type="date" value="${esc(ui.day || dayKey())}"/></label>
      <label>Min <input class="agIn agInS" name="minutes" type="number" min="2" max="240" value="10"/></label>
    </div>
    <div class="agRowF">
      <label>Dónde <select class="agIn" name="needs">${Object.values(NEEDS).map((n) => `<option value="${n.id}">${n.emoji} ${esc(n.label)}</option>`).join("")}</select></label>
    </div>
    <div class="agMuted" style="margin-top:6px">Márcalo cada vez que lo hagas: con las horas que marques aprendo cuándo sueles hacerlo y lo pongo en tu día a esa hora.</div>
    <div class="agBtns"><button type="button" class="agB" data-ag="trk-cancel">Cancelar</button><button class="agB p" type="submit">＋ Empezar a seguir</button></div>
  </form>`;
}

function trackerCard(d, C, key) {
  const slots = C.trackerSlotsFor(key);
  if (!slots.length && !ui.addingTrk) {
    return `<div class="agTrk agTrk--empty"><button class="agLinkB" data-ag="trk-add">📌 ＋ Seguir algo varios días</button></div>`;
  }
  const isToday = key === C.today;
  const rows = slots.map((sl) => {
    const t = sl.tracker;
    const hist = trackerHistory(t, key, 7).map((h) => `<i class="${h.done ? "f" : h.on ? "" : "off"}" title="${esc(h.key)}"></i>`).join("");
    const done = sl.kind === "done";
    const when = done ? `✓ hecho a las ${hm(minOfDay(sl.doneAt))}` : sl.kind === "usual" ? `🕗 ${hm(sl.start)} · ${esc(usualLabel(sl.usual))}` : sl.kind === "proposed" ? `🕑 te propongo ${hm(sl.start)} · ${esc(usualLabel(sl.usual))}` : key < C.today ? "no lo marcaste" : `${esc(usualLabel(sl.usual))}`;
    const btn = isToday && !done ? `<button class="agTrkOk" data-ag="trk-log" data-id="${esc(t.id)}" aria-label="Marcar ${esc(t.text)} como hecho">✓</button>`
      : done ? `<span class="agTrkOk on" aria-hidden="true">✓</span>` : "";
    return `<div class="agTrkRow${done ? " done" : ""}">
      <button class="agTrkMain" data-ag="trk-open" data-id="${esc(t.id)}">
        <span class="agTrkT">${esc(t.emoji)} ${esc(t.text)} <small>${esc(trackerProgress(t, key))}</small></span>
        <span class="agTrkW">${when}</span>
        <span class="agTrkH">${hist}</span>
      </button>${btn}</div>`;
  }).join("");
  return `<div class="agTrk"><div class="agTrkTop"><span class="agK">📌 Seguimiento</span>${ui.addingTrk ? "" : `<button class="agLinkB" data-ag="trk-add">＋ Seguir algo</button>`}</div>
    ${rows}
    ${ui.addingTrk ? trackerForm() : ""}</div>`;
}

function trackerSheet(d, C) {
  const t = (d.trackers || []).find((x) => x.id === ui.openTrk && !x.deleted);
  if (!t) return "";
  const key = ui.day || C.today;
  const logs = liveLogs(t).sort((a, b) => b.ts - a.ts);
  const end = trackerEndDay(t);
  const sl = C.trackerSlotsFor(key).find((x) => x.tracker.id === t.id);
  const p = (n) => String(n).padStart(2, "0");
  const nowD = new Date(C.now);
  const local = `${key}T${key === C.today ? `${p(nowD.getHours())}:${p(nowD.getMinutes())}` : sl?.usual ? hm(sl.usual.min) : "12:00"}`;
  const byDay = {};
  for (const l of logs) (byDay[dayKey(l.ts)] ||= []).push(l);
  return `<div class="agSheetBg" data-ag="close-sheet"></div>
  <div class="agSheet" role="dialog" aria-label="${esc(t.text)}">
    <div class="agSheetH"><span>${esc(t.emoji)} ${esc(t.text)}</span></div>
    <div class="agTags"><span class="agTag">📌 ${esc(isTrackerOn(t, key) ? trackerProgress(t, key) : t.status === "done" ? "Terminado" : "Fuera de fechas")}</span><span class="agTag">📅 desde ${esc(t.startDay)}${end ? ` hasta ${esc(end)}` : " · sin fin"}</span><span class="agTag">⏱ ${fmtMin(t.minutes)}</span>${t.needs !== "any" ? `<span class="agTag">${NEEDS[t.needs]?.emoji || ""} ${esc(NEEDS[t.needs]?.label || "")}</span>` : ""}</div>
    <div class="agSlot">${sl ? (sl.kind === "done" ? `✓ Hecho a las <b>${hm(minOfDay(sl.doneAt))}</b>` : sl.start != null ? `${sl.kind === "usual" ? "🕗 En tu día a las" : "🕑 Te propongo"} <b>${hm(sl.start)}</b>` : "🧺 Sin hora para este día") : "—"} · ${esc(usualLabel(sl?.usual))}</div>
    <form class="agRowF" data-ag-form="trklog" data-id="${esc(t.id)}" style="align-items:flex-end">
      <label>¿Cuándo lo hiciste? <input class="agIn" type="datetime-local" name="at" value="${esc(local)}"/></label>
      <button class="agB p" type="submit" style="flex:0">✓ Marcar</button>
    </form>
    <div class="agK" style="margin-top:12px">Historial (${logs.length})</div>
    <div class="agTrkLog">${logs.length ? Object.entries(byDay).slice(0, 14).map(([k, ls]) => `<div class="agTrkLogR"><span>${esc(dateAt(k, 720).toLocaleDateString("es-PE", { weekday: "short", day: "numeric", month: "short" }))}</span>
      <span>${ls.map((l) => `<button class="agChip" data-ag="trk-unlog" data-id="${esc(t.id)}" data-l="${esc(l.id)}" title="Quitar esta marca">${hm(minOfDay(l.ts))} ×</button>`).join(" ")}</span></div>`).join("") : `<div class="agMuted">Todavía no lo marcas. Cada ✓ me enseña tu hora.</div>`}</div>
    <div class="agBtns">
      ${t.status === "active" ? `<button class="agB" data-ag="trk-end" data-id="${esc(t.id)}">🏁 Terminar</button>` : `<button class="agB" data-ag="trk-reopen" data-id="${esc(t.id)}">↺ Seguir de nuevo</button>`}
      <button class="agB danger" data-ag="trk-del" data-id="${esc(t.id)}">🗑 Borrar</button>
      <button class="agB" data-ag="close-sheet">Cerrar</button>
    </div>
  </div>`;
}

// ---------------------------------------------------------------- 📝 bitácora

/** 🏖️ Por qué no trabajas hoy (se anota en la bitácora y el día se arma como fin de semana). */
const DAY_OFF_REASONS = [
  { id: "enfermo", label: "🤒 Estoy enfermo", note: "enfermo" },
  { id: "libre", label: "🏖️ Día libre", note: "día libre" },
  { id: "feriado", label: "🎉 Feriado", note: "feriado" },
  { id: "vacaciones", label: "✈️ Vacaciones", note: "vacaciones" },
  { id: "otro", label: "✏️ Otra cosa", note: "" },
];

function journalBlockForm(e, d) {
  const t = e.taskId ? d.tasks.find((x) => x.id === e.taskId) : null;
  return `<div class="agJrBlk" data-jr-card="${esc(e.id)}">
    <div class="agK">😩 ¿Qué te frenó? <span class="agMuted">(toca 1 o más, o salta)</span></div>
    <div class="agMuted agJrWhat">${esc(e.thing || e.text)}${t ? ` · unido a ${esc(t.emoji)} ${esc(t.text)}` : ""}</div>
    <div class="agSkipChips">${BLOCK_REASONS.map((r) => `<button type="button" class="agChip${(e.reasons || []).includes(r.id) ? " on" : ""}" data-ag="jr-reason" data-r="${r.id}">${esc(r.label)}</button>`).join("")}</div>
    <textarea class="agIn" rows="2" maxlength="300" data-jr-note placeholder="Con tus palabras (opcional): «el baño estaba frío y me dio flojera…»">${esc(e.note || "")}</textarea>
    <div class="agBtns">
      <button class="agB" data-ag="jr-skip">Saltar</button>
      <button class="agB p" data-ag="jr-save" data-id="${esc(e.id)}">Guardar</button>
    </div>
  </div>`;
}

function journalRow(e, sp, d, inWork = false) {
  const blk = e.kind === "blocked";
  const durTxt = !sp ? "" : sp.status === "open" ? ` · ahora (${fmtDur(sp.dur)}${sp.work ? `, sales ${hm(minOfDay(sp.until))}` : ""})` : sp.status === "ok" ? ` · ${sp.work || e.slp ? `${hm(minOfDay(sp.start))}–${hm(minOfDay(sp.end))}, ` : ""}${fmtDur(sp.dur)}` : sp.status === "ask" ? " · ¿cuánto?" : "";
  const approx = e.est || e.endSrc === "est";
  const emoji = KINDS[e.kind]?.emoji || "";
  const ctxLine = contextBits(e, PLACES);
  const a = sp ? actOf(d, e) : null;
  const inner = `<span class="agJrTx">${a ? `${esc(a.emoji)} ` : emoji ? `${emoji} ` : ""}${esc(e.text)}${e.what ? ` <b>${esc(e.what)}</b>` : ""}${durTxt ? `<span class="agJrDur">${esc(approx ? durTxt.replace(" · ", " · ≈") : durTxt)}</span>` : ""}${(e.reasons || []).filter((r) => !(e.kind === "distracted" && r === "distraje")).map((r) => `<span class="agJrTag">${esc(shortReason(r).toLowerCase())}</span>`).join("")}${blk && !(e.reasons || []).length ? `<span class="agJrTag q">¿qué te frenó?</span>` : ""}</span>
    ${e.note ? `<span class="agSkipNote">“${esc(e.note)}”</span>` : ""}
    ${e.slp ? `<span class="agJrCtx">🌙 de tu card de sueño</span>` : ""}
    ${ctxLine.length && blk ? `<span class="agJrCtx">${esc(ctxLine.join(" · "))}</span>` : ""}`;
  return `<div class="agJrE${blk ? " blk" : ""}${e.est ? " est" : ""}${inWork ? " sub" : ""}${sp?.work ? " w" : ""}">
    <span class="agJrT">${inWork ? "↳ " : ""}${e.est ? "≈" : ""}${hm(minOfDay(e.ts))}</span>
    ${blk ? `<button class="agJrM" data-ag="jr-open" data-id="${esc(e.id)}">${inner}</button>` : sp ? `<button class="agJrM" data-ag="jr-end" data-id="${esc(e.id)}" aria-label="${e.est ? "Aproximado: toca para corregir" : "¿A qué hora terminó?"}">${inner}</button>` : `<div class="agJrM">${inner}</div>`}
    <button class="agJrDel" data-ag="jr-del" data-id="${esc(e.id)}" aria-label="Borrar esta entrada">×</button>
  </div>`;
}

const END_ERR = { bad: "Pon una hora (HH:MM)", before: "Esa hora es antes de que empezara", future: "Esa hora todavía no llega", missing: "Ya no encuentro esa actividad" };

/** Un aviso a la vez: tarea sin noticias, hueco de ahora o lo de ayer. */
const actOf = (d, e) => (e?.act ? liveActivities(d).find((a) => a.id === e.act) : null);
const actName = (d, e) => { const a = actOf(d, e); return a ? `${a.emoji} ${a.label}` : e?.text || ""; };
const fmtDur = (m) => (m == null ? "" : m < 1 ? "<1 min" : fmtMin(m));

function journalNudge(d, C) {
  // ⏱ Lo que quedó abierto demasiado: fue un olvido, no aprendo de ese tiempo
  const ask = durationToAsk(d.journal || [], C.now);
  if (ask) {
    const typ = typicalDurations(d.journal || [], C.now)[ask.e.act];
    const when = dayKey(ask.start) === C.today ? `a las ${hm(minOfDay(ask.start))}` : `ayer a las ${hm(minOfDay(ask.start))}`;
    return `<div class="agNd">⏱ <b>${esc(actName(d, ask.e))}</b> empezó ${when} y ${ask.open ? "sigue abierto" : "quedó abierto"} mucho rato. ¿Cuánto te demoró?
      <div class="agNdB">${durationOptions(typ).map((m) => `<button class="agChip" data-ag="dur" data-id="${esc(ask.e.id)}" data-v="${m}">${fmtMin(m)}</button>`).join("")}
        ${ask.open ? `<button class="agChip" data-ag="dur" data-id="${esc(ask.e.id)}" data-v="still">🔄 Sigo en eso</button>` : ""}
        <button class="agChip" data-ag="jr-end" data-id="${esc(ask.e.id)}">🕑 Terminé a las…</button>
        <button class="agChip" data-ag="dur" data-id="${esc(ask.e.id)}" data-v="unknown">🤷 No sé</button></div>
      <div class="agMuted" style="margin-top:4px">${typ?.n >= 3 ? `Normalmente te toma ${fmtMin(typ.median)}. ` : ""}El resto queda como hueco hasta lo siguiente que escribiste.</div></div>`;
  }
  const n = pickNudge(d, { now: C.now, settings: C.settings, place: currentPlace(d, C.now) });
  if (!n) return "";
  const k = `data-key="${esc(n.key)}"`;
  const x = `<button class="agNdX" data-ag="nd-skip" ${k} aria-label="Ahora no">×</button>`;
  if (n.kind === "task") {
    const imp = (d.tasks || []).find((t) => t.id === n.taskId)?.important;
    return `<div class="agNd t">${x}${imp ? "⭐ " : ""}${esc(n.emoji || "📌")} Hoy tenías <b>${esc(n.text)}</b> a las ${hm(n.at)} y no anotaste nada. ¿Pudiste?
      <div class="agNdB"><button class="agChip" data-ag="nd-yes" ${k} data-id="${esc(n.taskId)}">✓ Sí</button><button class="agChip" data-ag="nd-no" ${k} data-id="${esc(n.taskId)}">😩 No pude</button></div></div>`;
  }
  if (n.kind === "gap") {
    return `<div class="agNd">${x}🕳️ ${n.firstOfDay ? `<b>Hoy no has anotado nada</b> desde que despertaste.` : `<b>Llevas ${n.hours} h sin anotar</b> (desde las ${hm(n.from)}).`} ¿Qué estuviste haciendo?
      <div class="agNdB">${GAP_ANSWERS.map((a) => `<button class="agChip" data-ag="nd-gap" ${k} data-a="${a.id}" data-m="${n.from}">${esc(a.label)}</button>`).join("")}<button class="agChip" data-ag="nd-write" ${k} data-m="${n.from}">✏️ Escribir</button></div></div>`;
  }
  return `<div class="agNd">${x}🌅 <b>Ayer</b> no anotaste nada después de las ${hm(n.from)}. ¿Quieres contarme cómo te fue?
    <div class="agNdB"><button class="agChip" data-ag="nd-yday" ${k} data-k="${esc(n.day)}" data-m="${n.from}">Contarlo</button><button class="agChip" data-ag="nd-skip" ${k}>No, gracias</button></div></div>`;
}

/** 🕑 Modal pequeño: «¿a qué hora terminaste?» para lo que se te olvidó cerrar. */
function endSheet(d, C) {
  const e = (d.journal || []).find((x) => x && x.id === ui.ending && !x.deleted);
  if (!e) return "";
  const sp = activitySpans(d.journal || [], C.now).find((x) => x.e.id === e.id);
  const typ = typicalDurations(d.journal || [], C.now)[e.act];
  // Lo que propongo: la que ya tiene; si sigue, ahora; si quedó abierta, lo que suele durar
  const guess = e.endTs || (sp && sp.status === "ok" && sp.dur != null ? sp.end : null)
    || (sp?.status === "open" ? C.now : Math.min(C.now, e.ts + (typ?.n >= 2 ? typ.median : 30) * 60000));
  const day = dayKey(e.ts) === C.today ? "hoy" : new Date(e.ts).toLocaleDateString("es-PE", { weekday: "short", day: "numeric" });
  const dur = sp && sp.dur != null && sp.status !== "open" ? ` · duró ${fmtDur(sp.dur)}` : sp?.status === "open" ? " · sigue abierta" : sp?.status === "ask" ? " · se quedó abierta" : "";
  return `<div class="agSheetBg" data-ag="jr-end-close"></div>
  <div class="agEndM" role="dialog" aria-label="¿A qué hora terminaste?">
    <div class="agK">⏹ ¿A qué hora terminaste?</div>
    <div class="agEndT">${esc(actName(d, e))}</div>
    <div class="agMuted">Empezó ${esc(day)} a las ${hm(minOfDay(e.ts))}${esc(dur)}</div>
    <input type="time" class="agIn agEndIn" data-jr-end-at value="${esc(ui.endVal || hm(minOfDay(guess)))}"/>
    ${ui.endErr ? `<div class="agEndErr">${esc(ui.endErr)}</div>` : ""}
    <div class="agBtns">
      ${dayKey(e.ts) === C.today || C.now - e.ts < 12 * 3600000 ? `<button class="agB" data-ag="jr-end-now" data-id="${esc(e.id)}">Ahora</button>` : ""}
      <button class="agB" data-ag="jr-end-close">Cancelar</button>
      <button class="agB p" data-ag="jr-end-save" data-id="${esc(e.id)}">Guardar</button>
    </div>
    ${e.endTs ? `<button class="agLinkB" data-ag="jr-end-clear" data-id="${esc(e.id)}">↩ Quitar la hora que puse</button>` : ""}
  </div>`;
}

const PAST_ERR = { empty: "Escribe qué hiciste", bad: "Pon a qué hora empezó (HH:MM)", future: "Esa hora todavía no llega", long: "Es demasiado largo (más de 16 h)" };
const dayLabel = (key, C) => (key === C.today ? "hoy" : key === addDays(C.today, -1) ? "ayer" : dateAt(key, 720).toLocaleDateString("es-PE", { weekday: "short", day: "numeric" }));
const durBetween = (s, e) => { const a = parseHM(s, -1), b = parseHM(e, -1); return a < 0 || b < 0 ? null : ((b - a + 1440) % 1440) || null; };

/** 🕑 Modal: anotar algo que hiciste antes (qué, a qué hora empezó y cuánto duró). */
function pastSheet(d, C) {
  const p = ui.past;
  const days = [C.today, addDays(C.today, -1)];
  if (!days.includes(p.day)) days.push(p.day);
  const dur = durBetween(p.start, p.end);
  const ed = p.editId ? (d.journal || []).find((x) => x && x.id === p.editId) : null;
  return `<div class="agSheetBg agTop" data-ag="past-close"></div>
  <div class="agEndM agPastM agTop" role="dialog" aria-label="${ed ? "Corregir esta actividad" : "Anotar algo que hice antes"}">
    <div class="agK">${ed ? "✏️ ¿Cómo fue de verdad?" : "🕑 Algo que hice antes"}</div>
    ${ed?.est ? `<div class="agMuted">≈ La puse yo (${esc(estWhy(d, ed, C.now))}). Al guardarla queda segura y acomodo las demás alrededor.</div>` : ""}
    <input class="agIn" data-past-f="text" maxlength="300" autocomplete="off" placeholder="¿Qué hiciste? («limpié el cuarto»)" value="${esc(p.text || "")}"/>
    <div class="agPastDays">${days.map((k) => `<button type="button" class="agChip${k === p.day ? " on" : ""}" data-ag="past-day" data-k="${esc(k)}">${esc(dayLabel(k, C))}</button>`).join("")}</div>
    <div class="agPastT">
      <label>Empezó<input type="time" class="agIn" data-past-f="start" value="${esc(p.start || "")}"/></label>
      <label>Terminó<input type="time" class="agIn" data-past-f="end" value="${esc(p.end || "")}"/></label>
    </div>
    <div class="agPastDur">${PAST_DURATIONS.map((m) => `<button type="button" class="agChip${dur === m ? " on" : ""}" data-ag="past-dur" data-m="${m}">${fmtMin(m)}</button>`).join("")}</div>
    <div class="agMuted">${dur ? `Duró ${fmtMin(dur)}. ` : "Toca cuánto duró o pon la hora en que terminó. "}${ed ? "" : "Queda en su hora, como si lo hubieras anotado entonces."}</div>
    ${p.err ? `<div class="agEndErr">${esc(p.err)}</div>` : ""}
    <div class="agBtns">
      ${ed ? `<button class="agB danger" data-ag="past-del">🗑 No lo hice</button>` : ""}
      <button class="agB" data-ag="past-close">Cancelar</button>
      <button class="agB p" data-ag="past-save">${ed ? "Guardar" : "Anotar"}</button>
    </div>
  </div>`;
}

/** 💬 Recordar mi día: cuentas de corrido lo que hiciste y lo reparto en los huecos. */
function recallSheet(d, C) {
  const r = ui.recall;
  const days = [0, -1, -2, -3].map((n) => addDays(C.today, n));
  if (!days.includes(r.day)) days.push(r.day);
  const gaps = recallGaps(d, r.day, { now: C.now, settings: C.settings });
  const gapTxt = (n) => `${gaps.slice(0, n).map((g) => `<b>${hm(g.start)}–${hm(g.end)}</b>`).join(", ")}${gaps.length > n ? ` y ${gaps.length - n} más` : ""}`;
  const spans = Object.fromEntries(activitySpans(d.journal || [], C.now).map((x) => [x.e.id, x]));
  const rowOf = (id) => {
    const e = (d.journal || []).find((x) => x && x.id === id && !x.deleted);
    if (!e) return "";
    const sp = spans[id], a = actOf(d, e);
    const end = sp?.status === "open" ? "ahora" : e.endTs ? hm(minOfDay(e.endTs)) : sp?.dur != null ? hm(minOfDay(sp.end)) : "";
    return `<button class="agRcI${e.est ? "" : " ok"}" data-ag="rc-edit" data-id="${esc(id)}">
      <span class="agRcT">${e.est ? "≈ " : "✓ "}${hm(minOfDay(e.ts))}${end ? `–${end}` : ""}</span>
      <span class="agRcX">${esc(a?.emoji || "⏺️")} ${esc(e.text)}<small>${e.est ? esc(estWhy(d, e, C.now)) : "seguro"}</small></span><span aria-hidden="true">✏️</span></button>`;
  };
  const lastUndo = r.msgs.findLastIndex((m) => m.undo?.length);
  const msg = (m, i) => m.role === "user" ? `<div class="agMsg me">${esc(m.text)}</div>` : `
    ${m.text ? `<div class="agMsg ia">${esc(m.text)}</div>` : ""}
    ${m.ids?.length ? `<div class="agRcL">${[...m.ids].sort((a, b) => (spans[a]?.start || 0) - (spans[b]?.start || 0)).map(rowOf).join("")}</div>` : ""}
    ${m.skipped?.length ? `<div class="agRcSk">${m.skipped.map((x) => `<div>⚠️ <b>${esc(x.text)}</b>: ${esc(recallWhy(x.why))}.</div>`).join("")}</div>` : ""}
    ${i === lastUndo ? `<button class="agLinkB agRcU" data-ag="rc-undo">↩ Deshacer esto</button>` : ""}`;
  const some = r.msgs.some((m) => m.ids?.length);
  return `<div class="agSheetBg" data-ag="rc-close"></div>
  <div class="agSheet agRc" role="dialog" aria-label="Recordar mi día">
    <div class="agSheetH"><span>💬 Recordar mi día</span><button class="agB" style="flex:none" data-ag="rc-close">Listo</button></div>
    <div class="agPastDays">${days.map((k) => `<button type="button" class="agChip${k === r.day ? " on" : ""}" data-ag="rc-day" data-k="${esc(k)}" ${r.busy ? "disabled" : ""}>${esc(dayLabel(k, C))}</button>`).join("")}</div>
    <div class="agRcC">
      <div class="agMsg ia">Cuéntame de corrido lo que recuerdes de ${esc(dayLabel(r.day, C))}, sin preocuparte por las horas. Lo reparto en los huecos con lo que suele durarte cada cosa.</div>
      ${r.msgs.map(msg).join("")}
      ${r.busy ? `<div class="agMsg ia agTyping">Acomodando tu día…</div>` : ""}
      ${!r.busy ? `<div class="agRcG">${gaps.length ? `🕳️ ${some ? "Todavía queda" : "Sin anotar"}: ${gapTxt(3)}.${some ? " ¿Te acuerdas de algo más?" : ""}` : "🎉 No quedan huecos ese día."}</div>` : ""}
    </div>
    <form class="agInput agRcF" data-ag-form="recall">
      <textarea id="agRcMsg" rows="2" maxlength="2000" placeholder="Cociné, limpié el cuarto, luego vi una serie…" ${r.busy ? "disabled" : ""}>${esc(r.draft || "")}</textarea>
      <button class="agSend" type="submit" ${r.busy ? "disabled" : ""} aria-label="Enviar">${r.busy ? "✨" : "➤"}</button>
    </form>
    <div class="agMuted">≈ es aproximado: tócalo si te acuerdas de la hora. De lo aproximado no aprendo.</div>
  </div>`;
}

/** 🕳️ Huecos de hoy y ayer sin nada anotado, con lo que pudo ser (un toque abre el modal ya lleno). */
function fillCard(d, C) {
  const gaps = gapsToFill(d, { now: C.now, settings: C.settings, max: 2 });
  if (!gaps.length) return "";
  return `<div class="agFill"><div class="agK">🕳️ Huecos sin anotar</div>${gaps.map((g) => {
    const open = (x) => `data-ag="past-open" data-k="${esc(g.day)}" data-gap="${esc(g.key)}" data-s="${hm(x.start)}" data-e="${hm(x.end)}"`;
    return `<div class="agFillG">
      <button class="agNdX" data-ag="fill-skip" data-key="${esc(g.key)}" aria-label="No hace falta">×</button>
      <div><b>${esc(dayLabel(g.day, C))} ${hm(g.start)}–${hm(g.end)}</b> <span class="agMuted">(${fmtMin(g.end - g.start)})</span>${g.guesses.length ? " · ¿fue esto?" : ""}</div>
      <div class="agNdB">${g.guesses.map((x) => `<button class="agChip" ${open(x)} data-t="${esc(x.text)}"${x.taskId ? ` data-task="${esc(x.taskId)}"` : ""} title="${esc(x.why)}">${esc(x.emoji)} ${esc(x.text)} <small>${hm(x.start)}–${hm(x.end)}</small></button>`).join("")}<button class="agChip" ${open(g)}>✏️ ${g.guesses.length ? "Otra cosa" : "Contar qué hice"}</button></div>
    </div>`;
  }).join("")}<button class="agB p" data-ag="rc-open" data-k="${esc(gaps[0].day)}">💬 Contar todo lo que recuerdo</button></div>`;
}

function journalCard(d, C, key) {
  const isToday = key === C.today;
  // La noche que empezó ayer también sale en el día en que despiertas
  const list = [...sleepWokeOn(d.journal || [], key), ...entriesOn(d.journal || [], key)].reverse();
  const canRecall = key <= C.today && key >= addDays(C.today, -7);
  if (!isToday && !list.length) return canRecall ? `<div class="agJr"><button class="agLinkB" data-ag="rc-open" data-k="${esc(key)}">💬 Contar lo que recuerdo de este día</button></div>` : "";
  const shown = ui.jrAll ? list : list.slice(0, 5);
  const spans = activitySpans(d.journal || [], C.now);
  const spanById = Object.fromEntries(spans.map((x) => [x.e.id, x]));
  // Lo anotado dentro de una jornada va con sangría, debajo del 💼
  const works = spans.filter((x) => x.work);
  const inWork = (e) => works.some((w) => e.ts > w.start && e.ts < (w.status === "open" ? C.now + 1 : w.end));
  const cur = isToday ? currentActivity(d.journal || [], C.now) : null;
  const wt = isToday ? workToday(d.journal || [], C.now, d.settings) : null;
  const blk = ui.blocking ? (d.journal || []).find((e) => e && e.id === ui.blocking && !e.deleted) : null;
  const label = isToday ? "hoy" : dateAt(key, 720).toLocaleDateString("es-PE", { weekday: "short", day: "numeric", month: "short" });
  // 🍥 «¿Qué anime?»: opcional, y una sola pregunta a la vez (los otros avisos esperan)
  const what = isToday && !blk ? whatToAsk(d, C.now) : null;
  return `<div class="agJr">
    <div class="agTrkTop"><span class="agK">📝 Mi bitácora · ${esc(label)}</span><button class="agLinkB" data-ag="trackers">🎯 Trackers</button></div>
    ${isToday && !blk ? (what ? whatAskHtml(what) : journalNudge(d, C)) : ""}
    ${isToday && !blk ? fillCard(d, C) : ""}
    ${isToday && ui.jrAt ? `<div class="agJrAt">🕑 Lo anoto para ${dayKey(ui.jrAt) === C.today ? "hoy" : esc(new Date(ui.jrAt).toLocaleDateString("es-PE", { weekday: "short", day: "numeric" }))} a las <b>${hm(minOfDay(ui.jrAt))}</b> <button class="agLinkB" data-ag="jr-at-clear">✕ mejor ahora</button></div>` : ""}
    ${cur && cur.work ? `<div class="agJrNow w"><span>💼 <b>En el trabajo</b> <small>desde ${hm(minOfDay(cur.start))} · sales ${hm(minOfDay(cur.until))}</small>${cur.extra ? `<br/>↳ ahora: <b>${esc(cur.extra.e.text)}</b> <small>(${fmtDur(cur.extra.dur)})</small>` : ""}</span>
      <span class="agJrNowB">${cur.extra ? `<button class="agB" data-ag="jr-stop">⏹ Terminé eso</button>` : ""}<button class="agB" data-ag="jr-workend">🏁 Salí</button></span></div>`
    : cur && cur.status === "open" ? `<div class="agJrNow"><span>▶ Ahora: <b>${esc(actName(d, cur.e))}</b> <small>desde ${hm(minOfDay(cur.start))} (${fmtDur(cur.dur)})</small></span><button class="agB" data-ag="jr-stop">⏹ Ya terminé</button></div>` : ""}
    ${wt && wt.off ? `<div class="agJrOff">🏖️ Hoy no trabajas${wt.off.note ? ` · ${esc(wt.off.note)}` : ""}: tu día se arma como fin de semana. <button class="agLinkB" data-ag="jr-del" data-id="${esc(wt.off.id)}">deshacer</button></div>` : ""}
    ${wt && ui.offAsk ? `<div class="agJrBlk w"><div class="agK">🏖️ ¿Por qué no trabajas hoy?</div><div class="agSkipChips">${DAY_OFF_REASONS.map((r) => `<button type="button" class="agChip" data-ag="jr-off" data-r="${esc(r.id)}">${esc(r.label)}</button>`).join("")}</div><div class="agBtns"><button class="agB" data-ag="jr-off-cancel">Cancelar</button></div></div>` : ""}
    ${isToday ? `<form class="agJrIn" data-ag-form="journal">
      <input id="agJrMsg" autocomplete="off" maxlength="300" enterkeyhint="send" placeholder="${cur && cur.work ? "¿Algo extra en el trabajo? (queda dentro)" : cur && cur.status === "open" ? "¿Y ahora qué haces? (cierra lo de arriba)" : "¿Qué estás haciendo ahora?"}" value="${esc(ui.jrDraft)}"/>
      <button class="agJrSend" type="submit" aria-label="Anotar">➤</button>
    </form>
    <div class="agJrQuick">${wt && wt.workDay && wt.canStart ? `<button type="button" class="agChip w" data-ag="jr-workstart">💼 Ya estoy trabajando</button>` : ""}${wt && !wt.off && !wt.open && wt.workDay && !ui.offAsk ? `<button type="button" class="agChip" data-ag="jr-offask">🏖️ Hoy no trabajo</button>` : ""}${wt && !wt.workDay && !wt.off && wt.canStart ? `<button type="button" class="agChip" data-ag="jr-workstart">💼 Hoy sí trabajo</button>` : ""}<button type="button" class="agChip" data-ag="rc-open">💬 Recordar mi día</button><button type="button" class="agChip" data-ag="past-open">🕑 Algo que hice antes</button>${QUICK.map((q) => `<button type="button" class="agChip" data-ag="jr-quick" data-p="${esc(q.prefix)}">${KINDS[q.kind].emoji} ${esc(q.prefix.trim())}…</button>`).join("")}</div>` : ""}
    ${blk ? journalBlockForm(blk, d) : ""}
    ${shown.length ? `<div class="agJrList">${shown.map((e) => journalRow(e, spanById[e.id], d, inWork(e))).join("")}</div>` : ""}
    ${list.length > 5 ? `<button class="agLinkB" data-ag="jr-all">${ui.jrAll ? "Ver menos" : `Ver las ${list.length} de ${isToday ? "hoy" : "ese día"} ›`}</button>` : ""}
    ${!isToday && canRecall ? `<button class="agLinkB" data-ag="rc-open" data-k="${esc(key)}">💬 Contar lo que recuerdo de este día</button>` : ""}
    ${isToday && !list.length ? `<div class="agMuted">Escribe lo que estás haciendo («cocinando»): dura hasta que escribas otra cosa, y así mido cuánto te toma cada cosa. Si algo no te sale, escribe «no pude…» y te pregunto qué te frenó.</div>` : ""}
  </div>`;
}

/** 😩 Lo que te frena (4 semanas): motivos, lo que se traba, cuándo pasa y cuándo sí sale. */
function journalSection(d, C) {
  const st = blockStats(d.journal || [], d.tasks, C.now, 28);
  if (!st.total) {
    return `<div class="agPc"><div class="agPt"><span>😩 Lo que te frena</span></div>
      <div class="agMuted">Cuando escribas en tu bitácora «no pude…» y me digas qué te frenó, aquí verás qué se repite, a qué hora te pasa y cuándo sí te sale.</div></div>`;
  }
  const max = st.byReason[0]?.n || 1;
  return `<div class="agPc"><div class="agPt"><span>😩 Lo que te frena</span><span class="agMuted">4 semanas · ${st.total} «no pude»</span></div>
    ${st.byReason.map((r) => `<div class="agJrBar"><span class="agJrBarL">${esc(r.label.split(" / ")[0])}</span><span class="agJrBarB"><i style="width:${Math.max(6, Math.round((r.n / max) * 100))}%"></i></span><b>${r.n}</b></div>`).join("")}
    ${st.things.length ? `<div class="agPt" style="margin-top:8px"><span>Lo que más se te traba</span></div>
      <div class="agSkipChips">${st.things.map((g) => `<span class="agChip">${esc(g.label)} · ${g.n}</span>`).join("")}</div>` : ""}
    ${st.insights.length ? `<div class="agIns">${st.insights.map((x) => `<div>${x.icon} ${x.html}</div>`).join("")}</div>` : st.total < 3 ? `<div class="agMuted" style="margin-top:6px">Con unos cuantos «no pude» más te digo a qué hora te pasa y qué lo dispara.</div>` : ""}
    ${st.suggest ? `<div class="agBtns"><button class="agB" data-ag="jr-try" data-t="${esc(st.suggest.thing)}" data-m="${st.suggest.min}">${esc(st.suggest.label)}</button></div>` : ""}
  </div>`;
}

function unplacedList(d, C) {
  const list = d.tasks.filter((t) => isOpen(t) && !t.plannedAt);
  if (!list.length) return "";
  return `<div class="agUnp"><div class="agK">🧺 Sin hueco esta semana (${list.length})</div>
    ${list.map((t) => `<button class="agUnpI" data-ag="open" data-id="${esc(t.id)}">${esc(t.emoji)} ${esc(t.text)} <small>${fmtMin(realMinutes(t, C.factor))} · ${esc(NEEDS[t.needs]?.label || "")}</small></button>`).join("")}
    <div class="agMuted">No encontré dónde quepan con tu energía y tus lugares. Ábrela y ponle hora a mano, o divídela.</div></div>`;
}

function dock(place) {
  return `<div class="agDock">
    <div class="agChips">${PLACE_IDS.map((p) => `<button class="agChip${place === p ? " on" : ""}" data-ag="place" data-p="${p}">${PLACES[p].emoji} ${esc(PLACES[p].label)}</button>`).join("")}</div>
    <form class="agInput" data-ag-form="chat">
      <input id="agMsg" autocomplete="off" maxlength="600" placeholder="${ui.busy ? "Pensando…" : "Dime qué tienes que hacer…"}" value="${esc(ui.draft)}" ${ui.busy ? "disabled" : ""}/>
      <button class="agSend" type="submit" ${ui.busy ? "disabled" : ""} aria-label="Enviar">${ui.busy ? "✨" : "➤"}</button>
    </form>
  </div>`;
}

function taskSheet(d, C) {
  const t = d.tasks.find((x) => x.id === ui.open);
  if (!t) return "";
  const isDone = t.status === "done";
  const isSkipped = t.status === "skipped";
  const local = t.plannedAt ? (() => { const x = new Date(t.plannedAt); const p = (n) => String(n).padStart(2, "0"); return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}T${p(x.getHours())}:${p(x.getMinutes())}`; })() : "";
  return `<div class="agSheetBg" data-ag="close-sheet"></div>
  <div class="agSheet" role="dialog" aria-label="${esc(t.text)}">
    <div class="agSheetH"><span>${esc(t.emoji)} ${esc(t.text)}</span>${meter(t.energy)}</div>
    <div class="agTags">${taskTags(t, C)}</div>
    ${isSkipped ? `<div class="agSlot">🚫 Decidiste no hacerla · ${esc(new Date(t.skippedAt).toLocaleDateString("es-PE", { weekday: "short", day: "numeric", month: "short" }))}${t.skipReason ? ` · ${esc(skipReasonLabel(t.skipReason))}` : ""}${t.skipNote ? `<div class="agSkipNote">“${esc(t.skipNote)}”</div>` : ""}</div>` : !isDone ? `<div class="agSlot">${t.plannedAt ? `${PLACES[t.plannedPlace || ""]?.emoji || "🕑"} ${t.accepted || t.fixedAt ? "Agendada" : "Propuesta"}: <b>${esc(whenLabel(t.plannedAt, C.now))}</b>${t.plannedPlace ? ` · ${esc(PLACES[t.plannedPlace].verb)}` : ""}` : "🧺 Sin hora todavía"}</div>` : `<div class="agSlot">✅ Hecha ${esc(whenLabel(new Date(t.doneAt).toISOString(), C.now))}${t.actualMinutes ? ` · te tomó ${fmtMin(t.actualMinutes)}` : ""}</div>`}
    ${stepsList(t)}
    ${isSkipped ? `<div class="agBtns"><button class="agB p" data-ag="unskip" data-id="${esc(t.id)}">↺ Sí la voy a hacer</button></div>` : !isDone ? `
    ${ui.skipping === t.id ? skipForm(t) : `
    <div class="agBtns">
      ${t.plannedAt && !t.accepted && !t.fixedAt ? `<button class="agB p" data-ag="accept" data-id="${esc(t.id)}">👍 Va</button>` : ""}
      <button class="agB" data-ag="other" data-id="${esc(t.id)}">Otra hora</button>
      <button class="agB p" data-ag="done" data-id="${esc(t.id)}">✓ Hecho</button>
    </div>
    <div class="agBtns"><button class="agB agBNo" data-ag="skip-open" data-id="${esc(t.id)}">🚫 No lo haré</button></div>`}
    <div class="agRowF">
      <label>Hora exacta <input type="datetime-local" class="agIn" data-ag-at="${esc(t.id)}" value="${esc(local)}"/></label>
      <label>Min <input type="number" min="2" max="480" class="agIn agInS" data-ag-min="${esc(t.id)}" value="${esc(t.minutes)}"/></label>
    </div>
    <div class="agRowF">
      <label>Dónde <select class="agIn" data-ag-needs="${esc(t.id)}">${Object.values(NEEDS).map((n) => `<option value="${n.id}" ${t.needs === n.id ? "selected" : ""}>${n.emoji} ${esc(n.label)}</option>`).join("")}</select></label>
      <label>Energía <select class="agIn agInS" data-ag-energy="${esc(t.id)}">${[1, 2, 3, 4, 5].map((n) => `<option ${t.energy === n ? "selected" : ""}>${n}</option>`).join("")}</select></label>
      <label>Es <select class="agIn" data-ag-scope="${esc(t.id)}"><option value="personal" ${t.scope !== "work" ? "selected" : ""}>🙋 personal</option><option value="work" ${t.scope === "work" ? "selected" : ""}>💼 trabajo</option></select></label>
    </div>` : `<div class="agBtns"><button class="agB" data-ag="undo" data-id="${esc(t.id)}">↺ No la terminé</button></div>`}
    <div class="agBtns"><button class="agB danger" data-ag="delete" data-id="${esc(t.id)}">🗑 Borrar</button><button class="agB" data-ag="close-sheet">Cerrar</button></div>
  </div>`;
}

function headerBar(d, C, place) {
  const e = energyNow(C);
  const sel = ui.day || C.today;
  const dt = dateAt(sel, 720);
  const pending = d.tasks.filter((t) => isOpen(t) && t.plannedAt && dayKey(t.plannedAt) === sel).length;
  const like = ui.view === "me" ? likeMe(d, C).pct : null;
  return `<div class="agTop">
    <div><div class="agT">${ui.view === "chat" ? "Asistente" : ui.view === "me" ? "Lo que sé de ti" : ui.view === "learn" ? "Lo que voy aprendiendo" : ui.view === "places" ? "Mis lugares" : ui.view === "alike" ? "Días parecidos" : "Mi Día"}</div>
      <div class="agS">${ui.view === "places" ? "Enséñame qué es cada sitio" : ui.view === "learn" ? "De tu bitácora, día a día" : ui.view === "alike" ? alikeSubtitle() : ui.view === "day" ? `${esc(dt.toLocaleDateString("es-PE", { weekday: "long", day: "numeric", month: "short" }))} · ${pending} ${pending === 1 ? "cosa" : "cosas"}${place && sel === C.today ? ` · ${PLACES[place].emoji} ${esc(PLACES[place].verb)}` : ""}` : ui.view === "chat" ? "Suelta lo que tengas en la cabeza" : like != null ? `Me parezco a ti en un ${like}%` : "Todavía estoy aprendiendo"}</div></div>
    ${battery(e, `data-ag="battery"`)}
  </div>
  <div class="agSeg">
    <button class="${ui.view === "day" ? "on" : ""}" data-ag="view" data-v="day">🗓️ Día</button>
    <button class="${ui.view === "chat" ? "on" : ""}" data-ag="view" data-v="chat">💬 Chat</button>
    <button class="${ui.view === "learn" ? "on" : ""}" data-ag="view" data-v="learn">📝 Aprendo</button>
    <button class="${ui.view === "alike" ? "on" : ""}" data-ag="view" data-v="alike">🧩 Parecidos</button>
    <button class="${ui.view === "places" ? "on" : ""}" data-ag="view" data-v="places">📍 Lugares</button>
    <button class="${ui.view === "me" ? "on" : ""}" data-ag="view" data-v="me">🧠 Tú</button>
  </div>`;
}

function viewDay(d, C, place, ctx) {
  const key = ui.day || C.today;
  return `
    ${weekStrip(d, C)}
    ${key === C.today ? nowCard(d, C, place) : ""}
    ${journalCard(d, C, key)}
    ${key === C.today ? habitCard(d, C) : ""}
    ${key === C.today ? energyAsk(d, C) : ""}
    ${proposalCard(d)}
    ${key === C.today ? paymentsCard(d, ctx, C) : ""}
    ${trackerCard(d, C, key)}
    <div class="agScope">${[["all", "Todo"], ["work", "💼 Trabajo"], ["personal", "🙋 Personal"]].map(([v, l]) => `<button class="${ui.scope === v ? "on" : ""}" data-ag="scope" data-v="${v}">${l}</button>`).join("")}</div>
    <div class="agLegend"><span><i style="background:#38bdf8"></i>trabajo</span><span><i style="background:#7c5cff"></i>personal</span><span><i style="background:#36d399"></i>pagos</span><span><i style="background:#f59e0b"></i>seguimiento</span><span><i class="dash"></i>propuesta</span><span><i class="hab"></i>sueles hacerlo</span><span>● tu marca</span></div>
    ${timeline(d, C, key)}
    ${unplacedList(d, C)}`;
}

function viewChat(d, C) {
  const live = liveChat(d);
  const todayMsgs = live.filter((m) => dayKey(m.ts) === C.today);
  const older = live.length - todayMsgs.length;
  const msgs = (ui.chatAll ? live : todayMsgs).slice(-60);
  const bar = live.length ? `<div class="agChatBar">
      <span class="agMuted">${ui.chatAll ? `Todo (${live.length})` : `Hoy · ${todayMsgs.length} ${todayMsgs.length === 1 ? "mensaje" : "mensajes"}`}</span>
      ${older ? `<button class="agLinkB" data-ag="chat-all">${ui.chatAll ? "Solo hoy" : `Ver anteriores (${older})`}</button>` : ""}
      <button class="agLinkB" data-ag="chat-clear">🧹 Vaciar chat</button>
    </div>` : "";
  if (!msgs.length) {
    return `${bar}<div class="agChatEmpty">
      <div style="font-size:34px">🗓️✨</div>
      <b>Cuéntame lo que tienes que hacer</b>
      <div class="agMuted">Escribe como hablas: “tengo que pagar la luz antes del viernes y ordenar los papeles del seguro”.<br/>También dime dónde estás: “voy en el bus”, “me bajé”, “llegué a casa”.</div>
    </div>`;
  }
  return `${bar}<div class="agChat">${msgs.map((m) => {
    if (m.role === "sys") return `<div class="agSys">${esc(m.text)}</div>`;
    const cards = (m.taskIds || []).map((id) => d.tasks.find((t) => t.id === id)).filter(Boolean).map((t) => `
      <div class="agCard${t.status === "done" ? " done" : ""}">
        <div class="agCardH"><span>${esc(t.emoji)} ${esc(t.text)}</span>${meter(t.energy)}</div>
        <div class="agTags">${taskTags(t, C)}</div>
        ${t.status === "done" ? `<div class="agSlot">✅ Hecha</div>` : t.status === "skipped" ? `<div class="agSlot">🚫 No la haré${t.skipReason ? ` · ${esc(skipReasonLabel(t.skipReason))}` : ""}</div>` : `<div class="agSlot">${t.plannedAt ? `${PLACES[t.plannedPlace || ""]?.emoji || "🕑"} ${t.accepted || t.fixedAt ? "Agendada" : "Propuesta"}: <b>${esc(whenLabel(t.plannedAt, C.now))}</b>${t.plannedPlace ? ` ${esc(PLACES[t.plannedPlace].verb)}` : ""}` : "🧺 Sin hueco por ahora"}</div>`}
        ${t.steps?.length ? `<div class="agAbc">${t.steps.map((s, i) => `<div class="agStep"><span class="agStepL">${"ABCDEF"[i]}</span><span>${esc(s.t)}</span></div>`).join("")}</div>` : ""}
        ${t.status === "pending" && !t.deleted ? `<div class="agBtns"><button class="agB" data-ag="open" data-id="${esc(t.id)}">Otra hora / editar</button>${t.plannedAt && !t.accepted && !t.fixedAt ? `<button class="agB p" data-ag="accept" data-id="${esc(t.id)}">👍 Va</button>` : ""}</div>` : ""}
      </div>`).join("");
    return `<div class="agMsg ${m.role === "user" ? "me" : "ia"}">${esc(m.text)}</div>${cards}`;
  }).join("")}${ui.busy ? `<div class="agMsg ia agTyping">✨ pensando…</div>` : ""}</div>`;
}

/** 🔋 Tu energía: cuadrícula día × hora, tu día típico y lo que se nota. */
function energySection(d, C) {
  const st = energyStats({ checks: d.checks, placeLog: d.places, sleepLog: C.state?.sleepLog || [], now: C.now, weeks: ui.statsWeeks });
  const colors = ["", "#fb7185", "#fb923c", "#fbbf24", "#a3e635", "#36d399"];
  const tog = `<div class="agScope" style="margin-bottom:8px">${[[1, "Esta semana"], [4, "4 semanas"]].map(([w, l]) => `<button class="${ui.statsWeeks === w ? "on" : ""}" data-ag="stats" data-w="${w}">${l}</button>`).join("")}</div>`;
  if (!st.count) {
    return `<div class="agPc"><div class="agPt"><span>🔋 Tu energía</span></div>${tog}
      <div class="agMuted">Todavía no hay marcas ${ui.statsWeeks === 1 ? "esta semana" : "en estas semanas"}. Toca la batería de arriba o responde “¿Cómo vas de energía?” y aquí verás tu semana: a qué hora rindes, cuánto te gasta el bus y la caminata…</div></div>`;
  }
  const head = `<div></div>${STAT_HOURS.map((h) => `<div class="agHmH">${h % 3 === 0 ? h : ""}</div>`).join("")}`;
  const rows = st.grid.map((r) => `<div class="agHmD${r.today ? " today" : ""}">${r.label}</div>${r.cells.map((v, i) => `<div class="agHmC" ${v != null ? `style="background:${colors[Math.round(v)]}" title="${esc(r.label)} ${STAT_HOURS[i]}h: ${v}"` : ""}></div>`).join("")}`).join("");
  // Tu día típico vs lo que calculo
  const W = 300, H = 90;
  const xs = (h) => ((h - STAT_HOURS[0]) / (STAT_HOURS.length - 1)) * W;
  const ys = (v) => H - ((v - 1) / 4) * H;
  const line = (key) => {
    const pts = st.hourly.filter((x) => x[key] != null).map((x) => `${xs(x.h).toFixed(0)},${ys(x[key]).toFixed(0)}`);
    return pts.length >= 2 ? pts.join(" ") : "";
  };
  const real = line("real");
  const calc = line("calc");
  const band = (w, color) => (w ? `<rect x="${xs(w.from)}" y="0" width="${xs(w.to) - xs(w.from)}" height="${H}" fill="${color}"/>` : "");
  const pts = st.hourly.filter((x) => x.real != null).map((x) => `<circle cx="${xs(x.h)}" cy="${ys(x.real)}" r="${x.n >= 2 ? 3 : 2}" fill="#36d399"/>`).join("");
  const DOW = ["domingos", "lunes", "martes", "miércoles", "jueves", "viernes", "sábados"];
  const insights = [];
  if (st.trip) insights.push(`🚌 Del trabajo a casa bajas <b>${st.trip.drop > 0 ? `${st.trip.drop} punto${st.trip.drop === 1 ? "" : "s"}` : "nada"}</b> en promedio (${st.trip.n} ${st.trip.n === 1 ? "día" : "días"})`);
  const adj = C.placeAdj || {};
  const tiring = Object.entries(adj).filter(([, v]) => v >= 3).sort((a, b) => b[1] - a[1]);
  if (tiring.length) insights.push(`🪫 ${tiring.map(([p]) => `${PLACES[p]?.emoji || ""} ${esc(PLACES[p]?.label.toLowerCase() || p)}`).join(" y ")} te ${tiring.length > 1 ? "gastan" : "gasta"} más de lo que calculaba: ya lo tengo en cuenta al planear`);
  if (st.best && st.worst && st.best.v - st.worst.v >= 0.5) {
    insights.push(`🔥 Mejor franja: <b>${st.best.from}–${st.best.to}h</b> (${st.best.v} de 5)`);
    insights.push(`🪫 Bajón: <b>${st.worst.from}–${st.worst.to}h</b> (${st.worst.v})${st.heavyDay ? ` · más fuerte los ${DOW[st.heavyDay.dow]}` : ""}`);
  }
  if (st.places.length >= 2) insights.push(`📍 ${st.places.map((p) => `${PLACES[p.place]?.emoji || ""} ${p.v}`).join(" · ")}`);
  if (st.sleep) insights.push(`😴 Con 7 h o más de sueño marcas <b>${st.sleep.good}</b>; con menos de 6 h, <b>${st.sleep.bad}</b>`);
  if (st.weekend != null && Math.abs(st.weekend) >= 0.3) insights.push(`📈 Los fines de semana estás ${st.weekend > 0 ? "+" : ""}${st.weekend}`);
  return `<div class="agPc"><div class="agPt"><span>🔋 Tu energía</span><span class="agMuted">${st.count} ${st.count === 1 ? "marca" : "marcas"}</span></div>
    ${tog}
    <div class="agHm">${head}${rows}</div>
    <div class="agHmLeg">bajo ${[1, 2, 3, 4, 5].map((i) => `<i style="background:${colors[i]}"></i>`).join("")} alto · vacío = sin marca</div>
    ${real ? `<div class="agPt" style="margin-top:12px"><span>⏰ Tu día típico</span><span class="agMuted"><i class="agKey" style="background:#36d399"></i>tú <i class="agKey dash"></i>lo que calculo</span></div>
    <svg viewBox="-6 -6 312 112" class="agTyp">
      <line x1="0" y1="0" x2="300" y2="0" stroke="rgba(255,255,255,.06)"/><line x1="0" y1="45" x2="300" y2="45" stroke="rgba(255,255,255,.06)"/><line x1="0" y1="90" x2="300" y2="90" stroke="rgba(255,255,255,.12)"/>
      ${st.best && st.worst && st.best.v - st.worst.v >= 0.5 ? band(st.best, "rgba(54,211,153,.09)") + band(st.worst, "rgba(251,113,133,.09)") : ""}
      ${calc ? `<polyline points="${calc}" fill="none" stroke="#fff" stroke-opacity=".35" stroke-width="1.5" stroke-dasharray="4 4"/>` : ""}
      <polyline points="${real}" fill="none" stroke="#36d399" stroke-width="2.5" stroke-linejoin="round"/>${pts}
      ${[6, 9, 12, 15, 18, 21].map((h) => `<text x="${xs(h)}" y="104" fill="rgba(255,255,255,.5)" font-size="9" text-anchor="middle">${h}h</text>`).join("")}
    </svg>` : ""}
    ${insights.length ? `<div class="agIns">${insights.map((x) => `<div>${x}</div>`).join("")}</div>` : `<div class="agMuted" style="margin-top:6px">Con unas cuantas marcas más te digo tu mejor hora y cuánto te gasta el viaje.</div>`}
  </div>`;
}

/** 🚫 Lo que decidiste no hacer (30 días) y por qué. */
function skipSection(d, C) {
  const st = skipStats(d.tasks, C.now, 30);
  if (!st.total) return "";
  const top = st.byReason[0];
  return `<div class="agPc"><div class="agPt"><span>🚫 Lo que decidiste no hacer</span><span class="agMuted">30 días</span></div>
    <div class="agSkipChips">${st.byReason.map((r) => `<span class="agChip">${esc(r.label)} · ${r.n}</span>`).join("")}</div>
    ${st.total >= 3 && top.id !== "sin" ? `<div class="agIns"><div>Lo que más se repite: <b>${esc(top.label)}</b> (${top.n} de ${st.total}). Lo tengo en cuenta al proponerte horas y pasos.</div></div>` : ""}
    ${st.recent.map((t) => `<button class="agFact calc agSkipRow" data-ag="open" data-id="${esc(t.id)}"><span>${esc(t.emoji)} ${esc(t.text)}${t.skipNote ? `<small class="agSkipNote">“${esc(t.skipNote)}”</small>` : ""}</span><span class="agMuted">${t.skipReason ? esc(skipReasonLabel(t.skipReason).split(" ")[0]) + " · " : ""}${esc(new Date(t.skippedAt).toLocaleDateString("es-PE", { weekday: "short", day: "numeric" }))}</span></button>`).join("")}
  </div>`;
}

/** 📝 Aprendo: nivel que crece, calendario, «Me di cuenta» y lo que te frena. */
function viewLearn(d, C) {
  const { list, locked, level: L } = discoveries(d, { now: C.now, settings: C.settings });
  // NUEVO dura 3 días desde que lo ves por primera vez
  if (rememberSeen(d, list, C.now)) saveAgenda(d);
  const cal = journalCalendar(d, { now: C.now, settings: C.settings });
  const today = cal[cal.length - 1];
  const calColors = ["rgba(255,255,255,.06)", "#1f4d3d", "#2b7a5c", "#36d399"];
  const pct = Math.round(L.progress * 100);
  const dots = (n) => [1, 2, 3].map((i) => (i <= n ? "●" : "○")).join("");
  return `
    <div class="agPc agLv">
      <div class="agLvTop">
        <div class="agLvRing" style="background:conic-gradient(#36d399 0 ${pct}%,rgba(255,255,255,.1) ${pct}% 100%)"><i>${L.level.emoji}</i></div>
        <div style="flex:1;min-width:0">
          <b>${esc(L.level.name)} · nivel ${L.level.n}</b>
          <div class="agMuted">${L.days} ${L.days === 1 ? "día anotado" : "días anotados"} · ${L.entries} ${L.entries === 1 ? "entrada" : "entradas"}${L.streak ? ` · racha 🔥 ${L.streak} ${L.streak === 1 ? "día" : "días"}` : ""}</div>
          <div class="agLvBar"><i style="width:${pct}%"></i></div>
          <div class="agMuted">${L.next ? `${L.daysToNext} ${L.daysToNext === 1 ? "día" : "días"} más anotando (3+ cosas al día) y llego a ${L.next.emoji} ${esc(L.next.name.toLowerCase())}` : "Ya estoy en el nivel más alto. Sigue contándome y afino lo que sé."}</div>
        </div>
      </div>
      <div class="agPt" style="margin-top:10px"><span>Últimos 14 días</span><span class="agMuted">hoy cubriste ${Math.round((today.coverage || 0) * 100)}%</span></div>
      <div class="agCal">${cal.map((c) => `<button class="agCalD${c.today ? " today" : ""}" data-ag="day" data-k="${esc(c.key)}" style="background:${calColors[c.level]}" title="${esc(c.key)}: ${c.n} ${c.n === 1 ? "entrada" : "entradas"}"></button>`).join("")}</div>
      <div class="agMuted" style="margin-top:4px">Cada cuadro es un día: más verde = más anotado. Tócalo para ver ese día en el gráfico.</div>
    </div>
    <div class="agPc"><div class="agPt"><span>💡 Me di cuenta</span><span class="agMuted">últimas 4 semanas</span></div>
      ${list.length ? list.map((x) => `<div class="agLrn">
        <div><span>${x.icon} ${x.html}</span>${x.isNew ? `<span class="agNew2">NUEVO</span>` : ""}<span class="agConf2" title="Qué tan seguro estoy">${x.vote === 1 ? "✓" : dots(x.conf)}</span></div>
        ${x.vote === 0 ? `<div class="agLrnB"><button class="agChip" data-ag="learn-vote" data-id="${esc(x.id)}" data-v="1">👍 Es cierto</button><button class="agChip" data-ag="learn-vote" data-id="${esc(x.id)}" data-v="-1">👎 No es así</button></div>` : ""}
      </div>`).join("") : `<div class="agMuted">Todavía no me doy cuenta de nada: anota lo que vas haciendo y tus «no pude…» unos días y aquí van apareciendo.</div>`}
      ${locked.map((l) => `<div class="agLrn lock">🔒 ${esc(l.text)}</div>`).join("")}
    </div>
    ${habitSection(d, C)}
    ${timeSection(d, C)}
    ${journalSection(d, C)}`;
}

/** 💡 Para hoy: lo que sueles hacer este tipo de día y aún no está en tu día. */
function habitCard(d, C) {
  const list = habitSuggestions(d, { now: C.now, settings: C.settings });
  if (!list.length) return "";
  return `<div class="agHab"><div class="agK">💡 Para hoy, según lo que sueles hacer los ${esc(DAY_TYPE_LABEL[list[0].type])}</div>
    ${list.map((h) => `<div class="agHabR"><button class="agStar" data-ag="imp" data-act="${esc(h.act)}" data-t="${h.type}" aria-label="Marcar como importante los ${esc(DAY_TYPE_LABEL[h.type])}" title="⭐ Importante los ${esc(DAY_TYPE_LABEL[h.type])}: lo pongo solo en tu día">☆</button><span>${esc(h.emoji)} <b>${esc(h.label)}</b><small>sueles a las ${hm(h.at)}${h.dur ? ` · ${fmtMin(h.dur)}` : ""} · ${h.days} de ${h.of} días${h.days / h.of >= 0.75 ? " · ¿es importante? toca ☆" : ""}</small></span>
      <button class="agB p" data-ag="habit-add" data-act="${esc(h.act)}" data-l="${esc(h.label)}" data-e="${esc(h.emoji)}" data-m="${h.at}" data-d="${h.dur}">＋ A mi día</button>
      <button class="agNdX" style="position:static" data-ag="habit-no" data-key="${esc(h.key)}" aria-label="Hoy no">×</button></div>`).join("")}
  </div>`;
}

/** 🔁 Lo que sueles hacer, separado por días de semana y fines de semana. */
function habitSection(d, C) {
  const hs = learnHabits(d, { now: C.now, settings: C.settings });
  if (!hs.length) {
    return `<div class="agPc"><div class="agPt"><span>🔁 Lo que sueles hacer</span></div>
      <div class="agMuted">Cuando algo se repita en tu bitácora (3 días de semana o 2 fines de semana), lo verás aquí y te lo sugeriré en tu día a su hora.</div></div>`;
  }
  const acts = Object.fromEntries(liveActivities(d).map((a) => [a.id, a]));
  const cell = (h, t) => {
    const imp = isImportant(acts[h.act], t);
    const star = `<button class="agStar${imp ? " on" : isStrongHabit(h, t) ? " sug" : ""}" data-ag="imp" data-act="${esc(h.act)}" data-t="${t}" aria-label="${imp ? "Quitar importante" : "Marcar importante"}">${imp ? "⭐" : "☆"}</button>`;
    return h[t] ? `<span class="agHabC${isHabitFor(h, t) ? " on" : ""}">${star}${h[t].days}/${h[t].of} · ${hm(h[t].at)}</span>` : `<span class="agHabC">${imp ? star : ""}<span class="agMuted">—</span></span>`;
  };
  return `<div class="agPc"><div class="agPt"><span>🔁 Lo que sueles hacer</span><span class="agMuted">4 semanas</span></div>
    <div class="agHabT"><span></span><b>Semana</b><b>Finde</b>
      ${hs.slice(0, 10).map((h) => `<span>${esc(h.emoji)} ${esc(h.label)}</span>${cell(h, "week")}${cell(h, "weekend")}`).join("")}</div>
    <div class="agMuted" style="margin-top:6px">⭐ = importante ese tipo de día: lo pongo solo en tu día a su hora (y te llega el recordatorio), y si se pasa sin que lo anotes te pregunto. ☆ brillante = lo haces casi siempre: ¿lo marcas? En verde lo que ya es costumbre: te lo sugiero en «Para hoy».</div>
  </div>`;
}

/** ⏱ En qué se te va el tiempo (7 días) y cuánto te toma cada cosa. */
function timeSection(d, C) {
  const st = timeStats(d, C.now, 7);
  if (!st.rows.length) {
    return `<div class="agPc"><div class="agPt"><span>⏱ En qué se te va el tiempo</span></div>
      <div class="agMuted">Escribe lo que estás haciendo («cocinando», «en el celular»…): cada cosa dura hasta que escribes la siguiente, y aquí verás cuánto tiempo le das a cada una.</div></div>`;
  }
  const max = st.rows[0].min || 1;
  const typ = st.rows.filter((r) => r.typical);
  return `<div class="agPc"><div class="agPt"><span>⏱ En qué se te va el tiempo</span><span class="agMuted">7 días · ${fmtMin(st.total)}</span></div>
    ${st.rows.slice(0, 8).map((r) => `<div class="agTimeRow"><span class="l">${esc(r.emoji)} ${esc(r.label)}</span><span class="b"><i style="width:${Math.max(4, Math.round((r.min / max) * 100))}%"></i></span><span class="v">${fmtMin(r.min)}${r.perDay >= 5 ? `<br/><small class="agMuted">${fmtMin(r.perDay)}/día</small>` : ""}</span></div>`).join("")}
    ${typ.length ? `<div class="agIns">${typ.slice(0, 4).map((r) => `<div>⏱ ${esc(r.emoji)} ${esc(r.label)} te toma <b>${fmtMin(r.typical)}</b> normalmente.</div>`).join("")}</div>` : `<div class="agMuted" style="margin-top:6px">Cuando hagas algo 3 veces te digo cuánto te toma normalmente.</div>`}
    <div class="agMuted" style="margin-top:6px">Lo que se quedó abierto de más no cuenta: te pregunto cuánto te demoró. Si se te olvidó cerrar algo, tócalo en tu bitácora y dime a qué hora terminaste.</div>
  </div>`;
}

function viewMe(d, C) {
  const L = likeMe(d, C);
  const like = L.pct;
  const auto = [
    ...autoFacts({ rhythm: C.rhythm, factor: C.factor, checks: d.checks, tasks: d.tasks, now: C.now }),
    ...meFacts(d, { now: C.now, settings: C.settings }),
  ];
  const active = d.facts.filter((f) => f && !f.deleted && f.status === "active");
  const areas = [["ritmo", "⏰ Tu ritmo"], ["trabajo", "💼 Tu trabajo"], ["yo", "🙋 Cómo eres"]];
  const s = C.settings;
  const work = [...d.worklog, ...workDone(d, C.now)].sort((a, b) => b.ts - a.ts).slice(0, 8);
  const wrote = (d.journal || []).filter((e) => e && !e.deleted && e.source !== "sleep" && e.ts <= C.now && dayKey(e.ts) > addDays(C.today, -7));
  const wroteDays = new Set(wrote.map((e) => dayKey(e.ts))).size;
  const why = [
    L.journal.n ? `hiciste ${L.journal.good} de las ${L.journal.n} cosas que calculé, cerca de su hora (${L.journal.days} ${L.journal.days === 1 ? "día anotado" : "días anotados"})` : "",
    L.agenda.n ? `aceptaste o cumpliste ${L.agenda.good} de las ${L.agenda.n} horas que te propuse` : "",
  ].filter(Boolean).join(" y ");
  const doneWeek = d.tasks.filter((t) => t && t.status === "done" && t.doneAt && C.now - t.doneAt < 7 * 86400000);
  const pct = like ?? 0;
  return `
    <div class="agMeTop">
      <div class="agRing" style="background:conic-gradient(#7c5cff 0 ${pct}%,rgba(255,255,255,.1) ${pct}% 100%)"><b>${like != null ? `${like}%` : "…"}</b></div>
      <div class="agMuted">${like != null ? `Últimos 30 días: ${why}.` : "Sigue anotando en tu bitácora: cuando algo se repita varios días, calculo qué vas a hacer y te digo cuánto acierto. No hace falta que agendes."}<br/>Esta semana anotaste <b>${wrote.length}</b> ${wrote.length === 1 ? "cosa" : "cosas"} en ${wroteDays} ${wroteDays === 1 ? "día" : "días"}${doneWeek.length ? ` y cerraste <b>${doneWeek.length}</b> de tu agenda` : ""}.</div>
    </div>
    <div class="agMuted">Lo que lleva puntitos lo aprendo solo de lo que anotas en Mi día: más puntitos, más seguro estoy.</div>
    ${energySection(d, C)}
    ${skipSection(d, C)}
    ${proposalCard(d)}
    ${areas.map(([a, title]) => {
      const mine = active.filter((f) => f.area === a);
      const calc = auto.filter((f) => f.area === a);
      return `<div class="agPc"><div class="agPt"><span>${title}</span></div>
        ${mine.map((f) => ui.editFact === f.id
          ? `<form class="agFactEdit" data-ag-form="fact" data-id="${esc(f.id)}"><input class="agIn" name="t" value="${esc(f.text)}" maxlength="200"/><button class="agB p">Guardar</button></form>`
          : `<div class="agFact"><span>${esc(f.text)}</span><span class="agFactBtns"><button data-ag="fact-edit" data-id="${esc(f.id)}" aria-label="Editar">✏️</button><button data-ag="fact-del" data-id="${esc(f.id)}" aria-label="Borrar">🗑</button></span></div>`).join("")}
        ${calc.map((f) => `<div class="agFact calc"><span>${esc(f.text)}</span><span class="agConf">${[1, 2, 3].map((i) => `<i class="${i <= f.confidence ? "f" : ""}"></i>`).join("")}</span></div>`).join("")}
        ${!mine.length && !calc.length ? `<div class="agMuted">Todavía nada.</div>` : ""}
      </div>`;
    }).join("")}
    ${ui.addingFact
      ? `<form class="agPc" data-ag-form="newfact"><div class="agPt"><span>＋ Enséñame algo de ti</span></div>
          <select class="agIn" name="a">${areas.map(([a, t]) => `<option value="${a}">${t}</option>`).join("")}</select>
          <input class="agIn" name="t" maxlength="200" placeholder="Ej: los viernes salgo temprano del trabajo" />
          <div class="agBtns"><button type="button" class="agB" data-ag="fact-cancel">Cancelar</button><button class="agB p">Guardar</button></div></form>`
      : `<button class="agB wide" data-ag="fact-add">＋ Enséñame algo de ti</button>`}
    <div class="agPc"><div class="agPt"><span>💼 Lo último que hiciste en el trabajo</span></div>
      ${work.length ? work.map((w) => `<div class="agFact calc"><span>${esc(w.text)}</span><span class="agMuted">${w.minutes ? `${fmtMin(w.minutes)} · ` : ""}${esc(new Date(w.ts).toLocaleDateString("es-PE", { weekday: "short", day: "numeric" }))}</span></div>`).join("") : `<div class="agMuted">Lo que anotes en tu bitácora durante tu jornada («reunión», «terminé el informe») aparece aquí solo.</div>`}
    </div>
    <form class="agPc" data-ag-form="settings"><div class="agPt"><span>⚙️ Tu horario base</span><span class="agMuted">lo demás lo aprendo</span></div>
      <div class="agRowF">
        <label>Despierto <input class="agIn" type="time" name="wake" value="${esc(s.wake)}"/></label>
        <label>Duermo <input class="agIn" type="time" name="sleep" value="${esc(s.sleep)}"/></label>
      </div>
      <div class="agRowF">
        <label>Entro <input class="agIn" type="time" name="workStart" value="${esc(s.workStart)}"/></label>
        <label>Salgo <input class="agIn" type="time" name="workEnd" value="${esc(s.workEnd)}"/></label>
        <label>Bus (min) <input class="agIn agInS" type="number" min="0" max="180" name="commuteMin" value="${esc(s.commuteMin)}"/></label>
      </div>
      <div class="agDays">${[1, 2, 3, 4, 5, 6, 0].map((n) => `<label><input type="checkbox" name="wd" value="${n}" ${(s.workDays || []).includes(n) ? "checked" : ""}/>${WEEK[n]}</label>`).join("")}</div>
      <label class="agCheck"><input type="checkbox" name="flexibleWork" ${s.flexibleWork ? "checked" : ""}/> Mi trabajo es flexible: puedo hacer cosas personales ahí</label>
      <div class="agPt" style="margin-top:12px"><span>🔋 Preguntas de energía</span><span class="agMuted">app y celular</span></div>
      <div class="agRowF">
        <label>Cada <select class="agIn" name="askEvery">${[[0, "nunca"], [2, "2 h"], [3, "3 h"], [4, "4 h"]].map(([v, l]) => `<option value="${v}" ${Number(s.askEvery) === v ? "selected" : ""}>${l}</option>`).join("")}</select></label>
        <label>Desde <input class="agIn" type="time" name="askFrom" value="${esc(s.askFrom)}"/></label>
        <label>Hasta <input class="agIn" type="time" name="askTo" value="${esc(s.askTo)}"/></label>
      </div>
      <label class="agCheck"><input type="checkbox" name="askAtWork" ${s.askAtWork !== false ? "checked" : ""}/> Preguntarme también en el trabajo</label>
      <div class="agBtns"><button class="agB p">Guardar</button></div>
    </form>`;
}

// ---------------------------------------------------------------- render

export function renderAgenda(state, ctx = {}) {
  const d = loadAgenda();
  // 😴 Lo que registraste en la card de sueño del Home entra solo a la bitácora
  if (sleepFromLog(d, state.sleepLog)) saveAgenda(d);
  // Actividades repetidas (dos «Dormir», dos «Ir al metro»): se juntan una vez y se guarda
  if (dedupeActivities(d)) saveAgenda(d);
  // La bitácora también arma tu día: dónde estuviste y cuánto te tomó de verdad lo que cumpliste
  if (placesFromJournal(d) + taskMinutesFromJournal(d)) saveAgenda(d);
  if (ensureImportant(d)) { saveAgenda(d); ui.lastPlan = 0; }
  const C = buildCtx(d, state, Date.now());
  if (Date.now() - ui.lastPlan > 60000) replan(d, C);
  const place = currentPlace(d, C.now);
  const body = ui.view === "chat" ? viewChat(d, C) : ui.view === "me" ? viewMe(d, C) : ui.view === "learn" ? viewLearn(d, C) : ui.view === "places" ? viewPlaces(d, C.now) : ui.view === "alike" ? viewAlike(d, ctx.year?.(), C.now) : viewDay(d, C, place, ctx);
  return `${styles()}<div class="agWrap">
    ${headerBar(d, C, place)}
    ${ui.error ? `<div class="agErr">${esc(ui.error)}</div>` : ""}
    ${body}
    ${ui.view !== "me" && ui.view !== "learn" && ui.view !== "places" && ui.view !== "alike" ? dock(place) : ""}
    ${ui.open ? taskSheet(d, C) : ""}
    ${ui.openTrk ? trackerSheet(d, C) : ""}
    ${ui.ending ? endSheet(d, C) : ""}
    ${ui.recall ? recallSheet(d, C) : ""}
    ${ui.past ? pastSheet(d, C) : ""}
  </div>`;
}

// ---------------------------------------------------------------- IA

function aiKeys() {
  const c = getClaudeSettings() || {};
  let g = {};
  try { g = getNeuroChatSettings() || {}; } catch (_e) {}
  return { claude: { apiKey: c.apiKey || "", model: c.model }, gemini: { apiKey: (g.apiKey || "").trim().length > 8 ? g.apiKey : "", model: resolveGeminiModel(g.model) } };
}

/** Pregunta a la IA (Claude y, si falla, Gemini). Sin claves o si ambas fallan: entiende lo básico sin IA. */
export async function askAgenda(prompt, deps = {}) {
  const keys = deps.keys || aiKeys();
  const claudeFn = deps.callClaude || callClaude;
  const geminiFn = deps.geminiJson || geminiJson;
  const errors = [];
  if (keys.claude.apiKey) {
    try {
      const r = parseAgendaReply(await claudeFn([{ role: "system", content: prompt.system }, { role: "user", content: prompt.user }], keys.claude.apiKey, keys.claude.model));
      if (r) return { ...r, provider: "claude" };
      errors.push("Claude respondió algo que no entendí");
    } catch (e) { errors.push(`Claude: ${e?.message || e}`); }
  }
  if (keys.gemini.apiKey) {
    try {
      const r = parseAgendaReply(await geminiFn({ system: prompt.system, user: prompt.user, apiKey: keys.gemini.apiKey, model: keys.gemini.model }));
      if (r) return { ...r, provider: "gemini" };
      errors.push("Gemini respondió algo que no entendí");
    } catch (e) { errors.push(`Gemini: ${e?.message || e}`); }
  }
  return { ...localParse(prompt.text || "", Date.now()), provider: "local", errors };
}

/** Separa en actividades lo que contaste (Claude y, si falla, Gemini; sin IA, por comas y «luego»). */
export async function askRecall(prompt, text, deps = {}) {
  const keys = deps.keys || aiKeys();
  const errors = [];
  for (const [id, name, call] of [
    ["claude", "Claude", () => (deps.callClaude || callClaude)([{ role: "system", content: prompt.system }, { role: "user", content: prompt.user }], keys.claude.apiKey, keys.claude.model, { maxTokens: 4096 })],
    ["gemini", "Gemini", () => (deps.geminiJson || geminiJson)({ system: prompt.system, user: prompt.user, apiKey: keys.gemini.apiKey, model: keys.gemini.model })],
  ]) {
    if (!keys[id].apiKey) continue;
    try {
      const r = parseRecallReply(await call(), prompt.refs);
      if (r) return { ...r, provider: id };
      errors.push(`${name} respondió algo que no entendí`);
    } catch (e) { errors.push(`${name}: ${e?.message || e}`); }
  }
  return { ...localRecall(text), provider: "local", errors };
}

/** 🧩 Nombres para los grupos de días (Claude y, si falla, Gemini). null = sin claves o sin respuesta útil. */
export async function askNames(prompt, parse, deps = {}) {
  const keys = deps.keys || aiKeys();
  for (const call of [
    keys.claude.apiKey && (() => (deps.callClaude || callClaude)([{ role: "system", content: prompt.system }, { role: "user", content: prompt.user }], keys.claude.apiKey, keys.claude.model)),
    keys.gemini.apiKey && (() => (deps.geminiJson || geminiJson)({ system: prompt.system, user: prompt.user, apiKey: keys.gemini.apiKey, model: keys.gemini.model })),
  ]) {
    if (!call) continue;
    try { const names = parse(await call()); if (names) return names; } catch (e) { console.warn("[parecidos] nombres:", e?.message || e); }
  }
  return null;
}

/** Aplica lo que entendió la IA. Devuelve el mensaje de Carl. */
export function applyReply(d, r, C, now = Date.now()) {
  const msg = { id: uid("msg"), ts: now, role: "carl", text: r.reply, taskIds: [] };
  if (r.place) {
    const last = d.places.filter((p) => p && !p.deleted).pop();
    if (!last || last.place !== r.place || now - last.ts > 10 * 60000) d.places.push({ id: uid("pl"), ts: now, place: r.place, source: "chat", updatedAt: now });
  }
  if (r.energy) addCheck(d, C, r.energy, now, "chat");
  for (const t of r.tasks || []) { d.tasks.push(t); msg.taskIds.push(t.id); }
  for (const u of r.updates || []) {
    const t = d.tasks.find((x) => x.id === u.id);
    if (!t) continue;
    if (u.action === "done") markDone(d, t, now, u.actualMinutes);
    else if (u.action === "drop") { t.deleted = true; t.updatedAt = now; }
    else if (u.action === "postpone") postpone(d, t, now);
    else if (u.action === "edit") {
      if (u.text) t.text = u.text;
      if (u.at) { t.fixedAt = u.at; t.plannedAt = u.at; t.accepted = true; }
      t.updatedAt = now;
    }
    if (!msg.taskIds.includes(t.id)) msg.taskIds.push(t.id);
  }
  for (const l of r.learn || []) {
    if (similarFact(d.facts, l.text)) continue;
    d.facts.push({ id: uid("fact"), area: l.area, text: l.text, status: "proposed", source: "ia", ts: now, updatedAt: now });
  }
  for (const w of r.log || []) d.worklog.push({ id: uid("wl"), ts: now, text: w.text, minutes: w.minutes, updatedAt: now });
  return msg;
}

const lowerFirst = (s) => { s = String(s || ""); return s.charAt(0).toLowerCase() + s.slice(1); };

function markDone(d, t, now, actual = null) {
  const measured = t.startedAt && now - t.startedAt > 60000 && now - t.startedAt < 10 * 3600000 ? Math.round((now - t.startedAt) / 60000) : null;
  t.status = "done";
  t.doneAt = now;
  t.actualMinutes = actual || measured || t.actualMinutes || null;
  t.steps = (t.steps || []).map((s) => ({ ...s, done: true }));
  t.updatedAt = now;
  d.feedback.push({ id: uid("fb"), ts: now, kind: "done", taskId: t.id, from: t.plannedAt, updatedAt: now });
}

function postpone(d, t, now) {
  d.feedback.push({ id: uid("fb"), ts: now, kind: "postpone", taskId: t.id, from: t.plannedAt, updatedAt: now });
  t.notBefore = new Date(Math.max(now, Date.parse(t.plannedAt || 0) || 0) + 45 * 60000).toISOString();
  t.plannedAt = null;
  t.fixedAt = null;
  t.accepted = false;
  t.postponed = (t.postponed || 0) + 1;
  t.updatedAt = now;
}

// ---------------------------------------------------------------- eventos

export function wireAgenda(root, ctx) {
  const wrap = root.querySelector(".agWrap");
  if (!wrap) return;
  const { state } = ctx;
  const rerender = () => {
    const top = document.querySelector(".agRcC")?.scrollTop;
    const back = keepWhatInput(); // si estás escribiendo cuál anime, no se pierde al redibujar
    ctx.view();
    back();
    const c = top != null && document.querySelector(".agRcC"); // el chat de recordar no salta arriba
    if (c) c.scrollTop = top;
  };
  const withData = (fn, { plan = true } = {}) => {
    const d = loadAgenda();
    const now = Date.now();
    const res = fn(d, now);
    if (plan) replan(d, buildCtx(d, state, now), { save: false });
    saveAgenda(d);
    try { ctx.onAgendaChange?.(); } catch (_e) {}
    rerender();
    return res;
  };

  wireWhatAsk(wrap, { save: (fn) => withData(fn, { plan: false }), toast: ctx.toast });

  // 🧩 Parecidos: se dibuja solo; solo guarda lo que respondes
  if (ui.view === "alike") wireAlike(wrap, { save: (fn) => { const d = loadAgenda(), r = fn(d); if (r !== false) { saveAgenda(d); try { ctx.onAgendaChange?.(); } catch (_e) {} } return r; }, load: loadAgenda, year: ctx.year, askNames, toast: ctx.toast });

  // 📍 Mis lugares: el mapa
  if (ui.view === "places") wirePlaces(wrap, { load: loadAgenda, withData: (fn) => withData(fn, { plan: false }), rerender, toast: ctx.toast });

  /** Haiku: ¿esta actividad es una que ya conozco? (en silencio; sin clave se queda la de palabras) */
  async function classifyActivity(entryId, text) {
    const key = aiKeys().claude;
    if (!key.apiKey) return;
    try {
      const p = buildActivityPrompt(text, liveActivities(loadAgenda()));
      const r = parseActivityReply(await callClaude([{ role: "system", content: p.system }, { role: "user", content: p.user }], key.apiKey, ACTIVITY_MODEL));
      if (!r) return;
      const d = loadAgenda();
      if (applyActivityReply(d, entryId, r, Date.now())) { saveAgenda(d); rerender(); }
    } catch (_e) { /* sin internet o sin saldo: queda agrupada por palabras */ }
  }

  /** Pone el cursor en «¿qué hiciste?» del modal 🕑. */
  function focusPast() {
    setTimeout(() => { const inp = document.querySelector('[data-past-f="text"]'); if (inp && !inp.value) inp.focus(); }, 30);
  }

  const rcFocus = (focus = false) => setTimeout(() => {
    const c = document.querySelector(".agRcC"); if (c) c.scrollTop = c.scrollHeight;
    if (focus) document.querySelector("#agRcMsg")?.focus();
  }, 30);

  /** 💬 Lo que contaste → actividades → a los huecos de ese día. */
  async function sendRecall(text) {
    const r = ui.recall;
    text = String(text || "").trim();
    if (!r || !text || r.busy) return;
    const chat = r.msgs.map((m) => ({ role: m.role, text: m.text }));
    r.msgs.push({ role: "user", text });
    r.draft = "";
    r.busy = true;
    rerender();
    rcFocus();
    const out = { role: "carl", text: "" };
    try {
      const ans = await askRecall(buildRecallPrompt(loadAgenda(), r.day, text, { chat }), text);
      withData((d, now) => {
        const res = addRecall(d, r.day, ans.items, now);
        const was = Object.fromEntries(res.tasks.map((id) => [id, JSON.stringify(d.tasks.find((t) => t.id === id))]));
        for (const id of res.tasks) markDone(d, d.tasks.find((t) => t.id === id), now);
        out.ids = [...res.added, ...res.changed];
        out.skipped = res.skipped;
        out.undo = res.undo;
        out.tasks = was;
        out.text = ans.reply || (out.ids.length ? "Listo, así quedó." : "No encontré ninguna actividad ahí. ¿Qué hiciste?");
        if (ans.provider === "local") out.text += ans.errors?.length ? ` (La IA no respondió, lo separé yo: ${ans.errors.join(" · ")})` : " (Sin IA: pon la clave de Claude en Ajustes de NeuroChat para que te entienda mejor.)";
        r.busy = false;
        r.msgs.push(out);
      });
    } catch (e) {
      r.busy = false;
      r.draft = text;
      r.msgs.push({ role: "carl", text: `No pude anotarlo: ${e?.message || e}` });
      rerender();
    }
    rcFocus();
  }

  /** ✏️ Abre el modal para corregir una actividad contada (qué, cuándo empezó y terminó). */
  function openEdit(id) {
    const d = loadAgenda();
    const e = (d.journal || []).find((x) => x && x.id === id && !x.deleted);
    if (!e) return false;
    ui.past = { day: dayKey(e.ts), start: hm(minOfDay(e.ts)), end: e.endTs ? hm(minOfDay(e.endTs)) : "", text: e.text, editId: id };
    rerender();
    return true;
  }

  async function send(text) {
    text = String(text || "").trim();
    if (!text || ui.busy) return;
    ui.busy = true;
    ui.error = "";
    ui.draft = "";
    ui.view = "chat";
    let d = loadAgenda();
    const now = Date.now();
    d.chat.push({ id: uid("msg"), ts: now, role: "user", text });
    saveAgenda(d);
    rerender();
    try {
      const C = buildCtx(d, state, now);
      const prompt = buildAgendaPrompt({
        text, now, place: currentPlace(d, now), settings: C.settings, tasks: d.tasks,
        facts: d.facts, auto: [...autoFacts({ rhythm: C.rhythm, factor: C.factor, checks: d.checks, tasks: d.tasks, now }), ...meFacts(d, { now, settings: C.settings }).filter((f) => f.core)],
        factor: C.factor, energyNow: energyNow(C), chat: liveChat(d).slice(0, -1), segments: C.segmentsFor(C.today),
        trackerLines: trackerPromptLines((d.trackers || []).filter((t) => t && !t.deleted), now),
        journalLines: [...journalPromptLines(d.journal || [], d.tasks, now), ...(() => { const l = learnedPromptLines(d, { now, settings: C.settings }); const t = timeStats(d, now, 7).rows.slice(0, 6).map((r) => `${r.label} ${fmtMin(r.min)}${r.typical ? ` (le toma ~${fmtMin(r.typical)} cada vez)` : ""}`); const h = [...importantPromptLines(d), ...habitPromptLines(d, { now, settings: C.settings })]; return [...(l.length ? ["Lo que aprendí de su bitácora:", ...l] : []), ...(t.length ? [`En qué se le fue el tiempo esta semana: ${t.join(", ")}.`] : []), ...(h.length ? ["Sus costumbres (días anotados en que lo hizo / total, hora habitual de inicio):", ...h] : [])]; })()],
      });
      prompt.text = text;
      const r = await askAgenda(prompt);
      d = loadAgenda();
      const C2 = buildCtx(d, state, Date.now());
      const msg = applyReply(d, r, C2);
      if (r.provider === "local" && r.errors?.length) ui.error = `La IA no respondió (${r.errors.join(" · ")}). Lo anoté sin IA.`;
      else if (r.provider === "local") msg.text += " · Configura la clave de Claude en Ajustes de NeuroChat para que arme los pasos.";
      d.chat.push(msg);
      replan(d, buildCtx(d, state, Date.now()), { save: false });
      saveAgenda(d);
      try { ctx.onAgendaChange?.(); } catch (_e) {}
    } catch (e) {
      ui.error = `No pude procesarlo: ${e?.message || e}`;
    } finally {
      ui.busy = false;
      rerender();
      setTimeout(() => { const c = document.querySelector(".agChat"); if (c) c.lastElementChild?.scrollIntoView({ block: "end" }); }, 30);
    }
  }

  wrap.addEventListener("submit", (ev) => {
    const form = ev.target.closest("[data-ag-form]");
    if (!form) return;
    ev.preventDefault();
    const kind = form.dataset.agForm;
    if (kind === "chat") { send(form.querySelector("#agMsg")?.value); return; }
    if (kind === "recall") { sendRecall(form.querySelector("#agRcMsg")?.value); return; }
    if (kind === "journal") {
      let pendingAct = null;
      const text = String(form.querySelector("#agJrMsg")?.value || "").trim();
      if (!text) return;
      ui.jrDraft = "";
      const msg = withData((d, now) => {
        d.journal = d.journal || [];
        const at = ui.jrAt && ui.jrAt < now ? ui.jrAt : null;
        ui.jrAt = null;
        const e = makeEntry({ text, ts: at || now }, d, now);
        if (!e) return "";
        const wasWork = !at && currentActivity(d.journal, now)?.work;
        tagWorkEntry(e, d.settings);
        // «Terminé…» cierra lo que estabas haciendo (en el trabajo, solo lo extra: la jornada sigue)
        if (e.kind === "done" && !at && !e.workEnd) stopCurrent(d.journal, now);
        const asg = assignActivity(d, e, now);
        if (asg.isNew) pendingAct = { id: e.id, text: e.kind === "distracted" ? e.thing || e.text : e.text };
        d.journal.push(e);
        // «comiendo» cumple tu «Comer» de hoy
        const ht = !at && isActivity(e) ? taskForActivity(d, e) : null;
        if (ht) { e.taskId = ht.id; markDone(d, ht, now); d.journal.sort((a, b) => a.ts - b.ts); ui.blocking = null; return `✓ Anotado y cumpliste «${ht.text}»${ht.important ? " ⭐" : ""}`; }
        d.journal.sort((a, b) => a.ts - b.ts);
        if (at) { ui.blocking = e.kind === "blocked" ? e.id : null; return `📝 Anotado a las ${hm(minOfDay(at))}`; }
        if (e.dayOff) { ui.blocking = e.kind === "blocked" ? e.id : null; ui.offAsk = false; return "🏖️ Anotado: hoy no trabajas. Armo tu día como fin de semana"; }
        if (e.workEnd) { ui.blocking = null; return wasWork ? "🏁 Listo, cerré tu jornada" : "📝 Anotado"; }
        if (e.workUntil && !wasWork) { ui.blocking = null; return `💼 Jornada abierta hasta las ${hm(minOfDay(e.workUntil))}. Lo que anotes ahora queda dentro`; }
        if (e.act === WORK_ACT && wasWork) { ui.blocking = null; return "💼 De vuelta al trabajo"; }
        if (wasWork && isActivity(e)) { ui.blocking = null; return "↳ Anotado dentro del trabajo"; }
        const t = e.taskId ? d.tasks.find((x) => x.id === e.taskId) : null;
        if (e.kind === "blocked") { ui.blocking = e.id; return ""; }
        ui.blocking = null;
        if (t && e.kind === "done") { markDone(d, t, now); return `✓ Anotado y marqué «${t.text}» como hecha`; }
        if (t && e.kind === "start" && !t.startedAt) { t.startedAt = now; t.updatedAt = now; return `▶ Anotado: empezaste «${t.text}»`; }
        return "📝 Anotado";
      });
      if (msg) ctx.toast?.(msg);
      if (pendingAct) { classifyActivity(pendingAct.id, pendingAct.text); pendingAct = null; }
      return;
    }
    if (kind === "fact") {
      const text = form.querySelector("[name=t]").value.trim();
      withData((d, now) => { const f = d.facts.find((x) => x.id === form.dataset.id); if (f && text) { f.text = text; f.updatedAt = now; } ui.editFact = null; }, { plan: false });
      return;
    }
    if (kind === "newtrk") {
      const fd = new FormData(form);
      const text = String(fd.get("text") || "").trim();
      if (!text) return;
      withData((d, now) => {
        d.trackers = d.trackers || [];
        d.trackers.push(makeTracker({ text, emoji: fd.get("emoji"), days: fd.get("days"), startDay: fd.get("start") || dayKey(now), minutes: fd.get("minutes"), needs: fd.get("needs") }, now));
        ui.addingTrk = false;
      });
      ctx.toast?.("📌 Lo sigo. Márcalo cada vez que lo hagas");
      return;
    }
    if (kind === "trklog") {
      const v = Date.parse(form.querySelector("[name=at]")?.value || "");
      if (!Number.isFinite(v)) return;
      withData((d, now) => { const t = (d.trackers || []).find((x) => x.id === form.dataset.id); if (t) logTracker(t, v, now); });
      ctx.toast?.("✓ Anotado");
      return;
    }
    if (kind === "newfact") {
      const text = form.querySelector("[name=t]").value.trim();
      const area = form.querySelector("[name=a]").value;
      if (!text) return;
      withData((d, now) => { d.facts.push({ id: uid("fact"), area, text, status: "active", source: "yo", ts: now, updatedAt: now }); ui.addingFact = false; }, { plan: false });
      ctx.toast?.("🧠 Aprendido");
      return;
    }
    if (kind === "settings") {
      const fd = new FormData(form);
      withData((d, now) => {
        d.settings = {
          ...d.settings,
          wake: fd.get("wake") || d.settings.wake,
          sleep: fd.get("sleep") || d.settings.sleep,
          workStart: fd.get("workStart") || d.settings.workStart,
          workEnd: fd.get("workEnd") || d.settings.workEnd,
          commuteMin: clamp(Number(fd.get("commuteMin")) || 0, 0, 180),
          workDays: fd.getAll("wd").map(Number),
          flexibleWork: fd.get("flexibleWork") === "on",
          askEvery: clamp(Number(fd.get("askEvery")) || 0, 0, 12),
          askFrom: fd.get("askFrom") || d.settings.askFrom,
          askTo: fd.get("askTo") || d.settings.askTo,
          askAtWork: fd.get("askAtWork") === "on",
        };
        d.settingsAt = now;
        // Con otro horario, las propuestas se vuelven a ubicar
        for (const t of d.tasks) if (isOpen(t) && !t.accepted && !t.fixedAt) t.plannedAt = null;
      });
      ctx.toast?.("⚙️ Horario guardado");
    }
  });

  wrap.addEventListener("input", (ev) => {
    if (ev.target.id === "agMsg") ui.draft = ev.target.value;
    if (ev.target.id === "agRcMsg" && ui.recall) ui.recall.draft = ev.target.value;
    if (ev.target.id === "agJrMsg") ui.jrDraft = ev.target.value;
    const pf = ev.target.dataset?.pastF;
    if (pf && ui.past) ui.past[pf] = ev.target.value;
  });

  wrap.addEventListener("change", (ev) => {
    const el = ev.target;
    const ds = el.dataset;
    if (ds.ag === "step") {
      withData((d, now) => { const t = d.tasks.find((x) => x.id === ds.id); if (t?.steps?.[ds.i]) { t.steps[ds.i].done = el.checked; t.updatedAt = now; if (!t.startedAt && el.checked) t.startedAt = now; } }, { plan: false });
      return;
    }
    const edit = (id, fn) => withData((d, now) => { const t = d.tasks.find((x) => x.id === id); if (t) { fn(t, now); t.updatedAt = now; } });
    if (ds.agAt !== undefined) edit(ds.agAt, (t) => { const v = Date.parse(el.value); if (Number.isFinite(v)) { t.fixedAt = new Date(v).toISOString(); t.plannedAt = t.fixedAt; t.accepted = true; t.plannedPlace = null; } else { t.fixedAt = null; t.accepted = false; t.plannedAt = null; } });
    if (ds.agMin !== undefined) edit(ds.agMin, (t) => { t.minutes = clamp(Math.round(Number(el.value) || t.minutes), 2, 480); });
    if (ds.agNeeds !== undefined) edit(ds.agNeeds, (t) => { t.needs = el.value; if (!t.fixedAt) { t.accepted = false; t.plannedAt = null; } });
    if (ds.agEnergy !== undefined) edit(ds.agEnergy, (t) => { t.energy = clamp(Number(el.value), 1, 5); if (!t.fixedAt) { t.accepted = false; t.plannedAt = null; } });
    if (ds.agScope !== undefined) edit(ds.agScope, (t) => { t.scope = el.value === "work" ? "work" : "personal"; if (!t.fixedAt) { t.accepted = false; t.plannedAt = null; } });
  });

  wrap.addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-ag]");
    if (!b || b.tagName === "INPUT") return;
    const a = b.dataset.ag;
    const id = b.dataset.id;
    switch (a) {
      case "view": ui.view = b.dataset.v; ui.error = ""; rerender(); break;
      case "day": ui.day = b.dataset.k; ui.view = "day"; rerender(); break;
      case "week": ui.day = addDays(ui.day || dayKey(), Number(b.dataset.n)); rerender(); break;
      case "scope": ui.scope = b.dataset.v; rerender(); break;
      case "abc": ui.abc = !ui.abc; rerender(); break;
      case "battery": ui.view = "day"; ui.day = null; ui.forceAsk = true; rerender(); setTimeout(() => document.querySelector(".agAsk")?.scrollIntoView({ block: "center" }), 30); break;
      case "place": {
        addPlace(b.dataset.p, "app");
        // Al llegar a casa: ¿cómo llegas? (el viaje se nota aquí)
        if (b.dataset.p === "home") { ui.forceAsk = "home"; ui.view = "day"; ui.day = null; }
        ctx.toast?.(`${PLACES[b.dataset.p].emoji} ${PLACES[b.dataset.p].verb}`);
        withData(() => {});
        if (b.dataset.p === "home") setTimeout(() => document.querySelector(".agAsk")?.scrollIntoView({ block: "center" }), 40);
        break;
      }
      case "chat-all": ui.chatAll = !ui.chatAll; rerender(); break;
      case "chat-clear":
        if (!confirm("¿Vaciar el chat? Las tareas que ya creó se quedan en tu día.")) return;
        withData((d, now) => {
          // Quedan solo como marca de borrado (sin texto) para que la nube no los devuelva
          d.chat = d.chat.map((m) => (m && !m.deleted ? { id: m.id, ts: m.ts, deleted: true, updatedAt: now } : m));
          ui.chatAll = false;
        }, { plan: false });
        ctx.toast?.("🧹 Chat vacío");
        break;
      case "check": ui.openCheck = ui.openCheck === id ? null : id; rerender(); break;
      case "stats": ui.statsWeeks = Number(b.dataset.w) || 1; rerender(); break;
      case "energy": {
        const n = Number(b.dataset.n);
        ui.forceAsk = false;
        withData((d, now) => { addCheck(d, buildCtx(d, state, now), n, now, "app"); });
        ctx.toast?.("🔋 Gracias, ajusto tu curva");
        break;
      }
      case "start": withData((d, now) => { const t = d.tasks.find((x) => x.id === id); if (t) { t.startedAt = now; t.updatedAt = now; } ui.abc = true; }, { plan: false }); break;
      case "done":
        withData((d, now) => { const t = d.tasks.find((x) => x.id === id); if (t) markDone(d, t, now); ui.open = null; ui.abc = false; });
        ctx.toast?.("✅ ¡Hecho!");
        break;
      case "undo": withData((d, now) => { const t = d.tasks.find((x) => x.id === id); if (t) { t.status = "pending"; t.doneAt = null; t.plannedAt = null; t.accepted = false; t.updatedAt = now; } }); break;
      case "skip-open": ui.skipping = id; ui.abc = false; rerender(); break;
      case "skip-cancel": ui.skipping = null; rerender(); break;
      case "skip-reason": {
        const on = b.classList.contains("on");
        b.parentElement?.querySelectorAll(".agChip").forEach((x) => x.classList.remove("on"));
        if (!on) b.classList.add("on");
        break;
      }
      case "skip-save": {
        const card = b.closest("[data-skip-card]");
        const reason = card?.querySelector(".agChip.on")?.dataset.r || "";
        const note = card?.querySelector("[data-skip-note]")?.value || "";
        withData((d, now) => { const t = d.tasks.find((x) => x.id === id); if (t) skipTask(d, t, { reason, note }, now); ui.skipping = null; ui.open = null; });
        ctx.toast?.(reason || note.trim() ? "🚫 Listo, lo anoté para aprender" : "🚫 Listo, ya no está en tu día");
        break;
      }
      case "jr-quick": {
        const inp = wrap.querySelector("#agJrMsg");
        if (!inp) break;
        const p = b.dataset.p || "";
        // Si ya escribiste algo, el atajo va delante ("lavarme el cabello" → "No pude lavarme el cabello")
        const cur = inp.value.trim().replace(/^(no pude|me distraje)\s*/i, "");
        inp.value = p + (cur ? cur.charAt(0).toLowerCase() + cur.slice(1) : "");
        ui.jrDraft = inp.value;
        inp.focus();
        try { inp.setSelectionRange(inp.value.length, inp.value.length); } catch (_e) {}
        break;
      }
      case "jr-reason": b.classList.toggle("on"); break;
      case "jr-open": ui.blocking = ui.blocking === id ? null : id; rerender(); break;
      case "jr-skip": ui.blocking = null; rerender(); break;
      case "jr-save": {
        const card = b.closest("[data-jr-card]");
        const reasons = [...(card?.querySelectorAll(".agChip.on") || [])].map((x) => x.dataset.r);
        const note = card?.querySelector("[data-jr-note]")?.value || "";
        withData((d, now) => { const e = (d.journal || []).find((x) => x.id === id); if (e) setReasons(e, reasons, note, now); ui.blocking = null; }, { plan: false });
        ctx.toast?.(reasons.length || note.trim() ? "😩 Anotado. Con esto aprendo qué te frena" : "📝 Anotado");
        break;
      }
      case "jr-del":
        if (!confirm("¿Borrar esta entrada de la bitácora?")) break;
        withData((d, now) => { const e = (d.journal || []).find((x) => x.id === id); if (e) { e.deleted = true; e.updatedAt = now; } if (ui.blocking === id) ui.blocking = null; }, { plan: false });
        break;
      case "jr-all": ui.jrAll = !ui.jrAll; rerender(); break;
      case "habit-add": {
        const m = Number(b.dataset.m);
        withData((d, now) => {
          const key = b.dataset.k && b.dataset.k > dayKey(now) ? b.dataset.k : m >= minOfDay(now) - 30 ? dayKey(now) : addDays(dayKey(now), 1);
          const at = Math.max(m, key === dayKey(now) ? Math.ceil((minOfDay(now) + 5) / 5) * 5 : m);
          d.tasks.push(makeTask({ text: b.dataset.l, emoji: b.dataset.e, minutes: Number(b.dataset.d) || 30, energy: 2, at: `${key}T${hm(at)}`, source: `habit:${b.dataset.act}` }, now));
        });
        ctx.toast?.(b.dataset.k > dayKey(Date.now()) ? `💡 Agendado a las ${hm(m)}` : `💡 Lo puse en tu día a las ${hm(Math.max(m, minOfDay(Date.now())))}`);
        break;
      }
      case "imp": {
        const t = b.dataset.t;
        const on = withData((d, now) => toggleImportant(d, b.dataset.act, t, now));
        ctx.toast?.(on ? `⭐ Importante los ${DAY_TYPE_LABEL[t]}: lo pondré solo en tu día` : "☆ Ya no es importante");
        break;
      }
      case "habit-no": withData((d, now) => answerNudge(d, b.dataset.key, "skip", now), { plan: false }); break;
      case "jr-stop": {
        const r = withData((d, now) => stopCurrent(d.journal || [], now), { plan: false });
        if (r?.stopped) ctx.toast?.("⏹ Listo, anotado cuánto te tomó");
        break;
      }
      case "rc-open": ui.recall = { day: b.dataset.k || (new Date().getHours() < 5 ? addDays(dayKey(), -1) : dayKey()), msgs: [], draft: "", busy: false }; rerender(); rcFocus(true); break;
      case "rc-close": ui.recall = null; rerender(); break;
      case "rc-day": if (ui.recall && !ui.recall.busy && ui.recall.day !== b.dataset.k) { ui.recall = { ...ui.recall, day: b.dataset.k, msgs: [] }; rerender(); rcFocus(true); } break;
      case "rc-edit": openEdit(id); break;
      case "rc-undo": {
        const m = ui.recall?.msgs.findLast((x) => x.undo?.length);
        if (!m) break;
        withData((d, now) => {
          undoRecall(d, m.undo, now);
          for (const [tid, was] of Object.entries(m.tasks || {})) { const i = d.tasks.findIndex((t) => t.id === tid); if (i >= 0) d.tasks[i] = { ...JSON.parse(was), updatedAt: now }; }
          m.undo = null; m.ids = []; m.skipped = []; m.text = "↩ Deshecho.";
        });
        ctx.toast?.("↩ Deshecho");
        break;
      }
      case "past-del": {
        const eid = ui.past?.editId;
        ui.past = null;
        withData((d, now) => { const e = (d.journal || []).find((x) => x && x.id === eid); if (e) { e.deleted = true; e.updatedAt = now; arrangeDay(d, dayKey(e.ts), now); } });
        ctx.toast?.("🗑 Quitada");
        break;
      }
      case "jr-end":
        if ((loadAgenda().journal || []).some((e) => e && e.id === id && (e.est || e.recall)) && openEdit(id)) break;
        ui.ending = id; ui.endErr = ""; ui.endVal = ""; rerender(); break;
      case "jr-end-close": ui.ending = null; ui.endErr = ""; ui.endVal = ""; rerender(); break;
      case "jr-end-now":
      case "jr-end-save":
      case "jr-end-clear": {
        const v = a === "jr-end-clear" ? null : a === "jr-end-now" ? hm(minOfDay(Date.now())) : (wrap.querySelector("[data-jr-end-at]")?.value || "");
        let r = null;
        withData((d, now) => { r = setEndTime(d.journal || [], id, v, now); if (!r.error) { ui.ending = null; ui.endErr = ""; ui.endVal = ""; } else ui.endVal = v || "", ui.endErr = END_ERR[r.error] || "No pude guardar esa hora"; }, { plan: !!v });
        if (r && !r.error) ctx.toast?.(v == null ? "↩ Listo, cuenta hasta lo siguiente que anotaste" : `⏹ Terminó a las ${hm(minOfDay(r.end))}`);
        break;
      }
      case "dur": {
        const v = b.dataset.v;
        withData((d, now) => answerDuration(d.journal || [], id, v, now), { plan: false });
        ctx.toast?.(v === "still" ? "🔄 Sigue contando" : v === "unknown" ? "🤷 Listo, no lo cuento" : `⏱ Anotado: ${fmtMin(Number(v))}`);
        break;
      }
      case "jr-workend": {
        const r = withData((d, now) => stopWork(d.journal || [], now), { plan: false });
        if (r?.stopped) ctx.toast?.("🏁 Listo, cerré tu jornada");
        break;
      }
      case "jr-workstart": {
        let msg = "";
        withData((d, now) => {
          d.journal = d.journal || [];
          const e = makeEntry({ text: "Trabajando", kind: "now" }, d, now);
          if (!e) return;
          tagWorkEntry(e, d.settings);
          assignActivity(d, e, now);
          d.journal.push(e);
          d.journal.sort((x, y) => x.ts - y.ts);
          msg = e.workUntil ? `💼 Jornada abierta hasta las ${hm(minOfDay(e.workUntil))}. Lo que anotes ahora queda dentro` : "💼 Anotado";
        });
        if (msg) ctx.toast?.(msg);
        break;
      }
      case "jr-offask": ui.offAsk = true; rerender(); break;
      case "jr-off-cancel": ui.offAsk = false; rerender(); break;
      case "jr-off": {
        const r = DAY_OFF_REASONS.find((x) => x.id === b.dataset.r);
        ui.offAsk = false;
        withData((d, now) => {
          d.journal = d.journal || [];
          const e = makeEntry({ text: r?.note ? `Hoy no trabajo: ${r.note}` : "Hoy no trabajo", kind: "off" }, d, now);
          if (!e) return;
          e.dayOff = true;
          if (r?.note) e.note = r.note;
          d.journal.push(e);
          d.journal.sort((x, y) => x.ts - y.ts);
          // Con el día libre, las propuestas se vuelven a ubicar
          for (const t of d.tasks) if (isOpen(t) && !t.accepted && !t.fixedAt && t.plannedAt && dayKey(t.plannedAt) === dayKey(now)) t.plannedAt = null;
        });
        ctx.toast?.("🏖️ Anotado: hoy no trabajas. Armo tu día como fin de semana");
        break;
      }
      case "jr-pin":
        if ((loadAgenda().journal || []).some((e) => e && e.id === id && e.est) && openEdit(id)) break;
        ui.openPin = ui.openPin === id ? null : id; rerender(); break;
      case "past-open": {
        const nowMs = Date.now();
        const k = b.dataset.k || dayKey(nowMs);
        const st = b.dataset.s || hm(Math.max(0, Math.floor((minOfDay(nowMs) - 60) / 15) * 15));
        ui.past = { day: k, start: st, end: b.dataset.e || "", text: b.dataset.t || "", taskId: b.dataset.task || null, gapKey: b.dataset.gap || null };
        rerender();
        focusPast();
        break;
      }
      case "past-close": ui.past = null; rerender(); break;
      case "past-day": if (ui.past) { ui.past.day = b.dataset.k; rerender(); } break;
      case "past-dur": {
        if (!ui.past) break;
        const st = parseHM(ui.past.start, -1);
        if (st < 0) { ui.past.err = PAST_ERR.bad; rerender(); break; }
        ui.past.end = hm(st + Number(b.dataset.m));
        ui.past.err = "";
        rerender();
        break;
      }
      case "past-save": {
        const p = ui.past;
        if (!p) break;
        for (const el of wrap.querySelectorAll("[data-past-f]")) p[el.dataset.pastF] = el.value;
        let r = null, pendingAct = null;
        if (p.editId) {
          withData((d, now) => {
            r = fixRecall(d, p.editId, p, now);
            if (r.error) p.err = PAST_ERR[r.error] || "No pude guardarlo"; else ui.past = null;
          });
          if (!r.error) ctx.toast?.("✓ Guardada. Acomodé las demás alrededor");
          break;
        }
        withData((d, now) => {
          r = addPastEntry(d, { text: p.text, day: p.day, start: p.start, end: p.end || null }, now);
          if (r.error) { p.err = PAST_ERR[r.error] || "No pude anotarlo"; return; }
          if (r.isNew) pendingAct = { id: r.e.id, text: r.e.kind === "distracted" ? r.e.thing || r.e.text : r.e.text };
          // Lo que tenías en tu día (o tu costumbre de hoy) queda cumplido
          const t = (p.taskId && d.tasks.find((x) => x.id === p.taskId && isOpen(x))) || (dayKey(r.e.ts) === dayKey(now) ? r.task : null);
          if (t) { r.e.taskId = t.id; markDone(d, t, now, r.end ? Math.round((r.end - r.e.ts) / 60000) : null); r.done = t; }
          if (r.e.kind === "blocked") ui.blocking = r.e.id;
          arrangeDay(d, p.day, now); // las ≈ de ese día se acomodan alrededor de lo que es seguro
          ui.past = null;
        }, { plan: true });
        if (r && !r.error) {
          const span = r.end ? ` ${hm(minOfDay(r.e.ts))}–${hm(minOfDay(r.end))}` : ` a las ${hm(minOfDay(r.e.ts))}`;
          ctx.toast?.(r.done ? `✓ Anotado${span} y cumpliste «${r.done.text}»` : `📝 Anotado${span}${r.capped ? " (hasta lo siguiente que anotaste)" : ""}`);
        }
        if (pendingAct) classifyActivity(pendingAct.id, pendingAct.text);
        break;
      }
      case "fill-skip": withData((d, now) => answerNudge(d, b.dataset.key, "skip", now), { plan: false }); break;
      case "jr-at-clear": ui.jrAt = null; rerender(); break;
      case "nd-skip": withData((d, now) => answerNudge(d, b.dataset.key, "skip", now), { plan: false }); break;
      case "nd-yes":
        withData((d, now) => {
          answerNudge(d, b.dataset.key, "done", now);
          const t = d.tasks.find((x) => x.id === id);
          if (!t) return;
          const e = makeEntry({ text: `Terminé ${lowerFirst(t.text)}`, kind: "done" }, d, now);
          if (e) { e.taskId = t.id; d.journal = d.journal || []; d.journal.push(e); }
          if (isOpen(t)) markDone(d, t, now);
        });
        ctx.toast?.("✓ Bien ahí. Anotado");
        break;
      case "nd-no":
        withData((d, now) => {
          answerNudge(d, b.dataset.key, "no", now);
          const t = d.tasks.find((x) => x.id === id);
          if (!t) return;
          const e = makeEntry({ text: `No pude ${lowerFirst(t.text)}`, kind: "blocked" }, d, now);
          if (e) { e.taskId = t.id; d.journal = d.journal || []; d.journal.push(e); ui.blocking = e.id; }
        }, { plan: false });
        break;
      case "nd-gap": {
        const a = GAP_ANSWERS.find((x) => x.id === b.dataset.a);
        if (!a) break;
        withData((d, now) => {
          answerNudge(d, b.dataset.key, "done", now);
          const from = Number(b.dataset.m);
          const ts = Math.max(dateAt(dayKey(now), Math.round((from + minOfDay(now)) / 2)).getTime(), now - 90 * 60000);
          const e = makeEntry({ text: a.text, ts }, d, now);
          if (e) { d.journal = d.journal || []; d.journal.push(e); d.journal.sort((x, y) => x.ts - y.ts); }
        }, { plan: false });
        ctx.toast?.("📝 Anotado");
        break;
      }
      case "nd-write": {
        const from = Number(b.dataset.m);
        const nowMs = Date.now();
        ui.past = { day: dayKey(nowMs), start: hm(from), end: hm(minOfDay(nowMs)), text: "" };
        withData((d, now) => answerNudge(d, b.dataset.key, "done", now), { plan: false });
        focusPast();
        break;
      }
      case "nd-yday": {
        const from = Number(b.dataset.m);
        const sleep = parseHM(loadAgenda().settings?.sleep, 1380) || 1380;
        ui.past = { day: b.dataset.k, start: hm(from), end: hm(Math.max(sleep, from + 60)), text: "" };
        withData((d, now) => answerNudge(d, b.dataset.key, "done", now), { plan: false });
        focusPast();
        break;
      }
      case "learn-vote":
        withData((d, now) => voteLearned(d, id, Number(b.dataset.v), now), { plan: false });
        ctx.toast?.(Number(b.dataset.v) > 0 ? "👍 Lo tengo por seguro" : "👎 Listo, lo descarto");
        break;
      case "jr-try": {
        const m = Number(b.dataset.m);
        const text = b.dataset.t || "";
        if (!text || !Number.isFinite(m)) break;
        withData((d, now) => {
          const key = m > minOfDay(now) + 10 ? dayKey(now) : addDays(dayKey(now), 1);
          d.tasks.push(makeTask({ text, emoji: "💡", minutes: 20, energy: 2, needs: "home", at: `${key}T${hm(m)}`, source: "bitacora" }, now));
        });
        ctx.toast?.(`💡 Lo puse en tu día a las ${hm(m)}`);
        break;
      }
      case "unskip":
        withData((d, now) => { const t = d.tasks.find((x) => x.id === id); if (t) unskipTask(t, now); });
        ctx.toast?.("↺ Vuelve a tu día");
        break;
      case "later":
        withData((d, now) => { const t = d.tasks.find((x) => x.id === id); if (t) postpone(d, t, now); ui.abc = false; });
        ctx.toast?.("↻ Te la muevo a un mejor momento");
        break;
      case "accept":
        withData((d, now) => { const t = d.tasks.find((x) => x.id === id); if (t && t.plannedAt) { t.accepted = true; t.updatedAt = now; d.feedback.push({ id: uid("fb"), ts: now, kind: "accept", taskId: t.id, from: t.plannedAt, updatedAt: now }); } }, { plan: false });
        ctx.toast?.("👍 Agendada");
        break;
      case "other":
        withData((d, now) => {
          const t = d.tasks.find((x) => x.id === id);
          if (!t) return;
          d.feedback.push({ id: uid("fb"), ts: now, kind: "move", taskId: t.id, from: t.plannedAt, updatedAt: now });
          t.notBefore = new Date((Date.parse(t.plannedAt || 0) || now) + 15 * 60000).toISOString();
          t.plannedAt = null; t.fixedAt = null; t.accepted = false; t.updatedAt = now;
        });
        break;
      case "open": ui.open = id; ui.skipping = null; ui.openTrk = null; rerender(); break;
      case "close-sheet": ui.open = null; ui.skipping = null; ui.openTrk = null; rerender(); break;
      case "trk-add": ui.addingTrk = true; rerender(); setTimeout(() => document.querySelector(".agTrkForm [name=text]")?.focus(), 30); break;
      case "trk-cancel": ui.addingTrk = false; rerender(); break;
      case "trackers": state.tab = "trackers"; ctx.view(); window.scrollTo(0, 0); break;
      case "trk-open": ui.openTrk = id; ui.open = null; rerender(); break;
      case "trk-log":
        withData((d, now) => { const t = (d.trackers || []).find((x) => x.id === id); if (t) logTracker(t, now, now); });
        ctx.toast?.("✓ Hecho por hoy");
        break;
      case "trk-unlog":
        withData((d, now) => { const t = (d.trackers || []).find((x) => x.id === id); if (t) unlogTracker(t, b.dataset.l, now); });
        break;
      case "trk-end":
        withData((d, now) => { const t = (d.trackers || []).find((x) => x.id === id); if (t) { t.status = "done"; t.endedAt = now; t.updatedAt = now; } ui.openTrk = null; });
        ctx.toast?.("🏁 Terminado");
        break;
      case "trk-reopen":
        withData((d, now) => { const t = (d.trackers || []).find((x) => x.id === id); if (t) { t.status = "active"; delete t.endedAt; if (t.days > 0 && trackerEndDay(t) < dayKey(now)) t.days = 0; t.updatedAt = now; } });
        break;
      case "trk-del":
        if (!confirm("¿Borrar este seguimiento y su historial?")) return;
        withData((d, now) => { const t = (d.trackers || []).find((x) => x.id === id); if (t) { t.deleted = true; t.logs = []; t.updatedAt = now; } ui.openTrk = null; });
        break;
      case "delete":
        if (!confirm("¿Borrar esta tarea?")) return;
        withData((d, now) => { const t = d.tasks.find((x) => x.id === id); if (t) { t.deleted = true; t.updatedAt = now; } ui.open = null; });
        break;
      case "pay":
        withData((d, now) => {
          const nowD = new Date(now);
          const due = dayKey(new Date(nowD.getFullYear(), nowD.getMonth(), Number(b.dataset.day)));
          const t = makeTask({ text: `Pagar ${b.dataset.name}`, emoji: "💳", minutes: 5, energy: 1, needs: "phone", due: due >= dayKey(now) ? due : dayKey(now), steps: ["Abre la app del banco", `Busca “${b.dataset.name}” en pagos`, "Paga y regístralo en Finanzas"], source: `finance:${id}` }, now);
          d.tasks.push(t);
        });
        ctx.toast?.("💳 Agendado");
        break;
      case "fact-yes": withData((d, now) => { const f = d.facts.find((x) => x.id === id); if (f) { f.status = "active"; f.updatedAt = now; } }, { plan: false }); ctx.toast?.("🧠 Aprendido"); break;
      case "fact-no": withData((d, now) => { const f = d.facts.find((x) => x.id === id); if (f) { f.status = "rejected"; f.updatedAt = now; } }, { plan: false }); break;
      case "fact-edit": ui.editFact = id; rerender(); break;
      case "fact-del": if (confirm("¿Olvidar esto?")) withData((d, now) => { const f = d.facts.find((x) => x.id === id); if (f) { f.deleted = true; f.updatedAt = now; } }, { plan: false }); break;
      case "fact-add": ui.addingFact = true; rerender(); break;
      case "fact-cancel": ui.addingFact = false; rerender(); break;
      default: break;
    }
  });
}

/** Desde 🎯 Trackers: abre Mi Día en un seguimiento, o en «＋ Seguir algo» (sin id). */
export function showTracker(id = null) {
  ui.view = "day"; ui.day = null; ui.open = null;
  ui.openTrk = id;
  ui.addingTrk = !id;
}

/** Para los widgets: tareas con hora de la agenda (las próximas 2 semanas). */
export function agendaWidgetTasks(now = Date.now()) {
  const d = loadAgenda();
  // Lo importante de hoy también llega al celular aunque no hayas abierto Mi día
  if (ensureImportant(d, now)) saveAgenda(d);
  const factor = durationFactor(d.tasks);
  const horizon = now + 14 * 86400000;
  return d.tasks
    .filter((t) => isOpen(t) && t.plannedAt && Date.parse(t.plannedAt) <= horizon && Date.parse(t.plannedAt) + realMinutes(t, factor) * 60000 > now - 3600000)
    .sort((a, b) => Date.parse(a.plannedAt) - Date.parse(b.plannedAt))
    .slice(0, 30)
    .map((t) => ({
      id: t.id,
      text: `${t.emoji} ${t.text}`.slice(0, 120),
      remindAt: new Date(t.plannedAt).toISOString(),
      minutes: realMinutes(t, factor),
      needs: t.needs,
      energy: t.energy,
      scope: t.scope,
      ...(t.steps?.length ? { stepsDone: t.steps.filter((s) => s.done).length, stepsTotal: t.steps.length, firstStep: (t.steps.find((s) => !s.done) || t.steps[0]).t.slice(0, 120) } : {}),
    }));
}

/** Para los widgets: lo que se puede hacer en cada lugar y cuánto dura llegar a casa. */
export function agendaWidgetInfo() {
  const d = loadAgenda();
  const s = { ...DEFAULT_SETTINGS, ...d.settings };
  const r = learnRhythm(d.places, s);
  const last = lastCheck(d);
  return {
    walkMin: r.weekday.walkMin || s.walkMin,
    commuteMin: r.weekday.commuteMin || s.commuteMin,
    place: currentPlace(d),
    // Preguntas de energía desde el teléfono
    energyAsk: { every: Number(s.askEvery) || 0, from: s.askFrom, to: s.askTo, atWork: s.askAtWork !== false },
    lastEnergy: last ? { at: new Date(last.ts).toISOString(), level: last.level } : null,
    // 📍 Mis lugares: la APK los vigila (entrar / salir) y nombra la visita
    spots: spotsForWidget(d),
  };
}

/** Aplica cosas que llegan de los widgets: tarea hecha / pospuesta / lugar tocado. */
export function applyAgendaFromWidget(kind, data = {}, ts = Date.now(), state = {}) {
  const d = loadAgenda();
  if (kind === "energy") {
    const lvl = Number(data.level);
    if (!(lvl >= 1 && lvl <= 5)) return false;
    // El mismo toque no se cuenta dos veces
    if (d.checks.some((c) => Math.abs(c.ts - ts) < 60000 && c.level === lvl)) return true;
    addCheck(d, buildCtx(d, state, ts), lvl, ts, "widget");
    saveAgenda(d);
    return true;
  }
  if (kind === "visit") {
    const v = applyVisit(d, data, Date.now());
    if (!v) return false;
    saveAgenda(d);
    return { visit: v, spotName: visitSpot(d, v)?.name || "" };
  }
  if (kind === "place") {
    if (!PLACES[data.place]) return false;
    d.places.push({ id: uid("pl"), ts, place: data.place, source: "widget", updatedAt: ts });
    d.places.sort((a, b) => a.ts - b.ts);
    saveAgenda(d);
    return true;
  }
  const t = d.tasks.find((x) => x.id === data.taskId);
  if (!t) return null;
  // Lo que marcaste en el widget cuenta con la hora en que llega (no la del toque):
  // si Mi Día ya había movido la tarea por "atrasada", la versión de la nube no le gana al ✓
  const applied = Math.max(Date.now(), (t.updatedAt || 0) + 1);
  if (kind === "task_done" && t.status !== "done") {
    markDone(d, t, ts);
    t.updatedAt = applied;
    const fb = d.feedback[d.feedback.length - 1];
    if (fb && fb.taskId === t.id) fb.updatedAt = applied;
  }
  if (kind === "task_snooze" && t.status !== "done") {
    const at = Date.parse(data.remindAt);
    if (Number.isFinite(at)) {
      d.feedback.push({ id: uid("fb"), ts, kind: "postpone", taskId: t.id, from: t.plannedAt, updatedAt: applied });
      t.plannedAt = new Date(at).toISOString();
      t.fixedAt = t.plannedAt;
      t.accepted = true;
      t.postponed = (t.postponed || 0) + 1;
      t.updatedAt = applied;
    }
  }
  saveAgenda(d);
  return t;
}

export { isWorkDay };

function styles() {
  return `<style id="agStyles">
  .agWrap{display:flex;flex-direction:column;gap:10px;padding-bottom:12px}
  .agTop{display:flex;align-items:center;justify-content:space-between;gap:10px}
  .agT{font-size:22px;font-weight:900;letter-spacing:-.3px}
  .agS{font-size:12px;opacity:.65;margin-top:2px}
  .agBattery{display:flex;align-items:center;gap:6px;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.12);padding:6px 10px;border-radius:999px;font-size:13px;color:inherit;cursor:pointer}
  .agBat{width:26px;height:12px;border:1.5px solid rgba(255,255,255,.7);border-radius:3px;position:relative;padding:1px;display:block}
  .agBat::after{content:"";position:absolute;right:-4px;top:3px;width:2px;height:4px;background:rgba(255,255,255,.7);border-radius:1px}
  .agBat i{display:block;height:100%;border-radius:1px}
  .agSeg,.agScope{display:flex;gap:4px;padding:3px;border-radius:12px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.1)}
  .agSeg button,.agScope button{flex:1;border:0;background:transparent;color:inherit;font-size:12.5px;padding:7px 2px;white-space:nowrap;border-radius:9px;opacity:.65;cursor:pointer;font-weight:600}
  .agSeg{overflow-x:auto;scrollbar-width:none}.agSeg button{flex:1 0 auto;padding:7px 8px}
  .agSeg .on,.agScope .on{background:rgba(124,92,255,.28);opacity:1;font-weight:800}
  .agScope button{font-size:12px;padding:5px}
  .agWeek{display:flex;gap:4px;align-items:stretch}
  .agWkNav{border:0;background:transparent;color:inherit;opacity:.5;font-size:18px;padding:0 2px;cursor:pointer}
  .agD{flex:1;text-align:center;padding:7px 0 6px;border-radius:14px;background:rgba(255,255,255,.05);border:1px solid transparent;color:inherit;cursor:pointer;min-width:0}
  .agD small{display:block;font-size:10px;opacity:.6}
  .agD b{font-size:15px}
  .agD.today small{color:#a78bfa;opacity:1;font-weight:800}
  .agD.on{background:linear-gradient(160deg,rgba(124,92,255,.55),rgba(124,92,255,.2));border-color:rgba(124,92,255,.7)}
  .agDot{display:block;width:6px;height:6px;border-radius:50%;margin:4px auto 0}
  .agNow{padding:12px 14px;border-radius:18px;background:linear-gradient(135deg,rgba(124,92,255,.35),rgba(56,189,248,.16));border:1px solid rgba(124,92,255,.5)}
  .agNow.work{background:linear-gradient(135deg,rgba(56,189,248,.3),rgba(124,92,255,.15));border-color:rgba(56,189,248,.6)}
  .agNow--empty{background:rgba(255,255,255,.04);border-color:rgba(255,255,255,.1)}
  .agK{font-size:10px;letter-spacing:1px;text-transform:uppercase;opacity:.75;font-weight:800}
  .agH{font-size:17px;font-weight:800;margin:3px 0 6px}
  .agTags{display:flex;gap:5px;flex-wrap:wrap}
  .agTag{font-size:11px;padding:3px 8px;border-radius:999px;background:rgba(0,0,0,.22);border:1px solid rgba(255,255,255,.12)}
  .agBtns{display:flex;gap:7px;margin-top:10px;flex-wrap:wrap}
  .agB{flex:1;min-width:max-content;text-align:center;font-size:12.5px;font-weight:800;padding:9px 10px;border-radius:12px;background:rgba(0,0,0,.22);border:1px solid rgba(255,255,255,.14);color:inherit;cursor:pointer}
  .agB.p{background:#36d399;color:#05210f;border-color:transparent}
  .agB.danger{color:#fda4af}
  .agB.wide{width:100%}
  .agMuted{font-size:12px;opacity:.6;line-height:1.4}
  .agAbc{display:flex;flex-direction:column;gap:6px;margin-top:10px}
  .agStep{display:flex;gap:8px;align-items:flex-start;font-size:13px;line-height:1.35}
  .agStep input{margin-top:3px;accent-color:#7c5cff}
  .agStep.done span:last-child{text-decoration:line-through;opacity:.55}
  .agStepL{flex:none;width:22px;height:22px;border-radius:8px;display:grid;place-items:center;font-weight:800;font-size:11px;background:rgba(124,92,255,.5)}
  .agAsk{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 12px;border-radius:14px;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.1);font-size:13px;font-weight:700;flex-wrap:wrap}
  .agLevels{display:flex;gap:5px}
  .agLvl{width:34px;height:32px;border-radius:10px;border:1px solid rgba(255,255,255,.14);background:rgba(255,255,255,.07);color:inherit;font-weight:800;cursor:pointer}
  .agNew{background:rgba(124,92,255,.14);border:1px dashed rgba(124,92,255,.6);border-radius:14px;padding:10px 12px;font-size:13px;line-height:1.4}
  .agPays{padding:10px 12px;border-radius:14px;background:rgba(54,211,153,.08);border:1px solid rgba(54,211,153,.35)}
  .agPay{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:8px;font-size:13px;font-weight:700}
  .agPay small{display:block;font-weight:500;opacity:.6;font-size:11px}
  .agPay .agB{flex:0}
  .agLegend{display:flex;gap:10px;font-size:11px;opacity:.65;padding:0 2px;flex-wrap:wrap;white-space:nowrap}
  .agLegend i{display:inline-block;width:9px;height:9px;border-radius:3px;margin-right:4px;vertical-align:-1px}
  .agLegend i.dash{border:1px dashed rgba(255,255,255,.7)}
  .agTl{position:relative;margin-top:2px}
  .agWave{position:absolute;left:38px;right:0;top:0;width:calc(100% - 38px);height:calc(100% - 12px);pointer-events:none}
  .agHr{position:absolute;left:0;font-size:10px;opacity:.55;width:32px;text-align:right}
  .agHl{position:absolute;left:38px;right:0;height:1px;background:rgba(255,255,255,.06)}
  .agCtx{position:absolute;left:38px;width:4px;border-radius:3px;opacity:.55}
  .agCtx.real{opacity:1;box-shadow:0 0 8px currentColor}
  .agCtxL{position:absolute;right:4px;font-size:10px;opacity:.7;background:rgba(11,15,25,.75);padding:1px 6px;border-radius:6px;pointer-events:none}
  .agBlk{position:absolute;left:48px;right:4px;border-radius:11px;padding:4px 9px;font-size:12px;font-weight:700;display:flex;align-items:center;gap:7px;color:inherit;text-align:left;overflow:hidden;cursor:pointer;font-family:inherit}
  .agBlk small{font-weight:500;opacity:.7;font-size:10px;display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .agBlk div{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .agBlkE{flex:none}
  .agBlk.fix{background:rgba(255,255,255,.06);border:1px dashed rgba(255,255,255,.2);opacity:.85;cursor:default}
  .agBlk.ai{background:rgba(124,92,255,.32);border:1px solid rgba(124,92,255,.75)}
  .agBlk.work{background:rgba(56,189,248,.22);border:1px solid rgba(56,189,248,.7)}
  .agBlk.pay{background:rgba(54,211,153,.22);border:1px solid rgba(54,211,153,.7)}
  .agBlk.hab{background:rgba(255,255,255,.035);border:1px dotted rgba(255,255,255,.35);opacity:.72;font-weight:600}
  .agLegend i.hab{background:transparent;border:1px dotted rgba(255,255,255,.6)}
  .agBlk.soft{border-style:dashed;opacity:.88}
  .agBlk.done{background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.08);opacity:.55;text-decoration:line-through;font-weight:500}
  .agNowLine{position:absolute;left:32px;right:0;height:2px;background:#fb7185;pointer-events:none;z-index:2}
  .agNowLine::before{content:"";position:absolute;left:0;top:-4px;width:10px;height:10px;border-radius:50%;background:#fb7185}
  .agUnp{padding:10px 12px;border-radius:14px;background:rgba(251,191,36,.07);border:1px solid rgba(251,191,36,.3);display:flex;flex-direction:column;gap:6px}
  .agUnpI{text-align:left;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.1);color:inherit;border-radius:10px;padding:8px 10px;font-weight:700;font-size:13px;cursor:pointer}
  .agUnpI small{font-weight:500;opacity:.6}
  .agDock{position:sticky;bottom:calc(var(--navH, 68px) + 6px);z-index:5;padding:8px;margin:4px -6px 0;border-radius:18px;background:rgba(11,15,25,.92);border:1px solid rgba(255,255,255,.1);backdrop-filter:blur(10px)}
  .agChips{display:flex;gap:6px;overflow-x:auto;margin-bottom:8px;scrollbar-width:none}
  .agChips::-webkit-scrollbar{display:none}
  .agChip{flex:none;font-size:12px;padding:6px 10px;border-radius:999px;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.12);white-space:nowrap;color:inherit;cursor:pointer}
  .agChip.on{background:rgba(56,189,248,.22);border-color:#38bdf8;font-weight:800}
  .agBNo{color:#fda4af;border-color:rgba(251,113,133,.3)}
  .agSkip{display:flex;flex-direction:column;gap:8px;margin-top:10px;padding:10px;border-radius:14px;background:rgba(251,113,133,.07);border:1px solid rgba(251,113,133,.25)}
  .agSkipChips{display:flex;flex-wrap:wrap;gap:6px}
  .agSkip textarea{resize:vertical}
  .agSkipNote{display:block;margin-top:4px;font-style:italic;opacity:.8;font-weight:500}
  .agSkipRow{width:100%;text-align:left;cursor:pointer;color:inherit;font:inherit;background:none;border:0;border-top:1px solid rgba(255,255,255,.05)}
  .agInput{display:flex;align-items:center;gap:8px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.12);border-radius:18px;padding:5px 5px 5px 14px}
  .agInput input{flex:1;min-width:0;background:transparent;border:0;color:inherit;font-size:15px;outline:none;font-family:inherit;padding:6px 0}
  .agSend{width:36px;height:36px;border-radius:50%;background:#7c5cff;border:0;color:#fff;font-size:15px;cursor:pointer;flex:none}
  .agChat{display:flex;flex-direction:column;gap:10px}
  .agChatBar{display:flex;align-items:center;gap:10px;justify-content:flex-end}
  .agChatBar .agMuted{margin-right:auto}
  .agLinkB{background:none;border:0;color:#a78bfa;font-weight:700;font-size:12.5px;cursor:pointer;padding:4px 0}
  .agChatEmpty{text-align:center;padding:28px 12px;display:flex;flex-direction:column;gap:8px;align-items:center}
  .agMsg{max-width:84%;padding:9px 12px;border-radius:16px;font-size:14px;line-height:1.4;white-space:pre-wrap;word-break:break-word}
  .agMsg.me{align-self:flex-end;background:#7c5cff;color:#fff;border-bottom-right-radius:4px}
  .agMsg.ia{align-self:flex-start;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.1);border-bottom-left-radius:4px}
  .agTyping{opacity:.7;animation:agPulse 1s infinite}
  @keyframes agPulse{50%{opacity:.35}}
  .agSys{align-self:center;font-size:11px;opacity:.6;background:rgba(255,255,255,.05);padding:4px 10px;border-radius:999px}
  .agCard{border-radius:18px;padding:12px;background:linear-gradient(160deg,rgba(124,92,255,.22),rgba(255,255,255,.03));border:1px solid rgba(124,92,255,.5)}
  .agCard.done{opacity:.6}
  .agCardH,.agSheetH{font-weight:800;font-size:15px;display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px}
  .agMeter{display:flex;gap:3px;flex:none}
  .agMeter i{width:7px;height:12px;border-radius:2px;background:rgba(255,255,255,.15)}
  .agMeter i.f{background:#36d399}
  .agSlot{margin:10px 0 4px;padding:8px 10px;border-radius:12px;background:rgba(0,0,0,.22);font-size:12.5px}
  .agSheetBg{position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:60}
  .agSheet{position:fixed;left:0;right:0;bottom:0;max-width:520px;margin:0 auto;z-index:61;background:#121829;border-top-left-radius:22px;border-top-right-radius:22px;border:1px solid rgba(255,255,255,.12);padding:16px 16px calc(16px + env(safe-area-inset-bottom));max-height:85vh;overflow:auto;box-sizing:border-box}
  .agEndM{position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);width:min(320px,calc(100vw - 32px));z-index:61;background:#121829;border:1px solid rgba(255,255,255,.14);border-radius:18px;padding:14px;box-sizing:border-box;display:flex;flex-direction:column;gap:6px;box-shadow:0 12px 40px rgba(0,0,0,.5)}
  .agEndT{font-weight:800;font-size:15px}
  .agEndIn{font-size:22px;text-align:center;margin-top:4px}
  .agEndErr{color:#fda4af;font-size:12px}
  .agPastM{gap:8px}
  .agPastDays,.agPastDur{display:flex;gap:6px;flex-wrap:wrap}
  .agPastT{display:flex;gap:8px}
  .agPastT label{flex:1;display:flex;flex-direction:column;gap:2px;font-size:12px;opacity:.85}
  .agPastT .agIn{font-size:18px;text-align:center}
  .agSheetBg.agTop{z-index:62}
  .agEndM.agTop{z-index:63}
  .agRc{display:flex;flex-direction:column;gap:10px;height:min(85vh,720px)}
  .agRc .agSheetH{margin:0}
  .agRcC{flex:1;min-height:0;overflow:auto;display:flex;flex-direction:column;gap:8px}
  .agRcC .agMsg{flex:none}
  .agRcL{display:flex;flex-direction:column;gap:6px}
  .agRcI{display:flex;align-items:center;gap:10px;width:100%;text-align:left;color:inherit;font:inherit;font-size:14px;cursor:pointer;padding:9px 11px;border-radius:12px;background:rgba(251,191,36,.07);border:1px dashed rgba(251,191,36,.5)}
  .agRcI.ok{background:rgba(54,211,153,.08);border:1px solid rgba(54,211,153,.4)}
  .agRcT{flex:none;min-width:98px;font-weight:800;font-size:13px;font-variant-numeric:tabular-nums}
  .agRcX{flex:1;min-width:0;overflow-wrap:anywhere}
  .agRcX small{display:block;opacity:.65;font-size:11.5px}
  .agRcSk,.agRcG{font-size:13px;line-height:1.45;padding:8px 10px;border-radius:12px;background:rgba(148,163,184,.08)}
  .agRcU{align-self:flex-start}
  .agRcF textarea{flex:1;min-width:0;background:transparent;border:0;color:inherit;font:inherit;font-size:15px;outline:none;resize:none;padding:6px 0}
  .agJrE.est .agJrT{color:#fbbf24}
  .agAct.est{border:1px dashed rgba(251,191,36,.7);opacity:.85}
  .agFill{display:flex;flex-direction:column;gap:6px;margin:6px 0}
  .agFillG{position:relative;padding:8px 28px 8px 10px;border-radius:12px;background:rgba(148,163,184,.08);border:1px dashed rgba(148,163,184,.35);font-size:13px}
  .agFillG .agChip small{opacity:.7;margin-left:2px}
  .agRowF{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}
  .agRowF label{display:flex;flex-direction:column;gap:3px;font-size:11px;opacity:.85;flex:1;min-width:90px}
  .agIn{box-sizing:border-box;width:100%;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.14);color:inherit;border-radius:10px;padding:8px 9px;font-size:14px;font-family:inherit}
  .agInS{max-width:90px}
  .agErr{background:rgba(251,113,133,.14);border:1px solid rgba(251,113,133,.35);color:#fecdd3;border-radius:12px;padding:10px 12px;font-size:13px}
  .agMeTop{display:flex;gap:14px;align-items:center}
  .agRing{width:72px;height:72px;border-radius:50%;flex:none;display:grid;place-items:center;position:relative}
  .agRing::after{content:"";position:absolute;inset:7px;border-radius:50%;background:var(--bg,#0b0f19)}
  .agRing b{position:relative;z-index:1;font-size:16px}
  .agPc{border-radius:16px;padding:11px 12px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.1);display:flex;flex-direction:column;gap:4px}
  .agPt{font-size:11px;font-weight:800;letter-spacing:.8px;text-transform:uppercase;opacity:.75;margin-bottom:4px;display:flex;justify-content:space-between;gap:8px}
  .agPt .agMuted{text-transform:none;letter-spacing:0;font-weight:500}
  .agFact{display:flex;gap:8px;align-items:center;justify-content:space-between;font-size:13px;line-height:1.35;padding:5px 0;border-top:1px solid rgba(255,255,255,.05)}
  .agFact:first-of-type{border-top:0}
  .agFact.calc span:first-child{opacity:.85}
  .agFactBtns{display:flex;gap:2px;flex:none}
  .agFactBtns button{background:none;border:0;cursor:pointer;opacity:.6;font-size:13px;padding:2px 4px}
  .agFactEdit{display:flex;gap:6px}
  .agConf{display:flex;gap:2px;flex:none}
  .agConf i{width:5px;height:5px;border-radius:50%;background:rgba(255,255,255,.2)}
  .agConf i.f{background:#36d399}
  .agDays{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;font-size:12px}
  .agDays label{display:flex;align-items:center;gap:3px;background:rgba(255,255,255,.05);padding:4px 8px;border-radius:8px}
  .agCheck{display:flex;gap:6px;align-items:center;font-size:12.5px;margin-top:8px}
  .agDotC{position:absolute;width:22px;height:22px;border-radius:50%;border:2px solid #0b0f19;box-shadow:0 0 0 2px rgba(255,255,255,.55);transform:translate(-50%,-50%);z-index:3;display:grid;place-items:center;font-size:11px;font-weight:900;color:#0b0f19;cursor:pointer;padding:0}
  .agTip{position:absolute;right:6px;z-index:4;font-size:11px;line-height:1.35;background:rgba(11,15,25,.94);border:1px solid rgba(255,255,255,.14);padding:5px 8px;border-radius:9px;max-width:70%}
  .agHm{display:grid;grid-template-columns:16px repeat(${STAT_HOURS.length},1fr);gap:2px}
  .agHmC{aspect-ratio:1;border-radius:3px;background:rgba(255,255,255,.05)}
  .agHmD,.agHmH{font-size:9px;opacity:.6;text-align:center;align-self:center}
  .agHmD.today{color:#a78bfa;opacity:1;font-weight:800}
  .agHmLeg{display:flex;gap:4px;align-items:center;font-size:10px;opacity:.6;margin-top:6px}
  .agHmLeg i{width:10px;height:10px;border-radius:3px;display:inline-block}
  .agKey{display:inline-block;width:12px;height:3px;border-radius:2px;vertical-align:3px;margin:0 3px 0 6px}
  .agKey.dash{border-top:1px dashed #fff;height:0;background:none}
  .agTyp{width:100%;height:112px;display:block}
  .agIns{font-size:12.5px;line-height:1.55;margin-top:6px;display:flex;flex-direction:column;gap:2px}
  .agAsk small{font-weight:500}
  .agBlk.trk{background:rgba(245,158,11,.2);border:1px solid rgba(245,158,11,.7)}
  .agJr{padding:10px 12px;border-radius:16px;background:rgba(56,189,248,.06);border:1px solid rgba(56,189,248,.32);display:flex;flex-direction:column;gap:8px}
  .agJrIn{display:flex;gap:6px}
  .agJrIn input{flex:1;min-width:0;background:rgba(0,0,0,.25);border:1px solid rgba(255,255,255,.15);border-radius:12px;color:inherit;font-size:15px;padding:9px 11px;font-family:inherit;outline:none}
  .agJrIn input:focus{border-color:#38bdf8}
  .agJrSend{width:42px;border-radius:12px;background:#38bdf8;color:#04121c;border:0;font-size:15px;font-weight:900;cursor:pointer;flex:none}
  .agJrQuick{display:flex;gap:6px;overflow-x:auto;scrollbar-width:none}
  .agJrQuick::-webkit-scrollbar{display:none}
  .agJrList{display:flex;flex-direction:column}
  .agJrE{display:flex;gap:8px;align-items:flex-start;padding:6px 0;border-top:1px solid rgba(255,255,255,.06);font-size:13px}
  .agJrT{width:40px;flex:none;opacity:.55;font-variant-numeric:tabular-nums;padding-top:1px}
  .agJrM{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px;text-align:left;background:none;border:0;padding:0;color:inherit;font:inherit;cursor:default}
  button.agJrM{cursor:pointer}
  .agJrE.blk .agJrTx{color:#fda4af}
  .agJrTag{display:inline-block;font-size:10.5px;padding:1px 7px;margin-left:5px;border-radius:999px;background:rgba(0,0,0,.3);border:1px solid rgba(255,255,255,.12);color:#ccd}
  .agJrTag.q{border-style:dashed;color:#fda4af}
  .agJrCtx{font-size:11px;opacity:.55}
  .agJrDel{background:none;border:0;color:inherit;opacity:.3;font-size:16px;line-height:1;padding:0 2px;cursor:pointer}
  .agJrBlk{padding:10px;border-radius:14px;background:rgba(251,113,133,.08);border:1px solid rgba(251,113,133,.35);display:flex;flex-direction:column;gap:8px}
  .agJrBlk .agK{color:#fda4af}
  .agJrBlk .agChip.on{background:rgba(251,113,133,.25);border-color:#fb7185}
  .agJrWhat{font-size:12px;margin-top:-4px}
  .agJrBar{display:flex;align-items:center;gap:8px;font-size:12.5px}
  .agJrBarL{width:150px;flex:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .agJrBarB{flex:1;height:9px;border-radius:5px;background:rgba(255,255,255,.06);overflow:hidden}
  .agJrBarB i{display:block;height:100%;background:#fb7185;border-radius:5px}
  .agPin{position:absolute;right:4px;z-index:5;max-width:62%;display:block;text-align:left;font-size:10.5px;line-height:16px;padding:0 7px;border-radius:999px;background:#152131;border:1px solid rgba(56,189,248,.55);color:inherit;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:pointer;font-family:inherit}
  .agPin.b{border-color:#fb7185;background:#2a1820;color:#fda4af}
  .agPin.d{border-color:#fbbf24;background:#2a2414}
  .agPinTip{z-index:6;max-width:78%}
  .agPinTip.b{border-color:#fb7185}
  .agAct{position:absolute;right:4px;width:38%;z-index:4;box-sizing:border-box;text-align:left;border-radius:9px;padding:2px 7px;background:rgba(56,189,248,.16);border:1px solid rgba(56,189,248,.5);color:inherit;font-family:inherit;font-size:10.5px;line-height:14px;overflow:hidden;cursor:pointer;display:flex;flex-direction:column}
  .agAct span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-weight:700}
  .agAct small{opacity:.7;font-size:10px}
  .agAct.d{background:rgba(251,191,36,.14);border-color:rgba(251,191,36,.5)}
  .agAct.open{border-style:dashed;border-bottom:0;border-radius:9px 9px 0 0}
  .agAct.w{background:rgba(56,189,248,.10)}
  .agAct.sub{right:10px;width:calc(38% - 30px);z-index:5;background:#1c1f3a;border-color:rgba(124,92,255,.7)}
  .agJrE.sub{padding-left:14px;border-top-style:dashed}
  .agJrE.sub .agJrT{width:52px}
  .agJrE.w .agJrTx{font-weight:700}
  .agJrNowB{display:flex;gap:6px;flex:none}
  .agJrOff{font-size:12.5px;padding:7px 9px;border-radius:12px;background:rgba(251,191,36,.1);border:1px solid rgba(251,191,36,.4)}
  .agJrBlk.w{background:rgba(251,191,36,.08);border-color:rgba(251,191,36,.4)}
  .agJrBlk.w .agK{color:#fcd34d}
  .agChip.w{border-color:rgba(56,189,248,.6)}
  .agJrNow{display:flex;align-items:center;gap:8px;justify-content:space-between;padding:7px 9px;border-radius:12px;background:rgba(56,189,248,.12);border:1px solid rgba(56,189,248,.4);font-size:13px}
  .agJrNow small{opacity:.65}
  .agJrNow .agB{flex:0;margin:0;padding:7px 10px}
  .agJrDur{opacity:.55;font-size:11.5px;margin-left:4px}
  .agTimeRow{display:flex;align-items:center;gap:8px;font-size:12.5px;padding:3px 0}
  .agTimeRow .l{width:140px;flex:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .agTimeRow .b{flex:1;height:9px;border-radius:5px;background:rgba(255,255,255,.06);overflow:hidden}
  .agTimeRow .b i{display:block;height:100%;background:#38bdf8;border-radius:5px}
  .agTimeRow .v{width:78px;flex:none;text-align:right;opacity:.8;font-size:11.5px}
  .agHab{padding:10px 12px;border-radius:16px;background:rgba(124,92,255,.08);border:1px solid rgba(124,92,255,.35);display:flex;flex-direction:column;gap:6px}
  .agHabR{display:flex;align-items:center;gap:8px;font-size:13px}
  .agHabR>span{flex:1;min-width:0}
  .agHabR small{display:block;font-size:11px;opacity:.6}
  .agHabR .agB{flex:0;margin:0;padding:7px 10px}
  .agHabT{display:grid;grid-template-columns:1fr auto auto;gap:5px 12px;font-size:12.5px;align-items:center}
  .agHabT b{font-size:10.5px;opacity:.6;text-transform:uppercase;letter-spacing:.5px}
  .agHabT .on{color:#36d399;font-weight:800}
  .agHabC{display:flex;align-items:center;gap:3px;white-space:nowrap}
  .agStar{background:none;border:0;padding:0 2px;color:inherit;font-size:15px;line-height:1;cursor:pointer;opacity:.45;flex:none}
  .agStar.on{opacity:1}
  .agStar.sug{opacity:1;color:#fbbf24;text-shadow:0 0 6px rgba(251,191,36,.7)}
  .agGap{position:absolute;left:38px;right:0;z-index:1;border:0;border-left:3px dashed rgba(255,255,255,.3);background:repeating-linear-gradient(135deg,rgba(255,255,255,.05) 0 6px,transparent 6px 12px);color:inherit;text-align:left;padding:3px 8px;cursor:pointer;font-family:inherit;overflow:hidden}
  .agGap span{font-size:10.5px;opacity:.75}
  .agGap small{display:block;font-size:10px;opacity:.7}
  .agNd{position:relative;padding:9px 26px 9px 10px;border-radius:14px;background:rgba(251,191,36,.08);border:1px solid rgba(251,191,36,.4);font-size:12.5px;line-height:1.45}
  .agNd.t{background:rgba(251,113,133,.07);border-color:rgba(251,113,133,.45)}
  .agNdB{display:flex;flex-wrap:wrap;gap:5px;margin-top:6px}
  .agNdX{position:absolute;top:4px;right:6px;background:none;border:0;color:inherit;opacity:.45;font-size:16px;cursor:pointer}
  .agJrAt{font-size:12px;display:flex;align-items:center;gap:6px;flex-wrap:wrap}
  .agLvTop{display:flex;align-items:center;gap:12px}
  .agLvRing{width:62px;height:62px;flex:none;border-radius:50%;display:grid;place-items:center}
  .agLvRing i{width:50px;height:50px;border-radius:50%;background:#12121f;display:grid;place-items:center;font-style:normal;font-size:24px}
  .agLvBar{height:8px;border-radius:4px;background:rgba(255,255,255,.08);overflow:hidden;margin:6px 0 3px}
  .agLvBar i{display:block;height:100%;background:#36d399;border-radius:4px}
  .agCal{display:grid;grid-template-columns:repeat(14,1fr);gap:3px}
  .agCalD{height:20px;border-radius:4px;border:0;padding:0;cursor:pointer}
  .agCalD.today{outline:1.5px solid rgba(255,255,255,.8)}
  .agLrn{padding:8px 0;border-top:1px solid rgba(255,255,255,.07);font-size:12.5px;line-height:1.45}
  .agLrn.lock{opacity:.5}
  .agNew2{font-size:9.5px;font-weight:900;background:#36d399;color:#05210f;border-radius:6px;padding:1px 5px;margin-left:5px;vertical-align:1px}
  .agConf2{float:right;margin-left:6px;font-size:10px;letter-spacing:1px;opacity:.75}
  .agLrnB{display:flex;gap:5px;margin-top:5px}
  .agTrk{padding:10px 12px;border-radius:14px;background:rgba(245,158,11,.07);border:1px solid rgba(245,158,11,.3);display:flex;flex-direction:column;gap:6px}
  .agTrk--empty{padding:4px 12px;background:transparent;border-style:dashed}
  .agTrkTop{display:flex;justify-content:space-between;align-items:center}
  .agTrkRow{display:flex;gap:8px;align-items:center}
  .agTrkRow.done .agTrkT{opacity:.6}
  .agTrkMain{flex:1;min-width:0;text-align:left;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.1);color:inherit;border-radius:12px;padding:8px 10px;cursor:pointer;display:flex;flex-direction:column;gap:3px;font-family:inherit}
  .agTrkT{font-weight:800;font-size:13.5px}
  .agTrkT small{font-weight:600;opacity:.6;font-size:11px;margin-left:4px}
  .agTrkW{font-size:11.5px;opacity:.75}
  .agTrkH{display:flex;gap:3px}
  .agTrkH i{width:14px;height:5px;border-radius:3px;background:rgba(255,255,255,.18)}
  .agTrkH i.f{background:#f59e0b}
  .agTrkH i.off{background:transparent;border:1px dashed rgba(255,255,255,.12)}
  .agTrkOk{flex:none;width:44px;height:44px;border-radius:14px;border:1px solid rgba(245,158,11,.6);background:rgba(245,158,11,.15);color:inherit;font-size:18px;font-weight:900;cursor:pointer;display:grid;place-items:center}
  .agTrkOk.on{background:#f59e0b;color:#1a1204;border-color:transparent;cursor:default}
  .agTrkForm{margin-top:4px;padding-top:8px;border-top:1px solid rgba(255,255,255,.08)}
  .agTrkLog{display:flex;flex-direction:column;gap:4px;margin-top:6px;font-size:12.5px}
  .agTrkLogR{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:3px 0;border-top:1px solid rgba(255,255,255,.05)}
  .agTrkLogR .agChip{padding:3px 8px;font-size:11px}
  </style>`;
}
