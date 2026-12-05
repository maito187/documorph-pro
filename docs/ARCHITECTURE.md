# Arquitectura técnica

## Escritorio y Web (`app/`)

- **`run.py`**: Arranca Uvicorn en `127.0.0.1` sobre el primer puerto libre a partir de `8000`, verifica `/healthz` y abre una ventana nativa `pywebview` (o el navegador con `--browser`). Limpia carpetas temporales al iniciar y cerrar.
- **`app/main.py`**: Aplicación FastAPI con aislamiento de sesiones mediante cookie `documorph_session` y encabezado `X-Session-ID`, límites de carga (`50 MB`, `12 MP`), sanitización de rutas/nombres y limpieza periódica de archivos temporales.
- **`app/converter.py`**: Conversión de PDF a `.docx` mediante `pdf2docx` o réplica visual con `PyMuPDF` + `python-docx`.
- **`app/pdf_merge.py` y `app/pdf_tools.py`**: Unión, división, compresión, exportación de páginas a imágenes y creación de PDF desde imágenes con escritura atómica en archivos temporales `.tmp` y verificación previa a la publicación.
- **`app/pdf_editor.py`**: Inspección de fragmentos de texto y aplicación de reemplazos o borrado real de contenido (`redactions`).
- **`app/image_tools.py`**: Generación de `.ICO` multi-resolución, conversión entre formatos y eliminación de fondo con Pillow/OpenCV.
- **`app/media_tools.py`**: Cola de trabajos en segundo plano con `yt-dlp` e `imageio-ffmpeg` para MP4 y MP3 con carátula ID3.

## Aplicación Android (`android/`)

- Aplicación nativa Kotlin (`MainActivity.kt`, `StorageUtils.kt`, `OfflineOcrEngine.kt`, `MediaDownloadService.kt`) sobre Android WebView con guardado hacia `Descargas/Kiroku` (`MediaStore` en Android 10+ y `FileProvider` en Android 7–9).
- Motor offline integrado en `android/app/src/main/assets/www/` junto a `Tesseract4Android` (`spa`/`eng`) y `youtubedl-android` (`0.18.1`), procesando documentos, OCR, imágenes y descargas directamente en el teléfono sin servidor PC.
