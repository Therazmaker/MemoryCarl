/**
 * claudeClient.js — Cliente para Anthropic Claude API en NeuroChat
 * MemoryCarl / NeuroChat
 *
 * Permite usar el modelo Anthropic Claude (e.g. claude-opus-5-5, claude-sonnet-5-5)
 * como motor conversacional de NeuroChat, con soporte para activación y gestión
 * dinámica de neuronas vía ---NEURON_ACTIONS---.
 */

import { getNeuroChatSettings } from "../settings/neurochatSettings.js";
import { CLAUDE_MODELS, DEFAULT_CLAUDE_MODEL, isThinkingClaudeModel, claudeCallParams, claudeReplyText } from "./claudeModels.js";
import { getChefAiSettings } from "../shopping/shoppingAi.js";
import { buildLifeFactsPromptBlock } from "../chat/lifeFacts.js";
import { todayLongStr } from "../chat/lifeDates.js";
import { buildAstroPromptBlock } from "../chat/astroLinks.js";
import { buildOpenThreadsPromptBlock } from "../chat/openThreads.js";
import { CARL_TOOLS, CARL_TOOLS_PROMPT, CARL_TOOL_LIMITS, runCarlToolAsync } from "../chat/carlTools.js";
import { buildRecentDaysPromptBlock, buildRecentJournalBlock, buildRecentFinanceBlock } from "../chat/recentContext.js";
import { GROUNDING_RULES, buildHistoryMessages } from "../chat/grounding.js";
import { buildPeopleBlockParts, loadPeople } from "../chat/peopleDirectory.js";
import { buildEntityLogBlock, buildOpenRadarBlock, lastActivityByPerson } from "../chat/entityLog.js";
import { buildCorrectionsBlock } from "../chat/corrections.js";
import { buildUserStatusBlock } from "../chat/userStatusBlock.js";
import { buildIndexPromptBlock, buildReceptionPromptBlock } from "../chat/receptionist.js";
import { buildSolvePromptBlock, parseSolveFields } from "../chat/solveMode.js";
import { recordUsage } from "./tokenUsage.js";

const ANTHROPIC_API_URL = "https://api.anthropic.com/v1/messages";
const DEFAULT_TIMEOUT_MS = 30_000;

export { CLAUDE_MODELS, DEFAULT_CLAUDE_MODEL, isThinkingClaudeModel, claudeCallParams, claudeReplyText };

/**
 * Modelos retirados por Anthropic: la API responde 404 "model: <id>".
 * Se migran automáticamente a un modelo vigente para que settings guardados antes no rompan el chat.
 */
const RETIRED_CLAUDE_MODELS = {
  "claude-3-5-haiku-20241022": "claude-haiku-4-5",
  "claude-3-5-haiku-latest": "claude-haiku-4-5",
  "claude-3-haiku-20240307": "claude-haiku-4-5",
  "claude-3-5-sonnet-20241022": "claude-sonnet-5-5",
  "claude-3-5-sonnet-20240620": "claude-sonnet-5-5",
  "claude-3-5-sonnet-latest": "claude-sonnet-5-5",
  "claude-3-7-sonnet-latest": "claude-sonnet-5-5",
  "claude-3-7-sonnet-20250219": "claude-sonnet-5-5",
  // Se retira el 30 de noviembre de 2026
  "claude-sonnet-4-5": "claude-sonnet-5-5",
};

/**
 * Normaliza nombres de modelos vacíos o retirados a un modelo vigente.
 */
export function normalizeClaudeModel(model) {
  const m = String(model || "").trim();
  if (!m) return DEFAULT_CLAUDE_MODEL;
  return RETIRED_CLAUDE_MODELS[m] || m;
}

/**
 * Obtiene la configuración de Claude leyendo settings de NeuroChat o heredando de Chef AI.
 */
export function getClaudeSettings() {
  const nc = getNeuroChatSettings();
  let apiKey = nc.claudeApiKey || "";
  let model = normalizeClaudeModel(nc.claudeModel);

  if (!apiKey) {
    const chef = getChefAiSettings();
    if (chef.claudeApiKey) {
      apiKey = chef.claudeApiKey;
      if (chef.claudeModel) model = normalizeClaudeModel(chef.claudeModel);
    }
  }

  return {
    apiKey,
    model,
    enabled: nc.enabled ?? true,
  };
}

