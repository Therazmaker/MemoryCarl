/**
 * weekStandard-ui.js — Tarjeta "Nuestra semana" del Chef
 * MemoryCarl · Compras
 *
 * Calendario de la semana: cada día con su desayuno, almuerzo, merienda y cena. Lo registrado se ve
 * lleno; lo planeado y lo que sugiere la semana estándar, punteado. Cambia con cada registro.
 * Al tocar una casilla se ve el detalle (de qué compra salió, cuántas veces por semana) y se corrige.
 */

import {
  loadEaten, saveEaten, removeEaten, setIngredientSource, setDishPerWeek, weekCalendar, dishEmoji, allPurchases, crossEntry, unusedPurchases,
  daysBetween, EATEN_MEALS, MEAL_EMOJI, MIN_DAYS,
} from "./eatenLog.js?v=2150";
import { eatersText } from "./portions.js?v=2150";
import { loadRecipes } from "./homeRecipes.js?v=2150";
import { loadMealSchedule } from "./mealSchedule.js";

const UI_KEY = "memorycarl_week_standard_ui_v1";
const esc = (v) => String(v ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const loadUi = () => { try { return JSON.parse(localStorage.getItem(UI_KEY) || "{}") || {}; } catch (_e) { return {}; } };
const saveUi = (u) => { try { localStorage.setItem(UI_KEY, JSON.stringify(u)); } catch (_e) { /* sin espacio */ } };
const dim = "color:rgba(255,255,255,0.55);";
const small = `font-size:11px;${dim}`;

function dayLabel(iso, today) {
  const n = daysBetween(iso, today);
  if (n === 0) return "Hoy";
  if (n === 1) return "Ayer";
  return cap(new Date(`${iso}T12:00:00`).toLocaleDateString("es-PE", { weekday: "long", day: "numeric" }));
}

function entryHtml(e, ctx) {
  const cross = crossEntry(e, ctx);
  const ok = cross.filter((c) => c.bought);
  const told = cross.filter((c) => !c.bought && c.why);
  const no = cross.filter((c) => !c.bought && !c.why);
  const names = e.dishes.map((d) => `${esc(d.name)}${d.place === "calle" ? " (calle)" : d.leftover ? " (sobras)" : ""}${d.eaters?.length ? ` <span style="${dim}">(${esc(eatersText(d))})</span>` : ""}`).join(", ");
  return `
    <div style="padding:7px 0;border-top:1px solid rgba(255,255,255,0.07);">
      <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start;">
        <div style="font-size:12.5px;">${MEAL_EMOJI[e.mealType] || ""} <b>${dayLabel(e.date, ctx.today)} · ${cap(e.mealType)}</b>: ${names}</div>
        <button class="iconBtn" data-ws-del="${esc(e.id)}" title="Borrar esta comida" aria-label="Borrar esta comida" style="width:26px;height:26px;font-size:11px;color:#f87171;">✕</button>
      </div>
      ${ok.length ? `<div style="${small}margin-top:3px;">🧺 De tus compras: ${ok.map((c) => `${esc(c.name)} (${c.daysBefore === 0 ? "ese día" : `${c.daysBefore} d antes`})`).join(", ")}</div>` : ""}
      ${told.map((c) => `<div style="${small}margin-top:4px;">${c.why === "regalo" ? "🎁" : "🏠"} ${esc(c.name)}: ${c.why === "regalo" ? "se lo dieron" : "ya lo tenían"} <button class="btn ghost" data-ws-why="${esc(e.id)}" data-ing="${esc(c.name)}" data-why="" aria-label="Deshacer lo de ${esc(c.name)}" style="font-size:11px;padding:3px 8px;">Deshacer</button></div>`).join("")}
      ${no.length ? `<div style="font-size:11.5px;color:#fde68a;margin-top:7px;">No encuentro la compra de:</div>
        ${no.map((c) => `
        <div style="margin-top:5px;">
          <div style="font-size:12px;font-weight:600;">${esc(c.name)}</div>
          <div style="display:flex;flex-wrap:wrap;gap:5px;margin-top:3px;">
            ${[["olvide", "🧾 Olvidé anotarla"], ["tenia", "🏠 Ya lo tenía"], ["regalo", "🎁 Me lo dieron"]].map(([w, l]) => `<button class="btn ghost" data-ws-why="${esc(e.id)}" data-ing="${esc(c.name)}" data-why="${w}" style="font-size:11.5px;padding:6px 9px;">${l}</button>`).join("")}
          </div>
        </div>`).join("")}` : ""}
    </div>`;
}

const DAY_NAMES = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];
const MEAL_COLOR = { desayuno: "251,191,36", almuerzo: "74,222,128", merienda: "244,114,182", cena: "129,140,248" };

