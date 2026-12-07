/**
 * personStory.js — 📝 Contar algo que pasó con una persona.
 *
 * Dos formas:
 *  - 💬 Contarlo: charla corta. Carl pregunta poquito (qué pasó → en qué quedó → cómo te
 *    sentiste) y va proponiendo qué anotar.
 *  - 📋 Pegar el chat: se pega una conversación (WhatsApp, etc.) y Carl propone momentos
 *    con fecha. El chat pegado se manda a la IA para leerlo, pero NO se guarda.
 *
 * Carl propone el tema de fondo de cada momento (🔁) y junta lo parecido con los temas que
 * esa persona ya tiene. Nada se guarda desde aquí: el usuario revisa y confirma.
 *
 * Motor: el mismo de ✨ Sugerir hitos (Claude Haiku → Gemini → Ollama).
 */

import { resolveAiEngine, callEngine, NO_AI_MESSAGE } from "./entityLogAi.js";
import { profileForPrompt } from "./personInterview.js";
import { LOG_KINDS } from "./entityLog.js";

export const MAX_STORY_ANSWERS = 3;    // después de 3 respuestas, Carl cierra sin preguntar
export const MAX_PASTE_CHARS = 12_000;
const TIMEOUT_MS = 45_000;
const THINKING_TIMEOUT_MS = 75_000;
export const NO_AI_STORY = "Para que Carl te ayude a contarlo, configura Claude, Gemini u Ollama en ⚙︎ Ajustes. Mientras tanto puedes usar ＋ Anotar.";

const clip = (s, n) => String(s ?? "").trim().replace(/\s+/g, " ").slice(0, n);
const isDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ""));

/** La primera pregunta (local, sin IA). */
export const storyOpening = (name) => `¿Qué pasó con ${name}? Cuéntamelo como te salga, aunque sea corto.`;

/* ─────────── Chat pegado ─────────── */

const MSG_RE = /^\s*\[?(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})[,\s]+\d{1,2}:\d{2}/;

/** Recorta un chat pegado (se queda con lo último) y cuenta los mensajes que reconoce. */
export function preparePaste(text, { max = MAX_PASTE_CHARS } = {}) {
  let t = String(text || "").replace(/\r\n?/g, "\n").replace(/[‎‏‪-‮]/g, "").trim();
  const clipped = t.length > max;
  if (clipped) {
    t = t.slice(-max);
    const nl = t.indexOf("\n");
    if (nl > 0 && nl < 400) t = t.slice(nl + 1);
  }
  const lines = t.split("\n");
  const dated = lines.filter((l) => MSG_RE.test(l));
  const messages = dated.length || lines.filter((l) => l.trim()).length;
  return { text: t, messages, clipped, dated: dated.length > 0 };
}

/* ─────────── Prompt ─────────── */

function themesForPrompt(stats = []) {
  if (!stats.length) return "(todavía ninguno)";
  return stats.map((s) => `- ${s.theme.icon} ${s.theme.label}: ${s.total} vez/veces en total, ${s.recent} en los últimos 30 días, último ${s.last}${s.open ? `, ${s.open} abierto` : ""}`).join("\n");
}

function itemsForPrompt(items = []) {
  const live = (items || []).filter((i) => !i.off);
  if (!live.length) return "(nada todavía)";
  return JSON.stringify(live.map(({ kind, what, meaning, date, direction, reviewAt, theme }) => ({ kind, what, ...(meaning ? { meaning } : {}), date, ...(direction ? { direction } : {}), ...(reviewAt ? { reviewAt } : {}), ...(theme ? { theme } : {}) })));
}

/**
 * Prompt de un turno.
 * turns: [{ role: "carl"|"me", text }] · paste: texto del chat (solo la vez que se lee) ·
 * items: lo propuesto hasta ahora · themes: themeStats de la persona.
 */
