package com.memorycarl.widgets

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** 🎯 Mapa de calor: aprende dónde cae tu dedo y adivina la tecla que querías. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class TouchModelTest {
    // Toque entre la i y la o: dx respecto de cada centro (la o está una tecla a la derecha de la i)
    private fun between(oDx: Double, dy: Double = 0.0) = listOf(
        TouchModel.Cand('i', oDx + 1.0, dy),
        TouchModel.Cand('o', oDx, dy),
    )

    @Test
    fun sinDatosGanaLaMasCercana() {
        val m = TouchModel()
        assertEquals("i", between(-0.6).let { it[m.choose(it)].c.toString() })
        assertEquals("o", between(-0.4).let { it[m.choose(it)].c.toString() })
    }

    @Test
    fun aprendeTuManiaDeTocarCorrido() {
        val m = TouchModel()
        // José apunta a la o bastante a la izquierda
        repeat(40) { m.add('o', -0.5 + (it % 5) * 0.03, 0.1) }
        repeat(40) { m.add('i', 0.0 + (it % 5) * 0.03, 0.1) }
        assertTrue(m.offset('o').first < -0.35)
        // Este toque está más cerca de la i dibujada, pero es justo donde él toca la o
        val c = between(-0.58, 0.1)
        assertEquals('o', c[m.choose(c)].c)
        assertEquals(80, m.samples)
    }

    @Test
    fun laLetraProbableCreceSinPisarUnToqueAlCentro() {
        val m = TouchModel()
        val likelyO = mapOf('o' to 0.9, 'i' to 0.005)
        // En el borde: gana la letra probable
        val edge = between(-0.55)
        assertEquals('o', edge[m.choose(edge, likelyO)].c)
        // Al centro de la i: sigue siendo i aunque la o sea más probable
        val center = between(-1.0)
        assertEquals('i', center[m.choose(center, likelyO)].c)
    }

    @Test
    fun seGuardaYSeRecupera() {
        val m = TouchModel()
        repeat(10) { m.add('a', 0.2, -0.1) }
        val back = TouchModel.fromJson(JSONObject(m.toJson().toString()))
        assertEquals(10, back.count('a'))
        assertEquals(m.offset('a').first, back.offset('a').first, 1e-9)
        // Toques absurdos (muy lejos) no se aprenden
        back.add('a', 3.0, 0.0)
        assertEquals(10, back.count('a'))
    }

    @Test
    fun letraQueSigue() {
        val words = WordsTest.model
        val after = words.nextLetters("hol")
        assertEquals('a', after.maxByOrNull { it.value }!!.key)
        val q = words.nextLetters("q")
        assertEquals('u', q.maxByOrNull { it.value }!!.key)
        assertTrue(words.nextLetters("").size > 20)
        assertEquals(1.0, after.values.sum(), 1e-6)
    }
}
