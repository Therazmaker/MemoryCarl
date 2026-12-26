/**
 * libraryView.js — Lo que muestra la biblioteca de productos (lógica pura, sin DOM)
 * MemoryCarl · Compras
 *
 * - pictureOf / groupTint: el dibujo y el color de cada producto, por su nombre o su grupo.
 * - libraryStats: cuándo se compró, cada cuánto, cuánto se gastó y a cuánto en cada tienda.
 * - reviewReasons: qué le falta a un producto para quedar ordenado.
 * - selectProducts / groupSections: buscar, filtrar, ordenar y repartir por grupos.
 */

import { PRODUCT_GROUPS, isGroup } from "./productGroups.js";
import { isWeighed, isLoose } from "./productMatch.js?v=2152";
import { itemKey, weighedLine, weighedHistoryFields } from "./basketEngine.js?v=2152";
import { rhythmAtHome } from "./atHome.js?v=2152";
import { liveVersions, usualVersion, upsertVersion, editVersion, removeVersion, sizeLabel, storeKey, setStorePrice, unitPriceAt, versionOfPurchase, withMergedIds, piecesIn, pieceGrams, setPieces } from "./productVersions.js?v=2152";

export const fold = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim();
const DAY = 86_400_000;

const GROUP_LOOK = {
  "Bebidas": ["beverage-box", "#38bdf8"],
  "Frutas": ["red-apple", "#fb7185"],
  "Verduras": ["leafy-green", "#4ade80"],
  "Carnes": ["cut-of-meat", "#f87171"],
  "Pollo": ["poultry-leg", "#fb923c"],
  "Pescados y mariscos": ["fish", "#22d3ee"],
  "Lácteos y huevos": ["glass-of-milk", "#93c5fd"],
  "Panadería": ["bread", "#fbbf24"],
  "Abarrotes": ["jar", "#eab308"],
  "Embutidos": ["bacon", "#f472b6"],
  "Snacks y dulces": ["cookie", "#c084fc"],
  "Comida preparada": ["bento-box", "#f97316"],
  "Limpieza": ["sponge", "#2dd4bf"],
  "Higiene personal": ["lotion-bottle", "#a78bfa"],
  "Bebé y niños": ["baby-bottle", "#fda4af"],
  "Mascotas": ["dog", "#d6a77a"],
  "Otros": ["package", "#94a3b8"],
};
export const groupPicture = (cat) => (GROUP_LOOK[cat] || GROUP_LOOK["Otros"])[0];
export const groupTint = (cat) => (GROUP_LOOK[cat] || GROUP_LOOK["Otros"])[1];

