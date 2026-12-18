/**
 * chatNotes.js — ⌨️ Teclado Carl → 👥 Personas
 * MemoryCarl / NeuroChat
 *
 * Lo que llega del teclado por el buzón de la APK:
 *  - chat_note: lo que hablaste con alguien de tus Personas. Los datos clave que sacó la IA van a
 *    su ficha (sin pisar lo que escribiste a mano), los últimos mensajes van aparte (chatLog) y
 *    queda anotado que hablaron ese día. Si la persona no está en Personas, no se guarda nada.
 *  - person_new: alguien nuevo que dijiste que sí querías registrar desde el teclado.
 */

import { loadPeople, savePeople, findPerson, upsertPerson } from "./peopleDirectory.js";
import { applyFindingsTo, logContact } from "./personProfile.js";
import { addLogEntry, lastActivityByPerson, loadLog } from "./entityLog.js";
import { addChatMessages } from "./chatLog.js";
import { todayLocalStr } from "./lifeDates.js";

/**
 * Aplica una nota del teclado.
 * @returns {{ person: object, facts: number, messages: number } | null} null si no es nadie de Personas
 */
export function applyChatNote(data = {}, { today = todayLocalStr(), at = new Date().toISOString() } = {}) {
  const list = loadPeople();
  const live = list.filter((p) => !p.deleted);
  const p = (data.personId && live.find((x) => x.id === data.personId)) || findPerson(data.title || "", live);
  if (!p) return null;
  const app = String(data.app || "chat");
  const findings = Array.isArray(data.findings) ? data.findings : [];
  const factsBefore = (p.facts || []).length + (p.likes || []).length + (p.keyDates || []).length;
  const { logs } = applyFindingsTo(p, findings, { today, via: "teclado" });
  const factsAfter = (p.facts || []).length + (p.likes || []).length + (p.keyDates || []).length;
  savePeople(list);
  const added = addChatMessages(p.id, { app, messages: data.messages || [], at });
  // Hablaron hoy (una vez por día, para el ritmo de contacto)
  try {
    if (added > 0 && lastActivityByPerson(loadLog())[p.id] !== today) logContact(p.id, { channel: "chat", note: app, today });
  } catch (_e) {}
  for (const l of logs) {
    try {
      addLogEntry({ entity: { type: "person", personId: p.id, name: p.name }, date: today, what: l.what, kind: l.kind, source: "ai" }, { today });
    } catch (_e) {}
  }
  return { person: p, facts: Math.max(0, factsAfter - factsBefore), messages: added };
}

/** Registra a alguien nuevo desde el teclado (José dijo que sí). El nombre del chat queda de apodo. */
export function applyPersonNew(data = {}) {
  const name = String(data.name || "").trim();
  if (name.length < 2) return null;
  const alias = String(data.alias || "").trim();
  return upsertPerson({ name, aliases: alias && alias !== name ? [alias] : [], relation: data.relation || "", source: "user" });
}
