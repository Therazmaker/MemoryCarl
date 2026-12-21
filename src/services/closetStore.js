/**
 * closetStore.js
 * Mi clóset: inventario de prendas (qué tengo), estado (limpia / puesta / en la canasta),
 * historial de uso y sincronización con la nube.
 *
 * - Las prendas se guardan en LS_CLOSET_KEY; las fotos (opcionales) aparte, en LS_CLOSET_PHOTOS_KEY,
 *   para que la lista siga siendo liviana.
 * - Una prenda borrada deja una marca en LS_CLOSET_DELETED_KEY: así la nube no la revive.
 * - El estado se mantiene solo: lo que te pusiste pasa al día siguiente a la canasta
 *   (o vuelve a limpia si la prenda aguanta más usos antes de lavarse, como un jean).
 */

export const LS_CLOSET_KEY = "memorycarl_v2_closet";
export const LS_CLOSET_LOG_KEY = "memorycarl_v2_closet_log";
export const LS_CLOSET_PHOTOS_KEY = "memorycarl_v2_closet_photos";
export const LS_CLOSET_DELETED_KEY = "memorycarl_v2_closet_deleted";
const LS_CLOSET_SAMPLES_CLEANED = "memorycarl_v2_closet_samples_cleaned";

/** Cuántos registros de uso se guardan (y se suben a la nube). */
export const CLOSET_LOG_LIMIT = 600;

/**
 * Tipos de prenda. `defaultMaxUses` = cuántas veces se usa antes de ir a lavar (0 = no se lava, p. ej. zapatos).
 * `words` = palabras con las que se reconoce al escribir una lista.
 */
export const CLOTHING_CATEGORIES = [
  { id: "camisa", label: "Polo / Camisa / Camiseta", short: "Polos y camisas", icon: "👕", defaultMaxUses: 1, words: ["polo", "camis", "player", "remer", "blusa", "top"] },
  { id: "pantalon", label: "Pantalón / Jean", short: "Pantalones", icon: "👖", defaultMaxUses: 3, words: ["pantal", "jean", "jogger", "buzo", "chino", "leggin"] },
  { id: "short", label: "Short / Bermuda", short: "Shorts", icon: "🩳", defaultMaxUses: 2, words: ["short", "bermud"] },
  { id: "boxer", label: "Ropa interior", short: "Ropa interior", icon: "🩲", defaultMaxUses: 1, words: ["boxer", "bóxer", "calzonc", "trusa", "interior", "calzon"] },
  { id: "calcetines", label: "Medias / Calcetines", short: "Medias", icon: "🧦", defaultMaxUses: 1, words: ["media", "calcet", "sock"] },
  { id: "pijama", label: "Pijama / Ropa de dormir", short: "Pijamas", icon: "🛌", defaultMaxUses: 3, words: ["pijam", "dormir"] },
  { id: "abrigo", label: "Casaca / Polera / Abrigo", short: "Abrigos", icon: "🧥", defaultMaxUses: 5, words: ["casaca", "polera", "abrigo", "chompa", "sudader", "chaqueta", "hoodie", "chaleco", "saco", "cortaviento"] },
  { id: "deporte", label: "Ropa de deporte", short: "Deporte", icon: "🏃", defaultMaxUses: 1, words: ["deport", "gym", "fútbol", "futbol", "camiseta de", "running"] },
  { id: "zapatos", label: "Zapatos / Zapatillas", short: "Calzado", icon: "👟", defaultMaxUses: 0, words: ["zapat", "tenis", "sandal", "bota", "chancla", "ojota", "mocas"] },
  { id: "otro", label: "Accesorio / Otro", short: "Otros", icon: "🧢", defaultMaxUses: 0, words: ["gorra", "correa", "cintur", "bufanda", "gorro", "lente", "reloj", "mochila"] }
];

