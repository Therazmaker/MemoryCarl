/**
 * tdhaTest.js — 🧪 Test guiado de la pestaña TDHA
 * MemoryCarl · NeuroChat › TDHA
 *
 * Carl entrevista a la persona una pregunta a la vez. No es un cuestionario fijo: cada pregunta
 * sale de lo que ya respondió, de su Bitácora 1–10, su sueño, su ánimo, su Diario y sus registros
 * TDHA. Sirve para quien "no detecta nada en sí" pero otros sí: pregunta por escenas concretas,
 * el cuerpo y lo que otros le dicen, y al final deja hipótesis que la persona confirma o descarta.
 * Lógica pura (sin almacenamiento ni red).
 */

import { STATES, SIGNALS, FACTORS, dailyView, factorInfo, signalInfo } from "./tdhaEngine.js";

export const TEST_FOCUS = [
  { id: "desregula", emoji: "🔴", label: "Qué me desregula" },
  { id: "regula", emoji: "🟢", label: "Qué me regula" },
  { id: "otros", emoji: "🔍", label: "Lo que no noto de mí" },
  { id: "libre", emoji: "🎲", label: "Tú decide, Carl" },
];

export const INSIGHT_KINDS = {
  desregula: { emoji: "🔴", label: "Te desregula" },
  regula: { emoji: "🟢", label: "Te regula" },
  senal: { emoji: "🚨", label: "Señal de alerta" },
  otros: { emoji: "🔍", label: "Lo que no notas de ti" },
};

export const MAX_QUESTIONS = 10;

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const avg = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);
const r1 = (n) => Math.round(n * 10) / 10;
const clip = (t, n) => { const s = String(t || "").replace(/\s+/g, " ").trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
const num = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

/**
 * Una fila por día con todo lo que la app sabe de ese día.
 * input = { scales: {days}, sleepLog, moodDaily, moodScoreOf, entries (TDHA), journalDays: [{date, journal}] }
 */
export function dayRows({ scales = {}, sleepLog = [], moodDaily = {}, moodScoreOf = null, entries = [], journalDays = [], days = 30, now = new Date() } = {}) {
  const tdhaBy = new Map(dailyView(entries).map((d) => [d.day, d]));
  const sleepBy = new Map();
  for (const s of sleepLog || []) {
    const k = String(s?.date || "").slice(0, 10);
    if (k) sleepBy.set(k, [...(sleepBy.get(k) || []), s]);
  }
  const journalBy = new Map((journalDays || []).filter((d) => d?.date).map((d) => [d.date, (d.journal || []).filter((e) => e && !e.deleted && e.text)]));
  const rows = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(now); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - i);
    const k = iso(d);
    const sc = scales?.days?.[k] || {};
    const sl = sleepBy.get(k) || [];
    const mins = sl.reduce((s, e) => s + (Number(e.totalMinutes ?? e.total_minutes) || 0), 0);
    const qs = sl.map((e) => Number(e.quality)).filter((q) => q > 0);
    const moodsRaw = moodDaily?.[k];
    const moods = !moodsRaw ? [] : Array.isArray(moodsRaw) ? moodsRaw : [moodsRaw];
    const moodScores = typeof moodScoreOf === "function" ? moods.map((m) => num(moodScoreOf(m?.spriteId))).filter((n) => n !== null) : [];
    const td = tdhaBy.get(k);
    const row = {
      date: k,
      sleepH: mins > 0 ? r1(mins / 60) : null,
      sleepQ: qs.length ? r1(avg(qs)) : null,
      mood: moodScores.length ? r1(avg(moodScores)) : null,
      moodLabels: [...new Set(moods.map((m) => m?.label).filter(Boolean))],
      energy: num(sc.energy), stress: num(sc.stress), focus: num(sc.focus), food: num(sc.food), water: num(sc.water), body: num(sc.body),
      tdha: td?.state || null,
      signals: td ? [...td.signals] : [],
      factors: td ? [...td.factors] : [],
      journal: (journalBy.get(k) || []).map((e) => e.text),
    };
    rows.push(row);
  }
  return rows;
}

const hasData = (r) => r.sleepH !== null || r.mood !== null || r.energy !== null || r.stress !== null || r.focus !== null || r.tdha || r.journal.length || r.moodLabels.length;

