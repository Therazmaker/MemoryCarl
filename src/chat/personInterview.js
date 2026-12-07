/**
 * personInterview.js — 🎙 Carl te entrevista sobre una persona.
 *
 * Una pregunta a la vez, por temas (lo básico → su historia contigo → qué le importa →
 * cómo cuidar la relación). Con cada respuesta, la IA devuelve lo que entendió ("Anoté:"),
 * que el usuario revisa antes de guardar. Nada se guarda desde aquí.
 *
 * Motor: el mismo de ✨ Sugerir hitos (Claude Haiku → Gemini → Ollama).
 */

import { resolveAiEngine, callEngine, NO_AI_MESSAGE } from "./entityLogAi.js";
import { PEOPLE_CIRCLES, CLOSENESS_LEVELS } from "./peopleDirectory.js";
import { KNOW_LAYERS } from "./personProfile.js";

export const QUESTIONS_PER_SESSION = 5;
const TIMEOUT_MS = 45_000;
const THINKING_TIMEOUT_MS = 75_000;
export const NO_AI_INTERVIEW = NO_AI_MESSAGE.replace("sugerir hitos", "que Carl te entreviste");

const clip = (s, n) => String(s ?? "").trim().replace(/\s+/g, " ").slice(0, n);

/** Qué buscar en cada tema. */
const LAYER_GUIDE = {
  basico: "quién es para el usuario, cómo le dice (apodos), de qué parte de su vida es (familia, pareja, amigos, trabajo, salud), qué tan cerca están y su cumpleaños. Pregúntalo de forma ingeniosa, no como formulario (ej.: \"¿Cómo lo tienes guardado en el celular?\" para sacar el apodo).",
  historia: "cómo se conocieron, momentos que marcaron la relación, anécdotas, cómo ha cambiado con los años, la última vez que se vieron de verdad.",
  importa: "qué le gusta (comida, música, hobbies, series), qué sueña o persigue, qué le preocupa ahora, qué le regalarías y por qué, qué tema le apasiona.",
  cuidado: "qué le ayuda cuando está mal, qué conviene evitar, cada cuánto se hablan y si al usuario le gustaría más, cómo le gusta que le demuestren cariño, temas sensibles.",
  libre: "lo que haya cambiado últimamente o algo que todavía no sepas; profundiza en lo que ya sabes.",
};

/** Lo que Carl ya sabe de esa persona (para no preguntar lo mismo). */
export function profileForPrompt(p, { entries = [] } = {}) {
  const lines = [`Nombre: ${p.name}`];
  if (p.aliases?.length) lines.push(`Apodos: ${p.aliases.join(", ")}`);
  if (p.relation) lines.push(`Quién es: ${p.relation}`);
  if (p.circle && PEOPLE_CIRCLES[p.circle]) lines.push(`Círculo: ${PEOPLE_CIRCLES[p.circle].label}`);
  if (p.closeness) lines.push(`Cercanía: ${CLOSENESS_LEVELS[p.closeness]}`);
  if (p.keyDates?.length) lines.push(`Fechas: ${p.keyDates.map((k) => `${k.label} ${k.date}`).join("; ")}`);
  if (p.likes?.length) lines.push(`Le gusta: ${p.likes.join(", ")}`);
  if (p.note) lines.push(`Nota: ${p.note}`);
  for (const k of Object.keys(KNOW_LAYERS)) {
    const f = (p.facts || []).filter((x) => x.layer === k);
    if (f.length) lines.push(`${KNOW_LAYERS[k].label}: ${f.map((x) => x.text).join("; ")}`);
  }
  const ev = (entries || []).filter((e) => !e.deleted).slice(-8).map((e) => `${e.date}: ${clip(e.what, 120)}`);
  if (ev.length) lines.push(`Momentos en su línea de tiempo:\n${ev.map((x) => `  - ${x}`).join("\n")}`);
  return lines.join("\n");
}

/**
 * Prompt de un turno. turns: [{ role: "carl"|"me", text }]. final=true → ya no se pregunta:
 * se cierra con una idea concreta.
 */
