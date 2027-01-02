/**
 * year-ui.js — 📈 Mi año: la línea de días buenos y malos (Más › Mi año)
 * ctx (lo pasa main.js) = { sleepLog, moodDaily, moodScoreOf, ledger, toast }
 */

import { addDays, dateAt, dayKey } from "../agenda/agendaEngine.js";
import { loadAgenda } from "../agenda/agendaStore.js";
import { loadMagic } from "../todo/magicTodoStore.js";
import { loadScales } from "../scales/dailyScalesStore.js";
import { loadYear, setYearDay } from "./yearStore.js";
import { MIN_DAYS, MIN_TAG, backtest, collectFacts, forecast, judgeDays, learnPool, leversOf, monthTotals, project, tagStats, weekday, yearLine, yearsOf } from "./yearEngine.js";

const M = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const W = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const pc = (x) => Math.round(x * 100);
const sg = (x) => { const n = Math.round(x); return `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n)}`; };
const many = (n, one, more) => `${n} ${n === 1 ? one : more}`;
const plural = (w) => (w.endsWith("s") ? w : `${w}s`);
const dayLabel = (iso) => `${W[weekday(iso)]} ${+iso.slice(8)} ${M[+iso.slice(5, 7) - 1]}`;

// Lo que estás viendo (no se guarda: al volver a abrir la app, es hoy)
const ui = { year: null, who: "yo", range: null, sel: null, tag: "", levers: new Set() };
let D = null; // lo último calculado

function compute(ctx) {
  const now = Date.now(), today = dayKey(now), thisYear = +today.slice(0, 4);
  const facts = collectFacts({ sleepLog: ctx.sleepLog, moodDaily: ctx.moodDaily, moodScoreOf: ctx.moodScoreOf, ledger: ctx.ledger, agenda: loadAgenda(), magic: loadMagic().history, scales: loadScales(), now });
  const store = loadYear(), days = judgeDays(facts, store, now), years = yearsOf(days);
  const year = years.includes(ui.year) ? ui.year : thisYear;
  const line = yearLine(days, year), current = year === thisYear;
  const pool = line.length ? learnPool(days, line.at(-1).iso).filter((d) => d.iso !== today || d.k === "c") : []; // hoy todavía puede cambiar
  let sel = line.findIndex((d) => d.iso === ui.sel);
  if (sel < 0) sel = line.length - 1;
  const recent = ui.range ? ui.range === "recent" : line.length < MIN_DAYS;
  const proj = current && !recent && ui.who !== "fe" && line.length ? project(pool, line.at(-1).y, today) : null;
  return { store, today, years, year, line, current, pool, sel, recent, proj, tomorrow: addDays(today, 1) };
}

const seg = (act, items, cur, label) => `<div class="ylSeg" role="group" aria-label="${label}">${items.map(([t, v, c = ""]) => `<button class="${c}" data-yl="${act}" data-v="${v}" aria-pressed="${String(v) === String(cur)}">${t}</button>`).join("")}</div>`;

