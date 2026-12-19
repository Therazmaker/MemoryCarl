package com.memorycarl.widgets

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** 🔒 Yape y los bancos quedan fuera del teclado; tú decides el resto. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AppGuardTest {
    private lateinit var ctx: Context

    @Before
    fun setUp() {
        ctx = ApplicationProvider.getApplicationContext()
        ctx.getSharedPreferences("mc_guard", Context.MODE_PRIVATE).edit().clear().commit()
    }

    @Test
    fun yapeYBancosPorDefecto() {
        assertTrue(AppGuard.isExcluded(ctx, "com.bcp.innovacxion.yapeapp"))
        assertTrue(AppGuard.isExcluded(ctx, "com.bcp.bank.bcp"))
        assertTrue(AppGuard.isExcluded(ctx, "pe.com.interbank.mobilebanking"))
        assertTrue(AppGuard.isExcluded(ctx, "com.algo.cajahuancayo.app"))
        assertFalse(AppGuard.isExcluded(ctx, "com.whatsapp"))
        assertFalse(AppGuard.isExcluded(ctx, "org.telegram.messenger"))
        assertFalse(AppGuard.isExcluded(ctx, null))
    }

    @Test
    fun tuDecides() {
        AppGuard.setExcluded(ctx, "com.miapp.notas", true)
        assertTrue(AppGuard.isExcluded(ctx, "com.miapp.notas"))
        AppGuard.setExcluded(ctx, "com.paypal.android.p2pmobile", false)
        assertFalse(AppGuard.isExcluded(ctx, "com.paypal.android.p2pmobile"))
        AppGuard.setExcluded(ctx, "com.paypal.android.p2pmobile", true)
        assertTrue(AppGuard.isExcluded(ctx, "com.paypal.android.p2pmobile"))
        AppGuard.setExcluded(ctx, "com.miapp.notas", false)
        assertFalse(AppGuard.isExcluded(ctx, "com.miapp.notas"))
    }
}
