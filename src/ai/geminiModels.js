/**
 * geminiModels.js — Un solo lugar para los modelos de Gemini de MemoryCarl.
 *
 * Lista sacada de la guía de Google «Choosing a model» y de la página de
 * modelos y bajas de la Gemini API (dic. 2026). Si Google cambia los modelos,
 * se toca solo este archivo.
 *
 * Exporta:
 *   DEFAULT_GEMINI_MODEL      modelo por defecto en toda la app
 *   GEMINI_MODELS             catálogo para los selectores
 *   resolveGeminiModel(id)    id válido (los retirados pasan al por defecto)
 *   getPreferredGeminiModel() el modelo elegido en Ajustes de NeuroChat
 *   geminiModelOptionsHtml(selected)  <option>s para un <select>
 */

export const DEFAULT_GEMINI_MODEL = "gemini-4-hydrogen";

export const GEMINI_MODELS = [
  { id: "gemini-4-hydrogen",     label: "Gemini 4 Hydrogen ⚡ (rápido, recomendado)" },
  { id: "gemini-4-neon",         label: "Gemini 4 Neon 🧠 (más avanzado, calidad Carbon a velocidad Flash)" },
  { id: "gemini-4-carbon",       label: "Gemini 4 Carbon 👑 (máximo razonamiento, más lento)" },
  { id: "gemini-3.8-flash",      label: "Gemini 3.8 Flash (estable anterior)" },
  { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite 💸 (el más barato)" },
];

// Modelos que Google ya apagó, que nunca existieron como id de la API, o que
// eran el antiguo por defecto: todos pasan al modelo por defecto actual.
const RETIRED = [
  /^gemini-pro$/i,
  /^gemini-1\./i,
  /^gemini-2\.0-/i,
  /^gemini-3-pro-preview$/i,
  /^gemini-3\.1-flash-lite-preview$/i,
  // 2.5 Flash fue el modelo por defecto hasta dic. 2026: Google ya no lo da a
  // cuentas nuevas y recomienda pasar a Gemini 4 Hydrogen.
  /^gemini-2\.5-flash(-lite)?$/i,
];

/** Devuelve un id usable: vacío o retirado → el modelo por defecto. */
export function resolveGeminiModel(id) {
  const clean = String(id || "").trim().replace(/^models\//, "");
  if (!clean) return DEFAULT_GEMINI_MODEL;
  if (RETIRED.some(rx => rx.test(clean))) return DEFAULT_GEMINI_MODEL;
  return clean;
}

/** El modelo que eligió el usuario en Ajustes (NeuroChat), ya resuelto. */
export function getPreferredGeminiModel() {
  try {
    if (typeof localStorage === "undefined") return DEFAULT_GEMINI_MODEL;
    const nc = JSON.parse(localStorage.getItem("memorycarl_neurochat_settings") || "{}");
    return resolveGeminiModel(nc && nc.model);
  } catch (_e) {
    return DEFAULT_GEMINI_MODEL;
  }
}

function escAttr(s) {
  return String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

/** <option>s del catálogo; si el elegido no está en la lista se muestra igual. */
export function geminiModelOptionsHtml(selected) {
  const sel = resolveGeminiModel(selected);
  const list = GEMINI_MODELS.some(m => m.id === sel)
    ? GEMINI_MODELS
    : [...GEMINI_MODELS, { id: sel, label: `${sel} (actual)` }];
  return list
    .map(m => `<option value="${escAttr(m.id)}"${m.id === sel ? " selected" : ""}>${escAttr(m.label)}</option>`)
    .join("");
}

/**
 * Límite de razonamiento para pedidos de JSON (el razonamiento gasta del mismo
 * presupuesto de salida). 2.5 usa thinkingBudget; Gemini 3 y 4 usan
 * thinkingLevel. Neon y Carbon se dejan con su nivel por defecto: para eso se eligen.
 * @returns {object|undefined} thinkingConfig, o undefined para no enviarlo
 */
export function geminiThinkingConfig(model, { budget = 1024, proBudget = 2048 } = {}) {
  const id = resolveGeminiModel(model);
  if (/gemini-2\.5/i.test(id)) return { thinkingBudget: /pro/i.test(id) ? proBudget : budget };
  if (/gemini-4-(neon|carbon)/i.test(id)) return undefined;
  return { thinkingLevel: "low" };
}
