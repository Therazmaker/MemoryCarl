/**
 * =====================================================================================
 * api/index.js — Backend Serverless de MemoryCarl (Vercel + Supabase)
 * =====================================================================================
 * Refactorizado para trabajar en conjunto con `src/services/dbService.js` y `supabase/schema.sql`.
 *
 * Variables de entorno soportadas en Vercel:
 *   1. NEXT_PUBLIC_SUPABASE_URL (o SUPABASE_URL)
 *   2. NEXT_PUBLIC_SUPABASE_ANON_KEY (o SUPABASE_ANON_KEY)
 *   3. SUPABASE_SERVICE_ROLE_KEY (opcional pero recomendada para operaciones de servidor)
 *   4. API_SECRET_KEY (opcional)
 * =====================================================================================
 */

const express = require("express");
const cors = require("cors");
const { createClient } = require("@supabase/supabase-js");

const { getAllNeurons } = require("./src/neuro/neuronStore.js");
const { getAllMemories } = require("./src/memory/memoryStore.js");
const { processChat } = require("./src/chat/neurochat.js");
const { mountWidgetRoutes } = require("./src/widget/widgetInbox.js");

const { normalizeSupabaseUrl } = require("./src/services/supabaseUrl.js");
const supabaseUrl = normalizeSupabaseUrl(
  process.env.NEXT_PUBLIC_SUPABASE_URL ||
  process.env.SUPABASE_URL ||
  ""
);

const supabaseAnonKey =
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
  process.env.SUPABASE_ANON_KEY ||
  "";

const supabaseServiceKey =
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  supabaseAnonKey ||
  "";

const supabase =
  supabaseUrl && supabaseServiceKey
    ? createClient(supabaseUrl, supabaseServiceKey)
    : null;

const app = express();
app.use(cors());
app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ limit: "50mb", extended: true }));

/**
 * Autenticación: solo la API_SECRET_KEY exacta. Antes también aceptaba la clave pública de
 * Supabase y la palabra "auto", y con eso cualquiera podía bajar todos los datos (las rutas
 * usan la clave de servicio de Supabase, que salta el RLS).
 */
const requireAuth = (req, res, next) => {
  const expectedKey = process.env.API_SECRET_KEY;
  if (!expectedKey) {
    return res.status(503).json({
      status: "error",
      message: "Falta configurar API_SECRET_KEY en Vercel.",
    });
  }

  const authHeader = req.headers.authorization || "";
  const token = authHeader.replace(/^Bearer\s+/i, "").trim();
  if (token && token === expectedKey) return next();

  return res.status(401).json({
    status: "error",
    message: "No autorizado. Verifica tu API Key (la API_SECRET_KEY de Vercel).",
  });
};

// App de widgets (APK): buzón de registros y resumen para mostrar
mountWidgetRoutes(app, () => supabase);

app.get("/api/health", (_req, res) => {
  res.json({
    status: "ok",
    message: "MemoryCarl API is running",
    supabaseConfigured: Boolean(supabase),
  });
});

/**
 * Endpoint público de autodescubrimiento para `src/services/dbService.js`.
 * Entrega únicamente la URL pública y la clave pública (anon) para que el navegador
 * pueda sincronizar directo contra Supabase con RLS activo.
 */
app.get("/api/config", (_req, res) => {
  res.json({
    status: "ok",
    supabaseUrl: supabaseUrl || null,
    supabaseAnonKey: supabaseAnonKey || null,
  });
});

app.get("/api/test-db", requireAuth, async (_req, res) => {
  try {
    if (!supabase) {
      return res.status(500).json({ status: "error", message: "Supabase no configurado en variables de entorno de Vercel." });
    }
    const { data, error } = await supabase.from("finance_accounts").select("id").limit(1);
    if (error) {
      return res.status(500).json({ status: "error", error: error.message });
    }
    res.json({ status: "ok", data });
  } catch (err) {
    res.status(500).json({ status: "error", message: err.message });
  }
});