// El orden importa: lo más específico primero ("jugo de naranja" es un jugo, no una naranja)
const PICTURES = [
  ["dog", /ricocan|perro(?! caliente)|mascota|pedigree|dog chow|mimaskot/],
  ["cat", /ricocat|gato|whiskas|cat chow/],
  ["baby-bottle", /panal|huggies|pampers|babysec|biberon|formula infantil/],
  ["roll-of-paper", /papel (higienic|toalla)|servilleta/],
  ["toothbrush", /dental|colgate|cepillo de diente|enjuague bucal/],
  ["razor", /afeitar|gillette|rasurador/],
  ["lotion-bottle", /shampoo|champu|acondicionador|desodorante|crema corporal|suavizante|lavavajilla|protector solar/],
  ["bubbles", /detergente/],
  ["soap", /jabon/],
  ["sponge", /esponja/],
  ["broom", /escoba|trapeador|recogedor/],
  ["bucket", /lejia|desinfectante|limpiatodo|clorox|balde/],
  ["shopping-bags", /bolsa(s)?$|bolsas? de basura/],
  ["cup-with-straw", /vaso|gaseosa|pepsi|coca|inca ?kola|inka|fanta|sprite|seven|7up|guarana/],
  ["high-voltage", /\bvolt\b|monster|red ?bull|energizante|score/],
  ["tumbler-glass", /sporade|gatorade|powerade|cifrut|refresco|\bchicha\b/],
  ["droplet", /\bagua\b/],
  ["ice", /hielo/],
  ["beverage-box", /jugo|nectar|frugos|pulp|chocolatada/],
  ["beer-mug", /cerveza|pilsen|cristal|cusquena/],
  ["wine-glass", /\bvino\b|pisco/],
  ["hot-beverage", /cafe|nescafe|altomayo|\bte\b|infusion|\bmate\b|emoliente/],
  ["ice-cream", /helado/],
  ["honey-pot", /miel|mermelada|manjar/],
  ["chocolate-bar", /nutel|chocolate|sublime|triangulo|cocoa/],
  ["cheese-wedge", /queso|quesillo|requeson/],
  ["butter", /mantequilla|margarina/],
  ["glass-of-milk", /leche|yogur|kefir/],
  ["egg", /huevo/],
  ["tamale", /tamal|humita/],
  ["stuffed-flatbread", /shawarma|wrap/],
  ["dumpling", /empanada|tequeno|wantan/],
  ["pizza", /pizza/],
  ["hamburger", /hamburguesa/],
  ["sandwich", /sanguche|sandwich|pack .*jamon/],
  ["hot-dog", /salchicha|hot ?dog|chorizo|perro caliente/],
  ["bacon", /jamon|tocino|mortadela|salame/],
  ["canned-food", /\bpate\b|atun|sardina|conserva|enlatad/],
  ["fried-shrimp", /langostino|camaron|mariscos/],
  ["fish", /pescado|bonito|jurel|caballa|tilapia|trucha|salmon|merluza/],
  ["poultry-leg", /pollo|pechuga|alitas|pierna|gallina|pavo/],
  ["cut-of-meat", /carne|\bres\b|bistec|lomo|molida|cerdo|chancho|chuleta|costilla/],
  ["french-fries", /papas? (precocid|frit|congelad)|papitas/],
  ["popcorn", /canchita|pop ?corn/],
  ["pretzel", /doritos|cheetos|lays|chips|piqueo|snack/],
  ["cookie", /galleta|oreo|ritz|casino|picaras|soda field/],
  ["candy", /caramelo|gomita|chicle/],
  ["shortcake", /torta|keke|queque|bizcocho|pastel/],
  ["doughnut", /\bdonas?\b(?! gusta)|rosquilla/],
  ["bowl-with-spoon", /avena|cereal|granola|quinua/],
  ["ear-of-corn", /maiz|choclo|maicena|harina pan/],
  ["sheaf-of-rice", /harina|trigo/],
  ["flatbread", /tortilla|pita\b/],
  ["croissant", /croissant|cachito/],
  ["baguette-bread", /baguette|frances|ciabatta|pan de aceituna/],
  ["bread", /\bpan(es)?\b|bimbo|tostada/],
  ["cooked-rice", /arroz/],
  ["spaghetti", /fideo|pasta|spaghetti|tallarin/],
  ["beans", /lentej|frejol|frijol|garbanzo|pallar|menestra/],
  ["salt", /\bsal\b|azucar|sazonador|dona gusta|ajinomoto|comino|oregano|condimento/],
  ["oil-drum", /combustible|gasolina/],
  ["olive", /aceite|aceituna/],
  ["tomato", /tomate|pomarola|ketchup/],
  ["jar", /sillao|vinagre|salsa|mayonesa|mostaza|crema/],
  ["chestnut", /nuez|pecana|castana/],
  ["peanuts", /mani\b|almendra/],
  ["roasted-sweet-potato", /camote/],
  ["potato", /\bpapas?\b|yuca|olluco/],
  ["carrot", /zanahoria/],
  ["onion", /cebolla/],
  ["garlic", /\bajos?\b/],
  ["ginger-root", /kion|jengibre/],
  ["bell-pepper", /pimenton|pimiento/],
  ["hot-pepper", /\baji\b|rocoto/],
  ["broccoli", /brocoli|coliflor/],
  ["pea-pod", /vainita|arveja|habas/],
  ["cucumber", /pepin/],
  ["eggplant", /berenjena/],
  ["mushroom", /champinon|hongo/],
  ["herb", /culantro|perejil|huacatay|albahaca|hierba|apio/],
  ["leafy-green", /lechuga|espinaca|acelga|repollo|\bcol\b/],
  ["lemon", /limon/],
  ["avocado", /palta|aguacate/],
  ["banana", /platano|banana/],
  ["strawberry", /fresa/],
  ["tangerine", /mandarina|naranja/],
  ["grapes", /\buvas?\b/],
  ["mango", /mango|papaya/],
  ["pineapple", /\bpina\b/],
  ["watermelon", /sandia/],
  ["melon", /melon/],
  ["peach", /durazno|melocoton/],
  ["pear", /\bpera\b/],
  ["kiwi-fruit", /kiwi/],
  ["coconut", /\bcoco\b/],
  ["blueberries", /arandano/],
  ["red-apple", /manzana/],
  ["rolled-up-newspaper", /periodico|diario\b|trome/],
  ["pill", /pastilla|paracetamol|ibuprofeno|panadol/],
  ["battery", /\bpilas?\b|bateria/],
  ["light-bulb", /\bfoco\b|bombilla/],
];

