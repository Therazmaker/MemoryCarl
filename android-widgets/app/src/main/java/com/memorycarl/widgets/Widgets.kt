package com.memorycarl.widgets

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.view.View
import android.widget.RemoteViews
import java.util.Locale

class ExpenseWidget : AppWidgetProvider() {
    override fun onUpdate(ctx: Context, mgr: AppWidgetManager, ids: IntArray) {
        ids.forEach { Widgets.renderExpense(ctx, mgr, it) }
        SyncWorker.schedulePeriodic(ctx)
    }
}

class JournalWidget : AppWidgetProvider() {
    override fun onUpdate(ctx: Context, mgr: AppWidgetManager, ids: IntArray) {
        ids.forEach { Widgets.renderJournal(ctx, mgr, it) }
        SyncWorker.schedulePeriodic(ctx)
    }
}

class TodayWidget : AppWidgetProvider() {
    override fun onUpdate(ctx: Context, mgr: AppWidgetManager, ids: IntArray) {
        ids.forEach { Widgets.renderToday(ctx, mgr, it) }
        SyncWorker.schedulePeriodic(ctx)
    }
}

/** ↻ en los widgets: baja ya lo último de MemoryCarl (lo que completaste en la app desaparece). */
class RefreshReceiver : android.content.BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        SyncWorker.now(ctx)
        android.widget.Toast.makeText(ctx, "↻ Actualizando…", android.widget.Toast.LENGTH_SHORT).show()
    }

    companion object {
        fun pending(ctx: Context): PendingIntent = PendingIntent.getBroadcast(
            ctx, 7100, Intent(ctx, RefreshReceiver::class.java).setAction("com.memorycarl.widgets.REFRESH"),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }
}

/** Mi Día: "¿Dónde estás?" con un toque, y lo próximo que sirve ahí. */
class PlaceWidget : AppWidgetProvider() {
    override fun onUpdate(ctx: Context, mgr: AppWidgetManager, ids: IntArray) {
        ids.forEach { Widgets.renderPlace(ctx, mgr, it) }
        SyncWorker.schedulePeriodic(ctx)
    }
}

object Widgets {
    private const val FLAGS = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE

    fun soles(v: Double): String = "S/ " + String.format(Locale.US, "%,.2f", v)

    fun updateAll(ctx: Context) {
        val mgr = AppWidgetManager.getInstance(ctx)
        mgr.getAppWidgetIds(ComponentName(ctx, ExpenseWidget::class.java)).forEach { renderExpense(ctx, mgr, it) }
        mgr.getAppWidgetIds(ComponentName(ctx, JournalWidget::class.java)).forEach { renderJournal(ctx, mgr, it) }
        mgr.getAppWidgetIds(ComponentName(ctx, TodayWidget::class.java)).forEach { renderToday(ctx, mgr, it) }
        mgr.getAppWidgetIds(ComponentName(ctx, PlaceWidget::class.java)).forEach { renderPlace(ctx, mgr, it) }
    }

    private val energyBtns = intArrayOf(R.id.wlvl1, R.id.wlvl2, R.id.wlvl3, R.id.wlvl4, R.id.wlvl5)
    private val placeBtns = mapOf("work" to R.id.place_work, "bus" to R.id.place_bus, "walk" to R.id.place_walk, "home" to R.id.place_home)

    fun renderPlace(ctx: Context, mgr: AppWidgetManager, id: Int) {
        val v = RemoteViews(ctx.packageName, R.layout.widget_place)
        val place = Store.place(ctx)
        for ((p, btn) in placeBtns) {
            v.setInt(btn, "setBackgroundResource", if (p == place) R.drawable.btn_primary else R.drawable.btn_soft)
            v.setOnClickPendingIntent(btn, if (Store.isConfigured(ctx)) PlaceReceiver.pending(ctx, p) else openActivity(ctx, MainActivity::class.java, 400))
        }
        val now = System.currentTimeMillis()
        val end = java.util.Calendar.getInstance().apply {
            set(java.util.Calendar.HOUR_OF_DAY, 23); set(java.util.Calendar.MINUTE, 59)
        }.timeInMillis
        val tasks = Store.tasks(ctx)
        val next = (place?.let { Agenda.pick(tasks, it, now, end) })
            ?: tasks.filter { it.id.startsWith("ag_") && it.remindAt != null }.minByOrNull { it.remindAt ?: Long.MAX_VALUE }
        if (next == null) {
            v.setViewVisibility(R.id.next_row, View.GONE)
            v.setViewVisibility(R.id.next_empty, View.VISIBLE)
            v.setTextViewText(R.id.next_empty, if (Store.isConfigured(ctx)) "Nada pendiente en Mi Día 😌" else "Toca para configurar")
        } else {
            v.setViewVisibility(R.id.next_row, View.VISIBLE)
            v.setViewVisibility(R.id.next_empty, View.GONE)
            val extra = buildList {
                next.remindAt?.let { add(Reminders.timeLabel(it)) }
                if (next.minutes > 0) add("${next.minutes} min")
                if (next.firstStep.isNotBlank()) add("A) ${next.firstStep}")
            }.joinToString(" · ")
            v.setTextViewText(R.id.next_text, if (extra.isBlank()) next.text else "${next.text}\n$extra")
            v.setOnClickPendingIntent(R.id.next_done, ActionReceiver.pending(ctx, ActionReceiver.DONE, next))
        }
        v.setTextViewText(R.id.place_title, if (place != null) "🗓️ ${Agenda.label(place)}" else "🗓️ ¿Dónde estás?")
        // 🔋 Energía: la última marca y, si ya toca, los botones 1–5
        val lvl = Store.lastEnergyLevel(ctx)
        val lvlAt = Store.lastEnergyAt(ctx)
        v.setTextViewText(R.id.energy_last, if (lvl in 1..5 && lvlAt > 0) "🔋 $lvl · ${Reminders.timeLabel(lvlAt)}" else "🔋 —")
        val ask = Store.isConfigured(ctx) && (EnergyAsk.due(ctx) || (place == "home" && now - lvlAt > 2 * 3_600_000L))
        v.setViewVisibility(R.id.energy_row, if (ask) View.VISIBLE else View.GONE)
        energyBtns.forEachIndexed { i, b -> v.setOnClickPendingIntent(b, EnergyAsk.answerIntent(ctx, i + 1)) }
        v.setOnClickPendingIntent(R.id.place_title, openActivity(ctx, MainActivity::class.java, 401))
        v.setOnClickPendingIntent(R.id.place_refresh, RefreshReceiver.pending(ctx))
        mgr.updateAppWidget(id, v)
    }

