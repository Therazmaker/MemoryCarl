/**
 * mentionStore.js — 💭 Menciones: cada día que el usuario nombra a alguien en el chat.
 *
 * Una mención por persona y día: { id, personId, date, count, bits: [{ m, t, s }], … }
 *   bits = frases cortas de "de qué fue" (m: id del mensaje, t: texto, s: "auto" | "carl").
 * No es lo mismo que la línea de tiempo (📌 momentos): pensar en alguien no es hablar con él.
 *
 * Este módulo no importa el directorio (así el directorio puede leer menciones sin ciclos).
 */

import { stampUpdatedAt, todayLocalStr } from "./lifeDates.js";
import { markAppStateChanged } from "../services/syncOutbox.js";

export const MENTIONS_KEY = "memorycarl_person_mentions_v1";
const MAX_MENTIONS = 1500;
const KEEP_DAYS = 400;
const MAX_BITS = 3;

const clip = (s, n) => String(s ?? "").trim().replace(/\s+/g, " ").slice(0, n);
const dayMs = 86400000;
const toUtc = (d) => { const [y, m, dd] = String(d).split("-").map(Number); return Date.UTC(y, m - 1, dd); };
export const daysFrom = (a, b) => Math.round((toUtc(b) - toUtc(a)) / dayMs);

export function loadMentions() {
  try {
    if (typeof localStorage === "undefined") return [];
    const v = JSON.parse(localStorage.getItem(MENTIONS_KEY) || "[]");
    return Array.isArray(v) ? v.filter((m) => m && m.id && m.personId && m.date) : [];
  } catch (_e) {
    return [];
  }
}

/** Guarda (recortando lo más viejo) y avisa a la sincronización. */
export function saveMentions(list, { today = todayLocalStr() } = {}) {
  try {
    if (typeof localStorage === "undefined") return;
    let out = (list || []).filter((m) => m && m.id);
    out = out.filter((m) => daysFrom(m.date, today) <= KEEP_DAYS);
    if (out.length > MAX_MENTIONS) out = out.sort((a, b) => a.date.localeCompare(b.date)).slice(-MAX_MENTIONS);
    stampUpdatedAt(out, loadMentions());
    localStorage.setItem(MENTIONS_KEY, JSON.stringify(out));
    markAppStateChanged();
    if (typeof window !== "undefined" && typeof window.neurochatPushToSupabase === "function") window.neurochatPushToSupabase(false);
  } catch (e) {
    console.warn("[mentions] No se pudieron guardar:", e);
  }
}

