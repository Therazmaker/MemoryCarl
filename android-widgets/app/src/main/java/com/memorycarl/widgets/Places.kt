package com.memorycarl.widgets

import android.Manifest
import android.annotation.SuppressLint
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import com.google.android.gms.location.CurrentLocationRequest
import com.google.android.gms.location.Geofence
import com.google.android.gms.location.GeofencingEvent
import com.google.android.gms.location.GeofencingRequest
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import com.google.android.gms.tasks.Tasks
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import java.util.concurrent.TimeUnit
import kotlin.math.asin
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt

/** Un lugar que le enseñaste en el mapa de MemoryCarl (Mi Día → 📍 Lugares). */
data class Spot(val id: String, val name: String, val kind: String, val emoji: String, val lat: Double, val lng: Double, val r: Double, val shop: Boolean)

/** Una ubicación: de la revisión de cada ~15 min o de entrar / salir de un lugar (exacta). */
data class Sample(
    val lat: Double,
    val lng: Double,
    val acc: Double,
    val ts: Long,
    val exact: Boolean = false,
    // Geocerca: saliste de este lugar (aunque el punto caiga todavía dentro del radio)
    val leaving: String? = null,
)

/** Un rato en un mismo sitio. sent = ya se avisó a MemoryCarl que llegaste. */
data class Stay(
    val id: String,
    val lat: Double,
    val lng: Double,
    val acc: Double,
    val from: Long,
    val last: Long,
    val n: Int,
    val spotId: String?,
    val sent: Boolean = false,
)

/**
 * Detecta estadías ("te quedaste un rato aquí") a partir de ubicaciones sueltas.
 * Lógica pura (sin Android): se prueba en la JVM.
 */
object StayDetector {
    /** Metros para decir que sigues en el mismo sitio. */
    const val RADIUS = 100.0
    /** En un sitio sin nombre hay que quedarse esto para que cuente (≈ dos revisiones seguidas). */
    const val MIN_STAY = 8 * 60_000L
    /** En un lugar conocido alcanza con menos (la geocerca dice la hora exacta): una compra rápida en el Tambo. */
    const val MIN_STAY_KNOWN = 2 * 60_000L

    data class Out(val open: Stay?, val closed: Stay?, val closedAt: Long, val arrived: Stay?)

    fun dist(aLat: Double, aLng: Double, bLat: Double, bLng: Double): Double {
        val r = 6_371_000.0
        val rad = Math.PI / 180
        val dLat = (bLat - aLat) * rad
        val dLng = (bLng - aLng) * rad
        val s = sin(dLat / 2) * sin(dLat / 2) + cos(aLat * rad) * cos(bLat * rad) * sin(dLng / 2) * sin(dLng / 2)
        return 2 * r * asin(min(1.0, sqrt(s)))
    }

    /** El lugar conocido más cercano que contiene el punto (con margen por la precisión), o null. */
    fun match(lat: Double, lng: Double, acc: Double, spots: List<Spot>): Spot? =
        spots.map { it to dist(lat, lng, it.lat, it.lng) }
            .filter { (s, d) -> d <= s.r + min(acc, 60.0) + 20 }
            .minByOrNull { it.second }?.first

    /**
     * ¿Cuenta como visita? Hacen falta dos ubicaciones ahí (un solo punto puede ser el bus pasando),
     * salvo que la geocerca haya dicho la salida exacta de un lugar conocido.
     */
    fun confirmed(st: Stay, leftExact: Boolean = false): Boolean {
        val dur = st.last - st.from
        return if (st.spotId != null) (st.n >= 2 || leftExact) && dur >= MIN_STAY_KNOWN
        else st.n >= 2 && dur >= MIN_STAY
    }

    private fun start(s: Sample, spot: Spot?, newId: () -> String) =
        Stay(newId(), s.lat, s.lng, s.acc, s.ts, s.ts, 1, spot?.id)

