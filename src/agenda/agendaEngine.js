/**
 * agendaEngine.js — Cerebro de "Mi Día" (la agenda que arma el ABC por ti)
 * MemoryCarl
 *
 * Lógica pura (sin DOM ni localStorage), así se puede probar en node:
 * - Lugares: dónde estás (💼 trabajo · 🚌 bus · 🚶 caminando · 🏠 casa · 🛍️ calle) y qué se puede hacer ahí.
 * - Tu día previsto: lo que tocaste hoy + lo que aprendió de los días anteriores (a qué hora subes al bus…).
 * - Batería de energía 0–100: sueño + estado TDHA + lo que gasta cada lugar y cada tarea, corregida
 *   con tus chequeos rápidos (“¿cómo vas de energía?”) hora por hora.
 * - Planificador: busca para cada tarea un hueco donde el lugar sirva, alcance el tiempo y la energía.
 * - Aprendizaje: cuánto te demoras de verdad, tus horarios, tus mejores horas y lo que la IA nota de ti.
 * - Prompt y lectura de la respuesta de la IA (JSON).
 *
 * Horas: minutos desde la medianoche local. Fechas de día: "YYYY-MM-DD" local.
 */

export const PLACES = {
  work: { id: "work", emoji: "💼", label: "Trabajo", verb: "en el trabajo" },
  bus: { id: "bus", emoji: "🚌", label: "En el bus", verb: "en el bus" },
  walk: { id: "walk", emoji: "🚶", label: "Caminando", verb: "caminando" },
  home: { id: "home", emoji: "🏠", label: "Casa", verb: "en casa" },
  out: { id: "out", emoji: "🛍️", label: "En la calle", verb: "en la calle" },
};
export const PLACE_IDS = Object.keys(PLACES);

/** Lo que necesita una tarea para poder hacerse. */
export const NEEDS = {
  any: { id: "any", emoji: "✨", label: "donde sea" },
  phone: { id: "phone", emoji: "📱", label: "con el celular" },
  call: { id: "call", emoji: "📞", label: "una llamada" },
  computer: { id: "computer", emoji: "💻", label: "con compu" },
  home: { id: "home", emoji: "🏠", label: "en casa" },
  out: { id: "out", emoji: "🛍️", label: "saliendo" },
};
export const NEED_IDS = Object.keys(NEEDS);

/** Qué se puede hacer en cada lugar. */
const PLACE_ALLOWS = {
  work: ["any", "phone", "call", "computer"],
  bus: ["phone", "any"],
  walk: ["call"],
  home: ["any", "phone", "call", "computer", "home"],
  out: ["out", "phone", "call"],
};
export const placeAllows = (place, need) => (PLACE_ALLOWS[place] || []).includes(need || "any");

export const DEFAULT_SETTINGS = {
  wake: "07:00",
  sleep: "23:00",
  workStart: "09:00",
  workEnd: "18:00",
  workDays: [1, 2, 3, 4, 5],
  commuteMin: 40,
  walkMin: 15,
  flexibleWork: true,
  routineMin: 20,
  // Preguntas de energía (app y widgets)
  askEvery: 3,
  askFrom: "08:00",
  askTo: "21:00",
  askAtWork: true,
};

const STEP = 15;
const DAY_MS = 86400000;

// ------------------------------------------------------------------ utilidades

