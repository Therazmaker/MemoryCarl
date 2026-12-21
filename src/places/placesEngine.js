/**
 * placesEngine.js — 📍 Mis lugares: lo que la app de widgets ve con la ubicación
 * MemoryCarl
 *
 * La APK mira dónde estás cada ~15 min (y al entrar o salir de un lugar que ya conoce) y,
 * cuando te quedas un rato en un sitio, manda una "visita": dónde, desde y hasta qué hora.
 * Aquí se guardan en Mi Día (agenda), junto con los lugares que le enseñas en el mapa:
 *
 *   spots:  [{ id, name, kind, lat, lng, r, ts, updatedAt, deleted? }]           ← lo que le enseñaste
 *   visits: [{ id: vid, ts: from, from, to|null, lat, lng, acc, spotId?, purchaseId?, movementIds?, dismissed?, updatedAt }]
 *
 * Con eso:
 * - Mi Día sabe solo si estás en casa, en el trabajo o en la calle.
 * - Si estuviste en una tienda donde sueles comprar, queda una compra pendiente en La Canasta,
 *   y al anotarla se vincula a esa visita: tienda, día y hora salen de ahí (aunque la anotes tarde).
 *
 * Lógica pura (sin DOM ni localStorage), se prueba en node.
 */

import { dayKey, uid } from "../agenda/agendaEngine.js";

export const SPOT_KINDS = {
  home: { id: "home", emoji: "🏠", label: "Casa", agenda: "home" },
  work: { id: "work", emoji: "💼", label: "Trabajo", agenda: "work" },
  store: { id: "store", emoji: "🛒", label: "Tienda / mercado", agenda: "out", shop: true },
  food: { id: "food", emoji: "🍽️", label: "Comida", agenda: "out" },
  health: { id: "health", emoji: "💊", label: "Salud / farmacia", agenda: "out" },
  family: { id: "family", emoji: "👪", label: "Familia / amigos", agenda: "out" },
  gym: { id: "gym", emoji: "🏋️", label: "Deporte", agenda: "out" },
  stop: { id: "stop", emoji: "🚌", label: "Paradero / estación", agenda: "out" },
  other: { id: "other", emoji: "📍", label: "Otro", agenda: "out" },
};
export const SPOT_KIND_IDS = Object.keys(SPOT_KINDS);
export const DEFAULT_RADIUS = 80;
const MIN = 60000;
// Para la compra pendiente: estar al menos esto en la tienda (en el Tambo se compra en 2 min)
const SHOP_MIN_MS = 2 * MIN;

const norm = (t) => String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
const pad = (n) => String(n).padStart(2, "0");
export const hmOf = (ts) => { const d = new Date(ts); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };

