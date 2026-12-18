package com.memorycarl.widgets

import android.content.Context
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager

/** Ajustes del ⌨️ Teclado Carl (la clave de Gemini va cifrada en Store). */
object KeyboardPrefs {
    private const val PREFS = "mc_keyboard"

    private fun prefs(ctx: Context) = ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun geminiKey(ctx: Context): String = Store.geminiKey(ctx)
    fun setGeminiKey(ctx: Context, key: String) = Store.setGeminiKey(ctx, key)

    fun model(ctx: Context): String = prefs(ctx).getString("model", KeyboardAi.DEFAULT_MODEL) ?: KeyboardAi.DEFAULT_MODEL
    fun setModel(ctx: Context, id: String) = prefs(ctx).edit().putString("model", id).apply()

    /** 0 apagada, 1 suave, 2 media, 3 fuerte. Viene en media: escribir sin vibración da ansiedad. */
    fun vibration(ctx: Context): Int = prefs(ctx).getInt("vibration", 2).coerceIn(0, 3)
    fun setVibration(ctx: Context, level: Int) = prefs(ctx).edit().putInt("vibration", level.coerceIn(0, 3)).apply()

    /** 👥 Aprender de tus chats (manda a Personas lo nuevo de chats 1 a 1 con gente conocida). */
    fun learn(ctx: Context): Boolean = prefs(ctx).getBoolean("learn", true)
    fun setLearn(ctx: Context, on: Boolean) = prefs(ctx).edit().putBoolean("learn", on).apply()
    /** 🎯 Teclas que se adaptan a tu dedo y a la letra probable. */
    fun smartKeys(ctx: Context): Boolean = prefs(ctx).getBoolean("smartKeys", true)
    fun setSmartKeys(ctx: Context, on: Boolean) = prefs(ctx).edit().putBoolean("smartKeys", on).apply()

    /** El último tono que usaste (el ✨ de la barra lo repite). */
    fun tone(ctx: Context): Tone = try {
        Tone.valueOf(prefs(ctx).getString("tone", Tone.BONITO.name) ?: Tone.BONITO.name)
    } catch (e: Exception) {
        Tone.BONITO
    }
    fun setTone(ctx: Context, t: Tone) = prefs(ctx).edit().putString("tone", t.name).apply()
}

/**
 * La vibración de cada tecla. Usa el vibrador directo (no el "toque" del sistema), así vibra
 * aunque el teléfono tenga apagada la vibración al tocar.
 */
object Haptics {
    val LEVEL_NAMES = listOf("Apagada", "Suave", "Media", "Fuerte")

    /** Duración (ms) y fuerza (1–255) por nivel. */
    fun spec(level: Int): Pair<Long, Int> = when (level) {
        1 -> 10L to 70
        2 -> 16L to 150
        3 -> 24L to 255
        else -> 0L to 0
    }

    private var vibrator: Vibrator? = null

    private fun vibrator(ctx: Context): Vibrator? {
        vibrator?.let { return it }
        val v = try {
            if (Build.VERSION.SDK_INT >= 31) {
                (ctx.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager)?.defaultVibrator
            } else {
                @Suppress("DEPRECATION")
                ctx.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
            }
        } catch (e: Exception) {
            null
        }
        vibrator = v
        return v
    }

    fun tap(ctx: Context, level: Int = KeyboardPrefs.vibration(ctx)) {
        if (level <= 0) return
        val v = vibrator(ctx) ?: return
        if (!v.hasVibrator()) return
        val (ms, amp) = spec(level)
        try {
            v.vibrate(VibrationEffect.createOneShot(ms, if (v.hasAmplitudeControl()) amp else VibrationEffect.DEFAULT_AMPLITUDE))
        } catch (e: Exception) {
            // sin vibración en este teléfono
        }
    }
}
