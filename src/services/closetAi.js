/**
 * closetAi.js
 * Fotos del clóset: achicar la foto antes de guardarla y pedirle a Gemini que liste las prendas que ve.
 */
import { getGeminiPremiumSettings } from "./geminiPremiumClient.js";
import { getPreferredGeminiModel, resolveGeminiModel, geminiThinkingConfig } from "../ai/geminiModels.js";
import { CLOTHING_CATEGORIES, CLOTHING_COLORS, getCategory, getColor } from "./closetStore.js";

const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";

/**
 * Lee un archivo de imagen y lo devuelve como JPEG chico (data URL).
 * @param {File} file
 * @param {number} maxSide - lado mayor en píxeles
 */
export function fileToJpegDataUrl(file, maxSide = 360, quality = 0.7) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("No se pudo leer la foto"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("La foto no se pudo abrir"));
      img.onload = () => {
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        canvas.getContext("2d").drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

export function isClosetAiAvailable() {
  const s = getGeminiPremiumSettings() || {};
  return Boolean(s.apiKey && String(s.apiKey).trim().length > 8);
}

/** Limpia la lista que devolvió Gemini: solo tipos y colores conocidos. */
export function sanitizeDetectedItems(raw) {
  const list = Array.isArray(raw) ? raw : Array.isArray(raw?.items) ? raw.items : [];
  return list
    .map(it => ({
      name: String(it?.name || "").trim().slice(0, 60),
      category: getCategory(String(it?.category || "")).id,
      color: getColor(String(it?.color || "")) ? String(it.color) : ""
    }))
    .filter(it => it.name)
    .slice(0, 25);
}

function parseJsonLoose(text) {
  const t = String(text || "").trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  try { return JSON.parse(t); } catch (_e) {}
  const m = t.match(/[[{][\s\S]*[\]}]/);
  if (m) { try { return JSON.parse(m[0]); } catch (_e) {} }
  return null;
}

/**
 * Le pide a Gemini las prendas que se ven en la foto.
 * @param {string} dataUrl - JPEG en data URL (mejor de ~1024 px)
 * @returns {Promise<Array<{name, category, color}>>}
 */
export async function detectClothesInPhoto(dataUrl, deps = {}) {
  const settings = deps.settings || getGeminiPremiumSettings() || {};
  const apiKey = String(settings.apiKey || "").trim();
  if (!apiKey) throw new Error("Configura la API key de Gemini en Ajustes (NeuroChat) para reconocer fotos.");
  const model = resolveGeminiModel(deps.model || getPreferredGeminiModel());
  const m = String(dataUrl || "").match(/^data:(image\/[a-z]+);base64,(.+)$/);
  if (!m) throw new Error("Foto no válida");

  const prompt = `Mira la foto y lista cada prenda de ropa o calzado que se ve (si hay varias iguales, una entrada por cada una).
Responde SOLO un JSON: {"items":[{"name":"...","category":"...","color":"..."}]}
- name: nombre corto en español de Perú, 2 a 4 palabras, con el color (ej. "Polo negro cuello V", "Jean azul", "Zapatillas blancas").
- category: uno de ${CLOTHING_CATEGORIES.map(c => `"${c.id}"`).join(", ")} (camisa = polos, camisas y camisetas; boxer = ropa interior).
- color: uno de ${CLOTHING_COLORS.map(c => `"${c.id}"`).join(", ")}, o "" si no se sabe.
Si no hay ropa, responde {"items":[]}.`;

  const generationConfig = { temperature: 0.2, maxOutputTokens: 2048, responseMimeType: "application/json" };
  const thinking = geminiThinkingConfig(model);
  if (thinking) generationConfig.thinkingConfig = thinking;

  const body = {
    contents: [{ parts: [{ text: prompt }, { inline_data: { mime_type: m[1], data: m[2] } }] }],
    generationConfig
  };
  const fetchImpl = deps.fetchImpl || fetch;
  const res = await fetchImpl(`${GEMINI_API_BASE}/${encodeURIComponent(model)}:generateContent?key=${apiKey}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  if (!res.ok) {
    let t = "";
    try { t = await res.text(); } catch (_e) {}
    throw new Error(`Gemini respondió ${res.status}: ${t.slice(0, 160)}`);
  }
  const json = await res.json();
  const parts = json?.candidates?.[0]?.content?.parts || [];
  const text = parts.filter(p => p && !p.thought && typeof p.text === "string").map(p => p.text).join("");
  return sanitizeDetectedItems(parseJsonLoose(text));
}
