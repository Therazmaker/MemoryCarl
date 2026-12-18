/**
 * peopleDirectory.js — Directorio fijo de personas (quién es quién)
 * MemoryCarl / NeuroChat
 *
 * Antes, las personas solo llegaban a la IA si su neurona "se activaba" por parecido con el
 * mensaje. Si alguien nuevo aparecía ("Fernanda") la neurona más parecida era otra persona
 * ("Fergis") y la IA las confundía. Este directorio va SIEMPRE en el contexto, con el nombre
 * exacto, quién es para el usuario y sus apodos, y avisa de los nombres que no conoce.
 */

import { stampUpdatedAt, todayLocalStr } from "./lifeDates.js";
import { markAppStateChanged } from "../services/syncOutbox.js";
import { recentMentionsLine } from "./mentionStore.js";
import { chatLogLine } from "./chatLog.js";

export const PEOPLE_KEY = "memorycarl_people_v1";
const MAX_IN_PROMPT = 40;

/** Círculos de la vida del usuario. */
export const PEOPLE_CIRCLES = {
  familia: { label: "Familia", icon: "👨‍👩‍👧" },
  pareja:  { label: "Pareja",  icon: "❤️" },
  amigos:  { label: "Amigos",  icon: "🫂" },
  trabajo: { label: "Trabajo", icon: "💼" },
  salud:   { label: "Salud",   icon: "🩺" },
  otro:    { label: "Otro",    icon: "✨" },
};

/** Cercanía: 3 = núcleo, 2 = frecuente, 1 = lejana. */
export const CLOSENESS_LEVELS = { 3: "Núcleo", 2: "Frecuente", 1: "Lejana" };

const MAX_LINKS = 8;
const MAX_KEY_DATES = 5;

/** Cercanía efectiva (sin dato: 2 si la escribió el usuario, 1 si no). */
export function closenessOf(p) {
  const c = Number(p?.closeness);
  return c === 1 || c === 2 || c === 3 ? c : (p?.source === "user" ? 2 : 1);
}

function cleanCircle(v) {
  const k = String(v || "").trim().toLowerCase();
  return PEOPLE_CIRCLES[k] ? k : "";
}

function cleanCloseness(v) {
  const n = Number(v);
  return n === 1 || n === 2 || n === 3 ? n : null;
}

function cleanLinks(list, selfId) {
  const out = [];
  const seen = new Set();
  for (const l of Array.isArray(list) ? list : []) {
    const personId = String(l?.personId || "").trim();
    if (!personId || personId === selfId || seen.has(personId)) continue;
    seen.add(personId);
    out.push({ personId, label: String(l.label || "").trim().replace(/\s+/g, " ").slice(0, 40) });
  }
  return out.slice(0, MAX_LINKS);
}

const KEY_DATE_RE = /^(?:(\d{4})-)?(\d{2})-(\d{2})$/;

