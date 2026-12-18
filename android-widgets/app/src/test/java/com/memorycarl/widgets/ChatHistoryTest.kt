package com.memorycarl.widgets

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** 💬 La conversación se va juntando para que «Responder» tenga contexto. */
class ChatHistoryTest {
    private fun m(vararg t: String) = t.map { ChatMessage(it.startsWith("yo:"), it.removePrefix("yo:")) }

    @Test
    fun empalmaPorDondeCoinciden() {
        val old = m("hola", "yo:qué tal", "bien, ¿y el viernes?")
        val cur = m("yo:qué tal", "bien, ¿y el viernes?", "yo:dale", "ok")
        assertEquals(m("hola", "yo:qué tal", "bien, ¿y el viernes?", "yo:dale", "ok"), ChatHistory.merge(old, cur))
    }

    @Test
    fun loMismoOMasViejoNoSeRepite() {
        val old = m("a", "b", "c", "d")
        assertEquals(old, ChatHistory.merge(old, m("b", "c")))
        // Subiste a ver lo de antes: va al comienzo
        assertEquals(m("z", "a", "b", "c", "d"), ChatHistory.merge(old, m("z", "a", "b")))
    }

    @Test
    fun mensajesRepetidosYTope() {
        assertEquals(m("ok", "ok"), ChatHistory.merge(m("ok"), m("ok", "ok")))
        val many = (1..80).map { ChatMessage(false, "m$it") }
        val merged = ChatHistory.merge(emptyList(), many)
        assertEquals(ChatHistory.MAX_KEEP, merged.size)
        assertEquals("m80", merged.last().text)
    }

    @Test
    fun capturas() {
        assertTrue(Screenshots.looksLikeScreenshot("Pictures/Screenshots/"))
        assertTrue(Screenshots.looksLikeScreenshot("Screenshot_20261218-165700_WhatsApp.jpg"))
        assertTrue(Screenshots.looksLikeScreenshot("DCIM/Capturas de pantalla/"))
        assertFalse(Screenshots.looksLikeScreenshot("DCIM/Camera/"))
        assertFalse(Screenshots.looksLikeScreenshot(null))
        val now = 1_000_000_000L
        assertTrue(Screenshots.isFresh(now - 60_000, now))
        assertFalse(Screenshots.isFresh(now - 10 * 60_000, now))
    }
}
