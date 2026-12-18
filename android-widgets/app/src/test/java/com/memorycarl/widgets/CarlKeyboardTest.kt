package com.memorycarl.widgets

import android.view.View
import android.view.ViewGroup
import android.widget.TextView
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** ⌨️ Teclado Carl: el teclado se arma sin romperse y trae la barra de IA. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class CarlKeyboardTest {
    private fun texts(v: View, out: MutableList<String> = mutableListOf()): List<String> {
        if (v is TextView) out.add(v.text.toString())
        if (v is KeyGridView) v.rows.flatten().forEach { out.add(it.label) }
        if (v is ViewGroup) for (i in 0 until v.childCount) texts(v.getChildAt(i), out)
        return out
    }

    @Test
    fun seArmaConLetrasYBarraDeIa() {
        val kb = Robolectric.buildService(CarlKeyboard::class.java).create().get()
        val view = kb.onCreateInputView()
        val all = texts(view)
        assertTrue(all.contains("ñ"))
        assertTrue(all.contains("⌫"))
        assertTrue(all.contains("🌐"))
        Tone.values().forEach { assertTrue(it.chip, all.contains(it.chip)) }
    }
}
