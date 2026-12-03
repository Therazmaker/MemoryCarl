/**
 * entityLog.js — Bitácora de cada persona o cosa (línea de tiempo que se va sumando)
 * MemoryCarl / NeuroChat
 *
 * El directorio de personas dice QUIÉN es alguien; esta bitácora guarda QUÉ HA PASADO
 * con esa persona (o con un proyecto, una empresa, un lugar…), con fecha.
 *
 * Cada entrada separa el hecho ("qué pasó") de la interpretación ("qué pensamos"), para
 * que Carl no trate una sospecha como si fuera un hecho. Las de tipo "vigilar" y
 * "promesa" quedan abiertas hasta que se cierran con un final ("pasó" / "no pasó").
 *
 * Cuando el usuario nombra a alguien, Carl recibe su línea, y siempre lo que sigue abierto.
 */

import { todayLocalStr, stampUpdatedAt } from "./lifeDates.js";
import { markAppStateChanged } from "../services/syncOutbox.js";
import { loadPeople, findPerson, upsertPerson, normName, namesOf } from "./peopleDirectory.js";

export const ENTITY_LOG_KEY = "memorycarl_entity_log_v1";

/** Tipos de entrada. Las "abiertas" se quedan pendientes hasta que se cierran. */
export const LOG_KINDS = {
  hecho:     { label: "Hecho",     icon: "📌", color: "#94a3b8", open: false },
  favor:     { label: "Favor",     icon: "🤝", color: "#34d399", open: false },
  conflicto: { label: "Conflicto", icon: "⚡", color: "#fb7185", open: false },
  promesa:   { label: "Promesa",   icon: "🗣", color: "#60a5fa", open: true },
  vigilar:   { label: "A vigilar", icon: "👀", color: "#fbbf24", open: true },
};

/** Qué puede tener bitácora además de las personas. */
export const ENTITY_TYPES = {
  person:   { label: "Persona",  icon: "👤" },
  proyecto: { label: "Proyecto", icon: "🚀" },
  empresa:  { label: "Empresa",  icon: "🏢" },
  lugar:    { label: "Lugar",    icon: "📍" },
  cosa:     { label: "Otra cosa", icon: "📦" },
};

const MAX_ENTRIES_IN_PROMPT = 6;
const MAX_ENTITIES_IN_PROMPT = 5;