const css = () => `<style>
  .wsTabs{display:flex;gap:6px;margin:10px 0 8px}
  .wsTabs button{flex:1;padding:8px;border-radius:10px;border:1px solid rgba(255,255,255,.14);background:transparent;color:inherit;font-size:12.5px;font-weight:600;cursor:pointer}
  .wsTabs button[aria-pressed="true"]{background:rgba(74,222,128,.18);border-color:rgba(74,222,128,.55)}
  .wsGrid{display:grid;grid-template-columns:36px repeat(4,minmax(0,1fr));gap:4px}
  .wsHead{font-size:10.5px;text-align:center;font-weight:700;line-height:1.25;padding-bottom:2px}
  .wsHead span{display:block;font-size:15px}
  .wsDay{display:flex;flex-direction:column;align-items:center;justify-content:center;font-size:10.5px;font-weight:700;border-radius:9px;color:rgba(255,255,255,.7)}
  .wsDay b{font-size:15px;line-height:1.1;color:#fff}
  .wsDayNow{background:#4ade80;color:#052e16}.wsDayNow b{color:#052e16}
  .wsCell{min-height:62px;min-width:0;border-radius:10px;border:1px solid transparent;padding:4px 3px;color:#fff;cursor:pointer;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;font:inherit}
  .wsCell .e{font-size:19px;line-height:1.1;white-space:nowrap}
  .wsCell .n{font-size:10px;line-height:1.2;text-align:center;max-width:100%;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow-wrap:anywhere}
  .wsReal{background:rgba(var(--c),.26);border-color:rgba(var(--c),.65)}
  .wsPlan{background:rgba(var(--c),.10);border:1px dashed rgba(var(--c),.8)}
  .wsIdea{background:transparent;border:1px dashed rgba(255,255,255,.24)}
  .wsIdea .e{opacity:.6}.wsIdea .n{color:rgba(255,255,255,.65)}
  .wsEmpty{background:rgba(255,255,255,.035);color:rgba(255,255,255,.4);font-size:17px}
  .wsPick{outline:2px solid #fff;outline-offset:-1px}
  .wsLegend{display:flex;gap:12px;flex-wrap:wrap;font-size:11px;color:rgba(255,255,255,.65);margin-top:8px}
  .wsLegend i{display:inline-block;width:12px;height:12px;border-radius:4px;margin-right:4px;vertical-align:-2px}
  .wsDetail{margin-top:10px;padding:8px 11px 10px;border-radius:12px;background:rgba(255,255,255,.06)}
  .wsBar{height:7px;border-radius:4px;background:rgba(255,255,255,.1);overflow:hidden;margin-top:4px}
  .wsBar div{height:100%;background:#4ade80;border-radius:4px}
  .wsTop{display:grid;grid-template-columns:minmax(0,1.3fr) 1fr 26px;gap:7px;align-items:center;font-size:12px;margin-top:5px}
  .wsTop .wsBar{margin:0}
  .wsTop span:first-child{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
</style>`;

const stepBtn = (id, n, label, aria) => `<button class="iconBtn" data-ws-set="${esc(id)}" data-n="${n}" aria-label="${aria}" style="width:32px;height:32px;font-size:15px;">${label}</button>`;
const stepRow = (d) => `
  <div style="display:flex;align-items:center;gap:6px;padding:3px 0;">
    <div style="flex:1;min-width:0;font-size:12.5px;">${dishEmoji(d.name)} ${esc(d.name)} <span style="${small}">${d.cost ? `S/ ${d.cost.toFixed(2)}` : ""}${d.fixed ? " · fijado por ti" : ""}</span></div>
    ${stepBtn(d.id, d.perWeek - 1, "−", "Menos veces por semana")}
    <b style="font-size:12.5px;min-width:26px;text-align:center;">${d.perWeek}×</b>
    ${stepBtn(d.id, d.perWeek + 1, "＋", "Más veces por semana")}
  </div>`;

function cellHtml(cell, meal, i, picked) {
  const cls = { real: "wsReal", plan: "wsPlan", idea: "wsIdea", empty: "wsEmpty" }[cell.kind];
  const emojis = [...new Set(cell.dishes.map((d) => dishEmoji(d.name)))].slice(0, 2).join("");
  const names = cell.dishes.map((d) => d.name).join(", ");
  const say = `${DAY_NAMES[i]}, ${meal}: ${names || "sin registrar"}`;
  return `<button class="wsCell ${cls}${picked ? " wsPick" : ""}" style="--c:${MEAL_COLOR[meal]}" data-ws-cell="${i}|${meal}" aria-label="${esc(say)}">${names ? `<span class="e">${emojis}</span><span class="n">${esc(names)}</span>` : "＋"}</button>`;
}