/** Frutas y verduras: normalmente no tienen marca ni tamaño que poner. */
export const noBrand = (product) => ["Frutas", "Verduras"].includes(product?.category) && !liveVersions(product).length;

/** Nombre del dibujo de un producto. */
export function pictureOf(product) {
  const name = fold(product?.name);
  const hit = name && PICTURES.find(([, re]) => re.test(name));
  return hit ? hit[0] : groupPicture(product?.category);
}

/** ¿Los kilos escritos son en realidad los soles que se pagaron? 1.55 kg por S/ 1.55 de algo que va a S/ 5 el kilo. */
const isSolesAsKg = (kg, paid, pricePerKg) => kg > 0 && Math.abs(kg - paid) < 0.0015 && pricePerKg > 1.3;
const linePaid = (it) => Math.round((Number(it?.price) || 0) * (Number(it?.qty) || 1) * 100) / 100;
const solesAsKg = (it, product, store) => isWeighed(product) && !it.weightEstimated && isSolesAsKg(Number(it.weight_g) / 1000, linePaid(it), unitPriceAt(product, usualVersion(product), store));

const unitPriceOf = (it, product) => {
  const price = Number(it.price) || 0;
  const kg = Number(it.weight_g) > 0 ? Number(it.weight_g) / 1000 : 0;
  if (kg) return Number(it.pricePerKg) || price / kg;
  if (Number(it.unitPrice) > 0) return Number(it.unitPrice);
  // Compra vieja de algo suelto o por kg sin su cantidad: es el total pagado, no un precio que se pueda comparar
  return isLoose(product) || isWeighed(product) ? 0 : price;
};

/** ¿Tiene marcas o tamaños que separar? Por kilo o suelto no hay empaque. */
export const hasSizes = (product) => liveVersions(product).length > 0 && !isWeighed(product) && !isLoose(product);

/**
 * Lo que dicen las compras de cada producto.
 * @returns {Map<string, { buys, spent, lastDate, daysSince, intervalDays, dueInDays, due, stores, paid, totals, byVersion, unclear }>}
 *   byVersion = por marca y tamaño, { stores, prices: [{ date, price }] }; unclear = compras que no se sabe de cuál fueron
 *   paid = lo pagado cada día: [{ date, paid, kg, estimated }], de lo más viejo a lo más nuevo
 *   totals = pagos (en céntimos) de algo por kilo o suelto que no dicen a cuánto estaba
 */