function cleanKeyDates(list) {
  const out = [];
  const seen = new Set();
  for (const d of Array.isArray(list) ? list : []) {
    const date = String(d?.date || "").trim();
    const m = date.match(KEY_DATE_RE);
    if (!m || Number(m[2]) < 1 || Number(m[2]) > 12 || Number(m[3]) < 1 || Number(m[3]) > 31) continue;
    const label = String(d.label || "").trim().replace(/\s+/g, " ").slice(0, 40) || "Fecha";
    const key = `${normName(label)}|${date}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ label, date, repeat: d.repeat === "once" ? "once" : "yearly" });
  }
  return out.slice(0, MAX_KEY_DATES);
}

/** Minúsculas y sin tildes, para comparar nombres. */
export function normName(s = "") {
  return String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}

const cleanAliases = (list, name) => {
  const seen = new Set([normName(name)]);
  const out = [];
  for (const a of Array.isArray(list) ? list : String(list || "").split(",")) {
    const t = String(a || "").trim().slice(0, 40);
    const k = normName(t);
    if (!t || seen.has(k)) continue;
    seen.add(k);
    out.push(t);
  }
  return out.slice(0, 8);
};

export function loadPeople() {
  try {
    if (typeof localStorage === "undefined") return [];
    const parsed = JSON.parse(localStorage.getItem(PEOPLE_KEY) || "[]");
    return Array.isArray(parsed) ? parsed.filter((p) => p && p.id && p.name) : [];
  } catch (_e) {
    return [];
  }
}

export function savePeople(list) {
  try {
    if (typeof localStorage === "undefined") return;
    stampUpdatedAt(list, loadPeople());
    localStorage.setItem(PEOPLE_KEY, JSON.stringify(list));
    markAppStateChanged();
    if (typeof window !== "undefined" && typeof window.neurochatPushToSupabase === "function") {
      window.neurochatPushToSupabase(false);
    }
  } catch (_e) {
    console.warn("[people] No se pudo guardar el directorio:", _e);
  }
}

/** El nombre sin adornos: sin "(esposa)", emojis ni signos ("Fergis ❤️" → "fergis"). */
function bareName(s = "") {
  return normName(String(s || "").replace(/\([^)]*\)|\[[^\]]*\]/g, " ").replace(/[^\p{L}\p{N}\s'-]/gu, " "));
}

/** Todos los nombres con los que se conoce a una persona (nombre + apodos), normalizados. */
export function namesOf(p) {
  const out = [];
  for (const n of [p?.name, ...(p?.aliases || [])]) {
    for (const k of [normName(n), bareName(n)]) if (k && !out.includes(k)) out.push(k);
  }
  return out;
}

/** Primeros nombres de una persona ("Fergis Huamán" → "fergis"), para cuando se la nombra solo así. */
function firstNamesOf(p) {
  const out = [];
  for (const n of [p?.name, ...(p?.aliases || [])]) {
    const first = bareName(n).split(" ")[0];
    if (first && first.length >= 3 && !out.includes(first)) out.push(first);
  }
  return out;
}

/** Personas vivas a las que se puede llamar solo por ese primer nombre. */
function ownersOfFirstName(k, people) {
  if (!k || k.includes(" ")) return [];
  return people.filter((p) => !p.deleted && firstNamesOf(p).includes(k));
}

/**
 * Persona del directorio que se llama así (por nombre o apodo), o null. Si se la nombra solo por
 * su primer nombre ("Fergis" para "Fergis Huamán") también cuenta, mientras nadie más se llame así.
 */
export function findPerson(name, people = loadPeople()) {
  const k = normName(name);
  if (!k) return null;
  const exact = people.find((p) => !p.deleted && namesOf(p).includes(k));
  if (exact) return exact;
  const owners = ownersOfFirstName(bareName(name), people);
  return owners.length === 1 ? owners[0] : null;
}

/**
 * Agrega o actualiza una persona. Lo que el usuario escribió a mano no lo pisa la IA:
 * si la persona la editó el usuario, la IA solo puede sumar apodos.
 * @param {{ name: string, relation?: string, aliases?: string[]|string, note?: string, source?: string, id?: string }} input
 * @returns {object|null}
 */
export function upsertPerson(input = {}, opts = {}) {
  const name = String(input.name || "").trim().replace(/\s+/g, " ").slice(0, 60);
  if (!name || name.length < 2) return null;
  const list = opts.list || loadPeople();
  const source = input.source || "user";
  const byId = input.id ? list.find((p) => p.id === input.id) : null;
  const existing = byId || list.find((p) => !p.deleted && (namesOf(p).includes(normName(name)) || cleanAliases(input.aliases, name).some((a) => namesOf(p).includes(normName(a)))))
    // La IA que anota "Fergis" no crea otra persona si ya está "Fergis Huamán"
    || (source !== "user" ? (() => { const o = ownersOfFirstName(bareName(name), list); return o.length === 1 ? o[0] : null; })() : null);
  const relation = String(input.relation || "").trim().slice(0, 300);
  const note = String(input.note || "").trim().slice(0, 400);

  if (existing) {
    const before = JSON.stringify(existing);
    const userOwned = existing.source === "user" && source !== "user";
    if (byId && source === "user") existing.name = name;
    // Lo que el usuario edita a mano manda, aunque lo deje vacío
    const userEdit = byId && source === "user";
    if (userEdit && "relation" in input) existing.relation = relation;
    else if (relation && (!userOwned || !existing.relation)) existing.relation = relation;
    if (userEdit && "note" in input) { if (note) existing.note = note; else delete existing.note; }
    else if (note && (!userOwned || !existing.note)) existing.note = note;
    // Círculo, cercanía, vínculos y fechas clave: el usuario manda; la IA solo completa lo vacío
    const setOrFill = (field, value, empty) => {
      if (userEdit && field in input) { if (empty(value)) delete existing[field]; else existing[field] = value; }
      else if (!empty(value) && (!userOwned || empty(existing[field]))) existing[field] = value;
    };
    if ("circle" in input) setOrFill("circle", cleanCircle(input.circle), (v) => !v);
    if ("closeness" in input) setOrFill("closeness", cleanCloseness(input.closeness), (v) => v == null);
    if ("links" in input) setOrFill("links", cleanLinks(input.links, existing.id), (v) => !v?.length);
    if ("keyDates" in input) setOrFill("keyDates", cleanKeyDates(input.keyDates), (v) => !v?.length);
    const extra = source === "user" && byId ? cleanAliases(input.aliases, existing.name) : cleanAliases([...(existing.aliases || []), ...cleanAliases(input.aliases, name), ...(normName(name) !== normName(existing.name) ? [name] : [])], existing.name);
    existing.aliases = extra;
    if (source === "user") existing.source = "user";
    delete existing.deleted;
    if (JSON.stringify(existing) !== before && !opts.list) savePeople(list);
    return existing;
  }

  const person = {
    id: input.id || `person_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    name,
    relation,
    aliases: cleanAliases(input.aliases, name),
    ...(note ? { note } : {}),
    source,
    createdAt: new Date().toISOString(),
  };
  if (cleanCircle(input.circle)) person.circle = cleanCircle(input.circle);
  if (cleanCloseness(input.closeness)) person.closeness = cleanCloseness(input.closeness);
  const links = cleanLinks(input.links, person.id);
  if (links.length) person.links = links;
  const keyDates = cleanKeyDates(input.keyDates);
  if (keyDates.length) person.keyDates = keyDates;
  list.push(person);
  if (!opts.list) savePeople(list);
  return person;
}