export function renderWeekStandardCard(state, { today }) {
  const products = Array.isArray(state.products) ? state.products : [];
  const log = loadEaten();
  const purchases = allPurchases({ history: state.shoppingHistory || [], movements: state.financeLedger || [], products });
  const ctx = { purchases, products, today };
  const ui = loadUi();
  const std = ui.tab === "std";
  const offset = std ? 0 : Math.max(-8, Math.min(0, Number(ui.offset) || 0));
  const cal = weekCalendar(log, { today, recipes: loadRecipes(), schedule: loadMealSchedule(), offset });
  const { week } = cal;
  const cellAt = (i, meal) => (std ? { kind: cal.ideal[i][meal].length ? "real" : "empty", dishes: cal.ideal[i][meal] } : cal.days[i].meals[meal]);

  const grid = `
    <div class="wsGrid">
      <div></div>${EATEN_MEALS.map((m) => `<div class="wsHead" style="color:rgb(${MEAL_COLOR[m]})"><span>${MEAL_EMOJI[m]}</span>${cap(m)}</div>`).join("")}
      ${cal.days.map((d, i) => `
        <div class="wsDay ${d.isToday && !std ? "wsDayNow" : ""}">${DAY_NAMES[i].slice(0, 3)}${std ? "" : `<b>${Number(d.iso.slice(8))}</b>`}</div>
        ${EATEN_MEALS.map((m) => cellHtml(cellAt(i, m), m, i, ui.pick === `${i}|${m}`)).join("")}`).join("")}
    </div>`;

  // Detalle de la casilla tocada
  let detail = "";
  const [pi, pm] = String(ui.pick || "").split("|");
  if (pm && cal.days[pi]) {
    const day = cal.days[pi];
    const cell = cellAt(Number(pi), pm);
    const title = `<div style="font-size:12.5px;font-weight:700;">${MEAL_EMOJI[pm]} ${DAY_NAMES[pi]} · ${cap(pm)}</div>`;
    const addBtn = !std && !day.isFuture ? `<button class="btn primary" data-ws-note="${esc(day.iso)}|${pm}" style="font-size:12px;padding:6px 11px;margin-top:8px;">✍️ Anotar lo que comimos</button>` : "";
    if (std) detail = title + (cell.dishes.length ? cell.dishes.map(stepRow).join("") : `<div style="${small}margin-top:4px;">Todavía no sé qué suelen comer aquí. Se llena al registrar.</div>`);
    else if (cell.kind === "real") { const e = log.entries.find((x) => x.id === cell.id); detail = e ? entryHtml(e, ctx) + addBtn : ""; }
    else if (cell.kind === "plan") detail = `${title}<div style="font-size:12px;margin-top:4px;">Planearon: ${cell.dishes.map((d) => esc(d.name)).join(", ")}</div>${addBtn}`;
    else if (cell.kind === "idea") detail = `${title}<div style="font-size:12px;margin-top:4px;">Según su semana, tocaría: ${cell.dishes.map((d) => esc(d.name)).join(", ")}</div>${addBtn}`;
    else detail = `${title}<div style="${small}margin-top:4px;">${day.isFuture ? "Todavía no sé qué suelen comer aquí." : "Sin registrar."}</div>${addBtn}`;
    detail = `<div class="wsDetail">${detail}</div>`;
  }

  const legend = std ? "" : `<div class="wsLegend"><span><i style="background:rgba(74,222,128,.4);border:1px solid rgb(74,222,128)"></i>Comieron</span><span><i style="border:1px dashed rgb(74,222,128)"></i>Planeado</span><span><i style="border:1px dashed rgba(255,255,255,.45)"></i>Lo de siempre</span></div>`;
  const nav = std ? "" : `
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;">
      <button class="iconBtn" data-ws-off="${offset - 1}" aria-label="Semana anterior" ${offset <= -8 ? "disabled" : ""} style="width:32px;height:32px;">‹</button>
      <div style="font-size:12px;">${offset === 0 ? "Esta semana" : offset === -1 ? "La semana pasada" : `Semana del ${Number(cal.monday.slice(8))}/${cal.monday.slice(5, 7)}`} · <b>${cal.filled} de 28</b> comidas anotadas</div>
      <button class="iconBtn" data-ws-off="${offset + 1}" aria-label="Semana siguiente" ${offset >= 0 ? "disabled" : ""} style="width:32px;height:32px;">›</button>
    </div>`;
  const progress = week.ready ? "" : `
    <div style="font-size:12px;margin-top:10px;">Llevas ${week.daysLogged} de ${MIN_DAYS} días. Con ${MIN_DAYS} ya la uso para armar la compra.</div>
    <div class="wsBar"><div style="width:${Math.min(100, Math.round((week.daysLogged / MIN_DAYS) * 100))}%"></div></div>`;

  const top = [...week.dishes].sort((a, b) => b.perWeek - a.perWeek).slice(0, 6);
  const topHtml = std && top.length ? `
    <div style="font-size:12px;font-weight:700;color:#bbf7d0;margin-top:12px;">Lo que más comemos</div>
    ${top.map((d) => `<div class="wsTop"><span>${dishEmoji(d.name)} ${esc(d.name)}</span><div class="wsBar"><div style="width:${Math.min(100, Math.round((d.perWeek / 7) * 100))}%;background:rgb(${MEAL_COLOR[d.mealType]})"></div></div><b>${d.perWeek}×</b></div>`).join("")}
    ${week.cost ? `<div style="font-size:12px;margin-top:8px;">Cocinar esto en la semana cuesta cerca de <b>S/ ${week.cost.toFixed(2)}</b></div>` : ""}` : "";
  const hidden = std && week.hidden.length ? `
    <details style="margin-top:8px;"><summary style="${small}cursor:pointer;">De vez en cuando o quitados (${week.hidden.length})</summary>
      ${week.hidden.map((d) => `<div style="display:flex;align-items:center;gap:6px;padding:3px 0;"><div style="flex:1;font-size:12px;${dim}">${dishEmoji(d.name)} ${esc(d.name)} · ${esc(d.mealType)}</div>${stepBtn(d.id, 1, "＋", "Agregar a la semana")}</div>`).join("")}
    </details>` : "";
  const unused = std ? [] : unusedPurchases(log, ctx);

  return `
    ${css()}
    <details class="card" id="wsCard" ${ui.closed ? "" : "open"} style="background:rgba(15,23,42,0.75);color:#fff;border:1px solid rgba(74,222,128,0.28);margin-bottom:12px;padding:12px;">
      <summary style="cursor:pointer;font-size:14px;font-weight:700;color:#bbf7d0;">📆 Nuestra semana</summary>
      <div class="wsTabs"><button data-ws-tab="now" aria-pressed="${!std}">Lo que comemos</button><button data-ws-tab="std" aria-pressed="${std}">Semana estándar</button></div>
      ${nav}${grid}${legend}${detail}${progress}${topHtml}${hidden}
      ${unused.length ? `<div style="font-size:11.5px;color:#fde68a;margin-top:10px;">🧊 Lo compraste y no lo veo en sus comidas: ${unused.map((u) => `${esc(u.name)} (hace ${u.daysAgo} d)`).join(", ")}</div>` : ""}
      <button class="btn good" data-ws-list style="width:100%;margin-top:12px;font-size:13px;">🧺 Armar la compra de la semana</button>
    </details>`;
}

