/**
 * pullMark.test.js — Abrir la app solo baja lo nuevo; lo completo queda para casos concretos
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  sinceForPull,
  nextPullMark,
  restoreUrl,
  readPullMark,
  writePullMark,
  FULL_PULL_EVERY_MS,
  SINCE_MARGIN_MS,
} from "../src/services/pullMark.js";

const API = "https://memory-carl.vercel.app";
const NOW = Date.parse("2026-12-03T12:00:00Z");
const mark = { apiUrl: API, since: "2026-12-03T10:00:00.000Z", fullAt: NOW - 60_000 };

test("primera vez en el dispositivo: descarga completa", () => {
  assert.equal(sinceForPull(null, { apiUrl: API, now: NOW }), null);
});

test("con marca: pide desde la última descarga, con margen hacia atrás", () => {
  const since = sinceForPull(mark, { apiUrl: API, now: NOW });
  assert.equal(Date.parse(since), Date.parse(mark.since) - SINCE_MARGIN_MS);
  assert.equal(restoreUrl(API, since), `${API}/api/restore?since=${encodeURIComponent(since)}`);
});

test("a mano, con otro servidor o pasada una semana: completa", () => {
  assert.equal(sinceForPull(mark, { apiUrl: API, full: true, now: NOW }), null);
  assert.equal(sinceForPull(mark, { apiUrl: "https://otro.vercel.app", now: NOW }), null);
  assert.equal(sinceForPull({ ...mark, fullAt: NOW - FULL_PULL_EVERY_MS - 1 }, { apiUrl: API, now: NOW }), null);
  assert.equal(restoreUrl(API, null), `${API}/api/restore`);
});

test("la marca guarda la hora del servidor y solo renueva 'completa' cuando lo fue", () => {
  const inc = nextPullMark(mark, { apiUrl: API, serverTime: "2026-12-03T12:00:00.000Z", incremental: true, now: NOW });
  assert.deepEqual(inc, { apiUrl: API, since: "2026-12-03T12:00:00.000Z", fullAt: mark.fullAt });
  const full = nextPullMark(mark, { apiUrl: API, serverTime: "2026-12-03T12:00:00.000Z", incremental: false, now: NOW });
  assert.equal(full.fullAt, NOW);
});

test("servidor viejo (sin serverTime): no se guarda marca y sigue como antes", () => {
  assert.equal(nextPullMark(mark, { apiUrl: API, serverTime: undefined, incremental: false }), null);
});

test("leer y guardar la marca en localStorage", () => {
  const mem = new Map();
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
  assert.equal(readPullMark(storage), null);
  writePullMark(storage, mark);
  assert.deepEqual(readPullMark(storage), mark);
  mem.set("memorycarl_pull_mark_v1", "{roto");
  assert.equal(readPullMark(storage), null);
});

test("el servidor filtra por synced_at, ya no repite appState y limita el chat", () => {
  const src = readFileSync(new URL("../api/index.js", import.meta.url), "utf8");
  const restore = src.slice(src.indexOf("async function loadRestoreTables"), src.indexOf('app.get("/api/neurons"'));
  assert.ok(restore.includes('gte("synced_at", since)'));
  assert.ok(restore.includes("serverTime"));
  assert.ok(restore.includes("appState: null"));
  assert.ok(!restore.includes('from("app_state")'), "ya no se baja el blob viejo de app_state");
  assert.ok(restore.includes(".limit(RESTORE_CHAT_LIMIT)"));
  assert.ok(restore.includes("isMissingSyncedAt"), "sin la columna, responde con todo");
  assert.ok(restore.includes("serverTime: result.failedTables.length ? null : serverTime"), "si una tabla falla, no se avanza la marca");
});

test("la marca se guarda solo después de mezclar, y lo manual pide todo", () => {
  const db = readFileSync(new URL("../src/services/dbService.js", import.meta.url), "utf8");
  assert.ok(db.includes("pullFromSupabase({ isManual = false, full = isManual }"));
  const pull = db.slice(db.indexOf("export async function pullFromSupabase"), db.indexOf("function readLocalArray"));
  assert.ok(pull.lastIndexOf("writePullMark") > pull.lastIndexOf("mergeDaysFromCloud"));
});
