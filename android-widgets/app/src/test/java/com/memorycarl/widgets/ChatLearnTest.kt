package com.memorycarl.widgets

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.work.testing.WorkManagerTestInitHelper
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** 👥 Teclado Carl → Personas: qué se manda, a quién no, y lo que saca la IA (datos inventados). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ChatLearnTest {
    private lateinit var ctx: Context
    private val fer = Person("p_fer", "Fergis Marrero", relation = "mi mejor amigo")

    @Before
    fun setUp() {
        ctx = ApplicationProvider.getApplicationContext()
        WorkManagerTestInitHelper.initializeTestWorkManager(ctx)
        ctx.getSharedPreferences("mc_widgets", Context.MODE_PRIVATE).edit().clear().commit()
        ctx.getSharedPreferences("mc_chat_learn", Context.MODE_PRIVATE).edit().clear().commit()
        ctx.getSharedPreferences("mc_keyboard", Context.MODE_PRIVATE).edit().clear().commit()
    }

    private fun chat(title: String, vararg msgs: Pair<Boolean, String>, group: Boolean = false) =
        ChatSnapshot("WhatsApp", title, group, msgs.map { ChatMessage(it.first, it.second) })

    private fun notes() = (0 until Store.outbox(ctx).length()).map { Store.outbox(ctx).getJSONObject(it) }

    @Test
    fun conocidoMandaSoloLoNuevo() {
        val c1 = chat("Fergis", false to "Me voy a Cusco el 22", true to "Qué chévere!")
        assertTrue(ChatLearn.send(ctx, c1, fer))
        val n = notes().single()
        assertEquals("chat_note", n.getString("kind"))
        assertEquals("p_fer", n.getJSONObject("data").getString("personId"))
        assertEquals(2, n.getJSONObject("data").getJSONArray("messages").length())
        // Lo mismo otra vez: nada nuevo, no se manda
        assertFalse(ChatLearn.send(ctx, c1, fer))
        // Un mensaje nuevo sí
        assertTrue(ChatLearn.send(ctx, chat("Fergis", true to "Qué chévere!", false to "Te traigo algo"), fer))
        assertEquals(2, notes().size)
        assertEquals(2, ChatLearn.sentCount(ctx))
    }

    @Test
    fun mensajesRepetidosCuentan() {
        assertTrue(ChatLearn.send(ctx, chat("Fergis", false to "ok"), fer))
        // Otro "ok" igual al anterior: es un mensaje nuevo, no el mismo
        assertTrue(ChatLearn.send(ctx, chat("Fergis", false to "ok", false to "ok"), fer))
        assertFalse(ChatLearn.send(ctx, chat("Fergis", false to "ok", false to "ok"), fer))
        assertEquals(listOf("ok"), ChatLearn.newMessages(chat("Fergis", false to "ok", false to "ok"), listOf("0ok")).map { it.text })
        assertTrue(ChatLearn.newMessages(chat("Fergis", false to "a"), listOf("0a", "1b")).isEmpty())
    }

    @Test
    fun sinSenalDeUnoAUnoNoSeManda() {
        val dudoso = ChatSnapshot("Telegram", "Fergis", false, listOf(ChatMessage(false, "hola")), surelyOneToOne = false)
        assertFalse(ChatLearn.send(ctx, dudoso, fer))
        assertTrue(notes().isEmpty())
    }

    @Test
    fun desconocidoYGruposNoSeMandan() {
        assertFalse(ChatLearn.send(ctx, chat("Ani 🌸", false to "hola"), null))
        assertFalse(ChatLearn.send(ctx, chat("Familia", false to "hola", group = true), fer))
        KeyboardPrefs.setLearn(ctx, false)
        assertFalse(ChatLearn.send(ctx, chat("Fergis", false to "hola"), fer))
        assertTrue(notes().isEmpty())
    }

    @Test
    fun registrarPreguntadoYDespuesAprende() {
        assertEquals("Ani", ChatLearn.cleanName("Ani 🌸"))
        assertEquals("Fergis", ChatLearn.cleanName("Fergis (gym)"))
        ChatLearn.register(ctx, "Ani 🌸", "Ani")
        val reg = notes().single()
        assertEquals("person_new", reg.getString("kind"))
        assertEquals("Ani 🌸", reg.getJSONObject("data").getString("alias"))
        assertEquals("Ani", ChatLearn.registered(ctx, "ani 🌸"))
        assertTrue(ChatLearn.send(ctx, chat("Ani 🌸", false to "hola"), null))
        assertFalse(notes().last().getJSONObject("data").has("personId"))
        ChatLearn.dismiss(ctx, "Lucho")
        assertTrue(ChatLearn.dismissed(ctx, "lucho"))
    }

    @Test
    fun loQueSacaLaIaSeLimpia() {
        val raw = """{"findings":[
            {"type":"fact","layer":"historia","text":"Viaja a Cusco el 22 de diciembre"},
            {"type":"fact","layer":"inventada","text":"Está cansado"},
            {"type":"date","label":"Cumpleaños","date":"03-14"},
            {"type":"date","label":"Algo","date":"el viernes"},
            {"type":"hack","text":"x"},
            {"type":"promesa","text":"Mandarle la foto"}]}"""
        val f = KeyboardAi.parseFindings(raw)
        assertEquals(4, f.length())
        assertEquals("historia", f.getJSONObject(1).getString("layer"))
        assertEquals("03-14", f.getJSONObject(2).getString("date"))
        assertEquals("promesa", f.getJSONObject(3).getString("type"))
        assertEquals(0, KeyboardAi.parseFindings("no es json").length())
        val body = KeyboardAi.findingsBody(chat("Fergis", false to "hola"), fer, "2026-12-18", "gemini-4-hydrogen")
        val sys = body.getJSONObject("systemInstruction").getJSONArray("parts").getJSONObject(0).getString("text")
        assertTrue(sys.contains("Hoy es 2026-12-18"))
        assertTrue(sys.contains("mi mejor amigo"))
    }
}
