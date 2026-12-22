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
  assert.ok(C.ruleMessage(m).some((l) => /Agua quedó pendiente/.test(l)));
});

test("aunque lo que vence sea más que lo que hay, Carl no alarma: pregunta por lo de hoy", () => {
  const m = C.buildCoachModel({ movements: [], accounts: [{ id: "bcp", type: "bank", balance: 100 }], plans, items, today: TODAY });
  const text = C.ruleMessage(m).join(" ");
  assert.match(text, /¿Qué tienes hoy\?/);
  assert.match(text, /El 31 de diciembre cobras/);
  assert.doesNotMatch(text, /-\s?\d|negativ|no puedes|faltar[ií]an/i);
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
  assert.deepEqual(C.parseChatReply("Hola Carlos").actions, []);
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
    const isChat = /Carlos:/.test(body.messages[0].content);
    const text = isChat ? '{"respuesta":"Anotado.","acciones":[{"tipo":"extra","persona":"fergis","monto":150}]}' : "Vas bien, Carlos.";
    return { ok: true, json: async () => ({ content: [{ type: "text", text }], usage: { input_tokens: 1, output_tokens: 1 } }) };
  };
  const res = await C.coachChat({ digest: {}, message: "Fergis hizo 150", history: [{ q: "a", a: "b" }], apiKey: "k", fetchImpl });
  assert.equal(res.actions[0].amount, 150);
  assert.equal(seen[0].model, "claude-haiku-5-5");
  assert.equal(await C.coachDailyMessage({ digest: {}, apiKey: "k", fetchImpl }), "Vas bien, Carlos.");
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
  assert.doesNotMatch(html, /HOY PUEDES USAR/);
  assert.match(html, /¿Qué tienes pendiente hoy\?/);
  globalThis.document = { getElementById: (id) => (id === "cchDayInput" ? { value: "pasaje de regreso" } : null), querySelectorAll: () => [] };
  window.coachDayAdd();
  window.coachDayAdd("Almuerzo");
  const dayItems = globalThis.state.financeMeta.coach.day.items;
  assert.deepEqual(dayItems.map((i) => i.label), ["Pasaje de regreso", "Almuerzo"]);
  window.coachDayPayer(dayItems[1].id);
  assert.equal(globalThis.state.financeMeta.coach.day.items[1].payer, "fergis");
  html = ui.renderCoachTab();
  assert.match(html, /Pasaje de regreso/);
  assert.match(html, /Pone Fergis: ~S\/ 25/); // almuerzo de 25 el 20
  window.coachDayRemove(dayItems[0].id);
  assert.equal(globalThis.state.financeMeta.coach.day.items.length, 1);
  assert.match(html, /LO QUE VIENE/);
  assert.match(html, /SIN REPARTIR/);
  window.coachSetView("rio");
  html = ui.renderCoachTab();
  assert.match(html, /ENTRÓ/);
  window.coachSetView("hoy");
  html = ui.renderCoachTab();
  assert.match(html, /EL 31 DE DICIEMBRE ENTRA/);
  window.coachSetView("pagos");
  html = ui.renderCoachTab();
  assert.match(html, /Compromisos y deudas/);
  assert.match(html, /Tarjeta Interbank/);
  window.coachMoveItem("d_tar", "2027-01-03");
  assert.equal(globalThis.state.financeMeta.coach.postponed.d_tar, "2027-01-03");
  assert.match(ui.renderCoachTab(), /\(movido\)/);
  window.coachMoveItem("d_tar", "");
  assert.equal(globalThis.state.financeMeta.coach.postponed.d_tar, undefined);
  window.coachSetView("cuadre");
  html = ui.renderCoachTab();
  assert.match(html, /CUÁNTO HAY HOY EN BCP/);
  assert.match(html, /Sí, repártelo así/);
});

test("ingreso anotado a nombre de Fergis: cuenta como de Fergis sin sumarse doble con la Hoja de Ruta", () => {
  const fergisInc = inc("2026-12-15", 500, { note: "Quincena de Fergis", id: "if" });
  assert.equal(C.isFergis(fergisInc), true);
  assert.equal(C.isFergis(exp("2026-12-15", 20, { note: "Regalo para Fergis" })), false);
  const m = C.buildCoachModel({ movements: [fergisInc, inc("2026-12-15", 1500)], accounts, plans, items, today: TODAY });
  assert.equal(m.incomeWindow.fergis, 500); // plan 500 y anotado 500: no 1000
  assert.equal(m.incomeWindow.me, 1500);
  const noPlan = C.buildCoachModel({ movements: [fergisInc, inc("2026-12-15", 1200)], accounts, items, today: TODAY });
  assert.equal(noPlan.incomeWindow.fergis, 500);
  assert.equal(noPlan.incomeWindow.me, 1200);
});

