package com.maito187.documorphpro

import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.StatFs
import android.provider.MediaStore
import android.util.Base64
import androidx.core.content.FileProvider
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedOutputStream
import java.io.File
import java.io.FileOutputStream
import java.io.OutputStream
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

data class SavedDownload(
    val location: String,
    val uriString: String,
    val name: String,
    val mimeType: String,
    val sizeBytes: Long,
    val createdAtMs: Long = System.currentTimeMillis()
)

object StorageUtils {
    private const val MIN_DOC_FREE_BYTES = 20L * 1024L * 1024L
    const val MIN_MEDIA_FREE_BYTES = 150L * 1024L * 1024L
    private const val MAX_CHUNKED_SAVE_BYTES = 150L * 1024L * 1024L
    private const val HISTORY_PREFS = "documorph_history"
    private const val HISTORY_KEY = "items_v1"
    private const val MAX_HISTORY_ITEMS = 60

    private data class ChunkSession(
        val file: File,
        val filename: String,
        val mimeType: String,
        val tool: String,
        val stream: BufferedOutputStream,
        var totalBytes: Long = 0L
    )

    private val activeChunks = ConcurrentHashMap<String, ChunkSession>()

    fun sanitizeFileName(raw: String): String {
        val base = raw.substringAfterLast('/').substringAfterLast('\\').trim()
        val clean = base.replace(Regex("""[<>:"/\\|?*\x00-\x1F]"""), "_").take(140)
        return clean.ifBlank { "archivo_kiroku" }
    }

    fun availableBytes(dir: File): Long {
        return try {
            val stat = StatFs(dir.absolutePath)
            stat.availableBytes
        } catch (_: Exception) {
            Long.MAX_VALUE
        }
    }

    fun ensureFreeSpace(dir: File, requiredBytes: Long, label: String) {
        val avail = availableBytes(dir)
        if (avail < requiredBytes) {
            val neededMb = (requiredBytes / (1024L * 1024L)).coerceAtLeast(1)
            val availMb = avail / (1024L * 1024L)
            throw IllegalStateException(
                "Espacio insuficiente para $label (disponible: ${availMb} MB, recomendado: ${neededMb} MB)."
            )
        }
    }

    fun cleanStaleCache(cacheDir: File) {
        val cutoff = System.currentTimeMillis() - 3L * 60L * 60L * 1000L
        cacheDir.listFiles()?.forEach { entry ->
            try {
                if (entry.name.startsWith("media-") ||
                    entry.name.startsWith("export-") ||
                    entry.name.startsWith("ytdlp-") ||
                    entry.name == "chunks"
                ) {
                    if (entry.isDirectory) {
                        entry.listFiles()?.forEach { child ->
                            if (child.lastModified() < cutoff) child.deleteRecursively()
                        }
                        if (entry.listFiles()?.isEmpty() == true) entry.delete()
                    } else if (entry.lastModified() < cutoff) {
                        entry.delete()
                    }
                }
            } catch (_: Exception) {
            }
        }
    }

    fun reserveUniqueDisplayName(context: Context, rawFilename: String): String {
        val safe = sanitizeFileName(rawFilename)
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return safe

        val existingNames = HashSet<String>()
        try {
            val projection = arrayOf(MediaStore.Downloads.DISPLAY_NAME)
            val selection = "${MediaStore.Downloads.RELATIVE_PATH} LIKE ?"
            val args = arrayOf("%Kiroku%")
            context.contentResolver.query(
                MediaStore.Downloads.EXTERNAL_CONTENT_URI,
                projection,
                selection,
                args,
                null
            )?.use { cursor ->
                val col = cursor.getColumnIndexOrThrow(MediaStore.Downloads.DISPLAY_NAME)
                while (cursor.moveToNext()) {
                    cursor.getString(col)?.let { existingNames.add(it.lowercase()) }
                }
            }
        } catch (_: Exception) {
            return safe
        }

        if (!existingNames.contains(safe.lowercase())) return safe

        val dot = safe.lastIndexOf('.')
        val stem = if (dot > 0) safe.substring(0, dot) else safe
        val ext = if (dot > 0) safe.substring(dot) else ""
        for (idx in 1..999) {
            val candidate = "${stem.take(120)}_$idx$ext"
            if (!existingNames.contains(candidate.lowercase())) return candidate
        }
        return "${stem.take(110)}_${System.currentTimeMillis()}$ext"
    }