const isDate = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
const clip = (s, n) => String(s || "").trim().replace(/\s+/g, " ").slice(0, n);
const newId = () => `log_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

export function normalizeKind(kind) {
  const k = normName(kind).replace(/^a /, "");
  if (LOG_KINDS[k]) return k;
  if (/vigil|ojo|cuidado|sospech|alerta|cautela/.test(k)) return "vigilar";
  if (/promet|promesa|compromiso/.test(k)) return "promesa";
  if (/favor|ayud|apoy/.test(k)) return "favor";
  if (/conflict|pelea|discus|problema|traicion/.test(k)) return "conflicto";
  return "hecho";
}

export function normalizeEntityType(type) {
  const t = normName(type);
  if (ENTITY_TYPES[t]) return t;
  if (/person|persona|people|amig|familia/.test(t)) return "person";
  if (/proyect|project/.test(t)) return "proyecto";
  if (/empresa|trabajo|compan|negocio|banco|institu/.test(t)) return "empresa";
  if (/lugar|sitio|casa|ciudad/.test(t)) return "lugar";
  return "cosa";
}

export function isOpenEntry(e) {
  return !!e && !e.deleted && !!LOG_KINDS[e.kind]?.open && e.status !== "closed";
}

export function loadLog() {
  try {
    if (typeof localStorage === "undefined") return [];
    const parsed = JSON.parse(localStorage.getItem(ENTITY_LOG_KEY) || "[]");
    return Array.isArray(parsed) ? parsed.filter((e) => e && e.id && e.entityKey) : [];
  } catch (_e) {
    return [];
  }
}

export function saveLog(list) {
  try {
    if (typeof localStorage === "undefined") return;
    stampUpdatedAt(list, loadLog());
    localStorage.setItem(ENTITY_LOG_KEY, JSON.stringify(list));
    markAppStateChanged();
    if (typeof window !== "undefined" && typeof window.neurochatPushToSupabase === "function") {
      window.neurochatPushToSupabase(false);
    }
  } catch (_e) {
    console.warn("[entityLog] No se pudo guardar la bitácora:", _e);
  }
}

/** Clave estable de una entidad: el id de la persona, o tipo + nombre normalizado. */
export function entityKeyOf(type, idOrName) {
  return type === "person" ? `person:${idOrName}` : `${type}:${normName(idOrName)}`;
}

/**
 * Encuentra (o crea, si hace falta) la entidad de una entrada.
 * Las personas se buscan en el directorio por nombre o apodo; si no están, se agregan
 * sin relación (el directorio ya muestra "sin decir quién es").
 * @returns {{ entityType: string, entityKey: string, entityName: string }|null}
 */
export function resolveEntity(entity = {}, opts = {}) {
  const name = clip(entity.name, 60);
  if (!entity.personId && name.length < 2) return null;
  const type = entity.personId ? "person" : normalizeEntityType(entity.type || "person");
  if (type === "person") {
    const people = opts.people || loadPeople();
    let p = entity.personId ? people.find((x) => x.id === entity.personId && !x.deleted) : findPerson(name, people);
    if (!p && opts.createPeople !== false && name) p = upsertPerson({ name, source: opts.source || "carl" });
    if (!p) return null;
    return { entityType: "person", entityKey: entityKeyOf("person", p.id), entityName: p.name };
  }
  // Para las cosas, se respeta el nombre con el que ya se escribió antes
  const key = entityKeyOf(type, name);
  const prev = (opts.list || loadLog()).find((e) => e.entityKey === key && !e.deleted);
  return { entityType: type, entityKey: key, entityName: prev?.entityName || name };
}

/**
 * Agrega una entrada a la bitácora de una persona o cosa.
 * @param {{ entity: { type?: string, name?: string, personId?: string }, date?: string, what: string, meaning?: string, kind?: string, source?: string, sourceMemoryId?: string }} input
 * @returns {object|null} la entrada guardada
 */
export function addLogEntry(input = {}, opts = {}) {
  const what = clip(input.what, 280);
  if (what.length < 3) return null;
  const list = opts.list || loadLog();
  const ent = resolveEntity(input.entity || {}, { ...opts, list, source: input.source });
  if (!ent) return null;
  const today = opts.today || todayLocalStr();
  const date = isDate(input.date) && input.date <= today ? input.date : today;
  const kind = normalizeKind(input.kind);
  // No repetir lo mismo dos veces el mismo día (Carl a veces vuelve a anotarlo)
  const dup = list.find((e) => !e.deleted && e.entityKey === ent.entityKey && e.date === date && normName(e.what) === normName(what));
  if (dup) return dup;
  const entry = {
    id: newId(),
    ...ent,
    date,
    ...(isDate(input.date) ? {} : { dateApprox: true }),
    what,
    ...(clip(input.meaning, 280) ? { meaning: clip(input.meaning, 280) } : {}),
    kind,
    ...(LOG_KINDS[kind].open ? { status: "open" } : {}),
    source: input.source || "user",
    ...(input.sourceMemoryId ? { sourceMemoryId: String(input.sourceMemoryId) } : {}),
    createdAt: new Date().toISOString(),
  };
  list.push(entry);
  if (!opts.list) saveLog(list);
  return entry;
}

/** Cierra una entrada abierta (👀 o 🗣) con lo que terminó pasando. */
export function closeLogEntry(id, { outcome = "", note = "" } = {}, opts = {}) {
  const list = opts.list || loadLog();
  const e = list.find((x) => x.id === id && !x.deleted);
  if (!e) return null;
  const o = normName(outcome);
  e.status = "closed";
  e.outcome = /^no\b|no.?paso|no se cumplio|no ocurrio|falso|equivoq/.test(o) ? "no_paso" : "paso";
  if (clip(note, 200)) e.outcomeNote = clip(note, 200);
  e.closedAt = opts.today || todayLocalStr();
  if (!opts.list) saveLog(list);
  return e;
}

/** Vuelve a abrir una entrada cerrada. */
export function reopenLogEntry(id) {
  const list = loadLog();
  const e = list.find((x) => x.id === id && !x.deleted);
  if (!e || !LOG_KINDS[e.kind]?.open) return null;
  e.status = "open";
  delete e.outcome;
  delete e.outcomeNote;
  delete e.closedAt;
  saveLog(list);
  return e;
}

/** Cambia el texto, la fecha o el tipo de una entrada. */
export function updateLogEntry(id, patch = {}) {
  const list = loadLog();
  const e = list.find((x) => x.id === id && !x.deleted);
  if (!e) return null;
  if (patch.what != null && clip(patch.what, 280).length >= 3) e.what = clip(patch.what, 280);
  if (patch.meaning != null) {
    const m = clip(patch.meaning, 280);
    if (m) e.meaning = m; else delete e.meaning;
  }
  if (isDate(patch.date)) { e.date = patch.date; delete e.dateApprox; }
  if (patch.kind) {
    e.kind = normalizeKind(patch.kind);
    if (LOG_KINDS[e.kind].open && !e.status) e.status = "open";
    if (!LOG_KINDS[e.kind].open) { delete e.status; delete e.outcome; delete e.outcomeNote; delete e.closedAt; }
  }
  e.source = "user";
  saveLog(list);
  return e;
}

/**
 * Cambia el nombre (y el tipo) de una cosa con línea de tiempo. Si ya existe otra con ese
 * nombre, las entradas se juntan en una sola línea.
 * @returns {string|null} la clave nueva
 */
export function renameEntity(entityKey, { name, type } = {}) {
  if (!entityKey || entityKey.startsWith("person:")) return null;
  const clean = clip(name, 60);
  if (clean.length < 2) return null;
  const list = loadLog();
  const mine = list.filter((e) => e.entityKey === entityKey);
  if (!mine.length) return null;
  const newType = type ? normalizeEntityType(type) : mine[0].entityType;
  const newKey = entityKeyOf(newType === "person" ? "cosa" : newType, clean);
  for (const e of mine) {
    e.entityKey = newKey;
    e.entityType = newType === "person" ? "cosa" : newType;
    e.entityName = clean;
  }
  for (const e of list) if (e.entityKey === newKey) e.entityName = clean;
  saveLog(list);
  return newKey;
}

/** Borra una entrada (queda marcada para que la nube no la devuelva). */
export function deleteLogEntry(id) {
  const list = loadLog();
  const e = list.find((x) => x.id === id);
  if (!e || e.deleted) return false;
  e.deleted = true;
  saveLog(list);
  return true;
}

/** Entradas de una entidad, de la más reciente a la más antigua. */
export function entriesFor(entityKey, list = loadLog()) {
  return list
    .filter((e) => !e.deleted && e.entityKey === entityKey)
    .sort((a, b) => b.date.localeCompare(a.date) || String(b.createdAt).localeCompare(String(a.createdAt)));
}

export function personEntries(personId, list = loadLog()) {
  return entriesFor(entityKeyOf("person", personId), list);
}

/** Las cosas (no personas) que tienen bitácora: [{ entityKey, entityType, entityName, entries }]. */
export function listOtherEntities(list = loadLog()) {
  const map = new Map();
  for (const e of list) {
    if (e.deleted || e.entityType === "person") continue;
    if (!map.has(e.entityKey)) map.set(e.entityKey, { entityKey: e.entityKey, entityType: e.entityType, entityName: e.entityName, entries: [] });
    map.get(e.entityKey).entries.push(e);
  }
  return [...map.values()]
    .map((g) => ({ ...g, entries: entriesFor(g.entityKey, g.entries) }))
    .sort((a, b) => b.entries[0].date.localeCompare(a.entries[0].date));
}

/** "hace 3 días", "hace 2 meses"… */
export function agoLabel(date, today = todayLocalStr()) {
  if (!isDate(date)) return "";
  const [y1, m1, d1] = date.split("-").map(Number);
  const [y2, m2, d2] = today.split("-").map(Number);
  const days = Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
  if (days <= 0) return "hoy";
  if (days === 1) return "ayer";
  if (days < 30) return `hace ${days} días`;
  const months = Math.max(1, Math.floor(days / 30.4));
  if (months < 12) return `hace ${months} mes${months === 1 ? "" : "es"}`;
  const years = Math.floor(days / 365);
  return `hace ${years} año${years === 1 ? "" : "s"}`;
}

/** Entidades nombradas en un texto (personas por nombre/apodo, cosas por su nombre). */
export function findLoggedMentions(text = "", { people = loadPeople(), list = loadLog() } = {}) {
  const t = ` ${normName(text).replace(/[^a-z0-9ñ]+/g, " ")} `;
  const has = (k) => k && t.includes(` ${k.replace(/[^a-z0-9ñ]+/g, " ").trim()} `);
  const keys = new Set();
  for (const p of people) if (!p.deleted && namesOf(p).some(has)) keys.add(entityKeyOf("person", p.id));
  for (const e of list) if (!e.deleted && e.entityType !== "person" && has(normName(e.entityName))) keys.add(e.entityKey);
  return [...keys].filter((k) => list.some((e) => !e.deleted && e.entityKey === k));
}

function entryLine(e, today) {
  const meta = LOG_KINDS[e.kind] || LOG_KINDS.hecho;
  const when = `${e.dateApprox ? "~" : ""}${e.date} (${agoLabel(e.date, today)})`;
  let line = `- ${meta.icon} ${when} · ${meta.label}: ${e.what}`;
  if (e.meaning) line += ` — Lo que pensaron (interpretación, NO hecho): ${e.meaning}`;
  if (isOpenEntry(e)) line += ` [ABIERTO · id ${e.id}]`;
  else if (e.status === "closed") line += ` [cerrado ${e.closedAt}: ${e.outcome === "no_paso" ? "no pasó" : "sí pasó"}${e.outcomeNote ? ` — ${e.outcomeNote}` : ""}]`;
  return line;
}

/**
 * Bloque del prompt: la línea de tiempo de las personas o cosas que nombra este mensaje.
 * Lo abierto (a vigilar, promesas) va siempre; del resto, lo más reciente.
 */
export function buildEntityLogBlock(userInput = "", opts = {}) {
  const list = (opts.list || loadLog()).filter((e) => !e.deleted);
  if (!list.length) return "";
  const today = opts.today || todayLocalStr();
  const keys = findLoggedMentions(userInput, { people: opts.people || loadPeople(), list }).slice(0, MAX_ENTITIES_IN_PROMPT);
  if (!keys.length) return "";
  const sections = keys.map((k) => {
    const entries = entriesFor(k, list);
    const open = entries.filter(isOpenEntry);
    const rest = entries.filter((e) => !isOpenEntry(e)).slice(0, Math.max(2, MAX_ENTRIES_IN_PROMPT - open.length));
    const shown = [...open, ...rest].sort((a, b) => b.date.localeCompare(a.date));
    const head = entries[0];
    const icon = ENTITY_TYPES[head.entityType]?.icon || "📦";
    const hidden = entries.length - shown.length;
    return `### ${icon} ${head.entityName}${hidden > 0 ? ` (${entries.length} entradas; se muestran ${shown.length})` : ""}\n${shown.map((e) => entryLine(e, today)).join("\n")}`;
  });
  return `\n\n## LÍNEA DE TIEMPO DE QUIEN NOMBRA (bitácora: lo que ha pasado, con fecha)
Úsala para dar continuidad: si lo de ahora se conecta con algo de aquí, menciónalo con naturalidad y con su fecha ("en octubre me contaste que…"). Lo marcado como interpretación es lo que el usuario pensó o temió, no algo que pasó: no lo trates como hecho ni alimentes sospechas; ayúdale a ver si lo de ahora lo confirma o no. Si algo ABIERTO ya se cumplió o quedó claro que no, pregúntale y ciérralo con closeLogEntry.
${sections.join("\n")}`;
}

