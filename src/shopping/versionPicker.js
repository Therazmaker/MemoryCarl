/**
 * versionPicker.js — «¿Cuál es?»: elegir la versión de un producto en un formulario de compra
 * MemoryCarl · Compras (lo usan La Canasta y el Chat de compras de Finanzas)
 *
 * Mientras no se toque a mano, sigue a la tienda y al precio: al escribirlos se vuelve a elegir sola.
 */

import { liveVersions, versionLabel, priceAt, guessVersion, usualVersion, sizeLabel, typedSize } from "./productVersions.js?v=2148";
import { isWeighed } from "./productMatch.js?v=2148";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (n) => `S/ ${(Number(n) || 0).toFixed(2)}`;

const optionText = (p, v, store) => `${versionLabel(v)} · ${money(priceAt(v, store))}${isWeighed(p) ? "/kg" : ""}`;

/**
 * @param {{ productId?, versionId?, brand?, size?, told?, suggestId?, forceNew? }} item  told = se escribió la marca o el tamaño
 * @param {{ products: object[], store?: string }} opts
 */
export function versionPickerHtml(item, { products = [], store = "" } = {}) {
  const p = item.productId ? products.find((x) => x?.id === item.productId) : null;
  const near = !p && !item.forceNew && item.suggestId ? products.find((x) => x?.id === item.suggestId) : null;
  const all = liveVersions(p);
  const typed = Boolean(!item.versionId && (item.brand || item.size)) && !near;
  const opt = (value, text, on) => `<option value="${esc(value)}" ${on ? "selected" : ""}>${esc(text)}</option>`;
  const rows = near
    ? [opt("", `${item.name}: producto aparte`, true), opt(`as:${near.id}`, `Es una versión de ${near.name}`)]
    : [
      opt("", all.length ? "❓ ¿Cuál es?" : "Sin marca ni tamaño", !item.versionId && !typed),
      ...all.map((v) => opt(`v:${v.id}`, optionText(p, v, store), v.id === item.versionId)),
      opt("new", all.length ? "＋ Otra marca o tamaño" : "＋ Poner marca y tamaño", typed),
    ];
  return `<div class="verPick" data-ver data-product="${esc(p?.id || "")}" ${item.told ? "data-told" : ""}>
    <select class="verSel ${all.length && !item.versionId && !typed ? "verAsk" : ""}" data-ver-sel aria-label="Cuál es">${rows.join("")}</select>
    <span class="verNew" data-ver-new ${typed ? "" : "hidden"}>
      <input class="verIn" data-ver-brand placeholder="Marca (Laive)" value="${esc(item.brand || "")}" aria-label="Marca"/>
      ${isWeighed(p) ? "" : `<input class="verIn verSize" data-ver-size placeholder="200 g, 1 L, 12 u" value="${esc(sizeLabel(item.size))}" aria-label="Tamaño"/>`}
    </span>
    <small class="verHint" data-ver-hint hidden>No entendí el tamaño. Escríbelo así: 200 g, 1 L o 12 u (12 unidades).</small>
  </div>`;
}

/** Lo elegido: { versionId } | { brand, size } | { productId, brand, size } si es versión de otro | {}. */
export function readVersionPicker(box) {
  const sel = box?.querySelector("[data-ver-sel]");
  if (!sel) return {};
  if (sel.value.startsWith("v:")) return { versionId: sel.value.slice(2) };
  if (!sel.value) return {};
  const brand = box.querySelector("[data-ver-brand]")?.value.trim() || "";
  const size = typedSize(box.querySelector("[data-ver-size]")?.value);
  return { ...(sel.value.startsWith("as:") ? { productId: sel.value.slice(3) } : {}), brand, size };
}

/**
 * @param {{ products: () => object[], getStore: () => string, getPrice: () => number, onPick?: (version, byHand) => void }} opts
 *   getPrice = precio escrito, en la unidad del producto (0 si no se escribió o no se sabe por cuánto)
 * @returns {{ refresh: () => void }} para llamar cuando cambian la tienda o el precio
 */
export function wireVersionPicker(box, { products, getStore, getPrice, onPick = () => {} }) {
  const sel = box?.querySelector("[data-ver-sel]");
  if (!sel) return { refresh() {} };
  const product = () => products().find((p) => p?.id === box.dataset.product);
  // Lo que ya vino escrito (marca, tamaño) también es a mano: el precio no lo cambia
  let byHand = sel.value === "new" || box.dataset.told !== undefined;
  const paint = () => {
    box.querySelector("[data-ver-new]").hidden = !(sel.value === "new" || sel.value.startsWith("as:"));
    sel.classList.toggle("verAsk", !sel.value && liveVersions(product()).length > 0);
  };
  // Lo escrito se muestra como quedó («12» → «12 u»); lo que no se entiende se avisa, no se pierde callado
  const sizeEl = box.querySelector("[data-ver-size]");
  sizeEl?.addEventListener("change", () => {
    const size = typedSize(sizeEl.value);
    if (size) sizeEl.value = sizeLabel(size);
    box.querySelector("[data-ver-hint]").hidden = !sizeEl.value.trim() || Boolean(size);
  });
  sel.addEventListener("change", () => {
    byHand = true;
    paint();
    if (sel.value.startsWith("v:")) onPick(liveVersions(product()).find((v) => v.id === sel.value.slice(2)) || null, true);
    else onPick(null, true);
  });
  return {
    refresh() {
      const p = product();
      if (!liveVersions(p).length) return;
      for (const v of liveVersions(p)) {
        const o = [...sel.options].find((x) => x.value === `v:${v.id}`);
        if (o) o.textContent = optionText(p, v, getStore());
      }
      if (byHand) { // la versión no cambia, pero en otra tienda cuesta distinto
        const cur = liveVersions(p).find((x) => `v:${x.id}` === sel.value);
        if (cur) onPick(cur, false);
        return;
      }
      const price = Number(getPrice()) || 0;
      const v = price > 0 ? guessVersion(p, { price, store: getStore() }).version : usualVersion(p);
      sel.value = v ? `v:${v.id}` : "";
      paint();
      if (v) onPick(v, false);
    },
  };
}

export const VERSION_CSS = `
  .verPick { grid-column: 1 / -1; display:flex; flex-wrap:wrap; gap:6px; min-width:0; }
  .verSel, .verIn { font:inherit; font-size:12px; color:inherit; background:rgba(127,127,127,.12); border:1px solid rgba(127,127,127,.3); border-radius:8px; padding:5px 7px; min-width:0; max-width:100%; }
  .verSel option { color:#111; background:#fff; }
  .verSel { flex:1 1 170px; }
  .verAsk { border-color:#f59e0b; }
  .verNew { display:flex; gap:6px; flex:1 1 190px; min-width:0; }
  .verNew[hidden] { display:none; }
  .verNew .verIn { flex:1 1 0; width:0; }
  .verNew .verSize { flex:0 1 104px; }
  .verHint { flex:1 1 100%; color:#f59e0b; font-size:11px; }
  .verHint[hidden] { display:none; }`;