export function libraryStats(products = [], history = [], { now = new Date(), log = null } = {}) {
  const { rhythm, home } = rhythmAtHome(history, { log, products, now });
  const byId = new Map(products.filter((p) => p?.id).map((p) => [String(p.id), p]));
  // Compras anotadas sin producto: valen para el que se llama igual, si es uno solo
  const byName = new Map();
  for (const p of byId.values()) {
    const k = itemKey({ name: p.name });
    byName.set(k, byName.has(k) ? null : p);
  }
  const extra = new Map();
  for (const entry of withMergedIds(history || [], products)) {
    for (const it of entry?.items || []) {
      if (!it?.name) continue;
      const p = it.productId ? byId.get(String(it.productId)) : byName.get(itemKey({ name: it.name }));
      if (!p) continue;
      if (!extra.has(p.id)) extra.set(p.id, { spent: 0, stores: new Map(), days: new Map(), totals: new Set(), byVersion: new Map(), unclear: 0 });
      const x = extra.get(p.id);
      const paid = (Number(it.price) || 0) * (Number(it.qty) || 1);
      const slip = solesAsKg(it, p, entry.store);
      x.spent += paid;
      const bought = String(entry.date || "").slice(0, 10);
      if (paid > 0 && bought) {
        const day = x.days.get(bought) || { date: bought, paid: 0, kg: 0, estimated: false, noKg: false };
        day.paid = Math.round((day.paid + paid) * 100) / 100;
        if (Number(it.weight_g) > 0 && !slip) day.kg += Number(it.weight_g) / 1000; else day.noKg = true;
        day.estimated ||= Boolean(it.weightEstimated);
        x.days.set(bought, day);
      }
      if (it.weightEstimated || slip || !unitPriceOf(it, p)) x.totals.add(Math.round((Number(it.price) || 0) * 100));
      const unit = it.weightEstimated || slip ? 0 : unitPriceOf(it, p); // un peso calculado no dice nada nuevo del precio
      const store = String(entry.store || "").trim();
      const key = storeKey(store);
      const date = String(entry.date || "");
      let places = x.stores;
      if (unit && hasSizes(p)) {
        // La de otro tamaño ni es más barata ni cambió de precio: cada compra va con su versión
        const v = versionOfPurchase(p, it, store);
        if (!v) { x.unclear++; continue; }
        if (!x.byVersion.has(v.id)) x.byVersion.set(v.id, { stores: new Map(), prices: new Map() });
        const own = x.byVersion.get(v.id);
        if (bought) own.prices.set(bought, unit);
        places = own.stores;
      }
      if (!unit || !key || key === "otro") continue;
      const prev = places.get(key);
      if (!prev || date >= prev.date) places.set(key, { name: store, price: unit, date });
    }
  }
  const out = new Map();
  for (const p of byId.values()) {
    const r = rhythm.get(`p:${p.id}`) || (byName.get(itemKey({ name: p.name })) === p ? rhythm.get(itemKey({ name: p.name })) : null);
    const x = extra.get(p.id);
    // El precio del kilo que se guardó para cada tienda
    const known = isWeighed(p) && !liveVersions(p).length ? Object.entries(p.stores || {}).filter(([, s]) => s?.price > 0).map(([k, s]) => [k, { name: s.name, price: s.price, date: s.date || "" }]) : [];
    const stores = new Map([...(x?.stores || []), ...known]);
    // Con dos compras todavía no hay costumbre; y si pasó muchísimo, ya la dejaron
    const habit = Boolean(r && r.purchases >= 3 && r.intervalDays && r.daysSince <= Math.max(21, r.intervalDays * 4));
    out.set(p.id, {
      buys: r?.purchases || 0,
      spent: Math.round((x?.spent || 0) * 100) / 100,
      lastDate: r?.lastDate || "",
      daysSince: r ? r.daysSince : null,
      intervalDays: habit ? r.intervalDays : null,
      dueInDays: habit ? r.dueInDays : null,
      due: habit && r.dueInDays <= 0,
      home: home.get(p.id) || null,
      // Con varias marcas o tamaños, cada versión guarda sus tiendas: aquí se mezclarían
      paid: [...(x?.days.values() || [])].sort((a, b) => a.date.localeCompare(b.date)).map(({ noKg, kg, ...d }) => ({ ...d, kg: noKg ? 0 : Math.round(kg * 1000) / 1000 })),
      totals: x?.totals || new Set(),
      byVersion: new Map(liveVersions(p).map((v) => {
        const own = x?.byVersion.get(v.id);
        const all = new Map(Object.entries(v.stores || {}).filter(([k, st]) => st?.price > 0 && k !== "otro").map(([k, st]) => [k, { name: st.name, price: st.price, date: st.date || "" }]));
        for (const [k, st] of own?.stores || []) if (!all.has(k) || st.date > all.get(k).date) all.set(k, st);
        return [v.id, { stores: [...all.values()].sort((a, b) => a.price - b.price), prices: [...(own?.prices || [])].map(([date, price]) => ({ date, price })).sort((a, b) => a.date.localeCompare(b.date)) }];
      })),
      unclear: x?.unclear || 0,
      stores: liveVersions(p).length > 1 || hasSizes(p) ? [] : [...stores.values()].sort((a, b) => a.price - b.price),
    });
  }
  return out;
}

// Al pasar de total a precio por kilo, lo que se pagaba antes no se compara con el precio de ahora:
// ni lo anterior al cambio (kindSince) ni lo que coincide con el total de una compra (totals)
const comparable = (product, totals) => (product?.history || []).filter((h) => Number(h?.price) > 0
  && (!product.kindSince || String(h.date || "") > product.kindSince)
  && !totals?.has(Math.round(Number(h.price) * 100)));

