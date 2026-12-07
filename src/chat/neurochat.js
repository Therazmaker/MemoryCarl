/**
 * neurochat.js — Lógica de estado y sesión del módulo NeuroChat
 */

import { startUsageTurn, endUsageTurn } from "../services/tokenUsage.js";
import { processNeuroInput } from "../neuro/neurocore.js";
import { markChanged, chatKey, markAppStateChanged } from "../services/syncOutbox.js";
import { getAllNeurons, saveNeuron, deleteNeuron } from "../neuro/neuronStore.js";
import { neuroProbe, NEUROPROBE_ENABLED } from "./neuroprobe.js";
import { createNeuron } from "../neuro/schemas.js";
import { getMessageFeedbackMap, recordNeuronFeedback, recordNeuronRemoval } from "../neuro/feedback.js";
import { saveMemory, getAllMemories, searchMemories, detectMemoryEmotion, extractMemoryTags, inferMemoryDate, getMemoriesByNeuron } from "../memory/memoryStore.js";
import { getInsightHistory } from "../neuro/insightHistory.js";
import { appendToCurrentDay, linkDayToNeurons, getCurrentDay } from "../day/dayStore.js";
import { isClaudeConfigured } from "../services/claudeClient.js";
import { isOllamaConfigured } from "../services/ollamaClient.js";
import { isGeminiPremiumConfigured } from "../services/geminiPremiumClient.js";
import { undoLifeChanges } from "./lifeChanges.js";
import { recordAstroActivation } from "./astroLinks.js";
import { cloudChatToLocal } from "../services/cloudRestore.js";
import { noteStep } from "./solveMode.js";
import { undoEntityLogSaves } from "./entityLog.js";
import { deletePerson } from "./peopleDirectory.js";
import { recordMentions, mergeMentionSaves } from "./personMentions.js";
import { deleteMention, restoreMention } from "./mentionStore.js";
import { deleteCorrection } from "./corrections.js";

const HISTORY_KEY = "memorycarl_neurochat_history";
const DB_NAME = "memorycarl_chat";
const DB_VERSION = 1;
const STORE_NAME = "messages";
const MAX_HISTORY_LS = 50;
const MAX_HISTORY_IDB = 5000;

let _db = null;
let _history = null;
const manualOverrideState = new Map();
let _seededFromLocalStorage = false;

// ---- Configuración del Backend API ----
// Si el usuario configura la URL del servidor en Settings, el chat usará el backend en la nube.
function getApiSettings() {
  try {
    const url = localStorage.getItem("memorycarl_api_url") || "";
    const key = localStorage.getItem("memorycarl_api_key") || "";
    return { url: url.replace(/\/+$/, ""), key, enabled: Boolean(url && key) };
  } catch (_e) {
    return { url: "", key: "", enabled: false };
  }
}

// Estado para conversación progresiva y memoria fluida
let conversationSession = {
  intent: "respond", // clarify, explore, respond, consolidate
  pendingTopic: null,
  clarifyCount: 0,
};

let _pushDebounceTimer = null;
function triggerNeuroChatPush() {
  if (typeof window === "undefined") return;
  if (_pushDebounceTimer) clearTimeout(_pushDebounceTimer);
  _pushDebounceTimer = setTimeout(() => {
    if (typeof window.neurochatPushToSupabase === "function") {
      window.neurochatPushToSupabase();
    }
  }, 1000);
}

function loadHistory() {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    const parsed = JSON.parse(raw || "[]");
    // Mensajes restaurados desde la nube sin fecha (created_at) se normalizan
    return Array.isArray(parsed) ? parsed.map(cloudChatToLocal).filter(Boolean) : [];
  } catch (_e) { return []; }
}

function saveHistory(history) {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(history.slice(-MAX_HISTORY_LS)));
  } catch (e) {
    if (e && (e.name === "QuotaExceededError" || e.code === 22 || e.code === 1014)) {
      console.warn("[neurochat] LocalStorage quota exceeded when writing chat history. Pruning local history.");
      try {
        localStorage.setItem(HISTORY_KEY, JSON.stringify(history.slice(-15)));
      } catch (_e2) {}
    }
  }
}

