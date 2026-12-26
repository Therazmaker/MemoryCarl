/**
 * productVersions.js — Las versiones de un producto: marca, tamaño y precio de cada una (lógica pura)
 * MemoryCarl · Compras
 *
 * «Mantequilla» es UN producto (con su ritmo, sus recetas y su grupo) y adentro guarda las que
 * compran: Laive 200 g a S/ 9.50, Gloria 390 g a S/ 15… Así comprar otra marca no pisa el precio
 * de la de siempre ni crea un producto repetido.
 *
 *   product.versions = [{ id, brand, size: { n, u: "g"|"ml"|"u" } | null, price, stores, history, bought, lastDate, at, aka, gone }]
 *
 * `stores` es el último precio en cada tienda ({ fruteria: { name, price, date } }): «pepsi 3.6 en la
 * frutería» dice cuál fue aunque no se escriba el tamaño, y una subida en una tienda no toca las demás.
 *
 * `product.price` es el de la versión habitual (la que más compran). Una versión borrada queda con
 * `gone` para que la nube no la devuelva. `product.mergedFrom` recuerda los productos que se unieron.
 */

import { norm, keyWords, matchProduct, isWeighed, isLoose } from "./productMatch.js?v=2151";
import { classifyProductName } from "./productGroups.js";

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const str = (v, max = 40) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const capital = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : "");

// ─── Tamaño del empaque ───────────────────────────────────────────────────────

const SIZE_RE = /(\d+(?:[.,]\d+)?)\s*(kilos?|kgs?|gramos?|grs?|g|ml|cc|litros?|lts?|l)(?![a-zñáéíóú])\.?/i;
const TO_BASE = (unit) => {
  const u = String(unit || "").toLowerCase();
  if (/^k/.test(u)) return ["g", 1000];
  if (/^g/.test(u)) return ["g", 1];
  if (u === "ml" || u === "cc") return ["ml", 1];
  if (/^l/.test(u)) return ["ml", 1000];
  if (/^(u|und|unid|unidad|unidades)$/.test(u)) return ["u", 1];
  return null;
};

/** "200 g", "1 kg", "1.5L", "6 u" o { n, u } → { n, u } en g, ml o u; null si no es un tamaño. */
export function normalizeSize(v) {
  if (!v) return null;
  let n; let unit;
  if (typeof v === "object") { n = Number(v.n); unit = v.u; }
  else {
    const m = String(v).trim().match(/^(\d+(?:[.,]\d+)?)\s*([a-z]+)\.?$/i);
    if (!m) return null;
    n = Number(m[1].replace(",", ".")); unit = m[2];
  }
  const base = TO_BASE(unit);
  return base && n > 0 ? { n: round2(n * base[1]), u: base[0] } : null;
}

/**
 * Lo que una persona escribe en la casilla del tamaño. Además de "200 g", entiende los paquetes por
 * unidades: "12", "x12", "12 huevos", "docena". Un número grande solo ("200") puede ser gramos: null.
 */
export function typedSize(v) {
  const direct = normalizeSize(v);
  if (direct) return direct;
  const t = norm(v);
  if (/^media docena\b/.test(t)) return { n: 6, u: "u" };
  if (/^(una |1 )?docena\b/.test(t)) return { n: 12, u: "u" };
  const m = t.match(/^(?:(?:pack|paquete|caja|bandeja)\s+)?(?:de\s+)?x?\s*(\d{1,2})(?:\s*(?:un|unids?|huevos?|panes|rollos?|piezas?|sobres?|bolsitas?|latas?|botellas?|tajadas?|pa[nñ]ales))?$/);
  return m && Number(m[1]) > 0 ? { n: Number(m[1]), u: "u" } : null;
}

export function sizeLabel(size) {
  const s = normalizeSize(size);
  if (!s) return "";
  if (s.u === "g") return s.n >= 1000 ? `${round2(s.n / 1000)} kg` : `${s.n} g`;
  if (s.u === "ml") return s.n >= 1000 ? `${round2(s.n / 1000)} L` : `${s.n} ml`;
  return `${s.n} u`;
}

export const sameSize = (a, b) => {
  const x = normalizeSize(a); const y = normalizeSize(b);
  if (!x || !y) return !x && !y;
  return x.u === y.u && Math.abs(x.n - y.n) <= Math.max(x.n, y.n) * 0.02;
};

/** Saca el tamaño del nombre: "Mantequilla Laive 200g" → { text: "Mantequilla Laive", size: 200 g }. */
export function splitSize(name) {
  const s = str(name, 120);
  const m = s.match(SIZE_RE);
  if (!m) return { text: s, size: null };
  const size = normalizeSize(`${m[1]} ${m[2]}`);
  const text = `${s.slice(0, m.index)} ${s.slice(m.index + m[0].length)}`.replace(/\s+/g, " ").replace(/\s+(?:de|x)\s*$/i, "").trim();
  return { text, size };
}

// ─── Piezas: el paquete de 500 g que trae 5 filetes ───────────────────────────

// «5 piezas» siempre es lo que trae; «filetes» o «presas» solo con el verbo: «3 filetes de pollo» es el nombre
const PIECES_RE = /[\s,(·-]*(?:(?:\b(?:con|de)\s+|\bx\s*)?(?<!\d)(\d{1,3})\s*(?:piezas?|pzas?|pzs?)\b|\b(?:que\s+)?(?:trae|trajo|traen|trajeron|vienen|vinieron)\s+(\d{1,3})\s*(?:piezas?|pzas?|filetes?|presas?|postas?|unidades|u)?(?![a-zñ\d]))\.?\)?/i;

