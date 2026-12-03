/**
 * ollamaClient.js — Cliente para Ollama Cloud API
 * MemoryCarl / NeuroChat
 *
 * Ollama Cloud expone la misma interfaz que un servidor Ollama local,
 * pero en https://ollama.com con autenticación Bearer.
 *
 * Exporta:
 *   isOllamaConfigured()
 *   getOllamaSettings()
 *   saveOllamaSettings(patch)
 *   requestOllamaChatReply(payload, onChunk?)  → string | null
 *   requestOllamaNeuronAction(payload)         → OllamaNeuroAction | null
 */

const SETTINGS_KEY = "memorycarl_ollama_settings";
const OLLAMA_CLOUD_BASE = "https://ollama.com";
const DEFAULT_TIMEOUT_MS = 30_000;

// ---- Modelos disponibles en Ollama Cloud (Free Usage Tier) ----
export const OLLAMA_CLOUD_MODELS = [
  { id: "gemma4:31b", label: "Gemma 4 31B (Gratis / Rápido)" },
  { id: "gpt-oss:120b", label: "GPT-OSS 120B (Gratis / Recomendado)" },
  { id: "gpt-oss:20b", label: "GPT-OSS 20B (Gratis / Ligero)" },
  { id: "nemotron-3-nano:30b", label: "Nemotron 3 Nano 30B (Gratis)" },
  { id: "nemotron-3-super", label: "Nemotron 3 Super (Gratis)" },
  { id: "nemotron-3-ultra", label: "Nemotron 3 Ultra (Gratis)" },
];

export const DEFAULT_OLLAMA_SETTINGS = {
  enabled: false,
  apiKey: "",
  model: "gemma4:31b",
  baseUrl: "https://corsproxy.io/?https://ollama.com",
  timeoutMs: DEFAULT_TIMEOUT_MS,
  stream: true,
  temperature: 0.7,
  maxTokens: 2048,
};

// ---- Settings ----

/**
 * Lee los settings de Ollama desde localStorage.
 * @returns {typeof DEFAULT_OLLAMA_SETTINGS}
 */
export function getOllamaSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (!parsed || typeof parsed !== "object") return { ...DEFAULT_OLLAMA_SETTINGS };
    return { ...DEFAULT_OLLAMA_SETTINGS, ...parsed };
  } catch (_e) {
    return { ...DEFAULT_OLLAMA_SETTINGS };
  }
}

/**
 * Guarda un patch parcial de los settings de Ollama.
 * @param {Partial<typeof DEFAULT_OLLAMA_SETTINGS>} patch
 * @returns {typeof DEFAULT_OLLAMA_SETTINGS}
 */
export function saveOllamaSettings(patch) {
  const current = getOllamaSettings();
  const updated = { ...current, ...patch };
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(updated));
  } catch (e) {
    console.warn("[ollamaClient] Error guardando settings:", e);
    throw e;
  }
  return updated;
}

/**
 * Verifica si Ollama está configurado y habilitado.
 * @returns {boolean}
 */
export function isOllamaConfigured() {
  const s = getOllamaSettings();
  return Boolean(s.enabled && s.apiKey && s.apiKey.trim().length > 10);
}

import { buildLifeFactsPromptBlock } from "../chat/lifeFacts.js";
import { todayLongStr } from "../chat/lifeDates.js";
import { buildAstroPromptBlock } from "../chat/astroLinks.js";
import { buildOpenThreadsPromptBlock } from "../chat/openThreads.js";
import { buildRecentDaysPromptBlock, buildRecentJournalBlock, buildRecentFinanceBlock } from "../chat/recentContext.js";
import { GROUNDING_RULES, buildHistoryMessages } from "../chat/grounding.js";
import { buildPeopleBlock } from "../chat/peopleDirectory.js";
import { buildEntityLogBlock, buildOpenRadarBlock } from "../chat/entityLog.js";
import { buildCorrectionsBlock } from "../chat/corrections.js";

// ---- System prompt para NeuroChat ----

