/**
 * personProfile.test.js — Ficha de persona: ritmo de contacto, ✨ Hoy con tu gente,
 * 🧠 cuánto la conoce Carl y 🎙 la entrevista.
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
const log = await import("../src/chat/entityLog.js");
const pp = await import("../src/chat/personProfile.js");
const iv = await import("../src/chat/personInterview.js");
const ui = await import("../src/chat/personProfile-ui.js");

const TODAY = "2026-12-07";

test("ritmo por defecto según cercanía y estado de contacto", () => {
  localStorage.clear();
  const diego = dir.upsertPerson({ name: "Diego", closeness: 3, source: "user" });
  const ana = dir.upsertPerson({ name: "Ana", closeness: 2, source: "user" });
  const lejos = dir.upsertPerson({ name: "Rosa", closeness: 1, source: "user" });
  assert.equal(pp.cadenceOf(diego), 14);
  assert.equal(pp.cadenceOf(ana), 30);
  assert.equal(pp.cadenceOf(lejos), 0);

  log.addLogEntry({ entity: { name: "Diego" }, date: "2026-10-27", what: "Fuimos al cine" }, { today: TODAY });
  log.addLogEntry({ entity: { name: "Ana" }, date: "2026-11-15", what: "Almorzamos" }, { today: TODAY });
  const act = log.lastActivityByPerson();
  const sd = pp.contactStatus(diego, act, TODAY);
  assert.equal(sd.days, 41);
  assert.equal(sd.level, "bad");
  assert.equal(sd.label, "💤 41 d");
  assert.equal(pp.contactStatus(ana, act, TODAY).level, "warn");
  assert.equal(pp.contactStatus(lejos, act, TODAY).level, "none");
  assert.equal(pp.contactStatus(lejos, act, TODAY).label, "sin registro");
});

test("✅ Hablé hoy anota en su línea, guarda el ritmo y se puede deshacer", () => {
  localStorage.clear();
  const diego = dir.upsertPerson({ name: "Diego", closeness: 3, source: "user" });
  const e = pp.logContact(diego.id, { channel: "llamada", note: "lo de su papá", cadenceDays: 7, today: TODAY });
  assert.equal(e.what, "Hablamos por llamada: lo de su papá");
  assert.equal(e.date, TODAY);
  const fresh = dir.findPerson("Diego");
  assert.equal(fresh.cadenceDays, 7);
  assert.equal(pp.contactStatus(fresh, log.lastActivityByPerson(), TODAY).label, "hoy");
  pp.undoContact(e.id);
  assert.equal(log.entriesFor(`person:${diego.id}`).length, 0);
  pp.setCadence(diego.id, null);
  assert.equal(dir.findPerson("Diego").cadenceDays, undefined);
});

test("✨ Hoy con tu gente: fechas con ideas, vencidos, gente que espera y deudas", () => {
  localStorage.clear();
  const mama = dir.upsertPerson({ name: "Mamá", closeness: 3, keyDates: [{ label: "Cumpleaños", date: "12-10" }], source: "user" });
  pp.addLike(mama.id, "libro de cocina");
  const diego = dir.upsertPerson({ name: "Diego", closeness: 3, source: "user" });
  dir.upsertPerson({ name: "Ana", closeness: 2, source: "user" });
  dir.upsertPerson({ name: "Luis", source: "user" });
  log.addLogEntry({ entity: { name: "Diego" }, date: "2026-10-27", what: "Fuimos al cine" }, { today: TODAY });
  log.addLogEntry({ entity: { name: "Ana" }, date: "2026-11-20", what: "Le paso el CV revisado", kind: "promesa", reviewAt: "2026-12-01" }, { today: TODAY });
  const debtFn = (p) => (p.name === "Luis" ? { balance: 50, label: "te debe S/ 50.00", openedAt: "2026-11-16" } : null);
  const items = pp.peopleAttention({ today: TODAY, debtFn });
  assert.deepEqual(items.map((i) => i.kind), ["date", "due", "cadence", "debt"]);
  assert.match(items[0].title, /cumple en 3 días/);
  assert.equal(items[0].sub, "Ideas: libro de cocina");
  assert.equal(items[2].personId, diego.id);
  assert.match(items[2].title, /41 días sin noticias/);
  assert.match(items[3].sub, /3 semanas/);
  const html = ui.renderAttentionCard({ today: TODAY });
  assert.ok(html.includes("Hoy con tu gente") && html.includes('data-pp="contact-open"'));
});

test("🧠 cuánto lo conoce Carl, por capas", () => {
  localStorage.clear();
  const p = dir.upsertPerson({ name: "Diego", source: "user" });
  let k = pp.knowledgeOf(p, []);
  assert.equal(k.total, 0);
  assert.equal(k.next, "basico");
  const full = { ...p, relation: "mejor amigo", circle: "amigos", closeness: 3, keyDates: [{ label: "Cumpleaños", date: "02-14" }] };
  k = pp.knowledgeOf(full, []);
  assert.equal(k.layers.basico.state, "done");
  assert.equal(k.next, "historia");
  assert.equal(k.total, 25);
});

test("lo anotado en la entrevista se aplica y se guarda (con 👀 en su línea)", () => {
  localStorage.clear();
  const p = dir.upsertPerson({ name: "Diego", source: "user" });
  const findings = [
    { type: "relation", text: "mejor amigo desde el colegio" },
    { type: "circle", value: "amigos", text: "Amigos" },
    { type: "closeness", value: 3, text: "núcleo" },
    { type: "alias", value: "Dieguito", text: "Le dice Dieguito" },
    { type: "date", label: "Cumpleaños", date: "02-14", text: "Cumple el 14 feb" },
    { type: "like", text: "ciclismo los domingos" },
    { type: "fact", layer: "historia", text: "Se conocieron en 3ro, castigados juntos" },
    { type: "fact", layer: "cuidado", text: "Cuando está mal, escucharlo sin consejos" },
    { type: "vigilar", text: "Estrés por el trabajo nuevo" },
    { type: "like", text: "Pearl Jam", off: true },
  ];
  const res = pp.saveInterviewFindings(p.id, findings, { layer: "basico", answers: 5, today: TODAY });
  const d = dir.findPerson("Diego");
  assert.equal(d.relation, "mejor amigo desde el colegio");
  assert.equal(d.circle, "amigos");
  assert.equal(d.closeness, 3);
  assert.deepEqual(d.aliases, ["Dieguito"]);
  assert.equal(d.keyDates[0].date, "02-14");
  assert.deepEqual(d.likes, ["ciclismo los domingos"]);
  assert.equal(d.facts.length, 2);
  assert.equal(d.interviews.length, 1);
  assert.equal(res.logEntries.length, 1);
  assert.equal(res.logEntries[0].kind, "vigilar");
  // Carl lo tiene presente cuando se nombra a Diego
  const block = dir.buildPeopleBlock("hoy vi a Diego");
  assert.ok(block.includes("Lo que sabes de Diego") && block.includes("castigados juntos"));
  assert.ok(block.includes("le gusta: ciclismo"));
  // La ficha lo muestra
  const html = ui.renderPersonProfile(d, { logList: log.loadLog(), today: TODAY });
  for (const t of ["Lo que Carl sabe", "Le gusta / ideas de regalo", "✅ Hablé hoy", "Carl conoce a Diego", "Seguir conociendo a Diego"]) assert.ok(html.includes(t), t);
});

test("la respuesta de la IA se valida (tipos, fechas, círculos)", () => {
  const raw = '```json\n{"say":"¿Cómo se conocieron?","quick":["🏫 En el cole","💼 Trabajo"],"found":[{"type":"date","label":"Cumpleaños","date":"02-30x","text":"mal"},{"type":"circle","value":"Amigos"},{"type":"circle","value":"vecinos"},{"type":"fact","layer":"raro","text":"Le encanta el café"},{"type":"inventado","text":"x"},{"type":"closeness","value":"3"}]}\n```';
  const r = iv.parseInterviewReply(raw);
  assert.equal(r.say, "¿Cómo se conocieron?");
  assert.deepEqual(r.quick, ["🏫 En el cole", "💼 Trabajo"]);
  assert.deepEqual(r.found.map((f) => f.type), ["circle", "fact", "closeness"]);
  assert.equal(r.found[0].value, "amigos");
  assert.equal(r.found[1].layer, "historia");
  assert.equal(r.found[2].value, 3);
  assert.deepEqual(iv.parseInterviewReply("no es json").found, []);
});

test("el prompt de la entrevista no repite lo que ya sabe y cierra con una idea", () => {
  const person = { id: "x", name: "Diego", relation: "mejor amigo", likes: ["café"], facts: [{ layer: "historia", text: "Se conocieron en el cole" }] };
  const first = iv.buildInterviewPrompt({ person, layer: "importa", turns: [] });
  assert.ok(first.includes("Qué le importa") && first.includes("Le gusta: café") && first.includes("Se conocieron en el cole"));
  assert.ok(first.includes("PRIMERA pregunta"));
  const last = iv.buildInterviewPrompt({ person, layer: "importa", turns: [{ role: "carl", text: "¿Qué le regalarías?" }, { role: "me", text: "Un libro" }], final: true });
  assert.ok(last.includes("NO hagas otra pregunta") && last.includes('"idea"'));
  assert.ok(last.includes("USUARIO: Un libro"));
});

test("entrevista completa con una IA simulada", async () => {
  localStorage.clear();
  const p = dir.upsertPerson({ name: "Fernanda", source: "user" });
  let calls = 0;
  const fetchFn = async (_url, opts) => {
    calls++;
    const body = JSON.parse(opts.body);
    const prompt = body.messages[0].content;
    const final = prompt.includes("NO hagas otra pregunta");
    const reply = final
      ? { say: "¡Gracias!", found: [{ type: "like", text: "plantas" }], idea: "Regálale una suculenta." }
      : { say: `Pregunta ${calls}`, quick: [], found: prompt.includes("USUARIO:") ? [{ type: "fact", layer: "basico", text: `Dato ${calls}` }] : [] };
    return { ok: true, json: async () => ({ content: [{ type: "text", text: JSON.stringify(reply) }] }) };
  };
  const engine = { kind: "claude", label: "test", apiKey: "x", model: "claude-test" };
  const turns = [];
  let r = await iv.askInterview({ person: p, layer: "basico", turns, fetchFn, engine });
  turns.push({ role: "carl", text: r.say });
  for (let i = 0; i < iv.QUESTIONS_PER_SESSION; i++) {
    turns.push({ role: "me", text: `respuesta ${i}` });
    const final = i === iv.QUESTIONS_PER_SESSION - 1;
    r = await iv.askInterview({ person: p, layer: "basico", turns, final, fetchFn, engine });
    turns.push({ role: "carl", text: r.say });
    if (final) {
      assert.equal(r.idea, "Regálale una suculenta.");
      assert.equal(r.found[0].type, "like");
    } else assert.equal(r.found[0].text, `Dato ${calls}`);
  }
  assert.equal(calls, 6);
});

test("la fila de la lista lleva avatar, estado y abre la ficha", () => {
  localStorage.clear();
  const p = dir.upsertPerson({ name: "Valeria Ríos", relation: "mi pareja", circle: "pareja", closeness: 3, source: "user" });
  log.addLogEntry({ entity: { name: "Valeria Ríos" }, date: TODAY, what: "Cenamos" }, { today: TODAY });
  const list = log.loadLog();
  const html = ui.renderPersonListRow(p, { ...ui.listContext([p], list, TODAY) });
  assert.ok(html.includes(">VR<") && html.includes('data-pp="open"') && html.includes(">hoy<"));
  assert.equal(ui.initials("diego"), "DI");
});

test("🆕 el chat ofrece conocer a alguien nuevo (y no insiste si dices que no)", async () => {
  localStorage.clear();
  const { computeMeetOffer } = await import("../src/chat/neurochat-ui.js");
  dir.upsertPerson({ name: "Diego", source: "user" });
  assert.deepEqual(computeMeetOffer("hoy almorcé con Fernanda y Diego"), { name: "Fernanda", personId: null });
  assert.equal(computeMeetOffer("hoy vi a Diego"), null);
  // Carl la anotó durante la respuesta: se ofrece igual, ya con su id
  const before = dir.loadPeople();
  const f = dir.upsertPerson({ name: "Fernanda", source: "carl" });
  assert.equal(computeMeetOffer("hoy almorcé con Fernanda", before).personId, f.id);
  // Alguien que Carl anotó sin saber quién es: se ofrece también
  assert.equal(computeMeetOffer("hoy almorcé con Fernanda").personId, f.id);
  // Después de una entrevista ya no se ofrece
  pp.saveInterviewFindings(f.id, [{ type: "like", text: "plantas" }], { today: TODAY });
  assert.equal(computeMeetOffer("hoy almorcé con Fernanda"), null);
  localStorage.setItem("memorycarl_people_meet_dismissed_v1", JSON.stringify(["starbucks"]));
  assert.equal(computeMeetOffer("fui a un café y luego a Starbucks"), null);
});

test("🆕 a alguien registrado con apellido o adornos se le reconoce por su primer nombre", async () => {
  const { computeMeetOffer } = await import("../src/chat/neurochat-ui.js");
  for (const name of ["Fergis Huamán", "Fergis ❤️", "Fergis (esposa)"]) {
    localStorage.clear();
    const f = dir.upsertPerson({ name, relation: "pareja", source: "user" });
    assert.equal(computeMeetOffer("hoy hablé con Fergis de la plata"), null, name);
    const m = dir.findMentions("hoy hablé con Fergis");
    assert.deepEqual(m.known.map((p) => p.id), [f.id], name);
    assert.deepEqual(m.unknown, [], name);
    assert.deepEqual(m.lookalikes, [], name);
    assert.equal(dir.findPerson("Fergis")?.id, f.id, name);
    assert.doesNotMatch(dir.buildPeopleBlock("hoy hablé con Fergis"), /NO es/, name);
    // Carl anota "Fergis": no crea otra persona
    assert.equal(dir.upsertPerson({ name: "Fergis", source: "carl" }).id, f.id, name);
    assert.equal(dir.loadPeople().length, 1, name);
  }
  // Si dos personas comparten primer nombre no se adivina, pero tampoco se trata como desconocida
  localStorage.clear();
  dir.upsertPerson({ name: "Juan Pérez", source: "user" });
  dir.upsertPerson({ name: "Juan Ríos", source: "user" });
  assert.equal(dir.findPerson("Juan"), null);
  assert.deepEqual(dir.findMentions("ayer vi a Juan").unknown, []);
  assert.equal(computeMeetOffer("ayer vi a Juan"), null);
  // Otro apellido sí es otra persona
  assert.equal(dir.findPerson("Juan López"), null);
});
