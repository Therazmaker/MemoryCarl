/**
 * productVersions-ui.js — En la biblioteca: ver, corregir, unir y separar las versiones de un producto
 * MemoryCarl · Compras
 */

import { liveVersions, versionLabel, sizeLabel, typedSize, usualVersion, comparePrice, bestValue, upsertVersion, editVersion, removeVersion, syncUsual, joinProducts, splitVersion, canJoin, repeatedProducts, versionFromName, generalName, setPieces } from "./productVersions.js?v=2150";
import { keyWords } from "./productMatch.js?v=2150";
import { VERSION_CSS } from "./versionPicker.js?v=2150";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (n) => `S/ ${(Number(n) || 0).toFixed(2)}`;
const NOT_SAME_KEY = "memorycarl_products_not_same_v1";
const loadNotSame = () => { try { const v = JSON.parse(localStorage.getItem(NOT_SAME_KEY) || "[]"); return Array.isArray(v) ? v : []; } catch (_e) { return []; } };

const CSS_TEXT = `${VERSION_CSS}
  .verSheet { max-height:88vh; overflow:auto; }
  .verCard { border:1px solid rgba(127,127,127,.25); border-radius:12px; padding:10px; margin:8px 0; }
  .verHead { display:flex; justify-content:space-between; gap:8px; align-items:baseline; flex-wrap:wrap; font-size:14px; }
  .verMeta { font-size:12px; opacity:.75; margin-top:3px; overflow-wrap:anywhere; }
  .verTag { font-size:11px; border-radius:99px; padding:1px 8px; background:rgba(52,211,153,.18); color:#34d399; white-space:nowrap; }
  .verFields { display:flex; gap:6px; margin-top:8px; flex-wrap:wrap; }
  .verFields .verIn { flex:1 1 80px; width:0; }
  .verBtns { display:flex; gap:6px; flex-wrap:wrap; margin-top:8px; }
  .verBtns .btn { font-size:12px; padding:6px 10px; }
  .verFields[hidden], .verPickRow[hidden] { display:none; }
  .verPickList { margin:8px 0; }
  .verPickRow { display:flex; align-items:center; gap:10px; padding:9px 4px; border-bottom:1px solid rgba(127,127,127,.18); font-size:14px; }
  .verPickRow span { flex:1; min-width:0; overflow-wrap:anywhere; }
  .verPickRow small { opacity:.7; }
  .verPickRow input { width:20px; height:20px; flex:none; }
  .verStick { position:sticky; bottom:-16px; margin:0 -16px -16px; padding:12px 16px; background:#0f1320; }
  .verSame { border:1px solid rgba(245,158,11,.45); border-radius:12px; padding:10px 12px; margin:0 14px 10px; font-size:13px; }
  .verSameRow { display:flex; align-items:center; gap:8px; margin-top:6px; }
  .verSameRow span { flex:1; min-width:0; overflow-wrap:anywhere; }
  .verSameRow .btn { font-size:12px; padding:5px 10px; }`;

function openSheet(html) {
  const back = document.createElement("div");
  back.className = "modalBackdrop";
  back.innerHTML = `<style>${CSS_TEXT}</style><div class="modal verSheet">${html}</div>`;
  (document.querySelector("#app") || document.body).appendChild(back);
  back.addEventListener("click", (e) => { if (e.target === back || e.target.closest("[data-v-close]")) back.remove(); });
  return back;
}

export function versionCardHtml(product, v) {
  const usual = usualVersion(product)?.id === v.id;
  const best = bestValue(product)?.id === v.id;
  const cmp = comparePrice(v);
  const stores = Object.values(v.stores || {}).filter((s) => s?.price > 0).sort((a, b) => a.price - b.price);
  return `
    <div class="verCard" data-v="${esc(v.id)}">
      <div class="verHead"><b>${esc(versionLabel(v))}</b><span>${money(v.price)}</span></div>
      <div>${usual ? `<span class="verTag">La de siempre</span> ` : ""}${best ? `<span class="verTag">Rinde más por tu dinero</span>` : ""}</div>
      <div class="verMeta">${[cmp ? `${money(cmp.value)} ${cmp.per}` : "Sin tamaño: no se puede comparar", ...(v.pieces > 1 && v.price ? [`${v.pieces} piezas, ${money(v.price / v.pieces)} cada una`] : []), `${Number(v.bought) || 0} compra${Number(v.bought) === 1 ? "" : "s"}`].join(" · ")}</div>
      ${stores.length ? `<div class="verMeta">${stores.map((s) => `📍 ${esc(s.name)} ${money(s.price)}`).join(" · ")}</div>` : ""}
      <div class="verFields">
        <input class="verIn" data-v-brand placeholder="Marca" value="${esc(v.brand)}" aria-label="Marca"/>
        <input class="verIn" data-v-size placeholder="200 g, 1 L, 12 u" value="${esc(sizeLabel(v.size))}" aria-label="Tamaño"/>
        ${v.size?.u === "u" ? "" : `<input class="verIn" data-v-pieces type="number" inputmode="numeric" step="1" min="0" placeholder="Piezas" value="${esc(v.pieces || "")}" aria-label="Cuántas piezas trae"/>`}
        <input class="verIn" data-v-price type="number" step="0.01" min="0" placeholder="S/" value="${esc(v.price || "")}" aria-label="Precio"/>
      </div>
      <div class="verBtns">
        <button class="btn primary" data-v-save>Guardar</button>
        <button class="btn ghost" data-v-split>Separar como producto</button>
        <button class="btn ghost" data-v-del>Quitar</button>
      </div>
    </div>`;
}