/** Distancia en metros (haversine). */
export function distM(a, b) {
  const R = 6371000;
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

export const liveSpots = (d) => (d.spots || []).filter((s) => s && !s.deleted && Number.isFinite(s.lat) && Number.isFinite(s.lng));
export const liveVisits = (d) => (d.visits || []).filter((v) => v && !v.deleted && Number.isFinite(v.lat) && Number.isFinite(v.lng));
export const spotKind = (s) => SPOT_KINDS[s?.kind] || SPOT_KINDS.other;

/** El lugar conocido más cercano que contiene el punto (con margen por la precisión del GPS), o null. */
export function matchSpot(pt, spots = [], acc = 0) {
  let best = null;
  let bestD = Infinity;
  for (const s of spots) {
    if (!s || s.deleted) continue;
    const d = distM(pt, s);
    const lim = (Number(s.r) || DEFAULT_RADIUS) + Math.min(Number(acc) || 0, 60) + 20;
    if (d <= lim && d < bestD) { best = s; bestD = d; }
  }
  return best;
}

export const visitSpot = (d, v) => (v?.spotId ? liveSpots(d).find((s) => s.id === v.spotId) : null) || null;
export const visitEnd = (v, now = Date.now()) => (v.to == null ? now : v.to);
export const visitMinutes = (v, now = Date.now()) => Math.max(0, Math.round((visitEnd(v, now) - v.from) / MIN));

/**
 * Una visita que llega de la APK (abierta o cerrada). La misma vid se une: la llegada no cambia
 * y la salida se completa. Devuelve la visita guardada.
 */
export function applyVisit(d, data = {}, now = Date.now()) {
  d.visits = d.visits || [];
  d.places = d.places || [];
  const vid = String(data.vid || "");
  const from = Number(data.from);
  if (!vid || !Number.isFinite(from) || !Number.isFinite(Number(data.lat)) || !Number.isFinite(Number(data.lng))) return null;
  const to = data.to == null ? null : Number(data.to);
  let v = d.visits.find((x) => x && x.id === vid);
  if (!v) {
    v = { id: vid, ts: from, from, to: null, lat: Number(data.lat), lng: Number(data.lng), acc: data.acc ?? null, source: "gps" };
    d.visits.push(v);
  }
  v.from = Math.min(v.from, from);
  v.ts = v.from;
  if (to != null) v.to = Math.max(v.to || 0, to);
  // El centro que manda la APK al cerrar es el más afinado
  v.lat = Number(data.lat);
  v.lng = Number(data.lng);
  if (data.acc != null) v.acc = data.acc;
  const spots = liveSpots(d);
  const known = data.spotId ? spots.find((s) => s.id === data.spotId) : null;
  const sp = known || matchSpot(v, spots, v.acc);
  if (sp) v.spotId = sp.id;
  v.updatedAt = now;
  // Mi Día: dónde estás (casa / trabajo / calle), solo con lugares que le enseñaste
  if (sp) placeFromVisit(d, v, sp, now);
  d.visits.sort((a, b) => (a.ts || 0) - (b.ts || 0));
  return v;
}

/** Anota en Mi Día el lugar de la visita (una sola vez por visita). */
function placeFromVisit(d, v, sp, now) {
  const place = spotKind(sp).agenda;
  if (!place) return;
  if (d.places.some((p) => p && p.vid === v.id)) return;
  // Si ya tocaste ese lugar a mano por esa hora, no se repite
  if (d.places.some((p) => p && !p.deleted && p.place === place && Math.abs(p.ts - v.from) <= 15 * MIN)) return;
  d.places.push({ id: uid("pl"), ts: v.from, place, source: "gps", vid: v.id, updatedAt: now });
  d.places.sort((a, b) => a.ts - b.ts);
}

/** Enseñarle un lugar: se guarda y las visitas viejas que caen ahí pasan a ser de ese lugar. */
export function saveSpot(d, { id, name, kind, lat, lng, r } = {}, now = Date.now()) {
  d.spots = d.spots || [];
  const clean = String(name || "").replace(/\s+/g, " ").trim().slice(0, 60);
  if (!clean || !Number.isFinite(Number(lat)) || !Number.isFinite(Number(lng))) return null;
  let s = id ? d.spots.find((x) => x && x.id === id) : null;
  if (!s) {
    s = { id: uid("sp"), ts: now };
    d.spots.push(s);
  }
  Object.assign(s, {
    name: clean,
    kind: SPOT_KINDS[kind] ? kind : "other",
    lat: Math.round(Number(lat) * 1e6) / 1e6,
    lng: Math.round(Number(lng) * 1e6) / 1e6,
    r: Math.max(30, Math.min(400, Math.round(Number(r) || DEFAULT_RADIUS))),
    updatedAt: now,
  });
  delete s.deleted;
  relabelVisits(d, now);
  return s;
}

export function deleteSpot(d, id, now = Date.now()) {
  const s = (d.spots || []).find((x) => x && x.id === id);
  if (!s) return false;
  s.deleted = true;
  s.updatedAt = now;
  for (const v of d.visits || []) if (v && v.spotId === id) { delete v.spotId; v.updatedAt = now; }
  relabelVisits(d, now);
  return true;
}

/** Vuelve a ver a qué lugar pertenece cada visita (tras enseñar, mover o borrar uno). */
export function relabelVisits(d, now = Date.now()) {
  const spots = liveSpots(d);
  let n = 0;
  for (const v of liveVisits(d)) {
    const sp = matchSpot(v, spots, v.acc);
    const want = sp ? sp.id : undefined;
    if (v.spotId !== want) {
      if (want) v.spotId = want; else delete v.spotId;
      v.updatedAt = now;
      n++;
    }
  }
  return n;
}

/**
 * Sitios donde estuviste y que todavía no tienen nombre, juntando visitas cercanas.
 * @returns {Array<{ key, lat, lng, count, minutes, lastTs, visitIds }>} los más visitados primero
 */
export function unknownPlaces(d, { now = Date.now(), days = 60, radius = 90, minMinutes = 5 } = {}) {
  const since = now - days * 86400000;
  const groups = [];
  for (const v of liveVisits(d)) {
    if (v.spotId || v.from < since) continue;
    const mins = visitMinutes(v, now);
    if (mins < minMinutes) continue;
    let g = groups.find((x) => distM(x, v) <= radius);
    if (!g) { g = { lat: v.lat, lng: v.lng, count: 0, minutes: 0, lastTs: 0, visitIds: [] }; groups.push(g); }
    // Centro: promedio ponderado por visitas
    g.lat = (g.lat * g.count + v.lat) / (g.count + 1);
    g.lng = (g.lng * g.count + v.lng) / (g.count + 1);
    g.count++;
    g.minutes += mins;
    g.lastTs = Math.max(g.lastTs, v.from);
    g.visitIds.push(v.id);
  }
  return groups
    .map((g) => ({ ...g, key: g.visitIds[0] }))
    .sort((a, b) => b.count - a.count || b.minutes - a.minutes);
}

/** Lo que te conoce de cada lugar (veces, tiempo típico, última vez). */
export function spotStats(d, spotId, now = Date.now()) {
  const vs = liveVisits(d).filter((v) => v.spotId === spotId);
  const mins = vs.map((v) => visitMinutes(v, now)).sort((a, b) => a - b);
  return {
    count: vs.length,
    typicalMin: mins.length ? mins[Math.floor(mins.length / 2)] : 0,
    lastTs: vs.length ? Math.max(...vs.map((v) => v.from)) : 0,
  };
}

/** Las visitas de un día (con su lugar), en orden. */
export function visitsOfDay(d, key = dayKey(), now = Date.now()) {
  return liveVisits(d)
    .filter((v) => dayKey(v.from) === key || (v.to != null && dayKey(v.to) === key))
    .map((v) => ({ ...v, spot: visitSpot(d, v), minutes: visitMinutes(v, now) }))
    .sort((a, b) => a.from - b.from);
}

const isShop = (sp) => Boolean(sp && spotKind(sp).shop);

/**
 * 🛒 Compras pendientes: estuviste en una tienda tuya un rato y todavía no anotaste la compra.
 * Las más recientes primero.
 */
export function pendingPurchases(d, { now = Date.now(), days = 5 } = {}) {
  const since = now - days * 86400000;
  return liveVisits(d)
    .filter((v) => !v.purchaseId && !v.dismissed && v.from >= since)
    .map((v) => ({ v, sp: visitSpot(d, v) }))
    .filter(({ v, sp }) => isShop(sp) && visitEnd(v, now) - v.from >= SHOP_MIN_MS)
    .map(({ v, sp }) => ({ ...v, spot: sp, open: v.to == null }))
    .sort((a, b) => b.from - a.from);
}

/** Lo que una visita le pone al formulario de compra: tienda, día y hora (la de salida). */
export function visitPrefill(v, now = Date.now()) {
  if (!v) return null;
  const at = visitEnd(v, now);
  return { visitId: v.id, store: v.spot?.name || "", date: dayKey(at), time: hmOf(at), label: `${spotKind(v.spot).emoji} ${v.spot?.name || "Tienda"} · ${hmOf(v.from)}–${v.to == null ? "ahora" : hmOf(v.to)}` };
}

/**
 * La visita que corresponde a una compra que estás anotando: la elegida, o la de ese día cuya
 * tienda se llama parecido, o la única de ese día.
 */
export function findPurchaseVisit(d, { visitId = "", date = "", store = "", ts = NaN } = {}, now = Date.now()) {
  const pend = pendingPurchases(d, { now, days: 30 });
  if (visitId) return pend.find((v) => v.id === visitId) || null;
  const sameDay = pend.filter((v) => dayKey(visitEnd(v, now)) === date || dayKey(v.from) === date);
  if (!sameDay.length) return null;
  const s = norm(store);
  if (s) {
    const named = sameDay.filter((v) => { const n = norm(v.spot?.name); return n && (n.includes(s) || s.includes(n)); });
    if (named.length === 1) return named[0];
    // Dos visitas a la misma cadena ese día: la más cercana a la hora de la compra, o ninguna
    if (named.length > 1) {
      if (!Number.isFinite(ts)) return null;
      return named.reduce((a, b) => (Math.abs(visitEnd(b, now) - ts) < Math.abs(visitEnd(a, now) - ts) ? b : a));
    }
    // Escribiste otra tienda: no se adivina
    return null;
  }
  return sameDay.length === 1 ? sameDay[0] : null;
}

/** Vincula la compra guardada con su visita. @returns la visita o null */
export function linkPurchase(d, { visitId = "", date = "", store = "", purchaseId = "" } = {}, now = Date.now()) {
  const found = findPurchaseVisit(d, { visitId, date, store }, now);
  if (!found || !purchaseId) return null;
  const v = (d.visits || []).find((x) => x && x.id === found.id);
  v.purchaseId = purchaseId;
  v.updatedAt = now;
  return v;
}

// ---------- 🔗 La compra ya estaba anotada en Finanzas ----------

/** La hora de un movimiento de Finanzas (fecha local "YYYY-MM-DDTHH:MM", ISO con Z, o solo el día). */
export function movementTs(m) {
  const raw = String(m?.date || "");
  if (!raw) return NaN;
  return new Date(/^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T12:00:00` : raw).getTime();
}

const STORE_STOP = new Set(["el", "la", "los", "las", "de", "del", "tienda", "market", "super", "supermercado", "mercado", "minimarket"]);
const storeWords = (t) => norm(t).split(" ").filter((w) => w.length >= 3 && !STORE_STOP.has(w));

/** ¿El texto (tienda o nota del movimiento) nombra esta tienda? "Tambo: pan" ↔ "Tambo Benavides". */
export function storeMatches(spotName, text) {
  const a = storeWords(spotName);
  const b = new Set(storeWords(text));
  return a.length > 0 && a.some((w) => b.has(w));
}

/** Los ids de movimientos que ya están vinculados a alguna visita. */
export function linkedMovementIds(d) {
  const out = new Set();
  for (const v of d?.visits || []) for (const id of (v && v.movementIds) || []) out.add(id);
  return out;
}

/**
 * Gastos ya anotados en Finanzas que pueden ser la compra de una visita: los del mismo día,
 * juntando los productos de una misma compra del chat (misma tienda y hora). Primero los que
 * nombran la tienda, luego los más cercanos a la hora de salida.
 * @returns {Array<{ key, ids, amount, count, label, ts, storeMatch }>}
 */
export function movementsForVisit(v, movements = [], { linked = new Set(), now = Date.now() } = {}) {
  if (!v) return [];
  const end = visitEnd(v, now);
  const days = new Set([dayKey(v.from), dayKey(end)]);
  const spotName = v.spot?.name || "";
  const groups = new Map();
  for (const m of movements) {
    if (!m || !m.id || m.deleted || m.archived || m.type !== "expense" || !(Number(m.amount) > 0)) continue;
    if (linked.has(m.id) || m.weekExcluded) continue;
    const ts = movementTs(m);
    if (!Number.isFinite(ts) || !days.has(dayKey(ts))) continue;
    const key = m.store || (Array.isArray(m.items) && m.items.length) ? `${m.store || ""}|${m.date}|${m.journalId || ""}|${m.sourceListId || ""}` : m.id;
    let g = groups.get(key);
    if (!g) {
      g = { key, ids: [], amount: 0, count: 0, ts, store: m.store || "", names: [], storeMatch: false };
      groups.set(key, g);
    }
    g.ids.push(m.id);
    g.amount = Math.round((g.amount + Number(m.amount)) * 100) / 100;
    g.count++;
    let name = String(m.note || m.category || "").split(" · ")[0].trim();
    if (m.store && name.startsWith(`${m.store}: `)) name = name.slice(m.store.length + 2);
    if (name) g.names.push(name);
    if (storeMatches(spotName, `${m.store || ""} ${m.note || ""}`)) g.storeMatch = true;
  }
  return [...groups.values()]
    .map((g) => {
      const what = g.names.slice(0, 3).join(", ") + (g.names.length > 3 ? ` y ${g.names.length - 3} más` : "");
      return { key: g.key, ids: g.ids, amount: g.amount, count: g.count, ts: g.ts, storeMatch: g.storeMatch, label: `${g.store ? `${g.store}: ` : ""}${what || "Gasto"}` };
    })
    .sort((a, b) => (b.storeMatch - a.storeMatch) || (Math.abs(a.ts - end) - Math.abs(b.ts - end)));
}

/** "Ya la anoté": la visita queda vinculada a esos movimientos y deja de pedir la compra. */
export function linkMovements(d, visitId, ids = [], now = Date.now()) {
  const v = (d.visits || []).find((x) => x && x.id === visitId);
  const list = (ids || []).filter(Boolean);
  if (!v || !list.length) return null;
  v.movementIds = list;
  v.purchaseId = `fin:${list[0]}`;
  v.updatedAt = now;
  return v;
}

/** "No compré nada": la visita deja de pedir la compra. */
export function dismissVisit(d, visitId, now = Date.now()) {
  const v = (d.visits || []).find((x) => x && x.id === visitId);
  if (!v) return false;
  v.dismissed = true;
  v.updatedAt = now;
  return true;
}

/** Para la APK: los lugares que conoces (se vuelven geocercas: entrar y salir a la hora exacta). */
export function spotsForWidget(d, max = 90) {
  return liveSpots(d)
    .slice(-max)
    .map((s) => ({ id: s.id, name: s.name, kind: s.kind, emoji: spotKind(s).emoji, lat: s.lat, lng: s.lng, r: Number(s.r) || DEFAULT_RADIUS, shop: isShop(s) }));
}

/** La última visita que llegó (para mostrar si la ubicación está funcionando). */
export function lastVisit(d) {
  const vs = liveVisits(d);
  return vs.length ? vs.reduce((a, b) => ((b.updatedAt || b.from) > (a.updatedAt || a.from) ? b : a)) : null;
}
