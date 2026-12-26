// Lo que comieron → cruce con compras → semana estándar → compra de la semana (datos inventados)
import test from "node:test";
import assert from "node:assert/strict";
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const E = await import("../src/shopping/eatenLog.js");
const R = await import("../src/shopping/homeRecipes.js");
const { learnRhythm } = await import("../src/shopping/basketEngine.js");

const today = "2026-12-26";
const products = [
  { id: "po", name: "Pollo", price: 10, unit: "kg", category: "Pollo" },
  { id: "ar", name: "Arroz", price: 4, category: "Abarrotes" },
  { id: "ac", name: "Aceite", price: 6, category: "Abarrotes" },
  { id: "le", name: "Leche", price: 3, category: "Lácteos y huevos" },
  { id: "to", name: "Tomate", price: 2, category: "Verduras" },
];
const ing = (name, qty, cost, kind = "base") => ({ name, qty, cost, kind });
const pollo = { name: "Pollo guisado", mealType: "almuerzo", portions: 3, ingredients: [ing("Pollo", "500 g", 5), ing("Aceite para freír", "2 cdas", 0.3, "aceite"), ing("Sal", "1 cdta", 0.02, "condimento")] };
const arroz = { name: "Arroz", mealType: "almuerzo", portions: 3, ingredients: [ing("Arroz", "2 tazas", 1.5)] };
const day = (n) => `2026-12-${String(n).padStart(2, "0")}`;
const logOf = (days, dishes) => days.reduce((l, n) => E.addEaten(l, { date: day(n), dishes }).log, E.normalizeLog(null));

test("distingue lo que ya comieron de lo que van a comer y de un gasto", () => {
  assert.equal(E.looksLikeEaten("Hoy almorcé pollo guisado con arroz"), true);
  assert.equal(E.looksLikeEaten("Anoche cenamos lentejas"), true);
  assert.equal(E.looksLikeEaten("Mañana almorzamos arroz con pollo"), false);
  assert.equal(E.looksLikeEaten("Hoy almorzamos arroz con pollo", { hour: 9 }), false);
  assert.equal(E.looksLikeEaten("Hoy almorzamos arroz con pollo", { hour: 15 }), true);
  assert.equal(E.looksLikeEaten("Almorcé un menú de 15 soles"), false);
  assert.equal(E.looksLikeEaten("¿Qué comí ayer?"), false);
});

test("el día siempre es pasado", () => {
  assert.equal(E.resolvePastDay("ayer", today), "2026-12-25");
  assert.equal(E.resolvePastDay("sabado", today), today);
  assert.equal(E.resolvePastDay("domingo", today), "2026-12-20");
  assert.equal(E.resolvePastDay("2026-12-30", today), today);
});

test("anotar dos veces el mismo plato no lo duplica; calle y sobras no gastan ingredientes", () => {
  let { log } = E.addEaten(null, { date: today, dishes: [pollo, { ...arroz, leftover: true }] });
  ({ log } = E.addEaten(log, { date: today, dishes: [pollo, { name: "Hamburguesa", mealType: "cena", place: "calle", ingredients: [ing("Pan", "1", 1)] }] }));
  assert.equal(log.entries.length, 2);
  const alm = log.entries.find((e) => e.mealType === "almuerzo");
  assert.deepEqual(alm.dishes.map((d) => d.name).sort(), ["Arroz", "Pollo guisado"]);
  assert.equal(alm.dishes.find((d) => d.name === "Arroz").ingredients.length, 0);
  assert.equal(log.entries.find((e) => e.mealType === "cena").dishes[0].ingredients.length, 0);
});

test("cruza con las compras de La Canasta y del chat de Finanzas", () => {
  const purchases = E.allPurchases({
    products, history: [{ id: "h", date: day(23), items: [{ name: "Pollo", productId: "po", price: 10, qty: 1 }] }],
    movements: [
      { id: "1", type: "expense", category: "Mercado", date: `${day(24)}T12:00:00`, items: [{ name: "Aceite", qty: 1, amount: 6 }] },
      { id: "2", type: "expense", category: "Comida en la Calle", date: `${day(24)}T12:00:00`, items: [{ name: "Arroz", qty: 1, amount: 9 }] },
      { id: "3", type: "expense", category: "Mercado", date: `${day(24)}T12:00:00` },
    ],
  });
  assert.equal(purchases.length, 2);
  const { log } = E.addEaten(null, { date: day(25), dishes: [pollo, arroz] });
  const c = Object.fromEntries(E.crossEntry(log.entries[0], { purchases, products }).map((x) => [x.name, x.daysBefore]));
  assert.deepEqual(c, { Pollo: 2, "Aceite para freír": 1, Sal: null, Arroz: null });
});

test("lo comprado que no aparece en ninguna comida", () => {
  const log = logOf([15, 20, 24], [pollo]);
  const purchases = [{ date: day(20), items: [{ name: "Tomate", productId: "to" }, { name: "Pollo", productId: "po" }] }];
  assert.deepEqual(E.unusedPurchases(log, { purchases, products, today }).map((x) => x.name), ["Tomate"]);
});

