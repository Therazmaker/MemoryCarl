// Carl, coach de dinero. Correr con TZ=America/Lima para el caso real.
import test from "node:test";
import assert from "node:assert/strict";

// coach.js usa el motor de Semana, que necesita localStorage al cargar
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

const C = await import("../src/finance/coach.js");
const { isSpendingEntry } = await import("../src/finance/weeklyHouseEngine.js");

const at = (k, h = 12) => `${k}T${String(h).padStart(2, "0")}:00:00`;
const exp = (k, amount, extra = {}) => ({ id: `e_${k}_${amount}_${Math.random().toString(36).slice(2)}`, type: "expense", date: at(k), amount, category: "Comida", note: "Almuerzo", accountId: "bcp", ...extra });
const inc = (k, amount, extra = {}) => ({ id: `i_${k}_${amount}`, type: "income", date: at(k), amount, category: "Sueldo", accountId: "bcp", ...extra });
const TODAY = new Date(2026, 11, 22, 9);

const items = [
  { id: "c_alq", monthKey: "2027-01", type: "commitment", name: "Alquiler", amount: 800, pendingAmount: 800, dueDay: 5, status: "pending" },
  { id: "c_int", monthKey: "2026-12", type: "commitment", name: "Internet Movistar", amount: 99, pendingAmount: 99, dueDay: 24, status: "pending" },
  { id: "d_tar", monthKey: "2026-12", type: "debt", name: "Tarjeta Interbank", amount: 200, pendingAmount: 200, quotaExpected: 200, dueDay: 26, status: "pending" },
  { id: "c_luz", monthKey: "2026-12", type: "commitment", name: "Luz", amount: 90, dueDay: 8, status: "paid" },
];
const plans = {
  "2026-12": { periods: { q15: { income: 1500, fergisIncome: 500, rows: [{ id: "r1", itemId: "c_int", label: "Internet", amount: 99, payer: "fergis" }] }, q30: { income: 1500, fergisIncome: 500, rows: [] } } },
};
const accounts = [{ id: "bcp", name: "BCP", type: "bank", balance: 860 }, { id: "tc", name: "Tarjeta", type: "card", balance: -500 }];

test("payWindow: del cobro al día antes del siguiente (15 y último)", () => {
  assert.deepEqual(C.payWindow("2026-12-22"), { from: "2026-12-15", nextPay: "2026-12-31", monthKey: "2026-12", period: "q15", nextPeriod: { monthKey: "2026-12", period: "q30" } });
  const fin = C.payWindow("2026-12-31");
  assert.equal(fin.from, "2026-12-31");
  assert.equal(fin.nextPay, "2027-01-15");
  assert.equal(fin.period, "q30");
  assert.equal(fin.monthKey, "2026-12");
  const ene = C.payWindow("2027-01-05");
  assert.equal(ene.from, "2026-12-31");
  assert.equal(ene.monthKey, "2026-12");
  assert.equal(C.payWindow("2027-02-28").nextPay, "2027-03-15");
  assert.equal(C.payWindow("2027-02-14").from, "2027-01-31");
});

test("hoy: plata en cuentas menos lo tuyo que vence antes del cobro, entre los días que faltan", () => {
  const movements = [exp("2026-12-22", 12), exp("2026-12-21", 38), inc("2026-12-15", 1500)];
  const m = C.buildCoachModel({ movements, accounts, plans, items, today: TODAY });
  assert.equal(m.cashNow, 860); // la tarjeta no es plata
  // Internet lo paga Fergis (Hoja de Ruta); la tarjeta (26) sí; el alquiler vence después del cobro
  assert.equal(m.reserved, 200);
  assert.equal(m.free, 660);
  assert.equal(m.window.daysLeft, 9);
  assert.equal(m.spentToday, 12);
  assert.equal(m.spentYesterday, 38);
  assert.equal(m.daily, 74.67);
  assert.equal(m.incomeWindow.total, 2000);
  assert.equal(m.incomeWindow.fergis, 500);
  const kinds = m.upcoming.map((u) => `${u.kind}:${u.label}`);
  assert.deepEqual(kinds, ["pay:Internet Movistar", "pay:Tarjeta Interbank", "payday:Cobran", "pay:Alquiler"]);
  assert.equal(m.upcoming[0].payer, "fergis");
  assert.equal(m.upcoming[2].amount, 2000);
  assert.equal(m.afterPayTotal, 800);
  assert.equal(m.streak, 2);
});

