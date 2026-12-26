// firebase-messaging-sw.js
// Service worker único de la app: notificaciones (Firebase) + modo offline.
//
// Modo offline:
//  - Archivos de la app (mismo origen): primero la red (así llegan las versiones nuevas);
//    si no hay internet, o la red tarda demasiado, se sirven desde la caché.
//  - Librerías de CDN (Firebase, Chart.js, Matter, Anime, vis, Google Fonts): desde la caché
//    y se refrescan en segundo plano.
//  - APIs (IA, Supabase, /api/, Apps Script…) y todo lo que no sea GET: no se tocan; sin
//    internet fallan como antes y la cola de sincronización se encarga.
//  - "Precarga": recorre index.html y todos los import de los módulos para dejar en caché
//    también las pantallas que todavía no abriste. Se lanza al activar una versión nueva
//    y desde la página (como mucho cada 12 h).

const APP_CACHE = "mc-app-v1";
const CDN_CACHE = "mc-cdn-v1";
const KEEP = [APP_CACHE, CDN_CACHE];
const NET_TIMEOUT_MS = 4000;

const CDN_HOSTS = [
  "www.gstatic.com",
  "cdn.jsdelivr.net",
  "cdnjs.cloudflare.com",
  "fonts.googleapis.com",
  "fonts.gstatic.com",
];

const BASE = new URL("./", self.registration.scope).href; // p. ej. https://x.github.io/MemoryCarl/

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    // borra cachés viejas (incluida la del antiguo public/sw.js)
    await Promise.all(keys.filter((k) => !KEEP.includes(k)).map((k) => caches.delete(k)));
    await self.clients.claim();
    await precacheApp().catch(() => {});
  })());
});

self.addEventListener("message", (event) => {
  const type = event.data && event.data.type;
  if (type === "SKIP_WAITING") self.skipWaiting();
  if (type === "MC_PRECACHE") event.waitUntil(precacheApp().catch(() => {}));
});

// ---------------------------------------------------------------- fetch

function isAppAsset(url) {
  if (url.origin !== self.location.origin) return false;
  if (!url.href.startsWith(BASE)) return false;
  const rel = url.href.slice(BASE.length);
  if (rel.startsWith("api/")) return false;
  return true;
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  let url;
  try { url = new URL(req.url); } catch (_e) { return; }

  if (isAppAsset(url)) {
    event.respondWith(networkFirst(event, req));
    return;
  }
  if (CDN_HOSTS.includes(url.hostname)) {
    event.respondWith(staleWhileRevalidate(event, req));
  }
  // el resto (APIs) pasa directo a la red
});

async function fromCache(req, { exactOnly = false } = {}) {
  const cache = await caches.open(APP_CACHE);
  const exact = await cache.match(req);
  if (exact) return exact;
  if (exactOnly && req.mode !== "navigate") return undefined;
  // los ?v=123 cambian entre versiones: sin red, mejor la versión anterior que nada
  const loose = await cache.match(req, { ignoreSearch: true });
  if (loose) return loose;
  if (req.mode === "navigate") {
    return (await cache.match(BASE, { ignoreSearch: true })) ||
           (await cache.match(BASE + "index.html", { ignoreSearch: true }));
  }
  return undefined;
}

async function putApp(req, res) {
  if (!res || !res.ok || res.type === "opaque") return;
  try {
    const cache = await caches.open(APP_CACHE);
    await cache.put(req, res);
  } catch (_e) {}
}

function networkFirst(event, req) {
  const network = fetch(req).then((res) => {
    if (res && res.ok) event.waitUntil(putApp(req, res.clone()));
    return res;
  });

  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (r) => { if (!done && r) { done = true; resolve(r); } };

    // Red lenta: a los 4 s probamos con la caché (la red sigue y actualiza la caché igual)
    // Con red (aunque lenta) no se usa otra versión del archivo: mezclar versiones impide abrir la app
    const timer = setTimeout(() => { fromCache(req, { exactOnly: true }).then(finish); }, NET_TIMEOUT_MS);

    network.then((res) => {
      clearTimeout(timer);
      if (res.ok || res.status === 304) return finish(res);
      // 404/500: si hay copia en caché, mejor esa
      return fromCache(req).then((c) => finish(c || res));
    }).catch(async () => {
      clearTimeout(timer);
      const cached = await fromCache(req);
      if (cached) return finish(cached);
      if (!done) {
        done = true;
        if (req.mode === "navigate") resolve(offlinePage());
        else reject(new TypeError("offline y sin copia en caché"));
      }
    });
  });
}

async function staleWhileRevalidate(event, req) {
  const cache = await caches.open(CDN_CACHE);
  const cached = await cache.match(req);
  const network = fetch(req).then((res) => {
    if (res && (res.ok || res.type === "opaque")) {
      event.waitUntil(cache.put(req, res.clone()).catch(() => {}));
    }
    return res;
  });
  if (cached) {
    event.waitUntil(network.catch(() => {}));
    return cached;
  }
  return network;
}

