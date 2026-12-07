/**
 * personStory-ui.js — 📝 Contar algo con una persona (pantalla dentro de su ficha).
 *
 *  - 💬 Contarlo: Carl pregunta poquito y va proponiendo qué anotar.
 *  - 📋 Pegar el chat: se pega la conversación; Carl propone momentos con fecha.
 *    El chat pegado se manda a la IA para leerlo, pero no se guarda.
 *  - Cada propuesta lleva su 🔁 tema (se puede cambiar o crear uno nuevo con un toque) y
 *    avisa si el tema ya se repite ("3.ª vez en 30 días").
 *  - Guardar → momentos en su línea de tiempo (cuentan como haber hablado).
 */

import { loadPeople } from "./peopleDirectory.js";
import { loadLog, entriesFor, addLogEntry, deleteLogEntry, LOG_KINDS } from "./entityLog.js";
import { todayLocalStr } from "./lifeDates.js";
import { resolveAiEngine } from "./entityLogAi.js";
import { askStory, preparePaste, storyOpening, mergeStoryItems, MAX_STORY_ANSWERS, NO_AI_STORY } from "./personStory.js";
import { themesOf, findTheme, themeStats, themeRecentCount, guessThemeIcon, ordinal } from "./personThemes.js";
import { ppState, avatarHtml, toastWithUndo } from "./personProfile-ui.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const shortDate = (d, today) => {
  if (d === today) return "hoy";
  const [, m, dd] = String(d).split("-").map(Number);
  return m ? `${dd} ${MONTHS[m - 1]}` : d;
};

const answersOf = (st) => (st?.turns || []).filter((t) => t.role === "me" && !t.paste).length;
const liveItems = (st) => (st?.items || []).filter((i) => !i.off);
const personOf = (id) => loadPeople().find((x) => x.id === id && !x.deleted) || null;

/* ─────────── Estado ─────────── */

/** Abre "Contar algo" con esa persona. */
export function startStory(personId, { mode = "talk" } = {}) {
  const p = personOf(personId);
  if (!p) return false;
  ppState.profileId = personId;
  ppState.contact = null;
  ppState.interview = null;
  ppState.story = {
    personId,
    mode,
    turns: [{ role: "carl", text: storyOpening(p.name) }],
    items: [],
    loading: false,
    error: resolveAiEngine() ? null : NO_AI_STORY,
    done: false,
    pasted: false,
    themePick: null,
    pending: null,
  };
  return true;
}

/** Cuántas veces habrá salido el tema de esta propuesta (contando las de arriba en la lista). */
function recurrenceOf(p, st, index, logList, today) {
  const it = st.items[index];
  if (!it?.theme || it.off) return 0;
  const t = findTheme(p, it.theme);
  const before = t ? themeRecentCount(p, t.id, logList, today) : 0;
  const above = st.items.slice(0, index).filter((x) => !x.off && x.theme && findTheme({ themes: [{ id: "x", label: it.theme }] }, x.theme)).length;
  return before + above + 1;
}

/* ─────────── Pintar ─────────── */

function renderThemePicker(p, it, i) {
  const own = themesOf(p);
  const proposed = it.theme && !findTheme(p, it.theme) ? [{ label: it.theme, icon: it.themeIcon || guessThemeIcon(it.theme), fresh: true }] : [];
  const chips = [...own.map((t) => ({ label: t.label, icon: t.icon })), ...proposed];
  const cur = (x) => it.theme && findTheme({ themes: [{ id: "x", label: it.theme }] }, x.label);
  return `
    <div class="ncPpThPick">
      ${chips.map((c) => `<button class="ncPpThChip ${cur(c) ? "on" : ""}" data-pp="story-theme-set" data-index="${i}" data-label="${esc(c.label)}" data-icon="${esc(c.icon)}">${esc(c.icon)} ${esc(c.label)}${c.fresh ? " <em>nuevo</em>" : ""}</button>`).join("")}
      <button class="ncPpThChip ${it.theme ? "" : "on"}" data-pp="story-theme-set" data-index="${i}" data-label="">Sin tema</button>
      <div class="ncPpAddRow">
        <input class="ncSettingsInput" data-pp-story-newtheme maxlength="48" placeholder="Tema nuevo… (ej.: Tareas de la casa)" />
        <button class="ncActionBtn" data-pp="story-theme-new" data-index="${i}">＋</button>
      </div>
    </div>`;
}

