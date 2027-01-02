/**
 * whatAsk.js — «🍥 ¿Qué anime?»: la pregunta opcional de los 🎯 Trackers
 * La usan la bitácora de Mi Día y la pestaña Trackers. Nunca es un modal y siempre se puede ignorar.
 */

import { MEDIA, setWhat, skipWhat, setAskWhat } from "./mediaEngine.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** x = { e, kind, chips, title? }; editing = corregir una de antes (sin «ahora no») */
export function whatAskHtml(x, editing = false) {
  const m = MEDIA[x.kind], id = `data-id="${esc(x.e.id)}"`;
  return `<form class="tkAsk" data-tk-ask ${id}>
    <div class="tkAskT"><b>${m.emoji} ${esc(m.ask)}</b>${editing ? "" : "<small>Opcional</small>"}</div>
    ${x.chips.length ? `<div class="tkChips">${x.chips.map((c) => `<button type="button" data-tk-what="${esc(c)}" aria-pressed="${c === x.title}">${esc(c)}</button>`).join("")}</div>` : ""}
    <div class="tkAskIn"><input id="tkWhat" maxlength="60" autocomplete="off" enterkeyhint="done" aria-label="${esc(m.ask)}" placeholder="${esc(m.hint)}" value="${esc(editing ? x.title : "")}"><button type="submit">Guardar</button></div>
    ${editing ? "" : `<div class="tkAskNo"><button type="button" data-tk-skip>Ahora no</button><button type="button" data-tk-never>No preguntar más</button></div>`}
  </form>`;
}

/** save(fn(d, now)) guarda la agenda y redibuja. */
export function wireWhatAsk(box, { save, toast, done }) {
  const idOf = (el) => el.closest("[data-tk-ask]")?.dataset.id;
  const put = (id, what) => {
    done?.();
    save((d, now) => setWhat(d, id, what, now));
    toast?.(`🎯 Anotado: ${what}`);
  };
  box.addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-tk-what],[data-tk-skip],[data-tk-never]");
    const id = b && idOf(b);
    if (!id) return;
    if (b.dataset.tkWhat !== undefined) return put(id, b.dataset.tkWhat);
    if (b.dataset.tkNever !== undefined) {
      save((d, now) => setAskWhat(d, false, now));
      toast?.("Listo, no pregunto más. Lo vuelves a activar en Trackers");
    } else save((d, now) => skipWhat(d, id, now));
  });
  box.addEventListener("submit", (ev) => {
    const id = ev.target.matches("[data-tk-ask]") && ev.target.dataset.id;
    if (!id) return;
    ev.preventDefault();
    const v = ev.target.querySelector("#tkWhat").value.trim();
    if (v) put(id, v);
  });
}

/** Guarda lo que estás escribiendo antes de redibujar; devuelve cómo reponerlo. */
export function keepWhatInput() {
  const el = document.querySelector("#tkWhat"), id = el?.closest("[data-tk-ask]")?.dataset.id;
  const was = el && { v: el.value, focus: document.activeElement === el };
  return () => {
    const now = was && document.querySelector("#tkWhat");
    if (!now || now.closest("[data-tk-ask]").dataset.id !== id) return;
    now.value = was.v;
    if (was.focus) { now.focus({ preventScroll: true }); now.setSelectionRange(was.v.length, was.v.length); }
  };
}