/**
 * Upsert tolerante a esquemas antiguos: si una tabla aún no tiene la columna `data` o `updated_at`,
 * reintenta limpiando esas columnas para no abortar el guardado.
 */
async function safeUpsert(table, rows, onConflict = "id") {
  if (!Array.isArray(rows) || rows.length === 0) return { error: null, withData: true };
  const first = await supabase.from(table).upsert(rows, { onConflict });
  if (!first.error) return { error: null, withData: true };
  if (!/column .* does not exist|data|updated_at/i.test(first.error.message || "")) {
    return { error: first.error, withData: false };
  }
  const fallback = rows.map(({ data, updated_at, to_account_id, counterparty, source_label, ...rest }) => rest);
  const second = await supabase.from(table).upsert(fallback, { onConflict });
  return { error: second.error, withData: false };
}

const MASS_DELETE_MIN = 10;

async function deleteIds(table, column, ids, results, label) {
  if (!Array.isArray(ids) || !ids.length) return;
  const { error } = await supabase.from(table).delete().in(column, ids.map(String));
  if (error) results.errors.push(`Error borrando ${label}: ${error.message}`);
  else results.deleted[label] = ids.length;
}

// =====================================================================================
// ENDPOINT DE SINCRONIZACIÓN (POST /api/sync)
// Soporta tanto el formato de tablas directas (`tableUpserts` / `tableDeletes` de dbService.js)
// como el formato legacy (`neurons`, `memories`, `days`, `chatHistory`, `appState`).
// =====================================================================================
app.post("/api/sync", requireAuth, async (req, res) => {
  const {
    tableUpserts = null,
    tableDeletes = null,
    deletesChecked = false,
    neurons = [],
    memories = [],
    chatHistory = [],
    days = [],
    appState = null,
    deleted = {},
  } = req.body || {};

  if (!supabase) {
    return res.status(500).json({ status: "error", message: "Supabase no configurado en el servidor." });
  }

  try {
    const results = {
      neuronsSynced: 0,
      memoriesSynced: 0,
      chatSynced: 0,
      daysSynced: 0,
      appStateSynced: false,
      fullData: true,
      deleted: {},
      errors: [],
    };

    // 1. Si viene desde el nuevo motor dbService.js con `tableUpserts`, procesar cada tabla
    if (tableUpserts && typeof tableUpserts === "object") {
      for (const [table, rows] of Object.entries(tableUpserts)) {
        if (!Array.isArray(rows) || rows.length === 0) continue;
        const conflictCol = table === "days" ? "date" : "id";
        const { error } = await safeUpsert(table, rows, conflictCol);
        if (error) {
          results.errors.push(`Error en ${table}: ${error.message}`);
        }
      }
      if (tableDeletes && typeof tableDeletes === "object") {
        for (const [table, ids] of Object.entries(tableDeletes)) {
          if (!Array.isArray(ids) || ids.length === 0) continue;
          // Una versión vieja de la app (sin la protección de borrados) no puede borrar en masa
          if (deletesChecked !== true && ids.length >= MASS_DELETE_MIN) {
            results.errors.push(`Borrado masivo rechazado en ${table} (${ids.length}): actualiza MemoryCarl.`);
            continue;
          }
          const col = table === "days" ? "date" : "id";
          await deleteIds(table, col, ids, results, table);
        }
      }
      return res.json({ status: "ok", data: results });
    }

    // 2. Compatibilidad con envíos en formato `appState` / listas individuales
    if (appState) {
      try {
        const { data: existingAppStateRow } = await supabase
          .from("app_state")
          .select("state_json")
          .eq("id", "default_user")
          .maybeSingle();

        const mergedAppState = {
          ...(existingAppStateRow?.state_json || {}),
          ...appState,
        };

        const { error: asErr } = await supabase.from("app_state").upsert(
          [{ id: "default_user", state_json: mergedAppState, updated_at: new Date().toISOString() }],
          { onConflict: "id" }
        );
        if (asErr) throw new Error("Error guardando app_state: " + asErr.message);
        results.appStateSynced = true;

        if (Array.isArray(appState.financeAccounts) && appState.financeAccounts.length > 0) {
          const { error: accErr } = await safeUpsert(
            "finance_accounts",
            appState.financeAccounts.map((a) => ({
              id: String(a.id),
              name: a.name || "Cuenta",
              type: a.type || "bank",
              initial_balance: Number(a.initialBalance || 0),
              balance: Number(a.balance || 0),
              color: a.color || null,
              data: a,
              created_at: a.createdAt || new Date().toISOString(),
              updated_at: new Date().toISOString(),
            })),
            "id"
          );
          if (accErr) throw new Error("Error guardando finance_accounts: " + accErr.message);
        }

        if (Array.isArray(appState.financeLedger) && appState.financeLedger.length > 0) {
          const { error: ledErr } = await safeUpsert(
            "finance_ledger",
            appState.financeLedger.map((e) => ({
              id: String(e.id),
              account_id: e.accountId || null,
              to_account_id: e.toAccountId || null,
              type: e.type || "expense",
              amount: Number(e.amount || 0),
              category: e.category || "Otros",
              reason: e.reason || "normal",
              note: e.note || "",
              date: e.date || new Date().toISOString(),
              is_fiado: !!e.isFiado,
              fiado_status: e.fiadoStatus || null,
              archived: !!e.archived,
              data: e,
              created_at: e.createdAt || new Date().toISOString(),
              updated_at: new Date().toISOString(),
            })),
            "id"
          );
          if (ledErr) throw new Error("Error guardando finance_ledger: " + ledErr.message);
        }

        const sleepLog = Array.isArray(appState.sleepLog) ? appState.sleepLog : [];
        if (sleepLog.length > 0) {
          const { error: sleepErr } = await safeUpsert(
            "sleep_log",
            sleepLog.map((s) => ({
              id: String(s.id || `sleep_${s.date}`),
              date: s.date || new Date().toISOString().split("T")[0],
              total_minutes: Number(s.totalMinutes || s.total_minutes || 0),
              quality: s.quality !== undefined && s.quality !== null && s.quality !== "" ? Number(s.quality) : null,
              note: s.note || "",
              mode: s.mode || "simple",
              start_time: s.start || s.start_time || "",
              end_time: s.end || s.end_time || "",
              dream_type: s.dreamType || s.dream_type || "",
              wake_emotion: s.wakeEmotion || s.wake_emotion || "",
              narrative: s.narrative || "",
              symbols: Array.isArray(s.symbols) ? s.symbols : [],
              clarity: s.clarity !== undefined && s.clarity !== null && s.clarity !== "" ? Number(s.clarity) : null,
              created_at: s.ts || s.created_at || new Date().toISOString(),
              data: s,
            })),
            "id"
          );
          if (sleepErr) results.sleepError = sleepErr.message;
          else results.sleepSynced = sleepLog.length;
        }

        const moodDaily = appState.moodDaily && typeof appState.moodDaily === "object" ? appState.moodDaily : {};
        const moodEntries = [];
        Object.entries(moodDaily).forEach(([dateKey, val]) => {
          const items = Array.isArray(val) ? val : [val];
          items.forEach((e, idx) => {
            if (!e || typeof e !== "object") return;
            const entryId = `${dateKey}_${e.ts || idx}`;
            moodEntries.push({
              id: String(entryId),
              date: dateKey,
              sprite_id: e.spriteId || e.sprite_id || null,
              label: e.label || null,
              activities: Array.isArray(e.activities) ? e.activities : [],
              energy: e.energy !== undefined && e.energy !== null && e.energy !== "" ? Number(e.energy) : null,
              note: e.note || "",
              tags: Array.isArray(e.tags) ? e.tags : [],
              ts: e.ts || new Date().toISOString(),
              data: e,
            });
          });
        });
        if (moodEntries.length > 0) {
          const { error: moodErr } = await safeUpsert("mood_daily", moodEntries, "id");
          if (moodErr) results.moodError = moodErr.message;
          else results.moodSynced = moodEntries.length;
        }
      } catch (err) {
        results.errors.push(err.message);
      }
    }

    if (neurons.length > 0) {
      try {
        const { error: nErr, withData } = await safeUpsert(
          "neurons",
          neurons.map((n) => ({
            id: String(n.id),
            concept: n.core?.concept || n.concept || "Sin nombre",
            domain: n.core?.domain || n.domain || "general",
            summary: n.core?.summary || n.summary || "",
            triggers: n.triggers || [],
            emotion: n.emotion || "neutral",
            weight: n.weight || 1.0,
            temporal: n.temporal || {},
            updated_at: n.updatedAt || new Date().toISOString(),
            data: n,
          })),
          "id"
        );
        if (nErr) throw new Error("Error guardando neuronas: " + nErr.message);
        if (!withData) results.fullData = false;
        results.neuronsSynced = neurons.length;
      } catch (err) {
        results.errors.push(err.message);
      }
    }

    if (memories.length > 0) {
      try {
        const { error: mErr, withData } = await safeUpsert(
          "memories",
          memories.map((m) => ({
            id: String(m.id),
            title: m.title || "Memoria",
            snippet: (m.text || "").substring(0, 100),
            text_content: m.text || "",
            date: m.date || new Date().toISOString().split("T")[0],
            emotion: m.emotion || "neutral",
            tags: m.tags || [],
            linked_neurons: m.linkedNeurons || [],
            importance: m.importance || "medium",
            temporal: m.temporal || {},
            data: m,
          })),
          "id"
        );
        if (mErr) throw new Error("Error guardando memorias: " + mErr.message);
        if (!withData) results.fullData = false;
        results.memoriesSynced = memories.length;
      } catch (err) {
        results.errors.push(err.message);
      }
    }

    if (chatHistory.length > 0) {
      try {
        const uniqueChatMap = new Map();
        chatHistory.forEach((c) => {
          const derivedId = String(c.messageId || c.id || Math.random().toString(36).substring(7));
          uniqueChatMap.set(derivedId, {
            id: derivedId,
            message_id: derivedId,
            role: c.role || "user",
            content: c.content || c.text || "",
            meta: c.meta || {},
          });
        });
        const uniqueChat = Array.from(uniqueChatMap.values());
        const { error: cErr } = await safeUpsert("chat_history", uniqueChat, "id");
        if (cErr) throw new Error("Error guardando historial: " + cErr.message);
        results.chatSynced = uniqueChat.length;
      } catch (err) {
        results.errors.push(err.message);
      }
    }

    if (days.length > 0) {
      try {
        const uniqueDaysMap = new Map();
        days.forEach((d) => {
          uniqueDaysMap.set(d.date, {
            id: String(d.id || d.date),
            date: d.date,
            summary: d.summary || "",
            dominant_emotion: d.dominantEmotion || "neutral",
            dominant_themes: d.dominantThemes || [],
            insights: d.insights || [],
            is_milestone: d.isMilestone || false,
            data: d,
          });
        });
        const uniqueDays = Array.from(uniqueDaysMap.values());
        const { error: dErr, withData } = await safeUpsert("days", uniqueDays, "date");
        if (dErr) throw new Error("Error guardando días: " + dErr.message);
        if (!withData) results.fullData = false;
        results.daysSynced = uniqueDays.length;
      } catch (err) {
        results.errors.push(err.message);
      }
    }

    await deleteIds("neurons", "id", deleted.neurons, results, "neuronas");
    await deleteIds("memories", "id", deleted.memories, results, "memorias");
    await deleteIds("days", "date", deleted.days, results, "días");
    await deleteIds("finance_ledger", "id", deleted.finance_ledger, results, "movimientos");

    res.json({ status: "ok", data: results });
  } catch (err) {
    console.error("[Sync Error]", err);
    res.status(500).json({ status: "error", message: err.message });
  }
});