/** Quita a una persona del directorio (queda marcada para que la nube no la devuelva). */
export function deletePerson(id) {
  const list = loadPeople();
  const p = list.find((x) => x.id === id);
  if (!p) return false;
  p.deleted = true;
  savePeople(list);
  return true;
}

const HONORIFICS = /^(señora|senora|sra\.?|señor|senor|sr\.?|don|doña|dona|tía|tia|tío|tio|mi)\s+/i;

/** Nombre propio al inicio del concepto de una neurona de persona ("Lucas: amigo" → "Lucas"). */
export function personNameFromNeuron(n) {
  const concept = String(n?.core?.concept || "").trim();
  if (!concept) return "";
  const head = concept.split(/\s*(?::|\(|—|–|\s-\s|,)\s*/)[0].replace(HONORIFICS, "").trim();
  if (!head || !/^\p{Lu}/u.test(head)) return "";
  const words = head.split(/\s+/);
  if (words.length > 3 || head.length < 3) return "";
  if (head === concept && words.length > 2) return "";
  return head;
}

const isPersonNeuron = (n) => ["person", "relationship"].includes(n?.type) || n?.meta?.manualCategory === "people";

/**
 * Suma al directorio las personas que ya existen como neuronas (para no empezar de cero).
 * No cambia a las que ya están.
 * @returns {number} cuántas se agregaron
 */
export function seedPeopleFromNeurons(neurons = [], opts = {}) {
  const list = opts.list || loadPeople();
  let added = 0;
  for (const n of neurons || []) {
    if (!n || n.deleted || n.feedbackStats?.removed || !isPersonNeuron(n)) continue;
    const name = personNameFromNeuron(n);
    if (!name || findPerson(name, list) || list.some((p) => p.deleted && namesOf(p).includes(normName(name)))) continue;
    const summary = String(n.core?.summary || "").split(/(?<=[.!?])\s/)[0].trim();
    const afterColon = String(n.core?.concept || "").split(":").slice(1).join(":").trim();
    upsertPerson({ name, relation: (afterColon || summary).slice(0, 120), aliases: n.meta?.aliases || [], source: "neurona" }, { list });
    added++;
  }
  if (added && !opts.list) savePeople(list);
  return added;
}

// Palabras que van con mayúscula sin ser nombres de persona
const NOT_NAMES = new Set(`hoy ayer manana tarde noche que pero hola y o me mi mis yo tu tus el la los las un una unos unas ya no si bueno oye ok okay carl gracias creo estoy estaba tengo tenia fue fui es era eso esto ese esa este esta esos esas aqui alla ahi como cuando donde porque por para con sin sobre entre desde hasta lunes martes miercoles jueves viernes sabado domingo enero febrero marzo abril mayo junio julio agosto septiembre setiembre octubre noviembre diciembre dios lima peru navidad ano nuevo semana mes dia vamos voy vas va van hay hice hizo tambien entonces bien mal mucho poco todo nada algo alguien nadie claro listo vale jaja jajaja ah eh uy ufff dale chevere pucha mira sabes tipo osea igual luego despues antes recien apenas siempre nunca casi mama papa hermano hermana hijo hija abuela abuelo tia tio primo prima amigo amiga jefe jefa doctor doctora whatsapp instagram facebook google youtube netflix spotify chatgpt gemini claude ia app gym ok neurochat canasta tdha finanzas`.split(/\s+/));

const levenshtein = (a, b) => {
  if (a === b) return 0;
  const dp = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length];
};

