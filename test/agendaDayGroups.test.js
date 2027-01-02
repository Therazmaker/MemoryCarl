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

const G = await import("../src/agenda/dayGroups.js");
const { addDays, dateAt, DEFAULT_SETTINGS } = await import("../src/agenda/agendaEngine.js");
const { loadAgenda, saveAgenda, mergeAgendaFromCloud } = await import("../src/agenda/agendaStore.js");
const { collectFacts } = await import("../src/year/yearEngine.js");

// 2027-03-01 es lunes. Mayúscula = anotado; minúscula = pausa (solo pistas)
const PLAN = "TTATTCH" + "TATTACH" + "TTattch" + "txaTTCH" + "TATTACH" + "txaxth";
const KIND = {
  T: { sleep: 7, out: 0, spend: 15, work: 1, acts: ["Cocinar", "Ver anime"] },
  A: { sleep: 4.6, out: 0, spend: 45, work: 1, acts: ["Pedir comida", "Celular"] },
  C: { sleep: 7.5, out: 5, spend: 120, work: 0, acts: ["Pasear", "Cenar fuera"] },
  H: { sleep: 8.7, out: 0, spend: 10, work: 0, acts: ["Ordenar", "Ver anime"] },
  X: { sleep: 6.3, out: 5.5, spend: 30, work: 0, acts: [] },
};
const iso = (i) => addDays("2027-03-01", i), at = (i, h) => dateAt(iso(i), h * 60).getTime();
const NOW = at(PLAN.length, 9);

function sample() {
  const d = { ...structuredClone(loadAgenda()), settings: { ...DEFAULT_SETTINGS }, spots: [["home", -12, -77], ["work", -12.1, -77]].map(([kind, lat, lng]) => ({ id: kind, kind, name: kind, lat, lng })) };
  const sleepLog = [], ledger = [], acts = new Map();
  let n = 0;
  const visit = (spotId, a, b, lat = -12) => d.visits.push({ id: `v${n++}`, ts: a, from: a, to: b, lat, lng: -77, ...(spotId ? { spotId } : {}) });
  [...PLAN].forEach((ch, i) => {
    const k = KIND[ch.toUpperCase()], j = ((i * 7) % 5) / 5 - 0.4;
    sleepLog.push({ date: iso(i), totalMinutes: Math.round((k.sleep + j * 0.6) * 60) });
    ledger.push({ type: "expense", amount: Math.round(k.spend * (1 + j * 0.3)), date: `${iso(i)}T20:00:00` });
    visit("home", at(i, 0), at(i, 8));
    if (k.work) visit("work", at(i, 9), at(i, 18), -12.1);
    if (k.out) visit(null, at(i, 11), at(i, 11 + k.out + j), -12.3);
    if (ch === ch.toLowerCase()) return;
    const list = [...(k.work ? [["Trabajar", 9]] : [["Desayunar", 9]]), [k.acts[0], 19], [k.acts[1], 21]];
    for (const [label, h] of list) {
      const act = label === "Trabajar" ? "trabajar" : label.toLowerCase();
      acts.set(act, { id: act, label, updatedAt: 1 });
      d.journal.push({ id: `e${n++}`, ts: at(i, h), text: label, kind: "now", act, endTs: at(i, h + 1.5), updatedAt: 1 });
    }
  });
  d.activities = [...acts.values()];
  return { d, facts: () => collectFacts({ agenda: d, sleepLog, ledger, now: NOW }), sleepLog, ledger };
}
const { d: base, facts, sleepLog, ledger } = sample();
const solve = (d, o = {}) => G.solveDays(d, facts(), { now: NOW, ...o });
const fresh = () => structuredClone(base);
const letter = (x) => PLAN[Math.round((dateAt(x, 720) - dateAt(iso(0), 720)) / 864e5)];

test("los grupos salen solos y cada uno junta un solo tipo de día", () => {
  const S = solve(base);
  assert.equal(S.groups.length, 4);
  for (const g of S.groups) assert.equal(new Set(g.teach.map(letter)).size, 1);
  assert.equal(new Set(S.groups.map((g) => g.name)).size, 4);
});

test("las pausas se rellenan con pistas; lo raro queda en «no sé»", () => {
  const S = solve(base), of = (ch) => S.groups.findIndex((g) => g.teach.some((x) => letter(x) === ch));
  for (const x of S.days) {
    const ch = letter(x.iso);
    if (!ch || ch === ch.toUpperCase()) continue;
    if (ch === "x") assert.deepEqual([x.how, x.why], ["none", "odd"]);
    else assert.deepEqual([x.how, x.g], ["calc", of(ch.toUpperCase())], x.iso);
  }
});

