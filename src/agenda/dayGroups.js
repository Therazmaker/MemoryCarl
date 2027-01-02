/**
 * dayGroups.js — 🧩 Parecidos: junta días que se parecen y rellena tus pausas (puro, sin DOM ni red)
 * MemoryCarl · Mi Día
 *
 * Nadie etiqueta los días: se comparan entre sí (sueño, calle, trabajo, gasto, fin de semana y lo que escribiste)
 * y los grupos salen solos. Un día que no anotaste se compara solo con las pistas que sí llegaron.
 * Regla: de lo calculado (≈ y días de pausa) NO se aprende. Solo enseñan los días anotados y los que tú confirmas.
 *
 * Tus respuestas viven en la agenda (agendaStore.js):
 *   dayMarks: [{ id: "YYYY-MM-DD", like? | label? | none?, ask?, ts, updatedAt, deleted? }]
 *     like: "YYYY-MM-DD" («fue como ese día»; sigue al grupo donde esté) · label: lo que escribiste · none: no sé / ninguno
 *     ask: respondiste la pregunta del día (solo sale una por día)
 *   dayTypes: [{ id: "YYYY-MM-DD", name, src: "yo" | "ia", ts, updatedAt }]  ← nombre del grupo donde está ese día
 */

import { addDays, dateAt, dayKey } from "./agendaEngine.js";
import { liveJournal } from "./journalEngine.js";
import { activitySpans, labelKey, liveActivities, settingsWithDays, SLEEP_ACT, WORK_ACT } from "./journalActivity.js";
import { liveVisits, visitEnd, visitSpot } from "../places/placesEngine.js";

/** Con menos días anotados no se arma ningún grupo. */
export const MIN_NOTED = 10;
/** Un grupo que sale solo tiene al menos estos días. */
export const MIN_GROUP = 3;
const ENTRIES = 3;       // cosas escritas para contar el día como anotado
const LEARN_DAYS = 365, LEARN_MAX = 180;
export const SHOW_DAYS = 84;
const ASK_DAYS = 30;
const MIN = 60000;

const mean = (a) => a.reduce((s, n) => s + n, 0) / a.length;
const live = (a) => (a || []).filter((x) => x && !x.deleted);
const weekend = (iso) => dateAt(iso, 720).getDay() % 6 === 0;
const daysBetween = (a, b) => Math.round((dateAt(b, 720) - dateAt(a, 720)) / 86400000);

// ---------------------------------------------------------------- lo que se sabe de cada día

/** Minutos en la calle por día (visitas de la APK, sin casa, trabajo ni paraderos). Hace falta que conozca tu casa. */
function visitClues(d, now) {
  const by = new Map(), visits = liveVisits(d), kinds = new Set((d.spots || []).filter((s) => s && !s.deleted).map((s) => s.kind));
  for (const v of visits) {
    const kind = visitSpot(d, v)?.kind || "?", end = Math.min(visitEnd(v, now), now);
    for (let iso = dayKey(v.from); iso <= dayKey(end); iso = addDays(iso, 1)) {
      const a = Math.max(v.from, dateAt(iso, 0).getTime()), b = Math.min(end, dateAt(addDays(iso, 1), 0).getTime());
      const c = by.get(iso) || { out: kinds.has("home") ? 0 : null, atWork: false };
      if (kind === "work") c.atWork = true;
      else if (c.out != null && kind !== "home" && kind !== "stop") c.out += Math.max(0, (b - a) / MIN);
      by.set(iso, c);
    }
  }
  return { by, knowsWork: kinds.has("work") };
}

const PARTS = [["Mañana", 5, 12], ["Tarde", 12, 19], ["Noche", 19, 24]];

/**
 * Un registro por día, desde el primero con algo hasta hoy (máximo un año).
 * @param facts Map de yearEngine.collectFacts (sueño y gasto)
 * @returns {[{ iso, weekend, noted, sleep, out, work, spend, tags[], text, parts[] }]}  null = no se sabe
 */