/** Saca del texto cuántas piezas trae: "Pescado 500 g (5 piezas)" → { text: "Pescado 500 g", pieces: 5 }. */
export function takePieces(text) {
  const s = String(text || "");
  const m = s.match(PIECES_RE);
  const n = m ? Number(m[1] || m[2]) : 0;
  if (!(n > 0)) return { text: s, pieces: 0 };
  const text2 = `${s.slice(0, m.index)} ${s.slice(m.index + m[0].length)}`.replace(/\s+/g, " ").trim().replace(/^de\s+/i, "");
  // «5 filetes» solo: ahí es el nombre, no lo que trae
  return /[a-zñáéíóú]{3}/i.test(text2.replace(/\b(?:soles|sol)\b/gi, "")) ? { text: text2, pieces: n } : { text: s, pieces: 0 };
}

/** «Pescado, trae 5 piezas, 15 soles» es un solo producto: esas comas no separan. */
export const joinDetails = (text) => String(text || "")
  .replace(/,\s*(?=(?:que\s+)?(?:trae|trajo|traen|vienen|con)?\s*\d{1,3}\s*(?:piezas?|pzas?|filetes?|presas?|postas?)\b(?!\s+de\b))/gi, " ")
  .replace(/,\s*(?=(?:a\s+|por\s+)?(?:s\/\.?\s*)?\d+(?:[.,]\d+)?\s*sol(?:es)?\s*(?:,|;|\n|$))/gi, " ");

/** Cuántas piezas trae un paquete; 0 si no se sabe o si va por kilo o suelto (ahí cambia en cada compra). */
export function piecesIn(product, version = usualVersion(product)) {
  if (!product || isWeighed(product) || isLoose(product)) return 0;
  const s = normalizeSize(version?.size);
  if (s?.u === "u") return s.n;
  return Number(version?.pieces) || (liveVersions(product).length < 2 && Number(product.pieces)) || 0;
}

/** Lo que pesa una pieza (g); 0 si no se sabe. */
export function pieceGrams(product, version = usualVersion(product)) {
  if (isWeighed(product)) return Number(product.pieceG) || 0;
  const s = normalizeSize(version?.size);
  const n = piecesIn(product, version);
  return n && s && s.u !== "u" ? s.n / n : 0;
}

/** Lo que cuesta una pieza; 0 si no se sabe. */
export function piecePrice(product, version = usualVersion(product)) {
  if (isLoose(product)) return Number(version?.price) || Number(product.price) || 0;
  if (isWeighed(product)) return (pieceGrams(product) / 1000) * (Number(version?.price) || Number(product.price) || 0);
  const n = piecesIn(product, version);
  return n ? (Number(version?.price) || Number(product.price) || 0) / n : 0;
}

/**
 * Recuerda cuántas piezas trae (0 lo olvida). Lo que va por kilo no trae siempre las mismas:
 * con los gramos de esa compra se guarda lo que pesa una.
 */
export function setPieces(product, pieces, { versionId: vid = "", grams = 0, now = new Date().toISOString() } = {}) {
  const n = Math.max(0, Math.round(Number(pieces) || 0));
  if (!product || isLoose(product)) return;
  if (isWeighed(product)) {
    if (!n) delete product.pieceG;
    else if (Number(grams) > 0) product.pieceG = round2(Number(grams) / n);
    return;
  }
  const v = findVersion(product, vid) || usualVersion(product);
  if (normalizeSize(v?.size)?.u === "u") return;
  const o = v || product;
  if (n) o.pieces = n; else delete o.pieces;
  if (v) { v.at = now; if (!n) delete product.pieces; }
}

// ─── Marcas y tipos que no cambian el producto ────────────────────────────────

// Solo con estas palabras se junta solo. Lo desconocido se pregunta en el formulario de compra.
const BRANDS = new Set(keyWords("laive gloria bonle danesa manty dorina swis pura vida nestle ideal anchor florida calera milkito yoleit "
  + "costeño paisana vallenorte faraon vittorio molitalia lavaggi nicolini anita primor cocinero tondero crisol sao cil deleite "
  + "bimbo pyc union jorge field costa donofrio heinz pomarola alacena maggi ajinomoto sibarita batan "
  + "fernando kunz braedt segoviana razzeto zurich europa redondos "
  + "altomayo nescafe kirma milo winter cartavio dulfina emsal marina "
  + "metro tottus wong bell boni aro"));
const TRAITS = new Set(keyWords("sin sal light barra pote sachet bolsa lata caja botella frasco tarro entera descremada semidescremada deslactosada lactosa "
  + "grande mediana mediano chico chica pequeña pequeño familiar personal economico economica"));
// Con estas palabras ya es OTRO producto, aunque empiece igual y tenga marca
const OTHER = /\b(condensada|precocid[ao]s?|chocolatada|saborizad[ao]s?|dental|coco|soya|almendras?|oliva|ajonjoli|integral|dulce|polvo|instantane[ao]|parrillera|rallado|fundido|helada?|mani|cacao|vegetal|crema|salsa|jugo|relleno|chaufa|molida|frit[ao]s?|cocid[ao]s?)\b/;

const brandWords = (product) => new Set((product?.versions || []).filter((v) => !v.gone).flatMap((v) => keyWords(v.brand)));
/** ¿Las palabras que sobran son una marca o un tipo conocido (y no otro producto)? */
function isVariant(words, product) {
  if (!words.length || OTHER.test(words.join(" "))) return false;
  const own = brandWords(product);
  if (words.some((w) => BRANDS.has(w) || own.has(w))) return true;
  return words.every((w) => TRAITS.has(w));
}

