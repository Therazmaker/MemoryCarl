/**
 * tdha_check.test.js — ⚡ ¿Cómo estoy ahora? (datos inventados)
 */
import test from "node:test";
import assert from "node:assert/strict";
import { CHECK_BANK, pickCheckQuestions, scoreCheck, lastAskedMap, checkAccuracy, shiftState, insightQuestion } from "../src/tdha/tdhaCheck.js";

const byId = (id) => CHECK_BANK.find((q) => q.id === id);

test("elige 6: las tres fijas y rota el resto (primero las que no salieron hace más)", () => {
  const qs = pickCheckQuestions({ rand: () => 0.5 });
  assert.equal(qs.length, 6);
  assert.deepEqual(qs.slice(0, 3).map((q) => q.id), ["cuerpo", "interrumpir", "cabeza"]);
  const asked = qs.slice(3).map((q) => q.id);
  const entries = [{ ts: 100, check: { answers: asked.map((id) => ({ id, option: 0 })) } }];
  const next = pickCheckQuestions({ entries, rand: () => 0.5 }).slice(3).map((q) => q.id);
  assert.ok(next.every((id) => !asked.includes(id)), `no repite: ${asked} → ${next}`);
  assert.equal(lastAskedMap(entries).get(asked[0]), 100);
});

test("suma las señales confirmadas en los tests (máx. 2) y no las descartadas", () => {
  const insights = [
    { id: "a", kind: "senal", text: "Tomas mucha agua", status: "si", signal: "sed" },
    { id: "b", kind: "desregula", text: "Dormir poco", status: "si", factor: "poco_sueno" },
    { id: "c", kind: "senal", text: "Dejas de contestar", status: "si" },
    { id: "d", kind: "senal", text: "Descartada", status: "no" },
    { id: "e", kind: "regula", text: "Caminar", status: "si" },
  ];
  const qs = pickCheckQuestions({ insights, rand: () => 0.5 });
  assert.equal(qs.length, 6);
  const personal = qs.filter((q) => q.personal);
  assert.equal(personal.length, 2);
  assert.ok(!qs.some((q) => /Descartada|Caminar/.test(q.q)));
  assert.match(insightQuestion(insights[0]).q, /«Tomas mucha agua»/);
});

test("puntaje: tranquilo = 🟢, cargado = 🔴, mezcla = 🟡; señales y activaciones salen de las respuestas", () => {
  const qs = ["cuerpo", "interrumpir", "cabeza", "comer", "celular", "dormir"].map(byId);
  const all = (opt) => qs.map((q) => ({ id: q.id, option: Math.min(opt, q.options.length - 1) }));
  assert.equal(scoreCheck(qs, all(0)).state, "green");
  const red = scoreCheck(qs, [{ id: "cuerpo", option: 2 }, { id: "interrumpir", option: 2 }, { id: "cabeza", option: 2 }, { id: "comer", option: 2 }, { id: "celular", option: 1 }, { id: "dormir", option: 2 }]);
  assert.equal(red.state, "red");
  assert.deepEqual(red.signals.sort(), ["ansiedad", "disperso", "irritable"]);
  assert.deepEqual(red.factors.sort(), ["poco_sueno", "sin_comer"]);
  assert.ok(red.heavy.includes("sin comer ni tomar agua"));
  const mid = scoreCheck(qs, [{ id: "cuerpo", option: 1 }, { id: "interrumpir", option: 1 }, { id: "cabeza", option: 1 }, { id: "comer", option: 0 }, { id: "celular", option: 0 }, { id: "dormir", option: 0 }]);
  assert.equal(mid.state, "yellow");
  assert.ok(!mid.signals.includes("enfocado"), "'enfocado' no va si no es 🟢");
});

test("saltadas no cuentan; sin respuestas no hay estado; una señal propia en Sí es mínimo 🟡", () => {
  const qs = [byId("cuerpo"), byId("cabeza")];
  assert.equal(scoreCheck(qs, [{ id: "cuerpo", option: null }]).state, null);
  const r = scoreCheck(qs, [{ id: "cuerpo", option: 0 }, { id: "cabeza", option: null }]);
  assert.equal(r.answered, 1);
  assert.equal(r.state, "green");
  const p = insightQuestion({ id: "x", text: "Tomas mucha agua", signal: "sed" });
  const all = [...["cuerpo", "interrumpir", "cabeza", "comer", "celular"].map(byId), p];
  const res = scoreCheck(all, [...all.slice(0, 5).map((q) => ({ id: q.id, option: 0 })), { id: p.id, option: 2 }]);
  assert.equal(res.state, "yellow");
  assert.ok(res.signals.includes("sed"));
  assert.ok(res.heavy.includes("Tomas mucha agua"));
});

test("acierto y ajuste de nivel", () => {
  assert.equal(shiftState("green", "worse"), "yellow");
  assert.equal(shiftState("red", "worse"), "red");
  assert.equal(shiftState("yellow", "better"), "green");
  const acc = checkAccuracy([{ check: { feedback: "ok" } }, { check: { feedback: "worse" } }, { check: {} }, {}]);
  assert.deepEqual(acc, { total: 2, agreed: 1, rate: 50 });
});
