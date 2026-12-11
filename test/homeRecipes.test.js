// Recetas de casa: desglose del Chef, correcciones que enseñan y agenda en el Schedule (datos inventados)
import test from "node:test";
import assert from "node:assert/strict";

const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };

const R = await import("../src/shopping/homeRecipes.js");
const { resolveScheduleItems } = await import("../src/shopping/mealSchedule.js");

const REPLY = JSON.stringify({
  dia: "mañana",
  comida: "Almuerzo",
  platos: [
    { nombre: "Arroz", metodo: "graneado", porciones: 3, ingredientes: [
      { nombre: "Arroz", cantidad: "1.5 tazas", costo: 1.2, tipo: "base" },
      { nombre: "Ajo", cantidad: "2 dientes", costo: 0.2, tipo: "condimento" },
      { nombre: "Sal", cantidad: "1 cdta", costo: 0.02, tipo: "condimento" },
      { nombre: "Aceite", cantidad: "2 cdas", costo: 0.3, tipo: "aceite" }] },
    { nombre: "Pollo frito", metodo: "frito", ingredientes: [
      { nombre: "Pollo", cantidad: "600 g", costo: 7.8, tipo: "base" },
      { nombre: "Harina", cantidad: "1/2 taza", costo: 0.4, tipo: "base" },
      { nombre: "Doña Gusta", cantidad: "1 sobre", costo: 0.5, tipo: "condimento" },
      { nombre: "Aceite para freír", cantidad: "1 taza", costo: 2, tipo: "ACEITE" },
      "Sal"], supuestos: ["Supuse que va empanizado"] },
    { nombre: "", ingredientes: [] },
  ],
  nota: "Con 3 porciones te sobra un tupper.",
});

test("looksLikeMealPlan: reconoce lo que van a comer, no lo que ya comió", () => {
  assert.equal(R.looksLikeMealPlan("Mañana vamos a almorzar arroz con pollo frito y papas precocidas fritas"), true);
  assert.equal(R.looksLikeMealPlan("mañana almorzamos tallarines rojos"), true);
  assert.equal(R.looksLikeMealPlan("El jueves vamos a cenar pollo al horno"), true);
  assert.equal(R.looksLikeMealPlan("Hoy voy a cocinar lentejas"), true);
  assert.equal(R.looksLikeMealPlan("almorcé un menú de 15 soles"), false);
  assert.equal(R.looksLikeMealPlan("compré 2kg de pollo"), false);
  assert.equal(R.looksLikeMealPlan("hoy almorzamos un menú de 15 soles"), false);
  assert.equal(R.looksLikeMealPlan("hoy almorzamos ceviche, S/ 25"), false);
  assert.equal(R.looksLikeMealPlan("¿cuánto gasté hoy?"), false);
});

test("parseBreakdown: separa platos, normaliza tipos y porciones", () => {
  const b = R.parseBreakdown(`ok\n${REPLY}`);
  assert.equal(b.day, "manana");
  assert.equal(b.mealType, "almuerzo");
  assert.equal(b.dishes.length, 2);
  assert.equal(b.dishes[1].portions, 2);            // sin porciones → 2
  assert.equal(b.dishes[1].ingredients[3].kind, "aceite");
  assert.equal(b.dishes[1].ingredients[4].name, "Sal");
  assert.deepEqual(b.dishes[1].assumptions, ["Supuse que va empanizado"]);
  assert.equal(R.parseBreakdown("nada"), null);
  assert.equal(R.parseBreakdown('{"platos": []}'), null);
});

test("guardar la receta corregida aprende lo que se quitó y agregó", () => {
  store.clear();
  const b = R.parseBreakdown(REPLY);
  const pollo = b.dishes[1];
  const proposed = pollo.ingredients.map((i) => ({ ...i }));
  // José: no va empanizado, y siempre lleva sillao
  const final = pollo.ingredients.filter((i) => i.name !== "Harina").concat([{ name: "Sillao", qty: "2 cdas", cost: 0.3, kind: "condimento" }]);
  const r = R.saveRecipeFromDish({ ...pollo, ingredients: final, portions: 3 }, { proposed });
  assert.equal(r.key, "pollo frito");
  assert.equal(r.totalCost, 10.6);
  assert.equal(r.costPerPortion, Math.round((r.totalCost / 3) * 100) / 100);
  const h = R.loadHabits();
  assert.deepEqual(h.removed, { harina: 1 });
  assert.deepEqual(h.added, { sillao: 1 });
  // volver a guardar el mismo plato actualiza (no duplica) y cuenta las veces
  const r2 = R.saveRecipeFromDish({ name: "Pollo  Frito", ingredients: final, portions: 2 });
  assert.equal(R.loadRecipes().length, 1);
  assert.equal(r2.id, r.id);
  assert.equal(r2.timesPlanned, 2);
  assert.equal(R.findRecipe("pollo frito").portions, 2);
});