test("mover un pago lo saca de antes del cobro; el extra aparece", () => {
  const coach = { postponed: { d_tar: "2027-01-02" }, extras: [{ id: "x1", person: "fergis", amount: 300, date: "2026-12-27", note: "cachuelo" }] };
  const m = C.buildCoachModel({ movements: [], accounts, plans, items, coach, today: TODAY });
  assert.equal(m.reserved, 0);
  assert.equal(m.free, 860);
  const tar = m.upcoming.find((u) => u.label === "Tarjeta Interbank");
  assert.equal(tar.date, "2027-01-02");
  assert.equal(tar.moved, true);
  assert.ok(m.upcoming.some((u) => u.kind === "extra" && u.amount === 300 && /Fergis/.test(u.label)));
  assert.equal(m.afterPayTotal, 1000);
});

test("lo vencido aparece y Carl lo dice", () => {
  const late = [{ id: "c_agua", monthKey: "2026-12", type: "commitment", name: "Agua", amount: 60, dueDay: 10, status: "pending" }];
  const m = C.buildCoachModel({ movements: [], accounts, plans, items: late, today: TODAY });
  assert.equal(m.overdue.length, 1);
  assert.ok(m.upcoming.some((u) => u.kind === "late" && u.label === "Agua"));
  assert.ok(C.ruleMessage(m).some((l) => /Agua ya venció/.test(l)));
});

test("si lo que vence es más que lo que hay, Carl avisa cuánto falta", () => {
  const m = C.buildCoachModel({ movements: [], accounts: [{ id: "bcp", type: "bank", balance: 100 }], plans, items, today: TODAY });
  assert.equal(m.free, -100);
  assert.equal(m.daily, 0);
  assert.match(C.ruleMessage(m)[0], /Faltan S\/ 100/);
});

test("pregunta: un gasto que se sale de lo normal en su categoría", () => {
  const taxis = ["2026-11-01", "2026-11-08", "2026-11-15", "2026-11-22", "2026-12-01"].map((k) => exp(k, 15, { category: "Taxi", note: "Taxi" }));
  const big = exp("2026-12-19", 60, { category: "Taxi", note: "Taxi" });
  const m = C.buildCoachModel({ movements: [...taxis, big], accounts, today: TODAY });
  assert.equal(m.question.id, big.id);
  assert.match(m.question.text, /S\/ 60 en taxi.*S\/ 15/);
  const m2 = C.buildCoachModel({ movements: [...taxis, big], accounts, coach: { answers: { [big.id]: "puntual" } }, today: TODAY });
  assert.equal(m2.question, null);
});

test("de dónde sale y a dónde va: por persona y grupo, con lo no anotado aparte", () => {
  const movements = [
    exp("2026-11-05", 800, { commitmentId: "c_alq", category: "Compromisos", note: "Compromisos · Alquiler" }),
    exp("2026-11-06", 300, { category: "Luz y agua", paidBy: "fergis", accountId: "ext_fergis", noAccountDebit: true }),
    exp("2026-11-10", 50, { category: "Taxi", note: "Taxi" }),
    exp("2026-11-12", 200, { debtId: "d_tar", category: "Deudas" }),
    exp("2026-11-20", 340, { category: "No anotado", kind: "unrecorded" }),
    exp("2026-11-21", 120, { category: "Comida", kind: "unrecorded", note: "No anotado · estimado" }),
    inc("2026-11-15", 1500),
  ];
  const f = C.buildFlow({ movements, plans: { "2026-11": plans["2026-12"] }, coach: { extras: [{ id: "x", person: "fergis", amount: 200, date: "2026-11-25" }] }, monthKey: "2026-11" });
  assert.equal(f.totalIn, 4200);
  assert.equal(f.inMe, 3000);
  assert.equal(f.inFergis, 1200);
  assert.equal(f.shareMe, 71);
  const by = Object.fromEntries(f.groups.map((x) => [x.id, x]));
  assert.equal(by.casa.total, 1100);
  assert.equal(by.casa.fergis, 300);
  assert.equal(by.deudas.total, 200);
  assert.equal(by.transporte.total, 50);
  assert.equal(by.comida.total, 120); // lo ya repartido cuenta en su grupo
  assert.equal(by.no_anotado.unrec, 340);
  assert.equal(f.groups[f.groups.length - 1].id, "no_anotado");
  assert.equal(f.unrecorded, 340);
  assert.equal(f.totalOut, 1810);
  assert.equal(f.left, 2390);
});

test("cuadre: la diferencia se reparte como tus días normales y suma lo mismo", () => {
  const movements = [
    ...Array.from({ length: 10 }, (_, i) => exp(`2026-12-${String(i + 1).padStart(2, "0")}`, 20, { category: "Comida" })),
    ...Array.from({ length: 5 }, (_, i) => exp(`2026-12-${String(i + 1).padStart(2, "0")}`, 10, { category: "Taxi" })),
    exp("2026-12-03", 800, { commitmentId: "c" }),
  ];
  const parts = C.estimateUnrecordedSplit(movements, 340, "2026-12-22");
  assert.deepEqual(parts.map((p) => p.category), ["Comida", "Taxi", "No sé"]);
  assert.equal(parts.reduce((s, p) => s + p.amount, 0), 340);
  assert.equal(parts[0].amount, 218);
  assert.deepEqual(C.estimateUnrecordedSplit([], 50, "2026-12-22"), [{ category: "No sé", amount: 50 }]);
  assert.equal(C.cuadreDiff(1200, 860), 340);
});

