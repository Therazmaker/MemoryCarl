/**
 * entityLogAi.js — ✨ Sugerir hitos: una IA lee las memorias, el Diario y los días donde
 * aparece una persona (o cosa) y propone entradas para su línea de tiempo.
 *
 * Nunca guarda nada: devuelve borradores que el usuario revisa en entityLog-ui.js.
 * Motor: Claude Haiku → si no hay Claude, Gemini → si no, Ollama.
 */

import { resolveGeminiModel } from "../ai/geminiModels.js";
import { getClaudeSettings, isClaudeConfigured } from "../services/claudeClient.js";
import { claudeCallParams, claudeReplyText } from "../services/claudeModels.js";
import { getGeminiPremiumSettings, isGeminiPremiumConfigured } from "../services/geminiPremiumClient.js";
import { getOllamaSettings, isOllamaConfigured } from "../services/ollamaClient.js";
import { recordUsage } from "../services/tokenUsage.js";
// Después de los servicios: así el ciclo entityLog ↔ sincronización ya está resuelto al cargar
import { LOG_KINDS, normalizeKind, normalizeDirection } from "./entityLog.js";

export const AI_SUGGEST_MODEL = "claude-haiku-5-5";
export const AI_SUGGEST_TIMEOUT_MS = 25_000;
// Los modelos que piensan necesitan algo más de tiempo
const THINKING_TIMEOUT_MS = 60_000;
const MAX_SOURCES = 20;
const MAX_ITEMS = 10;
const MAX_SOURCE_CHARS = 700;

const ANTHROPIC_API_URL = "https://api.anthropic.com/v1/messages";
const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";
const OLLAMA_CLOUD_BASE = "https://ollama.com";

export const NO_AI_MESSAGE = "Para sugerir hitos, configura Claude, Gemini u Ollama en ⚙︎ Ajustes.";

const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || "")) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
const clip = (s, n) => String(s ?? "").trim().replace(/\s+/g, " ").slice(0, n);
const sourceDate = (m) => (/^\d{4}-\d{2}-\d{2}/.test(String(m?.date || "")) ? String(m.date).slice(0, 10) : "");

/** Qué motor usaría ahora (o null si no hay ninguna IA configurada). */
export function resolveAiEngine() {
  try {
    if (isClaudeConfigured()) return { kind: "claude", label: "Claude Haiku", apiKey: getClaudeSettings().apiKey.trim(), model: AI_SUGGEST_MODEL };
  } catch (_e) {}
  try {
    if (isGeminiPremiumConfigured()) {
      const s = getGeminiPremiumSettings();
      return { kind: "gemini", label: "Gemini", apiKey: s.apiKey.trim(), model: resolveGeminiModel(s.model) };
    }
  } catch (_e) {}
  try {
    if (isOllamaConfigured()) {
      const s = getOllamaSettings();
      return { kind: "ollama", label: "Ollama", apiKey: s.apiKey.trim(), model: s.model || "gpt-oss:120b", baseUrl: (s.baseUrl || OLLAMA_CLOUD_BASE).replace(/\/+$/, "") };
    }
  } catch (_e) {}
  return null;
}

export function isAnyAiConfigured() {
  return !!resolveAiEngine();
}

const SOURCE_LABEL = { diario: "Diario", dia: "Resumen del día", memoria: "Memoria" };

function sourceKind(m) {
  if (m?.source === "diario" || String(m?.id || "").startsWith("jr_")) return "diario";
  if (m?.source === "dia" || String(m?.id || "").startsWith("dia_")) return "dia";
  return "memoria";
}

/**
 * Prompt para extraer hitos. Incluye lo que ya está en la línea (para no repetirlo) y
 * hasta 20 fuentes, sin pasar de maxChars.
 */
