/**
 * =====================================================================================
 * unlimitedStorage.js — Almacenamiento Híbrido de Bajo Consumo de RAM (LocalStorage + IDB)
 * MemoryCarl — Edición Anti-OOM para Móviles
 * =====================================================================================
 *
 * ¿CÓMO EVITA CRASHES DE MEMORIA ("¡Oh, no! Se produjo un error") EN MÓVILES?
 * 1. NO duplica todo `localStorage` en RAM:
 *    Si una clave ya cabe y vive en `localStorage` nativo, la lee directo de `localStorage`
 *    nativo sin clonarla en un `Map` en RAM.
 * 2. `overflowRamStore` solo guarda en RAM las claves que desbordaron la cuota de 5 MB
 *    de `localStorage` y tuvieron que moverse a `IndexedDB`.
 * 3. Al arrancar, elimina directamente en `IndexedDB` (sin cargar en RAM) cualquier
 *    cola antigua pesada (`memorycarl_offline_queue`) que haya quedado del crash anterior.
 * =====================================================================================
 */

const IDB_NAME = "memorycarl_unlimited_db";
const IDB_VERSION = 1;
const IDB_STORE = "kv_store";

// Solo las claves que NO cupieron en localStorage nativo viven en este Map
const overflowRamStore = new Map();

const nativeGetItem = Storage.prototype.getItem.bind(localStorage);
const nativeSetItem = Storage.prototype.setItem.bind(localStorage);
const nativeRemoveItem = Storage.prototype.removeItem.bind(localStorage);
const nativeKey = Storage.prototype.key.bind(localStorage);

let idbOpenPromise = null;
let hydrationPromise = null;
let isHydrated = false;

const pendingIdbWrites = new Map();
let idbFlushTimer = null;
let idbFailures = 0;

function isQuotaError(err) {
  if (!err) return false;
  return err.name === "QuotaExceededError" || err.code === 22 || err.code === 1014;
}

// =====================================================================================
// 1. CONEXIÓN SINGLETON Y ESCRITURA AGRUPADA EN INDEXEDDB
// =====================================================================================
function openUnlimitedIdb() {
  if (idbOpenPromise) return idbOpenPromise;
  idbOpenPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      idbOpenPromise = null;
      return reject(new Error("IndexedDB no disponible"));
    }
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE, { keyPath: "key" });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => {
        idbOpenPromise = null;
      };
      db.onversionchange = () => {
        db.close();
        idbOpenPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      idbOpenPromise = null;
      reject(req.error || new Error("Error abriendo memorycarl_unlimited_db"));
    };
  });
  return idbOpenPromise;
}

function scheduleIdbFlush() {
  if (idbFlushTimer) return;
  idbFlushTimer = setTimeout(flushPendingIdbWrites, 300);
}

async function flushPendingIdbWrites() {
  idbFlushTimer = null;
  if (pendingIdbWrites.size === 0) return;

  const batch = new Map(pendingIdbWrites);
  pendingIdbWrites.clear();

  try {
    const db = await openUnlimitedIdb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, "readwrite");
      const store = tx.objectStore(IDB_STORE);
      const now = Date.now();
      for (const [key, val] of batch.entries()) {
        if (val === null) {
          store.delete(key);
        } else {
          store.put({ key, value: String(val), updatedAt: now });
        }
      }
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
    // El hueco en localStorage solo se libera cuando la copia ya está guardada de verdad
    for (const [key, val] of batch.entries()) {
      if (val === null || !overflowRamStore.has(key)) continue;
      try { nativeRemoveItem(key); } catch (_e) {}
    }
    idbFailures = 0;
  } catch (err) {
    console.warn("[unlimitedStorage] Aviso en escritura IndexedDB:", err);
    // Nada se descarta: lo que no se pudo guardar vuelve a la cola (sin pisar algo más nuevo)
    for (const [key, val] of batch.entries()) if (!pendingIdbWrites.has(key)) pendingIdbWrites.set(key, val);
    idbFailures++;
    if (idbFailures <= 5 && !idbFlushTimer) idbFlushTimer = setTimeout(flushPendingIdbWrites, 1000 * 2 ** idbFailures);
  }
}

