/**
 * journalEngine.js — 📝 Bitácora de Mi Día (puro, sin DOM)
 * MemoryCarl
 *
 * Escribes lo que vas haciendo durante el día ("viendo TikTok en la cama", "empecé el informe",
 * "no pude lavarme el cabello"). Cada entrada queda con su hora, dónde estabas, tu última energía
 * y lo que hacías justo antes. Con los «no pude…» y sus motivos se ven los patrones:
 * qué te frena, qué se te traba, a qué hora y cuándo sí te sale.
 *
 * Entrada: { id, ts, text, kind, thing?, reasons[], note?, place?, energy?, prev?: { text, kind, min }, taskId?, updatedAt, deleted? }
 *   kind: "now" (lo que estoy haciendo) | "start" | "done" | "blocked" (no pude) | "distracted"
 */

import { uid, dayKey, minOfDay, hm, placeAtTs, isOpen } from "./agendaEngine.js";

const DAY_MS = 86400000;
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export const KINDS = {
  now: { emoji: "", label: "Haciendo" },
  start: { emoji: "▶", label: "Empecé" },
  done: { emoji: "✓", label: "Terminé" },
  blocked: { emoji: "😩", label: "No pude" },
  distracted: { emoji: "📱", label: "Me distraje" },
  off: { emoji: "🏖️", label: "Hoy no trabajo" },
};

/** Lo que frena (pensado para el TDA). */
export const BLOCK_REASONS = [
  { id: "congele", label: "🧊 Me congelé / no arrancaba" },
  { id: "energia", label: "🪫 Sin energía" },
  { id: "empezar", label: "🧩 No sabía por dónde empezar" },
  { id: "abrumo", label: "😵 Me abrumó / pereza enorme" },
  { id: "distraje", label: "📱 Me distraje" },
  { id: "olvido", label: "🫥 Se me olvidó" },
  { id: "tiempo", label: "⏰ No me dio el tiempo" },
  { id: "animo", label: "😔 Ánimo bajo" },
  { id: "incomodo", label: "🥶 Algo incómodo (frío, agua…)" },
  { id: "otro", label: "✏️ Otra cosa" },
];
export const blockReasonLabel = (id) => BLOCK_REASONS.find((r) => r.id === id)?.label || "";
/** "🧊 Me congelé / no arrancaba" → "Me congelé" */
export const shortReason = (id) => blockReasonLabel(id).replace(/^\S+\s/, "").split(" / ")[0];

/** Atajos para escribir menos: prellenan la caja. */
export const QUICK = [
  { kind: "blocked", prefix: "No pude " },
  { kind: "distracted", prefix: "Me distraje " },
];

const BLOCKED_RE = /^(?:hoy\s+|otra vez\s+|de nuevo\s+)?no\s+(?:pude|puedo|he\s+podido|logr[eé]|logro|consegu[ií]|consigo|me\s+anim[eé]|alcanc[eé])(?=[\s.,:;!]|$)(?:\s+a(?=\s))?\s*/i;
const START_RE = /^(?:empec[eé]|empezando|empiezo|comenc[eé]|arranqu[eé]|arrancando)(?=[\s.,:;!]|$)(?:\s+(?:a|con)(?=\s))?\s*/i;
const DONE_RE = /^(?:termin[eé]|acab[eé]|listo|lista|ya\s+(?:termin[eé]|acab[eé]))(?=[\s.,:;!]|$)(?:\s+(?:de|con)(?=\s))?\s*[:,.-]?\s*/i;
const DISTRACT_RE = /^(?:me\s+distraje|me\s+fui\s+por\s+las\s+ramas|distra[ií]d[oa])(?=[\s.,:;!]|$)(?:\s+(?:con|en|viendo)(?=\s))?\s*/i;
const PHONE_RE = /celular|tel[eé]fono|tiktok|instagram|insta\b|youtube|reels?\b|redes|facebook|twitter|whatsapp|netflix|serie|cama|echad|acostad|juego|jugando|scroll/i;

