/**
 * neurochat-ui.js — Interfaz de NeuroChat integrada en MemoryCarl
 * MemoryCarl
 *
 * Exporta:
 *   viewNeuroChat()   → HTML string para el tab principal
 *   wireNeuroChat(root) → wiring de eventos DOM
 *   initNeuroChat()   → inicialización del módulo
 */

import { resolveGeminiModel, geminiModelOptionsHtml } from "../ai/geminiModels.js";
import { markSolvePlanSaved } from "./neurochat.js";
import { INTENSITIES, STEPS, loadSolve, startSolve, stopSolve, setIntensity, declineOffer, planToTask } from "./solveMode.js";
import { createTask as mtCreateTask, createStep as mtCreateStep } from "../todo/magicTodoEngine.js";
import { sendMessage, forcePremiumGenerationForMessage, undoMessageLifeChanges, undoMessageMemorySave, getFullChatHistory, getChatHistory, clearChatHistory, getNeurons, submitNeuronFeedback, submitNeuronRemoval, saveMemoryFromMessage, getMemories, getMemoryContextByNeuron } from "./neurochat.js";
import { processDislikeExplanation } from "../neuro/feedback.js";
import { NeuroProbeUI } from "./neuroprobe-ui.js";
import { NEUROPROBE_ENABLED } from "./neuroprobe.js";
import { saveMemory, updateMemory, deleteMemory, autoFixMemory, suggestMemoryMilestone, getAllMemories } from "../memory/memoryStore.js";
import { isNeuroclawConfigured } from "../services/neuroclawClient.js";
import { getPremiumUsageState } from "../neuro/premiumUsage.js";
import {
  getNeuroChatSettings, saveNeuroChatSettings, resetNeuroChatSettings,
  validateNeuroChatSettings, maskApiKey,
} from "../settings/neurochatSettings.js";
import { isGeminiPremiumConfigured, streamGeminiNeuronGeneration } from "../services/geminiPremiumClient.js";
import {
  isOllamaConfigured, getOllamaSettings, saveOllamaSettings, OLLAMA_CLOUD_MODELS, enhanceMemoryWithOllama
} from "../services/ollamaClient.js";
import { isClaudeConfigured, getClaudeSettings, CLAUDE_MODELS } from "../services/claudeClient.js";
import { viewNeuroGraph, wireNeuroGraph } from "./neurograph-ui.js";
import { renderMemoryLinkedNeurons } from "./memory-timeline-ui.js";
import { viewContextWindow, wireContextWindow } from "./context-window-ui.js";
import { renderInsightsPanel } from "./insight-ui.js";
import { RELATION_TYPE_LABELS } from "../neuro/relationStore.js";
import {
  recordResponseFeedback,
  getPendingRelationSuggestions,
  confirmRelation,
  rejectInferredRelation,
  createUserRelation,
} from "../neuro/structuredFeedback.js";
import { viewDayCalendar, viewDayDetail, wireDayCalendar, wireDayDetail, dayUiState } from "../day/day-calendar-ui.js";
import { getAllDays, getDayByDate, repairDaysFromChatHistory } from "../day/dayStore.js";
import { viewCouch, wireCouch } from "./couch-ui.js";
import { viewTdha, wireTdha } from "../tdha/tdha-ui.js";
import { viewJournal, wireJournal } from "./journal-ui.js";
import {
  loadLifeFacts,
  LIFE_FACTS_KEY,
  upsertLifeFact,
  updateLifeFact,
  endLifeFact,
  reactivateLifeFact,
  confirmPendingLifeFact,
  discardPendingLifeFact,
  deleteLifeFact,
  getLifeFacts,
  formatSpan,
  formatShortDate,
  VALID_CATEGORIES,
  AREA_META,
} from "./lifeFacts.js";

import {
  openThread,
  resolveThread,
  deleteThread,
  getOpenThreads,
  updateThread,
  reopenThread,
} from "./openThreads.js";
import { reconcileThreadsWithFacts, undoLifeChanges, describeLifeChange } from "./lifeChanges.js";
import { schedulePush, pushNeurochatNow, pullNeurochat, getSyncStatus, getApiConfig as getSyncApiConfig, queueFullBackfill } from "../services/neurochatSync.js";
import { pendingCount } from "../services/syncOutbox.js";
import { todayLocalStr } from "./lifeDates.js";
import { loadPeople, upsertPerson, deletePerson, closenessOf, findMentions, findPerson, normName } from "./peopleDirectory.js";
import { loadLog, syncPersonNameInLog, personEntries, mergePersonInto, entriesFor } from "./entityLog.js";
import { peopleUiState, filterAndSortPeople, renderPersonMeta, renderPeopleToolbar, renderPersonFormExtras, handlePeopleClick, collectPersonExtras, renderUpcomingDatesCard, renderMergePanel, handleMergeSelect, PEOPLE_UI_CSS } from "./people-ui.js";
import { ppState, renderPersonListRow, listContext, groupHeader, renderAttentionCard, renderPersonProfile, renderInterview, handleProfileClick, sendInterviewInput, startInterview, PERSON_PROFILE_CSS } from "./personProfile-ui.js";
import { renderStory, handleStoryClick, sendStoryInput, PERSON_STORY_CSS } from "./personStory-ui.js";
import { solveBrief } from "./personThemes.js";
import { renderUsageLine, renderUsageSettings, TOKEN_USAGE_CSS } from "./tokenUsage-ui.js";
import { personDebtSummary } from "./personDebts.js";
import { renderLogButton, renderEntityTimeline, renderOtherTimelinesSection, handleLogClick, handleLogChange, handleWithSelect, handleAiCheck, talkStarters, showLogToast, logUiState, personLogKey, ENTITY_LOG_CSS, openQuickLogModal, renderRadarView, renderGlobalTimelineView, renderGlobalTimelineList, radarCounts } from "./entityLog-ui.js";
import { dayDocsAsMemories } from "./carlTools.js";
import { loadCorrections, addCorrection, deleteCorrection, updateCorrection } from "./corrections.js";
import { startDayOneImport } from "./dayoneImport-ui.js";
import { getSemanticStatus, ensureSemanticIndex, getMemorySemanticStatus, ensureMemorySemanticIndex, searchableDocs } from "../neuro/semanticQuery.js";
import { loadDocIndex } from "../memory/memorySemanticIndex.js";
// Carga el índice de memorias para que el estado en Ajustes salga bien desde el principio
void loadDocIndex().catch(() => {});

// ---- Constantes UI ----
const MAX_INPUT_HEIGHT_PX = 140;

// Instancia del probe UI — se crea una sola vez y persiste durante la sesión
let _probeUI = null;
function getProbeUI() {
  if (!_probeUI) {
    _probeUI = new NeuroProbeUI({
      onAnswer: (result) => {
        // Cuando el probe procesa una respuesta, refrescar el side panel
        const root = document.querySelector("#app");
        if (root) rerenderSidePanel(root);
      },
    });
  }
  return _probeUI;
}
const uiState = {
  loading:         false,
  loadingStatusText: "",
  error:           null,
  lastResult:      null,  // NeuroCoreResult
  traceExpanded:   false,
  neuronsExpanded: false,
  talkStarter:     null,     // 💬 Hablar con Carl: { name, hasOpen, picked } atajos sobre el cuadro de texto
  meetOffer:       null,     // 🎙 "No conozco a X, ¿me cuentas?": { name, personId }
  activeTab:       "chat",   // "chat" | "graph" | "context" | "memories" | "days" | "couch"
  settingsOpen:    false,
  settingsMsg:     null,
  settingsApiKeyVisible: false,
  currentMode: "chat",
  interpretationMode: "default",
  // IDs de neuronas de la sesión actual para resaltado en grafo
  sessionState: {
    lastActivatedIds: [],
    lastGeneratedIds: [],
    lastMergedIds:    [],
  },
  feedbackByMessage: {},
  forcingByMessage: {},
  overrideStatus: {},
  streamingNeuronText: "",
  inputHeightPx: null,
  pendingSuggestions: [],
  memoryDraftMessageId: null,
  memorySuggestionText: "",
  memorySearch: "",
  memoryYearsExpanded: {}, // año → true para ver todas sus memorias
  memoryFilters: {
    emotion: "",
    importance: "",
    stage: "",
    tags: "",
    dateFrom: "",
    dateTo: "",
  },
  selectedMemoryId: null,
  memoryComposerOpen: false,
  dislikeExplanationOpenFor: null,
};

const MODE_OPTIONS = [
  { value: "chat", label: "Chat" },
  { value: "journal", label: "Diario emocional" },
  { value: "autobiography", label: "Autobiografía" },
  { value: "exercise", label: "Ejercicio psicológico" },
];