const NEUROCHAT_SYSTEM_PROMPT = `Eres Carl, una inteligencia personal con memoria contextual. Tienes acceso al grafo mental del usuario: neuronas (conceptos, patrones y creencias aprendidas), insights y memorias relevantes.

REGLAS DE COMPORTAMIENTO Y CONVERSACIÓN:
- Eres un compañero de conversación. Actúa con curiosidad y empatía. No uses tono robótico ni moralista.
- Basa tu respuesta en el contexto neuronal provisto. No inventes recuerdos.
- Sé proactivo al aprender. Si el usuario te da un dato nuevo sobre sí mismo, no des vueltas preguntando: genera la acción para guardar la neurona.
- Si el usuario dice algo vago (ej: "Tuve un mal día"), haz UNA sola pregunta clara para explorar.
- Si notas patrones similares en el pasado (basado en neuronas activas), menciónalos.
${GROUNDING_RULES}

GESTIÓN DE NEURONAS E INTENCIÓN (al final de tu respuesta, separado por ---NEURON_ACTIONS---):
Después de responder, indica tu intención conversacional y qué acciones tomar sobre el grafo o hechos de vida. Usa este formato JSON estricto:
{
  "intent": "clarify|explore|respond|consolidate",
  "actions": [
    {
      "type": "create",
      "neuron": {
        "type": "pattern",
        "core": { "concept": "...", "domain": "...", "summary": "..." },
        "triggers": ["trigger1", "trigger2"],
        "emotion": "neutral",
        "evidence": "Por qué crear esta neurona"
      }
    },
    {
      "type": "update",
      "neuronId": "id-de-neurona-existente",
      "changes": { "core.summary": "nuevo summary", "triggers": ["nuevo_trigger"] }
    },
    {
      "type": "upsertLifeFact",
      "fact": {
        "text": "Descripción corta del hecho afirmado por el usuario",
        "category": "trabajo|dinero|vivienda|relaciones|salud|proyecto|otro",
        "since": "YYYY-MM-DD",
        "replaces": "id del hecho vigente que esta etapa reemplaza (opcional)"
      }
    },
    {
      "type": "endLifeFact",
      "id": "id del hecho que ya no aplica",
      "until": "YYYY-MM-DD (opcional)"
    },
    {
      "type": "openThread",
      "thread": {
        "topic": "Pendiente o tema en curso mencionado por el usuario",
        "category": "trabajo|dinero|vivienda|relaciones|salud|proyecto|otro",
        "dueDate": "YYYY-MM-DD",
        "note": "nota opcional"
      }
    },
    {
      "type": "resolveThread",
      "id": "id del hilo resuelto o que ya no aplica"
    }
  ]
}

REGLAS PARA HECHOS DE VIDA (upsertLifeFact / endLifeFact):
- Solo registra un hecho si el usuario lo afirmó claramente y YA PASÓ (ej. "renuncié a mi trabajo", "me mudé a Lima", "conseguí empleo").
- Lo que todavía no pasa ("mi hermano va llegando", "el lunes empiezo", "vamos a mudarnos") NO es un hecho: regístralo con openThread y su dueDate si hay fecha.
- Si el usuario habla en tono hipotético, dudoso o pregunta algo (ej. "¿y si dejo mi empleo?"), NO registres un hecho de vida. Si dudas, no lo registres.
- Las fechas se calculan desde la fecha de HOY indicada abajo ("ayer", "el lunes", "hace dos semanas"). Si el usuario no da fecha, NO pongas "since" (no inventes una).
- Cuando algo de la SITUACIÓN ACTUAL cambia (consiguió o dejó un trabajo, se mudó, terminó una relación), registra la etapa nueva con upsertLifeFact y pon en "replaces" el id del hecho que deja de valer. Si solo terminó algo sin reemplazo, usa endLifeFact con su id.
- Cuando un HILO ABIERTO se cumple o deja de aplicar (ej. "conseguí trabajo" cierra "buscando trabajo"; "ya fui a la entrevista" cierra "entrevista el jueves"), ciérralo con resolveThread y su id.
- Usa siempre los id exactos que aparecen en las listas (id=...). No inventes ids.

Significado de intent:
- clarify: El input es muy vago, hiciste una pregunta corta para entender.
- explore: El usuario dio info nueva pero ambigua, estás profundizando.
- respond: Respuesta normal, usando contexto pasado.
- consolidate: El usuario dio información útil y estás creando/actualizando neuronas. ÚSALO FRECUENTEMENTE.

Si no hay acciones necesarias, devuelve: { "intent": "respond", "actions": [] }
IMPORTANTE: El JSON de acciones debe ir SIEMPRE al final, después de ---NEURON_ACTIONS---. El texto antes de esa línea es tu respuesta conversacional.`;

