import test from "node:test";
import assert from "node:assert/strict";

// advisor.js usa el motor de Semana, que necesita localStorage al cargar
const store = new Map();
globalThis.Storage = class Storage {
  getItem(k) { return store.get(k) ?? null; }
  setItem(k, v) { store.set(k, String(v)); }
  removeItem(k) { store.delete(k); }
  key(i) { return [...store.keys()][i] ?? null; }
  get length() { return store.size; }
  clear() { store.clear(); }
};
globalThis.localStorage = new Storage();
const { buildAdvisorFacts, buildAdvisorDigest, parseAdvice, quincenaOf, shouldRefreshAdvice, adviseWithAI, askAdvisor } = await import("../src/finance/advisor.js");

const day = (k, h = 12) => `${k}T${String(h).padStart(2, "0")}:00:00`;
const exp = (k, amount, extra = {}) => ({ id: `e_${k}_${amount}_${Math.random()}`, type: "expense", date: day(k), amount, category: "Comida", note: "Almuerzo", ...extra });
const inc = (k, amount) => ({ id: `i_${k}`, type: "income", date: day(k), amount, category: "Sueldo" });

function everyDay(from, to, amount, extra) {
  const out = [];
  const d = new Date(`${from}T12:00:00`);
  const end = new Date(`${to}T12:00:00`);
  while (d <= end) {
    const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    out.push(exp(k, amount, extra));
    d.setDate(d.getDate() + 1);
  }
  return out;
}

test("quincenaOf parte el mes en 1–15 y 16–fin", () => {
  assert.deepEqual(quincenaOf("2026-02-15"), { key: "2026-02-a", monthKey: "2026-02", period: "q15", from: "2026-02-01", to: "2026-02-15" });
  assert.equal(quincenaOf("2026-02-16").to, "2026-02-28");
  assert.equal(quincenaOf("2026-12-31").period, "q30");
});

test("sin datos: confianza 0 y nada que calcular", () => {
  const f = buildAdvisorFacts({ movements: [], today: new Date(2026, 11, 21, 10) });
  assert.equal(f.hasData, false);
  assert.equal(f.confidence.score, 0);
  assert.equal(f.confidence.remaining, 6);
  assert.equal(f.salary.status, "sin_ingreso");
});

test("datos irregulares: confianza baja, cuándo serán firmes y qué falta", () => {
  // Del 1 al 21 de diciembre, gastos solo algunos días y sin cobros anotados
  const movements = [exp("2026-12-02", 20), exp("2026-12-09", 30), exp("2026-12-18", 25)];
  const f = buildAdvisorFacts({ movements, today: new Date(2026, 11, 21, 10) });
  assert.equal(f.confidence.complete, 0);
  assert.equal(f.confidence.level, "provisional");
  // 6 quincenas a partir de la actual (16–31 dic): termina el 15 de marzo
  assert.equal(f.confidence.etaKey, "2027-03-15");
  assert.ok(f.confidence.missing.some((t) => /Anota algo cada día/.test(t)));
  assert.ok(f.confidence.missing.some((t) => /cobro/.test(t)));
  assert.equal(f.cost.basis, "pocos_dias");
});

test("quincenas bien anotadas con cobro: completas, costo y sueldo", () => {
  const movements = [
    ...everyDay("2026-10-01", "2026-12-20", 30),
    inc("2026-10-15", 1500), inc("2026-10-31", 1500), inc("2026-11-15", 1500), inc("2026-11-30", 1500), inc("2026-12-15", 1500),
  ];
  const items = [
    { id: "c1", type: "commitment", name: "Alquiler", amount: 800, dueDay: 5, pendingAmount: 800 },
    { id: "d1", type: "debt", name: "Tarjeta", amount: 200, quotaExpected: 200, totalDebtBalance: 1000, dueDay: 20 },
    { id: "f1", type: "fiado", name: "Fiado", amount: 50 },
  ];
  const plans = { "2026-12": { periods: { q15: { income: 1500, fergisIncome: 500, rows: [] }, q30: { income: 1500, fergisIncome: 500, rows: [] } } } };
  const f = buildAdvisorFacts({ movements, items, plans, today: new Date(2026, 11, 21, 10) });
  // oct a, oct b, nov a, nov b, dic a = 5 completas
  assert.equal(f.confidence.complete, 5);
  assert.equal(f.confidence.remaining, 1);
  assert.equal(f.confidence.etaKey, "2026-12-31");
  assert.equal(f.cost.fixed, 1000);
  assert.equal(f.cost.variable, 912); // 30 al día × 30,4
  assert.equal(f.cost.total, 1912);
  assert.equal(f.cost.debtMonths, 5);
  assert.equal(f.income.total, 4000);
  assert.equal(f.income.fergis, 1000);
  assert.equal(f.salary.cover, 1912);
  assert.equal(f.salary.breathe, 2103.2);
  assert.equal(f.salary.advance, 2629);
  assert.equal(f.salary.status, "avanza");
  assert.ok(f.flow.some((x) => x.kind === "timing" && /Alquiler/.test(x.text)));
  assert.ok(f.flow.some((x) => x.kind === "debt"));
});

