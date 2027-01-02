/**
 * trackers-ui.js — 🎯 Trackers (Más › Trackers, y el enlace de la bitácora en Mi Día)
 * Junta en un sitio lo que ya llevas: anime, juegos, videos y series (de la bitácora), 📌 Seguimiento y Tracker Vital.
 * ctx (lo pasa main.js) = { vital, markVital(id), openAgenda(trackerId?), toast }
 */

import { dayKey, minOfDay, hm, fmtMin, dateAt, addDays } from "../agenda/agendaEngine.js";
import { loadAgenda, saveAgenda } from "../agenda/agendaStore.js";
import { currentActivity, stopCurrent, liveActivities } from "../agenda/journalActivity.js";
import { isTrackerOn, logTracker, logsOn, trackerHistory, trackerProgress, liveLogs } from "../agenda/trackerEngine.js";
import { MEDIA, MEDIA_IDS, mediaEntries, mediaStats, mediaWeek, setAskWhat, startMedia, titleChips, whatToAsk } from "./mediaEngine.js";
import { whatAskHtml, wireWhatAsk } from "./whatAsk.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const many = (n, one, more) => `${n} ${n === 1 ? one : more}`;
const WD = ["D", "L", "M", "X", "J", "V", "S"];
const wd = (key) => WD[dateAt(key, 720).getDay()];

// Lo que estás viendo (no se guarda)
const ui = { days: 7, open: null, edit: null, more: false };

function dayWord(ts, now) {
  const k = dayKey(ts), today = dayKey(now);
  return k === today ? "hoy" : k === addDays(today, -1) ? "ayer" : new Date(ts).toLocaleDateString("es-PE", { weekday: "short", day: "numeric", month: "short" });
}

function nowHtml(d, now, media) {
  let cur = currentActivity(d.journal || [], now);
  if (cur?.work) cur = cur.extra || null;
  const open = cur?.status === "open" ? cur : null;
  const m = open && media.find((x) => x.e.id === open.e.id);
  const ask = whatToAsk(d, now);
  const act = open && !m ? liveActivities(d).find((a) => a.id === open.e.act) : null;
  const what = m ? `${MEDIA[m.kind].emoji} ${MEDIA[m.kind].label}${m.title ? `: ${esc(m.title)}` : ""}` : open ? `${esc(act?.emoji || "⏺️")} ${esc(act?.label || open.e.text)}` : "";
  return `<section><h3>Ahora</h3>
    ${open ? `<div class="tkNow"><div><b>${what}</b><small>Desde las ${hm(minOfDay(open.start))}${open.dur >= 1 ? `, ${fmtMin(open.dur)}` : ""}</small></div><button data-tk="stop">Terminé</button></div>` : ""}
    ${ask && ask.e.id !== ui.edit ? whatAskHtml(ask) : ""}
    <div><small>${open ? "¿Cambiaste a otra cosa?" : "¿Qué estás haciendo? Tócalo y empiezo a contar."}</small>
    <div class="tkStart">${MEDIA_IDS.filter((k) => k !== m?.kind).map((k) => `<button data-tk="start" data-v="${k}">${MEDIA[k].emoji} ${MEDIA[k].label}</button>`).join("")}</div></div>
  </section>`;
}

