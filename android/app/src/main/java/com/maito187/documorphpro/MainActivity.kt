package com.maito187.documorphpro

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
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
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.webkit.WebViewAssetLoader
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.atomic.AtomicBoolean

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private val apkUpdateBusy = AtomicBoolean(false)
    private var pendingApkUpdateFile: File? = null
    private var filePathCallback: ValueCallback<Array<Uri>>? = null

    private val unknownSourcesLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) {
        val apkFile = pendingApkUpdateFile ?: return@registerForActivityResult
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || packageManager.canRequestPackageInstalls()) {
            pendingApkUpdateFile = null
            launchApkInstallIntent(apkFile)
        } else {
            deliverJsCallback(
                "__androidUpdateResolve",
                null,
                JSONObject().put("ok", false).put("error", "Permiso para instalar APKs desactivado en Ajustes.")
            )
        }
    }

    private val notifPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { _ -> }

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

        StorageUtils.cleanStaleCache(cacheDir)

        webView = WebView(this)
        webView.setBackgroundColor(Color.parseColor("#080914"))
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
            textZoom = resources.configuration.fontScale.let { (it * 100).toInt().coerceIn(85, 160) }
        }

        webView.addJavascriptInterface(AndroidBridge(), "AndroidBridge")

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                return assetLoader.shouldInterceptRequest(request.url)
                    ?: if (request.url.host != "api.github.com") {
                        WebResourceResponse("text/plain", "UTF-8", 403, "Blocked", emptyMap(), ByteArrayInputStream(ByteArray(0)))
                    } else null
            }

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if (request.url.scheme == "https" && request.url.host == "appassets.androidplatform.net") {
                    return false
                }
                if (request.isForMainFrame && request.url.scheme == "https") {
                    try {
                        startActivity(Intent(Intent.ACTION_VIEW, request.url))
                    } catch (_: Exception) {
                    }
                }
                return true
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onJsPrompt(
                view: WebView?,
                url: String?,
                message: String?,
                defaultValue: String?,
                result: JsPromptResult
            ): Boolean {
                val input = EditText(this@MainActivity).apply { setText(defaultValue.orEmpty()) }
                AlertDialog.Builder(this@MainActivity)
                    .setMessage(message)
                    .setView(input)
                    .setPositiveButton("Aceptar") { _, _ -> result.confirm(input.text.toString()) }
                    .setNegativeButton("Cancelar") { _, _ -> result.cancel() }
                    .setOnCancelListener { result.cancel() }
                    .show()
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
                } catch (_: Exception) {
                    filePathCallback = null
                    false
                }
            }
        }

        webView.setDownloadListener { url, _, contentDisposition, mimeType, _ ->
            if (url.startsWith("https://")) {
                val guess = URLUtil.guessFileName(url, contentDisposition, mimeType)
                Toast.makeText(this, "Abriendo descarga: $guess", Toast.LENGTH_SHORT).show()
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                } catch (_: Exception) {
                }
            }
        }

        MediaDownloadService.setUiListener { reqId, payload ->
            deliverJsCallback("__androidBridgeResolve", reqId, payload)
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                webView.evaluateJavascript("window.handleAndroidBack && window.handleAndroidBack()") { result ->
                    if (result == "true") return@evaluateJavascript
                    if (webView.canGoBack()) {
                        webView.goBack()
                    } else {
                        isEnabled = false
                        onBackPressedDispatcher.onBackPressed()
                    }
                }
            }
        })

        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState)
        } else {
            webView.loadUrl("https://appassets.androidplatform.net/assets/www/index.html")
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        if (::webView.isInitialized) webView.saveState(outState)
    }

    override fun onDestroy() {
        MediaDownloadService.setUiListener(null)
        if (::webView.isInitialized) {
            webView.removeJavascriptInterface("AndroidBridge")
            webView.destroy()
        }
        super.onDestroy()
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

    private fun getAppVersionSafe(): String = try {
        packageManager.getPackageInfo(packageName, 0).versionName ?: "2.2.0"
    } catch (_: Exception) {
        "2.2.0"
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
                    setRequestProperty("User-Agent", "Kiroku-Android/${getAppVersionSafe()}")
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

    private fun openFollowedHttpStream(rawUrl: String): HttpURLConnection {
        var currentUrl = rawUrl
        val userAgent = "Kiroku-Android/${getAppVersionSafe()}"
        for (hop in 0..6) {
            val conn = (URL(currentUrl).openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = false
                connectTimeout = 15_000
                readTimeout = 120_000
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

    private fun isZipArchive(file: File): Boolean {
        val header = ByteArray(4)
        val count = file.inputStream().use { it.read(header) }
        return count == 4 && header[0] == 0x50.toByte() && header[1] == 0x4B.toByte() &&
            header[2] == 0x03.toByte() && header[3] == 0x04.toByte()
    }

    private fun deliverJsCallback(fnName: String, requestId: String?, payload: JSONObject) {
        val payloadJson = JSONObject.quote(payload.toString())
        val call = if (requestId != null) {
            val idJson = JSONObject.quote(requestId)
            "window.$fnName && window.$fnName($idJson, $payloadJson);"
        } else {
            "window.$fnName && window.$fnName($payloadJson);"
        }
        runOnUiThread {
            if (isDestroyed || isFinishing) return@runOnUiThread
            webView.evaluateJavascript(call, null)
        }
    }

    private fun launchApkInstallIntent(apkFile: File) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !packageManager.canRequestPackageInstalls()) {
            pendingApkUpdateFile = apkFile
            runOnUiThread {
                Toast.makeText(
                    this@MainActivity,
                    "Activa 'Permitir desde esta fuente' y regresa",
                    Toast.LENGTH_LONG
                ).show()
                deliverJsCallback(
                    "__androidUpdateResolve",
                    null,
                    JSONObject().put("progress", 100.0).put("stage", "Esperando permiso de instalación...")
                )
                try {
                    unknownSourcesLauncher.launch(
                        Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:$packageName"))
                    )
                } catch (_: Exception) {
                    pendingApkUpdateFile = null
                    deliverJsCallback(
                        "__androidUpdateResolve",
                        null,
                        JSONObject().put("ok", false).put("error", "No se pudo abrir Ajustes para permitir la instalación.")
                    )
                }
            }
            return
        }

        val uri = FileProvider.getUriForFile(this@MainActivity, "${packageName}.fileprovider", apkFile)
        runOnUiThread {
            try {
                deliverJsCallback("__androidUpdateResolve", null, JSONObject().put("ok", true))
                val installIntent = Intent(Intent.ACTION_VIEW).apply {
                    setDataAndType(uri, "application/vnd.android.package-archive")
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                startActivity(installIntent)
            } catch (e: Exception) {
                deliverJsCallback(
                    "__androidUpdateResolve",
                    null,
                    JSONObject().put("ok", false).put("error", "No se pudo abrir el instalador: ${e.message}")
                )
            }
        }
    }

    inner class AndroidBridge {
        @JavascriptInterface
        fun getAppVersion(): String = getAppVersionSafe()

        @JavascriptInterface
        fun getAvailableStorageMb(): Long = StorageUtils.availableBytes(cacheDir) / (1024L * 1024L)

        @JavascriptInterface
        fun checkLatestRelease(): String {
            return try {
                val tag = fetchLatestReleaseTag("https://github.com/maito187/kiroku/releases/latest")
                    ?: return JSONObject().put("ok", false).toString()
                JSONObject()
                    .put("ok", true)
                    .put("tag_name", tag)
                    .put("releaseUrl", "https://github.com/maito187/kiroku/releases/tag/$tag")
                    .put("apkUrl", "https://github.com/maito187/kiroku/releases/download/$tag/Kiroku-Android.apk")
                    .toString()
            } catch (_: Exception) {
                JSONObject().put("ok", false).toString()
            }
        }

        @JavascriptInterface
        fun downloadAndInstallApk(apkUrl: String, expectedSha256: String) {
            if ((!apkUrl.startsWith("https://github.com/maito187/kiroku/releases/download/") &&
                    !apkUrl.startsWith("https://github.com/maito187/documorph-pro/releases/download/")) ||
                !apkUrl.lowercase().endsWith(".apk")
            ) {
                deliverJsCallback("__androidUpdateResolve", null, JSONObject().put("ok", false).put("error", "URL de actualización no autorizada"))
                return
            }
            if (!apkUpdateBusy.compareAndSet(false, true)) {
                deliverJsCallback("__androidUpdateResolve", null, JSONObject().put("ok", false).put("error", "Ya se está descargando la actualización."))
                return
            }
            deliverJsCallback("__androidUpdateResolve", null, JSONObject().put("progress", 0.0).put("stage", "Conectando con GitHub..."))
            Thread {
                var conn: HttpURLConnection? = null
                try {
                    StorageUtils.ensureFreeSpace(cacheDir, 250L * 1024L * 1024L, "descargar el APK")
                    val sharedDir = File(cacheDir, "shared").apply { mkdirs() }
                    val apkFile = File(sharedDir, "Kiroku-Update.apk")
                    if (apkFile.exists()) apkFile.delete()

                    conn = openFollowedHttpStream(apkUrl)
                    val totalBytes = conn.contentLengthLong
                    var downloaded = 0L
                    var lastPct = -1
                    val buffer = ByteArray(64 * 1024)
                    conn.inputStream.use { input ->
                        FileOutputStream(apkFile).use { output ->
                            while (true) {
                                val read = input.read(buffer)
                                if (read < 0) break
                                output.write(buffer, 0, read)
                                downloaded += read
                                val pct = if (totalBytes > 0) ((downloaded * 100.0) / totalBytes).toInt().coerceIn(0, 99) else -1
                                if (pct != lastPct && (pct < 0 || pct % 4 == 0)) {
                                    lastPct = pct
                                    val label = if (pct >= 0) "Descargando APK ($pct%)" else "Descargando APK (${downloaded / (1024 * 1024)} MB)"
                                    deliverJsCallback("__androidUpdateResolve", null, JSONObject().put("progress", pct.toDouble()).put("stage", label))
                                }
                            }
                        }
                    }

                    if (apkFile.length() < 10_000_000L || !isZipArchive(apkFile)) {
                        apkFile.delete()
                        throw IllegalStateException("El APK descargado está incompleto o dañado.")
                    }
                    val expected = expectedSha256.trim().removePrefix("sha256:").lowercase()
                    if (expected.length == 64 && sha256Hex(apkFile) != expected) {
                        apkFile.delete()
                        throw SecurityException("Verificación SHA-256 fallida")
                    }
                    deliverJsCallback("__androidUpdateResolve", null, JSONObject().put("progress", 100.0).put("stage", "Abriendo instalador..."))
                    launchApkInstallIntent(apkFile)
                } catch (e: Exception) {
                    val msg = "No se pudo actualizar el APK: ${e.message ?: "Error de descarga"}"
                    deliverJsCallback("__androidUpdateResolve", null, JSONObject().put("ok", false).put("error", msg))
                    runOnUiThread { Toast.makeText(this@MainActivity, msg, Toast.LENGTH_LONG).show() }
                } finally {
                    conn?.disconnect()
                    apkUpdateBusy.set(false)
                }
            }.start()
        }

        @JavascriptInterface
        fun downloadMedia(requestId: String, rawUrl: String, format: String, quality: Int) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
            ) {
                runOnUiThread { notifPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS) }
            }
            val intent = Intent(this@MainActivity, MediaDownloadService::class.java).apply {
                action = MediaDownloadService.ACTION_START
                putExtra(MediaDownloadService.EXTRA_REQUEST_ID, requestId)
                putExtra(MediaDownloadService.EXTRA_URL, rawUrl)
                putExtra(MediaDownloadService.EXTRA_FORMAT, format)
                putExtra(MediaDownloadService.EXTRA_QUALITY, quality)
            }
            try {
                ContextCompat.startForegroundService(this@MainActivity, intent)
            } catch (e: Exception) {
                deliverJsCallback(
                    "__androidBridgeResolve",
                    requestId,
                    JSONObject().put("ok", false).put("error", "No se pudo iniciar la descarga: ${e.message}")
                )
            }
        }

        @JavascriptInterface
        fun cancelMediaDownload(): Boolean = MediaDownloadService.requestCancel(this@MainActivity)

        @JavascriptInterface
        fun getMediaDownloadState(): String = MediaDownloadService.getActiveStateJson()

        @JavascriptInterface
        fun recognizeOcrImage(requestId: String, lang: String, imageBase64: String) {
            Thread {
                try {
                    val (text, confidence) = OfflineOcrEngine.recognizeImageBase64(
                        context = applicationContext,
                        rawBase64 = imageBase64,
                        langCode = lang
                    ) { pct ->
                        deliverJsCallback(
                            "__androidOcrResolve",
                            requestId,
                            JSONObject().put("progress", pct)
                        )
                    }
                    deliverJsCallback(
                        "__androidOcrResolve",
                        requestId,
                        JSONObject()
                            .put("ok", true)
                            .put("text", text)
                            .put("confidence", confidence)
                    )
                } catch (e: Exception) {
                    val canceled = e is InterruptedException
                    deliverJsCallback(
                        "__androidOcrResolve",
                        requestId,
                        JSONObject()
                            .put("ok", false)
                            .put("canceled", canceled)
                            .put("error", e.message ?: "Error de OCR")
                    )
                }
            }.start()
        }

        @JavascriptInterface
        fun cancelOcr(): Boolean = OfflineOcrEngine.cancelActive()

        @JavascriptInterface
        fun openExternalUrl(url: String) {
            runOnUiThread {
                try {
                    if (Uri.parse(url).scheme == "https") {
                        startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                    }
                } catch (_: Exception) {
                    Toast.makeText(this@MainActivity, "No se pudo abrir el enlace", Toast.LENGTH_SHORT).show()
                }
            }
        }

        @JavascriptInterface
        fun beginChunkedSave(filename: String, mimeType: String, tool: String): String {
            return try {
                val id = StorageUtils.beginChunkedSave(cacheDir, filename, mimeType, tool)
                JSONObject().put("ok", true).put("id", id).toString()
            } catch (e: Exception) {
                JSONObject().put("ok", false).put("error", e.message ?: "Error al preparar guardado").toString()
            }
        }

        @JavascriptInterface
        fun appendSaveChunk(transferId: String, chunkBase64: String): String {
            return try {
                val total = StorageUtils.appendChunkBase64(transferId, chunkBase64)
                JSONObject().put("ok", true).put("bytes", total).toString()
            } catch (e: Exception) {
                JSONObject().put("ok", false).put("error", e.message ?: "Error al escribir datos").toString()
            }
        }

        @JavascriptInterface
        fun commitChunkedSave(transferId: String): String {
            return try {
                val saved = StorageUtils.commitChunkedSave(applicationContext, transferId)
                runOnUiThread { Toast.makeText(this@MainActivity, "Guardado: ${saved.name}", Toast.LENGTH_LONG).show() }
                JSONObject()
                    .put("ok", true)
                    .put("location", saved.location)
                    .put("uri", saved.uriString)
                    .put("name", saved.name)
                    .put("mime", saved.mimeType)
                    .put("size", saved.sizeBytes)
                    .toString()
            } catch (e: Exception) {
                JSONObject().put("ok", false).put("error", e.message ?: "Error al guardar archivo").toString()
            }
        }

        @JavascriptInterface
        fun abortChunkedSave(transferId: String) {
            StorageUtils.abortChunkedSave(transferId)
        }

        @JavascriptInterface
        fun saveBase64File(filename: String, mimeType: String, base64Data: String): String {
            return try {
                val clean = base64Data.substringAfter(',', base64Data)
                val bytes = Base64.decode(clean, Base64.DEFAULT)
                val saved = StorageUtils.writeStreamToDownloads(
                    context = applicationContext,
                    filename = filename,
                    mimeType = mimeType
                ) { out ->
                    out.write(bytes)
                    bytes.size.toLong()
                }
                runOnUiThread { Toast.makeText(this@MainActivity, "Guardado en ${saved.location}", Toast.LENGTH_LONG).show() }
                JSONObject()
                    .put("ok", true)
                    .put("location", saved.location)
                    .put("uri", saved.uriString)
                    .put("name", saved.name)
                    .put("mime", saved.mimeType)
                    .put("size", saved.sizeBytes)
                    .toString()
            } catch (e: Exception) {
                JSONObject().put("ok", false).put("error", e.message ?: "Error al guardar").toString()
            }
        }

        @JavascriptInterface
        fun shareBase64File(filename: String, mimeType: String, base64Data: String): String {
            return try {
                val safeName = StorageUtils.sanitizeFileName(filename)
                val clean = base64Data.substringAfter(',', base64Data)
                val bytes = Base64.decode(clean, Base64.DEFAULT)
                val sharedDir = File(cacheDir, "shared").apply { mkdirs() }
                val tempFile = File(sharedDir, safeName)
                FileOutputStream(tempFile).use { it.write(bytes) }
                val uri = FileProvider.getUriForFile(this@MainActivity, "${packageName}.fileprovider", tempFile)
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

        @JavascriptInterface
        fun openContentUri(uriString: String, mimeType: String): Boolean {
            if (uriString.isBlank()) return false
            val uri = Uri.parse(uriString)
            if (uri.scheme != "content") return false
            runOnUiThread {
                try {
                    val resolvedMime = mimeType.ifBlank { contentResolver.getType(uri) ?: "*/*" }
                    val intent = Intent(Intent.ACTION_VIEW).apply {
                        setDataAndType(uri, resolvedMime)
                        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                    startActivity(Intent.createChooser(intent, "Abrir archivo"))
                } catch (_: Exception) {
                    Toast.makeText(this@MainActivity, "El archivo ya no existe o no hay aplicación compatible.", Toast.LENGTH_SHORT).show()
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
                    val resolvedMime = mimeType.ifBlank { contentResolver.getType(uri) ?: "*/*" }
                    val shareIntent = Intent(Intent.ACTION_SEND).apply {
                        type = resolvedMime
                        putExtra(Intent.EXTRA_STREAM, uri)
                        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    }
                    startActivity(Intent.createChooser(shareIntent, "Compartir ${title.ifBlank { "archivo" }}"))
                } catch (_: Exception) {
                    Toast.makeText(this@MainActivity, "No se pudo compartir (archivo movido o eliminado).", Toast.LENGTH_SHORT).show()
                }
            }
            return true
        }

        @JavascriptInterface
        fun listSavedFiles(): String = StorageUtils.listSavedAndHistory(applicationContext)

        @JavascriptInterface
        fun removeFromHistory(uriString: String): Boolean {
            StorageUtils.removeFromHistory(applicationContext, uriString)
            return true
        }

        @JavascriptInterface
        fun clearHistoryOnly(): Boolean {
            StorageUtils.clearHistoryOnly(applicationContext)
            return true
        }

        @JavascriptInterface
        fun deleteContentUri(uriString: String): Boolean {
            StorageUtils.removeFromHistory(applicationContext, uriString)
            return try {
                val uri = Uri.parse(uriString)
                uri.scheme == "content" && contentResolver.delete(uri, null, null) > 0
            } catch (_: Exception) {
                false
            }
        }
    }
}