test("aprende cuánto entra el último y qué compromisos salen de ahí", () => {
  const hist = [
    inc("2026-09-30", 1400), inc("2026-10-31", 1500), inc("2026-11-30", 1600),
    inc("2026-10-31", 450, { paidBy: "fergis" }), inc("2026-11-30", 550, { paidBy: "fergis" }),
    inc("2026-11-15", 900), // del 15: no cuenta para el último
  ];
  assert.deepEqual(C.learnIncome(hist, "2026-12-22", "q30"), { me: 1500, fergis: 500 });
  const m = C.buildCoachModel({ movements: hist, accounts, items, today: TODAY }); // sin Hoja de Ruta
  const p = m.payday;
  assert.equal(p.date, "2026-12-31");
  assert.equal(p.until, "2027-01-15");
  assert.equal(p.me, 1500);
  assert.equal(p.fergis, 500);
  assert.equal(p.learnedMe, true);
  // Lo que vence antes del cobro (sin pagar) también sale del cobro
  assert.deepEqual(p.bills.map((b) => b.name), ["Internet Movistar", "Tarjeta Interbank", "Alquiler"]);
  assert.equal(p.billsTotal, 1099);
  assert.equal(p.left, 401);
  assert.equal(p.days, 15);
});

test("para llegar al cobro: lo que sueles gastar al día y cuánto faltaría", () => {
  const days = Array.from({ length: 20 }, (_, i) => exp(`2026-12-${String(i + 1).padStart(2, "0")}`, 30));
  const m = C.buildCoachModel({ movements: [exp("2026-11-22", 30), ...days], accounts: [{ id: "bcp", type: "bank", balance: 300 }], items, today: TODAY });
  // 21 gastos de 30 en 30 días → 21 al día; 9 días → 189; libre 300 − 299 (internet + tarjeta, sin Hoja de Ruta) = 1 → faltan 188
  assert.equal(m.survival.dailyNorm, 21);
  assert.equal(m.survival.need, 189);
  assert.equal(m.free, 1);
  assert.equal(m.survival.gap, 188);
  assert.equal(m.payday.carry, 0);
  assert.doesNotMatch(C.ruleMessage(m).join(" "), /faltar[ií]an/);
});

test("cómo te cubres: Fergis, fiados, préstamos y extras de los últimos 90 días", () => {
  const list = C.howYouCope([
    exp("2026-12-10", 120, { paidBy: "fergis" }),
    exp("2026-12-11", 40, { isFiado: true, fiadoStatus: "pending" }),
    inc("2026-12-08", 200, { note: "Me prestó mi hermano" }),
    inc("2026-12-20", 80, { note: "Venta de ropa" }),
    inc("2026-12-15", 1500),
  ], [{ id: "x", person: "fergis", amount: 100, date: "2026-12-05" }], "2026-12-22");
  assert.deepEqual(list.map((c) => [c.id, c.amount]), [["prestamo", 200], ["extra", 180], ["fergis", 120], ["fiado", 40]]);
});

test("sin saber cuánto entra no inventa lo que queda; el mes usa el mayor entre plan y anotado", () => {
  const m = C.buildCoachModel({ movements: [], accounts, items, today: TODAY });
  assert.equal(m.payday.me, 0);
  assert.equal(m.payday.left, null);
  assert.equal(m.payday.perDay, null);
  const f = C.buildFlow({ movements: [inc("2026-11-15", 1800), inc("2026-11-30", 1500)], plans: { "2026-11": plans["2026-12"] }, monthKey: "2026-11" });
  assert.equal(f.sources.find((x) => x.id === "me").amount, 3300);
});