const newId = () => `mn_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

/** Texto para mostrar: las frases del día unidas. */
export function mentionText(m) {
  return (m?.bits || []).map((b) => b.t).filter(Boolean).join(" · ") || "Lo nombraste";
}

/** La mención de hoy de esa persona (o null). */
export function mentionOn(personId, date, list = loadMentions()) {
  return list.find((m) => !m.deleted && m.personId === personId && m.date === date) || null;
}

/**
 * Suma una mención (o una frase más a la de hoy). No guarda si se pasa `list`.
 * @returns {{ mention: object, created: boolean, prev: object|null }|null}
 */
export function addMention({ personId, text = "", source = "auto", messageId = "", date = todayLocalStr() } = {}, opts = {}) {
  if (!personId) return null;
  const list = opts.list || loadMentions();
  const t = clip(text, 120);
  let m = mentionOn(personId, date, list);
  if (m) {
    if (messageId && (m.msgIds || []).includes(messageId) && source === "auto") return { mention: m, created: false, prev: null, same: true };
    const prev = { count: m.count, bits: [...(m.bits || [])], msgIds: [...(m.msgIds || [])] };
    m.count = (Number(m.count) || 1) + 1;
    if (t && !(m.bits || []).some((b) => b.t.toLowerCase() === t.toLowerCase())) m.bits = [...(m.bits || []), { m: messageId, t, s: source }].slice(-MAX_BITS);
    if (messageId) m.msgIds = [...(m.msgIds || []), messageId].slice(-8);
    m.updatedAt = new Date().toISOString();
    if (!opts.list) saveMentions(list);
    return { mention: m, created: false, prev };
  }
  m = { id: newId(), personId, date, count: 1, bits: t ? [{ m: messageId, t, s: source }] : [], ...(messageId ? { msgIds: [messageId] } : {}), createdAt: new Date().toISOString() };
  list.push(m);
  if (!opts.list) saveMentions(list);
  return { mention: m, created: true, prev: null };
}

/**
 * Carl pone la frase de "de qué fue" a la mención de hoy: reemplaza la frase automática de
 * este mensaje (la última "auto") o la suma. Si no había mención hoy, la crea.
 */
export function setMentionSummary({ personId, what = "", messageId = "", date = todayLocalStr() } = {}, opts = {}) {
  const t = clip(what, 120);
  if (!personId || t.length < 3) return null;
  const list = opts.list || loadMentions();
  const m = mentionOn(personId, date, list);
  if (!m) return addMention({ personId, text: t, source: "carl", messageId, date }, opts);
  const bits = [...(m.bits || [])];
  let i = messageId ? bits.findIndex((b) => b.m === messageId) : -1;
  if (i < 0) for (let k = bits.length - 1; k >= 0; k--) if (bits[k].s === "auto") { i = k; break; }
  const prev = { count: m.count, bits: [...bits], msgIds: [...(m.msgIds || [])] };
  if (i >= 0) bits[i] = { m: bits[i].m || messageId, t, s: "carl" };
  else if (!bits.some((b) => b.t.toLowerCase() === t.toLowerCase())) bits.push({ m: messageId, t, s: "carl" });
  m.bits = bits.slice(-MAX_BITS);
  m.updatedAt = new Date().toISOString();
  if (!opts.list) saveMentions(list);
  return { mention: m, created: false, prev };
}

/** Borra una mención (queda marcada para que la nube no la devuelva). */
export function deleteMention(id) {
  const list = loadMentions();
  const m = list.find((x) => x.id === id);
  if (!m) return false;
  m.deleted = true;
  m.updatedAt = new Date().toISOString();
  saveMentions(list);
  return true;
}

/** Deja una mención como estaba antes (para "Deshacer"). */
export function restoreMention(id, prev) {
  const list = loadMentions();
  const m = list.find((x) => x.id === id);
  if (!m || !prev) return false;
  m.count = prev.count;
  m.bits = prev.bits;
  m.msgIds = prev.msgIds;
  m.updatedAt = new Date().toISOString();
  saveMentions(list);
  return true;
}

export function updateMention(id, patch = {}) {
  const list = loadMentions();
  const m = list.find((x) => x.id === id);
  if (!m) return null;
  Object.assign(m, patch, { updatedAt: new Date().toISOString() });
  saveMentions(list);
  return m;
}

/* ─────────── Consultas ─────────── */

/** Menciones de una persona, de la más reciente a la más vieja. */
export function mentionsFor(personId, list = loadMentions()) {
  return list.filter((m) => !m.deleted && m.personId === personId).sort((a, b) => b.date.localeCompare(a.date));
}

/** Última fecha en que se nombró a cada persona: { [personId]: "YYYY-MM-DD" }. */
export function lastMentionByPerson(list = loadMentions()) {
  const out = {};
  for (const m of list) {
    if (m.deleted) continue;
    if (!out[m.personId] || m.date > out[m.personId]) out[m.personId] = m.date;
  }
  return out;
}

/** Cuántas veces se la nombró en los últimos `days` días (hoy incluido). */
export function mentionCount(personId, { days = 7, today = todayLocalStr(), list = loadMentions() } = {}) {
  return list.filter((m) => !m.deleted && m.personId === personId && daysFrom(m.date, today) >= 0 && daysFrom(m.date, today) < days)
    .reduce((s, m) => s + (Number(m.count) || 1), 0);
}

/** Veces por semana en las últimas `weeks` semanas (de la más vieja a la más nueva). */
export function weeklyMentionCounts(personId, { weeks = 8, today = todayLocalStr(), list = loadMentions() } = {}) {
  const out = Array(weeks).fill(0);
  for (const m of list) {
    if (m.deleted || m.personId !== personId) continue;
    const d = daysFrom(m.date, today);
    if (d < 0) continue;
    const w = Math.floor(d / 7);
    if (w < weeks) out[weeks - 1 - w] += Number(m.count) || 1;
  }
  return out;
}

/** "hoy", "ayer", "4 dic". */
export function mentionDayLabel(date, today = todayLocalStr()) {
  const d = daysFrom(date, today);
  if (d === 0) return "hoy";
  if (d === 1) return "ayer";
  const [, mo, dd] = date.split("-").map(Number);
  return `${dd} ${["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"][mo - 1]}`;
}

/** Línea para Carl con las últimas menciones (30 días) de alguien, o "". */
export function recentMentionsLine(person, { today = todayLocalStr(), list = loadMentions(), max = 4 } = {}) {
  if (!person?.id) return "";
  const recent = mentionsFor(person.id, list).filter((m) => daysFrom(m.date, today) <= 30).slice(0, max);
  if (!recent.length) return "";
  const n7 = mentionCount(person.id, { days: 7, today, list });
  return `- Últimas veces que te habló de ${person.name}: ${recent.map((m) => `${mentionDayLabel(m.date, today)} (${clip(mentionText(m), 90)})`).join("; ")}${n7 >= 3 ? `. Lo ha nombrado ${n7} veces esta semana` : ""}.`;
}

/* ─────────── Sincronización y fusiones ─────────── */

/** Une las menciones locales con las de la nube (por id; gana la más reciente). */
export function mergeMentions(local = [], cloud = []) {
  const map = new Map((local || []).filter((m) => m?.id).map((m) => [m.id, m]));
  let changed = false;
  for (const c of cloud || []) {
    if (!c?.id || !c.personId) continue;
    const l = map.get(c.id);
    if (!l || String(c.updatedAt || "") > String(l.updatedAt || "")) {
      map.set(c.id, c);
      changed = true;
    }
  }
  return { list: [...map.values()], changed };
}

/**
 * Pasa las menciones de una persona fusionada a la que quedó (y junta las del mismo día).
 * @returns {{ list: Array, changed: boolean }}
 */
export function reconcileMergedPeopleInMentions(list = [], people = []) {
  const byId = new Map((people || []).map((p) => [p.id, p]));
  const target = (id) => {
    let cur = byId.get(id);
    const seen = new Set();
    while (cur && cur.deleted && cur.mergedInto && !seen.has(cur.id)) { seen.add(cur.id); cur = byId.get(cur.mergedInto); }
    return cur && !cur.deleted ? cur.id : null;
  };
  let changed = false;
  const out = (list || []).map((m) => ({ ...m }));
  for (const m of out) {
    if (m.deleted) continue;
    const p = byId.get(m.personId);
    if (!p?.deleted || !p.mergedInto) continue;
    const to = target(m.personId);
    if (!to) continue;
    const same = out.find((x) => x !== m && !x.deleted && x.personId === to && x.date === m.date);
    const now = new Date().toISOString();
    if (same) {
      same.count = (Number(same.count) || 1) + (Number(m.count) || 1);
      same.bits = [...(same.bits || []), ...(m.bits || [])].filter((b, i, a) => a.findIndex((x) => x.t === b.t) === i).slice(-MAX_BITS);
      same.updatedAt = now;
      m.deleted = true;
    } else m.personId = to;
    m.updatedAt = now;
    changed = true;
  }
  return { list: out, changed };
}
