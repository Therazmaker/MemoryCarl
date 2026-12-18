/**
 * places-ui.js — 📍 Mis lugares (pestaña de Mi Día): el mapa donde le enseñas qué es cada sitio
 * MemoryCarl
 *
 * - Los sitios donde estuviste y todavía no tienen nombre salen en gris con cuántas veces fuiste.
 * - Tocas uno (o cualquier punto del mapa), le pones nombre y tipo (🏠 casa, 💼 trabajo, 🛒 tienda…).
 * - Desde ahí la app de widgets lo reconoce sola y La Canasta deja pendiente la compra en tus tiendas.
 *
 * El mapa es Leaflet + OpenStreetMap, se carga recién al abrir esta pestaña.
 */

import {
  SPOT_KINDS, SPOT_KIND_IDS, DEFAULT_RADIUS, liveSpots, spotKind, unknownPlaces, spotStats, visitsOfDay,
  saveSpot, deleteSpot, lastVisit, hmOf, pendingPurchases,
} from "./placesEngine.js";
import { dayKey } from "../agenda/agendaEngine.js";
import { widgetSyncStatus } from "../widgets/widgetBridge.js";

const LEAFLET_CSS = "https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css";
const LEAFLET_JS = "https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js";
// Lima, por si todavía no hay ningún punto
const FALLBACK = { lat: -12.0464, lng: -77.0428 };
const RADII = [40, 60, 80, 120, 200, 300];

