/**
 * journalLearn.js — Lo que la 📝 bitácora va aprendiendo (puro, sin DOM)
 * MemoryCarl
 *
 *  - huecos: horas despierto sin nada anotado (para verlos rayados en el gráfico)
 *  - avisos: «llevas 3 h sin anotar», «tenías X a las 19:30, ¿pudiste?», «ayer no anotaste después de…»
 *  - nivel: crece con los días anotados (🌱 → 🏔️), racha y calendario de 14 días
 *  - «💡 Me di cuenta»: patrones con su seguridad (●●○), NUEVO, 👍/👎, y los que aún no puede saber (🔒)
 */

import { dayKey, minOfDay, parseHM, addDays, isOpen, realMinutes, DEFAULT_SETTINGS } from "./agendaEngine.js";
import { liveJournal, writtenJournal, blockStats, shortReason, similarity, PHONE_RE, strip } from "./journalEngine.js";
import { dayActivityIntervals } from "./journalActivity.js";

const DAY_MS = 86400000;
export const GAP_MIN = 180;
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const wakeMin = (s) => parseHM(s?.wake, 420);
const sleepMin = (s) => { const m = parseHM(s?.sleep, 1380); return m < 360 ? 1440 : m; };

/** Minutos del día en que hubo señal de vida: bitácora, energía, tareas hechas, seguimientos. */
export function activityMins(d = {}, key) {
  const out = [];
  for (const e of writtenJournal(d.journal)) if (dayKey(e.ts) === key) out.push(minOfDay(e.ts));
  for (const c of d.checks || []) if (c && dayKey(c.ts) === key) out.push(minOfDay(c.ts));
  for (const t of d.tasks || []) if (t && !t.deleted && t.status === "done" && t.doneAt && dayKey(t.doneAt) === key) out.push(minOfDay(t.doneAt));
  for (const tr of d.trackers || []) if (tr && !tr.deleted) for (const l of tr.logs || []) if (l && !l.deleted && dayKey(l.ts) === key) out.push(minOfDay(l.ts));
  return out.sort((a, b) => a - b);
}

/**
 * Huecos de ≥3 h sin nada anotado, entre que despiertas y que duermes (hoy: hasta ahora).
 * @returns {{ gaps: [{ start, end }], coverage: number (0–1), span: number, entries: number }}
 */
export function dayGaps(d = {}, key, { now = Date.now(), settings = DEFAULT_SETTINGS, minGap = GAP_MIN } = {}) {
  const today = dayKey(now);
  if (key > today) return { gaps: [], coverage: 0, span: 0, entries: 0 };
  const mins = activityMins(d, key);
  const from = Math.min(wakeMin(settings), mins[0] ?? 1440);
  let to = Math.max(sleepMin(settings), mins[mins.length - 1] ?? 0);
  if (key === today) to = Math.min(to, minOfDay(now));
  const span = Math.max(0, to - from);
  if (span <= 0) return { gaps: [], coverage: 0, span: 0, entries: mins.length };
  // Lo que estuviste haciendo (actividades con su duración) también cubre esas horas
  const iv = [...mins.map((m) => [m, m]), ...dayActivityIntervals(d.journal, key, now)]
    .map(([a, b]) => [Math.max(from, a), Math.min(to, b)]).filter(([a, b]) => b >= a).sort((x, y) => x[0] - y[0]);
  const gaps = [];
  let cur = from;
  for (const [a, b] of [...iv, [to, to]]) {
    if (a - cur >= minGap) gaps.push({ start: cur, end: a });
    cur = Math.max(cur, b);
  }
  const missing = gaps.reduce((s, g) => s + (g.end - g.start), 0);
  return { gaps, coverage: Math.max(0, Math.min(1, 1 - missing / span)), span, entries: mins.length };
}

// ---------------------------------------------------------------- avisos

export const GAP_ANSWERS = [
  { id: "work", label: "💼 Trabajando", text: "Estuve trabajando" },
  { id: "phone", label: "📱 Celular", text: "Estuve en el celular" },
  { id: "rest", label: "😴 Descansé", text: "Estuve descansando" },
  { id: "home", label: "🏠 Cosas de la casa", text: "Estuve haciendo cosas de la casa" },
];

