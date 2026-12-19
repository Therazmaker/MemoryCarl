package com.memorycarl.widgets

import android.Manifest
import android.app.Activity
import android.app.AlarmManager
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.text.InputType
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.core.app.NotificationManagerCompat
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * Configuración: servidor y API key (la misma de Ajustes de NeuroChat), permisos para los
 * avisos, prueba de notificación y cómo poner los widgets.
 */
class MainActivity : Activity() {
    private lateinit var status: TextView
    private lateinit var widgetsInfo: TextView
    private lateinit var modelInfo: TextView
    private lateinit var placesInfo: TextView
    private lateinit var keyboardInfo: TextView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Reminders.ensureChannel(this)
        val col = Ui.column(this, 20)
        col.addView(Ui.text(this, "✨ MemoryCarl Widgets", 22f, bold = true))
        col.addView(Ui.text(this, "Gastos y diario desde la pantalla de inicio, y avisos de tus tareas en el teléfono y el reloj.", 14f, muted = true))
        col.addView(Ui.spacer(this, 12))

        col.addView(Ui.text(this, "Servidor", 13f, muted = true))
        val url = Ui.input(this, Store.DEFAULT_URL, InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI)
        url.setText(Store.serverUrl(this))
        col.addView(url)
        col.addView(Ui.text(this, "API key (la misma que pusiste en Ajustes de NeuroChat)", 13f, muted = true))
        val key = Ui.input(this, if (Store.apiKey(this).isNotBlank()) "•••••••• (guardada; escribe para cambiarla)" else "Tu API key", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD)
        col.addView(key)
        col.addView(Ui.button(this, "Guardar y probar", primary = true) {
            Store.saveConfig(this, url.text.toString().ifBlank { Store.DEFAULT_URL }, key.text.toString())
            key.setText("")
            testConnection()
        })

        status = Ui.text(this, "", 14f)
        col.addView(status)
        col.addView(Ui.spacer(this, 12))

        addKeyboardSection(col)
        col.addView(Ui.spacer(this, 12))

