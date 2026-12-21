import {
  loadClosetState,
  saveClosetState,
  wearClothingItems,
  unwearClothingItem,
  markItemsAsLaundry,
  updateClothingItem,
  addClothingItems,
  deleteClothingItem,
  analyzeClosetHygiene,
  summarizeCloset,
  parseClothingList,
  loadClosetPhotos,
  setItemPhoto,
  maxUsesOf,
  getCategory,
  getColor,
  CLOTHING_CATEGORIES,
  CLOTHING_COLORS,
  getDayKey
} from "./closetStore.js";
import { callClaude, getChefAiSettings } from "../shopping/shoppingAi.js";
import { planWorkRotation, loadWorkConfig, saveWorkConfig, dayLabel, WEEKDAY_SHORT } from "./closetWork.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const STYLE_ID = "closetUiStyles";
function ensureStyles() {
  if (typeof document === "undefined" || document.getElementById(STYLE_ID)) return;
  const st = document.createElement("style");
  st.id = STYLE_ID;
  st.textContent = `
  .cl-chip{display:inline-flex;align-items:center;gap:4px;border-radius:14px;padding:3px 9px;font-size:12px;border:1px solid rgba(255,255,255,.15);background:rgba(255,255,255,.05);color:inherit;cursor:pointer;margin:0 4px 4px 0;line-height:1.3}
  .cl-chip.on{background:rgba(59,130,246,.25);border-color:rgba(96,165,250,.7);color:#bfdbfe}
  .cl-chip.worn{background:rgba(59,130,246,.15);color:#93c5fd;border-color:rgba(59,130,246,.35)}
  .cl-dot{width:10px;height:10px;border-radius:50%;display:inline-block;border:1px solid rgba(255,255,255,.35);flex-shrink:0}
  .cl-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(96px,1fr));gap:8px;margin-bottom:12px}
  .cl-card{position:relative;background:var(--card-bg,#1e293b);border:1px solid rgba(255,255,255,.1);border-radius:10px;overflow:hidden;cursor:pointer;text-align:left;padding:0;color:inherit;font:inherit}
  .cl-card.dirty{opacity:.55}
  .cl-thumb{width:100%;aspect-ratio:1/1;display:flex;align-items:center;justify-content:center;font-size:34px;background:rgba(255,255,255,.04);background-size:cover;background-position:center}
  .cl-name{font-size:11px;padding:5px 6px 6px;line-height:1.25;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
  .cl-badge{position:absolute;top:4px;right:4px;font-size:10px;padding:1px 6px;border-radius:9px;background:rgba(0,0,0,.6)}
  .cl-sec{font-size:12px;font-weight:600;margin:6px 0;color:#cbd5e1}
  .cl-tabs{display:flex;gap:6px;margin-bottom:10px;flex-wrap:wrap}
  .cl-tabs .btn{flex:1;font-size:11px;min-width:58px;padding-left:4px;padding-right:4px}
  .cl-row{display:flex;gap:6px;align-items:center}
  .cl-muted{font-size:11px;color:var(--text-dim,#9ca3af)}
  .cl-field{font-size:12px;display:block;margin:8px 0 3px}
  .cl-draft{display:flex;gap:4px;align-items:center;margin-bottom:5px}
  .cl-draft input,.cl-draft select{font-size:12px;padding:4px}
  `;
  document.head.appendChild(st);
}

function colorDot(colorId) {
  const c = getColor(colorId);
  if (!c) return "";
  return `<span class="cl-dot" title="${esc(c.label)}" style="background:${c.hex}"></span>`;
}

function itemLabel(item) {
  return `${getCategory(item.category).icon} ${esc(item.name)}`;
}

function notifyChanged(cb) {
  if (typeof cb === "function") { try { cb(); } catch (e) { console.error(e); } }
}

/** Bloque "💼 Trabajo hoy" + próxima lavada, si hay ropa de trabajo marcada. */
function renderWorkToday(items, log, todayKey) {
  const plan = planWorkRotation(items, log, { todayKey });
  if (!plan.hasWork || !plan.days.length) return "";
  const first = plan.days[0];
  const lines = [];
  if (first.dateKey === todayKey) {
    if (first.wornAlready && first.outfit.every(i => log.some(l => l.itemId === i.id && l.dateKey === todayKey))) {
      lines.push(`💼 Hoy para el trabajo ya tienes puesto lo del plan.`);
    } else if (first.outfit.length) {
      const pending = first.outfit.filter(i => !log.some(l => l.itemId === i.id && l.dateKey === todayKey));
      lines.push(`💼 Hoy para el trabajo: <strong>${first.outfit.map(i => esc(i.name)).join(" + ")}</strong>
        ${pending.length ? `<button class="btn small secondary" id="btnClosetWearWork" data-ids="${esc(pending.map(i => i.id).join(","))}" style="font-size:11px; padding:1px 8px; margin-left:4px;">Me lo puse</button>` : ""}`);
    }
    if (first.short.length) lines.push(`<span style="color:#f87171;">⚠️ No te queda ${first.short.map(c => esc(getCategory(c).short.toLowerCase())).join(" ni ")} limpio para hoy.</span>`);
  } else if (first.outfit.length) {
    lines.push(`💼 ${esc(dayLabel(first.dateKey, todayKey)).replace(/^./, c => c.toUpperCase())} para el trabajo: ${first.outfit.map(i => esc(i.name)).join(" + ")}`);
  }
  const wash = plan.washes[0];
  if (wash) {
    const when = wash.dateKey === todayKey ? "<strong>Esta noche lava</strong>" : `Próxima lavada: ${esc(dayLabel(wash.dateKey, todayKey))} en la noche`;
    lines.push(`🧺 ${when}: ${wash.items.map(i => esc(i.name)).join(", ")}`);
  }
  if (!lines.length) return "";
  return `<div style="font-size:12px; line-height:1.5; background:rgba(234,179,8,0.08); border:1px solid rgba(234,179,8,0.25); border-radius:8px; padding:6px 8px; margin-bottom:8px;">${lines.join("<br>")}</div>`;
}

