/**
 * entityLogAi.test.js — ✨ Sugerir hitos con IA y atajos de 💬 Hablar con Carl.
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

// Mismo orden de carga que la app (el directorio antes que la bitácora)
await import("../src/chat/peopleDirectory.js");
const ai = await import("../src/chat/entityLogAi.js");
const log = await import("../src/chat/entityLog.js");
const { talkStarters } = await import("../src/chat/entityLog-ui.js");

const sources = [
  { id: "m1", title: "Viaje a Paracas", text: "Lucas me prestó su carro para ir a Paracas.", date: "2026-08-03" },
  { id: "jr_1", source: "diario", text: "Lucas no vino a mi cumpleaños y ni un mensaje. Sentí que ya no le importo.", date: "2026-09-14" },
  { id: "dia_2026-06-20", source: "dia", text: "Fuimos con Lucas a ver el partido de Perú.", date: "2026-06-20" },
];

test("el prompt lleva lo que ya está en la línea, las fuentes con su id y respeta maxChars", () => {
  const existing = [{ date: "2026-11-28", kind: "favor", what: "Me ayudó con la mudanza" }];
  const p = ai.buildExtractionPrompt({ entityName: "Lucas", relation: "amigo del colegio", existingEntries: existing, sources, today: "2026-12-04" });
  assert.match(p, /la persona "Lucas" \(amigo del colegio\)/);
  assert.match(p, /YA ESTÁ EN SU LÍNEA[\s\S]*2026-11-28 · Favor: Me ayudó con la mudanza/);
  assert.match(p, /\[id: m1\] \(Memoria, 2026-08-03\)\nViaje a Paracas\. Lucas me prestó/);
  assert.match(p, /\[id: jr_1\] \(Diario, 2026-09-14\)/);
  assert.match(p, /No inventes eventos/);
  assert.match(p, /Nunca tu opinión/);
  const many = Array.from({ length: 40 }, (_, i) => ({ id: `x${i}`, text: "palabra ".repeat(200), date: "2026-01-01" }));
  const small = ai.buildExtractionPrompt({ entityName: "Lucas", sources: many, maxChars: 3000 });
  assert.ok(small.length <= 3000, `largo ${small.length}`);
  assert.ok((small.match(/\[id: x/g) || []).length <= 20);
});

test("parseExtractionReply: fences, inválidos fuera, fuentes inexistentes filtradas y normalización", () => {
  const raw = "Aquí va:\n```json\n" + JSON.stringify({ items: [
    { date: "2026-08-03", what: "Me prestó su carro para el viaje a Paracas", meaning: "", kind: "FAVOR", direction: "to_me", sourceMemoryId: "m1" },
    { date: "14/09/2026", what: "Discutimos porque no vino a mi cumpleaños", meaning: "Sentí que ya no le importo", kind: "conflicto", direction: "to_me", sourceMemoryId: "jr_1" },
    { date: null, what: "ok", kind: "hecho" },
    { date: "2026-06-20", what: "Fuimos a ver el partido", kind: "rarísimo", direction: "nada", sourceMemoryId: "inventado" },
    { date: "2026-06-20", what: "Fuimos a ver el partido", kind: "hecho" },
    "basura",
  ] }) + "\n```\nListo.";
  const items = ai.parseExtractionReply(raw, ["m1", "jr_1", "dia_2026-06-20"]);
  assert.equal(items.length, 3);
  assert.deepEqual(items[0], { date: "2026-08-03", what: "Me prestó su carro para el viaje a Paracas", meaning: "", kind: "favor", direction: "to_me", sourceMemoryId: "m1" });
  assert.equal(items[1].date, null);
  assert.equal(items[1].direction, undefined); // conflicto no lleva dirección
  assert.equal(items[1].meaning, "Sentí que ya no le importo");
  assert.equal(items[2].kind, "hecho");
  assert.equal(items[2].sourceMemoryId, undefined);
  assert.deepEqual(ai.parseExtractionReply("no hay json aquí", []), []);
  assert.deepEqual(ai.parseExtractionReply("", []), []);
  assert.equal(ai.parseExtractionReply('[{"what":"Algo concreto","kind":"hecho"}]', []).length, 1);
  const lots = JSON.stringify({ items: Array.from({ length: 15 }, (_, i) => ({ what: `Hecho número ${i}`, kind: "hecho" })) });
  assert.equal(ai.parseExtractionReply(lots, []).length, 10);
});

test("suggestTimelineWithAi con Claude: arma la llamada y devuelve borradores", async () => {
  let call = null;
  const fetchFn = async (url, init) => {
    call = { url, init, body: JSON.parse(init.body) };
    return { ok: true, status: 200, json: async () => ({ content: [{ type: "thinking", thinking: "…" }, { type: "text", text: '{"items":[{"date":"2026-08-03","what":"Me prestó su carro","kind":"favor","direction":"to_me","sourceMemoryId":"m1"}]}' }] }) };
  };
  const res = await ai.suggestTimelineWithAi({ entityName: "Lucas", sources, fetchFn, engine: { kind: "claude", label: "Claude Haiku", apiKey: "sk-test", model: ai.AI_SUGGEST_MODEL } });
  assert.equal(call.url, "https://api.anthropic.com/v1/messages");
  assert.equal(call.init.headers["x-api-key"], "sk-test");
  assert.equal(call.body.model, "claude-haiku-5-5");
  assert.match(call.body.messages[0].content, /\[id: m1\]/);
  assert.equal(res.engine, "Claude Haiku");
  assert.equal(res.sourceCount, 3);
  assert.deepEqual(res.items.map((i) => i.what), ["Me prestó su carro"]);
});

test("suggestTimelineWithAi: errores amigables y sin fuentes no llama a la IA", async () => {
  const engine = { kind: "claude", label: "Claude Haiku", apiKey: "sk-test", model: "claude-haiku-4-5" };
  await assert.rejects(
    ai.suggestTimelineWithAi({ entityName: "Lucas", sources, engine, fetchFn: async () => ({ ok: false, status: 401, json: async () => ({ error: { message: "invalid x-api-key" } }) }) }),
    /Claude rechazó la clave/,
  );
  await assert.rejects(
    ai.suggestTimelineWithAi({ entityName: "Lucas", sources, engine, fetchFn: async () => ({ ok: false, status: 500, json: async () => ({ error: { message: "boom" } }) }) }),
    /Claude no respondió bien \(error 500: boom\)/,
  );
  await assert.rejects(
    ai.suggestTimelineWithAi({ entityName: "Lucas", sources, engine, timeoutMs: 20, fetchFn: (_u, init) => new Promise((_r, rej) => init.signal.addEventListener("abort", () => { const e = new Error("aborted"); e.name = "AbortError"; rej(e); })) }),
    /tardó demasiado/,
  );
  let called = false;
  const empty = await ai.suggestTimelineWithAi({ entityName: "Lucas", sources: [], engine, fetchFn: async () => { called = true; } });
  assert.equal(called, false);
  assert.deepEqual(empty.items, []);
  // Sin ninguna IA configurada
  localStorage.clear();
  assert.equal(ai.resolveAiEngine(), null);
  assert.equal(ai.isAnyAiConfigured(), false);
  await assert.rejects(ai.suggestTimelineWithAi({ entityName: "Lucas", sources }), /configura Claude, Gemini u Ollama/);
});

test("Gemini y Ollama: misma respuesta, otro formato", async () => {
  const reply = '{"items":[{"what":"Fuimos al partido","kind":"hecho","sourceMemoryId":"dia_2026-06-20"}]}';
  let gUrl = "";
  const g = await ai.suggestTimelineWithAi({ entityName: "Lucas", sources, engine: { kind: "gemini", label: "Gemini", apiKey: "g-key", model: "gemini-2.5-flash" },
    fetchFn: async (url) => { gUrl = url; return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: reply }] } }] }) }; } });
  assert.match(gUrl, /gemini-2\.5-flash:generateContent\?key=g-key/);
  assert.equal(g.items[0].sourceMemoryId, "dia_2026-06-20");
  let oInit = null;
  const o = await ai.suggestTimelineWithAi({ entityName: "Lucas", sources, engine: { kind: "ollama", label: "Ollama", apiKey: "o-key", model: "gemma4:31b", baseUrl: "https://ollama.com" },
    fetchFn: async (url, init) => { oInit = { url, ...init }; return { ok: true, json: async () => ({ message: { content: reply } }) }; } });
  assert.equal(oInit.url, "https://ollama.com/api/chat");
  assert.equal(oInit.headers.Authorization, "Bearer o-key");
  assert.equal(o.items.length, 1);
});

test("guardar con fecha aproximada y atajos de Hablar con Carl", () => {
  localStorage.clear();
  const e = log.addLogEntry({ entity: { type: "cosa", name: "Don Julio" }, what: "Me fió el pan", date: "2026-08-01", dateApprox: true, kind: "favor" }, { today: "2026-12-04" });
  assert.equal(e.date, "2026-08-01");
  assert.equal(e.dateApprox, true);
  const exact = log.addLogEntry({ entity: { type: "cosa", name: "Don Julio" }, what: "Me regaló un pan", date: "2026-08-02", kind: "hecho" }, { today: "2026-12-04" });
  assert.equal(exact.dateApprox, undefined);

  const two = talkStarters("Lucas", false);
  assert.deepEqual(two.map((c) => c.label), ["Resumen objetivo", "Preparar conversación"]);
  assert.equal(two[0].text, "Hazme un resumen objetivo de lo que ha pasado con Lucas separando hechos de interpretaciones.");
  assert.equal(two[1].text, "Ayúdame a preparar una conversación con Lucas teniendo en cuenta nuestro historial.");
  const three = talkStarters("Lucas", true);
  assert.equal(three[2].text, "Revisemos lo que tengo abierto con Lucas para ver qué sigue vigente.");
});
