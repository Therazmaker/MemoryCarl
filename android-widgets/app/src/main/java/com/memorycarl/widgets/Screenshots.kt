package com.memorycarl.widgets

import android.Manifest
import android.content.ContentUris
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import android.util.Size
import androidx.core.content.FileProvider
import java.io.File

/**
 * 📸 La captura de pantalla que acabas de tomar, para pegarla en el chat desde el teclado.
 * Solo mira las fotos de la carpeta de capturas de los últimos minutos.
 */
object Screenshots {
    const val MAX_AGE_MS = 5 * 60 * 1000L
    private const val PREFS = "mc_shots"

    data class Shot(val id: Long, val uri: Uri, val mime: String, val takenAt: Long)

    fun permission(): String =
        if (Build.VERSION.SDK_INT >= 33) Manifest.permission.READ_MEDIA_IMAGES else Manifest.permission.READ_EXTERNAL_STORAGE

    fun hasPermission(ctx: Context): Boolean =
        ctx.checkSelfPermission(permission()) == PackageManager.PERMISSION_GRANTED ||
            (Build.VERSION.SDK_INT >= 34 && ctx.checkSelfPermission(Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED) == PackageManager.PERMISSION_GRANTED)

    /** ¿Es una carpeta o nombre de captura? ("Pictures/Screenshots/", "DCIM/Screenshots", "Screenshot_2026…") */
    fun looksLikeScreenshot(pathOrName: String?): Boolean {
        val s = pathOrName?.lowercase() ?: return false
        return s.contains("screenshot") || s.contains("captura")
    }

    fun isFresh(takenAtMs: Long, now: Long = System.currentTimeMillis()): Boolean = now - takenAtMs in 0..MAX_AGE_MS

    /** La última captura de los últimos minutos que no usaste ni descartaste. */
    fun latest(ctx: Context): Shot? {
        if (!hasPermission(ctx)) return null
        val since = (System.currentTimeMillis() - MAX_AGE_MS) / 1000
        val where = if (Build.VERSION.SDK_INT >= 29) MediaStore.Images.Media.RELATIVE_PATH else MediaStore.Images.Media.DATA
        val cols = arrayOf(MediaStore.Images.Media._ID, MediaStore.Images.Media.DATE_ADDED, MediaStore.Images.Media.MIME_TYPE, MediaStore.Images.Media.DISPLAY_NAME, where)
        return try {
            ctx.contentResolver.query(
                MediaStore.Images.Media.EXTERNAL_CONTENT_URI, cols,
                "${MediaStore.Images.Media.DATE_ADDED} >= ?", arrayOf(since.toString()),
                "${MediaStore.Images.Media.DATE_ADDED} DESC",
            )?.use { c ->
                while (c.moveToNext()) {
                    val id = c.getLong(0)
                    if (!looksLikeScreenshot(c.getString(4)) && !looksLikeScreenshot(c.getString(3))) continue
                    if (used(ctx, id)) return@use null
                    val takenAt = c.getLong(1) * 1000
                    if (!isFresh(takenAt)) return@use null
                    return@use Shot(id, ContentUris.withAppendedId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, id), c.getString(2) ?: "image/png", takenAt)
                }
                null
            }
        } catch (e: Exception) {
            null
        }
    }

    fun thumbnail(ctx: Context, shot: Shot, px: Int): Bitmap? = try {
        if (Build.VERSION.SDK_INT >= 29) ctx.contentResolver.loadThumbnail(shot.uri, Size(px, px * 2), null)
        else ctx.contentResolver.openInputStream(shot.uri)?.use { BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = 8 }) }
    } catch (e: Exception) {
        null
    }

    /** Una copia propia que la app del chat puede leer (a través del teclado). */
    fun shareable(ctx: Context, shot: Shot): Uri? = try {
        val dir = File(ctx.cacheDir, "shots").apply { mkdirs() }
        dir.listFiles()?.forEach { it.delete() }
        val ext = if (shot.mime.contains("jpeg") || shot.mime.contains("jpg")) "jpg" else if (shot.mime.contains("webp")) "webp" else "png"
        val f = File(dir, "captura_${shot.id}.$ext")
        ctx.contentResolver.openInputStream(shot.uri)?.use { input -> f.outputStream().use { input.copyTo(it) } } ?: throw IllegalStateException()
        FileProvider.getUriForFile(ctx, ctx.packageName + ".files", f)
    } catch (e: Exception) {
        null
    }

    fun used(ctx: Context, id: Long): Boolean = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getLong("last", -1L) == id

    /** Ya la pegaste o la descartaste: no vuelve a salir. */
    fun markUsed(ctx: Context, id: Long) {
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putLong("last", id).apply()
    }
}
