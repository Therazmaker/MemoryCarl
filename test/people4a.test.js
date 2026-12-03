/**
 * people4a.test.js — Personas enriquecidas: círculo, cercanía, vínculos, fechas clave y deudas.
 */
import test from "node:test";
import assert from "node:assert/strict";

const mem = new Map();
globalThis.Storage = class Storage {
  getItem(k) { return mem.has(k) ? mem.get(k) : null; }
  setItem(k, v) { mem.set(k, String(v)); }
  removeItem(k) { mem.delete(k); }
  clear() { mem.clear(); }
  key(i) { return [...mem.keys()][i] ?? null; }
  get length() { return mem.size; }
};
globalThis.localStorage = new globalThis.Storage();
globalThis.window = globalThis.window || globalThis;

const dir = await import("../src/chat/peopleDirectory.js");
const { personDebtSummary } = await import("../src/chat/personDebts.js");
const { buildEntityLogBlock, addLogEntry, lastActivityByPerson } = await import("../src/chat/entityLog.js");
const { filterAndSortPeople, parseKeyDateInput, renderUpcomingDatesCard, peopleUiState } = await import("../src/chat/people-ui.js");

const TODAY = "2026-12-03";

test("upsertPerson guarda círculo, cercanía, vínculos y fechas limpias", () => {
  localStorage.clear();
  const lucas = dir.upsertPerson({ name: "Lucas", circle: "AMIGOS", closeness: 3, source: "user" });
  assert.equal(lucas.circle, "amigos");
  assert.equal(lucas.closeness, 3);
  const mia = dir.upsertPerson({
    name: "Mia",
    circle: "inventado",
    closeness: 7,
    links: [{ personId: lucas.id, label: "pareja" }, { personId: lucas.id, label: "otra" } ],
    keyDates: [{ label: "Cumpleaños", date: "12-05" }, { label: "Mal", date: "13-40" }, { label: "Boda", date: "2020-06-01", repeat: "once" }],
    source: "user",
  });
  assert.equal(mia.circle, undefined);
  assert.equal(mia.closeness, undefined);
  assert.deepEqual(mia.links, [{ personId: lucas.id, label: "pareja" }]);
  assert.deepEqual(mia.keyDates.map((k) => k.date), ["12-05", "2020-06-01"]);
  assert.equal(mia.keyDates[0].repeat, "yearly");
  // No se vincula consigo misma
  const again = dir.upsertPerson({ id: mia.id, name: "Mia", links: [{ personId: mia.id, label: "yo" }], source: "user" });
  assert.equal(again.links, undefined);
});

test("la IA no pisa el círculo que puso el usuario; el usuario sí puede borrarlo", () => {
  localStorage.clear();
  const p = dir.upsertPerson({ name: "Ana", circle: "familia", source: "user" });
  dir.upsertPerson({ name: "Ana", circle: "trabajo", source: "carl" });
  assert.equal(dir.loadPeople()[0].circle, "familia");
  dir.upsertPerson({ id: p.id, name: "Ana", circle: "", closeness: null, source: "user" });
  assert.equal(dir.loadPeople()[0].circle, undefined);
});

test("upcomingKeyDates cruza el fin de año, cuenta años y lleva el 29-feb al 28", () => {
  const people = [{ id: "a", name: "Ana", keyDates: [{ label: "Cumpleaños", date: "1990-01-03", repeat: "yearly" }, { label: "Bisiesto", date: "02-29", repeat: "yearly" }] }];
  const end = dir.upcomingKeyDates(people, "2026-12-29", 7);
  assert.equal(end.length, 1);
  assert.equal(end[0].date, "2027-01-03");
  assert.equal(end[0].inDays, 5);
  assert.equal(end[0].years, 37);
  const feb = dir.upcomingKeyDates(people, "2027-02-25", 7);
  assert.equal(feb[0].date, "2027-02-28");
  assert.equal(dir.upcomingKeyDates(people, "2026-06-01", 7).length, 0);
  // "una vez" en el pasado no vuelve
  assert.equal(dir.upcomingKeyDates([{ id: "b", name: "B", keyDates: [{ label: "Boda", date: "2020-12-05", repeat: "once" }] }], TODAY, 7).length, 0);
});