export const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
const pad = (n) => String(n).padStart(2, "0");
export const hm = (min) => `${pad(Math.floor(((min % 1440) + 1440) % 1440 / 60))}:${pad(((min % 60) + 60) % 60)}`;
export function parseHM(s, fallback = 0) {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(s || ""));
  if (!m) return fallback;
  return clamp(Number(m[1]) * 60 + Number(m[2]), 0, 1439);
}
export const dayKey = (d = new Date()) => { const x = new Date(d); return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`; };
export const minOfDay = (d) => { const x = new Date(d); return x.getHours() * 60 + x.getMinutes(); };
export function dateAt(key, min) {
  const [y, m, d] = String(key).split("-").map(Number);
  return new Date(y, m - 1, d, Math.floor(min / 60), min % 60, 0, 0);
}
export function addDays(key, n) { const d = dateAt(key, 12 * 60); d.setDate(d.getDate() + n); return dayKey(d); }
const median = (arr) => { if (!arr.length) return null; const s = [...arr].sort((a, b) => a - b); const i = Math.floor(s.length / 2); return s.length % 2 ? s[i] : (s[i - 1] + s[i]) / 2; };
const roundTo = (n, step) => Math.round(n / step) * step;
export const uid = (p = "ag") => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
export const fmtMin = (m) => (!m ? "" : m < 60 ? `${Math.round(m)} min` : `${Math.floor(m / 60)} h${Math.round(m % 60) ? ` ${Math.round(m % 60)}` : ""}`);
/** ¿Ese día trabajas? Tu horario, salvo lo que dijiste en la bitácora (settings.dayWork: { "YYYY-MM-DD": true | false }). */
export const isWorkDay = (key, settings = DEFAULT_SETTINGS) => (settings.dayWork && typeof settings.dayWork[key] === "boolean"
  ? settings.dayWork[key]
  : (settings.workDays || []).includes(dateAt(key, 720).getDay()));

// ------------------------------------------------------------------ tareas

/** Crea una tarea limpia (de la IA, del chat sin IA o a mano). */
export function makeTask(raw = {}, now = Date.now()) {
  const steps = (Array.isArray(raw.steps) ? raw.steps : [])
    .map((s) => (typeof s === "string" ? { t: s, done: false } : { t: String(s?.t || s?.text || ""), done: !!s?.done }))
    .filter((s) => s.t.trim())
    .slice(0, 6)
    .map((s) => ({ t: s.t.trim().slice(0, 160), done: s.done }));
  const due = /^\d{4}-\d{2}-\d{2}$/.test(String(raw.due || "")) ? raw.due : null;
  const fixedAt = raw.at && Number.isFinite(Date.parse(raw.at)) ? new Date(raw.at).toISOString() : null;
  return {
    id: raw.id || uid("ag"),
    text: String(raw.text || "").trim().slice(0, 160) || "Tarea",
    emoji: String(raw.emoji || "").trim().slice(0, 4) || "📌",
    scope: raw.scope === "work" ? "work" : "personal",
    minutes: clamp(Math.round(Number(raw.minutes) || 15), 2, 480),
    energy: clamp(Math.round(Number(raw.energy) || 2), 1, 5),
    needs: NEED_IDS.includes(raw.needs) ? raw.needs : "any",
    due,
    fixedAt,
    plannedAt: fixedAt,
    accepted: !!fixedAt,
    steps,
    status: "pending",
    postponed: 0,
    source: raw.source || "chat",
    createdAt: now,
    updatedAt: now,
  };
}

export const isOpen = (t) => t && !t.deleted && t.status === "pending";

/** Por qué no se hizo algo (para aprender). "otro" = solo lo que escriba. */
export const SKIP_REASONS = [
  { id: "energia", label: "🪫 Sin energía" },
  { id: "tiempo", label: "⏰ No me dio el tiempo" },
  { id: "evite", label: "😣 Lo estuve evitando" },
  { id: "olvido", label: "🫥 Se me olvidó" },
  { id: "importante", label: "🤷 Ya no era importante" },
  { id: "otro", label: "✏️ Otra cosa" },
];
export const skipReasonLabel = (id) => SKIP_REASONS.find((r) => r.id === id)?.label || "";

/**
 * "No lo haré": la tarea sale del plan y queda guardado por qué (opcional).
 * @param {object} d - datos de la agenda (se modifica)
 * @param {object} t - tarea
 * @param {{ reason?: string, note?: string }} why
 */
export function skipTask(d, t, { reason = "", note = "" } = {}, now = Date.now()) {
  if (!t) return null;
  const r = SKIP_REASONS.some((x) => x.id === reason) ? reason : "";
  const n = String(note || "").trim().replace(/\s+/g, " ").slice(0, 300);
  const from = t.plannedAt || null;
  t.status = "skipped";
  t.skippedAt = now;
  t.skippedFrom = from;
  if (r) t.skipReason = r; else delete t.skipReason;
  if (n) t.skipNote = n; else delete t.skipNote;
  t.plannedAt = null;
  t.fixedAt = null;
  t.accepted = false;
  t.updatedAt = now;
  if (Array.isArray(d?.feedback)) d.feedback.push({ id: `fb_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`, ts: now, kind: "skip", taskId: t.id, from, ...(r ? { reason: r } : {}), updatedAt: now });
  return t;
}

/** Deshace "No lo haré": la tarea vuelve a estar pendiente. */
export function unskipTask(t, now = Date.now()) {
  if (!t || t.status !== "skipped") return null;
  t.status = "pending";
  for (const k of ["skippedAt", "skippedFrom", "skipReason", "skipNote"]) delete t[k];
  t.updatedAt = now;
  return t;
}

/**
 * Lo que decidió no hacer en los últimos días: cuántas por motivo y las últimas.
 * @returns {{ total: number, byReason: Array<{ id: string, label: string, n: number }>, recent: object[] }}
 */
export function skipStats(tasks = [], now = Date.now(), days = 30) {
  const since = now - days * DAY_MS;
  const list = tasks.filter((t) => t && !t.deleted && t.status === "skipped" && (t.skippedAt || 0) >= since)
    .sort((a, b) => b.skippedAt - a.skippedAt);
  const counts = {};
  for (const t of list) { const k = t.skipReason || "sin"; counts[k] = (counts[k] || 0) + 1; }
  const byReason = Object.entries(counts)
    .map(([id, n]) => ({ id, label: id === "sin" ? "Sin motivo" : skipReasonLabel(id), n }))
    .sort((a, b) => b.n - a.n);
  return { total: list.length, byReason, recent: list.slice(0, 8) };
}

/** Cuánto se demora de verdad: la estimación por tu factor aprendido. */
export const realMinutes = (t, factor = 1) => clamp(Math.round((t.minutes || 15) * (factor || 1) / 5) * 5 || 5, 5, 600);

// ------------------------------------------------------------------ lo que aprende de tus lugares

/**
 * Horarios aprendidos de los toques de lugar (los últimos 30 días).
 * @returns {{ weekday: { busOut?, busBack?, homeArrive?, commuteMin?, walkMin? }, samples: number }}
 */
export function learnRhythm(placeLog = [], settings = DEFAULT_SETTINGS, now = Date.now()) {
  const since = now - 30 * DAY_MS;
  const days = {};
  for (const p of placeLog) {
    if (!p || p.deleted || !PLACES[p.place] || p.ts < since) continue;
    const k = dayKey(p.ts);
    (days[k] ||= []).push(p);
  }
  const busOut = [], busBack = [], commute = [], walk = [];
  for (const [k, list] of Object.entries(days)) {
    if (!isWorkDay(k, settings)) continue;
    list.sort((a, b) => a.ts - b.ts);
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      const m = minOfDay(p.ts);
      if (p.place === "bus" && m < 12 * 60) busOut.push(m);
      if (p.place === "bus" && m >= 14 * 60) {
        busBack.push(m);
        const next = list.slice(i + 1).find((x) => x.place !== "bus");
        if (next) {
          const dur = (next.ts - p.ts) / 60000;
          if (dur >= 5 && dur <= 150) commute.push(next.place === "walk" ? dur : dur);
          if (next.place === "walk") {
            const home = list.slice(list.indexOf(next) + 1).find((x) => x.place === "home");
            if (home) { const w = (home.ts - next.ts) / 60000; if (w >= 2 && w <= 60) walk.push(w); }
          }
        }
      }
    }
  }
  const r = {};
  if (busOut.length >= 2) r.busOut = roundTo(median(busOut), 5);
  if (busBack.length >= 2) r.busBack = roundTo(median(busBack), 5);
  if (commute.length >= 2) r.commuteMin = roundTo(median(commute), 5);
  if (walk.length >= 2) r.walkMin = roundTo(median(walk), 1);
  return { weekday: r, samples: busOut.length + busBack.length };
}

/** Lugar por defecto según la hora (sin datos de hoy). */
export function predictedSegments(key, settings = DEFAULT_SETTINGS, rhythm = { weekday: {} }) {
  const s = { ...DEFAULT_SETTINGS, ...settings };
  const wake = parseHM(s.wake, 420);
  const sleep = parseHM(s.sleep, 1380) || 1440;
  if (!isWorkDay(key, s)) return [{ place: "home", start: wake, end: sleep, learned: false }];
  const L = rhythm?.weekday || {};
  const commute = L.commuteMin || s.commuteMin;
  const ws = parseHM(s.workStart, 540);
  const we = parseHM(s.workEnd, 1080);
  const outStart = L.busOut ?? ws - commute;
  const backStart = L.busBack ?? we;
  const walkMin = L.walkMin || s.walkMin;
  const backEnd = backStart + commute;
  const segs = [
    { place: "home", start: wake, end: outStart, learned: false },
    { place: "bus", start: outStart, end: outStart + commute, learned: L.busOut != null },
    { place: "work", start: outStart + commute, end: backStart, learned: false },
    { place: "bus", start: backStart, end: backEnd, learned: L.busBack != null },
    { place: "walk", start: backEnd, end: backEnd + walkMin, learned: L.walkMin != null },
    { place: "home", start: backEnd + walkMin, end: sleep, learned: false },
  ];
  return segs.filter((x) => x.end > x.start);
}

/**
 * El día con lugares: lo que tocaste hoy y, desde ahora, lo previsto.
 * Si estás en un lugar distinto al previsto, ese lugar dura lo normal y luego sigue lo previsto.
 */
export function daySegments(key, { settings = DEFAULT_SETTINGS, rhythm, placeLog = [], now = Date.now() } = {}) {
  const s = { ...DEFAULT_SETTINGS, ...settings };
  const pred = predictedSegments(key, s, rhythm);
  const today = dayKey(now) === key;
  if (!today) return pred;
  const nowMin = minOfDay(now);
  const taps = placeLog.filter((p) => p && !p.deleted && PLACES[p.place] && dayKey(p.ts) === key && p.ts <= now).sort((a, b) => a.ts - b.ts);
  if (!taps.length) return pred;
  const out = [];
  const wake = parseHM(s.wake, 420);
  // Antes del primer toque: lo previsto
  const first = minOfDay(taps[0].ts);
  for (const seg of pred) if (seg.start < first) out.push({ ...seg, end: Math.min(seg.end, first) });
  // Lo que tocaste
  for (let i = 0; i < taps.length; i++) {
    const start = minOfDay(taps[i].ts);
    const end = i + 1 < taps.length ? minOfDay(taps[i + 1].ts) : nowMin;
    if (end > start) out.push({ place: taps[i].place, start, end, real: true });
  }
  // Desde ahora
  const cur = taps[taps.length - 1].place;
  const predNow = pred.find((x) => x.start <= nowMin && x.end > nowMin);
  let from = nowMin;
  if (!predNow || predNow.place !== cur) {
    const L = rhythm?.weekday || {};
    const dur = { bus: L.commuteMin || s.commuteMin, walk: L.walkMin || s.walkMin, out: 60, work: Math.max(30, parseHM(s.workEnd, 1080) - nowMin), home: 0 }[cur];
    if (cur === "home") {
      // En casa: se queda en casa hasta lo próximo previsto que no sea casa
      const next = pred.find((x) => x.start > nowMin && x.place !== "home");
      from = next ? next.start : parseHM(s.sleep, 1380);
    } else {
      from = nowMin + dur;
    }
    // Después del bus de vuelta, normalmente se camina a casa
    out.push({ place: cur, start: nowMin, end: from });
    if (cur === "bus" && nowMin >= 14 * 60 && !pred.some((x) => x.place === "walk" && x.start >= from - 5)) {
      const w = L.walkMin || s.walkMin;
      out.push({ place: "walk", start: from, end: from + w });
      from += w;
    }
  } else {
    out.push({ place: cur, start: nowMin, end: predNow.end });
    from = predNow.end;
  }
  for (const seg of pred) {
    if (seg.end <= from) continue;
    // Volver al trabajo no tiene sentido si ya pasó el bus de vuelta
    if (seg.place === "work" && cur !== "work" && nowMin >= parseHM(s.workEnd, 1080) - 60) continue;
    out.push({ ...seg, start: Math.max(seg.start, from) });
  }
  return mergeSegments(out.filter((x) => x.end > x.start && x.end > wake - 60));
}

function mergeSegments(list) {
  const out = [];
  for (const s of list.sort((a, b) => a.start - b.start)) {
    const last = out[out.length - 1];
    if (last && last.place === s.place && s.start <= last.end + 1) { last.end = Math.max(last.end, s.end); last.real = last.real || s.real; }
    else if (last && s.start < last.end) { if (s.end > last.end) out.push({ ...s, start: last.end }); }
    else out.push({ ...s });
  }
  return out;
}

export const placeAt = (segs, min) => (segs.find((s) => s.start <= min && s.end > min) || null)?.place || null;

// ------------------------------------------------------------------ energía

/** Lo que gasta cada lugar por hora. */
const PLACE_DRAIN = { work: 3.5, bus: 4, walk: 3, home: 1.5, out: 4 };
/** Curva base del cuerpo (por hora del día): pico media mañana, bajón post-almuerzo, baja de noche. */
const BODY_CURVE = [0, 0, 0, 0, 0, 0, -6, -3, 0, 3, 5, 5, 2, -4, -8, -5, -2, 0, 0, -1, -3, -6, -9, -12];

/** Energía al despertar (0–100) según las horas dormidas y el estado TDHA de hoy. */
export function wakeEnergy({ sleepHours = null, tdhaState = null } = {}) {
  let e = Number.isFinite(sleepHours) && sleepHours > 0 ? 20 + 9.5 * sleepHours : 75;
  e = clamp(e, 30, 95);
  e += { green: 0, yellow: -10, red: -25 }[tdhaState] || 0;
  return clamp(Math.round(e), 10, 100);
}

/** De un chequeo 1–5 a la batería 0–100. */
export const levelToEnergy = (lvl) => clamp(Math.round(Number(lvl) * 20 - 10), 5, 95);

/**
 * Corrección aprendida por hora: tu energía real (chequeos) menos la calculada.
 * checks: [{ ts, level, predicted }] → { [hora]: ajuste }
 */
export function learnEnergyBias(checks = [], now = Date.now()) {
  const since = now - 45 * DAY_MS;
  const by = {};
  for (const c of checks) {
    if (!c || c.ts < since || !Number.isFinite(c.predicted)) continue;
    const h = new Date(c.ts).getHours();
    (by[h] ||= []).push(levelToEnergy(c.level) - c.predicted);
  }
  const bias = {};
  for (const [h, arr] of Object.entries(by)) {
    // Con pocos datos se cree a medias
    const m = arr.reduce((a, b) => a + b, 0) / arr.length;
    bias[h] = Math.round(m * Math.min(1, arr.length / 4));
  }
  // Suaviza a las horas vecinas
  const out = {};
  for (let h = 0; h < 24; h++) {
    const own = bias[h];
    const nb = [bias[h - 1], bias[h + 1]].filter((x) => x != null);
    if (own != null) out[h] = own;
    else if (nb.length) out[h] = Math.round(nb.reduce((a, b) => a + b, 0) / nb.length / 2);
  }
  return out;
}

/**
 * Curva de energía del día cada 15 min: [{ min, e }].
 * tasks: las que ya tienen hora ese día (gastan según su energía y duración).
 * checks de hoy: si marcaste "3" a las 17:00, la curva pasa por ahí desde ese momento.
 */
export function energyCurve(key, { settings = DEFAULT_SETTINGS, segments = [], tasks = [], sleepHours = null, tdhaState = null, bias = {}, checks = [], factor = 1, restBlocks = [], placeAdj = {} } = {}) {
  const s = { ...DEFAULT_SETTINGS, ...settings };
  const wake = parseHM(s.wake, 420);
  const sleep = parseHM(s.sleep, 1380) || 1440;
  let e = wakeEnergy({ sleepHours, tdhaState });
  const dayChecks = checks.filter((c) => c && dayKey(c.ts) === key).map((c) => ({ min: minOfDay(c.ts), e: levelToEnergy(c.level) })).sort((a, b) => a.min - b.min);
  const taskCost = {};
  for (const t of tasks) {
    if (!t.plannedAt || dayKey(t.plannedAt) !== key) continue;
    const start = minOfDay(t.plannedAt);
    const dur = realMinutes(t, factor);
    // energía 1 casi no gasta; 5 gasta ~18 por hora
    const perMin = [0, 0.02, 0.07, 0.13, 0.22, 0.3][t.energy || 2];
    for (let m = start; m < start + dur; m += STEP) taskCost[Math.floor(m / STEP)] = (taskCost[Math.floor(m / STEP)] || 0) + perMin * STEP;
  }
  const rest = new Set();
  for (const r of restBlocks) for (let m = r.start; m < r.end; m += STEP) rest.add(Math.floor(m / STEP));
  const out = [];
  let ci = 0;
  for (let m = wake; m <= sleep; m += STEP) {
    const h = Math.floor(m / 60) % 24;
    // Un chequeo manda: la curva pasa justo por lo que marcaste
    while (ci < dayChecks.length && dayChecks[ci].min <= m) { e = dayChecks[ci].e - BODY_CURVE[h] - (bias[h] || 0); ci++; }
    const place = placeAt(segments, m) || "home";
    const shown = clamp(Math.round(e + BODY_CURVE[h] + (bias[h] || 0)), 0, 100);
    out.push({ min: m, e: shown, place });
    // Lo que gasta el lugar: lo de siempre + lo aprendido de tus marcas (el bus te cansa más de lo que creía…)
    const drain = Math.max(-2, (PLACE_DRAIN[place] || 3) + (placeAdj[place] || 0) * 0.6) * STEP / 60 + (taskCost[Math.floor(m / STEP)] || 0);
    e -= rest.has(Math.floor(m / STEP)) ? -3 : drain;
    e = clamp(e, 0, 100);
  }
  return out;
}

export function energyAt(curve, min) {
  if (!curve.length) return 60;
  let best = curve[0];
  for (const p of curve) { if (p.min <= min) best = p; else break; }
  return best.e;
}

/** El lugar donde estabas a cierta hora según tus toques (el último antes de ts, del mismo día). */
export function placeAtTs(placeLog = [], ts) {
  const k = dayKey(ts);
  let best = null;
  for (const p of placeLog) if (p && !p.deleted && PLACES[p.place] && p.ts <= ts && dayKey(p.ts) === k && (!best || p.ts > best.ts)) best = p;
  return best ? best.place : null;
}

/**
 * Cuánto te gasta cada lugar de verdad, de tus marcas seguidas del mismo día:
 * si entre dos marcas bajaste más de lo que calculé, el lugar donde estuviste cansa más.
 * @returns {{ [place]: number }} energía extra por hora (positivo = cansa más)
 */
export function learnPlaceDrain(checks = [], placeLog = [], now = Date.now()) {
  const since = now - 45 * DAY_MS;
  const list = checks.filter((c) => c && c.ts >= since && Number.isFinite(c.predicted)).sort((a, b) => a.ts - b.ts);
  const acc = {};
  for (let i = 1; i < list.length; i++) {
    const a = list[i - 1];
    const b = list[i];
    if (dayKey(a.ts) !== dayKey(b.ts)) continue;
    const hours = (b.ts - a.ts) / 3600000;
    if (hours < 0.25 || hours > 4) continue;
    // La curva pasó por a; lo que calculé para b ya incluía eso
    const errPerH = (b.predicted - levelToEnergy(b.level)) / hours;
    // Minutos en cada lugar entre a y b
    const mins = {};
    let cur = a.place || placeAtTs(placeLog, a.ts) || "home";
    let t = a.ts;
    for (const p of placeLog.filter((x) => x && !x.deleted && x.ts > a.ts && x.ts < b.ts).sort((x, y) => x.ts - y.ts)) {
      mins[cur] = (mins[cur] || 0) + (p.ts - t) / 60000;
      cur = p.place; t = p.ts;
    }
    mins[cur] = (mins[cur] || 0) + (b.ts - t) / 60000;
    const total = Object.values(mins).reduce((x, y) => x + y, 0) || 1;
    for (const [pl, m] of Object.entries(mins)) {
      const w = m / total;
      (acc[pl] ||= { sum: 0, w: 0 });
      acc[pl].sum += errPerH * w;
      acc[pl].w += w;
    }
  }
  const out = {};
  // Cada lugar necesita al menos ~3 tramos cortos (o 1 largo) antes de creerle
  for (const [pl, a] of Object.entries(acc)) if (a.w >= 0.75) out[pl] = Math.round(clamp(a.sum / a.w, -5, 12) * 10) / 10;
  return out;
}

const avg = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null);
const r1 = (n) => (n == null ? null : Math.round(n * 10) / 10);
export const STAT_HOURS = [...Array(18)].map((_, i) => i + 6); // 6h–23h

/**
 * Tu energía en números para el gráfico de 🧠 Tú.
 * weeks=1 → filas = los últimos 7 días; weeks=4 → filas = días de la semana (promedio).
 */
export function energyStats({ checks = [], placeLog = [], sleepLog = [], now = Date.now(), weeks = 1 } = {}) {
  const since = weeks === 1 ? dateAt(addDays(dayKey(now), -6), 0).getTime() : now - weeks * 7 * DAY_MS;
  const list = checks.filter((c) => c && c.ts >= since && c.ts <= now && c.level >= 1 && c.level <= 5).sort((a, b) => a.ts - b.ts);
  const rows = weeks === 1
    ? [...Array(7)].map((_, i) => { const k = addDays(dayKey(now), i - 6); return { key: k, label: ["D", "L", "M", "X", "J", "V", "S"][dateAt(k, 720).getDay()], today: i === 6 }; })
    : [1, 2, 3, 4, 5, 6, 0].map((d) => ({ dow: d, label: ["D", "L", "M", "X", "J", "V", "S"][d] }));
  const cell = {};
  const byHour = {};
  const predByHour = {};
  for (const c of list) {
    const d = new Date(c.ts);
    const h = d.getHours();
    const row = weeks === 1 ? rows.findIndex((r) => r.key === dayKey(c.ts)) : rows.findIndex((r) => r.dow === d.getDay());
    if (row >= 0) (cell[`${row}:${h}`] ||= []).push(c.level);
    (byHour[h] ||= []).push(c.level);
    if (Number.isFinite(c.predicted)) (predByHour[h] ||= []).push((c.predicted + 10) / 20);
  }
  const grid = rows.map((r, i) => ({ ...r, cells: STAT_HOURS.map((h) => r1(avg(cell[`${i}:${h}`] || []))) }));
  const hourly = STAT_HOURS.map((h) => ({ h, real: r1(avg(byHour[h] || [])), calc: r1(avg(predByHour[h] || [])), n: (byHour[h] || []).length }));
  const solid = hourly.filter((x) => x.n >= 2);
  // Franjas de 2 horas
  let best = null, worst = null;
  for (let i = 0; i < hourly.length - 1; i++) {
    const vals = [...(byHour[hourly[i].h] || []), ...(byHour[hourly[i + 1].h] || [])];
    if (vals.length < 2) continue;
    const v = avg(vals);
    if (!best || v > best.v) best = { from: hourly[i].h, to: hourly[i].h + 2, v: r1(v) };
    if (!worst || v < worst.v) worst = { from: hourly[i].h, to: hourly[i].h + 2, v: r1(v) };
  }
  // Por lugar
  const byPlace = {};
  for (const c of list) { const p = c.place || placeAtTs(placeLog, c.ts); if (p) (byPlace[p] ||= []).push(c.level); }
  const places = Object.entries(byPlace).filter(([, a]) => a.length >= 2).map(([p, a]) => ({ place: p, v: r1(avg(a)), n: a.length })).sort((a, b) => b.v - a.v);
  // El viaje: última marca en el trabajo → primera al llegar a casa, el mismo día
  const trips = [];
  const days = {};
  for (const c of list) (days[dayKey(c.ts)] ||= []).push({ ...c, place: c.place || placeAtTs(placeLog, c.ts) });
  for (const arr of Object.values(days)) {
    const firstHomeAfterWork = (() => {
      let lastWork = null;
      for (const c of arr) {
        if (c.place === "work") lastWork = c;
        else if (lastWork && (c.place === "home" || c.place === "walk")) return { w: lastWork, h: c };
      }
      return null;
    })();
    if (firstHomeAfterWork) trips.push({ drop: firstHomeAfterWork.w.level - firstHomeAfterWork.h.level, mins: (firstHomeAfterWork.h.ts - firstHomeAfterWork.w.ts) / 60000 });
  }
  const trip = trips.length ? { drop: r1(avg(trips.map((t) => t.drop))), n: trips.length } : null;
  // Día de la semana más pesado por la tarde
  const dowPm = {};
  for (const c of list) { const d = new Date(c.ts); if (d.getHours() >= 14) (dowPm[d.getDay()] ||= []).push(c.level); }
  const pmAll = avg(Object.values(dowPm).flat());
  let heavyDay = null;
  for (const [d, a] of Object.entries(dowPm)) {
    if (a.length < 2) continue;
    const v = avg(a);
    if (pmAll != null && pmAll - v >= 0.4 && (!heavyDay || v < heavyDay.v)) heavyDay = { dow: Number(d), v: r1(v) };
  }
  // Sueño
  const sleepOf = (ts) => {
    const k = dayKey(ts);
    const e = sleepLog.find((x) => x && x.date === k) || sleepLog.find((x) => x && x.date === addDays(k, -1));
    return e && Number(e.totalMinutes) > 0 ? Number(e.totalMinutes) / 60 : null;
  };
  const good = [], bad = [];
  for (const c of list) { const h = sleepOf(c.ts); if (h == null) continue; if (h >= 7) good.push(c.level); else if (h < 6) bad.push(c.level); }
  const sleep = good.length >= 3 && bad.length >= 3 ? { good: r1(avg(good)), bad: r1(avg(bad)) } : null;
  // Fin de semana vs semana
  const we = list.filter((c) => [0, 6].includes(new Date(c.ts).getDay())).map((c) => c.level);
  const wd = list.filter((c) => ![0, 6].includes(new Date(c.ts).getDay())).map((c) => c.level);
  const weekend = we.length >= 3 && wd.length >= 3 ? r1(avg(we) - avg(wd)) : null;
  return { count: list.length, grid, hourly, solidHours: solid.length, best, worst, places, trip, heavyDay, sleep, weekend };
}

/** La energía que pide una tarea para no quedar a medias. */
export const energyNeeded = (lvl) => [0, 8, 20, 35, 50, 62][clamp(lvl || 2, 1, 5)];

// ------------------------------------------------------------------ planificador

/**
 * Bloques fijos del día: rutinas con hora y tareas con hora fija o ya aceptadas.
 * routines: [{ title, times: ["07:00"], active, steps }]
 */
export function fixedBlocks(key, { routines = [], tasks = [], settings = DEFAULT_SETTINGS, factor = 1, skipId = null, extra = [] } = {}) {
  const s = { ...DEFAULT_SETTINGS, ...settings };
  // extra: bloques que ya están ocupados ese día (los seguimientos a su hora habitual)
  const out = (extra || []).filter((b) => b && Number.isFinite(b.start) && b.end > b.start).map((b) => ({ ...b }));
  for (const r of routines || []) {
    if (!r || r.active === false) continue;
    for (const t of r.times || []) {
      const start = parseHM(t, -1);
      if (start < 0) continue;
      const dur = clamp(Number(r.minutes) || (r.steps?.length ? r.steps.length * 5 : 0) || s.routineMin, 5, 180);
      out.push({ kind: "routine", id: r.id, title: r.title || "Rutina", start, end: start + dur });
    }
  }
  for (const t of tasks) {
    if (!isOpen(t) || t.id === skipId || !t.plannedAt || dayKey(t.plannedAt) !== key) continue;
    if (!t.fixedAt && !t.accepted) continue;
    const start = minOfDay(t.plannedAt);
    out.push({ kind: "task", id: t.id, title: t.text, start, end: start + realMinutes(t, factor) });
  }
  return out.sort((a, b) => a.start - b.start);
}

const overlaps = (a0, a1, blocks) => blocks.some((b) => a0 < b.end && a1 > b.start);

/**
 * Busca el mejor hueco para una tarea en un día.
 * @returns {{ start: number, place: string, energy: number, score: number } | null}
 */
export function bestSlot(task, key, { segments, curve, blocks, settings = DEFAULT_SETTINGS, factor = 1, fromMin = 0, hourPenalty = {}, prefer = null }) {
  const s = { ...DEFAULT_SETTINGS, ...settings };
  const dur = realMinutes(task, factor);
  const sleep = parseHM(s.sleep, 1380) || 1440;
  const need = energyNeeded(task.energy);
  let best = null;
  for (const seg of segments) {
    for (let m = Math.ceil(Math.max(seg.start, fromMin) / STEP) * STEP; m + dur <= seg.end; m += STEP) {
      if (!placeAllows(seg.place, task.needs)) break;
      // La última hora antes de dormir queda libre (solo cosas livianas)
      if (m + dur > sleep - 60 && task.energy > 1) continue;
      if (overlaps(m, m + dur, blocks)) continue;
      const e = energyAt(curve, m);
      if (e < need) continue;
      let score = 100;
      score -= (m - fromMin) / 60 * 2; // antes es mejor
      if (task.scope === "work") score += seg.place === "work" ? 15 : -25;
      else if (seg.place === "work") score -= s.flexibleWork ? (dur > 30 ? 12 : 3) : 60;
      // Tiempos muertos: aprovechar el bus para cosas de celular
      if ((seg.place === "bus" || seg.place === "walk") && task.energy <= 2) score += 10;
      // Las pesadas, con la batería llena
      if (task.energy >= 4) score += (e - need) / 3;
      else score -= Math.max(0, e - 75) / 10; // no gastar la mejor hora en cositas
      score -= hourPenalty[Math.floor(m / 60)] || 0;
      // A la hora en que sueles hacerlo (bitácora)
      if (prefer != null) score += Math.max(0, 40 - Math.abs(m - prefer) / 3);
      if (!best || score > best.score) best = { start: m, place: seg.place, energy: e, score };
    }
  }
  return best;
}

/**
 * Arma el plan: a cada tarea abierta sin hora fija/aceptada le busca hueco, desde ahora y hasta 7 días.
 * Las que ya pasaron sin hacerse se vuelven a ubicar (sin regaños: postponed++).
 * @returns {{ tasks: object[], moved: object[], unplaced: object[] }} — tareas nuevas (copias)
 */
export function planTasks(tasks = [], ctx = {}) {
  const { now = Date.now(), settings = DEFAULT_SETTINGS, routines = [], factor = 1, segmentsFor, curveFor, hourPenalty = {} } = ctx;
  // Lo que ya ocupa cada día (p. ej. los seguimientos a la hora que sueles hacerlos)
  const busyFor = typeof ctx.busyFor === "function" ? ctx.busyFor : () => [];
  // La hora en que sueles hacer esa tarea, si es algo que ya haces (o null)
  const preferFor = typeof ctx.preferFor === "function" ? ctx.preferFor : () => null;
  const s = { ...DEFAULT_SETTINGS, ...settings };
  const list = tasks.map((t) => ({ ...t }));
  const moved = [];
  const unplaced = [];
  const today = dayKey(now);
  const nowMin = minOfDay(now);
  // Lo que se quedó atrás se libera
  for (const t of list) {
    if (!isOpen(t) || !t.plannedAt) continue;
    const end = Date.parse(t.plannedAt) + realMinutes(t, factor) * 60000;
    if (end < now - 10 * 60000) {
      moved.push({ id: t.id, from: t.plannedAt });
      t.plannedAt = null;
      t.fixedAt = null;
      t.accepted = false;
      t.postponed = (t.postponed || 0) + 1;
      t.updatedAt = now;
    }
  }
  // Las propuestas que siguen sirviendo no se mueven (que no salten de hora cada vez que abres la app)
  const soft = new Set();
  if (ctx.keep !== false) {
    for (const t of list) {
      if (!isOpen(t) || t.accepted || t.fixedAt || !t.plannedAt || Date.parse(t.plannedAt) < now) continue;
      const key = dayKey(t.plannedAt);
      const start = minOfDay(t.plannedAt);
      const end = start + realMinutes(t, factor);
      const segs = segmentsFor(key);
      const seg = segs.find((x) => x.start <= start && x.end >= end);
      const blocks = [
        ...fixedBlocks(key, { routines, tasks: list, settings: s, factor, skipId: t.id, extra: busyFor(key, t) }),
        ...list.filter((x) => soft.has(x.id) && dayKey(x.plannedAt) === key).map((x) => ({ start: minOfDay(x.plannedAt), end: minOfDay(x.plannedAt) + realMinutes(x, factor) })),
      ];
      if (seg && placeAllows(seg.place, t.needs) && !overlaps(start, end, blocks) && (!t.due || key <= t.due)) soft.add(t.id);
    }
  }
  const order = list
    .filter((t) => isOpen(t) && !t.accepted && !t.fixedAt && !soft.has(t.id))
    .sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999") || b.energy - a.energy || a.createdAt - b.createdAt);
  for (const t of order) {
    t.plannedAt = null;
    let placed = null;
    const nb = t.notBefore && Date.parse(t.notBefore) > now ? Date.parse(t.notBefore) : null;
    const lastDay = t.due && t.due >= today ? Math.min(13, Math.max(6, Math.round((dateAt(t.due, 720) - dateAt(today, 720)) / DAY_MS))) : 6;
    for (let d = 0; d <= lastDay + (nb ? 1 : 0) && !placed; d++) {
      const key = addDays(today, d);
      if (nb && key < dayKey(nb)) continue;
      const from = Math.max(d === 0 ? nowMin + 5 : 0, nb && key === dayKey(nb) ? minOfDay(nb) : 0);
      const segments = segmentsFor(key);
      const curve = curveFor(key, list, segments);
      const blocks = [
        ...fixedBlocks(key, { routines, tasks: list, settings: s, factor, skipId: t.id, extra: busyFor(key, t) }),
        // las que este plan ya ubicó
        ...list.filter((x) => x !== t && isOpen(x) && x.plannedAt && !x.accepted && !x.fixedAt && dayKey(x.plannedAt) === key)
          .map((x) => ({ start: minOfDay(x.plannedAt), end: minOfDay(x.plannedAt) + realMinutes(x, factor) })),
      ];
      const slot = bestSlot(t, key, { segments, curve, blocks, settings: s, factor, fromMin: from, hourPenalty, prefer: preferFor(t, key) });
      if (slot) placed = { key, ...slot };
    }
    if (placed) {
      t.plannedAt = dateAt(placed.key, placed.start).toISOString();
      t.plannedPlace = placed.place;
      t.updatedAt = now;
    } else {
      unplaced.push(t);
    }
  }
  return { tasks: list, moved, unplaced };
}

/** Lo que toca ahora: lo planeado que empieza dentro de 30 min (o ya empezó), o lo siguiente que sirve aquí. */
export function nowTask(tasks = [], { now = Date.now(), place = null, factor = 1 } = {}) {
  const open = tasks.filter(isOpen).filter((t) => t.plannedAt);
  const soon = open
    .filter((t) => { const a = Date.parse(t.plannedAt); return a <= now + 30 * 60000 && a + realMinutes(t, factor) * 60000 >= now; })
    .sort((a, b) => Date.parse(a.plannedAt) - Date.parse(b.plannedAt));
  if (soon[0]) return soon[0];
  if (place) {
    const here = open.filter((t) => placeAllows(place, t.needs) && dayKey(t.plannedAt) === dayKey(now) && Date.parse(t.plannedAt) > now)
      .sort((a, b) => a.energy - b.energy || Date.parse(a.plannedAt) - Date.parse(b.plannedAt));
    if (here[0]) return here[0];
  }
  return open.filter((t) => Date.parse(t.plannedAt) > now).sort((a, b) => Date.parse(a.plannedAt) - Date.parse(b.plannedAt))[0] || null;
}

/** Carga de un día (para el puntito de la semana): suma de energía × minutos. */
export function dayLoad(tasks, key, factor = 1) {
  let load = 0;
  for (const t of tasks) if (isOpen(t) && t.plannedAt && dayKey(t.plannedAt) === key) load += t.energy * realMinutes(t, factor);
  return load === 0 ? "free" : load < 120 ? "light" : load < 300 ? "medium" : "heavy";
}

// ------------------------------------------------------------------ aprendizaje

/** Cuánto te demoras de verdad respecto a lo que estimas (mediana de real/estimado). */
export function durationFactor(tasks = []) {
  const r = tasks
    .filter((t) => t && t.status === "done" && t.actualMinutes > 0 && t.minutes > 0)
    .slice(-40)
    .map((t) => t.actualMinutes / t.minutes);
  if (r.length < 3) return 1;
  return Math.round(clamp(median(r), 0.5, 3) * 10) / 10;
}

/** Horas en que sueles postergar (para no planear ahí). */
export function postponePenalty(feedback = [], now = Date.now()) {
  const since = now - 30 * DAY_MS;
  const by = {};
  for (const f of feedback) {
    if (!f || f.ts < since || !f.from) continue;
    const h = new Date(f.from).getHours();
    // "No lo haré" por energía o tiempo también dice que esa hora no le funciona
    const skipHour = f.kind === "skip" && (f.reason === "energia" || f.reason === "tiempo");
    const w = f.kind === "postpone" || f.kind === "missed" || skipHour ? 1 : f.kind === "move" ? 0.5 : 0;
    by[h] = (by[h] || 0) + w;
  }
  const out = {};
  for (const [h, n] of Object.entries(by)) if (n >= 2) out[h] = Math.min(25, n * 4);
  return out;
}

/** Mejor y peor franja de energía según tus chequeos. */
export function energyWindows(checks = [], now = Date.now()) {
  const since = now - 45 * DAY_MS;
  const by = {};
  for (const c of checks) {
    if (!c || c.ts < since) continue;
    const h = new Date(c.ts).getHours();
    (by[h] ||= []).push(Number(c.level));
  }
  const avg = Object.entries(by).filter(([, a]) => a.length >= 2).map(([h, a]) => ({ h: Number(h), v: a.reduce((x, y) => x + y, 0) / a.length }));
  if (avg.length < 3) return null;
  avg.sort((a, b) => b.v - a.v);
  return { best: avg[0], worst: avg[avg.length - 1] };
}

/**
 * Lo que la app sabe de ti por los números (no se guarda: se recalcula).
 * @returns {Array<{ area, text, confidence }>}
 */
export function autoFacts({ rhythm, factor = 1, checks = [], tasks = [], now = Date.now() } = {}) {
  const out = [];
  const L = rhythm?.weekday || {};
  if (L.busBack != null) out.push({ area: "ritmo", text: `🚌 Bus de vuelta ~${hm(L.busBack)}${L.commuteMin ? `, unos ${L.commuteMin} min` : ""}`, confidence: 3 });
  if (L.busOut != null) out.push({ area: "ritmo", text: `🚌 Sales de casa ~${hm(L.busOut)}`, confidence: 2 });
  const w = energyWindows(checks, now);
  if (w) {
    out.push({ area: "ritmo", text: `🔥 Tu mejor hora: ${pad(w.best.h)}–${pad(w.best.h + 1)}h`, confidence: 2 });
    if (w.worst.v < w.best.v - 1) out.push({ area: "ritmo", text: `🪫 Bajón cerca de las ${pad(w.worst.h)}h`, confidence: 2 });
  }
  if (factor >= 1.3) out.push({ area: "yo", text: `⏱ Calculas corto: lo que dices “10 min” suele ser ${Math.round(10 * factor)} min`, confidence: 2 });
  else if (factor <= 0.8) out.push({ area: "yo", text: "⚡ Terminas antes de lo que calculas", confidence: 2 });
  const done = tasks.filter((t) => t && t.status === "done");
  const work = done.filter((t) => t.scope === "work").length;
  if (done.length >= 10) out.push({ area: "trabajo", text: `💼 ${Math.round(work / done.length * 100)}% de lo que cierras es del trabajo`, confidence: 1 });
  return out;
}

/** De las horas que propuse, cuántas aceptaste o cumpliste sin mover (últimos 30 días). */
export function agendaHits(feedback = [], now = Date.now()) {
  const since = now - 30 * DAY_MS;
  const f = feedback.filter((x) => x && x.ts >= since && ["accept", "move", "done", "postpone", "missed"].includes(x.kind));
  return { n: f.length, good: f.filter((x) => x.kind === "accept" || x.kind === "done").length };
}

/** Solo lo de la agenda en %: null mientras haya pocos datos (la pestaña Tú suma la bitácora, journalMe.js). */
export function likeness(feedback = [], now = Date.now()) {
  const { n, good } = agendaHits(feedback, now);
  return n < 5 ? null : Math.round(good / n * 100);
}

// ------------------------------------------------------------------ chat sin IA (respaldo) y lectura de lugares

/** Regex de palabras enteras que entiende tildes y ñ (\\b de JS no las cuenta como letras). */
const words = (src) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${src})(?![\\p{L}\\p{N}])`, "iu");
const PLACE_RE = [
  ["walk", words("me baj[eé]|baj[eé] del bus|voy caminando|camino a casa|caminando")],
  ["bus", words("voy en el bus|en el bus|sub[ií] al bus|me sub[ií]|en la combi|en el metro|en el micro|en el colectivo")],
  ["home", words("llegu[eé] a casa|ya en casa|estoy en casa|en mi casa")],
  ["work", words("llegu[eé] al trabajo|en el trabajo|en la oficina|estoy trabajando")],
  ["out", words("en la calle|haciendo compras|en el centro|en el mercado")],
];
export function detectPlace(text = "") {
  for (const [p, re] of PLACE_RE) if (re.test(text)) return p;
  return null;
}