test("lo que te pasaron hoy y lo que Fergis suele pagar", () => {
  const movements = [
    inc("2026-12-22", 30, { paidBy: "fergis", note: "Me pasó Fergis · para el día" }),
    exp("2026-12-22", 9, { note: "Metropolitano" }),
    exp("2026-12-01", 25, { category: "Cena", paidBy: "fergis" }),
    exp("2026-12-08", 30, { category: "Cena", paidBy: "fergis" }),
    exp("2026-12-09", 60, { category: "Mercado", paidBy: "fergis" }),
  ];
  const m = C.buildCoachModel({ movements, accounts, items, coach: { facts: [{ id: "f1", text: "La cena la suele poner Fergis" }] }, today: TODAY });
  assert.deepEqual(m.today, { given: 30, fromFergis: 30, left: 21 });
  assert.deepEqual(m.fergisPays.map((x) => [x.label, x.count]), [["Cena", 2]]);
  const d = C.buildCoachDigest(m, null);
  assert.deepEqual(d.lo_que_sabes_de_carlos, ["La cena la suele poner Fergis"]);
  assert.equal(d.hoy_le_pasaron.le_queda_hoy, 21);
  const r = C.parseChatReply('{"respuesta":"Anotado.","acciones":[{"tipo":"recibi","persona":"Fergis","monto":30,"nota":"para el día"},{"tipo":"aprender","hecho":"La cena la suele poner Fergis"},{"tipo":"aprender","hecho":"  "}]}');
  assert.deepEqual(r.actions, [{ type: "received", person: "fergis", amount: 30, note: "para el día" }, { type: "learn", text: "La cena la suele poner Fergis" }]);
});

test("chat con Carl: anota lo que te pasó Fergis, aprende y se puede deshacer", async () => {
  globalThis.window = globalThis;
  globalThis.document = { getElementById: (id) => (id === "cchInput" ? { value: "Fergis me pasó 30 esta mañana para el día, la cena seguro la pone ella" } : null), querySelectorAll: () => [] };
  localStorage.setItem("memorycarl_chef_settings", JSON.stringify({ claudeApiKey: "k" }));
  const ledger = [];
  globalThis.state = { financeLedger: ledger, financeAccounts: [{ id: "bcp", name: "BCP", type: "bank", balance: 100 }, { id: "cash", name: "Efectivo", type: "cash", balance: 0 }], financeMeta: {} };
  globalThis.financeMissionControlModel = () => ({ items: [] });
  globalThis.addFinanceEntry = (p) => { const e = { id: `n${ledger.length}`, ...p }; ledger.push(e); return e; };
  globalThis.deleteFinanceEntry = (id) => { const i = ledger.findIndex((e) => e.id === id); if (i >= 0) ledger.splice(i, 1); };
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ content: [{ type: "text", text: '{"respuesta":"Listo, Carlos.","acciones":[{"tipo":"recibi","persona":"fergis","monto":30,"nota":"para el día"},{"tipo":"aprender","hecho":"La cena la suele poner Fergis"}]}' }] }) });
  const ui = await import("../src/finance/coach-ui.js");
  window.coachSetView("hoy");
  window.coachSend();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(ledger.length, 1);
  assert.equal(ledger[0].accountId, "cash");
  assert.equal(ledger[0].paidBy, "fergis");
  assert.equal(ledger[0].type, "income");
  assert.equal(globalThis.state.financeMeta.coach.facts[0].text, "La cena la suele poner Fergis");
  const html = ui.renderCoachTab();
  assert.match(html, /LO QUE CARL SABE DE TI/);
  assert.match(html, /Aprendí: La cena la suele poner Fergis/);
  const chat = JSON.parse(localStorage.getItem("memorycarl_coach_chat_v1"));
  const last = chat[chat.length - 1];
  window.coachUndo(last.id, 0);
  assert.equal(ledger.length, 0);
  window.coachForget(globalThis.state.financeMeta.coach.facts[0].id);
  assert.equal(globalThis.state.financeMeta.coach.facts.length, 0);
});

test("plata en cuentas: solo las visibles del total, sin Fergis, excluidas, archivadas ni Binance", () => {
  const accounts = [
    { id: "b1", name: "BCP", type: "bank", balance: 40 },
    { id: "c1", name: "Efectivo", type: "cash", balance: 10 },
    { id: "ext_fergis", name: "Fergis", type: "bank", balance: 500 },
    { id: "h1", name: "Ahorro oculto", type: "bank", balance: 300, excludeFromTotal: true },
    { id: "a1", name: "Vieja", type: "bank", balance: 99, archived: true },
    { id: "bn", name: "Binance USDT", type: "bank", balance: 120 },
    { id: "cr", name: "BTC", type: "crypto", balance: 0.01 },
  ];
  const m = C.buildCoachModel({ movements: [], accounts, plans: {}, items: [], today: TODAY });
  assert.equal(m.cashNow, 50);
});

