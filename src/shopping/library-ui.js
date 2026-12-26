/**
 * library-ui.js — La biblioteca de productos: el estante, la ficha y el formulario
 * MemoryCarl · Compras
 *
 * Se carga solo al abrir la biblioteca (trae los dibujos). La lógica está en libraryView.js.
 * ctx = { state, persist, toast, uid, onChange }
 */

import { PICS, UI } from "./productIconData.js?v=2155";
import {
  pictureOf, groupPicture, groupTint, libraryStats, lastPriceChange, wentUp, pricePoints, chartsPaid, hasSizes, reviewReasons, selectProducts, groupSections,
  agoText, priceUnit, formValues, applyForm, purchasesWithoutKg, fixPurchases, solesAsKilos, noBrand, fold,
} from "./libraryView.js?v=2155";
import { PRODUCT_GROUPS, classifyProductName } from "./productGroups.js";
import { isWeighed, isLoose } from "./productMatch.js?v=2155";
import { liveVersions, usualVersion, versionLabel, comparePrice, bestValue, sizeLabel, typedSize, storeKey, piecesIn, piecePrice, untaggedGroups, assignPurchases } from "./productVersions.js?v=2155";
import { openVersions, openJoin, openJoinPicker, repeatedCardHtml, repeatedGroups, handleLibraryClick } from "./productVersions-ui.js?v=2155";
import { loadEaten, saveEaten, allPurchases } from "./eatenLog.js?v=2155";
import { lastGrams } from "./portions.js?v=2155";
import { stockBook, setLeft, leftText } from "./stock.js?v=2155";
import { markHave, clearHave } from "./atHome.js?v=2155";
import { loadDeleted, saveDeleted, deleteProducts, restoreDeleted, deletedList } from "./deletedProducts.js?v=2155";
import { confirmDelete } from "../services/massDelete.js";
import { MISSING_KEY, normalizeMissing } from "./missingList.js?v=2155";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (n) => `S/ ${(Number(n) || 0).toFixed(2)}`;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const pic = (name, cls = "") => `<svg class="libPic ${cls}" viewBox="0 0 32 32" aria-hidden="true">${PICS[name] || PICS.package}</svg>`;
const ico = (name) => `<svg class="libIco" viewBox="0 0 24 24" aria-hidden="true">${UI[name] || ""}</svg>`;
const tint = (cat) => { const c = groupTint(cat); return `--tint:${c};--tintBg:${c}24;--tintLine:${c}55`; };
const calm = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
const VIEW_KEY = "memorycarl_library_view_v1";
const loadView = () => { try { return JSON.parse(localStorage.getItem(VIEW_KEY) || "{}") || {}; } catch (_e) { return {}; } };

/** Armazón: título, pestañas, y los contenedores que llenan el estante, las comidas y el Chef. */
export function libraryShell({ meals = 0, canUndo = false, cloudText = "" } = {}) {
  return `
    <div class="libScreen" role="dialog" aria-modal="true" aria-label="Biblioteca de productos">
      <header class="libTop">
        <h2>Biblioteca</h2>
        <button class="libRound" data-tools aria-label="Nube y orden" aria-expanded="false">${ico("ellipsis")}</button>
        <button class="libRound" id="libClose" aria-label="Cerrar">${ico("x")}</button>
      </header>
      <nav class="libTabs" role="tablist">
        <button class="btnLibTab on" role="tab" aria-selected="true" data-tab="products">${ico("package-open")}Productos</button>
        <button class="btnLibTab" role="tab" aria-selected="false" data-tab="meals">${ico("soup")}Comidas${meals ? ` <i>${meals}</i>` : ""}</button>
        <button class="btnLibTab" role="tab" aria-selected="false" data-tab="learned">${ico("brain")}Chef</button>
      </nav>
      <section class="libTools" hidden>
        <button id="libGroup">${ico("wand-sparkles")}<span><b>Agrupar sola</b><small>Pone cada producto en su grupo</small></span></button>
        ${canUndo ? `<button id="libGroupUndo">${ico("undo-2")}<span><b>Deshacer agrupación</b><small>Vuelve a los grupos de antes</small></span></button>` : ""}
        <button id="libRebuild">${ico("puzzle")}<span><b>Reconstruir con mis compras</b><small>Recupera productos que falten</small></span></button>
        <button id="libCloudUp">${ico("cloud-upload")}<span><b>Guardar en la nube</b><small>También se guarda sola</small></span></button>
        <button id="libCloudDown">${ico("cloud-download")}<span><b>Traer de la nube</b><small>Se une con lo que tienes</small></span></button>
        <p id="libCloudMsg" role="status">${esc(cloudText)}</p>
      </section>
      <div id="libSectionProducts" class="libBody"></div>
      <div id="libSectionMeals" class="libBody libPad" hidden>
        <div class="libMealsTop"><span>Comidas cocinadas por lote, con lo que ahorras</span><button class="btn primary" id="btnNewMealBundle">＋ Nueva comida</button></div>
        <div id="libMealsContainer"></div>
      </div>
      <div id="libSectionLearned" class="libBody libPad" hidden><div id="libLearnedContainer"></div></div>
    </div>`;
}

/** Hoja que sube desde abajo. Se cierra tocando fuera, con la X, con Escape o arrastrándola. */
function openPanel(html, { label = "", onClose } = {}) {
  const back = document.createElement("div");
  back.className = "libPanelBack";
  back.innerHTML = `<div class="libPanel" role="dialog" aria-modal="true" aria-label="${esc(label)}" tabindex="-1"><div class="libGrip" aria-hidden="true"></div><button class="libRound libPanelX" data-close aria-label="Cerrar">${ico("x")}</button><div class="libPanelBody">${html}</div></div>`;
  document.body.appendChild(back);
  const panel = back.querySelector(".libPanel");
  const before = document.activeElement;
  let gone = false;
  const close = () => {
    if (gone) return;
    gone = true;
    document.removeEventListener("keydown", onKey, true);
    back.classList.add("bye");
    setTimeout(() => back.remove(), calm() ? 0 : 200);
    onClose?.();
    try { before?.focus?.({ preventScroll: true }); } catch (_e) { /* ya no está */ }
  };
  const onKey = (e) => {
    if (e.key !== "Escape" || document.querySelector(".modalBackdrop")) return;
    if ([...document.querySelectorAll(".libPanelBack:not(.bye)")].pop() !== back) return;
    e.stopPropagation();
    close();
  };
  document.addEventListener("keydown", onKey, true);
  back.addEventListener("click", (e) => { if (e.target === back || e.target.closest("[data-close]")) close(); });
  const grip = back.querySelector(".libGrip");
  let from = null;
  grip.addEventListener("pointerdown", (e) => { from = e.clientY; grip.setPointerCapture(e.pointerId); panel.style.transition = "none"; });
  grip.addEventListener("pointermove", (e) => { if (from != null) panel.style.transform = `translateY(${Math.max(0, e.clientY - from)}px)`; });
  const drop = (e) => {
    if (from == null) return;
    const moved = e.clientY - from;
    from = null;
    panel.style.transition = "";
    if (moved > 90) close(); else panel.style.transform = "";
  };
  grip.addEventListener("pointerup", drop);
  grip.addEventListener("pointercancel", drop);
  panel.focus({ preventScroll: true });
  return { back, body: back.querySelector(".libPanelBody"), close };
}