/** Último cambio de precio: { from, to, percent, days } o null. */
export function lastPriceChange(product, { now = new Date(), totals } = {}) {
  const to = Number(product?.price) || 0;
  // Con marca o tamaño, el cambio es el de esa versión: antes el producto pudo ser de otro tamaño
  const list = (hasSizes(product) ? comparable(usualVersion(product)) : comparable(product, totals)).sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")));
  // Entre dos tamaños distintos el precio cambia sin que nada haya subido
  if (!to || !list.length || liveVersions(product).length > 1) return null;
  const last = list[list.length - 1];
  const from = Number(last.price);
  if (Math.abs(from - to) < 0.005) return null;
  const t = new Date(last.date).getTime();
  return { from, to, percent: Math.round(((to - from) / from) * 100), days: Number.isNaN(t) ? null : Math.max(0, Math.floor((new Date(now).getTime() - t) / DAY)) };
}

export const wentUp = (product, opts) => {
  const c = lastPriceChange(product, opts);
  return Boolean(c && c.percent >= 3 && c.days != null && c.days <= 45);
};

/** Puntos del gráfico: precio que tuvo y hasta cuándo, y el de hoy al final. */
export function pricePoints(product, { totals } = {}) {
  const pts = comparable(product, totals).filter((h) => !Number.isNaN(new Date(h.date).getTime()))
    .sort((a, b) => String(a.date).localeCompare(String(b.date)))
    .map((h) => ({ price: Number(h.price), date: h.date }));
  if (Number(product?.price) > 0) pts.push({ price: Number(product.price), date: "" });
  return pts;
}

/** ¿Su gráfico es lo pagado en cada compra? Sí en lo que va por kilo o suelto: cada vez se lleva una cantidad distinta. */
export const chartsPaid = (product) => isWeighed(product) || isLoose(product);

/** Nombre que parece código de boleta: "VALLEBEXT650", "NU P B N 4". */
export function oddName(name) {
  const s = String(name || "").trim();
  if (!/[A-ZÑ]/.test(s) || s !== s.toUpperCase()) return false;
  return /[A-ZÑ]{4,}\d+/.test(s) || (s.match(/(^|\s)\S(?=\s|$)/g) || []).length >= 3;
}

const BY_KILO = ["Frutas", "Verduras", "Carnes", "Pescados y mariscos"];
/** ¿Parece que se vende por kilo y solo se anotó el total? S/ 1.55 o precios que cambian en cada compra. */
export function maybeByKilo(product) {
  if (!product || product.kindSet || isWeighed(product) || isLoose(product) || liveVersions(product).length || !BY_KILO.includes(product.category)) return false;
  const cents = Math.round((Number(product.price) || 0) * 100);
  return cents > 0 && (cents % 10 !== 0 || (product.history || []).length > 0);
}

/** Qué falta para que el producto quede ordenado. */
export function reviewReasons(product) {
  const out = [];
  if (oddName(product?.name)) out.push("Nombre de boleta");
  if (!(Number(product?.price) > 0)) out.push("Sin precio");
  if (!isGroup(product?.category)) out.push("Sin grupo");
  if (maybeByKilo(product)) out.push("¿Va por kilo?");
  return out;
}

const SORTS = {
  name: (a, b) => fold(a.name).localeCompare(fold(b.name), "es"),
  buys: (a, b, s) => (s.get(b.id)?.buys || 0) - (s.get(a.id)?.buys || 0),
  recent: (a, b, s) => String(s.get(b.id)?.lastDate || "").localeCompare(String(s.get(a.id)?.lastDate || "")),
  price: (a, b) => (Number(b.price) || 0) - (Number(a.price) || 0),
};

/**
 * @param {object} opts q (texto), cat (grupo), focus ("due" | "up" | "review"), sort ("group" | "name" | "buys" | "recent" | "price"), repeated (Set de ids)
 */
export function selectProducts(products = [], { q = "", cat = "", focus = "", sort = "group", stats = new Map(), repeated = new Set(), now } = {}) {
  const words = fold(q).split(" ").filter(Boolean);
  const list = products.filter((p) => {
    if (!p?.id) return false;
    if (cat && (cat === "Otros" ? isGroup(p.category) && p.category !== "Otros" : p.category !== cat)) return false;
    if (focus === "due" && !stats.get(p.id)?.due) return false;
    if (focus === "up" && !wentUp(p, { now, totals: stats.get(p.id)?.totals })) return false;
    if (focus === "review" && !reviewReasons(p).length && !repeated.has(p.id)) return false;
    if (!words.length) return true;
    const text = fold([p.name, p.category, p.store, ...(p.aka || []), ...liveVersions(p).map((v) => v.brand)].join(" "));
    return words.every((w) => text.includes(w));
  });
  const byName = SORTS.name;
  const by = SORTS[sort] || byName;
  // Al buscar, primero los que empiezan con lo escrito
  const starts = (p) => (words.length && fold(p.name).startsWith(words[0]) ? 0 : 1);
  return list.sort((a, b) => starts(a) - starts(b) || by(a, b, stats) || byName(a, b));
}

