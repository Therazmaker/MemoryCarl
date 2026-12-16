/**
 * agendaJournalActivity.test.js — Mi Día: lo que escribes en la bitácora dura hasta lo siguiente
 */
import test from "node:test";
import assert from "node:assert/strict";
import { dateAt, DEFAULT_SETTINGS } from "../src/agenda/agendaEngine.js";
import { makeEntry } from "../src/agenda/journalEngine.js";
import { dayGaps, pickNudge } from "../src/agenda/journalLearn.js";
import {
  activityKey, activityText, assignActivity, activitySpans, currentActivity, durationToAsk, answerDuration, stopCurrent,
  typicalDurations, limitFor, timeStats, buildActivityPrompt, parseActivityReply, applyActivityReply, durationOptions, guessEmoji,
  learnHabits, isHabitFor, habitSuggestions, habitPromptLines, isSleepText, SLEEP_ACT,
} from "../src/agenda/journalActivity.js";

const at = (key, h, m = 0) => dateAt(key, h * 60 + m).getTime();
const S = { ...DEFAULT_SETTINGS, wake: "07:00", sleep: "23:00" };
const add = (d, key, h, m, text) => { const e = makeEntry({ text, ts: at(key, h, m) }, d, at(key, h, m)); assignActivity(d, e, e.ts); d.journal.push(e); return e; };

test("«cocinando», «estoy cocinando» y «cocinar» son la misma actividad (sin IA)", () => {
  assert.equal(activityKey("cocinando"), activityKey("Estoy cocinando"));
  assert.equal(activityKey("cocinando"), activityKey("cocinar"));
  assert.equal(activityKey("viendo TikTok"), activityKey("estoy viendo tiktok"));
  assert.notEqual(activityKey("lavando la ropa"), activityKey("lavando los platos"));
  assert.equal(activityText("estoy cocinando."), "Cocinando");
  assert.equal(guessEmoji("cocinando"), "🍳");
  const d = { journal: [], activities: [] };
  const a = add(d, "2026-12-12", 19, 0, "cocinando");
  const b = add(d, "2026-12-13", 19, 0, "Estoy cocinando");
  assert.equal(a.act, b.act);
  assert.equal(d.activities.length, 1);
});

test("Dura hasta que escribes otra cosa; «no pude» no la corta", () => {
  const d = { journal: [], activities: [] };
  const cook = add(d, "2026-12-13", 19, 5, "cocinando");
  add(d, "2026-12-13", 19, 30, "No pude lavarme el cabello");
  add(d, "2026-12-13", 19, 50, "viendo tiktok");
  const sp = activitySpans(d.journal, at("2026-12-13", 20, 10));
  assert.equal(sp.length, 2, "el «no pude» es un momento, no una actividad");
  assert.deepEqual([sp[0].status, sp[0].dur], ["ok", 45]);
  assert.deepEqual([sp[1].status, sp[1].dur], ["open", 20]);
  assert.equal(sp[0].e.id, cook.id);
  assert.equal(currentActivity(d.journal, at("2026-12-13", 20, 10)).e.text, "viendo tiktok");
});

test("⏹ Ya terminé cierra lo de ahora; «Terminé…» también", () => {
  const d = { journal: [], activities: [] };
  add(d, "2026-12-13", 19, 5, "cocinando");
  const r = stopCurrent(d.journal, at("2026-12-13", 19, 50));
  assert.ok(r.stopped);
  const sp = activitySpans(d.journal, at("2026-12-13", 21));
  assert.deepEqual([sp[0].status, sp[0].dur], ["ok", 45]);
  assert.equal(currentActivity(d.journal, at("2026-12-13", 21)), null);
  assert.equal(stopCurrent(d.journal, at("2026-12-13", 21)), null);
});

