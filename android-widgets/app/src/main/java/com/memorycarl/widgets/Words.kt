package com.memorycarl.widgets

import kotlin.math.ln

/**
 * ✍️ Sugerencias y autocorrección suave del Teclado Carl. Un diccionario de español (30 mil
 * palabras con su frecuencia) más las palabras que tú usas. Nada sale del teléfono.
 *
 * - Sugiere: completar la palabra, ponerle la tilde o corregir una letra (las teclas vecinas
 *   cuentan menos como error, porque es lo que pasa al escribir rápido).
 * - Autocorrige al poner espacio solo si lo que escribiste no es una palabra conocida y hay una
 *   corrección clara. ⌫ justo después lo deshace y aprende tu palabra.
 */
class WordModel(entries: Map<String, Long>) {
    private class Entry(val word: String, val key: String, val freq: Long)

    private val byKey: Map<String, List<Entry>>
    private val sortedKeys: List<Entry>
    private val byLength: Map<Int, List<Entry>>
    private val known: Set<String>

    init {
        val list = entries.map { (w, f) -> Entry(w, strip(w), f) }
        byKey = list.groupBy { it.key }
        sortedKeys = list.sortedBy { it.key }
        byLength = list.groupBy { it.key.length }
        known = entries.keys
    }

    val size get() = known.size

    fun isKnown(w: String): Boolean = w.lowercase() in known

    /** Candidatos ordenados (sin repetir), con lo mejor primero. user = tus palabras y cuántas veces. */
    fun suggest(typed: String, user: Map<String, Int> = emptyMap(), n: Int = 3): List<String> =
        ranked(typed, user).map { it.first }.take(n)

    /** Lista con su costo (0 = igual; menos es mejor). */
    fun ranked(typed: String, user: Map<String, Int> = emptyMap()): List<Pair<String, Double>> {
        val t = typed.lowercase()
        val tk = strip(t)
        if (tk.isEmpty()) return emptyList()
        val scores = HashMap<String, Double>()
        fun add(word: String, freq: Long, cost: Double) {
            val bonus = (user[word] ?: 0).coerceAtMost(20) * 0.6
            val s = cost * 4.0 - ln(freq.toDouble() + 1.0) - bonus
            val prev = scores[word]
            if (prev == null || s < prev) scores[word] = s
        }
        // 1) Lo mismo con o sin tilde
        byKey[tk]?.forEach { e -> add(e.word, e.freq, if (e.word == t) 0.0 else 0.15) }
        // 2) Completar (prefijo, sin mirar tildes)
        var i = lowerBound(tk)
        var taken = 0
        while (i < sortedKeys.size && taken < 400) {
            val e = sortedKeys[i]
            if (!e.key.startsWith(tk)) break
            if (e.key.length > tk.length) add(e.word, e.freq, 0.9 + 0.08 * (e.key.length - tk.length))
            i++
            taken++
        }
        // 3) Una letra mal (vecinas cuentan menos), una de más, una de menos o dos cambiadas
        if (tk.length >= 2) {
            // Con 2–3 letras no se proponen palabras más cortas ("ma" no es "a")
            val shortest = if (tk.length <= 3) tk.length else tk.length - 1
            for (len in shortest..(tk.length + 1)) {
                for (e in byLength[len] ?: continue) {
                    val c = editCost(tk, e.key)
                    // Con 2–3 letras lo más probable es que estés a mitad de palabra: completar pesa más
                    if (c <= 1.0) add(e.word, e.freq, c + 0.2 + (when { tk.length <= 2 -> 0.9; tk.length == 3 -> 0.5; else -> 0.0 }))
                }
            }
        }
        // Tus palabras que no están en el diccionario
        for ((w, count) in user) {
            if (w in known || count < 1) continue
            val k = strip(w)
            val cost = when {
                k == tk -> if (w == t) 0.0 else 0.15
                k.startsWith(tk) && k.length > tk.length -> 0.9 + 0.08 * (k.length - tk.length)
                tk.length >= 2 && kotlin.math.abs(k.length - tk.length) <= 1 -> editCost(tk, k).let { if (it <= 1.0) it + 0.2 else -1.0 }
                else -> -1.0
            }
            if (cost >= 0) add(w, 50L * count, cost)
        }
        return scores.entries.sortedBy { it.value }.map { it.key to it.value }
    }

    /** La corrección al poner espacio, o null si mejor dejarlo como está. */
    fun autocorrect(typed: String, user: Map<String, Int> = emptyMap()): String? {
        if (typed.length < 2 || typed.any { !it.isLetter() }) return null
        // TODO EN MAYÚSCULAS y nombres a mitad de palabra: no se tocan
        if (typed.length > 1 && typed.drop(1).any { it.isUpperCase() }) return null
        val t = typed.lowercase()
        if (t in known || (user[t] ?: 0) > 0) return null
        val tk = strip(t)
        // Tilde que falta: siempre
        byKey[tk]?.maxByOrNull { it.freq }?.let { return keepCase(typed, it.word) }
        if (tk.length < 3) return null
        var best: Entry? = null
        var bestScore = Double.MAX_VALUE
        for (len in (tk.length - 1)..(tk.length + 1)) {
            for (e in byLength[len] ?: continue) {
                val c = editCost(tk, e.key)
                if (c > 1.0) continue
                val s = c * 4.0 - ln(e.freq.toDouble() + 1.0)
                if (s < bestScore) { bestScore = s; best = e }
            }
        }
        val b = best ?: return null
        // Solo palabras bastante comunes (las raras no se imponen)
        if (b.freq < 2000) return null
        return keepCase(typed, b.word)
    }