/**
 * Renderiza la sección de Ropa de hoy dentro de la tarjeta Tracker Vital.
 */
export function renderTrackerVitalClosetWidget() {
  ensureStyles();
  const { items, log } = loadClosetState();
  const todayKey = getDayKey();
  const todayIds = new Set(log.filter(l => l.dateKey === todayKey).map(l => l.itemId));
  const sum = summarizeCloset(items, log, todayKey);
  const worn = items.filter(i => todayIds.has(i.id));

  const header = `
    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px; gap:6px;">
      <div style="font-weight:600; font-size:13px; display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
        <span>👔 Ropa de hoy</span>
        ${sum.dirty > 0 ? `<span style="background:rgba(239,68,68,0.15); color:#f87171; font-size:10px; padding:1px 6px; border-radius:10px; border:1px solid rgba(239,68,68,0.3)">🧺 ${sum.dirty} en la canasta</span>` : ""}
      </div>
      <div style="display:flex; gap:4px;">
        ${items.length ? `<button class="btn small" id="btnClaudeClosetAi" title="Consejo de Claude" style="padding:2px 6px; font-size:11px;">🤖</button>` : ""}
        <button class="btn small secondary" id="btnOpenClosetModal" style="padding:2px 8px; font-size:11px;">👔 Mi clóset${items.length ? ` (${items.length})` : ""}</button>
      </div>
    </div>`;

  if (!items.length) {
    return `
      <div id="trackerVitalClosetSection" style="margin-top:14px; padding-top:10px; border-top:1px dashed var(--border-color, rgba(255,255,255,0.1));">
        ${header}
        <div class="cl-muted" style="margin-bottom:6px;">Todavía no has cargado tu ropa. Escribe lo que tienes (ej. «3 polos negros, jean azul») y listo.</div>
        <button class="btn small primary" id="btnClosetStart" style="font-size:12px;">➕ Cargar mi clóset</button>
      </div>`;
  }

  const wornHtml = worn.length
    ? worn.map(i => `<span class="cl-chip worn">${itemLabel(i)} <span data-cl-unwear="${esc(i.id)}" title="Quitar" style="opacity:.7;">✕</span></span>`).join("")
    : `<span class="cl-muted" style="font-style:italic;">No has marcado qué te pusiste hoy.</span>`;

  const hygiene = analyzeClosetHygiene(items, log, todayKey);
  const tip = hygiene.suggestions[0] || "";
  const workTodayHtml = renderWorkToday(items, log, todayKey);

  return `
    <div id="trackerVitalClosetSection" style="margin-top:14px; padding-top:10px; border-top:1px dashed var(--border-color, rgba(255,255,255,0.1));">
      ${header}
      <div class="cl-muted" style="margin-bottom:6px;">✨ ${sum.clean} limpias · 👕 ${sum.wearing} puestas · 🧺 ${sum.dirty} en la canasta</div>
      <div style="display:flex; flex-wrap:wrap; align-items:center; margin-bottom:6px;">${wornHtml}</div>
      ${workTodayHtml}
      <div class="cl-row">
        <button class="btn small primary" id="btnClosetDressed" style="font-size:12px;">👕 Me vestí</button>
        ${sum.dirty > 0 ? `<button class="btn small secondary" id="btnClosetWashAllQuick" style="font-size:12px;">🧺 Lavé todo (${sum.dirty})</button>` : ""}
      </div>
      <div id="closetDressPicker" style="display:none; margin-top:8px;"></div>
      ${tip ? `<div class="cl-muted" style="margin-top:6px; color:#fbbf24;">${esc(tip)}</div>` : ""}
      <div id="closetWidgetFeedback" style="font-size:11px; margin-top:4px; display:none;"></div>
    </div>
  `;
}

// En "Me vestí" va primero lo de todos los días
const DRESS_ORDER = ["boxer", "calcetines", "camisa", "pantalon", "short", "abrigo", "deporte", "pijama", "zapatos", "otro"];