        col.addView(Ui.text(this, "Avisos", 17f, bold = true))
        col.addView(Ui.button(this, "Permitir notificaciones") { askNotifications() })
        if (Build.VERSION.SDK_INT in 31..32) {
            col.addView(Ui.button(this, "Permitir avisos a la hora exacta") {
                startActivity(Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, Uri.parse("package:$packageName")))
            })
        }
        col.addView(Ui.button(this, "Probar un aviso") {
            Reminders.notify(this, TaskInfo("prueba_aviso", "Así se ve un aviso de MemoryCarl", System.currentTimeMillis(), 1, 3))
            if (!NotificationManagerCompat.from(this).areNotificationsEnabled()) Toast.makeText(this, "Primero permite las notificaciones", Toast.LENGTH_LONG).show()
        })
        col.addView(Ui.button(this, "Sincronizar ahora") {
            SyncWorker.now(this)
            Toast.makeText(this, "Sincronizando…", Toast.LENGTH_SHORT).show()
            status.postDelayed({ refreshStatus() }, 4000)
        })
        col.addView(Ui.spacer(this, 12))

        col.addView(Ui.text(this, "📍 Mis lugares", 17f, bold = true))
        col.addView(Ui.text(this, "Mira dónde estás cada ~15 min y al entrar o salir de tus lugares. Cuando pasas un rato en un sitio lo manda a MemoryCarl; ahí, en Mi Día → 📍 Lugares, le dices qué es (casa, trabajo, tu tienda…). Al salir de una tienda tuya te pregunta por la compra y La Canasta la deja pendiente.", 13f, muted = true))
        placesInfo = Ui.text(this, "", 14f)
        col.addView(placesInfo)
        col.addView(Ui.button(this, "Activar Mis lugares", primary = true) { enablePlaces() })
        col.addView(Ui.button(this, "Que la batería no la duerma") {
            try {
                startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
            } catch (e: Exception) {
                startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName")))
            }
            Toast.makeText(this, "Busca MemoryCarl Widgets y elige \"Sin restricciones\"", Toast.LENGTH_LONG).show()
        })
        col.addView(Ui.button(this, "Apagar Mis lugares") {
            Places.stop(this)
            refreshPlaces()
            Toast.makeText(this, "Mis lugares apagado", Toast.LENGTH_SHORT).show()
        })
        col.addView(Ui.spacer(this, 12))

        col.addView(Ui.text(this, "🧠 Modelo local (Gemma)", 17f, bold = true))
        col.addView(Ui.text(this, "Un modelo chico que corre en el teléfono, sin internet. Entiende lo que cuentas en \"Cuéntame tu día\" y propone los números de tu Bitácora. No reemplaza a Carl: solo ordena.", 13f, muted = true))
        modelInfo = Ui.text(this, "", 14f)
        col.addView(modelInfo)
        col.addView(Ui.button(this, "🧠 Cuéntame tu día", primary = true) { startActivity(Intent(this, DayActivity::class.java)) })
        col.addView(Ui.button(this, "Elegir archivo del modelo (.task)") {
            startActivityForResult(
                Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"),
                PICK_MODEL,
            )
        })
        col.addView(Ui.button(this, "Quitar el modelo") {
            LocalModel.delete(this)
            refreshModel()
            Toast.makeText(this, "Modelo quitado", Toast.LENGTH_SHORT).show()
        })
        col.addView(Ui.text(this, "Cómo conseguirlo: en Hugging Face busca \"litert-community/Gemma3-1B-IT\", acepta la licencia de Google y descarga gemma3-1b-it-int4.task (unos 550 MB). Después tócalo aquí arriba en \"Elegir archivo\". Es el mismo archivo que usa la app Google AI Edge Gallery.", 13f, muted = true))
        col.addView(Ui.spacer(this, 12))

        col.addView(Ui.text(this, "Poner los widgets", 17f, bold = true))
        widgetsInfo = Ui.text(this, "", 13f, muted = true)
        col.addView(widgetsInfo)
        col.addView(Ui.button(this, "Poner 💸 Gasto rápido") { pinWidget(ExpenseWidget::class.java) })
        col.addView(Ui.button(this, "Poner 📓 Diario") { pinWidget(JournalWidget::class.java) })
        col.addView(Ui.button(this, "Poner ✅ Hoy") { pinWidget(TodayWidget::class.java) })
        col.addView(Ui.text(this, "Si no pasa nada al tocarlos: en Ajustes → Apps → MemoryCarl Widgets → Otros permisos, activa \"Atajos de la pantalla de inicio\" y vuelve a intentar. También puedes mantener presionada la pantalla de inicio → Widgets y buscar \"MemoryCarl Widgets\".\nLo que registres llega a MemoryCarl la próxima vez que la abras.", 13f, muted = true))
        col.addView(Ui.spacer(this, 8))
        col.addView(Ui.text(this, "En el reloj", 17f, bold = true))
        col.addView(Ui.text(this, "En la app de tu reloj (Mi Fitness, Zepp…) entra a Notificaciones y activa \"MemoryCarl Widgets\". Los avisos te llegan al reloj con su vibración.", 14f))

        setContentView(ScrollView(this).apply { addView(col) })
        SyncWorker.schedulePeriodic(this)
        refreshKeyboard()
        refreshStatus()
        refreshModel()
        refreshPlaces()
    }

    private fun refreshPlaces() {
        if (!::placesInfo.isInitialized) return
        val parts = mutableListOf<String>()
        parts.add(if (Places.isEnabled(this)) "✓ Activado" else "Apagado")
        if (Places.isEnabled(this)) {
            if (!Places.hasLocation(this)) parts.add("⚠️ Falta el permiso de ubicación")
            else if (!Places.hasBackground(this)) parts.add("⚠️ La ubicación tiene que estar en \"Permitir todo el tiempo\" (si no, solo funciona con la app abierta)")
            val last = Places.lastSampleAt(this)
            if (last > 0) parts.add("Última ubicación: " + SimpleDateFormat("d MMM HH:mm", Locale("es", "PE")).format(Date(last)))
            val sent = Places.sentCount(this)
            parts.add(
                if (sent == 0) "Todavía no mandé ninguna visita (hace falta quedarte ~15 min en un sitio)"
                else "Visitas mandadas: $sent · la última a las " + SimpleDateFormat("HH:mm", Locale("es", "PE")).format(Date(Places.lastSentAt(this))),
            )
            val q = Places.queued(this)
            if (q > 0) parts.add("⏳ $q visita(s) esperando para subir")
            val spots = Places.spots(this)
            parts.add(if (spots.isEmpty()) "Todavía no le enseñaste ningún lugar" else "Vigilando ${spots.size} lugar(es)")
            Places.openStay(this)?.let { st ->
                val name = spots.find { it.id == st.spotId }?.let { "${it.emoji} ${it.name}" } ?: "un sitio sin nombre"
                parts.add("Ahora: en $name desde las " + SimpleDateFormat("HH:mm", Locale("es", "PE")).format(Date(st.from)))
            }
        }
        placesInfo.text = parts.joinToString("\n")
    }

    /**
     * Si Android no mostró "todo el tiempo" (algunos teléfonos, o si ya lo negaste antes), se abre
     * la página de permisos de la app: Ubicación → Permitir todo el tiempo.
     */
    private fun openLocationSettings() {
        Toast.makeText(this, "Entra a Permisos → Ubicación y elige \"Permitir todo el tiempo\"", Toast.LENGTH_LONG).show()
        try {
            startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName")))
        } catch (e: Exception) {
            // sin pantalla de ajustes
        }
    }

    private fun askedBackground() = getSharedPreferences("mc_places", MODE_PRIVATE).getBoolean("askedBg", false)

    /** Primero la ubicación normal; después "todo el tiempo" (Android la pide aparte). */
    private fun enablePlaces() {
        if (!Places.hasLocation(this)) {
            requestPermissions(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION), PERM_LOCATION)
            return
        }
        Places.setEnabled(this, true)
        if (!Places.hasBackground(this) && Build.VERSION.SDK_INT >= 29) {
            // Android 11+: el pedido lleva a sus ajustes; si ya lo negaste antes, no sale nada y vamos directo
            if (Build.VERSION.SDK_INT >= 30 && !shouldShowRequestPermissionRationale(Manifest.permission.ACCESS_BACKGROUND_LOCATION) && askedBackground()) {
                openLocationSettings()
            } else {
                Toast.makeText(this, "En la pantalla que sigue elige \"Permitir todo el tiempo\"", Toast.LENGTH_LONG).show()
                getSharedPreferences("mc_places", MODE_PRIVATE).edit().putBoolean("askedBg", true).apply()
                requestPermissions(arrayOf(Manifest.permission.ACCESS_BACKGROUND_LOCATION), PERM_BACKGROUND)
            }
            return
        }
        Places.start(this, force = true)
        refreshPlaces()
        Toast.makeText(this, "📍 Mis lugares activado", Toast.LENGTH_SHORT).show()
    }

    private fun refreshModel() {
        modelInfo.text = if (LocalModel.isReady(this)) "✓ Modelo listo: ${LocalModel.name(this).ifBlank { "model.task" }} (${LocalModel.sizeLabel(this)})" else "Sin modelo todavía"
    }

    @Deprecated("Activity clásica")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != PICK_MODEL || resultCode != RESULT_OK) return
        val uri = data?.data ?: return
        val name = try {
            contentResolver.query(uri, arrayOf(android.provider.OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
                if (c.moveToFirst()) c.getString(0) else null
            }
        } catch (e: Exception) {
            null
        } ?: "model.task"
        modelInfo.text = "Copiando $name…"
        Thread {
            val msg = try {
                LocalModel.importFrom(this, uri, name) { pct -> runOnUiThread { modelInfo.text = "Copiando $name… $pct%" } }
                "🧠 Modelo listo"
            } catch (e: Throwable) {
                "⚠️ ${e.message ?: "No se pudo copiar"}"
            }
            runOnUiThread {
                refreshModel()
                Toast.makeText(this, msg, Toast.LENGTH_LONG).show()
            }
        }.start()
    }

    companion object {
        private const val PICK_MODEL = 42
        private const val PERM_LOCATION = 2
        private const val PERM_BACKGROUND = 3
        private const val PERM_SHOTS = 4
        private val TRAINING = listOf(
            "hola cómo estás, qué tal tu día",
            "mañana paso por ti a las ocho",
            "ya llegué, avísame cuando salgas",
            "quiero comer algo rico hoy en la noche",
            "gracias por todo, te quiero mucho",
            "vamos al parque el sábado temprano",
        )
    }

    override fun onResume() {
        super.onResume()
        if (::status.isInitialized) refreshStatus()
        // Al volver de los ajustes con "todo el tiempo" ya dado, empiezan las geocercas
        if (Places.isEnabled(this)) Places.start(this)
        refreshPlaces()
        refreshKeyboard()
        refreshHeatmap()
    }

    // ------------------------------------------------------------------ ⌨️ Teclado Carl

    private fun addKeyboardSection(col: android.widget.LinearLayout) {
        col.addView(Ui.text(this, "⌨️ Teclado Carl", 17f, bold = true))
        col.addView(Ui.text(this, "Un teclado en español que vibra en cada tecla y, arriba, una barra de IA: escribe como salga y toca ✨ Bonito, 💗 Cariñoso, 👔 Formal, ✂️ Corto, 😂 Gracioso o ✅ Corregir. Si seleccionas un pedazo, solo reescribe ese pedazo. ↶ Deshacer vuelve a lo tuyo. 🌐 te regresa a tu teclado de siempre (mantén apretado para elegir). Mantén apretada una vocal para la tilde (á é í ó ú) y ? o ! para ¿ ¡.", 13f, muted = true))
        keyboardInfo = Ui.text(this, "", 14f)
        col.addView(keyboardInfo)
        col.addView(Ui.button(this, "1. Activar Teclado Carl", primary = true) {
            try {
                startActivity(Intent(Settings.ACTION_INPUT_METHOD_SETTINGS))
                Toast.makeText(this, "Activa \"Teclado Carl\" y vuelve", Toast.LENGTH_LONG).show()
            } catch (e: Exception) {
                Toast.makeText(this, "Búscalo en Ajustes → Sistema → Teclados", Toast.LENGTH_LONG).show()
            }
        })
        col.addView(Ui.button(this, "2. Usar Teclado Carl") {
            (getSystemService(INPUT_METHOD_SERVICE) as android.view.inputmethod.InputMethodManager).showInputMethodPicker()
        })

        col.addView(Ui.text(this, "💬 Leer el chat: con esto el teclado ve con quién hablas y los últimos mensajes, y te propone respuestas (💬 Responder) sabiendo quién es en tus Personas. Solo lee cuando el teclado está abierto en WhatsApp, Telegram, Instagram o Messenger; nunca en grupos. Para que 💬 Responder entienda la conversación, guarda en el teléfono los últimos mensajes de cada chat (solo con quién hablas 1 a 1).", 13f, muted = true))
        col.addView(Ui.button(this, "3. Activar «leer el chat» (Accesibilidad)") {
            try {
                startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
                Toast.makeText(this, "Entra a \"Teclado Carl: leer el chat\" y actívalo", Toast.LENGTH_LONG).show()
            } catch (e: Exception) {
                Toast.makeText(this, "Búscalo en Ajustes → Accesibilidad", Toast.LENGTH_LONG).show()
            }
        })
        col.addView(Ui.text(this, "Algunos bancos y Yape se ponen alerta si ven un lector de accesibilidad encendido. Si te molestan, apágalo aquí antes de abrirlos (para volver a usarlo, actívalo otra vez en el paso 3).", 13f, muted = true))
        col.addView(Ui.button(this, "⏻ Apagar «leer el chat» ahora") {
            val r = ChatReader.instance
            if (r == null && !ChatReader.isEnabled(this)) Toast.makeText(this, "Ya está apagado", Toast.LENGTH_SHORT).show()
            else {
                try { r?.disableSelf() } catch (e: Exception) { }
                if (ChatReader.isEnabled(this)) {
                    startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
                    Toast.makeText(this, "Apaga \"Teclado Carl: leer el chat\"", Toast.LENGTH_LONG).show()
                } else Toast.makeText(this, "✓ Lector apagado", Toast.LENGTH_SHORT).show()
            }
        })

        // 🔒 Apps excluidas
        col.addView(Ui.text(this, "🔒 Apps excluidas: en Yape, bancos y billeteras el teclado se cambia solo a tu otro teclado y no lee ni aprende nada.", 13f, muted = true))
        guardInfo = Ui.text(this, "", 13f)
        col.addView(guardInfo)
        col.addView(Ui.button(this, "Elegir apps excluidas") { pickExcluded() })
        refreshGuard()

        col.addView(Ui.text(this, "📸 Capturas: cuando tomas una captura de pantalla, sale chiquita arriba en el teclado; tócala y se pega en el chat. Mantén apretada para descartarla.", 13f, muted = true))
        col.addView(Ui.button(this, "4. Permitir ver capturas") {
            if (Screenshots.hasPermission(this)) Toast.makeText(this, "✓ Ya está permitido", Toast.LENGTH_SHORT).show()
            else requestPermissions(arrayOf(Screenshots.permission()), PERM_SHOTS)
        })
        if (Build.VERSION.SDK_INT >= 33) {
            col.addView(Ui.text(this, "Si Android dice «Ajuste restringido»: ve a Ajustes → Apps → MemoryCarl Widgets, toca ⋮ arriba a la derecha → «Permitir ajustes restringidos», y vuelve a intentar.", 13f, muted = true))
            col.addView(Ui.button(this, "Abrir la info de la app") {
                startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName")))
            })
        }

        col.addView(Ui.text(this, "Clave de Gemini (Google AI Studio → Get API key; puede ser la misma que usa NeuroChat)", 13f, muted = true))
        val gem = Ui.input(this, if (KeyboardPrefs.geminiKey(this).isNotBlank()) "•••••••• (guardada; escribe para cambiarla)" else "AIza…", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD)
        col.addView(gem)
        col.addView(Ui.button(this, "Guardar clave de Gemini") {
            val k = gem.text.toString().trim()
            if (k.isBlank()) {
                Toast.makeText(this, "Pega la clave primero", Toast.LENGTH_SHORT).show()
            } else {
                KeyboardPrefs.setGeminiKey(this, k)
                gem.setText("")
                gem.hint = "•••••••• (guardada; escribe para cambiarla)"
                Toast.makeText(this, "✓ Clave guardada", Toast.LENGTH_SHORT).show()
                refreshKeyboard()
            }
        })

        col.addView(Ui.text(this, "Modelo", 13f, muted = true))
        val models = Ui.chipRow(this, col)
        val modelChips = mutableListOf<android.widget.Button>()
        for ((id, label) in KeyboardAi.MODELS) {
            val b = Ui.chip(this, label) { btn ->
                KeyboardPrefs.setModel(this, id)
                modelChips.forEach { Ui.setChipOn(it, it == btn) }
            }
            Ui.setChipOn(b, KeyboardPrefs.model(this) == id)
            modelChips.add(b)
            models.addView(b)
        }

        col.addView(Ui.text(this, "Vibración al escribir", 13f, muted = true))
        val vib = Ui.chipRow(this, col)
        val vibChips = mutableListOf<android.widget.Button>()
        Haptics.LEVEL_NAMES.forEachIndexed { level, name ->
            val b = Ui.chip(this, name) { btn ->
                KeyboardPrefs.setVibration(this, level)
                vibChips.forEach { Ui.setChipOn(it, it == btn) }
                Haptics.tap(this, level)
            }
            Ui.setChipOn(b, KeyboardPrefs.vibration(this) == level)
            vibChips.add(b)
            vib.addView(b)
        }
        col.addView(Ui.text(this, "👥 Aprender de tus chats: al cerrar el teclado en un chat con alguien de tus Personas, manda a MemoryCarl los últimos mensajes y lo nuevo que la IA saque (planes, fechas, cómo está, lo que quedaste en hacer). Con alguien que no conoce no manda nada: te pregunta si lo registras. Nunca grupos.", 13f, muted = true))
        val learn = Ui.chipRow(this, col)
        val learnChips = mutableListOf<android.widget.Button>()
        listOf(true to "Sí, aprender", false to "No").forEach { (on, label) ->
            val b = Ui.chip(this, label) { btn ->
                KeyboardPrefs.setLearn(this, on)
                learnChips.forEach { Ui.setChipOn(it, it == btn) }
                refreshKeyboard()
            }
            Ui.setChipOn(b, KeyboardPrefs.learn(this) == on)
            learnChips.add(b)
            learn.addView(b)
        }
        col.addView(Ui.input(this, "Pruébalo aquí ✍️", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES or InputType.TYPE_TEXT_FLAG_MULTI_LINE))

        // 🎯 Mapa de calor
        col.addView(Ui.text(this, "🎯 Teclas que aprenden de tu dedo", 15f, bold = true))
        col.addView(Ui.text(this, "El teclado anota dónde cae tu dedo en cada letra (solo en palabras que quedaron bien) y mueve, sin que se vea, la zona de cada tecla a donde tú tocas. También agranda por dentro la letra que más probablemente sigue: después de «hol», la «a». Todo se queda en el teléfono.", 13f, muted = true))
        val smart = Ui.chipRow(this, col)
        val smartChips = mutableListOf<android.widget.Button>()
        listOf(true to "Sí, adaptar", false to "No").forEach { (on, label) ->
            val b = Ui.chip(this, label) { btn ->
                KeyboardPrefs.setSmartKeys(this, on)
                smartChips.forEach { Ui.setChipOn(it, it == btn) }
            }
            Ui.setChipOn(b, KeyboardPrefs.smartKeys(this) == on)
            smartChips.add(b)
            smart.addView(b)
        }
        heatInfo = Ui.text(this, "", 13f, muted = true)
        col.addView(heatInfo)
        heatmap = HeatmapView(this)
        col.addView(heatmap)
        col.addView(Ui.text(this, "Entrenar (opcional): escribe estas frases abajo con Teclado Carl, rápido y sin mirar mucho, como escribes siempre. Con 2 o 3 vueltas el mapa ya queda bien.", 13f, muted = true))
        col.addView(Ui.text(this, TRAINING.joinToString("\n") { "• $it" }, 14f))
        col.addView(Ui.input(this, "Escribe las frases aquí ✍️", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE))
        val heatRow = Ui.chipRow(this, col)
        heatRow.addView(Ui.chip(this, "↻ Ver cómo va") { refreshHeatmap() })
        heatRow.addView(Ui.chip(this, "🗑 Borrar mi mapa") {
            Touches.reset(this)
            refreshHeatmap()
            Toast.makeText(this, "Mapa borrado: empieza a aprender de nuevo", Toast.LENGTH_SHORT).show()
        })
        refreshHeatmap()
    }

    private lateinit var guardInfo: android.widget.TextView

    private fun refreshGuard() {
        if (!::guardInfo.isInitialized) return
        val apps = AppGuard.launchable(this).filter { AppGuard.isExcluded(this, it.first) }
        guardInfo.text = if (apps.isEmpty()) "No encontré apps de bancos instaladas. Si usas alguna, agrégala aquí."
        else "Excluidas: " + apps.joinToString(", ") { it.second }
    }

    private fun pickExcluded() {
        val apps = AppGuard.launchable(this)
        if (apps.isEmpty()) {
            Toast.makeText(this, "No pude ver tus apps", Toast.LENGTH_SHORT).show()
            return
        }
        // Las excluidas primero
        val sorted = apps.sortedBy { if (AppGuard.isExcluded(this, it.first)) 0 else 1 }
        val checked = BooleanArray(sorted.size) { AppGuard.isExcluded(this, sorted[it].first) }
        android.app.AlertDialog.Builder(this)
            .setTitle("Apps sin Teclado Carl")
            .setMultiChoiceItems(sorted.map { it.second }.toTypedArray(), checked) { _, i, on -> checked[i] = on }
            .setPositiveButton("Guardar") { _, _ ->
                sorted.forEachIndexed { i, (pkg, _) ->
                    if (checked[i] != AppGuard.isExcluded(this, pkg)) AppGuard.setExcluded(this, pkg, checked[i])
                }
                refreshGuard()
                Toast.makeText(this, "✓ Guardado", Toast.LENGTH_SHORT).show()
            }
            .setNegativeButton("Cancelar", null)
            .show()
    }

    private lateinit var heatInfo: android.widget.TextView
    private lateinit var heatmap: HeatmapView

    private fun refreshHeatmap() {
        if (!::heatmap.isInitialized) return
        val m = Touches.model(this)
        heatmap.model = m
        heatInfo.text = if (m.samples == 0) "Todavía no hay toques aprendidos: escribe con Teclado Carl y aquí verás tu mapa."
        else "Toques aprendidos: ${m.samples} en ${m.letters().size} letras"
        heatmap.invalidate()
    }

    private fun refreshKeyboard() {
        if (!::keyboardInfo.isInitialized) return
        val imm = getSystemService(INPUT_METHOD_SERVICE) as android.view.inputmethod.InputMethodManager
        val enabled = try { imm.enabledInputMethodList.any { it.packageName == packageName } } catch (e: Exception) { false }
        val current = Settings.Secure.getString(contentResolver, Settings.Secure.DEFAULT_INPUT_METHOD) ?: ""
        val parts = mutableListOf<String>()
        parts.add(
            when {
                current.startsWith("$packageName/") -> "✓ Estás usando Teclado Carl"
                enabled -> "✓ Activado · falta elegirlo (paso 2)"
                else -> "Todavía no está activado (paso 1)"
            },
        )
        parts.add(if (ChatReader.isEnabled(this)) "✓ Lee el chat (💬 Responder listo)" else "Leer el chat: apagado (paso 3)")
        val people = PeopleMatch.fromSummary(Store.summary(this)).size
        parts.add(if (people > 0) "✓ Conoce $people personas de tus Personas" else "⚠️ Todavía no tiene tu lista de Personas: abre MemoryCarl y toca «Sincronizar ahora»")
        if (KeyboardPrefs.learn(this)) {
            val sent = ChatLearn.sentCount(this)
            parts.add(if (sent == 0) "👥 Aprende de tus chats (todavía no mandó nada)" else "👥 Mandó $sent nota(s) de chats a Personas · la última a las " + SimpleDateFormat("HH:mm", Locale("es", "PE")).format(Date(ChatLearn.lastSentAt(this))))
        }
        parts.add(if (KeyboardPrefs.geminiKey(this).isNotBlank()) "✓ Clave de Gemini guardada" else "⚠️ Falta la clave de Gemini (sin ella el teclado escribe, pero la IA no)")
        keyboardInfo.text = parts.joinToString("\n")
    }

    private fun refreshStatus() {
        val parts = mutableListOf<String>()
        parts.add(if (Store.isConfigured(this)) "✓ Configurada" else "Falta la API key")
        val last = Store.lastSync(this)
        if (last > 0) parts.add("Última sincronización: " + SimpleDateFormat("d MMM HH:mm", Locale("es", "PE")).format(Date(last)))
        val pending = Store.outbox(this).length()
        if (pending > 0) parts.add("$pending registro(s) esperando internet")
        val err = Store.lastError(this)
        if (err.isNotBlank()) parts.add("⚠️ $err")
        if (!NotificationManagerCompat.from(this).areNotificationsEnabled()) parts.add("⚠️ Notificaciones apagadas")
        if (Build.VERSION.SDK_INT >= 31) {
            val am = getSystemService(AlarmManager::class.java)
            if (am != null && !am.canScheduleExactAlarms()) parts.add("⚠️ Avisos exactos sin permiso (pueden llegar unos minutos tarde)")
        }
        status.text = parts.joinToString("\n")
        // Cuántos widgets de esta app reconoce Android (si son 3, el problema es la lista del launcher)
        if (::widgetsInfo.isInitialized) {
            val mgr = AppWidgetManager.getInstance(this)
            val known = try { mgr.getInstalledProvidersForPackage(packageName, null).size } catch (e: Exception) { -1 }
            val placed = listOf(ExpenseWidget::class.java, JournalWidget::class.java, TodayWidget::class.java)
                .sumOf { mgr.getAppWidgetIds(ComponentName(this, it)).size }
            widgetsInfo.text = "Android reconoce $known widgets de esta app · tienes $placed en tu pantalla" +
                if (mgr.isRequestPinAppWidgetSupported) "" else "\nTu pantalla de inicio no deja ponerlos desde aquí: usa la lista de widgets."
        }
    }

    /** Pide a la pantalla de inicio que ponga el widget (sin pasar por la lista de widgets). */
    private fun pinWidget(cls: Class<*>) {
        val mgr = AppWidgetManager.getInstance(this)
        val ok = try {
            mgr.isRequestPinAppWidgetSupported && mgr.requestPinAppWidget(ComponentName(this, cls), null, null)
        } catch (e: Exception) {
            false
        }
        Toast.makeText(
            this,
            if (ok) "Confirma en la pantalla que aparece" else "Tu pantalla de inicio no lo permitió: activa \"Atajos de la pantalla de inicio\" en los permisos de la app",
            Toast.LENGTH_LONG,
        ).show()
        status.postDelayed({ refreshStatus() }, 3000)
    }

    private fun testConnection() {
        status.text = "Probando…"
        Thread {
            val msg = try {
                val r = Api.request(this, "GET", "/api/widget/summary")
                if (r.ok) {
                    org.json.JSONObject(r.body).optJSONObject("data")?.let { Store.saveSummary(this, it) }
                    Store.setLastSync(this, System.currentTimeMillis())
                    Store.setLastError(this, "")
                    "✓ Conectado con MemoryCarl"
                } else {
                    Store.setLastError(this, r.message())
                    "⚠️ ${r.message()}"
                }
            } catch (e: Exception) {
                "⚠️ No pude conectar: ${e.message}"
            }
            runOnUiThread {
                Toast.makeText(this, msg, Toast.LENGTH_LONG).show()
                refreshStatus()
                Widgets.updateAll(this)
                Reminders.reschedule(this)
                SyncWorker.now(this)
            }
        }.start()
    }

    private fun askNotifications() {
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
        } else if (!NotificationManagerCompat.from(this).areNotificationsEnabled()) {
            startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, packageName))
        } else {
            Toast.makeText(this, "✓ Ya están permitidas", Toast.LENGTH_SHORT).show()
        }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        refreshStatus()
        when (requestCode) {
            // Con la ubicación normal ya dada, sigue con "todo el tiempo"
            PERM_LOCATION -> if (Places.hasLocation(this)) enablePlaces() else Toast.makeText(this, "Sin permiso de ubicación no puedo ver tus lugares", Toast.LENGTH_LONG).show()
            PERM_SHOTS -> Toast.makeText(this, if (Screenshots.hasPermission(this)) "✓ Listo: tus capturas saldrán en el teclado" else "Sin ese permiso el teclado no ve tus capturas", Toast.LENGTH_LONG).show()
            PERM_BACKGROUND -> {
                Places.start(this, force = true)
                if (!Places.hasBackground(this)) openLocationSettings()
            }
        }
        refreshPlaces()
    }
}
