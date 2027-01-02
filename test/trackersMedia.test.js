import test from "node:test";
import assert from "node:assert/strict";

const mem = new Map();
globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };

const M = await import("../src/trackers/mediaEngine.js");
const { dateAt } = await import("../src/agenda/agendaEngine.js");
const { makeEntry } = await import("../src/agenda/journalEngine.js");
const { assignActivity } = await import("../src/agenda/journalActivity.js");

const at = (day, h, m = 0) => dateAt(day, h * 60 + m).getTime();
const D = "2027-01-01", NOW = at(D, 21);
const fresh = () => ({ journal: [], activities: [], settings: {} });
const add = (d, text, ts, extra = {}) => { const e = makeEntry({ text, ts }, d, ts); assignActivity(d, e, ts); Object.assign(e, extra); d.journal.push(e); return e; };

test("reconoce qué es cada cosa", () => {
  for (const [t, k] of [
    ["viendo anime", "anime"], ["Jugando videojuegos", "game"], ["jugando", "game"], ["jugando Zelda", "game"], ["viendo TikTok en la cama", "video"],
    ["viendo videos", "video"], ["viendo unos videos", "video"], ["scrolleando", "video"], ["viendo una serie", "show"], ["viendo una película", "show"], ["viendo netflix", "show"],
    ["cocinando", null], ["jugando con el perro", null], ["jugando fútbol", null], ["jugando a las cartas", null], ["editando un video para TikTok", null],
    ["videollamada con mamá", null], ["haciendo una serie de ejercicios", null], ["en el celular", null],
  ]) assert.equal(M.mediaKind(t), k, t);
});

test("saca el nombre si ya venía en la frase", () => {
  for (const [t, k, r] of [
    ["viendo anime", "anime", null], ["estoy viendo un anime", "anime", null], ["viendo anime Frieren cap 5", "anime", "Frieren"], ["viendo el anime de Hunter x Hunter con Fergis", "anime", "Hunter x Hunter"],
    ["jugando zelda", "game", "Zelda"], ["jugando videojuegos en la play", "game", null], ["jugando play", "game", null], ["jugando un rato", "game", null], ["viendo una película en la cama", "show", null],
    ["viendo la película Dune", "show", "Dune"], ["viendo Netflix", "show", null], ["Viendo reels", "video", "Instagram"], ["viendo videos", "video", null],
    ["viendo la serie Élite en Netflix", "show", "Élite"], ["jugando Pokémon", "game", "Pokémon"],
    ["viendo La casa de papel", "show", "La casa de papel"], ["viendo mi vecino Totoro", "anime", "Mi vecino Totoro"], ["jugando al FIFA", "game", "FIFA"], ["jugando a la play", "game", null],
    ["viendo un capítulo de One Piece", "anime", "One Piece"], ["me puse a ver una peli", "show", null], ["jugando un rato Hollow Knight", "game", "Hollow Knight"], ["viendo anime en casa", "anime", null],
  ]) assert.equal(M.titleFrom(t, k), r, t);
});

test("responder cuál: cuenta por título y luego entiende «viendo Frieren»", () => {
  const d = fresh();
  const a = add(d, "viendo anime", at("2026-12-31", 20), { endTs: at("2026-12-31", 21) });
  assert.ok(M.setWhat(d, a.id, " frieren ", NOW));
  assert.equal(a.updatedAt, NOW);
  add(d, "viendo Frieren", at(D, 19), { endTs: at(D, 19, 30) });
  add(d, "viendo el techo", at(D, 20));
  const [k] = M.mediaStats(d, NOW, 7).kinds;
  assert.equal(k.kind, "anime");
  assert.deepEqual(k.titles.map((t) => [t.title, t.n, t.min]), [["Frieren", 2, 90]]);
  assert.equal(M.mediaStats(d, NOW, 1).kinds[0].min, 30);
  assert.deepEqual(M.mediaWeek(k, NOW).slice(-2).map((x) => x.min), [60, 30]);
});

test("la pregunta es opcional: solo lo último, y se calla", () => {
  const d = fresh();
  const a = add(d, "viendo anime", at(D, 20, 30));
  assert.equal(M.whatToAsk(d, NOW).e, a);
  assert.equal(M.whatToAsk(d, at(D, 23, 45)), null, "después de 3 h ya no");
  M.skipWhat(d, a.id, NOW);
  assert.equal(M.whatToAsk(d, NOW), null);
  add(d, "viendo tiktok", at(D, 20, 40));
  assert.equal(M.whatToAsk(d, NOW), null, "ya sabe que es TikTok");
  const g = add(d, "jugando", at(D, 20, 50));
  assert.equal(M.whatToAsk(d, NOW).e, g);
  M.setAskWhat(d, false, NOW);
  assert.equal(M.whatToAsk(d, NOW), null);
  M.setAskWhat(d, true, NOW);
  add(d, "cocinando", at(D, 20, 55));
  assert.equal(M.whatToAsk(d, NOW), null, "ya está en otra cosa");
});

test("las redes de siempre salen de un toque; lo usado va primero", () => {
  const d = fresh();
  add(d, "viendo twitch", at(D, 18));
  add(d, "viendo videos", at(D, 20));
  assert.deepEqual(M.whatToAsk(d, NOW).chips, ["Twitch", "TikTok", "YouTube", "Instagram", "Facebook"]);
});

test("lo demás no se mezcla y lo que no se sabe cuánto duró cuenta como vez, sin minutos", () => {
  const d = fresh();
  add(d, "cocinando", at(D, 10), { endTs: at(D, 11) });
  add(d, "jugando", at(D, 12), { durUnknown: true });
  const s = M.mediaStats(d, NOW, 7);
  assert.deepEqual(s.kinds.map((k) => [k.kind, k.n, k.min, k.unknown]), [["game", 1, 0, 1]]);
  assert.deepEqual(s.others.map((o) => [o.label, o.min]), [["Cocinando", 60]]);
});

test("empezar de un toque lo anota en la bitácora con la actividad que ya conoce", () => {
  const d = fresh();
  d.activities.push({ id: "ver-anime", label: "Ver anime", emoji: "🍥", aliases: [], source: "ia", updatedAt: 1 });
  const e = M.startMedia(d, "anime", NOW);
  assert.equal(e.act, "ver-anime");
  assert.equal(M.whatToAsk(d, NOW).e, e);
  for (const k of M.MEDIA_IDS) assert.equal(M.mediaKind(M.MEDIA[k].start), k);
});
