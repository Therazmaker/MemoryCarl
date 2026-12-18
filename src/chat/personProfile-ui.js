/**
 * personProfile-ui.js — La ficha de una persona y lo que la hace útil:
 *  - Fila de la lista con avatar y estado ("hoy", "hace 16 d", "💤 41 d").
 *  - ✨ Hoy con tu gente (arriba de la lista).
 *  - Ficha: última vez, ritmo, momentos, acciones de un toque, 🧠 cuánto la conoce Carl,
 *    lo que Carl sabe, 🎁 gustos / ideas de regalo, fechas y su línea de tiempo.
 *  - ✅ Hablé hoy (hoja de abajo) con ritmo de contacto.
 *  - 🎙 Entrevista: Carl pregunta, el usuario responde, se revisa lo anotado y se guarda.
 */

import { loadPeople, CLOSENESS_LEVELS, upcomingKeyDates } from "./peopleDirectory.js";
import { loadLog, entriesFor, isOpenEntry, lastActivityByPerson } from "./entityLog.js";
import { todayLocalStr } from "./lifeDates.js";
import { loadChatLog, clearChatMessages } from "./chatLog.js";
import {
  CADENCE_OPTIONS, CONTACT_CHANNELS, cadenceOf, cadenceShort, cadenceLabel, contactStatus,
  logContact, undoContact, setCadence, addLike, removeLike, removeFact, knowledgeOf, KNOW_LAYERS, FACT_LAYERS,
  applyFindingsTo, saveInterviewFindings, peopleAttention, mentionNudge, mentionToMoment,
} from "./personProfile.js";
import { loadMentions, mentionsFor, lastMentionByPerson, weeklyMentionCounts, mentionText, mentionDayLabel, deleteMention, daysFrom } from "./mentionStore.js";
import { askInterview, QUESTIONS_PER_SESSION, findingTag, findingIcon } from "./personInterview.js";
import { resolveAiEngine } from "./entityLogAi.js";
import { themeStats, solveSuggestion, removePersonTheme, SOLVE_MIN_TIMES } from "./personThemes.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

export const ppState = {
  profileId: null,   // ficha abierta
  contact: null,     // { personId } hoja "✅ Hablé hoy"
  interview: null,   // entrevista en curso (ver startInterview)
  mentionsOpen: null, // personId con todas sus menciones a la vista
  story: null,       // 📝 Contar algo en curso (ver personStory-ui.js)
  themeOpen: null,   // id del tema 🔁 abierto en la ficha
};

/* ─────────── Avatar ─────────── */

const CIRCLE_COLORS = {
  familia: ["#3b2f6b", "#c4b5fd"],
  pareja: ["#5b2140", "#f9a8d4"],
  amigos: ["#17453a", "#6ee7b7"],
  trabajo: ["#1e3a5f", "#93c5fd"],
  salud: ["#4a3a14", "#fcd34d"],
  otro: ["#2a2f42", "#cbd5e1"],
};

export function initials(name = "") {
  const w = String(name).trim().split(/\s+/).filter(Boolean);
  if (!w.length) return "?";
  if (w.length === 1) return w[0].slice(0, 2).toUpperCase();
  return (w[0][0] + w[1][0]).toUpperCase();
}

export function avatarHtml(p, { size = "", dot = "" } = {}) {
  const [bg, fg] = CIRCLE_COLORS[p?.circle] || CIRCLE_COLORS.otro;
  return `<div class="ncPpAv ${size ? `ncPpAv--${size}` : ""}" style="background:${bg};color:${fg}">${esc(initials(p?.name))}${dot ? `<i class="ncPpDot ncPpDot--${dot}"></i>` : ""}</div>`;
}

/* ─────────── Fila de la lista ─────────── */

const levelClass = (lv) => ({ ok: "ok", warn: "warn", bad: "bad" }[lv] || "none");

/** Fila compacta: avatar, nombre, relación, pistas y estado de contacto. Toca → ficha. */
export function renderPersonListRow(p, { logList = [], lastAct = {}, metaHtml = "", today = todayLocalStr(), upcoming = new Map() } = {}) {
  const st = contactStatus(p, lastAct, today);
  const open = entriesFor(`person:${p.id}`, logList).filter(isOpenEntry).length;
  const up = upcoming.get(p.id);
  const hints = [
    p.relation ? esc(p.relation) : `<em>sin decir quién es</em>`,
    up ? `${/cumple/i.test(up.label) ? "🎂" : "📅"} ${up.inDays === 0 ? "hoy" : up.inDays === 1 ? "mañana" : `en ${up.inDays} d`}` : "",
    open ? `👀 ${open}` : "",
    p.source === "user" ? "" : `<span class="ncPersonSrc">${p.source === "carl" ? "lo anotó Carl" : "de tus neuronas"}</span>`,
  ].filter(Boolean).join(" · ");
  return `
    <div class="ncPerson ncPpRow" data-pp="open" data-id="${esc(p.id)}" role="button" tabindex="0">
      ${avatarHtml(p, { dot: st.level === "none" ? "" : levelClass(st.level) })}
      <div class="ncPersonBody">
        <div class="ncPersonName">${esc(p.name)}${p.aliases?.length ? ` <span class="ncPersonAlias">(${esc(p.aliases.join(", "))})</span>` : ""}</div>
        <div class="ncPersonRel">${hints}</div>
        ${metaHtml}
      </div>
      <span class="ncPpSt ncPpSt--${levelClass(st.level)}" title="${st.last ? `Último registro: ${esc(st.last)}` : "Sin nada en su línea todavía"}">${esc(st.label)}</span>
    </div>`;
}

/** Datos compartidos para pintar la lista (una sola pasada). */
export function listContext(people, logList, today = todayLocalStr()) {
  const upcoming = new Map();
  try {
    for (const u of upcomingKeyDates(people, today, 7)) if (!upcoming.has(u.person.id)) upcoming.set(u.person.id, u);
  } catch (_) {}
  return { logList, lastAct: lastActivityByPerson(logList), today, upcoming };
}

/** Encabezado de grupo cuando la lista va por cercanía. */
export function groupHeader(closeness) {
  const icon = closeness === 3 ? "❤️" : closeness === 2 ? "🫂" : "🌙";
  return `<div class="ncPpGroup">${icon} ${esc(CLOSENESS_LEVELS[closeness] || "").toUpperCase()}</div>`;
}

/* ─────────── ✨ Hoy con tu gente ─────────── */

