/**
 * basketEngine.js — La Canasta: aprende cómo compra la casa (lógica pura)
 * MemoryCarl · Compras
 *
 * Sin pedirle a nadie "cuánto queda" de algo: aprende de cada cuánto se vuelve a
 * comprar cada producto (historial de compras) y con eso:
 *   - estima cuándo toca comprar de nuevo,
 *   - calcula la canasta mínima para pasar una semana,
 *   - analiza una lista pegada (de Fergis, de WhatsApp…) y la ordena en
 *     "hace falta", "puede esperar", "gusto" y "sin precio".
 * No toca localStorage ni la red.
 */

import { norm, keyWords, matchProduct, isWeighed, isLoose } from "./productMatch.js?v=2155";
import { cleanPasted } from "./receiptReader.js?v=2155";
import { withMergedIds, identify, unitPriceAt, normalizeSize, takePieces, joinDetails } from "./productVersions.js?v=2155";

export { norm, matchProduct, isWeighed, isLoose };

const DAY = 86_400_000;

export const itemKey = (it) => (it?.productId ? `p:${it.productId}` : `n:${keyWords(it?.name).join(" ")}`);

const UNIT_WORDS = {
  kg: "kg", kilo: "kg", kilos: "kg", kgs: "kg", g: "g", gr: "g", grs: "g", gramos: "g",
  l: "l", lt: "l", lts: "l", litro: "l", litros: "l", ml: "ml",
  u: "u", und: "u", unid: "u", unidad: "u", unidades: "u",
  paq: "paq", paquete: "paq", paquetes: "paq", bolsa: "bolsa", bolsas: "bolsa",
  plancha: "plancha", planchas: "plancha", docena: "docena", docenas: "docena", lata: "lata", latas: "lata",
};
const NUMBER_WORDS = { un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, medio: 0.5, media: 0.5 };

// ---- Productos por peso (precio por kg en la biblioteca) ----

/**
 * Una línea pesada a partir de lo que se sepa: lo pagado, los kg, o ambos.
 *   - pagado + kg → precio real por kg (se aprende)
 *   - solo pagado → kg estimados con el precio por kg de la biblioteca
 *   - solo kg     → lo que costó con el precio por kg de la biblioteca
 * @returns {{ paid: number, kg: number, pricePerKg: number, estimated: boolean } | null}
 */
export function weighedLine({ pricePerKg = 0, paid = 0, kg = 0 } = {}) {
  const ppk = Math.max(0, Number(pricePerKg) || 0);
  const pd = Math.max(0, Number(paid) || 0);
  const k = Math.max(0, Number(kg) || 0);
  if (pd > 0 && k > 0) return { paid: round2(pd), kg: round3(k), pricePerKg: round2(pd / k), estimated: false };
  // Sin precio por kg conocido no se puede estimar el peso: hacen falta los kg
  if (pd > 0) return ppk > 0 ? { paid: round2(pd), kg: round3(pd / ppk), pricePerKg: round2(ppk), estimated: true } : null;
  if (k > 0 && ppk > 0) return { paid: round2(k * ppk), kg: round3(k), pricePerKg: round2(ppk), estimated: false };
  return null;
}

/** Kg de una cantidad escrita ("500 g" → 0.5, "1.5 kg" → 1.5); null si no dice peso. */
export function kgFromWritten(qty, unit) {
  const q = Number(qty);
  if (!(q > 0)) return null;
  if (unit === "g") return round3(q / 1000);
  if (unit === "kg") return round3(q);
  return null;
}

/** Línea de historial pesada (formato compatible con la lista de compras): precio = lo pagado, qty 1. */
export function weighedHistoryFields(line) {
  return { price: line.paid, qty: 1, weight_g: Math.round(line.kg * 1000), pricePerKg: line.pricePerKg, unit: "g", ...(line.estimated ? { weightEstimated: true } : {}) };
}

// ---- Productos sueltos (pan, queso en tajadas…): precio por unidad en la biblioteca ----

