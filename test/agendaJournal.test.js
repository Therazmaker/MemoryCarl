/**
 * agendaJournal.test.js — Mi Día: 📝 bitácora (lo que voy haciendo y lo que no pude, con el porqué)
 */
import test from "node:test";
import assert from "node:assert/strict";
import { makeTask, dateAt, buildAgendaPrompt } from "../src/agenda/agendaEngine.js";
import {
  detectKind, thingKey, matchTask, makeEntry, setReasons, entriesOn, blockStats, journalPromptLines, contextBits, liveJournal,
} from "../src/agenda/journalEngine.js";
import { PLACES } from "../src/agenda/agendaEngine.js";

const at = (key, h, m = 0) => dateAt(key, h * 60 + m).getTime();
const NOW = at("2026-12-13", 21);

test("Entiende qué tipo de entrada es y separa «la cosa»", () => {
  assert.deepEqual(detectKind("No pude lavarme el cabello"), { kind: "blocked", thing: "lavarme el cabello" });
  assert.deepEqual(detectKind("no he podido llamar al banco."), { kind: "blocked", thing: "llamar al banco" });
  assert.deepEqual(detectKind("Hoy no logré salir a caminar"), { kind: "blocked", thing: "salir a caminar" });
  assert.equal(detectKind("Empecé el informe de ventas").kind, "start");
  assert.equal(detectKind("Empecé el informe de ventas").thing, "el informe de ventas");
  assert.equal(detectKind("Terminé de lavar la ropa").thing, "lavar la ropa");
  assert.equal(detectKind("Me distraje con TikTok").kind, "distracted");
  assert.deepEqual(detectKind("Viendo TikTok en la cama"), { kind: "now", thing: "Viendo TikTok en la cama" });
  assert.equal(detectKind("Listo el almuerzo").kind, "done");
  assert.equal(detectKind("No pude acabar el informe").thing, "acabar el informe");
  assert.equal(detectKind("Terminé lavar los platos").thing, "lavar los platos");
  assert.equal(detectKind("Empecé arreglar el cuarto").thing, "arreglar el cuarto");
  assert.equal(detectKind("Listado de compras").kind, "now");
});

test("«lavarme el cabello» y «Lavar el cabello» son la misma cosa", () => {
  assert.equal(thingKey("lavarme el cabello"), thingKey("Lavar el cabello"));
  assert.notEqual(thingKey("lavar la ropa"), thingKey("lavar el cabello"));
});

test("Une la entrada con la tarea de hoy que nombra", () => {
  const hair = makeTask({ text: "Lavar el cabello", minutes: 20 }, NOW);
  hair.plannedAt = new Date(at("2026-12-13", 19, 30)).toISOString();
  const bank = makeTask({ text: "Llamar al banco" }, NOW);
  bank.plannedAt = new Date(at("2026-12-15", 10)).toISOString();
  assert.equal(matchTask("lavarme el cabello", [hair, bank], NOW)?.id, hair.id);
  assert.equal(matchTask("llamar al banco", [hair, bank], NOW), null, "la del banco es para otro día");
  assert.equal(matchTask("ver una serie", [hair, bank], NOW), null);
});

test("Cada entrada guarda hora, lugar, energía y lo que hacías antes", () => {
  const hair = makeTask({ text: "Lavar el cabello" }, NOW);
  const d = {
    tasks: [hair],
    places: [{ id: "p1", ts: at("2026-12-13", 18, 40), place: "home" }],
    checks: [{ id: "c1", ts: at("2026-12-13", 19, 10), level: 2 }],
    journal: [],
  };
  const first = makeEntry({ text: "Viendo TikTok en la cama" }, d, at("2026-12-13", 19));
  d.journal.push(first);
  const e = makeEntry({ text: "No pude lavarme el cabello" }, d, at("2026-12-13", 20, 40));
  assert.equal(e.kind, "blocked");
  assert.equal(e.thing, "lavarme el cabello");
  assert.equal(e.place, "home");
  assert.equal(e.energy, 2);
  assert.deepEqual(e.prev, { text: "Viendo TikTok en la cama", kind: "now", min: 100 });
  assert.equal(e.taskId, hair.id);
  assert.equal(makeEntry({ text: "   " }, d, NOW), null);
  const bits = contextBits(e, PLACES).join(" · ");
  assert.match(bits, /energía 2/);
  assert.match(bits, /antes: Viendo TikTok en la cama \(1 h 40\)/);

  setReasons(e, ["congele", "energia", "inventado", "congele"], "  el baño estaba frío ", NOW);
  assert.deepEqual(e.reasons, ["congele", "energia"]);
  assert.equal(e.note, "el baño estaba frío");
});