function noteMissing(names, ctx) {
  let list = [];
  try { list = normalizeMissing(JSON.parse(localStorage.getItem(MISSING_KEY) || "[]")); } catch (_e) { /* lista nueva */ }
  let added = 0;
  for (const name of names) {
    const old = list.find((x) => fold(x.name) === fold(name));
    if (old && !old.got) continue;
    if (old) old.got = false;
    else list.push(...normalizeMissing([{ name, text: name, addedAt: Date.now() }]));
    added++;
  }
  localStorage.setItem(MISSING_KEY, JSON.stringify(list));
  ctx.toast?.(added ? `🧺 ${names.length === 1 ? names[0] : plural(added, "producto", "productos")} en «Lo que falta» de La Canasta` : "Ya estaba en «Lo que falta»");
}

const priceHtml = (p) => (Number(p.price) > 0 ? `${money(p.price)}${priceUnit(p) ? `<small> ${priceUnit(p)}</small>` : ""}` : `<em>Sin precio</em>`);

/** Marca y tamaño para la tarjeta: "Laive 200 g", "3 tipos" o nada. */
const kindText = (p) => {
  const vs = liveVersions(p);
  return vs.length > 1 ? `${vs.length} tipos` : vs.length ? versionLabel(vs[0]) : "";
};

const localDay = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const purchasesOf = (state) => allPurchases({ history: state.shoppingHistory || [], movements: state.financeLedger || [], products: state.products || [] });
const bookOf = (state) => stockBook({ log: loadEaten(), products: state.products || [], purchases: purchasesOf(state), today: localDay() });

/** Pregunta y borra. Se puede recuperar desde «Productos borrados». */
function askDelete(ids, ctx) {
  const names = ids.map((id) => (ctx.state.products || []).find((p) => p.id === id)?.name).filter(Boolean);
  if (!names.length) return false;
  const what = names.length === 1 ? `«${names[0]}»` : `${names.length} productos`;
  const list = names.length > 1 ? `\n${names.slice(0, 6).join(", ")}${names.length > 6 ? ` y ${names.length - 6} más` : ""}` : "";
  if (!confirmDelete(names.length, `¿Borrar ${what} de la biblioteca?${list}\n\nTus compras y gastos no cambian. Lo puedes recuperar en «Productos borrados».`)) return false;
  const r = deleteProducts(ctx.state.products, ids, loadDeleted());
  saveDeleted(r.deleted);
  ctx.state.products = r.products;
  ctx.persist();
  ctx.toast?.(names.length === 1 ? `🗑️ Borré ${names[0]}` : `🗑️ Borré ${names.length} productos`);
  return true;
}

/** Productos borrados, para recuperarlos. */
function openDeleted(ctx) {
  const panel = openPanel("", { label: "Productos borrados" });
  const draw = () => {
    const list = deletedList(loadDeleted());
    if (!list.length) { panel.close(); return; }
    panel.body.innerHTML = `<h2>Productos borrados</h2>
      <p class="libSoft">Vuelven con sus precios y tamaños, tal como estaban.</p>
      ${list.map((d) => `<div class="libRow"><span><b>${esc(d.product.name)}</b><small>Borrado el ${dayMonth(d.at)}</small></span><button class="btn ghost" data-back="${esc(d.id)}">${ico("undo-2")}Recuperar</button></div>`).join("")}`;
  };
  panel.body.addEventListener("click", (e) => {
    const id = e.target.closest("[data-back]")?.dataset.back;
    if (!id) return;
    const r = restoreDeleted(ctx.state.products || [], id, loadDeleted());
    if (!r.restored) return;
    saveDeleted(r.deleted);
    ctx.state.products = r.products;
    ctx.persist();
    ctx.refresh?.();
    ctx.toast?.(`${r.restored.name} volvió a la biblioteca`);
    draw();
  });
  draw();
}