export function dayRecords(d, facts = new Map(), now = Date.now()) {
  const today = dayKey(now), from = addDays(today, -LEARN_DAYS), settings = settingsWithDays(d.settings, d.journal || []);
  const V = visitClues(d, now), acts = new Map(liveActivities(d).map((a) => [a.id, a])), written = new Map(), worked = new Map(), parts = new Map();
  const nameOf = (e) => acts.get(e.act)?.label || e.text || "";
  for (const e of liveJournal(d.journal)) {
    if (e.est || e.source === "sleep" || e.ts > now) continue;
    const iso = dayKey(e.ts);
    if (!written.has(iso)) written.set(iso, []);
    written.get(iso).push(e);
    if (e.dayOff) worked.set(iso, 0);
    else if (e.act === WORK_ACT || e.workUntil) worked.set(iso, 1);
  }
  for (const p of live(d.places)) if (p.place === "work") worked.set(dayKey(p.ts), 1);
  for (const s of activitySpans(d.journal || [], now)) {
    if (s.e.est || s.status !== "ok" || s.e.act === SLEEP_ACT || s.sleep) continue;
    const iso = dayKey(s.start), m = parts.get(iso) || [{}, {}, {}], zero = dateAt(iso, 0).getTime();
    PARTS.forEach(([, a, b], i) => {
      const min = (Math.min(s.end, zero + b * 60 * MIN) - Math.max(s.start, zero + a * 60 * MIN)) / MIN;
      if (min > 0) { const k = nameOf(s.e); m[i][k] = (m[i][k] || 0) + min; }
    });
    parts.set(iso, m);
  }
  const isos = [...facts.keys(), ...written.keys(), ...V.by.keys(), ...worked.keys()].filter((i) => i >= from && i <= today).sort();
  const out = [];
  if (!isos.length) return out;
  for (let iso = isos[0]; iso <= today; iso = addDays(iso, 1)) {
    const f = facts.get(iso), w = written.get(iso) || [], v = V.by.get(iso);
    let work = worked.has(iso) ? worked.get(iso) : null;
    if (v?.atWork) work = 1;
    // Te tocaba trabajar, la ubicación funcionó y no pasaste por el trabajo
    else if (work == null && v && V.knowsWork && settings.workDays?.includes(dateAt(iso, 720).getDay())) work = 0;
    out.push({
      iso, weekend: weekend(iso), noted: w.length >= ENTRIES && iso !== today,
      sleep: f?.sleep > 0 ? f.sleep : null, out: v?.out ?? null, work, spend: f?.spend > 0 ? f.spend : null,
      tags: [...new Set(w.filter((e) => e.act && e.act !== SLEEP_ACT && e.act !== WORK_ACT && e.kind !== "blocked").map(nameOf).filter(Boolean))],
      text: w.map((e) => String(e.text || "").trim()).filter(Boolean).join(". "),
      parts: (parts.get(iso) || [{}, {}, {}]).map((m) => Object.entries(m).sort((a, b) => b[1] - a[1])[0]?.[0] || null),
    });
  }
  return out;
}

// ---------------------------------------------------------------- qué tan distintos son dos días

const gap = {
  sleep: (a, b) => (a - b) / 90,
  out: (a, b) => (a - b) / 120,
  work: (a, b) => (a - b) / 0.8,
  spend: (a, b) => (Math.log1p(a) - Math.log1p(b)) / 1.2,
};
const CLUES = Object.keys(gap);
const clip = (x) => Math.max(-2.5, Math.min(2.5, x)); // un dato extremo no manda solo
export const clueCount = (r) => CLUES.filter((k) => r[k] != null).length;

const cos = (a, b) => { let s = 0, x = 0, y = 0; for (let i = 0; i < a.length; i++) { s += a[i] * b[i]; x += a[i] * a[i]; y += b[i] * b[i]; } return x && y ? s / Math.sqrt(x * y) : 0; };

/**
 * Distancia entre dos días con solo lo que se sabe de ambos.
 * Lo escrito se compara por significado (huellas de Voyage) o, sin ellas, por actividades en común.
 * La similitud de Voyage se mide contra tus propios días: 0 = de los más parecidos entre sí, 1 = de los menos.
 */
export function makeDist(recs, vectors = {}) {
  const withVec = recs.filter((r) => r.noted && vectors[r.iso]), sims = [];
  for (let i = 0; i < withVec.length; i++) for (let j = i + 1; j < withVec.length; j++) sims.push(cos(vectors[withVec[i].iso], vectors[withVec[j].iso]));
  sims.sort((a, b) => a - b);
  const lo = sims[Math.floor(sims.length * 0.1)], hi = sims[Math.floor(sims.length * 0.9)], useVec = withVec.length >= MIN_NOTED && hi - lo > 0.01;
  const dist = (a, b) => {
    let t = a.weekend === b.weekend ? 0 : 1, n = 1;
    for (const k of CLUES) if (a[k] != null && b[k] != null) { t += clip(gap[k](a[k], b[k])) ** 2; n++; }
    if (a.noted && b.noted) {
      if (useVec && vectors[a.iso] && vectors[b.iso]) { t += (1.3 * Math.max(0, Math.min(1, (hi - cos(vectors[a.iso], vectors[b.iso])) / (hi - lo)))) ** 2; n++; }
      else if (a.tags.length && b.tags.length) { const same = a.tags.filter((x) => b.tags.includes(x)).length; t += 1 - same / (a.tags.length + b.tags.length - same); n++; }
    }
    return Math.sqrt(t / n);
  };
  return { dist, byMeaning: useVec };
}