/**
 * ¿Lo escrito parece el total de varias unidades y no el precio de una? Para productos que aún no
 * están marcados como sueltos: "pan 5" con el pan a S/ 0.30 en la biblioteca es un total, no un
 * pan de S/ 5 (eso dañaría la biblioteca). Con cantidad escrita ("3 leches 13.50"), es total si
 * lo escrito entre la cantidad se parece más al precio de la biblioteca que lo escrito solo.
 */
export function looksLikeTotal(product, written, qtyWritten) {
  const up = Number(product?.price) || 0;
  const w = Number(written) || 0;
  if (!(up > 0) || !(w > 0) || isWeighed(product)) return false;
  const q = Number(qtyWritten) || 0;
  if (!(q > 1)) return w >= up * 3;
  const dist = (a) => Math.abs(Math.log(a / up));
  return w >= up * 3 && dist(w / q) < dist(w);
}

/**
 * Una línea suelta a partir de lo que se sepa: lo pagado, cuántos, o ambos.
 *   - pagado + cuántos → precio real por unidad (se aprende)
 *   - solo pagado      → cuántos estimados con el precio por unidad de la biblioteca
 *   - solo cuántos     → lo que costó con el precio por unidad de la biblioteca
 * @returns {{ paid: number, count: number, unitPrice: number, estimated: boolean } | null}
 */
export function looseLine({ unitPrice = 0, paid = 0, count = 0 } = {}) {
  const up = Math.max(0, Number(unitPrice) || 0);
  const pd = Math.max(0, Number(paid) || 0);
  const c = Math.max(0, Number(count) || 0);
  if (pd > 0 && c > 0) return { paid: round2(pd), count: round2(c), unitPrice: round2(pd / c), estimated: false };
  // Sin precio por unidad conocido no se puede estimar cuántos: hace falta la cantidad
  if (pd > 0) return up > 0 ? { paid: round2(pd), count: Math.max(1, Math.round(pd / up)), unitPrice: round2(up), estimated: true } : null;
  if (c > 0 && up > 0) return { paid: round2(c * up), count: round2(c), unitPrice: round2(up), estimated: false };
  return null;
}

/** Línea de historial suelta (compatible con lo demás): precio = lo pagado, qty 1, y aparte cuántos. */
export function looseHistoryFields(line) {
  return { price: line.paid, qty: 1, pieces: line.count, unitPrice: line.unitPrice, ...(line.estimated ? { piecesEstimated: true } : {}) };
}