/** Lo que sobra del texto al quitar el nombre del producto, con sus mayúsculas: "Laive con sal". */
function leftoverText(text, productName) {
  const own = new Set(keyWords(productName));
  const kept = str(text, 120).split(" ").filter((t) => { const k = keyWords(t); return !k.length || !k.every((w) => own.has(w)); });
  return capital(kept.join(" ").replace(/^(?:(?:de|del|la|el|en|marca|y)\s+)+/i, "").replace(/\s+(?:de|del|con|en|marca|y)$/i, "").trim());
}

// ─── Versiones de un producto ─────────────────────────────────────────────────

export const liveVersions = (product) => (Array.isArray(product?.versions) ? product.versions : []).filter((v) => v && v.id && !v.gone);
export const findVersion = (product, id) => liveVersions(product).find((v) => v.id === id) || null;
export const versionLabel = (v) => [str(v?.brand), sizeLabel(v?.size)].filter(Boolean).join(" ");
export const fullName = (product, v) => [product?.name, versionLabel(v)].filter(Boolean).join(" ");

// El id sale de la marca y el tamaño: si se crea en dos teléfonos, es la misma versión
const versionId = (brand, size) => {
  const s = normalizeSize(size);
  return `v_${norm(brand).split(" ").sort().join("-") || "x"}${s ? `_${s.n}${s.u}` : ""}`;
};

/** La que más compran; si empatan, la más reciente. */
export function usualVersion(product) {
  return liveVersions(product).sort((a, b) => (Number(b.bought) || 0) - (Number(a.bought) || 0) || String(b.lastDate || "").localeCompare(String(a.lastDate || "")))[0] || null;
}

/** La versión que corresponde a una marca y/o tamaño; null si no la conoce. */
export function matchVersion(product, { brand = "", size = null, price = 0, store = "" } = {}) {
  const bw = keyWords(brand);
  const sz = normalizeSize(size);
  if (!bw.length && !sz) return null;
  const all = liveVersions(product);
  const sameBrand = (v) => { const vw = keyWords(v.brand); return vw.length === bw.length && vw.every((w) => bw.includes(w)); };
  const near = (v) => { const vw = keyWords(v.brand); return vw.length > 0 && bw.length > 0 && bw.every((w) => vw.includes(w)); };
  let list = bw.length ? all.filter(sameBrand) : all;
  if (!list.length && bw.length) { list = all.filter(near); if (new Set(list.map((v) => keyWords(v.brand).join(" "))).size > 1) return null; }
  if (sz) {
    const exact = list.filter((v) => sameSize(v.size, sz));
    if (exact.length) return bw.length || exact.length === 1 ? exact[0] : null;
    // Conocía la marca pero no el tamaño: es la misma, ahora con su tamaño
    const noSize = list.filter((v) => !v.size);
    return bw.length && noSize.length === 1 ? noSize[0] : null;
  }
  // "Leche Gloria 5.70": hay Gloria de varios tamaños y el precio dice cuál
  if (list.length > 1 && Number(price) > 0) return guessVersion({ versions: list }, { price, store }).version;
  return list.length ? usualVersion({ versions: list }) : null;
}

export const storeKey = (store) => keyWords(store).join(" ") || norm(store);

/** Lo que cuesta esa versión en esa tienda; si ahí no se ha comprado, su último precio conocido. */
export const priceAt = (v, store = "") => Number(v?.stores?.[storeKey(store)]?.price) || Number(v?.price) || 0;

/**
 * Precio de un producto en una tienda: el de esa versión o, si no tiene marcas ni tamaños (el limón
 * por kilo), el que se guardó para esa tienda. product.stores tiene la misma forma que el de una versión.
 */
export const unitPriceAt = (product, v = null, store = "") => priceAt(v || (liveVersions(product).length ? { price: product?.price } : product), store);

/** Guarda el precio del kilo en una tienda, para lo que no tiene marcas ni tamaños. */
export function setStorePrice(product, { store = "", price = 0, date = "" } = {}) {
  if (isWeighed(product) && !liveVersions(product).length) rememberStore(product, { store, price, date });
}

// Los precios se mueven un poco, y más hacia arriba: la de S/ 5.50 ahora cuesta S/ 6
const UP = 0.2;
const DOWN = 0.12;
/** Entre la más cercana y la que sigue tiene que haber esta diferencia; si no, se pregunta. */
const MARGIN = 0.06;
/** La que nunca se compró en esa tienda pesa menos: su precio es el de otro sitio. */
const NOT_HERE = 0.1;

/**
 * Qué versión es por el precio y la tienda. null si ninguna calza o si dos quedan igual de cerca.
 * @returns {{ version: object|null, close: object[] }} close = las que podrían ser
 */
export function guessVersion(product, { price = 0, store = "" } = {}) {
  const p = Number(price) || 0;
  if (!(p > 0)) return { version: null, close: [] };
  const k = storeKey(store);
  const rows = liveVersions(product).map((v) => ({ v, ref: priceAt(v, store) })).filter((x) => x.ref > 0)
    .map(({ v, ref }) => ({ v, diff: Math.abs(p - ref) / ref + (k && !v.stores?.[k] ? NOT_HERE : 0), fits: p <= ref * (1 + UP) + 0.005 && p >= ref * (1 - DOWN) - 0.005 }))
    .sort((a, b) => a.diff - b.diff);
  const close = rows.filter((x) => x.fits);
  if (!close.length) return { version: null, close: [] };
  const clear = close.length === 1 || close[1].diff - close[0].diff >= MARGIN;
  return { version: clear ? close[0].v : null, close: close.map((x) => x.v) };
}

/** Qué versión poner si no se dijo cuál: la que calza por precio y tienda, o la habitual si no hay precio. */
export function defaultVersion(product, price = 0, store = "") {
  if (!liveVersions(product).length) return null;
  return Number(price) > 0 ? guessVersion(product, { price, store }).version : usualVersion(product);
}

