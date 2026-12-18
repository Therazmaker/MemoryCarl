package com.memorycarl.widgets

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.view.View

/**
 * 🎯 Tu mapa de calor dibujado sobre las letras: la mancha es donde de verdad cae tu dedo
 * cuando quieres esa letra (más intensa = más toques aprendidos). El punto blanco es su centro.
 */
class HeatmapView(ctx: Context) : View(ctx) {
    var model: TouchModel = TouchModel()
        set(value) {
            field = value
            invalidate()
        }

    private val rows = KeyLayout.rows(Layer.LETTERS).take(3)
    private val dp = ctx.resources.displayMetrics.density
    private val keyPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = KeyGridView.KEY }
    private val heat = Paint(Paint.ANTI_ALIAS_FLAG)
    private val dot = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE }
    private val text = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = KeyGridView.MUTED
        textAlign = Paint.Align.CENTER
        textSize = 15 * ctx.resources.displayMetrics.scaledDensity
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val w = MeasureSpec.getSize(widthMeasureSpec)
        setMeasuredDimension(w, (54 * dp * rows.size).toInt())
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        if (width <= 0) return
        val rh = height.toFloat() / rows.size
        val gap = 5 * dp
        val r = RectF()
        val spots = ArrayList<Triple<RectF, Char, Float>>()
        rows.forEachIndexed { ri, row ->
            val total = row.sumOf { it.weight.toDouble() }.toFloat()
            var x = 0f
            for (k in row) {
                val w = width * k.weight / total
                r.set(x + gap / 2, ri * rh + gap / 2, x + w - gap / 2, (ri + 1) * rh - gap / 2)
                canvas.drawRoundRect(r, 8 * dp, 8 * dp, keyPaint)
                val isLetter = k.isChar && k.label.length == 1 && k.label[0].isLetter()
                canvas.drawText(if (isLetter) k.label else k.label, r.centerX(), r.centerY() - (text.descent() + text.ascent()) / 2, text)
                if (isLetter) spots.add(Triple(RectF(x, ri * rh, x + w, (ri + 1) * rh), k.label[0], w))
                x += w
            }
        }
        // Las manchas encima de todas las teclas (pueden pasarse a la vecina)
        for ((cell, c, w) in spots) {
            val n = model.count(c)
            if (n == 0) continue
            val (ox, oy) = model.offset(c)
            val (sx, sy) = model.spread(c)
            val cx = cell.centerX() + (ox * w).toFloat()
            val cy = cell.centerY() + (oy * rh).toFloat()
            val alpha = (60 + 140 * (n / (n + 15.0))).toInt()
            heat.color = Color.argb(alpha, 255, 92, 120)
            canvas.drawOval(cx - (sx * w).toFloat(), cy - (sy * rh).toFloat(), cx + (sx * w).toFloat(), cy + (sy * rh).toFloat(), heat)
            canvas.drawCircle(cx, cy, 2.5f * dp, dot)
        }
    }
}
