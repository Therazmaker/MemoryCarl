/**
 * purchaseChat.js — 🛒 «Cuéntame qué compraste» en el registro de movimientos (puro, sin DOM)
 * MemoryCarl · Finanzas
 *
 * José escribe lo que compró como le sale («2 leches gloria 8.40, 1 kg de pollo 12, detergente 15»)
 * y Claude Haiku lo ordena en productos con cantidad, precio y categoría de Finanzas.
 * Con la 📝 bitácora de Mi día deduce cuándo y dónde fue la compra: busca la entrada que habla
 * de comprar («comprando en Tottus», «en el mercado») o de esos productos y toma su hora y su lugar.
 * Sin clave de Claude todo esto también funciona, más simple, con reglas locales.
 *
 * Lo que José corrige (la categoría de un producto) gana siempre: se recuerda por nombre.
 */

import { classifyProductName } from "../shopping/productGroups.js";
import { matchProduct, isWeighed, isLoose } from "../shopping/basketEngine.js?v=2155";
import { readReceipt, cleanPasted } from "../shopping/receiptReader.js?v=2155";
import { identify, priceAt, unitPriceAt, normalizeSize, learnPurchase, findVersion, liveVersions, versionLabel, takePieces, joinDetails, setPieces } from "../shopping/productVersions.js?v=2155";

export const PURCHASE_MODEL = "claude-haiku-5-5";
export const PURCHASE_CATS_KEY = "memorycarl_purchase_cats_v1";

const HOUR = 3600000;
const norm = (t) => String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const pad = (n) => String(n).padStart(2, "0");

/** "YYYY-MM-DD" y "HH:MM" en hora local (Lima), nunca con toISOString(). */
export function localParts(ts) {
  const d = new Date(ts);
  return { date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, time: `${pad(d.getHours())}:${pad(d.getMinutes())}` };
}

// ─── Categorías ───────────────────────────────────────────────────────────────

/** Grupo de producto (Canasta / Semana) → categoría de Finanzas, si existe. */
const GROUP_TO_CAT = {
  "Mascotas": "Mascotas",
  "Limpieza": "Hogar",
  "Higiene personal": "Hogar",
  "Bebé y niños": "Hogar",
};

export function categoryNames(categories = []) {
  return (categories || []).map((c) => (typeof c === "string" ? c : c?.name)).filter(Boolean);
}

/** La categoría que existe en Finanzas con ese nombre (sin importar tildes/mayúsculas), o null. */
export function matchCategory(name, categories = []) {
  const k = norm(name).trim();
  if (!k) return null;
  return categoryNames(categories).find((c) => norm(c).trim() === k) || null;
}

/** Categoría local para un producto: lo que José corrigió > grupo de producto > Otros. */
export function localCategory(name, categories = [], learned = {}) {
  const l = learned[norm(name).trim()];
  if (l && matchCategory(l, categories)) return matchCategory(l, categories);
  const g = classifyProductName(name);
  if (g) {
    const want = GROUP_TO_CAT[g] || "Alimentos";
    const m = matchCategory(want, categories);
    if (m) return m;
  }
  return matchCategory("Otros", categories) || categoryNames(categories)[0] || "Otros";
}

// ─── Sin IA: entender la frase ───────────────────────────────────────────────

const NUM_WORDS = { un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, media: 0.5, medio: 0.5 };
const UNIT_RE = /^(kg|kilos?|kilogramos?|g|gr|gramos?|l|lt|litros?|ml|paquetes?|bolsas?|latas?|botellas?|cajas?|docenas?|unidades?|und|uds?|sixpack|six|six-pack)\b\.?\s*(?:de\s+)?/i;