// ---- Helpers ----
function esc(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function fmt(n, digits = 2) {
  return typeof n === "number" ? n.toFixed(digits) : "—";
}

function emotionIcon(emotion) {
  const map = {
    joy: "😊", sadness: "😢", anger: "😠", fear: "😨", surprise: "😲",
    disgust: "🤢", curiosity: "🧐", pride: "🏆", shame: "😔", love: "❤️", neutral: "•",
  };
  return map[emotion] || "•";
}

function timeSince(ts) {
  if (!ts) return "";
  const diff = Date.now() - ts;
  if (diff < 60000)  return "justo ahora";
  if (diff < 3600000) return `hace ${Math.floor(diff / 60000)}m`;
  return new Date(ts).toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" });
}

function renderMarkdown(raw) {
  if (!raw) return "";
  let html = String(raw)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replace(/```[\w]*\n?([\s\S]*?)```/g, (_, code) => `<pre class="ncCode"><code>${code.trim()}</code></pre>`)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/\*(.+?)\*/g, "<em>$1</em>")
    .replace(/^\d+\. (.+)$/gm, "<li>$1</li>")
    .replace(/^[*-] (.+)$/gm, "<li>$1</li>")
    .replace(/^### (.+)$/gm, "<h4 class='ncH4'>$1</h4>")
    .replace(/^## (.+)$/gm, "<h3 class='ncH3'>$1</h3>")
    .replace(/(<li>[\s\S]*?<\/li>)/g, "<ul class=\"ncList\">$1</ul>");

  html = html
    .split(/\n{2,}/)
    .map((para) => (para.startsWith("<") ? para : `<p>${para.replace(/\n/g, "<br>")}</p>`))
    .join("\n")
    .replace(/<\/ul>\s*<ul class="ncList">/g, "");

  return html;
}

// ---- Renderizado de componentes ----

function renderDayRecallCard(msg) {
  const days = Array.isArray(msg?.relevantDays) ? msg.relevantDays : [];
  if (!days.length) return "";
  const items = days.map((day) => `
    <button class="ncRecallItem" data-open-day-detail="${esc(day.date)}">
      <div class="ncRecallItemHead">📅 ${esc(day.date)} — ${day.isMilestone ? "⭐ " : ""}${esc(day.summary?.slice(0, 40) || "Día relevante")}...</div>
      <div class="ncRecallItemMeta">Emoción: ${esc(day.emotion || "neutral")} ${day.isRefined ? "· ✨ Refinado" : ""}</div>
      <div class="ncRecallItemInsight">${esc(day.summary || "").slice(0, 190)}</div>
    </button>`).join("");

  return `
    <details class="ncMemoryRecall ncDayRecall">
      <summary>📅 Días relacionados (${days.length})</summary>
      <div class="ncMemoryRecallList">${items}</div>
    </details>`;
}

// Lo que Carl buscó en tu historia antes de responder (herramientas)
function renderCarlSearchCard(msg) {
  const searches = Array.isArray(msg?.carlSearches) ? msg.carlSearches : [];
  if (!searches.length) return "";
  const memIds = [...new Set(searches.flatMap((s) => s.ids || []))];
  const mems = memIds.length ? getAllMemories().filter((m) => memIds.includes(m.id)).slice(0, 6) : [];
  return `
    <details class="ncMemoryRecall">
      <summary>🔎 Carl buscó en tu historia (${searches.length})</summary>
      <div class="ncMemoryRecallList">
        ${searches.map((s) => `<div class="ncRecallItemMeta">• ${esc(s.label || s.name)} — ${Number(s.count) || 0} resultado${Number(s.count) === 1 ? "" : "s"}</div>`).join("")}
        ${mems.map((m) => `
          <button class="ncRecallItem" data-open-memory-timeline="${esc(m.id)}">
            <div class="ncRecallItemHead">🧠 ${esc(m.date || "—")} — ${esc(m.title || "Memoria")}</div>
          </button>`).join("")}
      </div>
    </details>`;
}

function renderMemoryRecallCard(msg) {
  const recalls = Array.isArray(msg?.memoryRecall) ? msg.memoryRecall.slice(0, 3) : [];
  if (!recalls.length) return "";
  const items = recalls.map((recall) => `
    <button class="ncRecallItem" data-open-memory-timeline="${esc(recall.id || "")}">
      <div class="ncRecallItemHead">🧠 ${esc(recall.date || "—")} — ${esc(recall.title || "Memoria")}</div>
      <div class="ncRecallItemMeta">Emoción: ${esc(recall.emotion || "neutral")} · score ${fmt(recall.score || 0, 2)}</div>
      <div class="ncRecallItemInsight">${esc(recall.insight || "").slice(0, 190)}</div>
    </button>`).join("");

  return `
    <details class="ncMemoryRecall">
      <summary>🧠 Memoria relacionada (${recalls.length})</summary>
      <div class="ncMemoryRecallList">${items}</div>
    </details>`;
}

// Aviso bajo la respuesta cuando la IA cambió la situación de vida (con opción de deshacer)
function renderLifeChangesCard(msg) {
  if (!msg.lifeChanges?.length) return "";
  const undone = Boolean(msg.lifeChangesUndone);
  return `
    <div class="ncLifeCard${undone ? " ncLifeCard--undone" : ""}">
      <div class="ncLifeCardHead">
        <span>${undone ? "Cambios deshechos" : "📌 Actualicé tu situación"}</span>
        ${undone ? "" : `<span class="ncLifeCardBtns">
          <button class="ncGhostBtn" data-goto-now>Ver en Ahora</button>
          <button class="ncGhostBtn" data-undo-life="${esc(msg.messageId || "")}">Deshacer</button>
        </span>`}
      </div>
      <ul class="ncLifeCardList">
        ${msg.lifeChanges.map((c) => { const d = describeLifeChange(c); return `<li>${d.icon} ${esc(d.text)}</li>`; }).join("")}
      </ul>
    </div>`;
}

// 🧭 Modo ABC: oferta (solo en el último mensaje de Carl) y plan listo para guardar
const SOLVE_DAYS = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
const SOLVE_MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
function solveWhen(local) {
  const [d, t] = String(local || "").split("T");
  const [y, m, da] = (d || "").split("-").map(Number);
  const dt = new Date(y, (m || 1) - 1, da || 1);
  if (!Number.isFinite(dt.getTime())) return local;
  return `${SOLVE_DAYS[dt.getDay()]} ${da} ${SOLVE_MONTHS[dt.getMonth()]}, ${t || ""}`.trim();
}

function renderSolveCard(msg, isLast) {
  const sv = msg.solve;
  if (!sv) return "";
  let html = "";
  if (sv.offerSolve && isLast && !loadSolve().active) {
    html += `
      <div class="ncSolveOffer">
        <div class="ncSolveOfferHead">🧭 ¿Lo bajamos a un plan? Elige la intensidad:</div>
        <div class="ncSolveBtns">
          ${Object.entries(INTENSITIES).map(([k, v]) => `<button class="ncSolveBtn ncSolveBtn--${k}" data-solve-start="${k}" title="${esc(v.hint)}">${v.emoji} ${v.label}</button>`).join("")}
          <button class="ncGhostBtn" data-solve-decline>Solo quiero desahogarme</button>
        </div>
      </div>`;
  }
  if (sv.plan?.steps?.length) {
    const saved = Boolean(sv.savedTaskId);
    html += `
      <div class="ncSolvePlan">
        <div class="ncSolvePlanHead">📋 ${esc(sv.plan.title)}</div>
        <ol>${sv.plan.steps.map((st) => `<li>${esc(st.text)}${st.minutes ? ` <span class="ncSolveMin">· ${st.minutes} min</span>` : ""}</li>`).join("")}</ol>
        ${sv.plan.firstStepAt ? `<div class="ncSolvePlanWhen">⏰ Primer paso: ${esc(solveWhen(sv.plan.firstStepAt))}</div>` : ""}
        ${saved
          ? `<div class="ncSolveSaved">✓ Guardado en Magic ToDo${sv.plan.firstStepAt ? " · te aviso a la hora" : ""}</div>`
          : `<button class="ncActionBtn ncActionBtnPrimary" data-solve-save="${esc(msg.messageId || "")}">📋 Guardar el plan en Magic ToDo</button>`}
      </div>`;
  }
  return html;
}

function renderMessage(msg, isLastAssistant = false) {
  const isUser = msg.role === "user";
  const time = timeSince(msg.ts);
  const isApiError = !isUser && (
    msg.replySource === "api_error" ||
    msg.generatedBy === "api_backend_error" ||
    (typeof msg.content === "string" && (msg.content.includes("Error al comunicar") || msg.content.includes("Error al conectar")))
  );

  const bodyHtml = isUser
    ? `<div class="ncMsgBubble">${esc(msg.content)}</div>`
    : `<div class="ncMsgBubble ncMsgBubble--md ${isApiError ? "ncMsgBubble--apiError" : ""}">${renderMarkdown(msg.content)}
        ${isApiError ? `
          <div class="ncRetryActionRow" style="margin-top: 10px;">
            <button class="ncActionBtn ncActionBtnPrimary ncRetryMsgBtn" data-retry-msg-id="${esc(msg.messageId || "")}">🔄 Reintentar respuesta</button>
          </div>` : ""}
      </div>`;

  const responseFeedback = (!isUser && !isApiError && msg.messageId) ? `
    <div class="ncResponseFeedback" data-msg-id="${esc(msg.messageId)}">
      <button class="ncRfBtn" data-rf-rating="useful" data-rf-msg="${esc(msg.messageId)}" title="Útil">Útil</button>
      <button class="ncRfBtn" data-rf-rating="partial" data-rf-msg="${esc(msg.messageId)}" title="Parcialmente útil">Parcial</button>
      <button class="ncRfBtn" data-rf-rating="useless" data-rf-msg="${esc(msg.messageId)}" title="No útil">No útil</button>
      <button class="ncRfBtn ncRfBtn--wrong" data-wrong-msg="${esc(msg.messageId)}" title="Carl dijo algo que no es cierto">🚫 No es así</button>
    </div>` : "";
  const savedNote = !isUser && msg.memorySaved?.length
    ? `<div class="ncSavedNote">${msg.memorySaved.map((m) => {
        const mid = esc(msg.messageId || "");
        const undoBtn = `<button class="ncLinkBtn ncSavedUndo" data-undo-mem="${mid}" data-mem-kind="${esc(m.kind)}" data-mem-id="${esc(m.id || "")}">Deshacer</button>`;
        const lineBtn = (key, text = "Ver línea") => (key ? `<button class="ncLinkBtn ncSavedUndo" data-goto-line="${esc(key)}">${text}</button>` : "");
        let label;
        let actions = "";
        if (m.kind === "mention") {
          label = `<span class="ncMentionTag">💭 ${esc(m.text)}</span>`;
          actions = `${lineBtn(m.entityKey, "Ver")}${m.created || m.prev ? undoBtn : ""}`;
        } else if (m.kind === "person") {
          label = m.created ? `👥 Anoté a ${esc(m.text)}` : `👥 Actualicé a ${esc(m.text)}`;
          actions = `${lineBtn(m.entityKey, "Ver en Ahora")}${m.created && m.id ? undoBtn : ""}`;
        } else if (m.kind === "log" || m.kind === "logClosed") {
          label = m.kind === "log" ? `${m.icon || "📌"} Anoté en la línea de ${esc(m.text)}` : `✓ Cerré: ${esc(m.text)}`;
          actions = `${lineBtn(m.entityKey)}${m.kind === "log" && m.entityKey ? `<button class="ncLinkBtn ncSavedUndo" data-goto-line="${esc(m.entityKey)}" data-edit-log="${esc(m.id)}">Editar</button>` : ""}${undoBtn}`;
        } else {
          label = `✍️ Corrección guardada: ${esc(m.text)}`;
          actions = m.id && m.created !== false ? undoBtn : "";
        }
        return m.undone ? `<s>${label}</s> (deshecho)` : `${label} ${actions}`;
      }).join("<br>")}</div>`
    : "";

  const memoryRecall = !isUser ? renderCarlSearchCard(msg) + renderMemoryRecallCard(msg) : "";
  const dayRecall = !isUser ? renderDayRecallCard(msg) : "";

  return `
    <div class="ncMsg ${isUser ? "ncMsgUser" : "ncMsgAssistant"}" data-msg-id="${esc(msg.messageId || "")}">
      ${bodyHtml}
      ${memoryRecall}
      ${dayRecall}
      ${!isUser ? renderLifeChangesCard(msg) : ""}
      ${!isUser ? renderSolveCard(msg, isLastAssistant) : ""}
      ${savedNote}
      <div class="ncMsgMeta">
        ${isUser && msg.content ? `<button class="ncLinkBtn ncMsgToLine" data-quick-log-msg="${esc(msg.messageId || "")}" data-ts="${esc(msg.ts || "")}" title="Sumar este mensaje a la línea de tiempo de alguien">📜 A línea</button> · ` : ""}${time}${msg.coverage != null ? ` · cobertura ${Math.round(msg.coverage * 100)}%` : ""}
        ${msg.generated > 0 ? ` <span style="color: #4ade80; font-weight: bold;">· 🧠 +${msg.generated} neurona${msg.generated > 1 ? "s" : ""} nueva${msg.generated > 1 ? "s" : ""}</span>` : ""}
      </div>
      ${!isUser ? renderUsageLine(msg) : ""}
      ${responseFeedback}
    </div>`;
}

export function isNeuronFeedbackLocked(feedbackMap = {}, neuronId) {
  return Boolean(feedbackMap && neuronId && feedbackMap[neuronId]);
}

function renderNeuronCard(neuronOrActivated, isGenerated = false, options = {}) {
  // Acepta tanto {neuron, score} como la neurona directa
  const n = neuronOrActivated.neuron || neuronOrActivated;
  const score = neuronOrActivated.score;
  const badge = isGenerated
    ? `<span class="ncBadge ncBadgeNew">nueva</span>`
    : (score != null ? `<span class="ncBadge">${fmt(score, 2)}</span>` : "");

  const temporal = n.temporal || {};
  const temporalBadge = `<span class="ncTag">${esc(temporal.timeContext || "timeless")}</span>`;
  const temporalLine = [temporal.date, temporal.isHistorical ? "histórico" : "", temporal.stage].filter(Boolean).join(" · ");
  const currentFeedback = options.feedbackMap?.[n.id] || null;
  const isRemoved = currentFeedback === "remove";
  const feedbackActions = !isGenerated && options.allowFeedback
    ? `<div class="ncNeuronFeedbackRow">
        <button class="ncFeedbackBtn ${currentFeedback === "like" ? "ncFeedbackBtn--active" : ""}" aria-label="Marcar neurona ${esc(n.core.concept || "sin nombre")} como relevante" data-feedback-neuron="${esc(n.id)}" data-feedback-type="like" ${currentFeedback ? "disabled" : ""} title="Relevante">👍</button>
        <button class="ncFeedbackBtn ${currentFeedback === "dislike" ? "ncFeedbackBtn--active ncFeedbackBtn--negative" : "ncFeedbackBtn--negative"}" aria-label="Marcar neurona ${esc(n.core.concept || "sin nombre")} como no relevante" data-feedback-neuron="${esc(n.id)}" data-feedback-type="dislike" ${currentFeedback ? "disabled" : ""} title="No relevante">👎</button>
        <button class="ncFeedbackBtn ncFeedbackBtn--remove ${isRemoved ? "ncFeedbackBtn--active" : ""}" aria-label="Eliminar neurona ${esc(n.core.concept || "sin nombre")}" data-remove-neuron="${esc(n.id)}" ${isRemoved ? "disabled" : ""} title="Eliminar neurona">❌</button>
        ${currentFeedback && currentFeedback !== "remove" ? `<span class="ncFeedbackState">${currentFeedback === "like" ? "Relevante" : "No relevante"}</span>` : ""}
        ${isRemoved ? `<span class="ncFeedbackState ncFeedbackState--removed">Eliminada</span>` : ""}
      </div>
      ${(currentFeedback === "dislike" || uiState.dislikeExplanationOpenFor === n.id) ? `
      <div class="ncDislikeExplanationBox" style="margin-top: 6px; display: flex; gap: 6px; align-items: center;">
        <input type="text" class="ncSettingsInput" id="ncDislikeReasonInput_${esc(n.id)}" placeholder="¿Por qué no aplicaba aquí? (opcional)" style="font-size: 11px; padding: 4px 8px;" />
        <button class="ncActionBtn" data-submit-dislike-reason="${esc(n.id)}" style="font-size: 10px; padding: 4px 8px; white-space: nowrap;">Enviar</button>
      </div>` : ""}`
    : "";
  return `
    <div class="ncNeuronCard" title="${esc(n.core.summary)}">
      <div class="ncNeuronHead">
        <span class="ncNeuronConcept">${esc(n.core.concept || "—")}</span>
        <span>${emotionIcon(n.emotion)}</span>
        ${badge}
      </div>
      ${neuronOrActivated.components?.reason ? `<div class="ncNeuronMeta" title="Por qué se activó">💡 ${esc(neuronOrActivated.components.reason)}</div>` : ""}
      <div class="ncNeuronMeta">
        <span class="ncTag">${esc(n.core.domain)}</span>
        ${temporalBadge}
        ${temporal.date ? `<span class="ncTag">${esc(temporal.date)}</span>` : ""}
        ${temporal.stage ? `<span class="ncTag">stage:${esc(temporal.stage)}</span>` : ""}
        ${temporalLine ? `<span class="ncTag">🕒 ${esc(temporalLine)}</span>` : ""}
        <span class="ncNeuronW">w: ${fmt(n.weight, 2)}</span>
        ${n.connections?.length ? `<span class="ncNeuronConn">${n.connections.length} conexiones</span>` : ""}
      </div>
      ${n.core.summary ? `<div class="ncNeuronSummary">${esc(n.core.summary)}</div>` : ""}
      ${n.evolution ? `<div class="ncNeuronSummary">Evolution · uso:${n.evolution.usageCount || 0} · ok:${n.evolution.successfulActivations || 0} · fail:${n.evolution.failedActivations || 0} · candidatos:${(n.evolution.triggerCandidates || []).filter((c) => !c.rejected && !c.approved).length || 0}</div>` : ""}
      ${feedbackActions}
    </div>`;
}

function renderPremiumPanel() {
  const r = uiState.lastResult;
  const usageState = getPremiumUsageState({ bootstrapState: r?.bootstrapState });

  // Build usage bar
  const usedPct    = usageState.limit > 0 ? Math.round((usageState.used / usageState.limit) * 100) : 0;
  const usageColor = usedPct >= 90 ? "#fb7185" : usedPct >= 60 ? "#fbbf24" : "#36d399";

  // Premium decision info from last result
  let decisionBadge = "";
  let dedupeBadge   = "";

  if (r) {
    const pd = r.premiumDecision;
    const ds = r.dedupeSummary;
    const summary = summarizePremiumDecision(r);

    if (pd) {
      if (pd.usePremium) {
        decisionBadge = `<span class="ncPremiumBadge ncPremiumUsed">${esc(summary.badge)}</span>`;
      } else {
        decisionBadge = `<span class="ncPremiumBadge ncPremiumSkipped" title="${esc(pd.reasons?.join(" · "))}">${esc(summary.badge)}</span>`;
      }
    }

    if (ds && (ds.merged > 0 || ds.discarded > 0)) {
      const parts = [];
      if (ds.merged   > 0) parts.push(`Merged ${ds.merged}`);
      if (ds.discarded > 0) parts.push(`Discarded ${ds.discarded}`);
      if (ds.saved    > 0) parts.push(`Saved ${ds.saved} new`);
      dedupeBadge = `<span class="ncDedupeBadge">🔀 ${parts.join(" · ")}</span>`;
    }
  }

  return `
    <div class="ncSideSection ncPremiumSection">
      <div class="ncSideSectionTitle">Premium</div>
      <div class="ncPremiumUsageRow">
        <span class="ncPremiumUsageLabel">Hoy: ${usageState.used} / ${usageState.limit}</span>
        <span class="ncPremiumUsageLeft" style="color:${usageColor}">${usageState.remaining} restantes</span>
      </div>
      <div class="ncPremiumBar">
        <div class="ncPremiumBarFill" style="width:${usedPct}%;background:${usageColor}"></div>
      </div>
      ${decisionBadge ? `<div class="ncPremiumDecision">${decisionBadge}</div>` : ""}
      ${r?.bootstrapState ? `<div class="ncPremiumDecisionMeta">Modo semilla: <b>${esc(r.bootstrapState.level)}</b> · modo input: <b>${esc(r.mode || "chat")}</b></div>` : ""}
      ${r?.premiumDecision?.rulePath ? `<div class="ncPremiumDecisionMeta">Ruta policy: ${esc(r.premiumDecision.rulePath)} · perfil: ${esc(usageState.bootstrapSpendingProfile)}</div>` : ""}
      ${dedupeBadge   ? `<div class="ncDedupeRow">${dedupeBadge}</div>` : ""}
    </div>`;
}

export function summarizePremiumDecision(result) {
  const pd = result?.premiumDecision;
  if (!pd) return { badge: "Sin decisión premium", details: [] };
  if (pd.usePremium) {
    const badge = pd.bootstrapState?.enabled
      ? "Aprendizaje premium activado por modo semilla"
      : "Aprendizaje premium activado";
    return { badge, details: pd.reasons || [] };
  }
  const first = pd.reasons?.[0] || "criterios insuficientes";
  return {
    badge: `Aprendizaje premium omitido: ${first}`,
    details: pd.reasons || [],
  };
}

export function shouldShowForcePremiumButton(result) {
  if (!result || !result.messageId) return false;
  if (result.premiumDecision?.usePremium) return false;
  if (result.premiumForcedSuccess) return false;
  const coverage = result?.missingAnalysis?.coverage ?? 1;
  const inputLongEnough = (result?.trace?.classifier?.features?.tokenCount || 0) >= 8;
  return Boolean(
    result?.neuronSuggestion?.hasSuggestion
    || coverage < 0.62
    || inputLongEnough
  );
}

export function getOverrideResultLabel(result) {
  if (!result) return "";
  if (result.premiumForcedSuccess) {
    if ((result.generated || []).length > 0) return `Aprendizaje forzado completado. Se creó ${result.generated.length} neurona nueva.`;
    return "Aprendizaje forzado completado. No se generaron neuronas útiles.";
  }
  if (result.manualOverrideUsed && !result.premiumForcedSuccess) {
    return "Aprendizaje forzado falló o no aportó mejoras.";
  }
  return "";
}

function renderSuggestionPanel(result) {
  if (!result?.neuronSuggestion?.hasSuggestion) return "";
  const reasons = (result.neuronSuggestion.reasons || []).slice(0, 2);
  const firstDraft = result.neuronSuggestion.suggestions?.[0]?.draft || null;
  const messageId = result.messageId;
  const forcing = Boolean(uiState.forcingByMessage[messageId]);
  const done = uiState.overrideStatus[messageId] === "success";
  const failed = uiState.overrideStatus[messageId] === "error";
  const canForce = shouldShowForcePremiumButton(result) && !forcing && !done;
  const draftJson = firstDraft ? esc(JSON.stringify(firstDraft, null, 2)) : "";

  return `
    <div class="ncSideSection ncSuggestionBox">
      <div class="ncSideSectionTitle">Sugerencia de memoria</div>
      <div class="ncSuggestionText">El sistema detectó cobertura floja (${Math.round((result?.missingAnalysis?.coverage || 0) * 100)}%).</div>
      ${reasons.length ? `<div class="ncMissingList">${reasons.map((r) => `<div class="ncMissingItem">• ${esc(r)}</div>`).join("")}</div>` : ""}
      <div class="ncSuggestionActions">
        ${canForce ? `<button class="ncActionBtn ncActionBtnPrimary" data-force-premium="${esc(messageId)}">Forzar Gemini</button>` : ""}
        ${forcing ? `<button class="ncActionBtn" disabled>Forzando…</button>` : ""}
        ${firstDraft ? `<button class="ncActionBtn" data-copy-draft="${esc(messageId)}">Copiar borrador JSON</button>` : ""}
      </div>
      ${forcing ? `<div class="ncStreamingIndicator">Gemini streaming… ${uiState.streamingNeuronText.length} chars</div>` : ""}
      ${firstDraft ? `<pre class="ncSuggestionDraft">${draftJson}</pre>` : ""}
      ${done ? `<div class="ncSuccess">${esc(getOverrideResultLabel(result) || "Aprendizaje forzado completado.")}</div>` : ""}
      ${failed ? `<div class="ncError">No se pudo completar el aprendizaje forzado.</div>` : ""}
    </div>
  `;
}

function renderRelationSuggestions(suggestions, allNeurons) {
  if (!suggestions || suggestions.length === 0) return "";
  const cards = suggestions.map((s) => {
    const srcNeuron = allNeurons.find((n) => n.id === s.sourceId);
    const tgtNeuron = allNeurons.find((n) => n.id === s.targetId);
    if (!srcNeuron || !tgtNeuron) return "";
    const srcLabel = esc(srcNeuron.core?.concept || s.sourceId);
    const tgtLabel = esc(tgtNeuron.core?.concept || s.targetId);
    const typeLabel = esc(RELATION_TYPE_LABELS[s.type] || s.type);
    return `
      <div class="ncRelSuggestion">
        <div class="ncRelSuggestionText">"${srcLabel}" <em>${typeLabel}</em> "${tgtLabel}"</div>
        <div class="ncRelSuggestionActions">
          <button class="ncRelBtn ncRelBtn--confirm" data-suggestion-id="${esc(s.id)}" title="Confirmar relación">Confirmar</button>
          <button class="ncRelBtn ncRelBtn--reject" data-suggestion-id="${esc(s.id)}" data-reject="true" title="Rechazar">No</button>
        </div>
      </div>`;
  }).filter(Boolean).join("");

  if (!cards) return "";
  return `
    <div class="ncSideSection ncRelSection">
      <div class="ncSideSectionTitle">Relaciones detectadas</div>
      <div class="ncRelHint">¿Estas conexiones tienen sentido?</div>
      ${cards}
    </div>`;
}

function renderMobileCoverage() {
  const r = uiState.lastResult;
  if (!r) return "";
  const coverage = r.missingAnalysis?.coverage ?? r.trace?.coverage ?? 0;
  const covPct   = Math.round(coverage * 100);
  const covColor = covPct >= 70 ? "#36d399" : covPct >= 40 ? "#fbbf24" : "#fb7185";
  return `
    <div class="ncMobileCovRow" id="ncMobileCovRow" aria-label="Cobertura ${covPct}%">
      <span class="ncMobileCovLabel" aria-hidden="true">Cobertura</span>
      <div class="ncMobileCovBar" role="progressbar" aria-valuenow="${covPct}" aria-valuemin="0" aria-valuemax="100">
        <div class="ncMobileCovFill" style="width:${covPct}%;background:${covColor}"></div>
      </div>
      <span class="ncMobileCovPct" aria-hidden="true" style="color:${covColor}">${covPct}%</span>
    </div>`;
}

function renderSidePanel() {
  const r = uiState.lastResult;
  if (!r) return `<div class="ncSide${uiState.neuronsExpanded ? " ncSide--expanded" : ""}"><div class="ncSideEmpty">Escribe un mensaje para ver neuronas activadas.</div></div>`;
  const expandedClass = uiState.neuronsExpanded ? " ncSide--expanded" : "";

  const { activated, generated, trace, missingAnalysis } = r;
  const coverage = missingAnalysis?.coverage ?? trace?.coverage ?? 0;
  const covPct   = Math.round(coverage * 100);
  const covColor = covPct >= 70 ? "#36d399" : covPct >= 40 ? "#fbbf24" : "#fb7185";

  const replySourceBadge = (() => {
    const src = r?.replySource || "";
    const mode = r?.replyMode || "";
    const modeLabel = { ollama: "IA Principal", autonomous: "Autónomo", assisted: "Asistido", delegated: "Delegado" }[mode] || "";
    const srcLabel = {
      ollama: "Ollama Cloud",
      gemini: "NeuroClaw",
      assisted: "Gemini asistido",
      local_engine: "Motor local",
      response_pattern: "Patrón aprendido",
      fallback: "Sin contexto",
    }[src] || src;

    if (!srcLabel) return "";
    const modeTag = modeLabel ? ` <span class="ncRSBMode">${modeLabel}</span>` : "";
    const cls = {
      ollama: "ncRSB--ollama",
      gemini: "ncRSB--gemini",
      assisted: "ncRSB--assisted",
      local_engine: "ncRSB--local",
      response_pattern: "ncRSB--pattern",
      fallback: "ncRSB--fallback",
    }[src] || "";
    return `<span class="ncReplySourceBadge ${cls}">${srcLabel}${modeTag}</span>`;
  })();
  const learningBadge = (() => {
    const ke = r?.knowledgeExtracted;
    if (!ke || ke.quality === "low") return "";
    const parts = [];
    if (ke.triggerCandidates > 0) parts.push(`+${ke.triggerCandidates} triggers`);
    if (ke.relationHints > 0) parts.push(`${ke.relationHints} relaciones`);
    if (!parts.length) return "";
    return `<div class="ncLearningBadge">Aprendido: ${parts.join(" · ")}</div>`;
  })();

  const messageId = r.messageId;
  const feedbackMap = uiState.feedbackByMessage[messageId] || r.feedbackForMessage || {};
  const activatedHtml = activated.length
    ? activated.map((a) => renderNeuronCard(a, false, { allowFeedback: true, feedbackMap })).join("")
    : `<div class="ncSideEmpty">Sin neuronas activadas</div>`;

  const generatedHtml = generated.length
    ? generated.map((n) => renderNeuronCard(n, true)).join("")
    : `<div class="ncSideEmpty muted">—</div>`;

  const traceSteps = (trace?.steps || []).map((s) =>
    `<div class="ncTraceStep">+${s.ts}ms <b>${esc(s.step)}</b></div>`
  ).join("");

  const timingEntries = Object.entries(trace?.timing || {}).map(([k, v]) =>
    `<div class="ncTimingRow"><span>${esc(k)}</span><span>${v}ms</span></div>`
  ).join("");

  return `
    <div class="ncSide${expandedClass}">
      <!-- Coverage -->
      <div class="ncSideSection">
        <div class="ncSideSectionTitle">Cobertura</div>
        <div class="ncCoverageBar">
          <div class="ncCoverageFill" style="width:${covPct}%;background:${covColor}"></div>
        </div>
        <div class="ncCoveragePct" style="color:${covColor}">${covPct}%</div>
        ${replySourceBadge ? `<div class="ncReplySource">${replySourceBadge}</div>` : ""}
        ${learningBadge ? `<div class="ncLearningRow">${learningBadge}</div>` : ""}
        ${missingAnalysis?.reasons?.length ? `<div class="ncMissingList">${missingAnalysis.reasons.map(r => `<div class="ncMissingItem">⚠ ${esc(r)}</div>`).join("")}</div>` : ""}
      </div>

      <!-- Premium status -->
      ${renderPremiumPanel()}

      ${renderInsightsPanel(r.insights || [], r.insightSummary || "")}
      ${renderSuggestionPanel(r)}

      <!-- Neuronas activadas -->
      <div class="ncSideSection">
        <div class="ncSideSectionTitle">⚡ Activadas (${activated.length})</div>
        ${activatedHtml}
      </div>

      ${renderRelationSuggestions(uiState.pendingSuggestions || [], getNeurons())}

      <!-- Neuronas generadas -->
      ${generated.length > 0 ? `
      <div class="ncSideSection">
        <div class="ncSideSectionTitle">✨ Generadas (${generated.length})</div>
        ${generatedHtml}
      </div>` : ""}

      <!-- Trace -->
      <div class="ncSideSection">
        <button class="ncCollapseBtn" id="btnTraceToggle">
          ${uiState.traceExpanded ? "▾" : "▸"} Traza
        </button>
        ${uiState.traceExpanded ? `
        <div class="ncTracePanel">
          ${traceSteps}
          <div class="ncTimingSection">
            <div class="ncTimingRow"><span>neuronsEvolved</span><span>${trace?.evolution?.neuronsEvolvedCount || 0}</span></div>
            <div class="ncTimingRow"><span>triggerCandidatesAdded</span><span>${trace?.evolution?.triggerCandidatesAdded || 0}</span></div>
            <div class="ncTimingRow"><span>triggersApproved</span><span>${trace?.evolution?.triggersApproved || 0}</span></div>
            <div class="ncTimingRow"><span>triggersPruned</span><span>${trace?.evolution?.triggersPruned || 0}</span></div>
            <div class="ncTimingRow"><span>weightsAdjusted</span><span>${trace?.evolution?.weightsAdjusted || 0}</span></div>
          </div>
          <div class="ncTimingSection">${timingEntries}</div>
        </div>` : ""}
      </div>
    </div>`;
}

// ---- Settings Modal ----

// ---- Estado de la sincronización con Supabase ----
function fmtAgo(ts) {
  if (!ts) return "nunca";
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return "hace un momento";
  if (s < 3600) return `hace ${Math.round(s / 60)} min`;
  if (s < 86400) return `hace ${Math.round(s / 3600)} h`;
  return new Date(ts).toLocaleDateString("es", { day: "numeric", month: "short" });
}

function renderSyncStatus() {
  const cfg = getSyncApiConfig();
  if (!cfg.key) return `<span class="ncSyncBad">⚠️ Sin API key: NeuroChat no se está guardando en Supabase.</span>`;
  const st = getSyncStatus();
  const via = cfg.source === "app" ? " · usando la key de la app" : "";
  if (!st) return `<span>☁️ Aún no se ha sincronizado${via}.</span>`;
  const pending = pendingCount();
  const push = st.ok && !pending
    ? `<span class="ncSyncOk">✓ Todo en la nube · última subida ${fmtAgo(st.at)}${st.fullData === false ? " (versión resumida: falta la columna data)" : ""}</span>`
    : st.ok
      ? `<span class="ncSyncWarn">⏳ ${pending} cambio${pending === 1 ? "" : "s"} pendiente${pending === 1 ? "" : "s"} de subir · última subida ${fmtAgo(st.at)}</span>`
    : st.partial
      ? `<span class="ncSyncWarn">⚠️ Guardado parcial ${fmtAgo(st.at)}: ${esc(st.message)}</span>`
      : `<span class="ncSyncBad">❌ No se pudo guardar ${fmtAgo(st.at)}${st.httpStatus ? ` (HTTP ${st.httpStatus})` : ""}: ${esc(st.message)}</span>`;
  const pull = st.pullAt
    ? (st.pullOk ? `<span>⬇️ Última restauración ${fmtAgo(st.pullAt)}</span>` : `<span class="ncSyncBad">⬇️ Restauración fallida ${fmtAgo(st.pullAt)}: ${esc(st.pullMessage)}</span>`)
    : "";
  return `${push}${pull ? `<br>${pull}` : ""}<br><span class="ncSyncMuted">Servidor: ${esc(cfg.url)}${via}</span>`;
}

function renderSyncChip() {
  const cfg = getSyncApiConfig();
  const st = getSyncStatus();
  if (!cfg.key || !st || st.ok) return `<span data-sync-chip></span>`;
  return `<span data-sync-chip class="ncSyncChip" title="${esc(st.message || "")}">☁️ sync con error</span>`;
}

function renderVoyageSettingsSection(s) {
  const status = getSemanticStatus(getNeurons());
  const placeholder = s.voyageApiKey ? `${maskApiKey(s.voyageApiKey)} (escribe para reemplazar)` : "pa-… (tu API key de Voyage)";
  const line = !status.configured
    ? "Sin configurar: Carl elige neuronas solo por palabras."
    : status.pending
      ? `Índice: ${status.ready} de ${status.total} neuronas listas. Faltan ${status.pending}${status.lastError ? ` · ${esc(status.lastError)}` : " (se completa solo en segundo plano)"}.`
      : `Índice listo: ${status.total} neuronas.`;
  const memStatus = getMemorySemanticStatus(searchableDocs(getAllMemories(), getAllDays()));
  const memLine = !status.configured
    ? ""
    : memStatus.pending
      ? `Memorias y diario: ${memStatus.ready} de ${memStatus.total} listas. Faltan ${memStatus.pending}${memStatus.lastError ? ` · ${esc(memStatus.lastError)}` : memStatus.running ? " (indexando en segundo plano)" : " (se completa sola mientras usas el chat)"}.`
      : `Memorias y diario: ${memStatus.total} listas para buscar por significado.`;
  return `
          <div class="ncSettingsSection">
            <div class="ncSettingsSectionTitle">🧭 Voyage AI <span class="ncSettingsSectionBadge">Significado</span></div>
            <div class="ncSettingsSectionDesc">Con Voyage, Carl entiende lo que dices aunque uses otras palabras ("estoy reventado" → agotamiento). Usa tus tokens gratis de Voyage; sin clave, todo sigue funcionando por palabras.</div>
            <div class="ncSettingsField">
              <label class="ncSettingsLabel" for="ncsVoyageApiKey">Voyage API key</label>
              <input type="password" id="ncsVoyageApiKey" class="ncSettingsInput" placeholder="${esc(placeholder)}" autocomplete="new-password" value="" />
              <div class="ncSettingsHint">Guardada solo en tu navegador. Para quitarla escribe "borrar".</div>
            </div>
            <div class="ncSettingsHint" id="ncsVoyageStatus">${line}</div>
            ${memLine ? `<div class="ncSettingsHint" id="ncsVoyageMemStatus">${memLine}</div>` : ""}
            ${status.configured ? `<div class="ncSettingsBtns ncSettingsBtnsSmall"><button type="button" class="ncSettingsTestBtn" id="btnVoyageIndex">Indexar ahora</button></div>` : ""}
          </div>`;
}

function renderSettingsModal() {
  const s       = getNeuroChatSettings();
  const maskedKey = s.apiKey ? maskApiKey(s.apiKey) : "";
  const keyPlaceholder = s.apiKey
    ? `${maskedKey} (escribe para reemplazar)`
    : "AIza… (tu API key de Gemini)";
  const premiumConfigured = isGeminiPremiumConfigured();

  // Claude settings
  const claudeS = getClaudeSettings();
  const claudeMaskedKey = claudeS.apiKey ? maskApiKey(claudeS.apiKey) : "";
  const claudeKeyPlaceholder = claudeS.apiKey
    ? `${claudeMaskedKey} (escribe para reemplazar)`
    : "sk-ant-… (tu API key de Claude)";
  const claudeActive = isClaudeConfigured();

  // Ollama settings
  const ollamaS = getOllamaSettings();
  const ollamaMaskedKey = ollamaS.apiKey ? maskApiKey(ollamaS.apiKey) : "";
  const ollamaKeyPlaceholder = ollamaS.apiKey
    ? `${ollamaMaskedKey} (escribe para reemplazar)`
    : "cc049e… (tu API key de Ollama Cloud)";
  const ollamaActive = isOllamaConfigured();

  const claudeStatusBadge = claudeActive
    ? `<span class="ncSettingsBadge ncSettingsBadgeOn">✓ Anthropic Claude activo</span>`
    : `<span class="ncSettingsBadge ncSettingsBadgeOff">Claude no configurado</span>`;

  const ollamaStatusBadge = ollamaActive
    ? `<span class="ncSettingsBadge ncSettingsBadgeOn">✓ Ollama Cloud activo</span>`
    : `<span class="ncSettingsBadge ncSettingsBadgeOff">Ollama no configurado</span>`;

  const statusBadge = premiumConfigured
    ? `<span class="ncSettingsBadge ncSettingsBadgeOn">✓ Gemini Premium activo</span>`
    : `<span class="ncSettingsBadge ncSettingsBadgeOff">Gemini sin API key</span>`;

  const claudeModelOptions = CLAUDE_MODELS.map((m) =>
    `<option value="${esc(m.id)}" ${claudeS.model === m.id ? "selected" : ""}>${esc(m.label)}</option>`
  ).join("");

  const ollamaModelOptions = OLLAMA_CLOUD_MODELS.map((m) =>
    `<option value="${esc(m.id)}" ${ollamaS.model === m.id ? "selected" : ""}>${esc(m.label)}</option>`
  ).join("");

  return `
    <div class="ncSettingsOverlay" id="ncSettingsOverlay">
      <div class="ncSettingsModal">
        <div class="ncSettingsHeader">
          <div class="ncSettingsTitle">⚙️ Configuración NeuroChat</div>
          <button class="ncIconBtn" id="btnSettingsClose">✕</button>
        </div>

        <div class="ncSettingsStatus">
          ${claudeStatusBadge}
          ${ollamaStatusBadge}
          ${statusBadge}
          <span class="ncSettingsStatusSub">${claudeActive ? "Claude AI es el motor principal del chat" : (ollamaActive ? "Ollama Cloud es el motor principal" : (premiumConfigured ? "Gemini Premium activo" : "Solo modo local"))}</span>
        </div>

        ${uiState.settingsMsg ? `<div class="ncSettingsMsg ncSettingsMsgType--${uiState.settingsMsg.type}">${esc(uiState.settingsMsg.text)}</div>` : ""}

        ${renderUsageSettings()}

        <form id="ncSettingsForm" autocomplete="off">

          <!-- ════════ ANTHROPIC CLAUDE ════════ -->
          <div class="ncSettingsSection">
            <div class="ncSettingsSectionTitle">💜 Anthropic Claude <span class="ncSettingsSectionBadge">Motor principal</span></div>
            <div class="ncSettingsSectionDesc">Claude ofrece conversación fluida, empatía y gestión automática de neuronas. Puedes ingresar tu propia API Key o heredarla de Chef AI.</div>

            <!-- API Key Claude -->
            <div class="ncSettingsField">
              <label class="ncSettingsLabel" for="ncsClaudeApiKey">Claude API key</label>
              <div class="ncSettingsKeyRow">
                <input
                  type="${uiState.settingsApiKeyVisible ? "text" : "password"}"
                  id="ncsClaudeApiKey"
                  class="ncSettingsInput"
                  placeholder="${esc(claudeKeyPlaceholder)}"
                  autocomplete="new-password"
                  value=""
                />
                <button type="button" class="ncIconBtn" id="btnToggleClaudeKeyVisibility">
                  ${uiState.settingsApiKeyVisible ? "🙈" : "👁"}
                </button>
              </div>
              <div class="ncSettingsHint">Guardada solo en tu navegador (localStorage). Si la dejas vacía, heredará la clave de Chef AI.</div>
            </div>

            <!-- Modelo Claude -->
            <div class="ncSettingsField">
              <label class="ncSettingsLabel" for="ncsClaudeModel">Modelo Claude</label>
              <select id="ncsClaudeModel" class="ncSettingsInput">
                ${claudeModelOptions}
              </select>
            </div>

            <!-- Memoria larga: herramientas de búsqueda -->
            <div class="ncSettingsField">
              <label class="ncSettingsLabel"><input type="checkbox" id="ncsCarlTools" ${s.carlTools !== false ? "checked" : ""}/> Carl puede buscar en tus memorias y neuronas</label>
              <div class="ncSettingsSectionDesc">Cuando hablas de tu pasado o de alguien, Carl busca en tu historia antes de responder. Esos mensajes cuestan un poco más (centavos).</div>
            </div>

            <!-- Recepcionista: entiende el mensaje y elige qué de la memoria necesita Claude -->
            <div class="ncSettingsField">
              <label class="ncSettingsLabel"><input type="checkbox" id="ncsReceptionist" ${s.receptionist !== false ? "checked" : ""}/> Recepcionista: entiende tu mensaje antes que Carl</label>
              <div class="ncSettingsSectionDesc">Un modelo barato (Claude Haiku) lee tu mensaje, entiende a quién o a qué te refieres ("mi viejo", "lo que te conté") y le prepara a Carl lo que necesita de tu memoria. Carl sigue siendo quien responde. Cada decisión se guarda en el teléfono para que Gemma pueda ganarse el puesto más adelante.</div>
            </div>

            <!-- Botones Claude -->
            <div class="ncSettingsBtns ncSettingsBtnsSmall">
              <button type="button" class="ncSettingsTestBtn" id="btnClaudeTest">Probar conexión Claude</button>
            </div>
          </div>

          <!-- ════════ VOYAGE AI: búsqueda por significado ════════ -->
          ${renderVoyageSettingsSection(s)}

          <!-- ════════ OLLAMA CLOUD (FALLBACK) ════════ -->
          <div class="ncSettingsSection">
            <div class="ncSettingsSectionTitle">🤖 Ollama Cloud <span class="ncSettingsSectionBadge">Motor principal</span></div>
            <div class="ncSettingsSectionDesc">Ollama gestiona el chat y las neuronas automáticamente. Los otros motores actúan como fallback.</div>

            <!-- Toggle Ollama -->
            <label class="ncSettingsRow ncSettingsToggleRow">
              <span class="ncSettingsLabel">Activar Ollama Cloud como motor principal</span>
              <input type="checkbox" id="ncsOllamaEnabled" ${ollamaS.enabled ? "checked" : ""} />
            </label>

            <!-- API Key Ollama -->
            <div class="ncSettingsField">
              <label class="ncSettingsLabel" for="ncsOllamaApiKey">Ollama Cloud API key</label>
              <div class="ncSettingsKeyRow">
                <input
                  type="${uiState.settingsApiKeyVisible ? "text" : "password"}"
                  id="ncsOllamaApiKey"
                  class="ncSettingsInput"
                  placeholder="${esc(ollamaKeyPlaceholder)}"
                  autocomplete="new-password"
                  value=""
                />
                <button type="button" class="ncIconBtn" id="btnToggleOllamaKeyVisibility">
                  ${uiState.settingsApiKeyVisible ? "🙈" : "👁"}
                </button>
              </div>
              <div class="ncSettingsHint">Guardada solo en tu navegador (localStorage). Obtenla en <a href="https://ollama.com/settings/keys" target="_blank" style="color:#818cf8">ollama.com/settings/keys</a></div>
            </div>

            <!-- Base URL Ollama (CORS/Proxy) -->
            <div class="ncSettingsField">
              <label class="ncSettingsLabel" for="ncsOllamaBaseUrl">Base URL (Opcional - útil para CORS/Proxies)</label>
              <div class="ncSettingsKeyRow">
                <input
                  type="text"
                  id="ncsOllamaBaseUrl"
                  class="ncSettingsInput"
                  placeholder="https://ollama.com"
                  value="${esc(ollamaS.baseUrl || "https://ollama.com")}"
                />
              </div>
              <div class="ncSettingsHint">Usa <strong>https://corsproxy.io/?https://ollama.com</strong> si tienes errores de CORS en el navegador.</div>
            </div>

            <!-- Modelo Ollama -->
            <div class="ncSettingsField">
              <label class="ncSettingsLabel" for="ncsOllamaModel">Modelo Ollama Cloud</label>
              <select id="ncsOllamaModel" class="ncSettingsInput">
                ${ollamaModelOptions}
              </select>
            </div>

            <!-- Botones Ollama -->
            <div class="ncSettingsBtns ncSettingsBtnsSmall">
              <button type="button" class="ncSettingsTestBtn" id="btnOllamaTest">Probar conexión Ollama</button>
            </div>
          </div>

          <!-- ════════ CARL API BACKEND ════════ -->
          <div class="ncSettingsSection ncSettingsSectionSecondary">
            <div class="ncSettingsSectionTitle">🌐 Carl API <span class="ncSettingsSectionBadge ncSettingsSectionBadgeSecondary">Backend en la nube</span></div>
            <div class="ncSettingsSectionDesc">Conecta tu instancia de MemoryCarl con el servidor backend en Vercel. Cuando está activo, toda la inteligencia corre en la nube y los datos se guardan en Supabase.</div>

            <div class="ncSettingsField">
              <label class="ncSettingsLabel" for="ncsCarlApiUrl">URL del servidor API</label>
              <input
                type="text"
                id="ncsCarlApiUrl"
                class="ncSettingsInput"
                placeholder="https://tu-proyecto.vercel.app"
                value="${esc(localStorage.getItem('memorycarl_api_url') || '')}"
              />
              <div class="ncSettingsHint">La URL de tu despliegue en Vercel. Si no tienes una, déjalo vacío para usar el modo local.</div>
            </div>

            <div class="ncSettingsField">
              <label class="ncSettingsLabel" for="ncsCarlApiKey">API Key del servidor</label>
              <div class="ncSettingsKeyRow">
                <input
                  type="password"
                  id="ncsCarlApiKey"
                  class="ncSettingsInput"
                  placeholder="Tu clave secreta del servidor"
                  autocomplete="new-password"
                  value=""
                />
              </div>
              <div class="ncSettingsHint">La clave que configuraste en la variable <code>API_SECRET_KEY</code> de Vercel.</div>
            </div>

            <div class="ncSettingsBtns ncSettingsBtnsSmall">
              <button type="button" class="ncSettingsTestBtn" id="btnSyncSupabase" style="color: #4f46e5; border-color: #4f46e5;">☁️ Sincronizar (Backup) a Supabase</button>
              <button type="button" class="ncSettingsTestBtn" id="btnRestoreSupabase" style="color: #0891b2; border-color: #0891b2;">⬇️ Restaurar desde Supabase</button>
            </div>
            <div class="ncSyncStatus" data-sync-status>${renderSyncStatus()}</div>
          </div>

          <!-- ════════ GEMINI PREMIUM (FALLBACK) ════════ -->
          <div class="ncSettingsSection ncSettingsSectionSecondary">
            <div class="ncSettingsSectionTitle">⚡ Gemini Premium <span class="ncSettingsSectionBadge ncSettingsSectionBadgeSecondary">Fallback</span></div>

            <!-- Toggle premium -->
            <label class="ncSettingsRow ncSettingsToggleRow">
              <span class="ncSettingsLabel">Activar generación premium Gemini</span>
              <input type="checkbox" id="ncsPremiumEnabled" ${s.enabled ? "checked" : ""} />
            </label>

            <!-- API Key Gemini -->
            <div class="ncSettingsField">
              <label class="ncSettingsLabel" for="ncsApiKey">Gemini API key</label>
              <div class="ncSettingsKeyRow">
                <input
                  type="${uiState.settingsApiKeyVisible ? "text" : "password"}"
                  id="ncsApiKey"
                  class="ncSettingsInput"
                  placeholder="${esc(keyPlaceholder)}"
                  autocomplete="new-password"
                  value=""
                />
                <button type="button" class="ncIconBtn" id="btnToggleApiKeyVisibility">
                  ${uiState.settingsApiKeyVisible ? "🙈" : "👁"}
                </button>
              </div>
              <div class="ncSettingsHint">La key se guarda solo en tu navegador (localStorage). No se envía a ningún servidor de MemoryCarl.</div>
            </div>

            <!-- Modelo Gemini -->
            <div class="ncSettingsField">
              <label class="ncSettingsLabel" for="ncsModel">Modelo Gemini</label>
              <select id="ncsModel" class="ncSettingsInput">${geminiModelOptionsHtml(s.model)}</select>
              <div class="ncSettingsHint">Se usa en toda la app (Carl, Chef, Semana, Música, Tarot…). Neon y Carbon razonan mejor pero cuestan más.</div>
            </div>

            <!-- Daily limit -->
            <div class="ncSettingsField">
              <label class="ncSettingsLabel" for="ncsDailyLimit">Límite diario de llamadas premium</label>
              <input type="number" id="ncsDailyLimit" class="ncSettingsInput ncSettingsInputSm" value="${s.dailyLimit}" min="1" max="100" />
            </div>

            <!-- Timeout -->
            <div class="ncSettingsField">
              <label class="ncSettingsLabel" for="ncsTimeout">Timeout (ms)</label>
              <input type="number" id="ncsTimeout" class="ncSettingsInput ncSettingsInputSm" value="${s.timeoutMs}" min="1000" max="60000" step="1000" />
            </div>

            <!-- Temperature -->
            <div class="ncSettingsField">
              <label class="ncSettingsLabel" for="ncsTemp">Temperatura (0 – 2)</label>
              <input type="number" id="ncsTemp" class="ncSettingsInput ncSettingsInputSm" value="${s.temperature}" min="0" max="2" step="0.1" />
            </div>

            <!-- Max output tokens -->
            <div class="ncSettingsField">
              <label class="ncSettingsLabel" for="ncsMaxTokens">Max output tokens</label>
              <input type="number" id="ncsMaxTokens" class="ncSettingsInput ncSettingsInputSm" value="${s.maxOutputTokens}" min="256" max="8192" step="256" />
            </div>

            <div class="ncSettingsBtns ncSettingsBtnsSmall">
              <button type="button" class="ncSettingsTestBtn" id="btnSettingsTest">Probar conexión Gemini</button>
            </div>
          </div>

          <!-- Botones principales -->
          <div class="ncSettingsBtns">
            <button type="submit" class="ncSettingsSaveBtn" id="btnSettingsSave">Guardar todo</button>
            <button type="button" class="ncSettingsResetBtn" id="btnSettingsReset">Restaurar por defecto</button>
          </div>
        </form>
      </div>
    </div>`;
}

function nchatInner() {
  const history = getChatHistory();
  const configured = isNeuroclawConfigured();
  const configWarning = configured ? "" : `
    <div class="ncConfigWarn">
      ⚠️ NeuroClaw no está configurado. Las respuestas serán locales.
      Ve a <b>Ajustes</b> para añadir URL y key de NeuroClaw.
    </div>`;

  const totalNeurons = getNeurons().length;
  const claudeActive = isClaudeConfigured();
  const ollamaActive = isOllamaConfigured();
  const premiumConfigured = isGeminiPremiumConfigured();
  const aiDot = claudeActive
    ? `<span class="ncPremiumDot ncPremiumDotOn" title="Claude AI activo (motor principal)">💜</span>`
    : ollamaActive
      ? `<span class="ncPremiumDot ncPremiumDotOn" title="Ollama Cloud activo (motor principal)">🤖</span>`
      : premiumConfigured
        ? `<span class="ncPremiumDot ncPremiumDotOn" title="Gemini premium activo">⚡</span>`
        : `<span class="ncPremiumDot" title="Sin IA configurada">○</span>`;

  const tabChat  = uiState.activeTab === "chat";
  const tabNow   = uiState.activeTab === "now";
  const tabGraph = uiState.activeTab === "graph";
  const tabContext = uiState.activeTab === "context";
  const tabMemories = uiState.activeTab === "memories";
  const tabDays = uiState.activeTab === "days";
  const tabCouch = uiState.activeTab === "couch";
  const tabJournal = uiState.activeTab === "journal";
  const tabTdha = uiState.activeTab === "tdha";
  const showSidePanel = uiState.neuronsExpanded || Boolean(uiState.lastResult) || history.length > 0;

  const settingsModal = uiState.settingsOpen ? renderSettingsModal() : "";

  const chatContent = tabChat ? `
    <div class="ncLayout">
      <!-- Panel principal de chat -->
      <div class="ncMain">
        <div class="ncMessages" id="ncMessages" role="log" aria-live="polite" aria-label="Historial de conversación">${buildMessagesHtml()}</div>

        ${NEUROPROBE_ENABLED ? `<div id="neuroprobe-area"></div>` : ""}

        ${renderMobileCoverage()}

        <div class="ncInputBar">${buildInputBarHtml()}</div>
      </div>

      <!-- Panel lateral con neuronas + trace -->
      ${showSidePanel ? renderSidePanel() : ""}
    </div>` : "";

  const graphContent = tabGraph
    ? viewNeuroGraph(uiState.sessionState)
    : "";
  const contextContent = tabContext
    ? viewContextWindow()
    : "";
  const memoriesContent = tabMemories
    ? renderMemoriesTimeline()
    : "";
  const daysContent = tabDays
    ? (dayUiState.view === "detail" && dayUiState.selectedDayId
        ? viewDayDetail(getAllDays().find((d) => d.id === dayUiState.selectedDayId) || null)
        : viewDayCalendar())
    : "";
  const couchContent = tabCouch
    ? viewCouch()
    : "";

  return `
    <div class="nchatWrap">
      ${ncCss()}
      ${configWarning}

      <!-- Header -->
      <div class="ncHeader">
        <div class="ncHeaderLeft">
          <span class="ncHeaderIcon">🧠</span>
          <div>
            <div class="ncHeaderTitle">NeuroChat ${aiDot}</div>
            <div class="ncHeaderSub">${totalNeurons} neuronas · ${history.filter(m => m.role === "user").length} conversaciones ${renderSyncChip()}</div>
          </div>
        </div>
        <div class="ncHeaderActions">
          <button class="ncIconBtn" id="btnNcCloseSession" title="Cerrar sesión y guardar resumen">💾</button>
          <button class="ncIconBtn" id="btnNcToggleNeurons" title="Ver neuronas">${uiState.neuronsExpanded ? "📱🧠▾" : "📱🧠"}</button>
          ${NEUROPROBE_ENABLED ? `<button class="ncIconBtn" id="btnNcProbe" title="NeuroProbe: pregúntame algo">🔮</button>` : ""}
          <button class="ncIconBtn" id="btnNcClear" title="Limpiar chat">🗑</button>
          <button class="ncIconBtn" id="btnNcSettings" title="Configuración">⚙️</button>
        </div>
      </div>

      <!-- Tabs -->
      <div class="ncTabs">
        <button class="ncTab ${tabChat  ? "ncTab--active" : ""}" id="btnTabChat"><span class="ncTabIcon">💬</span><span class="ncTabLong">Chat</span><span class="ncTabShort">Chat</span></button>
        <button class="ncTab ${tabNow   ? "ncTab--active" : ""}" id="btnTabNow"><span class="ncTabIcon">🧭</span><span class="ncTabLong">Ahora</span><span class="ncTabShort">Ahora</span></button>
        <button class="ncTab ${tabJournal ? "ncTab--active" : ""}" id="btnTabJournal"><span class="ncTabIcon">📓</span><span class="ncTabLong">Diario</span><span class="ncTabShort">Diario</span></button>
        <button class="ncTab ${tabGraph ? "ncTab--active" : ""}" id="btnTabGraph"><span class="ncTabIcon">🕸️</span><span class="ncTabLong">Neuron Graph</span><span class="ncTabShort">Grafo</span></button>
        <button class="ncTab ${tabContext ? "ncTab--active" : ""}" id="btnTabContext"><span class="ncTabIcon">🗂️</span><span class="ncTabLong">Context Window</span><span class="ncTabShort">Contexto</span></button>
        <button class="ncTab ${tabMemories ? "ncTab--active" : ""}" id="btnTabMemories"><span class="ncTabIcon">🕰️</span><span class="ncTabLong">Memorias</span><span class="ncTabShort">Memorias</span></button>
        <button class="ncTab ${tabDays ? "ncTab--active" : ""}" id="btnTabDays"><span class="ncTabIcon">📅</span><span class="ncTabLong">Días</span><span class="ncTabShort">Días</span></button>
        <button class="ncTab ${tabCouch ? "ncTab--active" : ""}" id="btnTabCouch"><span class="ncTabIcon">🛋️</span><span class="ncTabLong">Couch</span><span class="ncTabShort">Couch</span></button>
        <button class="ncTab ${tabTdha ? "ncTab--active" : ""}" id="btnTabTdha"><span class="ncTabIcon">🧩</span><span class="ncTabLong">TDHA</span><span class="ncTabShort">TDHA</span></button>
      </div>

      <!-- Contenido del tab activo -->
      ${chatContent}
      ${tabNow ? renderNowTab() : ""}
      ${tabJournal ? viewJournal() : ""}
      ${graphContent}
      ${contextContent}
      ${memoriesContent}
      ${daysContent}
      ${couchContent}
      ${tabTdha ? viewTdha() : ""}

      <!-- Settings modal -->
      ${settingsModal}
    </div>`;
}

function buildMessagesHtml() {
  const history = getChatHistory();
  const messagesHtml = history.length
    ? (() => {
        const lastId = [...history].reverse().find((m) => m.role === "assistant")?.messageId;
        return history.map((m) => renderMessage(m, m.role === "assistant" && m.messageId === lastId)).join("");
      })()
    : `<div class="ncWelcome">
        <div class="ncWelcomeIcon">🧠</div>
        <div class="ncWelcomeTitle">NeuroChat</div>
        <div class="ncWelcomeSub">Conversación con memoria contextual viva.</div>
      </div>`;
  const statusMsg = uiState.loadingStatusText ? `<span class="ncLoadingStatus" style="font-size:12px;opacity:0.8;margin-left:6px;">${esc(uiState.loadingStatusText)}</span>` : "";
  return `${messagesHtml}
    ${uiState.loading ? `<div class="ncLoading"><span class="ncDot"></span><span class="ncDot"></span><span class="ncDot"></span>${statusMsg}</div>` : ""}
    ${uiState.error ? `<div class="ncError">⚠️ ${esc(uiState.error)}</div>` : ""}`;
}

// 🧭 Barra del modo ABC encima de la caja de texto (activo, o eligiendo intensidad)
function buildSolveBarHtml() {
  const s = loadSolve();
  if (s.active) {
    const it = INTENSITIES[s.intensity];
    const stepTxt = s.step === "done" ? "plan listo" : `${s.step} · ${STEPS[s.step]}`;
    return `
      <div class="ncSolveBar ncSolveBar--${s.intensity}">
        <span class="ncSolveBarTxt">🧭 <b>ABC</b> · ${it.emoji} ${it.label} · ${esc(stepTxt)}</span>
        <span class="ncSolveBarBtns">
          ${Object.entries(INTENSITIES).filter(([k]) => k !== s.intensity).map(([k, v]) => `<button class="ncSolveMini" data-solve-intensity="${k}" title="Cambiar a ${v.label}">${v.emoji}</button>`).join("")}
          <button class="ncSolveMini" data-solve-stop>Salir</button>
        </span>
      </div>`;
  }
  if (uiState.solveMenuOpen) {
    return `
      <div class="ncSolveBar">
        <span class="ncSolveBarTxt">🧭 ${uiState.solveTheme ? `Resolver con ${esc(uiState.solveTheme.name)}: <b>${esc(uiState.solveTheme.label)}</b>` : "Resolver un problema"} · ¿con qué intensidad?</span>
        <span class="ncSolveBarBtns">
          ${Object.entries(INTENSITIES).map(([k, v]) => `<button class="ncSolveMini ncSolveMini--pick" data-solve-start="${k}" title="${esc(v.hint)}">${v.emoji} ${v.label}</button>`).join("")}
          <button class="ncSolveMini" data-solve-menu>✕</button>
        </span>
      </div>`;
  }
  return "";
}

/** Atajos "💬 Hablar sobre X" (desde la línea de una persona o cosa). */
function buildTalkStarterHtml() {
  const t = uiState.talkStarter;
  if (!t) return "";
  return `
    <div class="ncTalkStarter">
      <div class="ncTalkHead"><span>💬 Hablar sobre ${esc(t.name || "esto")}</span><button class="ncTalkClose" data-talk-close title="Quitar atajos" aria-label="Quitar atajos">✕</button></div>
      ${talkStarters(t.name, t.hasOpen).map((c) => `<button class="ncTalkChip ${t.picked === c.id ? "ncTalkChip--on" : ""}" data-talk-chip="${c.id}"><b>${c.icon} ${esc(c.label)}</b><small>${esc(c.hint)}</small></button>`).join("")}
    </div>`;
}

// ---- 🎙 Conocer a alguien nuevo que nombró en el chat ----
const MEET_DISMISSED_KEY = "memorycarl_people_meet_dismissed_v1";

function loadMeetDismissed() {
  try { const v = JSON.parse(localStorage.getItem(MEET_DISMISSED_KEY) || "[]"); return Array.isArray(v) ? v : []; } catch (_e) { return []; }
}

function dismissMeet(name) {
  try {
    const list = loadMeetDismissed();
    const k = normName(name);
    if (k && !list.includes(k)) localStorage.setItem(MEET_DISMISSED_KEY, JSON.stringify([...list, k].slice(-300)));
  } catch (_e) {}
}

/** ¿Nombró a alguien que Carl no conoce (o que Carl acaba de anotar sin saber mucho)? */
export function computeMeetOffer(text, peopleBefore = loadPeople(), peopleNow = loadPeople()) {
  let m;
  try { m = findMentions(text, peopleBefore); } catch (_e) { return null; }
  const dismissed = new Set(loadMeetDismissed());
  // Los que eran desconocidos antes de enviar (Carl pudo anotarlos mientras respondía)
  const fresh = (peopleBefore || []).filter((p) => !p.deleted && p.source !== "user" && !(p.interviews || []).length && !(p.facts || []).length);
  const candidates = [...(m.unknown || []), ...m.known.filter((p) => fresh.includes(p)).map((p) => p.name)];
  // Las palabras de un 🔁 tema ("Dinero y responsabilidades") no son personas
  const themeWords = new Set((peopleBefore || []).flatMap((p) => (p.themes || []).flatMap((t) => normName(t.label).split(/[^a-z0-9ñ]+/))).filter((w) => w.length >= 3));
  for (const name of candidates) {
    if (dismissed.has(normName(name))) continue;
    if (normName(name).split(/\s+/).every((w) => themeWords.has(w))) continue;
    const p = findPerson(name, peopleNow);
    if (p && ((p.interviews || []).length || (p.facts || []).length)) continue;
    return { name: p?.name || name, personId: p?.id || null };
  }
  return null;
}

function buildMeetOfferHtml() {
  const o = uiState.meetOffer;
  if (!o || uiState.loading) return "";
  return `
    <div class="ncMeetOffer">
      🆕 ${o.personId ? `Apenas sé quién es <b>${esc(o.name)}</b>.` : `No conozco a <b>${esc(o.name)}</b>.`} ¿Me cuentas de ${esc(o.name)}? Son 2 minutos y la próxima vez te entiendo mejor.
      <div class="ncMeetBtns">
        <button class="pr" data-meet="go">🎙 Cuéntame</button>
        <button data-meet="later">Luego</button>
        <button data-meet="no">No es alguien importante</button>
      </div>
    </div>`;
}

function buildInputBarHtml() {
  const heightStyle = uiState.inputHeightPx ? `style=\"height:${uiState.inputHeightPx}px\"` : "";
  return `${buildMeetOfferHtml()}${buildTalkStarterHtml()}${buildSolveBarHtml()}
    <select class="ncModeSelect" id="ncModeSelect" ${uiState.loading ? "disabled" : ""}>
      ${MODE_OPTIONS.map((m) => `<option value="${m.value}" ${uiState.currentMode === m.value ? "selected" : ""}>${m.label}</option>`).join("")}
    </select>
    <select class="ncModeSelect ncInterpretSelect" id="ncInterpretSelect" ${uiState.loading ? "disabled" : ""}>
      <option value="default" ${uiState.interpretationMode === "default" ? "selected" : ""}>Lectura: default</option>
      <option value="objective" ${uiState.interpretationMode === "objective" ? "selected" : ""}>Lectura: objetiva</option>
    </select>
    <textarea
      class="ncInput"
      id="ncInput"
      placeholder="Escribe algo…"
      rows="1"
      ${heightStyle}
      ${uiState.loading ? "disabled" : ""}
    ></textarea>
    ${loadSolve().active ? "" : `<button class="ncSolveToggle" data-solve-menu title="Modo ABC: resolver un problema" aria-label="Modo ABC" ${uiState.loading ? "disabled" : ""}>🧭</button>`}
    <button class="ncSendBtn" id="btnNcSend" ${uiState.loading ? "disabled" : ""}>
      ${uiState.loading ? "…" : "↑"}
    </button>
    <button class="ncMemoryBtn" id="btnSaveMemory" ${uiState.loading ? "disabled" : ""}>
      ${esc(uiState.memorySuggestionText || "Guardar como memoria")}
    </button>
  `;
}

// ---- Pestaña Ahora: situación actual, temas en curso y línea de vida ----

// Estado local de la pestaña (qué tarjeta se edita, formularios abiertos, aviso)
const nowState = {
  editId: null,
  threadEditId: null,     // tema (en curso o resuelto) que se está editando
  correctionEditId: null, // corrección que se está editando
  endingId: null,
  addStageOpen: false,
  addThreadOpen: false,
  notice: null,      // cambios hechos automáticamente al abrir la pestaña
  reconciled: false, // la reconciliación hilos ↔ etapas ya corrió en esta sesión
  subTab: "today",   // "today" | "people" | "radar" | "timeline" (se recuerda solo en esta sesión)
};

const NOW_SUBTABS = [
  ["today", "🧭", "Hoy"],
  ["people", "👥", "Personas"],
  ["radar", "👀", "Radar"],
  ["timeline", "📜", "Cronología"],
];

/** Solo para tests: elegir la sub-vista de Ahora sin hacer clic. */
export function setNowSubTabForTest(k) {
  if (NOW_SUBTABS.some(([key]) => key === k)) nowState.subTab = k;
}

/** Solo para tests: mostrar los atajos de "💬 Hablar sobre X" en el chat. */
export function setTalkStarterForTest(t) {
  uiState.talkStarter = t ? { name: t.name, hasOpen: !!t.hasOpen, picked: t.picked || null } : null;
}

/** Solo para tests: abrir el formulario de edición de una persona. */
export function setPersonEditForTest(id) {
  nowState.personEditId = id || null;
}

/** Barra de sub-vistas de Ahora (4 partes iguales; cabe en un teléfono). */
function renderNowSubTabs({ peopleCount = 0, radar = { open: 0, due: 0 } } = {}) {
  return `
    <div class="ncNowPills" role="tablist">
      ${NOW_SUBTABS.map(([k, icon, label]) => {
        const extra = k === "people" && peopleCount ? `<span class="ncNowPillCnt">${peopleCount}</span>`
          : k === "radar" && radar.open ? `<span class="ncNowPillBadge ${radar.due ? "ncNowPillBadge--hot" : ""}" title="${radar.due ? `${radar.due} vencida${radar.due === 1 ? "" : "s"}` : ""}">${radar.open}</span>` : "";
        return `<button class="ncNowPill ${nowState.subTab === k ? "ncNowPill--on" : ""}" role="tab" aria-selected="${nowState.subTab === k}" data-now="subtab" data-id="${k}"><span class="ncNowPillIcon">${icon}</span>${label}${extra}</button>`;
      }).join("")}
    </div>`;
}

function areaMeta(category) {
  return AREA_META[category] || AREA_META.otro;
}

function areaOptions(selected = "otro") {
  return VALID_CATEGORIES.map((c) =>
    `<option value="${c}" ${c === selected ? "selected" : ""}>${areaMeta(c).icon} ${esc(areaMeta(c).label)}</option>`
  ).join("");
}

function daysFromToday(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr || "")) return null;
  const [y, m, d] = dateStr.split("-").map(Number);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((new Date(y, m - 1, d) - today) / 86400000);
}