/** Sin IA: una tarea por frase, con valores prudentes. */
export function localParse(text = "", now = Date.now()) {
  const place = detectPlace(text);
  const clean = text.replace(/(?<![\p{L}])(tengo que|debo|hay que|necesito)(?![\p{L}])/giu, "").trim();
  const parts = place ? [] : clean.split(/\s*(?:,|;|\by también|\by además|\. )\s*/iu).map((x) => x.trim()).filter((x) => x.length > 2);
  const tasks = parts.map((p) => {
    const lower = p.toLowerCase();
    const isPay = words("pagar|pago|transferir|yape|plin|recibo").test(lower);
    const isCall = words("llamar|llamada|telefonear").test(lower);
    const isWork = words("informe|reuni[oó]n|cliente|jefe|jefa|correos?|oficina|proveedor(es)?|presentaci[oó]n").test(lower);
    let due = null;
    const today = dayKey(now);
    if (words("hoy").test(lower)) due = today;
    else if (words("mañana").test(lower)) due = addDays(today, 1);
    return makeTask({
      text: p.charAt(0).toUpperCase() + p.slice(1),
      emoji: isPay ? "💳" : isCall ? "📞" : isWork ? "💼" : "📌",
      scope: isWork ? "work" : "personal",
      minutes: isPay || isCall ? 10 : 20,
      energy: isPay || isCall ? 1 : 2,
      needs: isPay ? "phone" : isCall ? "call" : "any",
      due,
      source: "local",
    }, now);
  });
  return {
    reply: place ? `Anotado: ${PLACES[place].verb} ${PLACES[place].emoji}` : tasks.length ? `Anoté ${tasks.length === 1 ? "1 cosa" : `${tasks.length} cosas`} (sin IA: revisa tiempos y pasos).` : "No entendí qué hay que hacer 🤔",
    tasks,
    updates: [],
    place,
    energy: null,
    learn: [],
    log: [],
  };
}