/** Una línea («2 kg de pollo a 12.50») → { name, qty, unit, price }. */
export function parseItemLine(raw) {
  let s = String(raw || "").trim().replace(/\s+/g, " ").replace(/^[-*•]\s*/, "");
  if (!s) return null;
  const pz = takePieces(s);
  s = pz.text;
  let price = null;
  let xQty = null;
  // «huevos x 15» = 15 huevos (no 15 soles)
  const xm = s.match(/\s+x\s*(\d+)$/i);
  if (xm) { xQty = Number(xm[1]); s = s.slice(0, xm.index); }
  // Precio: «S/ 12.50», «12.50 soles», «a 12», o el último número con decimales/al final
  const pm = s.match(/(?:^|\s)(?:s\/\.?\s*|a\s+|por\s+|=\s*)(\d+(?:[.,]\d{1,2})?)\s*(?:soles|sol)?\s*$/i)
    || s.match(/(\d+(?:[.,]\d{1,2})?)\s*(?:soles|sol|s\/\.?)\s*$/i)
    || s.match(/\s(\d+[.,]\d{1,2})\s*$/)
    || (/^\D/.test(s) || /^\d+\s+\D.*\s\d+$/.test(s) ? s.match(/\s(\d+)\s*$/) : null);
  if (pm) {
    price = Number(pm[1].replace(",", "."));
    s = s.slice(0, pm.index).trim().replace(/[:=\-–]+$/, "").trim();
  }
  let qty = 1;
  const qm = s.match(/^(\d+(?:[.,]\d+)?)\s*(?:x\s*)?/i);
  if (qm) { qty = Number(qm[1].replace(",", ".")) || 1; s = s.slice(qm[0].length); }
  else {
    const w = s.match(/^(\S+)\s+/);
    if (w && NUM_WORDS[norm(w[1])] !== undefined) { qty = NUM_WORDS[norm(w[1])]; s = s.slice(w[0].length); }
  }
  let unit = "";
  const um = s.match(UNIT_RE);
  if (um) { unit = um[1].toLowerCase(); s = s.slice(um[0].length); }
  // Peso o volumen al final: «pan de aceitunas 150g», «queso 1/2 kg», «leche 1 l»
  if (!um && qty === 1) {
    const tm = s.match(/\s+(\d+(?:[.,]\d+)?|\d+\/\d+)\s*(kg|kilos?|kilogramos?|g|gr|grs|gramos?|l|lt|litros?|ml)\.?$/i);
    if (tm) {
      const [a, b] = tm[1].includes("/") ? tm[1].split("/").map(Number) : [Number(tm[1].replace(",", ".")), 1];
      if (a > 0 && b > 0) { qty = a / b; unit = tm[2].toLowerCase(); s = s.slice(0, tm.index); }
    }
  }
  if (xQty && qty === 1) qty = xQty;
  const name = s.replace(/^de\s+/i, "").trim();
  if (!name) return null;
  return { name: name[0].toUpperCase() + name.slice(1), qty, unit, price: price && price > 0 ? round2(price) : null, ...(pz.pieces ? { piecesIn: pz.pieces } : {}) };
}

/** Sin IA: separa por comas, saltos de línea, «y» y «+». */
export function localParsePurchase(text, categories = [], learned = {}) {
  const rc = readReceipt(text);
  if (rc) {
    return {
      items: rc.items.map((it) => ({ name: it.name, qty: it.qty, unit: "", price: it.paid, ...(it.size ? { size: it.size } : {}), ...(it.piecesIn ? { piecesIn: it.piecesIn } : {}), category: localCategory(it.name, categories, learned) })),
      total: rc.total, where: storeFromText(text), when: null, journalId: null, source: "local",
    };
  }
  const body = joinDetails(text)
    .replace(/(?<![\p{L}])(?:me\s+)?(?:compr[eé]|traje|llev[eé])(?![\p{L}])\s*/giu, "");
  const parts = body.split(/\s*(?:\n|;|,(?!\d)|\s\+\s|\sy\s(?=\D))\s*/i).map((x) => x.trim()).filter(Boolean)
    // «… en Tottus» dice dónde, no es parte del producto
    .map((x) => x.replace(/\s+(?:en|al|del)\s+(?:el\s+|la\s+)?([\p{L} ]{2,30})$/u, (all, w) => (storeFromText(w) ? "" : all)).trim())
    .filter(Boolean);
  const items = parts.map(parseItemLine).filter(Boolean)
    .map((it) => ({ ...it, category: localCategory(it.name, categories, learned) }));
  const tm = String(text || "").match(/\btotal\s*:?\s*(?:s\/\.?\s*)?(\d+(?:[.,]\d{1,2})?)/i);
  return { items: items.filter((it) => !/^total\b/i.test(it.name)), total: tm ? Number(tm[1].replace(",", ".")) : null, where: storeFromText(text), when: null, journalId: null, source: "local" };
}

