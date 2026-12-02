/**
 * syncTransfer.test.js — Subir comprimido a /api/sync, con respaldo sin comprimir
 */
import test from "node:test";
import assert from "node:assert/strict";
import zlib from "node:zlib";

const store = {};
globalThis.localStorage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } };
const { postJsonCompressed, uploadStatsToday, fmtBytes } = await import("../src/services/syncTransfer.js");

const big = JSON.stringify({ tableUpserts: { app_modules: [{ id: "shopping", payload: { products: Array.from({ length: 500 }, (_, i) => ({ id: "p" + i, name: "Producto " + i, price: 4.25 })) } }] } });

test("sube comprimido y el servidor recibe lo mismo", async () => {
  for (const k of Object.keys(store)) delete store[k];
  const calls = [];
  const fetchFn = async (url, opts) => { calls.push(opts); return { status: 200, ok: true }; };
  await postJsonCompressed(fetchFn, "https://api.test/api/sync", { "Content-Type": "application/json" }, big, { what: "módulo shopping" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].headers["Content-Encoding"], "gzip");
  assert.equal(zlib.gunzipSync(Buffer.from(calls[0].body)).toString(), big);
  const st = uploadStatsToday();
  assert.equal(st.raw, big.length);
  assert.ok(st.sent < big.length / 4, `${st.sent} vs ${big.length}`);
  assert.equal(st.top[0][0], "módulo shopping");
});

test("si el servidor rechaza lo comprimido, reintenta sin comprimir y apaga gzip unos días", async () => {
  for (const k of Object.keys(store)) delete store[k];
  const calls = [];
  const fetchFn = async (url, opts) => { calls.push(opts); return { status: opts.headers["Content-Encoding"] ? 400 : 200, ok: !opts.headers["Content-Encoding"] }; };
  const res = await postJsonCompressed(fetchFn, "u", { "Content-Type": "application/json" }, big);
  assert.equal(res.status, 200);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].body, big);
  // La siguiente ya va directo sin comprimir
  await postJsonCompressed(fetchFn, "u", { "Content-Type": "application/json" }, big);
  assert.equal(calls.length, 3);
  assert.equal(calls[2].headers["Content-Encoding"], undefined);
});

test("cosas chicas no se comprimen; un 401 no apaga gzip", async () => {
  for (const k of Object.keys(store)) delete store[k];
  const calls = [];
  await postJsonCompressed(async (u, o) => { calls.push(o); return { status: 200 }; }, "u", {}, '{"a":1}');
  assert.equal(calls[0].body, '{"a":1}');
  const calls2 = [];
  await postJsonCompressed(async (u, o) => { calls2.push(o); return { status: 401 }; }, "u", {}, big);
  assert.equal(calls2.length, 1, "un 401 no se reintenta (es la clave, no el formato)");
  assert.equal(fmtBytes(2048), "2 KB");
});

test("un 500 con lo comprimido: prueba sin comprimir; solo apaga gzip si así sí entra", async () => {
  for (const k of Object.keys(store)) delete store[k];
  // El servidor está caído para todo: no apaga gzip
  let calls = [];
  await postJsonCompressed(async (u, o) => { calls.push(o); return { status: 503 }; }, "u", {}, big);
  assert.equal(calls.length, 2);
  calls = [];
  await postJsonCompressed(async (u, o) => { calls.push(o); return { status: 200 }; }, "u", {}, big);
  assert.equal(calls[0].headers["Content-Encoding"], "gzip", "sigue comprimiendo");
  // Solo falla lo comprimido: apaga gzip
  calls = [];
  await postJsonCompressed(async (u, o) => { calls.push(o); return { status: o.headers["Content-Encoding"] ? 500 : 200 }; }, "u", {}, big);
  calls = [];
  await postJsonCompressed(async (u, o) => { calls.push(o); return { status: 200 }; }, "u", {}, big);
  assert.equal(calls[0].headers["Content-Encoding"], undefined, "ya no comprime");
});
