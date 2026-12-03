/**
 * carlTools.js — Herramientas con las que Carl busca en la historia del usuario
 * MemoryCarl / NeuroChat
 *
 * Carl (Claude) decide cuándo usarlas. La búsqueda corre en el teléfono (lifeSearch.js),
 * así que solo se paga por el texto que Carl lee de vuelta.
 */

import { searchMemories, readMemory, searchNeurons, memoryTimeline, normalize, terms } from "../memory/lifeSearch.js";

import { moodById } from "../day/journal.js";

export const CARL_TOOL_LIMITS = { maxRounds: 4, maxCallsPerTurn: 8 };

const dateProp = (desc) => ({ type: "string", description: `${desc}: AAAA, AAAA-MM o AAAA-MM-DD. Opcional.` });

export const CARL_TOOLS = [
  {
    name: "buscar_memorias",
    description:
      "Busca en las memorias del usuario: su Diario (las notas que escribe cada día), lo que contó en el chat cada día, los resúmenes de sus días, " +
      "un diario antiguo de 2022-2025 y momentos guardados desde el chat. " +
      "Úsala cuando el usuario mencione algo del pasado, una persona, un lugar o un tema recurrente, pregunte '¿te acuerdas…?', " +
      "o cuando te falte contexto para entender lo que dice. Busca por palabras y, si está disponible, también por significado " +
      "(encuentra 'me mudé a lo de mi viejo' aunque busques 'mudanza papá'); si no encuentras nada, prueba sinónimos o nombres. " +
      "Sin consulta, devuelve las memorias de un rango de fechas.",
    input_schema: {
      type: "object",
      properties: {
        consulta: { type: "string", description: "Palabras a buscar, por ejemplo 'entrevista trabajo' o 'Lucas cumpleaños'." },
        desde: dateProp("Fecha mínima"),
        hasta: dateProp("Fecha máxima"),
        limite: { type: "integer", description: "Cuántas devolver, 1 a 10. Por defecto 6." },
      },
    },
  },
  {
    name: "leer_memoria",
    description: "Lee el texto completo de una memoria encontrada con buscar_memorias, cuando el fragmento no alcanza.",
    input_schema: {
      type: "object",
      properties: { id: { type: "string", description: "El id de la memoria." } },
      required: ["id"],
    },
  },
  {
    name: "leer_dia",
    description:
      "Lee todo lo registrado en una fecha: las entradas completas del Diario, el resumen del día y lo que el usuario escribió en el chat ese día. " +
      "Úsala SIEMPRE que el usuario diga que algo está en un día concreto ('está en el 25', 'lo escribí ayer', 'el lunes te conté'), " +
      "o cuando necesites saber qué pasó en una fecha.",
    input_schema: {
      type: "object",
      properties: { fecha: { type: "string", description: "La fecha: AAAA-MM-DD." } },
      required: ["fecha"],
    },
  },
  {
    name: "buscar_neuronas",
    description:
      "Busca en el grafo de neuronas del usuario (personas, patrones, creencias, hábitos, etapas) y muestra con qué está conectada cada una. " +
      "Úsala para entender quién es alguien o qué patrón se repite.",
    input_schema: {
      type: "object",
      properties: {
        consulta: { type: "string", description: "Nombre o tema, por ejemplo 'hermano' o 'deudas'." },
        limite: { type: "integer", description: "Cuántas devolver, 1 a 10. Por defecto 6." },
      },
      required: ["consulta"],
    },
  },
  {
    name: "linea_de_tiempo",
    description:
      "Mapa de la vida del usuario: cuántas memorias hay por mes o año (de un tema, si se indica), sus etiquetas más repetidas, " +
      "emociones y algunos títulos. Úsala para ver etapas, cuándo empezó o terminó algo y patrones a lo largo del tiempo.",
    input_schema: {
      type: "object",
      properties: {
        tema: { type: "string", description: "Tema a seguir en el tiempo. Opcional." },
        desde: dateProp("Desde"),
        hasta: dateProp("Hasta"),
        agrupar: { type: "string", enum: ["month", "year"], description: "Por mes o por año. Por defecto mes." },
      },
    },
  },
  {
    name: "leer_bitacora",
    description:
      "Lee la bitácora (línea de tiempo) de las personas y cosas del usuario: hechos, favores, conflictos, promesas y cosas a vigilar, con fecha y cómo terminaron. " +
      "Úsala cuando el contexto muestre '(N entradas; se muestran 6)' y necesites el resto, o cuando el usuario pregunte algo transversal " +
      "('¿qué promesas tengo abiertas?', '¿qué conflictos tuve este año?', '¿qué ha pasado con Lucas?').",
    input_schema: {
      type: "object",
      properties: {
        entidad: { type: "string", description: "Nombre o apodo de la persona, proyecto, empresa o lugar. Opcional." },
        tipo: { type: "string", enum: ["hecho", "favor", "conflicto", "promesa", "vigilar"], description: "Solo este tipo de entrada. Opcional." },
        solo_abiertas: { type: "boolean", description: "Solo promesas y cosas a vigilar que siguen abiertas. Opcional." },
        consulta: { type: "string", description: "Palabras a buscar en lo que pasó, la interpretación o el cierre. Opcional." },
        desde: dateProp("Fecha mínima"),
        hasta: dateProp("Fecha máxima"),
        limite: { type: "integer", description: "Cuántas devolver, 1 a 25. Por defecto 12." },
      },
    },
  },
];

