package com.memorycarl.widgets

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** 💬 Leer el chat: pantallas inventadas de WhatsApp y Telegram, y reconocer a la persona. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ChatParseTest {
    private val w = 1080
    private val h = 2400
    private fun wa(id: String, text: String, left: Int, top: Int, right: Int) =
        ScreenNode(text, "com.whatsapp:id/$id", left, top, right, top + 80)

    @Test
    fun whatsappUnoAUno() {
        val nodes = listOf(
            wa("conversation_contact_name", "Ani 🌸", 160, 80, 600),
            wa("conversation_contact_status", "en línea", 160, 150, 400),
            wa("message_text", "¿Vienes el sábado?", 40, 900, 700),
            wa("date", "10:31", 600, 980, 700),
            wa("message_text", "creo que sí", 500, 1100, 1040),
            wa("message_text", "Avísame para comprar las entradas", 40, 1300, 900),
            ScreenNode("Mensaje", "com.whatsapp:id/entry", 40, 2200, 900, 2300, editable = true),
        )
        val c = ChatParse.parse("com.whatsapp", nodes, w, h)!!
        assertEquals("Ani 🌸", c.title)
        assertFalse(c.isGroup)
        assertEquals(listOf(false, true, false), c.messages.map { it.fromMe })
        assertEquals("Avísame para comprar las entradas", c.messages.last().text)
    }

    @Test
    fun whatsappGrupoSeReconoce() {
        val nodes = listOf(
            wa("conversation_contact_name", "Familia 🏠", 160, 80, 600),
            wa("conversation_contact_status", "Mamá, Papá, Tú", 160, 150, 600),
            wa("name_in_group", "Mamá", 40, 860, 300),
            wa("message_text", "Almorzamos a la 1", 40, 900, 700),
        )
        assertTrue(ChatParse.parse("com.whatsapp", nodes, w, h)!!.isGroup)
    }

    @Test
    fun fueraDeUnChatNoHayNada() {
        assertNull(ChatParse.parse("com.whatsapp", listOf(wa("conversations_row_contact_name", "Ana", 40, 400, 600)), w, h))
        assertNull(ChatParse.parse("com.android.chrome", listOf(ScreenNode("Ana", "", 0, 0, 100, 50)), w, h))
    }

    @Test
    fun telegramPorPosicion() {
        val nodes = listOf(
            ScreenNode("Luis", "", 180, 70, 500, 130),
            ScreenNode("últ. vez hace 5 minutos", "", 180, 140, 700, 190),
            ScreenNode("Ayer", "", 480, 500, 600, 550),
            ScreenNode("¿Ya viste el partido?", "", 30, 700, 760, 800),
            ScreenNode("21:04", "", 650, 800, 760, 840),
            ScreenNode("Sí, buenazo", "", 600, 1000, 1050, 1100),
            ScreenNode("Mensaje", "", 120, 2250, 900, 2330, editable = true),
        )
        val c = ChatParse.parse("org.telegram.messenger", nodes, w, h)!!
        assertEquals("Luis", c.title)
        assertFalse(c.isGroup)
        assertEquals(listOf("¿Ya viste el partido?", "Sí, buenazo"), c.messages.map { it.text })
        assertEquals(listOf(false, true), c.messages.map { it.fromMe })
        assertTrue(c.surelyOneToOne)
        val group = ChatParse.parse("org.telegram.messenger", listOf(ScreenNode("Gym", "", 180, 70, 500, 130), ScreenNode("12 miembros", "", 180, 140, 500, 190)), w, h)!!
        assertTrue(group.isGroup)
        assertFalse(group.surelyOneToOne)
        // Sin nada debajo del nombre no se sabe si es grupo: no se manda solo a Personas
        val unsure = ChatParse.parse("org.telegram.messenger", listOf(ScreenNode("Fergis", "", 180, 70, 500, 130), ScreenNode("hola", "", 30, 700, 400, 800)), w, h)!!
        assertFalse(unsure.isGroup)
        assertFalse(unsure.surelyOneToOne)
        val online = ChatParse.parse("org.telegram.messenger", listOf(ScreenNode("Fergis", "", 180, 70, 500, 130), ScreenNode("en línea", "", 180, 140, 500, 190)), w, h)!!
        assertTrue(online.surelyOneToOne)
        // El botón Atrás no es el nombre; "Ana, Luis" debajo del nombre es un grupo
        val msgr = ChatParse.parse(
            "com.facebook.orca",
            listOf(ScreenNode("Atrás", "", 10, 70, 120, 130), ScreenNode("Family", "", 140, 70, 500, 130), ScreenNode("Ana, Luis", "", 140, 140, 500, 190)),
            w, h,
        )!!
        assertEquals("Family", msgr.title)
        assertTrue(msgr.isGroup)
        assertTrue(ChatParse.parse("com.instagram.android", listOf(ScreenNode("Primos", "", 140, 70, 500, 130), ScreenNode("3 people", "", 140, 140, 500, 190)), w, h)!!.isGroup)
    }

    @Test
    fun reconoceALaPersonaComoNeurochat() {
        val people = PeopleMatch.fromSummary(
            JSONObject(
                """{"people":[
                {"id":"p1","name":"Ana Torres","aliases":["Ani 🌸"],"relation":"mi hermana","facts":["Viaja a Cusco el 22"]},
                {"id":"p2","name":"Fergis Huamán"},
                {"id":"p3","name":"Luis"},{"id":"p4","name":"Luis Gym"}]}""",
            ),
        )
        assertEquals("p1", PeopleMatch.find("Ani 🌸", people)?.id)
        assertEquals("p1", PeopleMatch.find("ana torres", people)?.id)
        assertEquals("p2", PeopleMatch.find("Fergis", people)?.id)
        assertEquals("p3", PeopleMatch.find("Luis", people)?.id)
        assertNull(PeopleMatch.find("Fernanda", people))
        // Dos palabras que no son nadie no se adivinan por el primer nombre
        assertNull(PeopleMatch.find("Ana Gym", people))
        assertTrue(PeopleMatch.card(people[0]).contains("mi hermana"))
    }

    @Test
    fun respuestasDeLaIa() {
        assertEquals(listOf("Sí, voy", "¡Claro que sí! 🥰", "¿A qué hora?"), KeyboardAi.parseReplies("""{"replies":["Sí, voy","¡Claro que sí! 🥰","¿A qué hora?"]}"""))
        assertEquals(listOf("Uno", "Dos"), KeyboardAi.parseReplies("1. Uno\n2) Dos\n"))
        val chat = ChatSnapshot("WhatsApp", "Ana", false, listOf(ChatMessage(false, "¿Vienes?"), ChatMessage(true, "creo")))
        assertEquals("Ana: ¿Vienes?\nYo (José): creo", KeyboardAi.transcript(chat))
        val body = KeyboardAi.repliesBody(chat, null, "si voy pero tarde", "gemini-4-hydrogen")
        val sys = body.getJSONObject("systemInstruction").getJSONArray("parts").getJSONObject(0).getString("text")
        assertTrue(sys.contains("No está en las Personas"))
        assertTrue(sys.contains("si voy pero tarde"))
        assertEquals("application/json", body.getJSONObject("generationConfig").getString("responseMimeType"))
    }
}