const METRICS = {
  sleepH: "horas de sueño", mood: "ánimo", energy: "energía", stress: "estrés", focus: "enfoque", food: "comida", water: "agua", body: "dolor",
};

/**
 * Contrastes simples: "los días con poco X, Y estuvo en tanto vs tanto". Solo con días suficientes.
 * @returns {Array<{ text, diff, n }>}
 */
export function dataContrasts(rows = []) {
  const out = [];
  const splits = [
    { key: "sleepH", low: (v) => v < 6, lowTxt: "dormiste menos de 6 h", highTxt: "dormiste 6 h o más" },
    { key: "water", low: (v) => v <= 4, lowTxt: "tomaste poca agua (≤4)", highTxt: "tomaste más agua" },
    { key: "food", low: (v) => v <= 4, lowTxt: "comiste mal (≤4)", highTxt: "comiste mejor" },
    { key: "stress", low: (v) => v >= 7, lowTxt: "tu estrés fue alto (≥7)", highTxt: "tu estrés fue menor" },
  ];
  const targets = ["stress", "focus", "energy", "mood", "body"];
  for (const s of splits) {
    const withV = rows.filter((r) => r[s.key] !== null);
    const lo = withV.filter((r) => s.low(r[s.key]));
    const hi = withV.filter((r) => !s.low(r[s.key]));
    if (lo.length < 3 || hi.length < 3) continue;
    for (const t of targets) {
      if (t === s.key) continue;
      const a = avg(lo.map((r) => r[t]).filter((v) => v !== null));
      const b = avg(hi.map((r) => r[t]).filter((v) => v !== null));
      const na = lo.filter((r) => r[t] !== null).length;
      const nb = hi.filter((r) => r[t] !== null).length;
      if (a === null || b === null || na < 3 || nb < 3) continue;
      const diff = a - b;
      if (Math.abs(diff) >= 1.5) out.push({ text: `Los días que ${s.lowTxt}, tu ${METRICS[t]} promedió ${r1(a)} vs ${r1(b)} cuando ${s.highTxt} (${na}/${nb} días).`, diff: Math.abs(diff), n: na + nb });
    }
    // Estado TDHA 🔴 según el corte
    const redLo = lo.filter((r) => r.tdha).length >= 3 ? lo.filter((r) => r.tdha === "red").length / lo.filter((r) => r.tdha).length : null;
    const redHi = hi.filter((r) => r.tdha).length >= 3 ? hi.filter((r) => r.tdha === "red").length / hi.filter((r) => r.tdha).length : null;
    if (redLo !== null && redHi !== null && redLo - redHi >= 0.25) {
      out.push({ text: `Los días que ${s.lowTxt}, te marcaste 🔴 el ${Math.round(redLo * 100)}% vs ${Math.round(redHi * 100)}% el resto.`, diff: 3 + (redLo - redHi), n: lo.length + hi.length });
    }
  }
  return out.sort((x, y) => y.diff - x.diff).slice(0, 6);
}

/** Texto compacto con los datos de la persona, para el prompt del test. */
export function buildDataDigest(input = {}, { maxChars = 5000 } = {}) {
  const rows = dayRows(input).filter(hasData);
  if (!rows.length) return "Todavía no hay datos de Bitácora, sueño, ánimo ni Diario en estos 30 días.";
  const line = (r) => {
    const p = [];
    if (r.sleepH !== null) p.push(`sueño ${r.sleepH}h${r.sleepQ ? ` (calidad ${r.sleepQ}/5)` : ""}`);
    if (r.mood !== null || r.moodLabels.length) p.push(`ánimo ${r.mood ?? ""}${r.moodLabels.length ? ` ${r.moodLabels.join("/")}` : ""}`.trim());
    for (const k of ["energy", "stress", "focus", "food", "water", "body"]) if (r[k] !== null) p.push(`${METRICS[k]} ${r[k]}`);
    if (r.tdha) p.push(`TDHA ${STATES[r.tdha].emoji}`);
    if (r.signals.length) p.push(`señales: ${r.signals.map((s) => signalInfo(s).label).join(", ")}`);
    if (r.factors.length) p.push(`presente: ${r.factors.map((f) => factorInfo(f).label).join(", ")}`);
    if (r.journal.length) p.push(`diario: "${clip(r.journal.join(" / "), 140)}"`);
    return `- ${r.date}: ${p.join(" · ")}`;
  };
  const contrasts = dataContrasts(dayRows(input));
  const head = contrasts.length ? `Lo que se ve en los números:\n${contrasts.map((c) => `- ${c.text}`).join("\n")}\n\n` : "";
  const lines = [];
  let used = head.length;
  // Lo más reciente primero en importancia
  for (const r of [...rows].reverse()) {
    const l = line(r);
    if (used + l.length > maxChars) break;
    lines.unshift(l);
    used += l.length + 1;
  }
  return `${head}Días (Bitácora 1–10, sueño, ánimo, TDHA y Diario; escalas de 1 a 10, estrés y dolor 10 = mucho):\n${lines.join("\n")}`;
}