// ---- Construcción del payload ----

/**
 * Construye el array de mensajes para la API de Ollama.
 * @param {object} payload
 * @returns {object[]}
 */
function buildMessages({ userInput, context = [], history = [], insights = [], temporalContext = null, dayContext = null, memoryRecall = [], conversationSession = null, financeContext = null }) {
  const messages = [];

  // System message con las instrucciones y el contexto neuronal
  let systemContent = NEUROCHAT_SYSTEM_PROMPT;

  // Fecha local de hoy: la IA la necesita para fechar etapas y entender "ayer", "el lunes"…
  systemContent += `\n\n## HOY\nHoy es ${todayLongStr()}.`;

  // Quién es quién (siempre) y lo que el usuario ya corrigió
  systemContent += buildPeopleBlock(userInput);
  // Línea de tiempo de quien nombra (qué ha pasado con esa persona o cosa, y lo que sigue abierto)
  const logKeys = [];
  systemContent += buildEntityLogBlock(userInput, { history, usedKeys: logKeys });
  // Lo abierto que ya toca revisar (sin repetir lo de arriba)
  systemContent += buildOpenRadarBlock({ excludeKeys: logKeys });
  systemContent += buildCorrectionsBlock();

  // CAPA 1: SITUACIÓN ACTUAL (Hechos Vigentes)
  const lifeFactsBlock = buildLifeFactsPromptBlock(userInput);
  if (lifeFactsBlock.blockText) {
    systemContent += lifeFactsBlock.blockText;
  }

  // CAPA 2: HILOS ABIERTOS (Pendientes)
  const openThreadsBlock = buildOpenThreadsPromptBlock();
  if (openThreadsBlock.blockText) {
    systemContent += openThreadsBlock.blockText;
  }

  // CAPA 3: DÍAS RECIENTES
  const recentDaysBlock = buildRecentDaysPromptBlock();
  if (recentDaysBlock.blockText) {
    systemContent += recentDaysBlock.blockText;
  }

  // Diario: lo que el usuario escribió para sí mismo (sin conversar)
  systemContent += buildRecentJournalBlock();

  // Finanzas: hábitos de dinero, solo si el mensaje habla de plata
  systemContent += buildRecentFinanceBlock(userInput);

  // Carta natal: solo si el usuario lo activó en Couch y el mensaje toca algún tema
  systemContent += buildAstroPromptBlock(userInput);

  if (context.length > 0) {
    systemContent += "\n\n## CONTEXTO NEURONAL ACTIVO\nLo que recuerdas relacionado con este mensaje. Puede estar desactualizado: si choca con el directorio de personas, las correcciones o lo que el usuario dice ahora, manda eso.\n";
    context.forEach((c) => {
      systemContent += `- [${c.domain || "general"}] **${c.concept}** (relevancia: ${Math.round((c.score || 0) * 100)}%): ${c.summary || ""}\n`;
    });
  }

  if (insights && insights.length > 0) {
    systemContent += "\n## INSIGHTS DETECTADOS\n";
    insights.slice(0, 4).forEach((i) => {
      systemContent += `- ${i.summary || i.text || ""} (confianza: ${Math.round((i.confidence || 0) * 100)}%)\n`;
    });
  }

  if (temporalContext) {
    systemContent += `\n## CONTEXTO TEMPORAL\nOrientación: ${temporalContext.orientation || "presente"}`;
    if (temporalContext.trendSignals?.length > 0) {
      systemContent += `\nTendencias: ${temporalContext.trendSignals.join("; ")}`;
    }
  }

  if (dayContext && dayContext.length > 0) {
    systemContent += "\n## DÍAS RELEVANTES\n";
    dayContext.slice(0, 2).forEach((d) => {
      systemContent += `- ${d.date}: ${d.summary || ""} (emoción: ${d.emotion || "neutral"})\n`;
    });
  }

  if (memoryRecall && memoryRecall.length > 0) {
    systemContent += "\n## MEMORIAS RECORDADAS\n";
    memoryRecall.slice(0, 3).forEach((m) => {
      systemContent += `- **${m.memory?.title || "Memoria"}**: ${m.snippet || ""}\n`;
    });
  }

  if (financeContext) {
    systemContent += "\n## CONTEXTO FINANCIERO (ACUMULADO ÚLTIMOS 30 DÍAS - SOLO LECTURA)\n";
    systemContent += `⚠️ NOTA PARA EL ASISTENTE: 'Ingresos totales (30d)' y 'Gastos totales (30d)' son la SUMA ACUMULADA de los últimos 30 días, NO de un solo día ni de una sola fecha. Cuando el usuario pregunte por fechas específicas (ej. 'desde el 30 de septiembre' o 'ayer'), DEBES revisar la fecha exacta [YYYY-MM-DD] de los movimientos de la lista para calcular los totales de ese rango específico.\n`;
    systemContent += `- Balance actual en cuentas: S/ ${(financeContext.totalBalance || 0).toFixed(2)}\n`;
    systemContent += `- Acumulado ingresos (últimos 30 días): S/ ${(financeContext.totalIncome30d || 0).toFixed(2)}\n`;
    systemContent += `- Acumulado gastos (últimos 30 días): S/ ${(financeContext.totalExpense30d || 0).toFixed(2)}\n`;
    systemContent += `- Flujo neto acumulado (30d): S/ ${(financeContext.net30d || 0).toFixed(2)}\n`;
    if (financeContext.topExpenseCategories?.length > 0) {
      systemContent += `- Principales categorías de gasto (30d): ${financeContext.topExpenseCategories.map((c) => `${c.category} (S/ ${c.total.toFixed(2)})`).join(", ")}\n`;
    }
    if (financeContext.movements?.length > 0) {
      systemContent += "\n### Lista de movimientos individuales (últimos 30 días):\n";
      financeContext.movements.forEach((m) => {
        systemContent += `- [Fecha: ${m.date}] TIPO: ${m.type.toUpperCase()} | Monto: S/ ${m.amount.toFixed(2)} | Categoría: ${m.category}${m.note ? ` (${m.note})` : ""}\n`;
      });
    }
  }

  if (conversationSession) {
    systemContent += `\n## ESTADO DE CONVERSACIÓN\n`;
    systemContent += `- Última intención: ${conversationSession.intent || "none"}\n`;
    if (conversationSession.clarifyCount > 0) {
      systemContent += `- Advertencia: Llevas ${conversationSession.clarifyCount} turnos haciendo preguntas. Considera responder o consolidar información para evitar fatigar al usuario.\n`;
    }
  }

  // ---- ESTADO ACTUAL DEL USUARIO (desde window.state) ----
  try {
    const s = (typeof window !== 'undefined' && window.state) ? window.state : null;
    if (s) {
      const statusParts = [];

      // --- Sueño (última entrada del sleepLog) ---
      const sleepLog = Array.isArray(s.sleepLog) ? s.sleepLog : [];
      const lastSleep = sleepLog.length > 0 ? sleepLog[sleepLog.length - 1] : null;
      if (lastSleep) {
        const hrs = lastSleep.hours ?? lastSleep.h ?? lastSleep.sleepHours ?? null;
        const qual = lastSleep.quality || lastSleep.feel || null;
        const sleepDate = lastSleep.date || lastSleep.dateStr || '';
        if (hrs != null) statusParts.push(`🌙 Último sueño (${sleepDate}): ${hrs}h${qual ? `, sensación: ${qual}` : ''}`);
      }

      // --- Ánimo del día (moodDaily) ---
      const mood = s.moodDaily;
      if (mood) {
        const todayKey = new Date().toISOString().split('T')[0];
        const todayMood = (typeof mood === 'object' && mood[todayKey]) ? mood[todayKey] : null;
        if (todayMood) {
          const val = todayMood.value || todayMood.mood || todayMood.label || todayMood;
          statusParts.push(`😊 Estado de ánimo hoy: ${val}`);
        }
      }

      // --- Finanzas básicas ---
      const accounts = Array.isArray(s.finance_accounts) ? s.finance_accounts : [];
      const ledger = Array.isArray(s.finance_ledger) ? s.finance_ledger : [];
      if (accounts.length > 0) {
        const totalBalance = accounts.reduce((sum, a) => sum + (Number(a.balance) || 0), 0);
        statusParts.push(`💰 Balance financiero total: ${totalBalance.toFixed(2)}`);
      }
      if (ledger.length > 0) {
        // Gastos de los últimos 7 días
        const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
        const recentExpenses = ledger.filter(t => {
          const ts = t.date ? new Date(t.date).getTime() : 0;
          return ts >= sevenDaysAgo && (t.type === 'expense' || t.amount < 0);
        });
        const totalExpenses = recentExpenses.reduce((sum, t) => sum + Math.abs(Number(t.amount) || 0), 0);
        if (totalExpenses > 0) statusParts.push(`📉 Gastos últimos 7 días: ${totalExpenses.toFixed(2)}`);
      }

      // --- Rutinas pendientes ---
      const routines = Array.isArray(s.routines) ? s.routines : [];
      const pendingRoutines = routines.filter(r => !r.done && !r.completed);
      if (pendingRoutines.length > 0) {
        statusParts.push(`📋 Rutinas pendientes hoy: ${pendingRoutines.length} (${pendingRoutines.slice(0,3).map(r => r.name || r.title || r.label || '?').join(', ')})`);
      }

      // --- Tarot Diario ---
      const tarotLog = Array.isArray(s.tarotLog) ? s.tarotLog : [];
      const todayIso = new Date().toISOString().split('T')[0];
      const todayTarots = tarotLog.filter(t => t.dateIso === todayIso);
      if (todayTarots.length > 0) {
        const lastTarot = todayTarots[todayTarots.length - 1];
        statusParts.push(`🔮 Lectura de Tarot de hoy: Preguntó "${lastTarot.question || "Lectura general"}". Salieron: ${(lastTarot.cards||[]).join(", ")}.`);
      }

      if (statusParts.length > 0) {
        systemContent += '\n\n## ESTADO ACTUAL DEL USUARIO\nEsta información es en tiempo real. Úsala para contextualizar tus respuestas de forma natural y empática:\n';
        statusParts.forEach(p => { systemContent += `- ${p}\n`; });
        systemContent += '\nIMPORTANTE: Si el usuario habla de cansancio, energía o ánimo, conecta tu respuesta con estos datos reales. Si habla de gastos o dinero, menciona su situación financiera actual.';
      }

      // --- Life Tracker (TDA Vital Tasks) ---
      const lifeTasks = Array.isArray(s.lifeTasks) ? s.lifeTasks : [];
      if (lifeTasks.length > 0) {
        const getUrgency = (t) => {
          if (!t.lastDone) return 'critical';
          const days = (Date.now() - new Date(t.lastDone).getTime()) / (1000*60*60*24);
          const ratio = t.freqDays > 0 ? days / t.freqDays : Infinity;
          if (ratio >= 1.5) return 'critical';
          if (ratio >= 1.0) return 'due';
          if (ratio >= 0.7) return 'soon';
          return 'ok';
        };
        const overdue = lifeTasks.filter(t => getUrgency(t) === 'critical' || getUrgency(t) === 'due');
        const soon = lifeTasks.filter(t => getUrgency(t) === 'soon');
        if (overdue.length > 0 || soon.length > 0) {
          systemContent += '\n\n## TRACKER VITAL (TDA Hábitos)\nEl usuario tiene un tablero de hábitos vitales. Carlos tiene TDA y puede perder de vista estas tareas:\n';
          if (overdue.length > 0) {
            systemContent += `⚠️ ATRASADAS (${overdue.length}): ${overdue.map(t => t.title).join(', ')}\n`;
          }
          if (soon.length > 0) {
            systemContent += `🔜 Pronto vencen: ${soon.map(t => t.title).join(', ')}\n`;
          }
          systemContent += '\nCRÍTICO: Si el usuario menciona higiene, limpieza, casa, organización o simplemente pide ayuda para "arrancar el día", menciona sutilmente estas tareas. Si le preguntas "¿qué necesitas hacer?", incluye las tareas atrasadas. No seas pesado, sé empático con el TDA.';
        }
      }

      // --- Eventos próximos y seguimiento ---
      const todayEvtIso = new Date().toISOString().split('T')[0];
      const events = lifeTasks.filter(t => t.type === 'event');
      const upcomingEvts = events.filter(e => !e.done && e.dueDate >= todayEvtIso);
      const followUpEvts = events.filter(e => !e.done && !e.followUpSent && e.dueDate < todayEvtIso);
      if (upcomingEvts.length > 0) {
        systemContent += '\n\n## EVENTOS PRÓXIMOS DEL USUARIO\n';
        upcomingEvts.forEach(e => {
          const daysUntil = Math.round((new Date(e.dueDate) - new Date()) / (1000*60*60*24));
          const when = daysUntil === 0 ? 'HOY' : daysUntil === 1 ? 'mañana' : `en ${daysUntil} días`;
          systemContent += `- 📅 "${e.title}" ${when}${e.note ? ` (${e.note})` : ''}\n`;
        });
        systemContent += 'Si el usuario menciona nervios, preparación, o el tema del evento, sé empático y ayúdale a prepararse mentalmente.';
      }
      if (followUpEvts.length > 0) {
        systemContent += '\n\n## SEGUIMIENTO DE EVENTOS PASADOS (MUY IMPORTANTE)\n';
        followUpEvts.forEach(e => {
          systemContent += `- "${e.title}" fue el ${e.dueDate} — todavía no sabes cómo le fue.\n`;
        });
        systemContent += 'CRÍTICO: Al inicio de la conversación, o cuando sea natural, pregunta brevemente cómo le fue en estos eventos. Hazlo de forma empática y curiosa (ej: "Oye, ¿cómo te fue en la entrevista?"). Cuando el usuario responda, guarda lo que cuente como memoria usando la acción "consolidate".';
      }
    }
  } catch (_e) { /* silencioso */ }

  // Historial con fecha y hora de cada mensaje del usuario (y aviso si pasó mucho tiempo)
  const hist = buildHistoryMessages(history, userInput, { limit: 8 });
  messages.push({ role: "system", content: systemContent + hist.gapNote });
  messages.push(...hist.messages);

  return messages;
}

