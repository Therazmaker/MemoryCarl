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
}