/** Preguntas de tests anteriores (para no repetir). */
export function pastQuestions(tests = [], currentId = null, limit = 40) {
  return (tests || []).filter((t) => t && t.id !== currentId).flatMap((t) => (t.qa || []).map((q) => ({ q: q.q, a: q.answer, ts: t.startedAt }))).filter((x) => x.q).slice(-limit);
}

export function testSystemPrompt() {
  return `Eres Carl en la pestaña TDHA de MemoryCarl y ahora haces un TEST guiado: una entrevista corta para descubrir qué regula y qué desregula a la persona.

Contexto importante: la persona dice que NO detecta nada en sí misma, pero otras personas sí notan cosas. Así que no sirve preguntarle "¿te sientes desregulado?" ni "¿qué te estresa?". En vez de eso:
- Pregunta por ESCENAS concretas y recientes ("la última vez que alguien te dijo que estabas raro, ¿qué estabas haciendo?").
- Pregunta por lo que OTROS le dicen o le reclaman, y quién ("¿alguien te ha dicho que interrumpes, que estás acelerado, que no escuchas?").
- Pregunta por el CUERPO y la conducta, que se notan aunque la emoción no (sed, comer, celular, dormir, hablar rápido, irse de un lugar, comprar).
- USA SUS DATOS: si en la Bitácora, el sueño o el Diario ves algo (un día con estrés 9, una semana durmiendo poco, una entrada del Diario), pregúntale por ese día con la fecha. Eso es lo más valioso.
- Contrasta: un día bueno vs uno malo. "El 18 estuviste en 8 de energía y el 21 en 3, ¿qué fue distinto?"
- Cada pregunta debe ir a un tema distinto o profundizar en lo que acaba de responder. NUNCA repitas una pregunta de tests anteriores (te paso la lista); si un tema ya se cubrió, ve más profundo o a otro.
- No diagnosticas, no das consejos médicos, no sermoneas. Español peruano natural, cálido y breve.

Formato de cada pregunta: corta (1–2 frases). Da de 2 a 5 opciones cortas y concretas que no empujen la respuesta (incluye una tipo "no sé / no me fijo" cuando tenga sentido). La persona también puede responder con sus palabras. "multi": true si puede elegir varias.
Haz entre 6 y ${MAX_QUESTIONS} preguntas. Cuando tengas suficiente (o te pidan terminar), cierra con hipótesis.

Devuelve SOLO JSON (sin markdown), uno de estos dos:
{ "done": false, "question": "…", "options": ["…"], "multi": false, "why": "por qué lo preguntas, muy corto (opcional)" }
{ "done": true, "summary": "2–4 frases con lo que aprendiste, en segunda persona", "findings": [
   { "kind": "desregula" | "regula" | "senal" | "otros", "text": "hipótesis corta y concreta", "evidence": "en qué te basas (respuesta o dato con fecha)", "confidence": "baja" | "media" | "alta",
     "factor": id o null, "signal": id o null }
 ], "next_focus": "qué conviene explorar en el próximo test" }
"senal" = una señal temprana de que se está desregulando aunque no lo note (p. ej. "tomas mucha agua", "dejas de responder mensajes").
Ids de factor: ${FACTORS.filter((f) => !f.auto).map((f) => f.id).join(", ")}. Ids de señal: ${SIGNALS.map((s) => s.id).join(", ")}. Usa null si ninguno encaja.
De 2 a 6 hallazgos. Son hipótesis para que la persona confirme o descarte, no verdades.`;
}