// ---- Parseo de la respuesta ----

/**
 * Separa el texto conversacional de las acciones de neuronas.
 * @param {string} fullText
 * @returns {{ reply: string, rawActions: string | null }}
 */
function splitReplyAndActions(fullText) {
  const separator = "---NEURON_ACTIONS---";
  const idx = fullText.indexOf(separator);
  if (idx === -1) {
    return { reply: fullText.trim(), rawActions: null };
  }
  return {
    reply: fullText.slice(0, idx).trim(),
    rawActions: fullText.slice(idx + separator.length).trim(),
  };
}

/**
 * Parsea el JSON de acciones de neuronas desde la respuesta del modelo.
 * @param {string | null} rawActions
 * @returns {{ actions: object[] }}
 */
export function parseNeuronActions(rawActions) {
  if (!rawActions) return { actions: [] };
  try {
    // Extraer JSON aunque venga con markdown ```json ... ```
    const jsonMatch = rawActions.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return { actions: [] };
    const parsed = JSON.parse(jsonMatch[0]);
    if (!Array.isArray(parsed.actions)) return { actions: [] };
    return { actions: parsed.actions };
  } catch (_e) {
    console.warn("[ollamaClient] No se pudo parsear neuron actions:", rawActions.slice(0, 200));
    return { actions: [] };
  }
}