/** El estante de productos. Devuelve { render }. */
export function mountShelf(host, ctx) {
  const ui = { q: "", cat: "", focus: "", sort: "group", layout: "grid", ...loadView(), picked: null };
  const keep = () => { try { localStorage.setItem(VIEW_KEY, JSON.stringify({ sort: ui.sort, layout: ui.layout })); } catch (_e) { /* solo se pierde la vista */ } };
  let stats = new Map();
  let pieces = new Map(); // piezas que quedan, solo de lo que se está contando
  let first = true;
  const products = () => ctx.state.products || [];
  const find = (id) => products().find((p) => p.id === id);

  host.innerHTML = `
    <div class="libScroll">
      <div class="libTiles"></div>
      <div class="libSticky">
        <div class="libFind">
          <label class="libSearch">${ico("search")}<input id="libSearch" type="search" placeholder="Producto, marca o tienda" autocomplete="off" enterkeyhint="search" aria-label="Buscar"/></label>
          <button class="libRound" data-layout></button>
        </div>
        <div class="libGroups" role="group" aria-label="Grupos"></div>
      </div>
      <div class="libBar"><span class="libCount" role="status"></span>
        <button class="libLink" data-pick-start>${ico("list-checks")}Elegir varios</button>
        <label class="libSort">${ico("arrow-up-down")}<select aria-label="Ordenar">
          <option value="group">Por grupo</option><option value="buys">Más comprados</option><option value="recent">Comprados hace poco</option><option value="name">De la A a la Z</option><option value="price">Más caros</option></select></label>
      </div>
      <div class="libSlips"></div>
      <div class="libSame"></div>
      <div class="libShelf"></div>
    </div>
    <button class="libFab" id="libNewBtn">${ico("plus")}Producto</button>
    <div class="libPickBar" hidden></div>`;
  const $ = (s) => host.querySelector(s);
  const input = $("#libSearch");
  $(".libSort select").value = ui.sort;

  const card = (p) => {
    const s = stats.get(p.id) || {};
    const on = ui.picked?.has(p.id);
    const up = wentUp(p, { totals: s.totals });
    // En el estante cabe un dato: la marca o el tamaño y, si no tiene, cuándo se compró
    const bits = [pieces.get(p.id) || "", kindText(p), s.daysSince != null ? agoText(s.daysSince) : ""].filter(Boolean).slice(0, ui.layout === "grid" ? 1 : 2);
    return `<button class="libCard ${on ? "on" : ""}" data-p="${esc(p.id)}" style="${tint(p.category)}" ${ui.picked ? `aria-pressed="${Boolean(on)}"` : ""}>
      <span class="libTile">${pic(pictureOf(p))}${ui.picked ? `<i class="libTick">${on ? ico("check") : ""}</i>` : ""}</span>
      <span class="libName">${esc(p.name)}</span>
      <span class="libKind">${esc(bits.join(" · "))}</span>
      <span class="libPrice">${priceHtml(p)}${up ? `<i class="libUp" title="Subió">${ico("trending-up")}<span class="libSr">Subió de precio</span></i>` : ""}</span>
      ${s.due ? `<i class="libDue">${ico("bell")}Toca</i>` : ""}
    </button>`;
  };

  function drawPickBar() {
    const bar = $(".libPickBar");
    const n = ui.picked?.size || 0;
    bar.hidden = !ui.picked;
    $(".libFab").hidden = Boolean(ui.picked);
    if (!ui.picked) return;
    bar.innerHTML = `<div class="libPickHead"><b>${n ? plural(n, "elegido", "elegidos") : "Toca los productos"}</b><button class="libLink" data-pick-end>Listo</button></div>
      <div class="libPickActs">
        <button data-pick-join ${n > 1 ? "" : "disabled"}>${ico("link")}Unir</button>
        <button data-pick-group ${n ? "" : "disabled"}>${ico("layers")}Grupo</button>
        <button data-pick-miss ${n ? "" : "disabled"}>${ico("shopping-basket")}Falta</button>
        <button class="libKill" data-pick-del ${n ? "" : "disabled"} aria-label="Borrar">${ico("trash-2")}</button>
      </div>`;
  }

  function render({ recount = true } = {}) {
    const all = products();
    if (recount) {
      stats = libraryStats(all, ctx.state.shoppingHistory || [], { log: loadEaten() });
      const book = bookOf(ctx.state);
      pieces = new Map(all.map((p) => [p.id, book.of(p)]).filter(([, s]) => s?.sure && (s.byHand || s.left < s.from)).map(([id, s]) => [id, leftText(s).replace(/^./, (c) => c.toUpperCase())]));
    }
    if (ui.picked) for (const id of ui.picked) if (!find(id)) ui.picked.delete(id);
    const repeated = new Set(repeatedGroups(all).flatMap((g) => g.products.map((p) => p.id)));
    const count = (focus) => selectProducts(all, { focus, stats, repeated }).length;
    const tiles = [
      ["due", "bell", "Suelen tocar", count("due")],
      ["up", "trending-up", "Subieron", count("up")],
      ["review", "sparkles", "Por ordenar", count("review")],
    ].filter((t) => t[3] || ui.focus === t[0]);
    $(".libTiles").innerHTML = tiles.map(([id, icon, title, n]) => `<button class="libStat ${id} ${ui.focus === id ? "on" : ""}" data-focus="${id}" aria-pressed="${ui.focus === id}">${ico(icon)}<b>${n}</b><span>${title}</span></button>`).join("");

    const sections = groupSections(all);
    if (ui.cat && !sections.some((g) => g.id === ui.cat)) ui.cat = "";
    const groups = $(".libGroups");
    const left = groups.scrollLeft;
    groups.innerHTML = `<button class="libGroup ${ui.cat ? "" : "on"}" data-cat="" aria-pressed="${!ui.cat}">${pic("basket")}Todo<i>${all.length}</i></button>${sections.map((g) => `<button class="libGroup ${ui.cat === g.id ? "on" : ""}" data-cat="${esc(g.id)}" aria-pressed="${ui.cat === g.id}" style="${tint(g.id)}">${pic(groupPicture(g.id))}${esc(g.id)}<i>${g.products.length}</i></button>`).join("")}`;
    groups.scrollLeft = left;

    const list = selectProducts(all, { ...ui, stats, repeated });
    $(".libCount").textContent = plural(list.length, "producto", "productos");
    const grid = ui.layout === "grid";
    const lay = $("[data-layout]");
    lay.innerHTML = ico(grid ? "list" : "layout-grid");
    lay.setAttribute("aria-label", grid ? "Ver como lista" : "Ver como estante");
    $("[data-pick-start]").hidden = Boolean(ui.picked) || !all.length;
    const slips = ui.picked || ui.q ? [] : solesAsKilos(all, ctx.state.shoppingHistory || []);
    const nSlips = slips.reduce((n, g) => n + g.rows.length, 0);
    $(".libSlips").innerHTML = nSlips ? `<div class="libOld"><b>${plural(nSlips, "compra tiene", "compras tienen")} los soles en el lugar de los kilos</b>
      <p class="libSoft">Las corrijo con el precio del kilo de cada producto. Lo pagado no cambia.</p>
      <details class="libMore"><summary>Ver cómo quedan${ico("chevron-down")}</summary><div class="libOldList">${slips.flatMap((g) => g.rows.map((r) => `<div class="libOldRow"><span><b>${esc(g.product.name)}</b><small>${esc([r.date && dayMonth(`${r.date}T12:00:00`), `pagaste ${money(r.paid)}`].filter(Boolean).join(" · "))}</small></span><span><s>${r.paid.toFixed(2)} kg</s> <b>≈ ${r.kg.toFixed(2)} kg</b></span></div>`)).join("")}</div></details>
      <button class="btn primary" data-fix-slips>Corregir ${nSlips === 1 ? "la compra" : `las ${nSlips}`}</button></div>` : "";
    $(".libSame").innerHTML = ui.focus === "review" && !ui.q && !ui.cat ? repeatedCardHtml(all) : "";

    const wrap = (items) => `<div class="libGrid ${grid ? "" : "rows"}">${items.map(card).join("")}</div>`;
    const shelf = $(".libShelf");
    if (!all.length) shelf.innerHTML = `<div class="libEmpty">${pic("basket")}<b>Tu biblioteca está vacía</b><span>Se llena sola con cada compra, o agrega el primero.</span><button class="btn primary" data-new>＋ Agregar producto</button></div>`;
    else if (!list.length) shelf.innerHTML = `<div class="libEmpty">${pic("package")}<b>${ui.q ? `No encontré «${esc(ui.q)}»` : "Nada por aquí"}</b><span>${ui.q ? "Puedes agregarlo con ese nombre." : "Prueba con otro grupo."}</span>${ui.q ? `<button class="btn primary" data-new="${esc(ui.q)}">＋ Agregar «${esc(ui.q)}»</button>` : ""}<button class="btn ghost" data-clear>Ver todo</button></div>`;
    else if (ui.sort === "group" && !ui.q && !ui.cat) shelf.innerHTML = groupSections(list).map((g) => `<section><h3 style="${tint(g.id)}">${pic(groupPicture(g.id))}${esc(g.id)}<i>${g.products.length}</i></h3>${wrap(g.products)}</section>`).join("");
    else shelf.innerHTML = wrap(list);
    const gone = ui.picked || ui.q || ui.cat || ui.focus ? 0 : deletedList(loadDeleted()).length;
    if (gone) shelf.insertAdjacentHTML("beforeend", `<button class="libLink libGone" data-deleted>${ico("trash-2")}Productos borrados (${gone})</button>`);
    drawPickBar();

    if (first && list.length && window.anime && !calm()) {
      window.anime({ targets: [...shelf.querySelectorAll(".libCard")].slice(0, 18), translateY: [14, 0], opacity: [0, 1], duration: 320, delay: window.anime.stagger(22), easing: "easeOutQuad" });
    }
    first = false;
  }

  const redraw = () => { render({ recount: false }); };
  const changed = () => { ctx.onChange?.(); render(); };
  const inner = { ...ctx, refresh: changed };
  const top = () => { const s = $(".libScroll"); const y = $(".libSticky").offsetTop; if (s.scrollTop > y) s.scrollTop = y; };
  const togglePick = (id) => { if (!ui.picked.delete(id)) ui.picked.add(id); redraw(); };

  input.addEventListener("input", () => { ui.q = input.value; redraw(); top(); });
  $(".libSort select").addEventListener("change", (e) => { ui.sort = e.target.value; keep(); redraw(); });

  // Mantener presionado un producto empieza a elegir varios
  let hold = null;
  let held = false;
  const shelf = $(".libShelf");
  const stopHold = () => { clearTimeout(hold); hold = null; };
  shelf.addEventListener("pointerdown", (e) => {
    held = false;
    const c = e.target.closest("[data-p]");
    if (!c || ui.picked) return;
    hold = setTimeout(() => { held = true; ui.picked = new Set([c.dataset.p]); navigator.vibrate?.(15); redraw(); }, 480);
  });
  for (const ev of ["pointerup", "pointercancel", "pointerleave"]) shelf.addEventListener(ev, stopHold);
  $(".libScroll").addEventListener("scroll", stopHold, { passive: true });
  shelf.addEventListener("contextmenu", (e) => { if (e.target.closest("[data-p]")) e.preventDefault(); });

  host.addEventListener("click", (e) => {
    const hit = (s) => e.target.closest(s);
    let b;
    if (held) { held = false; if (hit("[data-p]")) return; }
    if (hit("[data-fix-slips]")) {
      const n = solesAsKilos(products(), ctx.state.shoppingHistory || []).reduce((sum, g) => sum + fixPurchases(g.product, g.rows), 0);
      ctx.persist();
      changed();
      ctx.toast?.(`${plural(n, "compra corregida", "compras corregidas")}`);
      return;
    }
    if (hit(".libSame")) { handleLibraryClick(e, inner); return; }
    if ((b = hit("[data-p]"))) { if (ui.picked) togglePick(b.dataset.p); else openProduct(b.dataset.p, inner); }
    else if ((b = hit("[data-focus]"))) { ui.focus = ui.focus === b.dataset.focus ? "" : b.dataset.focus; ui.cat = ""; redraw(); }
    else if ((b = hit("[data-cat]"))) { ui.cat = ui.cat === b.dataset.cat ? "" : b.dataset.cat; redraw(); top(); host.querySelector(".libGroup.on")?.scrollIntoView({ inline: "center", block: "nearest" }); }
    else if (hit("[data-layout]")) { ui.layout = ui.layout === "grid" ? "list" : "grid"; keep(); redraw(); }
    else if (hit("[data-clear]")) { ui.q = ""; ui.cat = ""; ui.focus = ""; input.value = ""; redraw(); }
    else if (hit("#libNewBtn")) openForm(null, { ...inner, category: ui.cat });
    else if ((b = hit("[data-new]"))) openForm(null, { ...inner, name: b.dataset.new, category: ui.cat });
    else if (hit("[data-deleted]")) openDeleted(inner);
    else if (hit("[data-pick-del]")) { if (askDelete([...ui.picked], ctx)) { ui.picked = null; changed(); } }
    else if (hit("[data-pick-start]")) { ui.picked = new Set(); redraw(); }
    else if (hit("[data-pick-end]")) { ui.picked = null; redraw(); }
    else if (hit("[data-pick-join]")) openJoin([...ui.picked], { ...inner, refresh: () => { ui.picked = null; changed(); } });
    else if (hit("[data-pick-miss]")) { noteMissing([...ui.picked].map((id) => find(id)?.name).filter(Boolean), ctx); ui.picked = null; redraw(); }
    else if (hit("[data-pick-group]")) {
      const ids = [...ui.picked];
      openGroups("", (g) => {
        ids.forEach((id) => { const p = find(id); if (p) p.category = g; });
        ctx.persist();
        ui.picked = null;
        ctx.toast?.(`${plural(ids.length, "producto", "productos")} en ${g}`);
        changed();
      });
    }
  });
  return { render };
}

