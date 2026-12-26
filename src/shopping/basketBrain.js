/**
 * basketBrain.js — El cerebro de La Canasta (IA: Claude, y Gemini de respaldo)
 * MemoryCarl · Compras
 *
 * Cada mensaje del chat lo entiende una IA con el contexto real: la biblioteca (nombres,
 * precios, unidades), el ritmo de compra, el dinero hasta el cobro, las rutinas y la
 * conversación reciente. La IA devuelve JSON con la intención y los datos ya interpretados;
 * la app arma con eso las tarjetas de siempre (lista, compra, ¿me alcanza?, rutina).
 * Si no hay clave o la IA falla, se usan las reglas locales.
 */

import { DEFAULT_GEMINI_MODEL, resolveGeminiModel, geminiThinkingConfig } from "../ai/geminiModels.js";
import { liveVersions, versionLabel, normalizeSize } from "./productVersions.js?v=2152";
import { GROUP_IDS, classifyProductName } from "./productGroups.js";

export const BRAIN_INTENTS = ["compra", "lista", "me_alcanza", "rutina", "pregunta"];
const MEALS = ["desayuno", "almuerzo", "cena", "snack_trabajo", "merienda_ninos", "otro"];

const num = (v) => { const n = Number(String(v ?? "").replace(",", ".")); return Number.isFinite(n) && n > 0 ? Math.round(n * 1000) / 1000 : null; };
const str = (v, max = 120) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const DOW = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const money = (n) => `S/ ${(Math.round((Number(n) || 0) * 100) / 100).toFixed(2)}`;

/** Contexto compacto para la IA. */
export function brainContext({ products = [], rhythm = new Map(), runway = null, routines = [], chat = [], now = new Date(), apartHabits = "" } = {}) {
  const lib = (products || []).filter((p) => p && p.name).slice(0, 400)
    .map((p) => `${p.id}|${str(p.name, 60)}|${Number(p.price) || 0}|${/kg|kilo/i.test(String(p.unit || "")) ? "kg" : (p.unit || "u")}|${str(p.category, 30)}${liveVersions(p).length ? `|${liveVersions(p).slice(0, 8).map((v) => `${versionLabel(v)} ${Number(v.price) || 0}`).join("; ")}` : ""}`).join("\n");
  const due = [...(rhythm?.values?.() || [])].filter((s) => s.intervalDays).sort((a, b) => (a.dueInDays ?? 99) - (b.dueInDays ?? 99)).slice(0, 25)
    .map((s) => `${s.name}: cada ~${s.intervalDays} días, última hace ${s.daysSince} días${s.home ? " (dijo que ya tiene en casa: no hace falta)" : s.dueInDays <= 0 ? " (ya toca)" : ""}`).join("\n");
  const rw = runway
    ? `Caja ${money(runway.cash)}; próximo cobro ${runway.payday?.label} (faltan ${runway.payday?.daysLeft} días); pagos antes del cobro ${money(runway.pending)}; libre ${money(runway.free)}; comida de casa hasta el cobro ~${money(runway.homeFoodNeed)}; rutinas apartadas ${money(runway.routine?.total)}; extra para lo demás ${money(runway.extra)}.`
    : "Sin datos de Finanzas.";
  const rt = (routines || []).map((r) => `${r.name} ${money(r.price)} × ${r.qty} (${(r.days || []).join(",")})`).join("; ");
  const recent = (chat || []).slice(-8).map((m) => `${m.role === "user" ? "Usuario" : "Carl"}: ${str(m.text || (m.type === "analysis" ? "[tarjeta de lista]" : m.type === "check" ? "[tarjeta ¿me alcanza?]" : ""), 200)}`).filter((l) => !/: $/.test(l)).join("\n");
  const pad = (n) => String(n).padStart(2, "0");
  return [
    `Hoy: ${DOW[now.getDay()]} ${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}. Moneda: soles (S/), Perú.`,
    `Dinero: ${rw}`,
    rt ? `Rutinas protegidas (no se cuestionan): ${rt}` : "",
    `Biblioteca de productos (id|nombre|precio|unidad|categoría|versiones con su precio; si la unidad es kg el precio es por kg):\n${lib || "(vacía)"}`,
    due ? `Ritmo de compra aprendido:\n${due}` : "",
    apartHabits ? `En Finanzas registra aparte (no con la compra): ${apartHabits}` : "",
    recent ? `Conversación reciente:\n${recent}` : "",
  ].filter(Boolean).join("\n\n");
}