// ─── Precios de la biblioteca ─────────────────────────────────────────────────

/** Kg de una cantidad con unidad de peso («150 g» → 0.15, «1/2 kg» → 0.5); null si no es peso. */
export function kgOf(qty, unit) {
  const q = Number(qty) || 0;
  const u = norm(unit).replace(/\.$/, "");
  if (!(q > 0)) return null;
  if (/^(kg|kilos?|kilogramos?)$/.test(u)) return q;
  if (/^(g|gr|grs|gramos?)$/.test(u)) return q / 1000;
  return null;
}

/**
 * A los productos sin precio les pone el de la biblioteca: por kg × los kg escritos («pan de
 * aceitunas 150g» con el kilo a S/ 40 → S/ 6), o precio de uno × cuántos. Lo escrito siempre manda.
 * Marca libHint para mostrar de dónde salió el precio.
 */
export function fillPricesFromLibrary(items = [], products = [], store = "") {
  const lib = (products || []).filter((p) => p && p.name && Number(p.price) > 0);
  if (!lib.length) return items;
  return (items || []).map((it) => {
    if (!it || Number(it.price) > 0) return it;
    // Con marca o tamaño, o si el producto tiene versiones: el precio de esa, en esa tienda
    const known = it.productId ? lib.find((p) => p.id === it.productId) : null;
    if (known && !isWeighed(known) && (it.versionId || it.brand || it.size)) {
      const v = findVersion(known, it.versionId);
      const each = v ? priceAt(v, store) : 0;
      if (!(each > 0)) return it;
      const n = Number(it.qty) > 0 ? Number(it.qty) : 1;
      return { ...it, price: round2(n * each), libHint: `${n} × S/ ${each.toFixed(2)}` };
    }
    let { qty, unit } = it;
    let name = it.name;
    // «Pan de aceitunas 150g» con el peso dentro del nombre
    const tm = String(name || "").match(/\s+(\d+(?:[.,]\d+)?)\s*(kg|kilos?|g|gr|grs|gramos?)\.?$/i);
    if (tm && !unit) { qty = Number(tm[1].replace(",", ".")); unit = tm[2]; name = name.slice(0, tm.index).trim(); }
    const product = known || matchProduct(name, lib);
    if (!product) return it;
    // Por kg también cambia con la marca y la tienda; de una marca nueva no se sabe
    const v = known ? findVersion(known, it.versionId) : null;
    const up = !v && it.brand && liveVersions(product).length ? 0 : unitPriceAt(product, v, store);
    if (!(up > 0)) return it;
    const kg = kgOf(qty, unit);
    if (isWeighed(product)) {
      if (!(kg > 0)) return it; // sin el peso no se sabe cuánto fue
      return { ...it, name, qty, unit, price: round2(kg * up), libHint: `${kg < 1 ? `${Math.round(kg * 1000)} g` : `${round2(kg)} kg`} × S/ ${up.toFixed(2)}/kg` };
    }
    if (kg != null) return it; // pide por peso algo que en la biblioteca es por unidad: no adivinar
    const n = Number(qty) > 0 ? Number(qty) : 1;
    return { ...it, name, price: round2(n * up), libHint: `${n} × S/ ${up.toFixed(2)}${isLoose(product) ? " c/u" : ""}` };
  });
}

/**
 * Qué producto y versión es cada línea, por lo escrito o por la tienda y el precio
 * («pepsi 3.6» en la frutería → Pepsi 500 ml). Lo elegido a mano (pick) no se toca.
 */
