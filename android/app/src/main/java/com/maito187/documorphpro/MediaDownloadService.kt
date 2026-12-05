package com.maito187.documorphpro

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import com.yausername.ffmpeg.FFmpeg
import com.yausername.youtubedl_android.YoutubeDL
import com.yausername.youtubedl_android.YoutubeDLRequest
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean

class MediaDownloadService : Service() {

    companion object {
        const val ACTION_START = "com.maito187.documorphpro.action.START_MEDIA"
        const val ACTION_CANCEL = "com.maito187.documorphpro.action.CANCEL_MEDIA"
        const val EXTRA_REQUEST_ID = "request_id"
        const val EXTRA_URL = "url"
        const val EXTRA_FORMAT = "format"
        const val EXTRA_QUALITY = "quality"

        private const val CHANNEL_ID = "kiroku_media_downloads"
        private const val NOTIF_ID = 4102
        private const val BUNDLED_YTDLP_VERSION = "2026.11.23"
        private const val YTDLP_REFRESH_INTERVAL_MS = 12L * 60L * 60L * 1000L
        private const val MEDIA_PREFS = "documorph_media"
        private const val YDL_PREFS = "youtubedl-android"
        private const val MIN_YTDLP_BYTES = 1_000_000L

        private val ALLOWED_MEDIA_HOSTS = listOf(
            "youtube.com",
            "youtu.be",
            "tiktok.com",
            "instagram.com",
            "facebook.com",
            "fb.watch"
        )
        private val URL_EXTRACT_REGEX = Regex("""https?://[^\s"'<>]+""", RegexOption.IGNORE_CASE)

        private val busy = AtomicBoolean(false)
        private val engineLock = Any()

        @Volatile
        private var activeProcessId: String? = null

        @Volatile
        private var activeRequestId: String? = null

        @Volatile
        private var lastEvent: Pair<String, JSONObject>? = null

        @Volatile
        private var uiListener: ((String, JSONObject) -> Unit)? = null

        fun setUiListener(listener: ((String, JSONObject) -> Unit)?) {
            uiListener = listener
            val snapshot = lastEvent
            if (listener != null && snapshot != null && busy.get()) {
                listener(snapshot.first, snapshot.second)
            }
        }

        fun getActiveStateJson(): String {
            val reqId = activeRequestId
            val evt = lastEvent
            return JSONObject()
                .put("busy", busy.get())
                .put("requestId", reqId ?: "")
                .put("event", evt?.second ?: JSONObject())
                .toString()
        }

        fun requestCancel(context: Context): Boolean {
            val procId = activeProcessId
            val intent = Intent(context, MediaDownloadService::class.java).apply {
                action = ACTION_CANCEL
            }
            context.startService(intent)
            if (!procId.isNullOrBlank()) {
                Thread {
                    try {
                        YoutubeDL.getInstance().destroyProcessById(procId)
                    } catch (_: Exception) {
                    }
                }.start()
                return true
            }
            return busy.get()
        }

        fun emitEvent(requestId: String, payload: JSONObject) {
            lastEvent = requestId to payload
            uiListener?.invoke(requestId, payload)
        }
    }

    private lateinit var notificationManager: NotificationManager