/** Instrucciones de las acciones (van en el JSON de acciones, junto a upsertPerson). */
export const ENTITY_LOG_ACTIONS_PROMPT = `
- { "type": "logEvent", "entity": { "type": "person|proyecto|empresa|lugar|cosa", "name": "Nombre exacto" }, "event": { "date": "YYYY-MM-DD o null si no lo dijo", "what": "qué pasó, en una frase (el hecho)", "meaning": "lo que el USUARIO piensa o teme de eso, con sus palabras (opcional; no pongas tu propio juicio)", "kind": "hecho|favor|conflicto|promesa|vigilar" } } — cuando el usuario cuente algo que hizo o le pasó con una persona (o con un proyecto, empresa o lugar) que valga la pena recordar después: un favor, un conflicto, una promesa, algo a tener en cuenta. Usa "vigilar" cuando hablen de que eso podría tener consecuencias ("podría usarlo en mi contra"). No anotes charla trivial ni lo que ya está en su línea de tiempo. Dentro de "what" y "meaning" escribe los nombres exactamente como están en el directorio.
- { "type": "closeLogEntry", "id": "log_…", "outcome": "paso|no_paso", "note": "cómo terminó (opcional)" } — cuando algo ABIERTO de la línea de tiempo ya se cumplió o quedó claro que no.`;

