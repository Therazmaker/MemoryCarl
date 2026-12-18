/**
 * chatLog.js — ⌨️ Teclado Carl: los últimos mensajes con cada persona (de WhatsApp, Telegram…)
 * MemoryCarl / NeuroChat
 *
 * Van aparte del directorio (para que Personas siga liviano): como mucho 20 por persona, los más
 * viejos se borran solos. Neurochat los usa como contexto cuando nombras a esa persona.
 */

export const CHATLOG_KEY = "memorycarl_chatlog_v1";
export const MAX_CHAT_MESSAGES = 20;

const same = (a, b) => !!a && !!b && !!a.me === !!b.me && String(a.text) === String(b.text);

/**
 * Une lo que ya había con lo que se ve ahora en pantalla, sin repetir: si lo nuevo empieza con
 * el final de lo viejo, solo se suma lo que sigue.
 */
export function mergeMessages(old = [], fresh = [], max = MAX_CHAT_MESSAGES) {
  return mergeCount(old, fresh, max).merged;
}

function mergeCount(old = [], fresh = [], max = MAX_CHAT_MESSAGES) {
  const a = Array.isArray(old) ? old : [];
  const b = (Array.isArray(fresh) ? fresh : []).filter((m) => m && String(m.text || "").trim());
  let overlap = 0;
  for (let k = Math.min(a.length, b.length); k > 0; k--) {
    let ok = true;
    for (let i = 0; i < k; i++) if (!same(a[a.length - k + i], b[i])) { ok = false; break; }
    if (ok) { overlap = k; break; }
  }
  // Si lo nuevo ya estaba entero (volviste a abrir el mismo chat), no cambia nada
  const contained = overlap === 0 && b.length > 0 && a.length >= b.length &&
    a.some((_, start) => start + b.length <= a.length && b.every((m, i) => same(a[start + i], m)));
  const added = contained ? [] : b.slice(overlap);
  const merged = [...a, ...added].map((m) => ({ me: !!m.me, text: String(m.text).slice(0, 500) })).slice(-max);
  return { merged, added: added.length };
}

export function loadChatLog() {
  try {
    if (typeof localStorage === "undefined") return {};
    const v = JSON.parse(localStorage.getItem(CHATLOG_KEY) || "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch (_e) {
    return {};
  }
}

export function saveChatLog(log) {
  try { localStorage.setItem(CHATLOG_KEY, JSON.stringify(log || {})); } catch (_e) {}
}

/** Guarda lo que se vio del chat con esa persona. Devuelve cuántos mensajes nuevos entraron. */
export function addChatMessages(personId, { app = "chat", messages = [], at = new Date().toISOString() } = {}, log = loadChatLog()) {
  if (!personId) return 0;
  const { merged, added } = mergeCount(log[personId]?.messages || [], messages);
  log[personId] = { app, at, messages: merged };
  saveChatLog(log);
  return added;
}

/** Borra los mensajes guardados de una persona. */
export function clearChatMessages(personId) {
  const log = loadChatLog();
  if (!log[personId]) return false;
  delete log[personId];
  saveChatLog(log);
  return true;
}

/** Para el prompt de Neurochat: los últimos mensajes con alguien, en pocas líneas (o ""). */
export function chatLogLine(p, { max = 8, log = loadChatLog() } = {}) {
  const e = p?.id ? log[p.id] : null;
  if (!e || !Array.isArray(e.messages) || !e.messages.length) return "";
  const day = String(e.at || "").slice(0, 10);
  const lines = e.messages.slice(-max).map((m) => `  ${m.me ? "Yo" : p.name}: ${String(m.text).replace(/\s+/g, " ").slice(0, 200)}`);
  return `- Lo último que hablaron por ${e.app || "chat"}${day ? ` (${day})` : ""}:\n${lines.join("\n")}`;
}
