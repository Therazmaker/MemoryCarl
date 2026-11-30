/**
 * tdhaCheck.js — ⚡ "¿Cómo estoy ahora?": chequeo rápido en el momento
 * MemoryCarl · NeuroChat › TDHA
 *
 * Unas 6 preguntas de un toque sobre el cuerpo y la conducta de AHORA (no "¿cómo te sientes?",
 * porque eso cuesta notarlo). Cada respuesta pesa 0, 1 o 2; con el total se estima
 * 🟢 regulado · 🟡 a medias · 🔴 desregulado, al instante y sin IA.
 * Las preguntas rotan (primero las que no salen hace más tiempo) y se suman las señales de
 * alerta que la persona confirmó en los tests 🧪. Lógica pura.
 */

export const CHECK_SIZE = 6;
export const CHECK_PERSONAL_MAX = 2;

// Siempre salen: cuerpo, reacción y cabeza (lo que más distingue el estado)
const CORE = ["cuerpo", "interrumpir", "cabeza"];

export const CHECK_BANK = [
  { id: "cuerpo", q: "¿Cómo está tu cuerpo ahora mismo?", options: [
    { label: "Quieto y suelto", score: 0 },
    { label: "Inquieto, me muevo", score: 1, signal: "acelerado" },
    { label: "Tenso, apretado", score: 2, signal: "ansiedad", tag: "cuerpo tenso" },
    { label: "Pesado, sin pilas", score: 1, signal: "cansado" },
  ] },
  { id: "interrumpir", q: "Si alguien te interrumpe ahora, ¿qué pasaría?", options: [
    { label: "Nada, lo atiendo", score: 0 },
    { label: "Me fastidia un poco", score: 1 },
    { label: "Respondo feo o exploto", score: 2, signal: "irritable", tag: "a punto de explotar" },
  ] },
  { id: "cabeza", q: "¿Cuántas cosas tienes abiertas en la cabeza?", options: [
    { label: "Una, estoy en lo mío", score: 0, signal: "enfocado" },
    { label: "Dos o tres", score: 1 },
    { label: "Mil, salto de una a otra", score: 2, signal: "disperso", tag: "cabeza a mil" },
  ] },
  { id: "respirar", q: "Respira hondo una vez. ¿Cómo salió?", options: [
    { label: "Fácil y profunda", score: 0 },
    { label: "Corta", score: 1 },
    { label: "Me cuesta, pecho apretado", score: 2, signal: "ansiedad", tag: "pecho apretado" },
  ] },
  { id: "celular", q: "En la última hora, ¿cuántas veces agarraste el celular sin motivo?", options: [
    { label: "Casi nada", score: 0 },
    { label: "Varias", score: 1 },
    { label: "No lo suelto", score: 2, factor: "pantallas", tag: "pegado al celular" },
  ] },
  { id: "comer", q: "¿Comiste y tomaste agua en las últimas 4 horas?", options: [
    { label: "Sí, las dos", score: 0 },
    { label: "Solo una", score: 1 },
    { label: "Ninguna", score: 2, factor: "sin_comer", tag: "sin comer ni tomar agua" },
  ] },
  { id: "empezar", q: "¿Podrías empezar ahora una tarea de 5 minutos?", options: [
    { label: "Sí, ya", score: 0 },
    { label: "Me costaría", score: 1 },
    { label: "Imposible, estoy trabado", score: 2, signal: "bloqueo", tag: "trabado para empezar" },
  ] },
  { id: "hablar", q: "¿Cómo estás hablando o escribiendo?", options: [
    { label: "Normal", score: 0 },
    { label: "Rápido, salto de tema", score: 1, signal: "acelerado" },
    { label: "Cortante, seco", score: 2, signal: "irritable", tag: "hablando cortante" },
  ] },
  { id: "estimulos", q: "¿Te molestan ahora los ruidos, la luz o la gente?", options: [
    { label: "No", score: 0 },
    { label: "Un poco", score: 1 },
    { label: "Mucho", score: 2, factor: "ruido", tag: "ruido y gente te saturan" },
  ] },
  { id: "impulso", q: "¿Tienes ganas de comprar, comer o hacer algo YA?", options: [
    { label: "No", score: 0 },
    { label: "Un poco", score: 1 },
    { label: "Fuerte, me cuesta aguantar", score: 2, signal: "impulsivo", tag: "impulso fuerte" },
  ] },
  { id: "dormir", q: "¿Cómo dormiste anoche?", options: [
    { label: "Bien", score: 0 },
    { label: "Regular", score: 1 },
    { label: "Poco o mal", score: 2, factor: "poco_sueno", tag: "dormiste mal" },
  ] },
  { id: "cara", q: "Si le pones cara a tu ahora…", options: [
    { label: "😌 En calma", score: 0, signal: "tranquilo" },
    { label: "😐 Normal", score: 1 },
    { label: "😤 Cargado", score: 2, signal: "irritable", tag: "cargado" },
    { label: "😔 Apagado", score: 2, signal: "triste", tag: "apagado" },
  ] },
];

