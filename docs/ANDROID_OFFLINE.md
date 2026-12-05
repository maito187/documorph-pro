# Android autónomo · Kiroku v2.2.3 (`versionCode 223`)

El APK procesa documentos, OCR e imágenes localmente en el teléfono, sin conectarse a ningún servidor de PC ni servicio externo.

- **Sin conexión desde el primer uso:** PDF (unir, dividir, editar, comprimir, convertir), Word (`.docx`), **OCR local (`Tesseract4Android 4.7.0` + `spa.traineddata` / `eng.traineddata` incluidos)** e imágenes funcionan sin Internet desde la apertura inicial.
- **Multimedia con Internet en el teléfono:** Videos y MP3 (YouTube, TikTok, Instagram, Facebook públicos) se descargan mediante un `ForegroundService` nativo (`MediaDownloadService`, tipo `dataSync`) con notificación de progreso, botón cancelar, comprobación de red y espacio libre (`>= 150 MB`). Solo admite contenido público HTTPS; no soporta contenido privado/DRM ni garantiza eliminar marcas de agua en todos los casos.
- **Almacenamiento e historial:** Android 10+ guarda mediante `MediaStore` en `Descargas/Kiroku` (compatibilidad retroactiva con archivos previos en `Descargas/DocuMorphPro`). Android 7–9 guarda en almacenamiento privado de la app expuesto por `FileProvider` sin requerir acceso general al almacenamiento. Los archivos mayores a 1.5 MB utilizan escritura por fragmentos (`beginChunkedSave`/`appendSaveChunk`/`commitChunkedSave`). El historial registra nombre, tamaño, fecha, tipo y detecta si un archivo fue movido o eliminado.
- **Actualizaciones:** Se consultan únicamente al pulsar el botón de actualización o desde Ajustes, sobre `https://api.github.com/repos/maito187/kiroku/releases/latest` con verificación SHA-256 opcional.

## Novedades principales de v2.2.0

1. **Estabilidad y memoria:** Bloqueo de ejecuciones duplicadas, cancelación real con tokens activos, liberación de `PDFDocument`/canvas/bitmaps (`width = height = 0`, `destroy()`), comprobación previa de espacio (`StatFs`), mensajes claros en español y guardado seguro al salir del editor PDF.
2. **Editor PDF mejorado:** Zoom (`75%–250%`), modo mover/pan táctil, Deshacer y Rehacer, reordenamiento de páginas (`←`/`→`), alineación corregida con `CropBox` y rotación (`computeRotatedOverlayPlacement`), verificación de salida y aviso explícito diferenciando "Añadir texto" de edición/redacción segura del texto original.
3. **OCR local sin red ni descarga de modelos:** Integrado en **PDF a Word** (tercer modo) y en la herramienta **OCR a Texto / Word**, con selección de rango de páginas, idioma (`spa+eng`, `spa`, `eng`), vista previa, progreso, cancelación y exportación `.docx` o `.txt`. Limitación honesta: orientado a texto impreso nítido; no garantiza tablas complejas ni escritura manuscrita.
4. **Estudio de imágenes ampliado:** Nueva herramienta **Redimensionar y Recortar** con vista previa, bloqueo de proporción, recortes preestablecidos y tope seguro de `4096 px`. Límite documentado en **Quitar Fondo por Color** sobre fondos no uniformes.

## Instalación del APK firmado

1. Copia `artifacts/Kiroku-Android-v2.2.3.apk` (o `Kiroku-Android.apk` en Releases) al teléfono Android (`minSdk 24` / Android 7.0 o superior).
2. Verifica opcionalmente su integridad contra `artifacts/SHA256SUMS.txt` (`4919dad20e1e76f0636ef0c0d66aaf4b5415238dd7fbf49f225a324ed3739541`).
3. Abre el APK en el dispositivo y permite la instalación desde el origen elegido (Android solicitará permiso de notificaciones en Android 13+ para mostrar progreso en descargas de video en segundo plano).

## Validación y compilación

- **Pruebas JavaScript offline:** `.\tools\node.exe tests\android_offline.test.cjs` — **18 comprobaciones aprobadas**, `0` conexiones de red en arranque y herramientas de documentos.
- **Pruebas Python de núcleo y API:** `python -m unittest discover -s tests -v` (**144 tests OK**) y `python -m tests.check_pdf` (**21/21 checks passed**).
- **Compilación y Lint:** `gradle :app:lintRelease :app:assembleRelease --no-daemon` (`compileSdk 34`, `minSdk 24`) — exitoso; **Lint: 0 errores, 8 advertencias**.
- **Firma:** Verificado con `apksigner verify --verbose` (`APK Signature Scheme v2: true`, 1 firmante, usando el keystore local existente sin modificar `applicationId`).
- **Pendiente en dispositivo real:** No había teléfono ni emulador conectado por ADB en esta máquina (`adb devices` vacío); queda pendiente probar en un teléfono físico la instalación/actualización in-situ, interacción táctil del WebView, OCR real sobre páginas escaneadas con `Tesseract4Android`, apertura/compartición con otras apps y descargas multimedia en segundo plano.

## Dependencias clave del APK

- `youtubedl-android 0.18.1` (`library` + `ffmpeg`, `yt-dlp 2026.11.23` con auto-refresco directo).
- `com.github.adaptech-cz.Tesseract4Android:tesseract4android:4.7.0` (Apache-2.0, multi-ABI universal, modelos `tessdata_fast` `spa` y `eng`).
- `pdf.js 3.11.174` (con `standard_fonts` y `cmaps` offline), `pdf-lib` y `JSZip`.
