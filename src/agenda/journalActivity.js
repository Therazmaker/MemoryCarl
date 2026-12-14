/**
 * journalActivity.js — Actividades de la 📝 bitácora: lo que escribes dura hasta lo siguiente (puro, sin DOM)
 * MemoryCarl
 *
 * Escribes «cocinando» y desde ahí estás cocinando. Cuando escribes otra cosa, cocinar se cierra solo
 * con su tiempo. «Cocinando», «estoy cocinando» y «haciendo la cena» son la misma actividad
 * (primero por palabras; luego Haiku lo confirma y la junta con la que ya conoces).
 * Si algo queda abierto más de lo normal es un olvido: no se aprende de ese tiempo, se pregunta
 * «¿cuánto te demoró?» y el resto queda como hueco hasta que vuelves a escribir.
 *
 * Dormir («me voy a dormir», «me acuesto», «buenas noches»…) es especial: cierra lo anterior a esa hora,
 * dura hasta lo primero que escribes al despertar y nunca se pregunta «¿cuánto te demoró?».
 *
 * Entrada (además de lo de journalEngine): act (id de la actividad), endTs?, endSrc?: "stop"|"asked",
 *   durUnknown?, stillAt? (dijiste «sigo en eso»)
 * Catálogo d.activities: [{ id, label, emoji, aliases: [claves locales], source: "local"|"ia", updatedAt }]
 */

import { dayKey, minOfDay, isWorkDay, isOpen, DEFAULT_SETTINGS as DEF_SETTINGS } from "./agendaEngine.js";
import { liveJournal, strip, similarity } from "./journalEngine.js";

const MIN = 60000;
export const DEFAULT_LIMIT_MIN = 180;
/** Estas sí son actividades (duran); «no pude» y «terminé» son momentos. */
export const isActivity = (e) => !!e && !e.deleted && (e.kind === "now" || e.kind === "start" || e.kind === "distracted");