export const CLOTHING_COLORS = [
  { id: "negro", label: "Negro", hex: "#111827", re: /\bnegr[oa]s?\b/ },
  { id: "blanco", label: "Blanco", hex: "#f9fafb", re: /\bblanc[oa]s?\b/ },
  { id: "gris", label: "Gris", hex: "#9ca3af", re: /\b(gris(es)?|plomo|plomos|plomas?)\b/ },
  { id: "azul", label: "Azul", hex: "#2563eb", re: /\b(azul(es)?|azul marino|marino)\b/ },
  { id: "celeste", label: "Celeste", hex: "#7dd3fc", re: /\bceleste?s?\b/ },
  { id: "rojo", label: "Rojo", hex: "#dc2626", re: /\b(roj[oa]s?|guinda|vino)\b/ },
  { id: "verde", label: "Verde", hex: "#16a34a", re: /\b(verde?s?|olivo|militar)\b/ },
  { id: "amarillo", label: "Amarillo", hex: "#facc15", re: /\b(amarill[oa]s?|mostaza)\b/ },
  { id: "naranja", label: "Naranja", hex: "#f97316", re: /\b(naranja?s?|anaranjad[oa]s?)\b/ },
  { id: "rosado", label: "Rosado", hex: "#f472b6", re: /\b(rosad[oa]s?|rosa|fucsia)\b/ },
  { id: "morado", label: "Morado", hex: "#9333ea", re: /\b(morad[oa]s?|lila|violeta)\b/ },
  { id: "marron", label: "Marrón", hex: "#92400e", re: /\b(marr[oó]n(es)?|caf[eé]|chocolate)\b/ },
  { id: "beige", label: "Beige / Crema", hex: "#e7d8b5", re: /\b(beige|crema|caqui|khaki|arena)\b/ },
  { id: "estampado", label: "Estampado", hex: "linear-gradient(135deg,#f472b6,#60a5fa,#facc15)", re: /\b(estampad[oa]s?|rayas|cuadros|a rayas|colores)\b/ }
];

/** Ya no se cargan prendas de ejemplo: el clóset empieza vacío. Se deja para limpiar las antiguas. */
export const DEFAULT_CLOSET_ITEMS = [];
const LEGACY_SAMPLE_IDS = new Set(["c_box_1", "c_box_2", "c_cam_1", "c_cam_2", "c_pan_1", "c_pan_2", "c_socks_1"]);

export function getCategory(id) {
  return CLOTHING_CATEGORIES.find(c => c.id === id) || CLOTHING_CATEGORIES[CLOTHING_CATEGORIES.length - 1];
}

export function getColor(id) {
  return CLOTHING_COLORS.find(c => c.id === id) || null;
}

/** Cuántos usos aguanta la prenda antes de ir a la canasta (0 = nunca). */
export function maxUsesOf(item) {
  const n = Number(item?.maxUses);
  if (Number.isFinite(n) && n >= 0 && item?.maxUses !== null && item?.maxUses !== undefined && item?.maxUses !== "") return n;
  return getCategory(item?.category).defaultMaxUses;
}

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null || raw === undefined) return fallback;
    const v = JSON.parse(raw);
    return v === null || v === undefined ? fallback : v;
  } catch (_e) {
    return fallback;
  }
}

function writeJson(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch (err) { console.error("Error saving closet:", key, err); }
}

/**
 * Normaliza una fecha ISO o timestamp a cadena 'YYYY-MM-DD' (hora local).
 */