/**
 * De qué producto habla un texto, y de qué versión.
 * @param {{ name, brand?, size?, productId?, price?, store? }} input price en la unidad del producto
 * @returns {{ product, version, brand, size, name, suggest, unsure? }} unsure = conoce la marca, pero no cuál de sus tamaños; product null = nuevo (name ya sin marca ni
 *   tamaño si la marca es conocida); suggest = producto del que PODRÍA ser versión (lo decide el usuario)
 */
export function resolveProduct(input = {}, products = []) {
  const lib = (products || []).filter((p) => p && p.name);
  const { text: fullText, size: textSize } = splitSize(input.name);
  let size = normalizeSize(input.size) || textSize;
  const given = str(input.brand);
  const text = (given && leftoverText(fullText, given)) || fullText;
  const target = keyWords(text);
  const said = keyWords(`${fullText} ${given}`);
  const exactKey = (s) => keyWords(s).join(" ");
  let product = input.productId ? lib.find((p) => String(p.id) === String(input.productId)) || null : null;
  if (product && otherBrand(said, product)) product = null;
  let suggest = null;
  if (!product) product = [exactKey(input.name), exactKey(fullText), target.join(" ")].reduce((hit, k) => hit || (k && lib.find((p) => exactKey(p.name) === k)), null) || null;
  if (!product) {
    // El nombre viejo de un producto que se unió a otro
    for (const p of lib) {
      const v = liveVersions(p).find((x) => (x.aka || []).some((n) => exactKey(n) === exactKey(input.name) || exactKey(n) === exactKey(fullText)));
      if (v) return { product: p, version: v, brand: v.brand, size: v.size || size, name: p.name, suggest: null };
    }
    product = lib.find((p) => (p.aka || []).some((n) => exactKey(n) === exactKey(input.name) || exactKey(n) === exactKey(fullText))) || null;
  }
  if (!product) {
    const m = matchProduct(text, lib);
    if (m && !otherBrand(said, m)) product = m;
  }
  if (!product && target.length > 1) {
    // "Mantequilla Laive" → «Mantequilla»: empieza por el producto y lo que sobra es la marca
    const heads = lib.map((p) => ({ p, w: keyWords(splitSize(p.name).text) }))
      .filter(({ p, w }) => w.length && w.length < target.length && w[0] === target[0] && w.every((x) => target.includes(x)) && !isWeighed(p) && !isLoose(p) && sameGroup(text, p.name))
      .sort((a, b) => b.w.length - a.w.length);
    if (heads.length) {
      const { p, w } = heads[0];
      const rest = target.filter((x) => !w.includes(x));
      if (isVariant(rest, p)) product = p;
      else if (!OTHER.test(rest.join(" "))) suggest = p;
    }
  }
  if (product) {
    if (isWeighed(product)) size = null; // por kg, "500 g" es lo que compró, no el empaque
    else if (sameSize(size, splitSize(product.name).size)) size = null;
    const own = keyWords(product.name);
    const rest = target.filter((w) => !own.includes(w));
    const brand = given && !keyWords(given).every((w) => own.includes(w)) ? given : isVariant(rest, product) ? leftoverText(text, product.name) : "";
    const version = matchVersion(product, { brand, size, price: input.price, store: input.store });
    const unsure = !version && brand && !size && Boolean(matchVersion(product, { brand }));
    return { product, version, brand, size, name: product.name, suggest: null, ...(unsure ? { unsure: true } : {}) };
  }
  // Producto nuevo con una marca conocida: se guarda el general y la marca adentro
  const brandToks = target.filter((w, i) => i > 0 && BRANDS.has(w));
  let name = text || str(input.name);
  let brand = given;
  if (!given &&  brandToks.length && brandToks.length < target.length && !suggest) {
    const base = text.split(" ").filter((t) => { const k = keyWords(t); return !k.length || !k.every((w) => brandToks.includes(w)); }).join(" ").replace(/\s+(?:de|del|la|san|don|con)$/i, "").trim();
    if (keyWords(base).length) { brand = leftoverText(text, base); name = capital(base); }
  }
  if (suggest && !brand) brand = leftoverText(text, suggest.name);
  return { product: null, version: null, brand, size, name, suggest };
}

const sameGroup = (a, b) => { const x = classifyProductName(a); const y = classifyProductName(b); return !x || !y || x === y; };
/** "Mantequilla con sal Laive" no es «Mantequilla con sal Gloria». */
function otherBrand(target, product) {
  const own = keyWords(product.name);
  return target.some((w) => BRANDS.has(w) && !own.includes(w)) && own.some((w) => BRANDS.has(w) && !target.includes(w));
}

/**
 * "Mantequilla 200g" no son 200 mantequillas: en lo que no se vende por peso, los g y ml son el
 * tamaño del empaque. Con kg y litros solo si esa versión ya existe o es uno ("aceite 1 l"):
 * "arroz 2kg" con el arroz por kilo siguen siendo dos.
 */
function packSize(p, product) {
  const u = String(p.unit || "").toLowerCase();
  const size = Number(p.qty) > 0 ? normalizeSize({ n: p.qty, u }) : null;
  if (!size || size.u === "u" || isWeighed(product) || isLoose(product)) return null;
  if (/^(g|gr|grs|gramos?|ml|cc)$/.test(u)) return size;
  if (!product) return null;
  return Number(p.qty) === 1 || !Number.isInteger(Number(p.qty)) || liveVersions(product).some((v) => sameSize(v.size, size)) ? size : null;
}