const groupGrid = (current) => `<div class="libGroupGrid">${PRODUCT_GROUPS.map((g) => `<button type="button" data-g="${esc(g.id)}" class="${g.id === current ? "on" : ""}" aria-pressed="${g.id === current}" style="${tint(g.id)}">${pic(groupPicture(g.id))}<span>${esc(g.id)}</span></button>`).join("")}</div>`;

function openGroups(current, onPick) {
  const p = openPanel(`<h2>¿En qué grupo va?</h2>${groupGrid(current)}`, { label: "Elegir grupo" });
  p.body.addEventListener("click", (e) => { const b = e.target.closest("[data-g]"); if (b) { p.close(); onPick(b.dataset.g); } });
}

/** Decir de qué marca o tamaño fueron las compras viejas, juntas por precio. Nada cambia hasta guardar. */
function openSizeSort(id, ctx) {
  const p = (ctx.state.products || []).find((x) => x.id === id);
  const groups = p ? untaggedGroups(p, ctx.state.shoppingHistory || []) : [];
  if (!groups.length) return;
  const added = []; // tamaños escritos aquí que aún no existen
  const picks = new Map(groups.map((g) => [g.key, g.guess ? `v:${g.guess}` : ""]));
  const brand = usualVersion(p)?.brand || "";
  const day = (d) => (d ? dayMonth(`${d}T12:00:00`) : "sin fecha");
  const when = (g) => (g.from === g.to ? day(g.from) : `${day(g.from)} a ${day(g.to)}`);
  const opt = (value, text, now) => `<option value="${esc(value)}" ${value === now ? "selected" : ""}>${esc(text)}</option>`;
  const panel = openPanel("", { label: `Tamaños de ${p.name}` });
  let typing = "";
  const draw = () => {
    const n = groups.reduce((sum, g) => sum + (picks.get(g.key) ? g.rows.length : 0), 0);
    panel.body.innerHTML = `<h2>¿De qué tamaño fue cada ${esc(p.name)}?</h2>
      <p class="libSoft">Junté tus compras por precio y tienda. Lo que pagaste no cambia.</p>
      <div class="libSortList">${groups.map((g) => `<div class="libSortRow" data-g-key="${esc(g.key)}"><span><b>${money(g.price)}</b><small>${esc([plural(g.rows.length, "compra", "compras"), g.store || "sin tienda"].join(" · "))}</small><small>${esc(when(g))}</small></span>
        ${typing === g.key ? `<form class="libNewSize"><input class="input" placeholder="500 ml" aria-label="Tamaño" autocomplete="off"/><button class="btn primary">Listo</button></form>`
    : `<select class="input" aria-label="Tamaño de las de ${money(g.price)}">${opt("", "No sé", picks.get(g.key))}${liveVersions(p).map((v) => opt(`v:${v.id}`, versionLabel(v), picks.get(g.key))).join("")}${added.map((a, i) => opt(`n:${i}`, versionLabel(a), picks.get(g.key))).join("")}<option value="new">＋ Otro tamaño</option></select>`}</div>`).join("")}</div>
      <div class="libSave"><button type="button" class="btn ghost" data-close>Cancelar</button><button type="button" class="btn primary" data-sort-save ${n ? "" : "disabled"}>${n ? `Guardar ${plural(n, "compra", "compras")}` : "Guardar"}</button></div>`;
    if (typing) panel.body.querySelector(".libNewSize input").focus();
  };
  panel.body.addEventListener("change", (e) => {
    const key = e.target.closest("select") && e.target.closest("[data-g-key]")?.dataset.gKey;
    if (!key) return;
    if (e.target.value === "new") typing = key; else picks.set(key, e.target.value);
    draw();
  });
  panel.body.addEventListener("submit", (e) => {
    e.preventDefault();
    const input = e.target.querySelector("input");
    const size = typedSize(input.value);
    if (input.value.trim() && !size) { ctx.toast?.("Escribe el tamaño así: 200 g, 1 kg, 500 ml, 1 L o 12 u", 3000); input.focus(); return; }
    if (size) {
      const label = sizeLabel(size);
      const have = liveVersions(p).find((v) => sizeLabel(v.size) === label && (v.brand || "") === brand);
      let i = added.findIndex((a) => sizeLabel(a.size) === label);
      if (!have && i < 0) i = added.push({ brand, size }) - 1;
      picks.set(typing, have ? `v:${have.id}` : `n:${i}`);
    }
    typing = "";
    draw();
  });
  panel.body.addEventListener("click", (e) => {
    if (!e.target.closest("[data-sort-save]")) return;
    // Si se bajó algo de la nube mientras tanto, las compras de ahora son otros objetos
    const target = (ctx.state.products || []).find((x) => x.id === id);
    const history = ctx.state.shoppingHistory || [];
    const chosen = target ? untaggedGroups(target, history).filter((g) => picks.get(g.key)).map((g) => {
      const v = picks.get(g.key);
      return { rows: g.rows, ...(v.startsWith("v:") ? { versionId: v.slice(2) } : added[Number(v.slice(2))]) };
    }) : [];
    const n = assignPurchases(target, chosen, history);
    ctx.persist();
    panel.close();
    ctx.refresh?.();
    ctx.toast?.(`${plural(n, "compra anotada", "compras anotadas")} con su tamaño`);
  });
  draw();
}