    fun writeStreamToDownloads(
        context: Context,
        filename: String,
        mimeType: String,
        tool: String = "general",
        minFreeBytes: Long = MIN_DOC_FREE_BYTES,
        writer: (OutputStream) -> Long
    ): SavedDownload {
        ensureFreeSpace(context.cacheDir, minFreeBytes, "guardar el archivo")
        val uniqueName = reserveUniqueDisplayName(context, filename)
        val resolvedMime = mimeType.ifBlank { "application/octet-stream" }

        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            val baseDir = context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS) ?: context.filesDir
            val targetDir = File(baseDir, "Kiroku").apply { mkdirs() }
            var candidate = File(targetDir, uniqueName)
            var idx = 1
            while (candidate.exists() && idx <= 999) {
                val dot = uniqueName.lastIndexOf('.')
                val stem = if (dot > 0) uniqueName.substring(0, dot) else uniqueName
                val ext = if (dot > 0) uniqueName.substring(dot) else ""
                candidate = File(targetDir, "${stem}_$idx$ext")
                idx++
            }
            val written: Long
            try {
                written = FileOutputStream(candidate).use { out ->
                    val count = writer(out)
                    out.flush()
                    count
                }
                if (written <= 0L) throw IllegalStateException("El archivo generado está vacío (0 bytes).")
            } catch (e: Exception) {
                candidate.delete()
                throw e
            }
            val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", candidate)
            val saved = SavedDownload(
                location = "Archivos Kiroku/${candidate.name}",
                uriString = uri.toString(),
                name = candidate.name,
                mimeType = resolvedMime,
                sizeBytes = written
            )
            recordHistory(context, saved, tool)
            return saved
        }

        val values = ContentValues().apply {
            put(MediaStore.Downloads.DISPLAY_NAME, uniqueName)
            put(MediaStore.Downloads.MIME_TYPE, resolvedMime)
            put(MediaStore.Downloads.RELATIVE_PATH, "${Environment.DIRECTORY_DOWNLOADS}/Kiroku")
            put(MediaStore.Downloads.IS_PENDING, 1)
        }
        val uri = context.contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
            ?: throw IllegalStateException("No se pudo crear el archivo en Descargas.")

        val writtenBytes: Long
        try {
            writtenBytes = context.contentResolver.openOutputStream(uri)?.use { out ->
                val count = writer(out)
                out.flush()
                count
            } ?: throw IllegalStateException("No se pudo escribir en Descargas.")
            if (writtenBytes <= 0L) {
                throw IllegalStateException("El archivo generado está vacío (0 bytes).")
            }
            values.clear()
            values.put(MediaStore.Downloads.IS_PENDING, 0)
            context.contentResolver.update(uri, values, null, null)
        } catch (e: Exception) {
            try {
                context.contentResolver.delete(uri, null, null)
            } catch (_: Exception) {
            }
            throw e
        }

        val saved = SavedDownload(
            location = "Descargas/Kiroku/$uniqueName",
            uriString = uri.toString(),
            name = uniqueName,
            mimeType = resolvedMime,
            sizeBytes = writtenBytes
        )
        recordHistory(context, saved, tool)
        return saved
    }

    fun beginChunkedSave(cacheDir: File, filename: String, mimeType: String, tool: String): String {
        val dir = File(cacheDir, "chunks").apply { mkdirs() }
        val id = UUID.randomUUID().toString()
        val tempFile = File(dir, "$id.tmp")
        val stream = BufferedOutputStream(FileOutputStream(tempFile), 64 * 1024)
        activeChunks[id] = ChunkSession(
            file = tempFile,
            filename = sanitizeFileName(filename),
            mimeType = mimeType.ifBlank { "application/octet-stream" },
            tool = tool,
            stream = stream
        )
        return id
    }

    fun appendChunkBase64(transferId: String, chunkBase64: String): Long {
        val session = activeChunks[transferId] ?: error("Sesión de guardado no encontrada.")
        val clean = chunkBase64.substringAfter(',', chunkBase64)
        val decoded = Base64.decode(clean, Base64.DEFAULT)
        if (session.totalBytes + decoded.size > MAX_CHUNKED_SAVE_BYTES) {
            abortChunkedSave(transferId)
            error("El archivo supera el límite de 150 MB permitido en el teléfono.")
        }
        session.stream.write(decoded)
        session.totalBytes += decoded.size
        return session.totalBytes
    }

    fun commitChunkedSave(context: Context, transferId: String): SavedDownload {
        val session = activeChunks.remove(transferId) ?: error("Sesión de guardado no encontrada.")
        try {
            session.stream.flush()
            session.stream.close()
            if (session.file.length() <= 0L) {
                error("El archivo está vacío.")
            }
            return writeStreamToDownloads(
                context = context,
                filename = session.filename,
                mimeType = session.mimeType,
                tool = session.tool
            ) { out ->
                session.file.inputStream().use { input -> input.copyTo(out) }
            }
        } finally {
            session.file.delete()
        }
    }

    fun abortChunkedSave(transferId: String) {
        val session = activeChunks.remove(transferId) ?: return
        try {
            session.stream.close()
        } catch (_: Exception) {
        }
        session.file.delete()
    }

    fun recordHistory(context: Context, item: SavedDownload, tool: String) {
        if (item.uriString.isBlank()) return
        val prefs = context.getSharedPreferences(HISTORY_PREFS, Context.MODE_PRIVATE)
        val arr = try {
            JSONArray(prefs.getString(HISTORY_KEY, "[]") ?: "[]")
        } catch (_: Exception) {
            JSONArray()
        }
        val next = JSONArray()
        next.put(
            JSONObject()
                .put("uri", item.uriString)
                .put("name", item.name)
                .put("mime", item.mimeType)
                .put("location", item.location)
                .put("size", item.sizeBytes)
                .put("dateMs", item.createdAtMs)
                .put("tool", tool)
        )
        for (i in 0 until arr.length()) {
            if (next.length() >= MAX_HISTORY_ITEMS) break
            val existing = arr.optJSONObject(i) ?: continue
            if (existing.optString("uri") != item.uriString) {
                next.put(existing)
            }
        }
        prefs.edit().putString(HISTORY_KEY, next.toString()).apply()
    }

    fun removeFromHistory(context: Context, uriString: String) {
        val prefs = context.getSharedPreferences(HISTORY_PREFS, Context.MODE_PRIVATE)
        val arr = try {
            JSONArray(prefs.getString(HISTORY_KEY, "[]") ?: "[]")
        } catch (_: Exception) {
            return
        }
        val next = JSONArray()
        for (i in 0 until arr.length()) {
            val obj = arr.optJSONObject(i) ?: continue
            if (obj.optString("uri") != uriString) next.put(obj)
        }
        prefs.edit().putString(HISTORY_KEY, next.toString()).apply()
    }

    fun clearHistoryOnly(context: Context) {
        context.getSharedPreferences(HISTORY_PREFS, Context.MODE_PRIVATE)
            .edit().putString(HISTORY_KEY, "[]").apply()
    }

    private fun contentUriExists(context: Context, uriString: String): Boolean {
        val uri = Uri.parse(uriString)
        if (uri.scheme != "content") return false
        return try {
            context.contentResolver.openAssetFileDescriptor(uri, "r")?.use { true } ?: false
        } catch (_: Exception) {
            false
        }
    }

    fun listSavedAndHistory(context: Context): String {
        val mediaByUri = LinkedHashMap<String, JSONObject>()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val projection = arrayOf(
                MediaStore.Downloads._ID,
                MediaStore.Downloads.DISPLAY_NAME,
                MediaStore.Downloads.MIME_TYPE,
                MediaStore.Downloads.SIZE,
                MediaStore.Downloads.DATE_MODIFIED
            )
            try {
                context.contentResolver.query(
                    MediaStore.Downloads.EXTERNAL_CONTENT_URI,
                    projection,
                    "(${MediaStore.Downloads.RELATIVE_PATH} LIKE ? OR ${MediaStore.Downloads.RELATIVE_PATH} LIKE ?)",
                    arrayOf("%Kiroku%", "%DocuMorphPro%"),
                    "${MediaStore.Downloads.DATE_MODIFIED} DESC"
                )?.use { cursor ->
                    val idCol = cursor.getColumnIndexOrThrow(MediaStore.Downloads._ID)
                    val nameCol = cursor.getColumnIndexOrThrow(MediaStore.Downloads.DISPLAY_NAME)
                    val mimeCol = cursor.getColumnIndexOrThrow(MediaStore.Downloads.MIME_TYPE)
                    val sizeCol = cursor.getColumnIndexOrThrow(MediaStore.Downloads.SIZE)
                    val dateCol = cursor.getColumnIndexOrThrow(MediaStore.Downloads.DATE_MODIFIED)
                    var count = 0
                    while (cursor.moveToNext() && count < MAX_HISTORY_ITEMS) {
                        val id = cursor.getLong(idCol)
                        val uriStr = ContentUris.withAppendedId(MediaStore.Downloads.EXTERNAL_CONTENT_URI, id).toString()
                        mediaByUri[uriStr] = JSONObject()
                            .put("uri", uriStr)
                            .put("name", cursor.getString(nameCol) ?: "archivo")
                            .put("mime", cursor.getString(mimeCol) ?: "application/octet-stream")
                            .put("size", cursor.getLong(sizeCol))
                            .put("dateMs", cursor.getLong(dateCol) * 1000L)
                            .put("exists", true)
                        count++
                    }
                }
            } catch (_: Exception) {
            }
        }

        val prefs = context.getSharedPreferences(HISTORY_PREFS, Context.MODE_PRIVATE)
        val histArr = try {
            JSONArray(prefs.getString(HISTORY_KEY, "[]") ?: "[]")
        } catch (_: Exception) {
            JSONArray()
        }

        val result = JSONArray()
        val seen = HashSet<String>()
        for (i in 0 until histArr.length()) {
            val obj = histArr.optJSONObject(i) ?: continue
            val uri = obj.optString("uri")
            if (uri.isBlank() || !seen.add(uri)) continue
            val live = mediaByUri[uri]
            val exists = live != null || contentUriExists(context, uri)
            val merged = JSONObject(obj.toString())
            if (live != null) {
                merged.put("name", live.optString("name"))
                merged.put("mime", live.optString("mime"))
                merged.put("size", live.optLong("size"))
            }
            merged.put("exists", exists)
            result.put(merged)
        }
        for ((uri, obj) in mediaByUri) {
            if (result.length() >= MAX_HISTORY_ITEMS) break
            if (seen.add(uri)) result.put(obj)
        }
        return result.toString()
    }
}
