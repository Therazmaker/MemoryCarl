package com.memorycarl.widgets

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * 👥 Teclado Carl → Personas. Al cerrar el teclado en un chat 1 a 1 con alguien de tus Personas,
 * manda a MemoryCarl lo nuevo del chat (los mensajes y los datos clave que saca la IA).
 * Con alguien que no está en Personas no manda nada: el teclado te pregunta si lo registras.
 * Nunca en grupos.
 */
object ChatLearn {
    private const val PREFS = "mc_chat_learn"
    private const val MAX_SEEN = 40

    private fun prefs(ctx: Context) = ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun keyOf(chat: ChatSnapshot, person: Person?): String =
        person?.id?.takeIf { it.isNotBlank() } ?: ("t:" + PeopleMatch.norm(chat.title))

    private fun sig(m: ChatMessage) = (if (m.fromMe) "1" else "0") + m.text

    /** Los mensajes que todavía no se mandaron (comparando con lo último que se vio de ese chat). */
    fun newMessages(chat: ChatSnapshot, seen: List<String>): List<ChatMessage> {
        val known = seen.toHashSet()
        return chat.messages.filter { sig(it) !in known }
    }

    private fun seen(ctx: Context, key: String): List<String> = try {
        val a = JSONArray(prefs(ctx).getString("seen:$key", "[]"))
        (0 until a.length()).map { a.optString(it) }
    } catch (e: Exception) {
        emptyList()
    }

    private fun remember(ctx: Context, key: String, chat: ChatSnapshot) {
        val all = (seen(ctx, key) + chat.messages.map { sig(it) }).distinct().takeLast(MAX_SEEN)
        prefs(ctx).edit().putString("seen:$key", JSONArray(all).toString()).apply()
    }

    // ------------------------------------------------------------------ nuevos (preguntar)

    /** Nombre limpio para registrar ("Ani 🌸" → "Ani"). */
    fun cleanName(title: String): String {
        val s = title.replace(Regex("\\([^)]*\\)|\\[[^\\]]*\\]"), " ").replace(Regex("[^\\p{L}\\p{N}\\s'.-]"), " ")
            .replace(Regex("\\s+"), " ").trim()
        return s.ifBlank { title.trim() }.take(60)
    }

    /** Personas que registraste desde el teclado (aún no llegan en el resumen): título → nombre. */
    fun registered(ctx: Context, title: String): String? = prefs(ctx).getString("reg:" + PeopleMatch.norm(title), null)

    fun register(ctx: Context, title: String, name: String) {
        prefs(ctx).edit().putString("reg:" + PeopleMatch.norm(title), name).apply()
        Store.enqueue(ctx, "person_new", JSONObject().put("name", name).put("alias", title))
        SyncWorker.now(ctx)
    }

    /** "No, gracias": no vuelve a preguntar por ese chat. */
    fun dismissed(ctx: Context, title: String): Boolean = prefs(ctx).getBoolean("no:" + PeopleMatch.norm(title), false)
    fun dismiss(ctx: Context, title: String) = prefs(ctx).edit().putBoolean("no:" + PeopleMatch.norm(title), true).apply()

    // ------------------------------------------------------------------ mandar lo nuevo

    /**
     * Manda lo nuevo del chat (en un hilo aparte). Solo si es alguien de Personas (o que registraste)
     * y hay mensajes que no se mandaron antes. Devuelve true si dejó algo en la cola.
     */
    fun send(ctx: Context, chat: ChatSnapshot, person: Person?): Boolean {
        if (!KeyboardPrefs.learn(ctx) || chat.isGroup || chat.messages.isEmpty()) return false
        val name = person?.name ?: registered(ctx, chat.title) ?: return false
        val key = keyOf(chat, person)
        val fresh = newMessages(chat, seen(ctx, key))
        if (fresh.isEmpty()) return false
        // La IA solo mira si hay algo nuevo de la otra persona (o algo que José prometió)
        val findings = if (KeyboardPrefs.geminiKey(ctx).isNotBlank()) {
            KeyboardAi.findings(ctx, chat, person ?: Person("", name)).getOrNull() ?: JSONArray()
        } else JSONArray()
        val msgs = JSONArray()
        chat.messages.takeLast(20).forEach { msgs.put(JSONObject().put("me", it.fromMe).put("text", it.text)) }
        val data = JSONObject()
            .put("title", chat.title)
            .put("app", chat.app)
            .put("messages", msgs)
            .put("findings", findings)
        person?.id?.takeIf { it.isNotBlank() }?.let { data.put("personId", it) }
        Store.enqueue(ctx, "chat_note", data)
        remember(ctx, key, chat)
        prefs(ctx).edit().putLong("lastSentAt", System.currentTimeMillis()).putInt("sent", sentCount(ctx) + 1).apply()
        SyncWorker.now(ctx)
        return true
    }

    fun sentCount(ctx: Context): Int = prefs(ctx).getInt("sent", 0)
    fun lastSentAt(ctx: Context): Long = prefs(ctx).getLong("lastSentAt", 0L)

    fun today(): String = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())
}
