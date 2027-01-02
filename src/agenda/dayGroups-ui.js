/**
 * dayGroups-ui.js — 🧩 Parecidos, una vista de Mi Día (agenda-ui.js la dibuja y la conecta)
 * deps de wireAlike = { load, save(fn), year: () => ctx de Mi año, askNames(prompt, parse), toast }
 */

import { addDays, dateAt } from "./agendaEngine.js";
import { buildNamesPrompt, choiceFromText, choiceOf, markDay, MIN_NOTED, nameGroup, parseNames, SHOW_DAYS, solveDays, traitLines } from "./dayGroups.js";
import { dayVectors, dayVectorsOn, ensureDayVectors } from "./dayVectors.js";
import { loadMagic } from "../todo/magicTodoStore.js";
import { loadScales } from "../scales/dailyScalesStore.js";
import { collectFacts, judgeDays } from "../year/yearEngine.js";
import { loadYear } from "../year/yearStore.js";

const M = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "setiembre", "octubre", "noviembre", "diciembre"];
const W = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const COLORS = ["#a891ff", "#f08a3c", "#35c2b0", "#e9c74a", "#f07fb0", "#6bb6ff", "#a8d65c", "#e0a98a"];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const wd = (iso) => dateAt(iso, 720).getDay();
const num = (iso) => +iso.slice(8);
const long = (iso) => `${W[wd(iso)]} ${num(iso)} de ${M[+iso.slice(5, 7) - 1]}`;
const short = (iso) => `${W[wd(iso)].slice(0, 3)} ${num(iso)} ${M[+iso.slice(5, 7) - 1].slice(0, 3)}`;
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const list = (a) => (a.length < 2 ? a.join("") : `${a.slice(0, -1).join(", ")} y ${a.at(-1)}`);
const many = (n, one, more) => `${n} ${n === 1 ? one : more}`;
const hrs = (m) => (m < 60 ? `${Math.round(m)} min` : `${Math.floor(Math.round(m) / 60)} h${Math.round(m) % 60 ? ` ${Math.round(m) % 60}` : ""}`);
const color = (g) => COLORS[g % COLORS.length];

// Lo que estás viendo (no se guarda)
const ui = { tab: "cal", only: false, sel: null, group: null, draft: "", fix: "" };
let S = null, good = new Map();
const tried = new Set(); // grupos a los que ya se les pidió nombre en esta visita

function compute(d, yctx, now = Date.now()) {
  const y = yctx || {}, facts = collectFacts({ sleepLog: y.sleepLog, moodDaily: y.moodDaily, moodScoreOf: y.moodScoreOf, ledger: y.ledger, agenda: d, magic: loadMagic().history, scales: loadScales(), now });
  good = new Map(judgeDays(facts, loadYear(), now).filter((x) => x.k !== "a").map((x) => [x.iso, x.v]));
  S = solveDays(d, facts, { now, vectors: dayVectors() });
  const from = addDays(S.today, -SHOW_DAYS + 1);
  S.shown = S.days.filter((x) => x.iso >= from);
  return S;
}

export const alikeSubtitle = () => "Tus días se agrupan solos";

/** Las pistas de un día, en palabras. */
function clues(r) {
  const a = [];
  if (r.sleep != null) a.push(`dormiste ${hrs(r.sleep)}`);
  if (r.work != null) a.push(r.work ? "trabajaste" : "no fuiste al trabajo");
  if (r.out >= 60) a.push(`estuviste ${hrs(r.out)} en la calle`);
  if (r.spend != null) a.push(`gastaste S/ ${Math.round(r.spend)}`);
  return list(a);
}

const write = (kind, ph, val) => `<form class="dgWrite" data-dg-form="${kind}"><input maxlength="40" data-dg-in="${kind}" aria-label="${ph}" placeholder="${ph}" value="${esc(val)}" autocomplete="off"><button>Guardar</button></form>`;
const pickGroups = (act, skip = -1, pre = "") => S.groups.map((g, i) => (i === skip ? "" : `<button data-dg="${act}" data-v="${i}" style="border-color:${color(i)}">${pre}${esc(g.name)}</button>`)).join("");

