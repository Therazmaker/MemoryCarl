package com.memorycarl.widgets

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/**
 * 💬 Memoria corta de cada chat 1 a 1, solo en el teléfono. En pantalla caben ~10 mensajes;
 * cada vez que el teclado mira el chat junta lo nuevo con lo que ya vio, así «Responder» lee
 * bastante más de la conversación. Nunca grupos.
 */
object ChatHistory {
    private const val PREFS = "mc_chat_hist"
    const val MAX_KEEP = 60
    const val FOR_PROMPT = 40

    /** Junta lo guardado con lo que se ve ahora, respetando el orden (empalma por donde coinciden). */
    fun merge(old: List<ChatMessage>, cur: List<ChatMessage>, max: Int = MAX_KEEP): List<ChatMessage> {
        if (old.isEmpty()) return cur.takeLast(max)
        if (cur.isEmpty()) return old.takeLast(max)
        // Lo de ahora ya estaba (mismo chat o subiste a mirar)
        if (java.util.Collections.indexOfSubList(old, cur) >= 0) return old.takeLast(max)
        // El final de lo guardado = el comienzo de lo de ahora
        for (k in minOf(old.size, cur.size) downTo 1) {
            if (old.subList(old.size - k, old.size) == cur.subList(0, k)) return (old + cur.drop(k)).takeLast(max)
        }
        // Lo de ahora es más viejo que lo guardado (subiste): va antes
        for (k in minOf(old.size, cur.size) downTo 1) {
            if (cur.subList(cur.size - k, cur.size) == old.subList(0, k)) return (cur.dropLast(k) + old).takeLast(max)
        }
        return (old + cur).takeLast(max)
    }

    private fun key(chat: ChatSnapshot) = chat.app + "|" + PeopleMatch.norm(chat.title)

    private fun load(ctx: Context, key: String): List<ChatMessage> = try {
        val a = JSONArray(ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(key, "[]"))
        (0 until a.length()).map { a.getJSONObject(it) }.map { ChatMessage(it.optBoolean("me"), it.optString("t")) }
    } catch (e: Exception) {
        emptyList()
    }

    /** Guarda lo que se ve y devuelve el chat con su historia (hasta [limit] mensajes). */
    @Synchronized
    fun remember(ctx: Context, chat: ChatSnapshot, limit: Int = FOR_PROMPT): ChatSnapshot {
        if (chat.isGroup || chat.title.isBlank()) return chat
        val k = key(chat)
        val all = merge(load(ctx, k), chat.messages)
        val a = JSONArray()
        all.forEach { a.put(JSONObject().put("me", it.fromMe).put("t", it.text)) }
        ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(k, a.toString()).apply()
        return chat.copy(messages = all.takeLast(limit))
    }
}