function getHistory() {
  if (!_history) _history = loadHistory();
  return _history;
}

async function openDb() {
  if (typeof indexedDB === "undefined") throw new Error("IndexedDB no disponible");
  if (_db) return _db;
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: "ts" });
        store.createIndex("role", "role");
      }
    };
    req.onsuccess = (event) => {
      _db = event.target.result;
      resolve(_db);
    };
    req.onerror = (event) => reject(event.target.error);
  });
}

async function loadHistoryFromIdb() {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const rows = Array.isArray(req.result) ? req.result : [];
        rows.sort((a, b) => (a.ts || 0) - (b.ts || 0));
        resolve(rows);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

async function clearHistoryIdb() {
  try {
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const req = tx.objectStore(STORE_NAME).clear();
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch (_err) {
    // noop
  }
}

async function saveMessageToIdb(msg) {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    store.put(msg);

    const countReq = store.count();
    countReq.onsuccess = () => {
      if (countReq.result <= MAX_HISTORY_IDB) return;
      let toDelete = countReq.result - MAX_HISTORY_IDB;
      const cursorReq = store.openCursor();
      cursorReq.onsuccess = (event) => {
        const cursor = event.target.result;
        if (!cursor || toDelete <= 0) return;
        cursor.delete();
        toDelete--;
        cursor.continue();
      };
    };
  } catch (err) {
    console.warn("[neurochat] IndexedDB write failed:", err);
  }
}

async function seedIdbFromLocalStorageIfNeeded() {
  if (_seededFromLocalStorage) return;
  _seededFromLocalStorage = true;
  try {
    const existing = await loadHistoryFromIdb();
    if (existing.length > 0) return;
    const local = loadHistory();
    if (!local.length) return;
    for (const msg of local) {
      await saveMessageToIdb(msg);
    }
  } catch (_err) {
    // noop
  }
}

function appendMessage(role, content, meta = {}) {
  const msg = { role, content, ts: Date.now(), ...meta };
  getHistory().push(msg);
  saveHistory(getHistory());
  void saveMessageToIdb(msg);
  markChanged("chat", [chatKey(msg)]);
  triggerNeuroChatPush();
  return msg;
}

function generateMessageId() {
  return `msg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function detectImportantMemoryInput(text = "") {
  const raw = String(text || "").trim();
  if (!raw) return { suggestSave: false, score: 0, reasons: [] };
  const lower = raw.toLowerCase();
  let score = 0;
  const reasons = [];

  if (raw.length >= 90) {
    score += 0.2;
    reasons.push("mensaje largo");
  }
  const cues = ["hoy", "ayer", "cuando", "recuerdo", "me pasó", "importante", "aprendí", "decidí", "logré"];
  if (cues.some((cue) => lower.includes(cue))) {
    score += 0.45;
    reasons.push("narrativa autobiográfica");
  }
  if (detectMemoryEmotion(raw) !== "neutral") {
    score += 0.25;
    reasons.push("carga emocional");
  }
  if (/(cumplí|gradu|nací|primer|boda|hijo|hija|mud|trabajo nuevo)/i.test(raw)) {
    score += 0.3;
    reasons.push("evento hito");
  }
  return {
    suggestSave: score >= 0.55,
    score: Number(Math.min(1, score).toFixed(2)),
    reasons,
  };
}

export async function sendMessage(userInput, options = {}) {
  const trimmed = (userInput || "").trim();
  if (!trimmed) throw new Error("Input vacío");
  const mode = options.mode || "chat";
  const interpretationMode = options.interpretationMode || "default";

  const messageId = generateMessageId();
  const userMsg = appendMessage("user", trimmed, { mode, interpretationMode, messageId });

  // Vincula el mensaje con la carta natal (cálculo local, sin tokens)
  try { recordAstroActivation({ text: trimmed, messageId, ts: userMsg.ts }); } catch (_e) {}

  // Guardar mensaje del usuario en el día actual
  try { appendToCurrentDay(userMsg); } catch (_e) {}

  // 💭 A quién nombra: se anota solo (sin IA), una mención por persona y día
  let mentionSaves = [];
  try { mentionSaves = recordMentions(trimmed, { messageId }); } catch (_e) { mentionSaves = []; }

  // ---- Modo API Backend (si está configurado) ----
  // La URL/key del API sirven también para sincronizar con Supabase. El chat por backend
  // (/api/chat) solo habla con Ollama y no recibe credenciales, así que solo se usa si el
  // usuario NO tiene Claude/Ollama/Gemini configurado localmente.
  const apiSettings = getApiSettings();
  const hasLocalAi = isClaudeConfigured() || isOllamaConfigured() || isGeminiPremiumConfigured();
  if (apiSettings.enabled && !hasLocalAi) {
    const maxAttempts = 3;
    let apiReply = null;
    let apiIntent = "respond";
    let apiErrLast = null;
    let neuronsCreated = 0;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (attempt > 1) {
        await new Promise((r) => setTimeout(r, attempt * 500));
      }
      try {
        const res = await fetch(`${apiSettings.url}/api/chat`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${apiSettings.key}`,
          },
          body: JSON.stringify({ message: trimmed }),
        });

        if (!res.ok) throw new Error(`Error del servidor API: ${res.status}`);
        const json = await res.json();
        apiReply = json.data?.reply || "(Sin respuesta del servidor)";
        apiIntent = json.data?.intent || "respond";
        neuronsCreated = json.data?.neuronsCreated || 0;
        break;
      } catch (err) {
        apiErrLast = err;
        console.warn(`[neurochat] API backend intento ${attempt}/${maxAttempts} falló:`, err.message);
      }
    }

    if (apiReply) {
      conversationSession.intent = apiIntent;
      if (["clarify", "explore"].includes(apiIntent)) conversationSession.clarifyCount++;
      else conversationSession.clarifyCount = 0;

      const assistantMsg = appendMessage("assistant", apiReply, {
        messageId, mode, interpretationMode,
        generatedBy: "api_backend",
        intent: apiIntent,
        neuronsCreated,
        replySource: "api_backend",
        ...(mentionSaves.length ? { memorySaved: mentionSaves } : {}),
      });

      try { appendToCurrentDay(assistantMsg); } catch (_e) {}

      return {
        reply: apiReply,
        messageId,
        intent: apiIntent,
        activated: [],
        generated: [],
        memorySuggestion: { suggestSave: false },
        feedbackForMessage: getMessageFeedbackMap(messageId),
        probeQuestion: null,
        generatedBy: "api_backend",
        replySource: "api_backend",
      };
    } else {
      const errorReply = "⚠️ Error al comunicar con el servidor API tras 3 intentos. Por favor, reintenta.";
      const assistantMsg = appendMessage("assistant", errorReply, {
        messageId, mode, interpretationMode,
        generatedBy: "api_backend_error",
        intent: "error",
        replySource: "api_error",
      });

      try { appendToCurrentDay(assistantMsg); } catch (_e) {}

      return {
        reply: errorReply,
        messageId,
        intent: "error",
        activated: [],
        generated: [],
        memorySuggestion: { suggestSave: false },
        feedbackForMessage: getMessageFeedbackMap(messageId),
        probeQuestion: null,
        generatedBy: "api_backend_error",
        replySource: "api_error",
        apiError: true,
      };
    }
  }

  // ---- Modo Local (fallback o cuando el backend no está configurado) ----
  // 🔢 Junta los tokens de todas las llamadas de este mensaje (recepcionista, Carl, búsquedas)
  const usageTurn = startUsageTurn();
  let result;
  try {
    result = await processNeuroInput(trimmed, {
    history: getHistory().slice(-16), // Aumentado a 16 turnos para mejor contexto
    mode,
    interpretationMode,
    premiumOptions: options.premiumOptions,
    messageId,
    conversationSession, // Pasamos el estado de conversación
    onRetryProgress: options.onRetryProgress,
    });
  } finally {
    usageTurn.summary = endUsageTurn(usageTurn);
  }

  // Actualizar estado de sesión según la intención devuelta por el asistente
  if (result.intent) {
    conversationSession.intent = result.intent;
    if (result.intent === "clarify" || result.intent === "explore") {
      conversationSession.clarifyCount++;
    } else {
      conversationSession.clarifyCount = 0; // reset
    }
  }

  const activatedNeuronIds = (result.activated || []).map((a) => a.neuron?.id).filter(Boolean);
  const assistantMsg = appendMessage("assistant", result.reply, {
    messageId,
    activated: result.activated.length,
    activatedNeuronIds,
    generated: result.generated.length,
    coverage: result.missingAnalysis.coverage,
    mode,
    interpretationMode,
    bootstrapLevel: result.bootstrapState?.level,
    premiumUsed: result.premiumDecision?.usePremium || false,
    generatedBy: result.generatedBy || "policy",
    manualOverrideUsed: Boolean(result.manualOverrideUsed),
    intent: result.intent || "respond",
    memoryRecall: (result.memoryRecall || []).map((entry) => ({
      id: entry.memory?.id,
      title: entry.memory?.title || "Memoria sin título",
      date: entry.memory?.date || entry.memory?.temporal?.date || "—",
      emotion: entry.memory?.emotion || "neutral",
      score: entry.score,
      insight: entry.insight,
      snippet: entry.snippet,
    })),
    memoryRecallIds: (result.memoryRecall || []).map((entry) => entry.memory?.id).filter(Boolean),
    // Qué buscó Carl en tu historia para esta respuesta
    ...(result.carlSearches?.length ? { carlSearches: result.carlSearches } : {}),
    relevantDays: result.relevantDays || [],
    // Cambios en la situación de vida hechos en este turno (se muestran con opción de deshacer)
    ...(result.lifeChanges?.length ? { lifeChanges: result.lifeChanges } : {}),
    // 🧭 Modo ABC: oferta de plan, paso en curso o plan listo para guardar
    ...(result.solve ? { solve: result.solve } : {}),
    // Personas y correcciones que Carl anotó en este turno
    ...((result.memorySaved?.length || mentionSaves.length) ? { memorySaved: mergeMentionSaves(mentionSaves, result.memorySaved || []) } : {}),
    // 🔢 Tokens y costo de este mensaje (números de la API)
    ...(usageTurn.summary ? { usage: usageTurn.summary } : {}),
  });

  // 🧭 El paso del modo ABC en el que quedó la conversación
  if (result.solve?.solveStep) { try { noteStep(result.solve.solveStep); } catch (_e) {} }

  // Guardar respuesta del asistente en el día actual y vincular neuronas activadas
  try {
    appendToCurrentDay(assistantMsg);
    if (activatedNeuronIds.length > 0) {
      const day = getCurrentDay();
      if (day) linkDayToNeurons(day.id, activatedNeuronIds);
    }
  } catch (_e) {}

  return {
    ...result,
    messageId,
    memorySuggestion: result.memorySuggestion?.suggestSave
      ? result.memorySuggestion
      : detectImportantMemoryInput(trimmed),
    feedbackForMessage: getMessageFeedbackMap(messageId),
    probeQuestion: (() => {
      if (!NEUROPROBE_ENABLED) return null;
      neuroProbe.observe({
        activated: result.activated || [],
        generated: result.generated || [],
        userInput: trimmed,
        history: getHistory().slice(-6),
      });
      return neuroProbe.getPendingQuestion();
    })(),
  };
}

