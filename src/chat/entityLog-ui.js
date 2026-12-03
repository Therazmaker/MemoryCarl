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
} from "./entityLog.js";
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
};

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
        <textarea class="ncSettingsInput" data-log-field="what" rows="4" maxlength="280" placeholder="Qué pasó (el hecho)">${esc(e.what)}</textarea>
        <textarea class="ncSettingsInput" data-log-field="meaning" rows="3" maxlength="280" placeholder="Qué piensas o temes de eso (opcional)">${esc(e.meaning || "")}</textarea>
        <div class="ncNowRow">
          <button class="ncActionBtn ncActionBtnPrimary" data-log="edit-save" data-id="${esc(e.id)}">Guardar</button>
          <button class="ncActionBtn" data-log="edit-cancel">Cancelar</button>
        </div>
      </div>
    </li>`;
}

function renderEntry(e, today) {
  if (logUiState.editingId === e.id) return renderEditForm(e);
  const meta = kindMeta(e.kind);
  const open = isOpenEntry(e);
  const closed = e.status === "closed";
  const closing = logUiState.closingId === e.id;
  const outcome = closed
    ? `<div class="ncLogOutcome ncLogOutcome--${(e.outcome === "no_paso") === (e.kind === "vigilar") ? "good" : "bad"}">${e.outcome === "no_paso" ? "✗ No pasó" : "✓ Pasó"} · ${formatShortDate(e.closedAt)}${e.outcomeNote ? ` — ${esc(e.outcomeNote)}` : ""}</div>`
    : "";
  const closer = closing ? `
    <div class="ncLogCloser">
      <input class="ncSettingsInput" data-log-field="outcomeNote" maxlength="200" placeholder="¿Cómo terminó? (opcional)" />
      <div class="ncNowRow">
        <button class="ncGhostBtn ncGhostBtn--ok" data-log="close" data-id="${esc(e.id)}" data-outcome="paso">✓ Pasó</button>
        <button class="ncGhostBtn" data-log="close" data-id="${esc(e.id)}" data-outcome="no_paso">✗ No pasó</button>
        <button class="ncGhostBtn" data-log="close-cancel">Cancelar</button>
      </div>
    </div>` : "";
  return `
    <li class="ncLogItem ${open ? "ncLogItem--open" : ""} ${closed ? "ncLogItem--closed" : ""}" style="--kind:${meta.color}">
      <span class="ncLogDot">${meta.icon}</span>
      <div class="ncLogBody">
        <div class="ncLogMeta"><b>${esc(meta.label)}</b> · ${e.dateApprox ? "~" : ""}${formatShortDate(e.date)} · ${esc(agoLabel(e.date, today))}${e.source === "carl" ? ` · <span class="ncPersonSrc">lo anotó Carl</span>` : ""}</div>
        <div class="ncLogWhat">${esc(e.what)}</div>
        ${e.meaning ? `<div class="ncLogMeaning">💭 ${esc(e.meaning)}</div>` : ""}
        ${outcome}
        ${closer}
        ${(open && !closing) || closed ? `
        <div class="ncLogActions">
          ${open && !closing ? `<button class="ncGhostBtn ncGhostBtn--ok" data-log="close-start" data-id="${esc(e.id)}">Cerrar: ¿pasó o no?</button>` : ""}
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
  return `
    <div class="ncNowComposer ncLogComposer" data-log-card="${esc(entityKey)}">
      ${isNewThing ? `
      <div class="ncNowRow">
        <select class="ncSettingsInput" data-log-field="type">${typeOptions()}</select>
        <input class="ncSettingsInput" data-log-field="name" maxlength="60" placeholder="Nombre (ej: Trabajo en Rímac)" />
      </div>` : ""}
      <div class="ncNowRow">
        <select class="ncSettingsInput" data-log-field="kind">${kindOptions()}</select>
        <input class="ncSettingsInput" type="date" data-log-field="date" value="${todayLocalStr()}" max="${todayLocalStr()}" />
      </div>
      <textarea class="ncSettingsInput" data-log-field="what" rows="2" maxlength="280" placeholder="Qué pasó (el hecho)"></textarea>
      <textarea class="ncSettingsInput" data-log-field="meaning" rows="2" maxlength="280" placeholder="Qué piensas o temes de eso (opcional) — ej: podría usarlo en mi contra"></textarea>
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
      <div class="ncNowHint">Memorias donde aparece. Toca ＋ para sumarlas a la línea.</div>
      ${sug.map((m) => `
        <div class="ncLogSuggestRow">
          <div class="ncLogBody">
            <div class="ncLogMeta">${esc(m.date || "sin fecha")}</div>
            <div class="ncLogWhat">${esc(m.title || String(m.text || "").slice(0, 120))}</div>
          </div>
          <button class="ncGhostBtn ncGhostBtn--ok" data-log="add-memory" data-key="${esc(entityKey)}" data-memory="${esc(m.id)}">＋</button>
        </div>`).join("")}
    </div>`;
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
  return `
    <div class="ncLogPanel">
      <div class="ncNowRow">
        <button class="ncGhostBtn" data-log="composer-toggle" data-key="${esc(entityKey)}">＋ Anotar</button>
        <button class="ncGhostBtn" data-log="suggest-toggle" data-key="${esc(entityKey)}">🔎 Buscar en memorias</button>
        ${isThing ? `<button class="ncGhostBtn" data-log="rename-toggle" data-key="${esc(entityKey)}">✏️ Nombre</button>` : ""}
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
      ${composerOpen ? renderComposer(entityKey) : ""}
      ${suggestOpen ? renderSuggestions(entityKey, opts.memories || [], list) : ""}
      ${open.length ? `
        <div class="ncLogPinned">
          <div class="ncLogPinnedHead">Abierto · Carl lo recuerda cada vez que la nombras</div>
          <ul class="ncLogList">${open.map((e) => renderEntry(e, today)).join("")}</ul>
        </div>` : ""}
      ${rest.length ? `<ul class="ncLogList">${rest.map((e) => renderEntry(e, today)).join("")}</ul>` : ""}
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
      return true;
    case "suggest-toggle":
      logUiState.suggestKey = logUiState.suggestKey === key ? null : key;
      return true;
    case "add": {
      const card = btn.closest("[data-log-card]");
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
      const e = addLogEntry({ entity, what, meaning: f("meaning"), kind: f("kind"), date: f("date"), source: "user" });
      if (!e) return false;
      logUiState.composerKey = null;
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
      const what = String(m.title || m.text || "").trim().slice(0, 280);
      return !!addLogEntry({ entity, what, date: /^\d{4}-\d{2}-\d{2}/.test(m.date || "") ? String(m.date).slice(0, 10) : null, kind: "hecho", source: "memoria", sourceMemoryId: m.id });
    }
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
      updateLogEntry(id, { what: f("what"), meaning: f("meaning"), kind: f("kind"), date: f("date") });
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

export const personLogKey = (personId) => entityKeyOf("person", personId);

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
`;