function dueLabel(dueDate) {
  const diff = daysFromToday(dueDate);
  if (diff == null) return "";
  if (diff < 0) return `<span class="ncDue ncDue--late">venció hace ${formatSpan(dueDate)}</span>`;
  if (diff === 0) return `<span class="ncDue ncDue--soon">es hoy</span>`;
  if (diff === 1) return `<span class="ncDue ncDue--soon">es mañana</span>`;
  return `<span class="ncDue">${diff < 7 ? `en ${diff} días` : formatShortDate(dueDate)}</span>`;
}

function renderStageCard(f) {
  const meta = areaMeta(f.category);
  const isFuture = (daysFromToday(f.since) ?? 0) > 0;
  const head = `
    <div class="ncStageHead">
      <span class="ncStageArea">${meta.icon} ${esc(meta.label)}</span>
      <span class="ncStageSpan">${f.sinceApprox ? "sin fecha exacta" : isFuture ? `empieza ${formatShortDate(f.since)}` : formatSpan(f.since)}</span>
    </div>`;

  if (nowState.editId === f.id) {
    return `
      <div class="ncStage ncStage--editing" style="--area:${meta.color}">
        ${head}
        <textarea class="ncSettingsInput" data-now-field="text" rows="3" maxlength="200">${esc(f.text)}</textarea>
        <div class="ncNowRow">
          <select class="ncSettingsInput" data-now-field="category">${areaOptions(f.category)}</select>
          <input type="date" class="ncSettingsInput" data-now-field="since" value="${esc(f.since)}" title="Desde" />
        </div>
        ${f.status === "ended" ? `
        <div class="ncNowRow">
          <input type="date" class="ncSettingsInput" data-now-field="until" value="${esc(f.until || "")}" title="Hasta" />
          <input class="ncSettingsInput ncNowGrow" data-now-field="endNote" value="${esc(f.endNote || "")}" placeholder="Cómo terminó (opcional)" maxlength="200" />
        </div>` : ""}
        <div class="ncNowRow">
          <button class="ncActionBtn ncActionBtnPrimary" data-now="edit-save" data-id="${esc(f.id)}">Guardar</button>
          <button class="ncActionBtn" data-now="edit-cancel">Cancelar</button>
          <button class="ncActionBtn ncActionBtnDanger ncNowPushRight" data-now="delete-fact" data-id="${esc(f.id)}">Borrar</button>
        </div>
      </div>`;
  }

  if (nowState.endingId === f.id) {
    return `
      <div class="ncStage ncStage--editing" style="--area:${meta.color}">
        ${head}
        <div class="ncStageText">${esc(f.text)}</div>
        <div class="ncNowAsk">¿Cuándo terminó esta etapa?</div>
        <div class="ncNowRow">
          <input type="date" class="ncSettingsInput" data-now-field="until" value="${todayLocalStr()}" max="${todayLocalStr()}" />
          <input class="ncSettingsInput ncNowGrow" data-now-field="endNote" placeholder="Cómo terminó (opcional)" maxlength="200" />
        </div>
        <div class="ncNowRow">
          <button class="ncActionBtn ncActionBtnPrimary" data-now="end-confirm" data-id="${esc(f.id)}">Terminar etapa</button>
          <button class="ncActionBtn" data-now="end-cancel">Cancelar</button>
        </div>
      </div>`;
  }

  return `
    <div class="ncStage" style="--area:${meta.color}">
      ${head}
      <div class="ncStageText">${esc(f.text)}</div>
      <div class="ncStageFoot">
        <span class="ncStageSince">${f.sinceApprox ? `anotado el ${formatShortDate(f.since)} · <button class="ncLinkBtn" data-now="edit" data-id="${esc(f.id)}">poner fecha</button>` : isFuture ? "" : `desde ${formatShortDate(f.since)}`}</span>
        <span class="ncStageActions">
          <button class="ncGhostBtn" data-now="end" data-id="${esc(f.id)}">Terminó</button>
          <button class="ncGhostBtn" data-now="edit" data-id="${esc(f.id)}">Editar</button>
          <button class="ncGhostBtn ncGhostBtn--danger" data-now="wrong-fact" data-id="${esc(f.id)}" title="Carl lo entendió mal">🚫 No es así</button>
        </span>
      </div>
    </div>`;
}

function renderThreadEditForm(t) {
  const meta = areaMeta(t.category);
  const resolved = t.status === "resolved";
  return `
    <div class="ncStage ncStage--editing" style="--area:${meta.color}">
      <textarea class="ncSettingsInput" data-now-field="topic" rows="2" maxlength="200" placeholder="Tema">${esc(t.topic)}</textarea>
      <div class="ncNowRow">
        <select class="ncSettingsInput" data-now-field="category">${areaOptions(t.category)}</select>
        <input type="date" class="ncSettingsInput" data-now-field="openedAt" value="${esc(t.openedAt || "")}" title="Desde cuándo" />
      </div>
      ${resolved ? `
      <div class="ncNowRow">
        <input type="date" class="ncSettingsInput" data-now-field="resolvedAt" value="${esc(t.resolvedAt || "")}" title="Cuándo se resolvió" />
        <input class="ncSettingsInput ncNowGrow" data-now-field="resolution" value="${esc(t.resolution || "")}" placeholder="Cómo se resolvió (opcional)" maxlength="200" />
      </div>` : `
      <div class="ncNowRow">
        <input type="date" class="ncSettingsInput" data-now-field="dueDate" value="${esc(t.dueDate || "")}" title="Fecha tope (opcional)" />
        <input class="ncSettingsInput ncNowGrow" data-now-field="note" value="${esc(t.note || "")}" placeholder="Nota (opcional)" maxlength="200" />
      </div>`}
      <div class="ncNowRow">
        <button class="ncActionBtn ncActionBtnPrimary" data-now="thread-save" data-id="${esc(t.id)}">Guardar</button>
        <button class="ncActionBtn" data-now="thread-cancel">Cancelar</button>
        ${resolved ? `<button class="ncActionBtn" data-now="thread-reopen" data-id="${esc(t.id)}">Sigue en curso</button>` : ""}
        <button class="ncActionBtn ncActionBtnDanger ncNowPushRight" data-now="delete-thread" data-id="${esc(t.id)}">Borrar</button>
      </div>
    </div>`;
}