/**
 * Aplica las acciones de bitácora.
 * @returns {Array<{ kind: string, text: string, id: string }>} lo guardado (para avisar y poder deshacer)
 */
export function applyEntityLogActions(actions = [], opts = {}) {
  const done = [];
  for (const a of Array.isArray(actions) ? actions : []) {
    try {
      if (a?.type === "logEvent" && a.entity?.name && a.event?.what) {
        const e = addLogEntry({ entity: a.entity, ...a.event, date: a.event.date || null, source: "carl" }, opts);
        if (e) done.push({ kind: "log", id: e.id, text: `${e.entityName}: ${e.what}`, icon: LOG_KINDS[e.kind].icon });
      } else if (a?.type === "closeLogEntry" && a.id) {
        const e = closeLogEntry(a.id, { outcome: a.outcome, note: a.note }, opts);
        if (e) done.push({ kind: "logClosed", id: e.id, text: `${e.entityName}: ${e.what} → ${e.outcome === "no_paso" ? "no pasó" : "sí pasó"}` });
      }
    } catch (err) {
      console.warn("[entityLog] No se pudo aplicar:", a?.type, err);
    }
  }
  return done;
}

/** Deshace lo que Carl anotó en un mensaje. */
export function undoEntityLogSaves(saved = []) {
  for (const s of saved || []) {
    if (s.kind === "log") deleteLogEntry(s.id);
    else if (s.kind === "logClosed") reopenLogEntry(s.id);
  }
}