test("una respuesta con tus palabras abre un grupo y aclara los días parecidos; deshacer lo devuelve", () => {
  const d = fresh(), S = solve(d);
  assert.equal(letter(S.ask.iso), "x");
  assert.ok(G.markDay(d, S.ask.iso, G.choiceFromText(S.groups, "Fui a hacer trámites"), { ask: true, now: NOW }));
  const T = solve(d), g = T.groups.find((x) => x.label);
  assert.equal(g.name, "Fui a hacer trámites");
  assert.equal(g.days.length, 3);
  assert.equal(T.ask, null);
  assert.equal(T.asked.id, S.ask.iso);
  G.markDay(d, S.ask.iso, null, { now: NOW + 1 });
  assert.equal(solve(d).ask.iso, S.ask.iso);
});

test("escribir el nombre de un grupo que ya existe lo usa, no crea otro", () => {
  const d = fresh(), S = solve(d);
  G.nameGroup(d, S.groups[0], "De arrastre", { now: NOW });
  const T = solve(d), g = T.groups.find((x) => x.name === "De arrastre");
  G.markDay(d, S.ask.iso, G.choiceFromText(T.groups, "  de ARRASTRE "), { now: NOW });
  const U = solve(d);
  assert.equal(U.groups.length, 4);
  assert.ok(U.groups.find((x) => x.name === "De arrastre").teach.includes(S.ask.iso));
  assert.ok(g.own === "yo");
});

test("«no me acuerdo» no se vuelve a preguntar, y solo hay una pregunta al día", () => {
  const d = fresh(), S = solve(d);
  G.markDay(d, S.ask.iso, { none: true }, { ask: true, now: NOW });
  assert.equal(solve(d).ask, null);
  const next = G.solveDays(d, facts(), { now: NOW + 864e5 });
  assert.ok(next.ask && next.ask.iso !== S.ask.iso);
});

test("tu nombre le gana al de la IA y sobrevive cuando llegan más días", () => {
  const d = fresh(), S = solve(d), g = S.groups[1];
  G.nameGroup(d, g, "Mío", { now: 5 });
  d.dayTypes.push({ id: g.teach.find((x) => x !== g.key), name: "IA", src: "ia", updatedAt: 99 });
  assert.equal(solve(d).groups[1].name, "Mío");
});

test("de lo aproximado (≈) no se aprende, y sin pistas dice «no sé»", () => {
  const d = fresh(), i = PLAN.indexOf("a", 14);
  for (const h of [9, 12, 20]) d.journal.push({ id: `q${h}`, ts: at(i, h), text: "algo", kind: "now", act: "x", est: true });
  assert.equal(G.dayRecords(d, facts(), NOW).find((r) => r.iso === iso(i)).noted, false);
  d.visits = d.visits.filter((v) => v.from < at(i, 0) || v.from >= at(i + 1, 0));
  const F = facts(); F.delete(iso(i));
  const x = G.solveDays(d, F, { now: NOW }).days.find((z) => z.iso === iso(i));
  assert.deepEqual([x.how, x.why], ["none", "blind"]);
});

test("con pocos días no arma grupos ni pregunta", () => {
  const d = fresh();
  d.journal = d.journal.filter((e) => e.ts < at(8, 0));
  const S = solve(d);
  assert.deepEqual([S.ready, S.ask, S.groups.length], [false, null, 0]);
});

test("las huellas de Voyage acercan días que dicen lo mismo con otras palabras", () => {
  const recs = Array.from({ length: 12 }, (_, i) => ({ iso: iso(i), noted: true, weekend: false, sleep: null, out: null, work: null, spend: null, tags: [`t${i}`], text: "x" }));
  const vec = Object.fromEntries(recs.map((r, i) => [r.iso, i % 2 ? [1, 0.05 * (i % 3)] : [0.05 * (i % 3), 1]]));
  const sin = G.makeDist(recs), con = G.makeDist(recs, vec);
  assert.equal(sin.byMeaning, false);
  assert.equal(con.byMeaning, true);
  assert.ok(con.dist(recs[0], recs[2]) < con.dist(recs[0], recs[1]));
  assert.equal(G.cluster(recs, con.dist).groups.length, 2);
});

test("nombres de la IA: acepta solo una respuesta completa", () => {
  assert.deepEqual(G.parseNames('```json\n{"names":["A","B"]}\n```', 2), ["A", "B"]);
  assert.equal(G.parseNames('{"names":["A"]}', 2), null);
  assert.equal(G.parseNames("nada", 1), null);
});

test("lo que respondes se guarda y llega de la nube", () => {
  const d = loadAgenda();
  G.markDay(d, "2027-03-02", { label: "Trámites" }, { now: 10 });
  saveAgenda(d, { sync: false });
  assert.equal(loadAgenda().dayMarks[0].label, "Trámites");
  assert.ok(mergeAgendaFromCloud({ dayMarks: [{ id: "2027-03-02", label: "Banco", updatedAt: 20 }] }));
  assert.equal(loadAgenda().dayMarks[0].label, "Banco");
});