function kindHtml(k, now, media) {
  const m = MEDIA[k.kind], week = mediaWeek(k, now), top = Math.max(...week.map((w) => w.min), 1), max = Math.max(...k.titles.map((t) => t.min), 1);
  const open = ui.open === k.kind, shown = open ? k.sessions.slice(0, 30) : [];
  return `<section>
    <div class="tkHead"><h3>${m.emoji} ${m.label}</h3><div><b>${k.min ? fmtMin(k.min) : "—"}</b><small>${many(k.n, "vez", "veces")}</small></div></div>
    <div class="tkWeek" role="img" aria-label="Últimos 7 días: ${week.map((w) => `${wd(w.key)} ${w.min ? fmtMin(w.min) : w.n ? "sin tiempo" : "nada"}`).join(", ")}">${week.map((w) => `<span><i style="height:${w.min ? Math.max(10, (w.min / top) * 100) : w.n ? 10 : 3}%" class="${w.n ? "on" : ""}"></i><small>${wd(w.key)}</small></span>`).join("")}</div>
    ${k.titles.length ? `<ul class="tkTitles">${k.titles.slice(0, open ? 30 : 5).map((t) => `<li><span>${esc(t.title)}</span><small>${t.min ? `${fmtMin(t.min)}, ` : ""}${many(t.n, "vez", "veces")}</small><i style="width:${Math.max(2, (t.min / max) * 100)}%"></i></li>`).join("")}</ul>` : ""}
    ${k.unknown ? `<small>${k.unknown === k.n ? "Todavía no me has dicho cuál" : `${many(k.unknown, "vez", "veces")} sin decir cuál`}. ${open ? "Toca una para ponerlo." : ""}</small>` : ""}
    <button class="tkMore" data-tk="open" data-v="${k.kind}" aria-expanded="${open}">${open ? "Ocultar cada vez" : "Ver cada vez"}</button>
    ${shown.length ? `<ul class="tkSes">${shown.map((s) => `<li><button data-tk="edit" data-v="${esc(s.id)}" aria-expanded="${ui.edit === s.id}"><span>${s.title ? esc(s.title) : `<em>${m.ask}</em>`}</span><small>${dayWord(s.ts, now)} ${hm(minOfDay(s.ts))}, ${s.min == null ? "sin tiempo" : s.min < 1 ? "recién" : `${s.est ? "≈" : ""}${fmtMin(s.min)}`}${s.open ? " y sigue" : ""}</small></button>
      ${ui.edit === s.id ? whatAskHtml({ e: s, kind: k.kind, title: s.title, chips: titleChips(media, k.kind, 8) }, true) : ""}</li>`).join("")}</ul>` : ""}
  </section>`;
}

function followHtml(d, now) {
  const today = dayKey(now), list = (d.trackers || []).filter((t) => isTrackerOn(t, today));
  return `<section><div class="tkHead"><h3>📌 Seguimiento</h3><button data-tk="follow-add">Seguir algo</button></div>
    ${list.length ? `<small>Los puntos son los últimos 14 días.</small>` : `<small>Para cosas de varios días: un antibiótico, regar una planta, un trámite.</small>`}
    ${list.map((t) => {
      const done = logsOn(t, today).length > 0, h = trackerHistory(t, today, 14), on = h.filter((x) => x.on), n = on.filter((x) => x.done).length;
      return `<div class="tkRow"><button class="tkMain" data-tk="follow-open" data-v="${esc(t.id)}"><b>${esc(t.emoji)} ${esc(t.text)}</b><small>${esc(trackerProgress(t, today))}, ${liveLogs(t).length ? `lo hiciste ${n} de ${many(on.length, "día", "días")}` : "aún sin marcar"}</small>
        <span class="tkDots">${h.map((x) => `<i class="${x.done ? "f" : x.on ? "" : "off"}"></i>`).join("")}</span></button>
        <button class="tkOk" data-tk="follow-log" data-v="${esc(t.id)}" aria-label="${done ? `${esc(t.text)}: hecho hoy` : `Marcar ${esc(t.text)} como hecho hoy`}" ${done ? 'disabled aria-pressed="true"' : ""}>✓</button></div>`;
    }).join("")}</section>`;
}

function vitalHtml(list, now) {
  if (!list.length) return "";
  const rows = list.map((t) => {
    const last = Date.parse(t.lastDone || ""), f = Number(t.freqDays) || 1;
    const days = Number.isFinite(last) ? Math.max(0, Math.round((dateAt(dayKey(now), 720) - dateAt(dayKey(last), 720)) / 86400000)) : null;
    return { t, f, days, ratio: days == null ? 99 : (now - last) / 86400000 / f };
  }).sort((a, b) => b.ratio - a.ratio);
  const due = rows.filter((r) => r.ratio >= 1).length, all = ui.more || rows.length <= 5;
  return `<section><div class="tkHead"><h3>🧠 Tracker Vital</h3><small>${due ? many(due, "toca ya", "tocan ya") : "Todo al día"}</small></div>
    ${(all ? rows : rows.slice(0, 5)).map(({ t, f, days, ratio }) => `<div class="tkRow"><div class="tkMain"><b>${esc(t.icon || "📌")} ${esc(t.title)}</b><small class="${ratio >= 1 ? "tkDue" : ""}">${days == null ? "Nunca lo marcaste" : days === 0 ? "Hoy" : days === 1 ? "Ayer" : `Hace ${days} días`}, toca ${f < 1 ? `${Math.round(1 / f)} veces al día` : f === 1 ? "cada día" : `cada ${f} días`}</small></div>
      <button class="tkOk" data-tk="vital" data-v="${esc(t.id)}" aria-label="Marcar ${esc(t.title)} como hecho">✓</button></div>`).join("")}
    ${all ? "" : `<button class="tkMore" data-tk="more">Ver los ${rows.length}</button>`}</section>`;
}