// ------------------------------------------------------------------ IA

export function buildAgendaPrompt({ text, now = Date.now(), place = null, settings = DEFAULT_SETTINGS, tasks = [], facts = [], auto = [], factor = 1, energyNow = null, chat = [], segments = [], trackerLines = [], journalLines = [] } = {}) {
  const s = { ...DEFAULT_SETTINGS, ...settings };
  const d = new Date(now);
  const fecha = d.toLocaleDateString("es-PE", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const open = tasks.filter(isOpen).slice(0, 40).map((t) => `- id=${t.id} · ${t.emoji} ${t.text} · ${t.scope === "work" ? "trabajo" : "personal"} · ${t.minutes} min · energía ${t.energy}/5 · ${t.needs}${t.due ? ` · vence ${t.due}` : ""}${t.plannedAt ? ` · planeada ${dayKey(t.plannedAt)} ${hm(minOfDay(t.plannedAt))}` : ""}`).join("\n");
  const known = [...facts.filter((f) => f && !f.deleted && f.status === "active").map((f) => `- ${f.text}`), ...auto.map((f) => `- ${f.text}`)].slice(0, 30).join("\n");
  const plan = segments.map((x) => `${hm(x.start)}–${hm(x.end)} ${PLACES[x.place]?.label || x.place}`).join(" · ");
  const skipped = skipStats(tasks, now, 30).recent.slice(0, 6)
    .map((t) => `- ${t.emoji || ""} ${t.text}${t.skippedFrom ? ` (era para ${dayKey(t.skippedFrom)} ${hm(minOfDay(t.skippedFrom))})` : ""}: ${[skipReasonLabel(t.skipReason).replace(/^\S+\s/, ""), t.skipNote].filter(Boolean).join(" — ") || "no dijo por qué"}`)
    .join("\n");
  const recent = chat.slice(-6).map((m) => `${m.role === "user" ? "Usuario" : "Tú"}: ${String(m.text).slice(0, 300)}`).join("\n");
  const system = `Eres el asistente de agenda de MemoryCarl. A la persona le cuesta armar su propio plan ("el ABC"), pero si se lo das hecho, lo cumple. Tu trabajo: entender lo que te cuenta y devolverlo ordenado.

Reglas:
- Habla corto, cálido, en español de Perú, sin regaños ni sermones. Máximo 2 frases en "reply".
- Cada cosa por hacer es una tarea aparte. Estima con realismo:
  · minutes: cuánto toma de verdad (2–480).
  · energy 1–5: 1 = trivial (pagar con el celular), 3 = pide concentración, 5 = muy pesada.
  · needs: "phone" (se hace con el celular, sirve en el bus), "call" (una llamada, sirve caminando), "computer", "home" (solo en casa), "out" (salir a hacer algo), "any".
  · scope: "work" si es del trabajo, si no "personal". Su trabajo es flexible: puede hacer cosas personales ahí.
  · steps: 2 a 4 pasos A-B-C, concretos y chiquitos; el primero tiene que ser ridículamente fácil de empezar. Si sabes el dato que necesita (app, número, lugar), ponlo en el paso.
  · due: "YYYY-MM-DD" solo si dijo una fecha límite ("antes del viernes" → ese viernes). at: "YYYY-MM-DDTHH:MM" solo si dijo una hora exacta.
- Si cuenta dónde está ("voy en el bus", "me bajé", "llegué a casa", "en el trabajo"), pon place: work|bus|walk|home|out.
- Si dice cómo está de energía, pon energy 1–5.
- Si dice que terminó, pospuso o quiere borrar una tarea que existe, usa updates con su id (action: done|drop|postpone|edit). Si dice cuánto le tomó, pon actualMinutes.
- Si cuenta algo del trabajo que ya hizo y no era tarea, regístralo en log (para aprender de su trabajo).
- learn: solo si notas algo NUEVO y útil sobre cómo es o cómo trabaja (máx 1), en una frase corta, en segunda persona ("Ana es tu jefa…"). No repitas lo que ya se sabe. No inventes.
- Usa lo que ya sabes de la persona para estimar mejor.
- Mira lo que decidió NO hacer y por qué: úsalo para proponer mejor (otra hora, pasos más chicos, menos energía). Si ves un patrón claro, puedes anotarlo en learn. Nunca le reproches lo que no hizo.
${factor !== 1 ? `- Ojo: suele demorarse ${factor}× lo que calcula; estima en minutos reales.` : ""}

Responde SOLO JSON, sin texto alrededor:
{"reply":"...","tasks":[{"text":"...","emoji":"💡","scope":"personal","minutes":5,"energy":1,"needs":"phone","due":null,"at":null,"steps":["...","..."]}],"updates":[{"id":"...","action":"done","actualMinutes":null,"at":null,"text":null}],"place":null,"energy":null,"learn":[{"area":"ritmo|trabajo|yo","text":"..."}],"log":[{"text":"...","minutes":60}]}`;
  const user = `Ahora: ${fecha}, ${hm(minOfDay(now))}. ${place ? `Está ${PLACES[place]?.verb || place}.` : ""}${energyNow != null ? ` Energía calculada: ${energyNow}/100.` : ""}
Horario: despierta ${s.wake}, duerme ${s.sleep}; trabajo ${s.workStart}–${s.workEnd} (días ${(s.workDays || []).join(",")}; 0=domingo).${s.dayWork && s.dayWork[dayKey(now)] === false ? " HOY NO TRABAJA (lo dijo en su bitácora)." : s.dayWork && s.dayWork[dayKey(now)] === true && !(s.workDays || []).includes(new Date(now).getDay()) ? " Hoy trabaja aunque no es su día habitual." : ""}
Su día previsto: ${plan || "sin datos"}

Lo que sabes de la persona:
${known || "- (todavía nada)"}

Tareas abiertas:
${open || "- (ninguna)"}
${trackerLines.length ? `\nCosas que sigue varios días (se marcan aparte, no las crees como tareas; usa su hora habitual al proponer horarios):\n${trackerLines.join("\n")}\n` : ""}${skipped ? `\nLo que decidió no hacer hace poco (y por qué):\n${skipped}\n` : ""}${journalLines.length ? `\nSu bitácora (lo que va haciendo y lo que no pudo; tenlo en cuenta para proponer horas y pasos, sin regañar):\n${journalLines.join("\n")}\n` : ""}

Conversación reciente:
${recent || "(nada)"}

Mensaje nuevo: ${text}`;
  return { system, user };
}

function extractJson(raw) {
  if (raw && typeof raw === "object") return raw;
  const s = String(raw || "").replace(/```(?:json)?/gi, "").trim();
  const a = s.indexOf("{");
  const b = s.lastIndexOf("}");
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(s.slice(a, b + 1)); } catch (_e) { return null; }
}

/** Lee la respuesta de la IA. null si no se entiende. */
export function parseAgendaReply(raw, now = Date.now()) {
  const j = extractJson(raw);
  if (!j || typeof j !== "object") return null;
  const tasks = (Array.isArray(j.tasks) ? j.tasks : []).filter((t) => t && String(t.text || "").trim()).slice(0, 10).map((t) => makeTask({ ...t, source: "ai" }, now));
  const updates = (Array.isArray(j.updates) ? j.updates : [])
    .filter((u) => u && u.id && ["done", "drop", "postpone", "edit"].includes(u.action))
    .map((u) => ({ id: String(u.id), action: u.action, actualMinutes: Number(u.actualMinutes) > 0 ? Math.round(Number(u.actualMinutes)) : null, at: u.at && Number.isFinite(Date.parse(u.at)) ? new Date(u.at).toISOString() : null, text: u.text ? String(u.text).slice(0, 160) : null }));
  const learn = (Array.isArray(j.learn) ? j.learn : [])
    .filter((l) => l && String(l.text || "").trim())
    .slice(0, 2)
    .map((l) => ({ area: ["ritmo", "trabajo", "yo"].includes(l.area) ? l.area : "yo", text: String(l.text).trim().slice(0, 200) }));
  const log = (Array.isArray(j.log) ? j.log : []).filter((l) => l && String(l.text || "").trim()).slice(0, 5).map((l) => ({ text: String(l.text).trim().slice(0, 160), minutes: Number(l.minutes) > 0 ? Math.round(Number(l.minutes)) : null }));
  const energy = Number(j.energy);
  return {
    reply: String(j.reply || "").trim().slice(0, 500) || (tasks.length ? "Listo 👌" : "Anotado."),
    tasks,
    updates,
    place: PLACES[j.place] ? j.place : null,
    energy: energy >= 1 && energy <= 5 ? Math.round(energy) : null,
    learn,
    log,
  };
}

/** ¿Ya sabemos algo parecido? (para no proponer dos veces lo mismo) */
export function similarFact(facts = [], text = "") {
  const norm = (x) => String(x).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9ñ ]/g, " ").split(/\s+/).filter((w) => w.length > 3);
  const a = new Set(norm(text));
  if (!a.size) return null;
  for (const f of facts) {
    if (!f || f.deleted) continue;
    const b = norm(f.text);
    const common = b.filter((w) => a.has(w)).length;
    if (common / Math.max(a.size, b.length) >= 0.6) return f;
  }
  return null;
}

/** Une dos listas por id quedándose con el updatedAt más nuevo (para la nube). */
export function mergeById(local = [], cloud = []) {
  const map = new Map();
  for (const x of local) if (x && x.id) map.set(x.id, x);
  let changed = false;
  for (const c of cloud) {
    if (!c || !c.id) continue;
    const l = map.get(c.id);
    if (!l || (c.updatedAt || c.ts || 0) > (l.updatedAt || l.ts || 0)) { map.set(c.id, c); changed = true; }
  }
  return { list: [...map.values()], changed };
}