export function buildInterviewPrompt({ person, layer = "basico", turns = [], final = false, entries = [], today = "" } = {}) {
  const layerKey = LAYER_GUIDE[layer] ? layer : "libre";
  const layerName = KNOW_LAYERS[layerKey]?.label || "Algo nuevo";
  const convo = (turns || []).slice(-14).map((t) => `${t.role === "carl" ? "CARL" : "USUARIO"}: ${clip(t.text, 600)}`).join("\n");
  const first = !(turns || []).some((t) => t.role === "me");
  return `Eres Carl, el compañero de confianza del usuario (habla español, trato de "tú", cálido y con humor ligero). Estás conociendo a una persona importante de su vida a través de una charla corta, para entenderlo mejor después. Tema de hoy: ${layerName} — ${LAYER_GUIDE[layerKey]}${today ? `\nHoy es ${today}.` : ""}

LO QUE YA SABES DE ESA PERSONA (no lo vuelvas a preguntar):
${profileForPrompt(person, { entries })}

${convo ? `LA CHARLA HASTA AHORA:\n${convo}\n` : ""}
${final
    ? "Esta fue la ÚLTIMA respuesta. NO hagas otra pregunta. En \"say\" agradece en una frase con algo concreto de lo que te contó. En \"idea\" da UNA sugerencia concreta y amable para cuidar esa relación esta semana, basada en lo que sabes (máx 200 caracteres)."
    : first
      ? "Empieza la charla: un saludo muy breve y tu PRIMERA pregunta del tema."
      : "Reacciona en pocas palabras a lo último que dijo (algo genuino y específico, sin halagos ni frases de terapeuta) y haz la SIGUIENTE pregunta."}

CÓMO PREGUNTAR:
- UNA sola pregunta, abierta y curiosa, que se responda con ganas. Nada de cuestionario.
- Varía el estilo: anécdota ("¿cuál es la historia de…?"), detalle concreto, hipotético ("si tuvieras que regalarle algo hoy…"), comparación, "¿qué es lo que solo tú sabes de…?".
- Apóyate en lo que acaba de contar. Si dijo "no sé" o pidió otra pregunta, cambia de ángulo sin insistir.
- Nunca juzgues a la persona ni des consejos no pedidos. Máximo 2 frases cortas en total.
- "quick": de 0 a 4 respuestas rápidas cortas (máx 22 caracteres, con un emoji) SOLO si la pregunta tiene opciones naturales; si no, [].

QUÉ ANOTAR ("found"), solo de la ÚLTIMA respuesta del usuario y solo lo que dijo él (nunca inventes):
- {"type":"relation","text":"quién es para el usuario"}
- {"type":"circle","value":"familia|pareja|amigos|trabajo|salud|otro","text":"..."}
- {"type":"closeness","value":3|2|1,"text":"núcleo|frecuente|lejana"}
- {"type":"alias","value":"apodo","text":"Le dice …"}
- {"type":"date","label":"Cumpleaños","date":"MM-DD o YYYY-MM-DD","text":"Cumple el …"}
- {"type":"like","text":"algo que le gusta o idea de regalo (corto)"}
- {"type":"fact","layer":"basico|historia|importa|cuidado","text":"un dato en 1 frase (máx 140 caracteres), sobre la persona o la relación"}
- {"type":"vigilar","text":"algo que el usuario quiere tener presente o le preocupa de ella"}
- {"type":"promesa","text":"algo que quedaron en hacer"}
${first ? "Como aún no respondió nada, \"found\" va vacío." : ""}

Devuelve SOLO JSON válido, sin texto alrededor:
{"say":"…","quick":["…"],"found":[…]${final ? ',"idea":"…"' : ""}}`;
}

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

const DATE_RE = /^(?:(\d{4})-)?(\d{2})-(\d{2})$/;
const TYPES = new Set(["relation", "circle", "closeness", "alias", "date", "like", "fact", "vigilar", "promesa"]);