export async function forcePremiumGenerationForMessage(messageId, options = {}) {
  if (!messageId) throw new Error("messageId requerido");
  if (manualOverrideState.get(messageId) === "running") throw new Error("Override ya en progreso para este mensaje");
  if (manualOverrideState.get(messageId) === "done" && !options.allowRetry) {
    throw new Error("Override ya ejecutado para este mensaje");
  }

  const userMessage = [...getHistory()].reverse().find((m) => m.role === "user" && m.messageId === messageId);
  if (!userMessage) throw new Error("No se encontró el mensaje del usuario para forzar premium");

  manualOverrideState.set(messageId, "running");
  const usageTurn = startUsageTurn();
  try {
    const result = await processNeuroInput(userMessage.content, {
      history: getHistory().slice(-10),
      mode: userMessage.mode || options.mode || "chat",
      interpretationMode: userMessage.interpretationMode || options.interpretationMode || "default",
      premiumOptions: options.premiumOptions,
      messageId,
      manualPremiumOverride: true,
      forceGeneration: true,
    });
    const usage = endUsageTurn(usageTurn);

    appendMessage("assistant", result.reply, {
      messageId,
      overrideOf: messageId,
      override: true,
      premiumUsed: Boolean(result.premiumForcedSuccess || result.premiumDecision?.usePremium),
      generatedBy: result.generatedBy || "manual_override",
      premiumForcedSuccess: Boolean(result.premiumForcedSuccess),
      mode: userMessage.mode || "chat",
      interpretationMode: userMessage.interpretationMode || "default",
      coverage: result.missingAnalysis?.coverage,
      activated: result.activated.length,
      generated: result.generated.length,
      ...(usage ? { usage } : {}),
    });

    manualOverrideState.set(messageId, "done");
    return result;
  } catch (err) {
    endUsageTurn(usageTurn);
    manualOverrideState.delete(messageId);
    throw err;
  }
}