/** Dormir y sus variantes. */
const SLEEP_RE = /\b(?:dormir|a\s+dormir|durmiendo|me\s+duermo|a\s+mimir|mimir|me\s+(?:voy\s+a\s+)?acuest\w*|acostarme|me\s+voy\s+a\s+la\s+cama|a\s+la\s+cama|buenas\s+noches|hasta\s+ma[nñ]ana|siesta)\b/;
export const SLEEP_ACT = "dormir";
/** Más que esto sin escribir nada ya no cuenta como dormir (se deja sin tiempo, sin preguntar). */
export const SLEEP_MAX_MIN = 16 * 60;
export const isSleepText = (text) => SLEEP_RE.test(String(text || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase());
/** ¿Esta entrada es irse a dormir? */
export const isSleep = (e) => isActivity(e) && e.kind !== "distracted" && (e.act === SLEEP_ACT || isSleepText(e.text));

const LEAD = /^(?:ahora\s+)?(?:estoy|estuve|sigo|segu[ií]|ando|anduve|me\s+puse\s+a|voy\s+a|empec[eé]\s+a|empec[eé]|empezando\s+a|comenc[eé]\s+a|me\s+distraje\s+(?:con|en|viendo)?)\s*/i;
const STOP = new Set(["el", "la", "los", "las", "un", "una", "unos", "unas", "de", "del", "a", "al", "y", "en", "con", "mi", "mis", "me", "lo", "que", "por", "para", "se", "su", "sus", "hoy", "ya", "otra", "vez", "un", "poco", "rato", "ahora"]);
const stem = (w) => {
  w = w.replace(/(me|te|se|lo|la|le|nos)$/, (m, _x, i) => (i >= 4 ? "" : m));
  const r = w.replace(/(ando|iendo|yendo|ado|ada|ido|ida|ar|er|ir|o|a|e|s)$/, "");
  return r.length >= 3 ? r : w;
};

/** «Estoy cocinando» → «cocinando»; para mostrar si no hay nombre de la IA. */
export function activityText(text) {
  const t = String(text || "").trim().replace(LEAD, "").replace(/[.!…]+$/, "").trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : String(text || "").trim();
}

/** Clave local: «cocinando» = «estoy cocinando» = «cocinar». */
export function activityKey(text) {
  const words = strip(activityText(text)).replace(/[^a-z0-9ñ\s]/g, " ").split(/\s+/).filter((w) => w.length > 1 && !STOP.has(w)).map(stem);
  return [...new Set(words)].sort().join(" ") || strip(text).trim();
}

const EMOJI = [
  [/cocin|cena|almuerz|desayun|com[ií]|comiendo/, "🍳"], [/celular|tiktok|instagram|reels?|youtube|redes|scroll/, "📱"],
  [/trabaj|oficina|informe|reuni|correo|excel/, "💼"], [/\bbus\b|combi|taxi|viaj|camino|metro/, "🚌"],
  [/dorm|siesta|descans|echad|acostad|cama/, "😴"], [/lav|limpi|orden|barr|ropa|platos/, "🧺"],
  [/duch|ba[ñn]|cabello|pelo/, "🚿"], [/serie|netflix|pel[ií]cula|tele|tv/, "📺"], [/jueg|jugando|play/, "🎮"],
  [/estudi|leyendo|leer|libro|curso/, "📚"], [/ejercicio|gym|gimnasio|correr|caminar/, "🏃"], [/compr|mercado|tienda/, "🛒"],
];
export const guessEmoji = (text) => EMOJI.find(([re]) => re.test(strip(text)))?.[1] || "⏺️";

export const liveActivities = (d) => (d.activities || []).filter((a) => a && !a.deleted);

/** La actividad que ya conoces con esta clave (por id o por alias), o null. */
export function findActivity(d, key) {
  return liveActivities(d).find((a) => a.id === key || (a.aliases || []).includes(key)) || null;
}

/**
 * Pone la actividad a una entrada nueva: la que ya conoces o una nueva (local, para que Haiku la confirme).
 * @returns {{ activity, isNew: boolean }}
 */
export function assignActivity(d, e, now = Date.now()) {
  if (!isActivity(e)) return { activity: null, isNew: false };
  const sleep = isSleep(e);
  const key = sleep ? SLEEP_ACT : activityKey(e.kind === "distracted" ? e.thing || e.text : e.text);
  d.activities = d.activities || [];
  let a = findActivity(d, key);
  let isNew = false;
  if (!a) {
    a = sleep
      ? { id: SLEEP_ACT, label: "Dormir", emoji: "😴", aliases: [SLEEP_ACT], source: "ia", updatedAt: now }
      : { id: key, label: activityText(e.kind === "distracted" ? e.thing || e.text : e.text).slice(0, 40), emoji: guessEmoji(e.text), aliases: [key], source: "local", updatedAt: now };
    d.activities.push(a);
    isNew = true;
  }
  e.act = a.id;
  return { activity: a, isNew };
}

// ---------------------------------------------------------------- Haiku: ¿es la misma actividad?

export const ACTIVITY_MODEL = "claude-haiku-5-5";

export function buildActivityPrompt(text, activities = []) {
  const known = activities.filter((a) => a && !a.deleted && a.source === "ia").slice(-60)
    .map((a) => `- ${a.id}: ${a.emoji} ${a.label}`).join("\n") || "(ninguna todavía)";
  return {
    system: `Ordenas la bitácora de una persona: cada frase es algo que está haciendo. Agrupa las frases que son la misma actividad aunque estén escritas distinto ("cocinando" = "estoy cocinando" = "haciendo la cena"; "viendo tiktok" = "en el celular" = "scrolleando").
Responde SOLO un JSON: {"id": "...", "label": "...", "emoji": "..."}.
- Si es una de las actividades conocidas, usa su id exacto, su label y su emoji.
- Si es nueva: id en minúsculas sin tildes, con guiones (ej. "lavar-ropa"); label corto en infinitivo, 1 a 3 palabras, en español (ej. "Lavar la ropa"); un emoji que la represente.
- No inventes detalles. Agrupa en actividades útiles para medir el tiempo (no demasiado específicas).`,
    user: `Actividades conocidas:\n${known}\n\nFrase: "${String(text).slice(0, 200)}"`,
  };
}

export function parseActivityReply(raw) {
  const s = String(raw ?? "");
  const m = s.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    const j = JSON.parse(m[0]);
    const id = strip(String(j.id || "")).replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
    const label = String(j.label || "").trim().slice(0, 40);
    if (!id || !label) return null;
    return { id, label, emoji: String(j.emoji || "").trim().slice(0, 4) || "⏺️" };
  } catch (_e) { return null; }
}