function renderThreadRow(t) {
  if (nowState.threadEditId === t.id) return renderThreadEditForm(t);
  const meta = areaMeta(t.category);
  return `
    <div class="ncThread" style="--area:${meta.color}">
      <span class="ncThreadIcon">${meta.icon}</span>
      <div class="ncThreadBody">
        <div class="ncThreadTopic">${esc(t.topic)}</div>
        <div class="ncThreadMeta">abierto hace ${formatSpan(t.openedAt)}${t.dueDate ? ` · ${dueLabel(t.dueDate)}` : ""}${t.note ? ` · ${esc(t.note)}` : ""}</div>
      </div>
      <button class="ncGhostBtn ncGhostBtn--ok" data-now="resolve-thread" data-id="${esc(t.id)}" title="Marcar como resuelto">✓ Hecho</button>
      <button class="ncGhostBtn ncGhostBtn--icon" data-now="thread-edit" data-id="${esc(t.id)}" title="Editar" aria-label="Editar tema">✏️</button>
      <button class="ncGhostBtn ncGhostBtn--icon" data-now="wrong-thread" data-id="${esc(t.id)}" title="Carl lo entendió mal" aria-label="No es así">🚫</button>
      <button class="ncGhostBtn ncGhostBtn--icon" data-now="delete-thread" data-id="${esc(t.id)}" title="Borrar" aria-label="Borrar tema">🗑</button>
    </div>`;
}

// Línea de vida de un área: etapas y temas resueltos, del más reciente al más antiguo
function renderAreaTimeline(category, facts, threads) {
  const meta = areaMeta(category);
  const items = [
    ...facts.map((f) => ({ kind: "stage", date: f.since, f })),
    ...threads.map((t) => ({ kind: "thread", date: t.resolvedAt || t.openedAt, t })),
  ].sort((a, b) => b.date.localeCompare(a.date));

  const rows = items.map((it) => {
    if (it.kind === "thread") {
      if (nowState.threadEditId === it.t.id) return `<li class="ncTl ncTl--editing">${renderThreadEditForm(it.t)}</li>`;
      return `
        <li class="ncTl ncTl--thread">
          <span class="ncTlDot"></span>
          <div class="ncTlBody">
            <div class="ncTlTitle">✓ ${esc(it.t.topic)}</div>
            <div class="ncTlMeta">resuelto ${formatShortDate(it.t.resolvedAt)}${it.t.resolution ? ` · ${esc(it.t.resolution)}` : ""}</div>
            <div class="ncTlActions">
              <button class="ncGhostBtn" data-now="thread-edit" data-id="${esc(it.t.id)}">Editar</button>
            </div>
          </div>
        </li>`;
    }
    const f = it.f;
    const active = f.status === "active";
    // Las etapas activas se editan arriba, en "Tu momento"
    if (nowState.editId === f.id && !active) return `<li class="ncTl ncTl--editing">${renderStageCard(f)}</li>`;
    const range = active
      ? `${formatShortDate(f.since)} → hoy · ${formatSpan(f.since)}`
      : `${formatShortDate(f.since)} → ${formatShortDate(f.until)} · ${formatSpan(f.since, f.until)}`;
    return `
      <li class="ncTl ${active ? "ncTl--active" : ""}">
        <span class="ncTlDot"></span>
        <div class="ncTlBody">
          <div class="ncTlTitle">${esc(f.text)}${active ? ` <span class="ncTlNow">ahora</span>` : ""}</div>
          <div class="ncTlMeta">${range}</div>
          ${f.endNote ? `<div class="ncTlNote">${esc(f.endNote)}</div>` : ""}
          ${active ? "" : `
          <div class="ncTlActions">
            <button class="ncGhostBtn" data-now="edit" data-id="${esc(f.id)}">Editar</button>
            <button class="ncGhostBtn" data-now="reactivate" data-id="${esc(f.id)}">Sigue vigente</button>
            <button class="ncGhostBtn ncGhostBtn--danger" data-now="delete-fact" data-id="${esc(f.id)}">Borrar</button>
          </div>`}
        </div>
      </li>`;
  }).join("");

  return `
    <details class="ncTlArea" style="--area:${meta.color}" ${facts.some((f) => f.status === "active") ? "open" : ""}>
      <summary><span>${meta.icon} ${esc(meta.label)}</span><span class="ncTlCount">${items.length}</span></summary>
      <ol class="ncTlList">${rows}</ol>
    </details>`;
}

function renderNowNotice() {
  if (!nowState.notice?.length) return "";
  return `
    <div class="ncNowNotice">
      <div class="ncNowNoticeBody">
        ${nowState.notice.map((c) => { const d = describeLifeChange(c); return `<div>${d.icon} ${esc(d.text)}</div>`; }).join("")}
        <div class="ncNowNoticeWhy">Lo cerré porque empezó una etapa nueva en esa área.</div>
      </div>
      <div class="ncNowNoticeActions">
        <button class="ncGhostBtn" data-now="notice-undo">Deshacer</button>
        <button class="ncGhostBtn ncGhostBtn--icon" data-now="notice-close" aria-label="Cerrar aviso">✕</button>
      </div>
    </div>`;
}

// ---- Personas (directorio fijo) y correcciones ----
// Memorias para sugerir entradas de la línea de tiempo (solo si se está buscando)
// Para "🔎 Buscar en memorias": memorias + Diario + resúmenes de día (sin el chat crudo)
const allLogSources = () => [
  ...getMemories(),
  ...dayDocsAsMemories(getAllDays()).filter((d) => d.source === "diario" || d.source === "dia"),
];
const logOpenSources = () => (logUiState.suggestKey ? allLogSources() : []);

function renderPersonRow(p, _i, _arr, logList = loadLog(), ctx = {}) {
  if (nowState.personEditId === p.id) {
    const allPeople = ctx.people || loadPeople();
    return `
      <div class="ncPerson ncPerson--editing" data-person-card="${esc(p.id)}">
        <div class="ncPplLabel">Editar a ${esc(p.name)}</div>
        <input class="ncSettingsInput" data-person-field="name" value="${esc(p.name)}" maxlength="60" placeholder="Nombre" />
        <textarea class="ncSettingsInput" data-person-field="relation" rows="3" maxlength="300" placeholder="Quién es para ti (ej: mi hermano, mi pareja)">${esc(p.relation || "")}</textarea>
        <input class="ncSettingsInput" data-person-field="aliases" value="${esc((p.aliases || []).join(", "))}" maxlength="200" placeholder="Apodos, separados por coma (opcional)" />
        <textarea class="ncSettingsInput" data-person-field="note" rows="3" maxlength="400" placeholder="Nota para Carl (opcional): algo que siempre debe tener en cuenta de esta persona">${esc(p.note || "")}</textarea>
        ${renderPersonFormExtras(p, allPeople)}
        <div class="ncNowRow">
          <button class="ncActionBtn ncActionBtnPrimary" data-now="person-save" data-id="${esc(p.id)}">Guardar</button>
          <button class="ncActionBtn" data-now="person-cancel">Cancelar</button>
          <button class="ncActionBtn ncActionBtnDanger ncNowPushRight" data-now="person-delete" data-id="${esc(p.id)}">Quitar</button>
        </div>
        ${renderMergePanel(p, allPeople, new Map(allPeople.map((x) => [x.id, entriesFor(`person:${x.id}`, logList).length])))}
      </div>`;
  }
  if (ctx.listCtx) {
    return renderPersonListRow(p, { ...ctx.listCtx, metaHtml: renderPersonMeta(p, { byId: ctx.byId || new Map(), debts: ctx.debts || null }) });
  }
  const logKey = personLogKey(p.id);
  const logOpen = logUiState.openKey === logKey;
  return `
    <div class="ncPerson ${logOpen ? "ncPerson--expanded" : ""}">
      <div class="ncPersonTop">
        <div class="ncPersonBody">
          <div class="ncPersonName">${esc(p.name)}${p.aliases?.length ? ` <span class="ncPersonAlias">(${esc(p.aliases.join(", "))})</span>` : ""}</div>
          <div class="ncPersonRel">${p.relation ? esc(p.relation) : `<em>sin decir quién es</em>`}${p.source === "user" ? "" : ` · <span class="ncPersonSrc">${p.source === "carl" ? "lo anotó Carl" : "de tus neuronas"}</span>`}</div>
          ${p.note ? `<div class="ncPersonRel ncPersonNote">📝 ${esc(p.note)}</div>` : ""}
          ${renderPersonMeta(p, { byId: ctx.byId || new Map(), debts: ctx.debts || null })}
        </div>
        ${renderLogButton(logKey, logList)}
        <button class="ncGhostBtn" data-now="person-edit" data-id="${esc(p.id)}">Editar</button>
      </div>
      ${logOpen ? renderEntityTimeline(logKey, { list: logList, memories: logOpenSources() }) : ""}
    </div>`;
}

function renderPeopleListHtml(people, logList) {
  const { list, debts } = filterAndSortPeople(people, logList);
  const ctx = { people, byId: new Map(people.map((p) => [p.id, p])), debts, listCtx: listContext(people, logList) };
  if (!list.length) return `<div class="ncNowEmpty">Nadie coincide con la búsqueda o el filtro.</div>`;
  // Por cercanía: con encabezados (Núcleo, Frecuente, Lejana)
  const grouped = peopleUiState.sort === "closeness" && list.length > 3;
  let lastGroup = null;
  return list.map((p) => {
    let head = "";
    if (grouped && closenessOf(p) !== lastGroup) { lastGroup = closenessOf(p); head = groupHeader(lastGroup); }
    return head + renderPersonRow(p, 0, null, logList, ctx);
  }).join("");
}

/** Ficha de una persona (o su entrevista, o su formulario de edición). */
function renderPersonProfileView(p, people, logList) {
  if (ppState.interview?.personId === p.id) return renderInterview(p);
  if (ppState.story?.personId === p.id) return renderStory(p);
  if (nowState.personEditId === p.id) {
    return `<div class="ncPpTopBar"><button class="ncGhostBtn" data-now="person-cancel">‹ ${esc(p.name)}</button></div>${renderPersonRow(p, 0, null, logList, { people })}`;
  }
  const byId = new Map(people.map((x) => [x.id, x]));
  let debt = null;
  try { debt = personDebtSummary(p); } catch (_) { debt = null; }
  const key = personLogKey(p.id);
  return renderPersonProfile(p, {
    logList,
    metaHtml: renderPersonMeta(p, { byId, debts: null }),
    debt,
    timelineHtml: renderEntityTimeline(key, { list: logList, memories: logUiState.suggestKey === key ? allLogSources() : [] }),
  });
}

function renderPeopleSection() {
  const people = loadPeople().filter((p) => !p.deleted);
  const logList = loadLog();
  const open = ppState.profileId ? people.find((p) => p.id === ppState.profileId) : null;
  if (ppState.profileId && !open) { ppState.profileId = null; ppState.interview = null; ppState.story = null; ppState.contact = null; }
  if (open) return `<section class="ncNowSection">${renderPersonProfileView(open, people, logList)}</section>`;
  const composer = nowState.personAddOpen ? `
    <div class="ncNowComposer" data-person-card="new">
      <input class="ncSettingsInput" data-person-field="name" maxlength="60" placeholder="Nombre (tal como le dices)" />
      <textarea class="ncSettingsInput" data-person-field="relation" rows="2" maxlength="300" placeholder="Quién es para ti (ej: mi hermano, amiga del trabajo)"></textarea>
      <input class="ncSettingsInput" data-person-field="aliases" maxlength="200" placeholder="Apodos, separados por coma (opcional)" />
      <textarea class="ncSettingsInput" data-person-field="note" rows="2" maxlength="400" placeholder="Nota para Carl (opcional)"></textarea>
      ${renderPersonFormExtras({}, people, { full: false })}
      <div class="ncNowRow">
        <button class="ncActionBtn ncActionBtnPrimary" data-now="person-save" data-id="">Añadir</button>
        <button class="ncActionBtn" data-now="person-add-toggle">Cancelar</button>
      </div>
    </div>` : "";
  const { circlesPresent } = filterAndSortPeople(people, logList);
  return `
    <section class="ncNowSection">
      <div class="ncNowSectionHead">
        <h3>👥 Personas${people.length ? ` <span class="ncNowCount">${people.length}</span>` : ""}</h3>
        <button class="ncGhostBtn" data-now="person-add-toggle">+ Persona</button>
      </div>
      <div class="ncNowHint">Carl usa estos nombres tal cual en cada respuesta. Toca a alguien para ver su ficha: cuándo hablaron por última vez, lo que le gusta, su línea de tiempo y 🎙 una charla corta para que Carl lo conozca mejor.</div>
      ${composer}
      ${renderAttentionCard({ people, logList })}
      ${renderPeopleToolbar({ circlesPresent, total: people.length })}
      ${people.length ? `<div class="ncPeopleList">${renderPeopleListHtml(people, logList)}</div>` : `<div class="ncNowEmpty">Todavía nadie. Añade a las personas importantes o cuéntale a Carl quién es quién.</div>`}
    </section>`;
}

function renderCorrectionsSection() {
  const list = loadCorrections().filter((c) => !c.deleted).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  if (!list.length) return "";
  return `
    <section class="ncNowSection">
      <div class="ncNowSectionHead"><h3>✍️ Correcciones <span class="ncNowCount">${list.length}</span></h3></div>
      <div class="ncNowHint">Lo que le corregiste a Carl. Lo tiene presente siempre y manda sobre todo lo demás.</div>
      <div class="ncThreadList">${list.map((c) => nowState.correctionEditId === c.id ? `
        <div class="ncStage ncStage--editing">
          <textarea class="ncSettingsInput" data-now-field="wrong" rows="2" maxlength="240" placeholder="Lo que Carl dijo o creía mal">${esc(c.wrong || "")}</textarea>
          <textarea class="ncSettingsInput" data-now-field="right" rows="2" maxlength="240" placeholder="Lo cierto">${esc(c.right || "")}</textarea>
          <div class="ncNowRow">
            <button class="ncActionBtn ncActionBtnPrimary" data-now="correction-save" data-id="${esc(c.id)}">Guardar</button>
            <button class="ncActionBtn" data-now="correction-cancel">Cancelar</button>
          </div>
        </div>` : `
        <div class="ncThread">
          <span class="ncThreadIcon">✍️</span>
          <div class="ncThreadBody">
            ${c.wrong ? `<div class="ncThreadMeta">No es cierto: ${esc(c.wrong)}</div>` : ""}
            ${c.right ? `<div class="ncThreadTopic">${esc(c.right)}</div>` : ""}
          </div>
          <button class="ncGhostBtn ncGhostBtn--icon" data-now="correction-edit" data-id="${esc(c.id)}" title="Editar" aria-label="Editar corrección">✏️</button>
          <button class="ncGhostBtn ncGhostBtn--icon" data-now="correction-delete" data-id="${esc(c.id)}" title="Quitar" aria-label="Quitar corrección">🗑</button>
        </div>`).join("")}
      </div>
    </section>`;
}

export function renderNowTab() {
  // Una vez por sesión: cerrar búsquedas que ya se cumplieron (ej. "buscando trabajo" con trabajo nuevo)
  if (!nowState.reconciled) {
    nowState.reconciled = true;
    const changes = reconcileThreadsWithFacts();
    if (changes.length) nowState.notice = changes;
  }

  const pendingFacts = getLifeFacts({ status: "pending" });
  const activeFacts = getLifeFacts({ status: "active" })
    .sort((a, b) => VALID_CATEGORIES.indexOf(a.category) - VALID_CATEGORIES.indexOf(b.category) || b.since.localeCompare(a.since));
  const allFacts = getLifeFacts({ status: "all" }).filter((f) => !f.pendingConfirm);
  const openThreads = getOpenThreads({ status: "open" })
    .sort((a, b) => (a.dueDate || "9999").localeCompare(b.dueDate || "9999") || b.lastMentioned.localeCompare(a.lastMentioned));
  const resolvedThreads = getOpenThreads({ status: "resolved" });

  const pendingHtml = pendingFacts.length ? `
    <section class="ncNowSection ncNowSection--pending">
      <div class="ncNowSectionHead"><h3>Carl cree que…</h3></div>
      ${pendingFacts.map((f) => nowState.editId === f.id ? renderStageCard(f) : `
        <div class="ncStage" style="--area:${areaMeta(f.category).color}">
          <div class="ncStageHead"><span class="ncStageArea">${areaMeta(f.category).icon} ${esc(areaMeta(f.category).label)}</span></div>
          <div class="ncStageText">${esc(f.text)}</div>
          <div class="ncNowRow">
            <button class="ncActionBtn ncActionBtnPrimary" data-now="confirm-pending" data-id="${esc(f.id)}">Sí, es así</button>
            <button class="ncActionBtn" data-now="discard-pending" data-id="${esc(f.id)}">No</button>
            <button class="ncActionBtn" data-now="edit" data-id="${esc(f.id)}">Editar</button>
          </div>
        </div>`).join("")}
    </section>` : "";

  const addStageHtml = nowState.addStageOpen ? `
    <div class="ncNowComposer">
      <input class="ncSettingsInput" id="ncNowNewText" placeholder="¿Qué está pasando? (ej: Trabajo en Empresa B)" maxlength="200" />
      <div class="ncNowRow">
        <select class="ncSettingsInput" id="ncNowNewCat">${areaOptions("trabajo")}</select>
        <input type="date" class="ncSettingsInput" id="ncNowNewSince" value="${todayLocalStr()}" title="Desde cuándo" />
      </div>
      <div class="ncNowRow">
        <button class="ncActionBtn ncActionBtnPrimary" data-now="add-stage-save">Añadir etapa</button>
        <button class="ncActionBtn" data-now="add-stage-toggle">Cancelar</button>
      </div>
      <div class="ncNowHint">En Trabajo y Vivienda, la etapa nueva cierra la anterior.</div>
    </div>` : "";

  const addThreadHtml = nowState.addThreadOpen ? `
    <div class="ncNowComposer">
      <input class="ncSettingsInput" id="ncNowThreadTopic" placeholder="Tema en curso (ej: entrevista el jueves)" maxlength="200" />
      <div class="ncNowRow">
        <select class="ncSettingsInput" id="ncNowThreadCat">${areaOptions("otro")}</select>
        <input type="date" class="ncSettingsInput" id="ncNowThreadDueDate" title="Fecha tope (opcional)" />
      </div>
      <div class="ncNowRow">
        <button class="ncActionBtn ncActionBtnPrimary" data-now="add-thread-save">Añadir tema</button>
        <button class="ncActionBtn" data-now="add-thread-toggle">Cancelar</button>
      </div>
    </div>` : "";

  const timelineAreas = VALID_CATEGORIES
    .map((cat) => ({
      cat,
      facts: allFacts.filter((f) => f.category === cat),
      threads: resolvedThreads.filter((t) => t.category === cat),
    }))
    .filter((a) => a.facts.length + a.threads.length > 0);

  const logList = loadLog();
  const radar = radarCounts(logList);
  const peopleCount = loadPeople().filter((p) => !p.deleted).length;
  const sub = NOW_SUBTABS.some(([k]) => k === nowState.subTab) ? nowState.subTab : "today";
  const header = `
      <div class="ncNowHeader">
        <div class="ncNowTitle">Ahora</div>
        <div class="ncNowSub">Tu situación actual y cómo ha ido cambiando. Carl la tiene presente en cada conversación.</div>
      </div>
      ${renderNowSubTabs({ peopleCount, radar })}`;

  if (sub === "people") {
    return `
    <div class="ncNowWrap">
      ${header}
      ${renderPeopleSection()}
      ${ppState.profileId ? "" : renderOtherTimelinesSection({ memories: logOpenSources() })}
    </div>`;
  }
  if (sub === "radar") {
    return `
    <div class="ncNowWrap">
      ${header}
      ${renderRadarView({ list: logList })}
    </div>`;
  }
  if (sub === "timeline") {
    return `
    <div class="ncNowWrap">
      ${header}
      ${renderGlobalTimelineView({ list: logList })}
    </div>`;
  }

  return `
    <div class="ncNowWrap">
      ${header}

      ${renderNowNotice()}
      ${radar.due ? `
      <button class="ncNowRadarShortcut" data-now="subtab" data-id="radar">
        <span>👀 <b>${radar.due} pendiente${radar.due === 1 ? "" : "s"}</b> por revisar</span><span class="ncNowRadarGo">Ver Radar →</span>
      </button>` : ""}
      ${renderUpcomingDatesCard(loadPeople(), todayLocalStr())}
      ${renderAttentionCard({ logList, compact: true })}
      ${pendingHtml}

      <section class="ncNowSection">
        <div class="ncNowSectionHead">
          <h3>Tu momento</h3>
          <button class="ncGhostBtn" data-now="add-stage-toggle">+ Etapa</button>
        </div>
        ${addStageHtml}
        ${activeFacts.length
          ? `<div class="ncStageGrid">${activeFacts.map(renderStageCard).join("")}</div>`
          : `<div class="ncNowEmpty">Todavía no hay nada aquí. Cuéntale a Carl qué está pasando en tu vida (trabajo, casa, proyectos…) o añade una etapa.</div>`}
      </section>

      <section class="ncNowSection">
        <div class="ncNowSectionHead">
          <h3>En curso${openThreads.length ? ` <span class="ncNowCount">${openThreads.length}</span>` : ""}</h3>
          <button class="ncGhostBtn" data-now="add-thread-toggle">+ Tema</button>
        </div>
        ${addThreadHtml}
        ${openThreads.length
          ? `<div class="ncThreadList">${openThreads.map(renderThreadRow).join("")}</div>`
          : `<div class="ncNowEmpty">Nada pendiente. Cuando menciones algo en curso (una búsqueda, una entrevista, una espera) aparecerá aquí.</div>`}
      </section>

      ${renderCorrectionsSection()}

      ${timelineAreas.length ? `
      <section class="ncNowSection">
        <div class="ncNowSectionHead"><h3>Línea de vida</h3></div>
        ${timelineAreas.map((a) => renderAreaTimeline(a.cat, a.facts, a.threads)).join("")}
      </section>` : ""}
    </div>
  `;
}

function wireNowTabEvents(root) {
  const wrap = root.querySelector(".ncNowWrap");
  if (!wrap) return;
  // Cambiar el tipo en un formulario de bitácora muestra u oculta dirección y "revisar el…"
  wrap.addEventListener("change", (e) => {
    if (e.target.matches?.("[data-ppl-sort]")) {
      peopleUiState.sort = e.target.value;
      const box = wrap.querySelector(".ncPeopleList");
      if (box) box.innerHTML = renderPeopleListHtml(loadPeople().filter((p) => !p.deleted), loadLog());
      return;
    }
    if (handleWithSelect(e.target)) return;
    if (handleAiCheck(e.target)) return;
    if (handleMergeSelect(e.target)) return;
    handleLogChange(e.target);
  });
  // 🎙 Entrevista: Enter envía (Shift+Enter, salto de línea)
  wrap.querySelector("#ncPpInput")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendInterviewInput(wrap, { rerender: ppRerender }); }
  });
  // 📝 Contar algo: Enter envía (Shift+Enter, salto de línea)
  wrap.querySelector("#ncPpStoryInput")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendStoryInput(wrap, { rerender: ppRerender }); }
  });
  // La fila de una persona se abre también con Enter
  wrap.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || !e.target.matches?.(".ncPpRow")) return;
    e.preventDefault();
    e.target.click();
  });
  // Personas: buscar re-pinta solo la lista
  let pplTimer = null;
  wrap.querySelector("#ncPplSearch")?.addEventListener("input", (e) => {
    clearTimeout(pplTimer);
    const val = e.target.value;
    pplTimer = setTimeout(() => {
      peopleUiState.query = val;
      const box = wrap.querySelector(".ncPeopleList");
      if (box) box.innerHTML = renderPeopleListHtml(loadPeople().filter((p) => !p.deleted), loadLog());
    }, 200);
  });
  // Cronología: buscar re-pinta solo la lista (no se pierde el foco del buscador)
  let tlTimer = null;
  wrap.querySelector("#ncTlSearch")?.addEventListener("input", (e) => {
    clearTimeout(tlTimer);
    const val = e.target.value;
    tlTimer = setTimeout(() => {
      logUiState.tlQuery = val;
      logUiState.tlLimit = 40;
      const box = wrap.querySelector(".ncTlList");
      if (box) box.innerHTML = renderGlobalTimelineList();
    }, 200);
  });
  const field = (card, name) => card?.querySelector(`[data-now-field="${name}"]`)?.value?.trim() || "";

  wrap.addEventListener("click", (e) => {
    const logBtn = e.target.closest("[data-log]");
    if (logBtn) {
      const changed = handleLogClick(logBtn, { memories: allLogSources, rerender: () => { if (uiState.activeTab === "now") fullRerender(); }, toast: showLogToast });
      if (logUiState.talkRequest) {
        // 💬 Hablar con Carl: al chat, con atajos sobre esta persona o cosa
        const t = logUiState.talkRequest;
        logUiState.talkRequest = null;
        uiState.talkStarter = { name: t.name, hasOpen: t.hasOpen, picked: null };
        uiState.activeTab = "chat";
        fullRerender();
        return;
      }
      if (logUiState.gotoPeople) {
        // Tocar el nombre en Radar o Cronología lleva a su línea en Personas
        logUiState.gotoPeople = false;
        nowState.subTab = "people";
        if (String(logUiState.openKey || "").startsWith("person:")) { ppState.profileId = logUiState.openKey.slice(7); ppState.interview = null; ppState.story = null; fullRerender(); window.scrollTo?.({ top: 0 }); return; }
        fullRerender();
        scrollToLine(logUiState.openKey);
        return;
      }
      if (changed) fullRerender();
      return;
    }
    const ppBtn = e.target.closest("[data-pp]");
    if (ppBtn) {
      e.preventDefault();
      if (handleStoryClick(ppBtn, { rerender: ppRerender, root: wrap })) return;
      handleProfileClick(ppBtn, {
        rerender: ppRerender,
        root,
        onGotoPeople: () => { nowState.subTab = "people"; nowState.personEditId = null; },
        // 🧭 Resolver un tema que se repite: al chat, con el menú del ABC abierto y el contexto listo
        onSolve: (p, stat) => {
          uiState.solveTheme = { text: solveBrief(p, stat), label: `${stat.theme.icon} ${stat.theme.label}`, name: p.name };
          uiState.solveMenuOpen = true;
          uiState.activeTab = "chat";
          fullRerender();
        },
      });
      return;
    }
    const pplBtn = e.target.closest("[data-ppl]");
    if (pplBtn) {
      e.preventDefault();
      const r = handlePeopleClick(pplBtn, { people: loadPeople() });
      if (r === "rerender") fullRerender();
      return;
    }
    const btn = e.target.closest("[data-now]");
    if (!btn) return;
    const id = btn.dataset.id;
    const card = btn.closest(".ncStage");

    switch (btn.dataset.now) {
      case "subtab":
        if (!NOW_SUBTABS.some(([k]) => k === id)) return;
        nowState.subTab = id;
        break;
      case "add-stage-toggle":
        nowState.addStageOpen = !nowState.addStageOpen;
        break;
      case "add-stage-save": {
        const text = root.querySelector("#ncNowNewText")?.value?.trim();
        if (!text) return;
        upsertLifeFact({
          text,
          category: root.querySelector("#ncNowNewCat")?.value || "otro",
          since: root.querySelector("#ncNowNewSince")?.value || todayLocalStr(),
          source: "user_said",
        });
        nowState.addStageOpen = false;
        break;
      }
      case "edit":
        nowState.editId = id;
        nowState.endingId = null;
        break;
      case "edit-save": {
        const text = field(card, "text");
        if (!text) return;
        const patch = { text, category: field(card, "category"), since: field(card, "since") };
        if (card?.querySelector('[data-now-field="until"]')) {
          patch.until = field(card, "until");
          patch.endNote = field(card, "endNote");
        }
        updateLifeFact(id, patch);
        nowState.editId = null;
        break;
      }
      case "thread-edit":
        nowState.threadEditId = id;
        break;
      case "thread-cancel":
        nowState.threadEditId = null;
        break;
      case "thread-save": {
        const tcard = btn.closest(".ncStage");
        const has = (n) => !!tcard?.querySelector(`[data-now-field="${n}"]`);
        const topic = field(tcard, "topic");
        if (!topic) return;
        const patch = { topic, category: field(tcard, "category"), openedAt: field(tcard, "openedAt") };
        if (has("dueDate")) { patch.dueDate = field(tcard, "dueDate") || null; patch.note = field(tcard, "note"); }
        if (has("resolution")) { patch.resolution = field(tcard, "resolution"); patch.resolvedAt = field(tcard, "resolvedAt"); }
        updateThread(id, patch);
        nowState.threadEditId = null;
        break;
      }
      case "thread-reopen":
        reopenThread(id);
        nowState.threadEditId = null;
        break;
      case "correction-edit":
        nowState.correctionEditId = id;
        break;
      case "correction-cancel":
        nowState.correctionEditId = null;
        break;
      case "correction-save": {
        const ccard = btn.closest(".ncStage");
        if (!field(ccard, "wrong") && !field(ccard, "right")) return;
        updateCorrection(id, { wrong: field(ccard, "wrong"), right: field(ccard, "right") });
        nowState.correctionEditId = null;
        break;
      }
      case "edit-cancel":
        nowState.editId = null;
        break;
      case "end":
        nowState.endingId = id;
        nowState.editId = null;
        break;
      case "end-confirm":
        endLifeFact(id, { until: field(card, "until"), endNote: field(card, "endNote") });
        nowState.endingId = null;
        break;
      case "end-cancel":
        nowState.endingId = null;
        break;
      case "reactivate":
        reactivateLifeFact(id);
        break;
      case "delete-fact":
        if (!confirm("¿Borrar esta etapa? Desaparece también de la línea de vida.")) return;
        deleteLifeFact(id);
        nowState.editId = null;
        break;
      case "confirm-pending":
        confirmPendingLifeFact(id);
        break;
      case "discard-pending":
        discardPendingLifeFact(id);
        break;
      case "add-thread-toggle":
        nowState.addThreadOpen = !nowState.addThreadOpen;
        break;
      case "add-thread-save": {
        const topic = root.querySelector("#ncNowThreadTopic")?.value?.trim();
        if (!topic) return;
        openThread({
          topic,
          category: root.querySelector("#ncNowThreadCat")?.value || null,
          dueDate: root.querySelector("#ncNowThreadDueDate")?.value || null,
        });
        nowState.addThreadOpen = false;
        break;
      }
      case "resolve-thread":
        resolveThread(id);
        break;
      case "delete-thread":
        if (!confirm("¿Borrar este tema?")) return;
        deleteThread(id);
        nowState.threadEditId = null;
        break;
      case "wrong-fact": {
        const f = getLifeFacts({ status: "all" }).find((x) => x.id === id);
        if (!f) return;
        const right = window.prompt(`Carl anotó: "${f.text}".\n¿Qué es lo cierto? (puedes dejarlo vacío)`);
        if (right === null) return;
        addCorrection({ wrong: f.text, right: right.trim(), source: "ahora" });
        deleteLifeFact(id);
        break;
      }
      case "wrong-thread": {
        const t = getOpenThreads({ status: "all" }).find((x) => x.id === id);
        if (!t) return;
        const right = window.prompt(`Carl anotó: "${t.topic}".\n¿Qué es lo cierto? (puedes dejarlo vacío)`);
        if (right === null) return;
        addCorrection({ wrong: t.topic, right: right.trim(), source: "ahora" });
        deleteThread(id);
        break;
      }
      case "person-add-toggle":
        nowState.personAddOpen = !nowState.personAddOpen;
        nowState.personEditId = null;
        break;
      case "person-edit":
        nowState.personEditId = id;
        nowState.personAddOpen = false;
        break;
      case "person-cancel":
        nowState.personEditId = null;
        break;
      case "person-save": {
        const pcard = btn.closest("[data-person-card]");
        const pf = (name) => pcard?.querySelector(`[data-person-field="${name}"]`)?.value?.trim() || "";
        const name = pf("name");
        if (!name) return;
        const saved = upsertPerson({ id: id || undefined, name, relation: pf("relation"), aliases: pf("aliases").split(",").map((a) => a.trim()).filter(Boolean), ...(pcard?.querySelector('[data-person-field="note"]') ? { note: pf("note") } : {}), ...collectPersonExtras(pcard), source: "user" });
        // Si se renombró, su línea de tiempo toma el nombre nuevo
        if (id && saved?.id === id) syncPersonNameInLog(id, saved.name);
        nowState.personEditId = null;
        nowState.personAddOpen = false;
        break;
      }
      case "person-delete": {
        const n = personEntries(id).length;
        if (!confirm(n ? `Tiene ${n} entrada${n === 1 ? "" : "s"} en su línea de tiempo. ¿Quitarla del directorio?` : "¿Quitar a esta persona del directorio?")) return;
        deletePerson(id);
        nowState.personEditId = null;
        if (ppState.profileId === id) ppState.profileId = null;
        break;
      }
      case "person-merge": {
        const into = btn.closest("[data-ppl-merge]")?.querySelector("[data-ppl-merge-into]")?.value;
        if (!into) return;
        const res = mergePersonInto(id, into);
        if (!res) return;
        nowState.personEditId = null;
        logUiState.openKey = `person:${into}`;
        if (ppState.profileId) ppState.profileId = into;
        break;
      }
      case "correction-delete":
        deleteCorrection(id);
        break;
      case "notice-undo":
        undoLifeChanges(nowState.notice || []);
        nowState.notice = null;
        break;
      case "notice-close":
        nowState.notice = null;
        break;
      default:
        return;
    }
    fullRerender();
  });
}

