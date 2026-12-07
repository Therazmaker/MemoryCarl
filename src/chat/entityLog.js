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
import { loadPeople, savePeople as savePeopleList, findPerson, upsertPerson, normName, namesOf, findUniqueRoleMentions } from "./peopleDirectory.js";
import { personDebtLine } from "./personDebts.js";
import { applyMentionAction, MENTION_ACTION_PROMPT } from "./personMentions.js";
import { loadMentions, saveMentions, reconcileMergedPeopleInMentions } from "./mentionStore.js";
import { ensurePersonTheme, themeById, themesPromptLine, mergeThemeLists, themesOf } from "./personThemes.js";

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
const MAX_WITH = 4;

/** Otras personas que estuvieron en una entrada (claves "person:…"), limpias y sin la propia. */
export function cleanWithKeys(keys, ownKey = "") {
  const out = [];
  for (const k of Array.isArray(keys) ? keys : []) {
    const key = String(k || "").trim();
    if (!key.startsWith("person:") || key.length < 8 || key === ownKey || out.includes(key)) continue;
    out.push(key);
  }
  return out.slice(0, MAX_WITH);
}

/** ¿La entrada pertenece a la línea de esta entidad (propia o porque estuvo ahí)? */
export function entryTouches(e, entityKey) {
  return !!e && (e.entityKey === entityKey || (Array.isArray(e.withKeys) && e.withKeys.includes(entityKey)));
}
const MAX_ENTITIES_IN_PROMPT = 5;

