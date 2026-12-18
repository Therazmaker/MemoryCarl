package com.memorycarl.widgets

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Typeface
import android.os.Handler
import android.os.Looper
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.widget.PopupWindow
import android.widget.TextView

/**
 * Las teclas dibujadas en una sola vista, para escribir rápido:
 * - Sin huecos: cada toque va a la tecla más cercana (el espacio entre teclas también cuenta).
 * - Varios dedos a la vez: si apoyas otra tecla antes de soltar la anterior, la anterior se
 *   escribe primero (el orden no se pierde al escribir con los dos pulgares).
 * - Vale la tecla donde levantas el dedo (si te resbalas a la vecina, corriges sin borrar).
 * - Una burbuja grande muestra la letra que estás tocando.
 */
class KeyGridView(ctx: Context) : View(ctx) {
    interface Listener {
        fun onKey(key: Key)
        fun onLongPress(key: Key): Boolean
        fun label(key: Key): String
        fun shiftLook(): Shift
        /** Cuál de estas letras quisiste (índice); -1 = la más cercana, sin adivinar. */
        fun decide(cands: List<TouchModel.Cand>): Int = -1
        /** Se escribió una letra: dónde cayó el dedo respecto de su centro (en teclas). */
        fun onTyped(key: Key, dx: Double, dy: Double) {}
    }

    var listener: Listener? = null
    var rows: List<List<Key>> = emptyList()
        set(value) {
            field = value
            requestLayout()
            if (width > 0) layoutCells()
            invalidate()
        }

    private class Cell(val key: Key, val hit: RectF, val face: RectF)
    private val cells = ArrayList<ArrayList<Cell>>()
    private val main = Handler(Looper.getMainLooper())

    private val dp = ctx.resources.displayMetrics.density
    private val sp = ctx.resources.displayMetrics.scaledDensity
    private val rowH = (54 * dp)
    private val gap = 5 * dp
    private val radius = 8 * dp