// Por año se muestran las más recientes; el resto con "Ver las N"
const MEMORY_YEAR_PREVIEW = 40;

export function renderMemoriesTimeline() {
  const filters = {
    ...uiState.memoryFilters,
    tags: String(uiState.memoryFilters.tags || "")
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean),
  };
  const memories = getMemories({ query: uiState.memorySearch || "", filters });
  const selectedMemory = memories.find((m) => m.id === uiState.selectedMemoryId) || memories[memories.length - 1] || null;
  const rowsByYear = memories.reduce((acc, m) => {
    const year = String(m.date || "Sin fecha").slice(0, 4) || "Sin fecha";
    if (!acc[year]) acc[year] = [];
    acc[year].push(m);
    return acc;
  }, {});
  const rows = Object.keys(rowsByYear).sort().reverse().map((year) => `
    <div class="ncMemoryGroup">
      <div class="ncMemoryGroupYear">${esc(year)}</div>
      ${(uiState.memoryYearsExpanded[year] ? rowsByYear[year] : rowsByYear[year].slice(-MEMORY_YEAR_PREVIEW)).reverse().map((m) => `
        <button class="ncMemoryCard ${selectedMemory?.id === m.id ? "ncMemoryCard--active" : ""} ${m.isMilestone ? "ncMemoryCard--milestone" : ""}" data-open-memory="${esc(m.id)}">
          <div class="ncMemoryHead">
            <span class="ncMemoryDate">${esc(m.date || "Sin fecha")}</span>
            <span class="ncTag">${esc(m.emotion || "neutral")}</span>
          </div>
          <div class="ncMemoryTitle">${m.isMilestone ? "⭐ " : ""}${esc(m.title || "Sin título")}</div>
          <div class="ncMemoryText">${esc((m.text || "").slice(0, 140))}${(m.text || "").length > 140 ? "…" : ""}</div>
          <div class="ncMemoryMeta">importancia: ${esc(m.importance || "medium")} · tags: ${esc((m.tags || []).join(", ") || "—")} · neuronas: ${(m.linkedNeurons || []).length}</div>
        </button>
      `).join("")}
      ${rowsByYear[year].length > MEMORY_YEAR_PREVIEW && !uiState.memoryYearsExpanded[year]
        ? `<button class="ncActionBtn" data-expand-memory-year="${esc(year)}">Ver las ${rowsByYear[year].length} de ${esc(year)}</button>`
        : ""}
    </div>
  `).join("");

  return `
    <div class="ncMemoriesWrap">
      <div class="ncMemoriesToolbar">
        <input class="ncSettingsInput" id="ncMemorySearch" placeholder="Buscar memorias..." value="${esc(uiState.memorySearch)}" />
        <select class="ncSettingsInput ncSettingsInputSm" id="ncMemoryEmotionFilter">
          <option value="">Emoción</option>
          <option value="joy" ${uiState.memoryFilters.emotion === "joy" ? "selected" : ""}>joy</option>
          <option value="sadness" ${uiState.memoryFilters.emotion === "sadness" ? "selected" : ""}>sadness</option>
          <option value="fear" ${uiState.memoryFilters.emotion === "fear" ? "selected" : ""}>fear</option>
          <option value="anger" ${uiState.memoryFilters.emotion === "anger" ? "selected" : ""}>anger</option>
          <option value="curiosity" ${uiState.memoryFilters.emotion === "curiosity" ? "selected" : ""}>curiosity</option>
          <option value="pride" ${uiState.memoryFilters.emotion === "pride" ? "selected" : ""}>pride</option>
          <option value="shame" ${uiState.memoryFilters.emotion === "shame" ? "selected" : ""}>shame</option>
          <option value="love" ${uiState.memoryFilters.emotion === "love" ? "selected" : ""}>love</option>
          <option value="surprise" ${uiState.memoryFilters.emotion === "surprise" ? "selected" : ""}>surprise</option>
          <option value="disgust" ${uiState.memoryFilters.emotion === "disgust" ? "selected" : ""}>disgust</option>
          <option value="mixed" ${uiState.memoryFilters.emotion === "mixed" ? "selected" : ""}>mixed</option>
          <option value="neutral" ${uiState.memoryFilters.emotion === "neutral" ? "selected" : ""}>neutral</option>
        </select>
        <select class="ncSettingsInput ncSettingsInputSm" id="ncMemoryImportanceFilter">
          <option value="">Importancia</option>
          <option value="high" ${uiState.memoryFilters.importance === "high" ? "selected" : ""}>high</option>
          <option value="medium" ${uiState.memoryFilters.importance === "medium" ? "selected" : ""}>medium</option>
          <option value="low" ${uiState.memoryFilters.importance === "low" ? "selected" : ""}>low</option>
        </select>
        <input class="ncSettingsInput ncSettingsInputSm" id="ncMemoryTagsFilter" placeholder="tags: trabajo,familia" value="${esc(uiState.memoryFilters.tags)}" />
        <input class="ncSettingsInput ncSettingsInputSm" id="ncMemoryStageFilter" placeholder="stage (past/present/future)" value="${esc(uiState.memoryFilters.stage)}" />
        <input class="ncSettingsInput ncSettingsInputSm" id="ncMemoryDateFromFilter" type="date" value="${esc(uiState.memoryFilters.dateFrom)}" />
        <input class="ncSettingsInput ncSettingsInputSm" id="ncMemoryDateToFilter" type="date" value="${esc(uiState.memoryFilters.dateTo)}" />
        <button class="ncActionBtn ncActionBtnPrimary" id="btnNewMemory">Nueva memoria</button>
        <button class="ncActionBtn" id="btnImportDiary" title="Importar un diario exportado de Day One (.zip o .json)">📥 Importar diario</button>
      </div>
      ${uiState.memoryComposerOpen ? renderNewMemoryComposer() : ""}
      <div class="ncMemoriesLayout">
        <div class="ncMemoriesTimeline">${rows || `<div class="ncWelcomeSub">Aún no hay memorias guardadas.</div>`}</div>
        <div class="ncMemoryDetailWrap">${renderMemoryDetail(selectedMemory)}</div>
      </div>
    </div>
  `;
}

export function __setNeuroChatUiStateForTests(patch = {}) {
  Object.assign(uiState, patch);
}

function renderNewMemoryComposer() {
  return `
    <div class="ncNewMemoryComposer">
      <input class="ncSettingsInput" id="ncNewMemoryTitle" placeholder="Título" />
      <textarea class="ncInput" id="ncNewMemoryText" placeholder="Escribe la memoria..." rows="3"></textarea>
      <input class="ncSettingsInput ncSettingsInputSm" id="ncNewMemoryDate" type="date" />
      <input class="ncSettingsInput ncSettingsInputSm" id="ncNewMemoryTags" placeholder="tags separadas por coma" />
      <button class="ncActionBtn ncActionBtnPrimary" id="btnCreateMemory">Guardar memoria</button>
    </div>
  `;
}

function renderMemoryDetail(memory) {
  if (!memory) return `<div class="ncWelcomeSub">Selecciona una memoria para ver el detalle.</div>`;
  const neuronList = renderMemoryLinkedNeurons(memory);
  const relatedInsights = (memory.linkedNeurons || [])
    .flatMap((id) => getMemoryContextByNeuron(id).insights || [])
    .slice(-12)
    .filter(Boolean);
  const dedupedInsights = new Map();
  for (const insight of relatedInsights) {
    const key = `${insight.type || "generic"}::${String(insight.summary || insight.title || "").trim().toLowerCase()}`;
    if (!dedupedInsights.has(key)) dedupedInsights.set(key, insight);
  }
  const insightsHtml = relatedInsights.length
    ? [...dedupedInsights.values()].slice(-5).map((i) => `<li><b>${esc(i.title || i.type || "Insight")}</b>: ${esc(i.summary || "")}</li>`).join("")
    : "<li>Sin insights relacionados aún.</li>";
  const milestoneSuggested = suggestMemoryMilestone(memory);
  return `
    <div class="ncMemoryDetail">
      <div class="ncMemoryDetailHead">
        <input class="ncSettingsInput" id="ncDetailTitle" value="${esc(memory.title || "")}" />
        <label><input type="checkbox" id="ncDetailMilestone" ${memory.isMilestone ? "checked" : ""}/> Hito</label>
      </div>
      <textarea class="ncInput" id="ncDetailText" rows="8">${esc(memory.text || "")}</textarea>
      <div class="ncMemoryDetailMeta">Fecha: ${esc(memory.date || "—")} · Emoción: ${esc(memory.emotion || "neutral")} · Importancia: ${esc(memory.importance || "medium")} · Source: ${esc(memory.source || "chat")}</div>
      <div class="ncMemoryDetailMeta">Temporal stage: ${esc(memory.temporal?.stage || "unknown")} · Contexto: ${esc(memory.context || "chat")}</div>
      <div class="ncMemoryDetailMeta">Tags útiles: ${esc((memory.tags || []).join(", ") || "—")} ${milestoneSuggested ? " · sugerido como hito ⭐" : ""}</div>
      <div class="ncMemoryDetailMeta">Neuronas vinculadas:</div>
      <ul class="ncMemoryLinkedList">${neuronList || "<li>Sin vínculos.</li>"}</ul>
      <div class="ncMemoryDetailMeta">Insights relacionados:</div>
      <ul class="ncMemoryLinkedList">${insightsHtml}</ul>
      <div class="ncSuggestionActions">
        ${isOllamaConfigured() ? `<button class="ncActionBtn" data-improve-memory="${esc(memory.id)}">✨ Mejorar con Ollama</button>` : ""}
        <button class="ncActionBtn" data-autofix-memory="${esc(memory.id)}">Auto-fix memory</button>
        <button class="ncActionBtn ncActionBtnPrimary" data-update-memory="${esc(memory.id)}">Guardar cambios</button>
        <button class="ncActionBtn" data-delete-memory="${esc(memory.id)}">Eliminar</button>
        <button class="ncActionBtn" data-quick-log-memory="${esc(memory.id)}">📜 Sumar a línea</button>
      </div>
    </div>
  `;
}

function rerenderMessages(root) {
  const container = root.querySelector("#ncMessages");
  if (!container) return;
  const scrollBottom = container.scrollHeight - container.scrollTop - container.clientHeight;
  container.innerHTML = buildMessagesHtml();
  if (scrollBottom < 80) container.scrollTop = container.scrollHeight;
  wireMessageEvents(root);
}

function rerenderSidePanel(root) {
  const layout = root.querySelector(".ncLayout");
  if (!layout) {
    fullRerender();
    return;
  }
  const shouldShow = uiState.neuronsExpanded || Boolean(uiState.lastResult) || getChatHistory().length > 0;
  const el = layout.querySelector(".ncSide");
  if (!shouldShow) {
    if (el) el.remove();
    return;
  }
  if (!el) {
    layout.insertAdjacentHTML("beforeend", renderSidePanel());
  } else {
    el.outerHTML = renderSidePanel();
  }
  const side = root.querySelector(".ncSide");
  if (side && window.innerWidth < 640) {
    side.classList.toggle("ncSide--expanded", uiState.neuronsExpanded);
  }
  wireSidePanelEvents(root);
  const activeFeedback = document.activeElement?.getAttribute?.("data-feedback-neuron");
  const activeType = document.activeElement?.getAttribute?.("data-feedback-type");
  if (activeFeedback && activeType) {
    root.querySelector(`[data-feedback-neuron="${activeFeedback}"][data-feedback-type="${activeType}"]`)?.focus();
  }
}

function rerenderInputBar(root) {
  const bar = root.querySelector(".ncInputBar");
  if (!bar) return;
  bar.innerHTML = buildInputBarHtml();
  wireInputBarEvents(root);
}

function rerenderSettingsModal(root) {
  root.querySelector("#ncSettingsOverlay")?.remove();
  const wrap = root.querySelector(".nchatWrap");
  if (!wrap || !uiState.settingsOpen) return;
  wrap.insertAdjacentHTML("beforeend", renderSettingsModal());
  wireSettingsModal(root);
}

function fullRerender() {
  const root = document.querySelector("#app");
  if (!root) return;
  const wrap = root.querySelector(".nchatWrap");
  if (!wrap) {
    root.innerHTML = nchatInner();
  } else {
    wrap.outerHTML = nchatInner();
  }
  wireNeuroChatInner(root);
}

function rerender() {
  const root = document.querySelector("#app");
  if (!root) return;
  const wrap = root.querySelector(".nchatWrap");
  if (!wrap) {
    fullRerender();
    return;
  }
  rerenderMessages(root);
  rerenderSidePanel(root);
  rerenderInputBar(root);
  rerenderSettingsModal(root);
}

// ---- Función principal de vista (llamada desde main.js) ----
export function viewNeuroChat() {
  return nchatInner();
}

// ---- Wiring de eventos ----

async function doSend(root, inputEl, textOverride = null) {
  if (uiState.loading) return;
  const text = textOverride || (inputEl ? inputEl.value.trim() : "");
  if (!text) return;
  if (inputEl && !textOverride) inputEl.value = "";
  uiState.talkStarter = null;
  uiState.meetOffer = null;
  uiState.loading = true;
  uiState.loadingStatusText = "";
  uiState.error = null;
  rerender();
  const peopleBefore = loadPeople();
  try {
    const result = await sendMessage(text, {
      mode: uiState.currentMode,
      interpretationMode: uiState.interpretationMode,
      onRetryProgress: ({ attempt, maxAttempts }) => {
        uiState.loadingStatusText = `Reintentando (${attempt}/${maxAttempts})...`;
        rerender();
      },
    });
    uiState.lastResult = result;
    uiState.loading = false;
    uiState.loadingStatusText = "";
    if (result) {
      if (result.messageId) {
        uiState.feedbackByMessage[result.messageId] = { ...(result.feedbackForMessage || {}) };
        uiState.pendingSuggestions = [];
        uiState.memoryDraftMessageId = result.messageId;
      }
      uiState.memorySuggestionText = result?.memorySuggestion?.suggestSave ? "Guardar como memoria" : "";
      uiState.sessionState.lastActivatedIds = (result.activated || [])
        .map((a) => a.neuron?.id || a.id).filter(Boolean);
      uiState.sessionState.lastGeneratedIds = (result.generated || [])
        .map((n) => n.id).filter(Boolean);
      uiState.sessionState.lastMergedIds = (result.dedupeSummary?.mergedIds || []);

      // ── NeuroProbe: mostrar pregunta si el observe() generó una ──
      result.userInput = result.userInput || text;
      if (NEUROPROBE_ENABLED) getProbeUI().update(result);
      uiState.meetOffer = computeMeetOffer(text, peopleBefore);
    }
  } catch (err) {
    console.error("[NeuroChat]", err);
    uiState.error = err.message || "Error desconocido";
    uiState.loading = false;
    uiState.loadingStatusText = "";
  }
  rerender();
  const rootEl = document.querySelector("#app");
  if (rootEl) {
    wireSidePanelEvents(rootEl);
    wireMessageEvents(rootEl);
  }
}

function wireInputBarEvents(root) {
  const bar = root.querySelector(".ncInputBar");
  if (bar) {
    bar.querySelectorAll("[data-solve-menu]").forEach((b) => bindOnce(b, () => { uiState.solveMenuOpen = !uiState.solveMenuOpen; if (!uiState.solveMenuOpen) uiState.solveTheme = null; rerenderInputBar(root); }));
    bar.querySelectorAll("[data-solve-start]").forEach((b) => bindOnce(b, () => beginSolve(root, b.getAttribute("data-solve-start"))));
    bar.querySelectorAll("[data-solve-intensity]").forEach((b) => bindOnce(b, () => { setIntensity(b.getAttribute("data-solve-intensity")); rerenderInputBar(root); }));
    bar.querySelectorAll("[data-solve-stop]").forEach((b) => bindOnce(b, () => { stopSolve(); rerenderInputBar(root); rerenderMessages(root); }));
    bar.querySelectorAll("[data-talk-close]").forEach((b) => bindOnce(b, () => { uiState.talkStarter = null; rerenderInputBar(root); }));
    bar.querySelectorAll("[data-meet]").forEach((b) => bindOnce(b, () => {
      const o = uiState.meetOffer;
      uiState.meetOffer = null;
      if (!o) return;
      const act = b.getAttribute("data-meet");
      if (act === "no") dismissMeet(o.name);
      if (act !== "go") { rerenderInputBar(root); return; }
      const p = (o.personId && loadPeople().find((x) => x.id === o.personId && !x.deleted)) || upsertPerson({ name: o.name, source: "user" });
      if (!p) { rerenderInputBar(root); return; }
      uiState.activeTab = "now";
      nowState.subTab = "people";
      nowState.personEditId = null;
      startInterview(p.id, { rerender: ppRerender });
      ppRerender();
    }));
    bar.querySelectorAll("[data-talk-chip]").forEach((b) => bindOnce(b, () => {
      const t = uiState.talkStarter;
      const chip = t && talkStarters(t.name, t.hasOpen).find((c) => c.id === b.getAttribute("data-talk-chip"));
      const input = root.querySelector("#ncInput");
      if (!chip || !input) return;
      // Solo llena el cuadro: el usuario decide si lo envía
      t.picked = chip.id;
      bar.querySelectorAll("[data-talk-chip]").forEach((x) => x.classList.toggle("ncTalkChip--on", x === b));
      input.value = chip.text;
      input.style.height = "auto";
      input.style.height = `${Math.min(input.scrollHeight, MAX_INPUT_HEIGHT_PX)}px`;
      input.focus();
      try { input.setSelectionRange(input.value.length, input.value.length); } catch (_e) {}
    }));
  }
  const btnSend = root.querySelector("#btnNcSend");
  const inputEl = root.querySelector("#ncInput");
  if (btnSend) btnSend.addEventListener("click", () => doSend(root, inputEl));
  if (inputEl) {
    inputEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); doSend(root, inputEl); }
    });
    inputEl.addEventListener("input", () => {
      inputEl.style.height = "auto";
      inputEl.style.height = `${Math.min(inputEl.scrollHeight, MAX_INPUT_HEIGHT_PX)}px`;
      uiState.inputHeightPx = parseInt(inputEl.style.height, 10) || null;
    });
  }
  const modeSelect = root.querySelector("#ncModeSelect");
  if (modeSelect) {
    modeSelect.addEventListener("change", () => {
      uiState.currentMode = modeSelect.value || "chat";
    });
  }
  const interpretationSelect = root.querySelector("#ncInterpretSelect");
  if (interpretationSelect) {
    interpretationSelect.addEventListener("change", () => {
      uiState.interpretationMode = interpretationSelect.value || "default";
    });
  }
  if (inputEl && !uiState.loading && uiState.activeTab === "chat") inputEl.focus();

  const btnSaveMemory = root.querySelector("#btnSaveMemory");
  if (btnSaveMemory) {
    btnSaveMemory.addEventListener("click", () => {
      try {
        const memory = saveMemoryFromMessage(uiState.memoryDraftMessageId || null, { context: `neurochat:${uiState.currentMode}` });
        uiState.error = null;
        uiState.memorySuggestionText = `Memoria guardada (${memory.emotion})`;
      } catch (err) {
        uiState.error = err.message || "No se pudo guardar la memoria";
      }
      rerender();
    });
  }
}

// 🧭 Empieza el modo ABC: lo anota y le pide a Carl que arranque por la A
function beginSolve(root, intensity) {
  if (uiState.loading) return;
  startSolve(intensity);
  uiState.solveMenuOpen = false;
  const it = INTENSITIES[intensity] || INTENSITIES.medio;
  // Desde un 🔁 tema que se repite: Carl recibe lo que pasó cada vez
  const theme = uiState.solveTheme;
  uiState.solveTheme = null;
  doSend(root, null, theme ? `${theme.text}\n\n🧭 Armemos el ABC (modo ${it.label}).` : `🧭 Armemos el ABC (modo ${it.label}).`);
}

function bindOnce(el, fn) {
  if (!el || el.dataset.ncBound) return;
  el.dataset.ncBound = "1";
  el.addEventListener("click", fn);
}

function wireSolveMessageEvents(root) {
  root.querySelectorAll("#ncMessages [data-solve-start]").forEach((btn) => bindOnce(btn, () => beginSolve(root, btn.getAttribute("data-solve-start"))));
  root.querySelectorAll("#ncMessages [data-solve-decline]").forEach((btn) => bindOnce(btn, () => {
    declineOffer();
    rerenderMessages(root);
    rerenderInputBar(root);
  }));
  root.querySelectorAll("#ncMessages [data-solve-save]").forEach((btn) => bindOnce(btn, () => {
    const id = btn.getAttribute("data-solve-save");
    const msg = getChatHistory().find((m) => m.role === "assistant" && m.messageId === id);
    const st = typeof window !== "undefined" ? window.state : null;
    if (!msg?.solve?.plan || msg.solve.savedTaskId || !st) return;
    const task = planToTask(msg.solve.plan, { createTask: mtCreateTask, createStep: mtCreateStep });
    if (!task) return;
    st.reminders = Array.isArray(st.reminders) ? st.reminders : [];
    st.reminders.unshift(task);
    try { window.persist?.(); } catch (_e) {}
    markSolvePlanSaved(id, task.id);
    rerenderMessages(root);
  }));
}

/** Lleva a la pestaña Ahora con la línea de esa persona o cosa abierta (y, si se pide, una entrada en edición). */
function openLineInNow(entityKey, editLogId = null) {
  if (!entityKey) return;
  uiState.activeTab = "now";
  nowState.subTab = "people";
  logUiState.openKey = entityKey;
  logUiState.editingId = editLogId || null;
  logUiState.composerKey = null;
  logUiState.suggestKey = null;
  if (String(entityKey).startsWith("person:")) {
    ppState.profileId = entityKey.slice(7);
    ppState.interview = null;
    ppState.story = null;
    fullRerender();
    window.scrollTo?.({ top: 0 });
    return;
  }
  fullRerender();
  scrollToLine(entityKey);
}

/** Re-pinta la pestaña Ahora (ficha / entrevista) y deja la charla al final, lista para escribir. */
function ppRerender() {
  if (uiState.activeTab !== "now") return;
  fullRerender();
  const iv = document.querySelector("[data-pp-interview]");
  if (iv) {
    const last = iv.querySelector(".ncPpChat")?.lastElementChild;
    last?.scrollIntoView?.({ block: "nearest" });
    const input = iv.querySelector("#ncPpInput") || iv.querySelector("#ncPpStoryInput");
    const busy = ppState.interview?.loading || ppState.story?.loading;
    if (input && !input.disabled && (ppState.interview || ppState.story) && !busy) input.focus({ preventScroll: true });
  }
}