/** Interpreta una cantidad suelta: "2", "1/2", "1.5", "dos". */
function parseQty(tok) {
  if (tok == null) return null;
  const t = String(tok).toLowerCase();
  if (NUMBER_WORDS[t] != null) return NUMBER_WORDS[t];
  if (/^\d+\/\d+$/.test(t)) { const [a, b] = t.split("/").map(Number); return b ? a / b : null; }
  const n = Number(t.replace(",", "."));
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * Convierte texto libre en ítems. Acepta una cosa por línea, separadas por comas o
 * "y", con viñetas, checks o números de lista, y cantidades antes o después:
 * "2 kg arroz", "arroz 2kg", "huevos x2", "- 3 leches", "pan (6)".
 * @returns {Array<{ raw: string, name: string, qty: number|null, unit: string }>}
 */
export function parseListText(text = "") {
  const pieces = joinDetails(cleanPasted(text))
    .split(/\n|;|,(?!\d)|\s+y\s+(?=\S)/i)
    .map((s) => s.trim())
    .filter(Boolean);
  const out = [];
  for (const raw of pieces) {
    // Encabezados ("Lista para el mercado:", "Compras de la semana") no son ítems
    if (/:\s*$/.test(raw) || /^(lista|compras?|mercado|para comprar)\b/i.test(norm(raw))) continue;
    if (/^(?:sub\s*)?total\b/i.test(raw)) continue; // la suma no es un producto
    let s = raw
      .replace(/^\s*(?:[-*•·▪◦✓✔☐☑✅⬜]|\[\s?[xX]?\s?\]|\d+[.)]\s)\s*/, "")
      .replace(/[¡!¿?:]+$/g, "")
      .trim();
    if (!s || s.length > 80) continue;
    // "Compré un paté…", "necesito una leche…": el verbo y el artículo no son parte del nombre
    // "pescado 500 g, trae 5 piezas": lo que trae el paquete, aparte de cuántos paquetes
    const pz = takePieces(s);
    s = pz.text;
    s = s.replace(/^(?:yo\s+|ya\s+)?(?:me\s+|nos\s+)?(?:compr[ée]|compramos|compraron|compr[óo]|traje|trajimos|llev[ée]|llevamos|quiero|queremos|necesito|necesitamos|faltan?|hay que comprar|comprar)\s+/i, "")
      .replace(/^(?:un|una|unos|unas|el|la|los|las)\s+(?=[a-zñáéíóú])/i, "")
      .trim();
    // Precio escrito: "paté a 3.20", "pan por 1", "leche s/ 4.50", "huevos 12 soles", "1 sol de pan"
    let price = null;
    let pm = s.match(/^(\d+(?:[.,]\d+)?)\s*(?:sol(?:es)?|lucas?)\s+(?:de\s+)?(.+)$/i);
    if (pm) { price = Number(pm[1].replace(",", ".")); s = pm[2].trim(); }
    else {
      pm = s.match(/\s+(?:a|por|en|=|:)\s*(?:s\/\.?\s*)?(\d+(?:[.,]\d+)?)\s*(?:sol(?:es)?|lucas?)?\s*(?:c\/u|cada uno|cada una)?$/i)
        || s.match(/\s+s\/\.?\s*(\d+(?:[.,]\d+)?)\s*$/i)
        || s.match(/\s+(\d+(?:[.,]\d+)?)\s*(?:sol(?:es)?|lucas?)\s*$/i);
      if (pm) { price = Number(pm[1].replace(",", ".")); s = s.slice(0, pm.index).trim(); }
    }
    s = s.replace(/\s+[-–—]+$/, "");
    if (!(price > 0)) price = null;
    let qty = null;
    let unit = "";
    let size = null; // "2 mantequillas de 200 g": lo del empaque, aparte de cuántas
    let bareTail = false;
    // "(6)" o "x6" o "x 6" al final
    let m = s.match(/(?:\(\s*x?\s*(\d+(?:[.,]\d+)?)\s*\)|\bx\s*(\d+(?:[.,]\d+)?))\s*$/i);
    if (m) { qty = parseQty(m[1] || m[2]); s = s.slice(0, m.index).trim(); }
    // cantidad + unidad al inicio: "2 kg de arroz", "dos paquetes de fideos", "1/2 kilo"
    m = s.match(/^(\d+\/\d+|\d+(?:[.,]\d+)?|un|una|uno|dos|tres|cuatro|cinco|seis|medio|media)\s*([a-zñ]+)?\s*(?:de\s+)?(.*)$/i);
    if (m && m[3]) {
      const u = m[2] ? UNIT_WORDS[m[2].toLowerCase()] : null;
      if (u || !m[2]) {
        qty = qty ?? parseQty(m[1]);
        unit = u || "";
        s = m[3].trim();
      } else if (parseQty(m[1]) != null && /^\d/.test(m[1])) {
        // "3 leches": número + palabra que no es unidad → es el nombre
        qty = qty ?? parseQty(m[1]);
        s = `${m[2]} ${m[3]}`.trim();
      }
    } else if (m && m[2] && !m[3]) {
      // "3 leches" sin más
      const u = UNIT_WORDS[m[2].toLowerCase()];
      if (!u && parseQty(m[1]) != null) { qty = parseQty(m[1]); s = m[2]; }
    }
    // cantidad + unidad al final: "arroz 2kg", "pollo 1 kilo"
    m = s.match(/^(.*?)\s+(\d+\/\d+|\d+(?:[.,]\d+)?)\s*([a-zñ]+)?$/i);
    if (m && m[1] && !m[3] && price == null && /[.,]\d/.test(m[2])) {
      // "Pepsi 5.5", "Limón 0.68": número con decimales y sin unidad al final = precio
      price = Number(m[2].replace(",", "."));
      s = m[1].trim();
    } else if (m && m[1] && (!m[3] || UNIT_WORDS[m[3].toLowerCase()])) {
      if (qty == null && !m[3]) bareTail = true; // "Queso 9": ¿cantidad o precio? se decide con toda la lista
      const tailUnit = m[3] ? UNIT_WORDS[m[3].toLowerCase()] : "";
      if (qty != null && !unit && /^(g|kg|ml|l)$/.test(tailUnit)) size = normalizeSize(`${m[2]} ${tailUnit}`);
      else {
        qty = qty ?? parseQty(m[2]);
        unit = unit || tailUnit;
      }
      s = m[1].trim();
    }
    const name = s.replace(/\s+/g, " ").replace(/^(de|del)\s+/i, "").replace(/\s+(de|del)$/i, "").trim();
    if (!name || !/[a-zñáéíóú]/i.test(name)) continue;
    out.push({ raw, name: name.charAt(0).toUpperCase() + name.slice(1), qty, unit, ...(size ? { size } : {}), ...(pz.pieces ? { piecesIn: pz.pieces } : {}), ...(price ? { price: Math.round(price * 100) / 100 } : {}), ...(bareTail ? { _bare: true } : {}) });
  }
  // Si en la lista hay precios escritos ("Pepsi 5.5"), un número entero suelto al final también es
  // precio ("Queso 9", "Nutella 8"); si no hay ninguno, sigue siendo cantidad ("huevos 12").
  const hasPrices = out.some((i) => i.price > 0);
  for (const i of out) {
    if (i._bare && hasPrices && !(i.price > 0)) { i.price = i.qty; i.qty = null; }
    delete i._bare;
  }
  return out;
}