export function getDayKey(dateInput = new Date()) {
  const d = new Date(dateInput);
  if (isNaN(d.getTime())) return getDayKey(new Date());
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function shiftDayKey(dateKey, days) {
  const d = new Date(`${dateKey}T12:00:00`);
  d.setDate(d.getDate() + days);
  return getDayKey(d);
}

/** Quita las prendas de ejemplo de antes si nunca se usaron de verdad. */
function cleanLegacySamples(items, log) {
  const used = new Set((log || []).map(l => l.itemId));
  return items.filter(i => !(LEGACY_SAMPLE_IDS.has(i.id) && !used.has(i.id) && !(i.usageCount > 0) && !(i.washCount > 0)));
}

/**
 * Pasa al día siguiente lo que quedó "puesta": a la canasta si ya cumplió sus usos, si no vuelve a limpia.
 * @returns {{ items: Array, changed: boolean }}
 */
export function refreshDailyStatus(items, log, todayKey = getDayKey()) {
  const lastWornDay = new Map();
  for (const l of log || []) {
    const prev = lastWornDay.get(l.itemId);
    if (!prev || l.dateKey > prev) lastWornDay.set(l.itemId, l.dateKey);
  }
  let changed = false;
  const next = items.map(item => {
    if (item.status !== "usada_hoy") return item;
    const day = lastWornDay.get(item.id) || (item.lastWornAt ? getDayKey(item.lastWornAt) : "");
    if (day && day >= todayKey) return item;
    const max = maxUsesOf(item);
    const uses = Number.isFinite(Number(item.usesSinceWash)) ? Number(item.usesSinceWash) : 1;
    changed = true;
    const { statusBeforeWear: _prev, ...rest } = item;
    return { ...rest, status: max > 0 && uses >= max ? "sucia" : "limpia", updatedAt: new Date().toISOString() };
  });
  return { items: next, changed };
}

export function loadClosetState() {
  try {
    let items = readJson(LS_CLOSET_KEY, null);
    const log = readJson(LS_CLOSET_LOG_KEY, []);
    if (!Array.isArray(items)) {
      items = [];
      writeJson(LS_CLOSET_KEY, items);
    }
    let dirty = false;
    if (localStorage.getItem(LS_CLOSET_SAMPLES_CLEANED) !== "1") {
      const cleaned = cleanLegacySamples(items, log);
      if (cleaned.length !== items.length) { items = cleaned; dirty = true; }
      try { localStorage.setItem(LS_CLOSET_SAMPLES_CLEANED, "1"); } catch (_e) {}
    }
    const refreshed = refreshDailyStatus(items, Array.isArray(log) ? log : []);
    if (refreshed.changed) { items = refreshed.items; dirty = true; }
    if (dirty) writeJson(LS_CLOSET_KEY, items);
    return { items, log: Array.isArray(log) ? log : [] };
  } catch (err) {
    console.error("Error loading closet state:", err);
    return { items: [], log: [] };
  }
}

/** Avisa al motor de sincronización que el clóset cambió (sube a la nube en unos segundos). */
function scheduleClosetSync() {
  try {
    if (typeof window !== "undefined" && !window.__mcSuppressSync && window.dbService?.scheduleSync) {
      window.dbService.scheduleSync({ immediate: false });
    }
  } catch (_e) {}
}

export function saveClosetState(items, log) {
  if (items) writeJson(LS_CLOSET_KEY, items);
  if (log) writeJson(LS_CLOSET_LOG_KEY, log.slice(-CLOSET_LOG_LIMIT));
  scheduleClosetSync();
}

// ---- Fotos (opcionales) ----

export function loadClosetPhotos() {
  const v = readJson(LS_CLOSET_PHOTOS_KEY, {});
  return v && typeof v === "object" && !Array.isArray(v) ? v : {};
}

export function getItemPhoto(id) {
  return loadClosetPhotos()[id]?.data || null;
}

export function setItemPhoto(id, dataUrl) {
  const photos = loadClosetPhotos();
  if (dataUrl) photos[id] = { data: dataUrl, updatedAt: new Date().toISOString() };
  else photos[id] = { data: null, updatedAt: new Date().toISOString() };
  writeJson(LS_CLOSET_PHOTOS_KEY, photos);
  scheduleClosetSync();
}

// ---- Altas, ediciones y bajas ----

/** Código interno automático (CAM-03): ya no hay que inventarlo. */
export function nextClothingCode(category, items) {
  const prefix = String(category || "otro").slice(0, 3).toUpperCase();
  let max = 0;
  for (const i of items || []) {
    const m = String(i.code || "").match(/^([A-Z]+)-(\d+)$/);
    if (m && m[1] === prefix) max = Math.max(max, Number(m[2]));
  }
  return `${prefix}-${String(max + 1).padStart(2, "0")}`;
}

function newId() {
  return "c_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 7);
}

/**
 * Agrega prendas nuevas. Cada borrador: { name, category, color?, note?, maxUses? }.
 * @returns {{ items: Array, added: Array }}
 */
export function addClothingItems(drafts, currentItems) {
  const items = [...(currentItems || [])];
  const added = [];
  const nowIso = new Date().toISOString();
  for (const d of drafts || []) {
    const name = String(d?.name || "").trim();
    if (!name) continue;
    const category = getCategory(d.category).id;
    const item = {
      id: newId(),
      code: nextClothingCode(category, items),
      name: name.charAt(0).toUpperCase() + name.slice(1),
      category,
      color: d.color && getColor(d.color) ? d.color : "",
      note: String(d.note || "").trim(),
      status: "limpia",
      usageCount: 0,
      usesSinceWash: 0,
      washCount: 0,
      lastWashedAt: null,
      lastWornAt: null,
      createdAt: nowIso,
      updatedAt: nowIso
    };
    if (d.maxUses !== undefined && d.maxUses !== null && d.maxUses !== "") item.maxUses = Number(d.maxUses);
    items.push(item);
    added.push(item);
  }
  return { items, added };
}

/**
 * Actualiza una prenda existente en el clóset por su ID.
 */
export function updateClothingItem(id, updates, currentItems) {
  const nowIso = new Date().toISOString();
  return currentItems.map(item => {
    if (item.id !== id) return item;
    const next = {
      ...item,
      code: updates.code ? String(updates.code).trim().toUpperCase() : item.code,
      name: updates.name ? String(updates.name).trim() : item.name,
      category: updates.category || item.category,
      status: updates.status || item.status,
      updatedAt: nowIso
    };
    if (updates.color !== undefined) next.color = updates.color && getColor(updates.color) ? updates.color : "";
    if (updates.work !== undefined) {
      if (updates.work) next.work = true; else delete next.work;
    }
    if (updates.note !== undefined) next.note = String(updates.note || "").trim();
    if (updates.maxUses !== undefined) {
      if (updates.maxUses === "" || updates.maxUses === null) delete next.maxUses;
      else next.maxUses = Math.max(0, Number(updates.maxUses) || 0);
    }
    return next;
  });
}

export function loadDeletedMarks() {
  const v = readJson(LS_CLOSET_DELETED_KEY, {});
  return v && typeof v === "object" && !Array.isArray(v) ? v : {};
}

/** Borra una prenda (y su foto) y deja la marca para que la nube no la devuelva. */
export function deleteClothingItem(id, currentItems) {
  const marks = loadDeletedMarks();
  marks[id] = new Date().toISOString();
  writeJson(LS_CLOSET_DELETED_KEY, marks);
  const photos = loadClosetPhotos();
  if (photos[id]) { delete photos[id]; writeJson(LS_CLOSET_PHOTOS_KEY, photos); }
  return (currentItems || []).filter(i => i.id !== id);
}

// ---- Uso y lavado ----

/**
 * Registra el uso de prendas para una fecha dada (por defecto hoy).
 * @param {Array<string>} itemIds - IDs de las prendas usadas.
 * @param {Array} currentItems - Lista actual de prendas.
 * @param {Array} currentLog - Historial actual de uso.
 * @param {string} [dateKey] - 'YYYY-MM-DD'
 */
export function wearClothingItems(itemIds, currentItems, currentLog, dateKey = getDayKey()) {
  if (!Array.isArray(itemIds) || itemIds.length === 0) {
    return { items: currentItems, log: currentLog, warnings: [] };
  }

  const updatedItems = currentItems.map(item => ({ ...item }));
  const updatedLog = [...currentLog];
  const nowIso = new Date().toISOString();
  const warnings = [];

  const yesterdayKey = shiftDayKey(dateKey, -1);
  const yesterdayItemIds = new Set(updatedLog.filter(l => l.dateKey === yesterdayKey).map(l => l.itemId));

  itemIds.forEach(id => {
    const item = updatedItems.find(i => i.id === id);
    if (!item) return;

    const alreadyToday = updatedLog.some(l => l.itemId === id && l.dateKey === dateKey);

    if (yesterdayItemIds.has(id)) {
      if (item.category === "boxer" || item.category === "calcetines") {
        warnings.push(`⚠️ Estás repitiendo ${item.name} por 2º día consecutivo. La ropa interior requiere cambio diario.`);
      } else if (maxUsesOf(item) > 0) {
        warnings.push(`ℹ️ Repitiendo ${item.name} del día de ayer.`);
      }
    } else if (item.status === "sucia") {
      warnings.push(`⚠️ ${item.name} estaba en la canasta (sucia).`);
    }

    // Para poder deshacer: cómo estaba antes de ponérsela hoy
    if (!alreadyToday && item.status !== "usada_hoy") item.statusBeforeWear = item.status === "sucia" ? "sucia" : "limpia";
    item.status = "usada_hoy";
    if (!alreadyToday) {
      item.usageCount = (item.usageCount || 0) + 1;
      item.usesSinceWash = (Number(item.usesSinceWash) || 0) + 1;
    }
    item.lastWornAt = nowIso;
    item.updatedAt = nowIso;

    const existingLogIndex = updatedLog.findIndex(l => l.itemId === id && l.dateKey === dateKey);
    if (existingLogIndex >= 0) updatedLog.splice(existingLogIndex, 1);

    updatedLog.push({
      id: "clog_" + Date.now() + "_" + Math.random().toString(36).substr(2, 4),
      itemId: id,
      itemCode: item.code,
      category: item.category,
      dateKey,
      timestamp: nowIso
    });
  });

  return { items: updatedItems, log: updatedLog, warnings };
}

/** Quita una prenda de lo que llevas puesto hoy (si la marcaste por error). */
export function unwearClothingItem(itemId, currentItems, currentLog, dateKey = getDayKey()) {
  const had = currentLog.some(l => l.itemId === itemId && l.dateKey === dateKey);
  const log = currentLog.filter(l => !(l.itemId === itemId && l.dateKey === dateKey));
  const nowIso = new Date().toISOString();
  const items = currentItems.map(item => {
    if (item.id !== itemId) return item;
    const { statusBeforeWear, ...rest } = item;
    return {
      ...rest,
      status: statusBeforeWear === "sucia" ? "sucia" : "limpia",
      usageCount: had ? Math.max(0, (item.usageCount || 0) - 1) : item.usageCount,
      usesSinceWash: had ? Math.max(0, (Number(item.usesSinceWash) || 0) - 1) : item.usesSinceWash,
      updatedAt: nowIso
    };
  });
  return { items, log };
}

/**
 * Cambia el estado de prendas seleccionadas a 'sucia' o 'limpia' (lavado).
 */
export function markItemsAsLaundry(itemIds, currentItems, action = "wash") {
  const nowIso = new Date().toISOString();
  return currentItems.map(item => {
    if (!itemIds.includes(item.id)) return item;
    if (action === "wash" || action === "limpia") {
      return { ...item, status: "limpia", usesSinceWash: 0, washCount: (item.washCount || 0) + 1, lastWashedAt: nowIso, updatedAt: nowIso };
    }
    if (action === "sucia") {
      return { ...item, status: "sucia", updatedAt: nowIso };
    }
    return item;
  });
}

// ---- Resumen: qué tengo ----

/**
 * Resumen del clóset por tipo: cuántas tengo, cuántas limpias, cuántas en la canasta.
 */
export function summarizeCloset(items, log = [], dateKey = getDayKey()) {
  const wornToday = new Set(log.filter(l => l.dateKey === dateKey).map(l => l.itemId));
  const byCategory = CLOTHING_CATEGORIES.map(cat => {
    const list = items.filter(i => getCategory(i.category).id === cat.id);
    return {
      category: cat,
      total: list.length,
      clean: list.filter(i => i.status === "limpia" && !wornToday.has(i.id)).length,
      dirty: list.filter(i => i.status === "sucia").length,
      wearing: list.filter(i => wornToday.has(i.id) || i.status === "usada_hoy").length
    };
  }).filter(r => r.total > 0);
  return {
    total: items.length,
    clean: items.filter(i => i.status === "limpia" && !wornToday.has(i.id)).length,
    dirty: items.filter(i => i.status === "sucia").length,
    wearing: items.filter(i => wornToday.has(i.id) || i.status === "usada_hoy").length,
    byCategory
  };
}

/** Prendas que no te pones hace tiempo (o nunca). */
export function forgottenItems(items, days = 90, now = new Date()) {
  const limit = now.getTime() - days * 86400000;
  return items.filter(i => {
    const last = i.lastWornAt || i.createdAt;
    if (!last) return false;
    const t = new Date(last).getTime();
    return Number.isFinite(t) && t < limit;
  });
}

// ---- Escribir una lista: "3 bóxers negros, polo blanco, jean azul" ----

function normalizeText(s) {
  return String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

export function detectCategory(text) {
  const t = normalizeText(text);
  // Manda la primera palabra de prenda que aparece ("casaca de jean" es casaca, no jean)
  let best = null;
  let bestAt = Infinity;
  let sport = false;
  for (const cat of CLOTHING_CATEGORIES) {
    for (const w of cat.words) {
      const at = t.indexOf(normalizeText(w));
      if (at < 0) continue;
      if (cat.id === "deporte") sport = true;
      if (at < bestAt) { bestAt = at; best = cat.id; }
    }
  }
  // "polo de fútbol", "short deportivo": ropa de deporte
  if (sport && ["camisa", "pantalon", "short", "calcetines"].includes(best)) return "deporte";
  return best || "otro";
}

export function detectColor(text) {
  const t = String(text || "").toLowerCase();
  const c = CLOTHING_COLORS.find(col => col.re.test(t));
  return c ? c.id : "";
}

const NUMBER_WORDS = { un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10 };

const PLURAL_FIXES = { pantalones: "pantalón", marrones: "marrón", azules: "azul", grises: "gris", polares: "polar", tenis: "tenis", lentes: "lentes", jeans: "jean", shorts: "short", "bóxers": "bóxer", boxers: "boxer", leggins: "leggin" };

/** Quita el plural simple ("bóxers negros" → "bóxer negro", "pantalones azules" → "pantalón azul"). */
export function singularize(name) {
  return String(name || "").split(/\s+/).map(w => {
    const low = w.toLowerCase();
    if (PLURAL_FIXES[low]) return PLURAL_FIXES[low];
    if (/[aeiouáéíóú]s$/i.test(w) && w.length > 3) return w.slice(0, -1);
    return w;
  }).join(" ");
}

/**
 * Convierte texto libre en borradores de prendas.
 * "3 bóxers negros, polo blanco y jean azul" → 5 borradores.
 */
export function parseClothingList(text) {
  const parts = String(text || "")
    .split(/\n|,|;|\s+y\s+|\s+e\s+/i)
    .map(s => s.trim().replace(/^[-•*·]\s*/, ""))
    .filter(Boolean);
  const drafts = [];
  for (const part of parts) {
    let qty = 1;
    let rest = part;
    const num = rest.match(/^(\d{1,2})\s*x?\s+(.+)$/i) || rest.match(/^x?(\d{1,2})\s+(.+)$/i);
    const word = rest.match(/^(un|una|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez)\s+(.+)$/i);
    if (num) { qty = Number(num[1]); rest = num[2]; }
    else if (word) { qty = NUMBER_WORDS[word[1].toLowerCase()]; rest = word[2]; }
    const trail = rest.match(/^(.+?)\s*(?:x|×)\s*(\d{1,2})$/i);
    if (trail) { rest = trail[1]; qty = Number(trail[2]); }
    qty = Math.max(1, Math.min(qty, 20));
    const name = qty > 1 ? singularize(rest.trim()) : rest.trim();
    if (!name) continue;
    const category = detectCategory(name);
    const color = detectColor(name);
    for (let i = 0; i < qty; i++) drafts.push({ name, category, color });
  }
  return drafts;
}

// ---- Higiene (aviso de ropa interior y canasta) ----

/**
 * Analiza el estado actual del clóset e historial para evaluar la higiene.
 */
export function analyzeClosetHygiene(items, log, dateKey = getDayKey()) {
  const todayItemIds = new Set(log.filter(l => l.dateKey === dateKey).map(l => l.itemId));
  const yesterdayKey = shiftDayKey(dateKey, -1);
  const yesterdayItemIds = new Set(log.filter(l => l.dateKey === yesterdayKey).map(l => l.itemId));

  const warnings = [];
  const suggestions = [];

  const hasUnderwear = items.some(i => i.category === "boxer");
  const boxerToday = items.find(i => todayItemIds.has(i.id) && i.category === "boxer");
  if (hasUnderwear && !boxerToday) {
    warnings.push("No has registrado cambio de ropa interior (bóxer) el día de hoy.");
  } else if (boxerToday && yesterdayItemIds.has(boxerToday.id)) {
    warnings.push(`Llevas el mismo bóxer (${boxerToday.name}) que ayer.`);
  }

  const cleanItems = items.filter(i => i.status === "limpia" && !todayItemIds.has(i.id));
  const dirtyItems = items.filter(i => i.status === "sucia");
  const wornTodayItems = items.filter(i => todayItemIds.has(i.id) || i.status === "usada_hoy");

  CLOTHING_CATEGORIES.forEach(cat => {
    if (cat.defaultMaxUses === 0) return;
    const inCat = items.filter(i => i.category === cat.id);
    if (!inCat.length) return;
    const cleanInCat = cleanItems.filter(i => i.category === cat.id);
    if (cleanInCat.length === 0) {
      suggestions.push(`⚠️ No te queda nada limpio en ${cat.short.toLowerCase()}. Toca lavar.`);
    } else if (cleanInCat.length === 1 && inCat.length > 2) {
      suggestions.push(`Solo te queda 1 limpio en ${cat.short.toLowerCase()}.`);
    }
  });

  return {
    todayWornCount: wornTodayItems.length,
    cleanCount: cleanItems.length,
    dirtyCount: dirtyItems.length,
    totalCount: items.length,
    hasBoxerToday: !!boxerToday,
    warnings,
    suggestions
  };
}

// ---- Nube ----

/** Lo que se sube a la nube (null si el clóset está vacío y no hay bajas: no pisa la copia de la nube). */
export function closetPayload() {
  const items = readJson(LS_CLOSET_KEY, []);
  const log = readJson(LS_CLOSET_LOG_KEY, []);
  const deleted = loadDeletedMarks();
  if ((!Array.isArray(items) || !items.length) && !Object.keys(deleted).length) return null;
  return { items: Array.isArray(items) ? items : [], log: Array.isArray(log) ? log.slice(-CLOSET_LOG_LIMIT) : [], deleted };
}

/** Las fotos van en otro módulo, para no subirlas cada vez que cambia el estado de una prenda. */
export function closetPhotosPayload() {
  const photos = loadClosetPhotos();
  return Object.keys(photos).length ? photos : null;
}

const stamp = (o) => String(o?.updatedAt || o?.lastWornAt || o?.createdAt || "");

/**
 * Une el clóset de la nube con el local: por prenda gana la versión más reciente;
 * las bajas de cualquiera de los dos lados se respetan; el historial se une por id.
 * @returns {{ items, log, deleted, changed }}
 */
export function mergeCloset(local, cloud) {
  const deleted = { ...(local?.deleted || {}) };
  let changed = false;
  for (const [id, ts] of Object.entries(cloud?.deleted || {})) {
    if (!deleted[id] || String(ts) > String(deleted[id])) { deleted[id] = ts; changed = true; }
  }
  const byId = new Map();
  for (const it of local?.items || []) if (it?.id) byId.set(it.id, it);
  for (const it of cloud?.items || []) {
    if (!it?.id) continue;
    const cur = byId.get(it.id);
    if (!cur || stamp(it) > stamp(cur)) byId.set(it.id, it);
  }
  const items = [];
  for (const it of byId.values()) {
    const del = deleted[it.id];
    if (del && String(del) >= stamp(it)) continue;
    items.push(it);
  }
  const localItems = local?.items || [];
  const sig = (list) => list.map(i => `${i.id}@${stamp(i)}`).sort().join("|");
  if (sig(items) !== sig(localItems)) changed = true;
  const logById = new Map();
  for (const l of local?.log || []) if (l?.id) logById.set(l.id, l);
  const before = logById.size;
  for (const l of cloud?.log || []) if (l?.id && !logById.has(l.id)) logById.set(l.id, l);
  if (logById.size !== before) changed = true;
  const log = Array.from(logById.values())
    .filter(l => !deleted[l.itemId] || items.some(i => i.id === l.itemId))
    .sort((a, b) => String(a.timestamp || a.dateKey).localeCompare(String(b.timestamp || b.dateKey)))
    .slice(-CLOSET_LOG_LIMIT);
  return { items, log, deleted, changed };
}

/** Aplica lo que llegó de la nube. Devuelve true si cambió algo. */
export function mergeClosetFromCloud(cloud) {
  if (!cloud || typeof cloud !== "object") return false;
  const local = { items: readJson(LS_CLOSET_KEY, []), log: readJson(LS_CLOSET_LOG_KEY, []), deleted: loadDeletedMarks() };
  const r = mergeCloset(local, cloud);
  if (!r.changed) return false;
  writeJson(LS_CLOSET_KEY, r.items);
  writeJson(LS_CLOSET_LOG_KEY, r.log);
  writeJson(LS_CLOSET_DELETED_KEY, r.deleted);
  return true;
}

/** Une las fotos de la nube: por prenda gana la más reciente (una foto quitada viaja como data: null). */
export function mergeClosetPhotosFromCloud(cloud) {
  if (!cloud || typeof cloud !== "object") return false;
  const local = loadClosetPhotos();
  const deleted = loadDeletedMarks();
  let changed = false;
  for (const [id, p] of Object.entries(cloud)) {
    if (!p || typeof p !== "object" || deleted[id]) continue;
    if (!local[id] || String(p.updatedAt || "") > String(local[id].updatedAt || "")) { local[id] = p; changed = true; }
  }
  if (changed) writeJson(LS_CLOSET_PHOTOS_KEY, local);
  return changed;
}