// ---------------------------------------------------------------- los grupos salen solos

/** Une de a dos los más cercanos y se queda con el corte donde los grupos quedan más separados entre sí. */
export function cluster(recs, dist) {
  const n = recs.length;
  if (n < MIN_NOTED) return { groups: [], limit: 0 };
  const D = recs.map((a) => recs.map((b) => (a === b ? 0 : dist(a, b))));
  const M = D.map((r) => [...r]), members = recs.map((_, i) => [i]), alive = new Set(members.keys()), steps = [];
  while (alive.size > 1) {
    let best = Infinity, p = 0, q = 0;
    const ids = [...alive];
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) if (M[ids[i]][ids[j]] < best) { best = M[ids[i]][ids[j]]; p = ids[i]; q = ids[j]; }
    const a = members[p].length, b = members[q].length;
    for (const k of alive) if (k !== p && k !== q) M[p][k] = M[k][p] = (a * M[p][k] + b * M[q][k]) / (a + b);
    members[p] = [...members[p], ...members[q]];
    alive.delete(q);
    steps.push({ h: best, parts: [...alive].map((k) => members[k]) });
  }
  let top = null;
  steps.forEach((s, i) => {
    const big = s.parts.filter((g) => g.length >= MIN_GROUP);
    if (big.length < 2 || big.length > 8) return;
    let sum = 0;
    for (const g of big) for (const x of g) {
      const own = g.reduce((t, y) => t + D[x][y], 0) / (g.length - 1);
      const other = Math.min(...s.parts.filter((o) => o !== g).map((o) => mean(o.map((y) => D[x][y]))));
      sum += (other - own) / Math.max(other, own, 1e-9);
    }
    const score = sum / n; // los días sueltos restan: no aportan
    if (!top || score > top.score + 1e-9) top = { score, big, limit: (s.h + (steps[i + 1]?.h ?? s.h)) / 2 };
  });
  if (!top || top.score < 0.15) return { groups: [], limit: 0 };
  return { limit: top.limit, groups: top.big.map((g) => g.map((i) => recs[i].iso)).sort((a, b) => b.length - a.length) };
}

// ---------------------------------------------------------------- descripción de un grupo

const avgOf = (rs, k) => { const a = rs.map((r) => r[k]).filter((x) => x != null); return a.length >= Math.max(1, rs.length / 3) ? mean(a) : null; };

/** Lo que tienen en común, de sus días que enseñan. */
export function traitsOf(rs) {
  const tags = new Map();
  for (const r of rs) for (const t of r.tags) tags.set(t, (tags.get(t) || 0) + 1);
  const half = (x) => x >= Math.max(2, rs.length / 2);
  return {
    n: rs.length, sleep: avgOf(rs, "sleep"), out: avgOf(rs, "out"), work: avgOf(rs, "work"), spend: avgOf(rs, "spend"), weekend: mean(rs.map((r) => +r.weekend)),
    tags: [...tags].filter(([, c]) => half(c)).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([t]) => t),
    parts: PARTS.map(([when], i) => {
      const c = new Map(), known = rs.filter((r) => r.parts[i]);
      for (const r of known) c.set(r.parts[i], (c.get(r.parts[i]) || 0) + 1);
      const best = [...c].sort((a, b) => b[1] - a[1])[0];
      return best && best[1] >= 2 ? { when, what: best[0], n: best[1], of: known.length } : null;
    }).filter(Boolean),
  };
}

/** Nombre sin IA: lo que más lo distingue. */
export function plainName(t) {
  const base = t.work > 0.5 ? "Trabajo" : t.weekend > 0.6 ? "Fin de semana" : t.work != null && t.work < 0.5 ? "Sin trabajo" : "Entre semana";
  const extra = t.sleep != null && t.sleep < 345 ? "con poco sueño" : t.out != null && t.out > 180 ? "en la calle" : t.tags[0] ? `con «${t.tags[0].toLowerCase()}»` : t.sleep >= 480 ? "durmiendo bien" : "";
  return `${base} ${extra}`.trim();
}

// ---------------------------------------------------------------- todo junto