export const BRAIN_SYSTEM = `Eres Carl, el asistente de compras de una familia en Perú (compran él y su pareja Fergis). Entiendes CUALQUIER forma de escribir: listas pegadas, frases, mensajes de WhatsApp, abreviaturas, errores de ortografía. Tu trabajo: entender qué quiso decir y devolver SOLO un JSON válido (sin markdown) con esta forma:

{
  "intent": "compra" | "lista" | "me_alcanza" | "rutina" | "pregunta",
  "items": [{ "name": "texto", "productId": "id de la biblioteca o null", "brand": "marca o null", "size": "tamaño o null", "pieces": número o null, "qty": número, "unit": "u" | "kg" | "g" | "l" | "ml" | "paq", "price": número o null, "paid": número o null, "group": "grupo" }],
  "buyer": "yo" | "fergis" | null,
  "store": "texto" | null,
  "spend": { "amount": número, "desc": "texto", "mealType": "desayuno" | "almuerzo" | "cena" | "snack_trabajo" | "merienda_ninos" | "otro", "who": "yo" | "fergis" } | null,
  "routine": [{ "name": "texto", "price": número, "qty": número, "days": "lun-vie" | "todos" | "fines" }] | null,
  "reply": "respuesta corta y útil para el usuario"
}

Intenciones:
- "compra": ya compró (compré, traje, me costó, pagué, una boleta pegada…). Pon cada producto en items.
- "lista": lo que piensan comprar (lista de Fergis, "hay que comprar…").
- "me_alcanza": quiere gastar en comida/bebida fuera o un antojo y saber si le alcanza (voy a comprar almuerzo, quiero pedir pollo…). Llena spend con el TOTAL.
- "rutina": algo que compra siempre y quiere proteger (mis bebidas del trabajo de lunes a viernes…).
- "pregunta": cualquier otra cosa (qué toca comprar, cuánto llevamos, consejos, comparar precios…). Responde en reply usando los datos.

Reglas para items:
- Un número después del producto suele ser el PRECIO ("Pepsi 5.5" = S/ 5.50), salvo que tenga unidad ("arroz 2kg" = 2 kg) o sea claramente cantidad ("huevos x12", "3 leches").
- "price" es el precio por unidad (o por kg si es por peso). "paid" es lo que se pagó por toda la línea.
- "1 sol de pan" = paid 1. "2 leches a 4.20" = qty 2, price 4.20.
- Si el producto está en la biblioteca, pon su productId (busca por significado: "coca" puede ser "Coca-Cola 3L", "palta" = "aguacate") y usa como name el nombre de la biblioteca.
- pieces: cuántas piezas trae cada paquete, solo si lo dijo («pescado 500 g, trae 5 piezas, 15 soles» = name "Pescado", size "500 g", pieces 5, qty 1, price 15). No es la cantidad de paquetes.
- Marca y tamaño del empaque van en brand y size, no en name: "mantequilla laive 200g a 9.50" = name "Mantequilla", brand "Laive", size "200 g", qty 1, price 9.50. Solo si los dijo; si no, null (la app deduce cuál fue por la tienda y el precio). Otra marca u otro tamaño es el MISMO producto; pero leche condensada no es leche.
- Para productos que en la biblioteca son por kg y solo dicen cuánto se pagó, pon paid y deja qty en null.
- NUNCA inventes precios: si no se dijo y no está en la biblioteca, price null.
- Limpia los nombres (sin "compré", "un", "a").
- "group" es el grupo del producto, uno de: ${GROUP_IDS.join(", ")}.

Para reply (máximo 3 líneas, español peruano natural, sin sermones):
- En compra/lista: resume el total, y avisa si algún precio está muy distinto al de la biblioteca o si falta algo que ya toca según el ritmo.
- En me_alcanza: no decidas por el usuario; di en una línea cómo queda el dinero hasta el cobro con ese gasto.
- Las rutinas nunca se cuestionan.
- No preguntes datos que ya están en el contexto.`;