export function tagVersions(items = [], products = [], store = "") {
  return (items || []).map((it) => {
    if (!it?.name || it.pick) return it;
    const { productId: _p, versionId: _v, versionLabel: _l, askVersion: _a, ...clean } = it;
    const r = identify({ ...clean, price: it.libHint ? null : it.price }, products, { store, line: true });
    if (!r.product) return { ...clean, ...(r.label ? { versionLabel: r.label } : {}) };
    // En lo suelto, las piezas son cuántas llevó
    if (isLoose(r.product) && clean.piecesIn) { if (!(r.qty > 1)) r.qty = clean.piecesIn; delete clean.piecesIn; }
    return {
      ...clean, qty: r.qty || 1, unit: r.unit, productId: r.product.id,
      ...(r.version ? { versionId: r.version.id } : {}),
      // Lo dicho (marca, tamaño) se guarda para volver a mirar si cambia la tienda
      ...(r.told ? { brand: (r.version || r).brand || "", size: (r.version || r).size || null } : {}),
      ...(r.label ? { versionLabel: r.label } : {}), ...(r.ask ? { askVersion: true } : {}),
    };
  });
}

/** Al guardar: cada versión aprende su precio en esa tienda. Sin versión no se toca la biblioteca. */
export function learnFromChat(items = [], products = [], { store = "", date = "" } = {}) {
  let n = 0;
  for (const it of items || []) {
    const p = it?.productId ? (products || []).find((x) => x.id === it.productId) : null;
    if (!p) continue;
    const paid = Number(it.price) || 0;
    const qty = Number(it.qty) || 1;
    const kg = kgOf(it.qty, it.unit);
    const pieces = () => { if (it.piecesIn) { setPieces(p, it.piecesIn, { versionId: it.versionId, grams: (kg || 0) * 1000 }); n++; } };
    if (!(it.versionId || it.brand || normalizeSize(it.size))) { pieces(); continue; }
    const price = it.libHint ? 0 : isWeighed(p) ? (kg > 0 ? paid / kg : 0) : isLoose(p) ? (qty > 1 ? paid / qty : 0) : paid / qty;
    const v = learnPurchase(p, { versionId: it.versionId, brand: it.brand, size: it.size, price, store, date });
    if (v) { it.versionId = v.id; it.versionLabel = versionLabel(v); n++; }
    pieces();
  }
  return n;
}

// ─── Lugares ──────────────────────────────────────────────────────────────────

const STORES = [
  ["Tottus", /\btottus\b/], ["Plaza Vea", /\bplaza ?vea\b/], ["Wong", /\bwong\b/], ["Vivanda", /\bvivanda\b/],
  ["Makro", /\bmakro\b/], ["Mass", /\bmass\b/], ["Tambo", /\btambo\b/], ["Oxxo", /\boxxo\b/],
  ["Inkafarma", /\binkafarma\b/], ["Mifarma", /\bmi ?farma\b/], ["Promart", /\bpromart\b/], ["Sodimac", /\bsodimac\b/],
  ["Maestro", /\bmaestro\b/], ["Real Plaza", /\breal plaza\b/], ["Mega Plaza", /\bmega ?plaza\b/], ["Jockey Plaza", /\bjockey\b/],
  ["Mercado", /\bmercad(?:o|ito)\b/], ["Bodega", /\bbodega\b/], ["Feria", /\bferia\b/], ["Panadería", /\bpanaderia\b/],
  ["Farmacia", /\b(?:farmacia|botica)\b/], ["Minimarket", /\bminimarket\b/], ["Supermercado", /\bsupermercado\b/],
];

/** El lugar de compra que nombra un texto («comprando en Tottus» → "Tottus"), o null. */
export function storeFromText(text) {
  const t = ` ${norm(text)} `;
  // «Metro» es el supermercado solo si habla de comprar y no dice «el metro» (eso es el Metropolitano)
  if (/\bcompr/.test(t) && /\b(?:en|al|del) metro\b/.test(t) && !/\bel metro\b/.test(t)) return "Metro";
  for (const [name, re] of STORES) if (re.test(t)) return name;
  return null;
}

const SHOP_RE = /\b(?:compr\w*|mercad\w*|bodega|supermercado|tienda|market|minimarket|farmacia|botica|panaderia|feria|pague|pagando|caja|tottus|plaza ?vea|wong|vivanda|makro|mass|tambo|oxxo|inkafarma|mi ?farma|promart|sodimac)\b/;