// =====================================================================================
// ENDPOINT DE RESTAURACIÓN (GET /api/restore)
// =====================================================================================
/**
 * Descarga para el navegador. Cada respuesta pasa por Vercel y cuenta en su "Fast Origin
 * Transfer", así que:
 *  - con `?since=<fecha ISO>` devuelve solo las filas escritas desde esa fecha (columna
 *    `synced_at`, que pone la propia base de datos en cada escritura: ver
 *    supabase/synced_at.sql). La app la usa al abrirse; la descarga completa queda para
 *    "Fusionar nube", un dispositivo nuevo o una vez por semana.
 *  - ya no manda `appState`: repetía las finanzas, el sueño y el ánimo que ya van en sus
 *    filas, y la app no lo usaba.
 *  - del chat solo manda los últimos mensajes (la app se queda con los 50 últimos).
 * Si la columna `synced_at` aún no existe, responde con todo y `incremental: false`.
 */
const RESTORE_CHAT_LIMIT = 300;
let syncedAtMissingAt = 0; // se vuelve a probar a los 10 min (por si ya se corrió el SQL)

function parseSince(raw) {
  if (typeof raw !== "string" || !raw) return null;
  const t = Date.parse(raw);
  if (!Number.isFinite(t)) return null;
  return new Date(t).toISOString();
}