const answered = (d, key) => (d.nudges || []).some((n) => n && !n.deleted && n.key === key);

/**
 * Un solo aviso a la vez (o null). Prioridad: tarea sin noticias > hueco de ahora > ayer.
 * Si cerraste un aviso de hueco hace <3 h, no sale otro de hueco.
 * @returns {null | { key, kind: "task"|"gap"|"yesterday", taskId?, text, at?, from? }}
 */
export function pickNudge(d = {}, { now = Date.now(), settings = DEFAULT_SETTINGS, place = null } = {}) {
  const today = dayKey(now);
  const nowMin = minOfDay(now);
  const wake = wakeMin(settings), sleep = sleepMin(settings);
  const journal = liveJournal(d.journal);

  // 1) Tarea de hoy que ya pasó y de la que no dijiste nada
  for (const t of (d.tasks || []).filter((x) => isOpen(x) && x.plannedAt && (x.accepted || x.fixedAt) && dayKey(x.plannedAt) === today)
    .sort((a, b) => Date.parse(a.plannedAt) - Date.parse(b.plannedAt))) {
    const at = Date.parse(t.plannedAt);
    const end = at + realMinutes(t) * 60000;
    if (end > now - 15 * 60000 || now - end > 4 * 3600000) continue;
    const key = `task:${t.id}:${dayKey(at)}`;
    if (answered(d, key)) continue;
    const habitAct = String(t.source || "").startsWith("habit:") ? t.source.slice(6) : null;
    const said = journal.some((e) => e.ts >= at - 30 * 60000 && (e.taskId === t.id || (habitAct && e.act === habitAct) || similarity(e.thing || e.text, t.text) >= 0.5));
    if (said) continue;
    return { key, kind: "task", taskId: t.id, text: t.text, emoji: t.emoji, at: minOfDay(at) };
  }

  // 2) Hueco de ahora: despierto, no en el bus ni caminando, 3 h sin nada
  const recentGapSkip = (d.nudges || []).some((n) => n && !n.deleted && n.key.startsWith("gap:") && n.answer === "skip" && now - n.ts < 3 * 3600000);
  if (nowMin >= wake + 60 && nowMin < sleep && place !== "bus" && place !== "walk" && !recentGapSkip) {
    const mins = [...activityMins(d, today), ...dayActivityIntervals(d.journal, today, now).map((x) => x[1])].filter((m) => m <= nowMin).sort((a, b) => a - b);
    const last = mins.length ? mins[mins.length - 1] : wake;
    if (nowMin - last >= GAP_MIN) {
      const key = `gap:${today}:${last}`;
      if (!answered(d, key)) return { key, kind: "gap", from: last, hours: Math.floor((nowMin - last) / 60), firstOfDay: !mins.length };
    }
  }

  // 3) Por la mañana: ayer dejaste de anotar temprano
  if (nowMin < 12 * 60) {
    const y = addDays(today, -1);
    const mins = activityMins(d, y);
    const key = `yesterday:${y}`;
    if (mins.length && !answered(d, key)) {
      const last = mins[mins.length - 1];
      if (sleep - last >= 4 * 60) return { key, kind: "yesterday", day: y, from: last };
    }
  }
  return null;
}

// ---------------------------------------------------------------- nivel y calendario

export const LEVELS = [
  { n: 1, emoji: "🌱", name: "Recién empiezo", days: 0 },
  { n: 2, emoji: "🌿", name: "Te voy conociendo", days: 3 },
  { n: 3, emoji: "🌳", name: "Ya te conozco algo", days: 7 },
  { n: 4, emoji: "🌲", name: "Te conozco bien", days: 14 },
  { n: 5, emoji: "🏔️", name: "Te conozco de verdad", days: 30 },
];