/**
 * Una línea de compra: qué producto es, cuál versión, y cuántas. Decide en este orden: lo que se
 * escribió (marca, tamaño), lo elegido a mano (versionId) y la tienda con el precio.
 * @param {{ name, brand?, size?, qty?, unit?, price?, productId?, versionId? }} p
 * @param {{ store?, line? }} opts line = el precio es de toda la línea y no de cada uno
 * @returns {{ product, version, brand, size, name, label, suggest, told, ask, qty, unit }}
 *   told = se dijo marca o tamaño; ask = tiene versiones y no se sabe cuál fue
 */
export function identify(p, products = [], { store = "", line = false } = {}) {
  const first = resolveProduct({ name: p.name, brand: p.brand, productId: p.productId }, products).product;
  const packed = packSize(p, first);
  const qty = packed ? null : p.qty ?? null;
  const unit = packed ? "" : p.unit || "";
  // El precio en la unidad del producto; por kg o suelto, lo escrito es el total y hace falta la cantidad
  const paid = Number(p.price) || 0;
  const n = Number(qty) || 0;
  const kg = isWeighed(first) ? (/^k/i.test(unit) ? n : /^g/i.test(unit) ? n / 1000 : 0) : 0;
  const each = isWeighed(first) ? (kg > 0 ? paid / kg : 0) : isLoose(first) ? (n > 1 ? paid / n : 0) : line ? paid / (n || 1) : paid;
  const r = resolveProduct({ name: p.name, brand: p.brand, size: packed || p.size, productId: p.productId, price: each, store }, products);
  const told = Boolean(r.version || r.brand || r.size);
  const blind = paid > 0 && !(each > 0); // se sabe lo pagado pero no por cuánto
  const version = r.version || findVersion(r.product, p.versionId)
    || (told ? null : blind ? (liveVersions(r.product).length === 1 ? liveVersions(r.product)[0] : null) : defaultVersion(r.product, each, store));
  const ask = !version && (r.unsure || (!told && liveVersions(r.product).length > 0));
  const brand = version || r.unsure ? "" : r.brand;
  const size = version ? null : r.size;
  return { ...r, version, brand, size, told, ask: Boolean(ask), qty, unit, label: versionLabel(version) || versionLabel({ brand, size }) };
}

const setPrice = (o, price, now) => {
  const p = round2(price);
  if (!(p > 0) || Math.abs((Number(o.price) || 0) - p) < 0.01) return;
  if (!Array.isArray(o.history)) o.history = [];
  if (Number(o.price) > 0) o.history.push({ price: o.price, date: now });
  o.price = p;
};

/** El precio del producto es el de la versión habitual. */
export function syncUsual(product, now = new Date().toISOString()) {
  const u = usualVersion(product);
  if (u) setPrice(product, u.price, now);
  return product;
}

/** Crea la versión (o devuelve la que ya existe) con esa marca y tamaño. Modifica el producto. */
export function upsertVersion(product, { brand = "", size = null, price = 0, now = new Date().toISOString() } = {}) {
  const b = str(brand);
  const sz = normalizeSize(size);
  if (!keyWords(b).length && !sz) return null;
  if (!Array.isArray(product.versions)) product.versions = [];
  let v = matchVersion(product, { brand: b, size: sz });
  if (!v) {
    const id = versionId(b, sz);
    const old = product.versions.find((x) => x.id === id);
    if (old && old.gone) { delete old.gone; v = Object.assign(old, { brand: b, size: sz }); }
    else {
      v = { id: old ? `${id}_${Date.parse(now).toString(36)}` : id, brand: b, size: sz, price: 0, history: [], bought: 0, lastDate: "" };
      product.versions.push(v);
    }
  }
  if (sz && !v.size) v.size = sz;
  setPrice(v, price, now);
  v.at = now;
  return v;
}

/**
 * Lo que se aprende al comprar: el precio va a la versión comprada, y el del producto sigue a la
 * habitual. Si el producto tiene versiones y no se sabe cuál fue, no se toca ningún precio.
 * @param {{ versionId?, brand?, size?, price, store?, date?, prior? }} buy price en la unidad del producto
 *   (por kg, por uno…), 0 si no se sabe; prior = compras anteriores del producto
 * @returns {object|null} la versión comprada
 */
export function learnPurchase(product, { versionId: vid = "", brand = "", size = null, price = 0, store = "", date = "", prior = 0, now = new Date().toISOString() } = {}) {
  let v = vid ? findVersion(product, vid) : null;
  if (!v && (keyWords(brand).length || normalizeSize(size))) {
    // «Coca-Cola 3L» que ahora se compra de 1.5 L: lo que ya tenía es su primera versión
    const own = splitSize(product.name).size;
    if (!liveVersions(product).length && own && Number(product.price) > 0) {
      const first = upsertVersion(product, { size: own, price: product.price, now });
      if (first) first.bought = Math.max(1, Number(prior) || 0);
    }
    v = upsertVersion(product, { brand, size, now });
  }
  if (!v) {
    if (!liveVersions(product).length) { setPrice(product, price, now); setStorePrice(product, { store, price, date }); }
    return null;
  }
  // Una compra vieja que se anota tarde no pisa el precio de una más nueva
  if (!v.lastDate || !date || date >= v.lastDate || !(v.price > 0)) setPrice(v, price, now);
  rememberStore(v, { store, price, date });
  v.bought = (Number(v.bought) || 0) + 1;
  if (date > String(v.lastDate || "")) v.lastDate = date;
  v.at = now;
  syncUsual(product, now);
  return v;
}

function rememberStore(v, { store, price, date }) {
  const k = storeKey(store);
  const p = round2(price);
  if (!k || !(p > 0)) return;
  const prev = v.stores?.[k];
  if (prev && date && String(prev.date || "") > date) return;
  v.stores = { ...(v.stores || {}), [k]: { name: str(store), price: p, date: date || prev?.date || "" } };
}