/** Versiones de un producto. ctx = { state, persist, toast, uid, refresh } */
export function openVersions(productId, ctx) {
  const { state } = ctx;
  const get = () => (state.products || []).find((p) => p.id === productId);
  if (!get()) return;
  const back = openSheet("");
  const box = back.querySelector(".verSheet");
  const draw = () => {
    const p = get();
    if (!p) { back.remove(); return; }
    const all = liveVersions(p).sort((a, b) => (Number(b.bought) || 0) - (Number(a.bought) || 0));
    box.innerHTML = `
      <h2>🏷️ ${esc(p.name)}</h2>
      <div class="muted small">${all.length ? "Cada marca o tamaño guarda su precio en cada tienda." : "Aún no tiene marcas ni tamaños. Se agregan solos cuando los escribes al comprar, o aquí."}</div>
      ${all.map((v) => versionCardHtml(p, v)).join("")}
      <div class="verCard"><b>＋ Agregar</b>
        <div class="verFields">
          <input class="verIn" data-n-brand placeholder="Marca (Laive)" aria-label="Marca"/>
          <input class="verIn" data-n-size placeholder="200 g, 1 L, 12 u" aria-label="Tamaño"/>
          <input class="verIn" data-n-price type="number" step="0.01" min="0" placeholder="S/" aria-label="Precio"/>
        </div>
        <div class="verBtns"><button class="btn primary" data-n-add>Agregar</button></div>
      </div>
      <div class="verCard"><b>🔗 Unir con otro producto</b>
        <div class="verMeta">Si en la biblioteca está repetido con otro nombre.</div>
        <div class="verBtns"><button class="btn ghost" data-join-open>Elegir cuáles</button></div>
      </div>
      <div class="verBtns"><button class="btn ghost" data-v-close>Cerrar</button></div>`;
  };
  const saved = (msg) => { ctx.persist(); ctx.refresh?.(); ctx.toast?.(msg); draw(); };
  // Un tamaño que no se entiende se avisa: si se guardara vacío, se perdería el que tenía
  const readSize = (el) => {
    const raw = el.value.trim();
    const size = typedSize(raw);
    if (raw && !size) { ctx.toast?.("Escribe el tamaño así: 200 g, 1 kg, 500 ml, 1 L o 12 u"); el.focus(); return undefined; }
    return size;
  };
  box.addEventListener("click", (e) => {
    const p = get();
    const card = e.target.closest("[data-v]");
    const id = card?.dataset.v;
    if (e.target.closest("[data-v-save]")) {
      const size = readSize(card.querySelector("[data-v-size]"));
      if (size === undefined) return;
      const brand = card.querySelector("[data-v-brand]").value.trim();
      if (!brand && !size) { ctx.toast?.("Pon la marca o el tamaño."); return; }
      editVersion(p, id, { brand, size, price: Number(card.querySelector("[data-v-price]").value) || 0 });
      const pieces = card.querySelector("[data-v-pieces]");
      if (pieces) setPieces(p, pieces.value, { versionId: id });
      saved("Guardado");
    } else if (e.target.closest("[data-v-del]")) {
      const v = liveVersions(p).find((x) => x.id === id);
      if (!v || !confirm(`¿Quitar “${versionLabel(v)}” de ${p.name}? Las compras no se borran.`)) return;
      removeVersion(p, id);
      saved("Quitada");
    } else if (e.target.closest("[data-v-split]")) {
      const v = liveVersions(p).find((x) => x.id === id);
      if (!v || !confirm(`¿Sacar “${versionLabel(v)}” como un producto aparte, con sus compras?`)) return;
      const out = splitVersion(state, p.id, id, ctx.uid("p"));
      saved(`Ahora ${out?.name || "es"} es un producto aparte`);
    } else if (e.target.closest("[data-join-open]")) {
      openJoinPicker(productId, { ...ctx, refresh: () => { ctx.refresh?.(); draw(); } });
    } else if (e.target.closest("[data-n-add]")) {
      const size = readSize(box.querySelector("[data-n-size]"));
      if (size === undefined) return;
      const v = upsertVersion(p, { brand: box.querySelector("[data-n-brand]").value, size, price: Number(box.querySelector("[data-n-price]").value) || 0 });
      if (!v) { ctx.toast?.("Pon la marca o el tamaño."); return; }
      syncUsual(p);
      saved("Agregada");
    }
  });
  draw();
}

