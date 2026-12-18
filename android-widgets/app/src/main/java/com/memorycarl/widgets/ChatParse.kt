package com.memorycarl.widgets

import org.json.JSONArray
import org.json.JSONObject
import java.text.Normalizer

/** Un pedazo de texto en pantalla, con dónde está (lo que entrega el servicio de accesibilidad). */
data class ScreenNode(
    val text: String,
    val viewId: String = "",
    val left: Int = 0,
    val top: Int = 0,
    val right: Int = 0,
    val bottom: Int = 0,
    val editable: Boolean = false,
)

data class ChatMessage(val fromMe: Boolean, val text: String)

/** Lo que se ve del chat abierto: con quién, si es grupo y los últimos mensajes. */
/**
 * surelyOneToOne: hay una señal de chat 1 a 1 (en WhatsApp por cómo es la pantalla; en las demás,
 * "en línea", "última vez"… debajo del nombre). Sin eso, nada se manda solo a Personas.
 */
data class ChatSnapshot(val app: String, val title: String, val isGroup: Boolean, val messages: List<ChatMessage>, val surelyOneToOne: Boolean = !isGroup)

/**
 * Entiende la pantalla de un chat sin nada de Android (así se prueba sola). WhatsApp se lee por
 * los nombres de sus piezas; Telegram, Instagram y Messenger por dónde está cada texto.
 */
object ChatParse {
    val APPS: Map<String, String> = mapOf(
        "com.whatsapp" to "WhatsApp",
        "com.whatsapp.w4b" to "WhatsApp Business",
        "org.telegram.messenger" to "Telegram",
        "org.telegram.messenger.web" to "Telegram",
        "com.instagram.android" to "Instagram",
        "com.facebook.orca" to "Messenger",
    )

    const val MAX_MESSAGES = 15

    fun isChatApp(pkg: String?): Boolean = pkg != null && pkg in APPS

    private val TIME = Regex("^\\d{1,2}:\\d{2}(\\s*[ap]\\.?\\s?m\\.?)?$", RegexOption.IGNORE_CASE)
    private val DATE = Regex("^(\\d{1,2} de [a-záéíóú]+( de \\d{4})?|\\d{1,2}/\\d{1,2}/\\d{2,4}|[a-z]+ \\d{1,2}, \\d{4})$", RegexOption.IGNORE_CASE)
    private val SYSTEM = Regex(
        "^(hoy|ayer|today|yesterday|lunes|martes|miércoles|jueves|viernes|sábado|domingo|en línea|online|escribiendo…?|typing…?|" +
            "grabando audio…?|mensaje|escribe un mensaje|message|\\d+ mensajes? no leídos?|\\d+ unread messages?)$",
        RegexOption.IGNORE_CASE,
    )
    private val ONE_TO_ONE_SUBTITLE = Regex("en l[ií]nea|online|[uú]lt(ima|\\.)? vez|last seen|activ[oa]|active|visto|seen|hace \\d+|\\d+\\s*(min|h)\\b", RegexOption.IGNORE_CASE)
    private val GROUP_SUBTITLE = Regex("\\d+\\s+(miembros|members|participantes|participants|suscriptores|subscribers|personas|people|integrantes)", RegexOption.IGNORE_CASE)
    // Botones de la barra (Atrás, llamar…) que no son el nombre del chat
    private val NAV = Regex(
        "^(atrás|volver|navegar hacia arriba|back|go back|navigate up|más opciones|more options|menú|menu|llamada|llamada de voz|videollamada|" +
            "call|voice call|video call|buscar|search|información|info)$",
        RegexOption.IGNORE_CASE,
    )

    /** Textos que no son mensajes: horas, fechas, avisos de la app. */
    fun isNoise(t: String): Boolean {
        val s = t.trim()
        if (s.isEmpty()) return true
        if (TIME.matches(s) || DATE.matches(s) || SYSTEM.matches(s) || NAV.matches(s)) return true
        if (s.contains("cifrado de extremo a extremo", ignoreCase = true) || s.contains("end-to-end encrypted", ignoreCase = true)) return true
        return false
    }

    /** Mío si la burbuja está más pegada a la derecha que a la izquierda. */
    fun isMine(n: ScreenNode, screenW: Int): Boolean = (screenW - n.right) < n.left

    fun parse(pkg: String, nodes: List<ScreenNode>, screenW: Int, screenH: Int): ChatSnapshot? {
        if (!isChatApp(pkg)) return null
        val app = APPS[pkg] ?: pkg
        return if (pkg.startsWith("com.whatsapp")) parseWhatsApp(app, nodes, screenW) ?: parseGeneric(app, nodes, screenW, screenH)
        else parseGeneric(app, nodes, screenW, screenH)
    }

    private fun idIs(n: ScreenNode, vararg names: String) = names.any { n.viewId.endsWith("/$it") }

    private fun parseWhatsApp(app: String, nodes: List<ScreenNode>, screenW: Int): ChatSnapshot? {
        val title = nodes.firstOrNull { idIs(it, "conversation_contact_name") && it.text.isNotBlank() }?.text?.trim() ?: return null
        val subtitle = nodes.firstOrNull { idIs(it, "conversation_contact_status") }?.text.orEmpty()
        val group = nodes.any { idIs(it, "name_in_group", "name_in_group_tv") } ||
            subtitle.contains(",") || GROUP_SUBTITLE.containsMatchIn(subtitle) ||
            subtitle.contains("info. del grupo", ignoreCase = true) || subtitle.contains("group info", ignoreCase = true)
        val msgs = nodes.filter { idIs(it, "message_text") && it.text.isNotBlank() }
            .sortedBy { it.top }
            .map { ChatMessage(isMine(it, screenW), it.text.trim().take(500)) }
        return ChatSnapshot(app, title, group, msgs.takeLast(MAX_MESSAGES))
    }