test("costumbres: condimentos usuales y lo que suele quitar van al contexto de la IA", () => {
  store.clear();
  R.saveRecipeFromDish({ name: "Pollo frito", ingredients: [{ name: "Pollo", kind: "base", cost: 7 }, { name: "Doña Gusta", kind: "condimento" }, { name: "Sillao", kind: "condimento" }] });
  R.saveRecipeFromDish({ name: "Lomo saltado", ingredients: [{ name: "Carne", kind: "base", cost: 12 }, { name: "Sillao", kind: "condimento" }, { name: "Aceite", kind: "aceite" }] });
  R.saveRecipeFromDish({ name: "Arroz chaufa", ingredients: [{ name: "Arroz", kind: "base" }, { name: "Sillao", kind: "condimento" }, { name: "Doña Gusta", kind: "condimento" }] }, { proposed: [{ name: "Arroz" }, { name: "Kion" }] });
  const h = R.kitchenHabits();
  assert.equal(h.condimentos_usuales[0], "Sillao (en 3 de 3 platos)");
  assert.ok(h.condimentos_usuales.includes("Doña Gusta (en 2 de 3 platos)"));
  assert.ok(!h.condimentos_usuales.some((x) => x.startsWith("Aceite")));
  assert.deepEqual(h.suele_quitar, ["kion (1 vez)"]);
  const ctx = R.buildBreakdownContext({ text: "mañana almorzamos chaufa", products: [{ name: "Arroz Costeño", price: 4.2, unit: "kg" }, { name: "Gratis", price: 0 }], today: "2026-12-10" });
  assert.deepEqual(ctx.biblioteca, ["Arroz Costeño: S/ 4.2 por kg"]);
  assert.equal(ctx.recetas_de_la_casa.length, 3);
  assert.equal(ctx.pedido, "mañana almorzamos chaufa");
});

test("resolvePlanDay: hoy, mañana y días de la semana con fecha local", () => {
  // 2026-12-10 es jueves
  assert.deepEqual(R.resolvePlanDay("hoy", "2026-12-10"), { dayKey: "jueves", iso: "2026-12-10" });
  assert.deepEqual(R.resolvePlanDay("manana", "2026-12-10"), { dayKey: "viernes", iso: "2026-12-11" });
  assert.deepEqual(R.resolvePlanDay("mañana", "2026-12-31"), { dayKey: "viernes", iso: "2027-01-01" });
  assert.deepEqual(R.resolvePlanDay("lunes", "2026-12-10"), { dayKey: "lunes", iso: "2026-12-14" });
  assert.deepEqual(R.resolvePlanDay("jueves", "2026-12-10"), { dayKey: "jueves", iso: "2026-12-10" });
});

test("scheduleDishes: agenda para esa fecha, respeta lo del usuario y se borra al pasar", () => {
  const sched = {
    viernes: {
      almuerzo: [{ name: "Menú Ejecutivo / Almuerzo", unitPrice: 14, isCustom: false }, { name: "Chicha", unitPrice: 2, isCustom: true }],
      bebidas: [{ name: "Volt", isCustom: true }],
    },
  };
  const recipes = [{ id: "rc1", name: "Arroz", portions: 3, totalCost: 1.72, costPerPortion: 0.57 }, { id: "rc2", name: "Pollo frito", portions: 3, totalCost: 10.6, costPerPortion: 3.53 }];
  let out = R.scheduleDishes(sched, { dayKey: "viernes", mealType: "almuerzo", forDate: "2026-12-11", recipes });
  assert.deepEqual(out.viernes.almuerzo.map((i) => i.name), ["Chicha", "Arroz", "Pollo frito"]);
  assert.equal(out.viernes.almuerzo[2].forDate, "2026-12-11");
  assert.equal(out.viernes.almuerzo[2].unitPrice, 3.53);
  // volver a agendar la misma fecha reemplaza, no duplica
  out = R.scheduleDishes(out, { dayKey: "viernes", mealType: "almuerzo", forDate: "2026-12-11", recipes: [recipes[1]] });
  assert.deepEqual(out.viernes.almuerzo.map((i) => i.name), ["Chicha", "Pollo frito"]);
  // el costo de la receta no es "precio faltante"
  const res = resolveScheduleItems(out.viernes.almuerzo, []);
  assert.deepEqual(res.missingItems.map((m) => m.name), ["Chicha"]);
  assert.equal(res.resolvedItems[1].recipeId, "rc2");
  // pasado el día, se quita solo
  assert.equal(R.pruneExpiredDishes(out, "2026-12-11").changed, false);
  const pr = R.pruneExpiredDishes(out, "2026-12-12");
  assert.equal(pr.changed, true);
  assert.deepEqual(pr.schedule.viernes.almuerzo.map((i) => i.name), ["Chicha"]);
});

test("breakdownMeal: llama a Haiku desde el navegador y lee el desglose", async () => {
  let sent;
  const fetchImpl = async (url, opts) => {
    sent = JSON.parse(opts.body);
    sent.headers = opts.headers;
    return { ok: true, json: async () => ({ content: [{ type: "thinking", thinking: "…" }, { type: "text", text: REPLY }], usage: { input_tokens: 9, output_tokens: 9 } }) };
  };
  let usage;
  const b = await R.breakdownMeal({ context: { pedido: "x" }, apiKey: " k ", fetchImpl, onUsage: (u) => { usage = u; } });
  assert.equal(sent.model, "claude-haiku-5-5");
  assert.equal(sent.headers["anthropic-dangerous-direct-browser-access"], "true");
  assert.equal(sent.headers["x-api-key"], "k");
  assert.equal(b.dishes[0].name, "Arroz");
  assert.equal(usage.input_tokens, 9);
  await assert.rejects(() => R.breakdownMeal({ context: {}, apiKey: "" }), /clave/);
  await assert.rejects(() => R.breakdownMeal({ context: {}, apiKey: "k", fetchImpl: async () => ({ ok: false, status: 429 }) }), /429/);
  const abort = Object.assign(new Error("aborted"), { name: "AbortError" });
  await assert.rejects(() => R.breakdownMeal({ context: {}, apiKey: "k", fetchImpl: async () => ({ ok: true, json: async () => { throw abort; } }) }), /tardó/);
});