const median = (arr) => {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};
const toDay = (d) => { const x = new Date(String(d).length <= 10 ? `${d}T12:00:00` : d); return Number.isNaN(x.getTime()) ? null : x; };
const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/**
 * Aprende el ritmo de compra de cada producto a partir del historial.
 * @param {Array} history - compras guardadas ({ date, items: [{ name, productId, qty, price, category }], buyer })
 * @returns {Map<string, object>} clave → { key, name, productId, category, purchases, intervalDays,
 *   avgQty, lastPrice, lastDate, daysSince, dueInDays, status, confidence, regularity, buyers }
 */
export function learnRhythm(history = [], { now = new Date(), products = [], had = new Map() } = {}) {
  const byKey = new Map();
  const productById = new Map(products.map((p) => [p.id, p]));
  for (const entry of withMergedIds(history || [], products)) {
    const day = toDay(entry?.date);
    if (!day) continue;
    for (const it of entry.items || []) {
      if (!it || !it.name) continue;
      const k = itemKey(it);
      if (!byKey.has(k)) byKey.set(k, { key: k, name: it.name, productId: it.productId || "", category: it.category || "", buys: [] });
      // Compras por peso: la cantidad son los kg y el precio es por kg (no el total pagado)
      const wkg = Number(it.weight_g) > 0 ? Number(it.weight_g) / 1000 : 0;
      // Compras sueltas: la cantidad son las unidades y el precio es por unidad (no el total pagado).
      // Compras viejas de un producto suelto (antes se anotaba "pan × 1 a S/ 5"): se reparten con su precio por unidad.
      const prod = it.productId ? productById.get(it.productId) : null;
      const paidAll = (Number(it.price) || 0) * (Number(it.qty) || 1);
      const loosePrice = Number(it.unitPrice) || (isLoose(prod) ? Number(prod.price) || 0 : 0);
      const pieces = Number(it.pieces) > 0 ? Number(it.pieces)
        : (!wkg && isLoose(prod) && loosePrice > 0 && paidAll >= loosePrice * 3 ? paidAll / loosePrice : 0);
      // Compras viejas de algo que va por kilo, anotadas solo con el total: los kg salen de su precio
      const oldKg = !wkg && isWeighed(prod) && Number(prod.price) > 0 ? paidAll / Number(prod.price) : 0;
      const buy = oldKg
        ? { qty: Math.max(0.01, oldKg), price: Number(prod.price) }
        : wkg
          ? { qty: Math.max(0.01, wkg * (Number(it.qty) || 1)), price: Number(it.pricePerKg) || (Number(it.price) || 0) / wkg }
          : pieces
            ? { qty: Math.max(0.01, pieces), price: loosePrice || paidAll / pieces }
            : { qty: Math.max(0.01, Number(it.qty) || 1), price: Number(it.price) || 0 };
      byKey.get(k).buys.push({ t: day.getTime(), ...buy, buyer: entry.buyer || "" });
    }
  }
  const out = new Map();
  const nowT = (now instanceof Date ? now : new Date(now)).getTime();
  for (const g of byKey.values()) {
    // Compras del mismo día cuentan como una sola
    const days = new Map();
    for (const b of g.buys.sort((a, b2) => a.t - b2.t)) {
      const d = Math.floor(b.t / DAY);
      const prev = days.get(d);
      if (prev) { prev.qty += b.qty; prev.price = b.price || prev.price; }
      else days.set(d, { ...b });
    }
    const list = [...days.values()].sort((a, b) => a.t - b.t);
    const intervals = [];
    // Si entre dos compras dijeron «Ya tengo», ese tiempo no dice cada cuánto lo compran
    const said = (had.get(g.productId) || []).map((d) => toDay(d)?.getTime());
    let skipped = 0;
    let skips = 0;
    for (let i = 1; i < list.length; i++) {
      const span = (list[i].t - list[i - 1].t) / DAY;
      if (said.some((t) => t >= list[i - 1].t && t < list[i].t)) { skipped += span; skips++; } else intervals.push(span);
    }
    const intervalDays = intervals.length ? Math.max(1, Math.round(median(intervals))) : null;
    const mean = intervals.length ? intervals.reduce((a, b) => a + b, 0) / intervals.length : 0;
    const sd = intervals.length > 1 ? Math.sqrt(intervals.reduce((s, x) => s + (x - mean) ** 2, 0) / intervals.length) : 0;
    const regularity = intervals.length > 1 && mean ? Math.max(0, Math.min(1, 1 - sd / mean)) : null;
    const last = list[list.length - 1];
    const daysSince = Math.max(0, Math.floor((nowT - last.t) / DAY));
    const dueInDays = intervalDays != null ? intervalDays - daysSince : null;
    let status = "sin_ritmo";
    if (intervalDays != null) status = dueInDays <= 0 ? "toca" : dueInDays <= 3 ? "pronto" : "tienes";
    const confidence = intervals.length >= 4 ? "alta" : intervals.length >= 2 ? "media" : intervals.length === 1 ? "baja" : "ninguna";
    const product = g.productId ? productById.get(g.productId) : null;
    const lastPrice = Number(product?.price) || [...list].reverse().find((b) => b.price > 0)?.price || 0;
    const buyers = {};
    for (const b of g.buys) if (b.buyer) buyers[b.buyer] = (buyers[b.buyer] || 0) + 1;
    out.set(g.key, {
      key: g.key,
      name: product?.name || g.name,
      productId: g.productId,
      category: product?.category || g.category || "",
      tier: product?.tier || "",
      essential: Boolean(product?.essential),
      purchases: list.length,
      intervalDays,
      ...(skips && intervalDays ? { pausedDays: Math.max(0, Math.round(skipped - skips * intervalDays)) } : {}),
      avgQty: round2(list.reduce((s, b) => s + b.qty, 0) / list.length),
      lastPrice: round2(lastPrice),
      lastDate: new Date(last.t).toISOString().slice(0, 10),
      daysSince,
      dueInDays,
      status,
      confidence,
      regularity: regularity == null ? null : round2(regularity),
      buyers,
    });
  }
  return out;
}

