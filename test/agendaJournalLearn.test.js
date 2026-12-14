/**
 * agendaJournalLearn.test.js — Mi Día: lo que la 📝 bitácora va aprendiendo
 * (huecos, avisos, nivel, calendario y «💡 Me di cuenta»)
 */
import test from "node:test";
import assert from "node:assert/strict";
import { makeTask, dateAt, DEFAULT_SETTINGS } from "../src/agenda/agendaEngine.js";
import {
  dayGaps, pickNudge, learnLevel, journalCalendar, discoveries, rememberSeen, voteLearned, answerNudge, learnedPromptLines, activityMins,
} from "../src/agenda/journalLearn.js";

const at = (key, h, m = 0) => dateAt(key, h * 60 + m).getTime();
const S = { ...DEFAULT_SETTINGS, wake: "07:00", sleep: "23:00" };
let n = 0;
const E = (key, h, m, text, kind = "now", extra = {}) => ({ id: `e${n++}`, ts: at(key, h, m), text, kind, thing: extra.thing || text, reasons: [], ...extra });

test("Huecos: 3 h o más sin nada anotado, y cuánto del día cubriste", () => {
  const d = { journal: [E("2026-12-10", 8, 10, "Desayunando"), E("2026-12-10", 14, 10, "Empecé el informe", "start"), E("2026-12-10", 19, 0, "Viendo TikTok")], checks: [{ id: "c", ts: at("2026-12-10", 16, 30), level: 3 }] };
  const g = dayGaps(d, "2026-12-10", { now: at("2026-12-12", 9), settings: S });
  assert.deepEqual(g.gaps.map((x) => [x.start, x.end]), [[8 * 60 + 10, 14 * 60 + 10], [19 * 60, 23 * 60]]);
  assert.equal(g.entries, 4, "la marca de energía también cuenta como señal");
  assert.ok(g.coverage > 0.35 && g.coverage < 0.45);
  // Hoy: solo hasta ahora
  const t = dayGaps(d, "2026-12-12", { now: at("2026-12-12", 9), settings: S });
  assert.deepEqual(t.gaps, [], "2 h desde que despertaste todavía no es hueco");
  assert.deepEqual(dayGaps({}, "2026-12-12", { now: at("2026-12-12", 11), settings: S }).gaps, [{ start: 420, end: 660 }]);
});

test("Las tareas hechas y los seguimientos cuentan como señal", () => {
  const t = makeTask({ text: "Pagar la luz" }, 0); t.status = "done"; t.doneAt = at("2026-12-10", 12);
  const d = { tasks: [t], trackers: [{ id: "tr", logs: [{ id: "l", ts: at("2026-12-10", 9) }] }] };
  assert.deepEqual(activityMins(d, "2026-12-10"), [540, 720]);
});

test("Aviso: tarea que ya pasó y de la que no dijiste nada (va primero)", () => {
  const hair = makeTask({ text: "Lavar el cabello", minutes: 20, at: "2026-12-12T19:30" }, 0);
  const now = at("2026-12-12", 20, 30);
  const d = { tasks: [hair], journal: [E("2026-12-12", 19, 0, "Viendo TikTok")] };
  const nd = pickNudge(d, { now, settings: S });
  assert.equal(nd.kind, "task");
  assert.equal(nd.taskId, hair.id);
  assert.equal(nd.at, 19 * 60 + 30);
  // Si escribiste algo de eso, no pregunta
  d.journal.push(E("2026-12-12", 20, 0, "No pude lavarme el cabello", "blocked", { thing: "lavarme el cabello" }));
  assert.notEqual(pickNudge(d, { now, settings: S })?.kind, "task");
  // Si ya respondiste, tampoco
  d.journal.pop();
  answerNudge(d, nd.key, "skip", now);
  assert.notEqual(pickNudge(d, { now, settings: S })?.kind, "task");
});

test("Aviso: llevas 3 h sin anotar (no en el bus; y si lo cierras, no vuelve en 3 h)", () => {
  const d = { journal: [E("2026-12-12", 14, 10, "Empecé el informe", "start")] };
  const now = at("2026-12-12", 17, 20);
  const nd = pickNudge(d, { now, settings: S });
  assert.equal(nd.kind, "gap");
  assert.equal(nd.from, 14 * 60 + 10);
  assert.equal(nd.hours, 3);
  assert.equal(pickNudge(d, { now, settings: S, place: "bus" }), null);
  answerNudge(d, nd.key, "skip", now);
  assert.equal(pickNudge(d, { now: now + 2 * 3600000, settings: S }), null);
  assert.equal(pickNudge(d, { now: at("2026-12-12", 23, 30), settings: S }), null, "no después de dormir");
});

test("Aviso de la mañana: ayer dejaste de anotar temprano", () => {
  const d = { journal: [E("2026-12-11", 9, 0, "Desayunando"), E("2026-12-11", 15, 0, "Comiendo")] };
  const nd = pickNudge(d, { now: at("2026-12-12", 7, 30), settings: S });
  assert.equal(nd.kind, "yesterday");
  assert.equal(nd.from, 15 * 60);
  assert.equal(pickNudge(d, { now: at("2026-12-12", 13), settings: S })?.kind, "gap", "por la tarde ya no habla de ayer");
});

