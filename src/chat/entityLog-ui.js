/**
 * entityLog-ui.js — Línea de tiempo de cada persona o cosa en la pestaña Ahora
 * MemoryCarl / NeuroChat
 *
 * - En cada persona: botón "📜 Línea" que abre su bitácora (lo abierto arriba).
 * - Sección "Otras líneas de tiempo" para proyectos, empresas, lugares…
 * - Formulario para anotar, cerrar lo vigilado (pasó / no pasó) y sumar memorias viejas.
 */

import {
  LOG_KINDS,
  ENTITY_TYPES,
  isOpenEntry,
  loadLog,
  entriesFor,
  entityKeyOf,
  listOtherEntities,
  addLogEntry,
  closeLogEntry,
  reopenLogEntry,
  deleteLogEntry,
  updateLogEntry,
  renameEntity,
  agoLabel,
  suggestFromMemories,
  memorySourceKind,
  snoozeLogEntry,
  listOpenEntries,
  calibrationStats,
  calibrationEvidence,
  buildGlobalTimeline,
  directionLabel,
  reviewStatus,
  addDaysStr,
  convertThingToPerson,
} from "./entityLog.js";
import { loadPeople, closenessOf } from "./peopleDirectory.js";
import { themeById } from "./personThemes.js";
import { suggestTimelineWithAi, resolveAiEngine, NO_AI_MESSAGE } from "./entityLogAi.js";
import { formatShortDate } from "./lifeFacts.js";
import { todayLocalStr } from "./lifeDates.js";

/** Estado de la UI de bitácoras (qué línea está abierta, formularios). */
export const logUiState = {
  openKey: null,       // entityKey de la línea abierta
  composerKey: null,   // entityKey con el formulario "anotar" abierto ("new-thing" = cosa nueva)
  suggestKey: null,    // entityKey que muestra memorias sugeridas
  closingId: null,     // entrada abierta que se está cerrando
  editingId: null,     // entrada que se está editando
  renameKey: null,     // cosa (no persona) a la que se le cambia el nombre
  prefill: null,       // { key, what, date, sourceMemoryId } para abrir "anotar" ya lleno desde una memoria
  gotoPeople: false,   // pedido para que Ahora cambie a la sub-vista Personas (lo lee neurochat-ui)
  tlKind: "",          // Cronología: filtro por tipo
  tlQuery: "",         // Cronología: búsqueda
  tlLimit: 40,         // Cronología: cuántas se muestran
  ai: null,            // ✨ Sugerir hitos: { key, status: "loading"|"ready"|"error", drafts, error, engine, counts, skipped, token }
  talkRequest: null,   // 💬 Hablar con Carl: { key, name, hasOpen } (lo lee neurochat-ui y lo limpia)
};

const DIRECTION_KINDS = ["favor", "promesa"];
const OPEN_KINDS = Object.keys(LOG_KINDS).filter((k) => LOG_KINDS[k].open);

const SOURCE_BADGE = { diario: "📓 Diario", dia: "📅 Día", memoria: "🧠 Memoria" };
const isoDate = (d) => (/^\d{4}-\d{2}-\d{2}/.test(String(d || "")) ? String(d).slice(0, 10) : "");