/** Junta las prendas iguales (mismo nombre y color) en un solo chip: "Media ×4". */
function groupSame(list) {
  const groups = new Map();
  for (const i of list) {
    const k = `${String(i.name).toLowerCase()}|${i.color || ""}|${i.category}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(i);
  }
  return [...groups.values()];
}

function pickChips(list, selected) {
  return groupSame(list).map(g => {
    const chosen = g.find(i => selected.has(i.id));
    const id = (chosen || g[0]).id;
    return `<button type="button" class="cl-chip ${chosen ? "on" : ""}" data-cl-pick="${esc(id)}">${colorDot(g[0].color)} ${esc(g[0].name)}${g.length > 1 ? ` <span class="cl-muted">×${g.length}</span>` : ""}</button>`;
  }).join("");
}

function renderDressPicker(items, todayIds, selected) {
  const avail = items.filter(i => !todayIds.has(i.id) && i.status !== "sucia");
  const dirty = items.filter(i => !todayIds.has(i.id) && i.status === "sucia");
  if (!avail.length && !dirty.length) return `<div class="cl-muted">Ya marcaste todo lo que tienes.</div>`;
  const groups = DRESS_ORDER.map(getCategory).map(cat => {
    const list = avail.filter(i => getCategory(i.category).id === cat.id);
    if (!list.length) return "";
    return `<div class="cl-muted" style="margin:4px 0 2px;">${cat.icon} ${esc(cat.short)}</div><div>${pickChips(list, selected)}</div>`;
  }).join("");
  return `
    <div style="background:rgba(255,255,255,0.03); border:1px solid rgba(255,255,255,0.08); border-radius:8px; padding:8px;">
      <div class="cl-muted" style="margin-bottom:4px;">Toca lo que te pusiste:</div>
      ${groups || `<div class="cl-muted">No te queda ropa limpia.</div>`}
      ${dirty.length ? `<details style="margin-top:4px;"><summary class="cl-muted">En la canasta (${dirty.length})</summary>${pickChips(dirty, selected)}</details>` : ""}
      <div class="cl-row" style="margin-top:6px;">
        <button class="btn small primary" id="btnClosetDressSave" style="font-size:12px;" ${selected.size ? "" : "disabled"}>Guardar${selected.size ? ` (${selected.size})` : ""}</button>
        <button class="btn small secondary" id="btnClosetDressCancel" style="font-size:12px;">Cancelar</button>
      </div>
    </div>`;
}

/**
 * Conecta los eventos de la sección de Ropa de hoy en Tracker Vital.
 */
export function wireTrackerVitalClosetWidget(root, onStateChanged) {
  const section = root.querySelector("#trackerVitalClosetSection");
  if (!section) return;
  const stop = (fn) => (e) => { e.stopPropagation(); fn(e); };

  section.querySelector("#btnOpenClosetModal")?.addEventListener("click", stop(() => openClosetModal(onStateChanged)));
  section.querySelector("#btnClosetStart")?.addEventListener("click", stop(() => openClosetModal(onStateChanged, "add")));
  section.querySelector("#btnClaudeClosetAi")?.addEventListener("click", stop(() => runClaudeHygieneAnalysis(section)));

  section.querySelector("#btnClosetWashAllQuick")?.addEventListener("click", stop(() => {
    const { items, log } = loadClosetState();
    const ids = items.filter(i => i.status === "sucia").map(i => i.id);
    saveClosetState(markItemsAsLaundry(ids, items, "wash"), log);
    notifyChanged(onStateChanged);
  }));

  section.querySelector("#btnClosetWearWork")?.addEventListener("click", e => {
    e.stopPropagation();
    const ids = String(e.currentTarget.getAttribute("data-ids") || "").split(",").filter(Boolean);
    const st = loadClosetState();
    const r = wearClothingItems(ids, st.items, st.log);
    saveClosetState(r.items, r.log);
    if (r.warnings.length) { try { sessionStorage.setItem("closetLastWarnings", JSON.stringify(r.warnings)); } catch (_e) {} }
    notifyChanged(onStateChanged);
  });

  section.querySelectorAll("[data-cl-unwear]").forEach(el => el.addEventListener("click", stop(() => {
    const { items, log } = loadClosetState();
    const r = unwearClothingItem(el.getAttribute("data-cl-unwear"), items, log);
    saveClosetState(r.items, r.log);
    notifyChanged(onStateChanged);
  })));

  const picker = section.querySelector("#closetDressPicker");
  const selected = new Set();
  const drawPicker = () => {
    const { items, log } = loadClosetState();
    const todayIds = new Set(log.filter(l => l.dateKey === getDayKey()).map(l => l.itemId));
    picker.innerHTML = renderDressPicker(items, todayIds, selected);
    picker.querySelectorAll("[data-cl-pick]").forEach(b => b.addEventListener("click", stop(() => {
      const id = b.getAttribute("data-cl-pick");
      if (selected.has(id)) selected.delete(id); else selected.add(id);
      drawPicker();
    })));
    picker.querySelector("#btnClosetDressCancel")?.addEventListener("click", stop(() => { selected.clear(); picker.style.display = "none"; }));
    picker.querySelector("#btnClosetDressSave")?.addEventListener("click", stop(() => {
      if (!selected.size) return;
      const st = loadClosetState();
      const r = wearClothingItems([...selected], st.items, st.log);
      saveClosetState(r.items, r.log);
      selected.clear();
      if (r.warnings.length) {
        try { sessionStorage.setItem("closetLastWarnings", JSON.stringify(r.warnings)); } catch (_e) {}
      }
      notifyChanged(onStateChanged);
    }));
  };
  section.querySelector("#btnClosetDressed")?.addEventListener("click", stop(() => {
    if (picker.style.display === "none") { picker.style.display = "block"; drawPicker(); }
    else picker.style.display = "none";
  }));

  // Avisos del último "Me vestí" (sobreviven al redibujado de la tarjeta)
  try {
    const w = JSON.parse(sessionStorage.getItem("closetLastWarnings") || "null");
    if (Array.isArray(w) && w.length) {
      sessionStorage.removeItem("closetLastWarnings");
      const fb = section.querySelector("#closetWidgetFeedback");
      if (fb) { fb.style.display = "block"; fb.style.color = "#f59e0b"; fb.innerHTML = w.map(esc).join("<br>"); }
    }
  } catch (_e) {}
}

/**
 * Consejo de Claude sobre la ropa de hoy (usa la API key de Chef AI).
 */
async function runClaudeHygieneAnalysis(root) {
  const feedback = root.querySelector("#closetWidgetFeedback");
  const show = (color, html) => { if (feedback) { feedback.style.display = "block"; feedback.style.color = color; feedback.innerHTML = html; } };
  show("#a7f3d0", "⏳ Consultando a Claude...");
  try {
    const { items, log } = loadClosetState();
    const settings = getChefAiSettings();
    const apiKey = settings.claudeApiKey || localStorage.getItem("memorycarl_claude_api_key");
    if (!apiKey) { show("#f87171", "⚠️ Configura tu API Key de Claude en la sección Chef AI (⚙️) para usar la IA."); return; }

    const todayKey = getDayKey();
    const hygiene = analyzeClosetHygiene(items, log, todayKey);
    const todayIds = new Set(log.filter(l => l.dateKey === todayKey).map(l => l.itemId));
    const worn = items.filter(i => todayIds.has(i.id)).map(i => i.name).join(", ");
    const clean = items.filter(i => i.status === "limpia" && !todayIds.has(i.id)).map(i => `${i.name} (${getCategory(i.category).short})`).join(", ");

    const systemPrompt = `Eres el asistente de ropa de MemoryCarl. El usuario tiene TDAH y poca ropa.
Sé breve (máximo 3 viñetas cortas), amable y práctico, sin juzgar.
- Sugiere qué ponerse de lo limpio.
- Avisa si conviene lavar pronto (según lo que queda limpio por tipo).`;
    const userPrompt = `Hoy (${todayKey}):
- Puesto hoy: ${worn || "nada registrado"}
- Limpio disponible: ${clean || "nada"}
- En la canasta: ${hygiene.dirtyCount}
- Avisos: ${[...hygiene.warnings, ...hygiene.suggestions].join(" / ") || "ninguno"}`;

    const response = await callClaude([{ role: "system", content: systemPrompt }, { role: "user", content: userPrompt }], apiKey, settings.claudeModel || "claude-haiku-4-5");
    show("#e0e7ff", `<div style="background:rgba(99,102,241,0.15); border:1px solid rgba(99,102,241,0.3); border-radius:8px; padding:8px; margin-top:6px; font-size:12px; line-height:1.4;">
        <div style="font-weight:bold; color:#a5b4fc; margin-bottom:4px;">🤖 Claude:</div>${esc(response).replace(/\n/g, "<br>")}</div>`);
  } catch (err) {
    show("#f87171", `⚠️ Error al consultar Claude: ${esc(err.message)}`);
  }
}

// =====================================================================================
// Mi clóset (pantalla completa)
// =====================================================================================

function cardHtml(item, photos, todayIds) {
  const cat = getCategory(item.category);
  const photo = photos[item.id]?.data;
  const col = getColor(item.color);
  const bg = photo ? `background-image:url('${photo}')` : col && !col.hex.startsWith("linear") ? `background:${col.hex}22` : "";
  let badge = "";
  if (todayIds.has(item.id) || item.status === "usada_hoy") badge = `<span class="cl-badge" style="color:#93c5fd;">puesta</span>`;
  else if (item.status === "sucia") badge = `<span class="cl-badge" style="color:#fca5a5;">🧺</span>`;
  return `<button type="button" class="cl-card ${item.status === "sucia" ? "dirty" : ""}" data-cl-open="${esc(item.id)}">
      <div class="cl-thumb" style="${bg}">${photo ? "" : cat.icon}</div>
      ${badge}
      <div class="cl-name">${colorDot(item.color)} ${esc(item.name)}</div>
    </button>`;
}

function inventoryHtml(items, log, filter, query) {
  const todayIds = new Set(log.filter(l => l.dateKey === getDayKey()).map(l => l.itemId));
  const photos = loadClosetPhotos();
  const q = String(query || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const list = items.filter(i => {
    if (filter === "clean" && (i.status !== "limpia" || todayIds.has(i.id))) return false;
    if (filter === "dirty" && i.status !== "sucia") return false;
    if (q) {
      const hay = `${i.name} ${getCategory(i.category).label} ${getColor(i.color)?.label || ""} ${i.note || ""}`.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  if (!items.length) {
    return `<div style="text-align:center; padding:24px 8px;">
      <div style="font-size:36px;">👕</div>
      <div style="margin:6px 0 10px;">Tu clóset está vacío.</div>
      <button class="btn primary" data-cl-goto="add">➕ Cargar mi ropa</button></div>`;
  }
  if (!list.length) return `<div class="cl-muted" style="text-align:center; padding:20px;">Nada coincide.</div>`;
  return CLOTHING_CATEGORIES.map(cat => {
    const inCat = list.filter(i => getCategory(i.category).id === cat.id);
    if (!inCat.length) return "";
    const all = items.filter(i => getCategory(i.category).id === cat.id);
    const cleanN = all.filter(i => i.status === "limpia" && !todayIds.has(i.id)).length;
    return `<div class="cl-sec">${cat.icon} ${esc(cat.short)} · ${all.length}${cat.defaultMaxUses > 0 || all.some(i => maxUsesOf(i) > 0) ? ` <span class="cl-muted">(${cleanN} limpia${cleanN === 1 ? "" : "s"})</span>` : ""}</div>
      <div class="cl-grid">${inCat.map(i => cardHtml(i, photos, todayIds)).join("")}</div>`;
  }).join("");
}

function categoryOptions(selected) {
  return CLOTHING_CATEGORIES.map(c => `<option value="${c.id}" ${c.id === selected ? "selected" : ""}>${c.icon} ${esc(c.label)}</option>`).join("");
}

function colorOptions(selected) {
  return `<option value="">Color…</option>` + CLOTHING_COLORS.map(c => `<option value="${c.id}" ${c.id === selected ? "selected" : ""}>${esc(c.label)}</option>`).join("");
}

function editHtml(item, log) {
  const cat = getCategory(item.category);
  const photo = loadClosetPhotos()[item.id]?.data;
  const todayWorn = log.some(l => l.itemId === item.id && l.dateKey === getDayKey());
  const last = item.lastWornAt ? new Date(item.lastWornAt).toLocaleDateString("es-PE", { day: "numeric", month: "short" }) : "nunca";
  return `
    <button class="btn small secondary" data-cl-back style="font-size:11px; margin-bottom:8px;">← Volver</button>
    <form id="closetEditForm" data-id="${esc(item.id)}">
      <div class="cl-row" style="align-items:flex-start; gap:10px;">
        <div style="width:110px; flex-shrink:0;">
          <div class="cl-thumb" style="border-radius:10px; ${photo ? `background-image:url('${photo}')` : ""}">${photo ? "" : cat.icon}</div>
          <label class="btn small secondary" style="display:block; text-align:center; margin-top:4px; font-size:11px; cursor:pointer;">📷 ${photo ? "Cambiar" : "Foto"}
            <input type="file" accept="image/*" capture="environment" id="closetEditPhoto" style="display:none;"></label>
          ${photo ? `<button type="button" class="btn small secondary" id="closetRemovePhoto" style="width:100%; margin-top:4px; font-size:11px;">Quitar foto</button>` : ""}
        </div>
        <div style="flex:1; min-width:0;">
          <label class="cl-field" style="margin-top:0;">Nombre</label>
          <input class="input" id="clEditName" value="${esc(item.name)}" required style="width:100%;">
          <label class="cl-field">Tipo</label>
          <select class="input" id="clEditCategory" style="width:100%;">${categoryOptions(cat.id)}</select>
          <label class="cl-field">Color</label>
          <select class="input" id="clEditColor" style="width:100%;">${colorOptions(item.color)}</select>
        </div>
      </div>
      <label style="display:flex; align-items:center; gap:6px; font-size:12px; margin-top:10px; cursor:pointer;">
        <input type="checkbox" id="clEditWork" ${item.work ? "checked" : ""}> 💼 Es para el trabajo
      </label>
      <label class="cl-field">Usos antes de lavar <span class="cl-muted">(0 = no se lava; vacío = ${cat.defaultMaxUses})</span></label>
      <input class="input" id="clEditMaxUses" type="number" min="0" max="30" value="${item.maxUses ?? ""}" placeholder="${cat.defaultMaxUses}" style="width:100px;">
      <label class="cl-field">Nota</label>
      <input class="input" id="clEditNote" value="${esc(item.note || "")}" placeholder="Ej. de la boda, talla M, regalo de…" style="width:100%;">
      <div class="cl-muted" style="margin-top:8px;">Usada ${item.usageCount || 0} veces · lavada ${item.washCount || 0} · última vez: ${esc(last)}</div>
      <div class="cl-row" style="flex-wrap:wrap; margin-top:10px;">
        <button type="submit" class="btn small primary">Guardar</button>
        ${todayWorn ? "" : `<button type="button" class="btn small secondary" data-cl-act="wear">👕 Me la puse hoy</button>`}
        ${item.status === "sucia"
          ? `<button type="button" class="btn small secondary" data-cl-act="wash">✨ Ya está lavada</button>`
          : `<button type="button" class="btn small secondary" data-cl-act="dirty">🧺 A la canasta</button>`}
        <button type="button" class="btn small" data-cl-act="delete" style="background:#ef4444; color:white; border:none; margin-left:auto;">🗑️ Borrar</button>
      </div>
      <div id="closetEditMsg" class="cl-muted" style="margin-top:6px;"></div>
    </form>`;
}

function addHtml(drafts, aiAvailable, busyMsg) {
  const rows = drafts.map((d, idx) => `
    <div class="cl-draft">
      ${d.photo ? `<span class="cl-thumb" style="width:30px; height:30px; border-radius:6px; font-size:0; background-image:url('${d.photo}')"></span>` : `<span style="width:30px; text-align:center;">${getCategory(d.category).icon}</span>`}
      <input class="input" data-cl-dname="${idx}" value="${esc(d.name)}" style="flex:1; min-width:0;">
      <select class="input" data-cl-dcat="${idx}" style="width:92px;">${categoryOptions(d.category)}</select>
      <select class="input" data-cl-dcol="${idx}" style="width:80px;">${colorOptions(d.color)}</select>
      <button type="button" class="btn small secondary" data-cl-drm="${idx}" style="padding:2px 6px;">✕</button>
    </div>`).join("");
  return `
    <div class="cl-muted" style="margin-bottom:6px;">Escribe lo que tienes, separado por comas o en líneas. Ejemplo: <em>3 bóxers negros, 2 polos blancos, jean azul, zapatillas blancas</em>.</div>
    <textarea class="input" id="closetAddText" rows="3" style="width:100%; font-size:13px;" placeholder="3 polos negros, jean azul, casaca verde…"></textarea>
    <div class="cl-row" style="margin-top:6px; flex-wrap:wrap;">
      <button type="button" class="btn small primary" id="closetParseBtn">➕ Añadir a la lista</button>
      <label class="btn small secondary" style="cursor:pointer; font-size:12px; ${aiAvailable ? "" : "opacity:.6;"}" title="${aiAvailable ? "Gemini reconoce las prendas de la foto" : "Necesitas la API key de Gemini en Ajustes"}">📷 Desde una foto
        <input type="file" accept="image/*" capture="environment" id="closetAddPhoto" style="display:none;"></label>
    </div>
    ${busyMsg ? `<div class="cl-muted" style="margin-top:6px;">${esc(busyMsg)}</div>` : ""}
    ${drafts.length ? `
      <div class="cl-sec" style="margin-top:12px;">Por guardar (${drafts.length})</div>
      ${rows}
      <button type="button" class="btn primary" id="closetSaveDrafts" style="width:100%; margin-top:6px;">Guardar ${drafts.length} prenda${drafts.length === 1 ? "" : "s"} en mi clóset</button>` : ""}
  `;
}

function workHtml(items, log) {
  const cfg = loadWorkConfig();
  const plan = planWorkRotation(items, log, { config: cfg });
  const todayKey = getDayKey();
  const order = [1, 2, 3, 4, 5, 6, 0];
  const dayChips = order.map(d => `<button type="button" class="cl-chip ${cfg.days.includes(d) ? "on" : ""}" data-cl-wday="${d}">${WEEKDAY_SHORT[d]}</button>`).join("");
  const candidates = items.filter(i => i.work || (maxUsesOf(i) > 0 && !["boxer", "calcetines", "pijama"].includes(getCategory(i.category).id)));
  const itemChips = CLOTHING_CATEGORIES.map(cat => {
    const list = candidates.filter(i => getCategory(i.category).id === cat.id);
    if (!list.length) return "";
    return `<div class="cl-muted" style="margin:4px 0 2px;">${cat.icon} ${esc(cat.short)}</div>
      <div>${list.map(i => `<button type="button" class="cl-chip ${i.work ? "on" : ""}" data-cl-work="${esc(i.id)}">${colorDot(i.color)} ${esc(i.name)}${i.work ? ` <span class="cl-muted">· ${maxUsesOf(i)} uso${maxUsesOf(i) === 1 ? "" : "s"}</span>` : ""}</button>`).join("")}</div>`;
  }).join("");

  let planHtml = "";
  if (!plan.hasWork) {
    planHtml = `<div class="cl-muted" style="padding:10px 0;">Marca arriba la ropa que usas para el trabajo y aquí verás qué ponerte cada día y cuándo lavar.</div>`;
  } else if (!plan.days.length) {
    planHtml = `<div class="cl-muted" style="padding:10px 0;">Elige tus días de trabajo.</div>`;
  } else {
    const washBy = new Map(plan.washes.map(w => [w.dateKey, w]));
    const rows = [];
    for (const d of plan.days) {
      const label = `${WEEKDAY_SHORT[d.weekday]} ${Number(d.dateKey.slice(8))}${d.dateKey === todayKey ? " (hoy)" : ""}`;
      const outfit = d.outfit.map(i => `${getCategory(i.category).icon} ${esc(i.name)}`).join("<br>");
      const short = d.short.length ? `<div style="color:#f87171;">⚠️ Falta ${d.short.map(c => esc(getCategory(c).short.toLowerCase())).join(", ")} limpio</div>` : "";
      rows.push(`<tr><td style="padding:6px 6px 6px 0; vertical-align:top; white-space:nowrap; font-weight:600;">${label}</td><td style="padding:6px 0; vertical-align:top;">${outfit}${short}</td></tr>`);
      // Lavadas que caen en la noche de este día o en un día libre antes del siguiente
      for (const w of plan.washes) {
        const next = plan.days[plan.days.indexOf(d) + 1];
        if (w.dateKey >= d.dateKey && (!next || w.dateKey < next.dateKey)) {
          rows.push(`<tr><td></td><td style="padding:2px 0 6px; color:#fbbf24;">🧺 Lavar ${w.dateKey === d.dateKey ? "esa noche" : `el ${WEEKDAY_SHORT[new Date(w.dateKey + "T12:00:00").getDay()].toLowerCase()} en la noche`}: ${w.items.map(i => esc(i.name)).join(", ")}</td></tr>`);
          washBy.delete(w.dateKey);
        }
      }
    }
    for (const w of washBy.values()) {
      rows.unshift(`<tr><td></td><td style="padding:2px 0 6px; color:#fbbf24;">🧺 Lavar ${esc(dayLabel(w.dateKey, todayKey))} en la noche: ${w.items.map(i => esc(i.name)).join(", ")}</td></tr>`);
    }
    planHtml = `<table style="width:100%; border-collapse:collapse; font-size:12px;">${rows.join("")}</table>
      <div class="cl-muted" style="margin-top:6px;">El plan se rehace solo con lo que marcas en «Me vestí» y «Lavé». Cuántas veces aguanta cada prenda se cambia en su ficha («Usos antes de lavar»).</div>`;
  }

  return `
    <div class="cl-sec">Días de trabajo</div>
    <div>${dayChips}</div>
    <div class="cl-row" style="margin:6px 0 10px;">
      <span class="cl-muted">Lo lavado se seca en</span>
      <select class="input" id="closetDryNights" style="font-size:12px; padding:3px;">
        ${[1, 2].map(n => `<option value="${n}" ${Number(cfg.dryNights) === n ? "selected" : ""}>${n} noche${n === 1 ? "" : "s"}</option>`).join("")}
      </select>
    </div>
    <div class="cl-sec">Tu ropa de trabajo <span class="cl-muted">(toca para marcar)</span></div>
    ${itemChips || `<div class="cl-muted">Primero agrega tu ropa.</div>`}
    <div class="cl-sec" style="margin-top:12px;">Plan de los próximos días</div>
    ${planHtml}`;
}

function laundryHtml(items, selected) {
  const dirty = items.filter(i => i.status === "sucia");
  if (!dirty.length) return `<div class="cl-muted" style="text-align:center; padding:20px;">La canasta está vacía. ✨</div>`;
  return `
    <div class="cl-muted" style="margin-bottom:6px;">Toca las que lavaste, o marca todo de una vez.</div>
    <div>${dirty.map(i => `<button type="button" class="cl-chip ${selected.has(i.id) ? "on" : ""}" data-cl-lpick="${esc(i.id)}">${itemLabel(i)}</button>`).join("")}</div>
    <div class="cl-row" style="margin-top:8px;">
      <button type="button" class="btn small primary" id="closetWashAll">✨ Lavé todo (${dirty.length})</button>
      <button type="button" class="btn small secondary" id="closetWashSel" ${selected.size ? "" : "disabled"}>Lavé las marcadas${selected.size ? ` (${selected.size})` : ""}</button>
    </div>`;
}

function historyHtml(items, log) {
  const byDay = new Map();
  for (const l of [...log].reverse()) {
    if (!byDay.has(l.dateKey)) byDay.set(l.dateKey, []);
    byDay.get(l.dateKey).push(l);
    if (byDay.size > 30) break;
  }
  if (!byDay.size) return `<div class="cl-muted" style="text-align:center; padding:20px;">Sin historial todavía.</div>`;
  return [...byDay.entries()].slice(0, 30).map(([day, list]) => {
    const label = new Date(`${day}T12:00:00`).toLocaleDateString("es-PE", { weekday: "short", day: "numeric", month: "short" });
    const names = list.map(l => {
      const it = items.find(i => i.id === l.itemId);
      return it ? itemLabel(it) : `${getCategory(l.category).icon} (borrada)`;
    });
    return `<div style="font-size:12px; padding:6px 0; border-bottom:1px solid rgba(255,255,255,0.05);"><strong>${esc(label)}</strong> · ${names.join(", ")}</div>`;
  }).join("");
}

/**
 * Abre Mi clóset.
 * @param {Function} onStateChanged
 * @param {"inventory"|"add"|"laundry"|"history"} [startTab]
 */
export function openClosetModal(onStateChanged, startTab = "inventory") {
  ensureStyles();
  document.getElementById("closetManagerModal")?.remove();

  const modal = document.createElement("div");
  modal.id = "closetManagerModal";
  modal.className = "modal active";
  modal.style.cssText = "position:fixed; inset:0; background:rgba(0,0,0,0.7); z-index:99999; display:flex; align-items:center; justify-content:center; padding:10px;";
  document.body.appendChild(modal);

  let tab = startTab;
  let filter = "all";
  let query = "";
  let editingId = null;
  let drafts = [];
  let busyMsg = "";
  const laundrySel = new Set();
  let aiAvailable = false;
  import("./closetAi.js").then(m => { aiAvailable = m.isClosetAiAvailable(); if (tab === "add") render(); }).catch(() => {});

  const changed = () => notifyChanged(onStateChanged);
  const close = () => modal.remove();
  modal.addEventListener("click", e => { if (e.target === modal) close(); });

  const render = () => {
    const { items, log } = loadClosetState();
    const sum = summarizeCloset(items, log);
    const editing = editingId ? items.find(i => i.id === editingId) : null;
    if (editingId && !editing) editingId = null;

    let body = "";
    if (editing) body = editHtml(editing, log);
    else if (tab === "add") body = addHtml(drafts, aiAvailable, busyMsg);
    else if (tab === "laundry") body = laundryHtml(items, laundrySel);
    else if (tab === "history") body = historyHtml(items, log);
    else if (tab === "work") body = workHtml(items, log);
    else {
      body = items.length ? `
        <input class="input" id="closetSearch" placeholder="Buscar: negro, jean, casaca…" value="${esc(query)}" style="width:100%; margin-bottom:6px;">
        <div style="margin-bottom:8px;">
          ${[["all", "Todas"], ["clean", "✨ Limpias"], ["dirty", "🧺 Canasta"]].map(([id, l]) => `<button type="button" class="cl-chip ${filter === id ? "on" : ""}" data-cl-filter="${id}">${l}</button>`).join("")}
        </div>` : "";
      body += `<div id="closetGrid">${inventoryHtml(items, log, filter, query)}</div>`;
    }

    const tabBtn = (id, label) => `<button class="btn small ${tab === id && !editing ? "primary" : "secondary"}" data-cl-tab="${id}">${label}</button>`;
    modal.innerHTML = `
      <div style="background:var(--card-bg-dark, #0f172a); color:var(--text-color, #f8fafc); border:1px solid rgba(255,255,255,0.15); border-radius:12px; width:100%; max-width:560px; max-height:94vh; display:flex; flex-direction:column; box-shadow:0 10px 25px rgba(0,0,0,0.5);">
        <div style="padding:14px 14px 0;">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
            <div style="font-weight:bold; font-size:16px;">👔 Mi clóset</div>
            <button class="iconBtn" id="btnCloseClosetModal" style="font-size:16px;">✕</button>
          </div>
          <div class="cl-muted" style="margin-bottom:10px;">${items.length ? `Tienes <strong>${sum.total}</strong> prendas · ✨ ${sum.clean} limpias · 👕 ${sum.wearing} puestas · 🧺 ${sum.dirty} en la canasta` : "Carga tu ropa una vez y aquí verás todo lo que tienes."}</div>
          <div class="cl-tabs">
            ${tabBtn("inventory", "👕 Mi ropa")}
            ${tabBtn("add", "➕ Agregar")}
            ${tabBtn("laundry", `🧺 Canasta${sum.dirty ? ` (${sum.dirty})` : ""}`)}
            ${tabBtn("work", "💼 Trabajo")}
            ${tabBtn("history", "📜 Historial")}
          </div>
        </div>
        <div style="padding:0 14px 14px; overflow-y:auto; flex:1;">${body}</div>
      </div>`;
    wire(items, log);
  };

  const wireGrid = () => {
    modal.querySelectorAll("[data-cl-open]").forEach(b => b.onclick = () => { editingId = b.getAttribute("data-cl-open"); render(); });
    modal.querySelectorAll("[data-cl-goto]").forEach(b => b.onclick = () => { tab = b.getAttribute("data-cl-goto"); render(); });
  };

  const wire = (items, log) => {
    modal.querySelector("#btnCloseClosetModal").onclick = close;
    modal.querySelectorAll("[data-cl-tab]").forEach(b => b.onclick = () => { tab = b.getAttribute("data-cl-tab"); editingId = null; render(); });
    modal.querySelectorAll("[data-cl-filter]").forEach(b => b.onclick = () => { filter = b.getAttribute("data-cl-filter"); render(); });
    wireGrid();

    const search = modal.querySelector("#closetSearch");
    if (search) {
      search.oninput = () => {
        query = search.value;
        const st = loadClosetState();
        modal.querySelector("#closetGrid").innerHTML = inventoryHtml(st.items, st.log, filter, query);
        wireGrid();
      };
    }

    // ---- Ficha de una prenda ----
    const form = modal.querySelector("#closetEditForm");
    if (form) {
      const id = form.getAttribute("data-id");
      modal.querySelector("[data-cl-back]").onclick = () => { editingId = null; render(); };
      form.onsubmit = (e) => {
        e.preventDefault();
        const st = loadClosetState();
        const updated = updateClothingItem(id, {
          name: form.querySelector("#clEditName").value,
          category: form.querySelector("#clEditCategory").value,
          color: form.querySelector("#clEditColor").value,
          maxUses: form.querySelector("#clEditMaxUses").value,
          note: form.querySelector("#clEditNote").value,
          work: form.querySelector("#clEditWork").checked
        }, st.items);
        saveClosetState(updated, st.log);
        editingId = null;
        render();
        changed();
      };
      form.querySelectorAll("[data-cl-act]").forEach(b => b.onclick = () => {
        const act = b.getAttribute("data-cl-act");
        const st = loadClosetState();
        if (act === "wear") {
          const r = wearClothingItems([id], st.items, st.log);
          saveClosetState(r.items, r.log);
        } else if (act === "wash" || act === "dirty") {
          saveClosetState(markItemsAsLaundry([id], st.items, act === "wash" ? "wash" : "sucia"), st.log);
        } else if (act === "delete") {
          if (!confirm("¿Borrar esta prenda de tu clóset?")) return;
          saveClosetState(deleteClothingItem(id, st.items), st.log);
          editingId = null;
        }
        render();
        changed();
      });
      const photoIn = form.querySelector("#closetEditPhoto");
      if (photoIn) photoIn.onchange = async () => {
        const file = photoIn.files?.[0];
        if (!file) return;
        const msg = form.querySelector("#closetEditMsg");
        try {
          const { fileToJpegDataUrl } = await import("./closetAi.js");
          setItemPhoto(id, await fileToJpegDataUrl(file, 360, 0.7));
          const st = loadClosetState();
          saveClosetState(updateClothingItem(id, {}, st.items), null);
          render();
          changed();
        } catch (err) {
          if (msg) msg.textContent = `⚠️ ${err.message}`;
        }
      };
      const rmPhoto = form.querySelector("#closetRemovePhoto");
      if (rmPhoto) rmPhoto.onclick = () => { setItemPhoto(id, null); render(); changed(); };
    }

    // ---- Agregar ----
    const syncDrafts = () => {
      modal.querySelectorAll("[data-cl-dname]").forEach(el => { drafts[+el.getAttribute("data-cl-dname")].name = el.value; });
      modal.querySelectorAll("[data-cl-dcat]").forEach(el => { drafts[+el.getAttribute("data-cl-dcat")].category = el.value; });
      modal.querySelectorAll("[data-cl-dcol]").forEach(el => { drafts[+el.getAttribute("data-cl-dcol")].color = el.value; });
    };
    const parseBtn = modal.querySelector("#closetParseBtn");
    if (parseBtn) {
      const ta = modal.querySelector("#closetAddText");
      parseBtn.onclick = () => {
        syncDrafts();
        const found = parseClothingList(ta.value);
        if (!found.length) { ta.focus(); return; }
        drafts = [...drafts, ...found];
        busyMsg = "";
        render();
      };
      ta.onkeydown = (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) parseBtn.click(); };
    }
    modal.querySelectorAll("[data-cl-drm]").forEach(b => b.onclick = () => { syncDrafts(); drafts.splice(+b.getAttribute("data-cl-drm"), 1); render(); });
    const addPhoto = modal.querySelector("#closetAddPhoto");
    if (addPhoto) addPhoto.onchange = async () => {
      const file = addPhoto.files?.[0];
      if (!file) return;
      syncDrafts();
      busyMsg = "⏳ Mirando la foto…";
      render();
      try {
        const ai = await import("./closetAi.js");
        const big = await ai.fileToJpegDataUrl(file, 1024, 0.8);
        const found = await ai.detectClothesInPhoto(big);
        if (!found.length) busyMsg = "No reconocí ropa en esa foto. Prueba con más luz o escríbela.";
        else {
          busyMsg = `Encontré ${found.length} prenda${found.length === 1 ? "" : "s"}. Revisa y guarda.`;
          // Si la foto es de una sola prenda, queda como su foto
          const thumb = found.length === 1 ? await ai.fileToJpegDataUrl(file, 360, 0.7) : null;
          drafts = [...drafts, ...found.map(f => ({ ...f, photo: thumb }))];
        }
      } catch (err) {
        busyMsg = `⚠️ ${err.message}`;
      }
      render();
    };
    const saveDrafts = modal.querySelector("#closetSaveDrafts");
    if (saveDrafts) saveDrafts.onclick = () => {
      syncDrafts();
      const st = loadClosetState();
      const r = addClothingItems(drafts, st.items);
      r.added.forEach((it, idx) => {
        const src = drafts.filter(d => String(d.name || "").trim())[idx];
        if (src?.photo) setItemPhoto(it.id, src.photo);
      });
      saveClosetState(r.items, st.log);
      drafts = [];
      busyMsg = "";
      tab = "inventory";
      render();
      changed();
    };

    // ---- Trabajo ----
    modal.querySelectorAll("[data-cl-wday]").forEach(b => b.onclick = () => {
      const d = Number(b.getAttribute("data-cl-wday"));
      const cfg = loadWorkConfig();
      const days = cfg.days.includes(d) ? cfg.days.filter(x => x !== d) : [...cfg.days, d];
      saveWorkConfig({ ...cfg, days });
      render();
      changed();
    });
    const dry = modal.querySelector("#closetDryNights");
    if (dry) dry.onchange = () => { saveWorkConfig({ ...loadWorkConfig(), dryNights: Number(dry.value) }); render(); changed(); };
    modal.querySelectorAll("[data-cl-work]").forEach(b => b.onclick = () => {
      const id = b.getAttribute("data-cl-work");
      const st = loadClosetState();
      const it = st.items.find(i => i.id === id);
      saveClosetState(updateClothingItem(id, { work: !it?.work }, st.items), st.log);
      render();
      changed();
    });

    // ---- Canasta ----
    modal.querySelectorAll("[data-cl-lpick]").forEach(b => b.onclick = () => {
      const id = b.getAttribute("data-cl-lpick");
      if (laundrySel.has(id)) laundrySel.delete(id); else laundrySel.add(id);
      render();
    });
    const washAll = modal.querySelector("#closetWashAll");
    if (washAll) washAll.onclick = () => {
      const st = loadClosetState();
      saveClosetState(markItemsAsLaundry(st.items.filter(i => i.status === "sucia").map(i => i.id), st.items, "wash"), st.log);
      laundrySel.clear();
      render();
      changed();
    };
    const washSel = modal.querySelector("#closetWashSel");
    if (washSel) washSel.onclick = () => {
      if (!laundrySel.size) return;
      const st = loadClosetState();
      saveClosetState(markItemsAsLaundry([...laundrySel], st.items, "wash"), st.log);
      laundrySel.clear();
      render();
      changed();
    };
  };

  render();
}