test("Nivel: crece con los días anotados (3+ cosas), con racha", () => {
  const list = [];
  for (const k of ["2026-12-08", "2026-12-10", "2026-12-11", "2026-12-12"]) for (const h of [9, 13, 19]) list.push(E(k, h, 0, "algo"));
  list.push(E("2026-12-09", 9, 0, "solo una"));
  const L = learnLevel(list, at("2026-12-12", 21));
  assert.equal(L.days, 4);
  assert.equal(L.entries, 13);
  assert.equal(L.streak, 5);
  assert.equal(L.level.n, 2);
  assert.equal(L.daysToNext, 3);
  assert.ok(L.progress > 0.2 && L.progress < 0.3);
  assert.equal(learnLevel([], at("2026-12-12", 21)).level.emoji, "🌱");
});

test("Calendario de 14 días: vacío, poco, medio y bien cubierto", () => {
  const list = [E("2026-12-12", 9, 0, "a")];
  for (let h = 7; h <= 22; h += 2) list.push(E("2026-12-11", h, 30, "b"));
  list.push(E("2026-12-10", 9, 0, "c"), E("2026-12-10", 10, 0, "c"), E("2026-12-10", 11, 0, "c"));
  const cal = journalCalendar({ journal: list }, { now: at("2026-12-12", 21), settings: S });
  assert.equal(cal.length, 14);
  assert.equal(cal[13].today, true);
  assert.deepEqual(cal.slice(-3).map((c) => c.level), [2, 3, 1]);
  assert.equal(cal[0].level, 0);
});

function month() {
  // 4 semanas: celular en la noche → «no pude»; cosas que salen temprano
  const list = [];
  const days = ["2026-11-18", "2026-11-20", "2026-11-22", "2026-11-25", "2026-11-29", "2026-12-02", "2026-12-06", "2026-12-09"];
  days.forEach((k, i) => {
    list.push(E(k, 8, 0, "Desayunando"));
    list.push(E(k, 13, 0, "Almorzando en el trabajo"));
    list.push(E(k, 17, 0, "Terminé el informe", "done", { thing: "el informe", energy: 4 }));
    list.push(E(k, 19, 30, "Viendo TikTok en la cama", "now", { energy: 2 }));
    list.push(E(k, 20, 30, "No pude lavarme el cabello", "blocked", { thing: "lavarme el cabello", reasons: i % 2 ? ["congele", "energia"] : ["congele"], energy: 2, place: "home", prev: { text: "Viendo TikTok en la cama", kind: "now", min: 60 } }));
    list.push(E(k, 21, 0, "Viendo una serie en el celular"));
  });
  list.push(E("2026-12-05", 17, 30, "Terminé de lavar la ropa", "done", { thing: "lavar la ropa", energy: 3 }));
  list.push(E("2026-12-07", 18, 0, "Terminé lavar los platos", "done", { thing: "lavar los platos", energy: 4 }));
  return list;
}

test("💡 Me di cuenta: patrones con su seguridad", () => {
  const d = { journal: month(), tasks: [] };
  const { list, locked, level } = discoveries(d, { now: at("2026-12-12", 21), settings: S });
  const by = Object.fromEntries(list.map((x) => [x.id, x]));
  assert.equal(level.days, 8);
  assert.match(by["blk-time"].html, /después de las 20:00/);
  assert.match(by["top-reason"].html, /me congelé/);
  assert.match(by["phone-next"].html, /<b>10 de cada 10<\/b>/);
  assert.match(by["energy-gap"].html, /<b>3.9<\/b>.*<b>2<\/b>/);
  assert.match(by["start-early"].html, /antes de las 19:00 te sale <b>100%<\/b>.*después, 0%/);
  assert.match(by["busy-noche"].html, /celular/);
  assert.ok(by["blk-time"].conf >= 2);
  assert.ok(list.every((x) => x.isNew), "todo es NUEVO la primera vez");
  assert.ok(Array.isArray(locked));
  assert.ok(learnedPromptLines(d, { now: at("2026-12-12", 21), settings: S }).some((l) => /después de las 20:00/.test(l)));
});

test("NUEVO dura 3 días; 👎 lo esconde y 👍 lo deja como seguro", () => {
  const d = { journal: month(), tasks: [], learned: [] };
  const now = at("2026-12-12", 21);
  const first = discoveries(d, { now, settings: S }).list;
  assert.equal(rememberSeen(d, first, now), true);
  assert.equal(rememberSeen(d, first, now), false);
  assert.ok(discoveries(d, { now: now + 4 * 86400000, settings: S }).list.every((x) => !x.isNew));
  voteLearned(d, "phone-next", -1, now);
  voteLearned(d, "blk-time", 1, now);
  const after = discoveries(d, { now, settings: S }).list;
  assert.equal(after.find((x) => x.id === "phone-next"), undefined);
  assert.equal(after.find((x) => x.id === "blk-time").vote, 1);
});

test("Con poco anotado: nada que decir todavía, y te dice cuánto falta", () => {
  const { list, locked } = discoveries({ journal: [E("2026-12-12", 9, 0, "Desayunando")] }, { now: at("2026-12-12", 21), settings: S });
  assert.deepEqual(list, []);
  assert.ok(locked.length >= 1 && locked.length <= 3);
  assert.ok(locked.every((l) => /^Con |^Cuando /.test(l.text)));
});
