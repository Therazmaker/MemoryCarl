import test from "node:test";
import assert from "node:assert/strict";
import { lastNights, moonPath, litFraction, fmtHours, renderSleepMoons } from "../src/sleep/sleepMoons.js";

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const TODAY = new Date(2026, 0, 2, 0, 30);

test("siete noches que terminan hoy, cruzando el año", () => {
  const { nights } = lastNights([], iso, TODAY);
  assert.deepEqual(nights.map((n) => n.date), ["2025-12-27", "2025-12-28", "2025-12-29", "2025-12-30", "2025-12-31", "2026-01-01", "2026-01-02"]);
  assert.deepEqual(nights.map((n) => n.last), [false, false, false, false, false, false, true]);
});

test("el promedio solo cuenta noches registradas y suma varios registros del día", () => {
  const { nights, avg } = lastNights([
    { date: "2026-01-02", totalMinutes: 360 }, { date: "2026-01-02", totalMinutes: 60 },
    { date: "2026-01-01", totalMinutes: 300 }, { date: "2025-12-01", totalMinutes: 600 },
    { date: "2025-12-31", totalMinutes: 0 },
  ], iso, TODAY);
  assert.equal(nights[6].hours, 7);
  assert.equal(avg, 6);
});

test("la luna se llena con 8 horas y no pasa de ahí", () => {
  assert.equal(litFraction(4), 0.5);
  assert.equal(litFraction(10), 1);
  assert.equal(moonPath(0, 10), "M0 -10A10 10 0 0 1 0 10A10.00 10 0 0 0 0 -10Z");
  assert.equal(moonPath(1, 10), "M0 -10A10 10 0 0 1 0 10A10.00 10 0 0 1 0 -10Z");
  assert.equal(fmtHours(7), "7");
  assert.equal(fmtHours(6.83), "6.8");
});

test("anoche sin registro es un botón para anotarla", () => {
  assert.match(renderSleepMoons(lastNights([], iso, TODAY)), /<button class="slm-night last empty"[^>]*data-slm-add/);
  assert.doesNotMatch(renderSleepMoons(lastNights([{ date: "2026-01-02", totalMinutes: 420 }], iso, TODAY)), /data-slm-add/);
});
