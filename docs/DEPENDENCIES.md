# Dependencias y licencias

## Código original
- Licenciado bajo **Apache License 2.0** ([LICENSE](../LICENSE)).

## Dependencias principales (Python / Escritorio)
- **FastAPI / Starlette / Uvicorn / Pydantic**: Servidor HTTP local y validación de esquemas.
- **PyMuPDF (`pymupdf`)**: Motor de lectura, edición, unión, división, compresión y renderizado de PDF.
- **pdf2docx / python-docx**: Conversión de PDF digital a `.docx` editable.
- **Pillow / OpenCV (`opencv-python-headless`) / NumPy**: Procesamiento de imágenes, iconos `.ICO` y segmentación.
- **pywebview**: Ventana de escritorio nativa en Windows sobre WebView2.
- **yt-dlp / imageio-ffmpeg**: Extracción y conversión multimedia en el equipo local (consulta licencias en `tools/`).

## Dependencias Android (APK · Kiroku)
- **AndroidX AppCompat / Core KTX / WebKit / Activity**: Contenedor nativo Android (`minSdk 24`, `targetSdk 34`).
- **pdf-lib / pdf.js (`3.11.174`) / JSZip**: Procesamiento offline de PDF e imágenes dentro del WebView del dispositivo, con fuentes estándar y CMaps empaquetados (licencias incluidas junto a sus archivos en `android/app/src/main/assets/www/vendor/`).
- **Tesseract4Android (`4.7.0`, JitPack · Apache-2.0)** + modelos **`tessdata_fast` (`spa.traineddata`, `eng.traineddata`)**: Motor OCR local 100% sin conexión ni servicios de Google Play, empaquetado con soporte multi-ABI (`arm64-v8a`, `armeabi-v7a`, `x86`, `x86_64`).
- **youtubedl-android (`0.18.1`, library + ffmpeg)**: Descarga y conversión MP4/MP3 directa en Android mediante `ForegroundService` (`MediaDownloadService`). Los componentes multimedia conservan sus licencias de origen.