test("semana estándar: pide 5 días, reparte por días anotados y respeta lo fijado a mano", () => {
  assert.equal(E.standardWeek(logOf([20, 21], [pollo]), { today }).ready, false);
  let log = logOf([20, 21, 22, 23, 24, 25, 26], [arroz]);
  log = E.addEaten(log, { date: day(22), dishes: [pollo] }).log;
  let w = E.standardWeek(log, { today });
  assert.equal(w.ready, true);
  assert.deepEqual(w.dishes.map((d) => [d.name, d.perWeek]), [["Arroz", 7], ["Pollo guisado", 1]]);
  log = E.setDishPerWeek(log, "almuerzo|pollo guisado", 3);
  w = E.standardWeek(log, { today });
  assert.equal(w.dishes.find((d) => d.key === "pollo guisado").perWeek, 3);
  log = E.setDishPerWeek(log, "almuerzo|pollo guisado", 0);
  assert.deepEqual(E.standardWeek(log, { today }).hidden.map((d) => d.name), ["Pollo guisado"]);
});

test("un plato suelto en cuatro semanas no entra a la semana", () => {
  let log = logOf([5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24], [arroz]);
  log = E.addEaten(log, { date: day(12), dishes: [pollo] }).log;
  const w = E.standardWeek(log, { today });
  assert.deepEqual(w.dishes.map((d) => d.name), ["Arroz"]);
  assert.deepEqual(w.hidden.map((d) => d.name), ["Pollo guisado"]);
});

test("la compra junta semana, lo planeado, lo que toca y lo que falta, sin repetir", () => {
  let log = logOf([20, 21, 22, 23, 24, 25, 26], [arroz]);
  log = E.addEaten(log, { date: day(22), dishes: [pollo] }).log;
  log = E.addEaten(log, { date: day(24), dishes: [pollo] }).log;
  const recipes = [{ id: "r1", key: "pollo guisado", name: "Pollo guisado", ingredients: pollo.ingredients }];
  const schedule = { lunes: { almuerzo: [{ recipeId: "r1", forDate: day(28) }, { recipeId: "r1", forDate: "2027-01-20" }] } };
  const purchases = [day(4), day(11), day(18)].map((date) => ({ date, items: [{ name: "Leche", productId: "le", qty: 2, price: 3 }] }));
  purchases.push({ date: day(20), items: [{ name: "Aceite", productId: "ac", qty: 1, price: 6 }] });
  const rhythm = learnRhythm(purchases, { products, now: new Date(`${today}T12:00:00`) });
  const missing = [{ id: "m", name: "Tomate" }, { id: "n", name: "Arroz" }];
  const args = { log, recipes, schedule, purchases, rhythm, missing, products, today };
  const { items, sources } = E.buildWeeklyList(args);
  const by = Object.fromEntries(items.map((i) => [i.name, i]));
  assert.equal(items.length, new Set(items.map((i) => i.key)).size);
  assert.equal(by.Pollo.qty, 1); // 2 veces × 500 g; lo planeado no se suma encima
  assert.equal(by.Pollo.unit, "kg");
  assert.equal(by.Arroz.qty, 3); // 7 × 1.5 / 4 = 2.6
  assert.match(by.Arroz.why, /Se acabó/);
  assert.equal(by.Leche.qty, 2);
  assert.ok(by.Tomate);
  assert.equal(by.Aceite, undefined); // comprado hace 6 días
  assert.equal(by.Sal.off, true);
  assert.equal(sources.planned, 1);

  // Aprende de lo que corrigió
  const rows = (leche) => [{ key: "p:le", qty: 2, off: leche }, { key: "p:ar", qty: 3, off: false, boughtQty: 1 }];
  let l2 = E.learnFromList(log, rows(true));
  assert.equal(E.buildWeeklyList({ ...args, log: l2 }).items.find((i) => i.key === "p:le").off, false);
  l2 = E.learnFromList(l2, rows(true));
  const again = E.buildWeeklyList({ ...args, log: l2 }).items;
  assert.equal(again.find((i) => i.key === "p:le").off, true);
  assert.equal(again.find((i) => i.key === "p:ar").qty, 1);
});

test("cantidades escritas", () => {
  assert.deepEqual(E.parseQty("600 g"), { kg: 0.6 });
  assert.deepEqual(E.parseQty("1/2 kg"), { kg: 0.5 });
  assert.deepEqual(E.parseQty("½ kg"), { kg: 0.5 });
  assert.deepEqual(E.parseQty("3 unidades"), { u: 3 });
  assert.equal(E.parseQty("1 taza"), null);
  assert.equal(E.parseQty("al gusto"), null);
});