const pui = { sel: null, view: null };

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function ago(ts, now = Date.now()) {
  const m = Math.round((now - ts) / 60000);
  if (m < 2) return "recién";
  if (m < 60) return `hace ${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `hace ${h} h`;
  const days = Math.round(h / 24);
  return days === 1 ? "ayer" : `hace ${days} días`;
}
const minsLabel = (m) => (m >= 90 ? `${Math.round(m / 6) / 10} h` : `${m} min`);

function selForm(sel) {
  const editing = Boolean(sel.id);
  return `
    <div class="plCard plForm">
      <div class="plTitle">${editing ? "✏️ Editar lugar" : "📍 ¿Qué es este lugar?"}</div>
      ${sel.count ? `<div class="plHint">Estuviste aquí ${sel.count} ${sel.count === 1 ? "vez" : "veces"}${sel.minutes ? ` · ${minsLabel(Math.round(sel.minutes / sel.count))} cada vez` : ""}.</div>` : ""}
      <input class="plInput" data-pl-f="name" placeholder="Nombre (Tottus Angamos, Casa de mamá…)" value="${esc(sel.name || "")}" maxlength="60"/>
      <div class="plKinds">
        ${SPOT_KIND_IDS.map((k) => `<button class="plKind ${sel.kind === k ? "on" : ""}" data-pl="kind" data-k="${k}">${SPOT_KINDS[k].emoji} ${esc(SPOT_KINDS[k].label)}</button>`).join("")}
      </div>
      <label class="plHint">Tamaño del lugar
        <select class="plInput plSel" data-pl-f="r">${RADII.map((r) => `<option value="${r}" ${Number(sel.r || DEFAULT_RADIUS) === r ? "selected" : ""}>${r} m</option>`).join("")}</select>
      </label>
      <div class="plHint">Toca el mapa para mover el punto.${sel.kind === "store" ? " 🛒 Cuando estés aquí un rato, La Canasta te dejará la compra pendiente." : ""}</div>
      <div class="plRow">
        <button class="plBtn plPrimary" data-pl="save">Guardar</button>
        ${editing ? `<button class="plBtn" data-pl="delete">🗑️ Borrar</button>` : ""}
        <button class="plBtn" data-pl="cancel">Cancelar</button>
      </div>
    </div>`;
}

/** La pestaña 📍 Lugares de Mi Día. */
export function viewPlaces(d, now = Date.now()) {
  const spots = liveSpots(d);
  const unknown = unknownPlaces(d, { now }).slice(0, 8);
  const last = lastVisit(d);
  const today = visitsOfDay(d, dayKey(now), now);
  const pend = pendingPurchases(d, { now });
  const status = last
    ? `<div class="plHint">📡 Última ubicación: ${esc(ago(last.updatedAt || last.from, now))}${pend.length ? ` · 🛒 ${pend.length} compra${pend.length === 1 ? "" : "s"} por anotar en La Canasta` : ""}</div>`
    : `<div class="plCard plEmpty">${inboxLine(now)}Todavía no me llega tu ubicación. En el teléfono abre <b>MemoryCarl Widgets → 📍 Mis lugares</b> y toca <b>Activar</b> (permite la ubicación <b>todo el tiempo</b>). Desde ahí veo dónde pasas un rato y aquí te pregunto qué es cada sitio.</div>`;
  return `
    <div class="plWrap">
      ${status}
      ${last ? `<div class="plHint">${inboxLine(now)}</div>` : ""}
      <div class="plMap" id="plMap"><div class="plHint plLoading">Cargando el mapa…</div></div>
      ${pui.sel ? selForm(pui.sel) : `<div class="plRow"><button class="plBtn plPrimary" data-pl="here">📍 Estoy aquí: enséñame este lugar</button></div>
      <div class="plHint">Ideal en una tienda donde compras rápido (Tambo, bodega): márcala una vez y desde ahí te la reconozco aunque estés 2 minutos. También puedes tocar un punto gris o cualquier parte del mapa.</div>`}
      ${unknown.length ? `
        <div class="plCard">
          <div class="plTitle">🆕 ¿Qué son estos sitios?</div>
          ${unknown.map((u, i) => `
            <button class="plItem" data-pl="pick-unknown" data-i="${i}">
              <span class="plDot">${u.count}</span>
              <span class="plMain"><b>Sitio sin nombre</b><span class="plSub">${u.count} ${u.count === 1 ? "vez" : "veces"} · ~${esc(minsLabel(Math.round(u.minutes / u.count)))} · ${esc(ago(u.lastTs, now))}</span></span>
              <span class="plGo">Enseñar</span>
            </button>`).join("")}
        </div>` : ""}
      ${spots.length ? `
        <div class="plCard">
          <div class="plTitle">Tus lugares (${spots.length})</div>
          ${spots.map((s) => {
            const st = spotStats(d, s.id, now);
            return `
            <button class="plItem" data-pl="pick-spot" data-id="${esc(s.id)}">
              <span class="plEmoji">${spotKind(s).emoji}</span>
              <span class="plMain"><b>${esc(s.name)}</b><span class="plSub">${esc(spotKind(s).label)}${st.count ? ` · ${st.count} ${st.count === 1 ? "vez" : "veces"} · ~${esc(minsLabel(st.typicalMin))} · ${esc(ago(st.lastTs, now))}` : " · todavía sin visitas"}</span></span>
              <span class="plGo">✏️</span>
            </button>`;
          }).join("")}
        </div>` : ""}
      ${today.length ? `
        <div class="plCard">
          <div class="plTitle">Hoy estuviste en</div>
          ${today.map((v) => `
            <div class="plDay"><span class="plTime">${hmOf(v.from)}–${v.to == null ? "ahora" : hmOf(v.to)}</span> ${v.spot ? `${spotKind(v.spot).emoji} ${esc(v.spot.name)}` : "📍 Sitio sin nombre"} <span class="plSub">${esc(minsLabel(v.minutes))}${v.purchaseId ? " · 🧾 compra anotada" : ""}</span></div>`).join("")}
        </div>` : ""}
    </div>
    ${css()}`;
}

/** Qué pasó la última vez que MemoryCarl revisó lo que manda la app de widgets. */
function inboxLine(now = Date.now()) {
  const st = widgetSyncStatus();
  const btn = `<button class="plBtn plMini" data-pl="sync">🔄 Revisar ahora</button>`;
  if (!st) return `<div class="plSync">📱 Todavía no reviso lo que manda la app de widgets. ${btn}</div>`;
  const when = st.at ? ago(Date.parse(st.at), now) : "";
  const msg = !st.ok
    ? `⚠️ ${esc(st.error || "No pude revisar")}`
    : st.failed
      ? `⚠️ ${st.failed} registro(s) no se pudieron aplicar${st.firstError ? `: ${esc(st.firstError)}` : ""}`
      : `✓ Revisado ${esc(when)}${st.pending ? ` · llegaron ${st.pending} (${esc(st.kinds || "")})` : " · no había nada nuevo"}`;
  return `<div class="plSync">📱 ${msg} ${btn}</div>`;
}

let leafletP = null;
function loadLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  if (leafletP) return leafletP;
  leafletP = new Promise((resolve, reject) => {
    if (!document.querySelector(`link[href="${LEAFLET_CSS}"]`)) {
      const l = document.createElement("link");
      l.rel = "stylesheet";
      l.href = LEAFLET_CSS;
      document.head.appendChild(l);
    }
    const s = document.createElement("script");
    s.src = LEAFLET_JS;
    s.onload = () => resolve(window.L);
    s.onerror = () => { leafletP = null; reject(new Error("No se pudo cargar el mapa")); };
    document.head.appendChild(s);
  });
  return leafletP;
}

function emojiIcon(L, emoji, cls = "") {
  return L.divIcon({ className: `plPin ${cls}`, html: `<span>${emoji}</span>`, iconSize: [30, 30], iconAnchor: [15, 15] });
}

async function mountMap(wrap, d, api) {
  const el = wrap.querySelector("#plMap");
  if (!el) return;
  let L;
  try { L = await loadLeaflet(); } catch (e) {
    el.innerHTML = `<div class="plHint plLoading">⚠️ ${esc(e.message)} (¿sin internet?)</div>`;
    return;
  }
  if (!el.isConnected) return;
  el.innerHTML = "";
  const spots = liveSpots(d);
  const unknown = unknownPlaces(d).slice(0, 30);
  const last = lastVisit(d);
  const start = pui.view?.center || (pui.sel ? pui.sel : null) || last || spots[0] || FALLBACK;
  const map = L.map(el, { zoomControl: true, attributionControl: true }).setView([start.lat, start.lng], pui.view?.zoom || (last || spots.length ? 15 : 12));
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap" }).addTo(map);
  map.on("moveend", () => { pui.view = { center: map.getCenter(), zoom: map.getZoom() }; });

  for (const s of spots) {
    L.circle([s.lat, s.lng], { radius: Number(s.r) || DEFAULT_RADIUS, color: s.kind === "store" ? "#16a34a" : "#6366f1", weight: 1, fillOpacity: 0.12 }).addTo(map);
    L.marker([s.lat, s.lng], { icon: emojiIcon(L, spotKind(s).emoji), title: s.name })
      .addTo(map)
      .bindTooltip(s.name, { direction: "top", offset: [0, -14] })
      .on("click", () => api.pickSpot(s.id));
  }
  unknown.forEach((u, i) => {
    L.circleMarker([u.lat, u.lng], { radius: Math.min(18, 7 + u.count * 2), color: "#64748b", fillColor: "#94a3b8", fillOpacity: 0.7, weight: 2 })
      .addTo(map)
      .bindTooltip(`${u.count} ${u.count === 1 ? "vez" : "veces"} · ¿qué es?`, { direction: "top" })
      .on("click", () => api.pickUnknown(i));
  });
  if (pui.sel) {
    L.circle([pui.sel.lat, pui.sel.lng], { radius: Number(pui.sel.r) || DEFAULT_RADIUS, color: "#f59e0b", weight: 2, fillOpacity: 0.15 }).addTo(map);
    L.marker([pui.sel.lat, pui.sel.lng], { icon: emojiIcon(L, SPOT_KINDS[pui.sel.kind]?.emoji || "📍", "plPinSel") }).addTo(map);
  }
  map.on("click", (ev) => {
    const { lat, lng } = ev.latlng;
    if (pui.sel) pui.sel = { ...pui.sel, lat, lng };
    else pui.sel = { lat, lng, name: "", kind: "store", r: DEFAULT_RADIUS };
    pui.view = { center: map.getCenter(), zoom: map.getZoom() };
    api.rerender();
  });
  // El mapa se mide bien recién cuando ya está en pantalla
  setTimeout(() => map.invalidateSize(), 60);
}

/**
 * Conecta la pestaña. api = { withData(fn), rerender(), toast(msg) }
 */
export function wirePlaces(wrap, api) {
  const plWrap = wrap.querySelector(".plWrap");
  if (!plWrap) return;
  const d0 = api.load();
  const now = Date.now();
  const unknown = unknownPlaces(d0, { now });
  const focus = (p) => { pui.view = { center: { lat: p.lat, lng: p.lng }, zoom: 17 }; };
  const pick = {
    rerender: api.rerender,
    pickUnknown(i) {
      const u = unknown[i];
      if (!u) return;
      pui.sel = { lat: u.lat, lng: u.lng, name: "", kind: "store", r: DEFAULT_RADIUS, count: u.count, minutes: u.minutes };
      focus(u);
      api.rerender();
    },
    pickSpot(id) {
      const s = liveSpots(d0).find((x) => x.id === id);
      if (!s) return;
      pui.sel = { id: s.id, lat: s.lat, lng: s.lng, name: s.name, kind: s.kind, r: s.r };
      focus(s);
      api.rerender();
    },
  };
  mountMap(plWrap, d0, pick);

  plWrap.addEventListener("input", (ev) => {
    const f = ev.target.dataset?.plF;
    if (!f || !pui.sel) return;
    if (f === "name") pui.sel.name = ev.target.value;
  });
  plWrap.addEventListener("change", (ev) => {
    const f = ev.target.dataset?.plF;
    if (f === "r" && pui.sel) { pui.sel.r = Number(ev.target.value) || DEFAULT_RADIUS; api.rerender(); }
  });
  plWrap.addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-pl]");
    if (!b) return;
    ev.preventDefault();
    switch (b.dataset.pl) {
      case "pick-unknown": pick.pickUnknown(Number(b.dataset.i)); break;
      case "pick-spot": pick.pickSpot(b.dataset.id); break;
      case "kind":
        if (pui.sel) { pui.sel.kind = b.dataset.k; api.rerender(); }
        break;
      case "cancel": pui.sel = null; api.rerender(); break;
      case "here": {
        if (!navigator.geolocation) { api.toast?.("Este navegador no da la ubicación"); break; }
        b.disabled = true;
        b.textContent = "Buscando dónde estás…";
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            const { latitude: lat, longitude: lng, accuracy } = pos.coords;
            pui.sel = { lat, lng, name: "", kind: "store", r: accuracy > 60 ? 80 : 60 };
            pui.view = { center: { lat, lng }, zoom: 18 };
            api.rerender();
            setTimeout(() => document.querySelector('[data-pl-f="name"]')?.focus(), 80);
          },
          () => { api.toast?.("No pude saber dónde estás (¿permiso de ubicación?)"); api.rerender(); },
          { enableHighAccuracy: true, timeout: 20000, maximumAge: 60000 },
        );
        break;
      }
      case "sync": {
        const run = window.__mcWidgetInboxSync;
        if (!run) break;
        b.disabled = true;
        b.textContent = "Revisando…";
        Promise.resolve(run(true)).finally(() => api.rerender());
        break;
      }
      case "save": {
        const sel = pui.sel;
        if (!sel) break;
        const name = (plWrap.querySelector('[data-pl-f="name"]')?.value || sel.name || "").trim();
        if (!name) { api.toast?.("Ponle un nombre al lugar"); plWrap.querySelector('[data-pl-f="name"]')?.focus(); break; }
        pui.sel = null;
        api.withData((d) => saveSpot(d, { ...sel, name }));
        api.toast?.(`${SPOT_KINDS[sel.kind]?.emoji || "📍"} ${name}: aprendido`);
        break;
      }
      case "delete": {
        const sel = pui.sel;
        if (!sel?.id) break;
        pui.sel = null;
        api.withData((d) => deleteSpot(d, sel.id));
        api.toast?.("Lugar borrado");
        break;
      }
      default: break;
    }
  });
}

function css() {
  return `<style>
  .plWrap{display:flex;flex-direction:column;gap:10px;padding-bottom:20px}
  .plMap{height:320px;border-radius:14px;overflow:hidden;background:#e2e8f0;position:relative;z-index:0}
  .plLoading{padding:14px}
  .plCard{background:var(--card,#fff);border:1px solid rgba(100,116,139,.2);border-radius:14px;padding:12px;display:flex;flex-direction:column;gap:6px}
  .plEmpty{font-size:14px;line-height:1.4}
  .plTitle{font-weight:700;font-size:15px}
  .plHint{font-size:12.5px;opacity:.75}
  .plInput{border:1px solid rgba(100,116,139,.35);border-radius:10px;padding:8px 10px;font-size:15px;background:transparent;color:inherit}
  .plSel{margin-left:6px;padding:4px 6px;font-size:13px}
  .plKinds{display:flex;flex-wrap:wrap;gap:6px}
  .plKind{border:1px solid rgba(100,116,139,.35);border-radius:999px;padding:5px 10px;background:transparent;color:inherit;font-size:13px}
  .plKind.on{background:#6366f1;color:#fff;border-color:#6366f1}
  .plRow{display:flex;gap:8px;flex-wrap:wrap}
  .plBtn{border:1px solid rgba(100,116,139,.35);border-radius:10px;padding:8px 12px;background:transparent;color:inherit;font-size:14px}
  .plPrimary{background:#6366f1;color:#fff;border-color:#6366f1}
  .plItem{display:flex;align-items:center;gap:10px;text-align:left;border:0;border-top:1px solid rgba(100,116,139,.12);background:transparent;color:inherit;padding:8px 2px;width:100%}
  .plMain{display:flex;flex-direction:column;flex:1;min-width:0}
  .plSub{font-size:12px;opacity:.7}
  .plGo{font-size:12.5px;color:#6366f1;font-weight:600}
  .plDot{width:26px;height:26px;border-radius:50%;background:#94a3b8;color:#fff;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:700}
  .plEmoji{font-size:20px;width:26px;text-align:center}
  .plDay{font-size:14px;padding:3px 0}
  .plTime{font-variant-numeric:tabular-nums;opacity:.75;margin-right:4px}
  .plPin{background:#fff;border-radius:50%;box-shadow:0 1px 4px rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center;font-size:17px}
  .plPinSel{background:#fde68a}
  .plSync{font-size:12.5px;display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px}
  .plMini{padding:4px 8px;font-size:12.5px}
  </style>`;
}