/**
 * @returns {{ ready, noted, days: [{ iso, how, g, near[], why?, rec }], groups: [{ key, name, own, days[], traits }], ask, asked, byMeaning }}
 *   how: "noted" lo anotaste · "fixed" lo dijiste tú · "calc" calculado · "none" no sabe · "today" · g = índice del grupo o -1
 */
export function solveDays(d, facts, { now = Date.now(), vectors = {} } = {}) {
  const recs = dayRecords(d, facts, now), today = dayKey(now), by = new Map(recs.map((r) => [r.iso, r]));
  const marks = new Map(live(d.dayMarks).map((m) => [m.id, m])), noted = recs.filter((r) => r.noted);
  const { dist, byMeaning } = makeDist(recs, vectors), found = cluster(noted.slice(-LEARN_MAX), dist), limit = found.limit || 0.6;

  // Lo que dijiste tú manda: mueve el día de grupo, o abre uno nuevo con tus palabras
  const groups = found.groups.map((days) => ({ teach: days.filter((iso) => !marks.has(iso)), all: days })), teacher = new Map();
  for (const m of marks.values()) {
    if (!by.has(m.id) || m.none) continue;
    if (m.like) { const g = groups.find((x) => x.all?.includes(m.like)); if (g) g.teach.push(m.id); }
    else if (m.label) {
      const k = labelKey(m.label);
      let g = groups.find((x) => x.label && labelKey(x.label) === k);
      if (!g) groups.push((g = { label: m.label, teach: [] }));
      g.teach.push(m.id);
    }
  }
  const kept = groups.filter((g) => g.teach.length);
  const types = live(d.dayTypes);
  for (const g of kept) {
    const rs = g.teach.map((i) => by.get(i));
    g.traits = traitsOf(rs);
    // El día más típico lo identifica: a él se pega el nombre
    const core = g.all ? rs.filter((r) => g.all.includes(r.iso)) : rs;
    g.key = (core.length ? core : rs).map((r) => [r.iso, rs.reduce((s, x) => s + (x === r ? 0 : dist(r, x)), 0)]).sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1))[0][0];
    const t = g.label ? null : types.filter((x) => x.name && g.teach.includes(x.id)).sort((a, b) => (b.src === "yo") - (a.src === "yo") || (b.updatedAt || 0) - (a.updatedAt || 0))[0];
    g.name = g.label || t?.name || plainName(g.traits);
    g.own = g.label || t?.src === "yo" ? "yo" : t ? "ia" : "";
  }
  // Un nombre nunca se repite: si dos grupos coinciden, se numeran
  const seen = new Map();
  for (const g of kept) { const k = labelKey(g.name), c = (seen.get(k) || 0) + 1; seen.set(k, c); if (c > 1) g.name = `${g.name} ${c}`; }
  kept.forEach((g, i) => g.teach.forEach((iso) => teacher.set(iso, i)));
  const teachers = [...teacher.keys()].map((i) => by.get(i));
  const nearOf = (r) => teachers.filter((x) => x !== r).map((x) => ({ iso: x.iso, v: dist(r, x) })).sort((a, b) => a.v - b.v);

  const days = recs.map((rec) => {
    const { iso } = rec, m = marks.get(iso), base = { iso, rec, g: -1, near: [] };
    if (iso === today) return { ...base, how: "today" };
    if (teacher.has(iso)) { const g = teacher.get(iso); return { ...base, g, how: m ? "fixed" : "noted", near: nearOf(rec).filter((n) => teacher.get(n.iso) === g).slice(0, 3).map((n) => n.iso) }; }
    if (m?.none) return { ...base, how: rec.noted ? "noted" : "none", why: "told" };
    if (rec.noted) return { ...base, how: "noted", why: "alone" };
    if (clueCount(rec) < 2) return { ...base, how: "none", why: "blind" };
    const near = nearOf(rec).filter((n) => n.v < limit).slice(0, 5);
    if (!near.length) return { ...base, how: "none", why: "odd" };
    const vote = new Map();
    for (const n of near) vote.set(teacher.get(n.iso), (vote.get(teacher.get(n.iso)) || 0) + 1 / (n.v * n.v + 0.02));
    const [g, w] = [...vote].sort((a, b) => b[1] - a[1])[0];
    if (w / [...vote.values()].reduce((a, b) => a + b, 0) < 0.6) return { ...base, how: "none", why: "split" };
    return { ...base, g, how: "calc", near: near.filter((n) => teacher.get(n.iso) === g).slice(0, 3).map((n) => n.iso) };
  });
  kept.forEach((g, i) => { g.days = days.filter((x) => x.g === i).map((x) => x.iso); });

  // Una sola pregunta al día: el que, al contestarlo, aclararía más días
  const asked = [...marks.values()].find((m) => m.ask && dayKey(m.updatedAt) === today) || null;
  const open = days.filter((x) => x.how === "none" && (x.why === "odd" || x.why === "split") && daysBetween(x.iso, today) <= ASK_DAYS);
  const gain = (x) => open.filter((y) => y !== x && dist(x.rec, y.rec) < limit).length;
  const ask = !asked && kept.length ? open.map((x) => ({ x, n: gain(x) })).sort((a, b) => b.n - a.n || (a.x.iso < b.x.iso ? 1 : -1))[0]?.x || null : null;
  return { ready: kept.length > 0, noted: noted.length, days, groups: kept, ask, asked, byMeaning, today };
}

