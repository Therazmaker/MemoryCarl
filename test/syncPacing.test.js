/**
 * syncPacing.test.js — Los módulos no se reenvían con cada cambio y los fallos no se reintentan
 * con cada guardado
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  emptyPacing,
  splitQueue,
  noteModuleSent,
  noteFailure,
  noteSuccess,
  clearFailures,
  MODULE_EVERY_MS,
  MODULE_EVERY_URGENT_MS,
  BACKOFF_FIRST_MS,
  BACKOFF_MAX_MS,
} from "../src/services/syncPacing.js";

const NOW = 1_000_000_000;
const mod = (id) => [`app_modules:${id}`, { t: "app_modules", id, op: "u" }];
const row = (t, id) => [`${t}:${id}`, { t, id, op: "u" }];

test("un módulo recién subido espera 5 min (1 min si la app se va a segundo plano)", () => {
  const p = noteModuleSent(emptyPacing(), "neurochat_now", NOW);
  const q = [mod("neurochat_now"), mod("shopping"), row("finance_ledger", "m1")];
  const r = splitQueue(q, p, { now: NOW + 1000 });
  assert.deepEqual(r.ready.map(([k]) => k), ["app_modules:shopping", "finance_ledger:m1"]);
  assert.equal(r.waiting, 1);
  assert.equal(r.nextAt, NOW + MODULE_EVERY_MS);
  assert.equal(splitQueue(q, p, { now: NOW + MODULE_EVERY_MS }).ready.length, 3);
  assert.equal(splitQueue(q, p, { now: NOW + MODULE_EVERY_URGENT_MS, urgent: true }).ready.length, 3);
});

test("a mano o 'subir todo' sale todo al momento", () => {
  let p = noteModuleSent(emptyPacing(), "tdha", NOW);
  p = noteFailure(p, "app_modules", NOW);
  const q = [mod("tdha")];
  assert.equal(splitQueue(q, p, { now: NOW + 1, bypass: true }).ready.length, 1);
});

test("una tabla que falla espera cada vez más, con tope de 30 min", () => {
  const p = emptyPacing();
  noteFailure(p, "app_modules", NOW);
  assert.equal(p.fails.app_modules.until, NOW + BACKOFF_FIRST_MS);
  noteFailure(p, "app_modules", NOW);
  assert.equal(p.fails.app_modules.until, NOW + 2 * BACKOFF_FIRST_MS);
  for (let i = 0; i < 20; i++) noteFailure(p, "app_modules", NOW);
  assert.equal(p.fails.app_modules.until, NOW + BACKOFF_MAX_MS);
  // Solo esa tabla espera: lo demás sigue saliendo
  const r = splitQueue([mod("shopping"), row("neurons", "n1")], p, { now: NOW + 1 });
  assert.deepEqual(r.ready.map(([k]) => k), ["neurons:n1"]);
});

test("un fallo general (sin internet, clave mala) frena todo; salir bien o volver internet lo libera", () => {
  const p = noteFailure(emptyPacing(), undefined, NOW);
  assert.equal(splitQueue([row("neurons", "n1")], p, { now: NOW + 1 }).ready.length, 0);
  noteSuccess(p, "neurons");
  assert.equal(splitQueue([row("neurons", "n1")], p, { now: NOW + 1 }).ready.length, 1);
  noteFailure(p, "days", NOW);
  clearFailures(p);
  assert.deepEqual(p.fails, {});
});

test("el ciclo de subida usa el ritmo y lo manual se lo salta", async () => {
  const { readFileSync } = await import("node:fs");
  const db = readFileSync(new URL("../src/services/dbService.js", import.meta.url), "utf8");
  const flush = db.slice(db.indexOf("export async function flushOfflineQueue"), db.indexOf("// 8. DESCARGA"));
  assert.ok(flush.includes("const bypass = isManual || forceAll;"));
  assert.ok(flush.includes("entries = paced(entries);"));
  assert.ok(flush.includes("noteFailure(pacing, targetTable);"));
  assert.ok(flush.includes("noteModuleSent(pacing, it.id)"));
  // Los botones de NeuroChat ("Sincronizar ahora" y los que pasan true) se saltan el ritmo
  const ui = readFileSync(new URL("../src/chat/neurochat-ui.js", import.meta.url), "utf8");
  const btn = ui.slice(ui.indexOf('querySelector("#btnSyncSupabase")'), ui.indexOf('querySelector("#btnSyncSupabase")') + 500);
  assert.ok(btn.includes("await pushNeurochatNow()"));
  assert.ok(ui.includes("(isManual ? pushNeurochatNow() : schedulePush())"));
});