function renderItems(p, st, logList, today) {
  if (!st.items.length) return "";
  const n = liveItems(st).length;
  return `
    <div class="ncPpBox ncPpStoryItems">
      <div class="ncPpBoxT"><span>Para anotar</span><span class="ncPpMuted">toca ✕ si no va</span></div>
      ${st.items.map((it, i) => {
        const k = LOG_KINDS[it.kind] || LOG_KINDS.hecho;
        const rec = recurrenceOf(p, st, i, logList, today);
        const t = it.theme ? (findTheme(p, it.theme) || { label: it.theme, icon: it.themeIcon || guessThemeIcon(it.theme) }) : null;
        return `
        <div class="ncPpSItem ${it.off ? "off" : ""}">
          <span class="ncPpSIcon">${k.icon}</span>
          <div class="ncPpSBody">
            <div class="ncPpSWhat">${esc(it.what)}</div>
            ${it.meaning ? `<div class="ncPpSMean">💭 ${esc(it.meaning)}</div>` : ""}
            <div class="ncPpSMeta">${esc(k.label)} · ${esc(shortDate(it.date, today))}${it.reviewAt ? ` · revisar ${esc(shortDate(it.reviewAt, today))}` : ""}
              <button class="ncPpThBtn" data-pp="story-theme-pick" data-index="${i}" ${it.off ? "disabled" : ""}>${t ? `${esc(t.icon)} ${esc(t.label)}` : "＋ tema"} ▾</button>
              ${rec >= 2 ? `<span class="ncPpRec">🔁 ${ordinal(rec)} vez en 30 días</span>` : ""}
            </div>
            ${st.themePick === i && !it.off ? renderThemePicker(p, it, i) : ""}
          </div>
          <button class="ncPpX" data-pp="story-item-toggle" data-index="${i}" title="${it.off ? "Volver a anotar" : "No anotar esto"}">${it.off ? "↺" : "✕"}</button>
        </div>`;
      }).join("")}
      ${n ? `<button class="ncPpPrimary" data-pp="story-save" data-id="${esc(p.id)}">Guardar ${n === 1 ? "1 momento" : `${n} momentos`} en la línea de ${esc(p.name)}</button>` : `<div class="ncPpMuted">No quedó nada para anotar.</div>`}
    </div>`;
}

/** El aviso "🔁 3.ª vez este mes: 💰 Dinero…" debajo de lo último que contó. */
function recurrencePill(p, st, logList, today) {
  let best = null;
  st.items.forEach((it, i) => {
    const rec = recurrenceOf(p, st, i, logList, today);
    if (rec >= 2 && (!best || rec > best.rec)) best = { rec, it };
  });
  if (!best) return "";
  const t = findTheme(p, best.it.theme) || { label: best.it.theme, icon: best.it.themeIcon || "🔁" };
  return `<div class="ncPpRecPill">🔁 ${ordinal(best.rec)} vez en 30 días: <b>${esc(t.icon)} ${esc(t.label)}</b></div>`;
}