/** Días anotados (≥3 entradas), entradas, racha y nivel. */
export function learnLevel(list = [], now = Date.now()) {
  const live = writtenJournal(list).filter((e) => e.ts <= now);
  const perDay = {};
  for (const e of live) perDay[dayKey(e.ts)] = (perDay[dayKey(e.ts)] || 0) + 1;
  const days = Object.values(perDay).filter((n) => n >= 3).length;
  let streak = 0;
  let k = dayKey(now);
  if (!perDay[k]) k = addDays(k, -1);
  while (perDay[k]) { streak++; k = addDays(k, -1); }
  let lv = LEVELS[0];
  for (const l of LEVELS) if (days >= l.days) lv = l;
  const next = LEVELS.find((l) => l.n === lv.n + 1) || null;
  const progress = next ? (days - lv.days) / (next.days - lv.days) : 1;
  return { days, entries: live.length, streak, level: lv, next, progress: Math.max(0, Math.min(1, progress)), daysToNext: next ? next.days - days : 0 };
}

/** Últimos 14 días: cuánto anotaste (0–3) y cuánto del día cubriste. */
export function journalCalendar(d = {}, { now = Date.now(), settings = DEFAULT_SETTINGS, days = 14 } = {}) {
  const out = [];
  const today = dayKey(now);
  for (let i = days - 1; i >= 0; i--) {
    const key = addDays(today, -i);
    const n = writtenJournal(d.journal).filter((e) => dayKey(e.ts) === key).length;
    const g = n ? dayGaps(d, key, { now, settings }) : { coverage: 0 };
    out.push({ key, n, coverage: g.coverage, level: !n ? 0 : n < 3 ? 1 : g.coverage < 0.6 ? 2 : 3, today: key === today });
  }
  return out;
}

// ---------------------------------------------------------------- 💡 me di cuenta

const BANDS = [
  { id: "manana", label: "las mañanas", from: 5 * 60, to: 12 * 60 },
  { id: "tarde", label: "las tardes", from: 12 * 60, to: 18 * 60 },
  { id: "noche", label: "las noches", from: 18 * 60, to: 24 * 60 },
];
const DOW = ["domingos", "lunes", "martes", "miércoles", "jueves", "viernes", "sábados"];
export const CATEGORIES = [
  { id: "phone", label: "📱 celular", re: PHONE_RE },
  { id: "work", label: "💼 trabajo", re: /trabaj|oficina|informe|reuni[oó]n|correo|excel|cliente|chamba/i },
  { id: "food", label: "🍽️ comer", re: /com[ií]|comiendo|almuerz|cena|desayun|cocin/i },
  { id: "travel", label: "🚌 viaje", re: /\bbus\b|combi|taxi|camino|viaje|regreso|metro/i },
  { id: "rest", label: "😴 descanso", re: /descans|dorm|siesta|echado|tirado/i },
  { id: "home", label: "🏠 casa", re: /limpi|orden|lav|barr|ropa|platos|casa/i },
];
const catOf = (text) => CATEGORIES.find((c) => c.re.test(strip(text)) || c.re.test(text))?.id || null;
const confOf = (n, [a, b, c] = [3, 6, 10]) => (n >= c ? 3 : n >= b ? 2 : n >= a ? 1 : 0);

/** Lo que aún no puede saber y cuánto falta. */
const LOCKS = {
  "blk-time": "a qué hora te cuesta más",
  "blk-energy": "cómo te frena la energía baja",
  "blk-success": "a qué hora sí te salen las cosas",
  "phone-next": "qué pasa después del celular",
  "start-early": "si te conviene empezar temprano",
  "busy-hours": "en qué se te va cada parte del día",
  "weekday": "qué día de la semana te cuesta más",
  "top-reason": "qué es lo que más te frena",
  "blind-spot": "qué partes del día no me cuentas",
};

/**
 * «💡 Me di cuenta»: [{ id, icon, html, conf 1–3, isNew, vote }] y locked: [{ id, text }].
 * learned = d.learned (para NUEVO y 👍/👎). Los 👎 no se muestran.
 */
