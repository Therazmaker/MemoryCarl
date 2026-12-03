/**
 * syncTransfer.js — Subir menos datos al servidor (Vercel cobra por lo que entra)
 * MemoryCarl
 *
 * 1. Comprime con gzip lo que se sube a /api/sync (el JSON baja a ~10%). express.json del
 *    servidor lo descomprime solo. Si el servidor rechaza un envío comprimido, se reintenta sin
 *    comprimir y se deja de comprimir por unos días: la sincronización nunca se rompe por esto.
 * 2. Cuenta cuánto se sube cada día (lo que pesaba y lo que viajó de verdad) y qué fue lo que más
 *    se subió, para verlo en Ajustes.
 */

const OFF_KEY = "memorycarl_sync_gzip_off_until";
const STATS_KEY = "memorycarl_sync_bytes_v1";
const MIN_BYTES = 1024;
// Vercel rechaza cuerpos de más de 4,5 MB antes de llegar a la API (sin cabeceras CORS, así que el
// navegador solo ve "Failed to fetch"). Se mide antes de mandar y no se manda lo que no cabe.
export const MAX_SEND_BYTES = 4_200_000;

export function tooLargeError(bytes) {
  const e = new Error(`Demasiado grande para subir (${(bytes / 1048576).toFixed(1)} MB; Vercel acepta hasta 4,5 MB)`);
  e.code = "MC_TOO_LARGE";
  e.bytes = bytes;
  return e;
}
const OFF_DAYS = 3;

const dayKey = (t = Date.now()) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

export function gzipAvailable() {
  return typeof CompressionStream !== "undefined" && typeof Blob !== "undefined" && typeof Response !== "undefined";
}

function gzipOff(now = Date.now()) {
  try { return Number(localStorage.getItem(OFF_KEY) || 0) > now; } catch (_e) { return false; }
}

export function disableGzip(now = Date.now()) {
  try { localStorage.setItem(OFF_KEY, String(now + OFF_DAYS * 86400000)); } catch (_e) {}
}

export async function gzipString(str) {
  const stream = new Blob([str]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Anota lo subido hoy. what = tabla o módulo. */
export function recordUpload(what, rawBytes, sentBytes, now = Date.now()) {
  try {
    const k = dayKey(now);
    let s = JSON.parse(localStorage.getItem(STATS_KEY) || "null");
    if (!s || s.day !== k) s = { day: k, raw: 0, sent: 0, n: 0, by: {} };
    s.raw += rawBytes;
    s.sent += sentBytes;
    s.n += 1;
    const key = String(what || "?").slice(0, 40);
    s.by[key] = (s.by[key] || 0) + sentBytes;
    localStorage.setItem(STATS_KEY, JSON.stringify(s));
  } catch (_e) {}
}

/** Lo subido hoy: { raw, sent, n, top: [[qué, bytes]...] } o null. */
export function uploadStatsToday(now = Date.now()) {
  try {
    const s = JSON.parse(localStorage.getItem(STATS_KEY) || "null");
    if (!s || s.day !== dayKey(now)) return null;
    const top = Object.entries(s.by || {}).sort((a, b) => b[1] - a[1]).slice(0, 3);
    return { raw: s.raw, sent: s.sent, n: s.n, top };
  } catch (_e) { return null; }
}

export const fmtBytes = (b) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : b >= 1024 ? `${Math.round(b / 1024)} KB` : `${b} B`);

/**
 * POST de JSON, comprimido si conviene. fetchFn(url, opts) → Response.
 * @returns {Promise<Response>}
 */
/** Bytes reales en UTF-8 (tildes y emojis ocupan más de 1), que es lo que mide Vercel */
export function utf8Bytes(str) {
  const s = String(str ?? "");
  try { if (typeof TextEncoder !== "undefined") return new TextEncoder().encode(s).length; } catch (_e) {}
  try { return unescape(encodeURIComponent(s)).length; } catch (_e) { return s.length * 3; }
}

export async function postJsonCompressed(fetchFn, url, headers, bodyStr, { what = "", now = Date.now() } = {}) {
  const raw = utf8Bytes(bodyStr);
  if (raw >= MIN_BYTES && gzipAvailable() && !gzipOff(now)) {
    let gz = null;
    try { gz = await gzipString(bodyStr); } catch (_e) { gz = null; }
    if (gz) {
      if (gz.length > MAX_SEND_BYTES) throw tooLargeError(gz.length);
      const res = await fetchFn(url, { method: "POST", headers: { ...headers, "Content-Encoding": "gzip" }, body: gz });
      const st = res?.status || 0;
      // Rechazo por formato: se reintenta sin comprimir y se apaga unos días
      if (st === 400 || st === 415 || st === 413 || st === 422) {
        disableGzip(now);
      } else if (st >= 500 && raw <= MAX_SEND_BYTES) {
        // ¿Fue por comprimir? Se prueba sin comprimir: si así sí entra, se apaga gzip unos días
        const plain = await fetchFn(url, { method: "POST", headers, body: bodyStr });
        recordUpload(what, raw, gz.length + raw, now);
        if (plain && plain.status >= 200 && plain.status < 300) disableGzip(now);
        return plain;
      } else {
        recordUpload(what, raw, gz.length, now);
        return res;
      }
    }
  }
  if (raw > MAX_SEND_BYTES) throw tooLargeError(raw);
  const res = await fetchFn(url, { method: "POST", headers, body: bodyStr });
  recordUpload(what, raw, raw, now);
  return res;
}
