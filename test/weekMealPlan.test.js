// Tu semana de comidas: resumen para Haiku, lectura del plan y escritura en el Schedule (datos inventados)
import test from "node:test";
import assert from "node:assert/strict";

const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };

const P = await import("../src/shopping/weekMealPlan.js");
const { resolveScheduleItems } = await import("../src/shopping/mealSchedule.js");

const emptyDay = () => ({ desayuno: [], almuerzo: [], cena: [], bebidas: [] });
const schedule = () => {
  const s = {};
  for (const d of P.PLAN_DAYS) s[d] = emptyDay();
  // plantilla por defecto (no es del usuario)
  s.lunes.almuerzo = [{ name: "Menú Ejecutivo / Almuerzo", unitPrice: 14, isCustom: false }];
  // el usuario decidió el almuerzo del martes y una bebida
  s.martes.almuerzo = [{ name: "Ceviche con Fergis", unitPrice: 25, isCustom: true }];
  s.martes.bebidas = [{ name: "Volt", unitPrice: 2.5, isCustom: true }];
  return s;
};

const REPLY = JSON.stringify({
  dias: {
    lunes: { almuerzo: [{ plato: "Arroz con pollo", donde: "tupper", precio: 6.5 }], cena: [{ plato: "Tortilla de verduras", donde: "casa", precio: 4 }] },
    martes: { almuerzo: [{ plato: "Menú", donde: "calle", precio: 15 }], desayuno: ["Pan con palta"] },
    "Miércoles": { almuerzo: [{ plato: "Arroz con pollo", donde: "TUPPER", precio: 6.5 }] },
    feriado: { almuerzo: [{ plato: "x" }] },
  },
  cocinar: [{ dia: "domingo", plato: "Arroz con pollo", porciones: 4, cubre: "almuerzo lun-mié", ingredientes: ["pollo", "arroz", "culantro"] }],
  comprar: [{ nombre: "Pollo", cantidad: "1 kg", precio: 12 }, "Culantro"],
  consejo: "Cocina el domingo y te ahorras dos menús.",
});

test("parsePlan: lee días con o sin tilde, normaliza 'donde' y descarta días raros", () => {
  const plan = P.parsePlan(`Aquí va:\n${REPLY}`);
  assert.ok(plan);
  assert.deepEqual(Object.keys(plan.dias).sort(), ["lunes", "martes", "miercoles"]);
  assert.equal(plan.dias.miercoles.almuerzo[0].donde, "tupper");
  assert.equal(plan.dias.martes.desayuno[0].plato, "Pan con palta");
  assert.equal(plan.dias.martes.desayuno[0].donde, "casa");
  assert.equal(plan.cocinar[0].porciones, 4);
  assert.equal(plan.comprar[1].nombre, "Culantro");
  assert.equal(P.parsePlan("sin json"), null);
  assert.equal(P.parsePlan('{"dias": {}}'), null);
});

test("applyPlanToSchedule: llena lo vacío y la plantilla, respeta lo del usuario y las bebidas", () => {
  const plan = P.parsePlan(REPLY);
  const before = schedule();
  const { schedule: out, filled, kept } = P.applyPlanToSchedule(before, plan);
  // la plantilla del lunes se reemplaza
  assert.equal(out.lunes.almuerzo.length, 1);
  assert.equal(out.lunes.almuerzo[0].name, "Arroz con pollo");
  assert.equal(out.lunes.almuerzo[0].source, P.PLAN_SOURCE);
  assert.equal(out.lunes.almuerzo[0].origin, "Cocinado en casa");
  assert.equal(out.lunes.almuerzo[0].notes, "Tupper de casa");
  // el almuerzo del martes es del usuario: se queda
  assert.equal(out.martes.almuerzo[0].name, "Ceviche con Fergis");
  assert.equal(out.martes.bebidas[0].name, "Volt");
  // pero el desayuno del martes sí se llena
  assert.equal(out.martes.desayuno[0].name, "Pan con palta");
  assert.equal(filled, 4);
  assert.equal(kept, 1);
  // no muta el original
  assert.equal(before.lunes.almuerzo[0].name, "Menú Ejecutivo / Almuerzo");
});

test("rehacer reemplaza lo que armó la IA; si el usuario lo edita, queda fijo", () => {
  const plan = P.parsePlan(REPLY);
  let s = P.applyPlanToSchedule(schedule(), plan).schedule;
  // el usuario edita la cena del lunes (el modal guarda sin source y con isCustom)
  s.lunes.cena = [{ name: "Sopa de la mamá", unitPrice: 0, isCustom: true }];
  const again = P.applyPlanToSchedule(s, { dias: { lunes: { almuerzo: [{ plato: "Lentejas", donde: "casa", precio: 3 }], cena: [{ plato: "Otra", donde: "casa", precio: 3 }] } } }).schedule;
  assert.equal(again.lunes.almuerzo[0].name, "Lentejas");
  assert.equal(again.lunes.cena[0].name, "Sopa de la mamá");
  // quitar el plan deja solo lo del usuario
  const cleared = P.clearPlanFromSchedule(again);
  assert.equal(cleared.lunes.almuerzo.length, 0);
  assert.equal(cleared.lunes.cena.length, 1);
  assert.equal(cleared.martes.almuerzo[0].name, "Ceviche con Fergis");
});