export function discoveries(d = {}, { now = Date.now(), settings = DEFAULT_SETTINGS, days = 28 } = {}) {
  const since = now - days * DAY_MS;
  const all = writtenJournal(d.journal).filter((e) => !e.est && e.ts >= since && e.ts <= now);
  const lvl = learnLevel(d.journal, now);
  const found = [];
  const add = (id, icon, html, conf) => { if (conf > 0) found.push({ id, icon, html, conf }); };

  // De los «no pude»
  const st = blockStats(d.journal, d.tasks || [], now, days);
  for (const x of st.insights) if (x.id !== "blk-phone") add(x.id, x.icon, x.html, confOf(x.n));
  if (st.total >= 3 && st.byReason[0] && st.byReason[0].id !== "sin") {
    const r = st.byReason[0];
    if (r.n / st.total >= 0.35) add("top-reason", "🧊", `Lo que más te frena es <b>«${esc(shortReason(r.id).toLowerCase())}»</b> (${r.n} de ${st.total}).`, confOf(st.total));
  }

  // Después del celular / la cama, ¿qué viene?
  const phoneNext = [];
  for (let i = 0; i < all.length - 1; i++) {
    const e = all[i];
    if (!(e.kind === "distracted" || (e.kind === "now" && PHONE_RE.test(e.text)))) continue;
    const nx = all[i + 1];
    if (nx.ts - e.ts > 3 * 3600000) continue;
    phoneNext.push(nx.kind === "blocked");
  }
  if (phoneNext.length >= 3) {
    const b = phoneNext.filter(Boolean).length;
    const r = Math.round((b / phoneNext.length) * 10);
    if (r >= 4) add("phone-next", "📱", `Después de anotar «celular» o «cama», <b>${r} de cada 10</b> veces lo que sigue es un «no pude».`, confOf(phoneNext.length, [3, 5, 9]));
    else if (phoneNext.length >= 5 && r <= 2) add("phone-next", "📱", `Después del celular casi siempre sigues con lo tuyo: solo ${b} de ${phoneNext.length} veces vino un «no pude».`, confOf(phoneNext.length, [3, 5, 9]));
  }

  // Energía cuando sí te sale vs cuando no
  const eDone = all.filter((e) => e.kind === "done" && e.energy).map((e) => e.energy);
  const eBlk = all.filter((e) => e.kind === "blocked" && e.energy).map((e) => e.energy);
  if (eDone.length >= 3 && eBlk.length >= 3) {
    const avg = (xs) => Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10;
    const a = avg(eDone), b = avg(eBlk);
    if (a - b >= 0.8) add("energy-gap", "⚡", `Cuando algo te sale tu energía anda en <b>${a}</b>; cuando no, en <b>${b}</b>. Lo pesado, mejor con la batería arriba.`, confOf(eDone.length + eBlk.length, [6, 10, 16]));
  }

  // ¿Te conviene empezar temprano? (lo que intentas antes vs después de las 19:00)
  const tries = all.filter((e) => e.kind === "done" || e.kind === "blocked");
  const early = tries.filter((e) => minOfDay(e.ts) < 19 * 60), late = tries.filter((e) => minOfDay(e.ts) >= 19 * 60);
  if (early.length >= 3 && late.length >= 3) {
    const pe = early.filter((e) => e.kind === "done").length / early.length;
    const pl = late.filter((e) => e.kind === "done").length / late.length;
    if (Math.abs(pe - pl) >= 0.25) {
      const better = pe > pl;
      add("start-early", "✅", `Lo que intentas ${better ? "antes" : "después"} de las 19:00 te sale <b>${Math.round((better ? pe : pl) * 100)}%</b> de las veces; ${better ? "después" : "antes"}, ${Math.round((better ? pl : pe) * 100)}%.`, confOf(tries.length, [6, 10, 16]));
    }
  }

  // En qué se te va cada parte del día
  for (const band of BANDS) {
    const inBand = all.filter((e) => (e.kind === "now" || e.kind === "distracted") && minOfDay(e.ts) >= band.from && minOfDay(e.ts) < band.to);
    if (inBand.length < 5) continue;
    const cnt = {};
    for (const e of inBand) { const c = e.kind === "distracted" ? "phone" : catOf(e.text); if (c) cnt[c] = (cnt[c] || 0) + 1; }
    const top = Object.entries(cnt).sort((a, b) => b[1] - a[1])[0];
    if (top && top[1] / inBand.length >= 0.4) {
      const cat = CATEGORIES.find((c) => c.id === top[0]);
      add(`busy-${band.id}`, cat.label.split(" ")[0], `En ${band.label} lo que más anotas es <b>${esc(cat.label.split(" ").slice(1).join(" "))}</b> (${top[1]} de ${inBand.length}).`, confOf(inBand.length, [5, 8, 14]));
    }
  }

  // Qué día de la semana te cuesta más
  const blocked = all.filter((e) => e.kind === "blocked");
  if (blocked.length >= 5) {
    const byDow = {};
    for (const e of blocked) { const w = new Date(e.ts).getDay(); byDow[w] = (byDow[w] || 0) + 1; }
    const top = Object.entries(byDow).sort((a, b) => b[1] - a[1])[0];
    if (top[1] >= 3 && top[1] / blocked.length >= 0.35) add("weekday", "📅", `Los <b>${DOW[top[0]]}</b> te cuesta más: ${top[1]} de tus ${blocked.length} «no pude».`, confOf(blocked.length, [5, 8, 12]));
  }

  // Lo que no me cuentas
  if (lvl.days >= 3 && all.length >= 10) {
    const share = BANDS.map((b) => ({ b, n: all.filter((e) => minOfDay(e.ts) >= b.from && minOfDay(e.ts) < b.to).length }));
    const low = share.filter((x) => x.n / all.length < 0.1);
    if (low.length && low.length < BANDS.length) add("blind-spot", "🕳️", `${low.map((x) => x.b.label[0].toUpperCase() + x.b.label.slice(1)).join(" y ")} casi nunca las anotas: ahí no puedo ayudarte todavía.`, 1);
  }

  // NUEVO y votos
  const learned = Object.fromEntries((d.learned || []).filter((x) => x && x.id).map((x) => [x.id, x]));
  const list = found
    .map((x) => {
      const l = learned[x.id];
      return { ...x, vote: l?.vote || 0, isNew: !l || (!l.vote && now - (l.firstSeen || now) < 3 * DAY_MS) };
    })
    .filter((x) => x.vote !== -1)
    .sort((a, b) => (b.isNew - a.isNew) || (b.conf - a.conf));

  const have = new Set(found.map((x) => x.id.replace(/^busy-.*/, "busy-hours")));
  const locked = Object.entries(LOCKS).filter(([id]) => !have.has(id)).slice(0, 3).map(([id, what]) => {
    const needDays = id === "blind-spot" ? 3 : id.startsWith("blk") || id === "top-reason" || id === "weekday" ? 0 : 5;
    const left = Math.max(0, needDays - lvl.days);
    return { id, text: left ? `Con ${left} ${left === 1 ? "día" : "días"} más anotados: ${what}` : id.startsWith("blk") || id === "top-reason" || id === "weekday" ? `Con más «no pude» anotados: ${what}` : `Cuando anotes un poco más: ${what}` };
  });
  return { list, locked, level: lvl };
}