/** Normaliza un dato anotado; null si no sirve. */
export function cleanFinding(f) {
  if (!f || typeof f !== "object" || !TYPES.has(f.type)) return null;
  const text = clip(f.text, 200);
  switch (f.type) {
    case "circle": {
      const v = String(f.value || "").toLowerCase().trim();
      return PEOPLE_CIRCLES[v] ? { type: "circle", value: v, text: text || PEOPLE_CIRCLES[v].label } : null;
    }
    case "closeness": {
      const v = Number(f.value);
      return [1, 2, 3].includes(v) ? { type: "closeness", value: v, text: text || CLOSENESS_LEVELS[v] } : null;
    }
    case "alias": {
      const v = clip(f.value || "", 40);
      return v.length >= 2 ? { type: "alias", value: v, text: text || `Le dice “${v}”` } : null;
    }
    case "date": {
      let d = String(f.date || "").trim();
      const m = d.match(DATE_RE);
      if (!m || Number(m[2]) < 1 || Number(m[2]) > 12 || Number(m[3]) < 1 || Number(m[3]) > 31) return null;
      const label = clip(f.label, 40) || "Cumpleaños";
      return { type: "date", label, date: d, text: text || `${label}: ${d}` };
    }
    case "fact": {
      if (text.length < 4) return null;
      const layer = ["basico", "historia", "importa", "cuidado"].includes(f.layer) ? f.layer : "historia";
      return { type: "fact", layer, text: clip(text, 160) };
    }
    default:
      return text.length >= 2 ? { type: f.type, text: clip(text, f.type === "like" ? 80 : 160) } : null;
  }
}

/** Valida la respuesta de la IA. Nunca lanza. */
export function parseInterviewReply(raw) {
  const j = extractJson(raw) || {};
  const say = clip(j.say || j.question || j.reply || "", 500);
  const quick = (Array.isArray(j.quick) ? j.quick : []).map((q) => clip(q, 28)).filter((q) => q.length >= 1).slice(0, 4);
  const found = [];
  const seen = new Set();
  for (const f of Array.isArray(j.found) ? j.found : []) {
    const c = cleanFinding(f);
    if (!c) continue;
    const k = `${c.type}|${c.text.toLowerCase()}`;
    if (seen.has(k)) continue;
    seen.add(k);
    found.push(c);
    if (found.length >= 6) break;
  }
  return { say, quick, found, idea: clip(j.idea || "", 240) };
}

/**
 * Pide el siguiente turno a la IA. Lanza Error con mensaje amigable si no se puede.
 * @returns {Promise<{ say: string, quick: string[], found: Array, idea: string }>}
 */
export async function askInterview({ person, layer, turns = [], final = false, entries = [], today = "", fetchFn, engine, timeoutMs } = {}) {
  const eng = engine || resolveAiEngine();
  if (!eng) throw new Error(NO_AI_INTERVIEW);
  const prompt = buildInterviewPrompt({ person, layer, turns, final, entries, today });
  const thinking = eng.kind === "claude" && /^claude-(opus|sonnet|haiku|fable)-5/.test(eng.model || "");
  const ms = timeoutMs || (thinking ? THINKING_TIMEOUT_MS : TIMEOUT_MS);
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), ms) : null;
  let raw;
  try {
    raw = await callEngine(eng, prompt, fetchFn, controller?.signal, { kind: "interview" });
  } catch (err) {
    if (err?.name === "AbortError") throw new Error("Carl tardó demasiado en responder. Prueba otra vez.");
    if (err instanceof TypeError) throw new Error("No hay conexión con la IA. Revisa tu internet.");
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }
  const r = parseInterviewReply(raw);
  if (!r.say && !final) throw new Error("Carl no supo qué preguntar esta vez. Prueba otra vez.");
  return r;
}

/** Etiqueta corta de lo anotado (para el resumen). */
export function findingTag(f) {
  if (f.type === "fact") return { basico: "básico", historia: "historia", importa: "le importa", cuidado: "cuidado" }[f.layer] || "dato";
  return { relation: "quién es", circle: "círculo", closeness: "cercanía", alias: "apodo", date: "fecha", like: "gustos", vigilar: "línea", promesa: "línea" }[f.type] || "dato";
}

export function findingIcon(f) {
  if (f.type === "fact") return { basico: "🧩", historia: "📖", importa: "💛", cuidado: "🧭" }[f.layer] || "📝";
  return { relation: "👤", circle: "⭕", closeness: "●", alias: "🏷", date: /cumple/i.test(f.label || "") ? "🎂" : "📅", like: "🎁", vigilar: "👀", promesa: "🗣" }[f.type] || "📝";
}
