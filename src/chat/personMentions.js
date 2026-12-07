/**
 * personMentions.js — Anotar sola cada mención de una persona en el chat (💭).
 *
 * - recordMentions: al enviar un mensaje, se reconoce a quién nombra (por nombre, apodo o
 *   rol único como "mi jefa") y se anota el día con la frase donde aparece. Sin IA.
 * - applyMentionAction: Carl puede cambiar esa frase por un resumen corto ("pensaste en él").
 */

import { loadPeople, findMentions, findUniqueRoleMentions, findPerson, normName, namesOf } from "./peopleDirectory.js";
import { addMention, setMentionSummary, loadMentions, saveMentions, mentionText } from "./mentionStore.js";
import { todayLocalStr } from "./lifeDates.js";

const clip = (s, n) => String(s ?? "").trim().replace(/\s+/g, " ").slice(0, n);

/** La frase del mensaje donde aparece la persona (o el inicio del mensaje). */
export function snippetFor(text, person) {
  const t = String(text || "").replace(/\s+/g, " ").trim();
  if (!t) return "";
  const names = namesOf(person);
  const role = normName(person?.relation || "").split(/[ ,]/)[0];
  const parts = t.split(/(?<=[.!?¡¿\n])\s+/).filter(Boolean);
  const hit = parts.find((s) => {
    const n = ` ${normName(s).replace(/[^a-z0-9ñ]+/g, " ")} `;
    return names.some((k) => n.includes(` ${k} `)) || (role && n.includes(` ${role} `));
  }) || parts[0] || t;
  const s = clip(hit, 110);
  return s.length < clip(hit, 400).length ? `${s.replace(/\s+\S*$/, "")}…` : s;
}

/**
 * Anota hoy una mención por cada persona del directorio que nombra el mensaje.
 * @returns {Array<{ kind: "mention", id: string, personId: string, entityKey: string, name: string, text: string, created: boolean, prev: object|null }>}
 */
export function recordMentions(text, { messageId = "", people = loadPeople(), today = todayLocalStr() } = {}) {
  const t = String(text || "").trim();
  if (!t) return [];
  let found = [];
  try {
    const m = findMentions(t, people);
    found = [...m.known, ...findUniqueRoleMentions(t, people).filter((p) => !m.known.includes(p))];
  } catch (_e) {
    return [];
  }
  if (!found.length) return [];
  const list = loadMentions();
  const out = [];
  for (const p of found.slice(0, 6)) {
    const r = addMention({ personId: p.id, text: snippetFor(t, p), source: "auto", messageId, date: today }, { list });
    if (!r || r.same) continue;
    out.push({ kind: "mention", id: r.mention.id, personId: p.id, entityKey: `person:${p.id}`, name: p.name, text: `${p.name} · ${clip(mentionText(r.mention), 70)}`, created: r.created, prev: r.prev });
  }
  if (out.length) saveMentions(list, { today });
  return out;
}

/** Acción de Carl: { type: "mention", name, what }. */
export function applyMentionAction(a, { today = todayLocalStr(), people = loadPeople() } = {}) {
  const p = findPerson(String(a?.name || ""), people);
  if (!p || !clip(a?.what, 120)) return null;
  const r = setMentionSummary({ personId: p.id, what: a.what, date: today });
  if (!r) return null;
  return { kind: "mention", id: r.mention.id, personId: p.id, entityKey: `person:${p.id}`, name: p.name, text: `${p.name} · ${clip(mentionText(r.mention), 70)}`, created: r.created, prev: r.prev };
}

/** Une lo anotado al enviar con lo que Carl resumió (mismo id → se queda el primero, con su texto nuevo). */
export function mergeMentionSaves(pre = [], saved = []) {
  const list = loadMentions();
  const byId = new Map(list.map((m) => [m.id, m]));
  const fresh = (s) => {
    const m = byId.get(s.id);
    return m ? { ...s, text: `${s.name} · ${clip(mentionText(m), 70)}` } : s;
  };
  const preIds = new Set(pre.map((s) => s.id));
  const rest = (saved || []).filter((s) => !(s.kind === "mention" && preIds.has(s.id)));
  return [...pre.map(fresh), ...rest];
}

export const MENTION_ACTION_PROMPT = `
- { "type": "mention", "name": "Nombre exacto del directorio", "what": "de qué fue, en pocas palabras y en 2.ª persona (máx 80 caracteres): \\"pensaste en él\\", \\"te preocupó su examen\\", \\"hablaste de su cumpleaños\\"" } — por CADA persona del directorio que el usuario nombra en su mensaje (también por rol o con pronombres claros). Es un registro liviano de que habló de ella; no reemplaza a logEvent.`;