/** Marca como vistos los descubrimientos nuevos (para que NUEVO dure 3 días). */
export function rememberSeen(d, list = [], now = Date.now()) {
  d.learned = d.learned || [];
  let changed = false;
  for (const x of list) {
    if (d.learned.some((l) => l && l.id === x.id)) continue;
    d.learned.push({ id: x.id, firstSeen: now, vote: 0, updatedAt: now });
    changed = true;
  }
  return changed;
}

export function voteLearned(d, id, vote, now = Date.now()) {
  d.learned = d.learned || [];
  let l = d.learned.find((x) => x && x.id === id);
  if (!l) { l = { id, firstSeen: now, vote: 0 }; d.learned.push(l); }
  l.vote = vote > 0 ? 1 : vote < 0 ? -1 : 0;
  l.updatedAt = now;
  return l;
}

export function answerNudge(d, key, answer, now = Date.now()) {
  d.nudges = d.nudges || [];
  d.nudges.push({ id: `nd_${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`, key, ts: now, answer, updatedAt: now });
}

/** Para el asistente: los descubrimientos confirmados o seguros. */
export function learnedPromptLines(d = {}, opts = {}) {
  const { list } = discoveries(d, opts);
  return list.filter((x) => x.vote === 1 || x.conf >= 2).slice(0, 6).map((x) => `- ${x.html.replace(/<[^>]+>/g, "")}`);
}

