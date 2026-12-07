/**
 * personStory.test.js — 📝 Contar algo: temas que se repiten (agrupar, contar, fusionar),
 * lectura de la IA (charla y chat pegado), guardado en la línea y 🧭 resolver con Carl.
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
const th = await import("../src/chat/personThemes.js");
const story = await import("../src/chat/personStory.js");
const ui = await import("../src/chat/personProfile-ui.js");
const sui = await import("../src/chat/personStory-ui.js");

const TODAY = "2026-12-07";
const dayBefore = (n) => { const d = new Date(Date.UTC(2026, 11, 7 - n)); return d.toISOString().slice(0, 10); };

test("los temas parecidos se juntan (plata = dinero) y los distintos no", () => {
  assert.equal(th.sameTheme("Dinero y responsabilidades", "la plata"), true);
  assert.equal(th.sameTheme("Dinero y responsabilidades", "Las responsabilidades"), true);
  assert.equal(th.sameTheme("Tareas de la casa", "la casa"), true);
  assert.equal(th.sameTheme("Dinero y responsabilidades", "Su familia"), false);
  assert.equal(th.guessThemeIcon("Dinero y responsabilidades"), "💰");
  assert.equal(th.guessThemeIcon("Tareas de la casa"), "🏠");
});

test("anotar con tema crea el tema una vez y lo reutiliza; cuenta 30 días y sugiere 🧭", () => {
  localStorage.clear();
  const f = dir.upsertPerson({ name: "Fergis", relation: "mi pareja", source: "user" });
  const e1 = log.addLogEntry({ entity: { personId: f.id }, kind: "conflicto", what: "Discutimos por el gasto del súper", date: dayBefore(15), theme: "Dinero y responsabilidades" }, { today: TODAY });
  const e2 = log.addLogEntry({ entity: { personId: f.id }, kind: "hecho", what: "Otra vez lo de la plata", date: dayBefore(5), theme: "la plata" }, { today: TODAY });
  const p = dir.loadPeople().find((x) => x.id === f.id);
  assert.equal(th.themesOf(p).length, 1);
  assert.equal(e1.themeId, e2.themeId);
  assert.equal(th.solveSuggestion(p, log.loadLog(), TODAY), null);
  log.addLogEntry({ entity: { personId: f.id }, kind: "promesa", what: "Hacer la lista de quién paga qué", date: TODAY, theme: "Dinero y responsabilidades" }, { today: TODAY });
  log.addLogEntry({ entity: { personId: f.id }, kind: "hecho", what: "Limpiamos juntos", date: dayBefore(40), theme: "Tareas de la casa" }, { today: TODAY });
  const p2 = dir.loadPeople().find((x) => x.id === f.id);
  const stats = th.themeStats(p2, log.loadLog(), TODAY);
  assert.equal(stats.length, 2);
  assert.equal(stats[0].theme.label, "Dinero y responsabilidades");
  assert.equal(stats[0].recent, 3);
  assert.equal(stats[0].open, 1);
  assert.equal(stats[1].recent, 0);
  const s = th.solveSuggestion(p2, log.loadLog(), TODAY);
  assert.equal(s.theme.id, e1.themeId);
  const brief = th.solveBrief(p2, s, TODAY);
  assert.match(brief, /Fergis: 💰 Dinero y responsabilidades\. Salió 3 veces en el último mes/);
  assert.match(brief, /Hacer la lista de quién paga qué \[sigue abierto\]/);
  // Carl ve los temas en su bloque de la línea de tiempo
  const block = log.buildEntityLogBlock("Fergis otra vez con lo mismo", { today: TODAY });
  assert.match(block, /Temas que se repiten con Fergis: 💰 Dinero y responsabilidades \(3 en 30 días/);
  assert.match(block, /\[tema: Dinero y responsabilidades\]/);
  // La ficha muestra los temas y la sugerencia
  const html = ui.renderPersonProfile(p2, { logList: log.loadLog(), today: TODAY });
  assert.match(html, /🔁 Temas que se repiten/);
  assert.match(html, /data-pp="theme-solve"/);
  assert.match(html, /data-pp="story-start"/);
});

test("Carl puede poner el tema en logEvent; un themeId que no es de la persona se ignora", () => {
  localStorage.clear();
  dir.upsertPerson({ name: "Fergis", source: "user" });
  const done = log.applyEntityLogActions([{ type: "logEvent", entity: { type: "person", name: "Fergis" }, event: { what: "Hablamos de quién paga la luz", kind: "conflicto", theme: "Dinero y responsabilidades" } }]);
  assert.equal(done.length, 1);
  const e = log.loadLog().find((x) => x.id === done[0].id);
  assert.ok(e.themeId);
  const bad = log.addLogEntry({ entity: { name: "Fergis" }, what: "Algo sin tema real", themeId: "th_inventado" });
  assert.equal(bad.themeId, undefined);
  log.updateLogEntry(e.id, { themeId: "" });
  assert.equal(log.loadLog().find((x) => x.id === e.id).themeId, undefined);
});

test("al fusionar personas los temas parecidos se juntan y los momentos siguen al tema", () => {
  localStorage.clear();
  const a = dir.upsertPerson({ name: "Fergis", source: "user" });
  const b = dir.upsertPerson({ name: "Fer", source: "user" });
  const ea = log.addLogEntry({ entity: { personId: a.id }, what: "Lo de la plata", theme: "Dinero y responsabilidades" });
  const eb = log.addLogEntry({ entity: { personId: b.id }, what: "Otra vez el dinero", theme: "El dinero" });
  log.addLogEntry({ entity: { personId: b.id }, what: "Su mamá vino", theme: "Su familia" });
  log.mergePersonInto(b.id, a.id);
  const p = dir.loadPeople().find((x) => x.id === a.id);
  assert.deepEqual(th.themesOf(p).map((t) => t.label).sort(), ["Dinero y responsabilidades", "Su familia"]);
  const moved = log.loadLog().find((x) => x.id === eb.id);
  assert.equal(moved.entityKey, `person:${a.id}`);
  assert.equal(moved.themeId, ea.themeId);
});

test("chat pegado: se recorta a lo último y se cuentan los mensajes", () => {
  const chat = [
    "[7/12/26, 19:02] Fergis: amor otra vez estamos igual con lo de la luz",
    "[7/12/26, 19:03] Fergis: siento que siempre me toca a mí",
    "[7/12/26, 19:10] Yo: no es así, el mes pasado pagué el internet",
    "7/12/26 19:21 - Fergis: ya, el domingo la hacemos",
  ].join("\n");
  const p = story.preparePaste(chat);
  assert.equal(p.messages, 4);
  assert.equal(p.clipped, false);
  const big = story.preparePaste(`${"[1/12/26, 10:00] Yo: hola\n".repeat(2000)}[7/12/26, 19:21] Fergis: fin`, { max: 500 });
  assert.equal(big.clipped, true);
  assert.ok(big.text.length <= 500);
  assert.match(big.text, /fin$/);
});

test("la respuesta de la IA se valida: tipos, fechas, temas y máx 4", () => {
  const raw = "```json\n" + JSON.stringify({
    say: "Leí 6 mensajes del 7 dic. Esto es lo que entendí:",
    quick: ["✅ Resuelto", "⏸ Sigue pendiente"],
    items: [
      { kind: "conflicto", what: "Volvió el tema de quién paga las cuentas", meaning: "Ella siente que le toca todo", date: "2026-12-07", theme: "Dinero y responsabilidades" },
      { kind: "promesa", what: "Hacer el domingo una lista de quién paga qué", date: "2026-12-30", reviewAt: "2026-12-13", direction: "mutual", theme: "Dinero y responsabilidades" },
      { kind: "raro", what: "ok", date: "x" },
      { kind: "hecho", what: "Volvió el tema de quién paga las cuentas" },
    ],
  }) + "\n```";
  const r = story.parseStoryReply(raw, { today: TODAY });
  assert.equal(r.items.length, 2);
  assert.equal(r.items[1].date, TODAY);         // no futura
  assert.equal(r.items[1].reviewAt, "2026-12-13"); // revisar sí puede ser futura
  assert.equal(r.items[1].direction, "mutual");
  assert.deepEqual(r.quick, ["✅ Resuelto", "⏸ Sigue pendiente"]);
  // Lo que el usuario quitó o cambió de tema se respeta al actualizar
  const merged = story.mergeStoryItems([{ ...r.items[0], off: true }, { ...r.items[1], theme: "Tareas de la casa", themeManual: true }], r.items);
  assert.equal(merged[0].off, true);
  assert.equal(merged[1].theme, "Tareas de la casa");
  const prompt = story.buildStoryPrompt({ person: { name: "Fergis", relation: "mi pareja" }, paste: "[7/12/26] Fergis: hola", today: TODAY });
  assert.match(prompt, /CHAT PEGADO/);
  assert.match(prompt, /Leí 6 mensajes/);
});

test("Contar algo de punta a punta (IA simulada): charla, propuestas, tema y guardado", async () => {
  localStorage.clear();
  localStorage.setItem("memorycarl_neurochat_settings", JSON.stringify({ claudeApiKey: "sk-ant-api03-testkey-123456789" }));
  const f = dir.upsertPerson({ name: "Fergis", relation: "mi pareja", source: "user" });
  log.addLogEntry({ entity: { personId: f.id }, kind: "conflicto", what: "Discutimos por el gasto del súper", date: dayBefore(10), theme: "Dinero y responsabilidades" });
  log.addLogEntry({ entity: { personId: f.id }, kind: "hecho", what: "Otra vez lo de pagar el alquiler", date: dayBefore(3), theme: "Dinero y responsabilidades" });
  const reply = { say: "Otra vez ese tema. ¿En qué quedó esta vez?", quick: ["✅ Resuelto", "⏸ Sigue pendiente"], items: [{ kind: "conflicto", what: "Me volvió a hablar de la plata y las responsabilidades", date: TODAY, theme: "la plata" }], done: false };
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push(JSON.parse(init.body));
    return { ok: true, status: 200, json: async () => ({ content: [{ type: "text", text: JSON.stringify(reply) }] }), text: async () => "" };
  };
  const wait = () => new Promise((r) => setTimeout(r, 0));
  let renders = 0;
  const rerender = () => { renders++; };
  assert.equal(sui.startStory(f.id), true);
  let html = sui.renderStory(dir.loadPeople().find((x) => x.id === f.id));
  assert.match(html, /¿Qué pasó con Fergis\? Cuéntamelo como te salga/);
  // Mandar un texto
  const root = { querySelector: (sel) => (sel === "#ncPpStoryInput" ? { value: "me volvió a hablar del tema de la plata" } : null) };
  sui.handleStoryClick({ dataset: { pp: "story-send" } }, { rerender, root });
  for (let i = 0; i < 5; i++) await wait();
  const st = ui.ppState.story;
  if (st.error) console.log("story error:", st.error);
  assert.equal(st.error, null);
  assert.equal(st.items.length, 1);
  html = sui.renderStory(dir.loadPeople().find((x) => x.id === f.id));
  assert.match(html, /🔁 3\.ª vez en 30 días/);
  assert.match(html, /Guardar 1 momento en la línea de Fergis/);
  assert.ok(calls.length >= 1);
  const sent = JSON.stringify(calls[0]);
  assert.match(sent, /Dinero y responsabilidades: 2 vez\/veces en total, 2 en los últimos 30 días/);
  // Cambiar el tema con un toque y guardar
  sui.handleStoryClick({ dataset: { pp: "story-theme-set", index: "0", label: "Dinero y responsabilidades", icon: "💰" } }, { rerender });
  sui.handleStoryClick({ dataset: { pp: "story-save" } }, { rerender });
  assert.equal(ui.ppState.story, null);
  const entries = log.entriesFor(`person:${f.id}`);
  assert.equal(entries.length, 3);
  const p = dir.loadPeople().find((x) => x.id === f.id);
  assert.equal(th.themesOf(p).length, 1);
  assert.equal(th.solveSuggestion(p, log.loadLog(), TODAY).recent, 3);
  // Cuenta como haber hablado hoy
  assert.equal(log.lastActivityByPerson()[f.id], TODAY);
});

test("el nombre de un tema no se ofrece como persona nueva", async () => {
  localStorage.clear();
  const f = dir.upsertPerson({ name: "Fergis", source: "user" });
  th.ensurePersonTheme(f.id, { label: "Dinero y responsabilidades" });
  const { computeMeetOffer } = await import("../src/chat/neurochat-ui.js");
  assert.equal(computeMeetOffer("Quiero resolver con Fergis: 💰 Dinero y responsabilidades"), null);
  assert.deepEqual(computeMeetOffer("hoy almorcé con Fernanda"), { name: "Fernanda", personId: null });
});