/**
 * Aplica lo que dijo Haiku a la entrada: si es una conocida, la junta (y la provisional se va si quedó sola);
 * si es nueva, la provisional pasa a tener el nombre bonito.
 */
export function applyActivityReply(d, entryId, r, now = Date.now()) {
  if (!r) return false;
  const e = (d.journal || []).find((x) => x && x.id === entryId);
  if (!e || !e.act) return false;
  const prov = liveActivities(d).find((a) => a.id === e.act);
  const target = liveActivities(d).find((a) => a.id === r.id && a !== prov);
  if (target) {
    const keys = new Set([...(target.aliases || []), ...((prov?.aliases) || [])]);
    target.aliases = [...keys].slice(0, 30);
    target.updatedAt = now;
    for (const x of d.journal) if (x && x.act === prov?.id) { x.act = target.id; x.updatedAt = now; }
    if (prov && prov.source !== "ia") { prov.deleted = true; prov.updatedAt = now; }
    return true;
  }
  if (prov) {
    prov.label = r.label;
    prov.emoji = r.emoji;
    prov.source = "ia";
    prov.updatedAt = now;
    return true;
  }
  return false;
}

// ---------------------------------------------------------------- duraciones

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : null; };

/** Hasta cuánto es normal que dure (min): con 3+ duraciones, 2,5 veces lo típico (entre 1 h y 5 h); si no, 3 h. */
export function limitFor(typical) {
  if (!typical || typical.n < 3) return DEFAULT_LIMIT_MIN;
  return Math.min(300, Math.max(60, Math.round(Math.max(typical.median * 2.5, typical.median + 45))));
}

function rawSpans(list, now) {
  const live = liveJournal(list).filter((e) => e.ts <= now);
  const acts = live.filter(isActivity);
  return acts.map((e) => {
    const next = acts.find((x) => x.ts > e.ts) || null;
    return { e, next };
  });
}

/** Duraciones típicas por actividad (min), solo de lo que sí sabemos cuánto duró. */
export function typicalDurations(list = [], now = Date.now()) {
  const by = {};
  for (const { e, next } of rawSpans(list, now)) {
    if (!e.act || e.durUnknown) continue;
    let dur = null;
    if (e.endTs) dur = (e.endTs - e.ts) / MIN;
    else if (isSleep(e)) {
      const wake = liveJournal(list).find((x) => x.ts > e.ts && x.ts <= now);
      if (wake && (wake.ts - e.ts) / MIN <= SLEEP_MAX_MIN) dur = (wake.ts - e.ts) / MIN;
    } else if (next && (next.ts - e.ts) / MIN <= DEFAULT_LIMIT_MIN) dur = (next.ts - e.ts) / MIN;
    if (dur != null && dur >= 1) (by[e.act] ||= []).push(Math.round(dur));
  }
  const out = {};
  for (const [k, xs] of Object.entries(by)) out[k] = { n: xs.length, median: median(xs) };
  return out;
}

/**
 * Cada actividad con su tramo.
 * status: "ok" (sabemos cuánto duró), "open" (sigue, hoy y dentro de lo normal),
 *         "ask" (quedó abierta demasiado: hay que preguntar), "unknown" (dijiste «no sé»)
 * @returns {[{ e, start, end, dur, status, limit }]} (start/end en ms; en "ask"/"unknown" end = start)
 */
export function activitySpans(list = [], now = Date.now(), typical = typicalDurations(list, now)) {
  const live = liveJournal(list).filter((x) => x.ts <= now);
  return rawSpans(list, now).map(({ e, next }) => {
    const start = e.ts;
    if (e.endTs) return { e, start, end: e.endTs, dur: Math.round((e.endTs - start) / MIN), status: "ok", limit: limitFor(typical[e.act]) };
    if (isSleep(e)) {
      // Dormir dura hasta lo primero que escribes al despertar (aunque sea un «no pude»); nunca se pregunta.
      const limit = SLEEP_MAX_MIN, sleep = true;
      next = live.find((x) => x.ts > start) || null;
      const end = next ? next.ts : now;
      const dur = (end - start) / MIN;
      if (dur > limit) return { e, start, end: start, dur: null, status: "unknown", limit, sleep };
      return { e, start, end, dur: Math.round(dur), status: next ? "ok" : "open", limit, sleep };
    }
    const limit = limitFor(typical[e.act]);
    if (e.durUnknown) return { e, start, end: start, dur: null, status: "unknown", limit };
    if (next) {
      const dur = (next.ts - start) / MIN;
      return dur <= limit ? { e, start, end: next.ts, dur: Math.round(dur), status: "ok", limit } : { e, start, end: start, dur: null, status: "ask", limit };
    }
    // Sigue abierta
    const since = Math.max(start, e.stillAt || 0);
    if ((now - since) / MIN <= limit && dayKey(start) === dayKey(now)) return { e, start, end: now, dur: Math.round((now - start) / MIN), status: "open", limit };
    return { e, start, end: start, dur: null, status: "ask", limit, open: true };
  });
}

