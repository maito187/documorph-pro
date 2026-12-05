package com.maito187.documorphpro

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.MediaStore
import android.provider.Settings
import android.util.Base64
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.JsPromptResult
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.EditText
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.FileProvider
import androidx.webkit.WebViewAssetLoader
import com.yausername.ffmpeg.FFmpeg
import com.yausername.youtubedl_android.YoutubeDL
import com.yausername.youtubedl_android.YoutubeDLRequest
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.File
import java.io.FileOutputStream
import java.io.OutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean

class MainActivity : AppCompatActivity() {

    companion object {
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
    }

    private lateinit var webView: WebView
    private val mediaBusy = AtomicBoolean(false)
    private val apkUpdateBusy = AtomicBoolean(false)
    private val mediaEngineLock = Any()
    private var pendingApkUpdateFile: File? = null

    private val unknownSourcesLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) {
        val apkFile = pendingApkUpdateFile ?: return@registerForActivityResult
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || packageManager.canRequestPackageInstalls()) {
            pendingApkUpdateFile = null
            launchApkInstallIntent(apkFile)
        } else {
            deliverUpdateCallback(
                JSONObject().put("ok", false).put("error", "Permiso para instalar APKs desactivado en Ajustes.")
            )
        }
    }

    @Volatile
    private var activeMediaProcessId: String? = null
    private var pendingExport: File? = null
    private val exportLauncher = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val file = pendingExport
        pendingExport = null
        val uri = result.data?.data
        if (file != null) {
            if (result.resultCode == Activity.RESULT_OK && uri != null) {
                Thread {
                    try {
                        contentResolver.openOutputStream(uri)?.use { output -> file.inputStream().use { it.copyTo(output) } }
                            ?: error("No se pudo abrir el destino")
                        runOnUiThread { Toast.makeText(this, "Archivo guardado", Toast.LENGTH_LONG).show() }
                    } catch (e: Exception) {
                        runOnUiThread { Toast.makeText(this, "Error al guardar: ${e.message}", Toast.LENGTH_LONG).show() }
                    } finally { file.delete() }
                }.start()
            } else { file.delete() }
        }
    }
    private var filePathCallback: ValueCallback<Array<Uri>>? = null

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val callback = filePathCallback
        filePathCallback = null
        if (callback == null) return@registerForActivityResult

        if (result.resultCode != Activity.RESULT_OK || result.data == null) {
            callback.onReceiveValue(null)
            return@registerForActivityResult
        }

        val data = result.data!!
        val uris = mutableListOf<Uri>()
        val clipData = data.clipData
        if (clipData != null) {
            for (i in 0 until clipData.itemCount) {
                clipData.getItemAt(i).uri?.let { uris.add(it) }
            }
        } else {
            data.data?.let { uris.add(it) }
        }
        callback.onReceiveValue(if (uris.isEmpty()) null else uris.toTypedArray())
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        webView = WebView(this)
        webView.setBackgroundColor(Color.parseColor("#080912"))
        webView.overScrollMode = View.OVER_SCROLL_NEVER
        setContentView(webView)

        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = true
            useWideViewPort = true
            loadWithOverviewMode = true
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            builtInZoomControls = false
            displayZoomControls = false
        }

        webView.addJavascriptInterface(AndroidBridge(), "AndroidBridge")

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest
            ): WebResourceResponse? {
                return assetLoader.shouldInterceptRequest(request.url)
                    ?: if (request.url.host != "api.github.com") {
                        WebResourceResponse("text/plain", "UTF-8", 403, "Blocked", emptyMap(), ByteArrayInputStream(ByteArray(0)))
                    } else null
            }

            override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest
            ): Boolean {
                if (request.url.scheme == "https" && request.url.host == "appassets.androidplatform.net") return false
                if (request.isForMainFrame && request.url.scheme == "https") {
                    try { startActivity(Intent(Intent.ACTION_VIEW, request.url)) } catch (_: Exception) { }
                }
                return true
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onJsPrompt(view: WebView?, url: String?, message: String?, defaultValue: String?, result: JsPromptResult): Boolean {
                val input = EditText(this@MainActivity).apply { setText(defaultValue.orEmpty()) }
                AlertDialog.Builder(this@MainActivity).setMessage(message).setView(input)
                    .setPositiveButton("Aceptar") { _, _ -> result.confirm(input.text.toString()) }
                    .setNegativeButton("Cancelar") { _, _ -> result.cancel() }
                    .setOnCancelListener { result.cancel() }.show()
                return true
            }

            override fun onShowFileChooser(
                webView: WebView?,
                callback: ValueCallback<Array<Uri>>?,
                params: FileChooserParams?
            ): Boolean {
                filePathCallback?.onReceiveValue(null)
                filePathCallback = callback
                val intent = buildFileChooserIntent(params)

                return try {
                    fileChooserLauncher.launch(Intent.createChooser(intent, "Seleccionar archivo"))
                    true
                } catch (e: Exception) {
                    filePathCallback = null
                    false
                }
            }
        }

        webView.setDownloadListener { url, _, contentDisposition, mimeType, _ ->
            if (url.startsWith("http://") || url.startsWith("https://")) {
                val guess = URLUtil.guessFileName(url, contentDisposition, mimeType)
                Toast.makeText(this, "Abriendo descarga: $guess", Toast.LENGTH_SHORT).show()
                startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
            }
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                webView.evaluateJavascript("window.handleAndroidBack && window.handleAndroidBack()") { result ->
                    if (result == "true") {
                        return@evaluateJavascript
                    }
                    if (webView.canGoBack()) {
                        webView.goBack()
                    } else {
                        isEnabled = false
                        onBackPressedDispatcher.onBackPressed()
                    }
                }
            }
        })

        webView.loadUrl("https://appassets.androidplatform.net/assets/www/index.html")
    }

    private fun buildFileChooserIntent(params: WebChromeClient.FileChooserParams?): Intent {
        val acceptTypes = params?.acceptTypes?.filter { it.isNotBlank() }.orEmpty()
        val allowMultiple = params?.mode == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE
        return Intent(Intent.ACTION_GET_CONTENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "*/*"
            if (acceptTypes.isNotEmpty()) {
                val mimes = acceptTypes.map { ext ->
                    when {
                        ext.contains("/") -> ext
                        ext.equals(".pdf", true) -> "application/pdf"
                        else -> "image/*"
                    }
                }.distinct().toTypedArray()
                putExtra(Intent.EXTRA_MIME_TYPES, mimes)
            }
            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, allowMultiple)
        }
    }

    private fun sha256Hex(file: File): String {
        val md = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { stream ->
            val buf = ByteArray(64 * 1024)
            while (true) {
                val count = stream.read(buf)
                if (count <= 0) break
                md.update(buf, 0, count)
            }
        }
        return md.digest().joinToString("") { "%02x".format(it) }
    }

    private fun sanitizeFileName(name: String): String {
        val clean = name.replace(Regex("[\\\\/*?:\"<>|\\x00-\\x1f]"), "_").trim()
        return clean.ifEmpty { "documorph_resultado.pdf" }.take(120)
    }

    private fun decodeBase64Payload(raw: String): ByteArray {
        val idx = raw.indexOf(',')
        val clean = if (idx >= 0) raw.substring(idx + 1) else raw
        return Base64.decode(clean, Base64.DEFAULT)
    }

    private data class SavedDownload(
        val location: String,
        val uriString: String,
        val name: String,
        val mimeType: String
    )

    private fun saveStreamToDownloads(
        filename: String,
        mimeType: String,
        writer: (OutputStream) -> Unit
    ): SavedDownload {
        val safeName = sanitizeFileName(filename)
        val resolvedMime = mimeType.ifBlank { "application/octet-stream" }
        val savedUri: String

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val values = ContentValues().apply {
                put(MediaStore.Downloads.DISPLAY_NAME, safeName)
                put(MediaStore.Downloads.MIME_TYPE, resolvedMime)
                put(
                    MediaStore.Downloads.RELATIVE_PATH,
                    Environment.DIRECTORY_DOWNLOADS + "/DocuMorphPro"
                )
                put(MediaStore.Downloads.IS_PENDING, 1)
            }
            val uri = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                ?: throw IllegalStateException("No se pudo crear el archivo en Descargas.")
            try {
                contentResolver.openOutputStream(uri)?.use { writer(it) }
                    ?: throw IllegalStateException("No se pudo escribir en Descargas.")
                values.clear()
                values.put(MediaStore.Downloads.IS_PENDING, 0)
                contentResolver.update(uri, values, null, null)
                savedUri = uri.toString()
            } catch (e: Exception) {
                contentResolver.delete(uri, null, null)
                throw e
            }
        } else {
            check(pendingExport == null) { "Termina de guardar el archivo anterior." }
            val file = File.createTempFile("export-", ".tmp", cacheDir)
            try { FileOutputStream(file).use { writer(it) } } catch (e: Exception) { file.delete(); throw e }
            pendingExport = file
            runOnUiThread {
                try {
                    exportLauncher.launch(Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = resolvedMime
                        putExtra(Intent.EXTRA_TITLE, safeName)
                    })
                } catch (e: Exception) {
                    pendingExport = null
                    file.delete()
                    Toast.makeText(this, "No se pudo abrir el selector de destino", Toast.LENGTH_LONG).show()
                }
            }
            return SavedDownload("Selecciona dónde guardar el archivo", "", safeName, resolvedMime)
        }

        runOnUiThread {
            Toast.makeText(
                this@MainActivity,
                "Guardado en Descargas/DocuMorphPro/$safeName",
                Toast.LENGTH_LONG
            ).show()
        }
        return SavedDownload("Descargas/DocuMorphPro/$safeName", savedUri, safeName, resolvedMime)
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
        synchronized(mediaEngineLock) {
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
            try {
                val conn = openFollowedHttpStream(
                    "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp",
                    connectTimeoutMs = 10_000,
                    readTimeoutMs = 30_000
                )
                conn.inputStream.use { input ->
                    FileOutputStream(temp).use { output -> input.copyTo(output) }
                }
                conn.disconnect()
                if (temp.length() < MIN_YTDLP_BYTES || !isValidYtdlpBinary(temp)) return false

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
                    setRequestProperty("User-Agent", "DocuMorphPro-Android/${getAppVersionSafe()}")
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

    private fun openFollowedHttpStream(
        rawUrl: String,
        connectTimeoutMs: Int,
        readTimeoutMs: Int
    ): HttpURLConnection {
        var currentUrl = rawUrl
        val userAgent = "DocuMorphPro-Android/${getAppVersionSafe()}"
        for (hop in 0..6) {
            val conn = (URL(currentUrl).openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = false
                connectTimeout = connectTimeoutMs
                readTimeout = readTimeoutMs
                setRequestProperty("User-Agent", userAgent)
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
                throw IllegalStateException("GitHub respondió HTTP $code")
            }
            return conn
        }
        throw IllegalStateException("Demasiadas redirecciones al descargar")
    }

    private fun deliverUpdateCallback(payload: JSONObject) {
        val payloadJson = JSONObject.quote(payload.toString())
        runOnUiThread {
            if (isDestroyed || isFinishing) return@runOnUiThread
            webView.evaluateJavascript(
                "window.__androidUpdateResolve && window.__androidUpdateResolve($payloadJson);",
                null
            )
        }
    }

    private fun launchApkInstallIntent(apkFile: File) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !packageManager.canRequestPackageInstalls()) {
            pendingApkUpdateFile = apkFile
            runOnUiThread {
                Toast.makeText(
                    this@MainActivity,
                    "Activa 'Permitir desde esta fuente' para DocuMorph Pro y regresa",
                    Toast.LENGTH_LONG
                ).show()
                deliverUpdateCallback(
                    JSONObject().put("progress", 100.0).put("stage", "Esperando permiso de instalación...")
                )
                try {
                    unknownSourcesLauncher.launch(
                        Intent(
                            Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                            Uri.parse("package:$packageName")
                        )
                    )
                } catch (_: Exception) {
                    pendingApkUpdateFile = null
                    deliverUpdateCallback(
                        JSONObject().put("ok", false).put("error", "No se pudo abrir Ajustes para permitir la instalación.")
                    )
                }
            }
            return
        }

        val uri = FileProvider.getUriForFile(
            this@MainActivity,
            "${packageName}.fileprovider",
            apkFile
        )
        runOnUiThread {
            try {
                deliverUpdateCallback(JSONObject().put("ok", true))
                val installIntent = Intent(Intent.ACTION_VIEW).apply {
                    setDataAndType(uri, "application/vnd.android.package-archive")
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                startActivity(installIntent)
            } catch (e: Exception) {
                deliverUpdateCallback(
                    JSONObject().put("ok", false).put("error", "No se pudo abrir el instalador: ${e.message}")
                )
            }
        }
    }

    private fun isValidYtdlpBinary(file: File): Boolean {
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

    private fun getAppVersionSafe(): String = try {
        packageManager.getPackageInfo(packageName, 0).versionName ?: "2.0.4"
    } catch (_: Exception) {
        "2.0.4"
    }

    private fun buildMediaRequest(
        url: String,
        format: String,
        quality: Int,
        jobDir: File
    ): YoutubeDLRequest {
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
                pct >= 99.5 -> if (format == "mp3") "Convirtiendo a MP3..." else "Empaquetando video MP4..."
                else -> "Descargando en el teléfono"
            }
            deliverBridgeCallback(
                requestId,
                JSONObject().put("progress", pct).put("stage", stage)
            )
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
        if (error is IllegalArgumentException && !error.message.isNullOrBlank()) {
            return error.message!!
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
                "Este video no está disponible o la plataforma cambió su formato."
            listOf("timed out", "unable to resolve", "network is unreachable", "failed to connect", "connection")
                .any { it in lower } ->
                "Comprueba tu conexión a Internet e inténtalo de nuevo."
            else -> {
                val tail = raw.lineSequence().lastOrNull { it.isNotBlank() }?.take(200).orEmpty()
                if (tail.isNotBlank()) "No se pudo descargar: $tail" else "No se pudo descargar el video."
            }
        }
    }

    private fun deliverBridgeCallback(requestId: String, payload: JSONObject) {
        val idJson = JSONObject.quote(requestId)
        val payloadJson = JSONObject.quote(payload.toString())
        runOnUiThread {
            if (isDestroyed || isFinishing) return@runOnUiThread
            webView.evaluateJavascript(
                "window.__androidBridgeResolve && window.__androidBridgeResolve($idJson, $payloadJson);",
                null
            )
        }
    }

    inner class AndroidBridge {
        @JavascriptInterface
        fun getAppVersion(): String = getAppVersionSafe()

        @JavascriptInterface
        fun checkLatestRelease(): String {
            return try {
                val tag = fetchLatestReleaseTag("https://github.com/maito187/documorph-pro/releases/latest")
                    ?: return JSONObject().put("ok", false).toString()
                JSONObject()
                    .put("ok", true)
                    .put("tag_name", tag)
                    .put("releaseUrl", "https://github.com/maito187/documorph-pro/releases/tag/$tag")
                    .put("apkUrl", "https://github.com/maito187/documorph-pro/releases/download/$tag/DocuMorphPro-Android.apk")
                    .toString()
            } catch (_: Exception) {
                JSONObject().put("ok", false).toString()
            }
        }

        @JavascriptInterface
        fun downloadAndInstallApk(apkUrl: String, expectedSha256: String) {
            if (!apkUrl.startsWith("https://github.com/maito187/documorph-pro/releases/download/") ||
                !apkUrl.lowercase().endsWith(".apk")
            ) {
                deliverUpdateCallback(
                    JSONObject().put("ok", false).put("error", "URL de actualización no autorizada")
                )
                return
            }
            if (!apkUpdateBusy.compareAndSet(false, true)) {
                deliverUpdateCallback(
                    JSONObject().put("ok", false).put("error", "Ya se está descargando la actualización.")
                )
                return
            }

            deliverUpdateCallback(JSONObject().put("progress", 0.0).put("stage", "Conectando con GitHub..."))

            Thread {
                var conn: HttpURLConnection? = null
                try {
                    val sharedDir = File(cacheDir, "shared")
                    sharedDir.mkdirs()
                    val apkFile = File(sharedDir, "DocuMorphPro-Update.apk")
                    if (apkFile.exists()) apkFile.delete()

                    conn = openFollowedHttpStream(apkUrl, connectTimeoutMs = 15_000, readTimeoutMs = 120_000)
                    val totalBytes = conn.contentLengthLong
                    var downloaded = 0L
                    var lastReportedPct = -1
                    val buffer = ByteArray(64 * 1024)

                    conn.inputStream.use { input ->
                        FileOutputStream(apkFile).use { output ->
                            while (true) {
                                val read = input.read(buffer)
                                if (read < 0) break
                                output.write(buffer, 0, read)
                                downloaded += read
                                val pct = if (totalBytes > 0) ((downloaded * 100.0) / totalBytes).toInt().coerceIn(0, 99) else -1
                                if (pct != lastReportedPct && (pct < 0 || pct % 4 == 0)) {
                                    lastReportedPct = pct
                                    val label = if (pct >= 0) "Descargando APK ($pct%)" else "Descargando APK (${downloaded / (1024 * 1024)} MB)"
                                    deliverUpdateCallback(JSONObject().put("progress", pct.toDouble()).put("stage", label))
                                }
                            }
                        }
                    }

                    if (apkFile.length() < 10_000_000L || !isValidYtdlpBinary(apkFile)) {
                        apkFile.delete()
                        throw IllegalStateException("El archivo APK descargado está incompleto o dañado.")
                    }

                    val expected = expectedSha256.trim().removePrefix("sha256:").lowercase()
                    if (expected.length == 64 && sha256Hex(apkFile) != expected) {
                        apkFile.delete()
                        throw SecurityException("Verificación SHA-256 fallida")
                    }

                    deliverUpdateCallback(JSONObject().put("progress", 100.0).put("stage", "Abriendo instalador..."))
                    launchApkInstallIntent(apkFile)
                } catch (e: Exception) {
                    val msg = "No se pudo actualizar el APK: ${e.message ?: "Error de descarga"}"
                    deliverUpdateCallback(JSONObject().put("ok", false).put("error", msg))
                    runOnUiThread {
                        Toast.makeText(this@MainActivity, msg, Toast.LENGTH_LONG).show()
                    }
                } finally {
                    conn?.disconnect()
                    apkUpdateBusy.set(false)
                }
            }.start()
        }

        @JavascriptInterface
        fun cancelMediaDownload(): Boolean {
            val processId = activeMediaProcessId ?: return false
            Thread {
                try {
                    YoutubeDL.getInstance().destroyProcessById(processId)
                } catch (_: Exception) {
                }
            }.start()
            return true
        }

        @JavascriptInterface
        fun downloadMedia(requestId: String, rawUrl: String, format: String, quality: Int) {
            if (!mediaBusy.compareAndSet(false, true)) {
                deliverBridgeCallback(
                    requestId,
                    JSONObject().put("ok", false).put("error", "Ya hay una descarga en curso.")
                )
                return
            }
            Thread {
                var jobDir: File? = null
                val processId = "media-$requestId"
                activeMediaProcessId = processId
                try {
                    val url = extractSupportedMediaUrl(rawUrl)
                    require(format == "mp3" || format == "mp4") { "Formato inválido" }

                    deliverBridgeCallback(
                        requestId,
                        JSONObject().put("progress", 0.0).put("stage", "Preparando motor de video")
                    )
                    val refreshed = ensureMediaEngineReady(forceRefresh = false)

                    jobDir = File(cacheDir, "media-${UUID.randomUUID()}").apply { mkdirs() }
                    runOnUiThread { if (!isDestroyed && !isFinishing) webView.keepScreenOn = true }

                    try {
                        executeMediaJob(requestId, processId, url, format, quality, jobDir)
                    } catch (firstError: Exception) {
                        if (isCanceledError(firstError)) throw firstError
                        if (!refreshed && refreshYtdlpBestEffort(force = true)) {
                            jobDir.listFiles()?.forEach { it.deleteRecursively() }
                            deliverBridgeCallback(
                                requestId,
                                JSONObject().put("progress", 0.0).put("stage", "Reintentando con motor actualizado")
                            )
                            executeMediaJob(requestId, processId, url, format, quality, jobDir)
                        } else {
                            throw firstError
                        }
                    }

                    val (output, mimeType) = findOutputMediaFile(jobDir, format)
                    val saved = saveStreamToDownloads(output.name, mimeType) { out ->
                        output.inputStream().use { it.copyTo(out) }
                    }
                    deliverBridgeCallback(
                        requestId,
                        JSONObject()
                            .put("ok", true)
                            .put("location", saved.location)
                            .put("uri", saved.uriString)
                            .put("name", saved.name)
                            .put("mime", saved.mimeType)
                    )
                } catch (e: Exception) {
                    deliverBridgeCallback(
                        requestId,
                        JSONObject().put("ok", false).put("error", formatMediaError(e))
                    )
                } finally {
                    activeMediaProcessId = null
                    jobDir?.deleteRecursively()
                    mediaBusy.set(false)
                    runOnUiThread { if (!isDestroyed && !isFinishing) webView.keepScreenOn = false }
                }
            }.start()
        }

        @JavascriptInterface
        fun openExternalUrl(url: String) {
            runOnUiThread {
                try {
                    if (Uri.parse(url).scheme == "https") startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                } catch (_: Exception) {
                    Toast.makeText(this@MainActivity, "No se pudo abrir el enlace", Toast.LENGTH_SHORT).show()
                }
            }
        }

        @JavascriptInterface
        fun saveBase64File(filename: String, mimeType: String, base64Data: String): String {
            return try {
                val bytes = decodeBase64Payload(base64Data)
                val saved = saveStreamToDownloads(filename, mimeType) { it.write(bytes) }
                JSONObject()
                    .put("ok", true)
                    .put("location", saved.location)
                    .put("uri", saved.uriString)
                    .put("name", saved.name)
                    .put("mime", saved.mimeType)
                    .toString()
            } catch (e: Exception) {
                JSONObject().put("ok", false).put("error", e.message ?: "Error al guardar").toString()
            }
        }

        @JavascriptInterface
        fun openContentUri(uriString: String, mimeType: String): Boolean {
            if (uriString.isBlank()) return false
            val uri = Uri.parse(uriString)
            if (uri.scheme != "content") return false
            runOnUiThread {
                try {
                    val intent = Intent(Intent.ACTION_VIEW).apply {
                        setDataAndType(uri, mimeType.ifBlank { contentResolver.getType(uri) ?: "*/*" })
                        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                    startActivity(Intent.createChooser(intent, "Abrir archivo"))
                } catch (_: Exception) {
                    Toast.makeText(this@MainActivity, "No hay una app para abrir este archivo", Toast.LENGTH_SHORT).show()
                }
            }
            return true
        }

        @JavascriptInterface
        fun shareContentUri(uriString: String, mimeType: String, title: String): Boolean {
            if (uriString.isBlank()) return false
            val uri = Uri.parse(uriString)
            if (uri.scheme != "content") return false
            runOnUiThread {
                try {
                    val shareIntent = Intent(Intent.ACTION_SEND).apply {
                        type = mimeType.ifBlank { contentResolver.getType(uri) ?: "*/*" }
                        putExtra(Intent.EXTRA_STREAM, uri)
                        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    }
                    startActivity(Intent.createChooser(shareIntent, "Compartir ${title.ifBlank { "archivo" }}"))
                } catch (_: Exception) {
                    Toast.makeText(this@MainActivity, "No se pudo compartir este archivo", Toast.LENGTH_SHORT).show()
                }
            }
            return true
        }

        @JavascriptInterface
        fun listSavedFiles(): String {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return "[]"
            val arr = JSONArray()
            val projection = arrayOf(
                MediaStore.Downloads._ID,
                MediaStore.Downloads.DISPLAY_NAME,
                MediaStore.Downloads.MIME_TYPE,
                MediaStore.Downloads.SIZE,
                MediaStore.Downloads.DATE_MODIFIED
            )
            val selection = "${MediaStore.Downloads.RELATIVE_PATH} LIKE ?"
            val args = arrayOf("%DocuMorphPro%")
            val sort = "${MediaStore.Downloads.DATE_MODIFIED} DESC"
            try {
                contentResolver.query(
                    MediaStore.Downloads.EXTERNAL_CONTENT_URI,
                    projection,
                    selection,
                    args,
                    sort
                )?.use { cursor ->
                    val idCol = cursor.getColumnIndexOrThrow(MediaStore.Downloads._ID)
                    val nameCol = cursor.getColumnIndexOrThrow(MediaStore.Downloads.DISPLAY_NAME)
                    val mimeCol = cursor.getColumnIndexOrThrow(MediaStore.Downloads.MIME_TYPE)
                    val sizeCol = cursor.getColumnIndexOrThrow(MediaStore.Downloads.SIZE)
                    val dateCol = cursor.getColumnIndexOrThrow(MediaStore.Downloads.DATE_MODIFIED)
                    var count = 0
                    while (cursor.moveToNext() && count < 40) {
                        val id = cursor.getLong(idCol)
                        val uri = ContentUris.withAppendedId(MediaStore.Downloads.EXTERNAL_CONTENT_URI, id)
                        arr.put(
                            JSONObject()
                                .put("uri", uri.toString())
                                .put("name", cursor.getString(nameCol) ?: "archivo")
                                .put("mime", cursor.getString(mimeCol) ?: "application/octet-stream")
                                .put("size", cursor.getLong(sizeCol))
                                .put("dateSec", cursor.getLong(dateCol))
                        )
                        count++
                    }
                }
            } catch (_: Exception) {
            }
            return arr.toString()
        }

        @JavascriptInterface
        fun deleteContentUri(uriString: String): Boolean {
            return try {
                val uri = Uri.parse(uriString)
                uri.scheme == "content" && contentResolver.delete(uri, null, null) > 0
            } catch (_: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun shareBase64File(filename: String, mimeType: String, base64Data: String): String {
            return try {
                val safeName = sanitizeFileName(filename)
                val bytes = decodeBase64Payload(base64Data)
                val sharedDir = File(cacheDir, "shared")
                sharedDir.mkdirs()
                val tempFile = File(sharedDir, safeName)
                FileOutputStream(tempFile).use { it.write(bytes) }

                val uri = FileProvider.getUriForFile(
                    this@MainActivity,
                    "${packageName}.fileprovider",
                    tempFile
                )
                val resolvedMime = mimeType.ifBlank { "*/*" }
                runOnUiThread {
                    val shareIntent = Intent(Intent.ACTION_SEND).apply {
                        type = resolvedMime
                        putExtra(Intent.EXTRA_STREAM, uri)
                        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    }
                    startActivity(Intent.createChooser(shareIntent, "Compartir $safeName"))
                }
                JSONObject().put("ok", true).toString()
            } catch (e: Exception) {
                JSONObject().put("ok", false).put("error", e.message ?: "Error al compartir").toString()
            }
        }
    }
}