/** Elegir a mano con cuáles se une un producto, aunque la app no los vea parecidos. */
export function openJoinPicker(productId, ctx) {
  const all = () => ctx.state.products || [];
  const p = all().find((x) => x.id === productId);
  if (!p) return;
  const picked = new Set();
  const plain = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  // Primero los que comparten alguna palabra con este: suelen ser los repetidos
  const words = plain(p.name).split(/\W+/).filter((w) => w.length > 3);
  const near = (x) => (words.some((w) => plain(x.name).includes(w)) ? 0 : 1);
  const how = (x) => (/kg|kilo/i.test(String(x.unit || "")) ? "va por kg" : x.loose ? "va suelto" : "va por unidad");
  const rows = all().filter((x) => x.id !== p.id && x.name).sort((a, b) => near(a) - near(b) || a.name.localeCompare(b.name, "es"));
  const back = openSheet(`
    <h2>🔗 Unir con ${esc(p.name)}</h2>
    <div class="muted small">Marca los que son el mismo producto.</div>
    <div class="verFields"><input class="verIn" data-pick-q placeholder="🔍 Buscar…" aria-label="Buscar producto"/></div>
    <div class="verPickList">${rows.map((x) => {
    const ok = canJoin(p, x);
    return `<label class="verPickRow" data-name="${esc(plain(x.name))}" ${ok ? "" : `style="opacity:.5"`}><input type="checkbox" value="${esc(x.id)}" ${ok ? "" : "disabled"}/><span>${esc(x.name)}${ok ? "" : `<small> · ${how(x)} y este ${how(p)}</small>`}</span><b>${money(x.price)}</b></label>`;
  }).join("")}</div>
    <div class="verBtns verStick"><button class="btn primary" data-pick-go disabled>Seguir</button><button class="btn ghost" data-v-close>Cancelar</button></div>`);
  const go = back.querySelector("[data-pick-go]");
  back.querySelector("[data-pick-q]").addEventListener("input", (e) => {
    const q = plain(e.target.value).trim();
    back.querySelectorAll(".verPickRow").forEach((r) => { r.hidden = Boolean(q) && !r.dataset.name.includes(q); });
  });
  back.querySelector(".verPickList").addEventListener("change", (e) => {
    if (e.target.checked) picked.add(e.target.value); else picked.delete(e.target.value);
    go.disabled = !picked.size;
    go.textContent = picked.size ? `Seguir (${picked.size})` : "Seguir";
  });
  go.addEventListener("click", () => { back.remove(); openJoin([productId, ...picked], ctx); });
}