/** Lo que estás haciendo ahora (o null). */
export function currentActivity(list = [], now = Date.now()) {
  const sp = activitySpans(list, now);
  const last = sp[sp.length - 1];
  return last && (last.status === "open" || (last.status === "ask" && last.open && dayKey(last.start) === dayKey(now))) ? last : null;
}

/** La más antigua (≤2 días) que quedó abierta demasiado: «¿cuánto te demoró?» */
export function durationToAsk(list = [], now = Date.now()) {
  return activitySpans(list, now).find((s) => s.status === "ask" && now - s.start <= 2 * 86400000) || null;
}

/** Opciones para «¿cuánto te demoró?» (cerca de lo típico) */
export function durationOptions(typical) {
  const base = [15, 30, 45, 60, 90, 120];
  if (typical?.n >= 2) {
    const t = Math.round(typical.median / 5) * 5;
    if (!base.includes(t) && t > 0) base.push(t);
  }
  return base.sort((a, b) => a - b).slice(0, 7);
}

/** Respuesta a «¿cuánto te demoró?»: minutos, "unknown" o "still" (sigo en eso). */
export function answerDuration(list = [], entryId, answer, now = Date.now()) {
  const live = liveJournal(list);
  const e = live.find((x) => x.id === entryId);
  if (!e) return null;
  if (answer === "still") { e.stillAt = now; e.updatedAt = now; return e; }
  if (answer === "unknown") { e.durUnknown = true; delete e.endTs; e.updatedAt = now; return e; }
  const min = Number(answer);
  if (!(min > 0)) return null;
  const next = live.filter(isActivity).find((x) => x.ts > e.ts);
  const cap = Math.min(next ? next.ts : now, now);
  e.endTs = Math.min(e.ts + min * MIN, cap);
  e.endSrc = "asked";
  delete e.durUnknown;
  e.updatedAt = now;
  return e;
}

/** ⏹ Ya terminé: cierra lo de ahora si está dentro de lo normal (si no, toca preguntar). */
export function stopCurrent(list = [], now = Date.now()) {
  const cur = currentActivity(list, now);
  if (!cur) return null;
  if (cur.status !== "open") return { asked: cur.e };
  cur.e.endTs = now;
  cur.e.endSrc = "stop";
  cur.e.updatedAt = now;
  return { stopped: cur.e };
}

/** Tramos con tiempo conocido o en curso (para el gráfico y los huecos). */
export const knownSpans = (list, now) => activitySpans(list, now).filter((s) => s.status === "ok" || s.status === "open");

/**
 * ⏱ En qué se te va el tiempo (últimos `days` días): minutos por actividad y lo típico.
 * @returns {{ total, rows: [{ act, label, emoji, min, perDay, typical? }] }}
 */
export function timeStats(d = {}, now = Date.now(), days = 7) {
  const since = now - days * 86400000;
  const typical = typicalDurations(d.journal, now);
  const by = {};
  for (const s of knownSpans(d.journal, now)) {
    if (!s.e.act) continue;
    const a = Math.max(s.start, since), b = Math.min(s.end, now);
    if (b <= a) continue;
    by[s.e.act] = (by[s.e.act] || 0) + (b - a) / MIN;
  }
  const acts = Object.fromEntries(liveActivities(d).map((a) => [a.id, a]));
  const rows = Object.entries(by).map(([act, min]) => ({
    act, label: acts[act]?.label || act, emoji: acts[act]?.emoji || "⏺️",
    min: Math.round(min), perDay: Math.round(min / days), typical: typical[act]?.n >= 3 ? typical[act].median : null,
  })).sort((a, b) => b.min - a.min);
  return { total: rows.reduce((s, r) => s + r.min, 0), rows };
}