const clampInt = (v, lo, hi, def) => {
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : def;
};
const dateOrEmpty = (v) => (/^\d{4}(-\d{2}(-\d{2})?)?$/.test(String(v || "")) ? String(v) : "");

/** Texto corto para mostrar al usuario qué buscó Carl. */
export function describeToolCall(name, input = {}) {
  const range = [input.desde, input.hasta].filter(Boolean).join(" → ");
  switch (name) {
    case "buscar_memorias": return `Buscó en tus memorias${input.consulta ? `: “${input.consulta}”` : ""}${range ? ` (${range})` : ""}`;
    case "leer_memoria": return "Leyó una memoria completa";
    case "leer_dia": return `Leyó tu día ${input.fecha || ""}`.trim();
    case "buscar_neuronas": return `Buscó en tu grafo: “${input.consulta || ""}”`;
    case "leer_bitacora":
      if (input.entidad) return `Revisó la bitácora de “${input.entidad}”${input.solo_abiertas ? " (lo abierto)" : ""}`;
      return input.solo_abiertas ? "Revisó tus bitácoras abiertas" : `Revisó tus bitácoras${input.tipo ? ` (${input.tipo})` : ""}${input.consulta ? `: “${input.consulta}”` : ""}`;
    case "linea_de_tiempo": return `Revisó tu línea de tiempo${input.tema ? `: “${input.tema}”` : ""}${range ? ` (${range})` : ""}`;
    default: return name;
  }
}