export function buildExtractionPrompt({ entityName = "", entityType = "person", relation = "", existingEntries = [], sources = [], maxChars = 8000, today = "" } = {}) {
  const who = entityType === "person" ? `la persona "${entityName}"${relation ? ` (${relation})` : ""}` : `"${entityName}"`;
  const head = `Eres un asistente que ordena la memoria personal de un usuario. Lee sus notas y propone hitos para la línea de tiempo de ${who}.${today ? ` Hoy es ${today}.` : ""}

Devuelve SOLO JSON válido, sin texto alrededor:
{ "items": [ { "date": "YYYY-MM-DD o null", "what": "hecho concreto en 1 frase (máx 240 caracteres)", "meaning": "solo si el USUARIO escribió qué pensó o temió; si no, \\"\\"", "kind": "hecho|favor|conflicto|promesa|vigilar", "direction": "to_me|from_me|mutual|null", "sourceMemoryId": "id exacto de la fuente" } ] }

REGLAS (obligatorias):
- Solo hechos que estén escritos en las fuentes. No inventes eventos, personas ni fechas.
- "date": la fecha del hecho si la fuente la dice o se deduce sin duda; si no, usa la fecha de la fuente; si tampoco hay, null.
- "meaning": solo lo que el usuario expresó que pensó, sintió o temió, con sus palabras. Nunca tu opinión ni un juicio sobre nadie.
- "kind": favor (alguien hizo algo por otro), conflicto (discusión, roce), promesa (alguien se comprometió a algo), vigilar (el usuario teme que algo tenga consecuencias), hecho (lo demás).
- "direction" solo en favor o promesa: to_me = esa persona hacia el usuario; from_me = el usuario hacia ella; mutual = ambos.
- Omite la charla trivial y lo que ya está en la línea (abajo). No repitas el mismo hecho dos veces.
- Máximo ${MAX_ITEMS} ítems. Si no hay nada que valga la pena, devuelve { "items": [] }.
- Escribe en español y en primera persona del usuario ("Me ayudó…", "Le presté…").`;

  const existing = (existingEntries || []).slice(0, 30).map((e) => `- ${e.date} · ${LOG_KINDS[e.kind]?.label || e.kind}: ${clip(e.what, 160)}`);
  const existingBlock = `\n\nYA ESTÁ EN SU LÍNEA (no lo repitas):\n${existing.length ? existing.join("\n") : "(nada todavía)"}`;

  let budget = Math.max(500, maxChars - head.length - existingBlock.length - 60);
  const parts = [];
  for (const m of (sources || []).slice(0, MAX_SOURCES)) {
    if (!m?.id) continue;
    const text = clip(`${m.title && sourceKind(m) === "memoria" ? `${m.title}. ` : ""}${m.text || ""}`, MAX_SOURCE_CHARS);
    if (!text) continue;
    const block = `[id: ${m.id}] (${SOURCE_LABEL[sourceKind(m)]}${sourceDate(m) ? `, ${sourceDate(m)}` : ", sin fecha"})\n${text}`;
    if (block.length + 2 > budget) {
      if (budget > 200) parts.push(block.slice(0, budget - 2));
      break;
    }
    parts.push(block);
    budget -= block.length + 2;
  }
  return `${head}${existingBlock}\n\nFUENTES:\n${parts.length ? parts.join("\n\n") : "(ninguna)"}`;
}