test("Si quedó abierta demasiado es un olvido: no aprende, pregunta y el resto es hueco", () => {
  const d = { journal: [], activities: [] };
  const cook = add(d, "2026-12-13", 13, 0, "cocinando");
  add(d, "2026-12-13", 19, 0, "viendo tiktok");
  const now = at("2026-12-13", 19, 30);
  let sp = activitySpans(d.journal, now);
  assert.equal(sp[0].status, "ask");
  assert.equal(typicalDurations(d.journal, now)[cook.act], undefined, "no aprende 6 h de cocina");
  assert.equal(durationToAsk(d.journal, now).e.id, cook.id);
  assert.equal(pickNudge(d, { now, settings: S })?.kind, undefined, "el aviso de hueco no tapa la pregunta (la UI pregunta primero)");
  // Hueco: de 13:00 a 19:00 (no cuenta como cocinando)
  assert.deepEqual(dayGaps(d, "2026-12-13", { now, settings: S }).gaps.map((g) => [g.start, g.end]), [[420, 780], [780, 1140]]);
  answerDuration(d.journal, cook.id, 40, now);
  sp = activitySpans(d.journal, now);
  assert.deepEqual([sp[0].status, sp[0].dur], ["ok", 40]);
  assert.equal(durationToAsk(d.journal, now), null);
  assert.deepEqual(dayGaps(d, "2026-12-13", { now, settings: S }).gaps.map((g) => [g.start, g.end]), [[420, 780], [820, 1140]], "el resto queda como hueco hasta lo siguiente");
});

test("«No sé» no cuenta y «Sigo en eso» sigue contando", () => {
  const d = { journal: [], activities: [] };
  const w = add(d, "2026-12-13", 9, 0, "trabajando en el informe");
  const now = at("2026-12-13", 12, 30);
  const sp = activitySpans(d.journal, now);
  assert.equal(sp[0].status, "ask");
  assert.ok(sp[0].open);
  assert.ok(currentActivity(d.journal, now), "sigue siendo lo de ahora hasta que respondas");
  answerDuration(d.journal, w.id, "still", now);
  assert.equal(activitySpans(d.journal, now + 3600000)[0].status, "open");
  answerDuration(d.journal, w.id, "unknown", now + 3600000);
  assert.equal(activitySpans(d.journal, now + 3600000)[0].status, "unknown");
  assert.equal(timeStats(d, now + 3600000).rows.length, 0);
});

test("Lo normal se aprende: con 3+ veces, el límite se ajusta a ti", () => {
  const d = { journal: [], activities: [] };
  for (const [k, m] of [["2026-12-08", 30], ["2026-12-09", 40], ["2026-12-10", 35]]) {
    add(d, k, 19, 0, "cocinando");
    add(d, k, 19, m, "comiendo");
  }
  const now = at("2026-12-11", 8);
  const typ = typicalDurations(d.journal, now);
  const cook = d.journal[0].act;
  assert.deepEqual(typ[cook], { n: 3, median: 35 });
  assert.equal(limitFor(typ[cook]), 88);
  assert.equal(limitFor(undefined), 180);
  assert.ok(durationOptions(typ[cook]).includes(35));
  // Ahora 2 h cocinando ya es raro para ti
  add(d, "2026-12-11", 12, 0, "cocinando");
  add(d, "2026-12-11", 14, 0, "comiendo");
  assert.equal(activitySpans(d.journal, at("2026-12-11", 14, 30)).find((x) => x.start === at("2026-12-11", 12)).status, "ask");
});

test("⏱ En qué se te va el tiempo: minutos por actividad en 7 días", () => {
  const d = { journal: [], activities: [] };
  for (const k of ["2026-12-10", "2026-12-11", "2026-12-12"]) {
    add(d, k, 19, 0, "viendo tiktok en la cama");
    add(d, k, 20, 30, "cocinando");
    const e = add(d, k, 21, 0, "comiendo");
    e.endTs = at(k, 21, 20);
  }
  const st = timeStats(d, at("2026-12-13", 9), 7);
  assert.equal(st.rows[0].label, "Viendo tiktok en la cama");
  assert.equal(st.rows[0].min, 270);
  assert.equal(st.rows[0].typical, 90);
  assert.equal(st.rows.find((r) => r.label === "Cocinando").min, 90);
  assert.equal(st.total, 270 + 90 + 60);
});

