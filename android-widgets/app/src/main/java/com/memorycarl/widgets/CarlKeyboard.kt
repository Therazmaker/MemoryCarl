package com.memorycarl.widgets

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.inputmethodservice.InputMethodService
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/**
 * ⌨️ Teclado Carl: un teclado en español con vibración en cada tecla y una barra de IA arriba
 * que reescribe lo que escribiste (bonito, cariñoso, formal, corto, gracioso o solo corregir).
 * La IA nunca manda nada sola: deja el texto en la caja y tú decides.
 */
class CarlKeyboard : InputMethodService() {
    private val main = Handler(Looper.getMainLooper())

    private lateinit var root: LinearLayout
    private lateinit var chipsScroll: HorizontalScrollView
    private lateinit var chipsRow: LinearLayout
    private lateinit var statusText: TextView
    private lateinit var undoChip: TextView
    private lateinit var keysBox: LinearLayout

    private var layer = Layer.LETTERS
    private var shift = Shift.OFF
    private var lastShiftTap = 0L
    private var lastSpaceAt = 0L
    private val letterViews = mutableListOf<Pair<TextView, Key>>()
    private var shiftView: TextView? = null

    // IA
    private var aiAllowed = true
    private var busy = false
    private var requestSeq = 0
    private var original: String? = null // lo que habías escrito antes de reescribir
    private var lastResult: String? = null // lo que dejó la IA (para cambiar de tono desde el original)
    private val restoreChips = Runnable { showChips() }

    // 💬 Chat abierto (solo WhatsApp, Telegram, Instagram y Messenger, nunca grupos)
    private lateinit var personChip: TextView
    private lateinit var replyChip: TextView
    private lateinit var panel: LinearLayout
    private var chatPkg: String? = null
    private var chat: ChatSnapshot? = null
    private var person: Person? = null

    override fun onEvaluateFullscreenMode(): Boolean = false

