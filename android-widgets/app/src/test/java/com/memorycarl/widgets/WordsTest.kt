package com.memorycarl.widgets

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** ✍️ Sugerencias y autocorrección con el diccionario de verdad. */
class WordsTest {
    companion object {
        val model: WordModel by lazy {
            val f = listOf(File("src/main/assets/es_words.txt"), File("app/src/main/assets/es_words.txt")).first { it.exists() }
            WordModel(f.bufferedReader(Charsets.UTF_8).useLines { WordModel.parse(it) })
        }
    }

    @Test
    fun corrigeErroresClaros() {
        assertEquals("hola", model.autocorrect("hila"))
        assertEquals("también", model.autocorrect("tambien"))
        assertEquals("También", model.autocorrect("Tambien"))
        assertEquals("gracias", model.autocorrect("graxias"))
        assertEquals("mañana", model.autocorrect("mañna"))
        assertEquals("tengo", model.autocorrect("tenfo"))
        assertEquals("día", model.autocorrect("dia"))
    }

    @Test
    fun noTocaLoQueEstaBien() {
        assertTrue(model.size > 20000)
        assertNull(model.autocorrect("voy"))
        assertNull(model.autocorrect("como"))
        assertNull(model.autocorrect("quiero"))
        assertNull(model.autocorrect("HOLA"))
        assertNull(model.autocorrect("jaja"))
        assertNull(model.autocorrect("pq"))
        assertNull(model.autocorrect("a"))
        assertNull(model.autocorrect("12"))
        // Tus palabras mandan: lo que deshiciste no se vuelve a corregir
        assertNull(model.autocorrect("hila", mapOf("hila" to 1)))
    }

    @Test
    fun sugiereCompletarYTildes() {
        assertTrue(model.suggest("graci").contains("gracias"))
        assertTrue(model.suggest("tambi").contains("también"))
        assertTrue(model.suggest("dia").contains("día"))
        assertFalse(model.suggest("ma").contains("a"))
        assertTrue(model.suggest("zzq").size <= 3)
    }

    @Test
    fun costos() {
        assertEquals(0.6, WordModel.editCost("hila", "hola"), 0.001)
        assertEquals(0.8, WordModel.editCost("hloa", "hola"), 0.001)
        assertEquals(1.0, WordModel.editCost("hla", "hola"), 0.001)
        assertEquals(9.0, WordModel.editCost("xyz", "hola"), 0.001)
        assertEquals("ano", WordModel.strip("anó"))
        assertEquals("año", WordModel.strip("AÑO"))
        assertEquals("Hola", WordModel.keepCase("Hila", "hola"))
    }

    @Test
    fun palabraAntesDelCursor() {
        assertEquals("hol", Words.currentWord("ya voy, hol"))
        assertEquals("", Words.currentWord("hola "))
        assertEquals("mañ", Words.currentWord("¿mañ"))
    }
}