function queueIdbWrite(key, value) {
  pendingIdbWrites.set(key, String(value));
  scheduleIdbFlush();
}

function queueIdbDelete(key) {
  pendingIdbWrites.set(key, null);
  scheduleIdbFlush();
}

// =====================================================================================
// 2. INTERCEPTOR LIGERO DE `localStorage` (SOLO USA IDB SI LOCALSTORAGE ESTÁ LLENO)
// =====================================================================================
function installStorageInterceptor() {
  if (typeof window === "undefined" || window.__mcUnlimitedStorageInstalled) return;
  window.__mcUnlimitedStorageInstalled = true;

  // Limpiar de inmediato colas antiguas en localStorage que causaban el crash al recargar
  try {
    nativeRemoveItem("memorycarl_offline_queue");
    nativeRemoveItem("memorycarl_sync_hashes_v3");
    nativeRemoveItem("memorycarl_sync_outbox_v1");
  } catch (_e) {}

  Storage.prototype.getItem = function (key) {
    if (this === localStorage) {
      const k = String(key);
      if (overflowRamStore.has(k)) {
        return overflowRamStore.get(k);
      }
      return nativeGetItem(k);
    }
    return nativeGetItem.call(this, key);
  };

  Storage.prototype.setItem = function (key, value) {
    if (this === localStorage) {
      const k = String(key);
      const v = String(value);

      // Si esta clave ya fue migrada a IndexedDB por exceso de cuota, mantenerla en IDB
      if (overflowRamStore.has(k)) {
        overflowRamStore.set(k, v);
        queueIdbWrite(k, v);
        return;
      }

      // Intentar guardar en localStorage nativo primero (0 uso extra de RAM)
      try {
        nativeSetItem(k, v);
        return;
      } catch (err) {
        if (!isQuotaError(err)) throw err;

        // Si localStorage nativo se llenó (5 MB), liberar la clave más pesada hacia IDB
        offloadHeaviestKeyFromNativeStorage();

        // Reintentar en localStorage nativo si la clave actual es pequeña (< 32 KB)
        if (v.length < 32768) {
          try {
            nativeSetItem(k, v);
            return;
          } catch (_err2) {}
        }

        // Si sigue sin caber o es pesada, guardarla en overflowRamStore + IndexedDB
        // (la copia vieja de localStorage se quita recién cuando IndexedDB confirma)
        overflowRamStore.set(k, v);
        queueIdbWrite(k, v);
        return;
      }
    }
    return nativeSetItem.call(this, key, value);
  };

  Storage.prototype.removeItem = function (key) {
    if (this === localStorage) {
      const k = String(key);
      if (overflowRamStore.has(k)) {
        overflowRamStore.delete(k);
        queueIdbDelete(k);
      }
      try {
        nativeRemoveItem(k);
      } catch (_e) {}
      return;
    }
    return nativeRemoveItem.call(this, key);
  };
}

/**
 * Busca las 2 claves más pesadas en `localStorage` nativo y las pasa a IndexedDB
 * para dejar espacio libre (al confirmarse la escritura) sin duplicar el resto de claves en RAM.
 */
function offloadHeaviestKeyFromNativeStorage() {
  try {
    const candidates = [];
    const len = localStorage.length;
    for (let i = 0; i < len; i++) {
      const k = nativeKey(i);
      if (!k || k.includes("supabase") || k.includes("api_key") || k.includes("settings")) continue;
      const v = nativeGetItem(k);
      if (v && v.length > 50000) {
        candidates.push({ key: k, length: v.length, value: v });
      }
    }
    candidates.sort((a, b) => b.length - a.length);
    for (const item of candidates.slice(0, 2)) {
      overflowRamStore.set(item.key, item.value);
      queueIdbWrite(item.key, item.value);
    }
  } catch (_e) {}
}

// =====================================================================================
// 2b. RESCATE: listas que quedaron escondidas en IndexedDB
// =====================================================================================
// Si la app leyó una lista antes de recuperarla de IndexedDB, la vio vacía y guardó encima una
// lista nueva y corta en localStorage; la grande quedó en IndexedDB sin que nadie la leyera.
const RESCUE_PREFIX = "mc_rescue:";
const RESCUE_MIN_ITEMS = 10;
const RESCUE_KEYS = new Set([
  "memorycarl_neurochat_neurons",
  "memorycarl_memories_v1",
  "memorycarl_days_v1",
  "memorycarl_v2_sleep_log",
  "memorycarl_v2_mood_daily",
  "memorycarl_v2_products",
  "memorycarl_v2_shopping_history",
]);

