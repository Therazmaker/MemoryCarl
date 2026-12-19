package com.memorycarl.widgets

import android.content.Context
import android.content.Intent

/**
 * 🔒 Apps donde el Teclado Carl no debe estar: Yape, bancos y billeteras. Ahí el teclado se
 * cambia solo a tu otro teclado, y no lee, no aprende ni manda nada. Vienen unas por defecto
 * (y cualquier app cuyo nombre de paquete suene a banco); tú puedes agregar o quitar.
 */
object AppGuard {
    private const val PREFS = "mc_guard"

    /** Yape y los bancos y billeteras más usados en Perú. */
    val DEFAULTS = setOf(
        "com.bcp.innovacxion.yapeapp", // Yape
        "com.bcp.bank.bcp", // BCP
        "com.bcp.bank.tlc", // BCP (otra)
        "pe.com.interbank.mobilebanking", // Interbank
        "com.interbank.tunki", // Tunki
        "com.bbva.nxt_peru", // BBVA
        "pe.com.scotiabank.blpm.android.client", // Scotiabank
        "pe.com.bn.app.bancodelanacion", // Banco de la Nación
        "com.mibanco.bancamovil", // Mibanco
        "pe.com.banbif.mobile", // BanBif
        "pe.com.bancofalabella.app", // Banco Falabella
        "com.pichincha.pe", // Pichincha
        "pe.bim.app", // BIM
        "com.paypal.android.p2pmobile", // PayPal
        "com.google.android.apps.walletnfcrel", // Google Wallet
    )

    /** Palabras en el paquete que suenan a banco o pagos. */
    private val HINTS = listOf("yape", "bank", "banco", "banca", "bcp", "bbva", "interbank", "scotia", "banbif", "mibanco", "pichincha", "falabella", "plin", "tunki", "wallet", "paypal", "ligo", "agora", "cajahuancayo", "cajaarequipa", "cajapiura", "cajacusco", "cajatrujillo", "financiera", "crediscotia")

    fun looksLikeMoney(pkg: String): Boolean {
        val p = pkg.lowercase()
        return p in DEFAULTS || HINTS.any { p.contains(it) }
    }

    private fun prefs(ctx: Context) = ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun added(ctx: Context): Set<String> = prefs(ctx).getStringSet("added", emptySet()) ?: emptySet()
    fun allowed(ctx: Context): Set<String> = prefs(ctx).getStringSet("allowed", emptySet()) ?: emptySet()

    /** ¿Aquí el teclado no debe estar? */
    fun isExcluded(ctx: Context, pkg: String?): Boolean {
        if (pkg.isNullOrBlank()) return false
        if (pkg in added(ctx)) return true
        if (pkg in allowed(ctx)) return false
        return looksLikeMoney(pkg)
    }

    fun setExcluded(ctx: Context, pkg: String, excluded: Boolean) {
        val add = added(ctx).toMutableSet()
        val allow = allowed(ctx).toMutableSet()
        if (excluded) {
            allow.remove(pkg)
            if (!looksLikeMoney(pkg)) add.add(pkg)
        } else {
            add.remove(pkg)
            if (looksLikeMoney(pkg)) allow.add(pkg)
        }
        prefs(ctx).edit().putStringSet("added", add).putStringSet("allowed", allow).apply()
    }

    /** Las apps instaladas que se abren desde el inicio: (paquete, nombre). */
    fun launchable(ctx: Context): List<Pair<String, String>> = try {
        val pm = ctx.packageManager
        pm.queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), 0)
            .map { it.activityInfo.packageName to it.loadLabel(pm).toString() }
            .filter { it.first != ctx.packageName }
            .distinctBy { it.first }
            .sortedBy { it.second.lowercase() }
    } catch (e: Exception) {
        emptyList()
    }
}