/** Reparte en grupos, en el orden de la tienda. Los que no tienen un grupo conocido van en Otros. */
export function groupSections(list = []) {
  const by = new Map();
  for (const p of list) {
    const g = isGroup(p.category) ? p.category : "Otros";
    if (!by.has(g)) by.set(g, []);
    by.get(g).push(p);
  }
  return PRODUCT_GROUPS.filter((g) => by.has(g.id)).map((g) => ({ id: g.id, products: by.get(g.id) }));
}

/** "hoy", "ayer", "hace 5 días", "hace 3 semanas". */
export function agoText(days) {
  if (days == null) return "";
  if (days <= 0) return "hoy";
  if (days === 1) return "ayer";
  if (days < 14) return `hace ${days} días`;
  if (days < 60) return `hace ${Math.round(days / 7)} semanas`;
  return `hace ${Math.round(days / 30)} meses`;
}

/** Palabra corta de cómo va el precio: "/kg", "c/u" o nada. */
export const priceUnit = (p) => (isWeighed(p) ? "/kg" : isLoose(p) ? "c/u" : "");


/** Lo que muestra el formulario de un producto. */
export function formValues(product, { grams = 0 } = {}) {
  const v = usualVersion(product);
  return {
    name: product?.name || "",
    price: Number(product?.price) > 0 ? Number(product.price).toFixed(2) : "",
    kind: isWeighed(product) ? "kg" : isLoose(product) ? "loose" : "u",
    brand: v?.brand || "",
    size: sizeLabel(v?.size),
    pieces: isWeighed(product) ? (grams && pieceGrams(product) ? Math.round(grams / pieceGrams(product)) : "") : v?.size?.u === "u" ? "" : piecesIn(product) || "",
    category: product?.category || "",
    store: product?.store || "",
    essential: product ? Boolean(product.essential) : true,
    rating: Number(product?.rating) || 3,
    tier: product?.tier || "base_diario",
    context: product?.context || "almuerzo_casa",
  };
}

/**
 * Compras de un producto anotadas solo con el total, de la más nueva a la más vieja.
 * @returns {Array<{ key, item, date, store, paid }>} key = compra y renglón
 */
export function purchasesWithoutKg(product, history = []) {
  return linesOf(product, history, (item) => !(Number(item.weight_g) > 0));
}

const linesOf = (product, history, wanted) => {
  const ids = new Set([product?.id, ...(product?.mergedFrom || []).map((m) => m?.id)].filter(Boolean).map(String));
  const out = [];
  for (const e of history || []) {
    (e?.items || []).forEach((item, i) => {
      const paid = linePaid(item);
      if (!item || !ids.has(String(item.productId)) || !(paid > 0) || !wanted(item, e)) return;
      out.push({ key: `${e.id}|${i}`, item, date: String(e.date || ""), store: String(e.store || ""), paid });
    });
  }
  return out.sort((a, b) => b.date.localeCompare(a.date));
};

/**
 * Compras donde se escribieron los soles en el lugar de los kilos, con el peso que les tocaría.
 * @returns {Array<{ product, rows: Array<{ key, item, date, store, paid, kg }> }>} solo productos con alguna
 */
export function solesAsKilos(products = [], history = []) {
  return products.filter((p) => p?.id && isWeighed(p)).map((product) => ({
    product,
    rows: linesOf(product, history, (item, e) => solesAsKg(item, product, e.store))
      .map((r) => ({ ...r, kg: r.paid / unitPriceAt(product, usualVersion(product), r.store) })),
  })).filter((g) => g.rows.length);
}

/**
 * Les pone el peso: los kg escritos o, si no, lo pagado entre el precio del kilo en esa tienda.
 * Si en los kg se repite lo pagado, son soles y no se usan. Lo pagado no cambia.
 * @param {Map<string, number>} kilos kg escritos a mano, por key
 * @returns {number} cuántas se corrigieron
 */