const strip = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const STOP = new Set(["el", "la", "los", "las", "un", "una", "de", "del", "a", "al", "y", "en", "con", "mi", "mis", "me", "lo", "que", "por", "para", "se", "su", "hoy", "ya", "otra", "vez"]);
const tokens = (s) => strip(s).replace(/[^a-z0-9ñ\s]/g, " ").split(/\s+/).filter((w) => w.length > 1 && !STOP.has(w))
  // "lavarme" ~ "lavar", "cabello" ~ "cabellos"
  .map((w) => w.replace(/(me|te|se|lo|la|le)$/, (m, _x, i) => (i >= 4 ? "" : m)).replace(/s$/, ""));

/** Qué tipo de entrada es y "la cosa" (sin el "no pude…"). */
export function detectKind(text) {
  const t = String(text || "").trim();
  for (const [kind, re] of [["blocked", BLOCKED_RE], ["distracted", DISTRACT_RE], ["start", START_RE], ["done", DONE_RE]]) {
    const m = re.exec(t);
    if (m) return { kind, thing: t.slice(m[0].length).replace(/[.!…]+$/, "").trim() };
  }
  return { kind: "now", thing: t.replace(/[.!…]+$/, "") };
}

/** Clave para juntar "lavarme el cabello" con "Lavar el cabello". */
export const thingKey = (s) => tokens(s).sort().join(" ");

/** ¿Se parece a una tarea? (la mitad de sus palabras o más) */
export function similarity(a, b) {
  const A = new Set(tokens(a)), B = new Set(tokens(b));
  if (!A.size || !B.size) return 0;
  let n = 0;
  for (const w of A) if (B.has(w)) n++;
  return n / Math.min(A.size, B.size);
}

/** La tarea de hoy (pendiente) que nombra esta entrada, si hay una clara. */
export function matchTask(thing, tasks = [], now = Date.now()) {
  if (!thing) return null;
  const today = dayKey(now);
  let best = null, bestS = 0;
  for (const t of tasks) {
    if (!isOpen(t)) continue;
    if (t.plannedAt && dayKey(t.plannedAt) !== today) continue;
    const s = similarity(thing, t.text);
    if (s > bestS) { best = t; bestS = s; }
  }
  return bestS >= 0.5 ? best : null;
}

/** Lo vivo (sin borrados), en orden de hora. */
export const liveJournal = (list = []) => list.filter((e) => e && !e.deleted).sort((a, b) => a.ts - b.ts);

/** Lo que escribiste tú (sin lo que puso sola la card de sueño): para medir cuánto anotas. */
export const writtenJournal = (list = []) => liveJournal(list).filter((e) => e.source !== "sleep");

/**
 * Crea una entrada con su contexto: lugar, última energía (≤3 h) y lo de antes (≤4 h).
 * @param {{ text, kind?, ts? }} raw
 * @param {{ places?, checks?, journal?, tasks? }} d
 */
export function makeEntry(raw = {}, d = {}, now = Date.now()) {
  const text = String(raw.text || "").trim().replace(/\s+/g, " ").slice(0, 300);
  if (!text) return null;
  const ts = Number(raw.ts) || now;
  const det = detectKind(text);
  const kind = KINDS[raw.kind] && raw.kind !== "now" ? raw.kind : det.kind;
  const thing = (raw.kind && raw.kind !== det.kind ? text : det.thing) || text;
  const e = { id: uid("jr"), ts, text, kind, thing: thing.slice(0, 160), reasons: [], updatedAt: now };
  const place = placeAtTs(d.places || [], ts);
  if (place) e.place = place;
  const ck = (d.checks || []).filter((c) => c && c.ts <= ts && ts - c.ts <= 3 * 3600000).sort((a, b) => b.ts - a.ts)[0];
  if (ck) e.energy = ck.level;
  const prev = liveJournal(d.journal).filter((x) => x.ts < ts && ts - x.ts <= 4 * 3600000).pop();
  if (prev) e.prev = { text: prev.text.slice(0, 120), kind: prev.kind, min: Math.round((ts - prev.ts) / 60000) };
  if (kind === "distracted") e.reasons = ["distraje"];
  const t = matchTask(e.thing, d.tasks || [], ts);
  if (t) e.taskId = t.id;
  return e;
}