function parseJson(raw) {
  try { return JSON.parse(raw); } catch (_e) { return null; }
}

const rescueId = (x) => String(x?.date && Array.isArray(x.rawChat) ? x.date : x?.id || x?.date || "");

/**
 * Une la lista visible con la escondida, solo si a la visible le falta al menos la mitad de la
 * escondida (una copia apenas atrasada no cuenta: podría revivir algo que borraste).
 * Lo visible gana; de los días se unen los mensajes. Devuelve null si no hay nada que rescatar.
 */
export function mergeHiddenCopy(visible, hidden, goneIds = []) {
  if (Array.isArray(visible) && Array.isArray(hidden)) {
    const gone = new Set(goneIds.map(String));
    const old = hidden.filter((x) => rescueId(x) && !gone.has(rescueId(x)));
    const hiddenById = new Map(old.map((x) => [rescueId(x), x]));
    const seen = new Set(visible.map(rescueId));
    const missing = old.filter((x) => !seen.has(rescueId(x)));
    if (old.length < RESCUE_MIN_ITEMS || missing.length < old.length / 2) return null;
    const kept = visible.map((x) => {
      const prev = hiddenById.get(rescueId(x));
      if (!prev || !Array.isArray(x.rawChat) || !Array.isArray(prev.rawChat)) return x;
      const key = (m) => `${m?.role}|${m?.ts}`;
      const have = new Set(x.rawChat.map(key));
      const extra = prev.rawChat.filter((m) => !have.has(key(m)));
      return { ...prev, ...x, summary: x.summary || prev.summary, rawChat: [...extra, ...x.rawChat].sort((a, b) => (a?.ts || 0) - (b?.ts || 0)) };
    });
    return [...missing, ...kept];
  }
  if (visible && hidden && typeof visible === "object" && typeof hidden === "object" && !Array.isArray(visible) && !Array.isArray(hidden)) {
    const keys = Object.keys(hidden);
    const missing = keys.filter((k) => !(k in visible));
    if (keys.length < RESCUE_MIN_ITEMS || missing.length < keys.length / 2) return null;
    return { ...hidden, ...visible };
  }
  return null;
}

// La copia de IndexedDB que ya volvió a localStorage queda vieja con cada guardado: se marca para
// que el rescate no la confunda después con datos perdidos (reviviría lo que borraste)
async function markReturned(db, keys) {
  await new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readwrite");
      const store = tx.objectStore(IDB_STORE);
      for (const key of keys) {
        const req = store.get(key);
        req.onsuccess = () => {
          if (req.result && !overflowRamStore.has(key)) store.put({ ...req.result, returned: true });
        };
      }
      tx.oncomplete = resolve;
      tx.onerror = resolve;
      tx.onabort = resolve;
    } catch (_e) {
      resolve();
    }
  });
}

function rescueHiddenCopies(conflicts) {
  for (const [key, hiddenRaw] of conflicts) {
    try {
      const visibleRaw = nativeGetItem(key);
      if (visibleRaw === null) continue;
      const gone = key === "memorycarl_neurochat_neurons"
        ? parseJson(localStorage.getItem("memorycarl_neuron_tombstones_v1") || "null")?.ids || []
        : [];
      const merged = mergeHiddenCopy(parseJson(visibleRaw), parseJson(hiddenRaw), gone);
      if (!merged) continue;
      // Copia de lo que había en cada lado, por si hay que volver atrás
      queueIdbWrite(`${RESCUE_PREFIX}${key}:${Date.now()}`, JSON.stringify({ visible: visibleRaw, hidden: hiddenRaw }));
      localStorage.setItem(key, JSON.stringify(merged));
      console.info(`[unlimitedStorage] Rescatada copia escondida de ${key}`);
    } catch (err) {
      console.warn("[unlimitedStorage] No se pudo rescatar", key, err);
    }
  }
}

