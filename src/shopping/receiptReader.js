/**
 * receiptReader.js — Lee una boleta o lista larga pegada, un renglón por producto (lógica pura)
 * MemoryCarl · Compras
 *
 *   Fideos tornillo 250g (x2) - S/ 1.80
 *   Leche entera 1L - S/ 4.90
 *   TOTAL: S/ 6.70
 *
 * Los números salen de lo escrito, sin IA: así una lista de 40 cosas no depende de que la IA
 * conteste completa. El TOTAL no es un producto: sirve para saber si el precio de «(x2)» es el
 * del renglón entero o el de cada uno, y para avisar si algo no cuadra.
 */

import { normalizeSize, takePieces } from "./productVersions.js?v=2152";

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const PRICE_RE = /[\s\-–—:=.]*(?:s\/\.?|soles|pen)\s*(\d{1,3}(?:[,.]\d{3})+[.,]\d{1,2}|\d+(?:[.,]\d{1,2})?)\s*(c\/u|cada un[oa])?\s*$/i;
// «LECHE 4.90» o «Pan 3 soles»: sin «S/» solo vale cuando ya se sabe que es una boleta
const BARE_RE = /[\s\-–—:=.]*\s(\d+[.,]\d{2}|\d+(?:[.,]\d{1,2})?(?=\s*sol))\s*(?:sol(?:es)?)?()\s*$/i;
const TOTAL_RE = /^(?:monto\s+|importe\s+)?total\b/i;
// Renglones de una boleta que no son productos
const NOISE_RE = /^(?:sub\s*-?\s*total|igv|op\.?\s+(?:gravada|exonerada|inafecta)|vuelto|efectivo|tarjeta|visa|yape|plin|redondeo|descuento)\b/i;
const SIZE_RE = /(?:^|\s)(?:(\d+)\s*x\s*)?(\d+(?:[.,]\d+)?)\s*(kg|kgs|kilos?|g|grs?|gramos|ml|l|lts?|litros?)\.?(?=\s|$|\()/i;

/** Quita lo que se cuela al copiar de otro chat: ``` y las citas tipo [cite: 1, 2]. */
export function cleanPasted(text = "") {
  return String(text || "")
    .replace(/\r/g, "")
    .replace(/\[(?:cite|cita|source|fuente)[^\]\n]*\]/gi, "")
    .replace(/\[cite_start\]/gi, "")
    .replace(/【[^】\n]*】/g, "")
    .replace(/```[a-z]*/gi, "")
    .replace(/\*\*/g, "");
}

/** "1,234.50" → 1234.5 · "4,90" → 4.9 */
function money(s) {
  const t = String(s);
  const cut = Math.max(t.lastIndexOf("."), t.lastIndexOf(","));
  const dec = cut >= 0 && t.length - cut - 1 <= 2;
  return round2(Number(dec ? `${t.slice(0, cut).replace(/[.,]/g, "")}.${t.slice(cut + 1)}` : t.replace(/[.,]/g, "")));
}

function readLine(raw, bare) {
  const m = raw.match(PRICE_RE) || (bare ? raw.match(BARE_RE) : null);
  if (!m) return null;
  let s = raw.slice(0, m.index).replace(/^\s*(?:[-*•·▪◦✓✔☐☑✅⬜]|\[\s?[xX]?\s?\]|\d+[.)]\s)\s*/, "").trim();
  const pz = takePieces(s);
  s = pz.text;
  let qty = 1;
  // «(x2)» o «2 x» = cuántos llevó. «Vasos x4» sin paréntesis es lo que trae el paquete
  const q = s.match(/\(\s*x\s*(\d+)\s*\)|\(\s*(\d+)\s*(?:u|und|unid|unidades)?\.?\s*\)/i);
  if (q) { qty = Number(q[1] || q[2]) || 1; s = `${s.slice(0, q.index)} ${s.slice(q.index + q[0].length)}`; }
  else {
    const h = s.match(/^(\d{1,2})\s*(?:x\s+|(?=[a-zñáéíóú]{3}))/i);
    if (h) { qty = Number(h[1]) || 1; s = s.slice(h[0].length); }
  }
  let size = null;
  const z = s.match(SIZE_RE);
  if (z) {
    const n = Number(z[2].replace(",", ".")) * (Number(z[1]) || 1);
    size = normalizeSize(`${round2(n)} ${z[3]}`);
    if (size) s = `${s.slice(0, z.index)} ${s.slice(z.index + z[0].length)}`;
  }
  else {
    // «Huevos x12»: lo que trae el paquete. En «Tortillas x8 240g» manda el peso
    const pk = s.match(/\sx\s*(\d{1,3})(?:\s*(?:u|und|unid|unidades)\b\.?)?(?=\s|$)/i);
    if (pk && Number(pk[1]) > 1) { size = { n: Number(pk[1]), u: "u" }; s = `${s.slice(0, pk.index)} ${s.slice(pk.index + pk[0].length)}`; }
  }
  const name = s.replace(/\s+/g, " ").replace(/[\s\-–—:=,.]+$/, "").trim().slice(0, 80);
  if (!/[a-zñáéíóú]/i.test(name)) return null;
  const each = Boolean(m[2]);
  return { raw, name: name.charAt(0).toUpperCase() + name.slice(1), qty, ...(size ? { size } : {}), ...(pz.pieces ? { piecesIn: pz.pieces } : {}), written: money(m[1]), each };
}

/**
 * @returns {null | { items: Array<{ raw, name, qty, size?, paid }>, total: number|null, sum: number,
 *   matches: boolean|null, unread: string[] }} null si no tiene forma de boleta.
 *   `paid` es lo pagado por el renglón entero; `matches` dice si la suma da el total escrito.
 */
export function readReceipt(text = "") {
  const lines = cleanPasted(text).split("\n").map((l) => l.trim()).filter(Boolean);
  const bare = lines.length >= 8 || lines.some((l) => TOTAL_RE.test(l));
  let total = null;
  const items = [];
  const unread = [];
  for (const l of lines) {
    if (TOTAL_RE.test(l)) { const p = l.match(PRICE_RE) || l.match(/()(\d+(?:[.,]\d{1,2})?)\s*$/); if (p) total = money(p[1] || p[2]); continue; }
    if (NOISE_RE.test(l)) continue;
    const it = readLine(l, bare);
    if (it && it.written > 0) items.push(it);
    // «Lista del súper:» o un renglón de puros signos no es algo que faltó leer
    else if (/[a-zñáéíóú]{2}/i.test(l) && !/:\s*$/.test(l)) unread.push(l);
  }
  // Un renglón con precio puede ser cualquier frase; varios seguidos ya son una boleta
  if (items.length < 3 || items.length < (items.length + unread.length) * 0.7) return null;
  const sumAs = (perUnit) => round2(items.reduce((s, it) => s + it.written * (it.each || perUnit ? it.qty : 1), 0));
  const near = (a) => total != null && Math.abs(a - total) < 0.06;
  // En una boleta el precio es el del renglón, salvo que el total diga que era el de cada uno
  const perUnit = !near(sumAs(false)) && near(sumAs(true));
  const out = items.map(({ written, each, ...it }) => ({ ...it, paid: round2(written * (each || perUnit ? it.qty : 1)) }));
  const sum = round2(out.reduce((s, it) => s + it.paid, 0));
  return { items: out, total, sum, matches: total == null ? null : near(sum), unread };
}