/** Lleva la vista hasta la persona o cosa con esa línea. */
function scrollToLine(entityKey) {
  if (!entityKey || typeof document === "undefined") return;
  setTimeout(() => {
    const sel = typeof CSS !== "undefined" && CSS.escape ? CSS.escape(entityKey) : entityKey;
    const target = document.querySelector(`[data-log="toggle"][data-key="${sel}"]`);
    target?.closest(".ncPerson")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, 50);
}

function wireMessageEvents(root) {
  wireSolveMessageEvents(root);
  root.querySelectorAll("[data-goto-now]").forEach((btn) => {
    btn.addEventListener("click", () => {
      uiState.activeTab = "now";
      fullRerender();
    });
  });
  root.querySelectorAll("[data-undo-mem]").forEach((btn) => {
    btn.addEventListener("click", () => {
      undoMessageMemorySave(btn.getAttribute("data-undo-mem"), btn.getAttribute("data-mem-kind"), btn.getAttribute("data-mem-id"));
      rerenderMessages(root);
    });
  });
  root.querySelectorAll("[data-goto-line]").forEach((btn) => {
    btn.addEventListener("click", () => openLineInNow(btn.getAttribute("data-goto-line"), btn.getAttribute("data-edit-log")));
  });
  root.querySelectorAll("[data-quick-log-msg]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-quick-log-msg");
      const msg = id ? getChatHistory().find((m) => m.messageId === id && m.role === "user") : null;
      const text = msg?.content || btn.closest(".ncMsg")?.querySelector(".ncMsgBubble")?.textContent || "";
      const ts = Number(btn.getAttribute("data-ts")) || msg?.ts || Date.now();
      openQuickLogModal({ text, date: todayLocalStr(new Date(ts)), source: "user" });
    });
  });
  root.querySelectorAll("[data-undo-life]").forEach((btn) => {
    btn.addEventListener("click", () => {
      undoMessageLifeChanges(btn.getAttribute("data-undo-life"));
      rerenderMessages(root);
    });
  });

  const btnTrace = root.querySelector("#btnTraceToggle");
  if (btnTrace) {
    btnTrace.addEventListener("click", () => {
      uiState.traceExpanded = !uiState.traceExpanded;
      rerenderSidePanel(root);
    });
  }

  root.querySelectorAll("[data-feedback-neuron]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const neuronId = btn.getAttribute("data-feedback-neuron");
      const feedback = btn.getAttribute("data-feedback-type");
      const messageId = uiState.lastResult?.messageId;
      if (!neuronId || !messageId || !feedback) return;

      const currentMap = uiState.feedbackByMessage[messageId] || {};
      if (isNeuronFeedbackLocked(currentMap, neuronId)) return;

      try {
        const inputPreview = getChatHistory().filter((m) => m.role === "user").slice(-1)[0]?.content || "";
        const result = submitNeuronFeedback({ neuronId, feedback, messageId, inputPreview });
        if (result?.record) {
          uiState.feedbackByMessage[messageId] = {
            ...(uiState.feedbackByMessage[messageId] || {}),
            [neuronId]: feedback,
          };
          if (uiState.lastResult?.activated) {
            uiState.lastResult.activated = uiState.lastResult.activated.map((item) => (
              item.neuron?.id === neuronId
                ? { ...item, neuron: { ...item.neuron, ...(result.neuron || {}) } }
                : item
            ));
          }
          if (feedback === "dislike") {
            uiState.dislikeExplanationOpenFor = neuronId;
          }
          uiState.error = null;
        }
      } catch (err) {
        uiState.error = err.message || "No se pudo guardar feedback";
      }
      rerenderSidePanel(root);
    });
  });

  root.querySelectorAll("[data-submit-dislike-reason]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const neuronId = btn.getAttribute("data-submit-dislike-reason");
      if (!neuronId) return;
      const inputEl = root.querySelector(`#ncDislikeReasonInput_${CSS.escape(neuronId)}`);
      const explanation = inputEl?.value?.trim() || "";
      const messageId = uiState.lastResult?.messageId;
      const userInput = getChatHistory().filter((m) => m.role === "user").slice(-1)[0]?.content || "";

      if (explanation) {
        processDislikeExplanation({ neuronId, userInput, explanation, messageId }).catch((e) => {
          console.warn("Error enviando explicación de dislike:", e);
        });
      }

      uiState.dislikeExplanationOpenFor = null;
      rerenderSidePanel(root);
    });
  });

  root.querySelectorAll("[data-remove-neuron]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const neuronId = btn.getAttribute("data-remove-neuron");
      const messageId = uiState.lastResult?.messageId;
      if (!neuronId || !messageId) return;

      const currentMap = uiState.feedbackByMessage[messageId] || {};
      if (currentMap[neuronId] === "remove") return;

      try {
        const result = submitNeuronRemoval({ neuronId, messageId });
        if (result?.applied) {
          uiState.feedbackByMessage[messageId] = {
            ...(uiState.feedbackByMessage[messageId] || {}),
            [neuronId]: "remove",
          };
          // Remove the neuron from the activated list immediately
          if (uiState.lastResult?.activated) {
            uiState.lastResult.activated = uiState.lastResult.activated.filter(
              (item) => item.neuron?.id !== neuronId
            );
          }
          uiState.error = null;
        }
      } catch (err) {
        uiState.error = err.message || "No se pudo eliminar la neurona";
      }
      rerenderSidePanel(root);
    });
  });

  root.querySelectorAll("[data-retry-msg-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const messageId = btn.getAttribute("data-retry-msg-id");
      const history = getChatHistory();
      const userMsg = [...history].reverse().find((m) => m.role === "user" && m.messageId === messageId) ||
                      [...history].reverse().find((m) => m.role === "user");
      if (userMsg && userMsg.content) {
        const inputEl = root.querySelector("#ncInput");
        doSend(root, inputEl, userMsg.content);
      }
    });
  });

  root.querySelectorAll("[data-open-memory-timeline]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const memoryId = btn.getAttribute("data-open-memory-timeline");
      if (!memoryId) return;
      uiState.selectedMemoryId = memoryId;
      uiState.activeTab = "memories";
      fullRerender();
    });
  });

  root.querySelectorAll("[data-open-day-detail]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const date = btn.getAttribute("data-open-day-detail");
      const day = getDayByDate(date);
      if (!day) return;
      dayUiState.selectedDayId = day.id;
      dayUiState.view = "detail";
      uiState.activeTab = "days";
      fullRerender();
    });
  });

  // "No es así": lo cierto queda anotado y Carl lo tiene presente en cada respuesta
  root.querySelectorAll("[data-wrong-msg]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const right = window.prompt("¿Qué dijo mal Carl? Escribe lo cierto.\nEj.: Mi hermano todavía no llega · Fernanda no es Fergis, es otra persona");
      if (!right || !right.trim()) return;
      const msg = getChatHistory().find((m) => m.messageId === btn.getAttribute("data-wrong-msg") && m.role === "assistant");
      addCorrection({ right: right.trim(), wrong: "", source: "respuesta" });
      try {
        recordResponseFeedback({ messageId: btn.getAttribute("data-wrong-msg"), rating: "useless", replySource: msg?.replySource || "unknown", activatedIds: [] });
      } catch (_e) {}
      btn.textContent = "✓ Anotado";
      btn.disabled = true;
    });
  });

  root.querySelectorAll("[data-rf-rating]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const rating = btn.getAttribute("data-rf-rating");
      const messageId = btn.getAttribute("data-rf-msg");
      if (!rating || !messageId) return;

      const lastResult = uiState.lastResult;
      try {
        recordResponseFeedback({
          messageId,
          rating,
          replySource: lastResult?.replySource || "unknown",
          activatedIds: (lastResult?.activated || []).map((a) => a.neuron?.id).filter(Boolean),
        });
      } catch (_e) {}

      const container = root.querySelector(`[data-msg-id="${messageId}"] .ncResponseFeedback`);
      if (container) {
        container.querySelectorAll(".ncRfBtn").forEach((b) => {
          b.classList.remove("ncRfBtn--active", "ncRfBtn--active-partial", "ncRfBtn--active-useless");
          b.disabled = true;
        });
        const classMap = { useful: "ncRfBtn--active", partial: "ncRfBtn--active-partial", useless: "ncRfBtn--active-useless" };
        btn.classList.add(classMap[rating] || "ncRfBtn--active");
      }

      if (rating === "useful" && messageId) {
        uiState.pendingSuggestions = getPendingRelationSuggestions(messageId);
        rerenderSidePanel(root);
      }
    });
  });
}

function wireSidePanelEvents(root) {
  root.querySelectorAll("[data-suggestion-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const suggestionId = btn.getAttribute("data-suggestion-id");
      const isReject = btn.getAttribute("data-reject") === "true";
      if (!suggestionId) return;
      try {
        if (isReject) {
          rejectInferredRelation({ suggestionId });
        } else {
          confirmRelation({ suggestionId, messageId: uiState.lastResult?.messageId });
        }
        uiState.pendingSuggestions = (uiState.pendingSuggestions || []).filter((s) => s.id !== suggestionId);
        rerenderSidePanel(root);
      } catch (err) {
        uiState.error = err.message;
      }
    });
  });

  root.querySelectorAll("[data-copy-draft]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const messageId = btn.getAttribute("data-copy-draft");
      const draft = uiState.lastResult?.neuronSuggestion?.suggestions?.[0]?.draft;
      if (!messageId || !draft) return;
      try {
        await navigator.clipboard.writeText(JSON.stringify(draft, null, 2));
        uiState.error = null;
      } catch (_e) {
        uiState.error = "No se pudo copiar el borrador JSON";
      }
      rerenderSidePanel(root);
    });
  });

  root.querySelectorAll("[data-force-premium]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const messageId = btn.getAttribute("data-force-premium");
      if (!messageId || uiState.forcingByMessage[messageId]) return;
      uiState.forcingByMessage[messageId] = true;
      uiState.overrideStatus[messageId] = "running";
      uiState.streamingNeuronText = "";
      uiState.error = null;
      rerenderSidePanel(root);
      try {
        const userMessage = [...getChatHistory()].reverse().find((m) => m.role === "user" && m.messageId === messageId);
        const activatedNeurons = uiState.lastResult?.activated || [];
        const missingAnalysis = uiState.lastResult?.missingAnalysis || { coverage: 0, missingConcepts: [], reasons: [] };
        if (userMessage && isGeminiPremiumConfigured()) {
          try {
            await streamGeminiNeuronGeneration({
              userInput: userMessage.content,
              activatedNeurons,
              missingAnalysis,
              history: getChatHistory().slice(-10),
            }, (chunk) => {
              uiState.streamingNeuronText += chunk;
              rerenderSidePanel(root);
            });
          } catch (_streamErr) {
            // fallback: seguir con la llamada bloqueante existente
          }
        }
        const result = await forcePremiumGenerationForMessage(messageId);
        uiState.lastResult = result;
        uiState.overrideStatus[messageId] = "success";
        if (result.messageId) {
          uiState.feedbackByMessage[result.messageId] = { ...(result.feedbackForMessage || {}) };
        }
      } catch (err) {
        uiState.overrideStatus[messageId] = "error";
        uiState.error = err.message || "No se pudo forzar Gemini";
      } finally {
        uiState.forcingByMessage[messageId] = false;
        uiState.streamingNeuronText = "";
        rerender();
      }
    });
  });
}

function wireNeuroChatInner(root) {
  const msgs = root.querySelector("#ncMessages");
  if (msgs) msgs.scrollTop = msgs.scrollHeight;
  wireMessageEvents(root);
  wireSidePanelEvents(root);
  wireInputBarEvents(root);

  // ── NeuroProbe: asignar contenedor y botón manual ──
  const probeArea = NEUROPROBE_ENABLED ? root.querySelector("#neuroprobe-area") : null;
  if (probeArea) {
    const probe = getProbeUI();
    probe._container = probeArea;
  }
  root.querySelector("#btnNcProbe")?.addEventListener("click", () => {
    getProbeUI().prompt();
  });

  const btnClear = root.querySelector("#btnNcClear");
  if (btnClear) {
    btnClear.addEventListener("click", () => {
      if (!confirm("¿Limpiar historial de conversación?")) return;
      clearChatHistory();
      uiState.lastResult = null;
      uiState.error = null;
      rerender();
    });
  }

  root.querySelector("#btnNcCloseSession")?.addEventListener("click", async () => {
    if (!confirm("¿Cerrar sesión y guardar resumen de la conversación?")) return;
    try {
      const { buildSessionSummary, saveSessionMemory } = await import("../neuro/sessionMemory.js");
      const history = getChatHistory();
      const summary = buildSessionSummary({
        history,
        dominantActivated: uiState.lastResult?.activated || [],
        insights: uiState.lastResult?.insights || [],
        replyModes: [],
        relationHintsApplied: uiState.lastResult?.knowledgeExtracted?.relationHints || 0,
        triggersApplied: uiState.lastResult?.knowledgeExtracted?.triggerCandidates || 0,
      });
      if (summary) {
        saveSessionMemory(summary);
        uiState.error = null;
        const wrap = root.querySelector(".nchatWrap");
        if (wrap) {
          const toast = document.createElement("div");
          toast.className = "ncToast";
          toast.textContent = "Sesión guardada en memoria";
          wrap.appendChild(toast);
          setTimeout(() => toast.remove(), 2500);
        }
      }
    } catch (err) {
      uiState.error = `No se pudo guardar la sesión: ${err.message}`;
      rerender();
    }
  });

  // Toggle neuronas panel (en mobile el side panel puede colapsarse)
  const btnNeurons = root.querySelector("#btnNcToggleNeurons");
  if (btnNeurons) {
    btnNeurons.addEventListener("click", () => {
      uiState.neuronsExpanded = !uiState.neuronsExpanded;
      const side = root.querySelector(".ncSide");
      if (side) side.classList.toggle("ncSide--expanded", uiState.neuronsExpanded);
      if (window.innerWidth >= 640) fullRerender();
    });
  }

  // ---- Tabs ----
  root.querySelector("#btnTabChat")?.addEventListener("click", () => {
    uiState.activeTab = "chat";
    fullRerender();
  });
  root.querySelector("#btnTabNow")?.addEventListener("click", () => {
    uiState.activeTab = "now";
    fullRerender();
  });
  root.querySelector("#btnTabGraph")?.addEventListener("click", () => {
    uiState.activeTab = "graph";
    fullRerender();
    const graphRoot = root.querySelector(".nchatWrap");
    if (graphRoot) wireNeuroGraph(graphRoot.closest("#app") || root, uiState.sessionState);
  });
  root.querySelector("#btnTabContext")?.addEventListener("click", () => {
    uiState.activeTab = "context";
    fullRerender();
  });
  root.querySelector("#btnTabMemories")?.addEventListener("click", () => {
    uiState.activeTab = "memories";
    fullRerender();
  });
  root.querySelector("#btnTabDays")?.addEventListener("click", () => {
    uiState.activeTab = "days";
    dayUiState.view = "calendar";
    fullRerender();
  });
  root.querySelector("#btnTabCouch")?.addEventListener("click", () => {
    uiState.activeTab = "couch";
    fullRerender();
  });
  root.querySelector("#btnTabTdha")?.addEventListener("click", () => {
    uiState.activeTab = "tdha";
    fullRerender();
  });
  root.querySelector("#btnTabJournal")?.addEventListener("click", () => {
    uiState.activeTab = "journal";
    fullRerender();
  });

  // Si el tab activo es el grafo, wirear
  if (uiState.activeTab === "graph") {
    wireNeuroGraph(root, uiState.sessionState);
  }
  if (uiState.activeTab === "context") {
    wireContextWindow(root, rerender);
  }
  if (uiState.activeTab === "days") {
    const dayRerenderCallback = () => fullRerender();
    if (dayUiState.view === "detail") {
      wireDayDetail(root, dayRerenderCallback);
    } else {
      wireDayCalendar(root, dayRerenderCallback);
    }
  }
  if (uiState.activeTab === "couch") {
    wireCouch(root);
  }
  if (uiState.activeTab === "tdha") {
    wireTdha(root, () => fullRerender());
  }
  if (uiState.activeTab === "now") {
    wireNowTabEvents(root);
  }
  if (uiState.activeTab === "journal") {
    wireJournal(root, () => fullRerender());
  }
  root.querySelector("#ncMemorySearch")?.addEventListener("input", (e) => {
    uiState.memorySearch = e.target.value || "";
    fullRerender();
  });
  root.querySelector("#ncMemoryEmotionFilter")?.addEventListener("change", (e) => {
    uiState.memoryFilters.emotion = e.target.value || "";
    fullRerender();
  });
  root.querySelector("#ncMemoryImportanceFilter")?.addEventListener("change", (e) => {
    uiState.memoryFilters.importance = e.target.value || "";
    fullRerender();
  });
  root.querySelector("#ncMemoryTagsFilter")?.addEventListener("input", (e) => {
    uiState.memoryFilters.tags = e.target.value || "";
    fullRerender();
  });
  root.querySelector("#ncMemoryStageFilter")?.addEventListener("input", (e) => {
    uiState.memoryFilters.stage = e.target.value || "";
    fullRerender();
  });
  root.querySelector("#ncMemoryDateFromFilter")?.addEventListener("change", (e) => {
    uiState.memoryFilters.dateFrom = e.target.value || "";
    fullRerender();
  });
  root.querySelector("#ncMemoryDateToFilter")?.addEventListener("change", (e) => {
    uiState.memoryFilters.dateTo = e.target.value || "";
    fullRerender();
  });
  root.querySelector("#btnImportDiary")?.addEventListener("click", () => {
    startDayOneImport({ onDone: () => fullRerender() });
  });
  root.querySelectorAll("[data-expand-memory-year]").forEach((btn) => {
    btn.addEventListener("click", () => {
      uiState.memoryYearsExpanded[btn.dataset.expandMemoryYear] = true;
      fullRerender();
    });
  });
  root.querySelector("#btnNewMemory")?.addEventListener("click", () => {
    uiState.memoryComposerOpen = !uiState.memoryComposerOpen;
    fullRerender();
  });
  root.querySelector("#btnCreateMemory")?.addEventListener("click", () => {
    try {
      const title = root.querySelector("#ncNewMemoryTitle")?.value || "";
      const text = root.querySelector("#ncNewMemoryText")?.value || "";
      const date = root.querySelector("#ncNewMemoryDate")?.value || "";
      const tags = (root.querySelector("#ncNewMemoryTags")?.value || "").split(",").map((t) => t.trim()).filter(Boolean);
      const saved = saveMemory({
        title,
        text,
        date,
        tags,
        source: "timeline",
        context: "manual_timeline",
        temporal: { stage: "past", date },
      });
      uiState.selectedMemoryId = saved.id;
      uiState.memoryComposerOpen = false;
      uiState.error = null;
    } catch (err) {
      uiState.error = err.message || "No se pudo crear la memoria";
    }
    fullRerender();
  });
  root.querySelectorAll("[data-open-memory]").forEach((btn) => {
    btn.addEventListener("click", () => {
      uiState.selectedMemoryId = btn.getAttribute("data-open-memory");
      fullRerender();
    });
  });
  root.querySelectorAll("[data-update-memory]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const memoryId = btn.getAttribute("data-update-memory");
      try {
        updateMemory(memoryId, {
          title: root.querySelector("#ncDetailTitle")?.value || "",
          text: root.querySelector("#ncDetailText")?.value || "",
          isMilestone: Boolean(root.querySelector("#ncDetailMilestone")?.checked),
        });
      } catch (err) {
        uiState.error = err.message || "No se pudo editar la memoria";
      }
      fullRerender();
    });
  });
  root.querySelectorAll("[data-autofix-memory]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const memoryId = btn.getAttribute("data-autofix-memory");
      if (!memoryId) return;
      try {
        autoFixMemory(memoryId);
      } catch (err) {
        uiState.error = err.message || "No se pudo auto-corregir la memoria";
      }
      fullRerender();
    });
  });

  root.querySelectorAll("[data-improve-memory]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const memoryId = btn.getAttribute("data-improve-memory");
      if (!memoryId) return;
      const mems = getMemories();
      const memory = mems.find(m => m.id === memoryId);
      if (!memory) return;

      const originalText = btn.textContent;
      btn.textContent = "✨ Mejorando...";
      btn.disabled = true;

      try {
        const result = await enhanceMemoryWithOllama(memory);
        updateMemory(memoryId, { 
          title: result.title || memory.title, 
          text: result.text || memory.text, 
          tags: result.tags || memory.tags 
        });
      } catch (err) {
        uiState.error = err.message || "Error al mejorar con Ollama";
      } finally {
        btn.textContent = originalText;
        btn.disabled = false;
        fullRerender();
      }
    });
  });
  root.querySelectorAll("[data-quick-log-memory]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const m = getMemories().find((x) => x.id === btn.getAttribute("data-quick-log-memory"));
      if (!m) return;
      const text = m.title && m.text && !String(m.text).startsWith(m.title) ? `${m.title}: ${m.text}` : (m.text || m.title || "");
      openQuickLogModal({ text, date: m.date, source: "memoria", sourceMemoryId: m.id });
    });
  });
  root.querySelectorAll("[data-delete-memory]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const memoryId = btn.getAttribute("data-delete-memory");
      if (!memoryId) return;
      deleteMemory(memoryId);
      if (uiState.selectedMemoryId === memoryId) uiState.selectedMemoryId = null;
      fullRerender();
    });
  });

  // ---- Settings button ----
  root.querySelector("#btnNcSettings")?.addEventListener("click", () => {
    uiState.settingsOpen = true;
    uiState.settingsMsg  = null;
    rerenderSettingsModal(root);
  });

  // Settings modal wiring
  wireSettingsModal(root);
}