/** ¿La entrada de la bitácora habla de ir a comprar? */
export const isShoppingEntry = (e) => !!e && !e.deleted && SHOP_RE.test(norm(e.text));

/** Entradas de la bitácora de las últimas `hours` horas (las más nuevas al final). */
export function journalCandidates(journal = [], now = Date.now(), hours = 36) {
  return (journal || []).filter((e) => e && !e.deleted && !e.sub && e.ts <= now && now - e.ts <= hours * HOUR && String(e.text || "").trim())
    .sort((a, b) => a.ts - b.ts);
}

const words = (s) => norm(s).split(/[^a-z0-9ñ]+/).filter((w) => w.length >= 4);

/**
 * Sin IA: la entrada de la bitácora que mejor explica la compra. Gana la que habla de comprar
 * o nombra los productos; entre iguales, la más reciente.
 * @returns {null | { entry, store, score }}
 */
export function guessPurchaseMoment(journal = [], items = [], now = Date.now()) {
  const cands = journalCandidates(journal, now);
  const itemWords = new Set(items.flatMap((it) => words(it.name)));
  let best = null;
  for (const e of cands) {
    let score = isShoppingEntry(e) ? 3 : 0;
    for (const w of words(e.text)) if (itemWords.has(w)) score += 2;
    if (!score) continue;
    score += 1 - (now - e.ts) / (36 * HOUR); // recencia: desempata
    if (!best || score > best.score) best = { entry: e, store: storeFromText(e.text), score };
  }
  return best;
}

// ─── Haiku ────────────────────────────────────────────────────────────────────

const fmtTs = (ts) => { const p = localParts(ts); return `${p.date} ${p.time}`; };

export function buildPurchasePrompt({ text, categories = [], journal = [], learned = {}, now = Date.now() }) {
  const cats = categoryNames(categories);
  const cands = journalCandidates(journal, now).slice(-30);
  const learnedLines = Object.entries(learned).slice(-40).map(([k, v]) => `- ${k} → ${v}`).join("\n");
  return {
    system: `Ordenas compras para la app de finanzas de una persona en Lima (Perú, soles). Te escribe lo que compró en texto libre.
Responde SOLO un JSON:
{"items":[{"name":"...","qty":1,"unit":"","brand":null,"size":null,"pieces":null,"price":null,"category":"..."}],"total":null,"where":null,"when":null,"journalId":null}
- items: un producto por elemento. name corto y claro en español sin marca ni tamaño ("Leche", "Pollo"), qty número, unit ("kg", "lata", "paquete"… o ""), price = lo que pagó por esa línea en soles (no el unitario) o null si no lo dijo.
- pieces: cuántas piezas trae cada paquete, solo si lo dijo ("pescado 500 g, trae 5 piezas" → size "500 g", pieces 5, qty 1); si no, null.
- brand y size: la marca y el tamaño del empaque SOLO si los dijo ("mantequilla Laive de 200 g" → name "Mantequilla", brand "Laive", size "200 g"; "pepsi 2L" → size "2 L"). Si no los dijo, null: no los adivines. "Pollo 1 kg" es cantidad (qty 1, unit "kg"), no size.
- category: SOLO una de estas categorías de Finanzas: ${cats.join(", ")}. Comida y bebidas → la de alimentos; limpieza y cosas de casa → hogar; medicinas → salud. Si no encaja ninguna, "Otros".
- total: el total si lo dijo, si no null.
- where: dónde compró (tienda, mercado, bodega…) si lo dice el texto o la bitácora, si no null.
- when: "YYYY-MM-DDTHH:MM" solo si el texto dice cuándo fue ("ayer en la tarde", "hace 2 horas"); si no null.
- journalId: el id de la entrada de su bitácora que corresponde a esta compra (cuando habla de ir a comprar, de estar en una tienda o nombra esos productos), o null si ninguna encaja. No adivines.
- Vive en Lima: «metro» o «metropolitano» en la bitácora es el bus (no una tienda), salvo que diga claramente que compró en el supermercado Metro.`,
    user: `Ahora: ${fmtTs(now)}
${learnedLines ? `Categorías que la persona ya corrigió (respétalas):\n${learnedLines}\n` : ""}Su bitácora de las últimas horas:
${cands.map((e) => `- ${e.id} · ${fmtTs(e.ts)} · ${String(e.text).slice(0, 140)}`).join("\n") || "(vacía)"}

Lo que compró: "${cleanPasted(text).trim().slice(0, 6000)}"`,
  };
}

