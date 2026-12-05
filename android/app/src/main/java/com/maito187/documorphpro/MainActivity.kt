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
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.FileProvider
import androidx.webkit.WebViewAssetLoader
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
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
            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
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
            }

            override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest
            ): Boolean {
                val url = request.url.toString()
                if (url.startsWith("https://github.com/") || url.startsWith("https://api.github.com/")) {
                    startActivity(Intent(Intent.ACTION_VIEW, request.url))
                    return true
                }
                return false
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                webView: WebView?,
                callback: ValueCallback<Array<Uri>>?,
                params: FileChooserParams?
            ): Boolean {
                filePathCallback?.onReceiveValue(null)
                filePathCallback = callback

                val acceptTypes = params?.acceptTypes?.filter { it.isNotBlank() } ?: emptyList()
                val allowMultiple = params?.mode == FileChooserParams.MODE_OPEN_MULTIPLE

                val intent = Intent(Intent.ACTION_GET_CONTENT).apply {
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
        writer: (java.io.OutputStream) -> Unit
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
            @Suppress("DEPRECATION")
            val downloadsDir = File(
                Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS),
                "DocuMorphPro"
            )
            downloadsDir.mkdirs()
            val outFile = File(downloadsDir, safeName)
            FileOutputStream(outFile).use { writer(it) }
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
            webView.evaluateJavascript(
                "window.__androidBridgeResolve && window.__androidBridgeResolve($idJson, $payloadJson);",
                null
            )
        }
    }

    inner class AndroidBridge {
        @JavascriptInterface
        fun getAppVersion(): String = try {
            packageManager.getPackageInfo(packageName, 0).versionName ?: "2.0.1"
        } catch (_: Exception) {
            "2.0.1"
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
                    if (expected.length == 64) {
                        val md = MessageDigest.getInstance("SHA-256")
                        apkFile.inputStream().use { s ->
                            val buf = ByteArray(64 * 1024)
                            while (true) {
                                val n = s.read(buf)
                                if (n <= 0) break
                                md.update(buf, 0, n)
                            }
                        }
                        val actual = md.digest().joinToString("") { "%02x".format(it) }
                        if (actual != expected) {
                            apkFile.delete()
                            throw SecurityException("Verificación SHA-256 fallida")
                        }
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
        fun lanJsonRequest(urlStr: String, method: String, bodyJson: String, sessionId: String): String {
            return try {
                val parsed = Uri.parse(urlStr)
                val scheme = parsed.scheme?.lowercase() ?: ""
                if (scheme != "http" && scheme != "https") {
                    return JSONObject().put("ok", false).put("status", 400).put("error", "URL inválida").toString()
                }
                val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
                    requestMethod = method
                    connectTimeout = 10000
                    readTimeout = 30000
                    setRequestProperty("Accept", "application/json")
                    if (sessionId.isNotBlank()) setRequestProperty("X-Session-ID", sessionId)
                    if (bodyJson.isNotBlank() && method != "GET") {
                        doOutput = true
                        setRequestProperty("Content-Type", "application/json; charset=utf-8")
                        outputStream.use { it.write(bodyJson.toByteArray(Charsets.UTF_8)) }
                    }
                }
                val code = conn.responseCode
                val stream = if (code in 200..299) conn.inputStream else (conn.errorStream ?: conn.inputStream)
                val text = stream.bufferedReader(Charsets.UTF_8).use { it.readText() }
                JSONObject()
                    .put("ok", code in 200..299)
                    .put("status", code)
                    .put("body", text)
                    .toString()
            } catch (e: Exception) {
                JSONObject()
                    .put("ok", false)
                    .put("status", 0)
                    .put("error", e.message ?: "No se pudo conectar con el servidor")
                    .toString()
            }
        }

        @JavascriptInterface
        fun downloadRemoteFile(urlStr: String, fallbackName: String, mimeType: String, sessionId: String): String {
            return try {
                val parsed = Uri.parse(urlStr)
                val scheme = parsed.scheme?.lowercase() ?: ""
                if (scheme != "http" && scheme != "https") {
                    return JSONObject().put("ok", false).put("error", "URL inválida").toString()
                }
                val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
                    connectTimeout = 15000
                    readTimeout = 180000
                    instanceFollowRedirects = true
                    if (sessionId.isNotBlank()) setRequestProperty("X-Session-ID", sessionId)
                }
                if (conn.responseCode !in 200..299) {
                    return JSONObject().put("ok", false).put("error", "Error HTTP ${conn.responseCode}").toString()
                }
                val disp = conn.getHeaderField("Content-Disposition")
                val safeName = sanitizeFileName(URLUtil.guessFileName(urlStr, disp, mimeType).ifBlank { fallbackName })
                val resolvedMime = (conn.contentType ?: mimeType).ifBlank { "application/octet-stream" }

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    val values = ContentValues().apply {
                        put(MediaStore.Downloads.DISPLAY_NAME, safeName)
                        put(MediaStore.Downloads.MIME_TYPE, resolvedMime)
                        put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/DocuMorphPro")
                        put(MediaStore.Downloads.IS_PENDING, 1)
                    }
                    val uri = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                        ?: throw IllegalStateException("No se pudo crear archivo en Descargas.")
                    conn.inputStream.use { inp ->
                        contentResolver.openOutputStream(uri)?.use { out -> inp.copyTo(out) }
                    }
                    values.clear()
                    values.put(MediaStore.Downloads.IS_PENDING, 0)
                    contentResolver.update(uri, values, null, null)
                } else {
                    @Suppress("DEPRECATION")
                    val downloadsDir = File(
                        Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS),
                        "DocuMorphPro"
                    )
                    downloadsDir.mkdirs()
                    val outFile = File(downloadsDir, safeName)
                    conn.inputStream.use { inp ->
                        FileOutputStream(outFile).use { out -> inp.copyTo(out) }
                    }
                }
                runOnUiThread {
                    Toast.makeText(this@MainActivity, "Descargado en Descargas/DocuMorphPro/$safeName", Toast.LENGTH_LONG).show()
                }
                JSONObject().put("ok", true).put("filename", safeName).toString()
            } catch (e: Exception) {
                JSONObject().put("ok", false).put("error", e.message ?: "Error al descargar").toString()
            }
        }

        @JavascriptInterface
        fun openExternalUrl(url: String) {
            runOnUiThread {
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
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
        fun serverRequestAsync(
            requestId: String,
            method: String,
            urlStr: String,
            sessionId: String,
            jsonBody: String
        ) {
            Thread {
                val out = JSONObject()
                try {
                    if (!urlStr.startsWith("http://") && !urlStr.startsWith("https://")) {
                        throw IllegalArgumentException("URL de servidor inválida")
                    }
                    val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
                        requestMethod = if (method.equals("POST", true)) "POST" else if (method.equals("DELETE", true)) "DELETE" else "GET"
                        connectTimeout = 12000
                        readTimeout = 30000
                        setRequestProperty("Accept", "application/json")
                        if (sessionId.isNotBlank()) {
                            setRequestProperty("X-Session-ID", sessionId)
                        }
                        if (requestMethod == "POST") {
                            doOutput = true
                            setRequestProperty("Content-Type", "application/json; charset=UTF-8")
                            outputStream.use { it.write(jsonBody.toByteArray(Charsets.UTF_8)) }
                        }
                    }
                    val code = conn.responseCode
                    val stream = if (code in 200..299) conn.inputStream else (conn.errorStream ?: conn.inputStream)
                    val bodyText = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""
                    out.put("ok", code in 200..299).put("status", code).put("body", bodyText)
                } catch (e: Exception) {
                    out.put("ok", false).put("status", 0).put("error", e.message ?: "Error de conexión")
                }
                deliverBridgeCallback(requestId, out)
            }.start()
        }

        @JavascriptInterface
        fun downloadServerFileAsync(
            requestId: String,
            urlStr: String,
            sessionId: String,
            filename: String,
            mimeType: String
        ) {
            Thread {
                val out = JSONObject()
                try {
                    if (!urlStr.startsWith("http://") && !urlStr.startsWith("https://")) {
                        throw IllegalArgumentException("URL de descarga inválida")
                    }
                    val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
                        connectTimeout = 15000
                        readTimeout = 180000
                        if (sessionId.isNotBlank()) {
                            setRequestProperty("X-Session-ID", sessionId)
                        }
                    }
                    val code = conn.responseCode
                    if (code !in 200..299) {
                        throw IllegalStateException("El servidor devolvió HTTP $code")
                    }
                    val location = saveStreamToDownloads(filename, mimeType) { output ->
                        conn.inputStream.use { input -> input.copyTo(output, 64 * 1024) }
                    }
                    out.put("ok", true).put("location", location)
                } catch (e: Exception) {
                    out.put("ok", false).put("error", e.message ?: "Error al descargar")
                }
                deliverBridgeCallback(requestId, out)
            }.start()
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
