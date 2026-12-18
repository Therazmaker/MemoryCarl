/**
 * chatNotes.test.js — ⌨️ Teclado Carl → 👥 Personas: notas del chat, mensajes y registrar (datos inventados)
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
const { applyChatNote, applyPersonNew } = await import("../src/chat/chatNotes.js");
const { mergeMessages, loadChatLog, chatLogLine } = await import("../src/chat/chatLog.js");
const { loadLog } = await import("../src/chat/entityLog.js");
const { applyInboxItems } = await import("../src/widgets/widgetBridge.js");
const { validateInboxItem } = (await import("node:module")).createRequire(import.meta.url)("../api/src/widget/widgetInbox.js");

const TODAY = "2026-12-18";
const reset = () => mem.clear();

test("mensajes: se unen sin repetir lo que ya estaba y quedan los últimos 20", () => {
  const a = [{ me: false, text: "hola" }, { me: true, text: "hola!" }, { me: false, text: "¿vienes?" }];
  const b = [{ me: true, text: "hola!" }, { me: false, text: "¿vienes?" }, { me: true, text: "sí" }];
  assert.deepEqual(mergeMessages(a, b).map((m) => m.text), ["hola", "hola!", "¿vienes?", "sí"]);
  // Volver a abrir el mismo chat no duplica
  assert.equal(mergeMessages(a, a.slice(0, 2)).length, 3);
  const many = Array.from({ length: 30 }, (_, i) => ({ me: i % 2 === 0, text: `m${i}` }));
  assert.equal(mergeMessages([], many).length, 20);
  assert.equal(mergeMessages([], many).at(-1).text, "m29");
});

test("nota del chat: datos a la ficha (sin pisar lo tuyo), mensajes aparte y 'hablamos hoy'", () => {
  reset();
  const fer = dir.upsertPerson({ name: "Fergis Marrero", relation: "mi mejor amigo", source: "user" });
  const r = applyChatNote({
    title: "Fergis",
    app: "WhatsApp",
    messages: [{ me: false, text: "Me voy a Cusco el 22" }, { me: true, text: "Qué chévere!" }],
    findings: [
      { type: "fact", layer: "historia", text: "Viaja a Cusco el 22 de diciembre" },
      { type: "like", text: "el ramen" },
      { type: "relation", text: "su primo" },
      { type: "promesa", text: "Mandarle la foto del sábado" },
    ],
  }, { today: TODAY });
  assert.equal(r.person.id, fer.id);
  const p = dir.loadPeople().find((x) => x.id === fer.id);
  assert.equal(p.relation, "mi mejor amigo");
  assert.ok(p.facts.some((f) => f.text === "Viaja a Cusco el 22 de diciembre" && f.via === "teclado"));
  assert.deepEqual(p.likes, ["el ramen"]);
  assert.equal(loadChatLog()[fer.id].messages.length, 2);
  const log = loadLog();
  assert.ok(log.some((e) => e.what === "Mandarle la foto del sábado"));
  assert.ok(log.some((e) => /Hablamos por chat/.test(e.what)));
  // Neurochat lo ve como contexto
  assert.match(chatLogLine(p), /Fergis Marrero: Me voy a Cusco el 22/);
  // La misma nota otra vez no repite nada
  const again = applyChatNote({ title: "Fergis", app: "WhatsApp", messages: [{ me: true, text: "Qué chévere!" }], findings: [] }, { today: TODAY });
  assert.equal(again.messages, 0);
});

test("alguien que no está en Personas no se guarda", () => {
  reset();
  assert.equal(applyChatNote({ title: "Ani 🌸", messages: [{ me: false, text: "hola" }] }, { today: TODAY }), null);
  assert.deepEqual(loadChatLog(), {});
  assert.equal(dir.loadPeople().length, 0);
});

test("registrar desde el teclado: el nombre del chat queda de apodo y después se reconoce", () => {
  reset();
  const p = applyPersonNew({ name: "Ana", alias: "Ani 🌸" });
  assert.equal(p.name, "Ana");
  assert.deepEqual(p.aliases, ["Ani 🌸"]);
  assert.equal(applyChatNote({ title: "Ani 🌸", messages: [{ me: false, text: "hola" }] }, { today: TODAY }).person.id, p.id);
});

test("buzón: chat_note y person_new pasan la revisión del servidor y se aplican", () => {
  reset();
  const okNote = validateInboxItem({ id: "w_note12345", kind: "chat_note", ts: Date.now(), data: { title: "Ana", app: "WhatsApp", messages: [{ me: true, text: "hola" }], findings: [{ type: "date", label: "Cumpleaños", date: "03-14" }, { type: "hack", text: "x" }] } });
  assert.equal(okNote.ok, true);
  assert.deepEqual(okNote.item.data.findings, [{ type: "date", text: "", date: "03-14", label: "Cumpleaños" }]);
  assert.equal(validateInboxItem({ id: "w_note12346", kind: "chat_note", data: { title: "Ana" } }).ok, false);
  assert.equal(validateInboxItem({ id: "w_newp12345", kind: "person_new", data: { name: "A" } }).ok, false);
  const newP = validateInboxItem({ id: "w_newp12346", kind: "person_new", ts: Date.now(), data: { name: "Ana", alias: "Ani 🌸" } });
  const r = applyInboxItems([newP.item, okNote.item], {
    chatNote: (d, it) => applyChatNote(d, { today: TODAY, at: it.client_ts }),
    personNew: (d) => applyPersonNew(d),
    save: () => {},
  }, { appliedIds: [] });
  assert.equal(r.failed.length, 0);
  assert.equal(r.applied.length, 2);
  const ana = dir.loadPeople().find((p) => p.name === "Ana");
  assert.equal(ana.keyDates[0].date, "03-14");
});
