package com.memorycarl.widgets

import android.text.InputType
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** ⌨️ Teclado Carl: lo que se le pide a Gemini y cómo se lee lo que responde (sin internet). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class KeyboardAiTest {
    @Test
    fun elPedidoLlevaElTonoYElMensajeEntreMarcas() {
        val body = KeyboardAi.requestBody("ya voy tarde perdon", Tone.CARINOSO, "gemini-4-hydrogen")
        val system = body.getJSONObject("systemInstruction").getJSONArray("parts").getJSONObject(0).getString("text")
        assertTrue(system.contains(Tone.CARINOSO.instruction))
        assertTrue(system.contains("SOLO con el mensaje reescrito"))
        val user = body.getJSONArray("contents").getJSONObject(0).getJSONArray("parts").getJSONObject(0).getString("text")
        assertTrue(user.contains("<<<\nya voy tarde perdon\n>>>"))
        assertEquals("LOW", body.getJSONObject("generationConfig").getJSONObject("thinkingConfig").getString("thinkingLevel"))
    }

    @Test
    fun corregirVaConPocaCreatividadYNeonSinThinking() {
        val body = KeyboardAi.requestBody("ola k ase", Tone.CORREGIR, "gemini-4-neon")
        val gen = body.getJSONObject("generationConfig")
        assertEquals(0.2, gen.getDouble("temperature"), 0.001)
        assertFalse(gen.has("thinkingConfig"))
        assertNull(KeyboardAi.thinkingConfig("gemini-4-carbon"))
    }

    @Test
    fun leeElTextoSaltandoElPensamiento() {
        val raw = JSONObject(
            """{"candidates":[{"content":{"parts":[{"text":"pensando…","thought":true},{"text":"¡Perdón! Ya voy saliendo 🙏"}]}}]}""",
        ).toString()
        assertEquals("¡Perdón! Ya voy saliendo 🙏", KeyboardAi.parseResponse(raw).getOrThrow())
    }

    @Test
    fun erroresDeGeminiSeExplicanEnEspanol() {
        val raw = """{"error":{"code":400,"message":"API key not valid. Please pass a valid API key.","status":"INVALID_ARGUMENT"}}"""
        val r = KeyboardAi.parseResponse(raw)
        assertTrue(r.isFailure)
        assertEquals("La clave de Gemini no sirve: revísala en la app", r.exceptionOrNull()?.message)
        assertEquals("Gemini dice que esperes un poco (límite de uso)", KeyboardAi.friendlyError(429, "quota"))
        assertTrue(KeyboardAi.parseResponse("""{"candidates":[]}""").isFailure)
        assertTrue(KeyboardAi.parseResponse("no es json").isFailure)
    }

    @Test
    fun limpiaComillasYMarcasQueAgregaElModelo() {
        assertEquals("Hola, ¿cómo estás?", KeyboardAi.clean("\"Hola, ¿cómo estás?\""))
        assertEquals("Hola", KeyboardAi.clean("«Hola»"))
        assertEquals("Nos vemos", KeyboardAi.clean("Mensaje reescrito: Nos vemos"))
        assertEquals("Ok", KeyboardAi.clean("<<<\nOk\n>>>"))
        // Comillas que son parte del mensaje se quedan
        assertEquals("\"Hola\" me dijo y luego \"chau\"", KeyboardAi.clean("\"Hola\" me dijo y luego \"chau\""))
    }

    @Test
    fun enContrasenasLaIaNoMira() {
        assertTrue(KeyboardAi.isSensitive(InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD))
        assertTrue(KeyboardAi.isSensitive(InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD))
        assertTrue(KeyboardAi.isSensitive(InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD))
        assertFalse(KeyboardAi.isSensitive(InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES))
        assertFalse(KeyboardAi.isSensitive(InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_SHORT_MESSAGE))
    }
}