export function buildStoryPrompt({ person, turns = [], paste = "", items = [], themes = [], entries = [], today = "", final = false } = {}) {
  const convo = (turns || []).slice(-12).map((t) => `${t.role === "carl" ? "CARL" : "USUARIO"}: ${clip(t.text, 900)}`).join("\n");
  const names = [person?.name, ...(person?.aliases || [])].filter(Boolean).join(", ");
  const kinds = Object.entries(LOG_KINDS).map(([k, v]) => `${k} (${v.label})`).join(", ");
  return `Eres Carl, el compañero de confianza del usuario (español, trato de "tú", cálido, directo y con humor ligero). El usuario te está contando algo que pasó con ${person?.name}, para que quede en su línea de tiempo y tú lo entiendas mejor después. Le cuesta sentarse a escribir, así que todo debe ser corto y fácil.${today ? `\nHoy es ${today}.` : ""}

LO QUE YA SABES DE ${String(person?.name || "").toUpperCase()}:
${profileForPrompt(person, { entries })}

TEMAS QUE YA SE REPITEN CON ${String(person?.name || "").toUpperCase()}:
${themesForPrompt(themes)}

${paste ? `CHAT PEGADO (lo pegó el usuario; los mensajes de ${names} son de esa persona y los demás son del usuario; lee las fechas de los mensajes):
"""
${paste}
"""
` : ""}${convo ? `LA CHARLA HASTA AHORA:\n${convo}\n` : ""}
LO QUE YA PROPUSISTE ANOTAR:
${itemsForPrompt(items)}

QUÉ HACER:
${paste
    ? "- Lee el chat y propone los momentos que valga la pena recordar (máx 4): qué pasó, qué quedó pendiente o prometido, conflictos. Nada de charla trivial. En \"say\" di en una frase cuántos mensajes leíste y de qué fecha (ej. \"Leí 6 mensajes del 7 dic. Esto es lo que entendí:\") y luego pregunta, opcional, cómo se quedó el usuario con eso."
    : final
      ? "- Esta fue la ÚLTIMA respuesta. NO hagas otra pregunta. En \"say\" cierra en una frase con algo concreto y amable (sin sermones)."
      : "- Reacciona en pocas palabras (algo genuino y específico, sin frases de terapeuta) y haz UNA pregunta corta para completar lo que falte, en este orden: qué pasó → en qué quedó (¿resuelto, pendiente, quedó tenso, quedaron en algo?) → cómo se sintió el usuario. Si ya lo dijo, no lo vuelvas a preguntar; si ya está todo, no preguntes nada y pon \"done\": true."}
- Si el tema ya salió antes (está en TEMAS QUE YA SE REPITEN), dilo con naturalidad ("otra vez ese tema…"), sin dramatizar.
- "quick": de 0 a 4 respuestas rápidas cortas (máx 24 caracteres, con emoji) cuando la pregunta tenga opciones naturales (ej. "✅ Resuelto", "⏸ Sigue pendiente", "⚡ Quedó tenso", "🤝 Quedamos en algo"); si no, [].
- Nunca juzgues a ${person?.name} ni al usuario. Máximo 2 frases cortas en "say".

QUÉ ANOTAR ("items"): devuelve la lista COMPLETA y actualizada (incluye lo que ya propusiste, corregido con lo nuevo; no lo dupliques). Máx 4. Cada uno:
{"kind":"${Object.keys(LOG_KINDS).join("|")}","what":"qué pasó en 1 frase, en 1.ª persona del usuario o neutra (máx 140 caracteres)","meaning":"cómo se sintió o qué piensa el usuario, con sus palabras (opcional, solo si lo dijo)","date":"YYYY-MM-DD (no futura; hoy si no se sabe)","direction":"to_me|from_me|mutual (solo favor o promesa)","reviewAt":"YYYY-MM-DD (opcional, solo promesa o vigilar: cuándo revisar; puede ser futura)","theme":"tema de fondo en 2-4 palabras","themeIcon":"1 emoji (solo si el tema es nuevo)"}
- Tipos: ${kinds}. Lo que quedó pendiente o prometido es "promesa" (o "vigilar" si es algo a tener en cuenta); una discusión es "conflicto".
- "theme": si se parece a un tema que ya existe, usa EXACTAMENTE ese nombre (así se juntan); si no, propone uno nuevo, general y reutilizable (ej. "Dinero y responsabilidades", "Tareas de la casa", "Su familia"), no algo de un solo día.
- Solo lo que dijo el usuario o está en el chat. Nunca inventes.

Devuelve SOLO JSON válido, sin texto alrededor:
{"say":"…","quick":["…"],"items":[…],"done":false}`;
}

/* ─────────── Respuesta ─────────── */