function headHtml() {
  const { line, year, current, proj, pool, who = ui.who } = D, fe = who === "fe";
  const known = line.filter((d) => (fe ? d.ferg : d.k !== "a")), val = (d) => (fe ? d.ferg : d.v);
  const g = known.filter((d) => val(d) > 0).length, last = line.at(-1), y = fe ? last.fy : last.y, rest = line.length - known.length;
  const name = fe ? "El año de Fergis" : current ? "Lo que va de tu año" : `Tu ${year}`;
  const state = Math.round(y) > 0 ? "a favor" : Math.round(y) < 0 ? "en contra" : "parejo";
  let msg = "";
  if (proj) msg = `<b>Si sigues igual, cierras el año cerca de ${sg(proj.mid)}</b> (entre ${sg(proj.lo)} y ${sg(proj.hi)}).${proj.n >= 7 ? ` Con un día por semana que pase de malo a bueno, ${sg(proj.up)}.` : ""}`;
  else if (current && !fe && pool.length < MIN_DAYS) msg = `Empiezo a predecir con ${MIN_DAYS} días anotados. Llevas ${pool.length}.`;
  return `<div><div class="ylBig">${!known.length ? "Sin datos aún" : known.length < 7 && current ? "Recién empieza" : `${pc(g / known.length)} % ${fe ? "bien" : "buenos"}`}</div>
    ${known.length ? `<div>${name} ${current ? "está" : "cerró"} ${state}${Math.round(y) ? `, en ${sg(y)}` : ""}.</div>` : fe ? "<div>Marca abajo cómo estuvo su día.</div>" : ""}
    <div class="ylM">${many(g, fe ? "bien" : "bueno", fe ? "bien" : "buenos")}, ${many(known.length - g, fe ? "mal" : "malo", fe ? "mal" : "malos")}, ${many(rest, fe ? "sin marcar" : "promediado", fe ? "sin marcar" : "promediados")}</div></div>
  ${seg("who", [["Yo", "yo"], ["Fergis", "fe"], ["Los dos", "dos"]], who, "Qué línea ver")}
  <svg id="ylChart" tabindex="0" role="img" aria-label="Línea del año. Con las flechas cambias de día"></svg>
  <div class="ylKey">${fe ? "" : '<span><i style="color:#8f6bff"></i>Tú</span>'}${who === "yo" ? "" : '<span><i style="color:#d9772b"></i>Fergis</span>'}<span><i style="border-top-style:dotted"></i>${fe ? "Sin marcar" : who === "yo" ? "Promediado" : "Promediado o sin marcar"}</span>${proj ? '<span><i style="border-top-style:dashed;color:#c9d2e6"></i>Si sigues igual</span><span><i style="border-top-style:dashed;color:var(--good)"></i>Con un día más a favor por semana</span>' : ""}${ui.tag && !fe ? `<span>Puntos: ${esc(ui.tag)}</span>` : ""}</div>
  ${msg ? `<div>${msg}</div>` : ""}
  ${current ? `<button data-yl="go" class="ylLeft">${goText()}</button>` : ""}
  ${seg("range", [["Últimos 30 días", "recent"], ["Todo el año", "all"]], D.recent ? "recent" : "all", "Periodo")}`;
}

const goText = () => { const f = forecast(D.pool, D.tomorrow); return f ? `Mañana: ${pc(f.p)} % de que sea bueno. Mira cómo subirlo ↓` : "Mañana: aún no sé ↓"; };

function dayHtml() {
  const d = D.line[D.sel], m = D.store.days[d.iso] || {}, isToday = d.iso === D.today;
  const word = (v) => (v > 0 ? "Bueno" : "Malo"), tone = (v) => `<b class="${v > 0 ? "ylUp" : "ylDn"}">${v > 0 ? "▲" : "▼"} ${word(v)}</b>`;
  let why;
  if (d.k === "c") why = `${tone(d.v)}, porque lo dijiste tú.`;
  else if (d.k === "n") { const top = d.reasons.filter((r) => Math.sign(r.s) === d.v && r.short).sort((a, b) => Math.abs(b.s) - Math.abs(a.s)).slice(0, 2).map((r) => r.short); why = `${tone(d.v)}${isToday ? " hasta ahora" : ""}: ${top.join(" y ")}.`; }
  else if (isToday) why = "<b>Todavía no lo decido.</b> Falta que anotes algo más de hoy.";
  else {
    const g = d.same.filter((v) => v > 0).length, n = d.same.length, w = W[weekday(d.iso)];
    why = `<b>Promediado.</b> ${d.reasons.length > 1 ? "Lo bueno y lo malo se compensaron." : "Casi no anotaste."} ${n ? `De tus ${n === 1 ? `último ${w} con datos` : `últimos ${n} ${plural(w)} con datos`}, ${g === 1 ? "1 fue bueno" : `${g} fueron buenos`}; por eso mueve la línea ${d.v > 0 ? "+" : d.v < 0 ? "−" : ""}${Math.abs(d.v).toFixed(1)}.` : "No hay días parecidos antes, así que no mueve la línea."}`;
  }
  const rows = d.reasons.map((r) => `<li><span class="${r.s > 0 ? "ylUp" : r.s < 0 ? "ylDn" : "ylM"}">${r.s > 0 ? "▲" : r.s < 0 ? "▼" : "•"}</span>${esc(r.label)}</li>`).join("") + (d.f?.tags.length ? `<li><span class="ylM">•</span><span>${esc(d.f.tags.join(", "))}</span></li>` : "");
  const both = D.line.filter((x) => x.k !== "a" && x.ferg), eq = both.filter((x) => x.v === x.ferg).length;
  return `<div class="ylRow"><button data-yl="step" data-v="-1" aria-label="Día anterior" ${D.sel ? "" : "disabled"}>←</button><h3>${isToday ? "Hoy, " : ""}${dayLabel(d.iso)}</h3><button data-yl="step" data-v="1" aria-label="Día siguiente" ${D.sel < D.line.length - 1 ? "" : "disabled"}>→</button></div>
  <div>${why}</div>${rows ? `<ul>${rows}</ul>` : ""}
  <div><div class="ylM" style="margin-bottom:6px">${d.app || d.fix ? "¿Se equivocó? Cámbialo" : "¿Cómo fue? Dímelo tú"}</div>${seg("fix", [["▲ Bueno", 1, "ylG"], ["▼ Malo", -1, "ylB"]], d.k === "a" ? 0 : d.v, "Tu día")}
  ${d.fix ? `<span class="ylM">${d.app ? `La app dijo «${word(d.app).toLowerCase()}».` : "La app no lo había decidido."}</span><button class="ylLink" data-yl="unfix">Deshacer</button>` : ""}</div>
  <input id="ylNote" maxlength="300" aria-label="Tu nota del día" placeholder="Cuenta algo que la app no sabe" value="${esc(m.note)}">
  <div class="ylFe"><h3>¿Y Fergis${isToday ? " hoy" : ", ese día"}?</h3>${seg("ferg", [["▲ Bien", 1, "ylG"], ["▼ Mal", -1, "ylB"]], d.ferg, "El día de Fergis")}
  <input id="ylFnote" maxlength="300" aria-label="Nota sobre el día de Fergis" placeholder="¿Qué lo hizo así? (opcional)" value="${esc(m.fnote)}">
  <div class="ylM">${both.length < 20 ? "Cuando marques 20 días te digo si sus días buenos coinciden con los tuyos." : `Coincidieron en ${eq} de ${both.length} días (${pc(eq / both.length)} %).`}</div></div>`;
}

