/**
 * personProfile.js — Lo que hace útil a 👥 Personas (sin pintar nada):
 *  - Ritmo de contacto: cada cuánto quiere el usuario saber de alguien y cuánto hace que no.
 *  - ✨ Hoy con tu gente: fechas, gente que espera noticias, pendientes vencidos y deudas.
 *  - 🧠 Cuánto conoce Carl a una persona, por capas (lo que guía la entrevista).
 *  - Gustos / ideas de regalo y "lo que Carl sabe" (hechos que salen de la entrevista).
 */

import { loadPeople, savePeople, closenessOf, upcomingKeyDates, inDaysLabel, normName, PEOPLE_CIRCLES, CLOSENESS_LEVELS } from "./peopleDirectory.js";
import { addLogEntry, deleteLogEntry, entriesFor, isOpenEntry, lastActivityByPerson, reviewStatus, daysBetween, loadLog } from "./entityLog.js";
import { todayLocalStr } from "./lifeDates.js";
import { personDebtSummary } from "./personDebts.js";
import { loadMentions, mentionCount, updateMention, mentionText } from "./mentionStore.js";

/* ─────────── Ritmo de contacto ─────────── */

/** Opciones de ritmo (días; 0 = libre). */
export const CADENCE_OPTIONS = [
  [7, "Semana"],
  [14, "2 sem"],
  [30, "Mes"],
  [90, "3 meses"],
  [0, "Libre"],
];

export const CONTACT_CHANNELS = {
  chat: { icon: "💬", label: "Chat", verb: "por chat" },
  llamada: { icon: "📞", label: "Llamada", verb: "por llamada" },
  persona: { icon: "☕", label: "En persona", verb: "en persona" },
};

/** Ritmo por defecto según cercanía: núcleo 2 semanas, frecuente 1 mes, lejana libre. */
export function defaultCadence(p) {
  const c = closenessOf(p);
  return c === 3 ? 14 : c === 2 ? 30 : 0;
}

/** Ritmo efectivo (el que eligió el usuario o el de su cercanía). */
export function cadenceOf(p) {
  const n = Number(p?.cadenceDays);
  return Number.isFinite(n) && p?.cadenceDays != null && CADENCE_OPTIONS.some(([d]) => d === n) ? n : defaultCadence(p);
}

export function cadenceLabel(days) {
  if (!days) return "libre";
  if (days === 7) return "cada semana";
  if (days === 14) return "cada 2 semanas";
  if (days === 30) return "cada mes";
  if (days === 90) return "cada 3 meses";
  return `cada ${days} días`;
}

export function cadenceShort(days) {
  return CADENCE_OPTIONS.find(([d]) => d === days)?.[1] || (days ? `${days} d` : "Libre");
}

/** "hoy", "ayer", "hace 5 d". */
export function agoShort(days) {
  if (days == null) return "sin registro";
  if (days <= 0) return "hoy";
  if (days === 1) return "ayer";
  return `hace ${days} d`;
}

/**
 * Cómo va el contacto con alguien.
 * @returns {{ days: number|null, last: string|null, cadence: number, level: "ok"|"warn"|"bad"|"none", label: string }}
 */
export function contactStatus(p, lastAct = {}, today = todayLocalStr()) {
  const last = lastAct?.[p?.id] || null;
  const cadence = cadenceOf(p);
  const days = last ? Math.max(0, daysBetween(last, today)) : null;
  let level = "none";
  if (days != null) {
    if (!cadence) level = days <= 14 ? "ok" : "none";
    else if (days >= cadence) level = "bad";
    else if (days >= Math.round(cadence * 0.7)) level = "warn";
    else level = "ok";
  }
  const label = level === "bad" ? `💤 ${days} d` : agoShort(days);
  return { days, last, cadence, level, label };
}

/** Anota "Hablamos" en la línea de la persona (y, si se elige, guarda su ritmo). */
export function logContact(personId, { channel = "chat", note = "", cadenceDays, today = todayLocalStr() } = {}) {
  const people = loadPeople();
  const p = people.find((x) => x.id === personId && !x.deleted);
  if (!p) return null;
  if (cadenceDays !== undefined) setCadence(personId, cadenceDays);
  const ch = CONTACT_CHANNELS[channel] || CONTACT_CHANNELS.chat;
  const extra = String(note || "").trim().replace(/\s+/g, " ").slice(0, 220);
  return addLogEntry({ entity: { type: "person", personId: p.id, name: p.name }, date: today, what: `Hablamos ${ch.verb}${extra ? `: ${extra}` : ""}`, kind: "hecho", source: "user" }, { today });
}