export function fixPurchases(product, rows, kilos = new Map()) {
  let n = 0;
  for (const r of rows) {
    const pricePerKg = unitPriceAt(product, usualVersion(product), r.store);
    const typed = Number(kilos.get(r.key)) || 0;
    const line = weighedLine({ pricePerKg, paid: r.paid, kg: isSolesAsKg(typed, r.paid, pricePerKg) ? 0 : typed });
    if (!line) continue;
    delete r.item.pieces; delete r.item.unitPrice; delete r.item.piecesEstimated;
    delete r.item.weightEstimated;
    Object.assign(r.item, weighedHistoryFields(line));
    n++;
  }
  return n;
}

/**
 * Guarda lo escrito en el formulario. La marca, el tamaño y el precio van a la versión de siempre;
 * si el producto aún no tiene ninguna, se crea la primera. Modifica el producto.
 * @param {object} vals los de formValues; size ya leído con typedSize (o null)
 *   pieces = cuántas piezas trae (por kilo: las de la última compra, que pesó `grams`); undefined no lo toca
 *   storePrices = precio del kilo en otras tiendas: [{ store, price }]
 * @param {{ buys?: number, inventory?: object[], now?: string }} opts buys = compras que ya tiene
 */
export function applyForm(product, vals, { buys = 0, inventory = [], grams = 0, now = new Date().toISOString() } = {}) {
  const p = product;
  const name = String(vals.name || "").trim();
  if (!name) return null;
  // El nombre de la boleta se recuerda: así la próxima vez se reconoce solo
  if (p.name && p.name !== name && oddName(p.name)) p.aka = [...new Set([...(p.aka || []), p.name])];
  p.name = name;
  p.rating = Math.max(1, Math.min(5, Number(vals.rating) || 3));
  p.tier = vals.tier || "base_diario";
  p.context = vals.context || "almuerzo_casa";
  p.category = String(vals.category || "").trim();
  p.store = String(vals.store || "").trim();
  p.essential = Boolean(vals.essential);
  const before = p.id && Number(p.price) > 0 ? formValues(p).kind : vals.kind;
  p.kindSet = true;
  p.loose = vals.kind === "loose";
  if (vals.kind === "kg") p.unit = isWeighed(p) ? p.unit : "kg";
  else if (isWeighed(p) || !p.unit) p.unit = "u";
  p.history = p.history || [];
  const changedKind = before !== vals.kind;
  if (changedKind) p.kindSince = now;

  const price = Number(vals.price) || 0;
  const usual = usualVersion(p);
  const brand = String(vals.brand || "").trim();
  const size = vals.size || null;
  if (usual && vals.brand === undefined) {
    // Con varias marcas o tamaños el formulario solo cambia el precio de la de siempre
    editVersion(p, usual.id, { price }, now);
  } else if (usual) {
    // Marca y tamaño en blanco con una sola versión: vuelve a ser un producto sin versiones
    if (!brand && !size && liveVersions(p).length === 1) removeVersion(p, usual.id, now);
    else editVersion(p, usual.id, { ...(brand || size ? { brand, size } : {}), price }, now);
  } else if (brand || size) {
    const v = upsertVersion(p, { brand, size, price, now });
    // Lo comprado hasta hoy era esta: sigue siendo la de siempre cuando se compre otra
    if (v) v.bought = Math.max(Number(v.bought) || 0, buys);
  }
  if (Number(p.price || 0) !== price && (price || !liveVersions(p).length)) {
    if (Number(p.price) > 0 && !changedKind) p.history.push({ price: Number(p.price), date: now });
    p.price = price;
  }
  if (vals.kind !== "kg") delete p.pieceG;
  if (vals.pieces !== undefined && (vals.kind !== "kg" || grams)) setPieces(p, vals.pieces, { grams, now });
  if (vals.kind === "kg") for (const s of [{ store: p.store, price }, ...(vals.storePrices || [])]) setStorePrice(p, { ...s, date: now.slice(0, 10) });
  else delete p.stores;
  for (const inv of inventory || []) {
    if (inv?.productId !== p.id) continue;
    inv.name = p.name;
    inv.category = p.category || inv.category;
    inv.unit = p.unit || inv.unit;
    inv.essential = p.essential;
  }
  return p;
}