export function submitNeuronFeedback({ neuronId, feedback, messageId, inputPreview = "" }) {
  return recordNeuronFeedback({ neuronId, feedback, messageId, inputPreview });
}

export function submitNeuronRemoval({ neuronId, messageId = null }) {
  return recordNeuronRemoval({ neuronId, messageId });
}

/**
 * Deshace los cambios de situación de vida que hizo la IA en un mensaje y lo marca como deshecho.
 * @param {string} messageId
 * @returns {boolean}
 */
export function undoMessageLifeChanges(messageId) {
  const msg = getHistory().find((m) => m.role === "assistant" && m.messageId === messageId);
  if (!msg || !msg.lifeChanges?.length || msg.lifeChangesUndone) return false;
  undoLifeChanges(msg.lifeChanges);
  msg.lifeChangesUndone = true;
  saveHistory(getHistory());
  void saveMessageToIdb(msg);
  markChanged("chat", [chatKey(msg)]);
  triggerNeuroChatPush();
  return true;
}

/**
 * Deshace algo que Carl guardó en un mensaje: una entrada de la línea de tiempo (o su cierre),
 * una persona que anotó por primera vez, o una corrección.
 * Nunca borra a una persona (ni una corrección) que ya existía antes de ese mensaje.
 * @param {string} messageId
 * @param {"log"|"logClosed"|"person"|"correction"|"mention"} kind
 * @param {string} itemId
 */
