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
 * 💼 Trabajo: «trabajando» / «llegué al trabajo» abre tu jornada, que dura según tu horario (hasta tu hora de
 * salida), no hasta lo siguiente que escribes. Lo que anotas mientras tanto («reunión con el jefe», «terminé el
 * informe», «almorzando») queda DENTRO de la jornada como algo extra, sin partirla, y nunca pregunta «¿cuánto?».
 * La jornada termina con «salí del trabajo» / «terminé de trabajar» / ⏹, al dormir, o sola a tu hora de salida.
 * «Hoy no trabajo» / «no fui a trabajar» / «no pude ir al trabajo» marcan el día como libre (dayWorkMap) y el
 * planificador lo trata como fin de semana; trabajar un día que no te toca lo marca como día de trabajo.
 *
 * Entrada (además de lo de journalEngine): act (id de la actividad), endTs?, endSrc?: "stop"|"asked"|"manual"|"past" (anotado después, journalPast.js)|"est" (cerrada con su promedio, journalRecall.js),
 *   durUnknown?, stillAt? (dijiste «sigo en eso»), workUntil? (hora de salida de esa jornada), dayOff? (ese día no trabajas)
 * Catálogo d.activities: [{ id, label, emoji, aliases: [claves locales], source: "local"|"ia", updatedAt }]
 */

import { dayKey, minOfDay, isWorkDay, isOpen, dateAt, parseHM, DEFAULT_SETTINGS as DEF_SETTINGS } from "./agendaEngine.js";
import { liveJournal, writtenJournal, strip, similarity } from "./journalEngine.js";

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

// ---------------------------------------------------------------- 💼 trabajo

export const WORK_ACT = "trabajar";
const norm = (t) => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const WORK_PLACE = "(?:trabajo|chamba|oficina)";
const WORK_END_RE = new RegExp(`\\b(?:sal(?:i|go|iendo)\\s+(?:del|de\\s+la)\\s+${WORK_PLACE}|(?:termin|acab)\\w*\\s+(?:de\\s+)?(?:trabajar|chambear|(?:el|la|mi)\\s+(?:trabajo|chamba|jornada))|fin\\s+de\\s+(?:la\\s+)?(?:jornada|chamba)|me\\s+voy\\s+(?:del|de\\s+la)\\s+${WORK_PLACE})\\b`);
const DAY_OFF_RE = new RegExp(`\\b(?:hoy\\s+no\\s+(?:trabajo|chambeo|hay\\s+trabajo)|no\\s+(?:fui|voy|ire|pude\\s+ir|puedo\\s+ir)\\s+(?:a\\s+trabajar|a\\s+chambear|al\\s+trabajo|a\\s+la\\s+oficina|a\\s+la\\s+chamba)|dia\\s+libre|descanso\\s+medico|estoy\\s+de\\s+vacaciones|feriado)\\b`);
const COMMUTE_RE = new RegExp(`\\b(?:voy|yendo|camino|rumbo|salgo|saliendo|me\\s+voy)\\s+(?:para\\s+|hacia\\s+)?(?:al|a\\s+la)\\s+${WORK_PLACE}\\b`);
const WORK_RE = /\b(?:trabaj\w*|chamb\w*|oficina|jornada\s+laboral)\b/;

/** «Salí del trabajo», «terminé de trabajar»… */
export const isWorkEndText = (text) => WORK_END_RE.test(norm(text));
/** «Hoy no trabajo», «no fui a trabajar», «no pude ir al trabajo», «día libre»… */
const FUTURE_RE = /\b(?:manana|pasado|el\s+(?:lunes|martes|miercoles|jueves|viernes|sabado|domingo)|(?:la\s+)?(?:proxima|siguiente)\s+semana|el\s+(?:proximo|siguiente))\b/;
export const isDayOffText = (text) => { const t = norm(text); return DAY_OFF_RE.test(t) && !FUTURE_RE.test(t); }; // «mañana no voy» no es hoy
/** «Trabajando», «llegué al trabajo», «en la oficina» (no «voy al trabajo», ni salir, ni no ir). */
export function isWorkText(text) {
  const t = norm(text);
  return WORK_RE.test(t) && !WORK_END_RE.test(t) && !DAY_OFF_RE.test(t) && !COMMUTE_RE.test(t);
}

const isWorkStartEntry = (e) => !!e && !e.deleted && (e.kind === "now" || e.kind === "start") && !isSleepText(e.text) && isWorkText(e.text);
/** ¿Esta entrada abre (o retoma) tu jornada? */
export const isWork = (e) => isWorkStartEntry(e) && !!e.workUntil;

