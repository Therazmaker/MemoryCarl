import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_GEMINI_MODEL, GEMINI_MODELS, resolveGeminiModel, geminiModelOptionsHtml, geminiThinkingConfig } from "../src/ai/geminiModels.js";

test("gemini models: el por defecto está en el catálogo", () => {
  assert.ok(GEMINI_MODELS.some(m => m.id === DEFAULT_GEMINI_MODEL));
});

test("gemini models: retirados y el antiguo por defecto pasan al nuevo", () => {
  for (const old of ["", null, "gemini-pro", "gemini-2.0-flash", "gemini-2.0-flash-lite", "gemini-2.5-flash", "gemini-3-pro-preview"]) {
    assert.equal(resolveGeminiModel(old), DEFAULT_GEMINI_MODEL, String(old));
  }
});

test("gemini models: respeta un modelo vigente elegido", () => {
  assert.equal(resolveGeminiModel("gemini-4-neon"), "gemini-4-neon");
  assert.equal(resolveGeminiModel("models/gemini-4-carbon"), "gemini-4-carbon");
  assert.equal(resolveGeminiModel("gemini-2.5-pro"), "gemini-2.5-pro");
});

test("gemini models: el selector marca el elegido y muestra uno fuera de lista", () => {
  assert.match(geminiModelOptionsHtml("gemini-4-neon"), /value="gemini-4-neon" selected/);
  assert.match(geminiModelOptionsHtml("gemini-2.5-pro"), /value="gemini-2\.5-pro" selected>gemini-2\.5-pro \(actual\)/);
});

test("gemini models: razonamiento según la familia", () => {
  assert.deepEqual(geminiThinkingConfig("gemini-2.5-pro"), { thinkingBudget: 2048 });
  assert.deepEqual(geminiThinkingConfig("gemini-4-hydrogen"), { thinkingLevel: "LOW" });
  assert.equal(geminiThinkingConfig("gemini-4-carbon"), undefined);
});