    override fun onCreateInputView(): View {
        root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(BG)
            setPadding(dp(4), dp(4), dp(4), dp(6))
        }
        if (Build.VERSION.SDK_INT >= 30) {
            // Android 15: el teclado llega hasta abajo; que las teclas no queden bajo la barra de navegación
            root.setOnApplyWindowInsetsListener { v, insets ->
                val nav = insets.getInsets(WindowInsets.Type.navigationBars()).bottom
                v.setPadding(dp(4), dp(4), dp(4), dp(6) + nav)
                insets
            }
        }
        root.addView(buildAiBar())
        panel = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            visibility = View.GONE
            setPadding(dp(2), dp(2), dp(2), dp(4))
        }
        root.addView(panel)
        keysBox = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        root.addView(keysBox)
        renderKeys()
        return root
    }

    override fun onStartInputView(info: EditorInfo, restarting: Boolean) {
        super.onStartInputView(info, restarting)
        requestSeq++
        busy = false
        original = null
        lastResult = null
        aiAllowed = !KeyboardAi.isSensitive(info.inputType)
        val cls = info.inputType and android.text.InputType.TYPE_MASK_CLASS
        layer = if (cls == android.text.InputType.TYPE_CLASS_NUMBER || cls == android.text.InputType.TYPE_CLASS_PHONE) Layer.SYMBOLS else Layer.LETTERS
        shift = Shift.OFF
        chatPkg = info.packageName?.takeIf { aiAllowed && ChatParse.isChatApp(it) }
        chat = null
        person = null
        if (::root.isInitialized) {
            renderKeys()
            hidePanel()
            showChips()
            autoCaps()
            refreshChatChips()
            if (chatPkg != null && ChatReader.instance != null) main.postDelayed({ readChat(null) }, 250)
        }
    }

    /** Al cerrar el teclado en un chat 1 a 1 con alguien conocido: lo nuevo va a Personas. */
    override fun onFinishInputView(finishingInput: Boolean) {
        super.onFinishInputView(finishingInput)
        val pkg = chatPkg ?: return
        val cached = chat?.takeIf { !it.isGroup } ?: return
        val who = person
        val ctx = applicationContext
        Thread {
            try {
                // Lo que se ve ahora (incluye lo que acabas de mandar), si sigue siendo el mismo chat
                val fresh = ChatReader.instance?.snapshot(pkg)?.takeIf { it.title == cached.title && !it.isGroup }
                ChatLearn.send(ctx, fresh ?: cached, who)
            } catch (e: Exception) {
                // sin red o sin pantalla: no pasa nada
            }
        }.start()
    }

    override fun onFinishInput() {
        super.onFinishInput()
        requestSeq++
        busy = false
    }

    override fun onUpdateSelection(oldSelStart: Int, oldSelEnd: Int, newSelStart: Int, newSelEnd: Int, candidatesStart: Int, candidatesEnd: Int) {
        super.onUpdateSelection(oldSelStart, oldSelEnd, newSelStart, newSelEnd, candidatesStart, candidatesEnd)
        autoCaps()
        // La caja quedó vacía (mandaste el mensaje): vuelve a mirar el chat para tener lo último
        if (chatPkg != null && newSelStart == 0 && newSelEnd == 0 && oldSelStart > 0 && !busy) {
            main.postDelayed({ if (wholeText().isEmpty()) readChat(null) }, 700)
        }
    }

    // ------------------------------------------------------------------ barra de IA

    private fun buildAiBar(): View {
        val bar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(46))
        }
        val holder = android.widget.FrameLayout(this).apply {
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f)
        }
        chipsScroll = HorizontalScrollView(this).apply { isHorizontalScrollBarEnabled = false }
        chipsRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        undoChip = chip("↶ Deshacer") { undo() }.apply { visibility = View.GONE }
        chipsRow.addView(undoChip)
        personChip = chip("👤") { showPerson() }.apply { visibility = View.GONE }
        chipsRow.addView(personChip)
        replyChip = chip("💬 Responder") { suggestReplies() }.apply { visibility = View.GONE }
        chipsRow.addView(replyChip)
        for (t in Tone.values()) chipsRow.addView(chip(t.chip) { rewrite(t) })
        chipsScroll.addView(chipsRow)
        statusText = TextView(this).apply {
            setTextColor(TEXT)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(10), 0, dp(10), 0)
            maxLines = 2
            ellipsize = TextUtils.TruncateAt.END
            visibility = View.GONE
        }
        holder.addView(chipsScroll, android.widget.FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        holder.addView(statusText, android.widget.FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        bar.addView(holder)

        val globe = TextView(this).apply {
            text = "🌐"
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 20f)
            gravity = Gravity.CENTER
            layoutParams = LinearLayout.LayoutParams(dp(44), ViewGroup.LayoutParams.MATCH_PARENT)
            setOnClickListener {
                Haptics.tap(this@CarlKeyboard)
                switchKeyboard()
            }
            setOnLongClickListener {
                showPicker()
                true
            }
        }
        bar.addView(globe)
        return bar
    }

    private fun chip(label: String, onTap: () -> Unit): TextView = TextView(this).apply {
        text = label
        setTextColor(TEXT)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
        gravity = Gravity.CENTER
        setPadding(dp(12), 0, dp(12), 0)
        background = Ui.rounded(CHIP, dp(16).toFloat())
        layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(34)).apply { marginEnd = dp(6) }
        setOnClickListener {
            Haptics.tap(this@CarlKeyboard)
            onTap()
        }
    }

    private fun showChips() {
        main.removeCallbacks(restoreChips)
        if (!aiAllowed) {
            showStatus("🔒 Campo privado: aquí la IA no mira nada")
            return
        }
        statusText.visibility = View.GONE
        chipsScroll.visibility = View.VISIBLE
        undoChip.visibility = if (original != null) View.VISIBLE else View.GONE
    }

    private fun showStatus(s: String) {
        main.removeCallbacks(restoreChips)
        statusText.text = s
        statusText.visibility = View.VISIBLE
        chipsScroll.visibility = View.INVISIBLE
    }

    /** Un aviso corto y vuelven los botones. */
    private fun flash(s: String, ms: Long = 2600) {
        showStatus(s)
        main.postDelayed(restoreChips, ms)
    }

    private fun forgetRewrite() {
        if (original == null && lastResult == null) return
        original = null
        lastResult = null
        if (::undoChip.isInitialized && !busy) undoChip.visibility = View.GONE
    }

    private fun rewrite(tone: Tone) {
        if (busy) return
        if (!aiAllowed) {
            flash("🔒 Aquí la IA está apagada")
            return
        }
        val ic = currentInputConnection ?: return
        val selected = ic.getSelectedText(0)?.toString().orEmpty()
        val useSel = selected.isNotBlank()
        val beforeCur = ic.getTextBeforeCursor(MAX_TEXT, 0)?.toString().orEmpty()
        val afterCur = ic.getTextAfterCursor(MAX_TEXT, 0)?.toString().orEmpty()
        if (!useSel && (beforeCur.length >= MAX_TEXT || afterCur.length >= MAX_TEXT)) {
            flash("Es muy largo: selecciona el pedazo que quieres reescribir")
            return
        }
        val current = if (useSel) selected else beforeCur + afterCur
        if (current.isBlank()) {
            flash("Escribe algo primero ✍️")
            return
        }
        // Si ya lo reescribiste y no lo tocaste, el nuevo tono parte de lo que tú escribiste
        val source = if (!useSel && original != null && current == lastResult) original!! else current
        // Para ↶ Deshacer: el campo entero tal como estaba (con lo seleccionado en su lugar)
        val before = if (useSel) beforeCur + selected + afterCur else source
        KeyboardPrefs.setTone(this, tone)
        val who = chat?.takeIf { !it.isGroup }?.let { c -> person?.let { PeopleMatch.card(it) } ?: c.title }
        busy = true
        val token = ++requestSeq
        showStatus("${tone.chip} · reescribiendo…")
        Thread {
            val r = KeyboardAi.rewrite(applicationContext, source, tone, who)
            main.post {
                if (token != requestSeq) return@post
                busy = false
                r.onSuccess { out -> applyRewrite(useSel, current, out, before) }
                    .onFailure { flash("⚠️ ${it.message}", 4000) }
            }
        }.start()
    }

    private fun applyRewrite(useSel: Boolean, expected: String, out: String, undoTo: String) {
        val ic = currentInputConnection ?: return
        val now = if (useSel) ic.getSelectedText(0)?.toString().orEmpty() else wholeText()
        if (now != expected) {
            flash("Cambiaste el texto mientras pensaba: toca otra vez")
            return
        }
        ic.beginBatchEdit()
        if (useSel) ic.commitText(out, 1) else replaceAll(out)
        ic.endBatchEdit()
        original = undoTo
        lastResult = if (useSel) null else out
        Haptics.tap(this, 2)
        showChips()
    }

    private fun undo() {
        val back = original ?: return
        currentInputConnection?.let { ic ->
            ic.beginBatchEdit()
            replaceAll(back)
            ic.endBatchEdit()
        }
        original = null
        lastResult = null
        showChips()
    }

    private fun wholeText(): String {
        val ic = currentInputConnection ?: return ""
        val before = ic.getTextBeforeCursor(MAX_TEXT, 0)?.toString().orEmpty()
        val after = ic.getTextAfterCursor(MAX_TEXT, 0)?.toString().orEmpty()
        return before + after
    }

    private fun replaceAll(text: String) {
        val ic = currentInputConnection ?: return
        val b = ic.getTextBeforeCursor(MAX_TEXT, 0)?.length ?: 0
        val a = ic.getTextAfterCursor(MAX_TEXT, 0)?.length ?: 0
        ic.deleteSurroundingText(b, a)
        ic.commitText(text, 1)
    }

    // ------------------------------------------------------------------ 💬 chat abierto

    private fun people(): List<Person> = PeopleMatch.fromSummary(Store.summary(this))

    /** Lee la pantalla del chat (en otro hilo) y después hace `then` con lo que vio. */
    private fun readChat(then: ((ChatSnapshot?) -> Unit)?) {
        val pkg = chatPkg
        if (pkg == null) {
            then?.invoke(null)
            return
        }
        val token = requestSeq
        Thread {
            val snap = try { ChatReader.instance?.snapshot(pkg) } catch (e: Exception) { null }
            val who = snap?.takeIf { !it.isGroup }?.let { s ->
                PeopleMatch.find(s.title, people()) ?: ChatLearn.registered(applicationContext, s.title)?.let { Person("", it) }
            }
            main.post {
                if (token != requestSeq) return@post
                chat = snap
                person = who
                refreshChatChips()
                then?.invoke(snap)
            }
        }.start()
    }

    private fun refreshChatChips() {
        if (!::personChip.isInitialized) return
        val inChat = chatPkg != null
        replyChip.visibility = if (inChat && chat?.isGroup != true) View.VISIBLE else View.GONE
        val c = chat
        if (!inChat || c == null) {
            personChip.visibility = View.GONE
            return
        }
        personChip.visibility = View.VISIBLE
        personChip.text = when {
            c.isGroup -> "👥 Grupo"
            person != null -> "👤 ${person!!.name}"
            ChatLearn.dismissed(this, c.title) -> "👤 ${c.title.take(18)}"
            else -> "＋ ¿Registrar a ${ChatLearn.cleanName(c.title).take(16)}?"
        }
    }

    private fun showPerson() {
        val c = chat ?: return
        val p = person
        val lines = when {
            c.isGroup -> listOf("👥 ${c.title}", "En grupos el teclado no lee ni propone respuestas.")
            p != null -> listOfNotNull(
                "👤 ${p.name}" + (if (p.relation.isNotBlank()) " · ${p.relation}" else ""),
                p.note.takeIf { it.isNotBlank() },
                p.facts.takeIf { it.isNotEmpty() }?.joinToString("\n") { "• $it" },
                p.likes.takeIf { it.isNotEmpty() }?.let { "Le gusta: " + it.joinToString(", ") },
            )
            else -> {
                askRegister(c)
                return
            }
        }
        showPanel(lines.map { it to null })
    }

    /** Alguien que no está en Personas: nunca se registra solo, se pregunta. */
    private fun askRegister(c: ChatSnapshot) {
        val name = ChatLearn.cleanName(c.title)
        val known = people().size
        val items = mutableListOf<Pair<String, (() -> Unit)?>>(
            "«${c.title}» no está en tus Personas. ¿Lo registro? Así lo que hablen alimenta su ficha." to null,
            "＋ Sí, registrar como «$name»" to {
                ChatLearn.register(applicationContext, c.title, name)
                person = Person("", name)
                refreshChatChips()
                hidePanel()
                flash("👤 $name va a Personas ✓")
            },
            "No, gracias" to {
                ChatLearn.dismiss(applicationContext, c.title)
                refreshChatChips()
                hidePanel()
            },
            (if (known == 0) "El teclado todavía no tiene tu lista de Personas: abre MemoryCarl y toca «Sincronizar ahora» en la app."
            else "El teclado conoce $known personas. Si ya está con otro nombre, agrégale «${c.title}» como apodo en su ficha.") to null,
        )
        showPanel(items)
    }

    private fun suggestReplies() {
        if (busy) return
        if (!aiAllowed) return
        if (ChatReader.instance == null) {
            flash("Activa «Teclado Carl: leer el chat» en la app (Accesibilidad)", 4500)
            return
        }
        val draft = wholeText()
        busy = true
        hidePanel()
        showStatus("💬 Leyendo el chat…")
        readChat { snap ->
            when {
                snap == null -> { busy = false; flash("No veo el chat: ábrelo y vuelve a tocar 💬") }
                snap.isGroup -> { busy = false; flash("👥 En grupos no leo ni respondo") }
                snap.messages.isEmpty() -> { busy = false; flash("No veo mensajes en pantalla") }
                else -> askReplies(snap, draft)
            }
        }
    }

    private fun askReplies(snap: ChatSnapshot, draft: String) {
        val token = ++requestSeq
        val who = person
        showStatus("💬 Pensando respuestas…")
        Thread {
            val r = KeyboardAi.replies(applicationContext, snap, who, draft)
            main.post {
                if (token != requestSeq) return@post
                busy = false
                r.onSuccess { list ->
                    showChips()
                    showPanel(list.map { it to { useReply(it) } })
                }.onFailure { flash("⚠️ ${it.message}", 4000) }
            }
        }.start()
    }

    private fun useReply(text: String) {
        val ic = currentInputConnection ?: return
        val before = wholeText()
        ic.beginBatchEdit()
        replaceAll(text)
        ic.endBatchEdit()
        original = before
        lastResult = text
        hidePanel()
        showChips()
    }

    /** Panel sobre las teclas: líneas de texto; las que traen acción se tocan. */
    private fun showPanel(items: List<Pair<String, (() -> Unit)?>>) {
        panel.removeAllViews()
        for ((text, action) in items) {
            panel.addView(TextView(this).apply {
                this.text = text
                setTextColor(TEXT)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, if (action != null) 15f else 14f)
                maxLines = if (action != null) 4 else 8
                ellipsize = TextUtils.TruncateAt.END
                setPadding(dp(12), dp(8), dp(12), dp(8))
                if (action != null) {
                    background = Ui.rounded(KEY, dp(10).toFloat())
                    setOnClickListener {
                        Haptics.tap(this@CarlKeyboard)
                        action()
                    }
                }
                layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(4) }
            })
        }
        panel.addView(TextView(this).apply {
            text = "✕ Cerrar"
            setTextColor(MUTED)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            gravity = Gravity.END
            setPadding(dp(12), dp(2), dp(12), dp(4))
            setOnClickListener {
                Haptics.tap(this@CarlKeyboard)
                hidePanel()
            }
        })
        panel.visibility = View.VISIBLE
    }

    private fun hidePanel() {
        if (!::panel.isInitialized) return
        panel.removeAllViews()
        panel.visibility = View.GONE
    }

    private fun switchKeyboard() {
        val ok = try {
            if (Build.VERSION.SDK_INT >= 28) switchToPreviousInputMethod()
            else {
                @Suppress("DEPRECATION")
                imm().switchToLastInputMethod(window?.window?.attributes?.token)
            }
        } catch (e: Exception) {
            false
        }
        if (!ok) showPicker()
    }

    private fun showPicker() {
        try {
            imm().showInputMethodPicker()
        } catch (e: Exception) {
            // sin selector
        }
    }

    private fun imm() = getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager

    // ------------------------------------------------------------------ teclas

    private fun renderKeys() {
        keysBox.removeAllViews()
        letterViews.clear()
        shiftView = null
        if (layer == Layer.EMOJI) {
            renderEmoji()
            return
        }
        for (row in KeyLayout.rows(layer)) {
            val r = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(KEY_H + 6))
            }
            for (k in row) r.addView(keyView(k))
            keysBox.addView(r)
        }
        refreshLetters()
    }

    private fun renderEmoji() {
        val grid = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        KeyLayout.emojis.chunked(8).forEach { chunk ->
            val r = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(KEY_H))
            }
            chunk.forEach { e -> r.addView(keyView(Key(e), emoji = true)) }
            repeat(8 - chunk.size) { r.addView(View(this), LinearLayout.LayoutParams(0, 1, 1f)) }
            grid.addView(r)
        }
        val scroll = ScrollView(this).apply {
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp((KEY_H + 6) * 3))
            addView(grid)
        }
        keysBox.addView(scroll)
        val bottom = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(KEY_H + 6))
        }
        listOf(Key("ABC", KeyLayout.ABC, 1.5f), Key("espacio", KeyLayout.SPACE, 5f), Key("⌫", KeyLayout.DEL, 1.5f)).forEach { bottom.addView(keyView(it)) }
        keysBox.addView(bottom)
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun keyView(key: Key, emoji: Boolean = false): TextView {
        val special = !key.isChar || key.code == KeyLayout.SPACE
        val accent = key.code == KeyLayout.ENTER
        val normalBg = Ui.rounded(if (accent) Ui.ACCENT else if (special) KEY_SPECIAL else if (emoji) Color.TRANSPARENT else KEY, dp(8).toFloat())
        val pressedBg = Ui.rounded(KEY_PRESSED, dp(8).toFloat())
        val tv = TextView(this).apply {
            text = key.label
            setTextColor(if (key.code == KeyLayout.SPACE) MUTED else TEXT)
            gravity = Gravity.CENTER
            includeFontPadding = false
            val size = when {
                emoji -> 24f
                key.code == KeyLayout.SPACE -> 13f
                key.isChar && key.label.length == 1 -> 22f
                key.label.length > 2 -> 14f
                else -> 20f
            }
            setTextSize(TypedValue.COMPLEX_UNIT_SP, size)
            if (key.code == KeyLayout.SYM || key.code == KeyLayout.ABC || key.code == KeyLayout.SYM2) setTypeface(typeface, Typeface.BOLD)
            background = normalBg
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, key.weight).apply {
                setMargins(dp(3), dp(3), dp(3), dp(3))
            }
        }
        if (key.isChar && key.label.length == 1 && key.label[0].isLetter()) letterViews.add(tv to key)
        if (key.code == KeyLayout.SHIFT) shiftView = tv

        var longFired = false
        var repeater: Runnable? = null
        val longPress = Runnable {
            val alt = KeyLayout.longPressFor(KeyLayout.display(key.label, shift)) ?: return@Runnable
            longFired = true
            Haptics.tap(this, 3)
            type(alt)
        }
        tv.setOnTouchListener { v, ev ->
            when (ev.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    Haptics.tap(this)
                    v.background = pressedBg
                    longFired = false
                    if (key.code == KeyLayout.DEL) {
                        onKey(key)
                        longFired = true
                        val rep = object : Runnable {
                            override fun run() {
                                onKey(key)
                                Haptics.tap(this@CarlKeyboard, 1)
                                main.postDelayed(this, 55)
                            }
                        }
                        repeater = rep
                        main.postDelayed(rep, 420)
                    } else if (key.isChar && !emoji) {
                        main.postDelayed(longPress, 380)
                    }
                    true
                }
                MotionEvent.ACTION_UP -> {
                    v.background = normalBg
                    main.removeCallbacks(longPress)
                    repeater?.let { main.removeCallbacks(it) }
                    repeater = null
                    if (!longFired) onKey(key)
                    true
                }
                MotionEvent.ACTION_CANCEL -> {
                    v.background = normalBg
                    main.removeCallbacks(longPress)
                    repeater?.let { main.removeCallbacks(it) }
                    repeater = null
                    true
                }
                else -> true
            }
        }
        return tv
    }

    private fun onKey(key: Key) {
        val ic = currentInputConnection ?: return
        when (key.code) {
            KeyLayout.SHIFT -> {
                val now = SystemClock.uptimeMillis()
                shift = KeyLayout.nextShift(shift, now - lastShiftTap < 350)
                lastShiftTap = now
                refreshLetters()
            }
            KeyLayout.DEL -> {
                forgetRewrite()
                val sel = ic.getSelectedText(0)
                if (!sel.isNullOrEmpty()) ic.commitText("", 1) else sendDownUpKeyEvents(KeyEvent.KEYCODE_DEL)
            }
            KeyLayout.ENTER -> {
                forgetRewrite()
                sendKeyChar('\n')
            }
            KeyLayout.SPACE -> {
                forgetRewrite()
                val now = SystemClock.uptimeMillis()
                val before = ic.getTextBeforeCursor(3, 0) ?: ""
                if (now - lastSpaceAt < 700 && KeyLayout.doubleSpaceToPeriod(before)) {
                    ic.beginBatchEdit()
                    ic.deleteSurroundingText(1, 0)
                    ic.commitText(". ", 1)
                    ic.endBatchEdit()
                    lastSpaceAt = 0
                } else {
                    ic.commitText(" ", 1)
                    lastSpaceAt = now
                }
                if (layer == Layer.SYMBOLS || layer == Layer.SYMBOLS2 || layer == Layer.EMOJI) setLayer(Layer.LETTERS)
            }
            KeyLayout.SYM -> setLayer(Layer.SYMBOLS)
            KeyLayout.SYM2 -> setLayer(Layer.SYMBOLS2)
            KeyLayout.ABC -> setLayer(Layer.LETTERS)
            KeyLayout.EMOJI -> setLayer(Layer.EMOJI)
            else -> type(KeyLayout.display(key.label, shift))
        }
    }

    private fun type(s: String) {
        val ic = currentInputConnection ?: return
        forgetRewrite()
        ic.commitText(s, 1)
        lastSpaceAt = 0
        if (layer == Layer.LETTERS) {
            val next = KeyLayout.afterChar(shift)
            if (next != shift) {
                shift = next
                refreshLetters()
            }
        }
    }

    private fun setLayer(l: Layer) {
        if (layer == l) return
        layer = l
        renderKeys()
        if (l == Layer.LETTERS) autoCaps()
    }

    /** Mayúscula sola al empezar una frase (si el campo lo pide, como WhatsApp). */
    private fun autoCaps() {
        if (!::keysBox.isInitialized || layer != Layer.LETTERS || shift == Shift.LOCK) return
        val ic = currentInputConnection ?: return
        val info = currentInputEditorInfo ?: return
        val caps = try { ic.getCursorCapsMode(info.inputType) != 0 } catch (e: Exception) { false }
        val want = if (caps) Shift.ONCE else Shift.OFF
        if (want != shift) {
            shift = want
            refreshLetters()
        }
    }

    private fun refreshLetters() {
        for ((tv, k) in letterViews) tv.text = KeyLayout.display(k.label, shift)
        shiftView?.let {
            it.text = when (shift) {
                Shift.OFF -> "⇧"
                Shift.ONCE -> "⬆"
                Shift.LOCK -> "⇪"
            }
            it.background = Ui.rounded(if (shift == Shift.LOCK) Ui.ACCENT else KEY_SPECIAL, dp(8).toFloat())
        }
    }

    private fun dp(v: Int): Int = Ui.dp(this, v)

    companion object {
        private const val KEY_H = 48
        private const val MAX_TEXT = 5000
        private val BG = Color.parseColor("#181528")
        private val KEY = Color.parseColor("#2C2748")
        private val KEY_SPECIAL = Color.parseColor("#3B3462")
        private val KEY_PRESSED = Color.parseColor("#7C5CFF")
        private val CHIP = Color.parseColor("#2C2748")
        private val TEXT = Color.WHITE
        private val MUTED = Color.parseColor("#B9B6D3")
    }
}