test("Haiku junta con una conocida, o le pone nombre a la nueva", () => {
  const d = { journal: [], activities: [{ id: "cocinar", label: "Cocinar", emoji: "🍳", aliases: ["cocin"], source: "ia" }] };
  const e = add(d, "2026-12-13", 19, 0, "haciendo la cena");
  assert.notEqual(e.act, "cocinar", "por palabras no se parecen");
  const p = buildActivityPrompt(e.text, d.activities);
  assert.match(p.user, /cocinar: 🍳 Cocinar/);
  assert.match(p.user, /haciendo la cena/);
  assert.equal(parseActivityReply("nada"), null);
  const r = parseActivityReply('Claro: {"id": "Cocinar", "label": "Cocinar", "emoji": "🍳"}');
  assert.deepEqual(r, { id: "cocinar", label: "Cocinar", emoji: "🍳" });
  assert.ok(applyActivityReply(d, e.id, r, 1));
  assert.equal(e.act, "cocinar");
  assert.ok(d.activities.find((a) => a.id === "cocinar").aliases.length >= 2);
  // La próxima vez lo reconoce sin IA
  const e2 = add(d, "2026-12-14", 19, 0, "haciendo la cena");
  assert.equal(e2.act, "cocinar");
  // Nueva: la provisional recibe el nombre bonito
  const e3 = add(d, "2026-12-14", 20, 0, "lavando los platos");
  applyActivityReply(d, e3.id, { id: "lavar-platos", label: "Lavar los platos", emoji: "🍽️" }, 2);
  const a3 = d.activities.find((a) => a.id === e3.act);
  assert.equal(a3.label, "Lavar los platos");
  assert.equal(a3.source, "ia");
});

function weeks() {
  // Lun 23 nov – Dom 13 dic 2026: entre semana cocina a las 19:00 casi siempre; el finde casi nunca
  const d = { journal: [], activities: [], tasks: [] };
  const week = ["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-07", "2026-12-08", "2026-12-09"];
  week.forEach((k, i) => {
    add(d, k, 8, 0, "desayunando");
    if (i !== 3) { add(d, k, 19, i % 2 ? 15 : 0, "cocinando"); add(d, k, 19, 50, "comiendo"); }
  });
  for (const k of ["2026-12-05", "2026-12-06", "2026-12-12"]) { add(d, k, 11, 0, "limpiando la casa"); add(d, k, 13, 0, "viendo una serie"); }
  return d;
}

test("🔁 Aprende lo que sueles hacer, distinto entre semana y el finde", () => {
  const d = weeks();
  const now = at("2026-12-10", 9); // jueves
  const hs = learnHabits(d, { now, settings: S });
  const cook = hs.find((h) => h.label === "Cocinando");
  assert.deepEqual([cook.week.days, cook.week.of], [7, 8]);
  assert.equal(cook.week.at, 19 * 60);
  assert.equal(cook.weekend, undefined);
  assert.ok(isHabitFor(cook, "week"));
  const clean = hs.find((h) => h.label === "Limpiando la casa");
  assert.ok(isHabitFor(clean, "weekend"));
  assert.ok(!isHabitFor(clean, "week"));
  assert.ok(habitPromptLines(d, { now, settings: S }).some((l) => /Cocinando: días de semana 7\/8 días, ~19:00/.test(l)));
});