const isDate = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
const clip = (s, n) => String(s || "").trim().replace(/\s+/g, " ").slice(0, n);
const newId = () => `log_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

/** Quién le hizo (o prometió) a quién. Solo para favores y promesas. */
export const LOG_DIRECTIONS = {
  to_me:   { favor: "te hizo",    promesa: "te prometió",  short: "hacia ti" },
  from_me: { favor: "le hiciste", promesa: "le prometiste", short: "tuyo" },
  mutual:  { favor: "mutuo",      promesa: "mutuo",         short: "mutuo" },
};
const DIRECTION_KINDS = new Set(["favor", "promesa"]);

/** "hacia_mi", "de él", "mutuo"… → to_me | from_me | mutual (o null si no se entiende). */
export function normalizeDirection(v) {
  const k = normName(v).replace(/[\s-]+/g, "_");
  if (!k) return null;
  if (LOG_DIRECTIONS[k]) return k;
  if (/^(hacia_mi|a_mi|para_mi|de_el|de_ella|me_hizo|me_prometio|el|ella)$/.test(k)) return "to_me";
  if (/^(hacia_el|hacia_ella|a_el|a_ella|mia|mio|yo|de_mi|le_hice|le_prometi)$/.test(k)) return "from_me";
  if (/^(mutuo|mutua|ambos|los_dos|reciproco)$/.test(k)) return "mutual";
  return null;
}

/** Suma días a una fecha local YYYY-MM-DD. */
export function addDaysStr(date, days) {
  const d = new Date(`${date}T12:00:00`);
  d.setDate(d.getDate() + Number(days || 0));
  return todayLocalStr(d);
}

/** Días entre dos fechas YYYY-MM-DD (b - a). */
export function daysBetween(a, b) {
  return Math.round((new Date(`${b}T12:00:00`) - new Date(`${a}T12:00:00`)) / 86400000);
}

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
  // ¿Quién más estuvo? Claves directas o nombres de personas que ya están en el directorio
  const withPeople = opts.people || null;
  const fromNames = (Array.isArray(input.with) ? input.with : [])
    .map((n) => findPerson(String(n || ""), withPeople || loadPeople()))
    .filter(Boolean)
    .map((p) => entityKeyOf("person", p.id));
  const withKeys = cleanWithKeys([...(input.withKeys || []), ...fromNames], ent.entityKey);
  // 🔁 Tema que se repite (solo personas): por id o por nombre (se crea si no existe)
  let themeId = "";
  if (ent.entityType === "person") {
    const pid = ent.entityKey.slice(7);
    if (input.themeId) {
      const owner = (withPeople || loadPeople()).find((x) => x.id === pid);
      if (themeById(owner, String(input.themeId))) themeId = String(input.themeId);
    } else if (clip(input.theme, 48).length >= 2) {
      themeId = ensurePersonTheme(pid, { label: input.theme, icon: input.themeIcon || "" })?.theme?.id || "";
    }
  }
  const entry = {
    id: newId(),
    ...ent,
    date,
    ...(isDate(input.date) && !input.dateApprox ? {} : { dateApprox: true }),
    what,
    ...(clip(input.meaning, 280) ? { meaning: clip(input.meaning, 280) } : {}),
    kind,
    ...(LOG_KINDS[kind].open ? { status: "open" } : {}),
    // Fecha para revisar lo abierto: SÍ puede ser futura (a diferencia de "date")
    ...(LOG_KINDS[kind].open && isDate(input.reviewAt) ? { reviewAt: input.reviewAt } : {}),
    ...(DIRECTION_KINDS.has(kind) && normalizeDirection(input.direction) ? { direction: normalizeDirection(input.direction) } : {}),
    ...(withKeys.length ? { withKeys } : {}),
    ...(themeId ? { themeId } : {}),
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
  e.outcome = /^no\b|no.?paso|no se cumplio|no cumplio|incumpl|no ocurrio|falso|equivoq/.test(o) ? "no_paso" : "paso";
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
    if (!LOG_KINDS[e.kind].open) { delete e.status; delete e.outcome; delete e.outcomeNote; delete e.closedAt; delete e.reviewAt; }
    if (!DIRECTION_KINDS.has(e.kind)) delete e.direction;
  }
  if ("reviewAt" in patch) {
    if (LOG_KINDS[e.kind]?.open && isDate(patch.reviewAt)) e.reviewAt = patch.reviewAt;
    else delete e.reviewAt;
  }
  if ("direction" in patch) {
    const d = normalizeDirection(patch.direction);
    if (d && DIRECTION_KINDS.has(e.kind)) e.direction = d;
    else delete e.direction;
  }
  if ("withKeys" in patch) {
    const w = cleanWithKeys(patch.withKeys, e.entityKey);
    if (w.length) e.withKeys = w; else delete e.withKeys;
  }
  if ("themeId" in patch) {
    if (patch.themeId && e.entityType === "person") e.themeId = String(patch.themeId); else delete e.themeId;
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

/**
 * Cuando se renombra a una persona en el directorio, su bitácora toma el nombre nuevo.
 * @returns {number} cuántas entradas cambiaron
 */
export function syncPersonNameInLog(personId, newName) {
  const name = clip(newName, 60);
  if (!personId || name.length < 2) return 0;
  const key = entityKeyOf("person", personId);
  const list = loadLog();
  let changed = 0;
  for (const e of list) {
    if (e.entityKey === key && e.entityName !== name) { e.entityName = name; changed++; }
  }
  if (changed) saveLog(list);
  return changed;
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

/** Entradas de una entidad (también donde estuvo con otra), de la más reciente a la más antigua. */
export function entriesFor(entityKey, list = loadLog()) {
  return list
    .filter((e) => !e.deleted && entryTouches(e, entityKey))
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

const HISTORY_TURNS_FOR_MENTIONS = 4;

/** Personas (por nombre, apodo o rol único) y cosas con bitácora nombradas en un texto, en orden. */
function mentionsIn(text, people, list) {
  const t = ` ${normName(text).replace(/[^a-z0-9ñ]+/g, " ")} `;
  const has = (k) => k && t.includes(` ${k.replace(/[^a-z0-9ñ]+/g, " ").trim()} `);
  const keys = [];
  for (const p of people) if (!p.deleted && namesOf(p).some(has)) keys.push(entityKeyOf("person", p.id));
  for (const p of findUniqueRoleMentions(text, people)) keys.push(entityKeyOf("person", p.id));
  for (const e of list) if (!e.deleted && e.entityType !== "person" && has(normName(e.entityName))) keys.push(e.entityKey);
  return keys;
}

const msgText = (m) => String(m?.content ?? m?.text ?? "").split("---NEURON_ACTIONS---")[0];

/**
 * Entidades con bitácora de las que se está hablando, de la más segura a la menos:
 * 1) nombradas en el mensaje (por nombre, apodo o rol único: "mi jefe" si hay un solo jefe);
 * 2) las que señaló el recepcionista (opts.extraKeys, opts.extraNames, opts.extraText);
 * 3) las nombradas en los últimos mensajes (opts.history), para seguir el hilo cuando el
 *    usuario habla con pronombres ("sí, y ahora me pidió plata").
 * Con solo `text` se comporta como antes.
 */
export function findLoggedMentions(text = "", opts = {}) {
  const people = opts.people || loadPeople();
  const list = opts.list || loadLog();
  const ordered = [...mentionsIn(text, people, list)];

  // 2) Lo que preparó el recepcionista
  for (const k of opts.extraKeys || []) if (typeof k === "string") ordered.push(k);
  for (const name of opts.extraNames || []) {
    const p = findPerson(name, people);
    if (p) { ordered.push(entityKeyOf("person", p.id)); continue; }
    ordered.push(...mentionsIn(name, people, list));
  }
  if (opts.extraText) ordered.push(...mentionsIn(opts.extraText, people, list));

  // 3) Los últimos mensajes (del más reciente al más viejo), sin el turno actual
  const hist = (Array.isArray(opts.history) ? opts.history : []).filter((m) => m && (m.role === "user" || m.role === "assistant"));
  const last = hist[hist.length - 1];
  const prev = last && last.role === "user" && msgText(last).trim() === String(text || "").trim() ? hist.slice(0, -1) : hist;
  for (const m of prev.slice(-HISTORY_TURNS_FOR_MENTIONS).reverse()) ordered.push(...mentionsIn(msgText(m), people, list));

  const withEntries = new Set(list.filter((e) => !e.deleted).flatMap((e) => [e.entityKey, ...(e.withKeys || [])]));
  return [...new Set(ordered)].filter((k) => withEntries.has(k));
}

/** Etiqueta de dirección para una entrada: "te hizo", "le prometiste"… (o ""). */
export function directionLabel(e) {
  return e?.direction && DIRECTION_KINDS.has(e.kind) ? LOG_DIRECTIONS[e.direction]?.[e.kind] || "" : "";
}

/** Estado de la fecha de revisión de algo abierto: { state: "due"|"today"|"soon", label } o null. */
export function reviewStatus(e, today = todayLocalStr()) {
  if (!isOpenEntry(e) || !isDate(e.reviewAt)) return null;
  const d = daysBetween(today, e.reviewAt);
  if (d < 0) return { state: "due", label: `venció hace ${-d} día${d === -1 ? "" : "s"}` };
  if (d === 0) return { state: "today", label: "vence hoy" };
  return { state: "soon", label: d === 1 ? "revisar mañana" : `revisar el ${e.reviewAt}` };
}

function entryLine(e, today, ctx = {}) {
  const meta = LOG_KINDS[e.kind] || LOG_KINDS.hecho;
  const when = `${e.dateApprox ? "~" : ""}${e.date} (${agoLabel(e.date, today)})`;
  const dir = directionLabel(e);
  const nameOf = ctx.nameOf || ((k) => k);
  // Si la entrada es de otra línea, se dice de quién es; si hubo más gente, con quién
  const others = [...(e.entityKey !== ctx.viewKey ? [nameOf(e.entityKey, e.entityName)] : []), ...(e.withKeys || []).filter((k) => k !== ctx.viewKey).map((k) => nameOf(k))].filter(Boolean);
  const withTxt = others.length ? ` [con: ${others.join(", ")}]` : "";
  const theme = e.themeId && ctx.themeLabel ? ctx.themeLabel(e) : "";
  let line = `- ${meta.icon} ${when} · ${meta.label}${dir ? ` [${dir}]` : ""}${theme ? ` [tema: ${theme}]` : ""}${withTxt}: ${e.what}`;
  if (e.meaning) line += ` — Lo que pensaron (interpretación, NO hecho): ${e.meaning}`;
  const rs = reviewStatus(e, today);
  if (isOpenEntry(e)) line += ` [ABIERTO · id ${e.id}${rs ? ` · ${rs.state === "soon" ? `para revisar el ${e.reviewAt}` : rs.label}` : ""}]`;
  else if (e.status === "closed") line += ` [cerrado ${e.closedAt}: ${e.outcome === "no_paso" ? "no pasó" : "sí pasó"}${e.outcomeNote ? ` — ${e.outcomeNote}` : ""}]`;
  return line;
}

/** Última fecha de bitácora por persona: { [personId]: "YYYY-MM-DD" }. */
export function lastActivityByPerson(list = loadLog()) {
  const out = {};
  for (const e of list || []) {
    if (!e || e.deleted) continue;
    for (const k of [e.entityKey, ...(e.withKeys || [])]) {
      if (!String(k || "").startsWith("person:")) continue;
      const id = k.slice(7);
      if (!out[id] || e.date > out[id]) out[id] = e.date;
    }
  }
  return out;
}

/**
 * Bloque del prompt: la línea de tiempo de las personas o cosas que nombra este mensaje.
 * Lo abierto (a vigilar, promesas) va siempre; del resto, lo más reciente.
 */
export function buildEntityLogBlock(userInput = "", opts = {}) {
  const list = (opts.list || loadLog()).filter((e) => !e.deleted);
  const today = opts.today || todayLocalStr();
  const people = opts.people || loadPeople();
  const reception = opts.reception || null;
  const debtOpts = opts.debts || opts.loans ? { debts: opts.debts, loans: opts.loans } : {};
  const debtFor = (person) => { try { return person ? personDebtLine(person, debtOpts) : ""; } catch (_) { return ""; } };
  const personByKey = (k) => people.find((p) => !p.deleted && entityKeyOf("person", p.id) === k) || null;
  const themeLabel = (e) => { const t = themeById(personByKey(e.entityKey), e.themeId); return t ? t.label : ""; };
  const nameOf = (k, fallback = "") => personByKey(k)?.name || fallback || (k.startsWith("person:") ? "" : list.find((e) => e.entityKey === k)?.entityName || "");
  const keys = !list.length ? [] : findLoggedMentions(userInput, {
    people,
    list,
    history: opts.history,
    extraKeys: reception?.entityKeys,
    extraNames: reception?.names,
    extraText: reception?.references,
  }).slice(0, MAX_ENTITIES_IN_PROMPT);
  // Personas nombradas sin bitácora pero con deuda: solo la línea de deuda
  const debtOnly = [...new Set(mentionsIn(userInput, people, list))]
    .filter((k) => k.startsWith("person:") && !keys.includes(k))
    .map((k) => ({ person: personByKey(k) }))
    .map((x) => ({ ...x, line: debtFor(x.person) }))
    .filter((x) => x.line)
    .slice(0, 3);
  if (!keys.length && !debtOnly.length) return "";
  const sections = keys.map((k) => {
    const entries = entriesFor(k, list);
    const open = entries.filter(isOpenEntry);
    const rest = entries.filter((e) => !isOpenEntry(e)).slice(0, Math.max(2, MAX_ENTRIES_IN_PROMPT - open.length));
    const shown = [...open, ...rest].sort((a, b) => b.date.localeCompare(a.date));
    const head = entries.find((e) => e.entityKey === k) || entries[0];
    const isPersonKey = k.startsWith("person:");
    const icon = isPersonKey ? ENTITY_TYPES.person.icon : (ENTITY_TYPES[head.entityType]?.icon || "📦");
    // Para una persona, el nombre de hoy en el directorio (aunque la hayan renombrado)
    const person = isPersonKey ? personByKey(k) : null;
    const name = person?.name || (head.entityKey === k ? head.entityName : k);
    const hidden = entries.length - shown.length;
    const calib = buildCalibrationSummaryLine(calibrationStats(list, { entityKey: k }));
    const debt = debtFor(person);
    let themes = "";
    try { themes = person ? themesPromptLine(person, list, today) : ""; } catch (_) { themes = ""; }
    return `### ${icon} ${name}${hidden > 0 ? ` (${entries.length} entradas; se muestran ${shown.length})` : ""}\n${debt ? `${debt}\n` : ""}${themes ? `${themes}\n` : ""}${calib ? `${calib}\n` : ""}${shown.map((e) => entryLine(e, today, { viewKey: k, nameOf, themeLabel })).join("\n")}`;
  });
  for (const x of debtOnly) sections.push(`### 👤 ${x.person.name}\n${x.line}`);
  if (Array.isArray(opts.usedKeys)) opts.usedKeys.push(...keys);
  return `\n\n## LÍNEA DE TIEMPO DE QUIEN NOMBRA (bitácora: lo que ha pasado, con fecha)
Úsala para dar continuidad: si lo de ahora se conecta con algo de aquí, menciónalo con naturalidad y con su fecha ("en octubre me contaste que…"). Lo marcado como interpretación es lo que el usuario pensó o temió, no algo que pasó: no lo trates como hecho ni alimentes sospechas; ayúdale a ver si lo de ahora lo confirma o no. Si algo ABIERTO ya se cumplió o quedó claro que no, pregúntale y ciérralo con closeLogEntry.${sections.some((x) => x.includes("\nCalibración histórica — ")) ? `
La "Calibración histórica" es un dato objetivo de perspectiva, no un juicio: si la mayoría de sus sospechas (👀) no pasaron, ayúdale a no alimentar la ansiedad; si alguien incumple promesas seguido, ayúdale a verlo con claridad. Sin etiquetar ni juzgar a nadie.` : ""}
${sections.join("\n")}`;
}

