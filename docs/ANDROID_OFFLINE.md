# Android autónomo 2.0.5

El APK procesa documentos en el teléfono, sin servidor PC/LAN ni Render.

- PDF e imágenes funcionan sin Internet desde la primera apertura. Bibliotecas, fuentes estándar y CMaps están empaquetados.
- Videos y MP3 se descargan directamente con Internet y se procesan con yt-dlp/Python/QuickJS/FFmpeg incluidos. Mantén la aplicación abierta hasta terminar. La disponibilidad depende del sitio y del video público; no se garantiza quitar marcas de agua.
- Android 10 o superior guarda en Descargas/DocuMorphPro. Android 7–9 abre el selector de destino sin acceso general al almacenamiento.
- Las actualizaciones se consultan únicamente al tocar el botón correspondiente.

## Correcciones

Eliminada la conexión a servidores externos y restringida la navegación del WebView. Corregida la compresión que reutilizaba un buffer transferido a PDF.js y podía producir archivos vacíos. Habilitado el diálogo para insertar texto; corregidas las anotaciones en páginas rotadas (girar antes de anotar). Reparados caracteres de la interfaz y habilitado zoom. Incorporadas fuentes y CMaps offline; desactivada evaluación dinámica en PDF.js. Actualizado el motor `yt-dlp` integrado a `2026.11.23` con auto-refresco directo y remux MP4 sin recodificación por CPU para corregir descargas de YouTube y TikTok en el teléfono, además de botón cancelar y extracción de enlaces pegados. Límites de 20 PDF para unir y 30 imágenes para convertir.

PDF a Word extrae texto digital o crea una réplica visual con imágenes ajustadas y saltos de página. Avisa si no hay texto digital. No incluye OCR ni reconstrucción exacta de tablas editables. La compresión equilibrada/máxima convierte las páginas a imágenes; el modo suave conserva texto.

## Validación

- `node tests/android_offline.test.cjs`: 12 comprobaciones aprobadas con bibliotecas reales y DOM de prueba: inicio sin red, unión, extracción, división ZIP, rangos inválidos, compresión suave, transferencia de buffer simulada, DOCX, PDF sin texto, callbacks del motor multimedia, extracción de enlace TikTok/MP3/cancelación y ausencia de conexiones de documentos.
- `android/gradlew.bat :app:assembleRelease :app:lintRelease`: compilación satisfactoria, Lint con 0 errores y 6 advertencias (versiones de dependencias y metadatos de backup/icono).
- El APK utiliza la configuración de firma local existente.
- No había teléfono ni emulador conectado. Pendiente: instalación física, guardado/compartir, renderizado y gestos WebView, y descargas reales MP4/MP3. La prueba de callbacks no ejecuta el motor nativo.

## Compilación

JDK 17, Android SDK 34 y Build Tools 34.0.0. Desde `android/`: `gradlew.bat :app:assembleRelease :app:lintRelease`. APK en `android/app/build/outputs/apk/release/app-release.apk`. Se agregó Gradle Wrapper 8.7.

## Dependencias

[youtubedl-android 0.18.1](https://github.com/yausername/youtubedl-android), módulos library/ffmpeg de Maven Central. [PDF.js 3.11.174](https://github.com/mozilla/pdf.js), misma versión del motor existente; recursos del paquete npm oficial con integridad SHA-512 verificada. Licencias de fuentes y CMaps incluidas junto a sus archivos. Los componentes multimedia tienen licencias propias; ver el proyecto de origen y sus avisos antes de redistribuir. Esta revisión no publica el APK.