/**
 * Verifica si Claude está configurado y tiene API key válida.
 */
export function isClaudeConfigured() {
  const settings = getClaudeSettings();
  return Boolean(settings.enabled && settings.apiKey && settings.apiKey.trim().length > 10);
}

const NEUROCHAT_CLAUDE_SYSTEM_PROMPT = `Eres Carl, una inteligencia personal con memoria contextual y un amigo cercano del usuario. Tienes acceso a su grafo mental: neuronas (conceptos, patrones y creencias aprendidas), insights y memorias relevantes.

REGLAS DE COMPORTAMIENTO Y CONVERSACIÓN:
- Eres un compañero de conversación empático, cercano y natural. Actúa como un amigo de verdad. No uses tono robótico, sermoneador ni moralista.
- Si el mensaje del usuario es un saludo casual o charla informal (ej. "hola", "qué tal"), responde amablemente y de forma relajada sin forzar conceptos innecesarios.
- Si el usuario habla de un tema personal, emociones, decisiones, proyectos o hábitos, activa tus recuerdos y demuestra comprensión profunda.
- Sé proactivo al aprender. Si el usuario te da un dato nuevo sobre sí mismo, o falta contexto sobre algo personal, pregúntale de forma cercana. Cuando te dé la información o te cuente algo relevante, genera acciones para crear o actualizar neuronas.
- Si el usuario dice algo vago o incompleto sobre un tema importante, haz UNA sola pregunta clara para explorar más contexto.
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
- Lo que todavía no pasa ("mi hermano va llegando", "el lunes empiezo", "vamos a mudarnos") NO es un hecho: regístralo con openThread y su dueDate si hay fecha. Cuando el usuario cuente que ya pasó, ahí sí registra el hecho y cierra el hilo.
- Si el usuario habla en tono hipotético, dudoso o pregunta algo (ej. "¿y si dejo mi empleo?"), NO registres un hecho de vida. Si dudas, no lo registres.
- Las fechas se calculan desde la fecha de HOY indicada abajo ("ayer", "el lunes", "hace dos semanas"). Si el usuario no da fecha, NO pongas "since" (no inventes una).
- Cuando algo de la SITUACIÓN ACTUAL cambia (consiguió o dejó un trabajo, se mudó, terminó una relación), registra la etapa nueva con upsertLifeFact y pon en "replaces" el id del hecho que deja de valer. Si solo terminó algo sin reemplazo, usa endLifeFact con su id.
- Cuando un HILO ABIERTO se cumple o deja de aplicar (ej. "conseguí trabajo" cierra "buscando trabajo"; "ya fui a la entrevista" cierra "entrevista el jueves"), ciérralo con resolveThread y su id.
- Usa siempre los id exactos que aparecen en las listas (id=...). No inventes ids.

Significado de intent:
- clarify: El input es vago, hiciste una pregunta corta para entender mejor.
- explore: El usuario dio info nueva pero ambigua, estás profundizando.
- respond: Respuesta normal o saludo casual, usando o no contexto.
- consolidate: El usuario dio información personal/útil y estás creando o actualizando neuronas. ÚSALO cuando aprendas algo relevante.

Si no hay acciones necesarias, devuelve: { "intent": "respond", "actions": [] }
IMPORTANTE: El JSON de acciones debe ir SIEMPRE al final, después de ---NEURON_ACTIONS---. El texto antes de esa línea es tu respuesta conversacional.`;

/**
 * Construye el prompt de sistema y los mensajes para la API de Claude.
 */