export function undoMessageMemorySave(messageId, kind, itemId) {
  const msg = getHistory().find((m) => m.role === "assistant" && m.messageId === messageId);
  const sameKind = (s) => (kind === "log" || kind === "logClosed" ? s.kind === "log" || s.kind === "logClosed" : s.kind === kind);
  const saved = msg?.memorySaved?.find((s) => sameKind(s) && s.id === itemId && !s.undone);
  if (!saved) return false;
  if (saved.kind === "log" || saved.kind === "logClosed") undoEntityLogSaves([saved]);
  else if (saved.kind === "mention") {
    if (saved.created) deleteMention(saved.id);
    else if (saved.prev) restoreMention(saved.id, saved.prev);
    else return false;
  }
  else if (saved.kind === "person") {
    if (saved.created !== true) return false;
    deletePerson(saved.id);
  } else if (saved.kind === "correction") {
    if (saved.created === false) return false;
    deleteCorrection(saved.id);
  } else return false;
  saved.undone = true;
  saveHistory(getHistory());
  void saveMessageToIdb(msg);
  markChanged("chat", [chatKey(msg)]);
  triggerNeuroChatPush();
  return true;
}

/** Deshace una entrada de la línea de tiempo que Carl anotó (o cerró) en un mensaje. */
export function undoMessageLogSave(messageId, logId) {
  return undoMessageMemorySave(messageId, "log", logId);
}