test("planCounts: cuenta calle/casa/tupper y almuerzos en la calle", () => {
  const s = P.applyPlanToSchedule(schedule(), P.parsePlan(REPLY)).schedule;
  const c = P.planCounts(s);
  assert.equal(c.almuerzos, 3);         // lun (tupper), mar (usuario), mié (tupper)
  assert.equal(c.almuerzoCalle, 0);     // el ceviche del usuario está como casa (sin origin de fuera)
  assert.equal(c.tupper, 2);
  assert.equal(c.total, 6.5 + 4 + 25 + 6.5); // las bebidas no cuentan
});

test("buildPlanDigest: junta Semana, La Canasta, porciones y lo ya decidido", () => {
  const rhythm = new Map([
    ["a", { name: "Arroz", status: "tienes", lastPrice: 4.2 }],
    ["b", { name: "Pollo", status: "toca", lastPrice: 12 }],
    ["c", { name: "Huevos", status: "pronto", lastPrice: 0.6 }],
  ]);
  const d = P.buildPlanDigest({
    blockStats: [
      { id: "almuerzo", current: 30, avg: 45, perDay: 15, daysPerWeek: 3, top: [{ name: "Menú", count: 9, avgPrice: 15 }], placeAvg: { calle: 3, casa: 2 } },
      { id: "transporte", current: 15, avg: 15 },
    ],
    ideal: { blocks: [{ id: "almuerzo", ideal: 40 }, { id: "transporte", ideal: 15 }] },
    learning: { blocks: { almuerzo: "Sueles almorzar en la calle 3 de 5 días" }, tip: "Lleva tupper" },
    rhythm,
    bundles: [{ name: "Arroz con pollo", portionsRemaining: 2, costPerPortion: 6.5, status: "active", mealType: "almuerzo" }, { name: "Viejo", portionsRemaining: 0, status: "completed" }],
    schedule: schedule(),
    todayKey: "jueves",
  });
  assert.deepEqual(Object.keys(d.semana), ["almuerzo"]);
  assert.equal(d.semana.almuerzo.aprendido, "Sueles almorzar en la calle 3 de 5 días");
  assert.deepEqual(d.tope_semana_perfecta, { almuerzo: 40 });
  assert.deepEqual(d.en_casa, ["Arroz (S/ 4.2)"]);
  assert.deepEqual(d.toca_comprar, ["Pollo (S/ 12)", "Huevos (S/ 0.6)"]);
  assert.equal(d.porciones_hechas.length, 1);
  assert.deepEqual(d.ya_decidido_por_el_usuario, { martes: { almuerzo: ["Ceviche con Fergis S/ 25"] } });
  assert.equal(d.consejo_de_semana, "Lleva tupper");
});

test("planWithAI: llama a Haiku desde el navegador y devuelve el plan", async () => {
  let sent;
  const fetchImpl = async (url, opts) => {
    sent = { url, opts, body: JSON.parse(opts.body) };
    return { ok: true, json: async () => ({ content: [{ type: "thinking", thinking: "…" }, { type: "text", text: REPLY }], usage: { input_tokens: 10, output_tokens: 20 } }) };
  };
  let usage = null;
  const plan = await P.planWithAI({ digest: { hoy: "lunes" }, apiKey: " sk-test ", fetchImpl, onUsage: (u) => { usage = u; } });
  assert.equal(sent.body.model, "claude-haiku-5-5");
  assert.equal(sent.opts.headers["anthropic-dangerous-direct-browser-access"], "true");
  assert.equal(sent.opts.headers["x-api-key"], "sk-test");
  assert.equal(plan.dias.lunes.almuerzo[0].plato, "Arroz con pollo");
  assert.equal(usage.output_tokens, 20);
  await assert.rejects(() => P.planWithAI({ digest: {}, apiKey: "" }), /clave/);
  await assert.rejects(() => P.planWithAI({ digest: {}, apiKey: "k", fetchImpl: async () => ({ ok: false, status: 401 }) }), /401/);
});

test("lo armado por la IA no cuenta como 'precio faltante' en el Schedule", () => {
  const res = resolveScheduleItems([
    { name: "Arroz con pollo", unitPrice: 6.5, source: "plan_ia", donde: "tupper" },
    { name: "Cosa rara", unitPrice: 3, isCustom: true },
  ], []);
  assert.equal(res.missingItems.length, 1);
  assert.equal(res.missingItems[0].name, "Cosa rara");
  assert.equal(res.resolvedItems[0].source, "plan_ia");
  assert.equal(res.resolvedItems[0].donde, "tupper");
});

test("guardar y leer el plan", () => {
  P.saveMealPlan({ at: 1, cocinar: [], comprar: [{ nombre: "Pollo", cantidad: "1 kg" }] });
  assert.equal(P.loadMealPlan().at, 1);
  assert.equal(P.shoppingListText(P.loadMealPlan()), "Pollo 1 kg");
  P.saveMealPlan(null);
  assert.equal(P.loadMealPlan(), null);
});