function offlinePage() {
  const html = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>MemoryCarl</title><body style="margin:0;background:#12121a;color:#eee;font-family:system-ui,sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center;text-align:center;padding:24px">
<div><div style="font-size:40px">📴</div><h2>Sin conexión</h2>
<p style="opacity:.75;max-width:320px">La app todavía no quedó guardada en este teléfono. Ábrela una vez con internet y desde entonces funcionará sin conexión.</p>
<button onclick="location.reload()" style="border:none;border-radius:12px;background:#7c5cff;color:#fff;font-size:16px;padding:12px 22px">Reintentar</button></div>`;
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
}

// ---------------------------------------------------------------- precarga

let precaching = null;

function precacheApp() {
  if (!precaching) precaching = crawl().finally(() => { precaching = null; });
  return precaching;
}

const IMPORT_RE = /(?:\bimport\s*(?:[\w*{}\s,$]+\s*from\s*)?|\bexport\s*[\w*{}\s,$]*\s*from\s*|\bimport\s*\(\s*)["'`]([^"'`\s]+)["'`]/g;
const LOCAL_PATH_RE = /["'`]((?:\.\/)?(?:src|icons|learn|learnquest|calcquest|Sprites Capibaras)\/[^"'`\s${}]+\.(?:js|mjs|css|json|png|jpe?g|webp|gif|svg|mp3|wav|ogg))["'`]/g;
const HTML_REF_RE = /<(?:script|link|img)\b[^>]*?\b(?:src|href)\s*=\s*["']([^"']+)["']/gi;
const CSS_URL_RE = /(?:url\(\s*["']?|@import\s+["'])([^"')\s]+)/g;

async function crawl() {
  const cache = await caches.open(APP_CACHE);
  const seen = new Set();
  const queue = [BASE, BASE + "manifest.webmanifest"];
  const cdn = new Set();

  const add = (spec, from, rootRelative) => {
    if (!spec || spec.startsWith("data:") || spec.startsWith("blob:") || spec.startsWith("#")) return;
    let u;
    try { u = new URL(spec, rootRelative ? BASE : from); } catch (_e) { return; }
    u.hash = "";
    if (CDN_HOSTS.includes(u.hostname)) { cdn.add(u.href); return; }
    if (!isAppAsset(u)) return;
    if (!seen.has(u.href)) queue.push(u.href);
  };

  // pocas peticiones a la vez para no saturar el teléfono
  let active = 0;
  let failed = false;
  const worker = async () => {
    while (queue.length || active > 0) {
      if (!queue.length) { await new Promise((r) => setTimeout(r, 50)); continue; }
      const href = queue.shift();
      if (seen.has(href)) continue;
      seen.add(href);
      active++;
      try { await visit(href); } finally { active--; }
    }
  };
  const visit = async (href) => {
      let res;
      try {
        res = await fetch(href, { cache: "no-cache" });
      } catch (_e) { failed = true; return; } // sin red: lo dejamos para la próxima
      if (!res.ok) { if (res.status >= 500) failed = true; return; }
      await cache.put(href, res.clone()).catch(() => {});

      const path = new URL(href).pathname;
      const isHtml = href === BASE || /\.html?$/.test(path);
      const isJs = /\.m?js$/.test(path);
      const isCss = /\.css$/.test(path);
      const isJson = /\.(json|webmanifest)$/.test(path);
      if (!isHtml && !isJs && !isCss && !isJson) return;

      let text = "";
      try { text = await res.text(); } catch (_e) { return; }
      let m;
      if (isHtml) {
        HTML_REF_RE.lastIndex = 0;
        while ((m = HTML_REF_RE.exec(text))) add(m[1], href, false);
      }
      if (isJs) {
        IMPORT_RE.lastIndex = 0;
        while ((m = IMPORT_RE.exec(text))) add(m[1], href, false);
      }
      if (isCss) {
        CSS_URL_RE.lastIndex = 0;
        while ((m = CSS_URL_RE.exec(text))) add(m[1], href, false);
      }
      if (isJs || isJson || isHtml) {
        // rutas tipo "./src/emotions/Happy.png" son relativas a la raíz de la app
        LOCAL_PATH_RE.lastIndex = 0;
        while ((m = LOCAL_PATH_RE.exec(text))) add(m[1], href, true);
      }
      if (isJson) {
        try {
          const j = JSON.parse(text);
          (j.icons || []).forEach((ic) => ic && ic.src && add(ic.src, href, false));
        } catch (_e) {}
      }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);

  // librerías de CDN que pide index.html (por si el teléfono aún no las guardó)
  const cdnCache = await caches.open(CDN_CACHE);
  await Promise.all([...cdn].map(async (href) => {
    try {
      if (await cdnCache.match(href)) return;
      const res = await fetch(href, { mode: "no-cors" });
      if (res && (res.ok || res.type === "opaque")) await cdnCache.put(href, res);
    } catch (_e) {}
  }));

  // borra copias viejas del mismo archivo con otro ?v= (la actual sí se acaba de ver)
  if (!failed && seen.size > 20) {
    const noSearch = (h) => h.split("?")[0];
    const seenPaths = new Set([...seen].map(noSearch));
    const keys = await cache.keys();
    await Promise.all(keys.map((k) =>
      (!seen.has(k.url) && seenPaths.has(noSearch(k.url)) && k.url !== BASE) ? cache.delete(k) : null));
  }
}