test("💡 Para hoy: sugiere lo de este tipo de día, y no lo hecho, lo agendado ni lo descartado", () => {
  const d = weeks();
  const thu = at("2026-12-10", 9);
  let sug = habitSuggestions(d, { now: thu, settings: S });
  assert.deepEqual(sug.map((x) => x.label), ["Cocinando", "Comiendo"], "en orden de hora");
  assert.ok(sug.some((x) => x.label === "Cocinando" && x.at === 19 * 60 && x.type === "week"));
  assert.ok(!sug.some((x) => x.label === "Desayunando"), "ya pasó la hora");
  assert.ok(!sug.some((x) => x.label === "Limpiando la casa"), "eso es del finde");
  // Sábado: limpiar sí, cocinar no
  const sat = at("2026-12-12", 9);
  const satSug = habitSuggestions(d, { now: sat, settings: S });
  assert.ok(!satSug.some((x) => x.label === "Cocinando"));
  // Ya en el día como tarea → no se repite
  d.tasks.push({ id: "t1", text: "Cocinar", status: "pending", plannedAt: new Date(at("2026-12-10", 19)).toISOString(), source: "habit:" + sug.find((x) => x.label === "Cocinando").act });
  sug = habitSuggestions(d, { now: thu, settings: S });
  assert.ok(!sug.some((x) => x.label === "Cocinando"));
  // Descartado hoy → no vuelve
  const eat = sug.find((x) => x.label === "Comiendo");
  d.nudges = [{ id: "n", key: eat.key, ts: thu, answer: "skip" }];
  assert.ok(!habitSuggestions(d, { now: thu, settings: S }).some((x) => x.label === "Comiendo"));
});

test("⭐ Lo importante entra solo a tu día (una vez), y escribirlo lo cumple", async () => {
  const { toggleImportant, importantToSchedule, taskForActivity, isStrongHabit, importantPromptLines, dayTypeOf } = await import("../src/agenda/journalActivity.js");
  const d = weeks();
  const thu = at("2026-12-10", 9);
  const cookAct = d.journal.find((e) => e.text === "cocinando").act;
  const cook = learnHabits(d, { now: thu, settings: S }).find((h) => h.act === cookAct);
  assert.ok(isStrongHabit(cook, "week"), "7 de 8 días: candidato a ⭐");
  assert.deepEqual(importantToSchedule(d, { now: thu, settings: S }), [], "sin ⭐ no se agrega nada solo");
  assert.equal(toggleImportant(d, cookAct, "week", thu), true);
  assert.equal(dayTypeOf("2026-12-10", S), "week");
  const list = importantToSchedule(d, { now: thu, settings: S });
  assert.deepEqual(list.map((x) => [x.label, x.at]), [["Cocinando", 19 * 60]]);
  assert.match(importantPromptLines(d)[0], /⭐ Cocinando: importante los días de semana/);
  // El sábado no: es importante solo entre semana
  assert.deepEqual(importantToSchedule(d, { now: at("2026-12-12", 9), settings: S }), []);
  // Una vez agregado (queda la marca), no se repite
  d.nudges = [{ id: "n1", key: list[0].key, ts: thu, answer: "auto" }];
  assert.deepEqual(importantToSchedule(d, { now: thu, settings: S }), []);
  // Con la tarea en el día, escribir «estoy cocinando» la cumple
  d.tasks.push({ id: "tk", text: "Cocinando", status: "pending", plannedAt: new Date(at("2026-12-10", 19)).toISOString(), source: `habit:${cookAct}`, important: true });
  const e = add(d, "2026-12-10", 18, 50, "estoy cocinando");
  assert.equal(taskForActivity(d, e)?.id, "tk");
  // Si ya pasó hace más de 2 h, no la agrega
  d.nudges = [];
  d.tasks = [];
  d.journal = d.journal.filter((x) => x !== e);
  assert.deepEqual(importantToSchedule(d, { now: at("2026-12-10", 21, 30), settings: S }), []);
  assert.equal(importantToSchedule(d, { now: at("2026-12-10", 20, 30), settings: S }).length, 1, "1 h 30 tarde todavía se agrega");
});

test("Aviso: la tarea de tu costumbre cuenta como hecha si escribiste esa actividad", () => {
  const d = weeks();
  const cookAct = d.journal.find((e) => e.text === "cocinando").act;
  d.tasks.push({ id: "tk", text: "Cocinar algo rico", emoji: "🍳", minutes: 30, status: "pending", accepted: true, plannedAt: new Date(at("2026-12-10", 19)).toISOString(), source: `habit:${cookAct}` });
  add(d, "2026-12-10", 19, 5, "cocinando");
  assert.notEqual(pickNudge(d, { now: at("2026-12-10", 20, 0), settings: S })?.kind, "task");
});