/** Hora de salida de una jornada que empieza en ts (según tu horario), o null si ya pasó tu hora de salida. */
export function workUntilFor(ts, settings = DEF_SETTINGS) {
  const s = { ...DEF_SETTINGS, ...settings };
  const end = dateAt(dayKey(ts), parseHM(s.workEnd, 1080)).getTime();
  return end - ts >= 15 * MIN ? end : null;
}

/**
 * Prepara una entrada nueva para el trabajo: «salí del trabajo» es un momento (✓) que cierra la jornada;
 * «hoy no trabajo» marca el día libre; «trabajando» guarda hasta qué hora va la jornada.
 */
export function tagWorkEntry(e, settings = DEF_SETTINGS) {
  if (!e || e.deleted) return e;
  if (isDayOffText(e.text)) {
    e.dayOff = true;
    if (e.kind === "now") e.kind = "off";
    return e;
  }
  if (e.kind === "now" && isWorkEndText(e.text)) { e.kind = "done"; e.workEnd = true; return e; }
  if (isWorkStartEntry(e) && !e.workUntil) {
    const until = workUntilFor(e.ts, settings);
    if (until) e.workUntil = until;
  }
  return e;
}

/** Para entradas de antes: les pone su hora de salida. @returns {boolean} si cambió algo */
export function stampWork(list = [], settings = DEF_SETTINGS) {
  let changed = false;
  for (const e of list) {
    if (!e || e.deleted || e.workUntil || !isWorkStartEntry(e)) continue;
    const until = workUntilFor(e.ts, settings);
    if (until) { e.workUntil = until; changed = true; }
  }
  return changed;
}

/** Lo que dijiste en la bitácora sobre qué días trabajas: { día: false (no trabajé) | true (trabajé aunque no tocaba) }. */
export function dayWorkMap(list = []) {
  const out = {};
  for (const e of liveJournal(list)) {
    const k = dayKey(e.ts);
    if (e.dayOff) out[k] = false;
    else if (out[k] !== false && isWorkStartEntry(e)) out[k] = true;
  }
  return out;
}

/** Tu horario con lo que dijiste en la bitácora (días libres y días extra). */
export const settingsWithDays = (settings = DEF_SETTINGS, list = []) => ({ ...DEF_SETTINGS, ...settings, dayWork: dayWorkMap(list) });

/**
 * Tus jornadas: desde «trabajando» hasta «salí del trabajo» / ⏹ / dormir / tu hora de salida.
 * Un «trabajando» dentro de una jornada abierta es «volví a lo mío»: no abre otra.
 * @returns {[{ e, start, end, open }]} (end = hora de salida prevista mientras está abierta)
 */
export function workBlocks(list = [], now = Date.now()) {
  const live = liveJournal(list).filter((x) => x.ts <= now);
  const out = [];
  for (const e of live) {
    if (!isWork(e)) continue;
    const last = out[out.length - 1];
    if (last && e.ts < last.end) continue;
    let end = e.endTs || e.workUntil;
    const stop = live.find((x) => x.ts > e.ts && x.ts < end && ((x.kind === "done" && (x.workEnd || isWorkEndText(x.text))) || (isSleep(x) && !(x.slp && x.endTs < end)) || x.dayOff)); // una siesta de la card no acaba la jornada
    if (stop) end = stop.ts;
    out.push({ e, start: e.ts, end, open: !e.endTs && !stop && now < end });
  }
  return out;
}