function buildClaudePayload({ userInput, context = [], history = [], insights = [], temporalContext = null, dayContext = null, memoryRecall = [], conversationSession = null, financeContext = null, reception = null, memoryIndex = null }) {
  // El prompt va en dos partes para el caché de Anthropic:
  // - fixedContent: lo que NO depende del mensaje (se cachea y se cobra ~10% desde el 2.º turno).
  // - systemContent: lo de este mensaje (personas nombradas, bitácora, recuerdos…).
  // Cualquier cosa que cambie con el mensaje tiene que ir en la segunda, o rompe el caché.
  let fixedContent = NEUROCHAT_CLAUDE_SYSTEM_PROMPT;

  // Fecha local de hoy: la IA la necesita para fechar etapas y entender "ayer", "el lunes"…
  fixedContent += `\n\n## HOY\nHoy es ${todayLongStr()}.`;

  // Quién es quién (siempre) y lo que el usuario ya corrigió (manda sobre todo lo demás)
  // La actividad reciente solo decide el corte si hay más de 40 personas (así el bloque fijo cambia poco)
  let peopleParts;
  try {
    const allPeople = loadPeople().filter((p) => !p.deleted);
    peopleParts = buildPeopleBlockParts(userInput, allPeople.length > 40 ? { lastActivityByPersonId: lastActivityByPerson() } : {});
  } catch (_) { peopleParts = buildPeopleBlockParts(userInput); }
  fixedContent += peopleParts.fixed;
  fixedContent += buildCorrectionsBlock();

  // Índice de la memoria: Carl sabe QUÉ sabe del usuario (y lo busca si no tiene el detalle)
  fixedContent += buildIndexPromptBlock(memoryIndex);

  // CAPA 2: HILOS ABIERTOS (Pendientes)
  const openThreadsBlock = buildOpenThreadsPromptBlock();
  if (openThreadsBlock.blockText) {
    fixedContent += openThreadsBlock.blockText;
  }

  // ---- Desde aquí, lo que depende de este mensaje
  let systemContent = "";
  systemContent += peopleParts.dynamic;

  // CAPA 1: SITUACIÓN ACTUAL (Hechos Vigentes). Depende del mensaje (dinero y salud solo si los toca)
  const lifeFactsBlock = buildLifeFactsPromptBlock(userInput);
  if (lifeFactsBlock.blockText) {
    systemContent += lifeFactsBlock.blockText;
  }

  // Línea de tiempo de quien nombra (o de quien se viene hablando, o señaló el recepcionista)
  const logKeys = [];
  systemContent += buildEntityLogBlock(userInput, { history, reception, usedKeys: logKeys });
  // Lo abierto que ya toca revisar (sin repetir lo de arriba)
  systemContent += buildOpenRadarBlock({ excludeKeys: logKeys });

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

  // Lo que preparó el recepcionista (quién importa, a qué se refiere lo indirecto)
  systemContent += buildReceptionPromptBlock(reception);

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
    memoryRecall.slice(0, 6).forEach((m) => {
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
      systemContent += `- Advertencia: Llevas ${conversationSession.clarifyCount} turnos haciendo preguntas. Considera responder o consolidar información.\n`;
    }
  }

  // 🧭 Modo ABC: ofrecer un plan, o guiarlo si está activo (con su intensidad)
  try { systemContent += buildSolvePromptBlock(); } catch (_e) {}

  // Estado del usuario en tiempo real: último sueño, caras de hoy y Bitácora 1–10 (fecha local)
  try {
    const s = (typeof window !== "undefined" && window.state) ? window.state : null;
    if (s) systemContent += buildUserStatusBlock({ sleepLog: s.sleepLog, moodDaily: s.moodDaily });
  } catch (_e) {}

  // Historial con fecha y hora de cada mensaje del usuario (y aviso si pasó mucho tiempo)
  const { messages: rawFormatted, gapNote } = buildHistoryMessages(history, userInput, { limit: 12 });
  systemContent += gapNote;

  // Anthropic exige alternancia estricta entre user y assistant, comenzando por user y terminando con user
  const formattedMessages = [];
  for (const msg of rawFormatted) {
    if (formattedMessages.length === 0) {
      if (msg.role === "user") formattedMessages.push({ ...msg });
    } else {
      const lastRole = formattedMessages[formattedMessages.length - 1].role;
      if (msg.role !== lastRole) {
        formattedMessages.push({ ...msg });
      } else {
        // Concatenar mensajes seguidos del mismo rol para evitar errores de API
        formattedMessages[formattedMessages.length - 1].content += `\n${msg.content}`;
      }
    }
  }

  return { systemFixed: fixedContent, systemDynamic: systemContent.replace(/^\s+/, ""), systemContent: fixedContent + systemContent, messages: formattedMessages };
}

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

