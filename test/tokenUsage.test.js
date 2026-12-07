/**
 * tokenUsage.test.js — 🔢 Conteo de tokens y costo: precios, caché, resumen por mensaje y por día.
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

const tu = await import("../src/services/tokenUsage.js");
const ui = await import("../src/chat/tokenUsage-ui.js");

const TODAY = "2026-12-07";

test("costo con caché: Opus 5.5 y Haiku 4.5; modelo desconocido sin costo", () => {
  const u = tu.normalizeUsage({ input_tokens: 2700, cache_read_input_tokens: 3600, cache_creation_input_tokens: 0, output_tokens: 123 });
  assert.equal(tu.inputTotal(u), 6300);
  // 2700×4 + 3600×0.2 + 123×20 = 10800 + 720 + 2460 = 13980 / 1e6
  assert.ok(Math.abs(tu.costOf(u, "claude-opus-5-5") - 0.01398) < 1e-9);
  // Escribir en caché cuesta 1,25× la entrada
  const w = tu.normalizeUsage({ input_tokens: 0, cache_creation_input_tokens: 1000, output_tokens: 0 });
  assert.ok(Math.abs(tu.costOf(w, "claude-haiku-4-5") - 0.00125) < 1e-12);
  assert.equal(tu.priceOf("claude-opus-5-5[1m]").in, 4);
  assert.equal(tu.costOf(u, "gemini-2.5-flash"), null);
  // Gemini y Ollama: se cuentan tokens igual
  assert.deepEqual(tu.normalizeUsage({ promptTokenCount: 900, candidatesTokenCount: 80 }), { input: 900, cacheRead: 0, cacheWrite: 0, output: 80 });
});

test("un mensaje junta recepcionista + Carl + búsqueda; el día suma por función", () => {
  localStorage.clear();
  const t = tu.startUsageTurn();
  tu.recordUsage({ kind: "receptionist", model: "claude-haiku-4-5", usage: { input_tokens: 582, output_tokens: 61 }, today: TODAY });
  tu.recordUsage({ kind: "chat", model: "claude-opus-5-5", usage: { input_tokens: 2700, cache_read_input_tokens: 3600, output_tokens: 90 }, today: TODAY });
  tu.recordUsage({ kind: "chat", model: "claude-opus-5-5", usage: { input_tokens: 400, cache_read_input_tokens: 6300, output_tokens: 33 }, today: TODAY });
  const s = tu.endUsageTurn(t);
  // Lo que pasa después del mensaje ya no entra en él
  tu.recordUsage({ kind: "story", model: "claude-haiku-5-5", usage: { input_tokens: 1100, output_tokens: 150 }, today: TODAY });
  assert.equal(s.calls, 3);
  assert.equal(s.parts.length, 2);
  assert.equal(tu.inputTotal(s), 582 + 6300 + 6700);
  const html = ui.renderUsageLine({ usage: s });
  assert.match(html, /🔢 <b>13\.6k<\/b> entrada · <span class="ncTkCa">9\.9k caché<\/span> · <b>184<\/b> salida · <b>\$0\.\d{3}<\/b> · 3 llamadas/);
  assert.match(html, /🔎 Búsquedas en tu memoria<\/span><span>1</);
  const d = tu.dayUsage(TODAY);
  assert.equal(d.calls, 4);
  assert.equal(d.kinds.chat.calls, 2);
  assert.equal(d.kinds.story.calls, 1);
  assert.ok(d.usd > 0);
  assert.equal(ui.renderUsageLine({}), "");
});

test("formato corto de tokens y dólares", () => {
  assert.equal(tu.fmtTokens(184), "184");
  assert.equal(tu.fmtTokens(6420), "6.4k");
  assert.equal(tu.fmtTokens(412000), "412k");
  assert.equal(tu.fmtUsd(0.01398), "$0.014");
  assert.equal(tu.fmtUsd(1.236), "$1.24");
  assert.equal(tu.fmtUsd(0.0004), "<$0.001");
});