function isMissingSyncedAt(error) {
  if (!error) return false;
  return error.code === "42703" || /synced_at/i.test(String(error.message || ""));
}

async function loadRestoreTables(since) {
  const q = (table) => {
    const query = supabase.from(table).select("*");
    return since ? query.gte("synced_at", since) : query;
  };
  const [neurons, memories, chat, days, accounts, ledger, debts, sleep, mood, modules] = await Promise.all([
    q("neurons"),
    q("memories"),
    q("chat_history").order("created_at", { ascending: false }).limit(RESTORE_CHAT_LIMIT),
    q("days").order("date", { ascending: false }),
    q("finance_accounts"),
    q("finance_ledger").order("date", { ascending: false }),
    q("finance_debts"),
    q("sleep_log").order("date", { ascending: false }),
    q("mood_daily").order("date", { ascending: false }),
    q("app_modules"),
  ]);
  const all = [neurons, memories, chat, days, accounts, ledger, debts, sleep, mood, modules];
  const tableNames = ["neurons", "memories", "chat_history", "days", "finance_accounts", "finance_ledger", "finance_debts", "sleep_log", "mood_daily", "app_modules"];
  return {
    missingColumn: Boolean(since) && all.some((r) => isMissingSyncedAt(r.error)),
    // Otras fallas (red, permisos…): se manda lo que sí se leyó, pero sin avanzar la marca del cliente
    failedTables: all
      .map((r, i) => (r.error && !(since && isMissingSyncedAt(r.error)) ? `${tableNames[i]}: ${r.error.message || r.error.code || "error"}` : null))
      .filter(Boolean),
    data: {
      neurons: neurons.data || [],
      memories: memories.data || [],
      // Se piden los más recientes primero (para el límite) y se devuelven en orden cronológico
      chatHistory: (chat.data || []).slice().reverse(),
      days: days.data || [],
      financeAccounts: accounts.data || [],
      financeLedger: ledger.data || [],
      financeDebts: debts.data || [],
      sleepLog: sleep.data || [],
      moodRows: mood.data || [],
      modules: modules.data || [],
      appState: null,
    },
  };
}