/** Ficha de un producto. */
export function openProduct(id, ctx) {
  const get = () => (ctx.state.products || []).find((p) => p.id === id);
  if (!get()) return;
  let charts = [];
  let shown = ""; // de qué versión es la curva
  const clear = () => { charts.forEach((c) => c.destroy()); charts = []; };
  const panel = openPanel("", { label: get().name, onClose: clear });
  const { body } = panel;
  // Cuántas piezas quedan: sale de las compras y de lo que se le cuenta al Chef; aquí se corrige
  const stockHtml = (p) => {
    const s = bookOf(ctx.state).of(p);
    if (!s) {
      // Se compró pero no se sabe cuántas trae: se ofrece donde se suele contar
      if (piecesIn(p) || isLoose(p) || !["Carnes", "Pollo", "Pescados y mariscos", "Lácteos y huevos", "Embutidos", "Panadería"].includes(p.category) || !purchasesOf(ctx.state).some((e) => e.items.some((it) => it.productId === p.id))) return "";
      return `<button class="libPieces" data-do="pieces">${ico("puzzle")}<span><b>¿Trae varias piezas?</b><small>Dime cuántas y te digo cuántas van quedando</small></span></button>`;
    }
    const each = piecePrice(p);
    const days = Math.round((new Date(`${localDay()}T12:00:00`) - new Date(`${s.since}T12:00:00`)) / 86400000);
    const note = s.over ? "Anotaste más de las que había. Si quedan, corrígelo aquí."
      : !s.sure ? `${s.byHand ? "Lo contaste" : "Lo compraste"} ${agoText(days)} y no has anotado que lo usaran. ¿Cuántas quedan?`
        : `${s.byHand ? "Lo contaste" : "Última compra"} ${agoText(days)}${each ? ` · ${money(each)} cada una` : ""}`;
    return `<section class="libBox libStock ${s.sure ? "" : "maybe"}"><h3>${ico("package-open")}Cuántas quedan</h3>
      <div class="libCount2"><button type="button" class="libRound" data-left="-1" aria-label="Queda una menos" ${s.left > 0 ? "" : "disabled"}>−</button>
        <output aria-live="polite"><b>${s.sure ? "" : "¿"}${s.left}${s.sure ? "" : "?"}</b>${s.from > s.left ? `<small>de ${s.from}</small>` : ""}</output>
        <button type="button" class="libRound" data-left="1" aria-label="Queda una más">＋</button></div>
      <p class="libSoft">${note}</p>${s.sure ? "" : `<div class="libMini"><button class="btn ghost" data-left="0">Sí, ${leftText({ left: s.left })}</button></div>`}</section>`;
  };
  const draw = () => {
    const p = get();
    if (!p) { panel.close(); return; }
    const s = libraryStats(ctx.state.products, ctx.state.shoppingHistory || [], { log: loadEaten() }).get(id) || {};
    const change = lastPriceChange(p, { totals: s.totals });
    const vs = liveVersions(p).sort((a, b) => (Number(b.bought) || 0) - (Number(a.bought) || 0));
    const why = reviewReasons(p);
    const pts = pricePoints(p, { totals: s.totals });
    const sizes = hasSizes(p);
    const own = (v) => s.byVersion?.get(v.id) || { stores: [], prices: [] };
    const curves = sizes ? vs.filter((v) => own(v).prices.length > 1) : [];
    const curve = curves.find((v) => v.id === shown) || curves[0];
    const curvePts = curve ? own(curve).prices.map((x) => ({ label: dayMonth(`${x.date}T12:00:00`), value: x.price })) : [];
    const showCurve = Boolean(curve && window.Chart);
    const showChart = !sizes && pts.length > 2 && vs.length < 2 && Boolean(window.Chart);
    const stores = sizes && vs.length === 1 ? own(vs[0]).stores : s.stores || [];
    const paid = chartsPaid(p) ? s.paid || [] : [];
    const showPaid = paid.length > 1 && Boolean(window.Chart);
    const day = s.home ? dayMonth(`${s.home.until}T12:00:00`) : "";
    const homeHtml = s.home ? `<div class="libHave"><span><b>Ya tienes</b><small>Te aviso de nuevo el ${day}</small></span><button class="btn ghost" data-do="unhave">Avísame ya</button></div>`
      : s.due ? `<div class="libHave"><span><b>Suele tocar comprarlo</b><small>Si ya hay en casa, dejo de avisarte</small></span><button class="btn" data-do="have">${ico("check")}Ya tengo</button></div>` : "";
    const next = s.dueInDays == null ? "" : s.dueInDays <= 0 ? "ya suele tocar" : `toca en ${plural(s.dueInDays, "día", "días")}`;
    body.innerHTML = `
      <div class="libHero" style="${tint(p.category)}">
        <span class="libTile big">${pic(pictureOf(p))}</span>
        <div><h2>${esc(p.name)}</h2>
          <button class="libChip" data-do="group">${esc(p.category || "Sin grupo")}${ico("chevron-down")}</button>
          ${p.essential ? `<span class="libChip still">${ico("star")}Esencial</span>` : ""}</div>
      </div>
      <div class="libBig">${priceHtml(p)}${change ? `<span class="libChange ${change.to > change.from ? "up" : "down"}">${ico(change.to > change.from ? "trending-up" : "trending-down")}${change.to > change.from ? "Subió" : "Bajó"} ${Math.abs(change.percent)}%<small>antes ${money(change.from)}</small></span>` : ""}</div>
      ${why.length ? `<p class="libNote">${ico("sparkles")}<span><b>${why.map(esc).join(" · ")}.</b> Complétalo en Editar.</span></p>` : ""}
      <div class="libActs"><button class="btn primary" data-do="edit">${ico("pencil")}Editar</button><button class="btn" data-do="miss">${ico("shopping-basket")}Hace falta</button><button class="btn" data-do="join">${ico("link")}Unir</button></div>
      ${homeHtml}
      ${stockHtml(p)}
      <dl class="libFacts">
        <div><dt>Última compra</dt><dd>${s.daysSince == null ? "Ninguna" : agoText(s.daysSince)}</dd><small>${plural(s.buys || 0, "compra", "compras")}</small></div>
        <div><dt>Dura más o menos</dt><dd>${s.intervalDays ? plural(s.intervalDays, "día", "días") : "Aún no sé"}</dd><small>${next || "con 3 compras lo sé"}</small></div>
        <div><dt>Has gastado</dt><dd>${money(s.spent)}</dd><small>en total</small></div>
      </dl>
      ${noBrand(p) ? "" : `<section class="libBox"><h3>${ico("tags")}Marca y tamaño</h3>
        ${vs.map((v) => { const c = comparePrice(v); const tags = [vs.length > 1 && usualVersion(p)?.id === v.id ? "La de siempre" : "", vs.length > 1 && bestValue(p)?.id === v.id ? "Rinde más" : ""].filter(Boolean); return `<div class="libRow"><span><b>${esc(versionLabel(v))}</b>${tags.map((t) => `<i class="libTag">${t}</i>`).join("")}${c ? `<small>${money(c.value)} ${c.per}</small>` : ""}${sizes && vs.length > 1 && own(v).stores.length ? `<small>${own(v).stores.map((x) => `${esc(x.name)} ${money(x.price)}`).join(" · ")}</small>` : ""}</span><b>${money(v.price)}</b></div>`; }).join("")
        || `<p class="libSoft">Aún no dice de qué marca ni de qué tamaño es.</p>`}
        ${s.unclear ? `<button class="libPieces" data-do="sort">${ico("tags")}<span><b>${plural(s.unclear, "compra parece", "compras parecen")} de otro tamaño</b><small>Por su precio. Dime de cuál, para no mezclarlas</small></span></button>` : ""}
        <div class="libMini">${vs.length ? `<button class="btn ghost" data-do="versions">${ico("pencil")}Cambiar o agregar otra</button>` : `<button class="btn ghost" data-do="brand">${ico("plus")}Poner marca y tamaño</button>`}</div></section>`}
      ${stores.length ? `<section class="libBox"><h3>${ico("store")}En cada tienda</h3>${stores.map((x, i) => `<div class="libRow"><span><b>${esc(x.name)}</b>${stores.length > 1 && i === 0 && x.price < stores[1].price ? `<i class="libTag">Más barato</i>` : ""}</span><b>${money(x.price)}</b></div>`).join("")}</section>` : ""}
      ${showPaid ? `<section class="libBox"><h3>${ico("receipt")}Lo que pagaste cada vez</h3><div class="libChart" data-chart="paid"><canvas role="img" aria-label="Pagado: ${esc(paid.map((x) => `${dayMonth(`${x.date}T12:00:00`)} ${money(x.paid)}`).join(", "))}"></canvas></div>${paid.some((x) => x.kg) ? `<p class="libSoft">Toca un punto para ver cuántos kilos fueron.</p>` : ""}</section>` : ""}
      ${showCurve ? `<section class="libBox"><h3>${ico("trending-up")}Cómo ha cambiado el precio</h3><div class="libPickSize" role="group" aria-label="De cuál">${curves.map((v) => `<button type="button" class="libChip ${v === curve ? "on" : ""}" data-curve="${esc(v.id)}" aria-pressed="${v === curve}">${esc(versionLabel(v))}</button>`).join("")}</div><div class="libChart" data-chart="size"><canvas role="img" aria-label="Precios: ${esc(curvePts.map((x) => `${x.label} ${money(x.value)}`).join(", "))}"></canvas></div></section>` : ""}
      ${showChart ? `<section class="libBox"><h3>${ico("trending-up")}Cómo ha cambiado el precio${isWeighed(p) ? " del kilo" : ""}</h3><div class="libChart" data-chart="price"><canvas role="img" aria-label="Precios: ${esc(pts.map((x) => money(x.price)).join(", "))}"></canvas></div></section>` : ""}
      <button class="libLink libKillLink" data-do="del">${ico("trash-2")}Borrar de la biblioteca</button>`;
    clear();
    if (showPaid) charts.push(drawChart(body.querySelector("[data-chart=paid] canvas"), paid.map((x) => ({ label: dayMonth(`${x.date}T12:00:00`), value: x.paid, note: x.kg ? `${x.estimated ? "≈ " : ""}${x.kg} kg` : "" })), { dots: true }));
    if (showCurve) charts.push(drawChart(body.querySelector("[data-chart=size] canvas"), curvePts, { dots: true }));
    if (showChart) charts.push(drawChart(body.querySelector("[data-chart=price] canvas"), pts.map((x) => ({ label: x.date ? dayMonth(x.date) : "Hoy", title: x.date ? `Hasta el ${dayMonth(x.date)}` : "Hoy", value: x.price }))));
  };
  const inner = { ...ctx, refresh: () => { ctx.refresh?.(); draw(); } };
  body.addEventListener("click", (e) => {
    const p = get();
    const size = e.target.closest("[data-curve]");
    if (size) { shown = size.dataset.curve; draw(); return; }
    const step = e.target.closest("[data-left]");
    if (step && p) {
      const book = bookOf(ctx.state);
      const now = book.of(p);
      if (!now) return;
      // 2.5 menos una es 1.5, pero nunca menos de cero
      saveEaten(setLeft(loadEaten(), p, Math.max(0, now.left + Number(step.dataset.left)), { book, today: localDay() }));
      ctx.persist();
      const again = step.dataset.left;
      inner.refresh();
      body.querySelector(`[data-left="${again}"]:not([disabled])`)?.focus({ preventScroll: true });
      return;
    }
    const what = e.target.closest("[data-do]")?.dataset.do;
    if (!what || !p) return;
    if (what === "edit") openForm(p, inner);
    else if (what === "brand") openForm(p, { ...inner, focus: "brand" });
    else if (what === "pieces") { if (liveVersions(p).length > 1) openVersions(id, inner); else openForm(p, { ...inner, focus: "pieces" }); }
    else if (what === "versions") openVersions(id, inner);
    else if (what === "sort") openSizeSort(id, inner);
    else if (what === "join") openJoinPicker(id, inner);
    else if (what === "have" || what === "unhave") {
      saveEaten((what === "have" ? markHave : clearHave)(loadEaten(), p, { today: localDay() }));
      ctx.persist();
      inner.refresh();
    }
    else if (what === "del") { if (askDelete([id], ctx)) { panel.close(); ctx.refresh?.(); } }
    else if (what === "miss") noteMissing([p.name], ctx);
    else if (what === "group") openGroups(p.category, (g) => { p.category = g; ctx.persist(); inner.refresh(); ctx.toast?.(`${p.name} va en ${g}`); });
  });
  draw();
}

