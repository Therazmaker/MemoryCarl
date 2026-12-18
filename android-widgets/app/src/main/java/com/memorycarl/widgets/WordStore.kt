package com.memorycarl.widgets

import android.content.Context
import org.json.JSONObject

/** El diccionario (se carga una vez, en otro hilo) y tus palabras. */
object Words {
    @Volatile
    var model: WordModel? = null
        private set
    private var loading = false
    private const val PREFS = "mc_words"
    private const val MAX_USER = 2000
    private var user: HashMap<String, Int>? = null

    fun load(ctx: Context) {
        if (model != null || loading) return
        loading = true
        val app = ctx.applicationContext
        Thread {
            try {
                val map = app.assets.open("es_words.txt").bufferedReader(Charsets.UTF_8).useLines { WordModel.parse(it) }
                model = WordModel(map)
            } catch (e: Exception) {
                // sin diccionario: el teclado escribe igual, sin sugerencias
            } finally {
                loading = false
            }
        }.start()
    }

    @Synchronized
    fun user(ctx: Context): Map<String, Int> {
        user?.let { return it }
        val m = HashMap<String, Int>()
        try {
            val o = JSONObject(ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("user", "{}") ?: "{}")
            for (k in o.keys()) m[k] = o.optInt(k)
        } catch (e: Exception) {
            // vacío
        }
        user = m
        return m
    }

    /** Aprende una palabra que escribiste (y que quedó así). */
    @Synchronized
    fun learn(ctx: Context, word: String, times: Int = 1) {
        val w = word.lowercase()
        if (w.length < 2 || w.length > 30 || w.any { !it.isLetter() }) return
        val m = user(ctx) as HashMap<String, Int>
        m[w] = ((m[w] ?: 0) + times).coerceAtMost(1000)
        if (m.size > MAX_USER) {
            m.entries.sortedBy { it.value }.take(m.size - MAX_USER).forEach { m.remove(it.key) }
        }
        val o = JSONObject()
        for ((k, v) in m) o.put(k, v)
        ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("user", o.toString()).apply()
    }

    /** La palabra que estás escribiendo (letras justo antes del cursor). */
    fun currentWord(before: CharSequence): String {
        var i = before.length
        while (i > 0 && before[i - 1].isLetter()) i--
        return before.substring(i)
    }
}