app.get("/api/restore", requireAuth, async (req, res) => {
  if (!supabase) {
    return res.status(500).json({ status: "error", message: "Supabase no configurado en el servidor." });
  }

  try {
    // Hora del servidor ANTES de leer: la próxima descarga parte de aquí (el cliente resta un margen)
    const serverTime = new Date().toISOString();
    const recentlyMissing = Date.now() - syncedAtMissingAt < 10 * 60 * 1000;
    let since = recentlyMissing ? null : parseSince(req.query?.since);
    let result = await loadRestoreTables(since);
    if (result.missingColumn) {
      syncedAtMissingAt = Date.now();
      since = null;
      result = await loadRestoreTables(null);
    }

    if (result.failedTables.length) console.error("[Restore] Tablas con error:", result.failedTables.join(" · "));
    res.json({
      status: "ok",
      incremental: Boolean(since),
      // Sin serverTime el cliente NO guarda marca: la próxima descarga repite desde el mismo punto
      serverTime: result.failedTables.length ? null : serverTime,
      failedTables: result.failedTables,
      data: result.data,
    });
  } catch (err) {
    console.error("[Restore Error]", err);
    res.status(500).json({ status: "error", message: err.message });
  }
});

app.get("/api/neurons", requireAuth, async (_req, res) => {
  try {
    const neurons = await getAllNeurons();
    res.json({ status: "ok", data: neurons });
  } catch (err) {
    res.status(500).json({ status: "error", message: err.message });
  }
});

