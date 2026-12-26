/**
 * productMatch.js — Reconocer un producto de la biblioteca por su nombre (lógica pura)
 * MemoryCarl · Compras
 */

export const norm = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
  .replace(/[^a-z0-9ñ\s]/g, " ").replace(/\s+/g, " ").trim();

/** Singular aproximado para comparar ("huevos" → "huevo", "panes" → "pan"). */
function singular(w) {
  if (w.length > 4 && /[^aeiou]es$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith("s")) return w.slice(0, -1);
  return w;
}
export const keyWords = (s) => norm(s).split(" ").filter((w) => w.length >= 2 && !FILLER.has(w)).map(singular);
const FILLER = new Set(["de", "del", "la", "el", "los", "las", "un", "una", "unos", "unas", "y", "con", "para", "por", "mas", "x"]);

/** ¿El producto se vende por peso? (en la biblioteca su precio es por kg) */
export const isWeighed = (product) => /kg|kilo/i.test(String(product?.unit || ""));

/**
 * ¿El producto se compra suelto? En la biblioteca su precio es POR UNIDAD (un pan, S/ 0.30) y lo
 * que se anota al comprar es el TOTAL pagado (S/ 5 de pan), no el precio de uno.
 */
export const isLoose = (product) => Boolean(product?.loose) && !isWeighed(product);

/** Busca el producto de la biblioteca que corresponde a un nombre escrito. */
export function matchProduct(name, products = []) {
  const target = keyWords(name);
  if (!target.length) return null;
  const tKey = target.join(" ");
  let best = null;
  let bestScore = 0;
  for (const p of products) {
    if (!p || !p.name) continue;
    const pw = keyWords(p.name);
    if (!pw.length) continue;
    const pKey = pw.join(" ");
    let score = 0;
    if (pKey === tKey) score = 1;
    else {
      const set = new Set(pw);
      const common = target.filter((w) => set.has(w)).length;
      if (!common) continue;
      // todas las palabras escritas están en el producto ("arroz" → "Arroz Costeño 5kg")
      const coverage = common / target.length;
      const precision = common / pw.length;
      score = coverage * 0.75 + precision * 0.25;
      if (pw[0] === target[0]) score += 0.05;
    }
    if (score > bestScore) { bestScore = score; best = p; }
  }
  if (bestScore < 1) {
    // El nombre viejo de uno que se unió a otro ("Pasta dental", ahora dentro de "Crema dental")
    const old = products.find((p) => [p?.aka, ...(p?.versions || []).filter((v) => !v?.gone).map((v) => v?.aka)].flat().some((n) => n && keyWords(n).join(" ") === tKey));
    if (old) return old;
  }
  return bestScore >= 0.7 ? best : null;
}