/** Precio por unidad del producto (por kg, por uno o por empaque) de una línea de compra; 0 si es estimado. */
const unitPriceOf = (it) => (it.weightEstimated || it.piecesEstimated ? 0 : Number(it.pricePerKg) || Number(it.unitPrice) || (Number(it.weight_g) > 0 ? 0 : Number(it.price) || 0));

/** Cambiar a mano marca, tamaño o precio. Conserva el id (las compras siguen apuntando a ella). */
export function editVersion(product, id, { brand, size, price, store = "", date = "" } = {}, now = new Date().toISOString()) {
  const v = findVersion(product, id);
  if (!v) return null;
  if (brand !== undefined) v.brand = str(brand);
  if (size !== undefined) v.size = normalizeSize(size);
  if (price !== undefined) { setPrice(v, price, now); rememberStore(v, { store, price, date }); }
  v.at = now;
  syncUsual(product, now);
  return v;
}

export function removeVersion(product, id, now = new Date().toISOString()) {
  const v = findVersion(product, id);
  if (!v) return false;
  v.gone = true;
  v.at = now;
  syncUsual(product, now);
  return true;
}

/** Compras que no dicen qué marca o tamaño fue, solo donde eso importa: por kilo o suelto no hay empaque. */
const untagged = (product, it) => String(it?.productId) === String(product?.id) && !findVersion(product, it.versionId) && unitPriceOf(it) > 0;

/** Qué versión fue una compra vieja: la que tiene puesta o, si no, la única que calza por precio y tienda. */
export const versionOfPurchase = (product, it, store = "") => findVersion(product, it?.versionId) || guessVersion(product, { price: unitPriceOf(it), store }).version;

/**
 * Las compras sin marca ni tamaño, juntas por precio (y por tienda, si a ese precio hay más de una).
 * @returns {Array<{ key, price, stores: string[], from, to, rows: Array<{ item, date, store }>, guess }>} guess = id de la que parece
 */
export function untaggedGroups(product, history = []) {
  if (!product || isWeighed(product) || isLoose(product)) return [];
  const byPrice = new Map();
  for (const e of history || []) for (const item of e?.items || []) {
    if (!untagged(product, item)) continue;
    const price = round2(unitPriceOf(item));
    if (!byPrice.has(price)) byPrice.set(price, []);
    byPrice.get(price).push({ item, date: String(e.date || "").slice(0, 10), store: str(e.store) });
  }
  const out = [];
  for (const [price, all] of byPrice) {
    const places = new Set(all.map((r) => storeKey(r.store)).filter(Boolean));
    for (const k of places.size > 1 ? new Set(all.map((r) => storeKey(r.store))) : [null]) {
      const rows = (k === null ? all : all.filter((r) => storeKey(r.store) === k)).sort((a, b) => a.date.localeCompare(b.date));
      const stores = [...new Map(rows.filter((r) => r.store).map((r) => [storeKey(r.store), r.store])).values()];
      out.push({ key: `${price}|${k ?? ""}`, price, stores, from: rows[0].date, to: rows[rows.length - 1].date, rows, guess: guessVersion(product, { price, store: stores[0] || "" }).version?.id || "" });
    }
  }
  return out.sort((a, b) => b.rows.length - a.rows.length || b.price - a.price);
}

/**
 * Anota de qué versión fueron unas compras viejas. Lo pagado no cambia; una versión que ya tenía precio lo conserva.
 * @param {Array<{ rows, versionId?, brand?, size? }>} picks rows de untaggedGroups; con brand y size se crea la versión
 * @returns {number} cuántas compras se anotaron
 */
export function assignPurchases(product, picks = [], history = [], now = new Date().toISOString()) {
  const tagged = (id) => (history || []).filter((e) => (e?.items || []).some((it) => String(it?.productId) === String(product.id) && it.versionId === id)).length;
  // Una versión pudo contar como suyas todas las compras de antes: esas ahora se reparten
  const extra = new Map(liveVersions(product).map((v) => [v.id, Math.max(0, (Number(v.bought) || 0) - tagged(v.id))]));
  let n = 0;
  const learned = new Map();
  for (const pick of picks) {
    const v = findVersion(product, pick.versionId) || upsertVersion(product, { brand: pick.brand, size: pick.size, now });
    if (!v) continue;
    if (!learned.has(v)) learned.set(v, []);
    for (const r of pick.rows) { r.item.versionId = v.id; r.item.versionLabel = versionLabel(v); learned.get(v).push(r); n++; }
  }
  for (const [v, rows] of learned) {
    const fresh = !(Number(v.price) > 0);
    for (const { item, date, store } of rows.sort((a, b) => a.date.localeCompare(b.date))) {
      if (fresh) setPrice(v, unitPriceOf(item), date || now);
      rememberStore(v, { store, price: unitPriceOf(item), date });
      if (date > String(v.lastDate || "")) v.lastDate = date;
    }
  }
  if (n) for (const v of liveVersions(product)) { v.bought = tagged(v.id) + Math.max(0, (extra.get(v.id) || 0) - n); v.at = now; }
  syncUsual(product, now);
  return n;
}

/** Precio por 100 g, por 100 ml o por unidad, para comparar cuál sale más a cuenta. */
export function comparePrice(v) {
  const s = normalizeSize(v?.size);
  const p = Number(v?.price) || 0;
  if (!s || !p) return null;
  return s.u === "u" ? { value: p / s.n, per: "c/u", u: "u" } : { value: (p / s.n) * 100, per: s.u === "g" ? "por 100 g" : "por 100 ml", u: s.u };
}