const dayMonth = (d) => new Date(d).toLocaleDateString("es-PE", { day: "numeric", month: "short", timeZone: "America/Lima" });

/** @param {Array<{ label, value, title?, note? }>} pts  dots = marcar cada punto, no solo el último */
function drawChart(canvas, pts, { dots = false } = {}) {
  const ink = "rgba(255,255,255,.62)";
  return new window.Chart(canvas.getContext("2d"), {
    type: "line",
    data: { labels: pts.map((p) => p.label), datasets: [{ data: pts.map((p) => p.value), borderColor: "#8b6dff", borderWidth: 2, pointRadius: pts.map((_p, i) => (i === pts.length - 1 ? 5 : dots ? 4 : 0)), pointBackgroundColor: "#8b6dff", pointHoverRadius: 5, tension: 0 }] },
    options: {
      responsive: true, maintainAspectRatio: false, animation: calm() ? false : { duration: 350 },
      interaction: { mode: "index", intersect: false }, layout: { padding: { right: 8, top: 8 } },
      plugins: { legend: { display: false }, tooltip: { displayColors: false, callbacks: { title: (t) => pts[t[0].dataIndex].title || t[0].label, label: (t) => [money(t.parsed.y), pts[t.dataIndex].note].filter(Boolean).join(" · ") } } },
      scales: {
        x: { grid: { display: false }, border: { display: false }, ticks: { color: ink, maxTicksLimit: 4, maxRotation: 0 } },
        y: { beginAtZero: dots, grid: { color: "rgba(255,255,255,.07)" }, border: { display: false }, ticks: { color: ink, maxTicksLimit: 4, callback: (v) => money(v) } },
      },
    },
  });
}