// La clasificación del producto manda (una bebida "base_diario" como agua o leche es básica);
// la categoría y el nombre solo se usan si el producto no tiene nivel.
const isTreat = (s) => {
  const tier = String(s?.tier || "");
  if (/gusto|premio|premium/.test(tier)) return true;
  if (tier) return false;
  return /snack|golosin|dulce|gaseosa|licor|cerveza|antojo/i.test(`${s?.category || ""} ${s?.name || ""}`);
};

/**
 * Canasta mínima semanal: lo básico (no gustos) que se consume en 7 días, a precio actual.
 * Solo usa productos con ritmo conocido (al menos 2 compras).
 */
export function weeklyMinimum(rhythm) {
  const items = [];
  for (const s of rhythm.values()) {
    if (!s.intervalDays || !s.lastPrice || isTreat(s)) continue;
    const perWeek = (s.avgQty * 7) / s.intervalDays;
    items.push({ name: s.name, perWeek: round2(perWeek), cost: round2(perWeek * s.lastPrice), confidence: s.confidence });
  }
  items.sort((a, b) => b.cost - a.cost);
  const total = round2(items.reduce((a, b) => a + b.cost, 0));
  const known = items.filter((i) => i.confidence !== "baja").length;
  return { total, items, confidence: !items.length ? "ninguna" : known >= Math.max(3, items.length * 0.6) ? "media" : "baja" };
}