/** Unir productos repetidos: el primero se queda y cada uno pasa a ser una versión. */
export function openJoin(ids, ctx) {
  const { state } = ctx;
  const list = ids.map((id) => (state.products || []).find((p) => p.id === id)).filter(Boolean);
  if (list.length < 2) return;
  // "Mantequilla" y "Mantequilla Laive" → el general y la marca. Con nombres que no se parecen
  // ("Crema dental" y "Pasta") se queda el del producto que tocó, y no hay marca que adivinar
  const has = (long, short) => { const w = keyWords(long); return keyWords(short).every((x) => w.includes(x)); };
  const short = [...list].sort((a, b) => a.name.length - b.name.length)[0].name;
  const name = list.every((p) => has(p.name, short)) ? generalName(short) : list[0].name;
  const buys = (p) => (state.shoppingHistory || []).filter((h) => (h.items || []).some((it) => it.productId === p.id)).length;
  const back = openSheet(`
    <h2>🔗 Unir en un solo producto</h2>
    <div class="muted small">Sus compras se juntan y cada uno queda como una versión con su precio. Si no sabes la marca ni el tamaño, déjalo vacío.</div>
    <div class="verFields"><input class="verIn" data-j-name value="${esc(name)}" aria-label="Nombre del producto"/></div>
    <label class="verPickRow"><input type="checkbox" data-j-same/><span>Son exactamente lo mismo<small> · misma marca y tamaño. Quedan como uno solo y después no se pueden separar.</small></span></label>
    ${list.map((p) => {
    const vs = liveVersions(p);
    const g = has(p.name, name) ? versionFromName(p.name, name) : { brand: "", size: null };
    return `<div class="verCard" data-j="${esc(p.id)}"><div class="verHead"><b>${esc(p.name)}</b><span>${money(p.price)} · ${buys(p)} compra${buys(p) === 1 ? "" : "s"}</span></div>
        ${vs.length ? `<div class="verMeta">${vs.map((v) => esc(versionLabel(v))).join(" · ")}</div>` : `<div class="verFields">
          <input class="verIn" data-j-brand placeholder="Marca" value="${esc(g.brand)}" aria-label="Marca"/>
          <input class="verIn" data-j-size placeholder="200 g, 1 L, 12 u" value="${esc(sizeLabel(g.size))}" aria-label="Tamaño"/></div>`}</div>`;
  }).join("")}
    <div class="verBtns"><button class="btn primary" data-j-go>Unir</button><button class="btn ghost" data-v-close>Cancelar</button></div>`);
  const sameBox = back.querySelector("[data-j-same]");
  // Siendo lo mismo, la marca y el tamaño se ponen una sola vez
  sameBox.addEventListener("change", () => back.querySelectorAll("[data-j]").forEach((c, i) => { const f = c.querySelector(".verFields"); if (i && f) f.hidden = sameBox.checked; }));
  back.querySelector("[data-j-go]").addEventListener("click", () => {
    const data = {};
    for (const card of back.querySelectorAll("[data-j]")) {
      const raw = card.querySelector("[data-j-size]")?.value.trim() || "";
      const size = typedSize(raw);
      if (raw && !size) { ctx.toast?.("Escribe el tamaño así: 200 g, 1 kg, 500 ml, 1 L o 12 u"); return; }
      data[card.dataset.j] = { brand: card.querySelector("[data-j-brand]")?.value.trim() || "", size };
    }
    const [first, ...rest] = list;
    const finalName = back.querySelector("[data-j-name]").value.trim() || name;
    let ok = 0;
    for (const p of rest) if (joinProducts(state, first.id, p.id, { name: finalName, keep: data[first.id], drop: data[p.id], same: sameBox.checked })) ok++;
    back.remove();
    if (!ok) { ctx.toast?.("No se pueden unir: uno va por kg o suelto y el otro no."); return; }
    ctx.persist();
    ctx.refresh?.();
    ctx.toast?.(`🔗 ${finalName}: unidos ${ok + 1} productos`);
  });
}

/** Los que parecen el mismo, sin los que ya se dijo que no son. */
export const repeatedGroups = (products = []) => repeatedProducts(products, loadNotSame());

/** Aviso de la biblioteca con los que parecen el mismo. */
export function repeatedCardHtml(products = []) {
  const groups = repeatedGroups(products);
  if (!groups.length) return "";
  return `<style>${CSS_TEXT}</style><div class="verSame"><b>🔗 Parecen el mismo producto</b>
    ${groups.slice(0, 5).map((g) => `<div class="verSameRow"><span>${g.products.map((p) => `${esc(p.name)} (${money(p.price)})`).join(" y ")}</span>
      <button class="btn primary" data-same-join="${esc(g.products.map((p) => p.id).join(","))}">Unir</button>
      <button class="btn ghost" data-same-no="${esc(g.key)}">No son</button></div>`).join("")}
    ${groups.length > 5 ? `<div class="verMeta">Y ${groups.length - 5} más después de estos.</div>` : ""}</div>`;
}

/** Botones de la biblioteca. Devuelve true si el toque era de aquí. */
export function handleLibraryClick(e, ctx) {
  const open = e.target.closest("[data-lib-versions]");
  if (open) { openVersions(open.dataset.libVersions, ctx); return true; }
  const join = e.target.closest("[data-same-join]");
  if (join) { openJoin(join.dataset.sameJoin.split(","), ctx); return true; }
  const pick = e.target.closest("[data-lib-join]");
  if (pick) { openJoinPicker(pick.dataset.libJoin, ctx); return true; }
  const no = e.target.closest("[data-same-no]");
  if (no) { localStorage.setItem(NOT_SAME_KEY, JSON.stringify([...loadNotSame(), no.dataset.sameNo])); ctx.refresh?.(); return true; }
  return false;
}