export function renderAttentionCard({ people = loadPeople(), logList = loadLog(), today = todayLocalStr(), compact = false } = {}) {
  let items = [];
  try { items = peopleAttention({ people, logList, today }); } catch (_) { items = []; }
  if (!items.length) return "";
  if (compact) {
    return `<button class="ncNowRadarShortcut ncPpAttShortcut" data-pp="goto-people"><span>✨ <b>Hoy con tu gente:</b> ${items.length} cosa${items.length === 1 ? "" : "s"}</span><span class="ncNowRadarGo">Ver Personas →</span></button>`;
  }
  const action = (it) => it.kind === "cadence" || it.kind === "thinking"
    ? `<button class="ncPpAttAct ncPpAttAct--pr" data-pp="contact-open" data-id="${esc(it.personId)}">✅ Hablé</button>`
    : `<button class="ncPpAttAct" data-pp="open" data-id="${esc(it.personId)}">${it.kind === "due" ? "Revisar" : "Ver"}</button>`;
  return `
    <div class="ncPpAtt">
      <div class="ncPpAttT">✨ Hoy con tu gente</div>
      ${items.map((it) => `
        <div class="ncPpAttItem">
          <span class="ncPpAttIcon">${it.icon}</span>
          <div class="ncPpAttBody"><div><b>${esc(it.name)}</b> ${esc(it.title)}</div><div class="ncPpAttSub">${esc(it.sub)}</div></div>
          ${action(it)}
        </div>`).join("")}
    </div>`;
}

/* ─────────── Ficha ─────────── */