test("«Me voy a dormir» cierra lo anterior y no pregunta «¿cuánto te demoró?»", () => {
  for (const t of ["me voy a dormir", "A dormir", "me acuesto", "Buenas noches", "voy a dormir ya", "me voy a la cama"]) assert.ok(isSleepText(t), t);
  for (const t of ["cocinando", "viendo tiktok", "ordenando el cuarto"]) assert.ok(!isSleepText(t), t);
  const d = { journal: [], activities: [] };
  const tv = add(d, "2026-12-13", 22, 0, "viendo una serie");
  const zz = add(d, "2026-12-13", 23, 10, "me voy a dormir");
  assert.equal(zz.act, SLEEP_ACT);
  // De noche y a la mañana siguiente (8 h después) sigue durmiendo, sin preguntar
  for (const now of [at("2026-12-13", 23, 40), at("2026-12-14", 7, 10)]) {
    const sp = activitySpans(d.journal, now);
    assert.deepEqual([sp[0].e.id, sp[0].status, sp[0].dur], [tv.id, "ok", 70], "lo de antes se cierra a la hora de dormir");
    assert.equal(sp[1].status, "open");
    assert.equal(durationToAsk(d.journal, now), null);
    assert.equal(currentActivity(d.journal, now).e.id, zz.id);
  }
  // Al escribir en la mañana, dormir se cierra ahí
  add(d, "2026-12-14", 7, 30, "desayunando");
  const sp = activitySpans(d.journal, at("2026-12-14", 7, 40));
  assert.deepEqual([sp[1].status, sp[1].dur], ["ok", 500]);
  assert.equal(durationToAsk(d.journal, at("2026-12-14", 7, 40)), null);
  // Las variantes son la misma actividad
  const bn = add(d, "2026-12-14", 23, 0, "buenas noches");
  assert.equal(bn.act, SLEEP_ACT);
  assert.equal(d.activities.filter((a) => a.id === SLEEP_ACT).length, 1);
});

test("Dormir sin escribir nada en más de 16 h queda sin tiempo, pero tampoco pregunta", () => {
  const d = { journal: [], activities: [] };
  add(d, "2026-12-13", 23, 0, "a dormir");
  const now = at("2026-12-14", 17, 0);
  assert.equal(activitySpans(d.journal, now)[0].status, "unknown");
  assert.equal(durationToAsk(d.journal, now), null);
});

test("Dormir termina con lo primero que escribes al despertar, aunque sea un «no pude»", () => {
  const d = { journal: [], activities: [] };
  add(d, "2026-12-13", 23, 0, "me voy a dormir");
  add(d, "2026-12-14", 7, 0, "No pude levantarme");
  add(d, "2026-12-14", 7, 40, "desayunando");
  const sp = activitySpans(d.journal, at("2026-12-14", 8, 0));
  assert.deepEqual([sp[0].status, sp[0].dur], ["ok", 480]);
  assert.equal(currentActivity(d.journal, at("2026-12-14", 8, 0)).e.text, "desayunando");
});