export function undoContact(entryId) {
  return deleteLogEntry(entryId);
}

/** Guarda el ritmo (null = volver al de su cercanía). */
export function setCadence(personId, days) {
  const list = loadPeople();
  const p = list.find((x) => x.id === personId);
  if (!p) return null;
  const n = days == null || days === "" ? null : Number(days);
  if (n == null || !CADENCE_OPTIONS.some(([d]) => d === n)) delete p.cadenceDays;
  else p.cadenceDays = n;
  savePeople(list);
  return p;
}

/* ─────────── Gustos y hechos ─────────── */

const clip = (s, n) => String(s ?? "").trim().replace(/\s+/g, " ").slice(0, n);
const MAX_LIKES = 12;
const MAX_FACTS = 30;
export const FACT_LAYERS = ["basico", "historia", "importa", "cuidado"];

const newFactId = () => `pf_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

export function addLike(personId, text) {
  const t = clip(text, 80);
  if (t.length < 2) return null;
  const list = loadPeople();
  const p = list.find((x) => x.id === personId);
  if (!p) return null;
  const likes = Array.isArray(p.likes) ? p.likes : [];
  if (!likes.some((l) => normName(l) === normName(t))) likes.push(t);
  p.likes = likes.slice(-MAX_LIKES);
  savePeople(list);
  return p;
}

export function removeLike(personId, index) {
  const list = loadPeople();
  const p = list.find((x) => x.id === personId);
  if (!p || !Array.isArray(p.likes)) return null;
  p.likes.splice(Number(index), 1);
  if (!p.likes.length) delete p.likes;
  savePeople(list);
  return p;
}

export function removeFact(personId, factId) {
  const list = loadPeople();
  const p = list.find((x) => x.id === personId);
  if (!p || !Array.isArray(p.facts)) return null;
  p.facts = p.facts.filter((f) => f.id !== factId);
  if (!p.facts.length) delete p.facts;
  savePeople(list);
  return p;
}

/* ─────────── 🧠 Cuánto lo conoce Carl ─────────── */

export const KNOW_LAYERS = {
  basico: { icon: "🧩", label: "Lo básico" },
  historia: { icon: "📖", label: "Su historia contigo" },
  importa: { icon: "💛", label: "Qué le importa" },
  cuidado: { icon: "🧭", label: "Cómo cuidar la relación" },
};

const hasBirthday = (p) => (p.keyDates || []).some((k) => /cumple/i.test(k.label || ""));
const factsIn = (p, layer) => (p.facts || []).filter((f) => f.layer === layer).length;

/**
 * Qué tan completo está cada tema de una persona (0..1) y el total en %.
 * @returns {{ total: number, layers: Record<string, { score: number, state: "done"|"partial"|"empty" }>, next: string }}
 */
export function knowledgeOf(p, logList = loadLog()) {
  if (!p) return { total: 0, layers: {}, next: "basico" };
  const entries = entriesFor(`person:${p.id}`, logList).length;
  const likes = (p.likes || []).length;
  const raw = {
    basico: ([!!String(p.relation || "").trim(), !!p.circle, p.closeness != null, hasBirthday(p)].filter(Boolean).length + Math.min(factsIn(p, "basico"), 1)) / 4,
    historia: (factsIn(p, "historia") + Math.min(entries, 4) * 0.5) / 3,
    importa: (Math.min(likes, 2) + factsIn(p, "importa")) / 3,
    cuidado: (factsIn(p, "cuidado") + (p.cadenceDays != null ? 1 : 0) + (p.note ? 1 : 0)) / 3,
  };
  const layers = {};
  let sum = 0;
  for (const k of FACT_LAYERS) {
    const score = Math.max(0, Math.min(1, raw[k]));
    sum += score;
    layers[k] = { score, state: score >= 0.999 ? "done" : score > 0 ? "partial" : "empty" };
  }
  const next = FACT_LAYERS.find((k) => layers[k].state !== "done") || "libre";
  return { total: Math.round((sum / FACT_LAYERS.length) * 100), layers, next };
}

/* ─────────── Lo que sale de la entrevista ─────────── */

const DATE_RE = /^(?:(\d{4})-)?(\d{2})-(\d{2})$/;

/**
 * Aplica a una persona (objeto, sin guardar) lo que Carl anotó en la entrevista.
 * Devuelve las entradas de bitácora que hay que crear aparte (vigilar / promesa).
 */
export function applyFindingsTo(p, findings = [], { today = todayLocalStr(), via = "" } = {}) {
  const logs = [];
  for (const f of findings || []) {
    if (!f || f.off) continue;
    const text = clip(f.text, 200);
    switch (f.type) {
      case "relation":
        if (text && !String(p.relation || "").trim()) p.relation = clip(f.value || text, 300);
        else if (text) addFact(p, "basico", text, today, via);
        break;
      case "circle":
        if (PEOPLE_CIRCLES[f.value]) p.circle = f.value;
        break;
      case "closeness":
        if ([1, 2, 3].includes(Number(f.value))) p.closeness = Number(f.value);
        break;
      case "alias": {
        const a = clip(f.value || text, 40);
        const known = [p.name, ...(p.aliases || [])].map(normName);
        if (a && !known.includes(normName(a))) p.aliases = [...(p.aliases || []), a].slice(0, 8);
        break;
      }
      case "date": {
        const m = String(f.date || "").match(DATE_RE);
        if (!m) break;
        const label = clip(f.label, 40) || "Cumpleaños";
        const dates = p.keyDates || [];
        if (!dates.some((d) => d.date === f.date || (normName(d.label) === normName(label) && d.date.slice(-5) === f.date.slice(-5)))) {
          // Si ya hay un cumpleaños sin año y ahora llega con año, se reemplaza
          const i = dates.findIndex((d) => normName(d.label) === normName(label) && d.date.slice(-5) === f.date.slice(-5));
          if (i >= 0) dates[i] = { ...dates[i], date: f.date };
          else if (dates.length < 5) dates.push({ label, date: f.date, repeat: f.repeat === "once" ? "once" : "yearly" });
          p.keyDates = dates;
        }
        break;
      }
      case "like": {
        if (!text) break;
        const likes = p.likes || [];
        if (!likes.some((l) => normName(l) === normName(text))) likes.push(clip(text, 80));
        p.likes = likes.slice(-MAX_LIKES);
        break;
      }
      case "fact":
        if (text) addFact(p, FACT_LAYERS.includes(f.layer) ? f.layer : "historia", text, today, via);
        break;
      case "vigilar":
      case "promesa":
        if (text) logs.push({ kind: f.type, what: text });
        break;
      default:
        break;
    }
  }
  return { person: p, logs };
}

function addFact(p, layer, text, today, via = "") {
  const facts = p.facts || [];
  if (facts.some((x) => normName(x.text) === normName(text))) return;
  // via: de dónde salió ("teclado" = lo que hablaron por chat); sin via, de la entrevista
  facts.push({ id: newFactId(), layer, text: clip(text, 200), date: today, ...(via ? { via } : {}) });
  p.facts = facts.slice(-MAX_FACTS);
}

/** Guarda lo de la entrevista en el directorio y la línea de tiempo. */
export function saveInterviewFindings(personId, findings = [], { layer = "", answers = 0, today = todayLocalStr() } = {}) {
  const list = loadPeople();
  const p = list.find((x) => x.id === personId && !x.deleted);
  if (!p) return null;
  const { logs } = applyFindingsTo(p, findings, { today });
  const sessions = Array.isArray(p.interviews) ? p.interviews : [];
  sessions.push({ date: today, layer, answers, found: (findings || []).filter((f) => f && !f.off).length });
  p.interviews = sessions.slice(-20);
  savePeople(list);
  const saved = [];
  for (const l of logs) {
    const e = addLogEntry({ entity: { type: "person", personId: p.id, name: p.name }, date: today, what: l.what, kind: l.kind, source: "user" }, { today });
    if (e) saved.push(e);
  }
  return { person: p, logEntries: saved };
}

/* ─────────── 💭 Menciones ─────────── */

/**
 * ¿Piensa mucho en alguien y no hablan? 3+ menciones en 7 días y 7+ días sin registro.
 * @returns {{ count: number, days: number|null, text: string }|null}
 */
export function mentionNudge(p, { lastAct = null, today = todayLocalStr(), mentions = loadMentions(), logList = null } = {}) {
  if (!p?.id) return null;
  const count = mentionCount(p.id, { days: 7, today, list: mentions });
  if (count < 3) return null;
  const act = lastAct || lastActivityByPerson(logList || loadLog());
  const last = act[p.id] || null;
  const days = last ? Math.max(0, daysBetween(last, today)) : null;
  if (days != null && days < 7) return null;
  return { count, days, text: `Lo has nombrado ${count} veces esta semana${days != null ? ` y hace ${days} días que no hablan` : " y no hay registro de que hayan hablado"}. ¿Le escribes hoy?` };
}

/** Pasa una mención a 📌 momento de su línea de tiempo. */
export function mentionToMoment(mention, { today = todayLocalStr() } = {}) {
  const p = loadPeople().find((x) => x.id === mention?.personId && !x.deleted);
  if (!p || mention.momentId) return null;
  const what = mentionText(mention).replace(/…$/, "");
  const e = addLogEntry({ entity: { type: "person", personId: p.id, name: p.name }, date: mention.date, what, kind: "hecho", source: "user" }, { today });
  if (e) updateMention(mention.id, { momentId: e.id });
  return e;
}

/* ─────────── ✨ Hoy con tu gente ─────────── */

/**
 * Lo que merece atención hoy, en orden: fechas, pendientes vencidos, gente que espera
 * noticias tuyas y deudas.
 * @returns {Array<{ kind: "date"|"due"|"cadence"|"debt", icon: string, personId: string, name: string, title: string, sub: string, entryId?: string }>}
 */
export function peopleAttention({ people = loadPeople(), logList = loadLog(), today = todayLocalStr(), debtFn = personDebtSummary, limit = 6 } = {}) {
  const live = people.filter((p) => !p.deleted);
  const byId = new Map(live.map((p) => [p.id, p]));
  const out = [];

  let up = [];
  try { up = upcomingKeyDates(live, today, 7); } catch (_) { up = []; }
  for (const u of up) {
    const likes = (u.person.likes || []).slice(0, 3);
    const isBday = /cumple/i.test(u.label || "");
    out.push({
      kind: "date", icon: isBday ? "🎂" : /aniversario|boda/i.test(u.label || "") ? "💍" : "📅",
      personId: u.person.id, name: u.person.name,
      title: isBday ? `cumple ${inDaysLabel(u).replace(/\s*\(.*\)$/, "")}${u.years ? ` (${u.years})` : ""}` : `${u.label} ${inDaysLabel(u).replace(/\s*\(.*\)$/, "")}`,
      sub: likes.length ? `Ideas: ${likes.join(", ")}` : (isBday ? "Sin ideas de regalo todavía" : inDaysLabel(u)),
    });
  }

  for (const e of logList || []) {
    if (!isOpenEntry(e) || e.entityType !== "person") continue;
    const rs = reviewStatus(e, today);
    if (!rs || (rs.state !== "due" && rs.state !== "today")) continue;
    const p = byId.get(String(e.entityKey || "").slice(7));
    if (!p) continue;
    out.push({ kind: "due", icon: e.kind === "promesa" ? "🗣" : "👀", personId: p.id, name: p.name, entryId: e.id, title: `${e.kind === "promesa" ? "promesa" : "pendiente"} ${rs.state === "today" ? "vence hoy" : "vencida"}`, sub: `“${clip(e.what, 70)}”` });
  }

  const act = lastActivityByPerson(logList);
  let mentions = [];
  try { mentions = loadMentions(); } catch (_) { mentions = []; }
  const thinking = new Set();
  for (const p of live) {
    const n = mentionNudge(p, { lastAct: act, today, mentions });
    if (!n) continue;
    thinking.add(p.id);
    out.push({ kind: "thinking", icon: "💭", personId: p.id, name: p.name, title: `· lo nombraste ${n.count} veces esta semana`, sub: n.days != null ? `hace ${n.days} días que no hablan` : "sin registro de que hayan hablado" });
  }
  const waiting = live
    .map((p) => ({ p, st: contactStatus(p, act, today) }))
    .filter((x) => x.st.level === "bad" && !thinking.has(x.p.id))
    .sort((a, b) => closenessOf(b.p) - closenessOf(a.p) || (b.st.days - b.st.cadence) - (a.st.days - a.st.cadence));
  for (const { p, st } of waiting) {
    out.push({ kind: "cadence", icon: "💤", personId: p.id, name: p.name, title: `${st.days} días sin noticias`, sub: `${CLOSENESS_LEVELS[closenessOf(p)]} · querías ${cadenceLabel(st.cadence)}` });
  }

  for (const p of live) {
    let d = null;
    try { d = debtFn ? debtFn(p) : null; } catch (_) { d = null; }
    if (!d) continue;
    const since = d.openedAt ? Math.max(0, daysBetween(d.openedAt, today)) : null;
    out.push({ kind: "debt", icon: "💰", personId: p.id, name: p.name, title: d.label, sub: since != null ? `desde hace ${since >= 14 ? `${Math.round(since / 7)} semanas` : `${since} días`}` : "según Finanzas" });
  }

  return out.slice(0, limit);
}
