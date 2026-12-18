package com.memorycarl.widgets

import android.accessibilityservice.AccessibilityService
import android.content.ComponentName
import android.content.Context
import android.graphics.Rect
import android.provider.Settings
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo

/**
 * 💬 Lector de chats del Teclado Carl. No escucha nada por su cuenta: solo cuando el teclado
 * está abierto en WhatsApp, Telegram, Instagram o Messenger le pide "¿qué se ve?" y lee la
 * pantalla en ese momento (nombre del chat y últimos mensajes). No guarda nada.
 */
class ChatReader : AccessibilityService() {
    override fun onServiceConnected() {
        super.onServiceConnected()
        instance = this
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        // A propósito vacío: no se lee nada con el teclado cerrado
    }

    override fun onInterrupt() {}

    override fun onUnbind(intent: android.content.Intent?): Boolean {
        if (instance === this) instance = null
        return super.onUnbind(intent)
    }

    override fun onDestroy() {
        if (instance === this) instance = null
        super.onDestroy()
    }

    /** La ventana de la app de chat (no la del teclado). */
    private fun chatRoot(pkg: String): AccessibilityNodeInfo? {
        try {
            for (w in windows) {
                if (w.type != AccessibilityWindowInfo.TYPE_APPLICATION) continue
                val r = w.root ?: continue
                if (r.packageName?.toString() == pkg) return r
            }
        } catch (e: Exception) {
            // sin lista de ventanas: la activa
        }
        return rootInActiveWindow?.takeIf { it.packageName?.toString() == pkg }
    }

    fun snapshot(pkg: String): ChatSnapshot? {
        if (!ChatParse.isChatApp(pkg)) return null
        val root = chatRoot(pkg) ?: return null
        val nodes = ArrayList<ScreenNode>()
        collect(root, nodes, 0)
        val dm = resources.displayMetrics
        return ChatParse.parse(pkg, nodes, dm.widthPixels, dm.heightPixels)
    }

    private fun collect(n: AccessibilityNodeInfo?, out: MutableList<ScreenNode>, depth: Int) {
        if (n == null || depth > 40 || out.size > 600) return
        if (!n.isVisibleToUser) return
        val text = n.text?.toString()?.takeIf { it.isNotBlank() }
            ?: n.contentDescription?.toString()?.takeIf { it.isNotBlank() && n.childCount == 0 }
        if (text != null && !n.isPassword) {
            val r = Rect()
            n.getBoundsInScreen(r)
            out.add(ScreenNode(text, n.viewIdResourceName ?: "", r.left, r.top, r.right, r.bottom, n.isEditable))
        }
        for (i in 0 until n.childCount) collect(n.getChild(i), out, depth + 1)
    }

    companion object {
        @Volatile
        var instance: ChatReader? = null
            private set

        fun isEnabled(ctx: Context): Boolean {
            val me = ComponentName(ctx, ChatReader::class.java).flattenToString()
            val list = Settings.Secure.getString(ctx.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES) ?: return false
            return list.split(':').any { it.equals(me, ignoreCase = true) }
        }
    }
}
