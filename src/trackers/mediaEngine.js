/**
 * mediaEngine.js — 🎯 Trackers: qué estás viendo o jugando (puro, sin DOM)
 * MemoryCarl
 *
 * Sale de la 📝 bitácora: «viendo anime» es 🍥 Anime, «jugando Zelda» es 🎮 con su nombre, «viendo TikTok» es 📱 TikTok.
 * Nada se copia: se calcula de las entradas, así que lo que ya habías escrito aparece solo.
 * En la entrada solo se guarda lo que respondes tú:
 *   what     ← cuál era («Frieren», «YouTube»); gana a lo que diga el texto
 *   whatSkip ← no quisiste decirlo: no se vuelve a preguntar por esa
 * d.settings.askWhat === false → no preguntar nunca.
 */

import { dayKey, addDays } from "../agenda/agendaEngine.js";
import { strip, liveJournal, makeEntry } from "../agenda/journalEngine.js";
import { activitySpans, isActivity, isSleep, isWork, liveActivities, assignActivity } from "../agenda/journalActivity.js";

export const MEDIA = {
  anime: { id: "anime", emoji: "🍥", label: "Anime", ask: "¿Qué anime?", start: "Viendo anime", hint: "Frieren, One Piece…" },
  game: { id: "game", emoji: "🎮", label: "Videojuegos", ask: "¿Qué juego?", start: "Jugando videojuegos", hint: "El nombre del juego" },
  video: { id: "video", emoji: "📱", label: "Videos y redes", ask: "¿En qué red?", start: "Viendo videos", hint: "Otra red", chips: ["TikTok", "YouTube", "Instagram", "Facebook"] },
  show: { id: "show", emoji: "📺", label: "Series y pelis", ask: "¿Cuál?", start: "Viendo una serie", hint: "El nombre de la serie o peli" },
};
export const MEDIA_IDS = Object.keys(MEDIA);

const NETS = [
  [/\btik\s?toks?\b/, "TikTok"], [/\b(?:youtube|yt|shorts)\b/, "YouTube"], [/\b(?:instagram|insta|ig|reels?)\b/, "Instagram"],
  [/\b(?:facebook|fb)\b/, "Facebook"], [/\btwitter\b/, "X (Twitter)"], [/\btwitch\b/, "Twitch"], [/\breddit\b/, "Reddit"], [/\bthreads\b/, "Threads"], [/\bpinterest\b/, "Pinterest"],
];
const netOf = (s) => NETS.find(([re]) => re.test(s))?.[1] || null;

/** Hacer un video no es verlo; jugar con el perro o al fútbol no es un videojuego. */
const MAKING = /\b(?:edit|grab|sub(?:i|o|iendo)|public|hac(?:er|iendo)|cre(?:ar|ando))\w*\b|videollamad|videoconferenc/;
const NOT_GAME = /\bjug\w*\s+(?:con|en\s+el\s+parque|(?:al?\s+)?(?:el\s+|la\s+|las\s+|los\s+)?(?:futbol\w*|fulbito|pelota|voley\w*|basket\w*|tenis|ping|padel|cartas|casino|poker|uno|ajedrez|monopol\w*|bingo|billar|bolos|escondid\w*|loteria|tinka))\b/;

/** Qué es lo que dice este texto: "anime" | "game" | "video" | "show" | null */
export function mediaKind(text) {
  const s = strip(text);
  if (/\banimes?\b/.test(s)) return "anime";
  if (/\bvideo\s?juegos?\b/.test(s)) return "game";
  if (/\bjug(?:ando|ar|ue|aba|uemos)\b/.test(s) && !NOT_GAME.test(s)) return "game";
  if (MAKING.test(s)) return null;
  if (netOf(s) || /\b(?:scroll\w*|redes(?:\s+sociales)?)\b/.test(s) || /\b(?:viendo|ver|mirando|vi|mire)\s+(?:\S+\s+){0,2}videos?\b/.test(s) || /^videos?$/.test(s.trim())) return "video";
  if (/\b(?:netflix|peliculas?|pelis?|doramas?|k-?dramas?|novelas?\s+turcas?|crunchyroll|disney\s?\+?|hbo|prime\s+video)\b/.test(s)) return /crunchyroll/.test(s) ? "anime" : "show";
  if (/\bseries?\b/.test(s) && !/\b(?:ejercicios?|gym|gimnasio|repeticiones|sentadillas|pesas)\b/.test(s)) return "show";
  return null;
}

