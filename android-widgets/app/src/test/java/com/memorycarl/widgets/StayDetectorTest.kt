package com.memorycarl.widgets

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** 📍 Mis lugares: cuándo un rato en un sitio cuenta como visita (datos inventados). */
class StayDetectorTest {
    private val t0 = 1_766_000_000_000L
    private val min = 60_000L
    private val home = Pair(-12.0900, -77.0300)
    private val tottus = Pair(-12.1000, -77.0400)
    private val spots = listOf(Spot("sp_tot", "Tottus", "store", "🛒", tottus.first, tottus.second, 80.0, true))
    private var n = 0
    private val ids = { "v_${++n}" }

    private fun at(p: Pair<Double, Double>, m: Long, acc: Double = 20.0, exact: Boolean = false, leaving: String? = null, metersNorth: Double = 0.0) =
        Sample(p.first + metersNorth / 111_320.0, p.second, acc, t0 + m * min, exact, leaving)

    @Test
    fun distanciaEnMetros() {
        val d = StayDetector.dist(home.first, home.second, home.first + 100 / 111_320.0, home.second)
        assertTrue(d in 99.0..101.0)
    }

    @Test
    fun dosRevisionesEnElMismoSitioEsUnaLlegadaYAlIrteSeCierra() {
        var r = StayDetector.feed(null, at(home, 0), spots, ids)
        assertNull(r.arrived)
        r = StayDetector.feed(r.open, at(home, 15, metersNorth = 30.0), spots, ids)
        assertNotNull(r.arrived)
        assertEquals(t0, r.arrived!!.from)
        // Otra revisión ahí mismo: ya se avisó, no se repite
        r = StayDetector.feed(r.open, at(home, 30), spots, ids)
        assertNull(r.arrived)
        assertTrue(r.open!!.sent)
        // A 2 km: la visita se cierra a mitad de camino (tope 10 min después de la última vez)
        r = StayDetector.feed(r.open, at(tottus, 45), spots, ids)
        assertEquals(t0 + 37 * min + 30_000L, r.closedAt)
        assertEquals("v_1", r.closed!!.id)
        assertEquals("sp_tot", r.open!!.spotId)
    }

    @Test
    fun dePasoNoEsVisita() {
        // Bus: cada revisión en otro lado, nunca se queda
        var r = StayDetector.feed(null, at(home, 0), spots, ids)
        r = StayDetector.feed(r.open, at(home, 15, metersNorth = 1500.0), spots, ids)
        assertNull(r.closed)
        r = StayDetector.feed(r.open, at(home, 30, metersNorth = 3000.0), spots, ids)
        assertNull(r.closed)
        assertNull(r.arrived)
    }

    @Test
    fun geocercaDeTiendaHoraExactaDeEntradaYSalida() {
        // Entra (geocerca) → revisión adentro → sale (geocerca) aunque el punto quede al borde
        var r = StayDetector.feed(null, at(tottus, 0, acc = 10.0, exact = true), spots, ids)
        assertEquals("sp_tot", r.open!!.spotId)
        r = StayDetector.feed(r.open, at(tottus, 6, metersNorth = 40.0), spots, ids)
        assertNotNull(r.arrived)
        r = StayDetector.feed(r.open, at(tottus, 22, exact = true, leaving = "sp_tot", metersNorth = 70.0), spots, ids)
        assertEquals(t0 + 22 * min, r.closedAt)
        assertEquals(t0, r.closed!!.from)
        assertNull(r.open)
    }

    @Test
    fun compraRapidaDeDosMinutosEnTiendaConocidaCuenta() {
        var r = StayDetector.feed(null, at(tottus, 0, exact = true), spots, ids)
        r = StayDetector.feed(r.open, at(tottus, 2, exact = true, leaving = "sp_tot"), spots, ids)
        assertNotNull(r.closed)
        assertEquals(t0 + 2 * min, r.closedAt)
    }

    @Test
    fun entrarYSalirEnUnMinutoNoCuenta() {
        var r = StayDetector.feed(null, at(tottus, 0, exact = true), spots, ids)
        r = StayDetector.feed(r.open, at(tottus, 1, exact = true, leaving = "sp_tot"), spots, ids)
        assertNull(r.closed)
        assertNull(r.open)
    }

    @Test
    fun unaSolaRevisionNoEsVisitaAunqueLaSiguienteTarde() {
        // Android a veces atrasa la revisión: un solo punto no basta, ni cerca de una tienda conocida
        var r = StayDetector.feed(null, at(tottus, 0, metersNorth = 30.0), spots, ids)
        r = StayDetector.feed(r.open, at(home, 40), spots, ids)
        assertNull(r.closed)
        r = StayDetector.feed(null, at(home, 0), spots, ids)
        r = StayDetector.feed(r.open, at(tottus, 25), spots, ids)
        assertNull(r.closed)
    }

    @Test
    fun ubicacionAtrasadaNoMueveNada() {
        var r = StayDetector.feed(null, at(home, 10), spots, ids)
        val open = r.open
        r = StayDetector.feed(open, at(tottus, 5), spots, ids)
        assertEquals(open, r.open)
        assertNull(r.closed)
    }
}