// =====================================================================================
// 3. HIDRATACIÓN SEGURA CON CURSOR (SIN `getAll()` MASIVO QUE CAUSE OOM)
// =====================================================================================
export function hydrateUnlimitedStorage() {
  installStorageInterceptor();
  if (hydrationPromise) return hydrationPromise;

  hydrationPromise = (async () => {
    try {
      const db = await openUnlimitedIdb();

      // Primero borrar en IndexedDB (a nivel nativo sin leer a RAM) cualquier cola pesada vieja
      await new Promise((resolve) => {
        try {
          const tx = db.transaction(IDB_STORE, "readwrite");
          const store = tx.objectStore(IDB_STORE);
          store.delete("memorycarl_offline_queue");
          store.delete("memorycarl_sync_hashes_v3");
          tx.oncomplete = resolve;
          tx.onerror = resolve;
        } catch (_e) {
          resolve();
        }
      });

      const conflicts = new Map();
      const returned = new Set();
      // Leer mediante cursor solo las claves que NO están ya en localStorage nativo
      await new Promise((resolve) => {
        try {
          const tx = db.transaction(IDB_STORE, "readonly");
          const store = tx.objectStore(IDB_STORE);
          const cursorReq = store.openCursor();
          cursorReq.onsuccess = (ev) => {
            const cursor = ev.target.result;
            if (!cursor) return resolve();
            const row = cursor.value;
            const k = row?.key;
            const v = row?.value ?? row?.payload;
            if (typeof k === "string" && typeof v === "string" && !k.startsWith(RESCUE_PREFIX)) {
              // Si cabe de vuelta en localStorage nativo y no está ahí, restaurarlo a nativo
              // salvo que supere 250 KB, en cuyo caso se queda en overflowRamStore
              if (nativeGetItem(k) === null) {
                if (v.length < 100000) {
                  try {
                    nativeSetItem(k, v);
                    returned.add(k);
                  } catch (_e) {
                    overflowRamStore.set(k, v);
                  }
                } else {
                  overflowRamStore.set(k, v);
                }
              } else if (RESCUE_KEYS.has(k) && !overflowRamStore.has(k) && !row.returned) {
                conflicts.set(k, v);
              }
            }
            cursor.continue();
          };
          cursorReq.onerror = () => resolve();
        } catch (_e) {
          resolve();
        }
      });

      rescueHiddenCopies(conflicts);
      await markReturned(db, [...returned, ...conflicts.keys()]);

      isHydrated = true;
      if (typeof window !== "undefined") {
        window.__mcUnlimitedHydrated = true;
        window.dispatchEvent(new CustomEvent("memorycarl:storage-hydrated"));
      }
    } catch (err) {
      console.warn("[unlimitedStorage] Aviso en hidratación:", err);
      isHydrated = true;
    }
    return overflowRamStore;
  })();

  return hydrationPromise;
}

/** ¿Ya se recuperó lo que vive en IndexedDB? Antes de eso, una lista vacía no significa nada. */
export function isStorageHydrated() {
  return isHydrated;
}

export function getStorageStats() {
  let overflowBytes = 0;
  for (const v of overflowRamStore.values()) {
    overflowBytes += (v?.length || 0) * 2;
  }
  let nativeBytes = 0;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = nativeKey(i);
      const v = k ? nativeGetItem(k) : "";
      nativeBytes += ((k?.length || 0) + (v?.length || 0)) * 2;
    }
  } catch (_e) {}

  return {
    totalKeys: localStorage.length + overflowRamStore.size,
    totalMB: ((nativeBytes + overflowBytes) / (1024 * 1024)).toFixed(2),
    nativeLocalStorageKB: Math.round(nativeBytes / 1024),
    isHydrated,
  };
}

installStorageInterceptor();
if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  // Al cerrar o cambiar de app no se espera el temporizador
  window.addEventListener("pagehide", () => { flushPendingIdbWrites(); });
}
// La app espera aquí: ningún módulo lee ni guarda listas antes de recuperar lo de IndexedDB.
// Si IndexedDB no responde en 4 s, arranca igual (la sincronización sigue esperando).
await Promise.race([hydrateUnlimitedStorage(), new Promise((resolve) => { setTimeout(resolve, 4000)?.unref?.(); })]);
