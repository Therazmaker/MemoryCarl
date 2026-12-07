/**
 * people-ui.js — Piezas de la vista 👥 Personas (Ahora):
 * círculo, cercanía, vínculos y fechas clave en los formularios; buscador, filtros y orden;
 * insignia de deuda (solo lectura, de Finanzas) y tarjeta 🎂 Próximas fechas para Hoy.
 *
 * Los botones de los formularios solo tocan el DOM (no re-pintan) para no perder lo escrito;
 * al guardar, collectPersonExtras() lee todo de una vez.
 */

import { PEOPLE_CIRCLES, CLOSENESS_LEVELS, closenessOf, upcomingKeyDates, inDaysLabel, normName } from "./peopleDirectory.js";
import { personDebtSummary } from "./personDebts.js";
import { isOpenEntry, lastActivityByPerson } from "./entityLog.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export const peopleUiState = {
  query: "",
  filter: "all",   // "all" | "open" | "norel" | "debt" | "circle:<k>"
  sort: "closeness", // "recent" | "closeness" | "alpha"
};

export const PEOPLE_SORTS = [
  ["closeness", "Cercanía"],
  ["recent", "Actividad reciente"],
  ["alpha", "A–Z"],
];

const dots = (n) => "●".repeat(n) + "○".repeat(3 - n);
const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