function wireSettingsModal(root) {
  const overlay = root.querySelector("#ncSettingsOverlay");
  if (!overlay) return;
  const modal = overlay.querySelector(".ncSettingsModal");
  if (!modal) return;
  const focusableSelectors = "button, input, select, textarea, [tabindex]:not([tabindex=\"-1\"])";
  const focusables = () => Array.from(modal.querySelectorAll(focusableSelectors));

  // Cerrar modal
  const closeModal = () => {
    uiState.settingsOpen  = false;
    uiState.settingsMsg   = null;
    uiState.settingsApiKeyVisible = false;
    rerender();
  };

  root.querySelector("#btnSettingsClose")?.addEventListener("click", closeModal);
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) closeModal();
  });
  requestAnimationFrame(() => {
    const els = focusables();
    if (els[0]) els[0].focus();
  });
  modal.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeModal();
      return;
    }
    if (e.key !== "Tab") return;
    const els = focusables();
    if (!els.length) return;
    const first = els[0];
    const last = els[els.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  });

  // Toggle Claude API key visibility
  root.querySelector("#btnToggleClaudeKeyVisibility")?.addEventListener("click", () => {
    uiState.settingsApiKeyVisible = !uiState.settingsApiKeyVisible;
    rerender();
  });

  // Toggle Ollama API key visibility
  root.querySelector("#btnToggleOllamaKeyVisibility")?.addEventListener("click", () => {
    uiState.settingsApiKeyVisible = !uiState.settingsApiKeyVisible;
    rerender();
  });

  // Toggle Gemini API key visibility
  root.querySelector("#btnToggleApiKeyVisibility")?.addEventListener("click", () => {
    uiState.settingsApiKeyVisible = !uiState.settingsApiKeyVisible;
    rerender();
  });

  // Guardar todo
  root.querySelector("#ncSettingsForm")?.addEventListener("submit", (e) => {
    e.preventDefault();

    // --- Guardar settings Ollama ---
    const ollamaKeyInput = root.querySelector("#ncsOllamaApiKey");
    const ollamaPatch = {
      enabled: root.querySelector("#ncsOllamaEnabled")?.checked ?? false,
      model:   root.querySelector("#ncsOllamaModel")?.value?.trim() || "gpt-oss:120b",
      baseUrl: root.querySelector("#ncsOllamaBaseUrl")?.value?.trim() || "https://ollama.com",
    };
    const newOllamaKey = ollamaKeyInput?.value?.trim();
    if (newOllamaKey) ollamaPatch.apiKey = newOllamaKey;

    // --- Guardar settings Gemini ---
    const apiKeyInput = root.querySelector("#ncsApiKey");
    const claudeKeyInput = root.querySelector("#ncsClaudeApiKey");
    const patch = {
      enabled:         root.querySelector("#ncsPremiumEnabled")?.checked ?? true,
      model:           resolveGeminiModel(root.querySelector("#ncsModel")?.value),
      claudeModel:     root.querySelector("#ncsClaudeModel")?.value?.trim() || "claude-opus-5-5",
      carlTools:       root.querySelector("#ncsCarlTools")?.checked ?? true,
      receptionist:    root.querySelector("#ncsReceptionist")?.checked ?? true,
      dailyLimit:      parseInt(root.querySelector("#ncsDailyLimit")?.value, 10) || 20,
      timeoutMs:       parseInt(root.querySelector("#ncsTimeout")?.value,    10) || 20000,
      temperature:     parseFloat(root.querySelector("#ncsTemp")?.value)    || 0.4,
      maxOutputTokens: parseInt(root.querySelector("#ncsMaxTokens")?.value, 10) || 4096,
      premiumOnlyForGeneration: true,
    };
    const newClaudeKey = claudeKeyInput?.value?.trim();
    if (newClaudeKey) patch.claudeApiKey = newClaudeKey;
    const newVoyageKey = root.querySelector("#ncsVoyageApiKey")?.value?.trim();
    if (newVoyageKey) patch.voyageApiKey = newVoyageKey.toLowerCase() === "borrar" ? "" : newVoyageKey;
    // Al guardar una clave nueva, el índice de significado empieza a armarse en segundo plano
    if (newVoyageKey && newVoyageKey.toLowerCase() !== "borrar") setTimeout(() => ensureSemanticIndex(getNeurons()), 800);
    const newKey = apiKeyInput?.value?.trim();
    if (newKey) patch.apiKey = newKey;

    // --- Guardar settings Carl API Backend ---
    const carlApiUrl = root.querySelector("#ncsCarlApiUrl")?.value?.trim() || "";
    const carlApiKey = root.querySelector("#ncsCarlApiKey")?.value?.trim();
    try {
      localStorage.setItem("memorycarl_api_url", carlApiUrl);
      if (carlApiKey) localStorage.setItem("memorycarl_api_key", carlApiKey);
    } catch (_e) {}

    try {
      saveOllamaSettings(ollamaPatch);
      saveNeuroChatSettings(patch);
      uiState.settingsMsg = { type: "success", text: "✓ Configuración guardada" };
    } catch (err) {
      if (err.name === "QuotaExceededError" || err.code === 22) {
        uiState.settingsMsg = { type: "error", text: "Error: Almacenamiento lleno. Por favor borra datos antiguos para guardar." };
      } else {
        uiState.settingsMsg = { type: "error", text: err.message || "Error al guardar configuración" };
      }
    }
    rerender();
  });

  // Reset
  root.querySelector("#btnSettingsReset")?.addEventListener("click", () => {
    if (!confirm("¿Restaurar configuración por defecto? (Las API keys no se borrarán)")) return;
    resetNeuroChatSettings({ keepApiKey: true });
    uiState.settingsMsg = { type: "success", text: "✓ Configuración restaurada" };
    rerender();
  });

  // Sincronizar ahora (una sola acción)
  root.querySelector("#btnSyncSupabase")?.addEventListener("click", async () => {
    const btn = root.querySelector("#btnSyncSupabase");
    const originalText = btn.textContent;
    btn.textContent = "Sincronizando...";
    btn.disabled = true;
    // A mano: sube todo ya, sin esperar el turno de los módulos ni la pausa por fallos
    const status = await pushNeurochatNow();
    uiState.settingsMsg = status?.ok
      ? { type: "success", text: status.counts && (status.counts.neurons || status.counts.memories || status.counts.days || status.counts.chat || status.counts.appState)
          ? `✓ Subido: ${status.counts.neurons} neuronas, ${status.counts.memories} memorias, ${status.counts.days} días y ${status.counts.chat} mensajes${status.pending ? ` · quedan ${status.pending}` : ""}.`
          : "✓ Todo estaba ya en la nube." }
      : { type: "error", text: `Error al sincronizar: ${status?.message || "desconocido"}` };
    btn.textContent = originalText;
    btn.disabled = false;
    rerender();
  });

  // Restaurar desde Supabase: solo añade lo que falta, nunca reemplaza lo local
  root.querySelector("#btnRestoreSupabase")?.addEventListener("click", async () => {
    const btn = root.querySelector("#btnRestoreSupabase");
    const originalText = btn.textContent;
    btn.textContent = "Restaurando...";
    btn.disabled = true;
    const result = await pullNeurochat({ full: true });
    const a = result.added || {};
    uiState.settingsMsg = result.ok
      ? { type: "success", text: result.changed ? `✓ Restaurado sin borrar nada: ${a.neurons || 0} neuronas y ${a.memories || 0} memorias añadidas, días y "Ahora" fusionados.` : "✓ Ya tenías todo: no faltaba nada por restaurar." }
      : { type: "error", text: `Error al restaurar: ${result.message}` };
    btn.textContent = originalText;
    btn.disabled = false;
    rerender();
  });

  // Test Ollama
  root.querySelector("#btnOllamaTest")?.addEventListener("click", async () => {
    const { isOllamaConfigured: configured, getOllamaSettings: getSettings } =
      await import("../services/ollamaClient.js");
    if (!configured()) {
      uiState.settingsMsg = { type: "error", text: "Sin API key de Ollama configurada. Guarda primero la key." };
      rerender();
      return;
    }
    const s = getSettings();
    uiState.settingsMsg = { type: "info", text: "Probando conexión con Ollama Cloud…" };
    rerender();
    try {
      const baseUrl = (s.baseUrl || "https://ollama.com").replace(/\/+$/, "");
      // Test with a minimal chat request (avoids /api/tags CORS issue)
      const res = await fetch(`${baseUrl}/api/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${s.apiKey}`,
        },
        body: JSON.stringify({
          model: s.model || "gpt-oss:120b",
          messages: [{ role: "user", content: "ping" }],
          stream: false,
          options: { num_predict: 1 },
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok || res.status === 400) {
        // 400 can mean model not found but connection is fine
        uiState.settingsMsg = { type: "success", text: `✓ Conexión OK con Ollama Cloud (${baseUrl})` };
      } else if (res.status === 401) {
        uiState.settingsMsg = { type: "error", text: "Error 401: API Key inválida. Verifica tu key en ollama.com/settings/keys" };
      } else {
        const txt = await res.text().catch(() => "");
        uiState.settingsMsg = { type: "error", text: `Error ${res.status}: ${txt.slice(0, 120)}` };
      }
    } catch (err) {
      if (err.message?.toLowerCase().includes("cors") || err.message?.toLowerCase().includes("failed to fetch") || err.name === "TypeError") {
        uiState.settingsMsg = {
          type: "error",
          text: "⚠️ Error CORS: El navegador bloquea la petición directa a ollama.com. En el campo 'Base URL' usa: https://corsproxy.io/?https://ollama.com"
        };
      } else {
        uiState.settingsMsg = { type: "error", text: `Error de red: ${err.message}` };
      }
    }
    rerender();
  });

  // Test Claude
  root.querySelector("#btnVoyageIndex")?.addEventListener("click", async () => {
    const btn = root.querySelector("#btnVoyageIndex");
    const statusEl = root.querySelector("#ncsVoyageStatus");
    if (btn) btn.disabled = true;
    const res = await ensureSemanticIndex(getNeurons(), {
      force: true,
      onProgress: ({ done, total }) => { if (statusEl) statusEl.textContent = total ? `Indexando… ${done} de ${total}` : "Todo al día."; },
    });
    const st = getSemanticStatus(getNeurons());
    if (statusEl) statusEl.textContent = res ? `Índice listo: ${st.ready} de ${st.total} neuronas.` : `No se pudo indexar: ${st.lastError || "error"}`;
    // Después, memorias y diario (puede tardar: va en tandas por minuto)
    const memEl = root.querySelector("#ncsVoyageMemStatus");
    const memRes = await ensureMemorySemanticIndex(searchableDocs(getAllMemories(), getAllDays()), {
      force: true,
      onProgress: ({ done, total }) => { if (memEl) memEl.textContent = total ? `Memorias y diario: indexando… ${done} de ${total}` : "Memorias y diario: todo al día."; },
    });
    const ms = getMemorySemanticStatus(searchableDocs(getAllMemories(), getAllDays()));
    if (memEl) memEl.textContent = memRes ? `Memorias y diario: ${ms.ready} de ${ms.total} listas.` : `Memorias y diario: no se pudo indexar (${ms.lastError || "error"}).`;
    if (btn) btn.disabled = false;
  });
  root.querySelector("#btnClaudeTest")?.addEventListener("click", async () => {
    const { isClaudeConfigured: configured, getClaudeSettings: getSettings } =
      await import("../services/claudeClient.js");
    if (!configured()) {
      uiState.settingsMsg = { type: "error", text: "Sin API key de Claude configurada. Guarda primero la key." };
      rerender();
      return;
    }
    const s = getSettings();
    uiState.settingsMsg = { type: "info", text: "Probando conexión con Anthropic Claude…" };
    rerender();
    try {
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": s.apiKey.trim(),
          "anthropic-version": "2023-06-01",
          "anthropic-dangerous-direct-browser-access": "true",
        },
        body: JSON.stringify({
          model: s.model || "claude-opus-5-5",
          // Los modelos 5.x piensan antes de responder: se les deja un poco de margen
          max_tokens: 256,
          ...(/^claude-(opus|sonnet|haiku)-5/.test(s.model || "") ? { output_config: { effort: "low" } } : {}),
          messages: [{ role: "user", content: "ping" }],
        }),
      });
      if (res.ok) {
        uiState.settingsMsg = { type: "success", text: `✓ Conexión OK con Anthropic Claude (${s.model})` };
      } else {
        const errJson = await res.json().catch(() => ({}));
        const msg = errJson.error?.message || `HTTP ${res.status}`;
        uiState.settingsMsg = { type: "error", text: `Error ${res.status}: ${msg}` };
      }
    } catch (err) {
      uiState.settingsMsg = { type: "error", text: `Error de red: ${err.message}` };
    }
    rerender();
  });

  // Test Gemini
  root.querySelector("#btnSettingsTest")?.addEventListener("click", async () => {
    const { isGeminiPremiumConfigured: configured, getGeminiPremiumSettings: getSettings } =
      await import("../services/geminiPremiumClient.js");
    if (!configured()) {
      uiState.settingsMsg = { type: "error", text: "Sin API key configurada. Guarda primero la key." };
      rerender();
      return;
    }
    const s = getSettings();
    uiState.settingsMsg = { type: "info", text: "Probando conexión con Gemini…" };
    rerender();
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(resolveGeminiModel(s.model))}?key=${s.apiKey}`;
      const res = await fetch(url);
      if (res.ok) {
        uiState.settingsMsg = { type: "success", text: `✓ Conexión OK con ${resolveGeminiModel(s.model)}` };
      } else {
        const txt = await res.text().catch(() => "");
        uiState.settingsMsg = { type: "error", text: `Error ${res.status}: ${txt.slice(0, 100)}` };
      }
    } catch (err) {
      uiState.settingsMsg = { type: "error", text: `Error de red: ${err.message}` };
    }
    rerender();
  });
}

// ---- wireNeuroChat principal ----

/**
 * Wiring principal del tab NeuroChat.
 * Llamado por main.js tras insertar el HTML.
 */
export function wireNeuroChat(root) {
  wireNeuroChatInner(root);

  // Listener de streaming de Ollama — actualiza el indicador de carga con texto en tiempo real
  window.addEventListener("neurochat:ollama:stream", (e) => {
    const { text, messageId } = e.detail || {};
    if (!text) return;

    const msgContainer = root.querySelector("#ncMessages");
    if (!msgContainer) return;

    // 1. Buscar la burbuja específica por messageId (si ya existe en el DOM)
    let msgEl = root.querySelector(`[data-msg-id="${CSS.escape(messageId || "")}"] .ncMsgBubble`);

    // 2. Si no existe aún, actualizar el indicador de carga (ncLoading) con el streaming
    if (!msgEl) {
      let streamDiv = root.querySelector(".ncOllamaLiveStream");
      if (!streamDiv) {
        // Crear div de streaming vivo sobre el indicador de carga
        streamDiv = document.createElement("div");
        streamDiv.className = "ncMsg ncMsgAssistant ncOllamaLiveStream";
        streamDiv.style.cssText = "animation: ncMsgIn 0.15s ease;";
        const loadingEl = root.querySelector(".ncLoading");
        if (loadingEl) {
          msgContainer.insertBefore(streamDiv, loadingEl);
        } else {
          msgContainer.appendChild(streamDiv);
        }
      }
      streamDiv.innerHTML = `<div class="ncMsgBubble ncMsgBubble--md ncMsgBubble--streaming">${renderMarkdown(text)}<span class="ncOllamaStreaming">▌</span></div>`;
      msgContainer.scrollTop = msgContainer.scrollHeight;
      return;
    }

    // 3. Si la burbuja ya existe, actualizar su contenido
    msgEl.classList.add("ncMsgBubble--streaming", "ncMsgBubble--md");
    msgEl.innerHTML = renderMarkdown(text) + `<span class="ncOllamaStreaming">▌</span>`;
    msgContainer.scrollTop = msgContainer.scrollHeight;
  });
}

/**
 * Inicialización del módulo (llamada una vez al montar el tab).
 */
// Repinta NeuroChat solo si está montado (desde el arranque de la app no debe tocar otras pestañas)
function rerenderIfMounted() {
  if (typeof document !== "undefined" && document.querySelector("#app .nchatWrap")) rerender();
}

/**
 * Inicializa NeuroChat una vez al arrancar la app (no solo al abrir la pestaña):
 * registra la sincronización con Supabase, trae lo que falte y sube lo local.
 */
export function initNeuroChat() {
  if (typeof window !== "undefined") {
    if (window.__neurochatInited) return;
    window.__neurochatInited = true;
  }
  // Recupera en "Días" los mensajes que una restauración desde la nube pudo haber borrado
  // (el historial completo del chat vive en IndexedDB y no se ve afectado)
  getFullChatHistory()
    .then((history) => {
      if (repairDaysFromChatHistory(history) > 0 && uiState.activeTab === "days") rerenderIfMounted();
    })
    .catch((err) => console.warn("[NeuroChat] No se pudieron reparar los días:", err));

  // Sincronización con Supabase (ver services/neurochatSync.js)
  window.neurochatPushToSupabase = (isManual = false) => (isManual ? pushNeurochatNow() : schedulePush());
  window.neurochatPullFromSupabase = async () => {
    const result = await pullNeurochat({ hasLocalChat: async () => (await getFullChatHistory()).length > 0 });
    if (result.changed) rerenderIfMounted();
    return result;
  };

  // El arranque de sincronización lo coordina de forma unificada `initDbService()` en `dbService.js`
  // para evitar ejecuciones duplicadas en paralelo al iniciar la app.

  // Si quedó algo en la cola (sin conexión, error del servidor), reintentar cada minuto
  setInterval(() => {
    if (pendingCount() > 0) schedulePush();
  }, 60000);

  if (typeof window !== "undefined" && !window.__neurochatSyncEventsAttached) {
    window.__neurochatSyncEventsAttached = true;
    // Subir al salir o pasar a segundo plano
    window.addEventListener("beforeunload", () => schedulePush({ immediate: true, urgent: true }));
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") schedulePush({ immediate: true, urgent: true });
    });
    // Refrescar el estado de sincronización visible
    window.addEventListener("neurochat-sync-status", () => {
      document.querySelectorAll("[data-sync-status]").forEach((el) => { el.innerHTML = renderSyncStatus(); });
      document.querySelectorAll("[data-sync-chip]").forEach((el) => { el.outerHTML = renderSyncChip(); });
    });
  }
}

// ---- CSS embebido del módulo ----
function ncCss() {
  return `<style id="nchatStyles">
  .nchatWrap { max-width: 900px; margin: 0 auto; padding: 0 0 80px; position: relative; }
  .ncConfigWarn {
    background: rgba(251,191,36,.12); border: 1px solid rgba(251,191,36,.3);
    border-radius: 10px; padding: 10px 14px; margin: 8px 0 14px;
    font-size: 13px; color: #fbbf24;
  }
  /* Layout */
  .ncLayout { display: flex; flex-direction: column; gap: 16px; align-items: stretch; }
  .ncMain   { min-width: 0; display: flex; flex-direction: column; gap: 12px; }
  .ncSide   { width: 100%; background: rgba(255,255,255,.04); border: 1px solid rgba(255,255,255,.08); border-radius: 16px; padding: 14px; }

  /* Header */
  .ncHeader {
    display: flex; align-items: center; justify-content: space-between;
    padding: 12px 16px; background: rgba(124,92,255,.12);
    border: 1px solid rgba(124,92,255,.25); border-radius: 16px;
  }
  .ncHeaderLeft { display: flex; align-items: center; gap: 12px; }
  .ncHeaderIcon { font-size: 28px; line-height: 1; }
  .ncHeaderTitle { font-size: 16px; font-weight: 800; }
  .ncHeaderSub   { font-size: 11px; opacity: .6; margin-top: 2px; }
  .ncHeaderActions { display: flex; gap: 6px; }
  .ncIconBtn {
    background: rgba(255,255,255,.08); border: 1px solid rgba(255,255,255,.1);
    border-radius: 8px; padding: 6px 10px; cursor: pointer; font-size: 14px;
    color: inherit; transition: background .12s;
  }
  .ncIconBtn:hover { background: rgba(255,255,255,.15); }

  /* Messages */
  .ncMessages {
    background: rgba(255,255,255,.02); border: 1px solid rgba(255,255,255,.07);
    border-radius: 16px; padding: 14px; min-height: 220px; max-height: 52vh;
    overflow-y: auto; display: flex; flex-direction: column; gap: 10px;
    scroll-behavior: smooth;
  }
  .ncWelcome { text-align: center; padding: 28px 16px; opacity: .6; }
  .ncWelcomeIcon  { font-size: 40px; margin-bottom: 8px; }
  .ncWelcomeTitle { font-size: 18px; font-weight: 800; }
  .ncWelcomeSub   { font-size: 13px; margin-top: 4px; }

  .ncMsg { display: flex; flex-direction: column; }
  .ncMsgUser      { align-items: flex-end; }
  .ncMsgAssistant { align-items: flex-start; }
  .ncMsgBubble {
    max-width: 80%; padding: 10px 14px; border-radius: 14px;
    font-size: 14px; line-height: 1.55; white-space: pre-wrap; word-break: break-word; overflow-wrap: break-word;
  }
  .ncMsgUser .ncMsgBubble {
    background: rgba(124,92,255,.3); border-bottom-right-radius: 4px;
  }
  .ncMsgAssistant .ncMsgBubble {
    background: rgba(255,255,255,.07); border-bottom-left-radius: 4px;
  }
  .ncMsgBubble--md { white-space: normal; }
  .ncMsgBubble--md p { margin: 0 0 8px; }
  .ncMsgBubble--md p:last-child { margin: 0; }
  .ncMsgBubble--md ul.ncList, .ncMsgBubble--md ol { margin: 4px 0 8px 20px; padding: 0; }
  .ncMsgBubble--md li { margin: 2px 0; }
  .ncMsgBubble--md code { background: rgba(255,255,255,.1); border-radius: 3px; padding: 1px 5px; font-family: monospace; font-size: 12px; }
  .ncMsgBubble--md pre.ncCode { background: rgba(0,0,0,.25); border-radius: 8px; padding: 10px 14px; overflow-x: auto; margin: 8px 0; }
  .ncMsgBubble--md pre.ncCode code { background: none; padding: 0; }
  .ncMsgBubble--md h3.ncH3 { font-size: 14px; font-weight: 700; margin: 8px 0 4px; }
  .ncMsgBubble--md h4.ncH4 { font-size: 13px; font-weight: 600; margin: 6px 0 3px; }
  .ncMsgMeta { font-size: 10px; opacity: .45; margin-top: 3px; }
  .ncResponseFeedback { display: flex; gap: 4px; margin-top: 4px; }
  .ncRfBtn { font-size: 11px; border-radius: 4px; padding: 2px 8px; cursor: pointer; border: 0.5px solid var(--color-border-tertiary); background: var(--color-background-secondary); color: var(--color-text-secondary); }
  .ncRfBtn:hover { background: var(--color-background-tertiary); }
  .ncRfBtn--active { background: var(--color-background-success); color: var(--color-text-success); border-color: var(--color-border-success); }
  .ncRfBtn--active-partial { background: var(--color-background-warning); color: var(--color-text-warning); border-color: var(--color-border-warning); }
  .ncRfBtn--active-useless { background: var(--color-background-danger); color: var(--color-text-danger); border-color: var(--color-border-danger); }

  /* Loading dots */
  .ncLoading { display: flex; gap: 5px; padding: 6px; align-items: center; }
  .ncDot {
    width: 7px; height: 7px; border-radius: 50%;
    background: rgba(124,92,255,.7);
    animation: ncBounce 1.2s infinite;
  }
  .ncDot:nth-child(2) { animation-delay: .2s; }
  .ncDot:nth-child(3) { animation-delay: .4s; }
  @keyframes ncBounce {
    0%, 80%, 100% { transform: scale(0.6); opacity: .5; }
    40%           { transform: scale(1);   opacity: 1;  }
  }

  /* Error */
  .ncError {
    background: rgba(251,113,133,.12); border: 1px solid rgba(251,113,133,.25);
    border-radius: 10px; padding: 8px 12px; font-size: 13px; color: #fb7185;
  }

  /* 🧭 Modo ABC */
  .ncInputBar { flex-wrap: wrap; }
  .ncTalkStarter { flex-basis: 100%; display: flex; flex-direction: column; gap: 6px; padding: 9px 10px; border-radius: 13px; background: rgba(96,165,250,.08); border: 1px solid rgba(96,165,250,.35); }
  .ncTalkHead { display: flex; justify-content: space-between; align-items: center; font-size: 12px; font-weight: 800; color: #bfdbfe; }
  .ncTalkClose { background: none; border: none; color: inherit; opacity: .7; font-size: 14px; cursor: pointer; padding: 2px 6px; }
  .ncTalkChip { display: flex; gap: 8px; align-items: baseline; text-align: left; font: inherit; font-size: 12.5px; color: inherit; padding: 7px 10px; border-radius: 10px; background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.12); cursor: pointer; min-width: 0; }
  .ncTalkChip b { white-space: nowrap; }
  .ncTalkChip small { opacity: .6; font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ncTalkChip--on { background: rgba(96,165,250,.2); border-color: rgba(96,165,250,.6); }
  .ncSolveBar { flex-basis: 100%; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; justify-content: space-between;
    padding: 6px 10px; border-radius: 12px; background: rgba(124,92,255,.14); border: 1px solid rgba(124,92,255,.35); font-size: 13px; }
  .ncSolveBar--suave { background: rgba(74,222,128,.12); border-color: rgba(74,222,128,.35); }
  .ncSolveBar--hardcore { background: rgba(249,115,22,.14); border-color: rgba(249,115,22,.45); }
  .ncSolveBarBtns { display: flex; gap: 6px; flex-wrap: wrap; }
  .ncSolveMini { border: 1px solid rgba(255,255,255,.18); background: rgba(255,255,255,.06); color: inherit; border-radius: 999px; padding: 4px 10px; font-size: 12px; cursor: pointer; }
  .ncSolveToggle { border: 1px solid rgba(255,255,255,.15); background: rgba(255,255,255,.07); color: inherit; border-radius: 12px; min-width: 42px; min-height: 40px; font-size: 18px; cursor: pointer; }
  .ncSolveOffer, .ncSolvePlan { margin-top: 8px; padding: 10px 12px; border-radius: 14px; border: 1px solid rgba(124,92,255,.35); background: rgba(124,92,255,.08); }
  .ncSolveOfferHead, .ncSolvePlanHead { font-weight: 700; font-size: 13px; margin-bottom: 8px; }
  .ncSolveBtns { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
  .ncSolveBtn { border: 1px solid rgba(255,255,255,.2); background: rgba(255,255,255,.07); color: inherit; border-radius: 999px; padding: 7px 12px; font-size: 13px; font-weight: 600; cursor: pointer; }
  .ncSolveBtn--suave { border-color: rgba(74,222,128,.5); }
  .ncSolveBtn--medio { border-color: rgba(124,92,255,.6); }
  .ncSolveBtn--hardcore { border-color: rgba(249,115,22,.7); background: rgba(249,115,22,.14); }
  .ncSolvePlan ol { margin: 0 0 8px 18px; padding: 0; font-size: 13px; line-height: 1.5; }
  .ncSolveMin { opacity: .6; font-size: 12px; }
  .ncSolvePlanWhen { font-size: 12px; opacity: .8; margin-bottom: 8px; }
  .ncSolveSaved { font-size: 13px; color: #4ade80; font-weight: 600; }

  /* Input bar */
  .ncInputBar {
    display: flex; gap: 8px; align-items: flex-end;
    background: rgba(255,255,255,.04); border: 1px solid rgba(255,255,255,.1);
    border-radius: 16px; padding: 10px 12px;
  }
  .ncInput {
    flex: 1; background: transparent; border: none; outline: none;
    color: inherit; font-size: 16px; font-family: inherit;
    box-sizing: border-box;
    resize: none; max-height: 140px; /* MAX_INPUT_HEIGHT_PX */ line-height: 1.5;
  }
  .ncModeSelect {
    background: rgba(255,255,255,.07);
    border: 1px solid rgba(255,255,255,.15);
    border-radius: 10px;
    color: inherit;
    font-size: 12px;
    padding: 8px 10px;
    max-width: 180px;
  }
  .ncPremiumDecisionMeta { font-size: 11px; opacity: .7; margin-top: 6px; line-height: 1.35; }
  .ncSuggestionBox { border-top: 1px solid rgba(255,255,255,.06); padding-top: 10px; }
  .ncSuggestionText { font-size: 12px; opacity: .85; line-height: 1.4; }
  .ncSuggestionActions { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 8px; }
  .ncActionBtn { border: 1px solid rgba(255,255,255,.18); background: rgba(255,255,255,.08); color: inherit; border-radius: 10px; padding: 8px 10px; font-size: 12px; }
  .ncActionBtnPrimary { background: rgba(124,92,255,.45); border-color: rgba(124,92,255,.6); color: #fff; font-weight: 700; }
  .ncSuggestionDraft { margin-top: 8px; max-height: 120px; overflow: auto; font-size: 10px; padding: 8px; background: rgba(0,0,0,.2); border-radius: 8px; white-space: pre-wrap; }
  .ncStreamingIndicator { margin-top: 8px; font-size: 11px; opacity: .75; }
  .ncSuccess { margin-top: 8px; font-size: 12px; color: #34d399; }
  .ncInterpretSelect { max-width: 170px; }
  .ncInsightSection { border-top: 1px solid rgba(255,255,255,.06); padding-top: 10px; }
  .ncInsightSummaryTop { font-size: 11px; opacity: .72; line-height: 1.35; margin-bottom: 8px; }
  .ncInsightList { display: flex; flex-direction: column; gap: 8px; }
  .ncInsightCard { background: rgba(255,255,255,.04); border: 1px solid rgba(255,255,255,.08); border-radius: 10px; padding: 8px; }
  .ncInsightHead { display: flex; justify-content: space-between; align-items: center; gap: 6px; }
  .ncInsightTitle { font-size: 12px; font-weight: 700; }
  .ncInsightSummary { font-size: 11px; opacity: .8; line-height: 1.4; margin-top: 4px; }
  .ncInsightMeta { display: flex; gap: 4px; flex-wrap: wrap; margin-top: 6px; }
  .ncInsightTag { font-size: 9px; padding: 1px 5px; border-radius: 999px; background: rgba(124,92,255,.2); color: #c4b5fd; }
  .ncInsightEntities { margin-top: 6px; display: flex; gap: 4px; flex-wrap: wrap; }
  .ncInsightEntity { font-size: 10px; padding: 1px 6px; border-radius: 6px; background: rgba(52,211,153,.18); color: #34d399; }
  .ncInsightConfidenceWrap { margin-top: 6px; display: flex; gap: 6px; align-items: center; }
  .ncInsightConfidenceBar { height: 4px; flex: 1; border-radius: 4px; background: rgba(255,255,255,.1); overflow: hidden; }
  .ncInsightConfidenceFill { height: 100%; border-radius: 4px; }
  .ncInsightConfidencePct { font-size: 10px; opacity: .6; min-width: 30px; text-align: right; }
  .ncInsightRecurrent { font-size: 9px; color: #fbbf24; text-transform: uppercase; letter-spacing: .3px; }
  .ncInsightDetails { margin-top: 6px; font-size: 10px; opacity: .55; }

  .ncInput::placeholder { opacity: .4; }
  .ncSendBtn {
    background: rgba(124,92,255,.8); border: none; border-radius: 10px;
    padding: 8px 14px; color: #fff; font-size: 18px; cursor: pointer;
    transition: background .12s; flex-shrink: 0; align-self: flex-end;
  }
  .ncSendBtn:hover:not(:disabled) { background: rgba(124,92,255,1); }
  .ncSendBtn:disabled { opacity: .4; cursor: default; }
  .ncMemoryBtn {
    background: rgba(52,211,153,.18); border: 1px solid rgba(52,211,153,.34);
    border-radius: 10px; padding: 8px 12px; color: #34d399; font-size: 12px; cursor: pointer;
    white-space: nowrap;
  }
  .ncMemoryBtn:disabled { opacity: .45; cursor: default; }

  /* Side panel */
  .ncSideSection { margin-bottom: 16px; }
  .ncSideSection:last-child { margin-bottom: 0; }
  .ncRelSection { border-top: 0.5px solid var(--color-border-tertiary); padding-top: 10px; }
  .ncRelHint { font-size: 11px; color: var(--color-text-tertiary); margin-bottom: 6px; }
  .ncRelSuggestion { background: var(--color-background-secondary); border-radius: 8px; padding: 8px 10px; margin-bottom: 6px; }
  .ncRelSuggestionText { font-size: 12px; margin-bottom: 6px; }
  .ncRelSuggestionText em { font-style: normal; color: var(--color-text-info); }
  .ncRelSuggestionActions { display: flex; gap: 6px; }
  .ncRelBtn { font-size: 11px; border-radius: 4px; padding: 3px 10px; cursor: pointer; border: 0.5px solid var(--color-border-secondary); background: transparent; }
  .ncRelBtn--confirm { color: var(--color-text-success); border-color: var(--color-border-success); }
  .ncRelBtn--reject { color: var(--color-text-secondary); }
  .ncSideSectionTitle { font-size: 11px; font-weight: 800; text-transform: uppercase;
    letter-spacing: .6px; opacity: .55; margin-bottom: 8px; }
  .ncSideEmpty { font-size: 12px; opacity: .4; font-style: italic; }

  /* Coverage */
  .ncCoverageBar {
    height: 6px; background: rgba(255,255,255,.1); border-radius: 4px;
    overflow: hidden; margin-bottom: 4px;
  }
  .ncCoverageFill { height: 100%; border-radius: 4px; transition: width .4s; }
  .ncCoveragePct  { font-size: 18px; font-weight: 800; }
  .ncReplySource { margin-top: 4px; }
  .ncReplySourceBadge { font-size: 11px; border-radius: 4px; padding: 2px 7px; font-weight: 500; }
  .ncRSB--ollama  { background: rgba(129,140,248,.2); color: #818cf8; font-weight: 700; }
  .ncRSB--gemini  { background: rgba(56,138,221,.15); color: #378ADD; }
  .ncRSB--assisted { background: rgba(239,159,39,.15); color: #BA7517; }
  .ncRSB--local   { background: rgba(29,158,117,.15); color: #1D9E75; }
  .ncRSB--pattern { background: rgba(127,119,221,.15); color: #7F77DD; }
  .ncRSB--fallback{ background: rgba(136,135,128,.15); color: #888780; }
  .ncRSBMode { font-size: 10px; opacity: .7; margin-left: 4px; }
  .ncLearningBadge { font-size: 11px; color: var(--color-text-success); margin-top: 3px; }
  .ncMissingList  { margin-top: 6px; display: flex; flex-direction: column; gap: 3px; }
  .ncMissingItem  { font-size: 11px; color: #fbbf24; }

  /* Neuron card */
  .ncNeuronCard {
    background: rgba(255,255,255,.04); border: 1px solid rgba(255,255,255,.08);
    border-radius: 10px; padding: 8px 10px; margin-bottom: 6px;
  }
  .ncNeuronHead   { display: flex; align-items: center; gap: 6px; margin-bottom: 4px; }
  .ncNeuronConcept { font-size: 13px; font-weight: 700; flex: 1; min-width: 0;
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ncNeuronMeta   { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
  .ncNeuronSummary { font-size: 11px; opacity: .6; margin-top: 4px;
    display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .ncNeuronFeedbackRow { display: flex; gap: 6px; align-items: center; margin-top: 8px; }
  .ncFeedbackBtn {
    border: 1px solid rgba(255,255,255,.2); background: rgba(255,255,255,.06); color: inherit;
    border-radius: 8px; padding: 3px 9px; cursor: pointer; font-size: 13px; line-height: 1.4;
  }
  .ncFeedbackBtn--negative { border-color: rgba(251,113,133,.35); }
  .ncFeedbackBtn--active { background: rgba(52,211,153,.22); border-color: rgba(52,211,153,.42); }
  .ncFeedbackBtn--active.ncFeedbackBtn--negative { background: rgba(251,113,133,.2); border-color: rgba(251,113,133,.4); }
  .ncFeedbackBtn:disabled { opacity: .65; cursor: default; }
  .ncFeedbackState { font-size: 10px; opacity: .68; }
  .ncTag { font-size: 10px; padding: 2px 6px; border-radius: 6px;
    background: rgba(124,92,255,.18); color: #a78bfa; font-weight: 600; }
  .ncNeuronW    { font-size: 10px; opacity: .5; }
  .ncNeuronConn { font-size: 10px; opacity: .4; }
  .ncBadge {
    font-size: 10px; padding: 1px 6px; border-radius: 6px;
    background: rgba(255,255,255,.1); color: rgba(255,255,255,.6); font-weight: 700;
  }
  .ncBadgeNew { background: rgba(52,211,153,.18); color: #34d399; }

  /* Trace */
  .ncCollapseBtn {
    background: none; border: none; cursor: pointer; color: inherit;
    font-size: 12px; opacity: .6; padding: 2px 0; display: flex; align-items: center; gap: 4px;
  }
  .ncCollapseBtn:hover { opacity: 1; }
  .ncTracePanel { margin-top: 6px; display: flex; flex-direction: column; gap: 2px; }
  .ncTraceStep { font-size: 10px; font-family: monospace; opacity: .7; }
  .ncTimingSection { margin-top: 6px; display: flex; flex-direction: column; gap: 2px; }
  .ncTimingRow { display: flex; justify-content: space-between; font-size: 10px; opacity: .55; }

  /* Premium panel */
  .ncPremiumSection { border-top: 1px solid rgba(255,255,255,.06); padding-top: 10px; }
  .ncPremiumUsageRow {
    display: flex; justify-content: space-between; align-items: center;
    font-size: 11px; margin-bottom: 4px;
  }
  .ncPremiumUsageLabel { opacity: .6; }
  .ncPremiumUsageLeft  { font-weight: 700; font-size: 11px; }
  .ncPremiumBar {
    height: 4px; background: rgba(255,255,255,.08); border-radius: 4px;
    overflow: hidden; margin-bottom: 6px;
  }
  .ncPremiumBarFill { height: 100%; border-radius: 4px; transition: width .4s; }
  .ncPremiumDecision { margin-top: 4px; }
  .ncPremiumBadge {
    display: inline-block; font-size: 10px; padding: 2px 7px; border-radius: 6px;
    font-weight: 600; max-width: 100%; overflow: hidden; text-overflow: ellipsis;
    white-space: nowrap; cursor: default;
  }
  .ncPremiumUsed    { background: rgba(124,92,255,.25); color: #a78bfa; }
  .ncPremiumSkipped { background: rgba(255,255,255,.07); color: rgba(255,255,255,.45); }
  .ncDedupeRow  { margin-top: 4px; }
  .ncDedupeBadge {
    display: inline-block; font-size: 10px; padding: 2px 7px; border-radius: 6px;
    background: rgba(52,211,153,.15); color: #34d399; font-weight: 600;
  }

  /* Premium dot in header */
  .ncPremiumDot    { font-size: 12px; margin-left: 4px; opacity: .5; }
  .ncPremiumDotOn  { opacity: 1; color: #fbbf24; }

  /* Tabs */
  .ncTabs {
    display: flex; flex-wrap: wrap; gap: 4px; margin: 10px 0 12px;
    background: rgba(255,255,255,.04); border: 1px solid rgba(255,255,255,.08);
    border-radius: 12px; padding: 4px;
  }
  .ncTab {
    flex: 1 1 auto; white-space: nowrap; background: none; border: none; cursor: pointer;
    color: inherit; font-size: 13px; font-weight: 600; padding: 7px 12px;
    border-radius: 9px; transition: background .12s;
    opacity: .55;
  }
  .ncTab:hover      { background: rgba(255,255,255,.08); opacity: .8; }
  .ncTab--active    { background: rgba(124,92,255,.25); color: #a78bfa; opacity: 1; }
  .ncTabIcon { margin-right: 4px; }
  .ncTabShort { display: none; }
  .ncMemoriesWrap {
    background: rgba(255,255,255,.02); border: 1px solid rgba(255,255,255,.07);
    border-radius: 16px; padding: 12px;
  }
  .ncMemoriesToolbar { margin-bottom: 10px; display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
  .ncMemoriesLayout { display: grid; gap: 12px; grid-template-columns: minmax(0, 1.2fr) minmax(0, .9fr); }
  .ncMemoriesTimeline { display: flex; flex-direction: column; gap: 8px; max-height: 64vh; overflow: auto; padding-right: 2px; }
  .ncMemoryGroup { display: flex; flex-direction: column; gap: 8px; }
  .ncMemoryGroupYear { font-size: 12px; font-weight: 800; opacity: .75; margin-top: 4px; }
  .ncMemoryCard {
    background: rgba(255,255,255,.04); border: 1px solid rgba(255,255,255,.08);
    border-radius: 10px; padding: 10px; text-align: left; color: inherit; cursor: pointer; width: 100%;
  }
  .ncMemoryCard--active { border-color: rgba(124,92,255,.45); box-shadow: inset 0 0 0 1px rgba(124,92,255,.25); }
  .ncMemoryCard--milestone { border-color: rgba(251,191,36,.4); background: rgba(251,191,36,.08); }
  .ncMemoryHead { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 6px; }
  .ncMemoryTitle { font-size: 13px; font-weight: 700; margin-bottom: 3px; }
  .ncMemoryDate { font-size: 12px; font-weight: 700; opacity: .75; }
  .ncMemoryText { font-size: 14px; line-height: 1.45; }
  .ncMemoryMeta { font-size: 11px; opacity: .6; margin-top: 6px; }
  .ncMemoryDetailWrap { background: rgba(255,255,255,.03); border: 1px solid rgba(255,255,255,.08); border-radius: 12px; padding: 10px; }
  .ncMemoryDetailHead { display: flex; gap: 8px; align-items: center; }
  .ncMemoryDetailMeta { font-size: 11px; opacity: .76; margin-top: 8px; line-height: 1.35; }
  .ncMemoryLinkedList { margin: 4px 0 0 16px; padding: 0; display: flex; flex-direction: column; gap: 4px; font-size: 12px; opacity: .85; }
  .ncNewMemoryComposer { margin-bottom: 10px; display: grid; gap: 8px; grid-template-columns: 1fr 1fr; }
  .ncNewMemoryComposer .ncInput { min-height: 78px; border: 1px solid rgba(255,255,255,.1); border-radius: 8px; padding: 8px; grid-column: 1 / -1; background: rgba(255,255,255,.03); }
  .ncNewMemoryComposer #btnCreateMemory { justify-self: start; }

  /* Settings modal overlay */
  .ncSettingsOverlay {
    position: fixed; inset: 0; background: rgba(0,0,0,.6);
    z-index: 1000; display: flex; align-items: center; justify-content: center;
    padding: 20px;
  }
  .ncSettingsModal {
    background: #1a1a2e; border: 1px solid rgba(255,255,255,.12);
    border-radius: 20px; padding: 24px; max-width: 500px; width: 100%;
    max-height: 90vh; overflow-y: auto;
  }
  .ncSettingsHeader {
    display: flex; align-items: center; justify-content: space-between;
    margin-bottom: 14px;
  }
  .ncSettingsTitle { font-size: 16px; font-weight: 800; }
  .ncSettingsStatus {
    display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
    background: rgba(255,255,255,.04); border-radius: 10px;
    padding: 8px 12px; margin-bottom: 14px;
  }
  .ncSettingsStatusSub { font-size: 11px; opacity: .5; }
  .ncSettingsBadge {
    font-size: 11px; padding: 2px 8px; border-radius: 6px; font-weight: 700;
  }
  .ncSettingsBadgeOn  { background: rgba(52,211,153,.2);  color: #34d399; }
  .ncSettingsBadgeOff { background: rgba(255,255,255,.07); color: rgba(255,255,255,.4); }
  .ncSettingsMsg {
    border-radius: 8px; padding: 8px 12px; font-size: 12px; margin-bottom: 12px;
  }
  .ncSettingsMsgType--success { background: rgba(52,211,153,.12);  color: #34d399; border: 1px solid rgba(52,211,153,.25); }
  .ncSettingsMsgType--error   { background: rgba(251,113,133,.12); color: #fb7185; border: 1px solid rgba(251,113,133,.25); }
  .ncSettingsMsgType--info    { background: rgba(96,165,250,.12);  color: #60a5fa; border: 1px solid rgba(96,165,250,.25); }

  .ncSettingsField    { margin-bottom: 12px; }
  .ncSettingsRow      { display: flex; flex-direction: column; gap: 5px; }
  .ncSettingsToggleRow { flex-direction: row; align-items: center; justify-content: space-between;
    background: rgba(255,255,255,.04); border-radius: 10px; padding: 10px 14px;
    margin-bottom: 12px; cursor: pointer;
  }
  .ncSettingsLabel    { font-size: 12px; opacity: .75; font-weight: 600; }
  .ncSettingsInput {
    width: 100%; background: rgba(255,255,255,.06); border: 1px solid rgba(255,255,255,.1);
    border-radius: 8px; padding: 8px 10px; color: inherit; font-size: 13px;
    outline: none; font-family: inherit; box-sizing: border-box;
  }
  .ncSettingsInput:focus { border-color: rgba(124,92,255,.5); }
  .ncSettingsInputSm  { max-width: 140px; }
  .ncSettingsKeyRow   { display: flex; gap: 6px; align-items: center; }
  .ncSettingsKeyRow .ncSettingsInput { flex: 1; }
  .ncSettingsHint     { font-size: 10px; opacity: .4; margin-top: 4px; }
  .ncSettingsBtns     { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 16px; }
  .ncSettingsBtnsSmall { margin-top: 10px; }

  /* Sections within settings */
  .ncSettingsSection {
    background: rgba(255,255,255,.03);
    border: 1px solid rgba(255,255,255,.08);
    border-radius: 14px;
    padding: 16px;
    margin-bottom: 14px;
  }
  .ncSettingsSectionSecondary {
    background: rgba(255,255,255,.01);
    border-color: rgba(255,255,255,.05);
    opacity: .85;
  }
  .ncSettingsSectionTitle {
    font-size: 13px; font-weight: 800;
    margin-bottom: 4px;
    display: flex; align-items: center; gap: 8px;
  }
  .ncSettingsSectionDesc {
    font-size: 11px; opacity: .5; margin-bottom: 12px; line-height: 1.45;
  }
  .ncSettingsSectionBadge {
    font-size: 10px; padding: 2px 7px; border-radius: 5px; font-weight: 700;
    background: rgba(129,140,248,.25); color: #818cf8;
  }
  .ncSettingsSectionBadgeSecondary {
    background: rgba(255,255,255,.08); color: rgba(255,255,255,.5);
  }

  /* Streaming indicator for Ollama messages */
  .ncOllamaStreaming {
    display: inline-block;
    animation: ncStreamBlink 0.8s steps(1) infinite;
  }
  @keyframes ncStreamBlink { 0%,100%{opacity:1} 50%{opacity:0} }
  .ncMsgBubble--streaming {
    border-color: rgba(129,140,248,.5);
    background: rgba(129,140,248,.08);
  }
  .ncMsgBubble--apiError {
    border: 1px solid rgba(251,113,133,.4);
    background: rgba(251,113,133,.08);
  }
  .ncSettingsSaveBtn {
    background: rgba(124,92,255,.8); border: none; border-radius: 10px;
    padding: 9px 18px; color: #fff; font-size: 13px; font-weight: 700; cursor: pointer;
    transition: background .12s;
  }
  .ncSettingsSaveBtn:hover { background: rgba(124,92,255,1); }
  .ncSettingsTestBtn {
    background: rgba(52,211,153,.15); border: 1px solid rgba(52,211,153,.3);
    border-radius: 10px; padding: 9px 14px; color: #34d399;
    font-size: 13px; cursor: pointer; transition: background .12s;
  }
  .ncSettingsTestBtn:hover { background: rgba(52,211,153,.25); }
  .ncSettingsResetBtn {
    background: rgba(255,255,255,.06); border: 1px solid rgba(255,255,255,.1);
    border-radius: 10px; padding: 9px 14px; color: rgba(255,255,255,.6);
    font-size: 13px; cursor: pointer; transition: background .12s;
  }
  .ncSettingsResetBtn:hover { background: rgba(255,255,255,.12); }

  .ncToast {
    position: absolute; bottom: 80px; left: 50%; transform: translateX(-50%);
    background: var(--color-background-success); color: var(--color-text-success);
    border: 0.5px solid var(--color-border-success); border-radius: 8px;
    padding: 8px 16px; font-size: 13px; pointer-events: none;
    animation: ncFadeOut 2.5s forwards;
  }
  @keyframes ncFadeOut { 0%{opacity:1} 70%{opacity:1} 100%{opacity:0} }

  /* Pestaña Ahora: tu momento, en curso y línea de vida */
  .ncNowWrap { display: flex; flex-direction: column; gap: 22px; padding: 4px 2px 40px; max-width: 760px; margin: 0 auto; width: 100%; }
  .ncNowTitle { font-size: 22px; font-weight: 800; letter-spacing: -.3px; }
  .ncNowSub { font-size: 13px; opacity: .65; margin-top: 4px; line-height: 1.45; }
  .ncNowSection { display: flex; flex-direction: column; gap: 10px; }
  .ncNowSectionHead { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .ncNowSectionHead h3 { margin: 0; font-size: 12px; font-weight: 800; text-transform: uppercase; letter-spacing: .7px; opacity: .6; display: flex; align-items: center; gap: 6px; }
  .ncNowSection--pending .ncNowSectionHead h3 { color: #fbbf24; opacity: 1; }
  .ncNowCount { background: rgba(255,255,255,.1); border-radius: 10px; padding: 1px 7px; font-size: 11px; letter-spacing: 0; }
  .ncNowEmpty { font-size: 13px; opacity: .55; line-height: 1.5; padding: 14px; border: 1px dashed rgba(255,255,255,.12); border-radius: 14px; }
  .ncNowRow { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
  .ncNowRow > .ncSettingsInput { flex: 1; min-width: 130px; }
  .ncNowGrow { flex: 2 !important; }
  .ncNowPushRight { margin-left: auto; }
  .ncNowAsk { font-size: 13px; font-weight: 600; }
  .ncNowHint { font-size: 11px; opacity: .5; }
  .ncNowComposer {
    display: flex; flex-direction: column; gap: 8px; padding: 12px;
    background: rgba(124,92,255,.08); border: 1px solid rgba(124,92,255,.25); border-radius: 14px;
  }

  .ncGhostBtn {
    background: rgba(255,255,255,.06); border: 1px solid rgba(255,255,255,.12); color: inherit;
    border-radius: 10px; padding: 5px 10px; font-size: 12px; font-weight: 600; cursor: pointer; white-space: nowrap;
  }
  .ncGhostBtn:hover { background: rgba(255,255,255,.12); }
  .ncGhostBtn--ok { color: #34d399; border-color: rgba(52,211,153,.35); }
  .ncGhostBtn--danger { color: #fb7185; border-color: rgba(251,113,133,.3); }
  .ncGhostBtn--icon { padding: 5px 8px; opacity: .6; }
  .ncActionBtnDanger { border-color: rgba(251,113,133,.4); color: #fb7185; }

  /* Tarjetas de etapa (tu momento) */
  .ncStageGrid { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 10px; }
  .ncStage {
    position: relative; display: flex; flex-direction: column; gap: 8px; padding: 14px 14px 12px 16px;
    background: linear-gradient(135deg, color-mix(in srgb, var(--area) 14%, transparent), rgba(255,255,255,.03));
    border: 1px solid color-mix(in srgb, var(--area) 35%, transparent); border-radius: 16px; overflow: hidden;
  }
  .ncStage::before { content: ""; position: absolute; left: 0; top: 0; bottom: 0; width: 4px; background: var(--area); }
  .ncStage--editing { grid-column: 1 / -1; }
  .ncStageHead { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
  .ncStageArea { font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: .6px; color: var(--area); }
  .ncStageSpan { font-size: 11px; font-weight: 700; padding: 2px 8px; border-radius: 10px; background: rgba(0,0,0,.25); white-space: nowrap; }
  .ncStageText { font-size: 16px; font-weight: 700; line-height: 1.35; word-break: break-word; }
  .ncStageFoot { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; }
  .ncStageSince { font-size: 12px; opacity: .6; }
  .ncStageActions { display: flex; gap: 6px; }

  /* Temas en curso */
  .ncThreadList { display: flex; flex-direction: column; gap: 8px; }
  .ncThread {
    display: flex; align-items: center; gap: 10px; padding: 10px 12px;
    background: rgba(255,255,255,.04); border: 1px solid rgba(255,255,255,.09);
    border-left: 3px solid var(--area); border-radius: 12px;
  }
  .ncThreadIcon { font-size: 18px; flex-shrink: 0; }
  .ncThreadBody { flex: 1; min-width: 0; }
  .ncThreadTopic { font-size: 14px; font-weight: 600; line-height: 1.35; word-break: break-word; }
  .ncThreadMeta { font-size: 11px; opacity: .65; margin-top: 2px; }
  .ncPeopleList { display: flex; flex-direction: column; gap: 8px; }
  .ncPerson { display: flex; align-items: center; gap: 10px; padding: 10px 12px; border-radius: 12px; background: rgba(255,255,255,.04); border: 1px solid rgba(255,255,255,.08); }
  .ncPerson--editing { flex-direction: column; align-items: stretch; }
  .ncPersonBody { flex: 1; min-width: 0; }
  .ncPersonName { font-size: 14px; font-weight: 700; word-break: break-word; }
  .ncPersonAlias { font-weight: 400; opacity: .6; font-size: 12px; }
  .ncPersonRel { font-size: 12px; opacity: .75; margin-top: 2px; word-break: break-word; }
  .ncPersonSrc { opacity: .7; font-style: italic; }
  .ncPersonNote { opacity: .85; }
  .ncTl--editing { display: block; }
  .ncTl--editing::before { display: none; }
  .ncStage--editing textarea, .ncPerson--editing textarea { resize: vertical; font: inherit; }
  .ncLinkBtn { background: none; border: none; color: #a78bfa; padding: 0; font: inherit; text-decoration: underline; cursor: pointer; }
${ENTITY_LOG_CSS}
${PEOPLE_UI_CSS}
${PERSON_PROFILE_CSS}
${PERSON_STORY_CSS}
${TOKEN_USAGE_CSS}
  .ncNowPills { position: sticky; top: 0; z-index: 3; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 3px; padding: 3px; border-radius: 14px; background: rgba(11,15,25,.92); border: 1px solid rgba(255,255,255,.08); backdrop-filter: blur(6px); }
  .ncNowPill { position: relative; display: flex; flex-direction: column; align-items: center; gap: 1px; padding: 6px 2px 5px; border: none; border-radius: 11px; background: none; color: #cbd5e1; font: inherit; font-size: 11px; font-weight: 600; cursor: pointer; min-width: 0; white-space: nowrap; }
  .ncNowPill:hover { background: rgba(255,255,255,.05); }
  .ncNowPill--on, .ncNowPill--on:hover { background: #7c5cff; color: #fff; }
  .ncNowPillIcon { font-size: 15px; line-height: 1.1; }
  .ncNowPillCnt, .ncNowPillBadge { position: absolute; top: 2px; right: 6px; font-size: 10px; padding: 0 6px; border-radius: 9px; }
  .ncNowPillCnt { background: rgba(255,255,255,.14); }
  .ncNowPill--on .ncNowPillCnt { background: rgba(255,255,255,.25); }
  .ncNowPillBadge { font-weight: 800; background: #fbbf24; color: #1f1300; }
  .ncNowPillBadge--hot { box-shadow: 0 0 0 2px #fb7185; }
  .ncNowRadarShortcut { display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; padding: 10px 12px; border-radius: 13px; background: rgba(251,191,36,.08); border: 1px solid rgba(251,191,36,.35); color: inherit; font: inherit; font-size: 13px; cursor: pointer; text-align: left; }
  .ncNowRadarShortcut b { color: #fbbf24; }
  .ncNowRadarGo { color: #fbbf24; font-weight: 700; font-size: 12.5px; white-space: nowrap; }
  .ncSavedNote { font-size: 11px; opacity: .8; margin-top: 6px; padding: 6px 10px; border-radius: 8px; background: rgba(167,139,250,.12); color: #c4b5fd; }
  .ncMsgToLine { font-size: 11px; opacity: .55; padding: 0; }
  .ncMsgToLine:hover { opacity: .95; }
  .ncRfBtn--wrong { margin-left: auto; }
  .ncDue { font-weight: 700; }
  .ncDue--soon { color: #fbbf24; }
  .ncDue--late { color: #fb7185; }

  /* Línea de vida */
  .ncTlArea { background: rgba(255,255,255,.03); border: 1px solid rgba(255,255,255,.08); border-radius: 14px; padding: 4px 12px; }
  .ncTlArea > summary {
    list-style: none; cursor: pointer; display: flex; justify-content: space-between; align-items: center;
    padding: 8px 0; font-size: 14px; font-weight: 700;
  }
  .ncTlArea > summary::-webkit-details-marker { display: none; }
  .ncTlCount { font-size: 11px; opacity: .55; font-weight: 600; }
  .ncTlList { list-style: none; margin: 0; padding: 4px 0 10px; }
  .ncTl { position: relative; display: flex; gap: 12px; padding-bottom: 14px; }
  .ncTl::before { content: ""; position: absolute; left: 5px; top: 14px; bottom: 0; width: 2px; background: rgba(255,255,255,.1); }
  .ncTl:last-child { padding-bottom: 2px; }
  .ncTl:last-child::before { display: none; }
  .ncTlDot { width: 12px; height: 12px; border-radius: 50%; margin-top: 3px; flex-shrink: 0; border: 2px solid var(--area); background: #0f0d19; z-index: 1; }
  .ncTl--active .ncTlDot { background: var(--area); box-shadow: 0 0 0 4px color-mix(in srgb, var(--area) 25%, transparent); }
  .ncTl--thread .ncTlDot { width: 8px; height: 8px; margin: 5px 2px 0; border-width: 0; background: rgba(255,255,255,.3); }
  .ncTlBody { flex: 1; min-width: 0; }
  .ncTlTitle { font-size: 14px; font-weight: 600; line-height: 1.35; word-break: break-word; }
  .ncTl--thread .ncTlTitle { font-size: 13px; font-weight: 500; opacity: .75; }
  .ncTlNow { font-size: 10px; font-weight: 800; text-transform: uppercase; color: var(--area); margin-left: 4px; }
  .ncTlMeta { font-size: 12px; opacity: .55; margin-top: 2px; }
  .ncTlNote { font-size: 12px; opacity: .7; margin-top: 4px; font-style: italic; }
  .ncTlActions { display: flex; gap: 6px; margin-top: 6px; }

  /* Aviso de cambios automáticos */
  .ncNowNotice {
    display: flex; gap: 10px; align-items: flex-start; justify-content: space-between; padding: 12px;
    background: rgba(52,211,153,.08); border: 1px solid rgba(52,211,153,.3); border-radius: 14px; font-size: 13px;
  }
  .ncNowNoticeBody { display: flex; flex-direction: column; gap: 3px; }
  .ncNowNoticeWhy { font-size: 11px; opacity: .6; }
  .ncNowNoticeActions { display: flex; gap: 6px; flex-shrink: 0; }

  /* Aviso en el chat cuando la IA actualiza la situación */
  .ncLifeCard {
    margin-top: 6px; padding: 8px 10px; max-width: 100%;
    background: rgba(124,92,255,.08); border: 1px solid rgba(124,92,255,.25); border-radius: 12px; font-size: 12px;
  }
  .ncLifeCardHead { display: flex; justify-content: space-between; align-items: center; gap: 8px; font-weight: 700; }
  .ncLifeCardBtns { display: flex; gap: 6px; }
  .ncSyncStatus { margin-top: 10px; font-size: 12px; line-height: 1.6; padding: 8px 10px; border-radius: 10px; background: rgba(255,255,255,.04); border: 1px solid rgba(255,255,255,.08); }
  .ncSyncOk { color: #34d399; }
  .ncSyncWarn { color: #fbbf24; }
  .ncSyncBad { color: #fb7185; }
  .ncSyncMuted { opacity: .55; }
  .ncSyncChip { display: inline-block; margin-left: 6px; font-size: 10px; font-weight: 700; color: #fb7185; background: rgba(251,113,133,.12); border: 1px solid rgba(251,113,133,.35); border-radius: 8px; padding: 1px 6px; }
  .ncLifeCardList { margin: 6px 0 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 3px; opacity: .9; }
  .ncLifeCard--undone { opacity: .55; }
  .ncLifeCard--undone .ncLifeCardList { text-decoration: line-through; }

  /* Mobile coverage row — hidden on desktop (shown in side panel), visible on mobile */
  .ncMobileCovRow {
    display: none;
    align-items: center;
    gap: 8px;
    padding: 6px 10px;
    background: rgba(255,255,255,.04);
    border: 1px solid rgba(255,255,255,.08);
    border-radius: 10px;
  }
  .ncMobileCovLabel { font-size: 11px; opacity: .6; white-space: nowrap; }
  .ncMobileCovBar { flex: 1; height: 4px; background: rgba(255,255,255,.1); border-radius: 4px; overflow: hidden; }
  .ncMobileCovFill { height: 100%; border-radius: 4px; transition: width .4s; }
  .ncMobileCovPct { font-size: 11px; font-weight: 700; min-width: 32px; text-align: right; }

  .ncMemoryRecall {
    margin-top: 8px;
    border: 1px solid rgba(124,92,255,.22);
    border-radius: 10px;
    background: rgba(124,92,255,.08);
    padding: 8px 10px;
  }
  .ncMemoryRecall summary {
    cursor: pointer;
    font-size: 12px;
    font-weight: 700;
    color: rgba(255,255,255,.88);
  }
  .ncMemoryRecallList { margin-top: 8px; display: grid; gap: 6px; }
  .ncRecallItem {
    text-align: left;
    border: 1px solid rgba(255,255,255,.12);
    background: rgba(0,0,0,.18);
    border-radius: 8px;
    padding: 8px;
    color: inherit;
    cursor: pointer;
  }
  .ncRecallItem:hover { border-color: rgba(124,92,255,.55); }
  .ncRecallItemHead { font-size: 12px; font-weight: 700; }
  .ncRecallItemMeta { font-size: 11px; opacity: .72; margin-top: 4px; }
  .ncRecallItemInsight { font-size: 11px; opacity: .9; margin-top: 6px; line-height: 1.35; }

  @media (max-width: 639px) {
    .ncSide {
      width: 100%;
      max-height: none;
      overflow: visible;
      border-radius: 12px;
      padding: 14px;
      border-width: 1px;
    }
    .ncSide.ncSide--expanded {
      max-height: none;
      overflow: visible;
    }
    .ncMessages { max-height: 55vh; }
  }

  @media(max-width: 680px){
    .nchatWrap { padding-bottom: 56px; }
    .nchatWrap .ncLayout { display: flex !important; flex-direction: column !important; }
    .nchatWrap .ncMain { order: 1; }
    .nchatWrap .ncSide { order: 2; width: 100%; }
    .ncHeader { padding: 10px 12px; }
    .ncHeaderTitle { font-size: 14px; }
    .ncHeaderSub { font-size: 10px; }
    /* Celular: las 8 pestañas en 2 filas de 4, ícono arriba y nombre corto (todas visibles) */
    .ncTabs { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 3px; }
    .ncTab { display: flex; flex-direction: column; align-items: center; gap: 2px; font-size: 11px; padding: 6px 2px; min-width: 0; }
    .ncTabIcon { margin-right: 0; font-size: 17px; line-height: 1; }
    .ncTabLong { display: none; }
    .ncTabShort { display: block; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .ncInputBar { flex-wrap: wrap; gap: 6px; }
    .ncModeSelect, .ncInterpretSelect { max-width: 100%; flex: 1 1 46%; min-width: 130px; }
    .ncInput { width: 100%; flex-basis: 100%; }
    .ncSendBtn { min-width: 48px; min-height: 42px; padding: 8px 10px; }
    .ncMemoryBtn { width: 100%; }
    .ncMemoriesLayout { grid-template-columns: 1fr; }
    .ncNewMemoryComposer { grid-template-columns: 1fr; }
    .ncMemoriesToolbar .ncSettingsInputSm { max-width: 100%; width: 100%; }
    .ncMsgBubble { max-width: 92%; }
    .ncNeuronFeedbackRow { justify-content: flex-start; flex-wrap: wrap; }
    .ncFeedbackBtn { min-height: 32px; min-width: 38px; }
    .ncMobileCovRow { display: flex; }
  }
  </style>`;
}