function bodyHtml(ctx) {
  const d = loadAgenda(), now = Date.now(), st = mediaStats(d, now, ui.days), media = mediaEntries(d);
  const others = st.others.filter((o) => o.min >= 1).slice(0, 8), top = others[0]?.min || 1;
  return `<h2>🎯 Trackers</h2>
  ${nowHtml(d, now, media)}
  <div class="tkSeg" role="group" aria-label="Periodo">${[[7, "7 días"], [30, "30 días"], [0, "Todo"]].map(([v, t]) => `<button data-tk="days" data-v="${v}" aria-pressed="${ui.days === v}">${t}</button>`).join("")}</div>
  ${st.kinds.map((k) => kindHtml(k, now, media)).join("") || `<section>${media.length ? "No anotaste anime, juegos, videos ni series en estos días." : "Aquí verás cuánto anime, juegos, videos y series ves. Tócalos arriba, o escribe «viendo anime» en la bitácora de Mi Día."}</section>`}
  ${followHtml(d, now)}
  ${vitalHtml(ctx.vital || [], now)}
  ${others.length ? `<section><h3>⏱ Lo demás de tu bitácora</h3><ul class="tkTitles">${others.map((o) => `<li><span>${esc(o.emoji)} ${esc(o.label)}</span><small>${fmtMin(Math.round(o.min))}, ${many(o.n, "vez", "veces")}</small><i style="width:${Math.max(2, (o.min / top) * 100)}%"></i></li>`).join("")}</ul></section>` : ""}
  <section><label class="tkSw"><span>Preguntarme cuál<small>Una pregunta que puedes ignorar, solo cuando anotas anime, juegos, videos o series sin decir el nombre.</small></span><input type="checkbox" data-tk-askon ${d.settings.askWhat === false ? "" : "checked"}></label></section>`;
}

/** Todo el contenido de la pestaña (main.js lo mete en <main>). */
export function renderTrackers(ctx) { return `<div class="tk" id="tkRoot">${bodyHtml(ctx)}</div>`; }

export function wireTrackers(root, ctx) {
  const box = root.querySelector("#tkRoot");
  if (!box) return;
  const paint = () => { box.innerHTML = bodyHtml(ctx); };
  const save = (fn) => { const d = loadAgenda(), r = fn(d, Date.now()); saveAgenda(d); paint(); return r; };
  wireWhatAsk(box, { save, toast: ctx.toast, done: () => { ui.edit = null; } });

  box.addEventListener("change", (ev) => {
    if (ev.target.dataset.tkAskon !== undefined) save((d, now) => setAskWhat(d, ev.target.checked, now));
  });
  box.addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-tk]");
    if (!b) return;
    const act = b.dataset.tk, v = b.dataset.v;
    if (act === "follow-add") return ctx.openAgenda(null);
    if (act === "follow-open") return ctx.openAgenda(v);
    if (act === "start") { save((d, now) => startMedia(d, v, now)); ctx.toast?.(`${MEDIA[v].emoji} Empiezo a contar`); return; }
    if (act === "stop") { if (save((d, now) => stopCurrent(d.journal || [], now))?.stopped) ctx.toast?.("Listo, anotado cuánto te tomó"); return; }
    if (act === "follow-log") { save((d, now) => { const t = d.trackers.find((x) => x.id === v); if (t) logTracker(t, now, now); }); ctx.toast?.("✓ Hecho por hoy"); return; }
    if (act === "vital") { ctx.markVital(v); ctx.toast?.("✓ Hecho"); return paint(); }
    if (act === "days") ui.days = +v;
    if (act === "open") { ui.open = ui.open === v ? null : v; ui.edit = null; }
    if (act === "edit") ui.edit = ui.edit === v ? null : v;
    if (act === "more") ui.more = true;
    paint();
    [...box.querySelectorAll(`[data-tk="${act}"]`)].find((x) => x.dataset.v === v)?.focus({ preventScroll: true });
  });
}
