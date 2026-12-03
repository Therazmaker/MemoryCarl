/**
 * syncTooLarge.test.js — Lo que no cabe en Vercel (4,5 MB) no se manda ni bloquea la cola
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { postJsonCompressed, MAX_SEND_BYTES } from "../src/services/syncTransfer.js";

globalThis.localStorage ??= { getItem: () => null, setItem: () => {}, removeItem: () => {} };

test("un cuerpo de más de 4,2 MB no se manda: error MC_TOO_LARGE con su tamaño", async () => {
  let calls = 0;
  const fetchFn = async () => { calls++; return { status: 200 }; };
  const big = JSON.stringify({ x: "a".repeat(MAX_SEND_BYTES + 10) });
  // Sin gzip en este entorno de prueba se mide el texto tal cual
  const saved = globalThis.CompressionStream;
  globalThis.CompressionStream = undefined;
  try {
    await assert.rejects(postJsonCompressed(fetchFn, "u", {}, big), (e) => e.code === "MC_TOO_LARGE" && e.bytes > MAX_SEND_BYTES);
    assert.equal(calls, 0, "no llega a mandarse");
    const res = await postJsonCompressed(fetchFn, "u", {}, JSON.stringify({ x: "pequeño" }));
    assert.equal(res.status, 200);
    assert.equal(calls, 1);
  } finally {
    globalThis.CompressionStream = saved;
  }
});

test("la cola parte el lote o aparta el elemento gigante en vez de atascarse", () => {
  const db = readFileSync(new URL("../src/services/dbService.js", import.meta.url), "utf8");
  const flush = db.slice(db.indexOf("export async function flushOfflineQueue"), db.indexOf("// 8. DESCARGA"));
  assert.ok(flush.includes('tableErr?.code === "MC_TOO_LARGE"'));
  assert.ok(flush.includes("batchCapByTable[targetTable] = Math.max(1, Math.floor(slice.length / 2))"));
  assert.ok(flush.includes("oversized.push("));
  assert.ok(flush.includes("Sigue guardado en el teléfono"));
  // Con avisos (apartado o tabla fallida) igual se programa el siguiente ciclo y el reintento
  const warn = flush.slice(flush.indexOf("if (failedTables.length || oversized.length)"));
  assert.ok(warn.indexOf("scheduleSync({ immediate: true, urgent })") < warn.indexOf("return saveSyncStatusObj"));
  assert.ok(warn.indexOf("paced(Object.entries(loadOfflineQueue().items || {}))") < warn.indexOf("return saveSyncStatusObj"));
});

test("el tamaño se mide en bytes UTF-8, no en caracteres", async () => {
  const { utf8Bytes } = await import("../src/services/syncTransfer.js");
  assert.equal(utf8Bytes("abc"), 3);
  assert.equal(utf8Bytes("ñ"), 2);
  assert.equal(utf8Bytes("😀"), 4);
});
