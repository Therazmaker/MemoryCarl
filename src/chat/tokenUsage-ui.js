/**
 * tokenUsage-ui.js — 🔢 La línea de tokens y costo debajo de cada respuesta de Carl, y el
 * resumen "Tokens de hoy" en ⚙︎ Ajustes.
 */

import { USAGE_KINDS, dayUsage, lastDaysUsage, fmtTokens, fmtUsd, shortModel, inputTotal } from "../services/tokenUsage.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const DAYS = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];

const costTxt = (u) => (u.priced === false && !u.usd ? "" : ` · <b>${fmtUsd(u.usd)}</b>`);

/** Debajo de una respuesta: "🔢 6.4k entrada · 3.6k caché · 210 salida · $0.012 · 2 llamadas ▾". */
export function renderUsageLine(msg) {
  const u = msg?.usage;
  if (!u || !u.calls) return "";
  const chatParts = (u.parts || []).filter((p) => p.kind === "chat");
  const searches = Math.max(0, chatParts.reduce((s, p) => s + p.calls, 0) - 1);
  return `
    <details class="ncTk">
      <summary>🔢 <b>${fmtTokens(inputTotal(u))}</b> entrada${u.cacheRead ? ` · <span class="ncTkCa">${fmtTokens(u.cacheRead)} caché</span>` : ""} · <b>${fmtTokens(u.output)}</b> salida${costTxt(u)} · ${u.calls} llamada${u.calls === 1 ? "" : "s"}</summary>
      <div class="ncTkBox">
        ${(u.parts || []).map((p) => {
          const k = USAGE_KINDS[p.kind] || USAGE_KINDS.otro;
          const label = p.kind === "chat" ? "🧠 Carl" : `${k.icon} ${k.label}`;
          return `
          <div class="ncTkRow"><span>${label} · ${esc(shortModel(p.model))}${p.calls > 1 ? ` ×${p.calls}` : ""}</span><span>${fmtTokens(inputTotal(p))} → ${fmtTokens(p.output)}${p.usd ? ` · ${fmtUsd(p.usd)}` : ""}</span></div>
          <div class="ncTkRow ncTkSub"><span>nuevo / caché leído / caché escrito</span><span>${fmtTokens(p.input)} / ${fmtTokens(p.cacheRead)} / ${fmtTokens(p.cacheWrite)}</span></div>`;
        }).join("")}
        <div class="ncTkRow"><span>🔎 Búsquedas en tu memoria</span><span>${searches}</span></div>
      </div>
    </details>`;
}

/** ⚙︎ Ajustes → 🔢 Tokens de hoy. */
export function renderUsageSettings() {
  let today, week;
  try { today = dayUsage(); week = lastDaysUsage(7); } catch (_e) { return ""; }
  const inTot = inputTotal(today);
  const cachePct = inTot ? Math.round((today.cacheRead / inTot) * 100) : 0;
  const weekIn = week.reduce((s, d) => s + inputTotal(d), 0);
  const weekUsd = week.reduce((s, d) => s + d.usd, 0);
  const max = Math.max(1e-9, ...week.map((d) => d.usd || inputTotal(d) / 1e6));
  const rows = Object.entries(USAGE_KINDS).map(([k, meta]) => {
    const a = today.kinds?.[k];
    if (!a && k === "otro") return "";
    return `<div class="ncTkRow"><span>${meta.icon} ${esc(meta.label)} · ${a?.calls || 0}</span><span>${a ? `${fmtTokens(inputTotal(a))} → ${fmtTokens(a.output)} · ${fmtUsd(a.usd)}` : "—"}</span></div>`;
  }).join("");
  return `
    <div class="ncSettingsSection ncTkSettings">
      <div class="ncSettingsSectionTitle">🔢 Tokens de hoy</div>
      <div class="ncTkCard">
        <div class="ncTkHead"><span>Hoy · ${today.calls} llamada${today.calls === 1 ? "" : "s"}</span><span class="ncTkMut">7 días: ${fmtTokens(weekIn)} · ${fmtUsd(weekUsd)}</span></div>
        <div class="ncTkBig">${fmtUsd(today.usd)} <small>· ${fmtTokens(inTot)} entrada · ${fmtTokens(today.output)} salida</small></div>
        <div class="ncTkBar"><i style="width:${cachePct}%;background:#34d399"></i><i style="width:${100 - cachePct}%;background:#7c5cff"></i></div>
        <div class="ncTkLg"><span><i style="background:#34d399"></i>caché ${fmtTokens(today.cacheRead)}</span><span><i style="background:#7c5cff"></i>nuevo ${fmtTokens(today.input + today.cacheWrite)}</span></div>
      </div>
      <div class="ncTkCard">
        <div class="ncTkHead"><span>En qué se fue</span><span class="ncTkMut">entrada → salida · costo</span></div>
        ${rows}
      </div>
      <div class="ncTkCard">
        <div class="ncTkHead"><span>Últimos 7 días</span><span class="ncTkMut">costo por día</span></div>
        <div class="ncTkWeek">${week.map((d, i) => {
          const v = d.usd || inputTotal(d) / 1e6;
          return `<i class="${i === week.length - 1 ? "hoy" : ""}" style="height:${v ? Math.max(6, Math.round((v / max) * 100)) : 3}%" title="${esc(d.date)}: ${fmtUsd(d.usd)} · ${fmtTokens(inputTotal(d))} entrada"></i>`;
        }).join("")}</div>
        <div class="ncTkDays">${week.map((d, i) => `<span>${i === week.length - 1 ? "hoy" : DAYS[new Date(`${d.date}T12:00:00`).getDay()]}</span>`).join("")}</div>
      </div>
      <div class="ncSettingsSectionDesc">Son los números exactos que devuelve la API en cada respuesta; el costo usa los precios de Anthropic por modelo (Gemini y Ollama cuentan tokens, sin costo). Se guarda solo en este teléfono.</div>
    </div>`;
}

