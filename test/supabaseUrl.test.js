/**
 * supabaseUrl.test.js — La URL de Supabase pegada con /rest/v1 o desde el panel igual funciona
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const { normalizeSupabaseUrl: n } = createRequire(import.meta.url)("../api/src/services/supabaseUrl.js");

test("se queda solo con https://<proyecto>.supabase.co", () => {
  for (const x of ["https://abc.supabase.co", "https://abc.supabase.co/", "https://abc.supabase.co/rest/v1/", ' "https://abc.supabase.co/rest/v1" ', "abc.supabase.co"]) {
    assert.equal(n(x), "https://abc.supabase.co", x);
  }
});

test("el enlace del panel se convierte en la URL del proyecto", () => {
  assert.equal(n("https://supabase.com/dashboard/project/abcxyz/settings/api"), "https://abcxyz.supabase.co");
});

test("vacío sigue vacío (servidor sin configurar)", () => {
  assert.equal(n(""), "");
  assert.equal(n(undefined), "");
});