test("hoy: lo pendiente, cuánto suele costar, quién lo pone y si alcanza con lo que te pasó Fergis", () => {
  const hist = [
    exp("2026-12-10", 12, { category: "Comida", note: "Almuerzo menú" }),
    exp("2026-12-15", 15, { category: "Comida", note: "Almuerzo" }),
    exp("2026-12-18", 14, { category: "Comida", note: "Menú del día" }),
    exp("2026-12-11", 4, { category: "Transporte", note: "Pasaje bus" }),
    exp("2026-12-16", 3.5, { category: "Transporte", note: "Combi" }),
    exp("2026-12-19", 25, { category: "Mercado", note: "Compra en la bodega", paidBy: "fergis" }),
  ];
  assert.deepEqual(C.typicalCost(hist, "Almuerzo en la calle", "2026-12-22"), { amount: 14, count: 3 });
  assert.deepEqual(C.typicalCost(hist, "pasaje de regreso a casa", "2026-12-22"), { amount: 4, count: 2 });
  const coach = { day: { date: "2026-12-22", items: [
    { id: "a", label: "Almuerzo en la calle", payer: "me" },
    { id: "b", label: "Pasaje de regreso", payer: "me" },
    { id: "c", label: "Compra de la noche", payer: "fergis" },
  ] } };
  const given = inc("2026-12-22", 30, { paidBy: "fergis", category: "De Fergis", note: "Me pasó Fergis" });
  const m = C.buildCoachModel({ movements: [...hist, given], accounts, items, coach, today: TODAY });
  assert.equal(m.day.mine, 18);
  assert.equal(m.day.fergis, 25);
  assert.equal(m.day.have, 30);
  assert.equal(m.day.pocketFrom, "fergis");
  assert.equal(m.day.spare, 12);
  const text = C.ruleMessage(m).join(" ");
  assert.match(text, /Hoy te toca almuerzo en la calle \(~S\/ 14\) y pasaje de regreso \(~S\/ 4\)\. Con lo que te pasó Fergis te alcanza y sobran ~S\/ 12/);
  assert.match(text, /Lo de Fergis: compra de la noche/);
  // Al anotar el almuerzo, se marca solo con lo que costó
  const lunch = exp("2026-12-22", 16, { category: "Comida", note: "Almuerzo" });
  const m2 = C.buildCoachModel({ movements: [...hist, given, lunch], accounts, items, coach, today: TODAY });
  assert.equal(m2.day.items[0].done, true);
  assert.equal(m2.day.items[0].spent, 16);
  assert.equal(m2.day.mine, 4);
  // Un plan de ayer no vale hoy
  const old = C.buildCoachModel({ movements: hist, accounts, items, coach: { day: { ...coach.day, date: "2026-12-21" } }, today: TODAY });
  assert.equal(old.day.items.length, 0);
  assert.ok(old.day.suggestions.some((x) => x.label === "Almuerzo" && x.amount === 14));
});

test("chat: «hoy tengo almuerzo y pasaje; la compra la pone Fergis» se vuelve el plan del día", () => {
  const r = C.parseChatReply(JSON.stringify({ respuesta: "Va.", acciones: [{ tipo: "hoy", cosas: [{ que: "Almuerzo en la calle", monto: null, quien: "carlos" }, { que: "Compra", quien: "fergis" }] }] }));
  assert.deepEqual(r.actions, [{ type: "today", items: [{ label: "Almuerzo en la calle", amount: null, payer: "me" }, { label: "Compra", amount: null, payer: "fergis" }] }]);
});