    private fun openActivity(ctx: Context, cls: Class<*>, req: Int): PendingIntent {
        val i = Intent(ctx, cls).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
        return PendingIntent.getActivity(ctx, req, i, FLAGS)
    }

    fun renderExpense(ctx: Context, mgr: AppWidgetManager, id: Int) {
        val v = RemoteViews(ctx.packageName, R.layout.widget_expense)
        val s = Store.summary(ctx)
        val rw = s?.optJSONObject("runway")
        val total = s?.takeIf { it.has("totalBalance") && !it.isNull("totalBalance") }?.optDouble("totalBalance")
        val label = rw?.optString("paydayLabel", "") ?: ""
        when {
            !Store.isConfigured(ctx) -> {
                v.setTextViewText(R.id.title, "💸 MemoryCarl")
                v.setTextViewText(R.id.free, "Configurar")
                v.setTextViewText(R.id.sub, "Toca para poner tu API key")
            }
            total != null -> {
                // El mismo TOTAL de la pestaña Finanzas
                v.setTextViewText(R.id.title, "💸 En tus cuentas")
                v.setTextViewText(R.id.free, soles(total))
                v.setTextViewText(R.id.sub, if (label.isNotBlank()) "Próximo cobro $label" else "Total de Finanzas")
            }
            else -> {
                v.setTextViewText(R.id.title, "💸 En tus cuentas")
                v.setTextViewText(R.id.free, "S/ —")
                v.setTextViewText(R.id.sub, "Abre MemoryCarl para actualizar")
            }
        }
        v.setOnClickPendingIntent(R.id.btn_add, openActivity(ctx, if (Store.isConfigured(ctx)) ExpenseActivity::class.java else MainActivity::class.java, 101))
        v.setOnClickPendingIntent(R.id.root, openActivity(ctx, MainActivity::class.java, 100))
        mgr.updateAppWidget(id, v)
    }

    fun renderJournal(ctx: Context, mgr: AppWidgetManager, id: Int) {
        val v = RemoteViews(ctx.packageName, R.layout.widget_journal)
        v.setOnClickPendingIntent(R.id.btn_write, openActivity(ctx, if (Store.isConfigured(ctx)) JournalActivity::class.java else MainActivity::class.java, 201))
        v.setOnClickPendingIntent(R.id.root, openActivity(ctx, if (Store.isConfigured(ctx)) JournalActivity::class.java else MainActivity::class.java, 202))
        v.setOnClickPendingIntent(R.id.btn_day, openActivity(ctx, if (Store.isConfigured(ctx)) DayActivity::class.java else MainActivity::class.java, 203))
        mgr.updateAppWidget(id, v)
    }

    private val rows = intArrayOf(R.id.row1, R.id.row2, R.id.row3, R.id.row4)
    private val texts = intArrayOf(R.id.task1, R.id.task2, R.id.task3, R.id.task4)
    private val dones = intArrayOf(R.id.done1, R.id.done2, R.id.done3, R.id.done4)

    fun renderToday(ctx: Context, mgr: AppWidgetManager, id: Int) {
        val v = RemoteViews(ctx.packageName, R.layout.widget_today)
        val tasks = Store.tasks(ctx).sortedBy { it.remindAt ?: Long.MAX_VALUE }.take(4)
        v.setViewVisibility(R.id.empty, if (tasks.isEmpty()) View.VISIBLE else View.GONE)
        v.setTextViewText(R.id.empty, if (Store.isConfigured(ctx)) "Nada pendiente 🎉" else "Toca para configurar")
        for (i in rows.indices) {
            val t = tasks.getOrNull(i)
            if (t == null) {
                v.setViewVisibility(rows[i], View.GONE)
                continue
            }
            v.setViewVisibility(rows[i], View.VISIBLE)
            val extra = buildList {
                t.remindAt?.let { add("⏰ " + Reminders.timeLabel(it)) }
                if (t.stepsTotal > 0) add("${t.stepsDone}/${t.stepsTotal}")
            }.joinToString(" · ")
            v.setTextViewText(texts[i], if (extra.isBlank()) t.text else "${t.text}\n$extra")
            v.setOnClickPendingIntent(dones[i], ActionReceiver.pending(ctx, ActionReceiver.DONE, t))
        }
        v.setOnClickPendingIntent(R.id.root, openActivity(ctx, MainActivity::class.java, 300))
        v.setOnClickPendingIntent(R.id.refresh, RefreshReceiver.pending(ctx))
        mgr.updateAppWidget(id, v)
    }
}
