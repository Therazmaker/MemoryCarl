package com.memorycarl.widgets

/**
 * Mi Día en el teléfono: qué conviene hacer según dónde estás.
 * Lógica pura (sin Android), así se prueba en la JVM. Los lugares y lo que se puede hacer en cada uno
 * son los mismos de la app web (src/agenda/agendaEngine.js).
 */
object Agenda {
    val PLACES = listOf("work", "bus", "walk", "home")

    private val allows = mapOf(
        "work" to setOf("any", "phone", "call", "computer"),
        "bus" to setOf("phone", "any"),
        "walk" to setOf("call"),
        "home" to setOf("any", "phone", "call", "computer", "home"),
        "out" to setOf("out", "phone", "call"),
    )

    fun fits(place: String, needs: String): Boolean = allows[place]?.contains(needs.ifBlank { "any" }) == true

    fun label(place: String): String = when (place) {
        "work" -> "💼 En el trabajo"
        "bus" -> "🚌 En el bus"
        "walk" -> "🚶 Caminando"
        "home" -> "🏠 En casa"
        "out" -> "🛍️ En la calle"
        else -> "📍 $place"
    }

    data class Nudge(val title: String, val body: String, val task: TaskInfo?)

    /**
     * La próxima tarea de Mi Día (ids "ag_") que sirve aquí: primero las atrasadas, luego por hora.
     * En el bus o caminando solo cosas cortas (45 min o menos).
     */
    fun pick(tasks: List<TaskInfo>, place: String, now: Long, endOfDay: Long): TaskInfo? {
        val moving = place == "bus" || place == "walk"
        return tasks
            .filter { it.id.startsWith("ag_") && fits(place, it.needs) }
            .filter { (it.remindAt ?: Long.MAX_VALUE) <= endOfDay }
            .filter { !moving || it.minutes <= 45 }
            .sortedWith(compareBy<TaskInfo>({ if ((it.remindAt ?: 0L) < now - 3_600_000L) 0 else 1 }, { it.remindAt ?: Long.MAX_VALUE }))
            .firstOrNull()
    }

    /** El aviso que sale al tocar un lugar ("🚶 Te bajaste del bus · ~12 min a casa…"). */
    fun nudge(tasks: List<TaskInfo>, place: String, now: Long, endOfDay: Long, walkMin: Int): Nudge {
        val t = pick(tasks, place, now, endOfDay)
        val title = when (place) {
            "walk" -> "🚶 Te bajaste del bus"
            "bus" -> "🚌 En el bus"
            "home" -> "🏠 Llegaste a casa"
            "work" -> "💼 En el trabajo"
            else -> label(place)
        }
        val lead = if (place == "walk" && walkMin > 0) "~$walkMin min a casa. " else ""
        val body = if (t == null) {
            lead + if (place == "home") "Nada pendiente para ahora. Descansa 😌" else "Nada que hacer aquí. Disfruta el rato 😌"
        } else {
            buildString {
                append(lead)
                append("¿Aprovechas? ")
                append(t.text)
                if (t.minutes > 0) append(" (${t.minutes} min)")
                if (t.firstStep.isNotBlank()) append("\nA) ").append(t.firstStep)
            }
        }
        return Nudge(title, body, t)
    }

    // ---------------------------------------------------------------- preguntas de energía

    /**
     * Cuándo preguntar "¿Cómo vas de energía?": cada [everyH] horas desde la última respuesta
     * (o pregunta), dentro del horario [fromMin]–[toMin] (minutos del día). null si están apagadas.
     */
    fun nextAskAt(now: Long, lastAt: Long, everyH: Int, fromMin: Int, toMin: Int): Long? {
        if (everyH <= 0) return null
        val base = if (lastAt > 0) lastAt + everyH * 3_600_000L else now
        val cand = java.util.Calendar.getInstance().apply { timeInMillis = maxOf(base, now + 60_000L) }
        val m = cand.get(java.util.Calendar.HOUR_OF_DAY) * 60 + cand.get(java.util.Calendar.MINUTE)
        fun at(dayOffset: Int, min: Int): Long = java.util.Calendar.getInstance().apply {
            timeInMillis = cand.timeInMillis
            add(java.util.Calendar.DAY_OF_YEAR, dayOffset)
            set(java.util.Calendar.HOUR_OF_DAY, min / 60)
            set(java.util.Calendar.MINUTE, min % 60)
            set(java.util.Calendar.SECOND, 0)
            set(java.util.Calendar.MILLISECOND, 0)
        }.timeInMillis
        return when {
            m < fromMin -> at(0, fromMin)
            m > toMin -> at(1, fromMin)
            else -> cand.timeInMillis
        }
    }

    /** "08:30" → 510 */
    fun parseHM(s: String?, fallback: Int): Int {
        val p = (s ?: "").split(":")
        val h = p.getOrNull(0)?.toIntOrNull() ?: return fallback
        val m = p.getOrNull(1)?.take(2)?.toIntOrNull() ?: return fallback
        return (h * 60 + m).coerceIn(0, 1439)
    }
}