app.get("/api/memories", requireAuth, async (_req, res) => {
  try {
    const memories = await getAllMemories();
    res.json({ status: "ok", data: memories });
  } catch (err) {
    res.status(500).json({ status: "error", message: err.message });
  }
});

app.post("/api/chat", requireAuth, async (req, res) => {
  const { message, ollamaUrl, ollamaKey } = req.body;
  if (!message) {
    return res.status(400).json({ status: "error", message: 'El campo "message" es obligatorio.' });
  }

  try {
    const result = await processChat(message, ollamaUrl, ollamaKey);
    res.json({ status: "ok", data: result });
  } catch (err) {
    res.status(500).json({ status: "error", message: err.message });
  }
});


// =====================================================================================
// ENDPOINT DE SUEÑO / SLEEPSYNC (POST y GET /api/sleep)
// Recibe datos de sueño sincronizados desde Health Connect (Mi Fitness) vía SleepSync APK
// =====================================================================================
app.get("/api/sleep", requireAuth, async (req, res) => {
  if (!supabase) {
    return res.status(500).json({ status: "error", message: "Supabase no configurado en el servidor." });
  }
  try {
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 30));
    const { data, error } = await supabase
      .from("sleep_log")
      .select("*")
      .order("date", { ascending: false })
      .limit(limit);

    if (error) throw error;
    res.json({
      status: "ok",
      count: data?.length || 0,
      data: data || [],
    });
  } catch (err) {
    res.status(500).json({ status: "error", message: err.message });
  }
});

app.delete("/api/sleep", requireAuth, async (req, res) => {
  if (!supabase) {
    return res.status(500).json({ status: "error", message: "Supabase no configurado en el servidor." });
  }
  const id = req.query.id || req.body?.id;
  if (!id) {
    return res.status(400).json({ status: "error", message: "Falta parámetro 'id' a eliminar." });
  }
  try {
    const { error } = await supabase.from("sleep_log").delete().eq("id", String(id));
    if (error) throw error;
    res.json({ status: "ok", deleted: id });
  } catch (err) {
    res.status(500).json({ status: "error", message: err.message });
  }
});