test("el directorio del prompt muestra círculo, vínculos y próximas fechas, sin cambiar por mensaje", () => {
  localStorage.clear();
  const lucas = dir.upsertPerson({ name: "Lucas", relation: "amigo", circle: "amigos", keyDates: [{ label: "Cumpleaños", date: "12-05" }], source: "user" });
  dir.upsertPerson({ name: "Mia", links: [{ personId: lucas.id, label: "pareja" }], source: "user" });
  const a = dir.buildPeopleBlockParts("hola Mia", { today: TODAY }).fixed;
  const b = dir.buildPeopleBlockParts("vi a Lucas", { today: TODAY }).fixed;
  assert.equal(a, b);
  assert.match(a, /- Lucas — amigo \[amigos\]/);
  assert.match(a, /- Mia \[pareja de: Lucas\]/);
  assert.match(a, /### Próximas fechas \(7 días\)\n- Cumpleaños de Lucas: en 2 días \(5 dic\)/);
});

test("con más de 40 personas, entran las más cercanas y con actividad reciente", () => {
  localStorage.clear();
  const people = [];
  for (let i = 0; i < 45; i++) people.push({ id: `p${i}`, name: `Persona${String(i).padStart(2, "0")}`, source: "carl" });
  people.push({ id: "z1", name: "Zoe", source: "carl", closeness: 3 });
  people.push({ id: "z2", name: "Zacarías", source: "carl" });
  const fixed = dir.buildPeopleBlockParts("", { people, today: TODAY, lastActivityByPersonId: { z2: "2026-12-01" } }).fixed;
  const names = fixed.split("\n").filter((l) => l.startsWith("- ")).map((l) => l.slice(2));
  assert.equal(names.length, 40);
  assert.equal(names[0], "Zoe");
  assert.equal(names[1], "Zacarías");
});

test("personDebtSummary: signos, acentos, apodos y préstamos recibidos sin duplicar", () => {
  const ana = { id: "a", name: "Ana María", aliases: ["Anita"] };
  assert.deepEqual(personDebtSummary(ana, { debts: [{ person: "Anita", balance: 200, openedAt: "2026-10-01" }], loans: [] }),
    { balance: 200, label: "te debe S/ 200.00", openedAt: "2026-10-01", source: "libro" });
  assert.equal(personDebtSummary(ana, { debts: [{ person: "Ana Maria", balance: -150 }], loans: [] }).label, "le debes S/ 150.00");
  assert.equal(personDebtSummary(ana, { debts: [{ person: "Anita", balance: 0.5 }], loans: [] }), null);
  const loan = { type: "person_loan", name: "Préstamo Anita", balance: 80, status: "active", createdAt: "2026-11-02T10:00:00Z" };
  assert.equal(personDebtSummary(ana, { debts: [], loans: [loan] }).label, "le debes S/ 80.00");
  // Si el libro ya la tiene, el préstamo no se suma encima
  assert.equal(personDebtSummary(ana, { debts: [{ person: "Anita", balance: 50 }], loans: [loan] }).label, "te debe S/ 50.00");
  assert.equal(personDebtSummary(ana, { debts: [], loans: [{ ...loan, name: "Anastasia" }] }), null);
  assert.equal(personDebtSummary(ana, { debts: [], loans: [{ ...loan, status: "paid" }] }), null);
});

test("la deuda entra en el bloque de bitácora en solo lectura, también sin entradas", () => {
  localStorage.clear();
  const ana = dir.upsertPerson({ name: "Ana", source: "user" });
  const debts = [{ person: "Ana", balance: 200, openedAt: "2026-10-01" }];
  const onlyDebt = buildEntityLogBlock("le presté plata a Ana", { list: [], debts, today: TODAY });
  assert.match(onlyDebt, /### 👤 Ana\n💰 Deuda activa registrada en Finanzas \(solo lectura\): te debe S\/ 200\.00 \(desde 2026-10-01\)/);
  addLogEntry({ entity: { name: "Ana" }, kind: "hecho", date: "2026-11-01", what: "Cenamos juntas" });
  const withLog = buildEntityLogBlock("vi a Ana", { debts, today: TODAY });
  assert.match(withLog, /### 👤 Ana\n💰 Deuda activa/);
  assert.match(withLog, /Cenamos juntas/);
  assert.equal(buildEntityLogBlock("vi a Ana", { debts: [], loans: [], today: TODAY }).includes("💰"), false);
  assert.equal(lastActivityByPerson()[ana.id], "2026-11-01");
});

test("Personas: filtros, búsqueda y orden por actividad reciente", () => {
  const people = [
    { id: "a", name: "Ana", relation: "prima", circle: "familia", closeness: 2 },
    { id: "b", name: "Beto", relation: "", circle: "trabajo", closeness: 3 },
    { id: "c", name: "Caro", relation: "amiga", closeness: 1 },
  ];
  const logList = [
    { id: "1", entityType: "person", entityKey: "person:c", kind: "vigilar", date: "2026-12-01", status: "open" },
    { id: "2", entityType: "person", entityKey: "person:a", kind: "hecho", date: "2026-11-01" },
  ];
  const run = (st) => filterAndSortPeople(people, logList, { query: "", filter: "all", sort: "recent", ...st }).list.map((p) => p.name);
  assert.deepEqual(run({}), ["Caro", "Ana", "Beto"]);
  assert.deepEqual(run({ sort: "closeness" }), ["Beto", "Ana", "Caro"]);
  assert.deepEqual(run({ sort: "alpha" }), ["Ana", "Beto", "Caro"]);
  assert.deepEqual(run({ filter: "open" }), ["Caro"]);
  assert.deepEqual(run({ filter: "norel" }), ["Beto"]);
  assert.deepEqual(run({ filter: "circle:familia" }), ["Ana"]);
  assert.deepEqual(run({ query: "PRIMA" }), ["Ana"]);
  assert.deepEqual(filterAndSortPeople(people, logList, { ...peopleUiState }).circlesPresent, ["familia", "trabajo"]);
});

test("fechas escritas a mano y tarjeta de Hoy", () => {
  assert.equal(parseKeyDateInput("6/12"), "12-06");
  assert.equal(parseKeyDateInput("06/12/1997"), "1997-12-06");
  assert.equal(parseKeyDateInput("12-06"), "12-06");
  assert.equal(parseKeyDateInput("1997-12-6"), "1997-12-06");
  assert.equal(parseKeyDateInput("mañana"), "");
  const html = renderUpcomingDatesCard([{ id: "a", name: "Ana", keyDates: [{ label: "Cumpleaños", date: "1997-12-06", repeat: "yearly" }] }], TODAY);
  assert.match(html, /🎂 Próximas fechas/);
  assert.match(html, /Cumpleaños · Ana/);
  assert.match(html, /29 años/);
  assert.match(html, /en 3 días \(6 dic\)/);
  assert.equal(renderUpcomingDatesCard([], TODAY), "");
});
