/**
 * commitmentRecurrence.test.js — Compromisos trimestrales (ej. arbitrios)
 */
import test from "node:test";
import assert from "node:assert/strict";
import { commitmentDueInMonth, nextDueMonths, monthsBetween, needsStartMonth } from "../src/finance/commitmentRecurrence.js";

test("mensual: todos los meses", () => {
  assert.ok(commitmentDueInMonth({ recurrence: "monthly" }, "2027-03"));
  assert.ok(commitmentDueInMonth({}, "2027-03"));
  assert.ok(commitmentDueInMonth({ recurrence: "weekly" }, "2027-03"));
});

test("trimestral: cada 3 meses desde el primer mes, también cruzando el año", () => {
  const arb = { recurrence: "quarterly", startMonth: "2026-11" };
  assert.deepEqual(["2026-11", "2026-12", "2027-01", "2027-02", "2027-05"].map((m) => commitmentDueInMonth(arb, m)), [true, false, false, true, true]);
  assert.equal(commitmentDueInMonth(arb, "2026-08"), false, "antes del primer mes no toca");
  assert.deepEqual(nextDueMonths(arb, "2026-12", 4), ["2027-02", "2027-05", "2027-08", "2027-11"]);
});

test("trimestral sin primer mes: cuenta desde que se creó", () => {
  const t = { recurrence: "quarterly", createdAt: "2026-12-02T10:00:00Z" };
  assert.ok(commitmentDueInMonth(t, "2026-12"));
  assert.ok(!commitmentDueInMonth(t, "2027-01"));
  assert.ok(commitmentDueInMonth(t, "2027-03"));
  assert.equal(monthsBetween("2026-11", "2027-02"), 3);
});

test("una vez: solo en su mes", () => {
  const t = { recurrence: "once", startMonth: "2027-03" };
  assert.deepEqual(["2027-02", "2027-03", "2027-04", "2028-03"].map((m) => commitmentDueInMonth(t, m)), [false, true, false, false]);
  assert.deepEqual(nextDueMonths(t, "2026-12", 4), ["2027-03"]);
  // Sin mes elegido: el mes en que se creó
  assert.ok(commitmentDueInMonth({ recurrence: "once", createdAt: "2026-12-02T10:00:00Z" }, "2026-12"));
  assert.ok(!commitmentDueInMonth({ recurrence: "once", createdAt: "2026-12-02T10:00:00Z" }, "2027-01"));
  assert.ok(needsStartMonth("once") && needsStartMonth("quarterly") && !needsStartMonth("monthly"));
});