function askHtml() {
  if (S.ask) {
    return `<section class="dgAsk"><div class="dgM" style="color:#c9bcff">Solo una pregunta por hoy</div>
      <div class="dgQ">El ${long(S.ask.iso)} ${clues(S.ask.rec)}. ${S.ask.why === "odd" ? "No se parece a ningún otro día" : "Se parece a dos tipos de día a la vez"}. ¿Qué fue?</div>
      ${write("ask", "Escríbelo con tus palabras", ui.draft)}
      <div class="dgChips">${pickGroups("ask")}<button data-dg="ask" data-v="no">No me acuerdo</button></div></section>`;
  }
  const m = S.asked, x = m && S.days.find((z) => z.iso === m.id);
  if (!x) return "";
  const g = S.groups[x.g], also = g?.label ? g.days.filter((iso) => S.days.find((z) => z.iso === iso).how === "calc") : [];
  const title = m.none ? "No pasa nada. Ese día queda en «no sé»." : `Listo: ${esc(g?.name || "guardado")}.`;
  const text = m.none ? "No te lo vuelvo a preguntar." : also.length ? `Con esa respuesta también entendí ${list(also.slice(0, 4).map((i) => `el ${long(i)}`))}${also.length > 4 ? ` y ${also.length - 4} más` : ""}.` : `El ${long(x.iso)} ya tiene sentido.`;
  return `<section class="dgAsk" aria-live="polite"><div class="dgQ">${title}</div><div>${text}</div><button class="dgLink" data-dg="unask" data-v="${x.iso}">Cambiar mi respuesta</button></section>`;
}

const nameOf = (x) => S.groups[x.g]?.name;
function dayBtn(x, style = "") {
  const own = x.how === "noted" || x.how === "fixed", hide = ui.only && !own && x.how !== "today" && ui.tab === "cal";
  const cls = hide ? "off" : own ? `own${x.g < 0 ? " alone" : ""}` : x.how;
  const say = x.how === "today" ? "hoy" : x.g >= 0 ? `${nameOf(x)}${own ? "" : ", calculado"}` : own ? "anotado, sin grupo" : "no sé";
  return `<button class="dgD ${cls}" data-dg="day" data-v="${x.iso}" aria-label="${esc(`${long(x.iso)}, ${say}`)}" aria-pressed="${ui.group == null && x.iso === ui.sel}" style="${x.g >= 0 ? `--g:${color(x.g)};` : ""}${style}">${x.how === "none" && !hide ? "?" : num(x.iso)}</button>`;
}

function calHtml() {
  const lead = (wd(S.shown[0].iso) + 6) % 7;
  return `<div class="dgCal">${["L", "M", "X", "J", "V", "S", "D"].map((x) => `<span>${x}</span>`).join("")}${"<i></i>".repeat(lead)}${S.shown.map((x) => dayBtn(x)).join("")}</div>
    <button data-dg="only" aria-pressed="${ui.only}">${ui.only ? "Rellenar con días parecidos" : "Ver solo lo que anoté"}</button>`;
}

/** Al centro de cada grupo, los días anotados; alrededor, los calculados. */
function mapHtml() {
  const box = (xs, head, wide) => {
    const r = xs.length < 2 ? 0 : 15.5 * Math.sqrt(xs.length), size = 2 * r + 32;
    return `<div class="dgBox${wide ? " wide" : ""}" style="${head.style}">${head.html}<div class="dgDots" style="height:${size.toFixed(0)}px">${xs.map((x, n) => { const a = n * 2.39996, q = xs.length < 2 ? 0 : 15.5 * Math.sqrt(n + 0.35); return dayBtn(x, `left:calc(50% + ${(Math.cos(a) * q).toFixed(1)}px);top:${(size / 2 + Math.sin(a) * q).toFixed(1)}px`); }).join("")}</div></div>`;
  };
  const order = (x) => (x.how === "calc" ? 1 : 0), lost = S.shown.filter((x) => x.g < 0 && x.how !== "today");
  return `<div class="dgMap">${S.groups.map((g, i) => {
    const xs = S.shown.filter((x) => x.g === i).sort((a, b) => order(a) - order(b));
    return box(xs, { style: `--g:${color(i)}`, html: `<button data-dg="group" data-v="${i}">${esc(g.name)} (${xs.length})</button>` }, xs.length > 15);
  }).join("")}${lost.length ? box(lost, { style: "", html: `<div class="dgM" style="text-align:center;padding:12px 4px">Sin grupo (${lost.length})</div>` }, lost.length > 15) : ""}</div>`;
}

const partsHtml = (title, rows) => (rows.length ? `<div><b>${title}</b>${rows.map((p) => `<div class="dgP"><span>${p.when}</span><span>${esc(p.what)}</span><span>${p.n ? `${p.n} de ${p.of}` : ""}</span></div>`).join("")}</div>` : "");