/** Intervalos de minutos del día cubiertos por actividades (para huecos). */
export function dayActivityIntervals(list = [], key, now = Date.now()) {
  return knownSpans(list, now).filter((s) => dayKey(s.start) === key || dayKey(s.end) === key).map((s) => [
    dayKey(s.start) === key ? minOfDay(s.start) : 0,
    dayKey(s.end) === key ? minOfDay(s.end) : 1440,
  ]);
}


// ---------------------------------------------------------------- 🔁 lo que sueles hacer → sugerencias para hoy


const dayType = (key, settings) => (isWorkDay(key, settings) ? "week" : "weekend");
export const DAY_TYPE_LABEL = { week: "días de semana", weekend: "fines de semana" };

/**
 * Rutinas aprendidas de la bitácora (28 días), separadas por días de semana y fin de semana:
 * en cuántos de tus días anotados de ese tipo lo hiciste, a qué hora sueles empezar y cuánto dura.
 * @returns {[{ act, label, emoji, week: {days, of, share, at, dur}?, weekend: {...}? }]}
 */
export function learnHabits(d = {}, { now = Date.now(), settings = DEF_SETTINGS, days = 28 } = {}) {
  const since = now - days * 86400000;
  const live = liveJournal(d.journal).filter((e) => e.ts >= since && e.ts <= now);
  const logged = { week: new Set(), weekend: new Set() };
  for (const e of live) logged[dayType(dayKey(e.ts), settings)].add(dayKey(e.ts));
  const typical = typicalDurations(d.journal, now);
  const by = {};
  for (const e of live.filter((x) => isActivity(x) && x.act)) {
    const k = dayKey(e.ts);
    const t = dayType(k, settings);
    const g = ((by[e.act] ||= { week: {}, weekend: {} })[t]);
    if (!(k in g)) g[k] = minOfDay(e.ts); // primera vez de ese día
  }
  const acts = Object.fromEntries(liveActivities(d).map((a) => [a.id, a]));
  const out = [];
  for (const [act, g] of Object.entries(by)) {
    const h = { act, label: acts[act]?.label || act, emoji: acts[act]?.emoji || "⏺️" };
    for (const t of ["week", "weekend"]) {
      const ks = Object.keys(g[t]);
      const of = logged[t].size;
      if (!ks.length || !of) continue;
      h[t] = { days: ks.length, of, share: ks.length / of, at: Math.round(median(Object.values(g[t])) / 15) * 15, dur: typical[act]?.median || null };
    }
    if ((h.week?.days || 0) >= 3 || (h.weekend?.days || 0) >= 2) out.push(h);
  }
  return out.sort((a, b) => Math.max(b.week?.share || 0, b.weekend?.share || 0) - Math.max(a.week?.share || 0, a.weekend?.share || 0));
}

/** Es costumbre ese tipo de día: la mitad o más de tus días anotados (y al menos 3 entre semana / 2 el finde). */
export const isHabitFor = (h, t) => !!h[t] && h[t].share >= 0.5 && h[t].days >= (t === "week" ? 3 : 2);

/**
 * 💡 Para hoy: lo que sueles hacer este tipo de día y que todavía no está ni hecho ni en tu día.
 * @returns {[{ act, label, emoji, at, dur, days, of, type, key }]}
 */
export function habitSuggestions(d = {}, { now = Date.now(), settings = DEF_SETTINGS } = {}) {
  const today = dayKey(now);
  const t = dayType(today, settings);
  const nowMin = minOfDay(now);
  const doneToday = new Set(liveJournal(d.journal).filter((e) => dayKey(e.ts) === today && e.act).map((e) => e.act));
  const todayTasks = (d.tasks || []).filter((x) => x && !x.deleted && ((isOpen(x) && (!x.plannedAt || dayKey(x.plannedAt) === today)) || (x.doneAt && dayKey(x.doneAt) === today)));
  const dismissed = new Set((d.nudges || []).filter((n) => n && !n.deleted).map((n) => n.key));
  return learnHabits(d, { now, settings }).filter((h) => isHabitFor(h, t)).map((h) => ({
    act: h.act, label: h.label, emoji: h.emoji, at: h[t].at, dur: h[t].dur || 30, days: h[t].days, of: h[t].of, type: t, key: `habit:${h.act}:${today}`,
  })).filter((s) => s.at + 30 >= nowMin
    && !doneToday.has(s.act)
    && !dismissed.has(s.key)
    && !todayTasks.some((x) => x.source === `habit:${s.act}` || similarity(x.text, s.label) >= 0.5))
    .sort((a, b) => a.at - b.at)
    .slice(0, 4);
}