test("los pagos de compromisos no cuentan como día a día", () => {
  const movements = [
    ...everyDay("2026-11-01", "2026-11-30", 10),
    exp("2026-11-05", 800, { commitmentId: "c1", category: "Compromisos" }),
    inc("2026-11-15", 2000),
  ];
  const f = buildAdvisorFacts({ movements, today: new Date(2026, 11, 1, 10) });
  assert.equal(f.cost.variable, 304);
  assert.equal(f.quincenas[0].fixedPaid, 800);
  assert.equal(f.income.source, "ledger");
});

test("detecta gastos chicos que se repiten", () => {
  const movements = [...everyDay("2026-11-01", "2026-11-30", 4, { note: "Gaseosa", category: "Antojos" }), inc("2026-11-15", 2000)];
  const f = buildAdvisorFacts({ movements, today: new Date(2026, 11, 1, 10) });
  assert.equal(f.leaks[0].name, "Gaseosa");
  assert.ok(f.flow.some((x) => x.kind === "leak"));
});

test("respeta la fecha de reinicio de Finanzas", () => {
  const movements = [exp("2026-06-01", 999), ...everyDay("2026-12-01", "2026-12-20", 10)];
  const f = buildAdvisorFacts({ movements, baselineAt: "2026-12-01", today: new Date(2026, 11, 21, 10) });
  assert.equal(f.confidence.startKey, "2026-12-01");
  assert.ok(!f.quincenas.some((q) => q.monthKey === "2026-06"));
});

test("digest y parseo de la respuesta", () => {
  const f = buildAdvisorFacts({ movements: everyDay("2026-12-01", "2026-12-20", 10), today: new Date(2026, 11, 21, 10) });
  const d = buildAdvisorDigest(f);
  assert.equal(d.confianza.meta, 6);
  assert.ok(Array.isArray(d.quincenas));
  const p = parseAdvice('ok {"diagnostico":"Vas justo.","prioridades":["Guarda 300","Anota todo"],"sueldo":"Necesitas 2500.","consistencia":"Anota 2 quincenas más."}');
  assert.equal(p.diagnosis, "Vas justo.");
  assert.equal(p.priorities.length, 2);
  assert.equal(parseAdvice("nada"), null);
});

test("shouldRefreshAdvice: viejo o con confianza muy distinta", () => {
  const now = Date.now();
  assert.equal(shouldRefreshAdvice(null, {}, now), true);
  assert.equal(shouldRefreshAdvice({ at: now - 4 * 86400000, score: 50 }, { confidence: { score: 50 } }, now), true);
  assert.equal(shouldRefreshAdvice({ at: now - 86400000, score: 50 }, { confidence: { score: 55 } }, now), false);
  assert.equal(shouldRefreshAdvice({ at: now - 86400000, score: 30 }, { confidence: { score: 55 } }, now), true);
});

test("adviseWithAI y askAdvisor llaman a Haiku con el header del navegador", async () => {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push(JSON.parse(opts.body));
    assert.equal(opts.headers["anthropic-dangerous-direct-browser-access"], "true");
    const isAsk = /Pregunta:/.test(JSON.parse(opts.body).messages[0].content);
    const text = isAsk ? "Te conviene guardar S/ 200 del 15." : '{"diagnostico":"Bien.","prioridades":["A"],"sueldo":"S","consistencia":"C"}';
    return { ok: true, json: async () => ({ content: [{ type: "text", text }], usage: { input_tokens: 1, output_tokens: 1 } }) };
  };
  const r = await adviseWithAI({ digest: { a: 1 }, apiKey: "k", fetchImpl });
  assert.equal(r.diagnosis, "Bien.");
  assert.equal(calls[0].model, "claude-haiku-5-5");
  const a = await askAdvisor({ digest: { a: 1 }, question: "¿Cuánto guardo?", history: [{ q: "x", a: "y" }], apiKey: "k", fetchImpl });
  assert.match(a.a, /200/);
  await assert.rejects(() => askAdvisor({ digest: {}, question: " ", apiKey: "k", fetchImpl }));
  await assert.rejects(() => adviseWithAI({ digest: {}, apiKey: "", fetchImpl }));
});

test("la pestaña Asesor se dibuja con datos y sin clave", async () => {
  globalThis.window = globalThis;
  globalThis.document = globalThis.document || { getElementById: () => null, querySelectorAll: () => [] };
  globalThis.state = {
    financeLedger: [...everyDay("2026-11-01", "2026-12-20", 25), inc("2026-11-15", 1800)],
    financeMeta: { quincenaPlans: {} },
  };
  globalThis.financeMissionControlModel = () => ({ items: [{ id: "c1", type: "commitment", name: "Luz", amount: 90, dueDay: 8 }] });
  const { renderAdvisorTab } = await import("../src/finance/advisor-ui.js");
  const html = renderAdvisorTab();
  assert.match(html, /Qué tan confiables son tus números/);
  assert.match(html, /Lo que cuesta vivir un mes/);
  assert.match(html, /El sueldo que necesitan/);
  assert.match(html, /Pon tu clave de Claude/);
  assert.match(html, /Luz/);
  globalThis.state = { financeLedger: [] };
  assert.match(renderAdvisorTab(), /Todavía no hay movimientos/);
});