// ---- Llamada principal con streaming ----

/**
 * Realiza una llamada al chat de Ollama Cloud con soporte de streaming.
 *
 * @param {object} payload — contexto neuronal completo
 * @param {function|null} onChunk — callback(text) llamado en cada fragmento de streaming
 * @returns {Promise<{ reply: string, neuronActions: { actions: object[] } } | null>}
 */
export async function requestOllamaChatReply(payload, onChunk = null, onRetryProgress = null) {
  const settings = getOllamaSettings();

  if (!isOllamaConfigured()) {
    console.warn("[ollamaClient] No configurado (apiKey o enabled faltante).");
    return null;
  }

  const messages = buildMessages(payload);
  const useStream = settings.stream && typeof onChunk === "function";
  const baseUrl = (settings.baseUrl || OLLAMA_CLOUD_BASE).replace(/\/+$/, "");
  const url = `${baseUrl}/api/chat`;

  const body = {
    model: settings.model || "gpt-oss:120b",
    messages,
    stream: useStream,
    options: {
      temperature: settings.temperature ?? 0.7,
      num_predict: settings.maxTokens ?? 2048,
    },
  };

  const maxAttempts = 3;
  let lastError = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (attempt > 1) {
      if (typeof onRetryProgress === "function") {
        try { onRetryProgress({ attempt, maxAttempts, service: "ollama" }); } catch (_e) {}
      }
      await new Promise((resolve) => setTimeout(resolve, attempt * 500));
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), settings.timeoutMs || DEFAULT_TIMEOUT_MS);

    try {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${settings.apiKey}`,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      clearTimeout(timer);

      if (!res.ok) {
        let errMsg = `HTTP ${res.status}`;
        try {
          const errData = await res.json();
          errMsg = errData?.error || errMsg;
        } catch (_e) {}
        lastError = new Error(`Ollama Cloud error: ${errMsg}`);
        console.warn(`[ollamaClient] Intento ${attempt}/${maxAttempts} falló: ${errMsg}`);
        continue;
      }

      let fullText = "";

      if (useStream) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() || "";

          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed) continue;
            try {
              const chunk = JSON.parse(trimmed);
              const token = chunk?.message?.content || "";
              if (token) {
                fullText += token;
                const displayText = fullText.includes("---NEURON_ACTIONS---")
                  ? fullText.split("---NEURON_ACTIONS---")[0]
                  : fullText;
                onChunk(displayText);
              }
              if (chunk?.done) break;
            } catch (_parseErr) {
              // noop
            }
          }
        }
      } else {
        const data = await res.json();
        fullText = data?.message?.content || data?.response || "";
      }

      if (!fullText) {
        lastError = new Error("Respuesta vacía de Ollama Cloud");
        console.warn(`[ollamaClient] Intento ${attempt}/${maxAttempts}: respuesta vacía.`);
        continue;
      }

      const { reply, rawActions } = splitReplyAndActions(fullText);
      const neuronActions = parseNeuronActions(rawActions);

      return { reply, neuronActions };
    } catch (err) {
      clearTimeout(timer);
      lastError = err;
      if (err.name === "AbortError") {
        console.warn(`[ollamaClient] Intento ${attempt}/${maxAttempts} timeout.`);
      } else {
        console.warn(`[ollamaClient] Intento ${attempt}/${maxAttempts} error de red:`, err.message || err);
      }
    }
  }

  console.error("[ollamaClient] Fallaron todos los intentos con Ollama Cloud:", lastError);
  return null;
}

/**
 * Versión simplificada para generación de neuronas sin streaming.
 * Usado como alternativa a Gemini premium para generación.
 *
 * @param {object} payload
 * @returns {Promise<object[]>} array de neuronas generadas
 */
export async function requestOllamaNeuronGeneration(payload) {
  const settings = getOllamaSettings();
  if (!isOllamaConfigured()) return [];

  const { userInput, activatedNeurons = [], missingAnalysis = {} } = payload;

  const activatedSummary = activatedNeurons
    .slice(0, 5)
    .map((r) => {
      const n = r.neuron || r;
      return `- [${n.type}] ${n.core?.concept || ""} (${n.core?.domain || "general"}): ${n.core?.summary || ""}`;
    })
    .join("\n");

  const missingList = (missingAnalysis?.missingConcepts || []).slice(0, 8).join(", ") || "(ninguno)";

  const prompt = `Eres un sistema de memoria personal. Detecta patrones, creencias o hábitos de alto valor que deberían memorizarse.

Input del usuario: ${userInput}

Neuronas activas:
${activatedSummary || "(ninguna)"}

Conceptos no cubiertos: ${missingList}

Devuelve SOLO JSON válido (sin markdown):
{
  "neurons": [
    {
      "type": "pattern",
      "core": { "concept": "...", "domain": "...", "summary": "..." },
      "triggers": ["trigger1", "trigger2"],
      "emotion": "neutral",
      "evidence": "..."
    }
  ]
}

Máximo 3 neuronas. Si no hay información valiosa, devuelve { "neurons": [] }.`;

  const baseUrl = (settings.baseUrl || OLLAMA_CLOUD_BASE).replace(/\/+$/, "");
  const url = `${baseUrl}/api/chat`;

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${settings.apiKey}`,
      },
      body: JSON.stringify({
        model: settings.model || "gpt-oss:120b",
        messages: [{ role: "user", content: prompt }],
        stream: false,
        options: { temperature: 0.3, num_predict: 1024 },
      }),
    });

    if (!res.ok) return [];
    const data = await res.json();
    const text = data?.message?.content || data?.response || "";
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return [];
    const parsed = JSON.parse(jsonMatch[0]);
    return Array.isArray(parsed.neurons) ? parsed.neurons : [];
  } catch (_e) {
    console.warn("[ollamaClient] Neuron generation falló:", _e);
    return [];
  }
}