test("lo no anotado no cuenta en Semana ni como gasto del día", () => {
  const u = exp("2026-12-22", 340, { category: "No anotado", kind: "unrecorded" });
  assert.equal(isSpendingEntry(u), false);
  assert.equal(C.isDailySpend(u), false);
  const m = C.buildCoachModel({ movements: [u], accounts, today: TODAY });
  assert.equal(m.spentToday, 0);
  assert.equal(m.unrecordedPending.length, 1);
  assert.ok(C.ruleMessage(m).some((l) => /cuadre sin repartir/.test(l)));
});

test("chat: entiende pagos movidos, extras y repartos", () => {
  const r = C.parseChatReply('```json\n{"respuesta":"Listo, lo muevo.","acciones":[{"tipo":"mover_pago","pago":"el internet","fecha":"2027-01-02"},{"tipo":"extra","persona":"Fergis","monto":"300","fecha":"2026-12-27","nota":"cachuelo"},{"tipo":"repartir_no_anotado","partes":[{"categoria":"Comida","monto":200}]},{"tipo":"mover_pago","pago":"x","fecha":"mañana"}]}\n```');
  assert.equal(r.reply, "Listo, lo muevo.");
  assert.deepEqual(r.actions.map((a) => a.type), ["postpone", "extra", "split"]);
  assert.equal(r.actions[1].person, "fergis");
  assert.equal(r.actions[1].amount, 300);
  assert.deepEqual(C.parseChatReply("Hola José").actions, []);
  assert.equal(C.matchItem(items, "el internet").id, "c_int");
  assert.equal(C.matchItem(items, "la tarjeta").id, "d_tar");
  assert.equal(C.matchItem(items, "luz"), null); // ya pagada
});

test("coachChat y el saludo llaman a Haiku desde el navegador", async () => {
  const seen = [];
  const fetchImpl = async (url, opts) => {
    const body = JSON.parse(opts.body);
    seen.push(body);
    assert.equal(opts.headers["anthropic-dangerous-direct-browser-access"], "true");
    const isChat = /José:/.test(body.messages[0].content);
    const text = isChat ? '{"respuesta":"Anotado.","acciones":[{"tipo":"extra","persona":"fergis","monto":150}]}' : "Vas bien, José.";
    return { ok: true, json: async () => ({ content: [{ type: "text", text }], usage: { input_tokens: 1, output_tokens: 1 } }) };
  };
  const res = await C.coachChat({ digest: {}, message: "Fergis hizo 150", history: [{ q: "a", a: "b" }], apiKey: "k", fetchImpl });
  assert.equal(res.actions[0].amount, 150);
  assert.equal(seen[0].model, "claude-haiku-5-5");
  assert.equal(await C.coachDailyMessage({ digest: {}, apiKey: "k", fetchImpl }), "Vas bien, José.");
  await assert.rejects(() => C.coachChat({ digest: {}, message: "  ", apiKey: "k", fetchImpl }));
  await assert.rejects(() => C.coachDailyMessage({ digest: {}, apiKey: "", fetchImpl }));
});

test("la pestaña de Carl se dibuja en sus tres vistas", async () => {
  globalThis.window = globalThis;
  globalThis.document = { getElementById: () => null, querySelectorAll: () => [] };
  globalThis.state = {
    financeLedger: [exp("2026-12-20", 25), inc("2026-12-15", 1500), exp("2026-12-21", 340, { category: "No anotado", kind: "unrecorded" })],
    financeAccounts: accounts,
    financeMeta: { quincenaPlans: plans },
  };
  globalThis.financeMissionControlModel = (mk) => ({ items: items.filter((i) => i.monthKey === mk) });
  const ui = await import("../src/finance/coach-ui.js");
  let html = ui.renderCoachTab();
  assert.match(html, /HOY PUEDES USAR/);
  assert.match(html, /LO QUE VIENE/);
  assert.match(html, /SIN REPARTIR/);
  window.coachSetView("rio");
  html = ui.renderCoachTab();
  assert.match(html, /ENTRÓ/);
  window.coachSetView("cuadre");
  html = ui.renderCoachTab();
  assert.match(html, /CUÁNTO HAY HOY EN BCP/);
  assert.match(html, /Sí, repártelo así/);
});