function keyDateText(k) {
  const m = String(k.date || "").match(/^(?:(\d{4})-)?(\d{2})-(\d{2})$/);
  if (!m) return k.date;
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]}${m[1] ? ` ${m[1]}` : ""}`;
}

const keyDateIcon = (label) => /cumple/i.test(label) ? "🎂" : /aniversario|boda/i.test(label) ? "💍" : "📅";

/* ─────────── Datos para la lista ─────────── */

function debtOf(p, cache) {
  if (!cache.has(p.id)) {
    let d = null;
    try { d = personDebtSummary(p); } catch (_) { d = null; }
    cache.set(p.id, d);
  }
  return cache.get(p.id);
}

/**
 * Filtra y ordena las personas según peopleUiState.
 * @returns {{ list: Array, debts: Map, openCount: Map, circlesPresent: string[] }}
 */
export function filterAndSortPeople(people, logList = [], state = peopleUiState) {
  const live = people.filter((p) => !p.deleted);
  const debts = new Map();
  const openCount = new Map();
  for (const e of logList) {
    if (!isOpenEntry(e) || e.entityType !== "person") continue;
    const id = String(e.entityKey || "").slice(7);
    openCount.set(id, (openCount.get(id) || 0) + 1);
  }
  const circlesPresent = Object.keys(PEOPLE_CIRCLES).filter((c) => live.some((p) => p.circle === c));

  const q = normName(state.query || "");
  let list = live.filter((p) => {
    if (q) {
      const hay = normName([p.name, ...(p.aliases || []), p.relation || "", p.note || ""].join(" "));
      if (!hay.includes(q)) return false;
    }
    switch (state.filter) {
      case "open": return (openCount.get(p.id) || 0) > 0;
      case "norel": return !String(p.relation || "").trim();
      case "debt": return !!debtOf(p, debts);
      default:
        if (String(state.filter).startsWith("circle:")) return p.circle === state.filter.slice(7);
        return true;
    }
  });

  const act = state.sort === "recent" ? lastActivityByPerson(logList) : {};
  const byName = (a, b) => a.name.localeCompare(b.name);
  if (state.sort === "alpha") list.sort(byName);
  else if (state.sort === "closeness") list.sort((a, b) => closenessOf(b) - closenessOf(a) || byName(a, b));
  else list.sort((a, b) => String(act[b.id] || "").localeCompare(String(act[a.id] || "")) || closenessOf(b) - closenessOf(a) || byName(a, b));

  return { list, debts, openCount, circlesPresent };
}

/* ─────────── Fila: chips de círculo, cercanía, vínculo, deuda ─────────── */

export function renderPersonMeta(p, { byId, debts }) {
  const bits = [];
  if (p.circle && PEOPLE_CIRCLES[p.circle]) bits.push(`<span class="ncPplCircle">${PEOPLE_CIRCLES[p.circle].icon} ${esc(PEOPLE_CIRCLES[p.circle].label)}</span>`);
  if (p.closeness) bits.push(`<span class="ncPplDots" title="Cercanía: ${esc(CLOSENESS_LEVELS[p.closeness])}">${dots(p.closeness)}</span>`);
  for (const l of (p.links || []).slice(0, 2)) {
    const other = byId.get(l.personId);
    if (other && !other.deleted) bits.push(`<span class="ncPplLink">🔗 ${esc(l.label || "vínculo")} de: ${esc(other.name)}</span>`);
  }
  const d = debts ? debtOf(p, debts) : null;
  if (d) bits.push(`<span class="ncPplDebt ${d.balance > 0 ? "ncPplDebt--in" : "ncPplDebt--out"}" title="Desde Finanzas (solo lectura)">💰 ${esc(d.label)}</span>`);
  return bits.length ? `<div class="ncPplMeta">${bits.join("")}</div>` : "";
}

/* ─────────── Barra: buscador, filtros, orden ─────────── */

export function renderPeopleToolbar({ circlesPresent = [], total = 0 } = {}) {
  if (total < 2) return "";
  const chip = (key, label) => `<button class="ncTlChip ${peopleUiState.filter === key ? "ncTlChip--on" : ""}" data-ppl="filter" data-key="${esc(key)}">${label}</button>`;
  return `
    <div class="ncPplTools">
      <input id="ncPplSearch" class="ncSettingsInput" type="search" placeholder="🔎 Buscar por nombre, apodo o relación…" value="${esc(peopleUiState.query)}" />
      <div class="ncTlChips">
        ${chip("all", "Todos")}${chip("open", "Con 👀")}${chip("norel", "Sin relación")}${chip("debt", "💰 Con deuda")}
        ${circlesPresent.map((c) => chip(`circle:${c}`, `${PEOPLE_CIRCLES[c].icon} ${esc(PEOPLE_CIRCLES[c].label)}`)).join("")}
      </div>
      <label class="ncPplSort">Ordenar
        <select class="ncSettingsInput" data-ppl-sort>
          ${PEOPLE_SORTS.map(([k, l]) => `<option value="${k}" ${peopleUiState.sort === k ? "selected" : ""}>${l}</option>`).join("")}
        </select>
      </label>
    </div>`;
}

/* ─────────── Formulario: círculo, cercanía, vínculos, fechas ─────────── */

function circleChips(current = "") {
  return `
    <div class="ncPplField">
      <div class="ncPplLabel">Círculo</div>
      <input type="hidden" data-person-field="circle" value="${esc(current)}" />
      <div class="ncPplCircles">
        ${Object.entries(PEOPLE_CIRCLES).map(([k, c]) => `<button type="button" class="ncTlChip ${current === k ? "ncTlChip--on" : ""}" data-ppl="circle-pick" data-key="${k}">${c.icon} ${esc(c.label)}</button>`).join("")}
      </div>
    </div>`;
}

function closenessSeg(current = 0) {
  return `
    <div class="ncPplField">
      <div class="ncPplLabel">Cercanía</div>
      <input type="hidden" data-person-field="closeness" value="${current || ""}" />
      <div class="ncLogSeg">
        ${[3, 2, 1].map((n) => `<button type="button" class="ncLogSegBtn ncPplSegBtn ${current === n ? "ncLogSegBtn--on" : ""}" data-ppl="closeness-pick" data-key="${n}"><span>${esc(CLOSENESS_LEVELS[n])}</span><span class="ncPplSegDots">${dots(n)}</span></button>`).join("")}
      </div>
    </div>`;
}

function linkRow(l, byId) {
  const other = byId.get(l.personId);
  if (!other || other.deleted) return "";
  return `<div class="ncPplRow" data-ppl-link="${esc(l.personId)}" data-label="${esc(l.label || "")}"><span>🔗 ${esc(l.label || "vínculo")} de <b>${esc(other.name)}</b></span><button type="button" class="ncGhostBtn" data-ppl="row-remove" title="Quitar">✕</button></div>`;
}

function dateRow(k) {
  return `<div class="ncPplRow" data-ppl-date="${esc(k.date)}" data-label="${esc(k.label)}" data-repeat="${k.repeat === "once" ? "once" : "yearly"}"><span>${keyDateIcon(k.label)} ${esc(k.label)} · ${esc(keyDateText(k))} · ${k.repeat === "once" ? "una vez" : "cada año"}</span><button type="button" class="ncGhostBtn" data-ppl="row-remove" title="Quitar">✕</button></div>`;
}

/** Campos extra del formulario de persona. full=false → solo círculo y cercanía (para "+ Persona"). */
export function renderPersonFormExtras(p = {}, people = [], { full = true } = {}) {
  const byId = new Map(people.map((x) => [x.id, x]));
  const others = people.filter((x) => !x.deleted && x.id !== p.id).sort((a, b) => a.name.localeCompare(b.name));
  const base = circleChips(p.circle || "") + closenessSeg(Number(p.closeness) || 0);
  if (!full) return base;
  return `${base}
    <div class="ncPplField">
      <div class="ncPplLabel">Vínculos con otras personas</div>
      <div class="ncPplRows" data-ppl-links>${(p.links || []).map((l) => linkRow(l, byId)).join("")}</div>
      ${others.length ? `<div class="ncNowRow ncPplAddRow">
        <select class="ncSettingsInput" data-ppl-new="link-person"><option value="">Persona…</option>${others.map((o) => `<option value="${esc(o.id)}">${esc(o.name)}</option>`).join("")}</select>
        <input class="ncSettingsInput" data-ppl-new="link-label" maxlength="40" placeholder="relación (ej. hermana)" />
        <button type="button" class="ncActionBtn" data-ppl="link-add">＋</button>
      </div>` : `<div class="ncNowHint">Añade a más personas para poder vincularlas.</div>`}
    </div>
    <div class="ncPplField">
      <div class="ncPplLabel">Fechas clave</div>
      <div class="ncPplRows" data-ppl-dates>${(p.keyDates || []).map(dateRow).join("")}</div>
      <div class="ncNowRow ncPplAddRow">
        <input class="ncSettingsInput" data-ppl-new="date-label" maxlength="40" placeholder="Cumpleaños" />
        <input class="ncSettingsInput" data-ppl-new="date-value" maxlength="10" placeholder="día/mes (ej. 6/12 o 6/12/1997)" />
        <select class="ncSettingsInput" data-ppl-new="date-repeat"><option value="yearly">Anual</option><option value="once">Una vez</option></select>
        <button type="button" class="ncActionBtn" data-ppl="date-add">＋</button>
      </div>
    </div>`;
}

/** Acepta "06-12", "6/12", "1997-12-06" o "06/12/1997" (día/mes, como se escribe en Perú). */
export function parseKeyDateInput(raw) {
  const s = String(raw || "").trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = s.match(/^(\d{1,2})-(\d{1,2})$/);
  if (m) return `${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  m = s.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?$/);
  if (m) return `${m[3] ? `${m[3]}-` : ""}${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return "";
}

/**
 * Clics de los formularios de persona (solo DOM). Devuelve true si lo manejó.
 * Los clics de filtros devuelven "rerender" para que la vista se vuelva a pintar.
 */
export function handlePeopleClick(btn, { people = [] } = {}) {
  const act = btn.dataset.ppl;
  const card = btn.closest("[data-person-card]");
  switch (act) {
    case "filter":
      peopleUiState.filter = peopleUiState.filter === btn.dataset.key && btn.dataset.key !== "all" ? "all" : btn.dataset.key;
      return "rerender";
    case "circle-pick": {
      const input = card?.querySelector('[data-person-field="circle"]');
      if (!input) return true;
      const on = input.value === btn.dataset.key;
      input.value = on ? "" : btn.dataset.key;
      card.querySelectorAll('[data-ppl="circle-pick"]').forEach((b) => b.classList.toggle("ncTlChip--on", !on && b === btn));
      return true;
    }
    case "closeness-pick": {
      const input = card?.querySelector('[data-person-field="closeness"]');
      if (!input) return true;
      const on = input.value === btn.dataset.key;
      input.value = on ? "" : btn.dataset.key;
      card.querySelectorAll('[data-ppl="closeness-pick"]').forEach((b) => b.classList.toggle("ncLogSegBtn--on", !on && b === btn));
      return true;
    }
    case "merge-toggle": {
      const panel = card?.querySelector("[data-ppl-merge]");
      if (!panel) return true;
      const show = panel.hasAttribute("hidden");
      panel.toggleAttribute("hidden", !show);
      card.querySelector(".ncPplMergeBtn")?.toggleAttribute("hidden", show);
      return true;
    }
    case "row-remove":
      btn.closest(".ncPplRow")?.remove();
      return true;
    case "link-add": {
      const sel = card?.querySelector('[data-ppl-new="link-person"]');
      const lab = card?.querySelector('[data-ppl-new="link-label"]');
      const box = card?.querySelector("[data-ppl-links]");
      if (!sel?.value || !box) return true;
      if (box.querySelector(`[data-ppl-link="${CSS.escape(sel.value)}"]`)) return true;
      if (box.querySelectorAll("[data-ppl-link]").length >= 8) return true;
      const byId = new Map(people.map((x) => [x.id, x]));
      box.insertAdjacentHTML("beforeend", linkRow({ personId: sel.value, label: String(lab?.value || "").trim().slice(0, 40) }, byId));
      sel.value = "";
      if (lab) lab.value = "";
      return true;
    }
    case "date-add": {
      const lab = card?.querySelector('[data-ppl-new="date-label"]');
      const val = card?.querySelector('[data-ppl-new="date-value"]');
      const rep = card?.querySelector('[data-ppl-new="date-repeat"]');
      const box = card?.querySelector("[data-ppl-dates]");
      const date = parseKeyDateInput(val?.value);
      if (!box) return true;
      if (!date) { val?.classList.add("ncPplBad"); val?.focus(); return true; }
      val.classList.remove("ncPplBad");
      if (box.querySelectorAll("[data-ppl-date]").length >= 5) return true;
      box.insertAdjacentHTML("beforeend", dateRow({ label: String(lab?.value || "").trim().slice(0, 40) || "Cumpleaños", date, repeat: rep?.value === "once" ? "once" : "yearly" }));
      if (lab) lab.value = "";
      val.value = "";
      return true;
    }
    default:
      return false;
  }
}

/** Lee círculo, cercanía, vínculos y fechas del formulario (solo los campos que existen). */
export function collectPersonExtras(card) {
  if (!card) return {};
  const out = {};
  const circle = card.querySelector('[data-person-field="circle"]');
  if (circle) out.circle = circle.value || "";
  const close = card.querySelector('[data-person-field="closeness"]');
  if (close) out.closeness = close.value ? Number(close.value) : null;
  const links = card.querySelector("[data-ppl-links]");
  if (links) out.links = [...links.querySelectorAll("[data-ppl-link]")].map((r) => ({ personId: r.dataset.pplLink, label: r.dataset.label || "" }));
  const dates = card.querySelector("[data-ppl-dates]");
  if (dates) out.keyDates = [...dates.querySelectorAll("[data-ppl-date]")].map((r) => ({ label: r.dataset.label || "", date: r.dataset.pplDate, repeat: r.dataset.repeat }));
  return out;
}

/* ─────────── 🔀 Fusionar duplicados ─────────── */

/**
 * Panel (oculto hasta tocar "🔀 Fusionar…") para juntar a esta persona dentro de otra.
 * counts: Map personId → cuántas entradas tiene su línea.
 */
export function renderMergePanel(p, people = [], counts = new Map()) {
  const others = people.filter((x) => !x.deleted && x.id !== p.id).sort((a, b) => a.name.localeCompare(b.name));
  if (!others.length) return "";
  const n = counts.get(p.id) || 0;
  return `
    <button type="button" class="ncGhostBtn ncPplMergeBtn" data-ppl="merge-toggle">🔀 Fusionar con otra persona…</button>
    <div class="ncPplMerge" data-ppl-merge hidden>
      <div class="ncPplLabel">🔀 Fusionar personas</div>
      <div class="ncPplMergeLine">Juntar a <b>${esc(p.name)}</b> (${n} entrada${n === 1 ? "" : "s"}) dentro de</div>
      <select class="ncSettingsInput" data-ppl-merge-into data-from-name="${esc(p.name)}" data-from-count="${n}">
        <option value="">Elige a la persona…</option>
        ${others.map((o) => `<option value="${esc(o.id)}" data-count="${counts.get(o.id) || 0}">${esc(o.name)} (${counts.get(o.id) || 0})</option>`).join("")}
      </select>
      <div class="ncNowHint" data-ppl-merge-preview>Elige con quién juntarla para ver qué pasa.</div>
      <div class="ncNowRow">
        <button type="button" class="ncActionBtn ncActionBtnPrimary" data-now="person-merge" data-id="${esc(p.id)}" disabled>Fusionar</button>
        <button type="button" class="ncActionBtn" data-ppl="merge-toggle">Cancelar</button>
      </div>
    </div>`;
}

/** Texto de lo que hará la fusión (se actualiza al elegir la persona destino). */
export function mergePreviewText(fromName, fromCount, intoName, intoCount) {
  const total = fromCount + intoCount;
  return `“${fromName}” queda como apodo de ${intoName}. ${fromCount ? `Sus ${fromCount} entrada${fromCount === 1 ? "" : "s"} pasan a la línea de ${intoName} (${total} en total). ` : ""}Vínculos, fechas y notas se suman sin perder nada. En tus otros dispositivos se corrige solo al sincronizar. No se puede deshacer con un toque.`;
}

/** Al elegir destino en el panel de fusión: actualizar el texto y habilitar el botón. */
export function handleMergeSelect(target) {
  if (!target?.matches?.("[data-ppl-merge-into]")) return false;
  const panel = target.closest("[data-ppl-merge]");
  const opt = target.selectedOptions?.[0];
  const btn = panel?.querySelector('[data-now="person-merge"]');
  const prev = panel?.querySelector("[data-ppl-merge-preview]");
  if (!target.value || !opt) {
    if (btn) btn.disabled = true;
    if (prev) prev.textContent = "Elige con quién juntarla para ver qué pasa.";
    return true;
  }
  const intoName = opt.textContent.replace(/\s*\(\d+\)$/, "");
  if (prev) prev.textContent = mergePreviewText(target.dataset.fromName || "", Number(target.dataset.fromCount) || 0, intoName, Number(opt.dataset.count) || 0);
  if (btn) btn.disabled = false;
  return true;
}

/* ─────────── Hoy: 🎂 Próximas fechas ─────────── */

export function renderUpcomingDatesCard(people, today) {
  let up = [];
  try { up = upcomingKeyDates(people, today, 7); } catch (_) { up = []; }
  if (!up.length) return "";
  return `
    <section class="ncNowSection ncPplUpcoming">
      <div class="ncNowSectionHead"><h3>🎂 Próximas fechas</h3></div>
      ${up.map((u) => `
        <div class="ncPplUpItem">
          <span class="ncPplUpIcon">${keyDateIcon(u.label)}</span>
          <div class="ncPersonBody">
            <div class="ncPersonName">${esc(u.label)} · ${esc(u.person.name)}${u.years ? ` <span class="ncPersonAlias">· ${u.years} años</span>` : ""}</div>
            <div class="ncPersonRel">${esc(inDaysLabel(u))}</div>
          </div>
        </div>`).join("")}
    </section>`;
}

export const PEOPLE_UI_CSS = `
  .ncPplTools { display: flex; flex-direction: column; gap: 8px; margin: 8px 0 10px; }
  .ncPplSort { display: flex; align-items: center; gap: 8px; font-size: 12px; opacity: .85; }
  .ncPplSort select { width: auto; flex: 0 1 auto; padding: 6px 8px; }
  .ncPplMeta { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 5px; font-size: 11px; }
  .ncPplMeta > span { padding: 2px 8px; border-radius: 999px; background: rgba(255,255,255,.06); border: 1px solid rgba(255,255,255,.08); white-space: nowrap; }
  .ncPplMeta .ncPplDots { letter-spacing: 1px; color: #c4b5fd; background: none; border: none; padding: 2px 0; }
  .ncPplDebt--in { color: #6ee7b7; border-color: rgba(52,211,153,.35) !important; background: rgba(52,211,153,.10) !important; }
  .ncPplDebt--out { color: #fcd34d; border-color: rgba(251,191,36,.35) !important; background: rgba(251,191,36,.10) !important; }
  .ncPplField { display: flex; flex-direction: column; gap: 6px; }
  .ncPplLabel { font-size: 12px; font-weight: 700; opacity: .8; }
  .ncPplCircles { display: flex; flex-wrap: wrap; gap: 6px; }
  .ncPplSegBtn { display: flex; flex-direction: column; align-items: center; gap: 2px; }
  .ncPplSegDots { font-size: 10px; letter-spacing: 1px; opacity: .8; }
  .ncPplRows { display: flex; flex-direction: column; gap: 6px; }
  .ncPplRows:empty { display: none; }
  .ncPplRow { display: flex; align-items: center; gap: 8px; justify-content: space-between; font-size: 13px; padding: 6px 10px; border-radius: 10px; background: rgba(124,92,255,.10); border: 1px solid rgba(124,92,255,.25); }
  .ncPplAddRow { flex-wrap: wrap; }
  .ncPplAddRow > .ncSettingsInput { flex: 1 1 110px; min-width: 0; }
  .ncPplAddRow > .ncActionBtn { flex: 0 0 auto; }
  .ncPplBad { border-color: #fb7185 !important; }
  .ncPplMergeBtn { align-self: flex-start; }
  .ncPplMerge { display: flex; flex-direction: column; gap: 8px; padding: 10px; border-radius: 12px; background: rgba(124,92,255,.08); border: 1px dashed rgba(124,92,255,.45); }
  .ncPplMerge[hidden], .ncPplMergeBtn[hidden] { display: none; }
  .ncPplMergeLine { font-size: 13px; }
  .ncPplUpItem { display: flex; align-items: center; gap: 10px; padding: 8px 10px; border-radius: 12px; background: rgba(255,255,255,.04); border: 1px solid rgba(255,255,255,.08); margin-top: 6px; }
  .ncPplUpIcon { font-size: 20px; }
`;