function monthsHtml() {
  const a = monthTotals(D.line, ui.who === "fe" ? "ferg" : "v"), top = Math.max(5, ...a.map((x) => Math.abs(x.v)));
  return `<div><h3>Mes por mes${ui.who === "fe" ? " de Fergis" : ""}</h3><div class="ylM">Días buenos menos días malos. A la izquierda de la raya, el mes va negativo.</div></div><div>${a.map(({ m, v }) => {
    const z = Math.round(v), t = `<i style="width:${(Math.abs(v) / top) * 72}%"></i><span>${sg(z)}</span>`;
    return `<div class="ylMonth"><span class="ylM">${M[m]}</span><div>${z < 0 ? t : ""}</div><div>${z >= 0 ? t : ""}</div></div>`;
  }).join("")}</div>`;
}

function tomorrowHtml() {
  const list = leversOf(D.pool), on = [...ui.levers].filter((id) => list.some((l) => l.id === id)), f = forecast(D.pool, D.tomorrow, on);
  if (!f) return `<div><h3>Mañana</h3><div class="ylBig">Aún no sé</div><div>Con ${many(D.pool.length, "día anotado", "días anotados")} sería adivinar. Empiezo a los ${MIN_DAYS}.</div></div>`;
  const b = backtest(D.pool);
  const text = !f.levers ? `Así suelen salirte los ${f.weekend ? "fines de semana" : "días de semana"}.${list.length ? " Toca lo que harías para ver cuánto cambia." : ""}`
    : f.n ? `${f.n === 1 ? "El único día" : `En los ${f.n} días`} en que pasó ${f.levers > 1 ? "todo eso" : "eso"}, ${f.n === 1 ? (f.good ? "fue bueno" : "fue malo") : `${f.good} fueron buenos`}.` : "Todo eso nunca pasó el mismo día: no tengo con qué compararlo.";
  return `<div><h3>Mañana</h3><div class="ylBig">${pc(f.p)} % a favor</div><div>${text}</div></div>
  ${list.length ? `<div class="ylList">${list.map((l) => `<button class="ylLev" data-yl="lever" data-v="${esc(l.id)}" aria-pressed="${on.includes(l.id)}"><b>${on.includes(l.id) ? "✓" : ""}</b><span>${esc(l.label)}<small>${pc(l.yes)} % buenos si pasa, ${pc(l.no)} % si no</small></span></button>`).join("")}</div>` : ""}
  <div class="ylM">${b ? `Sabiendo solo cómo dormiste, habría acertado ${b.hit} de ${b.n} días. Decir siempre «bueno» acertaba ${b.always}. ` : ""}Ojo: el sueño y lo que terminas ya cuentan para decidir si el día fue bueno, así que estos números salen algo inflados. Tus correcciones los vuelven más confiables.</div>`;
}

