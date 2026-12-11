// Cómo se arma tu semana: termómetro, bloques, vital/útil/gusto, semana perfecta e IA (datos inventados)
import test from "node:test";
import assert from "node:assert/strict";

const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };

const L = await import("../src/finance/weekLearning.js");

const DAYS = (mon) => Array.from({ length: 7 }, (_, i) => `2026-11-${String(mon + i).padStart(2, "0")}`);
function week(mon, { menu = 12, metro = 3, gaseosa = 5, extra = 0 } = {}) {
  const days = {};
  for (const [i, dk] of DAYS(mon).entries()) {
    days[dk] = [];
    if (i < 5) {
      days[dk].push({ id: `${dk}a`, amount: menu, _type: "almuerzo", category: "Comida en la calle", note: "Menú" });
      days[dk].push({ id: `${dk}t`, amount: metro, _type: "transporte", category: "Transporte", note: "Metropolitano" });
    }
    if (i === 2) days[dk].push({ id: `${dk}g`, amount: gaseosa, _type: "otro", category: "Antojos", note: "Gaseosa" });
    if (i === 0 && extra) days[dk].push({ id: `${dk}x`, amount: extra, _type: "otro", category: "Antojos", note: "Helado" });
  }
  return { weekKey: `W${mon}`, days };
}
const prepared = () => L.prepareWeeks([week(2), week(9), week(16), week(23, { menu: 20, extra: 30 })]);

test("termómetro: compara lo gastado hasta hoy con la mediana a esa altura", () => {
  const th = L.thermometer(prepared(), "2026-11-24"); // martes
  assert.equal(th.dayIdx, 1);
  assert.equal(th.expected, 30);   // (12+3)×2
  assert.equal(th.actual, 76);     // (20+3)×2 + 30 de helado
  assert.equal(th.status, "alto");
  assert.equal(th.weeks, 3);
});

test("bloques: almuerzo en la calle y transporte con su ritmo", () => {
  const stats = L.blockStats(prepared());
  const alm = stats.find((b) => b.id === "almuerzo");
  assert.equal(alm.avg, 60);
  assert.equal(alm.current, 100);
  assert.deepEqual(alm.place, { calle: 5, casa: 0 });
  assert.equal(alm.series.length, 4);
  const tr = stats.find((b) => b.id === "transporte");
  assert.equal(tr.perDay, 3);
  assert.equal(tr.daysPerWeek, 5);
  assert.match(L.fallbackPhrase(tr), /S\/ 3/);
});

test("etiquetas: tu corrección gana a la IA, y la IA a la regla", () => {
  const line = { name: "Gaseosa", group: "Bebidas", top: "otro", amount: 5 };
  assert.equal(L.labelFor(line).label, "gusto");
  assert.equal(L.labelFor(line, { ai: { gaseosa: "util" } }).label, "util");
  assert.equal(L.labelFor(line, { ai: { gaseosa: "util" }, manual: { gaseosa: "vital" } }).source, "manual");
  assert.equal(L.labelFor({ name: "Metropolitano", top: "transporte" }).label, "vital");
  L.setManualLabel("Menú", "vital");
  assert.equal(L.loadManualLabels().menu, "vital");
});

test("semana perfecta: lo vital/útil típico + poco margen de gustos, y qué recortar", () => {
  const ideal = L.idealWeek(prepared(), { manual: {} });
  const alm = ideal.blocks.find((b) => b.id === "almuerzo");
  assert.equal(alm.ideal, 60);
  assert.equal(alm.real, 100);
  const otros = ideal.blocks.find((b) => b.id === "otros");
  assert.equal(otros.ideal, 1.5); // 30% de S/ 5 de gaseosa
  assert.equal(ideal.trim[0].name, "Helado");
});

test("IA: manda un resumen corto con el permiso del navegador y guarda frases y etiquetas", async () => {
  const p = prepared();
  const digest = L.buildDigest(p, { manual: {} });
  assert.ok(digest.bloques.almuerzo.frecuentes[0].startsWith("Menú"));
  assert.ok(digest.sin_etiqueta.includes("Helado"));
  let sent;
  const fetchImpl = async (url, init) => {
    sent = init;
    return { ok: true, json: async () => ({ content: [{ type: "thinking", thinking: "" }, { type: "text", text: '{"bloques":{"almuerzo":"Casi siempre menú en la calle, ~S/ 12"},"etiquetas":{"Helado":"gusto","Menú":"útil"},"consejo":"Lleva tupper 2 días"}' }], usage: { input_tokens: 900, output_tokens: 200 } }) };
  };
  let usage;
  const res = await L.learnWithAI({ digest, apiKey: "sk-test", previous: { labels: { pan: "vital" } }, fetchImpl, onUsage: (u) => { usage = u; } });
  assert.equal(sent.headers["anthropic-dangerous-direct-browser-access"], "true");
  assert.equal(JSON.parse(sent.body).model, "claude-haiku-5-5");
  assert.equal(res.blocks.almuerzo, "Casi siempre menú en la calle, ~S/ 12");
  assert.deepEqual(res.labels, { pan: "vital", helado: "gusto", menu: "util" });
  assert.equal(res.tip, "Lleva tupper 2 días");
  assert.equal(usage.input_tokens, 900);
  assert.ok(L.shouldRelearn(null));
  assert.ok(!L.shouldRelearn(res));
});