const TIERS = [["base_diario", "Del día a día"], ["gusto_medio", "Gusto"], ["premio_premium", "Premio"]];
const CONTEXTS = [["desayuno_casa", "Desayuno"], ["almuerzo_casa", "Almuerzo"], ["cena_casa", "Cena"], ["oficina", "Oficina"], ["calle_rapida", "En la calle"]];
const KINDS = [["u", "Por unidad"], ["kg", "Por kilo"], ["loose", "Suelto"]];
const PRICE_LABEL = { u: "Precio", kg: "Precio del kilo", loose: "Precio de uno" };
const options = (key, list, value) => `<div class="libSeg" role="group" data-seg="${key}">${list.map(([id, text]) => `<button type="button" data-val="${id}" class="${id === value ? "on" : ""}" aria-pressed="${id === value}">${text}</button>`).join("")}</div>`;

/** Crear (product = null) o editar un producto. ctx.focus = campo donde empezar; ctx.name y ctx.category = con qué empezar. */
export function openForm(product, ctx) {
  // Por kilo no trae siempre las mismas: se pregunta por la última compra
  const grams = isWeighed(product) ? lastGrams(product, purchasesOf(ctx.state)) : 0;
  const val = formValues(product, { grams });
  if (!product) { val.name = ctx.name || ""; val.category = ctx.category || classifyProductName(val.name) || ""; }
  const many = liveVersions(product).length > 1;
  let chosen = Boolean(product?.category || ctx.category); // el grupo ya lo eligió alguien: no se adivina más
  const stores = [...new Set([...(ctx.state.shoppingHistory || []).map((h) => h?.store), ...(ctx.state.products || []).map((p) => p?.store)].map((s) => String(s || "").trim()).filter((s) => s && fold(s) !== "otro"))].slice(0, 8);
  const panel = openPanel(`<form class="libForm" novalidate>
      <div class="libHero"><span class="libTile big"></span><h2>${product ? "Editar producto" : "Nuevo producto"}</h2></div>
      <label>Nombre<input class="input" name="name" value="${esc(val.name)}" placeholder="Leche" autocomplete="off"/></label>
      <p class="libNote" data-twin hidden></p>
      ${many ? `<div class="libField">Marca y tamaño<button type="button" class="btn ghost" data-versions>${ico("tags")}Tiene ${liveVersions(product).length} tipos: verlos</button></div>`
    : `<div class="libTwo" data-brand-row><label>Marca<input class="input" name="brand" value="${esc(val.brand)}" placeholder="Laive" autocomplete="off"/></label><label>Tamaño<input class="input" name="size" value="${esc(val.size)}" placeholder="200 g, 1 L, 12 u" autocomplete="off"/></label></div>`}
      ${many ? "" : `<label data-pieces-row><span data-pieces-label></span><input class="input" name="pieces" type="number" inputmode="numeric" step="1" min="0" value="${esc(val.pieces)}" placeholder="5" autocomplete="off"/><small data-pieces-help></small></label>`}
      <div class="libField">Cómo se compra${options("kind", KINDS, val.kind)}<small data-kind-help></small></div>
      <label><span data-price-label></span><span class="libSoles"><i>S/</i><input class="input" name="price" type="number" inputmode="decimal" step="0.01" min="0" value="${esc(val.price)}" placeholder="0.00"/></span></label>
      <div data-kilo hidden></div>
      <div class="libField">Grupo${groupGrid(val.category)}</div>
      <label>Tienda<input class="input" name="store" value="${esc(val.store)}" placeholder="Dónde lo compras" autocomplete="off"/></label>
      ${stores.length ? `<div class="libQuick">${stores.map((s) => `<button type="button" data-store="${esc(s)}">${esc(s)}</button>`).join("")}</div>` : ""}
      <label class="libSwitch"><span><b>Esencial</b><small>No puede faltar en casa</small></span><input type="checkbox" role="switch" name="essential" ${val.essential ? "checked" : ""}/></label>
      <details class="libMore"><summary>${ico("brain")}Lo que usa el Chef${ico("chevron-down")}</summary>
        <div class="libField">Cuánto te gusta<div class="libStars" role="group" data-stars>${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-star="${n}" aria-label="${plural(n, "estrella", "estrellas")}">${ico("star")}</button>`).join("")}</div></div>
        <div class="libField">Qué es para ti${options("tier", TIERS, val.tier)}</div>
        <div class="libField">Cuándo lo comes${options("context", CONTEXTS, val.context)}</div></details>
      <div class="libSave"><button type="button" class="btn ghost" data-close>Cancelar</button><button class="btn primary" data-save>${product ? "Guardar" : "Agregar"}</button></div>
    </form>`, { label: product ? `Editar ${product.name}` : "Nuevo producto" });
  const form = panel.body.querySelector("form");
  const f = form.elements;
  const kilo = form.querySelector("[data-kilo]");
  const old = product ? purchasesWithoutKg(product, ctx.state.shoppingHistory || []) : [];
  const otherStores = many || liveVersions(product).length ? [] : stores;
  const day = (d) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString("es-PE", { day: "numeric", month: "short" }) : "Sin fecha");
  // Lo que solo tiene sentido por kilo: el precio en otras tiendas y las compras que quedaron con el total
  kilo.innerHTML = `
    ${otherStores.length ? `<details class="libMore"><summary>${ico("store")}Otro precio en otra tienda${ico("chevron-down")}</summary><div class="libStores">${otherStores.map((s) => `<label data-other="${esc(s)}"><span>${esc(s)}</span><span class="libSoles"><i>S/</i><input class="input" type="number" inputmode="decimal" step="0.01" min="0" data-store-price="${esc(s)}" value="${esc(product?.stores?.[storeKey(s)]?.price ? Number(product.stores[storeKey(s)].price).toFixed(2) : "")}" placeholder="Igual" aria-label="Precio del kilo en ${esc(s)}"/></span></label>`).join("")}</div></details>` : ""}
    ${old.length ? `<div class="libOld"><label class="libSwitch"><span><b>Corregir ${plural(old.length, "compra pasada", "compras pasadas")}</b><small>Solo tienen el total. Les pongo el peso con el precio del kilo; lo pagado no cambia.</small></span><input type="checkbox" role="switch" data-fix checked/></label>
      <div class="libOldList">${old.map((r) => `<div class="libOldRow"><span><b>${esc(day(r.date))}</b><small>${esc([r.store, `pagaste ${money(r.paid)}`].filter(Boolean).join(" · "))}</small></span><button type="button" class="libKgBtn" data-kg-open="${esc(r.key)}"></button><span class="libKg" hidden><input class="input" type="number" inputmode="decimal" step="0.001" min="0" data-kg="${esc(r.key)}" aria-label="Kilos del ${esc(day(r.date))}"/><i>kg</i></span></div>`).join("")}</div>
      <p class="libSoft">El peso ya está calculado. Si sabes cuánto pesó de verdad alguna, toca su peso.</p></div>` : ""}`;
  const kiloAt = (store) => {
    const typed = [...kilo.querySelectorAll("[data-store-price]")].find((i) => storeKey(i.dataset.storePrice) === storeKey(store));
    // La tienda de este producto usa el precio de arriba
    return (storeKey(store) !== storeKey(f.store.value) && Number(typed?.value)) || Number(f.price.value) || 0;
  };
  const fixing = () => val.kind === "kg" && Boolean(kilo.querySelector("[data-fix]")?.checked);
  const paintKilo = () => {
    kilo.hidden = val.kind !== "kg" || !kilo.children.length;
    kilo.querySelectorAll("[data-other]").forEach((l) => { l.hidden = storeKey(l.dataset.other) === storeKey(f.store.value); });
    old.forEach((r) => {
      const input = [...kilo.querySelectorAll("[data-kg]")].find((i) => i.dataset.kg === r.key);
      const ppk = kiloAt(r.store);
      const kg = ppk ? `≈ ${(r.paid / ppk).toFixed(2)}` : "";
      if (input) input.placeholder = kg;
      const open = [...kilo.querySelectorAll("[data-kg-open]")].find((b) => b.dataset.kgOpen === r.key);
      if (open) { open.innerHTML = kg ? `${kg} kg${ico("pencil")}` : "Falta el precio"; open.disabled = !kg; }
    });
    const list = kilo.querySelector(".libOldList");
    if (list) list.hidden = !fixing();
    form.querySelector("[data-save]").textContent = fixing() ? `Guardar y corregir ${old.length}` : product ? "Guardar" : "Agregar";
  };
  const paintPieces = () => {
    const row = form.querySelector("[data-pieces-row]");
    if (!row) return;
    const kg = val.kind === "kg";
    // Suelto ya va por unidad, y «12 u» ya dice cuántas trae
    row.hidden = val.kind === "loose" || (kg ? !grams : typedSize(f.size?.value)?.u === "u");
    row.querySelector("[data-pieces-label]").textContent = kg ? `Piezas de la última compra (${sizeLabel({ n: grams, u: "g" })})` : "Piezas que trae, si trae varias";
    const n = Number(f.pieces.value) || 0;
    const each = n > 0 ? (Number(f.price.value) || 0) * (kg ? grams / 1000 : 1) / n : 0;
    row.querySelector("[data-pieces-help]").textContent = each ? `${money(each)} cada una` : "Como el pescado que viene en 5 filetes.";
  };
  const paint = () => {
    const hero = form.querySelector(".libHero");
    hero.style.cssText = tint(val.category);
    hero.querySelector(".libTile").innerHTML = pic(pictureOf({ name: f.name.value, category: val.category }));
    form.querySelector("[data-price-label]").textContent = many && usualVersion(product) ? `${PRICE_LABEL[val.kind]} · ${versionLabel(usualVersion(product))}` : PRICE_LABEL[val.kind];
    form.querySelector("[data-kind-help]").textContent = val.kind === "loose" ? "Como el pan: al comprar anotas el total y aquí va el precio de uno." : val.kind === "kg" ? "Al comprar basta con lo que pagaste: el peso sale solo." : "";
    form.querySelectorAll("[data-seg]").forEach((s) => s.querySelectorAll("button").forEach((b) => { const on = b.dataset.val === val[s.dataset.seg]; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); }));
    form.querySelectorAll("[data-g]").forEach((b) => { const on = b.dataset.g === val.category; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); });
    form.querySelectorAll("[data-star]").forEach((b) => { const on = Number(b.dataset.star) <= val.rating; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); });
    // Una fruta o verdura no pide marca, salvo que ya tenga una escrita
    const brandRow = form.querySelector("[data-brand-row]");
    if (brandRow) brandRow.hidden = noBrand({ ...product, category: val.category }) && !f.brand.value && !f.size.value;
    paintPieces();
    paintKilo();
    const twin = (ctx.state.products || []).find((p) => p.id !== product?.id && f.name.value.trim() && fold(p.name) === fold(f.name.value));
    const box = form.querySelector("[data-twin]");
    box.hidden = !twin;
    if (twin) box.innerHTML = `${ico("link")}<span>Ya tienes <b>${esc(twin.name)}</b> a ${money(twin.price)}. ${product ? "Si es el mismo, mejor únelos." : "Si es otra marca o tamaño, agrégalo ahí."}</span>`;
  };
  form.addEventListener("input", (e) => {
    if (e.target.name === "name" && !chosen) val.category = classifyProductName(f.name.value) || "";
    if (e.target.name === "name") paint(); else { paintPieces(); paintKilo(); }
  });
  form.addEventListener("click", (e) => {
    const hit = (s) => e.target.closest(s);
    let b;
    if ((b = hit("[data-kg-open]"))) { b.hidden = true; b.nextElementSibling.hidden = false; b.nextElementSibling.querySelector("input").focus(); return; }
    if ((b = hit("[data-seg] button"))) val[b.parentElement.dataset.seg] = b.dataset.val;
    else if ((b = hit("[data-g]"))) { val.category = b.dataset.g; chosen = true; }
    else if ((b = hit("[data-star]"))) val.rating = Number(b.dataset.star);
    else if ((b = hit("[data-store]"))) f.store.value = b.dataset.store;
    else if (hit("[data-versions]")) { panel.close(); openVersions(product.id, ctx); return; }
    else return;
    paint();
  });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (!f.name.value.trim()) { ctx.toast?.("Ponle un nombre"); f.name.focus(); return; }
    const raw = f.size?.value.trim() || "";
    const size = typedSize(raw);
    if (raw && !size) { ctx.toast?.("Escribe el tamaño así: 200 g, 1 kg, 500 ml, 1 L o 12 u", 3000); f.size.focus(); return; }
    // Si se bajó algo de la nube mientras tanto, el producto de ahora es otro objeto
    const target = product ? (ctx.state.products || []).find((p) => p.id === product.id) : { id: ctx.uid("p"), name: "", price: 0, substituteOf: [], lastConsumedAt: null, history: [] };
    if (!target) { ctx.toast?.("Ese producto ya no está en la biblioteca."); panel.close(); return; }
    if (fixing() && !(Number(f.price.value) > 0)) { ctx.toast?.("Pon el precio del kilo para calcular el peso."); f.price.focus(); return; }
    const storePrices = [...kilo.querySelectorAll("[data-other]:not([hidden]) [data-store-price]")].map((i) => ({ store: i.dataset.storePrice, price: Number(i.value) || 0 }));
    const buys = product ? libraryStats(ctx.state.products, ctx.state.shoppingHistory || []).get(product.id)?.buys || 0 : 0;
    applyForm(target, { ...val, name: f.name.value, price: f.price.value, store: f.store.value, essential: f.essential.checked, brand: many ? undefined : f.brand.value, size, pieces: many || form.querySelector("[data-pieces-row]").hidden ? undefined : f.pieces.value, storePrices }, { buys, grams, inventory: ctx.state.inventory });
    let fixed = 0;
    if (fixing()) {
      const kilos = new Map([...kilo.querySelectorAll("[data-kg]")].map((i) => [i.dataset.kg, Number(i.value) || 0]));
      fixed = fixPurchases(target, purchasesWithoutKg(target, ctx.state.shoppingHistory || []), kilos);
    }
    if (!product) (ctx.state.products ||= []).unshift(target);
    ctx.persist();
    panel.close();
    ctx.refresh?.();
    ctx.toast?.(fixed ? `Guardado, con ${plural(fixed, "compra corregida", "compras corregidas")}` : product ? "Guardado" : `${target.name} está en tu biblioteca`);
  });
  paint();
  // En el teléfono el teclado taparía la hoja: solo se abre si vino a escribir algo puntual
  if (ctx.focus) f[ctx.focus]?.focus();
  else if (!product && !val.name) f.name.focus();
}