function tagsHtml() {
  const a = tagStats(D.pool), g = D.pool.length ? D.pool.filter((d) => d.v > 0).length / D.pool.length : 0;
  return `<div><h3>Qué hay en tus días buenos y malos</h3><div class="ylM">${a.length ? `De tus últimos 12 meses${D.current ? "" : ` hasta ese año`}. La raya blanca es tu promedio, ${pc(g)} % buenos. Toca uno para verlo en la línea. Que coincida no prueba que sea la causa.` : `Necesito ver algo al menos ${MIN_TAG} días antes de sacar conclusiones. Salen de tu bitácora y de las actividades de tu ánimo.`}</div></div>
  ${a.length ? `<div class="ylList">${a.map((t) => `<button class="ylTag" data-yl="tag" data-v="${esc(t.tag)}" aria-pressed="${ui.tag === t.tag}"><span>${esc(t.tag)}</span><span>${t.good} de ${t.n} buenos</span><span class="ylBar"><i style="width:${(t.good / t.n) * 100}%;background:var(${t.good / t.n >= g ? "--good" : "--danger"})"></i><u style="left:${g * 100}%"></u></span></button>`).join("")}</div>` : ""}`;
}

function calHtml() {
  const by = new Map(D.line.map((d, i) => [d.iso, i])), months = [...new Set(D.line.map((d) => d.iso.slice(0, 7)))];
  return `<h3>Todos los días</h3><div>${months.map((mk) => `<div class="ylCal"><span>${M[+mk.slice(5) - 1]}</span>${Array.from({ length: 31 }, (_, k) => {
    const i = by.get(`${mk}-${String(k + 1).padStart(2, "0")}`);
    if (i === undefined) return "<i></i>";
    const d = D.line[i];
    return `<i data-yl="day" data-v="${d.iso}" class="${d.k === "a" ? "a" : d.v > 0 ? "g" : "b"}${i === D.sel ? " s" : ""}"></i>`;
  }).join("")}</div>`).join("")}</div>
  <div class="ylKey"><span><i class="q g"></i>Bueno</span><span><i class="q b"></i>Malo</span><span><i class="q a"></i>Promediado</span></div>`;
}

function bodyHtml(ctx) {
  D = compute(ctx);
  const years = D.years.length > 1 ? seg("year", D.years.slice(-4).map((y) => [y, y]), D.year, "Año") : "";
  if (!D.line.length) return `<h2>📈 Mi año</h2><section>Todavía no hay nada anotado. Registra cómo dormiste, tu ánimo o tu bitácora y aquí empieza tu línea.</section>`;
  return `<h2>📈 Mi año</h2>${years}
  <section id="ylHead">${headHtml()}</section><section id="ylDay">${dayHtml()}</section><section>${monthsHtml()}</section>
  ${D.current ? `<section id="ylTom">${tomorrowHtml()}</section>` : ""}<section>${tagsHtml()}</section><section id="ylCal">${calHtml()}</section>`;
}

/** Todo el contenido de la pestaña (main.js lo mete en <main>). */
export function renderYear(ctx) { return `<div class="yl" id="ylRoot">${bodyHtml(ctx)}</div>`; }

const PAD_L = 36, PAD_R = 10;
let scale = null; // { a, xe } para saber qué día tocaste