test("lo que guardas: Carl aprende dónde guardas y cuánto, y sugiere lo de hoy", () => {
  const accs = [{ id: "bcp", name: "BCP", type: "bank", balance: 29 }, { id: "sip", name: "Sip", type: "bank", balance: 6 }];
  const tr = (k, amount, from, to) => ({ id: `t_${k}_${amount}_${from}`, type: "transfer", date: at(k), amount, accountId: from, toAccountId: to });
  const past = [tr("2026-12-16", 3, "bcp", "sip"), tr("2026-12-18", 2, "bcp", "sip"), tr("2026-12-19", 1, "sip", "bcp"), tr("2026-12-10", 5, "bcp", "sip")];
  // Sip no es de ahorro por su nombre: lo aprende porque recibe transferencias chicas seguido
  assert.equal(C.isSavingsAccount(accs[1]), false);
  const m0 = C.buildCoachModel({ movements: past, accounts: accs, items: [], today: TODAY });
  assert.equal(m0.savings.has, true);
  assert.equal(m0.savings.learned, true);
  assert.equal(m0.savings.name, "Sip");
  assert.equal(m0.cashNow, 29); // lo de Sip no es para gastar hoy
  assert.equal(m0.savings.typical, 3); // 2, 3, 5 → 3
  assert.equal(m0.savings.suggest, 3); // le sobran 29 (sin gastos que lo frenen)
  assert.match(C.ruleMessage(m0).join(" "), /Hoy puedes guardar S\/ 3 en Sip \(sueles guardar S\/ 3\)/);
  // Con poco que sobre, sugiere menos o nada
  assert.equal(C.suggestSave(m0.savings, 2.5), 1);
  assert.equal(C.suggestSave(m0.savings, 1), 0);
  // Hoy guardó: se celebra y no sugiere más
  const m = C.buildCoachModel({ movements: [...past, tr("2026-12-22", 1, "bcp", "sip")], accounts: accs, items: [], today: TODAY });
  assert.deepEqual({ today: m.savings.today, window: m.savings.window, times: m.savings.times, month: m.savings.month }, { today: 1, window: 5, times: 3, month: 10 });
  assert.equal(m.savings.suggest, 0);
  assert.match(C.ruleMessage(m).join(" "), /Guardaste S\/ 1 en Sip hoy/);
  assert.equal(C.buildCoachDigest(m, null).guardado.hoy, 1);
  // Elegir «No guardo» o otra cuenta manda
  const none = C.buildCoachModel({ movements: past, accounts: accs, items: [], coach: { saveAccountId: "none" }, today: TODAY });
  assert.equal(none.savings.has, false);
  assert.equal(none.cashNow, 35);
  const sinNada = C.buildCoachModel({ movements: [], accounts: accs, items: [], today: TODAY });
  assert.equal(sinNada.savings.has, false);
});

test("arma el día solo: lo que sueles hacer ese día de la semana y quién lo pone", () => {
  // TODAY = martes 22-dic. Martes anteriores: almuerzo casi siempre; la compra la pone Fergis
  const tues = ["2026-12-15", "2026-12-08", "2026-12-01", "2026-11-24"];
  const hist = [
    ...tues.slice(0, 3).map((k, i) => exp(k, 12 + i, { category: "Comida", note: "Almuerzo" })),
    ...tues.slice(1).map((k) => exp(k, 30, { category: "Mercado", note: "Compra bodega", paidBy: "fergis" })),
    exp("2026-12-16", 4, { category: "Transporte", note: "Pasaje" }), // miércoles: no cuenta
    exp("2026-12-09", 4, { category: "Transporte", note: "Pasaje" }),
  ];
  const pat = C.weekPattern(hist, "2026-12-22");
  assert.deepEqual(pat.map((p) => [p.label, p.days, p.of, p.payer]), [["Almuerzo", 3, 4, "me"], ["Compra", 3, 4, "fergis"]]);
  const m = C.buildCoachModel({ movements: hist, accounts, items, today: TODAY });
  assert.equal(m.day.auto, true);
  assert.equal(m.day.weekday, "martes");
  assert.deepEqual(m.day.items.map((i) => [i.label, i.payer, i.amount]), [["Almuerzo", "me", 13], ["Compra", "fergis", 30]]);
  assert.match(C.ruleMessage(m).join(" "), /Como casi todos los martes, hoy te toca almuerzo \(~S\/ 13\)/);
  // Si Carlos ya armó su día, manda lo suyo
  const own = C.buildCoachModel({ movements: hist, accounts, items, coach: { day: { date: "2026-12-22", items: [{ id: "x", label: "Pasaje", payer: "me" }] } }, today: TODAY });
  assert.equal(own.day.auto, false);
  assert.deepEqual(own.day.items.map((i) => i.label), ["Pasaje"]);
});