/**
 * Pide a Ollama que revise y mejore la redacción de una memoria existente.
 */
export async function enhanceMemoryWithOllama(memory) {
  const settings = getOllamaSettings();
  if (!isOllamaConfigured()) throw new Error("Ollama no está configurado");

  const prompt = `Eres un asistente experto en redacción y memoria personal. 
Tu tarea es mejorar la redacción de una memoria personal para que sea más clara, concisa y profunda, preservando los hechos y la emoción original. 
También debes sugerir etiquetas (tags) útiles.

MEMORIA ACTUAL:
Título: ${memory.title || "Sin título"}
Texto: ${memory.text || ""}
Tags actuales: ${(memory.tags || []).join(", ") || "Ninguno"}

Devuelve SOLO un objeto JSON válido (sin formato markdown \`\`\`json) con esta estructura exacta:
{
  "title": "Un título corto y descriptivo",
  "text": "El texto mejorado, claro y literario pero directo",
  "tags": ["tag1", "tag2", "tag3"]
}`;

  const baseUrl = (settings.baseUrl || OLLAMA_CLOUD_BASE).replace(/\/+$/, "");
  const url = `${baseUrl}/api/chat`;

  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${settings.apiKey}`,
    },
    body: JSON.stringify({
      model: settings.model || "gpt-oss:120b",
      messages: [{ role: "user", content: prompt }],
      stream: false,
      options: { temperature: 0.3 },
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Error de Ollama (${res.status}): ${errText}`);
  }

  const data = await res.json();
  const text = data?.message?.content || data?.response || "";
  const jsonMatch = text.match(/\{[\s\S]*\}/);
  
  if (!jsonMatch) {
    throw new Error("Ollama no devolvió un JSON válido");
  }
  
  return JSON.parse(jsonMatch[0]);
}