function keyDateText(k) {
  const m = String(k.date || "").match(/^(?:(\d{4})-)?(\d{2})-(\d{2})$/);
  if (!m) return k.date;
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]}${m[1] ? ` ${m[1]}` : ""}`;
}

function renderKnowCard(p, k) {
  const started = (p.interviews || []).length > 0;
  const stateTxt = { done: `<span class="ncPpK--done">✓ completo</span>`, partial: `<span class="ncPpK--part">a medias</span>`, empty: `<span class="ncPpK--empty">sin empezar</span>` };
  return `
    <div class="ncPpBox ncPpKnow">
      <div class="ncPpBoxT">🧠 Carl conoce a ${esc(p.name)}</div>
      <div class="ncPpKnowPct">${k.total}%</div>
      <div class="ncPpBar"><i style="width:${k.total}%"></i></div>
      <div class="ncPpLayers">
        ${FACT_LAYERS.map((l) => `<div><span>${KNOW_LAYERS[l].icon} ${esc(KNOW_LAYERS[l].label)}</span>${stateTxt[k.layers[l]?.state || "empty"]}</div>`).join("")}
      </div>
      <button class="ncPpPrimary" data-pp="interview-start" data-id="${esc(p.id)}">🎙 ${started ? "Seguir conociendo a" : "Cuéntale a Carl de"} ${esc(p.name)} · 3 min</button>
    </div>`;
}

function renderFactsBox(p) {
  const facts = (p.facts || []).slice().reverse();
  if (!facts.length) return "";
  const shown = facts.slice(0, 8);
  return `
    <div class="ncPpBox ncPpCarl">
      <div class="ncPpBoxT">🧠 Lo que Carl sabe</div>
      <ul class="ncPpList">
        ${shown.map((f) => `<li><span>${KNOW_LAYERS[f.layer]?.icon || "📝"} ${esc(f.text)}${f.via === "teclado" ? ` <small class="ncPpMuted" title="Lo sacó el Teclado Carl de lo que hablaron">⌨️</small>` : ""}</span><button class="ncPpX" data-pp="fact-remove" data-id="${esc(p.id)}" data-fact="${esc(f.id)}" title="Quitar">✕</button></li>`).join("")}
      </ul>
      ${facts.length > shown.length ? `<div class="ncPpMuted">y ${facts.length - shown.length} más</div>` : ""}
    </div>`;
}

/** ⌨️ Lo último que hablaron por chat (del Teclado Carl), con botón para borrarlo. */
function renderChatBox(p) {
  const e = loadChatLog()[p.id];
  const msgs = e?.messages || [];
  if (!msgs.length) return "";
  const shown = msgs.slice(-6);
  return `
    <div class="ncPpBox">
      <div class="ncPpBoxT">💬 Lo último por ${esc(e.app || "chat")}${e.at ? ` <span class="ncPpMuted">· ${esc(String(e.at).slice(0, 10))}</span>` : ""}</div>
      <ul class="ncPpList">
        ${shown.map((m) => `<li><span>${m.me ? "<b>Yo:</b>" : `<b>${esc(p.name)}:</b>`} ${esc(m.text)}</span></li>`).join("")}
      </ul>
      <div class="ncPpMuted">El Teclado Carl guarda los últimos ${msgs.length} mensajes para que Carl tenga contexto. <button class="ncPpX" data-pp="chatlog-clear" data-id="${esc(p.id)}" title="Borrar estos mensajes">🗑 Borrar</button></div>
    </div>`;
}

function renderLikesBox(p) {
  const likes = p.likes || [];
  return `
    <div class="ncPpBox">
      <div class="ncPpBoxT">🎁 Le gusta / ideas de regalo</div>
      ${likes.length ? `<div class="ncPpChips">${likes.map((l, i) => `<span class="ncPpChip">${esc(l)}<button class="ncPpX" data-pp="like-remove" data-id="${esc(p.id)}" data-index="${i}" title="Quitar">✕</button></span>`).join("")}</div>` : `<div class="ncPpMuted">Todavía nada. Anota lo que le gusta y tendrás ideas para su cumpleaños.</div>`}
      <div class="ncPpAddRow">
        <input class="ncSettingsInput" data-pp-like-input maxlength="80" placeholder="Ej.: café de especialidad, Pearl Jam…" />
        <button class="ncActionBtn" data-pp="like-add" data-id="${esc(p.id)}">＋</button>
      </div>
    </div>`;
}

/**
 * La ficha completa.
 * @param {object} p
 * @param {{ logList?: Array, metaHtml?: string, timelineHtml?: string, debt?: object|null, today?: string }} ctx
 */
export function renderPersonProfile(p, { logList = loadLog(), metaHtml = "", timelineHtml = "", debt = null, today = todayLocalStr() } = {}) {
  const st = contactStatus(p, lastActivityByPerson(logList), today);
  const entries = entriesFor(`person:${p.id}`, logList);
  const k = knowledgeOf(p, logList);
  const cad = cadenceOf(p);
  const dates = p.keyDates || [];
  let mentions = [];
  try { mentions = loadMentions(); } catch (_) { mentions = []; }
  const lastMention = lastMentionByPerson(mentions)[p.id] || null;
  const mDays = lastMention ? Math.max(0, daysFrom(lastMention, today)) : null;
  const nudge = mentionNudge(p, { today, mentions, logList });
  return `
    <div class="ncPpProfile" data-pp-profile="${esc(p.id)}">
      <div class="ncPpTopBar">
        <button class="ncGhostBtn" data-pp="back">‹ Personas</button>
        <button class="ncGhostBtn" data-now="person-edit" data-id="${esc(p.id)}">✏️ Editar</button>
      </div>
      <div class="ncPpHero">
        ${avatarHtml(p, { size: "lg" })}
        <div class="ncPpHeroName">${esc(p.name)}</div>
        <div class="ncPpHeroRel">${p.relation ? esc(p.relation) : `<em>sin decir quién es</em>`}${p.aliases?.length ? ` · le dices ${esc(p.aliases.join(", "))}` : ""}</div>
        ${metaHtml}
      </div>
      <div class="ncPpStats">
        <div title="Según su línea de tiempo"><b class="ncPpSt--${levelClass(st.level)}">${st.days == null ? "—" : st.days === 0 ? "hoy" : `${st.days} d`}</b><small>última vez que hablaron</small></div>
        <div title="Última vez que lo nombraste en el chat"><b class="ncPpMentionNum">${mDays == null ? "—" : mDays === 0 ? "hoy" : mDays === 1 ? "ayer" : `${mDays} d`}</b><small>última vez que lo nombraste</small></div>
        <button data-pp="contact-open" data-id="${esc(p.id)}" title="Cambiar ritmo"><b>${esc(cadenceShort(cad))}</b><small>tu ritmo</small></button>
      </div>
      ${nudge ? `<div class="ncPpBox ncPpKnow ncPpNudge">💡 ${esc(nudge.text)}<div class="ncPpNudgeBtns"><button class="ncPpAttAct ncPpAttAct--pr" data-pp="contact-open" data-id="${esc(p.id)}">✅ Hablé hoy</button></div></div>` : ""}
      <div class="ncPpBtns">
        <button class="ncPpBtn ncPpBtn--pr" data-pp="story-start" data-id="${esc(p.id)}">📝 Contar algo</button>
        <button class="ncPpBtn" data-pp="contact-open" data-id="${esc(p.id)}">✅ Hablé hoy</button>
        <button class="ncPpBtn" data-log="composer-toggle" data-key="person:${esc(p.id)}">＋ Anotar</button>
        <button class="ncPpBtn" data-log="talk" data-key="person:${esc(p.id)}">💬 Hablar con Carl</button>
      </div>
      ${renderSolveBox(p, logList, today)}
      ${renderThemesBox(p, logList, today)}
      ${renderKnowCard(p, k)}
      ${renderMentionsBox(p, mentions, today)}
      ${renderFactsBox(p)}
      ${renderChatBox(p)}
      ${renderLikesBox(p)}
      ${p.note ? `<div class="ncPpBox"><div class="ncPpBoxT">📝 Nota para Carl</div><div class="ncPpText">${esc(p.note)}</div></div>` : ""}
      ${debt ? `<div class="ncPpBox"><div class="ncPpBoxT">💰 Finanzas</div><div class="ncPpText">${esc(debt.label)}${debt.openedAt ? ` · desde ${esc(debt.openedAt)}` : ""}</div></div>` : ""}
      ${dates.length ? `<div class="ncPpBox"><div class="ncPpBoxT">📅 Fechas</div><ul class="ncPpList">${dates.map((d) => `<li><span>${/cumple/i.test(d.label) ? "🎂" : /aniversario|boda/i.test(d.label) ? "💍" : "📅"} ${esc(d.label)} · ${esc(keyDateText(d))}</span></li>`).join("")}</ul></div>` : ""}
      <div class="ncPpBox ncPpTimeline">
        <div class="ncPpBoxT">📜 Momentos <span class="ncPpMuted">· ${entries.length}</span></div>
        ${timelineHtml}
      </div>
      ${ppState.contact?.personId === p.id ? renderContactSheet(p) : ""}
    </div>`;
}

/* ─────────── 🔁 Temas que se repiten ─────────── */

const MONTHS_SHORT = MONTHS;
const dayLabel = (d, today) => {
  const n = daysFrom(d, today);
  if (n === 0) return "hoy";
  if (n === 1) return "ayer";
  const [y, m, dd] = d.split("-").map(Number);
  return `${dd} ${MONTHS_SHORT[m - 1]}${String(y) !== today.slice(0, 4) ? ` ${y}` : ""}`;
};

function renderSolveBox(p, logList, today) {
  let s = null;
  try { s = solveSuggestion(p, logList, today); } catch (_) { s = null; }
  if (!s) return "";
  return `
    <div class="ncPpBox ncPpSolve">
      🧭 <b>${esc(s.theme.icon)} ${esc(s.theme.label)}</b> salió ${s.recent} veces este mes. ¿Lo vemos con calma? Carl ya sabe lo que pasó cada vez.
      <div class="ncPpThBtns">
        <button class="ncPpAttAct ncPpAttAct--pr" data-pp="theme-solve" data-id="${esc(p.id)}" data-theme="${esc(s.theme.id)}">🧭 Resolverlo con Carl</button>
        <button class="ncPpAttAct" data-pp="theme-toggle" data-id="${esc(p.id)}" data-theme="${esc(s.theme.id)}">Ver las ${s.recent} veces</button>
      </div>
    </div>`;
}

export function renderThemesBox(p, logList = loadLog(), today = todayLocalStr()) {
  let stats = [];
  try { stats = themeStats(p, logList, today); } catch (_) { stats = []; }
  if (!stats.length) return "";
  return `
    <div class="ncPpBox ncPpThemes">
      <div class="ncPpBoxT"><span>🔁 Temas que se repiten</span><span class="ncPpMuted">${stats.length}</span></div>
      ${stats.map((s) => {
        const open = ppState.themeOpen === s.theme.id;
        const hot = s.recent >= SOLVE_MIN_TIMES;
        return `
        <button class="ncPpThRow" data-pp="theme-toggle" data-id="${esc(p.id)}" data-theme="${esc(s.theme.id)}">
          <span class="ncPpThIcon">${esc(s.theme.icon)}</span>
          <span class="ncPpThBody"><span class="ncPpThName">${esc(s.theme.label)}</span><br><span class="ncPpThSub">último: ${esc(dayLabel(s.last, today))}${s.open ? ` · ${s.open} pendiente${s.open === 1 ? "" : "s"}` : ""}</span></span>
          <span class="ncPpThCount ${hot ? "ncPpThCount--hot" : ""}">${s.recent ? `${s.recent} en 30 d` : `${s.total} en total`}</span>
        </button>
        ${open ? `
        <div class="ncPpThOpen">
          ${s.entries.slice(0, 10).map((e) => `<div class="ncPpThEntry"><span>${esc(dayLabel(e.date, today))}</span><span>${LOG_KIND_ICON[e.kind] || "📌"} ${esc(e.what)}${e.status === "open" ? ` <em class="ncPpMuted">· abierto</em>` : ""}</span></div>`).join("")}
          <div class="ncPpThBtns">
            <button class="ncPpAttAct ncPpAttAct--pr" data-pp="theme-solve" data-id="${esc(p.id)}" data-theme="${esc(s.theme.id)}">🧭 Resolverlo con Carl</button>
            <button class="ncPpAttAct" data-pp="theme-remove" data-id="${esc(p.id)}" data-theme="${esc(s.theme.id)}" title="Los momentos se quedan, sin tema">Quitar tema</button>
          </div>
        </div>` : ""}`;
      }).join("")}
    </div>`;
}

const LOG_KIND_ICON = { hecho: "📌", favor: "🤝", conflicto: "⚡", promesa: "🗣", vigilar: "👀" };

/* ─────────── 💭 Lo nombraste ─────────── */

const MONTHS_LONG = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

function mentionRow(m, today, { full = false } = {}) {
  return `
    <div class="ncPpMRow">
      <span class="ncPpMDay">${esc(mentionDayLabel(m.date, today))}</span>
      <span class="ncPpMText">${esc(mentionText(m))}${m.count > 1 ? ` <span class="ncPpMuted">×${m.count}</span>` : ""}</span>
      ${full ? (m.momentId ? `<span class="ncPpMini ncPpMini--done">📌 en la línea</span>` : `<button class="ncPpMini" data-pp="mention-moment" data-id="${esc(m.id)}" title="Pasar a la línea de tiempo">📌 Momento</button>`) + `<button class="ncPpX" data-pp="mention-remove" data-id="${esc(m.id)}" title="Quitar">✕</button>` : ""}
    </div>`;
}

export function renderMentionsBox(p, mentions = loadMentions(), today = todayLocalStr()) {
  const list = mentionsFor(p.id, mentions);
  if (!list.length) {
    return `<div class="ncPpBox ncPpMent"><div class="ncPpBoxT">💭 Lo nombraste</div><div class="ncPpMuted">Cada vez que nombres a ${esc(p.name)} en el chat se anota aquí solo: el día y de qué fue.</div></div>`;
  }
  const weeks = weeklyMentionCounts(p.id, { weeks: 8, today, list: mentions });
  const max = Math.max(1, ...weeks);
  const open = ppState.mentionsOpen === p.id;
  let body;
  if (!open) {
    body = list.slice(0, 3).map((m) => mentionRow(m, today)).join("");
  } else {
    // Esta semana y luego por mes
    const groups = [];
    for (const m of list) {
      const label = daysFrom(m.date, today) < 7 ? "Esta semana" : `${MONTHS_LONG[Number(m.date.slice(5, 7)) - 1]} ${m.date.slice(0, 4) === today.slice(0, 4) ? "" : m.date.slice(0, 4)}`.trim();
      let g = groups.find((x) => x.label === label);
      if (!g) groups.push(g = { label, items: [] });
      g.items.push(m);
    }
    body = groups.map((g) => `<div class="ncPpMGroup">${esc(g.label)} · ${g.items.reduce((s, m) => s + (m.count || 1), 0)}</div>${g.items.map((m) => mentionRow(m, today, { full: true })).join("")}`).join("");
  }
  const total = list.reduce((s, m) => s + (m.count || 1), 0);
  return `
    <div class="ncPpBox ncPpMent">
      <div class="ncPpBoxT"><span>💭 Lo nombraste</span><span class="ncPpMuted">últimas 8 semanas</span></div>
      <div class="ncPpSpark" title="Veces por semana">${weeks.map((w) => `<i class="${w ? "" : "z"}" style="height:${w ? Math.max(18, Math.round((w / max) * 100)) : 10}%"></i>`).join("")}</div>
      ${body}
      <button class="ncPpMore" data-pp="mentions-toggle" data-id="${esc(p.id)}">${open ? "Ver menos ▴" : `Ver todo · ${list.length} día${list.length === 1 ? "" : "s"}, ${total} ${total === 1 ? "vez" : "veces"} →`}</button>
    </div>`;
}

/* ─────────── ✅ Hablé hoy ─────────── */

export function renderContactSheet(p) {
  const cad = p.cadenceDays != null ? cadenceOf(p) : null;
  const def = cadenceOf({ ...p, cadenceDays: undefined });
  const cur = cad == null ? def : cad;
  return `
    <div class="ncPpDim" data-pp="contact-close"></div>
    <div class="ncPpSheet" data-pp-sheet>
      <div class="ncPpSheetT">✅ Hablé con ${esc(p.name)}</div>
      <input type="hidden" data-pp-field="channel" value="chat" />
      <div class="ncPpSeg">
        ${Object.entries(CONTACT_CHANNELS).map(([key, c]) => `<button type="button" class="${key === "chat" ? "on" : ""}" data-pp="seg" data-field="channel" data-key="${key}">${c.icon} ${esc(c.label)}</button>`).join("")}
      </div>
      <input class="ncSettingsInput" data-pp-field="note" maxlength="220" placeholder="¿De qué hablaron? (opcional)…" />
      <div class="ncPpSheetSub">⏱ ¿Cada cuánto quieres saber de ${esc(p.name)}?</div>
      <input type="hidden" data-pp-field="cadence" value="${cur}" />
      <div class="ncPpSeg">
        ${CADENCE_OPTIONS.map(([d, l]) => `<button type="button" class="${d === cur ? "on" : ""}" data-pp="seg" data-field="cadence" data-key="${d}">${esc(l)}</button>`).join("")}
      </div>
      <div class="ncPpMuted">Por defecto según cercanía: Núcleo 2 sem · Frecuente 1 mes · Lejana libre${cad == null ? ` (ahora: ${esc(cadenceLabel(def))})` : ""}.</div>
      <div class="ncPpSheetBtns">
        <button class="ncPpPrimary" data-pp="contact-save" data-id="${esc(p.id)}">Guardar</button>
        <button class="ncActionBtn" data-pp="cadence-only" data-id="${esc(p.id)}" title="Guardar solo el ritmo, sin anotar que hablaron">Solo el ritmo</button>
        <button class="ncActionBtn" data-pp="contact-close">Cancelar</button>
      </div>
    </div>`;
}

/* ─────────── 🎙 Entrevista ─────────── */

const answersOf = (iv) => (iv?.turns || []).filter((t) => t.role === "me" && !t.skip).length;
const allFound = (iv) => (iv?.turns || []).flatMap((t) => (t.role === "me" ? t.found || [] : []));

export function renderInterview(p) {
  const iv = ppState.interview;
  if (!iv || iv.personId !== p.id) return "";
  if (iv.done) return renderInterviewSummary(p, iv);
  const layer = KNOW_LAYERS[iv.layer] || { icon: "✨", label: "Algo nuevo" };
  const n = answersOf(iv);
  const last = iv.turns[iv.turns.length - 1];
  const quick = !iv.loading && last?.role === "carl" ? last.quick || [] : [];
  return `
    <div class="ncPpInterview" data-pp-interview>
      <div class="ncPpTopBar">
        ${avatarHtml(p)}
        <div class="ncPpIvHead"><div class="ncPersonName">Conociendo a ${esc(p.name)}</div><div class="ncPersonRel">${layer.icon} ${esc(layer.label)}</div></div>
        <button class="ncGhostBtn" data-pp="interview-pause">${allFound(iv).some((f) => !f.off) ? "Terminar" : "Salir"}</button>
      </div>
      <div class="ncPpProg">${Array.from({ length: QUESTIONS_PER_SESSION }, (_, i) => `<i class="${i < n ? "on" : ""}"></i>`).join("")}</div>
      <div class="ncPpChat">
        ${iv.turns.map((t, i) => t.role === "carl"
          ? `<div class="ncPpB ncPpB--c">${esc(t.text)}</div>`
          : `<div class="ncPpB ncPpB--u ${t.skip ? "ncPpB--skip" : ""}">${esc(t.text)}</div>${(t.found || []).length ? `<div class="ncPpGot"><span class="ncPpGotL">Anoté:</span>${t.found.map((f, j) => `<button class="ncPpGotChip ${f.off ? "off" : ""}" data-pp="found-toggle" data-turn="${i}" data-index="${j}" title="${f.off ? "Volver a anotar" : "No anotar esto"}">${findingIcon(f)} ${esc(f.text)} ${f.off ? "↺" : "✕"}</button>`).join("")}</div>` : ""}`).join("")}
        ${iv.loading ? `<div class="ncPpB ncPpB--c ncPpTyping"><span></span><span></span><span></span></div>` : ""}
        ${iv.error ? `<div class="ncPpErr">⚠️ ${esc(iv.error)} <button class="ncGhostBtn" data-pp="interview-retry">Reintentar</button></div>` : ""}
      </div>
      ${!iv.loading && !iv.error && last?.role === "carl" ? `
      <div class="ncPpQuick">
        ${quick.map((q) => `<button data-pp="interview-quick" data-text="${esc(q)}">${esc(q)}</button>`).join("")}
        <button data-pp="interview-quick" data-text="No sé 🤷">🤷 No sé</button>
        <button data-pp="interview-skip">⏭ Otra pregunta</button>
      </div>` : ""}
      <div class="ncPpInputRow">
        <textarea class="ncSettingsInput" id="ncPpInput" rows="2" maxlength="1200" placeholder="Escribe o elige…" ${iv.loading ? "disabled" : ""}></textarea>
        <button class="ncPpSend" data-pp="interview-send" ${iv.loading ? "disabled" : ""}>➤</button>
      </div>
    </div>`;
}

function renderInterviewSummary(p, iv) {
  const items = allFound(iv).filter((f) => !f.off);
  const k = knowledgeOf(applyFindingsTo(JSON.parse(JSON.stringify(p)), items).person, loadLog());
  const after = k.total;
  const nextLayer = KNOW_LAYERS[k.next];
  return `
    <div class="ncPpInterview" data-pp-interview>
      <div class="ncPpTopBar">${avatarHtml(p)}<div class="ncPpIvHead"><div class="ncPersonName">Listo 🎉</div><div class="ncPersonRel">${answersOf(iv)} respuesta${answersOf(iv) === 1 ? "" : "s"}</div></div></div>
      <div class="ncPpBox ncPpKnow">
        <div class="ncPpBoxT">🧠 Carl conoce a ${esc(p.name)}</div>
        <div class="ncPpKnowPct">${iv.before}% → ${after}%</div>
        <div class="ncPpBar"><i style="width:${after}%"></i></div>
      </div>
      <div class="ncPpBox">
        <div class="ncPpBoxT">Lo que aprendí (${items.length})</div>
        ${items.length ? `<ul class="ncPpList">${allFound(iv).map((f) => f.off ? "" : `<li><span>${findingIcon(f)} ${esc(f.text)}</span><em>${esc(findingTag(f))}</em></li>`).join("")}</ul>` : `<div class="ncPpMuted">Esta vez no anoté nada. No pasa nada: otra vez será.</div>`}
      </div>
      ${iv.idea ? `<div class="ncPpBox"><div class="ncPpBoxT">💡 Idea de Carl</div><div class="ncPpText">${esc(iv.idea)}</div></div>` : ""}
      ${items.length ? `<button class="ncPpPrimary" data-pp="interview-save" data-id="${esc(p.id)}">Guardar en la ficha</button>` : ""}
      <button class="ncActionBtn ncPpFull" data-pp="interview-discard">${items.length ? "Descartar" : "Volver a la ficha"}</button>
      ${nextLayer ? `<div class="ncPpMuted ncPpCenter">La próxima: ${nextLayer.icon} ${esc(nextLayer.label)}</div>` : ""}
    </div>`;
}

/** Empieza una entrevista (y pide la primera pregunta). */
export function startInterview(personId, { rerender } = {}) {
  const p = loadPeople().find((x) => x.id === personId && !x.deleted);
  if (!p) return false;
  const k = knowledgeOf(p, loadLog());
  ppState.profileId = personId;
  ppState.contact = null;
  ppState.interview = { personId, layer: k.next, before: k.total, turns: [], loading: false, error: null, done: false, idea: "" };
  if (!resolveAiEngine()) {
    ppState.interview.error = "Para que Carl te entreviste, configura Claude, Gemini u Ollama en ⚙︎ Ajustes.";
    return true;
  }
  nextTurn({ rerender });
  return true;
}

async function nextTurn({ rerender } = {}) {
  const iv = ppState.interview;
  if (!iv || iv.loading) return;
  const p = loadPeople().find((x) => x.id === iv.personId);
  if (!p) { ppState.interview = null; rerender?.(); return; }
  const final = answersOf(iv) >= QUESTIONS_PER_SESSION;
  iv.loading = true;
  iv.error = null;
  rerender?.();
  try {
    // Lo ya anotado en esta charla cuenta como sabido (para no repetir preguntas)
    const known = applyFindingsTo(JSON.parse(JSON.stringify(p)), allFound(iv).filter((f) => !f.off)).person;
    const r = await askInterview({
      person: known,
      layer: iv.layer,
      turns: iv.turns.map((t) => ({ role: t.role, text: t.text })),
      final,
      entries: entriesFor(`person:${p.id}`, loadLog()),
      today: todayLocalStr(),
    });
    if (ppState.interview !== iv) return; // se salió mientras pensaba
    const lastMe = [...iv.turns].reverse().find((t) => t.role === "me");
    if (lastMe && !lastMe.skip) lastMe.found = r.found;
    if (r.say) iv.turns.push({ role: "carl", text: r.say, quick: final ? [] : r.quick });
    if (final) { iv.done = true; iv.idea = r.idea; }
  } catch (err) {
    if (ppState.interview === iv) iv.error = err?.message || "Algo falló. Prueba otra vez.";
  } finally {
    if (ppState.interview === iv) iv.loading = false;
  }
  rerender?.();
}

function sendAnswer(text, { rerender, skip = false } = {}) {
  const iv = ppState.interview;
  const t = String(text || "").trim();
  if (!iv || iv.loading || iv.done || !t) return false;
  iv.turns.push({ role: "me", text: t.slice(0, 1200), found: [], ...(skip ? { skip: true } : {}) });
  nextTurn({ rerender });
  return true;
}

/** Enviar lo escrito en el cuadro de la entrevista (Enter o ➤). */
export function sendInterviewInput(root, { rerender } = {}) {
  const input = root?.querySelector?.("#ncPpInput");
  const v = input?.value || "";
  if (sendAnswer(v, { rerender }) && input) input.value = "";
}

/* ─────────── Aviso con "Deshacer" ─────────── */

export function toastWithUndo(text, onUndo) {
  if (typeof document === "undefined") return;
  document.querySelector(".ncPpToast")?.remove();
  const t = document.createElement("div");
  t.className = "ncPpToast";
  t.innerHTML = `<span>${esc(text)}</span>${onUndo ? `<button type="button">Deshacer</button>` : ""}`;
  t.querySelector("button")?.addEventListener("click", () => { onUndo(); t.remove(); });
  document.body.appendChild(t);
  setTimeout(() => t.classList.add("ncPpToast--out"), 4200);
  setTimeout(() => t.remove(), 4700);
}

/* ─────────── Clics ─────────── */

/**
 * Clics con data-pp. Devuelve true si lo manejó (y ya pidió re-pintar si hacía falta).
 * ctx: { rerender, root, onGotoPeople }
 */
export function handleProfileClick(btn, { rerender, root, onGotoPeople, onSolve } = {}) {
  const act = btn.dataset.pp;
  const id = btn.dataset.id;
  switch (act) {
    case "open":
      ppState.profileId = id;
      ppState.contact = null;
      onGotoPeople?.();
      rerender?.();
      if (typeof window !== "undefined") window.scrollTo?.({ top: 0 });
      return true;
    case "back":
      ppState.profileId = null;
      ppState.contact = null;
      ppState.themeOpen = null;
      rerender?.();
      return true;
    case "goto-people":
      ppState.profileId = null;
      onGotoPeople?.();
      rerender?.();
      return true;
    case "contact-open":
      ppState.profileId = id;
      ppState.contact = { personId: id };
      onGotoPeople?.();
      rerender?.();
      return true;
    case "contact-close":
      ppState.contact = null;
      rerender?.();
      return true;
    case "seg": {
      const sheet = btn.closest("[data-pp-sheet]");
      const input = sheet?.querySelector(`[data-pp-field="${btn.dataset.field}"]`);
      if (!input) return true;
      input.value = btn.dataset.key;
      sheet.querySelectorAll(`[data-pp="seg"][data-field="${btn.dataset.field}"]`).forEach((b) => b.classList.toggle("on", b === btn));
      return true;
    }
    case "contact-save":
    case "cadence-only": {
      const sheet = btn.closest("[data-pp-sheet]");
      const val = (f) => sheet?.querySelector(`[data-pp-field="${f}"]`)?.value || "";
      const p = loadPeople().find((x) => x.id === id);
      if (!p) return true;
      const cadence = Number(val("cadence"));
      const def = cadenceOf({ ...p, cadenceDays: undefined });
      // Si elige el mismo de su cercanía y no tenía uno propio, se queda "por defecto"
      const cadenceDays = p.cadenceDays == null && cadence === def ? undefined : cadence;
      ppState.contact = null;
      if (act === "cadence-only") {
        if (cadenceDays !== undefined) setCadence(id, cadenceDays);
        rerender?.();
        toastWithUndo(`⏱ Ritmo con ${p.name}: ${cadenceLabel(cadence)}`);
        return true;
      }
      const e = logContact(id, { channel: val("channel") || "chat", note: val("note"), cadenceDays });
      rerender?.();
      if (e) toastWithUndo(`✅ Anotado: “${e.what}” · ${p.name} vuelve a 🟢 hoy`, () => { undoContact(e.id); rerender?.(); });
      return true;
    }
    case "like-add": {
      const input = btn.closest(".ncPpAddRow")?.querySelector("[data-pp-like-input]");
      if (!input?.value.trim()) { input?.focus(); return true; }
      addLike(id, input.value);
      rerender?.();
      return true;
    }
    case "like-remove":
      removeLike(id, btn.dataset.index);
      rerender?.();
      return true;
    case "chatlog-clear":
      if (typeof confirm === "function" && !confirm("¿Borrar los mensajes guardados de este chat? Los datos de la ficha se quedan.")) return true;
      clearChatMessages(id);
      rerender?.();
      return true;
    case "fact-remove":
      removeFact(id, btn.dataset.fact);
      rerender?.();
      return true;
    case "theme-toggle":
      ppState.themeOpen = ppState.themeOpen === btn.dataset.theme ? null : btn.dataset.theme;
      rerender?.();
      return true;
    case "theme-remove": {
      const p = loadPeople().find((x) => x.id === id);
      const t = (p?.themes || []).find((x) => x.id === btn.dataset.theme);
      if (!t || (typeof confirm === "function" && !confirm(`¿Quitar el tema “${t.label}”? Los momentos se quedan, sin tema.`))) return true;
      removePersonTheme(id, t.id);
      ppState.themeOpen = null;
      rerender?.();
      return true;
    }
    case "theme-solve": {
      const p = loadPeople().find((x) => x.id === id && !x.deleted);
      const stat = p ? themeStats(p, loadLog(), todayLocalStr()).find((s) => s.theme.id === btn.dataset.theme) : null;
      if (p && stat) onSolve?.(p, stat);
      return true;
    }
    case "mentions-toggle":
      ppState.mentionsOpen = ppState.mentionsOpen === id ? null : id;
      rerender?.();
      return true;
    case "mention-moment": {
      const m = loadMentions().find((x) => x.id === id);
      const e = m ? mentionToMoment(m) : null;
      rerender?.();
      if (e) toastWithUndo(`📌 Pasé a la línea: “${e.what}”`);
      return true;
    }
    case "mention-remove":
      deleteMention(id);
      rerender?.();
      return true;
    case "interview-start":
      startInterview(id, { rerender });
      rerender?.();
      return true;
    case "interview-send":
      sendInterviewInput(root, { rerender });
      return true;
    case "interview-quick":
      sendAnswer(btn.dataset.text, { rerender });
      return true;
    case "interview-skip":
      sendAnswer("Paso, prefiero otra pregunta", { rerender, skip: true });
      return true;
    case "interview-retry": {
      const iv = ppState.interview;
      if (!iv) return true;
      if (!resolveAiEngine()) { rerender?.(); return true; }
      nextTurn({ rerender });
      return true;
    }
    case "found-toggle": {
      const f = ppState.interview?.turns?.[Number(btn.dataset.turn)]?.found?.[Number(btn.dataset.index)];
      if (f) f.off = !f.off;
      rerender?.();
      return true;
    }
    case "interview-pause": {
      const iv = ppState.interview;
      if (!iv) return true;
      if (allFound(iv).some((f) => !f.off)) { iv.done = true; iv.loading = false; iv.error = null; }
      else ppState.interview = null;
      rerender?.();
      return true;
    }
    case "interview-discard":
      ppState.interview = null;
      rerender?.();
      return true;
    case "interview-save": {
      const iv = ppState.interview;
      if (!iv) return true;
      const items = allFound(iv).filter((f) => !f.off);
      const res = saveInterviewFindings(iv.personId, items, { layer: iv.layer, answers: answersOf(iv) });
      ppState.interview = null;
      rerender?.();
      if (res) toastWithUndo(`🧠 Guardé ${items.length} cosa${items.length === 1 ? "" : "s"} de ${res.person.name}. Carl ya lo tiene presente.`);
      return true;
    }
    default:
      return false;
  }
}

export const PERSON_PROFILE_CSS = `
  .ncPpRow { cursor: pointer; }
  .ncPpRow:hover { border-color: rgba(124,92,255,.35); }
  .ncPpAv { width: 36px; height: 36px; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-weight: 800; font-size: 13px; flex: 0 0 auto; position: relative; }
  .ncPpAv--lg { width: 64px; height: 64px; font-size: 22px; }
  .ncPpDot { position: absolute; bottom: -1px; right: -1px; width: 11px; height: 11px; border-radius: 50%; border: 2px solid #0b0f19; }
  .ncPpDot--ok { background: #34d399; } .ncPpDot--warn { background: #fbbf24; } .ncPpDot--bad { background: #fb7185; }
  .ncPpSt { margin-left: auto; font-size: 11px; padding: 3px 8px; border-radius: 999px; white-space: nowrap; flex: 0 0 auto; background: rgba(255,255,255,.05); opacity: .8; }
  .ncPpSt--ok { background: rgba(52,211,153,.12); color: #6ee7b7; opacity: 1; }
  .ncPpSt--warn { background: rgba(251,191,36,.12); color: #fcd34d; opacity: 1; }
  .ncPpSt--bad { background: rgba(251,113,133,.13); color: #fda4af; opacity: 1; }
  .ncPpStats .ncPpSt--ok, .ncPpStats .ncPpSt--warn, .ncPpStats .ncPpSt--bad, .ncPpStats .ncPpSt--none { background: none; padding: 0; }
  .ncPpGroup { font-size: 11px; font-weight: 700; opacity: .55; margin: 12px 2px 4px; letter-spacing: .3px; }
  .ncPpAtt { background: linear-gradient(135deg, rgba(124,92,255,.18), rgba(124,92,255,.05)); border: 1px solid rgba(124,92,255,.35); border-radius: 14px; padding: 10px 12px; margin: 8px 0 10px; }
  .ncPpAttT { font-size: 13px; font-weight: 700; color: #c4b5fd; margin-bottom: 4px; }
  .ncPpAttItem { display: flex; align-items: center; gap: 10px; padding: 7px 0; border-top: 1px solid rgba(255,255,255,.06); font-size: 13px; }
  .ncPpAttItem:first-of-type { border-top: none; }
  .ncPpAttIcon { font-size: 18px; }
  .ncPpAttBody { flex: 1; min-width: 0; }
  .ncPpAttSub { font-size: 11.5px; opacity: .65; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ncPpAttAct { flex: 0 0 auto; font-size: 11.5px; padding: 5px 10px; border-radius: 9px; background: rgba(255,255,255,.08); border: none; color: inherit; cursor: pointer; }
  .ncPpAttAct--pr { background: #7c5cff; color: #fff; }
  .ncPpProfile, .ncPpInterview { display: flex; flex-direction: column; gap: 10px; position: relative; }
  .ncPpTopBar { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
  .ncPpHero { display: flex; flex-direction: column; align-items: center; gap: 4px; text-align: center; padding: 4px 0; }
  .ncPpHero .ncPplMeta { justify-content: center; }
  .ncPpHeroName { font-size: 20px; font-weight: 800; }
  .ncPpHeroRel { font-size: 12.5px; opacity: .7; }
  .ncPpStats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
  .ncPpStats > * { background: rgba(255,255,255,.04); border: 1px solid rgba(255,255,255,.08); border-radius: 12px; padding: 8px; text-align: center; color: inherit; font: inherit; }
  .ncPpStats button { cursor: pointer; }
  .ncPpStats b { display: block; font-size: 16px; }
  .ncPpStats small { font-size: 10.5px; opacity: .6; }
  .ncPpBtns { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .ncPpBtn { padding: 10px 6px; border-radius: 11px; background: rgba(255,255,255,.06); border: 1px solid rgba(255,255,255,.12); color: inherit; font-weight: 700; font-size: 13px; cursor: pointer; }
  .ncPpBtn--pr { background: #7c5cff; border-color: #7c5cff; color: #fff; }
  .ncPpBtn--wide { grid-column: 1 / -1; }
  .ncPpBox { background: rgba(255,255,255,.035); border: 1px solid rgba(255,255,255,.08); border-radius: 13px; padding: 10px 12px; }
  .ncPpBoxT { font-size: 12px; font-weight: 700; opacity: .8; margin-bottom: 6px; }
  .ncPpKnow { border-color: rgba(124,92,255,.45); background: linear-gradient(135deg, rgba(124,92,255,.2), rgba(124,92,255,.05)); }
  .ncPpCarl { border-color: rgba(124,92,255,.3); background: rgba(124,92,255,.07); }
  .ncPpKnowPct { font-size: 22px; font-weight: 800; }
  .ncPpBar { height: 7px; border-radius: 9px; background: rgba(255,255,255,.08); overflow: hidden; margin: 6px 0 8px; }
  .ncPpBar i { display: block; height: 100%; background: #7c5cff; border-radius: 9px; transition: width .4s; }
  .ncPpLayers { display: flex; flex-direction: column; gap: 5px; font-size: 12.5px; }
  .ncPpLayers > div { display: flex; justify-content: space-between; gap: 8px; }
  .ncPpK--done { color: #6ee7b7; } .ncPpK--part { color: #fcd34d; } .ncPpK--empty { opacity: .5; }
  .ncPpPrimary { display: block; width: 100%; text-align: center; background: #7c5cff; color: #fff; border: none; border-radius: 11px; padding: 11px; font-size: 13.5px; font-weight: 700; margin-top: 8px; cursor: pointer; }
  .ncPpFull { width: 100%; }
  .ncPpList { list-style: none; margin: 0; padding: 0; }
  .ncPpList li { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; font-size: 13px; padding: 5px 0; border-top: 1px solid rgba(255,255,255,.06); }
  .ncPpList li:first-child { border-top: none; }
  .ncPpList em { font-style: normal; opacity: .5; font-size: 11px; white-space: nowrap; }
  .ncPpX { background: none; border: none; color: inherit; opacity: .45; cursor: pointer; font-size: 12px; padding: 0 2px; }
  .ncPpX:hover { opacity: 1; }
  .ncPpChips { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 8px; }
  .ncPpChip { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; padding: 3px 6px 3px 10px; border-radius: 999px; background: rgba(255,255,255,.06); border: 1px solid rgba(255,255,255,.1); }
  .ncPpAddRow { display: flex; gap: 6px; }
  .ncPpAddRow .ncSettingsInput { flex: 1; min-width: 0; }
  .ncPpMuted { font-size: 11.5px; opacity: .6; margin: 4px 0; }
  .ncPpCenter { text-align: center; }
  .ncPpText { font-size: 13px; line-height: 1.45; }
  .ncPpTimeline .ncLogPanel { margin-top: 0; }
  .ncPpDim { position: fixed; inset: 0; background: rgba(0,0,0,.5); z-index: 60; }
  .ncPpSheet { position: fixed; left: 0; right: 0; bottom: 0; z-index: 61; max-width: 560px; margin: 0 auto; background: #141a2b; border-radius: 22px 22px 0 0; border-top: 1px solid rgba(124,92,255,.45); padding: 16px 16px calc(16px + env(safe-area-inset-bottom)); display: flex; flex-direction: column; gap: 8px; }
  .ncPpSheetT { font-size: 15px; font-weight: 800; }
  .ncPpSheetSub { font-size: 12.5px; font-weight: 700; margin-top: 6px; }
  .ncPpSheetBtns { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  .ncPpSheetBtns .ncPpPrimary { flex: 1 1 140px; width: auto; margin-top: 0; }
  .ncPpSeg { display: flex; gap: 6px; }
  .ncPpSeg button { flex: 1; font-size: 12px; padding: 8px 2px; border-radius: 10px; background: rgba(255,255,255,.06); border: 1px solid rgba(255,255,255,.08); color: inherit; cursor: pointer; }
  .ncPpSeg button.on { background: #7c5cff; border-color: #7c5cff; color: #fff; }
  .ncPpIvHead { flex: 1; min-width: 0; }
  .ncPpProg { display: flex; gap: 4px; }
  .ncPpProg i { flex: 1; height: 4px; border-radius: 4px; background: rgba(255,255,255,.1); }
  .ncPpProg i.on { background: #7c5cff; }
  .ncPpChat { display: flex; flex-direction: column; gap: 7px; }
  .ncPpB { max-width: 86%; font-size: 13.5px; line-height: 1.45; padding: 9px 12px; border-radius: 15px; white-space: pre-wrap; word-break: break-word; }
  .ncPpB--c { background: #1a2035; border: 1px solid rgba(124,92,255,.3); border-bottom-left-radius: 4px; align-self: flex-start; }
  .ncPpB--u { background: #7c5cff; color: #fff; border-bottom-right-radius: 4px; align-self: flex-end; }
  .ncPpB--skip { opacity: .6; font-style: italic; }
  .ncPpGot { display: flex; flex-wrap: wrap; gap: 5px; align-items: center; justify-content: flex-end; }
  .ncPpGotL { font-size: 11px; opacity: .6; }
  .ncPpGotChip { font-size: 11.5px; padding: 3px 8px; border-radius: 999px; background: rgba(52,211,153,.12); color: #6ee7b7; border: 1px solid rgba(52,211,153,.3); cursor: pointer; }
  .ncPpGotChip.off { background: none; color: inherit; opacity: .45; text-decoration: line-through; border-color: rgba(255,255,255,.15); }
  .ncPpTyping { display: flex; gap: 4px; }
  .ncPpTyping span { width: 6px; height: 6px; border-radius: 50%; background: #c4b5fd; animation: ncPpBlink 1.2s infinite; }
  .ncPpTyping span:nth-child(2) { animation-delay: .2s; } .ncPpTyping span:nth-child(3) { animation-delay: .4s; }
  @keyframes ncPpBlink { 0%, 80%, 100% { opacity: .2; } 40% { opacity: 1; } }
  .ncPpErr { font-size: 12.5px; color: #fda4af; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .ncPpQuick { display: flex; flex-wrap: wrap; gap: 6px; }
  .ncPpQuick button { font-size: 12px; padding: 6px 10px; border-radius: 999px; background: rgba(255,255,255,.06); border: 1px solid rgba(255,255,255,.14); color: inherit; cursor: pointer; }
  .ncPpInputRow { display: flex; gap: 8px; align-items: flex-end; position: sticky; bottom: 0; padding: 6px 0; background: #0b0f19; }
  .ncPpInputRow textarea { flex: 1; resize: none; font: inherit; }
  .ncPpSend { background: #7c5cff; color: #fff; border: none; border-radius: 12px; padding: 10px 14px; font-size: 15px; cursor: pointer; }
  .ncPpSend:disabled, .ncPpInputRow textarea:disabled { opacity: .5; }
  .ncPpToast { position: fixed; left: 50%; transform: translateX(-50%); bottom: 90px; z-index: 80; max-width: min(92vw, 480px); display: flex; gap: 12px; align-items: center; background: #17453a; color: #a7f3d0; font-size: 13px; padding: 10px 14px; border-radius: 12px; border: 1px solid rgba(52,211,153,.4); box-shadow: 0 8px 24px rgba(0,0,0,.4); transition: opacity .4s; }
  .ncPpToast button { background: none; border: none; color: #fff; text-decoration: underline; font-weight: 700; cursor: pointer; }
  .ncPpToast--out { opacity: 0; }
  .ncPpMentionNum { color: #a5b4fc; }
  .ncPpNudge { font-size: 13px; line-height: 1.45; }
  .ncPpNudgeBtns { display: flex; gap: 6px; margin-top: 8px; }
  .ncPpMent { border-color: rgba(165,180,252,.3); background: rgba(99,102,241,.07); }
  .ncPpMent .ncPpBoxT { display: flex; justify-content: space-between; align-items: baseline; }
  .ncPpSpark { display: flex; gap: 4px; align-items: flex-end; height: 32px; margin: 2px 0 8px; }
  .ncPpSpark i { flex: 1; background: #818cf8; border-radius: 3px; opacity: .85; }
  .ncPpSpark i.z { background: rgba(255,255,255,.08); }
  .ncPpMRow { display: flex; gap: 8px; align-items: center; font-size: 12.5px; padding: 6px 0; border-top: 1px solid rgba(255,255,255,.06); }
  .ncPpMRow:first-of-type { border-top: none; }
  .ncPpMDay { opacity: .55; font-size: 11.5px; min-width: 44px; flex: 0 0 auto; }
  .ncPpMText { flex: 1; min-width: 0; }
  .ncPpMGroup { font-size: 11px; font-weight: 700; opacity: .55; margin: 8px 0 2px; text-transform: uppercase; letter-spacing: .3px; }
  .ncPpMini { flex: 0 0 auto; font-size: 11px; padding: 3px 8px; border-radius: 8px; background: rgba(255,255,255,.07); border: none; color: inherit; cursor: pointer; white-space: nowrap; }
  .ncPpMini--done { opacity: .55; cursor: default; }
  .ncPpMore { background: none; border: none; color: #a5b4fc; font-size: 12px; padding: 6px 0 0; cursor: pointer; }
  .ncMentionTag { color: #c7d2fe; }
  .ncMeetOffer { background: #141a2b; border: 1px solid rgba(124,92,255,.4); border-radius: 13px; padding: 10px 12px; font-size: 13px; margin: 0 0 8px; width: 100%; }
  .ncMeetOffer .ncMeetBtns { display: flex; gap: 6px; margin-top: 8px; flex-wrap: wrap; }
  .ncMeetOffer button { font-size: 12px; padding: 6px 10px; border-radius: 9px; background: rgba(255,255,255,.07); border: none; color: inherit; cursor: pointer; }
  .ncMeetOffer button.pr { background: #7c5cff; color: #fff; }
`;
