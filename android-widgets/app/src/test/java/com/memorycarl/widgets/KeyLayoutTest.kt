package com.memorycarl.widgets

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** ⌨️ Teclado Carl: teclas, tildes, mayúsculas y doble espacio. */
class KeyLayoutTest {
    @Test
    fun tieneEnieYLasCuatroFilas() {
        assertEquals(4, KeyLayout.letters.size)
        assertTrue(KeyLayout.letters[1].any { it.label == "ñ" })
        assertEquals(10, KeyLayout.letters[0].size)
        // Todas las filas de símbolos tienen ⌫ donde va
        listOf(KeyLayout.letters, KeyLayout.symbols, KeyLayout.symbols2).forEach { rows ->
            assertEquals(KeyLayout.DEL, rows[2].last().code)
            assertEquals(KeyLayout.ENTER, rows[3].last().code)
        }
    }

    @Test
    fun mantenerApretadoDaTildes() {
        assertEquals("á", KeyLayout.longPressFor("a"))
        assertEquals("É", KeyLayout.longPressFor("E"))
        assertEquals("¿", KeyLayout.longPressFor("?"))
        assertEquals("¡", KeyLayout.longPressFor("!"))
        assertNull(KeyLayout.longPressFor("z"))
    }

    @Test
    fun mayusculas() {
        assertEquals("Q", KeyLayout.display("q", Shift.ONCE))
        assertEquals("q", KeyLayout.display("q", Shift.OFF))
        assertEquals("Ñ", KeyLayout.display("ñ", Shift.LOCK))
        assertEquals(Shift.ONCE, KeyLayout.nextShift(Shift.OFF, doubleTap = false))
        assertEquals(Shift.LOCK, KeyLayout.nextShift(Shift.ONCE, doubleTap = true))
        assertEquals(Shift.OFF, KeyLayout.nextShift(Shift.ONCE, doubleTap = false))
        assertEquals(Shift.OFF, KeyLayout.nextShift(Shift.LOCK, doubleTap = false))
        assertEquals(Shift.OFF, KeyLayout.afterChar(Shift.ONCE))
        assertEquals(Shift.LOCK, KeyLayout.afterChar(Shift.LOCK))
    }

    @Test
    fun dobleEspacioPonePunto() {
        assertTrue(KeyLayout.doubleSpaceToPeriod("hola "))
        assertTrue(KeyLayout.doubleSpaceToPeriod("ya 😊 "))
        assertFalse(KeyLayout.doubleSpaceToPeriod("hola. "))
        assertFalse(KeyLayout.doubleSpaceToPeriod("hola  "))
        assertFalse(KeyLayout.doubleSpaceToPeriod("hola"))
        assertFalse(KeyLayout.doubleSpaceToPeriod(" "))
    }

    @Test
    fun laVibracionVieneEncendida() {
        assertEquals(0L, Haptics.spec(0).first)
        assertTrue(Haptics.spec(1).first < Haptics.spec(3).first)
        assertTrue(Haptics.spec(2).second in 1..255)
    }
}
