/**
 * Deja la URL de Supabase como la quiere supabase-js: solo `https://<proyecto>.supabase.co`.
 * Si en Vercel se pegó con `/rest/v1/` al final (o el enlace del panel), Supabase responde
 * "Invalid path specified in request URL" y no se sube nada.
 */
function normalizeSupabaseUrl(raw) {
  let url = String(raw || "").trim().replace(/^["']|["']$/g, "");
  if (!url) return "";
  const dash = url.match(/supabase\.com\/dashboard\/project\/([a-z0-9]+)/i);
  if (dash) return `https://${dash[1]}.supabase.co`;
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.host}`;
  } catch (_e) {
    return url.replace(/\/+$/, "");
  }
}

module.exports = { normalizeSupabaseUrl };
