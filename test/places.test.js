/**
 * places.test.js — 📍 Mis lugares: visitas de la ubicación, lugares enseñados y compra pendiente (datos inventados)
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  distM, applyVisit, saveSpot, deleteSpot, unknownPlaces, pendingPurchases, visitPrefill,
  findPurchaseVisit, linkPurchase, dismissVisit, spotsForWidget, visitsOfDay, spotStats,
} from "../src/places/placesEngine.js";

const MIN = 60000;
// Un día cualquiera en hora local, 18:00
const at = (h, m = 0, day = 15) => new Date(2026, 11, day, h, m).getTime();
const HOME = { lat: -12.0900, lng: -77.0300 };
const TOTTUS = { lat: -12.1000, lng: -77.0400 };
const near = (p, m) => ({ lat: p.lat + m / 111320, lng: p.lng });
const empty = () => ({ places: [], spots: [], visits: [] });

test("distancia en metros", () => {
  assert.ok(Math.abs(distM(HOME, near(HOME, 100)) - 100) < 1);
});

test("visita: llega abierta, se cierra con la misma vid y no se duplica", () => {
  const d = empty();
  applyVisit(d, { vid: "v_1", ...TOTTUS, acc: 15, from: at(18), to: null }, at(18, 10));
  assert.equal(d.visits.length, 1);
  assert.equal(d.visits[0].to, null);
  applyVisit(d, { vid: "v_1", ...TOTTUS, acc: 12, from: at(18, 2), to: at(18, 30) }, at(18, 31));
  assert.equal(d.visits.length, 1);
  assert.equal(d.visits[0].from, at(18));
  assert.equal(d.visits[0].to, at(18, 30));
});

test("lugar sin nombre: se juntan las visitas cercanas y al enseñarlo se nombran las viejas", () => {
  const d = empty();
  applyVisit(d, { vid: "v_a", ...near(TOTTUS, 20), from: at(18, 0, 10), to: at(18, 25, 10) });
  applyVisit(d, { vid: "v_b", ...near(TOTTUS, -30), from: at(19, 0, 12), to: at(19, 20, 12) });
  applyVisit(d, { vid: "v_c", ...HOME, from: at(20, 0, 12), to: at(23, 0, 12) });
  // Una pasada de 2 minutos no cuenta como lugar
  applyVisit(d, { vid: "v_d", ...near(HOME, 900), from: at(17, 0, 12), to: at(17, 2, 12) });
  const u = unknownPlaces(d, { now: at(12, 0, 15) });
  assert.equal(u.length, 2);
  assert.equal(u[0].count, 2);
  assert.deepEqual(u[0].visitIds.sort(), ["v_a", "v_b"]);

  const s = saveSpot(d, { name: "Tottus", kind: "store", lat: u[0].lat, lng: u[0].lng, r: 80 }, at(12, 0, 15));
  assert.equal(d.visits.find((v) => v.id === "v_a").spotId, s.id);
  assert.equal(d.visits.find((v) => v.id === "v_b").spotId, s.id);
  assert.equal(unknownPlaces(d, { now: at(12, 0, 15) }).length, 1);
  assert.equal(spotStats(d, s.id, at(12, 0, 15)).count, 2);

  // Borrarlo las deja sin nombre otra vez
  deleteSpot(d, s.id);
  assert.equal(d.visits.find((v) => v.id === "v_a").spotId, undefined);
  assert.equal(spotsForWidget(d).length, 0);
});

test("lugar conocido: la visita se anota sola en Mi Día (casa, trabajo, calle) una vez", () => {
  const d = empty();
  saveSpot(d, { name: "Casa", kind: "home", ...HOME });
  saveSpot(d, { name: "Tottus", kind: "store", ...TOTTUS });
  applyVisit(d, { vid: "v_1", ...near(TOTTUS, 10), from: at(18), to: null });
  applyVisit(d, { vid: "v_1", ...near(TOTTUS, 10), from: at(18), to: at(18, 20) });
  applyVisit(d, { vid: "v_2", ...HOME, from: at(18, 40), to: null });
  assert.deepEqual(d.places.map((p) => [p.place, p.source]), [["out", "gps"], ["home", "gps"]]);
  // Si ya tocaste "en casa" a mano por esa hora, no se repite
  d.places.push({ id: "pl_x", ts: at(21, 0), place: "home", source: "widget" });
  applyVisit(d, { vid: "v_3", ...HOME, from: at(21, 5), to: null });
  assert.equal(d.places.filter((p) => p.place === "home").length, 2);
  const day = visitsOfDay(d, "2026-12-15", at(22));
  assert.deepEqual(day.map((v) => v.spot?.name), ["Tottus", "Casa", "Casa"]);
});

test("compra pendiente: solo en tiendas, con un rato adentro; se vincula al anotarla", () => {
  const d = empty();
  const tot = saveSpot(d, { name: "Tottus Angamos", kind: "store", ...TOTTUS });
  saveSpot(d, { name: "Casa", kind: "home", ...HOME });
  applyVisit(d, { vid: "v_shop", ...TOTTUS, from: at(18, 5), to: at(18, 35) });
  // Entrar y salir en un minuto (pasar por la puerta) no es compra; 2 min sí
  applyVisit(d, { vid: "v_quick", ...TOTTUS, from: at(12, 0), to: at(12, 1) });
  applyVisit(d, { vid: "v_home", ...HOME, from: at(19), to: null });
  const now = at(21);
  const p = pendingPurchases(d, { now });
  assert.deepEqual(p.map((v) => v.id), ["v_shop"]);

  const pre = visitPrefill(p[0], now);
  assert.equal(pre.store, "Tottus Angamos");
  assert.equal(pre.date, "2026-12-15");
  assert.equal(pre.time, "18:35");
  assert.match(pre.label, /🛒 Tottus Angamos · 18:05–18:35/);

  // Escribió solo "tottus": igual la reconoce; otra tienda no se adivina
  assert.equal(findPurchaseVisit(d, { date: "2026-12-15", store: "tottus" }, now)?.id, "v_shop");
  assert.equal(findPurchaseVisit(d, { date: "2026-12-15", store: "Plaza Vea" }, now), null);
  assert.equal(findPurchaseVisit(d, { date: "2026-12-16", store: "" }, now), null);

  const v = linkPurchase(d, { date: "2026-12-15", store: "", purchaseId: "basket_m1" }, now);
  assert.equal(v.id, "v_shop");
  assert.equal(v.purchaseId, "basket_m1");
  assert.equal(pendingPurchases(d, { now }).length, 0);
  assert.equal(tot.kind, "store");
});

test("no compré: la visita deja de pedir la compra; la abierta igual cuenta si ya pasó el rato", () => {
  const d = empty();
  saveSpot(d, { name: "Mercado", kind: "store", ...TOTTUS });
  applyVisit(d, { vid: "v_1", ...TOTTUS, from: at(10), to: at(10, 30) });
  applyVisit(d, { vid: "v_2", ...TOTTUS, from: at(17), to: null });
  assert.equal(pendingPurchases(d, { now: at(17, 1) }).length, 1);
  const p = pendingPurchases(d, { now: at(17, 10) });
  assert.equal(p.length, 2);
  assert.equal(p[0].open, true);
  assert.equal(visitPrefill(p[0], at(17, 10)).label.endsWith("17:00–ahora"), true);
  dismissVisit(d, "v_1");
  assert.deepEqual(pendingPurchases(d, { now: at(17, 10) }).map((v) => v.id), ["v_2"]);
});

test("para la APK: geocercas con nombre, tipo y si es tienda", () => {
  const d = empty();
  saveSpot(d, { name: "Tottus", kind: "store", ...TOTTUS, r: 10 });
  const [g] = spotsForWidget(d);
  assert.equal(g.r, 30); // mínimo 30 m
  assert.equal(g.shop, true);
  assert.equal(g.emoji, "🛒");
});

test("ya la anoté: los gastos de Finanzas de ese día se ofrecen y se vinculan a la visita", async () => {
  const { movementsForVisit, linkMovements, linkedMovementIds, storeMatches, movementTs } = await import("../src/places/placesEngine.js");
  const d = empty();
  saveSpot(d, { name: "Tambo Benavides", kind: "store", ...TOTTUS });
  applyVisit(d, { vid: "v_t", ...TOTTUS, from: at(10, 0), to: at(10, 6) });
  const now = at(21);
  const visit = pendingPurchases(d, { now })[0];
  const ledger = [
    // Compra del chat: dos productos, misma tienda y hora
    { id: "m1", type: "expense", amount: 3.5, date: "2026-12-15T10:10:00", store: "Tambo", note: "Tambo: Pan", items: [{ name: "pan" }] },
    { id: "m2", type: "expense", amount: 4, date: "2026-12-15T10:10:00", store: "Tambo", note: "Tambo: Leche", items: [{ name: "leche" }] },
    // Otro gasto del día sin tienda
    { id: "m3", type: "expense", amount: 12, date: "2026-12-15T09:00:00", note: "Menú" },
    // Otro día, un ingreso y uno sin monto: no
    { id: "m4", type: "expense", amount: 5, date: "2026-12-14T10:00:00", store: "Tambo", note: "Tambo: pan" },
    { id: "m5", type: "income", amount: 50, date: "2026-12-15T10:00:00" },
    { id: "m6", type: "expense", amount: 0, date: "2026-12-15T10:00:00" },
  ];
  assert.ok(storeMatches("Tambo Benavides", "Tambo: pan"));
  assert.ok(!storeMatches("Tambo Benavides", "Menú"));
  assert.equal(new Date(movementTs({ date: "2026-12-15" })).getHours(), 12);

  const movs = movementsForVisit(visit, ledger, { now });
  assert.equal(movs.length, 2);
  assert.deepEqual(movs[0].ids, ["m1", "m2"]);
  assert.equal(movs[0].amount, 7.5);
  assert.equal(movs[0].count, 2);
  assert.ok(movs[0].storeMatch);
  assert.match(movs[0].label, /^Tambo: Pan, Leche$/);
  assert.deepEqual(movs[1].ids, ["m3"]);

  const v = linkMovements(d, "v_t", movs[0].ids, now);
  assert.deepEqual(v.movementIds, ["m1", "m2"]);
  assert.equal(pendingPurchases(d, { now }).length, 0);
  // Lo ya vinculado no se vuelve a ofrecer en otra visita
  assert.deepEqual([...linkedMovementIds(d)], ["m1", "m2"]);
  assert.deepEqual(movementsForVisit(visit, ledger, { now, linked: linkedMovementIds(d) }).map((g) => g.ids), [["m3"]]);
});

test("dos visitas a la misma cadena el mismo día: se elige por la hora de la compra, sin hora ninguna", () => {
  const d = empty();
  saveSpot(d, { name: "Tambo Benavides", kind: "store", ...TOTTUS });
  saveSpot(d, { name: "Tambo Larco", kind: "store", ...HOME });
  applyVisit(d, { vid: "v_a", ...TOTTUS, from: at(9, 0), to: at(9, 5) });
  applyVisit(d, { vid: "v_b", ...HOME, from: at(19, 0), to: at(19, 5) });
  const now = at(21);
  assert.equal(findPurchaseVisit(d, { date: "2026-12-15", store: "Tambo" }, now), null);
  assert.equal(findPurchaseVisit(d, { date: "2026-12-15", store: "Tambo", ts: at(9, 10) }, now)?.id, "v_a");
  assert.equal(findPurchaseVisit(d, { date: "2026-12-15", store: "Tambo", ts: at(18, 50) }, now)?.id, "v_b");
});

test("dos compras de la Canasta a la misma hora y tienda no se juntan", async () => {
  const { movementsForVisit } = await import("../src/places/placesEngine.js");
  const d = empty();
  saveSpot(d, { name: "Tottus", kind: "store", ...TOTTUS });
  applyVisit(d, { vid: "v_t", ...TOTTUS, from: at(10, 0), to: at(10, 20) });
  const visit = pendingPurchases(d, { now: at(21) })[0];
  const ledger = [
    { id: "x1", type: "expense", amount: 20, date: "2026-12-15T12:00:00", store: "Tottus", sourceListId: "l1" },
    { id: "x2", type: "expense", amount: 30, date: "2026-12-15T12:00:00", store: "Tottus", sourceListId: "l2" },
  ];
  assert.equal(movementsForVisit(visit, ledger, { now: at(21) }).length, 2);
});