test("cerrar el día: lo anotado, lo que quedó del plan, y anotar lo que faltó en una línea", () => {
  assert.deepEqual(C.parseQuickSpends("gaseosa 3, pan 2.50 y taxi S/ 8 (Fergis)"), [
    { label: "Gaseosa", amount: 3, payer: "me" },
    { label: "Pan", amount: 2.5, payer: "me" },
    { label: "Taxi", amount: 8, payer: "fergis" },
  ]);
  assert.deepEqual(C.parseQuickSpends("nada"), []);
  assert.equal(C.quickCategory("Taxi"), "Transporte");
  assert.equal(C.quickCategory("Almuerzo"), "Comida");
  // De noche se ofrece cerrar hoy
  const night = new Date(2026, 11, 22, 20);
  const coach = { day: { date: "2026-12-22", items: [{ id: "a", label: "Almuerzo", payer: "me", amount: 15 }, { id: "b", label: "Pasaje", payer: "me", amount: 4 }] } };
  const m = C.buildCoachModel({ movements: [exp("2026-12-22", 15, { note: "Almuerzo" })], accounts, items, coach, today: night });
  assert.equal(m.close.which, "hoy");
  assert.equal(m.close.total, 15);
  assert.deepEqual(m.close.pending.map((p) => p.label), ["Pasaje"]);
  // En la mañana, ayer abierto con gastos se ofrece primero
  const morning = C.buildCoachModel({ movements: [exp("2026-12-21", 10)], accounts, items, today: TODAY });
  assert.equal(morning.close.which, "ayer");
  const closed = C.buildCoachModel({ movements: [exp("2026-12-21", 10)], accounts, items, coach: { closed: { "2026-12-21": 1, "2026-12-20": 1 } }, today: TODAY });
  assert.equal(closed.close, null);
  assert.equal(closed.closedStreak, 2);
});

test("cerrar el día desde la pestaña: anota en una línea, marca lo pendiente y cierra", async () => {
  globalThis.window = globalThis;
  const added = [];
  let input = { value: "gaseosa 3, pan 2 (Fergis)" };
  globalThis.document = { getElementById: (id) => (id === "cchCloseInput" ? input : null), querySelectorAll: () => [] };
  globalThis.state = { financeLedger: [exp("2026-12-21", 10, { note: "Almuerzo" })], financeAccounts: [{ id: "bcp", name: "BCP", type: "bank", balance: 50 }, { id: "cash", name: "Efectivo", type: "cash", balance: 20 }], financeMeta: {} };
  globalThis.financeMissionControlModel = () => ({ items: [] });
  globalThis.addFinanceEntry = (e) => { added.push(e); return { id: `n${added.length}`, ...e }; };
  const ui = await import("../src/finance/coach-ui.js");
  let html = ui.renderCoachTab();
  assert.match(html, /AYER \(LUN 21\) QUEDÓ ABIERTO/);
  window.coachCloseAdd("2026-12-21");
  assert.deepEqual(added.map((e) => [e.note, e.amount, e.paidBy, e.accountId, e.date]), [["Gaseosa", 3, "me", "cash", "2026-12-21T20:00:00"], ["Pan", 2, "fergis", "cash", "2026-12-21T20:00:00"]]);
  window.coachCloseDone("2026-12-21");
  assert.ok(globalThis.state.financeMeta.coach.closed["2026-12-21"]);
});

test("un pendiente solo se tacha con un gasto anotado después de añadirlo", () => {
  const morning = exp("2026-12-22", 2.5, { category: "Transporte", note: "Pasaje bus", date: "2026-12-22T07:30:00" });
  const added = new Date(2026, 11, 22, 11, 45).getTime();
  const coach = { day: { date: "2026-12-22", items: [{ id: "p", label: "Pasaje en bus", amount: 2.5, payer: "me", addedAt: added }] } };
  const m = C.buildCoachModel({ movements: [morning], accounts, items, coach, today: new Date(2026, 11, 22, 11, 47) });
  assert.equal(m.day.items[0].done, false);
  const back = exp("2026-12-22", 2.5, { category: "Transporte", note: "Pasaje bus", date: "2026-12-22T18:10:00" });
  const m2 = C.buildCoachModel({ movements: [morning, back], accounts, items, coach, today: new Date(2026, 11, 22, 18, 20) });
  assert.equal(m2.day.items[0].done, true);
  assert.deepEqual(C.parseQuickSpends("pasaje en bus 2.5"), [{ label: "Pasaje en bus", amount: 2.5, payer: "me" }]);
});
