package com.memorycarl.widgets

import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Las teclas dibujadas: sin huecos y sin perder el orden con dos pulgares. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class KeyGridViewTest {
    private val typed = mutableListOf<String>()
    private val touched = mutableListOf<Pair<String, Double>>()
    private var wanted: Char? = null

    private fun grid(): KeyGridView {
        val g = KeyGridView(ApplicationProvider.getApplicationContext())
        g.listener = object : KeyGridView.Listener {
            override fun onKey(key: Key) { typed.add(key.code) }
            override fun onLongPress(key: Key) = false
            override fun label(key: Key) = key.label
            override fun shiftLook() = Shift.OFF
            override fun decide(cands: List<TouchModel.Cand>) = cands.indexOfFirst { it.c == wanted }
            override fun onTyped(key: Key, dx: Double, dy: Double) { touched.add(key.label to dx) }
        }
        g.rows = KeyLayout.rows(Layer.LETTERS)
        g.measure(View.MeasureSpec.makeMeasureSpec(1000, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED))
        g.layout(0, 0, 1000, g.measuredHeight)
        return g
    }

    private fun ev(action: Int, xs: List<Pair<Float, Float>>, index: Int = 0, ids: List<Int> = xs.indices.toList()): MotionEvent {
        val props = Array(xs.size) { i -> MotionEvent.PointerProperties().apply { id = ids[i]; toolType = MotionEvent.TOOL_TYPE_FINGER } }
        val coords = Array(xs.size) { i -> MotionEvent.PointerCoords().apply { x = xs[i].first; y = xs[i].second } }
        val act = if (action == MotionEvent.ACTION_POINTER_DOWN || action == MotionEvent.ACTION_POINTER_UP) action or (index shl MotionEvent.ACTION_POINTER_INDEX_SHIFT) else action
        val t = SystemClock.uptimeMillis()
        return MotionEvent.obtain(t, t, act, xs.size, props, coords, 0, 0, 1f, 1f, 0, 0, 0, 0)
    }

    private fun tap(g: KeyGridView, x: Float, y: Float) {
        g.onTouchEvent(ev(MotionEvent.ACTION_DOWN, listOf(x to y)))
        g.onTouchEvent(ev(MotionEvent.ACTION_UP, listOf(x to y)))
    }

    @Test
    fun cadaToqueVaALaTeclaMasCercana() {
        val g = grid()
        val rowH = g.height / 4f
        // Primera fila "q w e r t y u i o p": 10 teclas de 100 px
        tap(g, 50f, rowH / 2)
        tap(g, 100f, rowH / 2) // justo en el borde entre q y w: escribe algo, nunca nada
        tap(g, 999f, 1f)
        assertEquals(3, typed.size)
        assertEquals("q", typed[0])
        assertEquals("p", typed[2])
    }

    @Test
    fun dosPulgaresNoPierdenElOrden() {
        val g = grid()
        val y = g.height / 8f
        val a = 50f to y // q
        val b = 950f to y // p
        g.onTouchEvent(ev(MotionEvent.ACTION_DOWN, listOf(a)))
        g.onTouchEvent(ev(MotionEvent.ACTION_POINTER_DOWN, listOf(a, b), index = 1))
        g.onTouchEvent(ev(MotionEvent.ACTION_POINTER_UP, listOf(a, b), index = 0))
        g.onTouchEvent(ev(MotionEvent.ACTION_UP, listOf(b), ids = listOf(1)))
        assertEquals(listOf("q", "p"), typed)
    }

    @Test
    fun valeLaTeclaDondeLevantasElDedo() {
        val g = grid()
        val y = g.height / 8f
        g.onTouchEvent(ev(MotionEvent.ACTION_DOWN, listOf(50f to y)))
        g.onTouchEvent(ev(MotionEvent.ACTION_MOVE, listOf(150f to y)))
        g.onTouchEvent(ev(MotionEvent.ACTION_UP, listOf(150f to y)))
        assertEquals(listOf("w"), typed)
    }

    @Test
    fun elMapaDeCalorPuedeElegirLaVecina() {
        val g = grid()
        val y = g.height / 8f
        wanted = 'w'
        // Toque en el borde derecho de la q: el mapa dice que era la w
        tap(g, 90f, y)
        assertEquals(listOf("w"), typed)
        // Se anota dónde cayó el dedo respecto de la w (a la izquierda de su centro)
        assertEquals("w", touched.single().first)
        assertEquals(-0.6, touched.single().second, 0.01)
        // Las teclas que no son letras no se adivinan
        wanted = 'm'
        tap(g, 990f, g.height * 5f / 8f)
        assertEquals(KeyLayout.DEL, typed.last())
    }
}