    private val firstLetters: Map<Char, Double> by lazy {
        val sums = HashMap<Char, Double>()
        for (e in sortedKeys) e.key.firstOrNull()?.takeIf { it.isLetter() }?.let { sums[it] = (sums[it] ?: 0.0) + kotlin.math.sqrt(e.freq.toDouble()) }
        val total = sums.values.sum()
        if (total <= 0.0) emptyMap() else sums.mapValues { it.value / total }
    }

    @Volatile private var nextCache: Pair<String, Map<Char, Double>>? = null

    /**
     * Qué tan probable es cada letra después de lo que llevas de la palabra (sin tildes; la ñ
     * cuenta aparte). Suma 1. Sirve para que la tecla probable "crezca" sin que se note.
     */
    fun nextLetters(prefix: String): Map<Char, Double> {
        val p = strip(prefix)
        if (p.isEmpty()) return firstLetters
        nextCache?.let { if (it.first == p) return it.second }
        val sums = HashMap<Char, Double>()
        var i = lowerBound(p)
        var seen = 0
        while (i < sortedKeys.size && seen < 6000) {
            val e = sortedKeys[i]
            if (!e.key.startsWith(p)) break
            if (e.key.length > p.length) {
                val c = e.key[p.length]
                if (c.isLetter()) sums[c] = (sums[c] ?: 0.0) + kotlin.math.sqrt(e.freq.toDouble())
            }
            i++
            seen++
        }
        val total = sums.values.sum()
        val out = if (total <= 0.0) emptyMap() else sums.mapValues { it.value / total }
        nextCache = p to out
        return out
    }

    private fun lowerBound(k: String): Int {
        var lo = 0
        var hi = sortedKeys.size
        while (lo < hi) {
            val mid = (lo + hi) ushr 1
            if (sortedKeys[mid].key < k) lo = mid + 1 else hi = mid
        }
        return lo
    }

    companion object {
        /** Minúsculas y sin tildes (la ñ se queda: "ano" no es "año"). */
        fun strip(s: String): String {
            val sb = StringBuilder(s.length)
            for (c in s.lowercase()) sb.append(strip1(c))
            return sb.toString()
        }

        private fun strip1(c: Char): Char = when (c) {
            'á', 'à', 'ä', 'â' -> 'a'
            'é', 'è', 'ë', 'ê' -> 'e'
            'í', 'ì', 'ï', 'î' -> 'i'
            'ó', 'ò', 'ö', 'ô' -> 'o'
            'ú', 'ù', 'ü', 'û' -> 'u'
            else -> c
        }

        private val ROWS = listOf("qwertyuiop", "asdfghjklñ", "zxcvbnm")

        /** Teclas vecinas en el teclado (incluye las de la fila de arriba y de abajo). */
        val NEIGHBORS: Map<Char, Set<Char>> = run {
            val pos = HashMap<Char, Pair<Int, Int>>()
            ROWS.forEachIndexed { r, row -> row.forEachIndexed { c, ch -> pos[ch] = r to c } }
            pos.mapValues { (ch, rc) ->
                pos.filter { (o, orc) -> o != ch && kotlin.math.abs(orc.first - rc.first) <= 1 && kotlin.math.abs(orc.second - rc.second) <= 1 }.keys
            }
        }

        private fun subCost(a: Char, b: Char): Double = if (NEIGHBORS[a]?.contains(b) == true) 0.6 else 1.0

        /**
         * Costo de pasar de a a b con UN cambio como mucho (más de uno = 9): letra vecina 0.6,
         * otra letra 1, una de más o de menos 1, dos letras cambiadas de lugar 0.8.
         */
        fun editCost(a: String, b: String): Double {
            if (a == b) return 0.0
            val la = a.length
            val lb = b.length
            if (la == lb) {
                var i = 0
                while (i < la && a[i] == b[i]) i++
                if (i == la) return 0.0
                // cambiadas de lugar
                if (i + 1 < la && a[i] == b[i + 1] && a[i + 1] == b[i] && a.regionMatches(i + 2, b, i + 2, la - i - 2)) return 0.8
                return if (a.regionMatches(i + 1, b, i + 1, la - i - 1)) subCost(a[i], b[i]) else 9.0
            }
            if (kotlin.math.abs(la - lb) != 1) return 9.0
            val s = if (la < lb) a else b
            val l = if (la < lb) b else a
            var i = 0
            while (i < s.length && s[i] == l[i]) i++
            return if (s.regionMatches(i, l, i + 1, s.length - i)) 1.0 else 9.0
        }

        fun keepCase(typed: String, word: String): String =
            if (typed.firstOrNull()?.isUpperCase() == true) word.replaceFirstChar { it.uppercaseChar() } else word

        fun parse(lines: Sequence<String>): Map<String, Long> {
            val out = HashMap<String, Long>(40000)
            for (line in lines) {
                val sp = line.indexOf(' ')
                if (sp <= 0) continue
                val w = line.substring(0, sp)
                val f = line.substring(sp + 1).trim().toLongOrNull() ?: continue
                if (f > (out[w] ?: 0L)) out[w] = f
            }
            return out
        }
    }
}