/** Lee la respuesta de Haiku y la deja segura (categorías existentes, ids de la bitácora reales). */
export function parsePurchaseReply(raw, { categories = [], journal = [], learned = {}, now = Date.now() } = {}) {
  const m = String(raw ?? "").match(/\{[\s\S]*\}/);
  if (!m) return null;
  let j;
  try { j = JSON.parse(m[0]); } catch (_e) { return null; }
  if (!Array.isArray(j.items)) return null;
  const items = j.items.map((it) => {
    const name = String(it?.name || "").trim().slice(0, 60);
    if (!name) return null;
    const qty = Number(it.qty) > 0 ? Number(it.qty) : 1;
    const price = Number(it.price) > 0 ? round2(it.price) : null;
    const fixed = learned[norm(name).trim()];
    const category = (fixed && matchCategory(fixed, categories)) || matchCategory(it.category, categories) || localCategory(name, categories, learned);
    return { name, qty, unit: String(it.unit || "").trim().slice(0, 12), price, category, ...(it.brand ? { brand: String(it.brand).trim().slice(0, 40) } : {}), ...(normalizeSize(it.size) ? { size: normalizeSize(it.size) } : {}), ...(Number(it.pieces) > 0 && Number(it.pieces) < 200 ? { piecesIn: Math.round(Number(it.pieces)) } : {}) };
  }).filter(Boolean);
  if (!items.length) return null;
  const ids = new Set(journalCandidates(journal, now).map((e) => e.id));
  const journalId = j.journalId && ids.has(String(j.journalId)) ? String(j.journalId) : null;
  let when = null;
  if (typeof j.when === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(j.when)) {
    const t = new Date(j.when.slice(0, 16)).getTime(); // sin zona = hora local
    if (t && t <= now + 10 * 60000 && now - t <= 31 * 24 * HOUR) when = t;
  }
  const where = typeof j.where === "string" && j.where.trim() ? j.where.trim().slice(0, 40) : null;
  return { items, total: Number(j.total) > 0 ? round2(j.total) : null, where, when, journalId, source: "ia" };
}

/**
 * Cuándo y dónde fue la compra, con lo que se sabe: lo que dijo el texto > la entrada de la bitácora > ahora.
 * @returns {{ ts, store, entry, from: "texto" | "bitacora" | "ahora" }}
 */
export function resolveMoment(parsed, journal = [], now = Date.now()) {
  const byId = parsed?.journalId ? (journal || []).find((e) => e && e.id === parsed.journalId && !e.deleted) : null;
  const guess = byId ? { entry: byId, store: storeFromText(byId.text) } : guessPurchaseMoment(journal, parsed?.items || [], now);
  const entry = guess?.entry || null;
  const store = parsed?.where || guess?.store || null;
  if (parsed?.when) return { ts: parsed.when, store, entry, from: "texto" };
  if (entry) return { ts: entry.ts, store, entry, from: "bitacora" };
  return { ts: now, store, entry: null, from: "ahora" };
}

// ─── Guardar ──────────────────────────────────────────────────────────────────

export function itemLabel(it) {
  const q = it.qty && it.qty !== 1 ? `${it.qty}${it.unit ? ` ${it.unit}` : ""} ` : it.unit ? `1 ${it.unit} ` : "";
  const v = it.versionLabel && !norm(it.name).includes(norm(it.versionLabel)) ? ` ${it.versionLabel}` : "";
  return `${q}${it.name}${v}`.trim();
}

/** «Leche Gloria ×2, Pollo 1 kg…» corto para el nombre del movimiento. */
export function itemsSummary(items = [], max = 60) {
  const parts = items.map((it) => (it.qty && it.qty !== 1 ? `${it.name} ×${it.qty}` : it.name));
  let out = "";
  for (let i = 0; i < parts.length; i++) {
    const next = out ? `${out}, ${parts[i]}` : parts[i];
    if (next.length > max && out) return `${out} +${parts.length - i}`;
    out = next;
  }
  return out;
}