    override fun onCreate() {
        super.onCreate()
        notificationManager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        ensureChannel()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_CANCEL -> {
                val procId = activeProcessId
                if (!procId.isNullOrBlank()) {
                    Thread {
                        try {
                            YoutubeDL.getInstance().destroyProcessById(procId)
                        } catch (_: Exception) {
                        }
                    }.start()
                }
                return START_NOT_STICKY
            }

            ACTION_START -> {
                val requestId = intent.getStringExtra(EXTRA_REQUEST_ID).orEmpty()
                val rawUrl = intent.getStringExtra(EXTRA_URL).orEmpty()
                val format = intent.getStringExtra(EXTRA_FORMAT) ?: "mp4"
                val quality = intent.getIntExtra(EXTRA_QUALITY, 720)
                if (requestId.isBlank()) {
                    stopSelf()
                    return START_NOT_STICKY
                }
                if (!busy.compareAndSet(false, true)) {
                    emitEvent(
                        requestId,
                        JSONObject().put("ok", false).put("error", "Ya hay una descarga en curso en segundo plano.")
                    )
                    return START_NOT_STICKY
                }
                activeRequestId = requestId
                startForegroundWithNotification("Preparando descarga...", -1)
                Thread {
                    runDownloadJob(requestId, rawUrl, format, quality)
                }.start()
            }
        }
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        val procId = activeProcessId
        if (!procId.isNullOrBlank()) {
            try {
                YoutubeDL.getInstance().destroyProcessById(procId)
            } catch (_: Exception) {
            }
        }
        activeProcessId = null
        activeRequestId = null
        busy.set(false)
        super.onDestroy()
    }

    private fun runDownloadJob(requestId: String, rawUrl: String, format: String, quality: Int) {
        var jobDir: File? = null
        val processId = "media-$requestId"
        activeProcessId = processId
        try {
            if (!isNetworkAvailable()) {
                throw IllegalStateException("Sin conexión a Internet. Conéctate a Wi-Fi o datos para descargar videos.")
            }
            StorageUtils.ensureFreeSpace(cacheDir, StorageUtils.MIN_MEDIA_FREE_BYTES, "descargar contenido multimedia")
            val url = extractSupportedMediaUrl(rawUrl)
            require(format == "mp3" || format == "mp4") { "Formato inválido" }

            updateNotificationAndUi(requestId, 0.0, "Preparando motor local...")
            val refreshed = ensureMediaEngineReady(forceRefresh = false)

            jobDir = File(cacheDir, "media-${UUID.randomUUID()}").apply { mkdirs() }
            try {
                executeMediaJob(requestId, processId, url, format, quality, jobDir)
            } catch (firstError: Exception) {
                if (isCanceledError(firstError)) throw firstError
                if (!refreshed && refreshYtdlpBestEffort(force = true)) {
                    jobDir.listFiles()?.forEach { it.deleteRecursively() }
                    updateNotificationAndUi(requestId, 0.0, "Reintentando con motor actualizado...")
                    executeMediaJob(requestId, processId, url, format, quality, jobDir)
                } else {
                    throw firstError
                }
            }

            updateNotificationAndUi(requestId, 99.0, "Guardando en Descargas...")
            val (output, mimeType) = findOutputMediaFile(jobDir, format)
            val saved = StorageUtils.writeStreamToDownloads(
                context = applicationContext,
                filename = output.name,
                mimeType = mimeType,
                tool = "media-$format",
                minFreeBytes = StorageUtils.MIN_MEDIA_FREE_BYTES
            ) { out ->
                output.inputStream().use { it.copyTo(out) }
            }

            showResultNotification("Descarga completada", saved.name, success = true)
            emitEvent(
                requestId,
                JSONObject()
                    .put("ok", true)
                    .put("location", saved.location)
                    .put("uri", saved.uriString)
                    .put("name", saved.name)
                    .put("mime", saved.mimeType)
                    .put("size", saved.sizeBytes)
            )
        } catch (e: Exception) {
            val friendly = formatMediaError(e)
            val canceled = isCanceledError(e)
            if (!canceled) {
                showResultNotification("Descarga interrumpida", friendly, success = false)
            } else {
                notificationManager.cancel(NOTIF_ID + 1)
            }
            emitEvent(
                requestId,
                JSONObject()
                    .put("ok", false)
                    .put("canceled", canceled)
                    .put("error", friendly)
            )
        } finally {
            activeProcessId = null
            activeRequestId = null
            jobDir?.deleteRecursively()
            busy.set(false)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_REMOVE)
            } else {
                @Suppress("DEPRECATION")
                stopForeground(true)
            }
            stopSelf()
        }
    }

    private fun updateNotificationAndUi(requestId: String, progress: Double, stage: String) {
        val pct = if (progress >= 0) progress.toInt().coerceIn(0, 100) else -1
        notificationManager.notify(NOTIF_ID, buildProgressNotification(stage, pct))
        emitEvent(
            requestId,
            JSONObject().put("progress", progress).put("stage", stage)
        )
    }

    private fun startForegroundWithNotification(stage: String, pct: Int) {
        val notif = buildProgressNotification(stage, pct)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        } else {
            startForeground(NOTIF_ID, notif)
        }
    }

    private fun ensureChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "Descargas multimedia",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Progreso de descargas de video y música en segundo plano"
            }
            notificationManager.createNotificationChannel(channel)
        }
    }

    private fun buildProgressNotification(stage: String, pct: Int): Notification {
        val openIntent = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP
            },
            PendingIntent.FLAG_IMMUTABLE
        )
        val cancelIntent = PendingIntent.getService(
            this,
            1,
            Intent(this, MediaDownloadService::class.java).apply { action = ACTION_CANCEL },
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setContentTitle("Kiroku · Descarga multimedia")
            .setContentText(if (pct >= 0) "$stage ($pct%)" else stage)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setProgress(100, pct.coerceAtLeast(0), pct < 0)
            .setContentIntent(openIntent)
            .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Cancelar", cancelIntent)
            .build()
    }

    private fun showResultNotification(title: String, body: String, success: Boolean) {
        val openIntent = PendingIntent.getActivity(
            this,
            2,
            Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP
            },
            PendingIntent.FLAG_IMMUTABLE
        )
        val notif = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(
                if (success) android.R.drawable.stat_sys_download_done
                else android.R.drawable.stat_notify_error
            )
            .setContentTitle(title)
            .setContentText(body)
            .setAutoCancel(true)
            .setContentIntent(openIntent)
            .build()
        notificationManager.notify(NOTIF_ID + 1, notif)
    }

    private fun isNetworkAvailable(): Boolean {
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return true
        val network = cm.activeNetwork ?: return false
        val caps = cm.getNetworkCapabilities(network) ?: return false
        return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
    }

    private fun extractSupportedMediaUrl(rawInput: String): String {
        val candidate = URL_EXTRACT_REGEX.find(rawInput)?.value
            ?.trimEnd('.', ',', ';', ':', '!', '?', ')', ']', '"', '\'')
            ?: rawInput.trim()
        val normalized = if (candidate.startsWith("http://", ignoreCase = true)) {
            "https://" + candidate.substring(7)
        } else {
            candidate
        }
        val uri = Uri.parse(normalized)
        val host = uri.host?.lowercase().orEmpty()
        val allowedHost = ALLOWED_MEDIA_HOSTS.any { host == it || host.endsWith(".$it") }
        require(uri.scheme == "https" && allowedHost && uri.userInfo == null) {
            "Usa un enlace HTTPS de YouTube, TikTok, Instagram o Facebook."
        }
        return normalized
    }

    private fun ensureMediaEngineReady(forceRefresh: Boolean): Boolean {
        synchronized(engineLock) {
            YoutubeDL.getInstance().init(applicationContext)
            FFmpeg.getInstance().init(applicationContext)
            seedBundledYtdlpIfOutdated()
            return refreshYtdlpBestEffort(forceRefresh)
        }
    }

    private fun ytdlpBinaryFile(): File =
        File(File(noBackupFilesDir, "youtubedl-android/yt-dlp"), "yt-dlp")

    private fun seedBundledYtdlpIfOutdated() {
        val target = ytdlpBinaryFile()
        val mediaPrefs = getSharedPreferences(MEDIA_PREFS, Context.MODE_PRIVATE)
        val ydlPrefs = getSharedPreferences(YDL_PREFS, Context.MODE_PRIVATE)
        val currentVersion = ydlPrefs.getString("dlpVersion", null).orEmpty()
        val seededVersion = mediaPrefs.getString("seeded_ytdlp_version", null).orEmpty()
        val needsSeed = !target.exists() ||
            target.length() < MIN_YTDLP_BYTES ||
            !isVersionAtLeast(currentVersion, BUNDLED_YTDLP_VERSION) ||
            seededVersion != BUNDLED_YTDLP_VERSION

        if (!needsSeed) return

        target.parentFile?.mkdirs()
        val temp = File.createTempFile("ytdlp-seed-", ".tmp", cacheDir)
        try {
            resources.openRawResource(R.raw.ytdlp).use { input ->
                FileOutputStream(temp).use { output -> input.copyTo(output) }
            }
            if (temp.length() >= MIN_YTDLP_BYTES) {
                if (target.exists()) target.delete()
                if (!temp.renameTo(target)) {
                    temp.inputStream().use { input ->
                        FileOutputStream(target).use { output -> input.copyTo(output) }
                    }
                }
                ydlPrefs.edit().putString("dlpVersion", BUNDLED_YTDLP_VERSION).apply()
                mediaPrefs.edit().putString("seeded_ytdlp_version", BUNDLED_YTDLP_VERSION).apply()
            }
        } finally {
            temp.delete()
        }
    }

    private fun refreshYtdlpBestEffort(force: Boolean): Boolean {
        val mediaPrefs = getSharedPreferences(MEDIA_PREFS, Context.MODE_PRIVATE)
        val ydlPrefs = getSharedPreferences(YDL_PREFS, Context.MODE_PRIVATE)
        val now = System.currentTimeMillis()
        val lastCheck = mediaPrefs.getLong("last_ytdlp_check_ms", 0L)
        if (!force && now - lastCheck < YTDLP_REFRESH_INTERVAL_MS) return false

        return try {
            mediaPrefs.edit().putLong("last_ytdlp_check_ms", now).apply()
            val remoteTag = fetchLatestReleaseTag("https://github.com/yt-dlp/yt-dlp/releases/latest")
                ?: return false
            val currentVersion = ydlPrefs.getString("dlpVersion", null).orEmpty()
            if (isVersionAtLeast(currentVersion, remoteTag)) return false

            val temp = File.createTempFile("ytdlp-upd-", ".tmp", cacheDir)
            var conn: HttpURLConnection? = null
            try {
                conn = openFollowedHttpStream(
                    "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp",
                    connectTimeoutMs = 10_000,
                    readTimeoutMs = 30_000
                )
                conn.inputStream.use { input ->
                    FileOutputStream(temp).use { output -> input.copyTo(output) }
                }
                if (temp.length() < MIN_YTDLP_BYTES || !containsZipHeader(temp)) return false

                val target = ytdlpBinaryFile()
                target.parentFile?.mkdirs()
                if (target.exists()) target.delete()
                if (!temp.renameTo(target)) {
                    temp.inputStream().use { input ->
                        FileOutputStream(target).use { output -> input.copyTo(output) }
                    }
                }
                ydlPrefs.edit().putString("dlpVersion", remoteTag).apply()
                true
            } finally {
                conn?.disconnect()
                temp.delete()
            }
        } catch (_: Exception) {
            false
        }
    }

    private fun fetchLatestReleaseTag(latestUrl: String): String? {
        for (method in listOf("HEAD", "GET")) {
            var conn: HttpURLConnection? = null
            try {
                conn = (URL(latestUrl).openConnection() as HttpURLConnection).apply {
                    instanceFollowRedirects = false
                    requestMethod = method
                    connectTimeout = 6_000
                    readTimeout = 6_000
                    setRequestProperty("User-Agent", "Kiroku-Android")
                }
                val location = conn.getHeaderField("Location").orEmpty()
                val tag = Regex("""/tag/([^/?#]+)""").find(location)?.groupValues?.getOrNull(1)
                if (!tag.isNullOrBlank()) return tag
            } catch (_: Exception) {
            } finally {
                conn?.disconnect()
            }
        }
        return null
    }

    private fun openFollowedHttpStream(rawUrl: String, connectTimeoutMs: Int, readTimeoutMs: Int): HttpURLConnection {
        var currentUrl = rawUrl
        for (hop in 0..6) {
            val conn = (URL(currentUrl).openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = false
                connectTimeout = connectTimeoutMs
                readTimeout = readTimeoutMs
                setRequestProperty("User-Agent", "Kiroku-Android")
            }
            val code = conn.responseCode
            if (code in listOf(301, 302, 303, 307, 308)) {
                val next = conn.getHeaderField("Location")
                conn.disconnect()
                if (next.isNullOrBlank()) throw IllegalStateException("Redirección vacía ($code)")
                currentUrl = URL(URL(currentUrl), next).toString()
                continue
            }
            if (code !in 200..299) {
                conn.disconnect()
                throw IllegalStateException("HTTP $code")
            }
            return conn
        }
        throw IllegalStateException("Demasiadas redirecciones")
    }

    private fun containsZipHeader(file: File): Boolean {
        val header = ByteArray(256)
        val count = file.inputStream().use { it.read(header) }
        if (count < 32) return false
        for (i in 0 until count - 3) {
            if (header[i] == 0x50.toByte() && header[i + 1] == 0x4B.toByte() &&
                header[i + 2] == 0x03.toByte() && header[i + 3] == 0x04.toByte()
            ) {
                return true
            }
        }
        return false
    }

    private fun isVersionAtLeast(current: String, target: String): Boolean {
        val currentParts = Regex("""\d+""").findAll(current).mapNotNull { it.value.toIntOrNull() }.toList()
        val targetParts = Regex("""\d+""").findAll(target).mapNotNull { it.value.toIntOrNull() }.toList()
        if (currentParts.isEmpty() || targetParts.isEmpty()) return false
        val maxLen = maxOf(currentParts.size, targetParts.size)
        for (i in 0 until maxLen) {
            val a = currentParts.getOrElse(i) { 0 }
            val b = targetParts.getOrElse(i) { 0 }
            if (a != b) return a > b
        }
        return true
    }

    private fun buildMediaRequest(url: String, format: String, quality: Int, jobDir: File): YoutubeDLRequest {
        val request = YoutubeDLRequest(url)
        request.addOption("--no-playlist")
        request.addOption("--no-mtime")
        request.addOption("--no-part")
        request.addOption("--socket-timeout", "30")
        request.addOption("--retries", "3")
        request.addOption("--fragment-retries", "3")
        request.addOption("--max-filesize", "500M")
        request.addOption("--restrict-filenames")
        request.addOption("-o", File(jobDir, "%(title).80s-%(id)s.%(ext)s").absolutePath)
        if (format == "mp3") {
            request.addOption("-f", "ba/b")
            request.addOption("-x")
            request.addOption("--audio-format", "mp3")
            request.addOption("--audio-quality", "192K")
            request.addOption("--prefer-ffmpeg")
            request.addOption("--embed-metadata")
        } else {
            val height = quality.coerceIn(360, 1080)
            request.addOption("-S", "vcodec:h264,acodec:aac,ext:mp4:m4a")
            request.addOption("-f", "bv*[height<=$height]+ba/b[height<=$height]/bv*+ba/b")
            request.addOption("--merge-output-format", "mp4")
        }
        return request
    }

    private fun executeMediaJob(
        requestId: String,
        processId: String,
        url: String,
        format: String,
        quality: Int,
        jobDir: File
    ) {
        val request = buildMediaRequest(url, format, quality, jobDir)
        YoutubeDL.getInstance().execute(request, processId) { progress, _, _ ->
            val pct = progress.toDouble()
            val stage = when {
                pct < 0.0 -> "Analizando enlace..."
                pct >= 99.5 -> if (format == "mp3") "Convirtiendo a MP3..." else "Empaquetando MP4..."
                else -> "Descargando en el teléfono"
            }
            updateNotificationAndUi(requestId, pct, stage)
        }
    }

    private fun findOutputMediaFile(jobDir: File, format: String): Pair<File, String> {
        val candidates = jobDir.listFiles()
            ?.filter {
                it.isFile && it.length() > 0 &&
                    it.extension.lowercase() !in setOf("part", "ytdl", "tmp", "log")
            }
            ?.sortedByDescending { it.length() }
            .orEmpty()
        val mimeOrder = if (format == "mp3") {
            listOf("mp3" to "audio/mpeg", "m4a" to "audio/mp4", "aac" to "audio/aac", "opus" to "audio/webm")
        } else {
            listOf("mp4" to "video/mp4", "mkv" to "video/x-matroska", "webm" to "video/webm")
        }
        for ((ext, mime) in mimeOrder) {
            val match = candidates.firstOrNull { it.extension.equals(ext, ignoreCase = true) }
            if (match != null) return match to mime
        }
        error("No se generó un archivo compatible.")
    }

    private fun isCanceledError(error: Throwable): Boolean {
        var cur: Throwable? = error
        while (cur != null) {
            if (cur is YoutubeDL.CanceledException || cur is InterruptedException) return true
            cur = cur.cause
        }
        return false
    }

    private fun formatMediaError(error: Throwable): String {
        if (isCanceledError(error)) return "Descarga cancelada."
        if (error is IllegalArgumentException || error is IllegalStateException) {
            if (!error.message.isNullOrBlank()) return error.message!!
        }
        val raw = error.message.orEmpty()
        val lower = raw.lowercase()
        return when {
            listOf("private video", "login required", "sign in", "log in", "login_required", "private post")
                .any { it in lower } ->
                "El video es privado o requiere iniciar sesión."
            listOf("confirm you're not a bot", "confirm you’re not a bot", "ip address is blocked", "http error 429")
                .any { it in lower } ->
                "La plataforma bloqueó temporalmente esta conexión. Inténtalo más tarde."
            listOf("video unavailable", "video is unavailable", "not available", "unable to extract webpage video data")
                .any { it in lower } ->
                "Este video no está disponible o requiere acceso restringido."
            listOf("timed out", "unable to resolve", "network is unreachable", "failed to connect", "connection")
                .any { it in lower } ->
                "Conexión de red inestable o sin Internet durante la descarga."
            else -> {
                val tail = raw.lineSequence().lastOrNull { it.isNotBlank() }?.take(180).orEmpty()
                if (tail.isNotBlank()) "No se pudo descargar: $tail" else "No se pudo descargar el video."
            }
        }
    }
}