/** Guarda los motivos y la nota de un «no pude». */
export function setReasons(e, reasons = [], note = "", now = Date.now()) {
  if (!e) return null;
  e.reasons = [...new Set((reasons || []).filter((r) => BLOCK_REASONS.some((x) => x.id === r)))];
  const n = String(note || "").trim().replace(/\s+/g, " ").slice(0, 300);
  if (n) e.note = n; else delete e.note;
  e.updatedAt = now;
  return e;
}

export const entriesOn = (list, key) => liveJournal(list).filter((e) => dayKey(e.ts) === key);

/** La línea de contexto de una entrada: "🏠 en casa · energía 2 · venías de: 📱 Viendo TikTok (1 h 40)". */
export { PHONE_RE, tokens, strip };

export function contextBits(e, places = {}) {
  const bits = [];
  if (e.place && places[e.place]) bits.push(`${places[e.place].emoji} ${places[e.place].verb || places[e.place].label}`);
  if (e.energy) bits.push(`energía ${e.energy}`);
  if (e.prev && e.kind === "blocked") bits.push(`antes: ${e.prev.text.slice(0, 40)}${e.prev.min >= 10 ? ` (${e.prev.min >= 60 ? `${Math.floor(e.prev.min / 60)} h${e.prev.min % 60 ? ` ${e.prev.min % 60}` : ""}` : `${e.prev.min} min`})` : ""}`);
  return bits;
}

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : null; };
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/**
 * 😩 Lo que te frena (últimos `days` días).
 * @returns {{ total, byReason: [{id,label,n}], things: [{key,label,n}], insights: [{icon,html}], suggest: { label, thing, min } | null }}
 */