    private val keyPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = KEY }
    private val textPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.WHITE
        textAlign = Paint.Align.CENTER
    }

    private class Touch(var cell: Cell, var x: Float, var y: Float, var done: Boolean = false, var longPress: Runnable? = null, var repeat: Runnable? = null)
    private val touches = HashMap<Int, Touch>()

    // Burbuja con la letra
    private val bubbleText = TextView(ctx).apply {
        setTextColor(Color.WHITE)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 30f)
        gravity = Gravity.CENTER
        background = Ui.rounded(Color.parseColor("#4A3F85"), 12 * dp)
    }
    private val bubble = PopupWindow(bubbleText).apply {
        isTouchable = false
        isClippingEnabled = false
        animationStyle = 0
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val w = MeasureSpec.getSize(widthMeasureSpec)
        setMeasuredDimension(w, (rowH * rows.size).toInt())
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        layoutCells()
    }

    private fun layoutCells() {
        cells.clear()
        if (width <= 0 || rows.isEmpty()) return
        val rh = height.toFloat() / rows.size
        rows.forEachIndexed { r, row ->
            val total = row.sumOf { it.weight.toDouble() }.toFloat()
            var x = 0f
            val list = ArrayList<Cell>()
            for (k in row) {
                val w = width * k.weight / total
                val hit = RectF(x, r * rh, x + w, (r + 1) * rh)
                val face = RectF(hit.left + gap / 2, hit.top + gap / 2, hit.right - gap / 2, hit.bottom - gap / 2)
                list.add(Cell(k, hit, face))
                x += w
            }
            cells.add(list)
        }
    }

    /** La tecla más cercana al toque (nunca "ninguna"). */
    private fun cellAt(x: Float, y: Float): Cell? {
        if (cells.isEmpty()) return null
        val r = (y / (height.toFloat() / cells.size)).toInt().coerceIn(0, cells.size - 1)
        val row = cells[r]
        return row.firstOrNull { x >= it.hit.left && x < it.hit.right } ?: row.minByOrNull { kotlin.math.abs(it.hit.centerX() - x) }
    }

    private fun isLetter(k: Key) = k.isChar && k.label.length == 1 && k.label[0].isLetter()

    /**
     * La tecla que quisiste: si el toque cae en una letra, se mira también a las letras vecinas
     * (tu mapa de calor + la letra probable). Lo demás (⌫, espacio…) va por cercanía.
     */
    private fun resolve(x: Float, y: Float): Cell? {
        val near = cellAt(x, y) ?: return null
        val l = listener ?: return near
        if (!isLetter(near.key)) return near
        val group = ArrayList<Cell>()
        val cands = ArrayList<TouchModel.Cand>()
        for (row in cells) for (c in row) {
            if (!isLetter(c.key)) continue
            val dx = (x - c.hit.centerX()) / c.hit.width()
            val dy = (y - c.hit.centerY()) / c.hit.height()
            if (kotlin.math.abs(dx) > 1.3 || kotlin.math.abs(dy) > 1.3) continue
            group.add(c)
            cands.add(TouchModel.Cand(c.key.label[0].lowercaseChar(), dx.toDouble(), dy.toDouble()))
        }
        if (group.size <= 1) return near
        val i = try { l.decide(cands) } catch (e: Exception) { -1 }
        return if (i in group.indices) group[i] else near
    }

    /** Escribe la tecla del toque (y cuenta dónde cayó el dedo, para tu mapa). */
    private fun commit(t: Touch) {
        val l = listener ?: return
        val k = t.cell.key
        if (isLetter(k)) {
            val dx = (t.x - t.cell.hit.centerX()) / t.cell.hit.width()
            val dy = (t.y - t.cell.hit.centerY()) / t.cell.hit.height()
            l.onTyped(k, dx.toDouble(), dy.toDouble())
        }
        l.onKey(k)
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val pressed = touches.values.map { it.cell }.toSet()
        val l = listener
        val shift = l?.shiftLook() ?: Shift.OFF
        for (row in cells) for (c in row) {
            val k = c.key
            keyPaint.color = when {
                c in pressed -> KEY_PRESSED
                k.code == KeyLayout.ENTER -> Ui.ACCENT
                k.code == KeyLayout.SHIFT && shift == Shift.LOCK -> Ui.ACCENT
                !k.isChar || k.code == KeyLayout.SPACE -> KEY_SPECIAL
                else -> KEY
            }
            canvas.drawRoundRect(c.face, radius, radius, keyPaint)
            val label = when {
                k.code == KeyLayout.SHIFT -> when (shift) { Shift.OFF -> "⇧"; Shift.ONCE -> "⬆"; Shift.LOCK -> "⇪" }
                else -> l?.label(k) ?: k.label
            }
            val size = when {
                k.code == KeyLayout.SPACE -> 13f
                k.isChar && label.length == 1 -> 23f
                label.length > 2 -> 14f
                else -> 20f
            }
            textPaint.textSize = size * sp
            textPaint.color = if (k.code == KeyLayout.SPACE) MUTED else Color.WHITE
            textPaint.typeface = if (k.code == KeyLayout.SYM || k.code == KeyLayout.ABC || k.code == KeyLayout.SYM2) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
            val y = c.face.centerY() - (textPaint.descent() + textPaint.ascent()) / 2
            canvas.drawText(label, c.face.centerX(), y, textPaint)
        }
    }

    @SuppressLint("ClickableViewAccessibility")
    override fun onTouchEvent(ev: MotionEvent): Boolean {
        val l = listener ?: return false
        when (ev.actionMasked) {
            MotionEvent.ACTION_DOWN, MotionEvent.ACTION_POINTER_DOWN -> {
                val i = ev.actionIndex
                // Otro dedo: la tecla que estaba apretada se escribe ya, para no perder el orden
                for (t in touches.values) if (!t.done && (t.cell.key.isChar || t.cell.key.code == KeyLayout.SPACE)) {
                    cancelTimers(t)
                    t.done = true
                    commit(t)
                }
                val x = ev.getX(i)
                val y = ev.getY(i)
                val cell = resolve(x, y) ?: return true
                Haptics.tap(context)
                val t = Touch(cell, x, y)
                touches[ev.getPointerId(i)] = t
                startTimers(t)
                showBubble(t)
                invalidate()
            }
            MotionEvent.ACTION_MOVE -> {
                for (i in 0 until ev.pointerCount) {
                    val t = touches[ev.getPointerId(i)] ?: continue
                    if (t.done) continue
                    t.x = ev.getX(i)
                    t.y = ev.getY(i)
                    val c = resolve(t.x, t.y) ?: continue
                    // Solo entre teclas que escriben (no se pasa a ⌫ ni a ⇧ resbalando)
                    if (c !== t.cell && c.key.isChar && t.cell.key.isChar && c.key.code != KeyLayout.SPACE && t.cell.key.code != KeyLayout.SPACE) {
                        cancelTimers(t)
                        t.cell = c
                        startTimers(t)
                        showBubble(t)
                        invalidate()
                    }
                }
            }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_POINTER_UP -> {
                val t = touches.remove(ev.getPointerId(ev.actionIndex))
                if (t != null) {
                    cancelTimers(t)
                    if (!t.done) {
                        // Vale donde levantas el dedo (entre letras)
                        t.x = ev.getX(ev.actionIndex)
                        t.y = ev.getY(ev.actionIndex)
                        val c = resolve(t.x, t.y)
                        if (c != null && c !== t.cell && isLetter(c.key) && isLetter(t.cell.key)) t.cell = c
                        commit(t)
                    }
                }
                if (touches.isEmpty()) hideBubble() else touches.values.lastOrNull()?.let { showBubble(it) }
                invalidate()
            }
            MotionEvent.ACTION_CANCEL -> {
                touches.values.forEach { cancelTimers(it) }
                touches.clear()
                hideBubble()
                invalidate()
            }
        }
        return true
    }

    private fun startTimers(t: Touch) {
        val l = listener ?: return
        val k = t.cell.key
        if (k.code == KeyLayout.DEL) {
            // ⌫ borra al apoyar y repite si lo mantienes
            l.onKey(k)
            t.done = true
            val rep = object : Runnable {
                override fun run() {
                    l.onKey(k)
                    Haptics.tap(context, 1)
                    main.postDelayed(this, 55)
                }
            }
            t.repeat = rep
            main.postDelayed(rep, 420)
        } else if (k.isChar && k.code != KeyLayout.SPACE) {
            val lp = Runnable {
                if (!t.done && l.onLongPress(t.cell.key)) {
                    t.done = true
                    Haptics.tap(context, 3)
                    hideBubble()
                }
            }
            t.longPress = lp
            main.postDelayed(lp, 380)
        }
    }

    private fun cancelTimers(t: Touch) {
        t.longPress?.let { main.removeCallbacks(it) }
        t.repeat?.let { main.removeCallbacks(it) }
        t.longPress = null
        t.repeat = null
    }

    private fun showBubble(t: Touch) {
        val k = t.cell.key
        if (!k.isChar || k.code == KeyLayout.SPACE) {
            hideBubble()
            return
        }
        try {
            bubbleText.text = listener?.label(k) ?: k.label
            val w = (t.cell.face.width() * 1.3f).toInt().coerceAtLeast((44 * dp).toInt())
            val h = (64 * dp).toInt()
            val loc = IntArray(2)
            getLocationInWindow(loc)
            val x = loc[0] + t.cell.face.centerX().toInt() - w / 2
            val y = loc[1] + t.cell.face.top.toInt() - h - (4 * dp).toInt()
            if (bubble.isShowing) bubble.update(x, y, w, h)
            else {
                bubble.width = w
                bubble.height = h
                bubble.showAtLocation(this, Gravity.NO_GRAVITY, x, y)
            }
        } catch (e: Exception) {
            // sin burbuja (la tecla se pinta igual)
        }
    }

    private fun hideBubble() {
        try {
            if (bubble.isShowing) bubble.dismiss()
        } catch (e: Exception) {
            // ya no está
        }
    }

    override fun onDetachedFromWindow() {
        super.onDetachedFromWindow()
        touches.values.forEach { cancelTimers(it) }
        touches.clear()
        hideBubble()
    }

    companion object {
        val KEY = Color.parseColor("#2C2748")
        val KEY_SPECIAL = Color.parseColor("#3B3462")
        val KEY_PRESSED = Color.parseColor("#7C5CFF")
        val MUTED = Color.parseColor("#B9B6D3")
    }
}