/** Dos nombres distintos que se pueden confundir: empiezan igual o difieren en pocas letras. */
export function looksAlike(a, b) {
  const x = normName(a);
  const y = normName(b);
  if (!x || !y || x === y) return false;
  if (x.length >= 3 && y.length >= 3 && x.slice(0, 3) === y.slice(0, 3)) return true;
  return Math.min(x.length, y.length) >= 4 && levenshtein(x, y) <= 2;
}

/**
 * Personas nombradas en un texto: las conocidas, los nombres que no están en el directorio
 * y los que se parecen a alguien conocido sin ser esa persona.
 * @returns {{ known: object[], unknown: string[], lookalikes: Array<{ said: string, person: object }> }}
 */
export function findMentions(text = "", people = loadPeople()) {
  const live = people.filter((p) => !p.deleted);
  const known = [];
  const unknown = [];
  const lookalikes = [];
  const t = normName(text);
  const said = (k) => new RegExp(`(^|[^a-z0-9])${k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9]|$)`).test(t);
  for (const p of live) {
    // Por nombre/apodo, o solo por el primer nombre si nadie más se llama así
    if (namesOf(p).some(said) || firstNamesOf(p).some((k) => ownersOfFirstName(k, live).length === 1 && said(k))) known.push(p);
  }
  const words = String(text || "").match(/(^|[\s,;:¿¡("'])(\p{Lu}[\p{Ll}]{2,})(?=$|[\s,;:.!?)"'])/gu) || [];
  const sentenceStart = (idx) => idx === 0 || /[.!?¿¡\n]\s*$/.test(String(text).slice(0, idx));
  let cursor = 0;
  const seen = new Set();
  for (const raw of words) {
    const word = raw.replace(/^[\s,;:¿¡("']+/, "");
    const idx = String(text).indexOf(word, cursor);
    cursor = idx + word.length;
    const k = normName(word);
    if (seen.has(k) || NOT_NAMES.has(k)) continue;
    seen.add(k);
    if (live.some((p) => namesOf(p).includes(k)) || ownersOfFirstName(k, live).length) continue;
    const alike = live.find((p) => namesOf(p).some((n) => looksAlike(n, k)));
    if (alike) {
      lookalikes.push({ said: word, person: alike });
      unknown.push(word);
    } else if (!sentenceStart(idx)) {
      unknown.push(word);
    }
  }
  return { known, unknown, lookalikes };
}

// Roles que se nombran sin decir el nombre ("mi jefe", "mi mamá"). Cada uno lista las palabras
// de la relación que cuentan como ese rol (sin tildes).
const ROLE_GROUPS = {
  pareja: ["pareja", "esposa", "esposo", "novia", "novio"],
  esposa: ["esposa", "pareja"],
  esposo: ["esposo", "pareja"],
  novia: ["novia", "pareja"],
  novio: ["novio", "pareja"],
  mama: ["mama", "madre"],
  papa: ["papa", "padre"],
  jefe: ["jefe", "jefa"],
  jefa: ["jefa", "jefe"],
  hermano: ["hermano"],
  hermana: ["hermana"],
  hijo: ["hijo"],
  hija: ["hija"],
  abuela: ["abuela"],
  abuelo: ["abuelo"],
  psicologa: ["psicologa", "psicologo", "terapeuta"],
  psicologo: ["psicologo", "psicologa", "terapeuta"],
  terapeuta: ["terapeuta", "psicologa", "psicologo"],
};
const ROLE_RE = new RegExp(`(?:^|[^a-z0-9])(?:mi|tu|su|el|la|al|del)\\s+(${Object.keys(ROLE_GROUPS).join("|")})(?=[^a-z0-9]|$)`, "g");

/** Las palabras que dicen QUÉ es la persona: la relación antes de " de …" ("hermana de mi mamá" → hermana). */
function relationHeadWords(relation = "") {
  const raw = String(relation || "");
  // "mamá de Lucas" es la mamá de otro: no es "mi mamá"
  if (/\bdel?\s+\p{Lu}/u.test(raw)) return [];
  const head = normName(raw).split(/,|;|\(|—|–|\s-\s|\s(?:de|del)\s/)[0].replace(/^(mi|su)\s+/, "");
  return head.split(/[^a-z0-9]+/).filter(Boolean);
}

/**
 * Personas nombradas por su rol ("mi jefe", "mi pareja"). Solo resuelve cuando EXACTAMENTE una
 * persona del directorio tiene ese rol: con dos hermanos, "mi hermano" no se adivina.
 * @returns {object[]} personas (sin repetir)
 */
export function findUniqueRoleMentions(text = "", people = loadPeople()) {
  const t = normName(text);
  const live = (people || []).filter((p) => p && !p.deleted && p.relation);
  const out = [];
  const seenRoles = new Set();
  for (const m of t.matchAll(ROLE_RE)) {
    const role = m[1];
    if (seenRoles.has(role)) continue;
    seenRoles.add(role);
    const words = ROLE_GROUPS[role];
    const matches = live.filter((p) => relationHeadWords(p.relation).some((w) => words.includes(w)));
    if (matches.length === 1 && !out.includes(matches[0])) out.push(matches[0]);
  }
  return out;
}

const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const MONTHS_SHORT = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

/**
 * Cumpleaños, aniversarios y otras fechas clave de los próximos días (0 = hoy).
 * Cruza el fin de año y lleva el 29 de febrero al 28 en años no bisiestos.
 * @returns {Array<{ person, label, date: string, inDays: number, years?: number }>}
 */
export function upcomingKeyDates(people = loadPeople(), today = todayLocalStr(), daysAhead = 7) {
  const [ty, tm, td] = today.split("-").map(Number);
  const t0 = Date.UTC(ty, tm - 1, td);
  const out = [];
  for (const p of people || []) {
    if (!p || p.deleted) continue;
    for (const k of p.keyDates || []) {
      const m = String(k.date || "").match(KEY_DATE_RE);
      if (!m) continue;
      const year0 = m[1] ? Number(m[1]) : null;
      const month = Number(m[2]);
      const day = Number(m[3]);
      const candidates = k.repeat === "once" ? (year0 ? [year0] : [ty]) : [ty, ty + 1];
      for (const y of candidates) {
        const d = month === 2 && day === 29 && !isLeap(y) ? 28 : day;
        const inDays = Math.round((Date.UTC(y, month - 1, d) - t0) / 86400000);
        if (inDays < 0 || inDays > daysAhead) continue;
        const date = `${y}-${String(month).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
        const years = k.repeat !== "once" && year0 && y - year0 > 0 ? y - year0 : undefined;
        out.push({ person: p, label: k.label, date, inDays, ...(years ? { years } : {}) });
        break;
      }
    }
  }
  return out.sort((a, b) => a.inDays - b.inDays || a.person.name.localeCompare(b.person.name));
}

/** "hoy", "mañana", "en 3 días (6 dic)" */
export function inDaysLabel(item) {
  const [, m, d] = item.date.split("-").map(Number);
  const when = item.inDays === 0 ? "hoy" : item.inDays === 1 ? "mañana" : `en ${item.inDays} días`;
  return `${when} (${d} ${MONTHS_SHORT[m - 1]})`;
}

/** Sub-bloque del prompt con las fechas de la semana. */
function upcomingDatesBlock(people, today) {
  const up = upcomingKeyDates(people, today, 7);
  if (!up.length) return "";
  return `\n### Próximas fechas (7 días)\n${up.map((u) => `- ${u.label} de ${u.person.name}${u.years ? ` (${u.years} años)` : ""}: ${inDaysLabel(u)}`).join("\n")}`;
}

/** Una línea del directorio: nombre, apodos, relación, círculo, vínculos y nota. */
function directoryLine(p, byId) {
  const circle = p.circle && p.circle !== "otro" && PEOPLE_CIRCLES[p.circle] ? ` [${PEOPLE_CIRCLES[p.circle].label.toLowerCase()}]` : "";
  const links = (p.links || []).map((l) => ({ ...l, other: byId.get(l.personId) })).filter((l) => l.other);
  const linkTxt = links.length ? ` [${links.map((l) => `${l.label || "vínculo"} de: ${l.other.name}`).join("; ")}]` : "";
  const likes = (p.likes || []).length ? ` (le gusta: ${p.likes.slice(0, 4).join(", ")})` : "";
  return `- ${p.name}${p.aliases?.length ? ` (también le dice: ${p.aliases.join(", ")})` : ""}${p.relation ? ` — ${p.relation}` : ""}${circle}${linkTxt}${p.note ? `. ${p.note}` : ""}${likes}`;
}

/** Lo que el usuario le contó a Carl de alguien (🎙 entrevista), en una línea (o ""). */
export function knownAboutLine(p, { maxFacts = 6 } = {}) {
  if (!p) return "";
  const bits = [];
  const facts = (p.facts || []).slice(-maxFacts).map((f) => f.text).filter(Boolean);
  if (facts.length) bits.push(facts.join("; "));
  if ((p.likes || []).length) bits.push(`le gusta: ${p.likes.slice(0, 6).join(", ")}`);
  return bits.length ? `- Lo que sabes de ${p.name}: ${bits.join(". ")}.` : "";
}

/**
 * Orden del directorio antes de cortar en 40: más cercanas, con actividad reciente en la
 * bitácora, las que escribió el usuario y por nombre. (opts.mentionedFirst: las nombradas antes)
 */
function orderPeople(people, { mentioned = null, lastActivityByPersonId = null } = {}) {
  const act = (p) => (lastActivityByPersonId && (lastActivityByPersonId[p.id] || (lastActivityByPersonId.get && lastActivityByPersonId.get(p.id)))) || "";
  return [...people].sort((a, b) =>
    (mentioned ? mentioned.has(b.id) - mentioned.has(a.id) : 0)
    || closenessOf(b) - closenessOf(a)
    || String(act(b)).localeCompare(String(act(a)))
    || (b.source === "user") - (a.source === "user")
    || a.name.localeCompare(b.name));
}

/**
 * Bloque del prompt: el directorio completo y, para este mensaje, a quién nombra y qué
 * nombres no conoce.
 */
export function buildPeopleBlock(userInput = "", opts = {}) {
  const people = (opts.people || loadPeople()).filter((p) => !p.deleted);
  const m = findMentions(userInput, people);
  if (!people.length && !m.unknown.length) return "";
  const mentioned = new Set(m.known.map((p) => p.id));
  const byId = new Map(people.map((p) => [p.id, p]));
  const ordered = orderPeople(people, { mentioned, lastActivityByPersonId: opts.lastActivityByPersonId });
  const lines = ordered.slice(0, MAX_IN_PROMPT).map((p) => directoryLine(p, byId));
  let out = `\n\n## PERSONAS DE SU VIDA (directorio fijo: quién es quién)\nEscribe cada nombre EXACTAMENTE como aparece aquí. Nunca cambies un nombre por otro parecido ni inventes apodos. Alguien que no está en esta lista es otra persona: no la mezcles con nadie.${lines.length ? `\n${lines.join("\n")}` : "\n(todavía vacío)"}`;
  out += upcomingDatesBlock(people, opts.today || todayLocalStr());
  const notes = [];
  if (m.known.length) notes.push(`- Nombra a: ${m.known.map((p) => `${p.name}${p.relation ? ` (${p.relation})` : ""}`).join("; ")}.`);
  for (const p of m.known.slice(0, 4)) {
    const k = knownAboutLine(p);
    if (k) notes.push(k);
    let ml = "";
    try { ml = recentMentionsLine(p, { today: opts.today || todayLocalStr() }); } catch (_e) { ml = ""; }
    if (ml) notes.push(ml);
    // ⌨️ Lo último que hablaron por chat (del Teclado Carl)
    let cl = "";
    try { cl = chatLogLine(p, { max: 6 }); } catch (_e) { cl = ""; }
    if (cl) notes.push(cl);
  }
  for (const l of m.lookalikes) notes.push(`- "${l.said}" NO es ${l.person.name}: son nombres distintos aunque se parezcan. Llámala/llámalo "${l.said}".`);
  const plainUnknown = m.unknown.filter((u) => !m.lookalikes.some((l) => l.said === u));
  if (plainUnknown.length) notes.push(`- Nombres que no están en el directorio: ${plainUnknown.map((u) => `"${u}"`).join(", ")}. Si es una persona y no sabes quién es, pregúntale de forma natural (y cuando te lo diga, guárdala con upsertPerson).`);
  if (m.lookalikes.length && !plainUnknown.length) notes.push("- Si no sabes quién es, pregúntale de forma natural (y cuando te lo diga, guárdala con upsertPerson).");
  if (notes.length) out += `\n### En este mensaje\n${notes.join("\n")}`;
  return out;
}

/**
 * El mismo bloque, partido en dos para el caché del prompt de Claude:
 * - fixed: el directorio, en un orden que NO depende del mensaje (cambia solo si cambia el directorio).
 * - dynamic: "En este mensaje" (a quién nombra, nombres que no conoce).
 * @returns {{ fixed: string, dynamic: string }}
 */
export function buildPeopleBlockParts(userInput = "", opts = {}) {
  const people = (opts.people || loadPeople()).filter((p) => !p.deleted);
  const m = findMentions(userInput, people);
  // Sin "nombradas primero": así este bloque no cambia con cada mensaje (caché)
  const byId = new Map(people.map((p) => [p.id, p]));
  const ordered = orderPeople(people, { lastActivityByPersonId: opts.lastActivityByPersonId });
  const lines = ordered.slice(0, MAX_IN_PROMPT).map((p) => directoryLine(p, byId));
  const fixed = people.length
    ? `\n\n## PERSONAS DE SU VIDA (directorio fijo: quién es quién)\nEscribe cada nombre EXACTAMENTE como aparece aquí. Nunca cambies un nombre por otro parecido ni inventes apodos. Alguien que no está en esta lista es otra persona: no la mezcles con nadie.\n${lines.join("\n")}${upcomingDatesBlock(people, opts.today || todayLocalStr())}`
    : "";
  const notes = [];
  if (m.known.length) notes.push(`- Nombra a: ${m.known.map((p) => `${p.name}${p.relation ? ` (${p.relation})` : ""}`).join("; ")}.`);
  for (const p of m.known.slice(0, 4)) {
    const k = knownAboutLine(p);
    if (k) notes.push(k);
    let ml = "";
    try { ml = recentMentionsLine(p, { today: opts.today || todayLocalStr() }); } catch (_e) { ml = ""; }
    if (ml) notes.push(ml);
    // ⌨️ Lo último que hablaron por chat (del Teclado Carl)
    let cl = "";
    try { cl = chatLogLine(p, { max: 6 }); } catch (_e) { cl = ""; }
    if (cl) notes.push(cl);
  }
  const byRole = findUniqueRoleMentions(userInput, people).filter((p) => !m.known.includes(p));
  if (byRole.length) notes.push(`- Por su rol se refiere a: ${byRole.map((p) => `${p.name} (${p.relation})`).join("; ")}.`);
  for (const l of m.lookalikes) notes.push(`- "${l.said}" NO es ${l.person.name}: son nombres distintos aunque se parezcan. Llámala/llámalo "${l.said}".`);
  const plainUnknown = m.unknown.filter((u) => !m.lookalikes.some((l) => l.said === u));
  if (plainUnknown.length) notes.push(`- Nombres que no están en el directorio: ${plainUnknown.map((u) => `"${u}"`).join(", ")}. Si es una persona y no sabes quién es, pregúntale de forma natural (y cuando te lo diga, guárdala con upsertPerson).`);
  if (m.lookalikes.length && !plainUnknown.length) notes.push("- Si no sabes quién es, pregúntale de forma natural (y cuando te lo diga, guárdala con upsertPerson).");
  const dynamic = notes.length ? `\n\n## PERSONAS — En este mensaje${people.length ? "" : " (el directorio está vacío)"}\n${notes.join("\n")}` : "";
  return { fixed, dynamic };
}

/** Une el directorio local con el de la nube (por id; gana el más reciente). */
export function mergePeople(local = [], cloud = []) {
  const map = new Map((local || []).filter((p) => p?.id).map((p) => [p.id, p]));
  let changed = false;
  for (const c of cloud || []) {
    if (!c?.id) continue;
    const l = map.get(c.id);
    if (!l || String(c.updatedAt || "") > String(l.updatedAt || "")) {
      map.set(c.id, c);
      changed = true;
    }
  }
  return { list: [...map.values()], changed };
}