function drawChart(root) {
  const el = root.querySelector("#ylChart"), w = el?.clientWidth;
  if (!w || !D) return;
  const { line, proj: P } = D, who = ui.who, h = 260, T = 16, B = 26, N = line.length;
  // Todo el año se mide en días desde el primero de la línea; con predicción llega al 31 de diciembre
  const a = D.recent ? Math.max(0, N - 30) : 0, b = N - 1, xe = P ? b + P.n : b;
  scale = { a, b, xe };
  const ser = [];
  if (who !== "fe") ser.push(["y", "#8f6bff", (d) => d.k === "a"]);
  if (who !== "yo") ser.push(["fy", "#d9772b", (d) => !d.ferg]);
  const pre = (k) => (a ? line[a - 1][k] : 0), shown = line.slice(a);
  const ys = ser.flatMap(([k]) => [pre(k), ...shown.map((d) => d[k])]);
  if (!D.recent) ys.push(0);
  if (P) ys.push(P.lo, P.hi, P.up);
  let lo = Math.min(...ys), hi = Math.max(...ys);
  if (hi - lo < 6) { hi += 3; lo -= 3; }
  const pad = (hi - lo) * 0.08; lo -= pad; hi += pad;
  const X = (i) => PAD_L + ((i - a + 1) / (xe - a + 1)) * (w - PAD_L - PAD_R), Y = (v) => T + ((hi - v) / (hi - lo)) * (h - T - B);
  const st = [1, 2, 5, 10, 20, 50, 100].find((s) => (hi - lo) / s <= 6) || 200;
  let o = "";
  for (let v = Math.ceil(lo / st) * st; v <= hi; v += st) o += `<line x1="${PAD_L}" x2="${w - PAD_R}" y1="${Y(v)}" y2="${Y(v)}" stroke="${v ? "rgba(255,255,255,.09)" : "rgba(255,255,255,.5)"}"/><text x="${PAD_L - 6}" y="${Y(v) + 4}" text-anchor="end">${sg(v)}</text>`;
  const isoAt = (i) => addDays(line[0].iso, i);
  if (xe - a > 45) {
    const skip = Math.ceil((xe - a) / 30 / (w / 48));
    for (let i = a, c = 0; i <= xe; i++) { const iso = isoAt(i); if (iso.endsWith("-01")) { if (c++ % skip === 0 && X(i) < w - 26) o += `<text x="${X(i)}" y="${h - 6}">${M[+iso.slice(5, 7) - 1]}</text>`; } }
  } else {
    const step = Math.max(1, Math.ceil((xe - a + 1) / 4));
    for (let i = a; i <= xe; i += step) { const iso = isoAt(i); o += `<text x="${Math.min(X(i), w - 24)}" y="${h - 6}" text-anchor="middle">${+iso.slice(8)} ${M[+iso.slice(5, 7) - 1]}</text>`; }
  }
  if (who === "yo" && lo < 0 && hi > 0) o += `<path d="M${X(a - 1)} ${Y(0)}L${X(a - 1)} ${Y(pre("y"))}${shown.map((d, j) => `L${X(a + j)} ${Y(d.y)}`).join("")}L${X(b)} ${Y(0)}Z" fill="#8f6bff" opacity=".16"/>`;
  for (const [k, c, loose] of ser) {
    let solid = "", dots = "", was = null, y = pre(k);
    shown.forEach((d, j) => { const s = loose(d), p = `${s === was ? "" : `M${X(a + j - 1)} ${Y(y)}`}L${X(a + j)} ${Y(d[k])}`; if (s) dots += p; else solid += p; was = s; y = d[k]; });
    o += `<g fill="none" stroke="${c}" stroke-width="2.5" stroke-linejoin="round"><path d="${solid}"/><path d="${dots}" stroke-dasharray="2 3"/></g>`;
  }
  if (P) {
    const y0 = line[b].y, x0 = X(b), x1 = X(xe);
    let up = "", dn = "";
    for (let j = 0; j <= 20; j++) { const f = j / 20, x = x0 + (x1 - x0) * f, m = y0 + (P.mid - y0) * f, r = Math.sqrt(f); up += `${j ? "L" : "M"}${x} ${Y(m + (P.hi - P.mid) * r)}`; dn = `L${x} ${Y(m - (P.mid - P.lo) * r)}${dn}`; }
    o += `<path d="${up}${dn}Z" fill="#9fabc4" opacity=".2"/><path d="M${x0} ${Y(y0)}L${x1} ${Y(P.mid)}" stroke="#c9d2e6" stroke-width="2" stroke-dasharray="7 5"/><path d="M${x0} ${Y(y0)}L${x1} ${Y(P.up)}" stroke="var(--good)" stroke-width="2" stroke-dasharray="7 5"/>`;
    o += `<text class="v" x="${x1}" y="${Y(P.mid) - 6}" text-anchor="end">${sg(P.mid)}</text>`;
    if (Y(P.mid) - Y(P.up) > 18) o += `<text class="v" x="${x1}" y="${Y(P.up) - 6}" text-anchor="end">${sg(P.up)}</text>`;
  }
  if (ui.tag && who !== "fe") shown.forEach((d, j) => { if (d.k !== "a" && d.f?.tags.includes(ui.tag)) o += `<circle cx="${X(a + j)}" cy="${Y(d.y)}" r="4" fill="${d.v > 0 ? "var(--good)" : "#111a2e"}" stroke="${d.v > 0 ? "#111a2e" : "var(--danger)"}" stroke-width="1.5"/>`; });
  if (D.sel >= a) { o += `<line x1="${X(D.sel)}" x2="${X(D.sel)}" y1="${T}" y2="${h - B}" stroke="#fff" opacity=".5"/>`; for (const [k, c] of ser) o += `<circle cx="${X(D.sel)}" cy="${Y(line[D.sel][k])}" r="6" fill="${c}" stroke="#fff" stroke-width="2"/>`; }
  el.innerHTML = o;
}