/**
 * Memorias que nombran a una persona o cosa y todavía no están en su línea,
 * para sumarlas con un toque.
 */
export function suggestFromMemories(entityKey, memories = [], { people = loadPeople(), list = loadLog(), limit = 8 } = {}) {
  let names = [];
  if (entityKey.startsWith("person:")) {
    const p = people.find((x) => entityKeyOf("person", x.id) === entityKey);
    names = p ? namesOf(p) : [];
  } else {
    const e = list.find((x) => x.entityKey === entityKey);
    names = e ? [normName(e.entityName)] : [];
  }
  names = names.map((n) => n.replace(/[^a-z0-9ñ]+/g, " ").trim()).filter((n) => n.length >= 2);
  if (!names.length) return [];
  const used = new Set(list.filter((e) => e.entityKey === entityKey && e.sourceMemoryId).map((e) => e.sourceMemoryId));
  return (memories || [])
    .filter((m) => m?.id && !used.has(String(m.id)) && !m.deleted)
    .filter((m) => {
      const t = ` ${normName(`${m.title || ""} ${m.text || ""}`).replace(/[^a-z0-9ñ]+/g, " ")} `;
      return names.some((n) => t.includes(` ${n} `));
    })
    .sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")))
    .slice(0, limit);
}

/** Une la bitácora local con la de la nube (por id; gana la más reciente). */
export function mergeLog(local = [], cloud = []) {
  const map = new Map((local || []).filter((e) => e?.id).map((e) => [e.id, e]));
  let changed = false;
  for (const c of cloud || []) {
    if (!c?.id || !c.entityKey) continue;
    const l = map.get(c.id);
    if (!l || String(c.updatedAt || "") > String(l.updatedAt || "")) {
      map.set(c.id, c);
      changed = true;
    }
  }
  return { list: [...map.values()], changed };
}