export const itemsTotal = (items = []) => round2(items.reduce((s, it) => s + (Number(it.price) || 0), 0));
export const allPriced = (items = []) => items.length > 0 && items.every((it) => Number(it.price) > 0);

/**
 * Reparte un monto entre los productos: con precio, en proporción a su precio (si el total cambió);
 * los que no tienen precio se reparten lo que sobra en partes iguales.
 * @returns {number[]} un monto por producto (suman `amount`)
 */
export function allocate(items = [], amount = 0) {
  const total = round2(amount);
  if (!items.length) return [];
  const priced = itemsTotal(items);
  const unpriced = items.filter((it) => !(Number(it.price) > 0)).length;
  let out;
  if (!unpriced && priced > 0) out = items.map((it) => (Number(it.price) / priced) * total);
  else {
    const base = Math.min(priced, total);
    const scale = priced > 0 && priced > total ? total / priced : 1;
    const rest = Math.max(0, total - base);
    out = items.map((it) => (Number(it.price) > 0 ? Number(it.price) * scale : unpriced ? rest / unpriced : 0));
  }
  out = out.map(round2);
  // El redondeo va al más grande para que sumen exacto
  const diff = round2(total - out.reduce((s, x) => s + x, 0));
  if (diff) { const i = out.indexOf(Math.max(...out)); out[i] = round2(out[i] + diff); }
  return out;
}

/**
 * Un movimiento por categoría (así Finanzas queda bien ordenado), cada uno con sus productos.
 * @returns {Array<{ category, amount, items: Array<{name, qty, unit, price, amount}>, name }>}
 */
export function splitByCategory(items = [], amount = 0) {
  const amounts = allocate(items, amount);
  const groups = new Map();
  items.forEach((it, i) => {
    const k = it.category || "Otros";
    if (!groups.has(k)) groups.set(k, { category: k, amount: 0, items: [] });
    const g = groups.get(k);
    g.items.push({ name: it.name, qty: it.qty || 1, unit: it.unit || "", price: it.price ?? null, amount: amounts[i] });
    g.amount = round2(g.amount + amounts[i]);
  });
  return [...groups.values()].map((g) => ({ ...g, name: itemsSummary(g.items) })).sort((a, b) => b.amount - a.amount);
}

/**
 * Un movimiento por producto (lo que José quiere al registrar desde Finanzas; la Canasta es para la compra entera).
 * @returns {Array<{ category, amount, items: [item], name }>} en el orden en que los escribió
 */
export function splitByItem(items = [], amount = 0) {
  const amounts = allocate(items, amount);
  return items.map((it, i) => ({
    category: it.category || "Otros",
    amount: amounts[i],
    items: [{ name: it.name, qty: it.qty || 1, unit: it.unit || "", price: it.price ?? null, amount: amounts[i], ...(it.versionId ? { productId: it.productId, versionId: it.versionId } : {}), ...(!it.versionId && it.brand ? { brand: it.brand } : {}), ...(!it.versionId && it.size ? { size: it.size } : {}), ...(it.piecesIn ? { units: round2(it.piecesIn * (kgOf(it.qty, it.unit) == null ? it.qty || 1 : 1)) } : {}) }],
    name: itemLabel(it),
  }));
}

/** Recordar la categoría que José eligió para un producto. */
export function learnCategory(learned = {}, name, category) {
  const k = norm(name).trim();
  if (!k || !category) return learned;
  return { ...learned, [k]: category };
}

/**
 * Para Semana: los productos de un movimiento con su monto (o null si no trae productos).
 * @returns {null | Array<{ name, amount }>}
 */
export function movementItemLines(e) {
  const items = Array.isArray(e?.items) ? e.items.filter((it) => it && it.name) : [];
  if (!items.length) return null;
  const amounts = allocate(items.map((it) => ({ ...it, price: Number(it.amount) > 0 ? it.amount : it.price })), Number(e.amount) || 0);
  return items.map((it, i) => ({ name: String(it.name), amount: amounts[i] }));
}
