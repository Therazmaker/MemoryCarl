import assert from "node:assert";

// localStorage simulado ANTES de cargar los módulos (algunos usan Storage.prototype al importarse)
const memoryStorage = new Map();
global.Storage = class Storage {
  getItem(k) { return memoryStorage.has(k) ? memoryStorage.get(k) : null; }
  setItem(k, v) { memoryStorage.set(k, String(v)); }
  removeItem(k) { memoryStorage.delete(k); }
  clear() { memoryStorage.clear(); }
  key(i) { return [...memoryStorage.keys()][i] ?? null; }
  get length() { return memoryStorage.size; }
};
global.localStorage = new global.Storage();
global.window = global;

const { renderNowTab } = await import("../src/chat/neurochat-ui.js");
const { upsertLifeFact, getLifeFacts } = await import("../src/chat/lifeFacts.js");
const { upsertPerson } = await import("../src/chat/peopleDirectory.js");
const { addLogEntry } = await import("../src/chat/entityLog.js");
const { logUiState } = await import("../src/chat/entityLog-ui.js");

console.log("=== Corriendo pruebas de la pestaña 🧭 Ahora (neurochat-ui.js) ===");

localStorage.clear();

// Crear hechos de prueba (uno pendiente y uno activo)
upsertLifeFact({
  text: "¿Te quedaste sin empleo?",
  category: "trabajo",
  pendingConfirm: true,
  source: "model_proposed",
});

upsertLifeFact({
  text: "Vive en departamento propio",
  category: "vivienda",
  since: "2025-01-01",
  source: "user_said",
});

const html = renderNowTab();

assert.ok(html.includes("Tu momento"));
assert.ok(html.includes("Carl cree que"));
assert.ok(html.includes("¿Te quedaste sin empleo?"));
assert.ok(html.includes("Vive en departamento propio"));
assert.ok(html.includes("Sí, es así"));
assert.ok(html.includes("Línea de vida"));

// Una etapa terminada aparece en la línea de vida con su rango de fechas
upsertLifeFact({ text: "Vive con sus padres", category: "vivienda", since: "2024-01-01" });
const html2 = renderNowTab();
assert.ok(html2.includes("Vive con sus padres"));
assert.ok(html2.includes("Sigue vigente"));
assert.strictEqual(getLifeFacts({ status: "active" }).length, 1);

// Sub-vistas: Hoy por defecto, con las 4 opciones arriba
assert.ok(html.includes('data-now="subtab" data-id="today"'));
assert.ok(html.includes("ncNowPill--on") && /ncNowPill--on[^>]*data-id="today"/.test(html), "Hoy es la vista por defecto");
for (const label of ["Hoy", "Personas", "Radar", "Cronología"]) assert.ok(html.includes(label), label);
assert.ok(!html.includes("👥 Personas<"), "el directorio no va en Hoy");

// Con algo vencido: aviso en Hoy y contador en Radar
upsertPerson({ name: "Lucas", relation: "amigo", source: "user" });
addLogEntry({ entity: { name: "Lucas" }, date: "2026-10-01", what: "Prometió devolverme los S/ 200", kind: "promesa", direction: "to_me", reviewAt: "2026-10-31" });
addLogEntry({ entity: { name: "Lucas" }, date: "2026-11-01", what: "Me ayudó con la mudanza", kind: "favor", direction: "to_me" });
const html3 = renderNowTab();
assert.ok(html3.includes("pendiente") && html3.includes("Ver Radar"));
assert.ok(html3.includes("ncNowPillBadge--hot"));

// Ver la línea desde el chat cambia a Personas; Radar y Cronología se pintan
logUiState.openKey = null;
// Simular el cambio de sub-vista (lo hace el clic en la barra)
const mod = await import("../src/chat/neurochat-ui.js");
mod.setNowSubTabForTest?.("radar");
const radarHtml = renderNowTab();
assert.ok(radarHtml.includes("Vencidas") && radarHtml.includes("te prometió"), "Radar: vencidas y dirección");
assert.ok(radarHtml.includes('data-log="snooze"') && radarHtml.includes("✓ Cumplió"));
mod.setNowSubTabForTest?.("timeline");
const tlHtml = renderNowTab();
assert.ok(tlHtml.includes("ncTlSearch") && tlHtml.includes("Me ayudó con la mudanza") && tlHtml.includes("te hizo"));
mod.setNowSubTabForTest?.("people");
const peopleHtml = renderNowTab();
assert.ok(peopleHtml.includes("👥 Personas") && peopleHtml.includes("Otras líneas de tiempo"));
mod.setNowSubTabForTest?.("today");

console.log("✅ Pruebas de la pestaña 🧭 Ahora completadas correctamente.");