// ---------------------------------------------------------------- lo que respondes

const upsert = (list, item) => { const i = list.findIndex((x) => x && x.id === item.id); if (i >= 0) list[i] = item; else list.push(item); };

/** what: { like } | { label } | { none: true } | null (deshacer). */
export function markDay(d, iso, what, { ask = false, now = Date.now() } = {}) {
  const label = String(what?.label || "").replace(/\s+/g, " ").trim().slice(0, 40);
  if (what && !what.none && !what.like && !label) return false;
  d.dayMarks = d.dayMarks || [];
  upsert(d.dayMarks, { id: iso, ts: dateAt(iso, 720).getTime(), updatedAt: now, ...(what ? (what.none ? { none: true } : what.like ? { like: what.like } : { label }) : { deleted: true }), ...(ask && what ? { ask: true } : {}) });
  return true;
}

/** Elegir un grupo, o escribir su nombre, es decir «fue como ese día»; otras palabras abren un grupo nuevo. */
export const choiceOf = (g) => (g.label ? { label: g.label } : { like: g.key });
export function choiceFromText(groups, text) {
  const k = labelKey(text), g = k && groups.find((x) => labelKey(x.name) === k);
  return g ? choiceOf(g) : { label: text };
}

/** Cambia el nombre de un grupo; si nació de tus palabras, las cambia en todos sus días. */
export function nameGroup(d, g, name, { src = "yo", now = Date.now() } = {}) {
  const clean = String(name || "").replace(/\s+/g, " ").trim().slice(0, 40);
  if (!clean) return false;
  if (g.label) { for (const m of d.dayMarks || []) if (m && !m.deleted && m.label && labelKey(m.label) === labelKey(g.label)) { m.label = clean; m.updatedAt = now; } }
  else { d.dayTypes = d.dayTypes || []; upsert(d.dayTypes, { id: g.key, name: clean, src, ts: dateAt(g.key, 720).getTime(), updatedAt: now }); }
  return true;
}

// ---------------------------------------------------------------- nombres con IA

const h = (m) => `${Math.floor(Math.round(m) / 60)} h${Math.round(m) % 60 ? ` ${Math.round(m) % 60}` : ""}`;

export function traitLines(t) {
  const r = [];
  if (t.sleep != null) r.push(`duermes unas ${h(Math.round(t.sleep / 30) * 30)}`);
  if (t.work != null) r.push(t.work > 0.5 ? "trabajas" : "no trabajas");
  if (t.out != null) r.push(t.out >= 60 ? `pasas unas ${Math.round(t.out / 60)} h en la calle` : "casi no sales");
  if (t.spend != null) r.push(`gastas cerca de S/ ${Math.round(t.spend)}`);
  if (t.weekend > 0.8) r.push("suele ser fin de semana");
  return r;
}

export function buildNamesPrompt(groups) {
  return {
    system: "Pones nombre a grupos de días parecidos de una persona. Responde solo JSON: {\"names\":[\"...\"]}, uno por grupo y en el mismo orden. Cada nombre: español simple, de 2 a 4 palabras, distinto de los demás, que describa el día sin juzgar ni diagnosticar. No inventes nada que no esté en los datos.",
    user: groups.map((g, i) => `Grupo ${i + 1} (${g.traits.n} días): ${[...traitLines(g.traits), g.traits.tags.length ? `actividades: ${g.traits.tags.join(", ")}` : "", ...g.traits.parts.map((p) => `${p.when.toLowerCase()}: ${p.what}`)].filter(Boolean).join("; ")}`).join("\n"),
  };
}

export function parseNames(raw, count) {
  try {
    const v = typeof raw === "string" ? JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1)) : raw;
    const a = Array.isArray(v?.names) ? v.names.map((x) => String(x || "").trim().slice(0, 40)) : [];
    return a.length === count && a.every(Boolean) ? a : null;
  } catch (_e) { return null; }
}