export function renderStory(p) {
  const st = ppState.story;
  if (!st || st.personId !== p.id) return "";
  const today = todayLocalStr();
  const logList = loadLog();
  const last = st.turns[st.turns.length - 1];
  const waitingPaste = st.mode === "paste" && !st.pasted;
  const lastMeIdx = st.turns.map((t) => t.role).lastIndexOf("me");
  const quick = !st.loading && !st.error && last?.role === "carl" && !st.done ? last.quick || [] : [];
  const placeholder = st.done ? "¿Algo más? (opcional)…" : st.pasted && answersOf(st) === 0 ? "¿Y tú cómo te quedaste con eso? (opcional)…" : "Escribe o elige…";
  return `
    <div class="ncPpInterview ncPpStory" data-pp-interview data-pp-story>
      <div class="ncPpTopBar">
        ${avatarHtml(p)}
        <div class="ncPpIvHead"><div class="ncPersonName">Contar algo con ${esc(p.name)}</div><div class="ncPersonRel">${p.relation ? esc(p.relation) : "&nbsp;"}</div></div>
        <button class="ncGhostBtn" data-pp="story-close">${liveItems(st).length ? "Salir" : "Listo"}</button>
      </div>
      <div class="ncPpSeg">
        <button type="button" class="${st.mode === "talk" ? "on" : ""}" data-pp="story-mode" data-mode="talk">💬 Contarlo</button>
        <button type="button" class="${st.mode === "paste" ? "on" : ""}" data-pp="story-mode" data-mode="paste" ${st.pasted ? "disabled" : ""}>📋 Pegar el chat</button>
      </div>
      ${waitingPaste ? `
      <div class="ncPpPasteBox">
        <textarea class="ncSettingsInput" id="ncPpPaste" rows="9" placeholder="Pega aquí la conversación (de WhatsApp o donde sea), tal cual…"></textarea>
        <div class="ncPpMuted">🔒 El chat pegado se envía a la IA para leerlo, pero <b>no se guarda</b>: solo lo que tú confirmes.</div>
        ${st.error ? `<div class="ncPpErr">⚠️ ${esc(st.error)}</div>` : ""}
        <button class="ncPpPrimary" data-pp="story-paste-read" ${st.loading ? "disabled" : ""}>${st.loading ? "Leyendo…" : "📋 Leer el chat"}</button>
      </div>` : `
      <div class="ncPpChat">
        ${st.turns.map((t, i) => (t.role === "carl"
          ? `<div class="ncPpB ncPpB--c">${esc(t.text)}</div>`
          : t.paste
            ? `<div class="ncPpB ncPpB--u ncPpB--paste">📋 Chat pegado · ${t.messages} mensaje${t.messages === 1 ? "" : "s"}${t.clipped ? " (solo lo último)" : ""}</div>`
            : `<div class="ncPpB ncPpB--u">${esc(t.text)}</div>`) + (i === lastMeIdx && !st.loading ? recurrencePill(p, st, logList, today) : "")).join("")}
        ${st.loading ? `<div class="ncPpB ncPpB--c ncPpTyping"><span></span><span></span><span></span></div>` : ""}
        ${st.error ? `<div class="ncPpErr">⚠️ ${esc(st.error)} ${st.pending ? `<button class="ncGhostBtn" data-pp="story-retry">Reintentar</button>` : ""}</div>` : ""}
      </div>
      ${renderItems(p, st, logList, today)}
      ${quick.length ? `<div class="ncPpQuick">${quick.map((q) => `<button data-pp="story-quick" data-text="${esc(q)}">${esc(q)}</button>`).join("")}</div>` : ""}
      <div class="ncPpInputRow">
        <textarea class="ncSettingsInput" id="ncPpStoryInput" rows="2" maxlength="1500" placeholder="${esc(placeholder)}" ${st.loading ? "disabled" : ""}></textarea>
        <button class="ncPpSend" data-pp="story-send" ${st.loading ? "disabled" : ""}>➤</button>
      </div>`}
    </div>`;
}

/* ─────────── IA ─────────── */

async function nextStory({ rerender, paste = "" } = {}) {
  const st = ppState.story;
  if (!st || st.loading) return;
  const p = personOf(st.personId);
  if (!p) { ppState.story = null; rerender?.(); return; }
  if (!resolveAiEngine()) { st.error = NO_AI_STORY; rerender?.(); return; }
  const today = todayLocalStr();
  const logList = loadLog();
  const final = !paste && (st.done || answersOf(st) >= MAX_STORY_ANSWERS);
  st.loading = true;
  st.error = null;
  st.pending = { paste };
  rerender?.();
  try {
    const r = await askStory({
      person: p,
      turns: st.turns.map((t) => ({ role: t.role, text: t.paste ? `[Pegó un chat de ${t.messages} mensajes]` : t.text })),
      paste,
      items: liveItems(st),
      themes: themeStats(p, logList, today),
      entries: entriesFor(`person:${p.id}`, logList),
      today,
      final,
    });
    if (ppState.story !== st) return; // se salió mientras pensaba
    if (r.hasItems) st.items = mergeStoryItems(st.items, r.items);
    if (r.say) st.turns.push({ role: "carl", text: r.say, quick: final || r.done ? [] : r.quick });
    if (final || r.done) st.done = true;
    st.pending = null;
  } catch (err) {
    if (ppState.story === st) st.error = err?.message || "Algo falló. Prueba otra vez.";
  } finally {
    if (ppState.story === st) st.loading = false;
  }
  rerender?.();
}

