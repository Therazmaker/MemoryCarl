/**
 * agendaEngine.test.js — Mi Día: lugares, energía, planificador y lectura de la IA
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  makeTask, predictedSegments, daySegments, learnRhythm, energyCurve, wakeEnergy, energyAt, planTasks,
  bestSlot, fixedBlocks, nowTask, durationFactor, parseAgendaReply, localParse, detectPlace, placeAllows,
  dayKey, dateAt, minOfDay, hm, likeness, learnEnergyBias, similarFact, autoFacts, DEFAULT_SETTINGS, mergeById,
} from "../src/agenda/agendaEngine.js";

// Miércoles 2 dic 2026 (día laboral)
const WED = "2026-12-02";
const at = (key, h, m = 0) => dateAt(key, h * 60 + m).getTime();

test("día laboral previsto: casa → bus → trabajo → bus → caminando → casa", () => {
  const segs = predictedSegments(WED, DEFAULT_SETTINGS);
  assert.deepEqual(segs.map((s) => s.place), ["home", "bus", "work", "bus", "walk", "home"]);
  assert.equal(hm(segs[2].start), "09:00");
  assert.equal(hm(segs[3].start), "18:00");
  // Sábado: todo en casa
  assert.deepEqual(predictedSegments("2026-12-05", DEFAULT_SETTINGS).map((s) => s.place), ["home"]);
});

test("aprende el bus de vuelta y el trayecto de los toques", () => {
  const log = [];
  for (const k of ["2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26"]) {
    log.push({ place: "bus", ts: at(k, 18, 10) }, { place: "walk", ts: at(k, 18, 50) }, { place: "home", ts: at(k, 19, 2) });
  }
  const r = learnRhythm(log, DEFAULT_SETTINGS, at(WED, 8));
  assert.equal(hm(r.weekday.busBack), "18:10");
  assert.equal(r.weekday.commuteMin, 40);
  assert.equal(r.weekday.walkMin, 12);
  const segs = predictedSegments(WED, DEFAULT_SETTINGS, r);
  const back = segs.filter((s) => s.place === "bus")[1];
  assert.equal(hm(back.start), "18:10");
  assert.equal(hm(back.end), "18:50");
});

test("si tocas 'bus' a las 17:30, el bus va ahora y luego caminas a casa", () => {
  const now = at(WED, 17, 30);
  const segs = daySegments(WED, { placeLog: [{ place: "bus", ts: now - 60000 }], now });
  const cur = segs.find((s) => s.start <= 17 * 60 + 30 && s.end > 17 * 60 + 30);
  assert.equal(cur.place, "bus");
  const after = segs.filter((s) => s.start >= cur.end).map((s) => s.place);
  assert.equal(after[0], "walk");
  assert.ok(!after.includes("work"), "no vuelve al trabajo");
  assert.equal(after[after.length - 1], "home");
});

test("energía: dormir poco y estar desregulado baja la batería", () => {
  assert.ok(wakeEnergy({ sleepHours: 8 }) > wakeEnergy({ sleepHours: 5 }));
  assert.ok(wakeEnergy({ sleepHours: 8, tdhaState: "red" }) < wakeEnergy({ sleepHours: 8 }));
  const segs = predictedSegments(WED, DEFAULT_SETTINGS);
  const c = energyCurve(WED, { segments: segs, sleepHours: 7 });
  assert.ok(energyAt(c, 8 * 60) > energyAt(c, 21 * 60), "baja durante el día");
  // Un chequeo "1" a las 15:00 hunde la curva desde ahí
  const c2 = energyCurve(WED, { segments: segs, sleepHours: 7, checks: [{ ts: at(WED, 15), level: 1 }] });
  assert.ok(energyAt(c2, 15 * 60 + 15) < energyAt(c, 15 * 60 + 15));
});

test("lugares: pagar con el celular sirve en el bus; ordenar papeles solo en casa", () => {
  assert.ok(placeAllows("bus", "phone"));
  assert.ok(!placeAllows("bus", "home"));
  assert.ok(placeAllows("walk", "call"));
  assert.ok(!placeAllows("work", "home"));
});

test("planificador: lo liviano de celular cae en el bus de vuelta; lo de casa, en casa", () => {
  const now = at(WED, 17, 0);
  const tasks = [
    makeTask({ text: "Pagar la luz", minutes: 5, energy: 1, needs: "phone", due: "2026-12-04" }, now),
    makeTask({ text: "Ordenar papeles", minutes: 25, energy: 3, needs: "home" }, now),
  ];
  const settings = { ...DEFAULT_SETTINGS };
  const segmentsFor = (k) => daySegments(k, { settings, now });
  const curveFor = (k, list, segments) => energyCurve(k, { settings, segments, tasks: list, sleepHours: 7.5 });
  const r = planTasks(tasks, { now, settings, segmentsFor, curveFor });
  const luz = r.tasks.find((t) => t.text === "Pagar la luz");
  const pap = r.tasks.find((t) => t.text === "Ordenar papeles");
  assert.equal(dayKey(luz.plannedAt), WED);
  assert.equal(luz.plannedPlace, "bus");
  assert.equal(pap.plannedPlace, "home");
  assert.equal(dayKey(pap.plannedAt), WED);
  assert.ok(minOfDay(pap.plannedAt) >= 18 * 60 + 55);
});

test("planificador: lo que se quedó atrás se mueve sin perderse", () => {
  const now = at(WED, 20, 0);
  const t = makeTask({ text: "Llamar al dentista", minutes: 5, energy: 1, needs: "call" }, now);
  t.plannedAt = new Date(at(WED, 11, 0)).toISOString();
  t.accepted = true;
  const segmentsFor = (k) => daySegments(k, { now });
  const curveFor = (k, list, segments) => energyCurve(k, { segments, tasks: list });
  const r = planTasks([t], { now, segmentsFor, curveFor });
  assert.equal(r.moved.length, 1);
  const nt = r.tasks[0];
  assert.equal(nt.postponed, 1);
  assert.ok(Date.parse(nt.plannedAt) > now);
});

test("las rutinas con hora bloquean ese rato", () => {
  const blocks = fixedBlocks(WED, { routines: [{ id: "r1", title: "Cenar", times: ["19:30"], active: true, minutes: 40 }] });
  assert.equal(blocks.length, 1);
  const segs = [{ place: "home", start: 19 * 60, end: 21 * 60 }];
  const curve = [{ min: 0, e: 80 }];
  const slot = bestSlot(makeTask({ text: "x", minutes: 60, energy: 2, needs: "home" }), WED, { segments: segs, curve, blocks, fromMin: 19 * 60 });
  assert.equal(slot, null, "una hora no entra entre 19:00 y 21:00 si la cena ocupa 19:30–20:10");
  const slot2 = bestSlot(makeTask({ text: "x", minutes: 30, energy: 2, needs: "home" }), WED, { segments: segs, curve, blocks, fromMin: 19 * 60 });
  assert.ok(slot2 && (slot2.start + 30 <= 19 * 60 + 30 || slot2.start >= 20 * 60 + 10));
});

test("lo que toca ahora", () => {
  const now = at(WED, 18, 15);
  const a = makeTask({ text: "Luz", minutes: 5, energy: 1, needs: "phone" }, now);
  a.plannedAt = new Date(at(WED, 18, 20)).toISOString();
  const b = makeTask({ text: "Papeles", minutes: 25, energy: 3, needs: "home" }, now);
  b.plannedAt = new Date(at(WED, 20, 10)).toISOString();
  assert.equal(nowTask([b, a], { now }).text, "Luz");
});

test("factor de duración: aprende que te demoras el doble", () => {
  const list = [1, 2, 3, 4].map((i) => ({ ...makeTask({ text: `t${i}`, minutes: 10 }), status: "done", actualMinutes: 20 }));
  assert.equal(durationFactor(list), 2);
  assert.equal(durationFactor(list.slice(0, 2)), 1, "con pocos datos no cambia");
});

test("lee la respuesta de la IA (con texto alrededor y valores raros)", () => {
  const raw = 'Claro:\n```json\n{"reply":"Anotadas","tasks":[{"text":"Pagar la luz","emoji":"💡","minutes":5,"energy":1,"needs":"phone","due":"2026-12-04","steps":["Abre la app","Pagos → Luz","Confirma"]},{"text":"","minutes":3}],"updates":[{"id":"ag_1","action":"done","actualMinutes":60},{"id":"x","action":"explode"}],"place":"bus","energy":9,"learn":[{"area":"trabajo","text":"Ana es tu jefa"}],"log":[]}\n```';
  const r = parseAgendaReply(raw, at(WED, 12));
  assert.equal(r.tasks.length, 1);
  assert.equal(r.tasks[0].needs, "phone");
  assert.equal(r.tasks[0].steps.length, 3);
  assert.equal(r.tasks[0].due, "2026-12-04");
  assert.equal(r.updates.length, 1);
  assert.equal(r.updates[0].actualMinutes, 60);
  assert.equal(r.place, "bus");
  assert.equal(r.energy, null);
  assert.equal(r.learn[0].area, "trabajo");
  assert.equal(parseAgendaReply("no sé", 0), null);
});

test("sin IA: entiende lugares y separa tareas", () => {
  assert.equal(detectPlace("ya voy en el bus"), "bus");
  assert.equal(detectPlace("me bajé"), "walk");
  assert.equal(detectPlace("llegué a casa"), "home");
  const r = localParse("tengo que pagar la luz, llamar al dentista mañana", at(WED, 12));
  assert.equal(r.tasks.length, 2);
  assert.equal(r.tasks[0].needs, "phone");
  assert.equal(r.tasks[1].needs, "call");
  assert.equal(r.tasks[1].due, "2026-12-03");
});

test("aprendizaje: corrección de energía por hora, parecido y hechos", () => {
  const checks = [1, 2, 3, 4].map((i) => ({ ts: at(`2026-11-2${i}`, 15), level: 2, predicted: 70 }));
  const bias = learnEnergyBias(checks, at(WED, 8));
  assert.ok(bias[15] < -30, "a las 15h estás más cansado de lo calculado");
  assert.ok(bias[14] < 0 && bias[14] > bias[15], "las horas vecinas se corrigen a medias");
  assert.equal(likeness([{ kind: "accept", ts: at(WED, 8) }], at(WED, 9)), null);
  const fb = [..."aaaam"].map((k) => ({ kind: k === "a" ? "accept" : "move", ts: at(WED, 8) }));
  assert.equal(likeness(fb, at(WED, 9)), 80);
  assert.ok(similarFact([{ text: "Ana es tu jefa, sus correos van primero" }], "Ana es tu jefa: sus correos primero"));
  assert.equal(similarFact([{ text: "Rindes más en la mañana" }], "Ana es tu jefa"), null);
  const facts = autoFacts({ rhythm: { weekday: { busBack: 1085, commuteMin: 40 } }, factor: 2 });
  assert.ok(facts.some((f) => /18:05/.test(f.text)));
  assert.ok(facts.some((f) => /20 min/.test(f.text)));
});

test("unir con la nube: gana lo más nuevo", () => {
  const r = mergeById([{ id: "a", updatedAt: 2, v: "local" }], [{ id: "a", updatedAt: 1, v: "nube" }, { id: "b", updatedAt: 1 }]);
  assert.equal(r.list.find((x) => x.id === "a").v, "local");
  assert.equal(r.list.length, 2);
  assert.ok(r.changed);
});

test("planificador: no mueve propuestas que siguen sirviendo; 'otra hora' busca después", () => {
  const now = at(WED, 10, 0);
  const t = makeTask({ text: "Correo a Ana", minutes: 15, energy: 2, needs: "computer", scope: "work" }, now);
  t.plannedAt = new Date(at(WED, 15, 0)).toISOString();
  const segmentsFor = (k) => daySegments(k, { now });
  const curveFor = (k, list, segments) => energyCurve(k, { segments, tasks: list, sleepHours: 7.5 });
  const r = planTasks([t], { now, segmentsFor, curveFor });
  assert.equal(r.tasks[0].plannedAt, t.plannedAt, "se queda a las 15:00");
  const u = { ...t, plannedAt: null, notBefore: new Date(at(WED, 15, 15)).toISOString() };
  const r2 = planTasks([u], { now, segmentsFor, curveFor });
  assert.ok(Date.parse(r2.tasks[0].plannedAt) >= at(WED, 15, 15));
});

test("energía: la curva pasa justo por lo que marcaste", async () => {
  const { energyCurve: ec, energyAt: ea, levelToEnergy } = await import("../src/agenda/agendaEngine.js");
  const segs = predictedSegments(WED, DEFAULT_SETTINGS);
  const c = ec(WED, { segments: segs, sleepHours: 7, checks: [{ ts: at(WED, 15), level: 4 }], bias: { 15: -8 } });
  assert.equal(ea(c, 15 * 60), levelToEnergy(4));
});

test("aprende que el bus y la caminata te cansan más de lo calculado", async () => {
  const { learnPlaceDrain, energyStats } = await import("../src/agenda/agendaEngine.js");
  const checks = [], places = [];
  for (const k of ["2026-11-23", "2026-11-24", "2026-11-25"]) {
    places.push({ place: "work", ts: at(k, 9) }, { place: "bus", ts: at(k, 18) }, { place: "walk", ts: at(k, 18, 40) }, { place: "home", ts: at(k, 19) });
    checks.push({ ts: at(k, 17, 55), level: 4, predicted: 70, place: "work" });
    // Calculaba 64 al llegar; marcaste 2 (=30)
    checks.push({ ts: at(k, 19, 5), level: 2, predicted: 64, place: "home" });
  }
  const adj = learnPlaceDrain(checks, places, at(WED, 8));
  assert.ok(adj.bus > 10, `bus: ${adj.bus}`);
  assert.ok(adj.walk > 10);
  const st = energyStats({ checks, placeLog: places, now: at("2026-11-26", 20), weeks: 4 });
  assert.equal(st.trip.drop, 2);
  assert.equal(st.trip.n, 3);
  assert.equal(st.count, 6);
  assert.ok(st.places.find((p) => p.place === "home").v === 2);
  const wk = energyStats({ checks, placeLog: places, now: at("2026-11-26", 20), weeks: 1 });
  assert.equal(wk.grid.length, 7);
  assert.equal(wk.grid[wk.grid.length - 1].today, true);
  const row = wk.grid.find((r) => r.key === "2026-11-24");
  assert.equal(row.cells[17 - 6], 4);
  assert.equal(row.cells[19 - 6], 2);
});