    /**
     * Suma una ubicación. Devuelve la estadía abierta, la que se cerró (si ya contaba) con su hora
     * de salida, y la abierta si recién ahora cuenta como llegada (para avisar una sola vez).
     */
    fun feed(open: Stay?, s: Sample, spots: List<Spot>, newId: () -> String): Out {
        val spot = if (s.leaving != null) null else match(s.lat, s.lng, s.acc, spots)
        if (open == null) {
            val st = start(s, spot, newId)
            return Out(st, null, 0, null)
        }
        // Las ubicaciones que llegan tarde (desordenadas) no mueven nada
        if (s.ts < open.last) return Out(open, null, 0, null)
        val same = when {
            s.leaving != null && s.leaving == open.spotId -> false
            open.spotId != null && spot != null -> spot.id == open.spotId
            else -> dist(open.lat, open.lng, s.lat, s.lng) <= max(RADIUS, min(s.acc, 150.0))
        }
        if (same) {
            // El centro se afina con cada punto (los más precisos pesan más)
            val w0 = open.n / max(open.acc, 10.0)
            val w1 = 1 / max(s.acc, 10.0)
            val st = open.copy(
                lat = (open.lat * w0 + s.lat * w1) / (w0 + w1),
                lng = (open.lng * w0 + s.lng * w1) / (w0 + w1),
                acc = min(open.acc, s.acc),
                last = s.ts,
                n = open.n + 1,
                spotId = open.spotId ?: spot?.id,
            )
            val arrived = if (!st.sent && confirmed(st)) st.copy(sent = true) else null
            return Out(arrived ?: st, null, 0, arrived)
        }
        // Te fuiste: la salida es exacta si la dijo la geocerca al salir; si no, a mitad de camino entre revisiones
        val leftAt = if (s.leaving != null) s.ts else open.last + min((s.ts - open.last) / 2, 10 * 60_000L)
        val ended = open.copy(last = max(open.last, leftAt))
        val closed = if (confirmed(ended, leftExact = s.leaving != null && s.leaving == open.spotId)) ended else null
        // Saliste de un lugar: el punto todavía puede estar en su borde; no empieza otra estadía ahí
        val next = if (s.leaving != null) null else start(s, spot, newId)
        return Out(next, closed, if (closed != null) closed.last else 0, null)
    }
}

/**
 * 📍 Mis lugares: mira dónde estás cada ~15 min y al entrar o salir de los lugares que le enseñaste,
 * y manda a MemoryCarl las visitas (llegada y salida). Al salir de una tienda tuya te pregunta por
 * la compra.
 */
object Places {
    private const val PREFS = "mc_places"
    private const val WORK = "places_periodic"
    const val NOTIF_ID = 4343

    private fun prefs(ctx: Context) = ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun isEnabled(ctx: Context) = prefs(ctx).getBoolean("on", false)
    fun setEnabled(ctx: Context, on: Boolean) = prefs(ctx).edit().putBoolean("on", on).apply()

    fun hasLocation(ctx: Context) =
        ctx.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
            ctx.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED

    fun hasBackground(ctx: Context) =
        Build.VERSION.SDK_INT < 29 || ctx.checkSelfPermission(Manifest.permission.ACCESS_BACKGROUND_LOCATION) == PackageManager.PERMISSION_GRANTED

    fun lastSampleAt(ctx: Context) = prefs(ctx).getLong("lastSample", 0L)
    fun sentCount(ctx: Context) = prefs(ctx).getInt("sent", 0)
    fun lastSentAt(ctx: Context) = prefs(ctx).getLong("sentAt", 0L)

    /** Cuántas visitas esperan internet en la cola. */
    fun queued(ctx: Context): Int {
        val o = Store.outbox(ctx)
        var n = 0
        for (i in 0 until o.length()) if (o.optJSONObject(i)?.optString("kind") == "visit") n++
        return n
    }