/** Lee y valida la respuesta de la IA. Devuelve null si no sirve. */
export function parseBrainReply(raw) {
  let text = String(raw || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```\s*$/i, "");
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) return null;
  let j;
  try { j = JSON.parse(m[0]); } catch (_e) { return null; }
  if (!j || typeof j !== "object") return null;
  const intent = BRAIN_INTENTS.includes(j.intent) ? j.intent : "pregunta";
  const items = (Array.isArray(j.items) ? j.items : []).map((it) => ({
    name: str(it?.name, 80),
    productId: it?.productId ? String(it.productId) : null,
    qty: num(it?.qty),
    unit: ["u", "kg", "g", "l", "ml", "paq"].includes(it?.unit) ? it.unit : "",
    price: num(it?.price),
    paid: num(it?.paid),
    ...(it?.brand ? { brand: str(it.brand, 40) } : {}),
    ...(normalizeSize(it?.size) ? { size: normalizeSize(it.size) } : {}),
    ...(Number(it?.pieces) > 0 && Number(it.pieces) < 200 ? { piecesIn: Math.round(Number(it.pieces)) } : {}),
    group: GROUP_IDS.includes(it?.group) ? it.group : null,
  })).filter((it) => it.name);
  const sp = j.spend && typeof j.spend === "object" ? j.spend : null;
  const spend = sp && num(sp.amount) ? {
    amount: num(sp.amount),
    desc: str(sp.desc, 80),
    mealType: MEALS.includes(sp.mealType) ? sp.mealType : "otro",
    who: sp.who === "fergis" ? "fergis" : "yo",
  } : null;
  const DAYS = { "lun-vie": [1, 2, 3, 4, 5], todos: [0, 1, 2, 3, 4, 5, 6], fines: [0, 6] };
  const routine = (Array.isArray(j.routine) ? j.routine : []).map((r) => ({
    name: str(r?.name, 60), price: num(r?.price) || 0, qty: Math.max(1, Math.round(num(r?.qty) || 1)), days: DAYS[r?.days] || DAYS["lun-vie"],
  })).filter((r) => r.name && r.price > 0);
  return {
    intent,
    items,
    buyer: j.buyer === "fergis" ? "fergis" : j.buyer === "yo" ? "yo" : null,
    store: j.store ? str(j.store, 40) : null,
    spend,
    routine,
    reply: str(j.reply, 600),
  };
}

/**
 * Pasa los items de la IA al formato que entiende analyzeList.
 * analyzeList: para productos por kg el "price" escrito es lo pagado; para el resto, precio por unidad.
 */
export function brainItemsToParsed(items = [], products = []) {
  const byId = new Map((products || []).filter((p) => p && p.id).map((p) => [String(p.id), p]));
  return items.map((it) => {
    const prod = it.productId ? byId.get(String(it.productId)) : null;
    const weighed = prod ? /kg|kilo/i.test(String(prod.unit || "")) : (it.unit === "kg" || it.unit === "g");
    const name = prod ? prod.name : it.name;
    let qty = it.qty;
    let unit = it.unit === "u" ? "" : it.unit;
    let price = null;
    if (weighed) {
      price = it.paid || (it.price && it.qty ? Math.round(it.price * it.qty * 100) / 100 : null);
      if (unit !== "kg" && unit !== "g") { qty = null; unit = ""; }
    } else {
      // "200 g" en algo que no va por peso es el tamaño del empaque (lo separa identify), no 200 unidades
      const n = /^(g|ml|kg|l)$/.test(unit) ? 1 : it.qty || 1;
      price = it.price || (it.paid ? Math.round((it.paid / n) * 100) / 100 : null);
    }
    const category = prod?.category || it.group || classifyProductName(name) || "";
    return { raw: it.name, name, qty: qty || null, unit: unit || "", ...(prod ? { productId: prod.id } : {}), ...(it.brand ? { brand: it.brand } : {}), ...(it.size ? { size: it.size } : {}), ...(it.piecesIn ? { piecesIn: it.piecesIn } : {}), ...(price ? { price } : {}), ...(category ? { category } : {}) };
  });
}

/** Llama a Gemini pidiendo JSON. */
export async function geminiJson({ system, user, apiKey, model = DEFAULT_GEMINI_MODEL, fetchImpl = fetch, timeoutMs = 30000, maxTokens = 4096 }) {
  model = resolveGeminiModel(model);
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${String(apiKey).trim()}`;
  const generationConfig = { temperature: 0.2, maxOutputTokens: maxTokens, responseMimeType: "application/json" };
  const thinkingConfig = geminiThinkingConfig(model, { budget: 512, proBudget: 1024 });
  if (thinkingConfig) generationConfig.thinkingConfig = thinkingConfig;
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents: [{ role: "user", parts: [{ text: user }] }], generationConfig }),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`Gemini ${res.status}`);
    const j = await res.json();
    return (j?.candidates?.[0]?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || "").join("");
  } finally { clearTimeout(t); }
}