export function blockStats(list = [], tasks = [], now = Date.now(), days = 28) {
  const since = now - days * DAY_MS;
  const all = liveJournal(list).filter((e) => e.ts >= since && e.ts <= now);
  const blocked = all.filter((e) => e.kind === "blocked");
  const total = blocked.length;
  const counts = {};
  for (const e of blocked) for (const r of e.reasons?.length ? e.reasons : ["sin"]) counts[r] = (counts[r] || 0) + 1;
  const byReason = Object.entries(counts).filter(([id]) => id !== "sin").map(([id, n]) => ({ id, label: blockReasonLabel(id), n })).sort((a, b) => b.n - a.n);
  if (counts.sin) byReason.push({ id: "sin", label: "Sin motivo", n: counts.sin });

  // Lo que se traba: agrupado por la cosa (o la tarea a la que está unido)
  const taskText = (id) => tasks.find((t) => t && t.id === id)?.text;
  const groups = {};
  for (const e of blocked) {
    const label = taskText(e.taskId) || e.thing || e.text;
    const key = thingKey(label) || label;
    const g = (groups[key] ||= { key, label: cap(label), n: 0, mins: [] });
    g.n++;
    g.mins.push(minOfDay(e.ts));
  }
  const things = Object.values(groups).sort((a, b) => b.n - a.n).slice(0, 5);

  const insights = [];
  if (total >= 3) {
    const late = blocked.filter((e) => minOfDay(e.ts) >= 20 * 60 || minOfDay(e.ts) < 4 * 60);
    if (late.length / total >= 0.5) {
      const home = late.filter((e) => e.place === "home").length;
      insights.push({ id: "blk-time", n: total, icon: "🌙", html: `${late.length} de ${total} pasan <b>después de las 20:00</b>${home >= late.length / 2 ? ", ya en casa" : ""}.` });
    } else {
      const med = median(blocked.map((e) => minOfDay(e.ts)));
      const near = blocked.filter((e) => Math.abs(minOfDay(e.ts) - med) <= 90).length;
      if (near / total >= 0.6) insights.push({ id: "blk-time", n: total, icon: "🕑", html: `${near} de ${total} pasan cerca de las <b>${hm(Math.round(med / 30) * 30)}</b>.` });
    }
    const low = blocked.filter((e) => e.energy && e.energy <= 2);
    if (low.length >= 3) {
      const rc = {};
      for (const e of low) for (const r of e.reasons || []) rc[r] = (rc[r] || 0) + 1;
      const top = Object.entries(rc).sort((a, b) => b[1] - a[1])[0];
      insights.push({ id: "blk-energy", n: low.length, icon: "🪫", html: top && top[1] >= low.length / 2
        ? `Cuando marcas energía <b>2 o menos</b>, casi siempre es «${shortReason(top[0]).toLowerCase()}».`
        : `${low.length} de ${total} pasan con la energía en <b>2 o menos</b>.` });
    }
    const phone = blocked.filter((e) => e.prev && (e.prev.kind === "distracted" || PHONE_RE.test(e.prev.text)));
    if (phone.length >= 2) insights.push({ id: "blk-phone", n: phone.length, icon: "📱", html: `Antes de ${phone.length} de ellas escribiste algo del celular o la cama.` });
  }

  // Cuándo sí te sale lo que más se traba: hechos (bitácora o tareas) de la misma cosa
  let suggest = null;
  const topThing = things.find((g) => g.n >= 2);
  if (topThing) {
    const doneMins = [
      ...all.filter((e) => e.kind === "done" && thingKey(e.thing || e.text) === topThing.key).map((e) => minOfDay(e.ts)),
      ...tasks.filter((t) => t && !t.deleted && t.status === "done" && t.doneAt >= since && thingKey(t.text) === topThing.key).map((t) => minOfDay(t.doneAt)),
    ];
    const bMed = median(topThing.mins);
    const dMed = median(doneMins);
    if (doneMins.length >= 2 && Math.abs(bMed - dMed) >= 90) {
      const before = dMed < bMed;
      const lim = before ? Math.max(...doneMins) : Math.min(...doneMins);
      const edge = before ? Math.ceil((lim + 1) / 60) * 60 : Math.floor(lim / 60) * 60;
      const hits = doneMins.length;
      insights.push({ id: "blk-success", n: doneMins.length + topThing.n, icon: "✅", html: `${esc(topThing.label)} sí te salió <b>${hits} ${hits === 1 ? "vez" : "veces"}</b> cuando lo hiciste ${before ? "antes" : "después"} de las ${hm(edge)}.` });
      suggest = { thing: topThing.label, min: Math.round(dMed / 15) * 15 };
      suggest.label = `💡 Probar: ${topThing.label.toLowerCase()} a las ${hm(suggest.min)}`;
    }
  }
  return { total, byReason, things, insights, suggest };
}

/** Para el asistente: lo de hoy y lo que más se traba (texto corto). */
export function journalPromptLines(list = [], tasks = [], now = Date.now()) {
  const today = entriesOn(list, dayKey(now)).slice(-12)
    .map((e) => `- ${hm(minOfDay(e.ts))} ${KINDS[e.kind]?.label || ""}: ${e.thing || e.text}${e.reasons?.length ? ` (frenó: ${e.reasons.map(shortReason).join(", ")})` : ""}${e.note ? ` — "${e.note}"` : ""}${e.energy ? ` [energía ${e.energy}]` : ""}`);
  const st = blockStats(list, tasks, now, 28);
  const lines = [];
  if (today.length) lines.push("Bitácora de hoy (lo que fue escribiendo):", ...today);
  if (st.total) {
    lines.push(`En 4 semanas escribió ${st.total} veces «no pude…». Motivos: ${st.byReason.map((r) => `${r.id === "sin" ? "sin motivo" : shortReason(r.id).toLowerCase()} ${r.n}`).join(", ")}.`);
    if (st.things.length) lines.push(`Lo que más se le traba: ${st.things.slice(0, 3).map((g) => `${g.label} (${g.n})`).join(", ")}.`);
  }
  return lines;
}