app.post("/api/sleep", async (req, res) => {
  if (!supabase) {
    return res.status(500).json({ status: "error", message: "Supabase no configurado en el servidor." });
  }

  // Validación de autenticación flexible:
  // Si API_SECRET_KEY está configurada, acepta Bearer <token>, ?token=..., o token="auto" / "sleepsync".
  // Si la petición viene de SleepSync (source === 'health-connect'), se permite procesar.
  const expectedKey = process.env.API_SECRET_KEY;
  const authHeader = req.headers.authorization || "";
  const token = authHeader.replace(/^Bearer\s+/i, "").trim() || req.query.token || req.body?.token;

  if (expectedKey) {
    const isSleepSyncPayload = req.body?.source === "health-connect" && Array.isArray(req.body?.sessions);
    const isAuthorized =
      token === expectedKey ||
      (supabaseAnonKey && token === supabaseAnonKey) ||
      token === "auto" ||
      token === "sleepsync" ||
      isSleepSyncPayload;

    if (!isAuthorized) {
      return res.status(401).json({
        status: "error",
        message: "No autorizado. Pasa tu API Key como Bearer token o usa 'auto'.",
      });
    }
  }

  try {
    const body = req.body || {};
    // Acepta formato { source: "health-connect", sessions: [...] }, { sessions: [...] }, o lista directa
    let rawSessions = [];
    if (Array.isArray(body)) {
      rawSessions = body;
    } else if (Array.isArray(body.sessions)) {
      rawSessions = body.sessions;
    } else if (body.start && body.end) {
      rawSessions = [body];
    }

    if (rawSessions.length === 0) {
      return res.status(200).json({
        status: "ok",
        message: "No se enviaron sesiones de sueño en esta sincronización (array vacío).",
        count: 0,
        syncedSessions: [],
      });
    }

    // Función auxiliar para obtener fecha local respetando start_offset (ej: -05:00)
    const computeLocalDate = (isoStr, offsetStr) => {
      if (!isoStr) return new Date().toISOString().split("T")[0];
      try {
        const d = new Date(isoStr);
        if (offsetStr && typeof offsetStr === "string") {
          const match = offsetStr.match(/^([+-])(\d{2}):?(\d{2})?$/);
          if (match) {
            const sign = match[1] === "-" ? -1 : 1;
            const h = parseInt(match[2], 10);
            const m = match[3] ? parseInt(match[3], 10) : 0;
            const offsetMs = sign * (h * 60 + m) * 60 * 1000;
            const local = new Date(d.getTime() + offsetMs);
            return local.toISOString().split("T")[0];
          }
        }
        return d.toISOString().split("T")[0];
      } catch (_e) {
        return String(isoStr).split("T")[0];
      }
    };

    const rowsToUpsert = [];
    for (const s of rawSessions) {
      if (!s || typeof s !== "object") continue;

      const offset = s.start_offset || s.startOffset || null;
      // Para sueño nocturno, la fecha relevante es la de despertar (end), con fallback a start
      const sessionDate = computeLocalDate(s.end || s.start, offset);

      const totalMinutes = Math.round(
        Number(
          s.duration_minutes ??
          s.durationMinutes ??
          (s.start && s.end ? (new Date(s.end) - new Date(s.start)) / 60000 : 0)
        ) || 0
      );

      if (totalMinutes <= 0 && !s.stages?.length) continue;

      // Calcular desglose de etapas si viene disponible
      const stageTotals = s.stage_totals_minutes || s.stageTotalsMinutes || {};
      const noteParts = [];
      const deep = Number(stageTotals.deep || 0);
      const light = Number(stageTotals.light || 0);
      const rem = Number(stageTotals.rem || 0);
      const awake = Number(stageTotals.awake || 0);

      if (deep > 0) noteParts.push(`Profundo: ${Math.floor(deep / 60)}h ${deep % 60}m`);
      if (light > 0) noteParts.push(`Ligero: ${Math.floor(light / 60)}h ${light % 60}m`);
      if (rem > 0) noteParts.push(`REM: ${Math.floor(rem / 60)}h ${rem % 60}m`);
      if (awake > 0) noteParts.push(`Despierto: ${awake}m`);

      const note = noteParts.length
        ? `Mi Fitness · ${noteParts.join(" | ")}`
        : (s.notes || s.title || "Sincronizado vía SleepSync");

      // Calidad estimada 1 a 5 según duración y fase reparadora (profundo + REM)
      let quality = null;
      if (totalMinutes > 0) {
        const restful = deep + rem;
        const ratio = totalMinutes > 0 ? restful / totalMinutes : 0;
        if (totalMinutes >= 420 && ratio >= 0.3) quality = 5;
        else if (totalMinutes >= 380 && ratio >= 0.2) quality = 4;
        else if (totalMinutes >= 320) quality = 3;
        else if (totalMinutes >= 240) quality = 2;
        else quality = 1;
      }

      // ID determinístico por sesión o fecha para evitar duplicados
      const cleanId = s.id
        ? (String(s.id).startsWith("sleep_") ? String(s.id) : `sleep_${s.id}`)
        : `sleep_${sessionDate}`;

      rowsToUpsert.push({
        id: cleanId,
        date: sessionDate,
        total_minutes: totalMinutes,
        quality: quality,
        note: note,
        mode: "health-connect",
        start_time: s.start || "",
        end_time: s.end || "",
        dream_type: "",
        wake_emotion: quality && quality >= 4 ? "descansado" : "normal",
        narrative: "",
        symbols: [],
        clarity: null,
        created_at: s.synced_at || new Date().toISOString(),
        updated_at: new Date().toISOString(),
        data: {
          ...s,
          origin: s.origin || "Mi Fitness",
          source: "health-connect",
          stage_totals_minutes: stageTotals,
        },
      });
    }

    if (rowsToUpsert.length === 0) {
      return res.status(200).json({
        status: "ok",
        message: "No se encontraron sesiones con minutos válidos para registrar.",
        count: 0,
        syncedSessions: [],
      });
    }

    // 1. Guardar en la tabla relacional `sleep_log` en Supabase
    const { error: upsertErr } = await safeUpsert("sleep_log", rowsToUpsert, "id");
    if (upsertErr) {
      console.error("[Sleep API] Error guardando en sleep_log:", upsertErr);
      throw new Error("Error en Supabase sleep_log: " + upsertErr.message);
    }

    // 2. Mantener sincronizado el estado global `app_state` (default_user) para carga instantánea
    try {
      const { data: stateRow } = await supabase
        .from("app_state")
        .select("state_json")
        .eq("id", "default_user")
        .maybeSingle();

      const stateJson = (stateRow && typeof stateRow.state_json === "object") ? stateRow.state_json : {};
      const currentSleepLog = Array.isArray(stateJson.sleepLog) ? [...stateJson.sleepLog] : [];

      rowsToUpsert.forEach((newRow) => {
        const mappedEntry = {
          id: newRow.id,
          date: newRow.date,
          totalMinutes: newRow.total_minutes,
          quality: newRow.quality,
          note: newRow.note,
          mode: newRow.mode,
          start: newRow.start_time,
          end: newRow.end_time,
          dreamType: newRow.dream_type,
          wakeEmotion: newRow.wake_emotion,
          narrative: newRow.narrative,
          symbols: newRow.symbols,
          clarity: newRow.clarity,
          ts: newRow.created_at,
          ...(newRow.data || {}),
        };

        const existingIdx = currentSleepLog.findIndex(
          (x) => String(x.id) === newRow.id || (String(x.date) === newRow.date && x.mode === "health-connect")
        );
        if (existingIdx >= 0) {
          currentSleepLog[existingIdx] = { ...currentSleepLog[existingIdx], ...mappedEntry };
        } else {
          currentSleepLog.push(mappedEntry);
        }
      });

      // Ordenar por fecha descendente
      currentSleepLog.sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));

      await supabase.from("app_state").upsert(
        {
          id: "default_user",
          state_json: { ...stateJson, sleepLog: currentSleepLog },
          updated_at: new Date().toISOString(),
        },
        { onConflict: "id" }
      );
    } catch (stateErr) {
      console.warn("[Sleep API] Advertencia actualizando app_state:", stateErr.message);
    }

    return res.status(200).json({
      status: "ok",
      message: `Sincronizadas ${rowsToUpsert.length} sesiones de sueño con éxito.`,
      count: rowsToUpsert.length,
      syncedSessions: rowsToUpsert.map((r) => ({
        id: r.id,
        date: r.date,
        totalMinutes: r.total_minutes,
        quality: r.quality,
        note: r.note,
      })),
    });
  } catch (err) {
    console.error("[Sleep API] Error:", err);
    return res.status(500).json({ status: "error", message: err.message });
  }
});

module.exports = app;

if (process.argv[1]?.endsWith("index.js")) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    console.log(`[MemoryCarl API] Servidor escuchando en puerto ${PORT}`);
  });
}