    private fun parseGeneric(app: String, nodes: List<ScreenNode>, screenW: Int, screenH: Int): ChatSnapshot? {
        val inputTop = nodes.filter { it.editable }.minOfOrNull { it.top } ?: (screenH * 0.9).toInt()
        val barBottom = (screenH * 0.13).toInt()
        val bar = nodes.filter { !it.editable && it.bottom <= barBottom && it.text.isNotBlank() && !isNoise(it.text) }
            .sortedWith(compareBy({ it.top }, { it.left }))
        val title = bar.firstOrNull { it.left < screenW * 0.7 && it.text.trim().length >= 2 }?.text?.trim() ?: return null
        // Grupo si el nombre o lo de abajo lista gente ("Ana, Luis") o dice cuántos son; ante la duda, grupo
        val group = title.contains(",") || bar.any { GROUP_SUBTITLE.containsMatchIn(it.text) || (it.text.trim() != title && it.text.contains(",")) }
        // "en línea" cuenta aunque no sea parte del chat (por eso se mira todo lo de la barra)
        val sure = !group && nodes.any { !it.editable && it.bottom <= barBottom && it.text.trim() != title && ONE_TO_ONE_SUBTITLE.containsMatchIn(it.text) }
        val seen = HashSet<String>()
        val msgs = nodes
            .filter { !it.editable && it.top >= barBottom && it.bottom <= inputTop && !isNoise(it.text) && it.text.trim() != title }
            .sortedBy { it.top }
            .filter { seen.add("${it.top}|${it.text}") }
            .map { ChatMessage(isMine(it, screenW), it.text.trim().take(500)) }
        return ChatSnapshot(app, title, group, msgs.takeLast(MAX_MESSAGES), sure)
    }
}

/** Una persona de tu directorio (Neurochat → Personas), como llega en el resumen. */
data class Person(
    val id: String,
    val name: String,
    val aliases: List<String> = emptyList(),
    val relation: String = "",
    val note: String = "",
    val facts: List<String> = emptyList(),
    val likes: List<String> = emptyList(),
)

/** Reconoce a la persona del chat igual que Neurochat (nombre, apodos o primer nombre único). */
object PeopleMatch {
    fun norm(s: String): String =
        Normalizer.normalize(s, Normalizer.Form.NFD).replace(Regex("\\p{Mn}+"), "").lowercase().replace(Regex("\\s+"), " ").trim()

    /** Sin adornos: sin "(esposa)", emojis ni signos ("Ani 🌸" → "ani"). */
    fun bare(s: String): String =
        norm(s.replace(Regex("\\([^)]*\\)|\\[[^\\]]*\\]"), " ").replace(Regex("[^\\p{L}\\p{N}\\s'-]"), " "))

    fun namesOf(p: Person): List<String> =
        (listOf(p.name) + p.aliases).flatMap { listOf(norm(it), bare(it)) }.filter { it.isNotEmpty() }.distinct()

    private fun firstNamesOf(p: Person): List<String> =
        (listOf(p.name) + p.aliases).mapNotNull { bare(it).split(" ").firstOrNull()?.takeIf { f -> f.length >= 3 } }.distinct()

    fun find(title: String, people: List<Person>): Person? {
        val k = norm(title)
        val b = bare(title)
        if (k.isEmpty() && b.isEmpty()) return null
        people.firstOrNull { p -> namesOf(p).let { (k.isNotEmpty() && k in it) || (b.isNotEmpty() && b in it) } }?.let { return it }
        // Solo el primer nombre ("Fergis" para "Fergis Huamán"), si nadie más se llama así
        if (b.isEmpty() || b.contains(" ")) return null
        val owners = people.filter { b in firstNamesOf(it) }
        return owners.singleOrNull()
    }

    fun fromSummary(summary: JSONObject?): List<Person> {
        val a = summary?.optJSONArray("people") ?: return emptyList()
        val out = ArrayList<Person>()
        for (i in 0 until a.length()) {
            val o = a.optJSONObject(i) ?: continue
            val id = o.optString("id")
            val name = o.optString("name")
            if (id.isBlank() || name.isBlank()) continue
            out.add(
                Person(
                    id = id,
                    name = name,
                    aliases = strings(o.optJSONArray("aliases")),
                    relation = o.optString("relation"),
                    note = o.optString("note"),
                    facts = strings(o.optJSONArray("facts")),
                    likes = strings(o.optJSONArray("likes")),
                ),
            )
        }
        return out
    }

    private fun strings(a: JSONArray?): List<String> {
        if (a == null) return emptyList()
        return (0 until a.length()).map { a.optString(it) }.filter { it.isNotBlank() }
    }

    /** La ficha en pocas líneas, para la IA. */
    fun card(p: Person): String {
        val bits = mutableListOf("Se llama ${p.name}")
        if (p.relation.isNotBlank()) bits.add("es ${p.relation} de José")
        if (p.note.isNotBlank()) bits.add(p.note)
        if (p.facts.isNotEmpty()) bits.add("lo que José sabe de ella/él: " + p.facts.joinToString("; "))
        if (p.likes.isNotEmpty()) bits.add("le gusta: " + p.likes.joinToString(", "))
        return bits.joinToString(". ") + "."
    }
}