/** Anota en un mensaje de Carl que su plan ya se guardó en Magic ToDo. */
export function markSolvePlanSaved(messageId, taskId) {
  const msg = getHistory().find((m) => m.role === "assistant" && m.messageId === messageId);
  if (!msg?.solve?.plan) return false;
  msg.solve = { ...msg.solve, savedTaskId: taskId, savedAt: Date.now() };
  saveHistory(getHistory());
  void saveMessageToIdb(msg);
  markChanged("chat", [chatKey(msg)]);
  triggerNeuroChatPush();
  return true;
}

export async function getFullChatHistory() {
  const history = await loadHistoryFromIdb();
  if (history.length > 0) return history;
  return loadHistory();
}

export function getChatHistory() {
  void seedIdbFromLocalStorageIfNeeded();
  return getHistory();
}

// Cuándo borraste la conversación: lo anterior queda archivado en la nube, pero ya no
// vuelve a aparecer en el chat al abrirlo (antes se restauraba solo si el chat estaba vacío)
export const CHAT_CLEARED_KEY = "memorycarl_neurochat_cleared_at";

export function getChatClearedAt() {
  try { return Number(localStorage.getItem(CHAT_CLEARED_KEY)) || 0; } catch (_e) { return 0; }
}

export function clearChatHistory() {
  _history = [];
  saveHistory([]);
  try { localStorage.setItem(CHAT_CLEARED_KEY, String(Date.now())); } catch (_e) {}
  void clearHistoryIdb();
  try { markAppStateChanged(); } catch (_e) {}
  triggerNeuroChatPush();
}
export function getNeurons() { return getAllNeurons(); }
export function addNeuron(data) { return saveNeuron(createNeuron(data)); }
export function removeNeuron(id) { return deleteNeuron(id); }

export function saveMemoryFromMessage(messageId, options = {}) {
  const history = getHistory();
  const userMessage = [...history].reverse().find((m) => m.role === "user" && (!messageId || m.messageId === messageId));
  if (!userMessage) throw new Error("No se encontró un mensaje de usuario para guardar");
  const assistantMessage = [...history].reverse().find((m) => m.role === "assistant" && m.messageId === userMessage.messageId);
  const linkedNeurons = assistantMessage?.activatedNeuronIds || [];
  const text = userMessage.content || "";
  const memory = saveMemory({
    title: options.title || text.slice(0, 72),
    text,
    date: inferMemoryDate(text),
    emotion: detectMemoryEmotion(text),
    tags: extractMemoryTags(text),
    context: options.context || `neurochat:${userMessage.mode || "chat"}`,
    importance: options.importance || "medium",
    linkedNeurons,
    source: options.source || "chat",
    temporal: options.temporal || { stage: "present", date: inferMemoryDate(text), timeContext: "historical" },
    isMilestone: Boolean(options.isMilestone),
  });
  return memory;
}

export function getMemories(options = {}) {
  const q = String(options.query || "").trim();
  return q ? searchMemories(q, options.filters || {}) : getAllMemories({ filters: options.filters || {} });
}

export function getMemoryContextByNeuron(neuronId) {
  const memories = getMemoriesByNeuron(neuronId);
  const insightHistory = getInsightHistory({ maxHistory: 120 });
  return {
    neuronId,
    memories,
    insights: insightHistory.filter((i) => (i.basedOnNeurons || []).includes(neuronId)).slice(-10),
  };
}
