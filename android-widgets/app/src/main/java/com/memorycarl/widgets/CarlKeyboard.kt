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
    private var grid: KeyGridView? = null

    // ✍️ Sugerencias y autocorrección
    private lateinit var sugRow: LinearLayout
    private var wordsOn = false // no en contraseñas, correos ni direcciones web
    private var statusOn = false
    private var chipsForWord: String? = null // tocaste ✨ mientras escribías esta palabra
    private var lastFix: AutoFix? = null // lo último que corrigió solo (⌫ lo deshace)

    private class AutoFix(val typed: String, val fixed: String, val sep: String)

    // 🎯 Tu mapa de calor: los toques de la palabra que estás escribiendo
    private var smartOn = true
    private val wordTouches = ArrayList<TouchModel.Cand>()
    private var pendingTouches: List<TouchModel.Cand>? = null // se aprenden al empezar la siguiente palabra (⌫ aún puede deshacer)
    private var prefixCache: String? = null

    // 📸 La captura recién tomada, chiquita arriba para pegarla
    private lateinit var shotView: android.widget.ImageView
    private var shot: Screenshots.Shot? = null
    private var shotObserver: android.database.ContentObserver? = null
    private var shown = false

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

    override fun onCreate() {
        super.onCreate()
        // Una captura nueva mientras el teclado está abierto aparece al toque
        val obs = object : android.database.ContentObserver(main) {
            override fun onChange(selfChange: Boolean) {
                if (!shown) return
                main.removeCallbacks(checkShotLater)
                main.postDelayed(checkShotLater, 600)
            }
        }
        try {
            contentResolver.registerContentObserver(android.provider.MediaStore.Images.Media.EXTERNAL_CONTENT_URI, true, obs)
            shotObserver = obs
        } catch (e: Exception) {
            // sin observador: se revisa al abrir el teclado
        }
    }

    override fun onDestroy() {
        shotObserver?.let { try { contentResolver.unregisterContentObserver(it) } catch (e: Exception) { } }
        super.onDestroy()
    }

    private val checkShotLater = Runnable { checkShot() }

    /** Busca (en otro hilo) si tomaste una captura hace poco. */
    private fun checkShot() {
        if (!::shotView.isInitialized) return
        if (!aiAllowed || !Screenshots.hasPermission(this)) {
            setShot(null, null)
            return
        }
        val token = requestSeq
        val ctx = applicationContext
        Thread {
            val s = Screenshots.latest(ctx)
            val thumb = s?.let { Screenshots.thumbnail(ctx, it, dp(64)) }
            main.post { if (token == requestSeq) setShot(s, thumb) }
        }.start()
    }

    private fun setShot(s: Screenshots.Shot?, thumb: android.graphics.Bitmap?) {
        shot = s?.takeIf { thumb != null }
        if (shot == null) {
            shotView.visibility = View.GONE
            shotView.setImageDrawable(null)
        } else {
            shotView.setImageBitmap(thumb)
            shotView.visibility = View.VISIBLE
            chipsScroll.scrollTo(0, 0)
        }
    }

    /** Toca la miniatura: la captura se pega en el chat (como una foto). */
    private fun pasteShot() {
        val s = shot ?: return
        val info = currentInputEditorInfo
        val accepted = info?.contentMimeTypes.orEmpty()
        if (accepted.none { android.content.ClipDescription.compareMimeTypes(s.mime, it) }) {
            flash("Aquí no se pueden pegar imágenes desde el teclado 😕", 3500)
            return
        }
        val token = requestSeq
        val ctx = applicationContext
        showStatus("📸 Pegando la captura…")
        Thread {
            val uri = Screenshots.shareable(ctx, s)
            main.post {
                if (token != requestSeq) return@post
                val ic = currentInputConnection
                val ok = uri != null && ic != null && try {
                    val content = android.view.inputmethod.InputContentInfo(uri, android.content.ClipDescription("Captura", arrayOf(s.mime)))
                    ic.commitContent(content, android.view.inputmethod.InputConnection.INPUT_CONTENT_GRANT_READ_URI_PERMISSION, null)
                } catch (e: Exception) {
                    false
                }
                if (ok) {
                    Screenshots.markUsed(ctx, s.id)
                    setShot(null, null)
                    showChips()
                } else flash("No se pudo pegar la captura", 3000)
            }
        }.start()
    }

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
        Words.load(this)
        renderKeys()
        return root
    }

    /**
     * 🔒 Yape, bancos y las apps que excluiste: el teclado se va solo a tu otro teclado.
     * Se revisa apenas tocas el campo, antes de que el teclado aparezca.
     */
    override fun onStartInput(attribute: EditorInfo?, restarting: Boolean) {
        super.onStartInput(attribute, restarting)
        guarded = AppGuard.isExcluded(this, attribute?.packageName)
        if (guarded) leaveGuardedApp()
    }

    private var guarded = false
    private var leftAt = 0L

    private fun leaveGuardedApp() {
        val now = SystemClock.uptimeMillis()
        if (now - leftAt < 1500) return // no insistir en bucle si no hay otro teclado
        leftAt = now
        main.post {
            val ok = try {
                if (Build.VERSION.SDK_INT >= 28) switchToPreviousInputMethod() else {
                    @Suppress("DEPRECATION")
                    imm().switchToLastInputMethod(window?.window?.attributes?.token)
                }
            } catch (e: Exception) {
                false
            }
            if (!ok && ::root.isInitialized) showStatus("🔒 En esta app usa tu otro teclado: toca 🌐 (aquí Carl no lee nada)")
        }
    }

    override fun onStartInputView(info: EditorInfo, restarting: Boolean) {
        super.onStartInputView(info, restarting)
        requestSeq++
        busy = false
        original = null
        lastResult = null
        guarded = AppGuard.isExcluded(this, info.packageName)
        aiAllowed = !guarded && !KeyboardAi.isSensitive(info.inputType)
        val cls = info.inputType and android.text.InputType.TYPE_MASK_CLASS
        layer = if (cls == android.text.InputType.TYPE_CLASS_NUMBER || cls == android.text.InputType.TYPE_CLASS_PHONE) Layer.SYMBOLS else Layer.LETTERS
        shift = Shift.OFF
        wordsOn = aiAllowed && wantsWords(info.inputType)
        smartOn = KeyboardPrefs.smartKeys(this) && !guarded
        flushTouches()
        wordTouches.clear()
        prefixCache = null
        lastFix = null
        chipsForWord = null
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
            checkShot()
            if (guarded) {
                showStatus("🔒 En esta app usa tu otro teclado: toca 🌐 (aquí Carl no lee nada)")
                leaveGuardedApp()
            }
        }
    }

    override fun onWindowShown() {
        super.onWindowShown()
        shown = true
    }

    override fun onWindowHidden() {
        super.onWindowHidden()
        shown = false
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
                fresh?.let { ChatHistory.remember(ctx, it) }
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
        flushTouches()
        wordTouches.clear()
        Touches.save(this)
    }

    override fun onUpdateSelection(oldSelStart: Int, oldSelEnd: Int, newSelStart: Int, newSelEnd: Int, candidatesStart: Int, candidatesEnd: Int) {
        super.onUpdateSelection(oldSelStart, oldSelEnd, newSelStart, newSelEnd, candidatesStart, candidatesEnd)
        autoCaps()
        prefixCache = null
        updateSuggestions(newSelStart == newSelEnd)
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
        shotView = android.widget.ImageView(this).apply {
            scaleType = android.widget.ImageView.ScaleType.CENTER_CROP
            visibility = View.GONE
            background = Ui.rounded(Ui.ACCENT, dp(6).toFloat())
            setPadding(dp(2), dp(2), dp(2), dp(2))
            clipToOutline = true
            contentDescription = "Pegar la captura"
            layoutParams = LinearLayout.LayoutParams(dp(30), dp(40)).apply { marginEnd = dp(8) }
            setOnClickListener {
                Haptics.tap(this@CarlKeyboard)
                pasteShot()
            }
            // Mantener apretada: descartarla
            setOnLongClickListener {
                shot?.let { Screenshots.markUsed(applicationContext, it.id) }
                setShot(null, null)
                true
            }
        }
        chipsRow.addView(shotView)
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
        sugRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            visibility = View.GONE
        }
        holder.addView(sugRow, android.widget.FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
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
            showStatus(if (guarded) "🔒 En esta app usa tu otro teclado: toca 🌐 (aquí Carl no lee nada)" else "🔒 Campo privado: aquí la IA no mira nada")
            return
        }
        statusOn = false
        statusText.visibility = View.GONE
        chipsScroll.visibility = View.VISIBLE
        undoChip.visibility = if (original != null) View.VISIBLE else View.GONE
        updateSuggestions()
    }

    private fun showStatus(s: String) {
        main.removeCallbacks(restoreChips)
        statusOn = true
        statusText.text = s
        statusText.visibility = View.VISIBLE
        chipsScroll.visibility = View.INVISIBLE
        if (::sugRow.isInitialized) sugRow.visibility = View.GONE
    }

    // ------------------------------------------------------------------ sugerencias

    private fun wantsWords(inputType: Int): Boolean {
        val cls = inputType and android.text.InputType.TYPE_MASK_CLASS
        if (cls != android.text.InputType.TYPE_CLASS_TEXT) return false
        val v = inputType and android.text.InputType.TYPE_MASK_VARIATION
        return v != android.text.InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS &&
            v != android.text.InputType.TYPE_TEXT_VARIATION_WEB_EMAIL_ADDRESS &&
            v != android.text.InputType.TYPE_TEXT_VARIATION_URI &&
            v != android.text.InputType.TYPE_TEXT_VARIATION_FILTER
    }

    /** La palabra justo antes del cursor, si no estás a mitad de una palabra. */
    private fun wordAtCursor(): String {
        val ic = currentInputConnection ?: return ""
        val after = ic.getTextAfterCursor(1, 0) ?: ""
        if (after.isNotEmpty() && after[0].isLetter()) return ""
        return Words.currentWord(ic.getTextBeforeCursor(40, 0) ?: "")
    }

    /** Mientras escribes una palabra: arriba salen 3 opciones (en lugar de los botones de IA). */
    private fun updateSuggestions(noSelection: Boolean = true) {
        if (!::sugRow.isInitialized || !::panel.isInitialized || statusOn || panel.visibility == View.VISIBLE) return
        val m = Words.model
        // Recién reescrito por la IA: se queda el botón ↶ Deshacer a la vista
        val word = if (wordsOn && noSelection && m != null && layer == Layer.LETTERS && original == null) wordAtCursor() else ""
        if (word.isEmpty()) wordTouches.clear()
        val pinned = chipsForWord
        if (pinned != null && (word.isEmpty() || !word.startsWith(pinned))) chipsForWord = null
        val options = if (word.isEmpty() || chipsForWord != null || m == null) emptyList() else suggestionsFor(m, word)
        if (options.isEmpty()) {
            sugRow.visibility = View.GONE
            chipsScroll.visibility = View.VISIBLE
            return
        }
        sugRow.removeAllViews()
        sugRow.addView(chip("✨") {
            chipsForWord = word
            updateSuggestions()
        }.apply { layoutParams = LinearLayout.LayoutParams(dp(44), dp(34)).apply { marginEnd = dp(6) } })
        for ((i, o) in options.withIndex()) {
            val tv = TextView(this).apply {
                text = if (o.first == SugKind.TYPED) "«${o.second}»" else o.second
                setTextColor(if (o.first == SugKind.TYPED) MUTED else TEXT)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
                gravity = Gravity.CENTER
                maxLines = 1
                ellipsize = TextUtils.TruncateAt.END
                if (o.first == SugKind.FIX) setTypeface(typeface, Typeface.BOLD)
                background = Ui.rounded(if (o.first == SugKind.FIX) KEY_SPECIAL else CHIP, dp(10).toFloat())
                layoutParams = LinearLayout.LayoutParams(0, dp(36), 1f).apply { if (i < options.size - 1) marginEnd = dp(5) }
                setOnClickListener {
                    Haptics.tap(this@CarlKeyboard)
                    pick(word, o.second, o.first == SugKind.TYPED)
                }
            }
            sugRow.addView(tv)
        }
        chipsScroll.visibility = View.INVISIBLE
        sugRow.visibility = View.VISIBLE
    }

    private enum class SugKind { TYPED, FIX, OTHER }

    private fun suggestionsFor(m: WordModel, word: String): List<Pair<SugKind, String>> {
        val user = Words.user(this)
        val out = ArrayList<Pair<SugKind, String>>()
        val fix = m.autocorrect(word, user)
        if (fix != null) {
            out.add(SugKind.TYPED to word)
            out.add(SugKind.FIX to fix)
        }
        for (s in m.suggest(word, user, 4)) {
            if (out.size >= 3) break
            val shown = WordModel.keepCase(word, s)
            if (shown == word || shown == fix) continue
            out.add(SugKind.OTHER to shown)
        }
        return out
    }

    /** Tocaste una opción: cambia la palabra y deja un espacio para seguir. */
    private fun pick(word: String, choice: String, typed: Boolean) {
        val ic = currentInputConnection ?: return
        if (wordAtCursor() != word) return
        forgetRewrite()
        ic.beginBatchEdit()
        ic.deleteSurroundingText(word.length, 0)
        ic.commitText("$choice ", 1)
        ic.endBatchEdit()
        lastFix = null
        lastSpaceAt = 0
        prefixCache = null
        Words.learn(this, choice, if (typed) 3 else 1)
        keepTouches(word, choice)
    }

    // ------------------------------------------------------------------ 🎯 mapa de calor

    /** Lo que llevas de la palabra (para saber qué letra es probable). */
    private fun prefix(): String {
        prefixCache?.let { return it }
        val p = wordAtCursor().lowercase()
        prefixCache = p
        return p
    }

    /** Qué tecla quisiste entre las vecinas del toque. */
    private fun decideKey(cands: List<TouchModel.Cand>): Int {
        if (!smartOn) return -1
        val m = Words.model
        val letters = if (m != null && wordsOn && layer == Layer.LETTERS) m.nextLetters(prefix()) else emptyMap()
        return Touches.model(this).choose(cands, letters)
    }

    /**
     * La palabra terminó como «result»: los toques se guardan con la letra que de verdad querías.
     * Solo si cada toque se corresponde con una letra (sin tildes por mantener apretado) y como
     * mucho una letra cambió (la tecla vecina que te salió por error).
     */
    private fun keepTouches(typed: String, result: String) {
        val t = WordModel.strip(typed)
        val r = WordModel.strip(result)
        val touched = String(CharArray(wordTouches.size) { wordTouches[it].c })
        val list = if (touched == t && t.length == r.length && t.indices.count { t[it] != r[it] } <= 1) {
            wordTouches.mapIndexed { i, c -> c.copy(c = r[i]) }
        } else null
        wordTouches.clear()
        flushTouches()
        pendingTouches = list
    }

    private fun flushTouches() {
        val p = pendingTouches ?: return
        pendingTouches = null
        if (smartOn) Touches.learn(this, p)
    }

    /** Pone el espacio o el signo, y si la palabra era un error claro la corrige sola. */
    private fun commitWithFix(ic: android.view.inputmethod.InputConnection, sep: String) {
        val m = Words.model
        val word = if (wordsOn && m != null && layer == Layer.LETTERS) wordAtCursor() else ""
        val fix = if (word.isNotEmpty()) m?.autocorrect(word, Words.user(this)) else null
        if (fix != null && fix != word) {
            ic.beginBatchEdit()
            ic.deleteSurroundingText(word.length, 0)
            ic.commitText(fix + sep, 1)
            ic.endBatchEdit()
            lastFix = AutoFix(word, fix, sep)
            keepTouches(word, fix)
        } else {
            ic.commitText(sep, 1)
            lastFix = null
            val known = word.isNotEmpty() && m != null && (m.isKnown(word) || (Words.user(this)[word.lowercase()] ?: 0) > 0)
            if (word.isNotEmpty() && m != null && m.isKnown(word)) Words.learn(this, word)
            if (known) keepTouches(word, word) else {
                wordTouches.clear()
                flushTouches()
            }
        }
        prefixCache = null
    }

    /** ⌫ justo después de una corrección: vuelve a lo que escribiste y lo aprende. */
    private fun undoFix(ic: android.view.inputmethod.InputConnection): Boolean {
        val f = lastFix ?: return false
        lastFix = null
        pendingTouches = null // no era un error: esos toques no se aprenden
        val tail = f.fixed + f.sep
        val before = ic.getTextBeforeCursor(tail.length, 0)?.toString() ?: return false
        if (before != tail) return false
        ic.beginBatchEdit()
        ic.deleteSurroundingText(tail.length, 0)
        ic.commitText(f.typed, 1)
        ic.endBatchEdit()
        Words.learn(this, f.typed, 3)
        return true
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
            // Va juntando la conversación (lo que ya pasó por pantalla) para «Responder»
            snap?.let { s -> try { ChatHistory.remember(applicationContext, s) } catch (e: Exception) { } }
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
            // Con la conversación más larga (lo que el teclado ya vio de este chat), no solo la pantalla
            val full = try { ChatHistory.remember(applicationContext, snap) } catch (e: Exception) { snap }
            val r = KeyboardAi.replies(applicationContext, full, who, draft)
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
        updateSuggestions()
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
        // ABC ⇄ 123: la misma vista, sin quitarla de debajo del dedo
        val same = grid
        if (layer != Layer.EMOJI && same != null && keysBox.childCount == 1 && keysBox.getChildAt(0) === same) {
            same.rows = KeyLayout.rows(layer)
            refreshLetters()
            return
        }
        keysBox.removeAllViews()
        letterViews.clear()
        shiftView = null
        if (layer == Layer.EMOJI) {
            renderEmoji()
            return
        }
        val g = grid ?: KeyGridView(this).also { v ->
            v.listener = object : KeyGridView.Listener {
                override fun onKey(key: Key) = this@CarlKeyboard.onKey(key)
                override fun onLongPress(key: Key): Boolean {
                    val alt = KeyLayout.longPressFor(KeyLayout.display(key.label, shift)) ?: return false
                    type(alt)
                    return true
                }
                override fun label(key: Key): String = if (key.isChar) KeyLayout.display(key.label, shift) else key.label
                override fun shiftLook(): Shift = shift
                override fun decide(cands: List<TouchModel.Cand>): Int = decideKey(cands)
                override fun onTyped(key: Key, dx: Double, dy: Double) {
                    wordTouches.add(TouchModel.Cand(key.label[0].lowercaseChar(), dx, dy))
                    if (wordTouches.size > 40) wordTouches.clear()
                }
            }
            grid = v
        }
        g.rows = KeyLayout.rows(layer)
        keysBox.addView(g, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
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
        prefixCache = null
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
                if (!sel.isNullOrEmpty()) {
                    ic.commitText("", 1)
                    wordTouches.clear()
                } else if (!undoFix(ic)) {
                    sendDownUpKeyEvents(KeyEvent.KEYCODE_DEL)
                    if (wordTouches.isNotEmpty()) wordTouches.removeAt(wordTouches.size - 1)
                }
                lastSpaceAt = 0
            }
            KeyLayout.ENTER -> {
                forgetRewrite()
                wordTouches.clear()
                flushTouches()
                lastFix = null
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
                    commitWithFix(ic, " ")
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
        if (s.length == 1 && s[0] in FIX_AT) commitWithFix(ic, s)
        else {
            ic.commitText(s, 1)
            lastFix = null
        }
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
        grid?.invalidate()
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
        private const val FIX_AT = ".,?!;:"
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