export const TOKEN_USAGE_CSS = `
  .ncTk { margin: 4px 0 2px; font-size: 11px; color: #cbd5e1; }
  .ncTk summary { display: inline-flex; flex-wrap: wrap; gap: 4px; align-items: center; list-style: none; cursor: pointer; padding: 3px 9px; border-radius: 999px; background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.1); }
  .ncTk summary::-webkit-details-marker { display: none; }
  .ncTk summary::after { content: "▾"; opacity: .6; }
  .ncTk[open] summary::after { content: "▴"; }
  .ncTk b { color: #fff; font-weight: 700; }
  .ncTkCa { color: #6ee7b7; }
  .ncTkBox, .ncTkCard { background: rgba(255,255,255,.035); border: 1px solid rgba(255,255,255,.08); border-radius: 12px; padding: 8px 10px; margin-top: 6px; font-size: 12px; }
  .ncTkRow { display: flex; justify-content: space-between; gap: 10px; padding: 4px 0; border-top: 1px solid rgba(255,255,255,.06); }
  .ncTkRow:first-child, .ncTkHead + .ncTkRow { border-top: none; }
  .ncTkRow span:last-child { font-variant-numeric: tabular-nums; white-space: nowrap; }
  .ncTkSub { opacity: .55; font-size: 11px; border-top: none; padding-top: 0; }
  .ncTkHead { display: flex; justify-content: space-between; font-weight: 700; font-size: 12px; opacity: .85; margin-bottom: 4px; }
  .ncTkMut { opacity: .6; font-weight: 400; font-size: 11px; }
  .ncTkBig { font-size: 22px; font-weight: 800; }
  .ncTkBig small { font-size: 12px; font-weight: 500; opacity: .65; }
  .ncTkBar { height: 7px; border-radius: 9px; background: rgba(255,255,255,.08); overflow: hidden; display: flex; margin: 8px 0 6px; }
  .ncTkBar i { display: block; height: 100%; }
  .ncTkLg { display: flex; gap: 12px; font-size: 11px; opacity: .8; }
  .ncTkLg i { display: inline-block; width: 8px; height: 8px; border-radius: 2px; margin-right: 4px; }
  .ncTkWeek { display: flex; gap: 6px; align-items: flex-end; height: 56px; margin-top: 4px; }
  .ncTkWeek i { flex: 1; background: #7c5cff; border-radius: 3px; }
  .ncTkWeek i.hoy { background: #a78bfa; }
  .ncTkDays { display: flex; gap: 6px; font-size: 10.5px; opacity: .55; margin-top: 3px; }
  .ncTkDays span { flex: 1; text-align: center; }
`;