// ---------------------------------------------------------------- radar, calibración y cronología

/** Mueve la fecha de revisión de algo abierto a hoy + N días. */
export function snoozeLogEntry(id, days = 7, opts = {}) {
  const list = opts.list || loadLog();
  const e = list.find((x) => x.id === id && !x.deleted);
  if (!e || !isOpenEntry(e)) return null;
  e.reviewAt = addDaysStr(opts.today || todayLocalStr(), days);
  if (!opts.list) saveLog(list);
  return e;
}

/**
 * Todo lo abierto: primero lo vencido (lo más viejo arriba), luego lo que tiene fecha
 * próxima (lo más cercano arriba) y al final lo que no tiene fecha (lo más viejo arriba).
 */
export function listOpenEntries(list = loadLog(), today = todayLocalStr()) {
  const open = list.filter(isOpenEntry);
  const rank = (e) => (isDate(e.reviewAt) ? (e.reviewAt <= today ? 0 : 1) : 2);
  return open.sort((a, b) => rank(a) - rank(b)
    || (rank(a) < 2 ? a.reviewAt.localeCompare(b.reviewAt) : a.date.localeCompare(b.date))
    || String(a.createdAt || "").localeCompare(String(b.createdAt || "")));
}

/** Cuántas sospechas pasaron, cuántas promesas se cumplieron y hacia dónde van los favores. */
export function calibrationStats(list = loadLog(), { entityKey = null } = {}) {
  const entries = list.filter((e) => e && !e.deleted && (!entityKey || e.entityKey === entityKey));
  const st = {
    vigilar: { open: 0, closed: 0, paso: 0, noPaso: 0 },
    promesa: { open: 0, closed: 0, cumplida: 0, incumplida: 0, toMe: { open: 0, cumplida: 0, incumplida: 0 }, fromMe: { open: 0, cumplida: 0, incumplida: 0 } },
    favor: { toMe: 0, fromMe: 0, mutual: 0, unspecified: 0 },
    conflicto: { count: 0 },
    hecho: { count: 0 },
  };
  for (const e of entries) {
    const closed = e.status === "closed";
    const ok = e.outcome !== "no_paso";
    if (e.kind === "vigilar") {
      if (!closed) st.vigilar.open++;
      else { st.vigilar.closed++; if (ok) st.vigilar.paso++; else st.vigilar.noPaso++; }
    } else if (e.kind === "promesa") {
      // En una promesa, "pasó" = se cumplió
      const sub = e.direction === "to_me" ? st.promesa.toMe : e.direction === "from_me" ? st.promesa.fromMe : null;
      if (!closed) { st.promesa.open++; if (sub) sub.open++; }
      else {
        st.promesa.closed++;
        if (ok) { st.promesa.cumplida++; if (sub) sub.cumplida++; }
        else { st.promesa.incumplida++; if (sub) sub.incumplida++; }
      }
    } else if (e.kind === "favor") {
      if (e.direction === "to_me") st.favor.toMe++;
      else if (e.direction === "from_me") st.favor.fromMe++;
      else if (e.direction === "mutual") st.favor.mutual++;
      else st.favor.unspecified++;
    } else if (e.kind === "conflicto") st.conflicto.count++;
    else st.hecho.count++;
  }
  return st;
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** ¿Hay datos suficientes para mostrar cada parte de la calibración? (al menos 2 cerradas o 2 favores con dirección) */
export function calibrationEvidence(stats) {
  return {
    vigilar: (stats?.vigilar?.closed || 0) >= 2,
    promesa: (stats?.promesa?.closed || 0) >= 2,
    favor: ((stats?.favor?.toMe || 0) + (stats?.favor?.fromMe || 0)) >= 2,
  };
}

/** Línea corta y objetiva para Carl, solo con lo que ya tiene evidencia suficiente ("" si nada). */
export function buildCalibrationSummaryLine(stats) {
  if (!stats) return "";
  const ev = calibrationEvidence(stats);
  const parts = [];
  if (ev.vigilar) parts.push(`👀 alertas cerradas: ${plural(stats.vigilar.paso, "pasó", "pasaron")}, ${stats.vigilar.noPaso} no ${stats.vigilar.noPaso === 1 ? "pasó" : "pasaron"}`);
  if (ev.promesa) parts.push(`🗣 promesas cerradas: ${plural(stats.promesa.cumplida, "cumplida", "cumplidas")}, ${stats.promesa.incumplida} no`);
  if (ev.favor) parts.push(`🤝 favores: ${stats.favor.toMe} hacia ti, ${stats.favor.fromMe} tuyos`);
  return parts.length ? `Calibración histórica — ${parts.join(" · ")}` : "";
}

/** Todo lo anotado en un solo hilo (lo más reciente primero), con filtros opcionales. */
export function buildGlobalTimeline({ list = loadLog(), people = loadPeople(), kind = "", entityKey = "", query = "", limit = 80 } = {}) {
  const live = new Map((people || []).filter((p) => !p.deleted).map((p) => [entityKeyOf("person", p.id), p.name]));
  const q = normName(query).trim();
  return list
    .filter((e) => e && !e.deleted && e.date)
    .map((e) => ({ ...e, entityName: (e.entityType === "person" && live.get(e.entityKey)) || e.entityName }))
    .filter((e) => (!kind || e.kind === kind) && (!entityKey || entryTouches(e, entityKey)))
    .filter((e) => !q || normName(`${e.what} ${e.meaning || ""} ${e.outcomeNote || ""} ${e.entityName}`).includes(q))
    .sort((a, b) => b.date.localeCompare(a.date) || String(b.createdAt || "").localeCompare(String(a.createdAt || "")))
    .slice(0, limit);
}

const RADAR_IN_PROMPT = 3;
const RADAR_STALE_DAYS = 30;

/**
 * Lo abierto que ya toca revisar (vencido, o 30+ días abierto sin fecha), que no salió ya
 * en la línea de tiempo de este mensaje. Para que Carl lo tenga presente, sin presionar.
 */
export function buildOpenRadarBlock(opts = {}) {
  const list = (opts.list || loadLog()).filter((e) => !e.deleted);
  const today = opts.today || todayLocalStr();
  const exclude = new Set(opts.excludeKeys || []);
  const people = opts.people || loadPeople();
  const live = new Map(people.filter((p) => !p.deleted).map((p) => [entityKeyOf("person", p.id), p.name]));
  const picked = listOpenEntries(list, today)
    .filter((e) => !exclude.has(e.entityKey))
    .filter((e) => (isDate(e.reviewAt) ? e.reviewAt <= today : daysBetween(e.date, today) >= RADAR_STALE_DAYS))
    .slice(0, RADAR_IN_PROMPT);
  if (!picked.length) return "";
  const lines = picked.map((e) => {
    const meta = LOG_KINDS[e.kind];
    const dir = directionLabel(e);
    const rs = reviewStatus(e, today);
    const name = (e.entityType === "person" && live.get(e.entityKey)) || e.entityName;
    return `- ${meta.icon} ${name} · ${meta.label}${dir ? ` [${dir}]` : ""}: ${e.what} (desde ${e.date}; ${rs ? rs.label : `abierto hace ${daysBetween(e.date, today)} días, sin fecha`}) [id ${e.id}]`;
  });
  return `\n\n## RADAR ABIERTO (promesas y cosas a vigilar por revisar)
No presiones ni sermonees. Como máximo menciona UNA, y solo si surge de forma natural o al empezar una charla tranquila ("por cierto, ¿al final te devolvieron lo de octubre?"). Si el usuario te cuenta qué pasó, ciérrala con closeLogEntry.
${lines.join("\n")}`;
}

/** Instrucciones de las acciones (van en el JSON de acciones, junto a upsertPerson). */
export const ENTITY_LOG_ACTIONS_PROMPT = `
- { "type": "logEvent", "entity": { "type": "person|proyecto|empresa|lugar|cosa", "name": "Nombre exacto" }, "event": { "date": "YYYY-MM-DD o null si no lo dijo", "what": "qué pasó, en una frase (el hecho)", "meaning": "lo que el USUARIO piensa o teme de eso, con sus palabras (opcional; no pongas tu propio juicio)", "kind": "hecho|favor|conflicto|promesa|vigilar", "direction": "to_me|from_me|mutual (opcional, solo favor o promesa: to_me = esa persona se lo hizo o prometió al usuario; from_me = el usuario a ella)", "reviewAt": "YYYY-MM-DD (opcional, solo promesa o vigilar: cuándo conviene revisar si se cumplió; puede ser futura, ej. la fecha que prometieron)", "with": ["Nombre exacto de otra persona del directorio que también estuvo (opcional, máx 4)"], "theme": "solo personas, opcional: el tema de fondo en 2-4 palabras (ej. \"Dinero y responsabilidades\"); si ya aparece en \"Temas que se repiten\" de esa persona, usa ese nombre exacto" } } — cuando el usuario cuente algo que hizo o le pasó con una persona (o con un proyecto, empresa o lugar) que valga la pena recordar después: un favor, un conflicto, una promesa, algo a tener en cuenta. Usa "vigilar" cuando hablen de que eso podría tener consecuencias ("podría usarlo en mi contra"). No anotes charla trivial ni lo que ya está en su línea de tiempo. Dentro de "what" y "meaning" escribe los nombres exactamente como están en el directorio.
- { "type": "closeLogEntry", "id": "log_…", "outcome": "paso|no_paso", "note": "cómo terminó (opcional)" } — cuando algo ABIERTO de la línea de tiempo ya se cumplió o quedó claro que no.${MENTION_ACTION_PROMPT}`;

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
        if (e) done.push({ kind: "log", id: e.id, entityKey: e.entityKey, text: `${e.entityName}: ${e.what}`, icon: LOG_KINDS[e.kind].icon });
      } else if (a?.type === "mention" && a.name && a.what) {
        const m = applyMentionAction(a, opts);
        if (m) done.push(m);
      } else if (a?.type === "closeLogEntry" && a.id) {
        const e = closeLogEntry(a.id, { outcome: a.outcome, note: a.note }, opts);
        if (e) done.push({ kind: "logClosed", id: e.id, entityKey: e.entityKey, text: `${e.entityName}: ${e.what} → ${e.outcome === "no_paso" ? "no pasó" : "sí pasó"}` });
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

/** De dónde viene una memoria sugerida: "diario", "dia" o "memoria". */
export function memorySourceKind(m) {
  if (m?.source === "diario" || String(m?.id || "").startsWith("jr_")) return "diario";
  if (m?.source === "dia" || String(m?.id || "").startsWith("dia_")) return "dia";
  return "memoria";
}

/**
 * Memorias (y entradas del Diario o resúmenes de días) que nombran a una persona o cosa y
 * todavía no están en su línea, para sumarlas con un toque.
 * opts.sources: limitar a ["memoria", "diario", "dia"] (por defecto, todo lo que llegue).
 */
export function suggestFromMemories(entityKey, memories = [], { people = loadPeople(), list = loadLog(), limit = 8, sources = null } = {}) {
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
    .filter((m) => !Array.isArray(sources) || sources.includes(memorySourceKind(m)))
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

/* ─────────── Fusionar personas y pasar cosas a persona ─────────── */

/** Sigue la cadena mergedInto hasta una persona viva (o null). */
function mergedTarget(id, byId) {
  let cur = byId.get(id);
  const seen = new Set();
  while (cur && cur.deleted && cur.mergedInto && !seen.has(cur.id)) {
    seen.add(cur.id);
    cur = byId.get(cur.mergedInto);
  }
  return cur && !cur.deleted ? cur : null;
}

/**
 * Corrige la bitácora para que nada apunte a personas fusionadas (p. ej. después de
 * sincronizar con un dispositivo que fusionó). Puro: no guarda.
 * @returns {{ list: Array, changed: boolean }}
 */
export function reconcileMergedPeopleInLog(list = [], people = []) {
  const byId = new Map((people || []).filter((p) => p?.id).map((p) => [p.id, p]));
  const redirect = (key) => {
    if (!String(key || "").startsWith("person:")) return null;
    const p = byId.get(key.slice(7));
    if (!p || !p.deleted || !p.mergedInto) return null;
    const t = mergedTarget(p.id, byId);
    return t ? t : null;
  };
  let changed = false;
  const now = new Date().toISOString();
  const out = (list || []).map((e) => {
    if (!e || !e.entityKey) return e;
    let touched = false;
    const next = { ...e };
    const t = redirect(e.entityKey);
    if (t) {
      next.entityKey = entityKeyOf("person", t.id);
      next.entityName = t.name;
      next.entityType = "person";
      touched = true;
    }
    if (Array.isArray(e.withKeys) && e.withKeys.length) {
      const w = cleanWithKeys(e.withKeys.map((k) => { const r = redirect(k); return r ? entityKeyOf("person", r.id) : k; }), next.entityKey);
      if (JSON.stringify(w) !== JSON.stringify(e.withKeys)) {
        if (w.length) next.withKeys = w; else delete next.withKeys;
        touched = true;
      }
    }
    if (!touched) return e;
    changed = true;
    next.updatedAt = now;
    return next;
  });
  return { list: out, changed };
}

/**
 * Junta a una persona dentro de otra: su nombre y apodos pasan a ser apodos, sus entradas
 * van a la línea de la otra y se suman vínculos, fechas, nota, círculo y cercanía.
 * La de origen queda borrada con mergedInto (así los otros dispositivos se corrigen al sincronizar).
 * @returns {{ into: object, moved: number }|null}
 */
export function mergePersonInto(fromId, intoId) {
  if (!fromId || !intoId || fromId === intoId) return null;
  const people = loadPeople();
  const from = people.find((p) => p.id === fromId && !p.deleted);
  const into = people.find((p) => p.id === intoId && !p.deleted);
  if (!from || !into) return null;

  const intoNorm = normName(into.name);
  const aliases = [...(into.aliases || [])];
  for (const a of [from.name, ...(from.aliases || [])]) {
    const k = normName(a);
    if (k && k !== intoNorm && !aliases.some((x) => normName(x) === k)) aliases.push(a);
  }
  const links = [...(into.links || [])];
  for (const l of from.links || []) {
    if (l.personId !== into.id && !links.some((x) => x.personId === l.personId)) links.push(l);
  }
  const keyDates = [...(into.keyDates || [])];
  for (const d of from.keyDates || []) {
    if (!keyDates.some((x) => x.date === d.date && normName(x.label) === normName(d.label))) keyDates.push(d);
  }
  const note = [into.note, from.note].filter(Boolean).join(" · ").slice(0, 400);
  // Gustos, lo que Carl sabe y el ritmo de contacto (🎙 entrevista) también se suman
  const likes = [...(into.likes || [])];
  for (const l of from.likes || []) if (!likes.some((x) => normName(x) === normName(l))) likes.push(l);
  const facts = [...(into.facts || [])];
  for (const f of from.facts || []) if (!facts.some((x) => normName(x.text) === normName(f.text))) facts.push(f);
  upsertPerson({
    id: into.id,
    name: into.name,
    relation: into.relation || from.relation || "",
    aliases,
    ...(note ? { note } : {}),
    circle: into.circle || from.circle || "",
    closeness: Math.max(Number(into.closeness) || 0, Number(from.closeness) || 0) || null,
    links: links.slice(0, 8),
    keyDates: keyDates.slice(0, 5),
    source: "user",
  });

  // La de origen se borra y queda apuntando a la otra; los vínculos que la nombraban, también
  const fresh = loadPeople();
  const intoFresh = fresh.find((p) => p.id === into.id);
  let themeRemap = {};
  if (intoFresh) {
    if (likes.length) intoFresh.likes = likes.slice(-12);
    if (facts.length) intoFresh.facts = facts.slice(-30);
    if (intoFresh.cadenceDays == null && from.cadenceDays != null) intoFresh.cadenceDays = from.cadenceDays;
    const sessions = [...(into.interviews || []), ...(from.interviews || [])];
    if (sessions.length) intoFresh.interviews = sessions.slice(-20);
    // 🔁 Temas: se juntan los parecidos
    const mt = mergeThemeLists(themesOf(intoFresh), themesOf(from));
    if (mt.themes.length) intoFresh.themes = mt.themes;
    themeRemap = mt.remap;
  }
  for (const p of fresh) {
    if (p.id === from.id) { p.deleted = true; p.mergedInto = into.id; continue; }
    if (Array.isArray(p.links) && p.links.some((l) => l.personId === from.id)) {
      const seen = new Set();
      p.links = p.links
        .map((l) => (l.personId === from.id ? { ...l, personId: into.id } : l))
        .filter((l) => l.personId !== p.id && !seen.has(l.personId) && seen.add(l.personId));
      if (!p.links.length) delete p.links;
    }
  }
  savePeopleList(fresh);

  const before = loadLog();
  const fromKey = entityKeyOf("person", from.id);
  const moved = before.filter((e) => !e.deleted && e.entityKey === fromKey).length;
  const r = reconcileMergedPeopleInLog(before, loadPeople());
  let logOut = r.changed ? r.list : null;
  if (Object.keys(themeRemap).length) {
    logOut = (logOut || before).map((e) => (e.themeId && themeRemap[e.themeId] ? { ...e, themeId: themeRemap[e.themeId], updatedAt: new Date().toISOString() } : e));
  }
  if (logOut) saveLog(logOut);
  // 💭 Sus menciones también pasan a la persona que queda
  try {
    const mr = reconcileMergedPeopleInMentions(loadMentions(), loadPeople());
    if (mr.changed) saveMentions(mr.list);
  } catch (_e) {}
  return { into: loadPeople().find((p) => p.id === into.id), moved };
}

/**
 * Pasa una "otra línea" (cosa, lugar…) a persona del directorio. Si ya hay una persona con
 * ese nombre, sus entradas se juntan con las de ella.
 * @returns {object|null} la persona
 */
export function convertThingToPerson(entityKey, { name = "", relation = "" } = {}) {
  if (!entityKey || entityKey.startsWith("person:")) return null;
  const list = loadLog();
  const mine = list.filter((e) => e.entityKey === entityKey);
  if (!mine.length) return null;
  const finalName = clip(name, 60) || mine[0].entityName;
  const person = findPerson(finalName) || upsertPerson({ name: finalName, ...(relation ? { relation } : {}), source: "user" });
  if (!person) return null;
  const key = entityKeyOf("person", person.id);
  for (const e of mine) {
    e.entityKey = key;
    e.entityType = "person";
    e.entityName = person.name;
    if (Array.isArray(e.withKeys)) {
      const w = cleanWithKeys(e.withKeys, key);
      if (w.length) e.withKeys = w; else delete e.withKeys;
    }
  }
  saveLog(list);
  return person;
}