/** La que sale más barata por cantidad, solo si hay al menos dos que se puedan comparar. */
export function bestValue(product) {
  const rows = liveVersions(product).map((v) => ({ v, c: comparePrice(v) })).filter((x) => x.c);
  const u = rows[0]?.c.u;
  if (rows.length < 2 || rows.some((x) => x.c.u !== u)) return null;
  return rows.sort((a, b) => a.c.value - b.c.value)[0].v;
}

// ─── Unir y separar ───────────────────────────────────────────────────────────

/** id viejo → { id, versionId } de los productos que se unieron a otro. */
export function mergedIds(products = []) {
  const out = new Map();
  for (const p of products || []) for (const m of p?.mergedFrom || []) if (m?.id) out.set(String(m.id), { id: p.id, versionId: m.versionId || "" });
  return out;
}

/** Compras hechas cuando todavía eran productos separados: se leen como del producto unido. */
export function withMergedIds(history = [], products = []) {
  const ids = mergedIds(products);
  if (!ids.size) return history;
  return (history || []).map((e) => ((e?.items || []).some((it) => ids.has(String(it?.productId)))
    ? { ...e, items: e.items.map((it) => { const m = ids.get(String(it?.productId)); return m ? { ...it, productId: m.id, versionId: it.versionId || m.versionId } : it; }) }
    : e));
}

const buysOf = (history, productId) => (history || []).filter((e) => (e.items || []).some((it) => it.productId === productId));

/** ¿Se pueden unir? Uno por kg y otro por unidad no: sus precios no significan lo mismo. */
export function canJoin(a, b) {
  return Boolean(a && b && a.id !== b.id && isWeighed(a) === isWeighed(b) && isLoose(a) === isLoose(b));
}

/**
 * Une `dropId` dentro de `keepId`: cada uno queda como una versión, con su precio y sus compras.
 * Modifica state (products, shoppingHistory, shopping, inventory).
 * Con `same` son exactamente lo mismo: no se crean dos versiones, todo queda en una.
 * @param {{ name?, keep?: { brand, size }, drop?: { brand, size }, same?: boolean }} opts
 */
export function joinProducts(state, keepId, dropId, { name = "", keep = {}, drop = {}, same: identical = false, now = new Date().toISOString() } = {}) {
  const a = (state.products || []).find((p) => p.id === keepId);
  const b = (state.products || []).find((p) => p.id === dropId);
  if (!canJoin(a, b)) return null;
  const history = state.shoppingHistory || [];
  const asVersion = (p, data) => {
    const buys = buysOf(history, p.id);
    const brand = str(data?.brand);
    const size = normalizeSize(data?.size);
    // Sin marca ni tamaño se distingue por su precio
    const v = { id: "", brand: brand || (size ? "" : `De S/ ${(Number(p.price) || 0).toFixed(2)}`), size, price: Number(p.price) || 0, history: [...(p.history || [])], ...(Number(p.pieces) > 0 ? { pieces: Number(p.pieces) } : {}), bought: buys.length, lastDate: buys.map((e) => String(e.date || "").slice(0, 10)).sort().pop() || "", at: now, aka: [p.name] };
    v.id = versionId(v.brand, v.size);
    for (const e of [...buys].sort((x, y) => String(x.date || "").localeCompare(String(y.date || "")))) {
      for (const it of e.items) if (it.productId === p.id) rememberStore(v, { store: e.store, price: unitPriceOf(it), date: String(e.date || "").slice(0, 10) });
    }
    return v;
  };
  if (!Array.isArray(a.versions)) a.versions = [];
  const add = (v) => {
    const same = a.versions.find((x) => x.id === v.id);
    if (!same) { a.versions.push(v); return v.id; }
    const [newer, older] = String(v.lastDate) > String(same.lastDate) ? [v, same] : [same, v];
    Object.assign(same, { ...older, ...newer, bought: (same.gone ? 0 : Number(same.bought) || 0) + (Number(v.bought) || 0), history: joinHist(same.history, v.history), stores: joinStores(same.stores, v.stores), aka: [...new Set([...(same.aka || []), ...(v.aka || [])])], at: now });
    delete same.gone;
    return same.id;
  };
  let keepVid = "";
  let dropVid = "";
  const last = (p) => buysOf(history, p.id).map((e) => String(e.date || "").slice(0, 10)).sort().pop() || "";
  // Idénticos: el que no tiene versiones entra en la de siempre del otro; si ninguno tiene, quedan sin versiones
  const known = identical ? usualVersion(a) || usualVersion(b) || (str(keep?.brand) || normalizeSize(keep?.size) ? keep : null) : null;
  const plain = identical && !known;
  if (identical && known) { keep = known; drop = known; }
  const intoKnown = (p, data) => { const v = asVersion(p, data); if (data?.id) v.id = data.id; return v; };
  if (plain) {
    if (last(b) > last(a) && Number(b.price) > 0) a.price = b.price;
    a.history = joinHist(a.history, b.history);
  } else if (!liveVersions(a).length) keepVid = add(intoKnown(a, keep));
  const moved = new Map();
  if (plain) { /* solo cambian de producto las compras */ }
  else if (liveVersions(b).length) for (const v of liveVersions(b)) moved.set(v.id, add({ ...v, at: now }));
  else dropVid = add(intoKnown(b, drop));

  for (const e of history) for (const it of e.items || []) {
    if (it.productId === a.id && !it.versionId && keepVid) it.versionId = keepVid;
    if (it.productId === b.id) { const v = moved.get(it.versionId) || it.versionId || dropVid; if (v) it.versionId = v; it.productId = a.id; }
  }
  for (const l of state.shopping || []) for (const it of l?.items || []) if (it.productId === b.id) it.productId = a.id;
  for (const it of state.inventory || []) if (it.productId === b.id) it.productId = a.id;

  const names = [a.name, b.name, ...(a.aka || []), ...(b.aka || [])];
  if (str(name)) a.name = str(name, 80);
  // Si después escribe el nombre viejo, sigue siendo este
  a.aka = [...new Set(names)].filter((n) => norm(n) !== norm(a.name));
  if (!a.pieceG && b.pieceG) a.pieceG = b.pieceG;
  if (plain && !a.pieces && b.pieces) a.pieces = b.pieces;
  a.essential = Boolean(a.essential || b.essential);
  if (!a.category && b.category) a.category = b.category;
  if (!a.routine && b.routine) a.routine = b.routine;
  a.mergedFrom = [...(a.mergedFrom || []), ...(b.mergedFrom || []), { id: b.id, versionId: dropVid }];
  a.updatedAt = now;
  state.products = state.products.filter((p) => p.id !== b.id);
  syncUsual(a, now);
  return a;
}