function extractJson(raw) {
  const t = String(raw || "").replace(/```(?:json)?/gi, "").trim();
  try { return JSON.parse(t); } catch (_e) {}
  const a = t.indexOf("{");
  const b = t.lastIndexOf("}");
  if (a >= 0 && b > a) {
    try { return JSON.parse(t.slice(a, b + 1)); } catch (_e) {}
  }
  return null;
}

/** Normaliza un momento propuesto; null si no sirve. */
export function cleanStoryItem(it, { today = "" } = {}) {
  if (!it || typeof it !== "object") return null;
  const what = clip(it.what, 160);
  if (what.length < 4) return null;
  const kind = LOG_KINDS[String(it.kind || "").toLowerCase()] ? String(it.kind).toLowerCase() : "hecho";
  let date = isDate(it.date) ? it.date : today;
  if (today && date > today) date = today;
  const out = { kind, what, date };
  const meaning = clip(it.meaning, 200);
  if (meaning.length >= 3) out.meaning = meaning;
  if ((kind === "favor" || kind === "promesa") && ["to_me", "from_me", "mutual"].includes(it.direction)) out.direction = it.direction;
  if (LOG_KINDS[kind].open && isDate(it.reviewAt) && (!today || it.reviewAt >= today)) out.reviewAt = it.reviewAt;
  const theme = clip(it.theme, 48);
  if (theme.length >= 2) {
    out.theme = theme;
    const icon = clip(it.themeIcon, 4);
    if (icon) out.themeIcon = icon;
  }
  return out;
}

/** Valida la respuesta de la IA. Nunca lanza. */
export function parseStoryReply(raw, { today = "" } = {}) {
  const j = extractJson(raw) || {};
  const say = clip(j.say || j.reply || j.question || "", 500);
  const quick = (Array.isArray(j.quick) ? j.quick : []).map((q) => clip(q, 30)).filter(Boolean).slice(0, 4);
  const items = [];
  const seen = new Set();
  for (const it of Array.isArray(j.items) ? j.items : []) {
    const c = cleanStoryItem(it, { today });
    if (!c) continue;
    const k = c.what.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    items.push(c);
    if (items.length >= 4) break;
  }
  return { say, quick, items, done: j.done === true, hasItems: Array.isArray(j.items) };
}

/**
 * Une la lista nueva de la IA con la que está en pantalla: lo que el usuario quitó (✕) o
 * cambió de tema a mano se respeta si el momento sigue ahí.
 */
export function mergeStoryItems(prev = [], next = []) {
  const key = (i) => String(i.what || "").toLowerCase().replace(/[^a-z0-9ñáéíóú ]+/g, "").slice(0, 40);
  const byKey = new Map((prev || []).map((i) => [key(i), i]));
  const out = (next || []).map((n) => {
    const p = byKey.get(key(n));
    if (!p) return n;
    return { ...n, ...(p.off ? { off: true } : {}), ...(p.themeManual ? { theme: p.theme, themeIcon: p.themeIcon, themeManual: true } : {}) };
  });
  return out;
}

/**
 * Pide el siguiente turno a la IA. Lanza Error con mensaje amigable si no se puede.
 * @returns {Promise<{ say: string, quick: string[], items: Array, done: boolean }>}
 */
export async function askStory({ person, turns = [], paste = "", items = [], themes = [], entries = [], today = "", final = false, fetchFn, engine, timeoutMs } = {}) {
  const eng = engine || resolveAiEngine();
  if (!eng) throw new Error(NO_AI_STORY || NO_AI_MESSAGE);
  const prompt = buildStoryPrompt({ person, turns, paste, items, themes, entries, today, final });
  const thinking = eng.kind === "claude" && /^claude-(opus|sonnet|haiku|fable)-5/.test(eng.model || "");
  const ms = timeoutMs || (thinking ? THINKING_TIMEOUT_MS : TIMEOUT_MS);
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), ms) : null;
  let raw;
  try {
    raw = await callEngine(eng, prompt, fetchFn, controller?.signal, { kind: "story" });
  } catch (err) {
    if (err?.name === "AbortError") throw new Error("Carl tardó demasiado en responder. Prueba otra vez.");
    if (err instanceof TypeError) throw new Error("No hay conexión con la IA. Revisa tu internet.");
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }
  const r = parseStoryReply(raw, { today });
  if (!r.say && !r.items.length) throw new Error("Carl no entendió esta vez. Prueba otra vez o cuéntalo distinto.");
  return r;
}