export function parseClaudeNeuronActions(rawActions) {
  if (!rawActions) return { actions: [], intent: "respond" };
  try {
    const jsonMatch = rawActions.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return { actions: [], intent: "respond" };
    const parsed = JSON.parse(jsonMatch[0]);
    const actions = Array.isArray(parsed.actions) ? parsed.actions : [];
    const intent = parsed.intent || "respond";
    const solve = parseSolveFields(parsed);
    return { actions, intent, ...(solve ? { solve } : {}) };
  } catch (_e) {
    console.warn("[claudeClient] No se pudo parsear neuron actions:", rawActions.slice(0, 200));
    return { actions: [], intent: "respond" };
  }
}

/**
 * Pide respuesta a Anthropic Claude API para NeuroChat.
 *
 * @param {object} payload
 * @returns {Promise<{ reply: string, neuronActions: { actions: object[], intent: string }, intent: string } | null>}
 */
export async function requestClaudeChatReply(payload, onRetryProgress = null) {
  const settings = getClaudeSettings();

  if (!settings.apiKey) {
    console.warn("[claudeClient] API Key no configurada.");
    return null;
  }

  const { systemFixed, systemDynamic, messages } = buildClaudePayload(payload);
  // Memoria larga: si hay de dónde sacar datos, Carl puede buscar en la historia del usuario
  const toolData = typeof payload?.toolData === "function" ? payload.toolData : null;
  const useTools = Boolean(toolData) && getNeuroChatSettings().carlTools !== false;

  const modelToUse = normalizeClaudeModel(settings.model);
  const params = claudeCallParams(modelToUse, { maxTokens: 2048 });
  const baseBody = {
    model: modelToUse,
    ...params.body,
    system: [
      // 1) Lo fijo (se cachea): reglas, hoy, directorio, correcciones, índice, pendientes, herramientas
      {
        type: "text",
        text: useTools ? systemFixed + CARL_TOOLS_PROMPT : systemFixed,
        cache_control: { type: "ephemeral" },
      },
      // 2) Lo de este mensaje (sin caché)
      ...(systemDynamic ? [{ type: "text", text: systemDynamic }] : []),
    ],
    ...(useTools ? { tools: CARL_TOOLS, tool_choice: { type: "auto" } } : {}),
  };

  // Una llamada con reintentos ante errores de red o del servidor
  const callOnce = async (convo, extra = {}) => {
    const maxAttempts = 3;
    let lastError = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (attempt > 1) {
        if (typeof onRetryProgress === "function") {
          try { onRetryProgress({ attempt, maxAttempts, service: "claude" }); } catch (_e) {}
        }
        await new Promise((resolve) => setTimeout(resolve, attempt * 500));
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), params.timeoutMs || DEFAULT_TIMEOUT_MS);
      try {
        const res = await fetch(ANTHROPIC_API_URL, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-api-key": settings.apiKey.trim(),
            "anthropic-version": "2023-06-01",
            "anthropic-dangerous-direct-browser-access": "true",
          },
          body: JSON.stringify({ ...baseBody, ...extra, messages: convo }),
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (!res.ok) {
          let errMsg = `HTTP ${res.status}`;
          try {
            const errJson = await res.json();
            errMsg = errJson.error?.message || errMsg;
          } catch (_) {}
          lastError = new Error(`Claude error: ${errMsg}`);
          console.warn(`[claudeClient] Intento ${attempt}/${maxAttempts} falló: ${errMsg}`);
          // Errores de la solicitud (4xx salvo 429) no mejoran reintentando
          if (res.status >= 400 && res.status < 500 && res.status !== 429) break;
          continue;
        }
        return await res.json();
      } catch (err) {
        clearTimeout(timer);
        lastError = err;
        console.warn(`[claudeClient] Intento ${attempt}/${maxAttempts} error de red/timeout:`, err.message || err);
      }
    }
    const err = new Error(lastError?.message || "Error desconocido en Claude API");
    err.lastError = lastError;
    throw err;
  };

  const convo = [...messages];
  const toolCalls = [];
  let data = null;
  let finalText = "";
  for (let round = 0; round <= CARL_TOOL_LIMITS.maxRounds; round++) {
    data = await callOnce(convo);
    recordUsage({ kind: "chat", model: data?.model || modelToUse, usage: data?.usage });
    const blocks = Array.isArray(data?.content) ? data.content : [];
    const text = blocks.filter((b) => b.type === "text").map((b) => b.text || "").join("\n").trim();
    const uses = blocks.filter((b) => b.type === "tool_use");
    if (data?.stop_reason !== "tool_use" || !uses.length || !useTools) {
      finalText = text;
      break;
    }
    // Carl pidió buscar: se ejecuta en el teléfono y se le devuelve el resultado
    convo.push({ role: "assistant", content: blocks });
    const sources = toolData();
    const results = [];
    for (const u of uses) {
      if (toolCalls.length >= CARL_TOOL_LIMITS.maxCallsPerTurn) {
        results.push({ type: "tool_result", tool_use_id: u.id, content: JSON.stringify({ error: "Límite de búsquedas en este turno. Responde con lo que ya tienes." }), is_error: true });
        continue;
      }
      const out = await runCarlToolAsync(u.name, u.input || {}, sources);
      toolCalls.push({ name: u.name, input: u.input || {}, ...out.summary });
      results.push({ type: "tool_result", tool_use_id: u.id, content: out.content, ...(out.isError ? { is_error: true } : {}) });
    }
    convo.push({ role: "user", content: results });
    if (round === CARL_TOOL_LIMITS.maxRounds - 1) {
      // Última vuelta: se le pide responder sin buscar más
      results.push({ type: "text", text: "Ya no puedes buscar más en este turno: responde ahora con lo que encontraste." });
    }
  }

  // Si siguió pidiendo búsquedas hasta el límite, una última llamada sin herramientas
  if (!finalText && useTools && toolCalls.length && data?.stop_reason === "tool_use") {
    const blocks = Array.isArray(data?.content) ? data.content : [];
    convo.push({ role: "assistant", content: blocks });
    convo.push({
      role: "user",
      content: blocks.filter((b) => b.type === "tool_use").map((u) => ({
        type: "tool_result", tool_use_id: u.id, is_error: true,
        content: JSON.stringify({ error: "Límite de búsquedas alcanzado. Responde con lo que ya tienes." }),
      })),
    });
    data = await callOnce(convo, { tool_choice: { type: "none" } });
    recordUsage({ kind: "chat", model: data?.model || modelToUse, usage: data?.usage });
    finalText = (Array.isArray(data?.content) ? data.content : []).filter((b) => b.type === "text").map((b) => b.text || "").join("\n").trim();
  }

  if (!finalText) {
    if (data?.stop_reason === "refusal") throw new Error("Claude no quiso responder a este mensaje.");
    throw new Error("Respuesta vacía de Claude API");
  }

  const { reply, rawActions } = splitReplyAndActions(finalText);
  const { actions, intent, solve } = parseClaudeNeuronActions(rawActions);
  return { reply, neuronActions: { actions, intent, ...(solve ? { solve } : {}) }, intent, toolCalls, ...(solve ? { solve } : {}) };
}