export function wireWeekStandardCard(root, { view, openList, openForgotten }) {
  const card = root.querySelector("#wsCard");
  if (!card) return;
  const set = (patch) => { saveUi({ ...loadUi(), ...patch }); view(); };
  const on = (attr, fn) => card.querySelectorAll(`[${attr}]`).forEach((b) => b.addEventListener("click", () => fn(b.getAttribute(attr), b)));
  card.addEventListener("toggle", (e) => { if (e.target === card) saveUi({ ...loadUi(), closed: !card.open }); });
  on("data-ws-tab", (v) => set({ tab: v, pick: "" }));
  on("data-ws-off", (v) => set({ offset: Number(v), pick: "" }));
  on("data-ws-cell", (v) => set({ pick: loadUi().pick === v ? "" : v }));
  on("data-ws-set", (id, b) => { saveEaten(setDishPerWeek(loadEaten(), id, Number(b.dataset.n))); view(); });
  on("data-ws-del", (id) => { saveEaten(removeEaten(loadEaten(), id)); view(); });
  on("data-ws-why", (id, b) => {
    const { ing, why } = b.dataset;
    const log = loadEaten();
    const entry = log.entries.find((e) => e.id === id);
    if (!entry) return;
    if (why === "olvide") { openForgotten(ing, entry.date); return; }
    saveEaten(setIngredientSource(log, id, ing, why));
    view();
  });
  // Lleva al cuadro del Chef con el día y la comida ya escritos
  on("data-ws-note", (v) => {
    const [iso, meal] = v.split("|");
    const inp = root.querySelector("#mbText");
    if (!inp) { root.querySelector("#mbCard")?.scrollIntoView({ block: "start", behavior: "smooth" }); return; }
    inp.value = `${cap(meal)} del ${iso}: `;
    inp.scrollIntoView({ block: "center", behavior: "smooth" });
    inp.focus({ preventScroll: true });
    inp.setSelectionRange(inp.value.length, inp.value.length);
  });
  on("data-ws-list", () => openList());
}