const BANK_BY_ID = new Map(CHECK_BANK.map((q) => [q.id, q]));

/** Pregunta personal a partir de una señal de alerta que la persona confirmó en un test. */
export function insightQuestion(insight) {
  return {
    id: `ins:${insight.id}`,
    q: `Una señal tuya: «${insight.text}». ¿Te está pasando ahora?`,
    personal: true,
    options: [
      { label: "No", score: 0 },
      { label: "Un poco", score: 1 },
      { label: "Sí", score: 2, ...(insight.signal ? { signal: insight.signal } : {}), ...(insight.factor ? { factor: insight.factor } : {}) },
    ],
  };
}

/** Cuándo salió por última vez cada pregunta (de los chequeos guardados). */
export function lastAskedMap(entries = []) {
  const map = new Map();
  for (const e of entries || []) {
    for (const a of e?.check?.answers || []) map.set(a.id, Math.max(map.get(a.id) || 0, e.ts || 0));
  }
  return map;
}

/**
 * Arma el chequeo: las fijas, las señales confirmadas (hasta 2) y el resto rotando
 * (primero las que no salen hace más tiempo).
 */
export function pickCheckQuestions({ entries = [], insights = [], size = CHECK_SIZE, rand = Math.random } = {}) {
  const last = lastAskedMap(entries);
  const personal = (insights || [])
    .filter((i) => i && !i.deleted && i.text && i.status === "si" && (i.kind === "senal" || i.kind === "desregula"))
    .sort((a, b) => (last.get(`ins:${a.id}`) || 0) - (last.get(`ins:${b.id}`) || 0))
    .slice(0, CHECK_PERSONAL_MAX)
    .map(insightQuestion);
  const core = CORE.map((id) => BANK_BY_ID.get(id));
  const rest = CHECK_BANK.filter((q) => !CORE.includes(q.id))
    .map((q) => ({ q, last: last.get(q.id) || 0, r: rand() }))
    .sort((a, b) => a.last - b.last || a.r - b.r)
    .map((x) => x.q);
  const need = Math.max(0, size - core.length - personal.length);
  return [...core, ...rest.slice(0, need), ...personal];
}

/**
 * Resultado: answers = [{ id, option (índice) | null }] con las preguntas usadas.
 * @returns {{ state, ratio, signals, factors, heavy: string[], answered }}
 */
export function scoreCheck(questions = [], answers = []) {
  const byId = new Map(questions.map((q) => [q.id, q]));
  let sum = 0;
  let max = 0;
  const signals = new Set();
  const factors = new Set();
  const heavy = [];
  let answered = 0;
  for (const a of answers || []) {
    const q = byId.get(a?.id);
    const opt = q && Number.isInteger(a.option) ? q.options[a.option] : null;
    if (!opt) continue;
    answered++;
    sum += opt.score;
    max += Math.max(...q.options.map((o) => o.score));
    if (opt.signal) signals.add(opt.signal);
    if (opt.factor) factors.add(opt.factor);
    if (opt.score >= 2) heavy.push(q.personal ? q.q.match(/«(.+)»/)?.[1] || opt.label : opt.tag || opt.label);
  }
  if (!answered) return { state: null, ratio: null, signals: [], factors: [], heavy: [], answered: 0 };
  const ratio = sum / max;
  // Una señal propia confirmada en "Sí" pesa: como mínimo 🟡
  const personalHit = (answers || []).some((a) => byId.get(a.id)?.personal && a.option === 2);
  let state = ratio >= 0.55 ? "red" : ratio >= 0.2 ? "yellow" : "green";
  if (personalHit && state === "green") state = "yellow";
  // "enfocado" / "tranquilo" no van si el resultado no es 🟢
  if (state !== "green") { signals.delete("enfocado"); signals.delete("tranquilo"); }
  return { state, ratio: Math.round(ratio * 100) / 100, signals: [...signals], factors: [...factors], heavy, answered };
}

/**
 * Qué tan seguido el chequeo acierta según la persona (cuando dijo "estoy mejor/peor").
 * @returns {{ total, agreed, rate }}
 */
export function checkAccuracy(entries = []) {
  const rated = (entries || []).filter((e) => e?.check?.feedback);
  const agreed = rated.filter((e) => e.check.feedback === "ok").length;
  return { total: rated.length, agreed, rate: rated.length ? Math.round((agreed / rated.length) * 100) : null };
}

/** Sube o baja un nivel (para "estoy peor" / "estoy mejor"). */
export function shiftState(state, dir) {
  const order = ["green", "yellow", "red"];
  const i = Math.max(0, order.indexOf(state));
  return order[Math.max(0, Math.min(2, i + (dir === "worse" ? 1 : -1)))];
}
