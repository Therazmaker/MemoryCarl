package com.memorycarl.widgets

import android.annotation.SuppressLint
import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.widget.RemoteViews
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import org.json.JSONObject
import java.util.Calendar

/**
 * Mi Día: "🔋 ¿Cómo vas de energía?" desde el teléfono.
 * Una alarma cada N horas (las que pongas en MemoryCarl › Mi Día › Tú) dentro de tu horario;
 * la notificación trae los botones 1–5 y la respuesta viaja por el buzón como "energy".
 */
object EnergyAsk {
    const val NOTIF_ID = 4343
    private const val ASK = "com.memorycarl.widgets.ENERGY_ASK"
    private const val ANSWER = "com.memorycarl.widgets.ENERGY_ANSWER"
    private const val FLAGS = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    private val levelBtns = intArrayOf(R.id.lvl1, R.id.lvl2, R.id.lvl3, R.id.lvl4, R.id.lvl5)

    private fun askIntent(ctx: Context): PendingIntent =
        PendingIntent.getBroadcast(ctx, 7001, Intent(ctx, EnergyReceiver::class.java).setAction(ASK), FLAGS)

    fun answerIntent(ctx: Context, level: Int): PendingIntent =
        PendingIntent.getBroadcast(
            ctx, 7010 + level,
            Intent(ctx, EnergyReceiver::class.java).setAction("$ANSWER.$level").putExtra("level", level),
            FLAGS,
        )

    /** Programa la próxima pregunta (o la quita si están apagadas). */
    fun schedule(ctx: Context) {
        val am = ctx.getSystemService(AlarmManager::class.java) ?: return
        val pi = askIntent(ctx)
        am.cancel(pi)
        if (!Store.isConfigured(ctx)) return
        val cfg = Store.energyConfig(ctx)
        val last = maxOf(Store.lastEnergyAt(ctx), Store.lastAskAt(ctx))
        val at = Agenda.nextAskAt(System.currentTimeMillis(), last, cfg.every, cfg.fromMin, cfg.toMin) ?: return
        // No hace falta que sea al minuto exacto
        am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
    }

    /** ¿Toca preguntar ahora? (para el widget) */
    fun due(ctx: Context, now: Long = System.currentTimeMillis()): Boolean {
        val cfg = Store.energyConfig(ctx)
        if (cfg.every <= 0) return false
        val c = Calendar.getInstance().apply { timeInMillis = now }
        val m = c.get(Calendar.HOUR_OF_DAY) * 60 + c.get(Calendar.MINUTE)
        if (m < cfg.fromMin || m > cfg.toMin) return false
        return now - Store.lastEnergyAt(ctx) >= cfg.every * 3_600_000L
    }

    @SuppressLint("MissingPermission")
    fun notify(ctx: Context, title: String) {
        Reminders.ensureChannel(ctx)
        val nm = NotificationManagerCompat.from(ctx)
        if (!nm.areNotificationsEnabled()) return
        val last = Store.lastEnergyLevel(ctx)
        val lastAt = Store.lastEnergyAt(ctx)
        val sub = if (last in 1..5 && lastAt > 0) "Última: $last · ${Reminders.timeLabel(lastAt)}" else "Toca un número, no hace falta abrir nada"
        val v = RemoteViews(ctx.packageName, R.layout.notif_energy)
        v.setTextViewText(R.id.e_title, title)
        v.setTextViewText(R.id.e_sub, sub)
        levelBtns.forEachIndexed { i, id -> v.setOnClickPendingIntent(id, answerIntent(ctx, i + 1)) }
        val n = NotificationCompat.Builder(ctx, Reminders.CHANNEL)
            .setSmallIcon(R.drawable.ic_stat)
            .setContentTitle(title)
            .setContentText(sub)
            .setStyle(NotificationCompat.DecoratedCustomViewStyle())
            .setCustomContentView(v)
            .setCustomBigContentView(v)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setAutoCancel(true)
            .setTimeoutAfter(90 * 60 * 1000L)
            .build()
        try {
            nm.notify(NOTIF_ID, n)
        } catch (e: SecurityException) {
            // sin permiso de notificaciones
        }
    }

    /** Respondiste 1–5 (notificación o widget). */
    fun answer(ctx: Context, level: Int) {
        if (level !in 1..5) return
        val now = System.currentTimeMillis()
        Store.enqueue(ctx, "energy", JSONObject().put("level", level))
        Store.setLastEnergy(ctx, level, now)
        NotificationManagerCompat.from(ctx).cancel(NOTIF_ID)
        schedule(ctx)
        Widgets.updateAll(ctx)
        SyncWorker.now(ctx)
        val face = when (level) { 1, 2 -> "😮‍💨"; 3 -> "🙂"; else -> "💪" }
        android.widget.Toast.makeText(ctx, "$face Energía $level · anotada", android.widget.Toast.LENGTH_SHORT).show()
    }
}

class EnergyReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        val action = intent.action ?: return
        if (action.startsWith("com.memorycarl.widgets.ENERGY_ANSWER")) {
            EnergyAsk.answer(ctx, intent.getIntExtra("level", 0))
            return
        }
        // Suena la alarma: pregunta si corresponde y programa la siguiente
        val now = System.currentTimeMillis()
        val cfg = Store.energyConfig(ctx)
        val recent = now - Store.lastEnergyAt(ctx) < cfg.every * 3_600_000L * 9 / 10
        val atWorkOff = !cfg.atWork && Store.place(ctx) == "work"
        if (cfg.every > 0 && !recent && !atWorkOff && EnergyAsk.due(ctx, now)) {
            EnergyAsk.notify(ctx, "🔋 ¿Cómo vas de energía?")
            Store.setLastAskAt(ctx, now)
            Widgets.updateAll(ctx)
        }
        EnergyAsk.schedule(ctx)
    }
}