function dayHtml() {
  const x = S.days.find((z) => z.iso === ui.sel);
  if (!x) return "";
  const r = x.rec, c = clues(r), g = S.groups[x.g], own = x.how === "noted" || x.how === "fixed";
  let title, why, parts = "";
  if (x.how === "today") { title = "Hoy"; why = "El día todavía no termina. Mañana lo comparo con los demás."; }
  else if (x.how === "calc") { title = `Parece: ${esc(g.name)}`; why = `Casi no anotaste, pero ${c}.`; parts = partsHtml("En días así, sueles", g.traits.parts); }
  else if (own) {
    title = esc(g?.name || "Un día distinto");
    why = `${x.how === "fixed" ? "Lo dijiste tú." : "Lo anotaste."}${c ? ` Ese día ${c}.` : ""}${g ? "" : " No se parece lo suficiente a otros como para tener grupo."}`;
    parts = partsHtml("Lo que hiciste", r.parts.map((what, i) => ({ when: ["Mañana", "Tarde", "Noche"][i], what })).filter((p) => p.what));
  } else {
    title = "No sé qué día fue";
    why = x.why === "blind" ? `${c ? `Solo sé que ${c}. Con una pista no alcanza` : "No llegó ninguna pista"}. Prefiero no inventar.` : x.why === "told" ? "Me dijiste que no es de ningún grupo." : `Ese día ${c}. ${x.why === "odd" ? "No se parece a ninguno que hayas anotado." : "Se parece a dos grupos a la vez."}`;
  }
  const marked = x.how === "fixed" || x.why === "told";
  const fix = x.how === "today" ? "" : marked ? `<button class="dgLink" data-dg="unfix">Deshacer lo que dije</button>` : `<div><b>${x.how === "calc" ? "¿Le acertó?" : own ? "¿Es de otro tipo?" : "¿Te acuerdas?"}</b></div>
    <div class="dgChips">${x.how === "calc" ? `<button data-dg="fix" data-v="${x.g}" style="border-color:${color(x.g)}">Sí, así fue</button>` : ""}${pickGroups("fix", x.g, x.how === "calc" ? "No, fue: " : "")}${x.g >= 0 ? `<button data-dg="fix" data-v="no">Ninguno</button>` : ""}</div>${write("fix", "O escríbelo tú", ui.fix)}`;
  return `<section aria-live="polite"><div><div class="dgM">${cap(long(x.iso))}</div><h3>${title}</h3><div>${why}</div></div>${parts}
    ${x.near.length ? `<div><b>Los que más se le parecen</b><div class="dgChips" style="margin-top:8px">${x.near.map((i) => `<button data-dg="day" data-v="${i}">${cap(short(i))}</button>`).join("")}</div></div>` : ""}${fix}</section>`;
}

function groupHtml() {
  const i = ui.group, g = S.groups[i];
  if (!g) return "";
  const lines = [...traitLines(g.traits), g.traits.tags.length ? `aparece ${list(g.traits.tags.map((t) => `«${esc(t)}»`))}` : ""].filter(Boolean), known = g.teach.filter((iso) => good.has(iso)), ok = known.filter((iso) => good.get(iso) > 0).length;
  return `<section style="--g:${color(i)}"><form class="dgWrite" data-dg-form="name"><input maxlength="40" data-dg-in="name" aria-label="Nombre del grupo" value="${esc(g.name)}" style="border-color:${color(i)};font-weight:700" autocomplete="off"><button>Cambiar</button></form>
    <div class="dgM">${g.own === "yo" ? "El nombre lo pusiste tú." : g.own === "ia" ? "Nombre propuesto por la IA. Cámbialo si no te suena." : "Nombre provisional. Ponle el tuyo."}</div>
    ${lines.length ? `<div><b>Qué tienen en común:</b> ${list(lines)}.</div>` : ""}
    <div>${g.teach.length < 3 ? "Todavía es muy nuevo para sacar conclusiones." : known.length ? `De ${known.length} que sé cómo salieron, ${ok === 1 ? "1 fue bueno" : `${ok || "ninguno"} ${ok ? "fueron buenos" : "fue bueno"}`}.` : "Aún no sé si suelen salir buenos o malos."}</div>
    ${partsHtml("Cómo suelen ser", g.traits.parts)}</section>`;
}