function sendStoryText(text, { rerender } = {}) {
  const st = ppState.story;
  const t = String(text || "").trim();
  if (!st || st.loading || !t) return false;
  st.turns.push({ role: "me", text: t.slice(0, 1500) });
  nextStory({ rerender });
  return true;
}

/** Enviar lo escrito (Enter o ➤). */
export function sendStoryInput(root, { rerender } = {}) {
  const input = root?.querySelector?.("#ncPpStoryInput");
  if (sendStoryText(input?.value || "", { rerender }) && input) input.value = "";
}

function readPaste(root, { rerender } = {}) {
  const st = ppState.story;
  const box = root?.querySelector?.("#ncPpPaste");
  const raw = box?.value || "";
  if (!st || st.loading) return;
  if (raw.trim().length < 15) { st.error = "Pega la conversación primero (aunque sea un pedazo)."; rerender?.(); return; }
  const prep = preparePaste(raw);
  st.pasted = true;
  st.mode = "paste";
  st.turns.push({ role: "me", paste: true, messages: prep.messages, clipped: prep.clipped, text: "" });
  // El texto pegado solo vive en esta llamada (y en "Reintentar"); no se guarda
  nextStory({ rerender, paste: prep.text });
}

/* ─────────── Guardar ─────────── */

function saveStory({ rerender } = {}) {
  const st = ppState.story;
  if (!st) return;
  const p = personOf(st.personId);
  const items = liveItems(st);
  if (!p || !items.length) return;
  const ids = [];
  for (const it of items) {
    const e = addLogEntry({
      entity: { personId: p.id },
      kind: it.kind,
      what: it.what,
      meaning: it.meaning || "",
      date: it.date,
      ...(it.direction ? { direction: it.direction } : {}),
      ...(it.reviewAt ? { reviewAt: it.reviewAt } : {}),
      ...(it.theme ? { theme: it.theme, themeIcon: it.themeIcon || "" } : {}),
      source: "user",
    });
    if (e) ids.push(e.id);
  }
  ppState.story = null;
  rerender?.();
  if (ids.length) {
    toastWithUndo(`📜 Guardé ${ids.length === 1 ? "1 momento" : `${ids.length} momentos`} en la línea de ${p.name}`, () => { ids.forEach((id) => deleteLogEntry(id)); rerender?.(); });
  }
}

/* ─────────── Clics ─────────── */

/** Clics data-pp="story-…". Devuelve true si lo manejó. */
export function handleStoryClick(btn, { rerender, root } = {}) {
  const act = btn.dataset.pp;
  if (!String(act || "").startsWith("story")) return false;
  const st = ppState.story;
  const i = Number(btn.dataset.index);
  switch (act) {
    case "story-start":
      startStory(btn.dataset.id, { mode: btn.dataset.mode || "talk" });
      rerender?.();
      return true;
    case "story-close":
      if (st && liveItems(st).length && typeof confirm === "function" && !confirm("¿Salir sin guardar lo que Carl propuso?")) return true;
      ppState.story = null;
      rerender?.();
      return true;
    case "story-mode":
      if (!st || st.pasted || st.loading) return true;
      st.mode = btn.dataset.mode === "paste" ? "paste" : "talk";
      st.error = st.error === NO_AI_STORY ? st.error : null;
      rerender?.();
      return true;
    case "story-paste-read":
      readPaste(root, { rerender });
      return true;
    case "story-send":
      sendStoryInput(root, { rerender });
      return true;
    case "story-quick":
      sendStoryText(btn.dataset.text, { rerender });
      return true;
    case "story-retry":
      if (st?.pending) nextStory({ rerender, paste: st.pending.paste || "" });
      return true;
    case "story-item-toggle":
      if (st?.items[i]) { st.items[i].off = !st.items[i].off; if (st.themePick === i) st.themePick = null; }
      rerender?.();
      return true;
    case "story-theme-pick":
      if (st) st.themePick = st.themePick === i ? null : i;
      rerender?.();
      return true;
    case "story-theme-set": {
      const it = st?.items[i];
      if (!it) return true;
      const label = btn.dataset.label || "";
      if (label) { it.theme = label; it.themeIcon = btn.dataset.icon || guessThemeIcon(label); }
      else { delete it.theme; delete it.themeIcon; }
      it.themeManual = true;
      st.themePick = null;
      rerender?.();
      return true;
    }
    case "story-theme-new": {
      const it = st?.items[i];
      const input = btn.closest(".ncPpThPick")?.querySelector("[data-pp-story-newtheme]");
      const label = String(input?.value || "").trim().slice(0, 48);
      if (!it) return true;
      if (label.length < 2) { input?.focus(); return true; }
      it.theme = label;
      it.themeIcon = guessThemeIcon(label);
      it.themeManual = true;
      st.themePick = null;
      rerender?.();
      return true;
    }
    case "story-save":
      saveStory({ rerender });
      return true;
    default:
      return false;
  }
}