test("Dos «Dormir» o dos «Ir al metro» guardados se juntan en uno (también lo ya guardado)", async () => {
  const { dedupeActivities, timeStats: ts } = await import("../src/agenda/journalActivity.js");
  const k = "2026-12-14";
  const d = {
    activities: [
      { id: "dormir", label: "Dormir", emoji: "😴", aliases: ["dormir"], source: "ia", updatedAt: 1 },
      { id: "dorm", label: "Dormir", emoji: "😴", aliases: ["dorm"], source: "ia", updatedAt: 2, important: { week: true } },
      { id: "metr", label: "Ir al metro", emoji: "🚇", aliases: ["metr"], source: "ia", updatedAt: 1 },
      { id: "ir-al-metro", label: "Ir al Metro", emoji: "🚇", aliases: ["ir metr"], source: "ia", updatedAt: 3 },
    ],
    journal: [
      { id: "a", ts: at(k, 0, 0), text: "a dormir", kind: "now", act: "dorm" },
      { id: "b", ts: at(k, 7, 0), text: "voy al metro", kind: "now", act: "metr" },
      { id: "c", ts: at(k, 7, 15), text: "caminando al metro", kind: "now", act: "ir-al-metro" },
      { id: "x", ts: at(k, 7, 30), text: "trabajando", kind: "now", act: "otra" },
    ],
  };
  assert.ok(dedupeActivities(d, 10));
  const live = d.activities.filter((a) => !a.deleted);
  assert.deepEqual(live.map((a) => a.id).sort(), ["dormir", "metr"]);
  assert.equal(live.find((a) => a.id === "metr").label, "Ir al Metropolitano");
  assert.equal(live.find((a) => a.id === "dormir").important.week, true, "la ⭐ no se pierde");
  assert.deepEqual(d.journal.map((e) => e.act), ["dormir", "metr", "metr", "otra"]);
  const rows = ts(d, at(k, 8, 0), 1).rows.map((r) => r.label);
  assert.equal(rows.filter((l) => l === "Dormir").length, 1);
  assert.equal(dedupeActivities(d, 11), false, "la segunda vez no cambia nada");
});

test("Haiku inventa otro id para algo que ya conoces por nombre: se junta con la conocida", () => {
  const d = { journal: [], activities: [{ id: "dormir", label: "Dormir", emoji: "😴", aliases: ["dormir"], source: "ia" }] };
  const e = add(d, "2026-12-14", 14, 0, "tomando una siestita");
  assert.ok(applyActivityReply(d, e.id, { id: "descansar-dormir", label: "Dormir", emoji: "😴" }));
  assert.equal(e.act, "dormir");
  assert.equal(d.activities.filter((a) => !a.deleted).length, 1);
});

test("«Ir al metro» es el Metropolitano (bus con vía propia)", async () => {
  const { dedupeActivities } = await import("../src/agenda/journalActivity.js");
  const d = { journal: [], activities: [{ id: "metr", label: "Ir al metro", emoji: "🚇", aliases: ["metr"], source: "ia" }] };
  assert.ok(dedupeActivities(d, 5));
  assert.deepEqual([d.activities[0].label, d.activities[0].emoji], ["Ir al Metropolitano", "🚌"]);
  assert.equal(dedupeActivities(d, 6), false);
  assert.equal(parseActivityReply('{"id":"ir-al-metro","label":"Ir al metro","emoji":"🚇"}').label, "Ir al Metropolitano");
  assert.ok(buildActivityPrompt("voy al metro").system.includes("Metropolitano"));
});

test("Dos «Trabajar» con ids viejos quedan como «trabajar» (y no salen como costumbre)", async () => {
  const { dedupeActivities, WORK_ACT } = await import("../src/agenda/journalActivity.js");
  const d = {
    activities: [
      { id: "trabaj", label: "Trabajar", emoji: "💼", aliases: ["trabaj"], source: "local", updatedAt: 1 },
      { id: "trabajo", label: "Trabajar", emoji: "💼", aliases: ["trabajo"], source: "ia", updatedAt: 2 },
    ],
    journal: [
      { id: "a", ts: 1, text: "trabajando", kind: "now", act: "trabaj" },
      { id: "b", ts: 2, text: "en la oficina", kind: "now", act: "trabajo" },
    ],
  };
  assert.ok(dedupeActivities(d, 5));
  assert.deepEqual(d.activities.filter((a) => !a.deleted).map((a) => a.id), [WORK_ACT]);
  assert.deepEqual(d.journal.map((e) => e.act), [WORK_ACT, WORK_ACT]);
  assert.equal(dedupeActivities(d, 6), false);
});
