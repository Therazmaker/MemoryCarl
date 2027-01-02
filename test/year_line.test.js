import test from "node:test";
import assert from "node:assert/strict";

const mem = new Map();
globalThis.Storage = class Storage {
  getItem(k) { return mem.get(k) ?? null; }
  setItem(k, v) { mem.set(k, String(v)); }
  removeItem(k) { mem.delete(k); }
  clear() { mem.clear(); }
  key(i) { return [...mem.keys()][i] ?? null; }
};
globalThis.localStorage = new globalThis.Storage();



const E = await import("../src/year/yearEngine.js");
const S = await import("../src/year/yearStore.js");
const { addDays, dateAt } = await import("../src/agenda/agendaEngine.js");

const NOW = dateAt("2027-03-10", 21 * 60).getTime();
const score = (id) => ({ good: 7, bad: 3, meh: 5 })[id] ?? null;
const sleep = (date, h) => ({ date, totalMinutes: h * 60 });

test("veredicto: el ánimo solo alcanza, el gasto solo no, y parejo no decide", () => {
  const f = (o) => ({ sleep: null, mood: null, done: 0, blocked: 0, spend: 0, tags: [], ...o });
  assert.equal(E.verdictOf(E.reasonsOf(f({ mood: 7 }))), 1);
  assert.equal(E.verdictOf(E.reasonsOf(f({ mood: 5 }))), null);
  assert.equal(E.verdictOf(E.reasonsOf(f({ sleep: 480 }))), null);
  assert.equal(E.verdictOf(E.reasonsOf(f({ sleep: 480, done: 2 }))), 1);
  assert.equal(E.verdictOf(E.reasonsOf(f({ sleep: 300, blocked: 1 }))), -1);
  assert.equal(E.verdictOf(E.reasonsOf(f({ sleep: 480, blocked: 1 }))), null);
  assert.equal(E.verdictOf(E.reasonsOf(f({ spend: 500 }), 20)), null);
  assert.equal(E.verdictOf(E.reasonsOf(f({ mood: 5, sleep: 400, spend: 500 }), 20)), -1);
});

test("junta los registros por día local; la misma tarea no cuenta dos veces", () => {
  const ts = dateAt("2027-03-09", 23 * 60).getTime();
  const facts = E.collectFacts({
    now: NOW, moodScoreOf: score, sleepLog: [sleep("2027-03-09", 7)],
    moodDaily: { "2027-03-09": [{ spriteId: "good", activities: ["x"], activityMeta: { x: { label: "Caminar" } } }] },
    agenda: {
      tasks: [{ id: "t", status: "done", doneAt: ts }], activities: [],
      journal: [{ id: "a", ts, kind: "done", taskId: "t", text: "listo" }, { id: "b", ts, kind: "now", text: "cena con Fergis" }, { id: "c", ts, kind: "now", text: "dormir", source: "sleep" }],
    },
    ledger: [{ type: "expense", amount: 12, date: "2027-03-09T20:00:00" }, { type: "income", amount: 900, date: "2027-03-09T20:00:00" }],
  });
  const f = facts.get("2027-03-09");
  assert.deepEqual([f.sleep, f.mood, f.done, f.entries, f.spend], [420, 7, 1, 2, 12]);
  assert.deepEqual(f.tags.sort(), ["Caminar", "Con Fergis"]);
});

test("un día vacío se promedia con los mismos días de la semana, y no se aprende de él", () => {
  const mood = {};
  for (let i = 0; i < 28; i++) mood[addDays("2027-02-08", i)] = { spriteId: i < 21 ? "good" : "bad" };
  const days = E.judgeDays(E.collectFacts({ now: NOW, moodDaily: mood, moodScoreOf: score }), {}, NOW);
  const gap = days.find((d) => d.iso === "2027-03-08");
  assert.equal(gap.k, "a");
  assert.equal(gap.v, 0.5); // 3 lunes buenos y 1 malo
  assert.equal(days.at(-1).iso, "2027-03-10");
  assert.equal(days.at(-1).v, 0); // hoy sin anotar no suma
  assert.equal(E.learnPool(days, "2027-03-10").length, 28);
});

test("lo que corriges gana, y al deshacer vuelve lo de la app", () => {
  mem.clear();
  const facts = E.collectFacts({ now: NOW, moodDaily: { "2027-03-09": { spriteId: "good" } }, moodScoreOf: score });
  S.setYearDay("2027-03-09", { fix: -1, f: 1 });
  let d = E.judgeDays(facts, S.loadYear(), NOW)[0];
  assert.deepEqual([d.v, d.k, d.app, d.ferg], [-1, "c", 1, 1]);
  S.setYearDay("2027-03-09", { fix: null });
  d = E.judgeDays(facts, S.loadYear(), NOW)[0];
  assert.deepEqual([d.v, d.k, d.ferg], [1, "n", 1]);
});

test("la línea empieza de cero cada año", () => {
  const mood = { "2026-12-30": { spriteId: "bad" }, "2026-12-31": { spriteId: "bad" }, "2027-01-01": { spriteId: "good" } };
  const now = dateAt("2027-01-01", 1290).getTime();
  const days = E.judgeDays(E.collectFacts({ now, moodDaily: mood, moodScoreOf: score }), {}, now);
  assert.equal(E.yearLine(days, 2026).at(-1).y, -2);
  assert.equal(E.yearLine(days, 2027).at(-1).y, 1);
  assert.deepEqual(E.yearsOf(days), [2026, 2027]);
});

test("no predice con pocos días; con suficientes, las palancas y la proyección cuadran", () => {
  const mk = (n) => Array.from({ length: n }, (_, i) => { const ok = i % 3 !== 0; return { iso: addDays("2027-01-01", i), k: "n", v: ok ? 1 : -1, f: { sleep: ok ? 450 : 300, done: 0, blocked: 0, phone: 0, entries: 0, tags: [] } }; });
  assert.equal(E.forecast(mk(29), "2027-03-11"), null);
  assert.equal(E.project(mk(29), 0, "2027-03-10"), null);
  const pool = mk(60), f = E.forecast(pool, "2027-03-11", ["sleep"]);
  assert.deepEqual([f.n, f.good, f.levers], [40, 40, 1]);
  const p = E.project(pool, 20, "2027-12-01");
  assert.equal(p.n, 30);
  assert.equal(Math.round(p.mid), 30);
  assert.equal(Math.round(p.up), 38);
  assert.ok(p.lo < p.mid && p.hi > p.mid && p.hi <= 50);
  assert.equal(E.backtest(pool).hit, 30);
});

test("la nube: gana el día más reciente y vacío no se sube", () => {
  mem.clear();
  assert.equal(S.yearPayload(), null);
  const r = S.mergeYear({ days: { a: { f: 1, updatedAt: "2" } } }, { days: { a: { f: -1, updatedAt: "1" }, b: { f: 1, updatedAt: "1" } } });
  assert.equal(r.changed, true);
  assert.deepEqual([r.days.a.f, r.days.b.f], [1, 1]);
});