export const PERSON_STORY_CSS = `
  .ncPpSeg button:disabled { opacity: .45; cursor: default; }
  .ncPpPasteBox { display: flex; flex-direction: column; gap: 8px; }
  .ncPpPasteBox textarea { font: inherit; font-size: 12.5px; resize: vertical; min-height: 160px; }
  .ncPpB--paste { font-style: italic; opacity: .9; }
  .ncPpRecPill { align-self: flex-end; font-size: 12px; padding: 5px 10px; border-radius: 999px; background: rgba(251,191,36,.12); color: #fcd34d; border: 1px solid rgba(251,191,36,.35); }
  .ncPpStoryItems .ncPpBoxT { display: flex; justify-content: space-between; align-items: baseline; }
  .ncPpSItem { display: flex; gap: 8px; align-items: flex-start; padding: 8px 0; border-top: 1px solid rgba(255,255,255,.06); }
  .ncPpSItem:first-of-type { border-top: none; }
  .ncPpSItem.off .ncPpSBody { opacity: .4; text-decoration: line-through; }
  .ncPpSIcon { font-size: 16px; line-height: 1.3; }
  .ncPpSBody { flex: 1; min-width: 0; }
  .ncPpSWhat { font-size: 13.5px; font-weight: 600; line-height: 1.35; }
  .ncPpSMean { font-size: 12px; color: #c4b5fd; font-style: italic; margin-top: 2px; }
  .ncPpSMeta { font-size: 11.5px; opacity: .85; margin-top: 4px; display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
  .ncPpThBtn { font-size: 11.5px; padding: 2px 8px; border-radius: 999px; background: rgba(124,92,255,.14); color: #c4b5fd; border: 1px solid rgba(124,92,255,.35); cursor: pointer; }
  .ncPpRec { color: #fcd34d; }
  .ncPpThPick { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
  .ncPpThPick .ncPpAddRow { flex-basis: 100%; }
  .ncPpThChip { font-size: 12px; padding: 4px 10px; border-radius: 999px; background: rgba(255,255,255,.06); border: 1px solid rgba(255,255,255,.14); color: inherit; cursor: pointer; }
  .ncPpThChip.on { background: #7c5cff; border-color: #7c5cff; color: #fff; }
  .ncPpThChip em { font-style: normal; font-size: 10px; opacity: .7; }
  .ncPpThemes .ncPpBoxT { display: flex; justify-content: space-between; align-items: baseline; }
  .ncPpThRow { display: flex; align-items: center; gap: 10px; width: 100%; text-align: left; background: none; border: none; border-top: 1px solid rgba(255,255,255,.06); color: inherit; padding: 8px 0; cursor: pointer; font: inherit; }
  .ncPpThRow:first-of-type { border-top: none; }
  .ncPpThIcon { font-size: 18px; }
  .ncPpThBody { flex: 1; min-width: 0; }
  .ncPpThName { font-size: 13.5px; font-weight: 700; }
  .ncPpThSub { font-size: 11.5px; opacity: .6; }
  .ncPpThCount { font-size: 11.5px; padding: 3px 8px; border-radius: 999px; background: rgba(255,255,255,.06); white-space: nowrap; }
  .ncPpThCount--hot { background: rgba(251,191,36,.14); color: #fcd34d; }
  .ncPpThOpen { padding: 0 0 8px 28px; }
  .ncPpThEntry { font-size: 12.5px; padding: 4px 0; display: flex; gap: 6px; }
  .ncPpThEntry span:first-child { opacity: .55; min-width: 44px; flex: 0 0 auto; }
  .ncPpThBtns { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 6px; }
  .ncPpSolve { border-color: rgba(251,191,36,.4); background: linear-gradient(135deg, rgba(251,191,36,.13), rgba(251,191,36,.03)); font-size: 13px; line-height: 1.45; }
  .ncPpSolve .ncPpThBtns button { font-size: 12px; }
`;
