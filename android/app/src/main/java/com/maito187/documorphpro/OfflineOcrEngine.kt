package com.maito187.documorphpro

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.Base64
import com.googlecode.tesseract.android.TessBaseAPI
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.atomic.AtomicBoolean

object OfflineOcrEngine {
    private const val PREFS = "documorph_ocr"
    private const val KEY_SEEDED = "tessdata_fast_v1"
    private const val MAX_OCR_DIM = 2400
    private val BUNDLED_LANGS = listOf("spa", "eng")

    private val busy = AtomicBoolean(false)
    private val canceled = AtomicBoolean(false)

    @Volatile
    private var activeApi: TessBaseAPI? = null

    fun ensureTessData(context: Context): File {
        val tessDir = File(context.filesDir, "tessdata").apply { mkdirs() }
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val alreadySeeded = prefs.getBoolean(KEY_SEEDED, false)

        for (lang in BUNDLED_LANGS) {
            val target = File(tessDir, "$lang.traineddata")
            if (!alreadySeeded || !target.exists() || target.length() < 500_000L) {
                val temp = File(context.cacheDir, "tess-$lang.tmp")
                try {
                    context.assets.open("tessdata/$lang.traineddata").use { input ->
                        FileOutputStream(temp).use { output -> input.copyTo(output) }
                    }
                    if (target.exists()) target.delete()
                    if (!temp.renameTo(target)) {
                        temp.inputStream().use { input ->
                            FileOutputStream(target).use { output -> input.copyTo(output) }
                        }
                    }
                } finally {
                    temp.delete()
                }
            }
        }
        prefs.edit().putBoolean(KEY_SEEDED, true).apply()
        return context.filesDir
    }

    fun normalizeLang(raw: String): String {
        return when (raw.trim().lowercase()) {
            "eng" -> "eng"
            "spa+eng", "eng+spa", "both" -> "spa+eng"
            else -> "spa"
        }
    }

    fun cancelActive(): Boolean {
        canceled.set(true)
        return try {
            activeApi?.stop()
            true
        } catch (_: Exception) {
            false
        }
    }

    fun isBusy(): Boolean = busy.get()

    fun recognizeImageBase64(
        context: Context,
        rawBase64: String,
        langCode: String,
        onProgress: (Int) -> Unit
    ): Pair<String, Int> {
        if (!busy.compareAndSet(false, true)) {
            throw IllegalStateException("Ya hay un reconocimiento OCR en curso.")
        }
        canceled.set(false)
        var bitmap: Bitmap? = null
        var api: TessBaseAPI? = null
        try {
            val dataParent = ensureTessData(context)
            val lang = normalizeLang(langCode)

            val clean = rawBase64.substringAfter(',', rawBase64)
            val bytes = Base64.decode(clean, Base64.DEFAULT)
            if (bytes.isEmpty()) throw IllegalArgumentException("La imagen para OCR está vacía.")

            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
            if (bounds.outWidth <= 0 || bounds.outHeight <= 0) {
                throw IllegalArgumentException("Imagen inválida o incompatible para OCR.")
            }

            var sample = 1
            while ((bounds.outWidth / sample) > MAX_OCR_DIM || (bounds.outHeight / sample) > MAX_OCR_DIM) {
                sample *= 2
            }
            val decodeOpts = BitmapFactory.Options().apply {
                inSampleSize = sample
                inPreferredConfig = Bitmap.Config.ARGB_8888
            }
            bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, decodeOpts)
                ?: throw IllegalArgumentException("No se pudo decodificar la imagen para OCR.")

            if (canceled.get()) throw InterruptedException("OCR cancelado.")

            val notifier = TessBaseAPI.ProgressNotifier { values ->
                onProgress(values.percent.coerceIn(0, 100))
            }
            api = TessBaseAPI(notifier)
            activeApi = api

            val initialized = api.init(dataParent.absolutePath, lang, TessBaseAPI.OEM_LSTM_ONLY)
            if (!initialized) {
                throw IllegalStateException("No se pudo inicializar el motor OCR ($lang).")
            }
            api.pageSegMode = TessBaseAPI.PageSegMode.PSM_AUTO
            api.setImage(bitmap)

            if (canceled.get()) throw InterruptedException("OCR cancelado.")
            val rawText = api.utF8Text.orEmpty()
                .replace("\r\n", "\n")
                .replace(Regex("[ \t]+\n"), "\n")
                .replace(Regex("\n{3,}"), "\n\n")
                .trim()
            if (canceled.get()) throw InterruptedException("OCR cancelado.")

            val confidence = api.meanConfidence().coerceIn(0, 100)
            onProgress(100)
            return rawText to confidence
        } finally {
            activeApi = null
            try {
                api?.clear()
            } catch (_: Exception) {
            }
            try {
                api?.recycle()
            } catch (_: Exception) {
            }
            try {
                bitmap?.recycle()
            } catch (_: Exception) {
            }
            busy.set(false)
        }
    }
}