/** Saca el JSON de la respuesta aunque venga con ```json o texto alrededor. */
function extractJson(raw) {
  const t = String(raw || "").replace(/```(?:json)?/gi, "").trim();
  try { return JSON.parse(t); } catch (_e) {}
  const a = t.indexOf("{");
  const b = t.lastIndexOf("}");
  if (a >= 0 && b > a) {
    try { return JSON.parse(t.slice(a, b + 1)); } catch (_e) {}
  }
  const c = t.indexOf("[");
  const d = t.lastIndexOf("]");
  if (c >= 0 && d > c) {
    try { return { items: JSON.parse(t.slice(c, d + 1)) }; } catch (_e) {}
  }
  return null;
}

/**
 * Valida y normaliza la respuesta de la IA. Nunca lanza: lo inválido se descarta.
 * @returns {Array<{ date: string|null, what: string, meaning: string, kind: string, direction?: string, sourceMemoryId?: string }>}
 */
export function parseExtractionReply(rawText, validSourceIds = []) {
  const parsed = extractJson(rawText);
  const items = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.items) ? parsed.items : [];
  const valid = new Set((validSourceIds || []).map(String));
  const out = [];
  const seen = new Set();
  for (const it of items) {
    if (!it || typeof it !== "object") continue;
    const what = clip(it.what, 240);
    if (what.length < 3) continue;
    const key = what.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const kind = normalizeKind(it.kind);
    const dir = normalizeDirection(it.direction);
    const src = it.sourceMemoryId != null && valid.has(String(it.sourceMemoryId)) ? String(it.sourceMemoryId) : undefined;
    out.push({
      date: isDate(it.date) ? it.date : null,
      what,
      meaning: clip(it.meaning, 240),
      kind,
      ...(dir && (kind === "favor" || kind === "promesa") ? { direction: dir } : {}),
      ...(src ? { sourceMemoryId: src } : {}),
    });
    if (out.length >= MAX_ITEMS) break;
  }
  return out;
}

export async function callEngine(engine, prompt, fetchFn, signal, { kind = "otro" } = {}) {
  const doFetch = fetchFn || ((...a) => fetch(...a));
  if (engine.kind === "claude") {
    const params = claudeCallParams(engine.model, { maxTokens: 2000, effort: "low" });
    const res = await doFetch(ANTHROPIC_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": engine.apiKey,
        "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true",
      },
      body: JSON.stringify({ model: engine.model, ...params.body, messages: [{ role: "user", content: prompt }] }),
      signal,
    });
    if (!res.ok) throw new Error(await httpError(res, "Claude"));
    const data = await res.json();
    recordUsage({ kind, model: data?.model || engine.model, usage: data?.usage });
    return claudeReplyText(data);
  }
  if (engine.kind === "gemini") {
    const url = `${GEMINI_API_BASE}/${encodeURIComponent(engine.model)}:generateContent?key=${encodeURIComponent(engine.apiKey)}`;
    const res = await doFetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0.2, maxOutputTokens: 2048, responseMimeType: "application/json" } }),
      signal,
    });
    if (!res.ok) throw new Error(await httpError(res, "Gemini"));
    const json = await res.json();
    recordUsage({ kind, model: engine.model, usage: json?.usageMetadata });
    return (json?.candidates?.[0]?.content?.parts || []).map((p) => p?.text || "").join("");
  }
  const res = await doFetch(`${engine.baseUrl || OLLAMA_CLOUD_BASE}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${engine.apiKey}` },
    body: JSON.stringify({ model: engine.model, messages: [{ role: "user", content: prompt }], stream: false, format: "json", options: { temperature: 0.2, num_predict: 2048 } }),
    signal,
  });
  if (!res.ok) throw new Error(await httpError(res, "Ollama"));
  const data = await res.json();
  recordUsage({ kind, model: engine.model, usage: data });
  return data?.message?.content || data?.response || "";
}

async function httpError(res, name) {
  let detail = "";
  try {
    const j = await res.json();
    detail = j?.error?.message || (typeof j?.error === "string" ? j.error : "");
  } catch (_e) {}
  if (res.status === 401 || res.status === 403) return `${name} rechazó la clave (revísala en ⚙︎ Ajustes).`;
  if (res.status === 429) return `${name} está saturado o llegaste al límite. Prueba en un rato.`;
  return `${name} no respondió bien (error ${res.status}${detail ? `: ${clip(detail, 80)}` : ""}).`;
}

/**
 * Pide a la IA borradores de hitos. Lanza un Error con un mensaje amigable si no se puede.
 * @param {{ entityName: string, entityType?: string, relation?: string, sources: Array, existingEntries?: Array, fetchFn?: Function, engine?: object, today?: string, timeoutMs?: number }} input
 * @returns {Promise<{ items: Array, engine: string, sourceCount: number }>}
 */
export async function suggestTimelineWithAi({ entityName, entityType = "person", relation = "", sources = [], existingEntries = [], fetchFn, engine, today = "", timeoutMs } = {}) {
  const eng = engine || resolveAiEngine();
  if (!eng) throw new Error(NO_AI_MESSAGE);
  const usable = (sources || []).filter((m) => m?.id).slice(0, MAX_SOURCES);
  if (!usable.length) return { items: [], engine: eng.label || eng.kind, sourceCount: 0 };
  const prompt = buildExtractionPrompt({ entityName, entityType, relation, existingEntries, sources: usable, today });
  const thinking = eng.kind === "claude" && /^claude-(opus|sonnet|haiku|fable)-5/.test(eng.model || "");
  const ms = timeoutMs || (thinking ? THINKING_TIMEOUT_MS : AI_SUGGEST_TIMEOUT_MS);
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), ms) : null;
  let raw;
  try {
    raw = await callEngine(eng, prompt, fetchFn, controller?.signal, { kind: "hitos" });
  } catch (err) {
    if (err?.name === "AbortError") throw new Error("La IA tardó demasiado. Prueba otra vez.");
    if (err instanceof TypeError) throw new Error("No hay conexión con la IA. Revisa tu internet.");
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }
  return { items: parseExtractionReply(raw, usable.map((m) => m.id)), engine: eng.label || eng.kind, sourceCount: usable.length };
}