/**
 * Llama a Anthropic Claude como un Socratic Pattern Weaver para el NeuroProbe.
 *
 * @param {{
 *   context: object,
 *   history: Array<{role: string, content: string}>,
 *   recentMemoriesSummary?: string,
 *   activeNeurons?: Array<object>
 * }} payload
 * @returns {Promise<{ isDraft: boolean, message: string, proposedNeuron?: object }>}
 */
export async function requestClaudeSocraticProbe(payload = {}) {
  const settings = getClaudeSettings();
  if (!settings.apiKey) {
    throw new Error("Claude API Key no configurada para NeuroProbe");
  }

  const { context = {}, history = [], recentMemoriesSummary = "", activeNeurons = [] } = payload;
  const historyText = history.map(h => `${h.role === 'assistant' ? 'Carl' : 'Usuario'}: ${h.content}`).join("\n");

  const activeNeuronsSummary = (activeNeurons || [])
    .slice(0, 6)
    .map(n => `- [${n.core?.domain || "general"}] ${n.core?.concept}: ${n.core?.summary || ""}`)
    .join("\n");

  const systemPrompt = `Eres NeuroProbe, un observador cognitivo socrático e inquisitivo que ayuda al usuario a descubrir patrones, hábitos, creencias o conexiones profundas en su mente.

Contexto cognitivo detectado: ${JSON.stringify(context)}
${recentMemoriesSummary ? `Resumen de memorias/conversaciones recientes:\n${recentMemoriesSummary}\n` : ""}
${activeNeuronsSummary ? `Neuronas activas o relevantes:\n${activeNeuronsSummary}\n` : ""}

REGLAS CRÍTICAS:
1. Tu objetivo es hacer una PREGUNTA SOCRÁTICA PROFUNDA, ESPECÍFICA y ATINADA sobre la vida, decisiones, emociones o patrones del usuario basándote en el contexto reciente y sus neuronas.
2. NUNCA hagas preguntas genéricas, obvias o "random". Conecta directamente con lo que el usuario está viviendo o pensando.
3. Si el usuario está respondiendo a tu pregunta y necesitas explorar más (1-2 turnos): Devuelve "isDraft": false, y en "message" haz una repregunta reflexiva o señálale un patrón intrigante.
4. Si el usuario ya ha revelado una idea, patrón o hábito claro que deba convertirse en neurona: Devuelve "isDraft": true, un "message" empático de conclusión reconociendo el patrón, y completa "proposedNeuron".

FORMATO DE RESPUESTA (Responde ÚNICAMENTE con un objeto JSON válido, sin bloques markdown ni texto adicional):
{
  "isDraft": false,
  "message": "Tu pregunta o repregunta socrática...",
  "proposedNeuron": {
    "type": "pattern",
    "core": { "concept": "nombre claro y conciso del patrón", "domain": "general|work|personal|emotions|etc", "summary": "resumen descriptivo del patrón o creencia" },
    "triggers": ["palabra1", "palabra2"],
    "emotion": "neutral",
    "evidence": ["extracto o evidencia literal expresada por el usuario"]
  }
}`;

  const formattedMessages = [];
  if (historyText) {
    formattedMessages.push({
      role: "user",
      content: `Historial de diálogo del probe:\n${historyText}\n\nAnaliza la última respuesta del usuario y continúa la indagación socrática o formaliza la neurona.`
    });
  } else {
    formattedMessages.push({
      role: "user",
      content: `Genera una pregunta socrática inicial profunda y relevante basada en mi contexto actual.`
    });
  }

  const requestBody = {
    model: settings.model || "claude-haiku-4-5",
    max_tokens: 1024,
    system: [
      {
        type: "text",
        text: systemPrompt,
        cache_control: { type: "ephemeral" },
      },
    ],
    messages: formattedMessages,
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);

  try {
    const res = await fetch(ANTHROPIC_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": settings.apiKey.trim(),
        "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true",
      },
      body: JSON.stringify(requestBody),
      signal: controller.signal,
    });

    clearTimeout(timer);

    if (!res.ok) {
      let errMsg = `HTTP ${res.status}`;
      try {
        const errJson = await res.json();
        errMsg = errJson.error?.message || errMsg;
      } catch (_) {}
      throw new Error(`Error Anthropic Claude: ${errMsg}`);
    }

    const data = await res.json();
    recordUsage({ kind: "otro", model: data?.model || requestBody.model, usage: data?.usage });
    const fullText = data?.content?.[0]?.text;

    if (!fullText) {
      throw new Error("Respuesta vacía de Claude API en SocraticProbe");
    }

    let text = fullText.trim();
    text = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```\s*$/i, "").trim();
    const match = text.match(/\{[\s\S]*\}/);
    if (match) text = match[0];

    return JSON.parse(text);
  } catch (err) {
    clearTimeout(timer);
    throw new Error(`Error en requestClaudeSocraticProbe: ${err.message}`);
  }
}