/**
 * Analiza una lista pegada. Cada ítem queda en un grupo:
 *   falta  → se necesita (le toca, o no hay datos para saber),
 *   espera → por el ritmo aprendido todavía no toca,
 *   gusto  → producto marcado como gusto/premio o categoría de antojos,
 *   sinprecio → no está en la biblioteca y nunca se compró: no se sabe el precio.
 */
export function analyzeList(parsed = [], { products = [], rhythm = new Map(), store = "" } = {}) {
  const items = parsed.map((p0, i) => {
    // Marca, tamaño, tienda y precio: el producto es uno solo y esto dice cuál versión
    // `paid`: lo pagado por el renglón entero (boleta), sin importar cuántos fueron.
    // La boleta ya dice cuántos: no hay que adivinar si el precio era de varios
    const linePaid = Number(p0.paid) > 0 ? Number(p0.paid) : 0;
    const r = identify(linePaid ? { ...p0, price: linePaid } : p0, products, { store, line: linePaid > 0 });
    const { product, version, told } = r;
    const p = { ...p0, qty: r.qty, unit: r.unit };
    // En lo suelto, las piezas son cuántos llevó
    if (isLoose(product) && p0.piecesIn && !p.qty) p.qty = p0.piecesIn;
    const key = product ? `p:${product.id}` : `n:${keyWords(p.name).join(" ")}`;
    let stat = rhythm.get(key);
    if (!stat && product) stat = rhythm.get(`n:${keyWords(product.name).join(" ")}`);
    if (!stat) for (const s of rhythm.values()) if (matchProduct(p.name, [{ id: s.key, name: s.name }])) { stat = s; break; }
    // El precio escrito en el mensaje manda; si no, el de la biblioteca o el de la última compra
    const each = linePaid ? linePaid / (Number(p.qty) || 1) : 0; // el de cada uno, si se sabe el del renglón
    const written = linePaid ? (isWeighed(product) ? linePaid : each) : Number(p.price) > 0 ? Number(p.price) : 0;
    // Una versión que no se conocía no tiene precio todavía: el del producto es de otra
    const ppk = !version && told && product?.versions?.length ? 0 : unitPriceAt(product, version, store);
    const weighed = isWeighed(product);
    const paidWritten = weighed && written ? written : 0;
    let price;
    let qty;
    let loose = null;
    let looseGuess = false;
    if (weighed) {
      // Por peso: los kg escritos mandan ("500 g" → 0.5); si solo dice lo pagado, se estiman
      const kgWritten = kgFromWritten(p.qty, p.unit);
      const perKg = ppk || stat?.lastPrice || 0;
      if (paidWritten && kgWritten) { qty = kgWritten; price = round2(paidWritten / kgWritten); }
      else if (paidWritten && perKg) { qty = round3(paidWritten / perKg); price = perKg; }
      else if (paidWritten) { qty = 1; price = paidWritten; } // sin precio por kg: al guardar pide los kg
      else { qty = kgWritten ?? stat?.avgQty ?? 1; price = perKg; }
    } else if (product && (isLoose(product) || (!linePaid && !told && !product?.versions?.length && looksLikeTotal(product, written, p.qty)))) {
      // Suelto: lo escrito es lo pagado (S/ 5 de pan), salvo que sea el precio de uno ("pan x10 a 0.30")
      const up = ppk || stat?.lastPrice || 0;
      const perUnit = written && up > 0 && written < up * 2 && Number(p.qty) > 1;
      loose = looseLine({
        unitPrice: up,
        paid: linePaid || (written ? (perUnit ? written * p.qty : written) : 0),
        count: p.qty || (written ? 0 : stat?.avgQty || 1),
      });
      if (loose) { looseGuess = !isLoose(product); qty = 1; price = loose.paid; }
      else { qty = 1; price = linePaid || written; } // sin precio por unidad: al guardar pide cuántos
      if (!loose && written) loose = { paid: round2(linePaid || written), count: 0, unitPrice: 0, estimated: true };
    } else {
      price = written || ppk || stat?.lastPrice || 0;
      qty = written ? (p.qty || 1) : (p.qty || stat?.avgQty || 1);
    }
    const name = product?.name || (r.brand || r.size ? "" : stat?.name) || r.name || p.name;
    let group = "falta";
    let reason = "";
    if (isTreat(product || stat)) {
      group = "gusto";
      reason = "Es un gusto";
    } else if (stat?.home) {
      group = "espera";
      reason = "Dijiste que ya tienes";
    } else if (stat?.intervalDays && stat.confidence !== "baja" && stat.daysSince < stat.intervalDays * 0.6) {
      group = "espera";
      reason = `Compraron hace ${stat.daysSince} día${stat.daysSince === 1 ? "" : "s"}; suelen comprarlo cada ${stat.intervalDays} días`;
    } else if (stat?.intervalDays) {
      reason = stat.status === "toca" ? `Ya le toca (cada ~${stat.intervalDays} días)` : `Toca en ${Math.max(0, stat.dueInDays)} día${stat.dueInDays === 1 ? "" : "s"}`;
    } else if (!price) {
      group = "sinprecio";
      reason = "No está en la biblioteca: pon su precio al comprar";
    } else {
      reason = written && !product ? "Precio que escribiste (lo agrego a la biblioteca al guardar)" : stat ? "Todavía aprendo su ritmo" : "Primera vez que lo veo en una compra";
    }
    if (loose?.count) reason = `${loose.estimated ? "≈ " : ""}${loose.count} × S/ ${loose.unitPrice.toFixed(2)} c/u${reason ? ` · ${reason}` : ""}`;
    else if (loose) reason = `Pagaste S/ ${loose.paid.toFixed(2)}: dime cuántos al guardar para saber el precio de uno`;
    return {
      id: `li${i}`,
      name,
      written: p.name,
      ...(version ? { versionId: version.id } : {}),
      ...(!version && r.brand ? { brand: r.brand } : {}),
      ...(!version && r.size ? { size: r.size } : {}),
      ...(r.label ? { versionLabel: r.label } : {}),
      ...(r.ask ? { askVersion: true } : {}),
      ...(told ? { told: true } : {}),
      ...(p0.piecesIn && !isLoose(product) ? { piecesIn: p0.piecesIn } : {}),
      ...(r.suggest ? { suggestId: r.suggest.id } : {}),
      productId: product?.id || stat?.productId || "",
      category: product?.category || stat?.category || p.category || "",
      qty: weighed ? round3(qty) : round2(qty),
      unit: weighed ? "kg" : (p.unit || ""),
      weighed,
      ...(weighed ? { ppk: round2(ppk) } : {}),
      ...(weighed && kgFromWritten(p.qty, p.unit) != null ? { kgWritten: true } : {}),
      ...(paidWritten ? { paid: round2(paidWritten) } : {}),
      ...(written ? { writtenPrice: true } : {}),
      ...(loose ? { loose: true, paid: loose.paid, pieces: loose.count, upp: loose.unitPrice, ...(loose.estimated ? { piecesEstimated: true } : {}), ...(looseGuess ? { looseGuess: true } : {}) } : {}),
      price: round2(price),
      line: linePaid ? round2(linePaid) : round2(price * qty),
      group,
      reason,
      essential: Boolean(product?.essential),
    };
  });
  const inList = new Set(items.map((it) => (it.productId ? `p:${it.productId}` : `n:${keyWords(it.name).join(" ")}`)));
  const listedNames = items.map((it) => it.name);
  // Lo que suele comprarse, ya toca, y no está en la lista
  const missing = [...rhythm.values()]
    .filter((s) => s.status === "toca" && s.confidence !== "baja" && !isTreat(s) && !inList.has(s.key)
      && !listedNames.some((n) => matchProduct(n, [{ id: "x", name: s.name }])))
    .sort((a, b) => a.dueInDays - b.dueInDays)
    .slice(0, 6)
    .map((s) => ({ name: s.name, productId: s.productId, price: s.lastPrice, qty: s.avgQty, overdue: -s.dueInDays, intervalDays: s.intervalDays }));
  const sum = (g) => round2(items.filter((it) => !g || g.includes(it.group)).reduce((a, b) => a + b.line, 0));
  return {
    items,
    missing,
    totals: { all: sum(null), needed: sum(["falta", "sinprecio"]), wait: sum(["espera"]), treats: sum(["gusto"]) },
  };
}