test("nube: une sin perder, gana lo más nuevo y lo borrado no vuelve", () => {
  store.clear();
  assert.equal(E.kitchenPayload(), null);
  const a = E.addEaten(null, { date: day(20), dishes: [arroz] }, { now: 100 }).log;
  const b = E.addEaten(null, { date: day(21), dishes: [arroz] }, { now: 100 }).log;
  assert.equal(E.mergeEaten(a, b).entries.length, 2);
  assert.equal(E.mergeEaten(a, a).changed, false);
  const gone = E.removeEaten(a, a.entries[0].id, { now: 200 });
  assert.equal(E.mergeEaten(gone, a).entries.length, 0);
  assert.equal(E.mergeEaten(a, gone).entries.length, 0);

  const r = R.saveRecipeFromDish(pollo, { eaten: true, now: 100 });
  assert.equal(r.timesEaten, 1); assert.equal(r.timesPlanned, 0);
  const cloud = E.kitchenPayload();
  R.deleteRecipe(r.id); E.markRecipeDeleted(r.key, { now: 200 });
  E.mergeKitchenFromCloud(cloud);
  assert.equal(R.loadRecipes().length, 0);
  store.clear();
  assert.equal(E.mergeKitchenFromCloud(cloud), true);
  assert.equal(R.loadRecipes().length, 1);
  assert.equal(E.mergeKitchenFromCloud(cloud), false);
});

test("el desglose de lo comido lee comida, lugar y sobras por plato", () => {
  const b = R.parseBreakdown(JSON.stringify({ dia: "ayer", comida: "almuerzo", platos: [
    { nombre: "Avena", comida: "desayuno", lugar: "casa", ingredientes: ["Avena"] },
    { nombre: "Menú", comida: "almuerzo", lugar: "calle", ingredientes: [] },
    { nombre: "Arroz", comida: "cena", sobras: true, ingredientes: [] }] }));
  assert.deepEqual(b.dishes.map((d) => [d.mealType, d.place, d.leftover]), [["desayuno", undefined, undefined], ["almuerzo", "calle", undefined], ["cena", undefined, true]]);
  assert.equal(R.buildBreakdownContext({ text: "x", recipes: [], habits: {}, eaten: true }).modo, "ya_comido");
});

test("calendario: lo registrado, lo planeado y lo de siempre, cada uno en su casilla", () => {
  // 21-dic-2026 es lunes; hoy, sábado 26
  let log = logOf([14, 15, 16, 21, 22], [arroz]);
  log = E.addEaten(log, { date: day(14), dishes: [pollo] }).log;
  log = E.addEaten(log, { date: day(20), dishes: [pollo, arroz] }).log;
  const schedule = { sabado: { cena: [{ recipeId: "r", name: "Sopa", forDate: today }], almuerzo: [] } };
  const c = E.weekCalendar(log, { today, schedule });
  assert.equal(c.monday, "2026-12-21");
  assert.equal(c.days[0].meals.almuerzo.kind, "real");
  assert.equal(c.days[2].meals.almuerzo.kind, "empty"); // pasado y sin anotar: no se inventa
  assert.equal(c.days[5].meals.cena.kind, "plan");
  assert.equal(c.filled, 2);
  assert.equal(E.weekCalendar(log, { today, offset: -1 }).days[0].iso, "2026-12-14");
  // El pollo va al lunes o domingo, los días en que lo comieron, y con su arroz
  const di = c.ideal.findIndex((d) => d.almuerzo.some((x) => x.key === "pollo guisado"));
  assert.ok([0, 6].includes(di));
  assert.ok(c.ideal[di].almuerzo.some((x) => x.key === "arroz"));
  for (const d of c.week.dishes) assert.equal(c.ideal.filter((x) => x.almuerzo.includes(d)).length, d.perWeek);
  assert.equal(E.dishEmoji("Arroz con pollo"), "🍗");
  assert.equal(E.dishEmoji("Pan con queso"), "🥪");
  assert.equal(E.dishEmoji("Fresas"), "🍎");
});

test("ingrediente sin compra: se dice por qué, se deshace y no se pierde al volver a anotar", () => {
  let { log } = E.addEaten(null, { date: day(25), dishes: [arroz] });
  const id = log.entries[0].id;
  const why = () => E.crossEntry(log.entries[0], { purchases: [], products })[0].why;
  assert.equal(why(), "");
  log = E.setIngredientSource(log, id, "Arroz", "regalo");
  assert.equal(why(), "regalo");
  ({ log } = E.addEaten(log, { date: day(25), dishes: [arroz] }));
  assert.equal(why(), "regalo");
  // Si luego aparece la compra, manda la compra
  const c = E.crossEntry(log.entries[0], { purchases: [{ date: day(25), items: [{ name: "Arroz", productId: "ar" }] }], products })[0];
  assert.equal(c.daysBefore, 0); assert.equal(c.why, "");
  log = E.setIngredientSource(log, id, "Arroz", "");
  assert.equal(why(), "");
});

test("«S/. 15» es un gasto y la merienda se guarda como merienda", () => {
  for (const t of ["Hoy almorcé un menú S/. 15", "Hoy almorcé un menú S/.15", "Hoy almorcé un menú S/ 15"]) assert.equal(E.looksLikeEaten(t), false);
  assert.equal(R.looksLikeMealPlan("Mañana vamos a almorzar un menú S/. 15"), false);
  assert.equal(R.saveRecipeFromDish({ name: "Fruta", mealType: "merienda", portions: 1, ingredients: [ing("Plátano", "1", 0.5)] }).mealType, "merienda");
});