function bodyHtml() {
  if (!S.ready) {
    return `<section><h3>Todavía no veo grupos</h3><div>${S.noted < MIN_NOTED ? `Necesito ${MIN_NOTED} días con 3 cosas anotadas o más en tu bitácora. Llevas ${S.noted}.` : `Ya tienes ${S.noted} días anotados, pero aún no se separan en tipos claros. Con más días irán apareciendo.`}</div></section>`;
  }
  if (!S.days.some((x) => x.iso === ui.sel)) ui.sel = (S.shown.findLast?.((x) => x.how === "calc") || S.shown.at(-2) || S.shown.at(-1)).iso;
  const past = S.shown.filter((x) => x.how !== "today"), own = past.filter((x) => x.how === "noted" || x.how === "fixed").length, calc = past.filter((x) => x.how === "calc").length, none = past.length - own - calc;
  const head = ui.tab === "map" ? [many(S.groups.length, "tipo de día", "tipos de día"), "Se juntaron solos. Toca un nombre para ver el grupo, o un punto para ver ese día."]
    : ui.only ? [`Anotaste ${own} de ${past.length} días`, "Así se ve sin ayuda: cada pausa deja un hueco."]
    : [`Se entienden ${own + calc} de ${past.length} días`, `${own} los contaste tú, ${calc} ${calc === 1 ? "lo calculé" : "los calculé"} y ${none} no ${none === 1 ? "lo" : "los"} sé.`];
  return `${askHtml()}<section>
    <div class="dgSeg">${[["cal", "Calendario"], ["map", "Grupos"]].map(([v, t]) => `<button data-dg="tab" data-v="${v}" aria-pressed="${ui.tab === v}">${t}</button>`).join("")}</div>
    <div><h3>${head[0]}</h3><div class="dgM">${head[1]}</div></div>
    ${ui.tab === "map" ? mapHtml() : calHtml()}
    <div class="dgKey"><span><i></i>Lo anotaste</span><span><i class="c"></i>Lo calculé</span><span><b>?</b> No sé</span></div>
    <div class="dgM">${S.byMeaning ? "Comparo lo que escribes por su significado, con Voyage." : dayVectorsOn() ? "Voyage está leyendo tus días. Mientras tanto comparo por actividades." : "Comparo por actividades. Con tu clave de Voyage (ajustes de NeuroChat) también por significado."}</div>
  </section><div id="dgDetail">${ui.group != null ? groupHtml() : dayHtml()}</div>`;
}

export function viewAlike(d, yctx, now = Date.now()) {
  compute(d, yctx, now);
  return `<div class="dg" id="dgRoot">${bodyHtml()}</div>`;
}

export function wireAlike(root, deps) {
  const box = root.querySelector("#dgRoot");
  if (!box) return;
  const paint = () => { compute(deps.load(), deps.year?.()); if (!S.groups[ui.group]) ui.group = null; box.innerHTML = bodyHtml(); };
  // Lo que llega solo (huellas, nombres) no te interrumpe si estás escribiendo
  const quiet = () => { if (box.isConnected && !box.contains(document.activeElement?.closest?.("input"))) paint(); };
  const save = (fn) => { deps.save(fn); paint(); };
  const choice = (v) => (v === "no" ? { none: true } : choiceOf(S.groups[+v]));
  const show = () => box.querySelector("#dgDetail")?.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });

  box.addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-dg]");
    if (!b) return;
    const a = b.dataset.dg, v = b.dataset.v;
    if (a === "ask") { const iso = S.ask.iso; ui.sel = iso; ui.group = null; ui.draft = ""; save((d) => markDay(d, iso, choice(v), { ask: true })); }
    else if (a === "unask") save((d) => markDay(d, v, null));
    else if (a === "fix") save((d) => markDay(d, ui.sel, choice(v)));
    else if (a === "unfix") save((d) => markDay(d, ui.sel, null));
    else {
      if (a === "tab") ui.tab = v;
      if (a === "only") ui.only = !ui.only;
      if (a === "day") { ui.sel = v; ui.group = null; ui.fix = ""; }
      if (a === "group") ui.group = +v;
      paint();
      if (a === "day" || a === "group") show();
    }
    [...box.querySelectorAll(`[data-dg="${a}"]`)].find((x) => x.dataset.v === v)?.focus({ preventScroll: true });
  });
  box.addEventListener("input", (ev) => { const k = ev.target.dataset.dgIn; if (k === "ask") ui.draft = ev.target.value; if (k === "fix") ui.fix = ev.target.value; });
  box.addEventListener("submit", (ev) => {
    ev.preventDefault();
    const k = ev.target.dataset.dgForm, text = ev.target.querySelector("input").value.trim();
    if (!text) return;
    if (k === "name") { const g = S.groups[ui.group], key = g.key; save((d) => nameGroup(d, g, text)); const i = S.groups.findIndex((x) => x.key === key); ui.group = i < 0 ? null : i; paint(); deps.toast?.("Nombre guardado"); return; }
    const iso = k === "ask" ? S.ask.iso : ui.sel, what = choiceFromText(S.groups, text);
    ui.draft = ui.fix = ""; ui.sel = iso; ui.group = null;
    save((d) => markDay(d, iso, what, { ask: k === "ask" }));
  });

  ensureDayVectors(S.days.map((x) => x.rec), quiet).then(async () => {
    // Nombres con IA: solo para grupos sin nombre, una vez por visita
    const need = S.groups.filter((g) => !g.own && !tried.has(g.key));
    if (!need.length || !box.isConnected) return;
    need.forEach((g) => tried.add(g.key));
    const names = await deps.askNames?.(buildNamesPrompt(need), (raw) => parseNames(raw, need.length));
    if (!names) return;
    deps.save((d) => { need.forEach((g, i) => { if (!(d.dayTypes || []).some((t) => t?.id === g.key && t.src === "yo")) nameGroup(d, g, names[i], { src: "ia" }); }); });
    quiet();
  });
}