/** Saca una versión como producto aparte (por si se juntó lo que no era). */
export function splitVersion(state, productId, id, newId, now = new Date().toISOString()) {
  const p = (state.products || []).find((x) => x.id === productId);
  const v = findVersion(p, id);
  if (!v) return null;
  const { versions: _v, mergedFrom: _m, routine: _r, aka: _a, pieces: _p, ...base } = p;
  const taken = new Set(state.products.map((x) => norm(x.name)));
  const old = (v.aka || []).find((n) => !taken.has(norm(n)));
  const out = { ...base, id: newId, name: old || fullName(p, v), price: v.price, history: [...(v.history || [])], ...(v.pieces ? { pieces: v.pieces } : {}), updatedAt: now };
  state.products.push(out);
  if (p.aka) p.aka = p.aka.filter((n) => norm(n) !== norm(out.name) && !(v.aka || []).some((x) => norm(x) === norm(n)));
  for (const e of state.shoppingHistory || []) for (const it of e.items || []) {
    if (it.productId === p.id && it.versionId === v.id) { it.productId = newId; delete it.versionId; }
  }
  removeVersion(p, id, now);
  return out;
}

/**
 * Productos que parecen el mismo: iguales, o que solo cambian en marca o tamaño.
 * @returns {Array<{ key, name, products }>}
 */
export function repeatedProducts(products = [], ignored = []) {
  const groups = new Map();
  for (const p of products || []) {
    if (!p?.id || !p.name) continue;
    const { text } = splitSize(p.name);
    const words = keyWords(text);
    const base = words.filter((w, i) => i === 0 || !(BRANDS.has(w) || TRAITS.has(w)));
    if (!base.length) continue;
    const key = `${isWeighed(p) ? "kg" : isLoose(p) ? "uno" : "u"}:${base.sort().join(" ")}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(p);
  }
  const skip = new Set(ignored);
  return [...groups].filter(([key, list]) => list.length > 1 && !skip.has(key)).map(([key, list]) => {
    const shortest = [...list].sort((a, b) => a.name.length - b.name.length)[0];
    return { key, name: generalName(shortest.name), products: list };
  });
}

/** "Mantequilla Laive 200 g" → "Mantequilla". */
export function generalName(name) {
  const { text } = splitSize(name);
  const out = text.split(" ").filter((t, i) => { const k = keyWords(t); return i === 0 || !k.length || !k.every((w) => BRANDS.has(w) || TRAITS.has(w)); }).join(" ").replace(/\s+(?:de|del|la|san|don|con|y)$/i, "").trim();
  return out || text || name;
}

/** Marca y tamaño que se leen en el nombre de un producto, para proponerlos al unir. */
export function versionFromName(name, general) {
  const { text, size } = splitSize(name);
  return { brand: leftoverText(text, general), size };
}

// ─── Nube ─────────────────────────────────────────────────────────────────────

const joinHist = (a = [], b = []) => {
  const seen = new Set();
  return [...(a || []), ...(b || [])].filter((h) => { const k = `${h?.date}|${h?.price}`; if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((x, y) => String(x?.date || "").localeCompare(String(y?.date || "")));
};

/** De cada tienda, el precio más reciente. */
function joinStores(a = {}, b = {}) {
  const out = { ...(a || {}) };
  for (const [k, x] of Object.entries(b || {})) if (!out[k] || String(x?.date || "") > String(out[k].date || "")) out[k] = x;
  return out;
}

/** Une las versiones de dos copias del mismo producto: de cada una gana la más reciente, ninguna se pierde. */
export function mergeVersions(mine = [], theirs = []) {
  const out = new Map((mine || []).filter((v) => v?.id).map((v) => [v.id, v]));
  for (const t of theirs || []) {
    if (!t?.id) continue;
    const m = out.get(t.id);
    if (!m) { out.set(t.id, { ...t }); continue; }
    const newer = String(t.at || "") > String(m.at || "") ? t : m;
    out.set(t.id, {
      ...newer,
      bought: Math.max(Number(m.bought) || 0, Number(t.bought) || 0),
      lastDate: String(m.lastDate || "") > String(t.lastDate || "") ? m.lastDate : t.lastDate || "",
      history: joinHist(m.history, t.history),
      ...(m.stores || t.stores ? { stores: joinStores(m.stores, t.stores) } : {}),
      ...(m.aka || t.aka ? { aka: [...new Set([...(m.aka || []), ...(t.aka || [])])] } : {}),
    });
  }
  return [...out.values()];
}

/** Ids que ya están unidos a otro producto que sigue vivo (para que la nube no los devuelva). */
export function absorbedIds(products = []) {
  const gone = new Set();
  for (const p of products || []) {
    if (!p?.id || gone.has(String(p.id))) continue;
    for (const m of p.mergedFrom || []) if (m?.id && String(m.id) !== String(p.id)) gone.add(String(m.id));
  }
  return gone;
}