/** Mensaje de usuario para pedir el siguiente paso del test. */
export function buildTestTurn({ test, digest = "", past = [], insights = [], forceFinish = false } = {}) {
  const focus = TEST_FOCUS.find((f) => f.id === test?.focus) || TEST_FOCUS[3];
  const qa = (test?.qa || []).filter((q) => q.answer !== undefined && q.answer !== null);
  const known = (insights || []).filter((i) => i && i.status !== "no").slice(-15)
    .map((i) => `- ${INSIGHT_KINDS[i.kind]?.label || i.kind}: ${i.text}${i.status === "si" ? " (la persona lo confirmó)" : i.status === "nose" ? " (no está segura)" : " (sin confirmar)"}`);
  const rejected = (insights || []).filter((i) => i?.status === "no").slice(-10).map((i) => `- ${i.text}`);
  const finish = forceFinish || qa.length >= MAX_QUESTIONS;
  return [
    `Hoy: ${new Date().toLocaleDateString("es-PE", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}.`,
    `Foco de este test: ${focus.label}.`,
    `\n## SUS DATOS (últimos 30 días)\n${digest}`,
    known.length ? `\n## LO QUE YA SE SABE DE TESTS ANTERIORES\n${known.join("\n")}` : "",
    rejected.length ? `\n## HIPÓTESIS QUE LA PERSONA DESCARTÓ (no insistas)\n${rejected.join("\n")}` : "",
    past.length ? `\n## PREGUNTAS DE TESTS ANTERIORES (no las repitas)\n${past.map((p) => `- ${p.q}${p.a ? ` → "${clip(p.a, 80)}"` : ""}`).join("\n")}` : "",
    `\n## ESTE TEST HASTA AHORA\n${qa.length ? qa.map((q, i) => `${i + 1}. Carl: ${q.q}\n   Persona: ${q.answer || "(saltó la pregunta)"}`).join("\n") : "(todavía nada: empieza)"}`,
    finish ? "\nTermina ahora: devuelve done: true con el resumen y los hallazgos." : "\nDevuelve la siguiente pregunta (o termina si ya tienes suficiente).",
  ].filter(Boolean).join("\n");
}

const KINDS = Object.keys(INSIGHT_KINDS);
const FACTOR_IDS = new Set(FACTORS.map((f) => f.id));
const SIGNAL_IDS = new Set(SIGNALS.map((s) => s.id));

/** Lee y valida la respuesta del test. null si no se entiende. */
export function parseTestReply(raw) {
  const m = String(raw || "").replace(/^```(?:json)?\s*/i, "").replace(/\s*```\s*$/i, "").match(/\{[\s\S]*\}/);
  if (!m) return null;
  let j;
  try { j = JSON.parse(m[0]); } catch (_e) { return null; }
  if (j?.done === true) {
    const findings = (Array.isArray(j.findings) ? j.findings : []).map((f) => ({
      kind: KINDS.includes(f?.kind) ? f.kind : "senal",
      text: clip(f?.text, 200),
      evidence: clip(f?.evidence, 240),
      confidence: ["baja", "media", "alta"].includes(f?.confidence) ? f.confidence : "baja",
      factor: FACTOR_IDS.has(f?.factor) ? f.factor : null,
      signal: SIGNAL_IDS.has(f?.signal) ? f.signal : null,
    })).filter((f) => f.text).slice(0, 8);
    return { done: true, summary: clip(j.summary, 700), findings, nextFocus: clip(j.next_focus, 200) };
  }
  const question = clip(j?.question, 400);
  if (!question) return null;
  const options = [...new Set((Array.isArray(j.options) ? j.options : []).map((o) => clip(o, 80)).filter(Boolean))].slice(0, 6);
  return { done: false, question, options, multi: Boolean(j.multi), why: clip(j.why, 160) };
}

/** Bloque para el chat TDHA: lo aprendido en los tests (confirmado o por confirmar). */
export function insightsPromptBlock(insights = []) {
  const live = (insights || []).filter((i) => i && i.status !== "no").slice(-12);
  if (!live.length) return "";
  return `\nLo aprendido en los tests (hipótesis; ✅ = la persona lo confirmó):\n${live.map((i) => `- ${i.status === "si" ? "✅ " : ""}${INSIGHT_KINDS[i.kind]?.label || i.kind}: ${i.text}`).join("\n")}`;
}