/** Gasto por semana (lunes a domingo) de las últimas N semanas, de la más vieja a la actual. */
export function weeklySpend(history = [], { weeks = 8, now = new Date() } = {}) {
  const today = new Date(now);
  const monday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - ((today.getDay() + 6) % 7));
  const buckets = Array.from({ length: weeks }, (_, i) => {
    const start = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() - 7 * (weeks - 1 - i));
    return { start: start.toISOString().slice(0, 10), startT: start.getTime(), total: 0, byBuyer: {} };
  });
  for (const e of history || []) {
    const d = toDay(e?.date);
    if (!d) continue;
    const t = d.getTime();
    for (let i = buckets.length - 1; i >= 0; i--) {
      if (t >= buckets[i].startT && t < buckets[i].startT + 7 * DAY) {
        const total = Number(e.totals?.total) || (e.items || []).reduce((s, it) => s + (Number(it.price) || 0) * (Number(it.qty) || 1), 0);
        buckets[i].total = round2(buckets[i].total + total);
        const who = e.buyer || "—";
        buckets[i].byBuyer[who] = round2((buckets[i].byBuyer[who] || 0) + total);
        break;
      }
    }
  }
  return buckets.map(({ startT, ...b }) => b);
}

/** Gasto por categoría en los últimos N días. */
/**
 * En qué se va el dinero. `resolve(item)` da el grupo de cada cosa (biblioteca, nombre…);
 * lo que no tiene grupo NO se muestra como "Sin categoría": queda en `pending` para clasificarlo.
 * @returns {Array<{category, total}>} con la propiedad extra `pending: Array<{name, productId, total}>`
 */
export function categorySpend(history = [], { days = 30, now = new Date(), resolve = null } = {}) {
  const from = new Date(now).getTime() - days * DAY;
  const map = new Map();
  const pending = new Map();
  for (const e of history || []) {
    const d = toDay(e?.date);
    if (!d || d.getTime() < from) continue;
    for (const it of e.items || []) {
      const amount = (Number(it.price) || 0) * (Number(it.qty) || 1);
      const cat = String((resolve ? resolve(it) : it.category) || "").trim();
      if (!cat) {
        const k = it.productId ? `p:${it.productId}` : `n:${String(it.name || "").toLowerCase().trim()}`;
        const cur = pending.get(k) || { name: it.name || "¿?", productId: it.productId || "", total: 0 };
        cur.total = round2(cur.total + amount);
        pending.set(k, cur);
        continue;
      }
      map.set(cat, round2((map.get(cat) || 0) + amount));
    }
  }
  const out = [...map.entries()].map(([category, total]) => ({ category, total })).sort((a, b) => b.total - a.total);
  out.pending = [...pending.values()].sort((a, b) => b.total - a.total);
  return out;
}