function esc(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

const kindMeta = (k) => LOG_KINDS[k] || LOG_KINDS.hecho;

function kindOptions(selected = "hecho") {
  return Object.entries(LOG_KINDS)
    .map(([k, m]) => `<option value="${k}" ${k === selected ? "selected" : ""}>${m.icon} ${esc(m.label)}</option>`)
    .join("");
}

function typeOptions(selected = "proyecto") {
  return Object.entries(ENTITY_TYPES)
    .filter(([k]) => k !== "person")
    .map(([k, m]) => `<option value="${k}" ${k === selected ? "selected" : ""}>${m.icon} ${esc(m.label)}</option>`)
    .join("");
}

/** Nombre de quien es la línea (para "Lucas → a ti"). */
function lineName(entityKey) {
  if (entityKey?.startsWith("person:")) return loadPeople().find((p) => entityKeyOf("person", p.id) === entityKey && !p.deleted)?.name || "";
  return loadLog().find((e) => e.entityKey === entityKey && !e.deleted)?.entityName || "";
}

const personName = (key, people) => people.find((p) => !p.deleted && entityKeyOf("person", p.id) === key)?.name || "";

/**
 * "¿Quién más estuvo?": chips que se prenden o apagan sin volver a pintar (máx 4).
 * Sugiere a los vinculados con la persona de la línea y a los más cercanos.
 */
function renderWithPicker(ownKey, selected = []) {
  const people = loadPeople().filter((p) => !p.deleted);
  if (people.length < (ownKey.startsWith("person:") ? 2 : 1)) return "";
  const keyOf = (p) => entityKeyOf("person", p.id);
  const own = ownKey.startsWith("person:") ? people.find((p) => keyOf(p) === ownKey) : null;
  const linked = new Set((own?.links || []).map((l) => `person:${l.personId}`));
  const candidates = people.filter((p) => keyOf(p) !== ownKey && !selected.includes(keyOf(p)));
  const sugg = [...candidates]
    .sort((a, b) => linked.has(keyOf(b)) - linked.has(keyOf(a)) || closenessOf(b) - closenessOf(a) || a.name.localeCompare(b.name))
    .slice(0, 3);
  const rest = candidates.filter((p) => !sugg.includes(p)).sort((a, b) => a.name.localeCompare(b.name));
  const chip = (key, name, on) => `<button type="button" class="ncTlChip ${on ? "ncTlChip--on" : ""}" data-log="with-toggle" data-with-key="${esc(key)}">${esc(name)}${on ? " ✕" : ""}</button>`;
  return `
    <div class="ncLogWith" data-log-with>
      <div class="ncLogWithHead">¿Quién más estuvo? <span>máx 4</span></div>
      <div class="ncTlChips">
        ${selected.map((k) => chip(k, personName(k, people) || "?", true)).join("")}
        ${sugg.map((p) => chip(keyOf(p), p.name, false)).join("")}
        ${rest.length ? `<select class="ncSettingsInput ncLogWithSel" data-log-with-add><option value="">＋ otra…</option>${rest.map((p) => `<option value="${esc(keyOf(p))}">${esc(p.name)}</option>`).join("")}</select>` : ""}
      </div>
    </div>`;
}

/** Claves elegidas en "¿Quién más estuvo?" (o null si el formulario no lo tiene). */
function readWithKeys(card) {
  const box = card?.querySelector("[data-log-with]");
  if (!box) return null;
  return [...box.querySelectorAll('[data-log="with-toggle"].ncTlChip--on')].map((b) => b.dataset.withKey).slice(0, 4);
}

function setWithChip(btn, on) {
  btn.classList.toggle("ncTlChip--on", on);
  const name = btn.textContent.replace(/\s*✕$/, "");
  btn.textContent = on ? `${name} ✕` : name;
}

/** Elegir a alguien en "＋ otra…": se suma como chip prendido. */
export function handleWithSelect(target) {
  if (!target?.matches?.("[data-log-with-add]") || !target.value) return false;
  const box = target.closest("[data-log-with]");
  const opt = target.selectedOptions?.[0];
  if (!box || !opt) return false;
  if (box.querySelectorAll('[data-log="with-toggle"].ncTlChip--on').length >= 4) { target.value = ""; return true; }
  target.insertAdjacentHTML("beforebegin", `<button type="button" class="ncTlChip ncTlChip--on" data-log="with-toggle" data-with-key="${esc(target.value)}">${esc(opt.textContent)} ✕</button>`);
  opt.remove();
  target.value = "";
  if (target.options.length <= 1) target.remove();
  return true;
}

/**
 * Campos que dependen del tipo: ¿de quién hacia quién? (favor, promesa) y "revisar el…"
 * (promesa, vigilar). Se muestran u ocultan al cambiar el tipo, sin volver a pintar.
 */
function kindExtraFields(kind, { direction = "", reviewAt = "", name = "" } = {}) {
  const who = name || "Esa persona";
  const dirs = [
    ["to_me", `${who} → a ti`],
    ["from_me", `Tú → a ${name || "ella"}`],
    ["mutual", "Mutuo"],
  ];
  return `
    <div class="ncLogExtra" data-log-when="dir" ${DIRECTION_KINDS.includes(kind) ? "" : "hidden"}>
      <div class="ncLogFieldLabel">¿De quién hacia quién? <span class="ncLogOpt">(opcional)</span></div>
      <input type="hidden" data-log-field="direction" value="${esc(direction)}" />
      <div class="ncLogSeg">${dirs.map(([v, l]) => `<button type="button" class="ncLogSegBtn ${direction === v ? "ncLogSegBtn--on" : ""}" data-log="dir-pick" data-value="${v}">${esc(l)}</button>`).join("")}</div>
    </div>
    <div class="ncLogExtra" data-log-when="review" ${OPEN_KINDS.includes(kind) ? "" : "hidden"}>
      <div class="ncLogFieldLabel">Revisar el… <span class="ncLogOpt">(opcional; puede ser una fecha futura)</span></div>
      <div class="ncNowRow">
        <input class="ncSettingsInput" type="date" data-log-field="reviewAt" value="${esc(reviewAt)}" min="2000-01-01" />
        <button type="button" class="ncGhostBtn" data-log="review-pick" data-days="7">+7d</button>
        <button type="button" class="ncGhostBtn" data-log="review-pick" data-days="30">+30d</button>
      </div>
    </div>`;
}

/** Al cambiar el tipo en un formulario, mostrar u ocultar los campos que dependen de él. */
export function handleLogChange(target) {
  if (!target?.matches?.('select[data-log-field="kind"]')) return false;
  const card = target.closest("[data-log-card]");
  if (!card) return false;
  const k = target.value;
  card.querySelector('[data-log-when="dir"]')?.toggleAttribute("hidden", !DIRECTION_KINDS.includes(k));
  card.querySelector('[data-log-when="review"]')?.toggleAttribute("hidden", !OPEN_KINDS.includes(k));
  return true;
}

/** Lee los campos de un formulario de bitácora. */
function cardFields(card) {
  const f = (n) => card?.querySelector(`[data-log-field="${n}"]`)?.value ?? "";
  const kind = f("kind");
  return {
    f,
    kind,
    direction: DIRECTION_KINDS.includes(kind) ? f("direction") : "",
    reviewAt: OPEN_KINDS.includes(kind) ? f("reviewAt") : "",
  };
}

/** Barrita con la calibración de una persona o cosa (solo con datos suficientes). */
export function renderCalibrationChips(stats) {
  const ev = calibrationEvidence(stats);
  const chips = [];
  if (ev.vigilar) chips.push(`👀 alertas: <b class="ncC--g">${stats.vigilar.paso} ${stats.vigilar.paso === 1 ? "pasó" : "pasaron"}</b> · <b>${stats.vigilar.noPaso} no</b>`);
  if (ev.promesa) chips.push(`🗣 promesas: <b class="ncC--g">${stats.promesa.cumplida} ${stats.promesa.cumplida === 1 ? "cumplida" : "cumplidas"}</b> · <b class="ncC--r">${stats.promesa.incumplida} no</b>`);
  if (ev.favor) chips.push(`🤝 favores: <b class="ncC--b">${stats.favor.toMe} a ti</b> · <b class="ncC--v">${stats.favor.fromMe} ${stats.favor.fromMe === 1 ? "tuyo" : "tuyos"}</b>`);
  return chips.length ? `<div class="ncLogCalib">${chips.map((c) => `<span class="ncLogCalibChip">${c}</span>`).join("")}</div>` : "";
}

/** Resumen corto para la fila de la persona: "📜 5 · 👀 1". */
export function logBadge(entityKey, list = loadLog()) {
  const entries = entriesFor(entityKey, list);
  const open = entries.filter(isOpenEntry).length;
  return { count: entries.length, open };
}

export function renderLogButton(entityKey, list = loadLog()) {
  const b = logBadge(entityKey, list);
  const active = logUiState.openKey === entityKey;
  return `<button class="ncGhostBtn ncLogBtn ${active ? "ncLogBtn--on" : ""}" data-log="toggle" data-key="${esc(entityKey)}" title="Línea de tiempo">📜${b.count ? ` ${b.count}` : ""}${b.open ? ` <span class="ncLogOpenBadge">👀 ${b.open}</span>` : ""}</button>`;
}

function renderEditForm(e) {
  const meta = kindMeta(e.kind);
  return `
    <li class="ncLogItem" style="--kind:${meta.color}">
      <span class="ncLogDot">${meta.icon}</span>
      <div class="ncLogBody ncNowComposer ncLogComposer" data-log-card="edit-${esc(e.id)}">
        <div class="ncNowRow">
          <select class="ncSettingsInput" data-log-field="kind">${kindOptions(e.kind)}</select>
          <input class="ncSettingsInput" type="date" data-log-field="date" value="${esc(e.date)}" max="${todayLocalStr()}" />
        </div>
        ${kindExtraFields(e.kind, { direction: e.direction || "", reviewAt: e.reviewAt || "", name: lineName(e.entityKey) })}
        <textarea class="ncSettingsInput" data-log-field="what" rows="4" maxlength="280" placeholder="Qué pasó (el hecho)">${esc(e.what)}</textarea>
        <textarea class="ncSettingsInput" data-log-field="meaning" rows="3" maxlength="280" placeholder="Qué piensas o temes de eso (opcional)">${esc(e.meaning || "")}</textarea>
        ${renderWithPicker(e.entityKey, e.withKeys || [])}
        <div class="ncNowRow">
          <button class="ncActionBtn ncActionBtnPrimary" data-log="edit-save" data-id="${esc(e.id)}">Guardar</button>
          <button class="ncActionBtn" data-log="edit-cancel">Cancelar</button>
        </div>
      </div>
    </li>`;
}

/** En una promesa, "pasó" se lee "cumplió". */
function outcomeLabels(kind) {
  return kind === "promesa" ? { yes: "Cumplió", no: "No cumplió" } : { yes: "Pasó", no: "No pasó" };
}

function directionTag(e) {
  const d = directionLabel(e);
  return d ? ` <span class="ncLogTag ncLogTag--dir">${esc(d)}</span>` : "";
}

function reviewTag(e, today) {
  const rs = reviewStatus(e, today);
  if (!rs) return "";
  const label = rs.state === "soon" ? `revisar el ${formatShortDate(e.reviewAt)}` : rs.label;
  return `<div class="ncLogTagRow"><span class="ncLogTag ncLogTag--${rs.state}">⏰ ${esc(label)}</span></div>`;
}

function renderCloser(e) {
  const L = outcomeLabels(e.kind);
  return `
    <div class="ncLogCloser">
      <input class="ncSettingsInput" data-log-field="outcomeNote" maxlength="200" placeholder="¿Cómo terminó? (opcional)" />
      <div class="ncNowRow">
        <button class="ncGhostBtn ncGhostBtn--ok" data-log="close" data-id="${esc(e.id)}" data-outcome="paso">✓ ${L.yes}</button>
        <button class="ncGhostBtn" data-log="close" data-id="${esc(e.id)}" data-outcome="no_paso">✗ ${L.no}</button>
        <button class="ncGhostBtn" data-log="close-cancel">Cancelar</button>
      </div>
    </div>`;
}

/** "👥 con: Ana" o "↪ en la línea de Lucas" cuando la entrada se comparte. */
function withLine(e, viewKey) {
  const people = loadPeople();
  const nameOf = (k) => personName(k, people) || (k === e.entityKey ? e.entityName : "");
  const others = (e.withKeys || []).filter((k) => k !== viewKey).map(nameOf).filter(Boolean);
  const fromOther = viewKey && e.entityKey !== viewKey ? nameOf(e.entityKey) || e.entityName : "";
  if (!others.length && !fromOther) return "";
  return `<div class="ncLogWithTag">${fromOther ? `↪ de la línea de <b>${esc(fromOther)}</b>` : ""}${fromOther && others.length ? " · " : ""}${others.length ? `👥 con: ${esc(others.join(", "))}` : ""}</div>`;
}

/** 🔁 El tema que se repite al que pertenece este momento (solo personas). */
function themeTag(e) {
  if (!e.themeId || !String(e.entityKey).startsWith("person:")) return "";
  const p = loadPeople().find((x) => `person:${x.id}` === e.entityKey);
  const t = themeById(p, e.themeId);
  return t ? `<div class="ncLogThemeTag">${esc(t.icon)} ${esc(t.label)}</div>` : "";
}

function renderEntry(e, today, viewKey = "") {
  if (logUiState.editingId === e.id) return renderEditForm(e);
  const meta = kindMeta(e.kind);
  const open = isOpenEntry(e);
  const closed = e.status === "closed";
  const closing = logUiState.closingId === e.id;
  const L = outcomeLabels(e.kind);
  const outcome = closed
    ? `<div class="ncLogOutcome ncLogOutcome--${(e.outcome === "no_paso") === (e.kind === "vigilar") ? "good" : "bad"}">${e.outcome === "no_paso" ? `✗ ${L.no}` : `✓ ${L.yes}`} · ${formatShortDate(e.closedAt)}${e.outcomeNote ? ` — ${esc(e.outcomeNote)}` : ""}</div>`
    : "";
  const closer = closing ? renderCloser(e) : "";
  return `
    <li class="ncLogItem ${open ? "ncLogItem--open" : ""} ${closed ? "ncLogItem--closed" : ""}" style="--kind:${meta.color}">
      <span class="ncLogDot">${meta.icon}</span>
      <div class="ncLogBody">
        <div class="ncLogMeta"><b>${esc(meta.label)}</b> · ${e.dateApprox ? "~" : ""}${formatShortDate(e.date)} · ${esc(agoLabel(e.date, today))}${directionTag(e)}${e.source === "carl" ? ` · <span class="ncPersonSrc">lo anotó Carl</span>` : ""}</div>
        ${reviewTag(e, today)}
        <div class="ncLogWhat">${esc(e.what)}</div>
        ${e.meaning ? `<div class="ncLogMeaning">💭 ${esc(e.meaning)}</div>` : ""}
        ${themeTag(e)}
        ${withLine(e, viewKey)}
        ${outcome}
        ${closer}
        ${(open && !closing) || closed ? `
        <div class="ncLogActions">
          ${open && !closing ? `<button class="ncGhostBtn ncGhostBtn--ok" data-log="close-start" data-id="${esc(e.id)}">${e.kind === "promesa" ? "Cerrar: ¿cumplió o no?" : "Cerrar: ¿pasó o no?"}</button>
          <button class="ncGhostBtn" data-log="snooze" data-id="${esc(e.id)}" data-days="7" title="Revisar en 7 días">+7d</button>` : ""}
          ${closed ? `<button class="ncGhostBtn" data-log="reopen" data-id="${esc(e.id)}">Reabrir</button>` : ""}
        </div>` : ""}
      </div>
      <div class="ncLogSide">
        <button class="ncLogDel" data-log="edit-start" data-id="${esc(e.id)}" title="Editar" aria-label="Editar entrada">✏️</button>
        <button class="ncLogDel" data-log="delete" data-id="${esc(e.id)}" title="Borrar" aria-label="Borrar entrada">🗑</button>
      </div>
    </li>`;
}

function renderComposer(entityKey, { isNewThing = false } = {}) {
  const pre = logUiState.prefill?.key === entityKey ? logUiState.prefill : null;
  const today = todayLocalStr();
  const date = pre?.date && pre.date <= today ? pre.date : today;
  return `
    <div class="ncNowComposer ncLogComposer" data-log-card="${esc(entityKey)}">
      ${isNewThing ? `
      <div class="ncNowRow">
        <select class="ncSettingsInput" data-log-field="type">${typeOptions()}</select>
        <input class="ncSettingsInput" data-log-field="name" maxlength="60" placeholder="Nombre (ej: Trabajo en Rímac)" />
      </div>` : ""}
      <div class="ncNowRow">
        <select class="ncSettingsInput" data-log-field="kind">${kindOptions()}</select>
        <input class="ncSettingsInput" type="date" data-log-field="date" value="${date}" max="${today}" />
      </div>
      ${kindExtraFields("hecho", { name: isNewThing ? "" : lineName(entityKey) })}
      ${pre ? `<div class="ncNowHint">Desde una memoria: elige el tipo y, si quieres, qué piensas de eso.</div>` : ""}
      <textarea class="ncSettingsInput" data-log-field="what" rows="${pre ? 4 : 2}" maxlength="280" placeholder="Qué pasó (el hecho)">${esc(pre?.what || "")}</textarea>
      <textarea class="ncSettingsInput" data-log-field="meaning" rows="2" maxlength="280" placeholder="Qué piensas o temes de eso (opcional) — ej: podría usarlo en mi contra"></textarea>
      ${renderWithPicker(isNewThing ? "" : entityKey)}
      <div class="ncNowRow">
        <button class="ncActionBtn ncActionBtnPrimary" data-log="add" data-key="${esc(entityKey)}">Anotar</button>
        <button class="ncActionBtn" data-log="composer-toggle" data-key="${esc(entityKey)}">Cancelar</button>
      </div>
    </div>`;
}

function renderSuggestions(entityKey, memories, list) {
  const sug = suggestFromMemories(entityKey, memories, { list });
  if (!sug.length) return `<div class="ncNowEmpty">No encontré memorias que la nombren y no estén ya en la línea.</div>`;
  return `
    <div class="ncLogSuggest">
      <div class="ncNowHint">Memorias, Diario y días donde aparece. ＋ la suma como hecho; ✏️ te deja elegir el tipo antes.</div>
      ${sug.map((m) => {
        const src = memorySourceKind(m);
        const preview = src === "memoria" ? (m.title || String(m.text || "")) : String(m.text || m.title || "");
        return `
        <div class="ncLogSuggestRow">
          <div class="ncLogBody">
            <div class="ncLogMeta"><span class="ncLogSrc ncLogSrc--${src}">${SOURCE_BADGE[src]}</span> ${esc(m.date || "sin fecha")}</div>
            <div class="ncLogWhat">${esc(preview.slice(0, 140))}${preview.length > 140 ? "…" : ""}</div>
          </div>
          <button class="ncGhostBtn" data-log="edit-memory" data-key="${esc(entityKey)}" data-memory="${esc(m.id)}" title="Elegir tipo y anotar" aria-label="Elegir tipo y anotar">✏️</button>
          <button class="ncGhostBtn ncGhostBtn--ok" data-log="add-memory" data-key="${esc(entityKey)}" data-memory="${esc(m.id)}" title="Sumar como hecho" aria-label="Sumar como hecho">＋</button>
        </div>`;
      }).join("")}
    </div>`;
}

/* ─────────── ✨ Sugerir hitos ─────────── */

const AI_SRC_LABEL = { memoria: "🧠 Memoria", diario: "📓 Diario", dia: "📅 Día" };

function aiSourceCounts(sources) {
  const c = { memoria: 0, diario: 0, dia: 0 };
  for (const m of sources) c[memorySourceKind(m)]++;
  return c;
}

function renderAiCounts(c) {
  const bits = [];
  if (c.memoria) bits.push(`<span class="ncAiSrc ncAiSrc--memoria">🧠 ${c.memoria} ${c.memoria === 1 ? "memoria" : "memorias"}</span>`);
  if (c.diario) bits.push(`<span class="ncAiSrc ncAiSrc--diario">📓 ${c.diario} del Diario</span>`);
  if (c.dia) bits.push(`<span class="ncAiSrc ncAiSrc--dia">📅 ${c.dia} ${c.dia === 1 ? "día" : "días"}</span>`);
  return bits.length ? `<div class="ncAiSrcs">${bits.join("")}</div>` : "";
}

function renderAiDraft(d, i, name) {
  const src = d.source;
  const date = d.date || "";
  return `
    <div class="ncAiDraft" data-log-card="ai-${i}" data-ai-index="${i}">
      <div class="ncNowRow ncAiDraftTop">
        <label class="ncAiCheck"><input type="checkbox" data-log-field="pick" checked aria-label="Guardar este hito" /></label>
        <select class="ncSettingsInput" data-log-field="kind">${kindOptions(d.kind)}</select>
        <input class="ncSettingsInput" type="date" data-log-field="date" value="${esc(date)}" max="${todayLocalStr()}" title="${d.approx ? "Fecha aproximada" : "Fecha"}" />
      </div>
      ${kindExtraFields(d.kind, { direction: d.direction || "", name })}
      <textarea class="ncSettingsInput" data-log-field="what" rows="2" maxlength="280">${esc(d.what)}</textarea>
      <textarea class="ncSettingsInput ncAiMeaning" data-log-field="meaning" rows="2" maxlength="280" placeholder="Qué piensas o temes de eso (opcional)">${esc(d.meaning || "")}</textarea>
      ${src ? `<div class="ncAiFrom"><span class="ncLogSrc ncLogSrc--${src.kind}">${AI_SRC_LABEL[src.kind]}</span> ${esc(src.date ? formatShortDate(src.date) : "sin fecha")}${src.preview ? ` · “${esc(src.preview)}”` : ""}${d.approx ? ` · <em>fecha aproximada</em>` : ""}</div>` : (d.approx ? `<div class="ncAiFrom"><em>fecha aproximada</em></div>` : "")}
    </div>`;
}

function renderAiPanel(entityKey) {
  const ai = logUiState.ai;
  if (!ai || ai.key !== entityKey) return "";
  if (ai.status === "loading") {
    return `
      <div class="ncAiBox">
        <div class="ncAiHead">✨ Leyendo historial… <span class="ncAiEngine">${esc(ai.engine || "")}</span></div>
        <div class="ncAiSpin"><i></i>Revisando ${ai.total} fuente${ai.total === 1 ? "" : "s"} donde aparece ${esc(ai.name || "")}</div>
        ${renderAiCounts(ai.counts || {})}
        <div class="ncAiShimmer" style="width:92%"></div><div class="ncAiShimmer" style="width:70%"></div>
        <div class="ncNowHint">Se salta lo que ya está en su línea${ai.existing ? ` (${ai.existing} entrada${ai.existing === 1 ? "" : "s"})` : ""}. Tarda unos segundos.</div>
      </div>`;
  }
  if (ai.status === "error") {
    return `
      <div class="ncAiBox ncAiBox--error">
        <div class="ncAiHead">✨ No se pudo sugerir</div>
        <div class="ncNowHint">${esc(ai.error || "Algo falló.")}</div>
        <div class="ncNowRow"><button class="ncGhostBtn" data-log="ai-start" data-key="${esc(entityKey)}">Reintentar</button><button class="ncGhostBtn" data-log="ai-discard">Cerrar</button></div>
      </div>`;
  }
  const drafts = ai.drafts || [];
  if (!drafts.length) {
    return `
      <div class="ncAiBox">
        <div class="ncAiHead">✨ Nada nuevo que sugerir</div>
        <div class="ncNowHint">${ai.total ? "Lo que encontré ya está en su línea o es charla sin hitos." : "No encontré memorias, Diario ni días que la nombren y no estén ya en su línea."}</div>
        <div class="ncNowRow"><button class="ncGhostBtn" data-log="ai-discard">Cerrar</button></div>
      </div>`;
  }
  const name = lineName(entityKey);
  return `
    <div class="ncAiBox" data-ai-panel>
      <div class="ncAiHead">✨ ${drafts.length} hito${drafts.length === 1 ? "" : "s"} sugerido${drafts.length === 1 ? "" : "s"} <span class="ncAiEngine">revisa antes de guardar</span></div>
      ${drafts.map((d, i) => renderAiDraft(d, i, name)).join("")}
      <div class="ncNowRow">
        <button class="ncActionBtn ncActionBtnPrimary" data-log="ai-save" data-key="${esc(entityKey)}">Guardar seleccionados (<span data-ai-count>${drafts.length}</span>)</button>
        <button class="ncActionBtn" data-log="ai-discard">Descartar</button>
      </div>
    </div>`;
}

/** Al marcar o desmarcar un borrador: atenuarlo y actualizar el contador (sin volver a pintar). */
export function handleAiCheck(target) {
  if (!target?.matches?.('[data-ai-index] input[data-log-field="pick"]')) return false;
  target.closest("[data-ai-index]")?.classList.toggle("ncAiDraft--off", !target.checked);
  const panel = target.closest("[data-ai-panel]");
  const n = panel ? panel.querySelectorAll('input[data-log-field="pick"]:checked').length : 0;
  const c = panel?.querySelector("[data-ai-count]");
  if (c) c.textContent = String(n);
  const save = panel?.querySelector('[data-log="ai-save"]');
  if (save) save.disabled = n === 0;
  return true;
}

/** Persona o cosa a la que se le anota (para addLogEntry). */
function entityForKey(key) {
  if (key.startsWith("person:")) return { personId: key.slice("person:".length) };
  const sample = loadLog().find((e) => e.entityKey === key);
  return sample ? { type: sample.entityType, name: sample.entityName } : null;
}

/**
 * Arranca la sugerencia con IA. Pinta "Leyendo historial…" y, al terminar, vuelve a pintar.
 * @returns {boolean} true si hay que pintar ya
 */
function startAiSuggest(key, deps = {}) {
  const engine = resolveAiEngine();
  if (!engine) {
    logUiState.ai = { key, status: "error", error: NO_AI_MESSAGE };
    return true;
  }
  const list = loadLog();
  const people = loadPeople();
  const person = key.startsWith("person:") ? people.find((p) => !p.deleted && entityKeyOf("person", p.id) === key) : null;
  const name = lineName(key);
  const sources = suggestFromMemories(key, deps.memories?.() || [], { list, people, limit: 20 });
  const existing = entriesFor(key, list);
  const token = Date.now() + Math.random();
  logUiState.ai = { key, status: "loading", engine: engine.label, total: sources.length, counts: aiSourceCounts(sources), existing: existing.length, name, token };
  logUiState.composerKey = null;
  logUiState.suggestKey = null;
  const byId = new Map(sources.map((m) => [String(m.id), m]));
  const today = todayLocalStr();
  (deps.suggest || suggestTimelineWithAi)({
    entityName: name,
    entityType: person ? "person" : (existing[0]?.entityType || "cosa"),
    relation: person?.relation || "",
    sources,
    existingEntries: existing,
    engine,
    today,
  }).then((res) => {
    if (logUiState.ai?.token !== token) return;
    const drafts = (res.items || []).map((it) => {
      const m = it.sourceMemoryId ? byId.get(it.sourceMemoryId) : null;
      const srcDate = isoDate(m?.date);
      const date = it.date && it.date <= today ? it.date : (srcDate && srcDate <= today ? srcDate : "");
      const preview = m ? String(memorySourceKind(m) === "memoria" ? (m.title || m.text || "") : (m.text || m.title || "")).replace(/\s+/g, " ").slice(0, 60) : "";
      return {
        ...it,
        date,
        approx: !it.date || it.date > today,
        source: m ? { id: String(m.id), kind: memorySourceKind(m), date: srcDate, preview: preview + (preview.length >= 60 ? "…" : "") } : null,
      };
    });
    logUiState.ai = { key, status: "ready", drafts, total: sources.length, engine: res.engine, token };
  }).catch((err) => {
    if (logUiState.ai?.token !== token) return;
    logUiState.ai = { key, status: "error", error: String(err?.message || err || "Algo falló."), token };
  }).finally(() => {
    if (logUiState.ai?.token === token) deps.rerender?.();
  });
  return true;
}

/** Guarda los borradores marcados. @returns {number} cuántos se guardaron */
function saveAiDrafts(btn, key) {
  const ai = logUiState.ai;
  const panel = btn.closest("[data-ai-panel]");
  if (!ai || ai.key !== key || !panel) return 0;
  const entity = entityForKey(key);
  if (!entity) return 0;
  let saved = 0;
  for (const card of panel.querySelectorAll("[data-ai-index]")) {
    if (!card.querySelector('input[data-log-field="pick"]')?.checked) continue;
    const d = ai.drafts[Number(card.dataset.aiIndex)];
    if (!d) continue;
    const extra = cardFields(card);
    const f = (n) => card.querySelector(`[data-log-field="${n}"]`)?.value?.trim() || "";
    const what = f("what");
    if (what.length < 3) continue;
    const date = f("date");
    const edited = what !== d.what || f("meaning") !== (d.meaning || "") || extra.kind !== d.kind || date !== d.date;
    const e = addLogEntry({
      entity,
      what,
      meaning: f("meaning"),
      kind: extra.kind,
      date: date || null,
      dateApprox: d.approx && date === d.date,
      direction: extra.direction,
      reviewAt: extra.reviewAt,
      source: edited ? "user" : "memoria",
      ...(d.sourceMemoryId ? { sourceMemoryId: d.sourceMemoryId } : {}),
    });
    if (e) saved++;
  }
  return saved;
}

/* ─────────── 💬 Hablar con Carl ─────────── */

/** Atajos para empezar a hablar de alguien (o algo) con Carl. */
export function talkStarters(name, hasOpen = false) {
  const n = name || "esto";
  return [
    { id: "resumen", icon: "📋", label: "Resumen objetivo", hint: "hechos e interpretaciones aparte", text: `Hazme un resumen objetivo de lo que ha pasado con ${n} separando hechos de interpretaciones.` },
    { id: "preparar", icon: "🗣", label: "Preparar conversación", hint: "con nuestro historial", text: `Ayúdame a preparar una conversación con ${n} teniendo en cuenta nuestro historial.` },
    ...(hasOpen ? [{ id: "pendientes", icon: "👀", label: "Revisar pendientes", hint: "lo que sigue abierto", text: `Revisemos lo que tengo abierto con ${n} para ver qué sigue vigente.` }] : []),
  ];
}

/**
 * La línea abierta de una persona o cosa.
 * @param {string} entityKey
 * @param {{ list?: Array, memories?: Array, emptyHint?: string }} [opts]
 */
export function renderEntityTimeline(entityKey, opts = {}) {
  const list = opts.list || loadLog();
  const today = todayLocalStr();
  const entries = entriesFor(entityKey, list);
  const open = entries.filter(isOpenEntry);
  const rest = entries.filter((e) => !isOpenEntry(e));
  const composerOpen = logUiState.composerKey === entityKey;
  const suggestOpen = logUiState.suggestKey === entityKey;
  const isThing = !entityKey.startsWith("person:") && entries.length;
  const renaming = isThing && logUiState.renameKey === entityKey;
  const aiReady = !!resolveAiEngine();
  return `
    <div class="ncLogPanel">
      ${renderCalibrationChips(calibrationStats(list, { entityKey }))}
      <div class="ncNowRow">
        <button class="ncGhostBtn" data-log="composer-toggle" data-key="${esc(entityKey)}">＋ Anotar</button>
        <button class="ncGhostBtn" data-log="suggest-toggle" data-key="${esc(entityKey)}">🔎 Buscar en memorias</button>
        <button class="ncGhostBtn ncAiBtn ${aiReady ? "" : "ncAiBtn--off"}" data-log="ai-start" data-key="${esc(entityKey)}" ${logUiState.ai?.key === entityKey && logUiState.ai.status === "loading" ? "disabled" : ""} title="${aiReady ? "La IA lee tus memorias, Diario y días y propone hitos para revisar" : esc(NO_AI_MESSAGE)}">✨ Sugerir hitos</button>
        <button class="ncGhostBtn ncTalkBtn" data-log="talk" data-key="${esc(entityKey)}" title="Ir al chat con atajos sobre esta línea">💬 Hablar con Carl</button>
        ${isThing ? `<button class="ncGhostBtn" data-log="rename-toggle" data-key="${esc(entityKey)}">✏️ Nombre</button>
        <button class="ncGhostBtn" data-log="to-person" data-key="${esc(entityKey)}" title="Mover esta línea al directorio de personas">👤 Pasar a Persona</button>` : ""}
      </div>
      ${renaming ? `
      <div class="ncNowComposer ncLogComposer" data-log-card="rename">
        <div class="ncNowRow">
          <select class="ncSettingsInput" data-log-field="type">${typeOptions(entries[0].entityType)}</select>
          <input class="ncSettingsInput" data-log-field="name" maxlength="60" value="${esc(entries[0].entityName)}" />
        </div>
        <div class="ncNowRow">
          <button class="ncActionBtn ncActionBtnPrimary" data-log="rename-save" data-key="${esc(entityKey)}">Guardar</button>
          <button class="ncActionBtn" data-log="rename-toggle" data-key="${esc(entityKey)}">Cancelar</button>
        </div>
      </div>` : ""}
      ${renderAiPanel(entityKey)}
      ${composerOpen ? renderComposer(entityKey) : ""}
      ${suggestOpen ? renderSuggestions(entityKey, opts.memories || [], list) : ""}
      ${open.length ? `
        <div class="ncLogPinned">
          <div class="ncLogPinnedHead">Abierto · Carl lo recuerda cada vez que la nombras</div>
          <ul class="ncLogList">${open.map((e) => renderEntry(e, today, entityKey)).join("")}</ul>
        </div>` : ""}
      ${rest.length ? `<ul class="ncLogList">${rest.map((e) => renderEntry(e, today, entityKey)).join("")}</ul>` : ""}
      ${!entries.length && !composerOpen ? `<div class="ncNowEmpty">${esc(opts.emptyHint || "Todavía no hay nada en su línea. Cuéntale a Carl lo que pasa o anótalo aquí.")}</div>` : ""}
    </div>`;
}

/** Sección de líneas de tiempo de cosas que no son personas. */
export function renderOtherTimelinesSection(opts = {}) {
  const list = opts.list || loadLog();
  const groups = listOtherEntities(list);
  const composer = logUiState.composerKey === "new-thing" ? renderComposer("new-thing", { isNewThing: true }) : "";
  return `
    <section class="ncNowSection">
      <div class="ncNowSectionHead">
        <h3>📜 Otras líneas de tiempo${groups.length ? ` <span class="ncNowCount">${groups.length}</span>` : ""}</h3>
        <button class="ncGhostBtn" data-log="composer-toggle" data-key="new-thing">+ Nueva</button>
      </div>
      <div class="ncNowHint">Proyectos, empresas, lugares… cualquier cosa con historia. Carl ve su línea cuando la nombras.</div>
      ${composer}
      ${groups.length ? `<div class="ncPeopleList">${groups.map((g) => {
        const meta = ENTITY_TYPES[g.entityType] || ENTITY_TYPES.cosa;
        const isOpen = logUiState.openKey === g.entityKey;
        return `
          <div class="ncPerson ncPerson--log ${isOpen ? "ncPerson--expanded" : ""}">
            <div class="ncPersonTop">
              <div class="ncPersonBody">
                <div class="ncPersonName">${meta.icon} ${esc(g.entityName)}</div>
                <div class="ncPersonRel">${esc(meta.label)} · última: ${formatShortDate(g.entries[0].date)}</div>
              </div>
              ${renderLogButton(g.entityKey, list)}
            </div>
            ${isOpen ? renderEntityTimeline(g.entityKey, { ...opts, list }) : ""}
          </div>`;
      }).join("")}</div>` : (composer ? "" : `<div class="ncNowEmpty">Nada todavía.</div>`)}
    </section>`;
}

/**
 * Maneja un clic en [data-log]. Devuelve true si cambió algo (para volver a pintar).
 * @param {HTMLElement} btn
 * @param {{ memories?: () => Array }} [deps]
 */
export function handleLogClick(btn, deps = {}) {
  const action = btn.dataset.log;
  const key = btn.dataset.key;
  const id = btn.dataset.id;
  switch (action) {
    case "toggle":
      logUiState.openKey = logUiState.openKey === key ? null : key;
      logUiState.composerKey = null;
      logUiState.suggestKey = null;
      return true;
    case "composer-toggle":
      logUiState.composerKey = logUiState.composerKey === key ? null : key;
      logUiState.prefill = null;
      return true;
    case "suggest-toggle":
      logUiState.suggestKey = logUiState.suggestKey === key ? null : key;
      return true;
    case "add": {
      const card = btn.closest("[data-log-card]");
      const extra = cardFields(card);
      const f = (n) => card?.querySelector(`[data-log-field="${n}"]`)?.value?.trim() || "";
      const what = f("what");
      if (what.length < 3) return false;
      let entity;
      if (key === "new-thing") {
        if (f("name").length < 2) return false;
        entity = { type: f("type") || "cosa", name: f("name") };
      } else if (key.startsWith("person:")) {
        entity = { personId: key.slice("person:".length) };
      } else {
        const sample = loadLog().find((e) => e.entityKey === key);
        if (!sample) return false;
        entity = { type: sample.entityType, name: sample.entityName };
      }
      const pre = logUiState.prefill?.key === key ? logUiState.prefill : null;
      const e = addLogEntry({ entity, what, meaning: f("meaning"), kind: f("kind"), date: f("date"), direction: extra.direction, reviewAt: extra.reviewAt, withKeys: readWithKeys(card) || [], ...(pre?.sourceMemoryId ? { source: "memoria", sourceMemoryId: pre.sourceMemoryId } : { source: "user" }) });
      if (!e) return false;
      logUiState.composerKey = null;
      logUiState.prefill = null;
      logUiState.openKey = e.entityKey;
      return true;
    }
    case "add-memory": {
      const m = (deps.memories?.() || []).find((x) => String(x.id) === btn.dataset.memory);
      if (!m) return false;
      const entity = key.startsWith("person:")
        ? { personId: key.slice("person:".length) }
        : (() => { const s = loadLog().find((e) => e.entityKey === key); return s ? { type: s.entityType, name: s.entityName } : null; })();
      if (!entity) return false;
      return !!addLogEntry({ entity, what: memoryWhat(m), date: isoDate(m.date) || null, kind: "hecho", source: "memoria", sourceMemoryId: m.id });
    }
    case "edit-memory": {
      const m = (deps.memories?.() || []).find((x) => String(x.id) === btn.dataset.memory);
      if (!m) return false;
      logUiState.prefill = { key, what: memoryWhat(m), date: isoDate(m.date), sourceMemoryId: String(m.id) };
      logUiState.composerKey = key;
      logUiState.suggestKey = null;
      return true;
    }
    case "dir-pick": {
      // Elegir (o quitar) la dirección sin volver a pintar, para no perder lo escrito
      const box = btn.closest('[data-log-when="dir"]');
      const input = box?.querySelector('[data-log-field="direction"]');
      if (!input) return false;
      const on = input.value === btn.dataset.value;
      input.value = on ? "" : btn.dataset.value;
      box.querySelectorAll('[data-log="dir-pick"]').forEach((b) => b.classList.toggle("ncLogSegBtn--on", !on && b === btn));
      return false;
    }
    case "ai-start":
      return startAiSuggest(key, deps);
    case "ai-discard":
      logUiState.ai = null;
      return true;
    case "ai-save": {
      const n = saveAiDrafts(btn, key);
      if (!n) return false;
      logUiState.ai = null;
      if (typeof deps.toast === "function") deps.toast(`✨ ${n} hito${n === 1 ? "" : "s"} guardado${n === 1 ? "" : "s"} en la línea`);
      return true;
    }
    case "talk": {
      const list = loadLog();
      logUiState.talkRequest = { key, name: lineName(key), hasOpen: entriesFor(key, list).some(isOpenEntry) };
      return true;
    }
    case "with-toggle": {
      const box = btn.closest("[data-log-with]");
      const on = !btn.classList.contains("ncTlChip--on");
      if (on && box && box.querySelectorAll('[data-log="with-toggle"].ncTlChip--on').length >= 4) return false;
      setWithChip(btn, on);
      return false;
    }
    case "to-person": {
      const name = lineName(key);
      if (typeof confirm === "function" && !confirm(`¿Pasar «${name}» a Personas? Su línea de tiempo se mueve con ella.`)) return false;
      const p = convertThingToPerson(key);
      if (!p) return false;
      logUiState.openKey = entityKeyOf("person", p.id);
      logUiState.renameKey = null;
      logUiState.composerKey = null;
      return true;
    }
    case "review-pick": {
      const input = btn.closest('[data-log-when="review"]')?.querySelector('[data-log-field="reviewAt"]');
      if (input) input.value = addDaysStr(todayLocalStr(), Number(btn.dataset.days) || 7);
      return false;
    }
    case "snooze":
      return !!snoozeLogEntry(id, Number(btn.dataset.days) || 7);
    case "quick-close":
      closeLogEntry(id, { outcome: btn.dataset.outcome });
      if (logUiState.closingId === id) logUiState.closingId = null;
      return true;
    case "goto":
      logUiState.openKey = key;
      logUiState.composerKey = null;
      logUiState.suggestKey = null;
      logUiState.gotoPeople = true;
      return true;
    case "tl-kind":
      logUiState.tlKind = btn.dataset.kind || "";
      logUiState.tlLimit = 40;
      return true;
    case "tl-more":
      logUiState.tlLimit += 40;
      return true;
    case "rename-toggle":
      logUiState.renameKey = logUiState.renameKey === key ? null : key;
      return true;
    case "rename-save": {
      const card = btn.closest("[data-log-card]");
      const f = (n) => card?.querySelector(`[data-log-field="${n}"]`)?.value?.trim() || "";
      const newKey = renameEntity(key, { name: f("name"), type: f("type") });
      if (!newKey) return false;
      logUiState.renameKey = null;
      logUiState.openKey = newKey;
      return true;
    }
    case "edit-start":
      logUiState.editingId = id;
      logUiState.closingId = null;
      return true;
    case "edit-cancel":
      logUiState.editingId = null;
      return true;
    case "edit-save": {
      const card = btn.closest("[data-log-card]");
      const f = (n) => card?.querySelector(`[data-log-field="${n}"]`)?.value ?? "";
      if (f("what").trim().length < 3) return false;
      const extra = cardFields(card);
      const withKeys = readWithKeys(card);
      updateLogEntry(id, { what: f("what"), meaning: f("meaning"), kind: f("kind"), date: f("date"), direction: extra.direction, reviewAt: extra.reviewAt, ...(withKeys ? { withKeys } : {}) });
      logUiState.editingId = null;
      return true;
    }
    case "close-start":
      logUiState.closingId = id;
      return true;
    case "close-cancel":
      logUiState.closingId = null;
      return true;
    case "close": {
      const note = btn.closest(".ncLogCloser")?.querySelector('[data-log-field="outcomeNote"]')?.value?.trim() || "";
      closeLogEntry(id, { outcome: btn.dataset.outcome, note });
      logUiState.closingId = null;
      return true;
    }
    case "reopen":
      reopenLogEntry(id);
      return true;
    case "delete":
      if (typeof confirm === "function" && !confirm("¿Borrar esta entrada de la línea de tiempo?")) return false;
      deleteLogEntry(id);
      return true;
    default:
      return false;
  }
}

/** El texto que se suma a la línea desde una memoria: en el Diario manda el texto; en las memorias, el título. */
function memoryWhat(m) {
  const src = memorySourceKind(m);
  const t = src === "memoria" ? (m.title || m.text) : (m.text || m.title);
  return String(t || "").trim().replace(/\s+/g, " ").slice(0, 280);
}

export const personLogKey = (personId) => entityKeyOf("person", personId);

// ---------------------------------------------------------------- Ahora › 👀 Radar

/** Cuántas entradas abiertas hay y cuántas ya vencieron (para la pestaña y el aviso de Hoy). */
export function radarCounts(list = loadLog(), today = todayLocalStr()) {
  const open = list.filter(isOpenEntry);
  return { open: open.length, due: open.filter((e) => e.reviewAt && e.reviewAt <= today).length };
}

function entityChip(e) {
  const meta = ENTITY_TYPES[e.entityType] || ENTITY_TYPES.cosa;
  return `<button class="ncLogEnt" data-log="goto" data-key="${esc(e.entityKey)}" title="Abrir su línea">${meta.icon} ${esc(e.entityName)}</button>`;
}

/** Nombre vivo de las personas (aunque la bitácora tenga uno viejo). */
function withLiveNames(entries) {
  const live = new Map(loadPeople().filter((p) => !p.deleted).map((p) => [entityKeyOf("person", p.id), p.name]));
  return entries.map((e) => ({ ...e, entityName: (e.entityType === "person" && live.get(e.entityKey)) || e.entityName }));
}

function renderCalibrationCard(stats) {
  const ev = calibrationEvidence(stats);
  if (!ev.vigilar && !ev.promesa && !ev.favor) return "";
  const bar = (parts) => {
    const total = parts.reduce((a, [n]) => a + n, 0) || 1;
    return `<div class="ncCalBar">${parts.map(([n, c]) => `<i style="width:${(n / total) * 100}%;background:${c}"></i>`).join("")}</div>`;
  };
  const rows = [];
  if (ev.vigilar) rows.push(`<div class="ncCalRow"><div class="ncCalLbl"><span>👀 Alertas</span><span><b class="ncC--g">${stats.vigilar.paso} ${stats.vigilar.paso === 1 ? "pasó" : "pasaron"}</b> · <b>${stats.vigilar.noPaso} no ${stats.vigilar.noPaso === 1 ? "pasó" : "pasaron"}</b></span></div>${bar([[stats.vigilar.paso, "#fb7185"], [stats.vigilar.noPaso, "#475569"]])}</div>`);
  if (ev.promesa) rows.push(`<div class="ncCalRow"><div class="ncCalLbl"><span>🗣 Promesas</span><span><b class="ncC--g">${stats.promesa.cumplida} ${stats.promesa.cumplida === 1 ? "cumplida" : "cumplidas"}</b> · <b class="ncC--r">${stats.promesa.incumplida} no</b></span></div>${bar([[stats.promesa.cumplida, "#34d399"], [stats.promesa.incumplida, "#fb7185"]])}</div>`);
  if (ev.favor) rows.push(`<div class="ncCalRow"><div class="ncCalLbl"><span>🤝 Favores</span><span><b class="ncC--b">${stats.favor.toMe} hacia ti</b> · <b class="ncC--v">${stats.favor.fromMe} ${stats.favor.fromMe === 1 ? "tuyo" : "tuyos"}</b></span></div>${bar([[stats.favor.toMe, "#60a5fa"], [stats.favor.fromMe, "#a78bfa"]])}</div>`);
  const note = ev.vigilar && stats.vigilar.noPaso > stats.vigilar.paso
    ? "La mayoría de tus alertas no se cumplieron. Es un dato, no un juicio."
    : "Es un dato de lo que ya cerraste, no un juicio sobre nadie.";
  return `<div class="ncCalCard"><h4>Calibración · lo que ya cerraste</h4>${rows.join("")}<div class="ncCalNote">${note}</div></div>`;
}

function renderRadarItem(e, today) {
  const meta = LOG_KINDS[e.kind];
  const L = outcomeLabels(e.kind);
  const rs = reviewStatus(e, today);
  const when = rs ? (rs.state === "soon" ? `revisar el ${formatShortDate(e.reviewAt)}` : rs.label) : `abierta hace ${agoLabel(e.date, today).replace(/^hace /, "")}`;
  const closing = logUiState.closingId === e.id;
  return `
    <div class="ncRadarItem" style="--kind:${meta.color}">
      <div class="ncLogMeta">${entityChip(e)} · <b>${esc(meta.label)}</b>${directionTag(e)} · ${esc(when)}</div>
      <div class="ncLogWhat">${esc(e.what)}</div>
      ${e.meaning ? `<div class="ncLogMeaning">💭 ${esc(e.meaning)}</div>` : ""}
      ${closing ? renderCloser(e) : `
      <div class="ncLogActions">
        <button class="ncGhostBtn ncGhostBtn--ok" data-log="quick-close" data-id="${esc(e.id)}" data-outcome="paso">✓ ${L.yes}</button>
        <button class="ncGhostBtn ncGhostBtn--no" data-log="quick-close" data-id="${esc(e.id)}" data-outcome="no_paso">✗ ${L.no}</button>
        <button class="ncGhostBtn" data-log="close-start" data-id="${esc(e.id)}" title="Cerrar con una nota">📝</button>
        <button class="ncGhostBtn" data-log="snooze" data-id="${esc(e.id)}" data-days="7">+7d</button>
        <button class="ncGhostBtn" data-log="snooze" data-id="${esc(e.id)}" data-days="30">+30d</button>
      </div>`}
    </div>`;
}

/** Sub-vista Radar: calibración global y todo lo abierto (vencido, próximo, sin fecha). */
export function renderRadarView(opts = {}) {
  const list = opts.list || loadLog();
  const today = todayLocalStr();
  const open = withLiveNames(listOpenEntries(list, today));
  const due = open.filter((e) => e.reviewAt && e.reviewAt <= today);
  const soon = open.filter((e) => e.reviewAt && e.reviewAt > today);
  const none = open.filter((e) => !e.reviewAt);
  const group = (title, cls, items) => (items.length ? `
    <div class="ncRadarGroup ${cls}">${title} · ${items.length}</div>
    ${items.map((e) => renderRadarItem(e, today)).join("")}` : "");
  return `
    <section class="ncNowSection">
      ${renderCalibrationCard(calibrationStats(list))}
      ${open.length ? `
        <div class="ncNowHint">Promesas y cosas a vigilar que siguen abiertas. Toca el nombre para ver su línea.</div>
        ${group("Vencidas", "ncRadarGroup--due", due)}
        ${group("Próximas", "ncRadarGroup--soon", soon)}
        ${group("Sin fecha", "ncRadarGroup--none", none)}`
        : `<div class="ncNowEmpty">Nada abierto. Cuando anotes una 🗣 promesa o algo 👀 a vigilar, aparece aquí hasta que lo cierres.</div>`}
    </section>`;
}

// ---------------------------------------------------------------- Ahora › 📜 Cronología

const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/** Solo la lista de la Cronología (la búsqueda la vuelve a pintar sin tocar el buscador). */
export function renderGlobalTimelineList(opts = {}) {
  const list = opts.list || loadLog();
  const today = todayLocalStr();
  const all = buildGlobalTimeline({ list, kind: logUiState.tlKind, query: logUiState.tlQuery, limit: 100000 });
  const shown = all.slice(0, logUiState.tlLimit);
  if (!shown.length) return `<div class="ncNowEmpty">${logUiState.tlQuery || logUiState.tlKind ? "Nada coincide." : "Todavía no hay nada anotado en ninguna línea."}</div>`;
  let lastMonth = "";
  let html = "";
  let openUl = false;
  for (const e of shown) {
    const m = e.date.slice(0, 7);
    if (m !== lastMonth) {
      if (openUl) html += "</ul>";
      html += `<div class="ncTlMonth">${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}</div><ul class="ncLogList">`;
      openUl = true;
      lastMonth = m;
    }
    const meta = LOG_KINDS[e.kind] || LOG_KINDS.hecho;
    const L = outcomeLabels(e.kind);
    html += `
      <li class="ncLogItem ${e.status === "closed" ? "ncLogItem--closed" : ""}" style="--kind:${meta.color}">
        <span class="ncLogDot">${meta.icon}</span>
        <div class="ncLogBody">
          <div class="ncLogMeta">${entityChip(e)} · <b>${esc(meta.label)}</b> · ${e.dateApprox ? "~" : ""}${formatShortDate(e.date)}${directionTag(e)}</div>
          <div class="ncLogWhat">${esc(e.what)}</div>
          ${e.meaning ? `<div class="ncLogMeaning">💭 ${esc(e.meaning)}</div>` : ""}
          ${e.status === "closed" ? `<div class="ncLogOutcome ncLogOutcome--${(e.outcome === "no_paso") === (e.kind === "vigilar") ? "good" : "bad"}">${e.outcome === "no_paso" ? `✗ ${L.no}` : `✓ ${L.yes}`} · ${formatShortDate(e.closedAt)}${e.outcomeNote ? ` — ${esc(e.outcomeNote)}` : ""}</div>` : ""}
          ${isOpenEntry(e) ? reviewTag(e, today) : ""}
        </div>
      </li>`;
  }
  if (openUl) html += "</ul>";
  const rest = all.length - shown.length;
  if (rest > 0) html += `<button class="ncTlMore" data-log="tl-more">Ver más (${Math.min(40, rest)} de ${rest})</button>`;
  return html;
}

/** Sub-vista Cronología: buscador, filtros por tipo y todo en un hilo. */
export function renderGlobalTimelineView(opts = {}) {
  const chips = [["", "Todos"], ...Object.entries(LOG_KINDS).map(([k, m]) => [k, `${m.icon} ${m.label}`])];
  return `
    <section class="ncNowSection">
      <input type="search" class="ncSettingsInput ncTlSearch" id="ncTlSearch" placeholder="🔎 Buscar en todas las líneas…" value="${esc(logUiState.tlQuery)}" />
      <div class="ncTlChips">${chips.map(([k, l]) => `<button class="ncTlChip ${logUiState.tlKind === k ? "ncTlChip--on" : ""}" data-log="tl-kind" data-kind="${k}">${esc(l)}</button>`).join("")}</div>
      <div class="ncTlList">${renderGlobalTimelineList(opts)}</div>
    </section>`;
}

// ---------------------------------------------------------------- atajo "📜 Sumar a línea de…"

/** Aviso corto abajo de la pantalla. */
export function showLogToast(text) {
  if (typeof document === "undefined") return;
  const t = document.createElement("div");
  t.className = "ncLogToast";
  t.textContent = text;
  document.body.appendChild(t);
  setTimeout(() => t.classList.add("ncLogToast--out"), 2200);
  setTimeout(() => t.remove(), 2700);
}

function ensureQuickLogCss() {
  if (typeof document === "undefined" || document.getElementById("ncQuickLogCss")) return;
  const st = document.createElement("style");
  st.id = "ncQuickLogCss";
  st.textContent = QUICK_LOG_CSS;
  document.head.appendChild(st);
}

/** Opciones del selector de línea: personas, otras líneas y "nueva". */
function quickTargetOptions(selected = "") {
  const people = loadPeople().filter((p) => !p.deleted).sort((a, b) => a.name.localeCompare(b.name));
  const things = listOtherEntities();
  const opt = (v, label) => `<option value="${esc(v)}" ${v === selected ? "selected" : ""}>${esc(label)}</option>`;
  return `
    <option value="" ${selected ? "" : "selected"} disabled>Elige de quién o de qué…</option>
    ${people.length ? `<optgroup label="👥 Personas">${people.map((p) => opt(entityKeyOf("person", p.id), `${p.name}${p.relation ? ` — ${p.relation}` : ""}`)).join("")}</optgroup>` : ""}
    ${things.length ? `<optgroup label="📜 Otras líneas">${things.map((g) => opt(g.entityKey, `${(ENTITY_TYPES[g.entityType] || ENTITY_TYPES.cosa).icon} ${g.entityName}`)).join("")}</optgroup>` : ""}
    <optgroup label="Nueva">${opt("new:person", "＋ Persona nueva")}${opt("new:thing", "＋ Proyecto, empresa, lugar…")}</optgroup>`;
}

/**
 * Modal liviano para sumar un texto (del Diario, una memoria o el chat) a la línea de alguien.
 * @param {{ text?: string, date?: string, source?: string, sourceMemoryId?: string, preselectedKey?: string, onSaved?: (entry) => void }} opts
 * @returns {HTMLElement|null}
 */
export function openQuickLogModal(opts = {}) {
  if (typeof document === "undefined") return null;
  ensureQuickLogCss();
  document.querySelector(".ncQuickLog")?.remove();
  const today = todayLocalStr();
  const date = isoDate(opts.date) && isoDate(opts.date) <= today ? isoDate(opts.date) : today;
  const what = String(opts.text || "").trim().replace(/\s+/g, " ").slice(0, 280);
  const wrap = document.createElement("div");
  wrap.className = "ncQuickLog";
  wrap.innerHTML = `
    <div class="ncQuickLogCard" role="dialog" aria-modal="true" aria-label="Sumar a una línea de tiempo">
      <div class="ncQuickLogHead">
        <b>📜 Sumar a la línea de…</b>
        <button class="ncLogDel" data-ql="close" aria-label="Cerrar">✕</button>
      </div>
      <select class="ncSettingsInput" data-ql-field="target">${quickTargetOptions(opts.preselectedKey || "")}</select>
      <div class="ncNowRow ncQuickLogNew" hidden>
        <select class="ncSettingsInput" data-ql-field="type" hidden>${typeOptions()}</select>
        <input class="ncSettingsInput" data-ql-field="name" maxlength="60" placeholder="Nombre" />
      </div>
      <div class="ncNowRow">
        <select class="ncSettingsInput" data-ql-field="kind">${kindOptions()}</select>
        <input class="ncSettingsInput" type="date" data-ql-field="date" value="${date}" max="${today}" />
      </div>
      <textarea class="ncSettingsInput" data-ql-field="what" rows="4" maxlength="280" placeholder="Qué pasó (el hecho)">${esc(what)}</textarea>
      <textarea class="ncSettingsInput" data-ql-field="meaning" rows="2" maxlength="280" placeholder="Qué piensas o temes de eso (opcional)"></textarea>
      <div class="ncQuickLogErr" hidden></div>
      <div class="ncNowRow">
        <button class="ncActionBtn ncActionBtnPrimary" data-ql="save">Anotar</button>
        <button class="ncActionBtn" data-ql="close">Cancelar</button>
      </div>
    </div>`;
  document.body.appendChild(wrap);
  const $ = (n) => wrap.querySelector(`[data-ql-field="${n}"]`);
  const newRow = wrap.querySelector(".ncQuickLogNew");
  const syncNew = () => {
    const v = $("target").value;
    newRow.hidden = !v.startsWith("new:");
    $("type").hidden = v !== "new:thing";
    $("name").placeholder = v === "new:thing" ? "Nombre (ej: Trabajo en Rímac)" : "Nombre de la persona";
  };
  syncNew();
  $("target").addEventListener("change", syncNew);
  const close = () => wrap.remove();
  const err = (msg) => { const el = wrap.querySelector(".ncQuickLogErr"); el.textContent = msg; el.hidden = false; };
  wrap.addEventListener("click", (e) => {
    if (e.target === wrap) return close();
    const b = e.target.closest("[data-ql]");
    if (!b) return;
    if (b.dataset.ql === "close") return close();
    if (b.dataset.ql !== "save") return;
    const target = $("target").value;
    const w = $("what").value.trim();
    if (!target) return err("Elige de quién o de qué es.");
    if (w.length < 3) return err("Escribe qué pasó (al menos 3 letras).");
    let entity;
    if (target.startsWith("new:")) {
      const name = $("name").value.trim();
      if (name.length < 2) return err("Escribe el nombre.");
      entity = target === "new:person" ? { type: "person", name } : { type: $("type").value || "cosa", name };
    } else if (target.startsWith("person:")) {
      entity = { personId: target.slice("person:".length) };
    } else {
      const sample = loadLog().find((x) => x.entityKey === target && !x.deleted);
      if (!sample) return err("Esa línea ya no existe.");
      entity = { type: sample.entityType, name: sample.entityName };
    }
    const entry = addLogEntry({
      entity,
      what: w,
      meaning: $("meaning").value,
      kind: $("kind").value,
      date: $("date").value,
      source: opts.sourceMemoryId ? "memoria" : (opts.source || "user"),
      ...(opts.sourceMemoryId ? { sourceMemoryId: opts.sourceMemoryId } : {}),
    });
    if (!entry) return err("No se pudo anotar.");
    close();
    showLogToast(`📜 Anotado en la línea de ${entry.entityName}`);
    try { opts.onSaved?.(entry); } catch (_e) {}
  });
  wrap.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
  setTimeout(() => (opts.preselectedKey ? $("kind") : $("target"))?.focus(), 0);
  return wrap;
}

const QUICK_LOG_CSS = `
  .ncQuickLog { position: fixed; inset: 0; z-index: 9999; background: rgba(5,7,14,.62); display: flex; align-items: flex-end; justify-content: center; padding: 12px; }
  @media (min-width: 640px) { .ncQuickLog { align-items: center; } }
  .ncQuickLogCard { width: 100%; max-width: 460px; max-height: 92vh; overflow: auto; background: #0f1422; border: 1px solid rgba(124,92,255,.35); border-radius: 16px; padding: 14px; display: flex; flex-direction: column; gap: 10px; box-shadow: 0 20px 50px rgba(0,0,0,.5); color: #e5e7eb; }
  .ncQuickLogHead { display: flex; align-items: center; justify-content: space-between; font-size: 15px; }
  .ncQuickLogCard textarea { resize: vertical; min-height: 44px; }
  .ncQuickLogCard .ncNowRow { display: flex; gap: 8px; flex-wrap: wrap; }
  .ncQuickLogCard .ncNowRow > * { flex: 1; min-width: 0; }
  .ncQuickLogErr { color: #fb7185; font-size: 12px; }
  .ncLogToast { position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%); z-index: 10000; background: #1e1b2e; border: 1px solid rgba(124,92,255,.5); color: #e5e7eb; padding: 10px 16px; border-radius: 999px; font-size: 13px; box-shadow: 0 8px 24px rgba(0,0,0,.4); transition: opacity .4s; }
  .ncLogToast--out { opacity: 0; }
`;

export const ENTITY_LOG_CSS = `
  .ncPersonTop { display: flex; align-items: center; gap: 10px; width: 100%; }
  .ncPerson--expanded, .ncPerson--log.ncPerson--expanded { flex-direction: column; align-items: stretch; }
  .ncLogBtn { white-space: nowrap; }
  .ncLogBtn--on { background: rgba(124,92,255,.22); border-color: rgba(124,92,255,.5); }
  .ncLogOpenBadge { color: #fbbf24; font-weight: 700; }
  .ncLogPanel { display: flex; flex-direction: column; gap: 10px; margin-top: 10px; padding-top: 10px; border-top: 1px solid rgba(255,255,255,.08); }
  .ncLogComposer textarea { resize: vertical; min-height: 44px; }
  .ncLogPinned { border: 1px solid rgba(251,191,36,.35); background: rgba(251,191,36,.06); border-radius: 12px; padding: 8px 10px 2px; }
  .ncLogPinnedHead { font-size: 11px; font-weight: 700; color: #fbbf24; text-transform: uppercase; letter-spacing: .03em; margin-bottom: 6px; }
  .ncLogList { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
  .ncLogItem { position: relative; display: flex; gap: 10px; padding-bottom: 12px; }
  .ncLogItem::before { content: ""; position: absolute; left: 11px; top: 24px; bottom: 0; width: 2px; background: rgba(255,255,255,.08); }
  .ncLogItem:last-child::before { display: none; }
  .ncLogDot { width: 24px; height: 24px; border-radius: 50%; flex-shrink: 0; display: grid; place-items: center; font-size: 12px; background: color-mix(in srgb, var(--kind) 18%, #0f0d19); border: 1.5px solid var(--kind); z-index: 1; }
  .ncLogItem--closed { opacity: .7; }
  .ncLogBody { flex: 1; min-width: 0; }
  .ncLogMeta { font-size: 11px; opacity: .65; }
  .ncLogMeta b { color: var(--kind); opacity: 1; }
  .ncLogWhat { font-size: 14px; font-weight: 600; line-height: 1.35; margin-top: 2px; word-break: break-word; }
  .ncLogMeaning { font-size: 12px; margin-top: 4px; padding: 4px 8px; border-left: 2px solid rgba(167,139,250,.6); color: #c4b5fd; font-style: italic; }
  .ncLogThemeTag { display: inline-block; font-size: 11px; margin-top: 5px; padding: 2px 8px; border-radius: 999px; background: rgba(124,92,255,.14); color: #c4b5fd; border: 1px solid rgba(124,92,255,.3); }
  .ncLogOutcome { font-size: 12px; margin-top: 4px; font-weight: 600; }
  .ncLogOutcome--good { color: #34d399; }
  .ncLogOutcome--bad { color: #fb7185; }
  .ncLogSide { display: flex; flex-direction: column; gap: 6px; flex-shrink: 0; align-self: flex-start; }
  .ncLogDel { background: none; border: none; padding: 4px 6px; font-size: 15px; opacity: .55; cursor: pointer; }
  .ncLogDel:hover { opacity: .9; }
  .ncLogOpenTag { font-size: 10px; font-weight: 800; text-transform: uppercase; color: #fbbf24; margin-left: 4px; }
  .ncLogActions { display: flex; gap: 6px; margin-top: 6px; }
  .ncLogCloser { display: flex; flex-direction: column; gap: 6px; margin-top: 6px; }
  .ncLogSuggest { display: flex; flex-direction: column; gap: 6px; }
  .ncLogSuggestRow { display: flex; gap: 8px; align-items: center; padding: 6px 8px; border-radius: 10px; background: rgba(255,255,255,.03); }
  .ncSavedUndo { margin-left: 6px; }
  .ncLogFieldLabel { font-size: 11px; font-weight: 700; opacity: .7; margin-bottom: 4px; }
  .ncLogOpt { font-weight: 400; opacity: .7; }
  .ncLogExtra[hidden] { display: none; }
  .ncAiBtn { background: linear-gradient(135deg, rgba(124,92,255,.35), rgba(236,72,153,.22)); border-color: rgba(167,139,250,.65); color: #fff; font-weight: 700; }
  .ncAiBtn--off { background: rgba(255,255,255,.04); border-color: rgba(255,255,255,.1); color: inherit; font-weight: 400; opacity: .5; }
  .ncTalkBtn { background: rgba(96,165,250,.14); border-color: rgba(96,165,250,.45); color: #bfdbfe; font-weight: 700; }
  .ncAiBox { display: flex; flex-direction: column; gap: 10px; padding: 12px; border-radius: 13px; background: linear-gradient(160deg, rgba(124,92,255,.16), rgba(124,92,255,.04)); border: 1px solid rgba(124,92,255,.4); }
  .ncAiBox--error { background: rgba(251,113,133,.08); border-color: rgba(251,113,133,.4); }
  .ncAiHead { display: flex; justify-content: space-between; align-items: center; gap: 8px; font-size: 13px; font-weight: 800; color: #ddd6fe; }
  .ncAiEngine { font-weight: 600; font-size: 10.5px; color: #a78bfa; background: rgba(124,92,255,.2); padding: 2px 7px; border-radius: 999px; white-space: nowrap; }
  .ncAiSpin { display: flex; gap: 10px; align-items: center; font-size: 12.5px; }
  .ncAiSpin i { width: 16px; height: 16px; flex-shrink: 0; border-radius: 50%; border: 2.5px solid rgba(167,139,250,.25); border-top-color: #a78bfa; display: inline-block; animation: ncAiSpin 0.9s linear infinite; }
  @keyframes ncAiSpin { to { transform: rotate(360deg); } }
  .ncAiSrcs { display: flex; gap: 6px; flex-wrap: wrap; }
  .ncAiSrc { font-size: 10.5px; padding: 2px 7px; border-radius: 999px; background: rgba(255,255,255,.06); border: 1px solid rgba(255,255,255,.1); white-space: nowrap; }
  .ncAiSrc--memoria { color: #93c5fd; } .ncAiSrc--diario { color: #f0abfc; } .ncAiSrc--dia { color: #fcd34d; }
  .ncAiShimmer { height: 10px; border-radius: 6px; background: linear-gradient(90deg, rgba(255,255,255,.05), rgba(255,255,255,.12), rgba(255,255,255,.05)); background-size: 200% 100%; animation: ncAiShim 1.4s ease-in-out infinite; }
  @keyframes ncAiShim { 0% { background-position: 100% 0; } 100% { background-position: -100% 0; } }
  .ncAiDraft { display: flex; flex-direction: column; gap: 7px; padding: 9px 10px; border-radius: 12px; background: rgba(11,15,25,.75); border: 1px solid rgba(255,255,255,.1); }
  .ncAiDraft--off { opacity: .45; }
  .ncAiDraftTop { align-items: center; }
  .ncAiDraftTop select, .ncAiDraftTop input[type="date"] { flex: 1 1 0; min-width: 0; }
  .ncAiCheck { display: flex; align-items: center; flex: 0 0 auto; }
  .ncAiCheck input { width: 18px; height: 18px; accent-color: #7c5cff; }
  .ncAiMeaning { color: #c4b5fd; font-style: italic; }
  .ncAiFrom { font-size: 11px; opacity: .8; display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
  .ncAiFrom .ncLogSrc { white-space: nowrap; }
  .ncLogWith { display: flex; flex-direction: column; gap: 6px; }
  .ncLogWithHead { font-size: 12px; font-weight: 700; opacity: .8; }
  .ncLogWithHead span { font-weight: 400; opacity: .6; margin-left: 4px; }
  .ncLogWithSel { width: auto; flex: 0 1 auto; padding: 4px 8px; font-size: 12px; border-radius: 999px; }
  .ncLogWithTag { font-size: 12px; opacity: .8; margin-top: 4px; }
  .ncLogSeg { display: flex; border-radius: 10px; overflow: hidden; border: 1px solid rgba(255,255,255,.14); }
  .ncLogSegBtn { flex: 1; min-width: 0; background: rgba(255,255,255,.03); border: none; border-right: 1px solid rgba(255,255,255,.14); color: inherit; font: inherit; font-size: 12px; padding: 8px 4px; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .ncLogSegBtn:last-child { border-right: none; }
  .ncLogSegBtn--on { background: rgba(124,92,255,.35); color: #fff; font-weight: 700; }
  .ncLogTag { display: inline-block; font-size: 10px; font-weight: 700; padding: 1px 7px; border-radius: 999px; margin-left: 4px; vertical-align: 1px; }
  .ncLogTagRow { margin-top: 4px; } .ncLogTagRow .ncLogTag { margin-left: 0; }
  .ncLogTag--dir { background: rgba(96,165,250,.14); color: #93c5fd; }
  .ncLogTag--due { background: rgba(251,113,133,.15); color: #fda4af; }
  .ncLogTag--today { background: rgba(251,191,36,.16); color: #fcd34d; }
  .ncLogTag--soon { background: rgba(255,255,255,.07); color: #cbd5e1; }
  .ncLogCalib { display: flex; flex-wrap: wrap; gap: 6px; }
  .ncLogCalibChip { font-size: 11px; padding: 4px 9px; border-radius: 999px; background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.08); }
  .ncC--g { color: #34d399; } .ncC--r { color: #fb7185; } .ncC--b { color: #60a5fa; } .ncC--v { color: #c4b5fd; }
  .ncGhostBtn--no { color: #fb7185; }
  .ncLogEnt { display: inline-flex; align-items: center; gap: 4px; font-size: 11px; font-weight: 700; padding: 2px 8px; border-radius: 999px; background: rgba(124,92,255,.18); color: #c4b5fd; border: none; cursor: pointer; }
  .ncCalCard { border-radius: 14px; padding: 12px; background: linear-gradient(160deg, rgba(124,92,255,.16), rgba(124,92,255,.04)); border: 1px solid rgba(124,92,255,.35); display: flex; flex-direction: column; gap: 10px; }
  .ncCalCard h4 { margin: 0; font-size: 12px; text-transform: uppercase; letter-spacing: .6px; color: #c4b5fd; }
  .ncCalRow { display: flex; flex-direction: column; gap: 4px; font-size: 12px; }
  .ncCalLbl { display: flex; justify-content: space-between; gap: 8px; }
  .ncCalBar { display: flex; height: 8px; border-radius: 6px; overflow: hidden; background: rgba(255,255,255,.06); }
  .ncCalBar i { display: block; height: 100%; }
  .ncCalNote { font-size: 11px; opacity: .65; }
  .ncRadarGroup { font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: .6px; margin-top: 4px; }
  .ncRadarGroup--due { color: #fb7185; } .ncRadarGroup--soon { color: #fbbf24; } .ncRadarGroup--none { opacity: .5; }
  .ncRadarItem { padding: 10px 12px; border-radius: 12px; background: rgba(255,255,255,.04); border: 1px solid rgba(255,255,255,.08); border-left: 3px solid var(--kind); }
  .ncRadarItem .ncLogActions { flex-wrap: wrap; }
  .ncTlChips { display: flex; flex-wrap: wrap; gap: 6px; }
  .ncTlChip { font: inherit; font-size: 12px; padding: 5px 10px; border-radius: 999px; background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.1); color: inherit; cursor: pointer; }
  .ncTlChip--on { background: rgba(124,92,255,.25); border-color: rgba(124,92,255,.6); color: #ddd6fe; }
  .ncTlMonth { font-size: 11px; font-weight: 800; letter-spacing: .6px; text-transform: uppercase; opacity: .5; margin: 8px 0 6px; }
  .ncTlMore { width: 100%; font: inherit; font-size: 13px; padding: 9px; border-radius: 11px; border: 1px dashed rgba(255,255,255,.18); background: none; color: inherit; cursor: pointer; }
  .ncLogSrc { display: inline-block; font-size: 10px; font-weight: 700; padding: 1px 6px; border-radius: 999px; margin-right: 4px; background: rgba(255,255,255,.07); opacity: 1; }
  .ncLogSrc--diario { color: #fde68a; background: rgba(253,230,138,.1); }
  .ncLogSrc--dia { color: #93c5fd; background: rgba(147,197,253,.1); }
  .ncLogSrc--memoria { color: #c4b5fd; background: rgba(196,181,253,.1); }
`;