/** La jornada en la que cae esta hora (estrictamente dentro), o null. */
export const workBlockAt = (blocks, ts) => blocks.find((b) => ts > b.start && ts < b.end) || null;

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
  if (!sleep && isWorkStartEntry(e)) {
    // 💼 Trabajar es una sola actividad, siempre la misma (no se le pregunta a Haiku)
    d.activities = d.activities || [];
    let w = findActivity(d, WORK_ACT);
    if (!w) {
      w = { id: WORK_ACT, label: "Trabajar", emoji: "💼", aliases: [WORK_ACT], source: "ia", updatedAt: now };
      d.activities.push(w);
    }
    e.act = w.id;
    return { activity: w, isNew: false };
  }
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
- No inventes detalles. Agrupa en actividades útiles para medir el tiempo (no demasiado específicas).
- Vive en Lima: cuando dice «metro» o «metropolitano» habla del Metropolitano (un bus con vía propia), no del metro: usa "Ir al Metropolitano" y 🚌.`,
    user: `Actividades conocidas:\n${known}\n\nFrase: "${String(text).slice(0, 200)}"`,
  };
}

export function parseActivityReply(raw) {
  const r = parseActivityJson(raw);
  if (!r) return r;
  const m = metropolitano(r);
  return m ? { ...r, ...m } : r;
}

function parseActivityJson(raw) {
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

/** «Dormir» = «dormir» = «Dormír»: para reconocer la misma actividad por su nombre. */
export const labelKey = (label) => strip(label).replace(/[^a-z0-9ñ]+/g, " ").trim();

/**
 * Junta las actividades repetidas (mismo nombre con distinto id, o dormir/trabajar guardadas con otro id)
 * en una sola: pasa sus entradas, alias y ⭐ a la que queda. Arregla también lo ya guardado.
 * @returns {boolean} si cambió algo
 */
export function dedupeActivities(d = {}, now = Date.now()) {
  const acts = liveActivities(d);
  if (!acts.length) return false;
  let renamed = false;
  for (const a of acts) {
    const l = metropolitano(a);
    if (l) { Object.assign(a, l, { updatedAt: now }); renamed = true; }
  }
  const fixedFor = (a) => (labelKey(a.label) === "dormir" || a.id === SLEEP_ACT ? SLEEP_ACT : labelKey(a.label) === "trabajar" || a.id === WORK_ACT ? WORK_ACT : null);
  const rank = (a) => (a.id === SLEEP_ACT || a.id === WORK_ACT ? 0 : a.source === "ia" ? 1 : 2);
  const groups = new Map();
  for (const a of acts) {
    const k = fixedFor(a) || labelKey(a.label) || a.id;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(a);
  }
  const moveTo = new Map();
  let changed = false;
  for (const [k, list] of groups) {
    let keep = [...list].sort((a, b) => rank(a) - rank(b) || (a.updatedAt || 0) - (b.updatedAt || 0))[0];
    // Dormir y trabajar siempre con su id fijo (si no, el resto de la app no las reconoce)
    if ((k === SLEEP_ACT || k === WORK_ACT) && keep.id !== k) {
      const fixed = { ...keep, id: k, label: k === SLEEP_ACT ? "Dormir" : "Trabajar", emoji: k === SLEEP_ACT ? "😴" : "💼", source: "ia", aliases: [...new Set([k, ...(keep.aliases || []), keep.id])].slice(0, 30), updatedAt: now };
      delete fixed.deleted;
      keep.deleted = true;
      keep.updatedAt = now;
      moveTo.set(keep.id, k);
      d.activities.push(fixed);
      keep = fixed;
      changed = true;
    }
    if (list.length < 2) continue;
    for (const a of list) {
      if (a === keep || a.deleted) continue;
      keep.aliases = [...new Set([...(keep.aliases || []), ...(a.aliases || []), a.id])].slice(0, 30);
      if (a.important) keep.important = { week: !!(keep.important?.week || a.important.week), weekend: !!(keep.important?.weekend || a.important.weekend) };
      a.deleted = true;
      a.updatedAt = now;
      moveTo.set(a.id, keep.id);
    }
    keep.updatedAt = now;
    changed = true;
  }
  const sleepAct = liveActivities(d).find((a) => a.id === SLEEP_ACT);
  for (const e of d.journal || []) {
    if (!e || e.deleted) continue;
    let to = e.act && moveTo.get(e.act);
    // Lo que es dormir siempre va a «dormir»
    if (sleepAct && e.act !== SLEEP_ACT && isSleep(e)) to = SLEEP_ACT;
    if (to && to !== e.act) { e.act = to; e.updatedAt = now; changed = true; }
  }
  return changed || renamed;
}

/** En Lima va en el Metropolitano (bus con vía propia), no en metro: «Ir al metro» → «Ir al Metropolitano» 🚌. */
function metropolitano(a) {
  if (!/\bmetro\b/i.test(a.label || "")) return null;
  return { label: String(a.label).replace(/\bmetro\b/i, "Metropolitano").slice(0, 40), emoji: "🚌" };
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
  // «Reunión con el jefe» no es «Trabajar»: lo que haces en el trabajo es su propia actividad
  if (r.id === WORK_ACT && !isWorkText(e.text)) return false;
  // La que dijo Haiku, por id o (si inventó otro id) por el mismo nombre: así no salen dos «Dormir»
  const target = liveActivities(d).find((a) => a.id === r.id && a !== prov)
    || liveActivities(d).find((a) => a !== prov && labelKey(a.label) === labelKey(r.label));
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
    if (!e.act || e.durUnknown || isWork(e)) continue;
    if (e.est || e.endSrc === "est") continue; // aproximada (journalRecall.js): no se aprende de un promedio
    let dur = null;
    if (e.endTs) dur = (e.endTs - e.ts) / MIN;
    else if (isSleep(e)) {
      const wake = liveJournal(list).find((x) => x.ts > e.ts && x.ts <= now);
      if (wake && (wake.ts - e.ts) / MIN <= SLEEP_MAX_MIN) dur = (wake.ts - e.ts) / MIN;
    } else if (next && !next.est && (next.ts - e.ts) / MIN <= DEFAULT_LIMIT_MIN) dur = (next.ts - e.ts) / MIN;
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
  const blocks = workBlocks(list, now);
  const byStart = new Map(blocks.map((b) => [b.e.id, b]));
  return rawSpans(list, now).map(({ e, next }) => {
    const start = e.ts;
    // 💼 La jornada: según tu horario, sin partirse por lo que anotas dentro
    const wb = byStart.get(e.id);
    if (wb) {
      const end = wb.open ? now : wb.end;
      return { e, start, end, dur: Math.round((end - start) / MIN), status: wb.open ? "open" : "ok", limit: null, work: true, until: wb.end };
    }
    const inWork = isSleep(e) ? null : workBlockAt(blocks, start);
    if (inWork) {
      if (isWorkStartEntry(e)) return null; // «volví a trabajar»: sigue la misma jornada
      // Algo extra dentro del trabajo: dura hasta lo siguiente que anotas; si no sabemos, no se pregunta
      const limit = limitFor(typical[e.act]);
      if (e.endTs) return { e, start, end: e.endTs, dur: Math.round((e.endTs - start) / MIN), status: "ok", limit, sub: true, block: inWork.e.id };
      const nx = live.find((x) => x.ts > start && x.ts <= inWork.end);
      const end = nx ? nx.ts : inWork.open ? now : inWork.end;
      const dur = (end - start) / MIN;
      const status = dur > limit ? "note" : !nx && inWork.open ? "open" : "ok";
      return status === "note"
        ? { e, start, end: start, dur: null, status, limit, sub: true, block: inWork.e.id }
        : { e, start, end, dur: Math.round(dur), status, limit, sub: true, block: inWork.e.id };
    }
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
  }).filter(Boolean);
}

/**
 * Lo que estás haciendo ahora (o null). En el trabajo devuelve la jornada, con `extra` si estás en algo aparte.
 */
export function currentActivity(list = [], now = Date.now()) {
  const sp = activitySpans(list, now);
  const work = sp.find((s) => s.work && s.status === "open");
  if (work) {
    const extra = sp.filter((s) => s.sub && s.block === work.e.id && s.status === "open").pop();
    return extra ? { ...work, extra } : work;
  }
  const last = sp.filter((s) => !s.sub).pop();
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

/**
 * 🕑 «Terminé a las…»: pones la hora en que de verdad terminó algo que se te olvidó cerrar.
 * La hora es del día en que empezó (hora local); si es antes que el inicio, es del día siguiente.
 * No puede pasar de ahora, ni de lo siguiente que hiciste (salvo la jornada, que tiene cosas dentro).
 * hhmm = "HH:MM", o null para quitar la hora puesta (vuelve a contar hasta lo siguiente).
 * @returns {{ e, end } | { error: "missing"|"bad"|"before"|"future" }}
 */
export function setEndTime(list = [], entryId, hhmm, now = Date.now()) {
  const live = liveJournal(list);
  const e = live.find((x) => x.id === entryId);
  if (!e || !isActivity(e)) return { error: "missing" };
  if (hhmm == null) {
    delete e.endTs; delete e.endSrc; e.updatedAt = now;
    return { e, end: null };
  }
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm).trim());
  if (!m || +m[1] > 23 || +m[2] > 59) return { error: "bad" };
  const min = +m[1] * 60 + +m[2];
  let end = dateAt(dayKey(e.ts), min).getTime();
  if (end <= e.ts) end = dateAt(dayKey(e.ts + 86400000), min).getTime(); // pasó la medianoche
  if (end - e.ts > 20 * 60 * MIN) return { error: "before" };
  if (end > now + MIN) return { error: "future" };
  if (!isWork(e)) {
    // Lo siguiente que hiciste lo cierra; no puede durar más que eso
    const next = live.filter(isActivity).find((x) => x.ts > e.ts);
    if (next && end > next.ts) end = next.ts;
  }
  e.endTs = Math.min(end, now);
  e.endSrc = "manual";
  delete e.durUnknown;
  delete e.stillAt;
  e.updatedAt = now;
  return { e, end: e.endTs };
}

/**
 * ⏹ Ya terminé: cierra lo de ahora si está dentro de lo normal (si no, toca preguntar).
 * En el trabajo cierra lo extra que estabas haciendo, nunca la jornada (para eso, stopWork).
 */
export function stopCurrent(list = [], now = Date.now()) {
  let cur = currentActivity(list, now);
  if (cur?.work) cur = cur.extra || null;
  if (!cur) return null;
  if (cur.status !== "open") return { asked: cur.e };
  cur.e.endTs = now;
  cur.e.endSrc = "stop";
  cur.e.updatedAt = now;
  return { stopped: cur.e };
}

/** 🏁 Salí del trabajo: cierra la jornada abierta ahora. */
export function stopWork(list = [], now = Date.now()) {
  const cur = currentActivity(list, now);
  if (!cur?.work) return null;
  if (cur.extra && !cur.extra.e.endTs) { cur.extra.e.endTs = now; cur.extra.e.endSrc = "stop"; cur.extra.e.updatedAt = now; }
  cur.e.endTs = now;
  cur.e.endSrc = "stop";
  cur.e.updatedAt = now;
  return { stopped: cur.e };
}

/** Lo de hoy en el trabajo: ¿ya empezaste?, ¿terminaste?, ¿es día libre? */
export function workToday(list = [], now = Date.now(), settings = DEF_SETTINGS) {
  const s = settingsWithDays(settings, list);
  const today = dayKey(now);
  const blocks = workBlocks(list, now).filter((b) => dayKey(b.start) === today);
  const off = liveJournal(list).find((e) => e.dayOff && dayKey(e.ts) === today) || null;
  const startMin = parseHM(s.workStart, 540), endMin = parseHM(s.workEnd, 1080);
  return {
    workDay: isWorkDay(today, s), off, blocks,
    open: blocks.find((b) => b.open) || null,
    startMin, endMin,
    // Para el atajo «💼 Ya estoy trabajando»: día de trabajo, desde 1 h antes de entrar hasta la salida
    canStart: !off && !blocks.some((b) => b.open) && minOfDay(now) >= startMin - 60 && minOfDay(now) < endMin - 15,
  };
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
  let total = 0;
  for (const s of knownSpans(d.journal, now)) {
    if (!s.e.act) continue;
    const a = Math.max(s.start, since), b = Math.min(s.end, now);
    if (b <= a) continue;
    by[s.e.act] = (by[s.e.act] || 0) + (b - a) / MIN;
    if (!s.sub) total += (b - a) / MIN; // lo extra del trabajo ya está dentro de la jornada
  }
  const acts = Object.fromEntries(liveActivities(d).map((a) => [a.id, a]));
  const rows = Object.entries(by).map(([act, min]) => ({
    act, label: acts[act]?.label || act, emoji: acts[act]?.emoji || "⏺️",
    min: Math.round(min), perDay: Math.round(min / days), typical: typical[act]?.n >= 3 ? typical[act].median : null,
  })).sort((a, b) => b.min - a.min);
  return { total: Math.round(total), rows };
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
  for (const e of writtenJournal(live)) logged[dayType(dayKey(e.ts), settings)].add(dayKey(e.ts));
  const typical = typicalDurations(d.journal, now);
  const by = {};
  for (const e of live.filter((x) => isActivity(x) && x.act && x.act !== WORK_ACT)) { // el trabajo va por tu horario
    const k = dayKey(e.ts);
    const t = dayType(k, settings);
    if (!logged[t].has(k)) continue; // ese día solo está el sueño de la card
    const g = ((by[e.act] ||= { week: {}, weekend: {} })[t]);
    // primera vez de ese día; si la hora es aproximada (≈), cuenta el día pero no enseña la hora
    if (g[k] == null) g[k] = e.est && e.est.at == null ? null : minOfDay(e.ts);
  }
  const acts = Object.fromEntries(liveActivities(d).map((a) => [a.id, a]));
  const out = [];
  for (const [act, g] of Object.entries(by)) {
    const h = { act, label: acts[act]?.label || act, emoji: acts[act]?.emoji || "⏺️" };
    for (const t of ["week", "weekend"]) {
      const ks = Object.keys(g[t]);
      const of = logged[t].size;
      const ats = Object.values(g[t]).filter((m) => m != null);
      if (!ats.length || !of) continue;
      h[t] = { days: ks.length, of, share: ks.length / of, at: Math.round(median(ats) / 15) * 15, dur: typical[act]?.median || null };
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
  if (!e?.act || e.act === WORK_ACT) return null; // empezar a trabajar no cumple «Trabajar en el informe»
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