let ro = null;

export function wireYear(root, ctx) {
  const box = root.querySelector("#ylRoot");
  if (!box) return;
  const paint = () => { box.innerHTML = bodyHtml(ctx); bindChart(); };
  const again = (act, v) => { paint(); [...box.querySelectorAll(`[data-yl="${act}"]`)].find((b) => b.dataset.v === v)?.focus({ preventScroll: true }); };
  const save = (patch) => { if (!setYearDay(D.line[D.sel].iso, patch)) ctx.toast?.("No se pudo guardar: el teléfono no tiene espacio."); };
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
  const pick = (i) => { const n = Math.max(0, Math.min(D.line.length - 1, i)); ui.sel = D.line[n].iso; if (D.recent && n < D.line.length - 30) ui.range = "all"; };

  box.addEventListener("click", (e) => {
    const b = e.target.closest("[data-yl]");
    if (!b) return;
    const act = b.dataset.yl, v = b.dataset.v;
    if (act === "go") return box.querySelector("#ylTom")?.scrollIntoView({ behavior: calm });
    if (act === "year") { ui.year = +v; ui.sel = null; ui.range = null; }
    if (act === "who") ui.who = v;
    if (act === "range") { ui.range = v; if (v === "recent" && D.sel < D.line.length - 30) ui.sel = null; }
    if (act === "step") pick(D.sel + +v);
    if (act === "day") { ui.sel = v; pick(D.line.findIndex((d) => d.iso === v)); }
    if (act === "fix") save({ fix: +v });
    if (act === "unfix") save({ fix: null });
    if (act === "ferg") { save({ f: D.line[D.sel].ferg === +v ? null : +v }); if (ui.who === "yo") ui.who = "dos"; }
    if (act === "lever") ui.levers.has(v) ? ui.levers.delete(v) : ui.levers.add(v);
    if (act === "tag") { ui.tag = ui.tag === v ? "" : v; if (ui.who === "fe") ui.who = "yo"; }
    again(act, v);
    if (act === "day") box.querySelector("#ylDay").scrollIntoView({ block: "center", behavior: calm });
    if (act === "tag" && ui.tag) box.querySelector("#ylChart").scrollIntoView({ block: "center", behavior: calm });
  });
  box.addEventListener("change", (e) => {
    if (e.target.id === "ylNote") save({ note: e.target.value.trim() });
    if (e.target.id === "ylFnote") save({ fnote: e.target.value.trim() });
    D.store = loadYear();
  });

  function bindChart() {
    const el = box.querySelector("#ylChart");
    if (!el) return;
    drawChart(box);
    ro?.disconnect();
    if (typeof ResizeObserver !== "undefined") { ro = new ResizeObserver(() => drawChart(box)); ro.observe(el); }
    let drag = false;
    const at = (e) => {
      const r = el.getBoundingClientRect(), { a, b, xe } = scale;
      const i = Math.max(a, Math.min(b, Math.round(a - 1 + ((e.clientX - r.left - PAD_L) / (r.width - PAD_L - PAD_R)) * (xe - a + 1))));
      if (i === D.sel) return;
      document.activeElement?.closest?.("#ylDay input")?.blur(); // guarda la nota antes de cambiar de día
      D.sel = i; ui.sel = D.line[i].iso;
      drawChart(box); box.querySelector("#ylDay").innerHTML = dayHtml();
    };
    el.addEventListener("pointerdown", (e) => { drag = true; try { el.setPointerCapture(e.pointerId); } catch (_e) {} at(e); });
    el.addEventListener("pointermove", (e) => { if (drag) at(e); });
    for (const t of ["pointerup", "pointercancel"]) el.addEventListener(t, () => { if (drag) { drag = false; box.querySelector("#ylCal").innerHTML = calHtml(); } });
    el.addEventListener("keydown", (e) => { const k = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (k) { e.preventDefault(); pick(D.sel + k); paint(); box.querySelector("#ylChart").focus({ preventScroll: true }); } });
  }
  bindChart();
}
