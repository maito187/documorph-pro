package com.maito187.documorphpro

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ContentValues
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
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

    private lateinit var webView: WebView
    private val mediaBusy = AtomicBoolean(false)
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

    private fun saveStreamToDownloads(
        filename: String,
        mimeType: String,
        writer: (OutputStream) -> Unit
    ): String {
        val safeName = sanitizeFileName(filename)
        val resolvedMime = mimeType.ifBlank { "application/octet-stream" }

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
            return "Selecciona dónde guardar el archivo"
        }

        runOnUiThread {
            Toast.makeText(
                this@MainActivity,
                "Guardado en Descargas/DocuMorphPro/$safeName",
                Toast.LENGTH_LONG
            ).show()
        }
        return "Descargas/DocuMorphPro/$safeName"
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
        fun getAppVersion(): String = try {
            packageManager.getPackageInfo(packageName, 0).versionName ?: "2.0.4"
        } catch (_: Exception) {
            "2.0.4"
        }

        @JavascriptInterface
        fun downloadAndInstallApk(apkUrl: String, expectedSha256: String) {
            if (!apkUrl.startsWith("https://github.com/maito187/documorph-pro/releases/download/") ||
                !apkUrl.lowercase().endsWith(".apk")
            ) {
                runOnUiThread {
                    Toast.makeText(this@MainActivity, "URL de actualización no autorizada", Toast.LENGTH_SHORT).show()
                }
                return
            }

            runOnUiThread {
                Toast.makeText(this@MainActivity, "Descargando actualización APK...", Toast.LENGTH_LONG).show()
            }

            Thread {
                try {
                    val sharedDir = File(cacheDir, "shared")
                    sharedDir.mkdirs()
                    val apkFile = File(sharedDir, "DocuMorphPro-Update.apk")
                    if (apkFile.exists()) apkFile.delete()

                    val conn = (URL(apkUrl).openConnection() as HttpURLConnection).apply {
                        connectTimeout = 15000
                        readTimeout = 120000
                        instanceFollowRedirects = true
                        setRequestProperty("User-Agent", "DocuMorphPro-Android/${getAppVersion()}")
                    }
                    conn.inputStream.use { input ->
                        FileOutputStream(apkFile).use { output ->
                            input.copyTo(output)
                        }
                    }

                    val expected = expectedSha256.trim().removePrefix("sha256:").lowercase()
                    if (expected.length == 64 && sha256Hex(apkFile) != expected) {
                        apkFile.delete()
                        throw SecurityException("Verificación SHA-256 fallida")
                    }

                    val uri = FileProvider.getUriForFile(
                        this@MainActivity,
                        "${packageName}.fileprovider",
                        apkFile
                    )
                    runOnUiThread {
                        val installIntent = Intent(Intent.ACTION_VIEW).apply {
                            setDataAndType(uri, "application/vnd.android.package-archive")
                            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        }
                        startActivity(installIntent)
                    }
                } catch (e: Exception) {
                    runOnUiThread {
                        Toast.makeText(
                            this@MainActivity,
                            "No se pudo instalar el APK: ${e.message}",
                            Toast.LENGTH_LONG
                        ).show()
                    }
                }
            }.start()
        }

        @JavascriptInterface
        fun downloadMedia(requestId: String, url: String, format: String, quality: Int) {
            if (!mediaBusy.compareAndSet(false, true)) {
                deliverBridgeCallback(requestId, JSONObject().put("ok", false).put("error", "Ya hay una descarga en curso."))
                return
            }
            Thread {
                var jobDir: File? = null
                try {
                    val uri = Uri.parse(url)
                    val host = uri.host?.lowercase().orEmpty()
                    val allowed = listOf("youtube.com", "youtu.be", "tiktok.com", "instagram.com", "facebook.com", "fb.watch")
                    require(uri.scheme == "https" && allowed.any { host == it || host.endsWith(".$it") } && uri.userInfo == null) {
                        "Usa un enlace HTTPS de YouTube, TikTok, Instagram o Facebook."
                    }
                    require(format == "mp3" || format == "mp4") { "Formato inválido" }
                    YoutubeDL.getInstance().init(applicationContext)
                    FFmpeg.getInstance().init(applicationContext)
                    jobDir = File(cacheDir, "media-${UUID.randomUUID()}").apply { mkdirs() }
                    val request = YoutubeDLRequest(url)
                    request.addOption("--no-playlist")
                    request.addOption("--no-mtime")
                    request.addOption("--socket-timeout", "30")
                    request.addOption("--retries", "3")
                    request.addOption("--max-filesize", "500M")
                    request.addOption("--restrict-filenames")
                    request.addOption("-o", File(jobDir, "%(title).80s-%(id)s.%(ext)s").absolutePath)
                    if (format == "mp3") {
                        request.addOption("-x")
                        request.addOption("--audio-format", "mp3")
                        request.addOption("--audio-quality", "192K")
                        request.addOption("--embed-metadata")
                    } else {
                        val height = quality.coerceIn(360, 1080)
                        request.addOption("-f", "bv*[height<=$height][ext=mp4]+ba[ext=m4a]/b[height<=$height][ext=mp4]/b[height<=$height]")
                        request.addOption("--merge-output-format", "mp4")
                        request.addOption("--recode-video", "mp4")
                    }
                    runOnUiThread { if (!isDestroyed && !isFinishing) webView.keepScreenOn = true }
                    YoutubeDL.getInstance().execute(request, "mobile-media") { progress, _, _ ->
                        deliverBridgeCallback(requestId, JSONObject().put("progress", progress.toDouble()).put("stage", "Descargando y convirtiendo en el teléfono"))
                    }
                    val output = jobDir.listFiles()?.firstOrNull { it.extension == format && it.length() > 0 }
                        ?: error("No se generó un archivo compatible.")
                    val location = saveStreamToDownloads(output.name, if (format == "mp3") "audio/mpeg" else "video/mp4") { out ->
                        output.inputStream().use { it.copyTo(out) }
                    }
                    deliverBridgeCallback(requestId, JSONObject().put("ok", true).put("location", location))
                } catch (e: Exception) {
                    deliverBridgeCallback(requestId, JSONObject().put("ok", false).put("error", "No se pudo descargar. Comprueba Internet y que el video sea público. " + (e.message ?: "Error del motor").takeLast(600)))
                } finally {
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
                val location = saveStreamToDownloads(filename, mimeType) { it.write(bytes) }
                JSONObject().put("ok", true).put("location", location).toString()
            } catch (e: Exception) {
                JSONObject().put("ok", false).put("error", e.message ?: "Error al guardar").toString()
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