// Lo que no es el nombre: verbos, la palabra de la categoría, dónde lo ves.
// «un», «la», «mi»… solo sobran delante de esas palabras: «La casa de papel» se queda entera.
const LEAD = new RegExp(`^(?:(?:un|una|unos|unas|el|la|los|las|mi|mis|a|al|en|de|otr[oa]s?)\\s+)*(?:${[
  "ahora|ya|hoy|estoy|estuve|estaba|sigo|segui|ando|anduve|me\\s+(?:puse|quede)(?:\\s+a)?|me\\s+distraje|fui\\s+a|voy\\s+a|(?:empece|empezando|empiezo|comence)(?:\\s+a)?|termine(?:\\s+de)?",
  "viendo|ver|vi|mirando|mirar|mire|(?:jugando|jugar|jugue|jugaba)(?:\\s+al?(?=\\s))?|otra\\s+vez|(?:un\\s+)?(?:poco|rato|ratito)(?:\\s+de)?",
  "(?:capitulos?|caps?|episodios?)(?:\\s+de(?:l)?)?|(?:animes?|video\\s?juegos?|juegos?|jueguitos?|series?|peliculas?|pelis?|doramas?|k-?dramas?|videos?)(?:\\s+de)?|que\\s+se\\s+llama|llamad[oa]",
  "tele|tv|television|play(?:\\s?station)?|ps\\s?[345]|xbox|switch|nintendo|steam|pc|compu(?:tadora)?|celular|cel|netflix|crunchyroll|disney|hbo(?:\\s+max)?|prime(?:\\s+video)?|algo|nuev[oa]s?",
].join("|")})(?=[\\s:,.\\-]|$)[\\s:,.\\-]*`, "i");
const TAIL = /\s*(?:[,;(]|\b(?:con|mientras|antes|desde|hasta|porque|para|un\s+rato|un\s+poco|otra\s+vez|en\s+(?:la|el|mi|casa|netflix|crunchyroll|youtube|disney|hbo|prime|steam|ps\s?[345]|play|xbox|switch|pc)|cap(?:itulo|\.)?\s*\d|episodio\s*\d|ep\.?\s*\d|temporada\s*\d)(?=[\s\d.]|$)).*$/i;

/** El nombre que ya venía en la frase: «viendo anime Frieren cap 5» → «Frieren»; «viendo anime» → null. */
export function titleFrom(text, kind) {
  if (kind === "video") return netOf(strip(text));
  // Se busca sin tildes, pero se corta el texto original (NFC: una letra con tilde = una letra)
  let t = String(text || "").normalize("NFC").trim().replace(/[.!…]+$/, "");
  const flat = (s) => [...s].map((c) => c.normalize("NFD")[0]).join("");
  const tailAt = () => TAIL.exec(` ${flat(t)}`);
  for (let m; !(tailAt()?.index === 0 && !/^(?:un|otra)\s/i.test(t)) && (m = LEAD.exec(flat(t))) && m[0]; ) t = [...t].slice([...m[0]].length).join("");
  const cut = tailAt();
  if (cut) t = [...t].slice(0, Math.max(0, cut.index - 1)).join("");
  t = t.replace(/^["«“']+|["»”']+$/g, "").trim();
  if (!/[a-z0-9]/i.test(flat(t)) || t.length > 50) return null;
  return t[0].toUpperCase() + t.slice(1);
}

export const titleKey = (s) => strip(s).replace(/[^a-z0-9]+/g, "");

/**
 * Todo lo que viste o jugaste, de antes a ahora.
 * @returns {[{ e, kind, title: string|null, said: boolean }]} (said = lo dijiste tú al responder)
 */
export function mediaEntries(d = {}) {
  const acts = Object.fromEntries(liveActivities(d).map((a) => [a.id, a]));
  const known = new Map(); // «frieren» → anime, para entender «viendo Frieren»
  const out = [], rest = [];
  const name = (e) => (e.kind === "distracted" ? e.thing || e.text : e.text);
  for (const e of liveJournal(d.journal)) {
    if (!isActivity(e) || isSleep(e) || isWork(e)) continue;
    const byText = mediaKind(name(e));
    const kind = byText || (MAKING.test(strip(name(e))) || NOT_GAME.test(strip(name(e))) ? null : mediaKind(acts[e.act]?.label || ""));
    if (!kind) { rest.push(e); continue; }
    const said = !!e.what;
    const title = said ? e.what : titleFrom(name(e), kind);
    // Del nombre de la actividad solo se cree el título si la frase era «viendo/jugando X»
    const sure = said || byText || /\b(?:viendo|ver|vi|mirando|jugando|jugar|jugue)\b/.test(strip(name(e)));
    out.push({ e, kind, title: sure ? title : null, said });
    if (title && sure && kind !== "video") known.set(titleKey(title), kind);
  }
  for (const e of rest) {
    if (!/\b(?:viendo|ver|vi|mirando|jugando|jugar|jugue)\b/.test(strip(name(e)))) continue;
    const title = titleFrom(name(e), "show");
    const kind = title && known.get(titleKey(title));
    if (kind) out.push({ e, kind, title: e.what || title, said: !!e.what });
  }
  out.sort((a, b) => a.e.ts - b.e.ts);
  // Un solo nombre por título: como lo escribiste la última vez
  const shown = new Map();
  for (const x of out) if (x.title) shown.set(`${x.kind}:${titleKey(x.title)}`, x.title);
  for (const x of out) if (x.title) x.title = shown.get(`${x.kind}:${titleKey(x.title)}`);
  return out;
}

/** Opciones de un toque: lo último que viste de eso y las redes de siempre. */
export function titleChips(list, kind, n = 5) {
  const seen = new Map();
  for (const x of [...list].reverse()) if (x.kind === kind && x.title && !seen.has(titleKey(x.title))) seen.set(titleKey(x.title), x.title);
  for (const c of MEDIA[kind].chips || []) if (!seen.has(titleKey(c))) seen.set(titleKey(c), c);
  return [...seen.values()].slice(0, n);
}

/** Lo que toca preguntar: solo lo último que anotaste, si es de ahora (3 h) y no se sabe cuál. */
export function whatToAsk(d = {}, now = Date.now()) {
  if (d.settings?.askWhat === false) return null;
  const last = liveJournal(d.journal).filter((e) => e.ts <= now).pop();
  if (!last || last.est || last.whatSkip || last.what || now - last.ts > 3 * 3600000) return null;
  const list = mediaEntries(d);
  const x = list.find((m) => m.e === last);
  return x && !x.title ? { ...x, chips: titleChips(list, x.kind) } : null;
}

/** Guarda cuál era. Vacío = quitarlo. */
export function setWhat(d, id, what, now = Date.now()) {
  const e = (d.journal || []).find((x) => x && x.id === id && !x.deleted);
  if (!e) return false;
  const t = String(what || "").trim().replace(/\s+/g, " ").slice(0, 60);
  if (t) { e.what = t; delete e.whatSkip; } else delete e.what;
  e.updatedAt = now;
  return true;
}

export function skipWhat(d, id, now = Date.now()) {
  const e = (d.journal || []).find((x) => x && x.id === id && !x.deleted);
  if (!e) return false;
  e.whatSkip = true;
  e.updatedAt = now;
  return true;
}

export function setAskWhat(d, on, now = Date.now()) {
  d.settings = { ...(d.settings || {}), askWhat: !!on };
  d.settingsAt = now;
}

/** Un toque en «🍥 Anime»: lo anota en la bitácora como lo que haces ahora. */
export function startMedia(d, kind, now = Date.now()) {
  const m = MEDIA[kind];
  const e = m && makeEntry({ text: m.start, kind: "now" }, d, now);
  if (!e) return null;
  const same = liveActivities(d).find((a) => mediaKind(a.label) === kind && !netOf(strip(a.label)));
  if (same) e.act = same.id; else assignActivity(d, e, now);
  d.journal = [...(d.journal || []), e].sort((a, b) => a.ts - b.ts);
  return e;
}

/**
 * Lo de los últimos `days` días (0 = todo), hoy incluido.
 * sesión = { id, ts, kind, title, min: number|null, open, est }
 * @returns {{ kinds: [{ kind, n, min, titles: [{ key, title, n, min, last }], unknown, sessions }], others: [{ act, label, emoji, n, min }] }}
 *   sessions va de lo más nuevo a lo más viejo; min no cuenta lo que no se sabe cuánto duró
 */
export function mediaStats(d = {}, now = Date.now(), days = 7) {
  const since = days ? addDays(dayKey(now), 1 - days) : "";
  const inRange = (e) => e.ts <= now && dayKey(e.ts) >= since;
  const spans = new Map(activitySpans(d.journal || [], now).map((s) => [s.e.id, s]));
  const media = mediaEntries(d);
  const ids = new Set(media.map((x) => x.e.id));
  const kinds = MEDIA_IDS.map((kind) => {
    const sessions = media.filter((x) => x.kind === kind && inRange(x.e)).map(({ e, title }) => {
      const s = spans.get(e.id);
      return { id: e.id, ts: e.ts, kind, title, min: s?.dur ?? null, open: s?.status === "open", est: !!e.est || e.endSrc === "est" };
    }).reverse();
    const by = new Map();
    for (const s of sessions) {
      if (!s.title) continue;
      const k = titleKey(s.title), t = by.get(k) || { key: k, title: s.title, n: 0, min: 0, last: s.ts };
      t.n++; t.min += s.min || 0;
      by.set(k, t);
    }
    return { kind, n: sessions.length, min: sessions.reduce((a, s) => a + (s.min || 0), 0), titles: [...by.values()].sort((a, b) => b.min - a.min || b.last - a.last), unknown: sessions.filter((s) => !s.title).length, sessions };
  }).filter((k) => k.n).sort((a, b) => b.min - a.min || b.n - a.n);
  const acts = Object.fromEntries(liveActivities(d).map((a) => [a.id, a]));
  const rest = {};
  for (const s of spans.values()) {
    if (!s.e.act || ids.has(s.e.id) || !inRange(s.e)) continue;
    const r = (rest[s.e.act] ||= { act: s.e.act, label: acts[s.e.act]?.label || s.e.text, emoji: acts[s.e.act]?.emoji || "⏺️", n: 0, min: 0 });
    r.n++; r.min += s.dur || 0;
  }
  return { kinds, others: Object.values(rest).sort((a, b) => b.min - a.min || b.n - a.n) };
}

/** Minutos por día de una categoría (últimos 7 días): [{ key, min, n }] */
export function mediaWeek(stat, now = Date.now()) {
  const today = dayKey(now);
  return [...Array(7)].map((_, i) => {
    const key = addDays(today, i - 6);
    const l = (stat?.sessions || []).filter((s) => dayKey(s.ts) === key);
    return { key, n: l.length, min: l.reduce((a, s) => a + (s.min || 0), 0) };
  });
}