/** Para el asistente: tus rutinas por tipo de día. */
export function habitPromptLines(d = {}, opts = {}) {
  return learnHabits(d, opts).slice(0, 8).map((h) => `- ${h.label}: ${["week", "weekend"].filter((t) => h[t]).map((t) => `${DAY_TYPE_LABEL[t]} ${h[t].days}/${h[t].of} días, ~${String(Math.floor(h[t].at / 60)).padStart(2, "0")}:${String(h[t].at % 60).padStart(2, "0")}`).join(" · ")}`);
}


// ---------------------------------------------------------------- ⭐ lo importante de cada tipo de día

export const dayTypeOf = (key, settings = DEF_SETTINGS) => dayType(key, settings);

/** ¿Marcaste esta actividad como importante ese tipo de día? */
export const isImportant = (a, t) => !!a?.important?.[t];

/** ⭐ Marca o quita «importante» para días de semana o fines de semana. */
export function toggleImportant(d, act, t, now = Date.now()) {
  const a = liveActivities(d).find((x) => x.id === act);
  if (!a || (t !== "week" && t !== "weekend")) return null;
  a.important = { ...(a.important || {}), [t]: !a.important?.[t] };
  a.updatedAt = now;
  return a.important[t];
}

/** Lo que es muy costumbre y aún no marcaste: candidato a ⭐ (3 de 4 días o más). */
export const isStrongHabit = (h, t) => !!h[t] && h[t].share >= 0.75 && h[t].days >= (t === "week" ? 4 : 3);

/**
 * Lo importante de hoy que hay que poner en tu día (una vez por día y actividad):
 * su hora habitual todavía no pasó hace más de 2 h, no lo hiciste y no está ya como tarea.
 * @returns {[{ act, label, emoji, at, dur, key }]}
 */
export function importantToSchedule(d = {}, { now = Date.now(), settings = DEF_SETTINGS } = {}) {
  const today = dayKey(now);
  const t = dayType(today, settings);
  const nowMin = minOfDay(now);
  const acts = Object.fromEntries(liveActivities(d).map((a) => [a.id, a]));
  const done = new Set(liveJournal(d.journal).filter((e) => dayKey(e.ts) === today && e.act).map((e) => e.act));
  const keys = new Set((d.nudges || []).filter((n) => n && !n.deleted).map((n) => n.key));
  const tasks = (d.tasks || []).filter((x) => x && !x.deleted);
  return learnHabits(d, { now, settings }).filter((h) => isImportant(acts[h.act], t) && h[t]).map((h) => ({
    act: h.act, label: h.label, emoji: h.emoji, at: h[t].at, dur: h[t].dur || 30, key: `habit-auto:${h.act}:${today}`,
  })).filter((s) => s.at + 120 >= nowMin && !done.has(s.act) && !keys.has(s.key)
    && !tasks.some((x) => (x.source === `habit:${s.act}` || similarity(x.text, s.label) >= 0.5) && ((x.plannedAt && dayKey(x.plannedAt) === today) || (x.doneAt && dayKey(x.doneAt) === today))));
}

/** Escribir «comiendo» cumple la tarea «Comer» de hoy (si viene de tu costumbre o se parece). */
export function taskForActivity(d = {}, e) {
  if (!e?.act) return null;
  const today = dayKey(e.ts);
  const a = liveActivities(d).find((x) => x.id === e.act);
  return (d.tasks || []).find((x) => isOpen(x) && (!x.plannedAt || dayKey(x.plannedAt) === today)
    && (x.source === `habit:${e.act}` || (a && similarity(x.text, a.label) >= 0.5))) || null;
}

/** Para el asistente: lo que marcaste como importante. */
export function importantPromptLines(d = {}) {
  return liveActivities(d).filter((a) => a.important?.week || a.important?.weekend)
    .map((a) => `- ⭐ ${a.label}: importante ${a.important.week && a.important.weekend ? "todos los días" : a.important.week ? "los días de semana" : "los fines de semana"}`);
}