    /** Los lugares que publicó MemoryCarl (en el resumen de los widgets). */
    fun spots(ctx: Context): List<Spot> {
        val arr = Store.summary(ctx)?.optJSONObject("agenda")?.optJSONArray("spots") ?: return emptyList()
        val out = mutableListOf<Spot>()
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            val id = o.optString("id")
            if (id.isBlank() || !o.has("lat") || !o.has("lng")) continue
            out.add(
                Spot(
                    id, o.optString("name", "Lugar"), o.optString("kind", "other"), o.optString("emoji", "📍"),
                    o.optDouble("lat"), o.optDouble("lng"), o.optDouble("r", 80.0), o.optBoolean("shop", false),
                ),
            )
        }
        return out
    }

    // ---------------------------------------------------------------- la estadía abierta

    private fun loadOpen(ctx: Context): Stay? = try {
        prefs(ctx).getString("open", null)?.let {
            val o = JSONObject(it)
            Stay(
                o.getString("id"), o.getDouble("lat"), o.getDouble("lng"), o.optDouble("acc", 50.0),
                o.getLong("from"), o.getLong("last"), o.optInt("n", 1),
                o.optString("spotId", "").ifBlank { null }, o.optBoolean("sent", false),
            )
        }
    } catch (e: Exception) {
        null
    }

    private fun saveOpen(ctx: Context, st: Stay?) {
        val e = prefs(ctx).edit()
        if (st == null) e.remove("open") else e.putString(
            "open",
            JSONObject().put("id", st.id).put("lat", st.lat).put("lng", st.lng).put("acc", st.acc)
                .put("from", st.from).put("last", st.last).put("n", st.n).put("spotId", st.spotId ?: "").put("sent", st.sent).toString(),
        )
        e.apply()
    }

    fun openStay(ctx: Context): Stay? = loadOpen(ctx)

    private fun visitData(st: Stay, to: Long?): JSONObject = JSONObject()
        .put("vid", st.id)
        .put("lat", st.lat)
        .put("lng", st.lng)
        .put("acc", st.acc)
        .put("from", st.from)
        .put("to", to ?: JSONObject.NULL)
        .put("spotId", st.spotId ?: "")

    /** Procesa una ubicación: guarda, manda llegadas y salidas, y avisa al salir de una tienda. */
    @Synchronized
    fun handle(ctx: Context, s: Sample) {
        prefs(ctx).edit().putLong("lastSample", s.ts).apply()
        val spots = spots(ctx)
        val r = StayDetector.feed(loadOpen(ctx), s, spots) { "v_" + UUID.randomUUID().toString().replace("-", "").take(20) }
        saveOpen(ctx, r.open)
        var send = false
        r.arrived?.let { st ->
            Store.enqueue(ctx, "visit", visitData(st, null))
            send = true
            // El widget "¿Dónde estás?" se entera solo en casa o en el trabajo
            spots.find { it.id == st.spotId }?.let { sp ->
                val place = when (sp.kind) { "home" -> "home"; "work" -> "work"; else -> "out" }
                Store.setPlace(ctx, place, st.from)
                Widgets.updateAll(ctx)
            }
        }
        r.closed?.let { st ->
            Store.enqueue(ctx, "visit", visitData(st, r.closedAt))
            send = true
            val sp = spots.find { it.id == st.spotId }
            if (sp != null && sp.shop && r.closedAt - st.from >= StayDetector.MIN_STAY_KNOWN) askPurchase(ctx, sp, st.from, r.closedAt)
        }
        if (send) {
            val p = prefs(ctx)
            p.edit().putInt("sent", p.getInt("sent", 0) + (if (r.arrived != null) 1 else 0) + (if (r.closed != null) 1 else 0))
                .putLong("sentAt", System.currentTimeMillis()).apply()
            SyncWorker.now(ctx)
        }
    }

    @SuppressLint("MissingPermission")
    private fun askPurchase(ctx: Context, sp: Spot, from: Long, to: Long) {
        Reminders.ensureChannel(ctx)
        val nm = NotificationManagerCompat.from(ctx)
        if (!nm.areNotificationsEnabled()) return
        val url = Store.serverUrl(ctx).trimEnd('/') + "/?ir=canasta"
        val open = PendingIntent.getActivity(
            ctx, 902,
            Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val hm = java.text.SimpleDateFormat("HH:mm", java.util.Locale("es", "PE"))
        val body = "Estuviste de ${hm.format(java.util.Date(from))} a ${hm.format(java.util.Date(to))}. Si compraste algo, anótalo ahora en La Canasta: la tienda y la hora ya quedan puestas."
        val n = NotificationCompat.Builder(ctx, Reminders.CHANNEL)
            .setSmallIcon(R.drawable.ic_stat)
            .setContentTitle("${sp.emoji} Saliste de ${sp.name} · ¿anotas la compra?")
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setAutoCancel(true)
            .setContentIntent(open)
            .build()
        try {
            nm.notify(NOTIF_ID, n)
        } catch (e: SecurityException) {
            // sin permiso de notificaciones
        }
    }

    // ---------------------------------------------------------------- arrancar / apagar

    /** Programa la revisión de cada ~15 min y las geocercas. force = volver a registrarlas (tras reiniciar). */
    fun start(ctx: Context, force: Boolean = false) {
        if (!isEnabled(ctx) || !hasLocation(ctx)) return
        val req = PeriodicWorkRequestBuilder<LocationWorker>(15, TimeUnit.MINUTES).build()
        WorkManager.getInstance(ctx).enqueueUniquePeriodicWork(WORK, ExistingPeriodicWorkPolicy.KEEP, req)
        refreshGeofences(ctx, force)
    }

    fun stop(ctx: Context) {
        setEnabled(ctx, false)
        WorkManager.getInstance(ctx).cancelUniqueWork(WORK)
        try {
            LocationServices.getGeofencingClient(ctx).removeGeofences(geofenceIntent(ctx))
        } catch (e: Exception) {
            // sin Google Play
        }
        prefs(ctx).edit().remove("fenceHash").remove("open").apply()
    }

    private fun geofenceIntent(ctx: Context): PendingIntent {
        val i = Intent(ctx, GeofenceReceiver::class.java).setAction("com.memorycarl.widgets.GEOFENCE")
        // Android llena el intent con el evento: tiene que ser MUTABLE
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or (if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0)
        return PendingIntent.getBroadcast(ctx, 77, i, flags)
    }

    /** Una geocerca por lugar (Android permite 100). Solo se rehacen si cambiaron. */
    @SuppressLint("MissingPermission")
    fun refreshGeofences(ctx: Context, force: Boolean = false) {
        if (!isEnabled(ctx) || !hasLocation(ctx) || !hasBackground(ctx)) return
        val spots = spots(ctx).take(90)
        val hash = spots.joinToString("|") { "${it.id}:${it.lat}:${it.lng}:${it.r}" }.hashCode().toString()
        if (!force && prefs(ctx).getString("fenceHash", null) == hash) return
        try {
            val client = LocationServices.getGeofencingClient(ctx)
            client.removeGeofences(geofenceIntent(ctx)).addOnCompleteListener {
                if (spots.isEmpty()) {
                    prefs(ctx).edit().putString("fenceHash", hash).apply()
                    return@addOnCompleteListener
                }
                val fences = spots.map {
                    Geofence.Builder()
                        .setRequestId(it.id)
                        .setCircularRegion(it.lat, it.lng, max(it.r, 50.0).toFloat())
                        .setExpirationDuration(Geofence.NEVER_EXPIRE)
                        .setTransitionTypes(Geofence.GEOFENCE_TRANSITION_ENTER or Geofence.GEOFENCE_TRANSITION_EXIT)
                        // Las tiendas chicas (Tambo) se notan rápido: entrar y salir en 2 min
                        .setNotificationResponsiveness(30_000)
                        .build()
                }
                val req = GeofencingRequest.Builder()
                    .setInitialTrigger(GeofencingRequest.INITIAL_TRIGGER_ENTER)
                    .addGeofences(fences)
                    .build()
                client.addGeofences(req, geofenceIntent(ctx))
                    .addOnSuccessListener { prefs(ctx).edit().putString("fenceHash", hash).apply() }
                    .addOnFailureListener { e -> Store.setLastError(ctx, "Lugares: ${e.message ?: "no se pudieron vigilar"}") }
            }
        } catch (e: Exception) {
            Store.setLastError(ctx, "Lugares: ${e.message ?: "sin Google Play"}")
        }
    }

    /** Pide una ubicación ahora (de la revisión periódica). */
    @SuppressLint("MissingPermission")
    fun sampleNow(ctx: Context): Sample? {
        if (!hasLocation(ctx)) return null
        return try {
            val client = LocationServices.getFusedLocationProviderClient(ctx)
            val req = CurrentLocationRequest.Builder()
                .setPriority(Priority.PRIORITY_HIGH_ACCURACY)
                .setMaxUpdateAgeMillis(2 * 60_000L)
                .setDurationMillis(30_000L)
                .build()
            val loc = Tasks.await(client.getCurrentLocation(req, null), 40, TimeUnit.SECONDS)
                ?: Tasks.await(client.lastLocation, 10, TimeUnit.SECONDS)?.takeIf { System.currentTimeMillis() - it.time < 10 * 60_000L }
                ?: return null
            Sample(loc.latitude, loc.longitude, if (loc.hasAccuracy()) loc.accuracy.toDouble() else 100.0, System.currentTimeMillis())
        } catch (e: Exception) {
            null
        }
    }
}