/**
 * Entiende un mensaje con IA. Prueba Claude y luego Gemini.
 * @param {{ text: string, context: string, claude?: {apiKey, model}, gemini?: {apiKey, model}, callClaude?: Function, fetchImpl?: Function }} o
 * @returns {Promise<{ result: object|null, provider: string|null, error: string|null }>}
 */
export async function askBrain({ text, context, claude = {}, gemini = {}, callClaude, fetchImpl }) {
  const system = `${BRAIN_SYSTEM}\n\n=== CONTEXTO ===\n${context}`;
  const tries = [];
  // Una lista larga pide una respuesta larga: con el límite de siempre llegaba cortada y no servía
  const long = String(text || "").split("\n").filter((l) => l.trim()).length > 12 || String(text || "").length > 500;
  const room = long ? { maxTokens: 8000, timeoutMs: 90_000 } : {};
  if (claude.apiKey && typeof callClaude === "function") {
    tries.push(["Claude", async () => callClaude([{ role: "system", content: system }, { role: "user", content: text }], claude.apiKey, claude.model, room)]);
  }
  if (gemini.apiKey) {
    tries.push(["Gemini", async () => geminiJson({ system, user: text, apiKey: gemini.apiKey, model: gemini.model || DEFAULT_GEMINI_MODEL, fetchImpl: fetchImpl || fetch, ...room })]);
  }
  if (!tries.length) return { result: null, provider: null, error: "sin clave de IA" };
  let lastErr = null;
  for (const [name, run] of tries) {
    try {
      const out = await run();
      const parsed = parseBrainReply(out);
      if (parsed) return { result: parsed, provider: name, error: null };
      // Empieza el JSON y no lo cierra: se quedó sin espacio a la mitad
      const cut = /\{/.test(String(out || "")) && !/\}\s*(?:```)?\s*$/.test(String(out || ""));
      lastErr = `${name} no devolvió un JSON válido${cut ? " (respuesta cortada)" : ""}`;
    } catch (e) {
      lastErr = `${name}: ${e?.message || e}`;
    }
  }
  return { result: null, provider: null, error: lastErr };
}


/**
 * Pide a la IA el grupo de productos que las reglas no reconocen.
 * @returns {Promise<Object<string,string>>} id → grupo
 */
export async function classifyWithAi({ products = [], claude = {}, gemini = {}, callClaude, fetchImpl }) {
  if (!products.length) return {};
  const system = `Clasificas productos de supermercado de Perú. Devuelve SOLO JSON {"<id>": "<grupo>"} usando únicamente estos grupos: ${GROUP_IDS.join(", ")}.`;
  const user = products.slice(0, 200).map((p) => `${p.id}: ${p.name}`).join("\n");
  const tries = [];
  if (claude.apiKey && typeof callClaude === "function") tries.push(() => callClaude([{ role: "system", content: system }, { role: "user", content: user }], claude.apiKey, claude.model));
  if (gemini.apiKey) tries.push(() => geminiJson({ system, user, apiKey: gemini.apiKey, model: gemini.model || DEFAULT_GEMINI_MODEL, fetchImpl: fetchImpl || fetch }));
  for (const run of tries) {
    try {
      const raw = String(await run() || "").replace(/^```(?:json)?\s*/i, "").replace(/\s*```\s*$/i, "");
      const m = raw.match(/\{[\s\S]*\}/);
      if (!m) continue;
      const j = JSON.parse(m[0]);
      const out = {};
      for (const [id, g] of Object.entries(j || {})) if (GROUP_IDS.includes(g)) out[id] = g;
      return out;
    } catch (_e) { /* siguiente */ }
  }
  return {};
}

/** Por qué no contestó la IA, en pocas palabras y para mostrarlo en el chat. */
export function aiFailReason(error) {
  const e = String(error || "").toLowerCase();
  if (/sin clave/.test(e)) return "falta la clave";
  if (/cortada/.test(e)) return "la respuesta llegó cortada";
  if (/credit balance|saldo|billing/.test(e)) return "la cuenta no tiene saldo";
  if (/429|cuota|quota|l[ií]mite de llamadas|rate limit/.test(e)) return "se acabaron las llamadas por ahora";
  if (/error de autenticaci|401|403/.test(e)) return "la clave no funciona";
  if (/tiempo de espera|timeout|abort/.test(e)) return "tardó demasiado";
  if (/error de red|failed to fetch|network|load failed/.test(e)) return "falló la conexión";
  if (/overloaded|\b5\d\d\b/.test(e)) return "está saturada";
  if (/404|modelo no encontrado/.test(e)) return "ese modelo ya no existe";
  if (/json/.test(e)) return "no contestó claro";
  return "no respondió";
}

const NAMES_SYSTEM = `Reconoces productos de una boleta de Perú. Te paso la biblioteca de la casa y unos renglones numerados. Devuelve SOLO JSON: {"items":[{"i":número,"name":"texto","productId":"id o null","brand":"marca o null","group":"grupo"}]}
- Un elemento por renglón, con su mismo número.
- name: nombre corto y general, sin marca ni tamaño ("Desodorante Rexona Men" → "Desodorante", brand "Rexona Men"). Si es un código que no reconoces, déjalo igual y no inventes.
- productId: el de la biblioteca solo si es el mismo tipo de producto (otra marca u otro tamaño sigue siendo el mismo; "Lavavajillas en pasta" no es "Pasta", "Agua bidón" sí es "Agua"). Con duda, null.
- group: uno de: `;

/**
 * Mejora los nombres de una boleta ya leída: producto de la biblioteca, marca y grupo. Los números
 * (cuántos, tamaño, lo pagado) no se tocan. Va por tandas cortas a la vez; la que falle o tarde
 * se queda como se leyó, así una lista larga nunca se pierde entera.
 * @returns {Promise<{ items: Array, provider: string|null, done: number, error: string|null }>}
 */
export async function nameReceipt({ items = [], products = [], claude = {}, gemini = {}, callClaude, fetchImpl, batch = 13, timeoutMs = 40_000 }) {
  const library = (products || []).filter((p) => p && p.id && p.name).slice(0, 400);
  const system = `${NAMES_SYSTEM}${GROUP_IDS.join(", ")}.\n\nBiblioteca (id|nombre|categoría):\n${library.map((p) => `${p.id}|${str(p.name, 60)}|${str(p.category, 30)}`).join("\n") || "(vacía)"}`;
  const byId = new Map(library.map((p) => [String(p.id), p]));
  const out = items.map((it) => ({ ...it }));
  const chunks = [];
  for (let i = 0; i < items.length; i += batch) chunks.push([i, items.slice(i, i + batch)]);
  let provider = null;
  let error = null;
  const named = new Set();
  const readReply = (raw, from, n) => {
    const m = String(raw || "").match(/\{[\s\S]*\}/);
    let list = null;
    try { list = m ? JSON.parse(m[0]).items : null; } catch (_e) { list = null; }
    if (!Array.isArray(list)) throw new Error("no devolvió un JSON válido");
    for (const r of list) {
      const k = Number(r?.i);
      if (!Number.isInteger(k) || k < from || k >= from + n) continue;
      const prod = r.productId ? byId.get(String(r.productId)) : null;
      const name = prod ? prod.name : str(r.name, 80);
      if (!name) continue;
      const category = prod?.category || (GROUP_IDS.includes(r.group) ? r.group : "");
      out[k] = { ...items[k], name, ...(prod ? { productId: prod.id } : {}), ...(r.brand ? { brand: str(r.brand, 40) } : {}), ...(category ? { category } : {}) };
      named.add(k);
    }
  };
  await Promise.all(chunks.map(async ([from, part]) => {
    const user = part.map((it, k) => `${from + k}: ${it.raw}`).join("\n");
    const tries = [];
    if (claude.apiKey && typeof callClaude === "function") tries.push(["Claude", () => callClaude([{ role: "system", content: system }, { role: "user", content: user }], claude.apiKey, claude.model, { timeoutMs })]);
    if (gemini.apiKey) tries.push(["Gemini", () => geminiJson({ system, user, apiKey: gemini.apiKey, model: gemini.model || DEFAULT_GEMINI_MODEL, fetchImpl: fetchImpl || fetch, timeoutMs })]);
    if (!tries.length) error = "sin clave de IA";
    for (const [who, run] of tries) {
      try { readReply(await run(), from, part.length); provider = provider || who; return; } catch (e) { error = `${who}: ${e?.message || e}`; }
    }
  }));
  return { items: out, provider, done: named.size, error };
}
