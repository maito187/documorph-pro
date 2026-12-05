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

## Dependencias Android (APK)
- **AndroidX AppCompat / WebKit / Material**: Contenedor nativo Android.
- **pdf-lib / pdf.js / JSZip**: Procesamiento offline de PDF e imágenes dentro del WebView del dispositivo.
