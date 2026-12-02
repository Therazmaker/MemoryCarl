package com.memorycarl.widgets

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Mi Día en el teléfono: qué sugerir según dónde estás (datos inventados). */
class AgendaTest {
    private val now = 1_764_700_000_000L
    private val end = now + 6 * 3_600_000L

    private fun t(id: String, needs: String, minutes: Int, inMin: Long, step: String = "") =
        TaskInfo(id, id, now + inMin * 60_000L, 0, 0, needs = needs, minutes = minutes, firstStep = step)

    @Test
    fun enElBusSugiereLoDeCelularYCorto() {
        val tasks = listOf(
            t("ag_papeles", "home", 25, 60),
            t("ag_informe", "phone", 90, 10),
            t("ag_luz", "phone", 5, 30, "Abre la app del banco"),
            t("m_magic", "phone", 5, 5),
        )
        assertEquals("ag_luz", Agenda.pick(tasks, "bus", now, end)?.id)
        val n = Agenda.nudge(tasks, "bus", now, end, 12)
        assertTrue(n.body.contains("ag_luz (5 min)"))
        assertTrue(n.body.contains("A) Abre la app del banco"))
    }

    @Test
    fun caminandoSoloLlamadasYDiceCuantoFaltaACasa() {
        val tasks = listOf(t("ag_luz", "phone", 5, 30), t("ag_dentista", "call", 5, 90))
        val n = Agenda.nudge(tasks, "walk", now, end, 12)
        assertEquals("ag_dentista", n.task?.id)
        assertTrue(n.body.startsWith("~12 min a casa."))
    }

    @Test
    fun primeroLoAtrasadoYNadaDeManana() {
        val tasks = listOf(t("ag_hoy", "home", 20, 30), t("ag_atrasada", "any", 20, -120), t("ag_manana", "home", 10, 60 * 20))
        assertEquals("ag_atrasada", Agenda.pick(tasks, "home", now, end)?.id)
        assertNull(Agenda.pick(listOf(t("ag_manana", "home", 10, 60 * 20)), "home", now, end))
        assertEquals("Nada pendiente para ahora. Descansa 😌", Agenda.nudge(emptyList(), "home", now, end, 12).body)
    }
}