test("Los borrados no se ven y el día sale en orden", () => {
  const list = [
    { id: "a", ts: at("2026-12-13", 14), text: "b", kind: "now" },
    { id: "b", ts: at("2026-12-13", 9), text: "a", kind: "now" },
    { id: "c", ts: at("2026-12-13", 10), text: "x", kind: "now", deleted: true },
    { id: "d", ts: at("2026-12-12", 10), text: "ayer", kind: "now" },
  ];
  assert.deepEqual(entriesOn(list, "2026-12-13").map((e) => e.id), ["b", "a"]);
  assert.equal(liveJournal(list).length, 3);
});

function history() {
  // 4 noches sin poder lavarse el cabello (en casa, energía baja, después del celular), 2 veces sí antes de las 19
  const list = [];
  const days = ["2026-11-25", "2026-11-28", "2026-12-02", "2026-12-09"];
  days.forEach((k, i) => {
    list.push({ id: `p${i}`, ts: at(k, 20), text: "Viendo reels en la cama", kind: "now", thing: "Viendo reels en la cama" });
    list.push({ id: `b${i}`, ts: at(k, 21, 15), text: "No pude lavarme el cabello", kind: "blocked", thing: "lavarme el cabello", reasons: i < 3 ? ["congele", "energia"] : ["congele"], place: "home", energy: 2, prev: { text: "Viendo reels en la cama", kind: "now", min: 75 } });
  });
  list.push({ id: "r1", ts: at("2026-12-05", 21, 30), text: "No pude lavar la ropa", kind: "blocked", thing: "lavar la ropa", reasons: ["abrumo"], place: "home" });
  list.push({ id: "ok1", ts: at("2026-11-30", 18, 10), text: "Terminé de lavarme el cabello", kind: "done", thing: "lavarme el cabello" });
  list.push({ id: "ok2", ts: at("2026-12-06", 18, 40), text: "Terminé lavarme el cabello", kind: "done", thing: "lavarme el cabello" });
  list.push({ id: "viejo", ts: at("2026-10-01", 21), text: "No pude ir al gimnasio", kind: "blocked", thing: "ir al gimnasio", reasons: ["tiempo"] });
  return list;
}

test("Lo que te frena: motivos, lo que se traba, cuándo pasa y cuándo sí sale", () => {
  const st = blockStats(history(), [], NOW, 28);
  assert.equal(st.total, 5, "lo de hace más de 4 semanas no cuenta");
  assert.deepEqual(st.byReason.slice(0, 2).map((r) => [r.id, r.n]), [["congele", 4], ["energia", 3]]);
  assert.equal(st.things[0].label, "Lavarme el cabello");
  assert.equal(st.things[0].n, 4);
  const txt = st.insights.map((x) => x.html).join("\n");
  assert.match(txt, /5 de 5 pasan <b>después de las 20:00<\/b>, ya en casa/);
  assert.match(txt, /energía <b>2 o menos<\/b>, casi siempre es «me congelé»/);
  assert.match(txt, /Antes de 4 de ellas escribiste algo del celular o la cama/);
  assert.match(txt, /Lavarme el cabello sí te salió <b>2 veces<\/b> cuando lo hiciste antes de las 19:00/);
  assert.equal(st.suggest.thing, "Lavarme el cabello");
  assert.equal(st.suggest.min, 18 * 60 + 15);
});

test("Las tareas hechas también cuentan como «sí te salió»", () => {
  const list = history().filter((e) => e.kind !== "done");
  const t1 = makeTask({ text: "Lavar el cabello" }, NOW); t1.status = "done"; t1.doneAt = at("2026-12-01", 18);
  const t2 = makeTask({ text: "Lavarme el cabello" }, NOW); t2.status = "done"; t2.doneAt = at("2026-12-07", 18, 30);
  const st = blockStats(list, [t1, t2], NOW, 28);
  assert.ok(st.suggest, "propone una hora");
  assert.ok(st.suggest.min < 19 * 60);
});

test("Sin «no pude» no hay nada que mostrar", () => {
  const st = blockStats([{ id: "x", ts: NOW - 1000, text: "Comiendo", kind: "now" }], [], NOW);
  assert.equal(st.total, 0);
  assert.deepEqual(st.insights, []);
  assert.equal(st.suggest, null);
});

test("El asistente recibe la bitácora de hoy y lo que más se traba", () => {
  const list = [...history(), { id: "h1", ts: at("2026-12-13", 20, 40), text: "No pude lavarme el cabello", kind: "blocked", thing: "lavarme el cabello", reasons: ["congele"], note: "hacía frío", energy: 2 }];
  const lines = journalPromptLines(list, [], NOW);
  const all = lines.join("\n");
  assert.match(all, /Bitácora de hoy/);
  assert.match(all, /20:40 No pude: lavarme el cabello \(frenó: Me congelé\) — "hacía frío" \[energía 2\]/);
  assert.match(all, /6 veces «no pude…»/);
  assert.match(all, /Lavarme el cabello \(5\)/);
  const p = buildAgendaPrompt({ text: "hola", now: NOW, journalLines: lines });
  assert.match(p.system + p.user, /Su bitácora/);
  assert.doesNotMatch(buildAgendaPrompt({ text: "hola", now: NOW }).system, /Su bitácora/);
});