/** Cada ~15 min: ¿dónde estás? */
class LocationWorker(ctx: Context, params: WorkerParameters) : Worker(ctx, params) {
    override fun doWork(): Result {
        val ctx = applicationContext
        if (!Places.isEnabled(ctx)) return Result.success()
        val s = Places.sampleNow(ctx) ?: return Result.success()
        // Con mala precisión (solo antena) no se sabe en qué tienda estás: no cuenta
        if (s.acc <= 250) Places.handle(ctx, s)
        Places.refreshGeofences(ctx)
        return Result.success()
    }
}

/** Entraste o saliste de uno de tus lugares: la hora es exacta. */
class GeofenceReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        if (!Places.isEnabled(ctx)) return
        val ev = GeofencingEvent.fromIntent(intent) ?: return
        if (ev.hasError()) return
        val spots = Places.spots(ctx).associateBy { it.id }
        val now = System.currentTimeMillis()
        val pending = goAsync()
        Thread {
            try {
                for (g in ev.triggeringGeofences.orEmpty()) {
                    val sp = spots[g.requestId] ?: continue
                    val loc = ev.triggeringLocation
                    when (ev.geofenceTransition) {
                        Geofence.GEOFENCE_TRANSITION_ENTER ->
                            Places.handle(ctx, Sample(sp.lat, sp.lng, 10.0, now, exact = true))
                        Geofence.GEOFENCE_TRANSITION_EXIT ->
                            Places.handle(
                                ctx,
                                Sample(loc?.latitude ?: sp.lat, loc?.longitude ?: sp.lng, loc?.accuracy?.toDouble() ?: 50.0, now, exact = true, leaving = sp.id),
                            )
                    }
                }
            } finally {
                pending.finish()
            }
        }.start()
    }
}
