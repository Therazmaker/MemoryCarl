package com.memorycarl.widgets

import org.json.JSONObject
import kotlin.math.ln
import kotlin.math.sqrt

/**
 * 🎯 Tu mapa de calor: dónde cae TU dedo cuando quieres cada letra. Las distancias se miden
 * desde el centro dibujado de la tecla, en "teclas" (dx en anchos, dy en altos), así sirve
 * aunque gires el teléfono o cambie el tamaño.
 *
 * Para decidir qué tecla quisiste se juntan dos cosas:
 * - qué tan cerca está el toque de tu centro real de cada tecla (lo aprendido), y
 * - qué tan probable es esa letra ahí (lo que llevas de la palabra), con un tope para que un
 *   toque bien al centro de una tecla nunca se cambie por otra.
 */
class TouchModel {
    class Stats(var n: Double = 0.0, var mx: Double = 0.0, var my: Double = 0.0, var m2x: Double = 0.0, var m2y: Double = 0.0)

    /** Un posible destino: la letra y dónde cayó el toque respecto de su centro dibujado. */
    data class Cand(val c: Char, val dx: Double, val dy: Double)

    private val stats = HashMap<Char, Stats>()

    val samples: Int get() = stats.values.sumOf { it.n }.toInt()
    fun count(c: Char): Int = stats[c.lowercaseChar()]?.n?.toInt() ?: 0
    fun letters(): Set<Char> = stats.keys

    /** Anota un toque que sí era esa letra (la palabra quedó bien). */
    fun add(c: Char, dx: Double, dy: Double) {
        if (dx.isNaN() || dy.isNaN() || kotlin.math.abs(dx) > 1.5 || kotlin.math.abs(dy) > 1.5) return
        val s = stats.getOrPut(c.lowercaseChar()) { Stats() }
        // Se va olvidando lo muy viejo: así se adapta si cambias de funda o de forma de agarrar
        if (s.n >= CAP) {
            val k = (CAP - 1) / s.n
            s.n *= k
            s.m2x *= k
            s.m2y *= k
        }
        s.n += 1
        val ddx = dx - s.mx
        s.mx += ddx / s.n
        s.m2x += ddx * (dx - s.mx)
        val ddy = dy - s.my
        s.my += ddy / s.n
        s.m2y += ddy * (dy - s.my)
    }

    /** Tu desvío general (todas las letras juntas): sirve para las letras con pocos toques. */
    private fun global(): Pair<Double, Double> {
        var n = 0.0
        var x = 0.0
        var y = 0.0
        for (s in stats.values) {
            n += s.n
            x += s.mx * s.n
            y += s.my * s.n
        }
        return if (n < 1) 0.0 to 0.0 else (x / n) to (y / n)
    }

    /** Dónde está tu centro real de la letra (respecto del dibujado). */
    fun offset(c: Char): Pair<Double, Double> {
        val (gx, gy) = global()
        val s = stats[c.lowercaseChar()] ?: return (gx * GLOBAL_TRUST) to (gy * GLOBAL_TRUST)
        val w = s.n / (s.n + PRIOR_N)
        return (s.mx * w + gx * GLOBAL_TRUST * (1 - w)) to (s.my * w + gy * GLOBAL_TRUST * (1 - w))
    }

    /** Qué tan desparramados caen tus toques en esa letra. */
    fun spread(c: Char): Pair<Double, Double> {
        val s = stats[c.lowercaseChar()]
        if (s == null || s.n < 2) return SIGMA to SIGMA
        val w = s.n / (s.n + PRIOR_N)
        val sx = sqrt(s.m2x / s.n) * w + SIGMA * (1 - w)
        val sy = sqrt(s.m2y / s.n) * w + SIGMA * (1 - w)
        return sx.coerceIn(MIN_SIGMA, MAX_SIGMA) to sy.coerceIn(MIN_SIGMA, MAX_SIGMA)
    }

    /** log de "qué tan creíble es que quisieras c" según dónde cayó el dedo. */
    fun logLik(cand: Cand): Double {
        val (ox, oy) = offset(cand.c)
        val (sx, sy) = spread(cand.c)
        val zx = (cand.dx - ox) / sx
        val zy = (cand.dy - oy) / sy
        return -0.5 * (zx * zx + zy * zy) - ln(sx) - ln(sy)
    }

    /**
     * La tecla que más probablemente quisiste. letters = qué tan probable es cada letra ahí
     * (vacío = solo cuenta el toque). Devuelve el índice en cands.
     */
    fun choose(cands: List<Cand>, letters: Map<Char, Double> = emptyMap()): Int {
        if (cands.size <= 1) return 0
        val best = cands.maxOf { letters[it.c] ?: 0.0 }
        var bi = 0
        var bs = Double.NEGATIVE_INFINITY
        cands.forEachIndexed { i, c ->
            var score = logLik(c)
            if (best > 0) {
                val p = (letters[c.c] ?: 0.0) + FLOOR
                score += LM_WEIGHT * ln(p / (best + FLOOR)).coerceAtLeast(-LM_CAP)
            }
            if (score > bs) {
                bs = score
                bi = i
            }
        }
        return bi
    }

    fun clear() = stats.clear()

    fun toJson(): JSONObject {
        val o = JSONObject()
        for ((c, s) in stats) {
            o.put(c.toString(), org.json.JSONArray().put(s.n).put(s.mx).put(s.my).put(s.m2x).put(s.m2y))
        }
        return o
    }

    companion object {
        const val CAP = 300.0
        const val PRIOR_N = 8.0
        const val GLOBAL_TRUST = 0.7
        const val SIGMA = 0.42
        const val MIN_SIGMA = 0.22
        const val MAX_SIGMA = 0.8
        const val LM_WEIGHT = 0.6
        /** Lo más que la letra probable puede pesar: un toque al centro de otra tecla gana igual. */
        const val LM_CAP = 2.0
        const val FLOOR = 0.002

        fun fromJson(o: JSONObject?): TouchModel {
            val m = TouchModel()
            if (o == null) return m
            for (k in o.keys()) {
                val a = o.optJSONArray(k) ?: continue
                if (k.length != 1 || a.length() < 5) continue
                m.stats[k[0]] = Stats(a.optDouble(0), a.optDouble(1), a.optDouble(2), a.optDouble(3), a.optDouble(4))
            }
            return m
        }
    }
}