const clip = (t, n) => { const s = String(t || "").trim(); return s.length > n ? `${s.slice(0, n)}…` : s; };
const hhmm = (ts) => { try { return new Date(ts).toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" }); } catch (_e) { return ""; } };
const msgText = (m) => String(m?.content ?? m?.text ?? "");
const liveJournal = (d) => (Array.isArray(d?.journal) ? d.journal : []).filter((e) => e && !e.deleted && e.text).sort((a, b) => (a.ts || 0) - (b.ts || 0));
const userChat = (d) => (Array.isArray(d?.rawChat) ? d.rawChat : []).filter((m) => m && m.role === "user" && msgText(m).trim());

/**
 * Los días (Diario, resumen y chat del usuario) como memorias buscables, para que Carl
 * encuentre lo que el usuario escribió en una fecha aunque no lo haya guardado como memoria.
 */
export function dayDocsAsMemories(days = []) {
  const out = [];
  for (const d of Array.isArray(days) ? days : []) {
    if (!d?.date) continue;
    for (const e of liveJournal(d)) {
      out.push({ id: e.id, date: d.date, title: `Diario ${d.date} ${hhmm(e.ts)}`.trim(), text: e.text, tags: [...(e.tags || []), "diario"], linkedNeurons: [], source: "diario" });
    }
    const summary = String(d.summary || "").trim();
    if (summary) {
      out.push({ id: `dia_${d.date}`, date: d.date, title: `Resumen del día ${d.date}`, text: summary, tags: d.dominantThemes || [], linkedNeurons: d.linkedNeurons || [], source: "dia" });
    }
    const chat = userChat(d);
    if (chat.length) {
      out.push({ id: `chat_${d.date}`, date: d.date, title: `Lo que contó en el chat el ${d.date}`, text: chat.map((m) => msgText(m).trim()).join("\n"), tags: [], linkedNeurons: [], source: "chat" });
    }
  }
  return out;
}

/** Todo lo registrado en una fecha, para leer_dia. */
export function readDay(days = [], date, maxChars = 6000) {
  const d = (Array.isArray(days) ? days : []).find((x) => x?.date === date);
  if (!d) return null;
  let budget = maxChars;
  const take = (t, n) => { const s = clip(t, Math.max(0, Math.min(n, budget))); budget -= s.length; return s; };
  const diario = liveJournal(d).map((e) => {
    const mood = moodById(e.mood);
    return { hora: hhmm(e.ts), ...(mood ? { animo: mood.label } : {}), texto: take(e.text, 2000) };
  }).filter((e) => e.texto);
  const resumen = take(d.summary, 1200);
  const chat = userChat(d).map((m) => ({ hora: hhmm(m.ts), texto: take(msgText(m), 800) })).filter((m) => m.texto);
  return {
    fecha: d.date,
    ...(resumen ? { resumen } : {}),
    ...(d.dominantEmotion && d.dominantEmotion !== "neutral" ? { emocion: d.dominantEmotion } : {}),
    ...(d.dominantThemes?.length ? { temas: d.dominantThemes } : {}),
    diario,
    chat_del_usuario: chat,
  };
}

/**
 * Ejecuta una herramienta. data = { memories, neurons, days, entityLog, people }.
 * Devuelve { content: string (JSON para Claude), summary: { label, count, ids } }.
 */
export function runCarlTool(name, input = {}, data = {}) {
  const days = Array.isArray(data.days) ? data.days : [];
  const memories = [...(Array.isArray(data.memories) ? data.memories : []), ...dayDocsAsMemories(days)];
  const neurons = Array.isArray(data.neurons) ? data.neurons : [];
  const label = describeToolCall(name, input);
  try {
    if (name === "buscar_memorias") {
      const res = searchMemories(memories, {
        query: String(input.consulta || ""),
        from: dateOrEmpty(input.desde),
        to: dateOrEmpty(input.hasta),
        limit: clampInt(input.limite, 1, 10, 6),
        semantic: data.semantic instanceof Map ? data.semantic : null,
      }, neurons);
      return {
        content: JSON.stringify(res.length ? { resultados: res } : { resultados: [], nota: "Nada encontrado. Prueba otras palabras, un nombre o quita el filtro de fechas." }),
        summary: { label, count: res.length, ids: res.map((r) => r.id) },
      };
    }
    if (name === "leer_memoria") {
      const m = readMemory(memories, String(input.id || ""));
      return { content: JSON.stringify(m || { error: "No existe una memoria con ese id." }), summary: { label, count: m ? 1 : 0, ids: m ? [m.id] : [] } };
    }
    if (name === "leer_dia") {
      const fecha = /^\d{4}-\d{2}-\d{2}$/.test(String(input.fecha || "")) ? String(input.fecha) : "";
      if (!fecha) return { content: JSON.stringify({ error: "Indica la fecha como AAAA-MM-DD." }), summary: { label, count: 0, ids: [] }, isError: true };
      const day = readDay(days, fecha);
      const empty = !day || (!day.resumen && !day.diario.length && !day.chat_del_usuario.length);
      return {
        content: JSON.stringify(empty ? { fecha, nota: "No hay nada registrado en esa fecha en este teléfono. Prueba el día anterior o siguiente, o buscar_memorias con palabras clave." } : day),
        summary: { label, count: empty ? 0 : day.diario.length + day.chat_del_usuario.length + (day.resumen ? 1 : 0), ids: [] },
      };
    }
    if (name === "buscar_neuronas") {
      const res = searchNeurons(neurons, { query: String(input.consulta || ""), limit: clampInt(input.limite, 1, 10, 6) });
      return { content: JSON.stringify({ resultados: res }), summary: { label, count: res.length, ids: [] } };
    }
    if (name === "leer_bitacora") {
      const res = readEntityLog(input, data);
      const nota = res.entradas.length ? undefined
        : (input.entidad ? "No hay nada en la bitácora de esa persona o cosa con esos filtros. Prueba sin filtros o con otro nombre." : "Nada en la bitácora con esos filtros.");
      return {
        content: JSON.stringify({ ...res, ...(nota ? { nota } : {}) }),
        summary: { label, count: res.entradas.length, ids: [] },
      };
    }
    if (name === "linea_de_tiempo") {
      const res = memoryTimeline(memories, {
        query: String(input.tema || ""),
        from: dateOrEmpty(input.desde),
        to: dateOrEmpty(input.hasta),
        by: input.agrupar === "year" ? "year" : "month",
      });
      const total = res.reduce((s, b) => s + b.count, 0);
      return { content: JSON.stringify({ total, periodos: res.slice(-36) }), summary: { label, count: total, ids: [] } };
    }
    return { content: JSON.stringify({ error: `Herramienta desconocida: ${name}` }), summary: { label, count: 0, ids: [] }, isError: true };
  } catch (err) {
    return { content: JSON.stringify({ error: err?.message || "Error en la búsqueda" }), summary: { label, count: 0, ids: [] }, isError: true };
  }
}

// ---------------------------------------------------------------- bitácora (leer_bitacora)
// Sin importar entityLog.js (que arrastra el almacenamiento del navegador): datos en data.entityLog y data.people.

const OPEN_KINDS = new Set(["promesa", "vigilar"]);
const LOG_KIND_NAMES = new Set(["hecho", "favor", "conflicto", "promesa", "vigilar"]);
const normName = (s = "") => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
const personNames = (p) => [p?.name, ...(p?.aliases || [])].map(normName).filter(Boolean);
const isOpenLog = (e) => OPEN_KINDS.has(e.kind) && e.status !== "closed";

/** Entradas de la bitácora que piden los filtros, con el nombre vivo de cada persona. */
export function readEntityLog(input = {}, data = {}) {
  const people = (Array.isArray(data.people) ? data.people : []).filter((p) => p && !p.deleted);
  const log = (Array.isArray(data.entityLog) ? data.entityLog : []).filter((e) => e && !e.deleted && e.entityKey && e.date);
  const personByKey = new Map(people.map((p) => [`person:${p.id}`, p]));
  const nameOf = (e) => personByKey.get(e.entityKey)?.name || e.entityName || "";

  let list = log;
  const entidad = String(input.entidad || "").trim();
  if (entidad) {
    const n = normName(entidad);
    const person = people.find((p) => personNames(p).includes(n));
    let keys;
    if (person) keys = new Set([`person:${person.id}`]);
    else {
      keys = new Set(log.filter((e) => normName(nameOf(e)) === n).map((e) => e.entityKey));
      if (!keys.size && n.length >= 3) keys = new Set(log.filter((e) => normName(nameOf(e)).includes(n)).map((e) => e.entityKey));
    }
    list = list.filter((e) => keys.has(e.entityKey));
  }
  const tipo = LOG_KIND_NAMES.has(input.tipo) ? input.tipo : "";
  if (tipo) list = list.filter((e) => e.kind === tipo);
  if (input.solo_abiertas === true) list = list.filter(isOpenLog);
  const desde = dateOrEmpty(input.desde);
  const hasta = dateOrEmpty(input.hasta);
  if (desde) list = list.filter((e) => e.date.slice(0, desde.length) >= desde);
  if (hasta) list = list.filter((e) => e.date.slice(0, hasta.length) <= hasta);
  const q = terms(String(input.consulta || ""));
  if (q.length) {
    list = list.filter((e) => {
      const have = new Set(terms(`${e.what || ""} ${e.meaning || ""} ${e.outcomeNote || ""} ${nameOf(e)}`));
      return q.every((t) => have.has(t)) || normalize(`${e.what} ${e.meaning || ""}`).includes(normalize(String(input.consulta)).trim());
    });
  }
  list = [...list].sort((a, b) => b.date.localeCompare(a.date) || String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
  const limit = clampInt(input.limite, 1, 25, 12);
  const entradas = list.slice(0, limit).map((e) => {
    const open = isOpenLog(e);
    return {
      id: e.id,
      entidad: nameOf(e),
      tipo_entidad: e.entityType || "cosa",
      fecha: e.date,
      ...(e.dateApprox ? { fecha_aprox: true } : {}),
      tipo: e.kind,
      hecho: e.what,
      ...(e.meaning ? { interpretacion: `${e.meaning} (interpretación del usuario, NO un hecho)` } : {}),
      ...(OPEN_KINDS.has(e.kind) ? { abierto: open } : {}),
      ...(e.status === "closed" ? { cierre: { resultado: e.outcome === "no_paso" ? "no pasó" : "pasó", ...(e.outcomeNote ? { nota: e.outcomeNote } : {}), fecha_cierre: e.closedAt || null } } : {}),
    };
  });
  return { entradas, total_coincidencias: list.length };
}

/**
 * Como runCarlTool, pero antes pide a Voyage el parecido por significado para
 * buscar_memorias (data.semanticSearch: async (consulta) => Map id → 0..1). Si no hay
 * Voyage o falla, busca solo por palabras.
 */
export async function runCarlToolAsync(name, input = {}, data = {}) {
  if (name === "buscar_memorias" && String(input.consulta || "").trim() && typeof data.semanticSearch === "function") {
    let semantic = null;
    try { semantic = await data.semanticSearch(String(input.consulta)); } catch (_e) { semantic = null; }
    return runCarlTool(name, input, { ...data, semantic });
  }
  return runCarlTool(name, input, data);
}

export const CARL_TOOLS_PROMPT = `

## TU MEMORIA LARGA (herramientas)
Tienes herramientas para buscar en la historia del usuario: buscar_memorias, leer_memoria, leer_dia, buscar_neuronas, linea_de_tiempo y leer_bitacora.
- leer_bitacora lee la línea de tiempo de personas y cosas (favores, conflictos, promesas, cosas a vigilar). Úsala cuando arriba veas "(N entradas; se muestran 6)" y te falte el resto, o cuando pregunte algo transversal ("¿qué promesas tengo abiertas?", "¿qué conflictos tuve este año?"). Lo que trae como "interpretacion" es lo que el usuario pensó o temió, no un hecho.
- buscar_memorias también encuentra lo que el usuario escribió en su Diario y en el chat de cada día.
- Si el usuario dice que algo está registrado en una fecha, usa leer_dia con esa fecha antes de responder. Nunca le digas que no lo tienes sin haber buscado.
- Úsalas cuando lo que dice el usuario toque su pasado, una persona, un patrón o algo que no está en el contexto de arriba. No las uses para charla trivial.
- Busca antes de pedirle que te explique algo que podría estar en sus memorias: la idea es que no tenga que repetirte el contexto.
- Varias búsquedas cortas funcionan mejor que una larga; si no encuentras, prueba sinónimos, el nombre de la persona o un rango de fechas.
- Si la búsqueda por significado está activa, también puedes buscar por la idea ("cuando me sentí solo", "peleas con mi pareja"): cada resultado dice en "por" si coincidió por palabras, por significado o por ambos.
- Las memorias del diario antiguo son PASADO: menciónalas con su fecha ("en marzo de 2024 escribiste…"), no como si pasaran hoy.
- Si ves un patrón que se repite en el tiempo, dilo con ejemplos concretos y fechas, y sin juzgar.
- Después de buscar, responde normalmente y mantén el formato de siempre (incluido el bloque ---NEURON_ACTIONS--- al final).`;
