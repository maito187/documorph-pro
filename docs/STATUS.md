# Matriz de estado (v2.2.3 · Kiroku)

| Módulo | Implementación actual | Alcance pendiente |
|---|---|---|
| **PDF a Word y OCR** | Conversión de texto digital, réplica visual (con aviso no editable) y **OCR local offline** (`Tesseract4Android 4.7.0` en Español/Inglés para `.docx` y `.txt`) | Tablas complejas y escritura manuscrita requieren revisión manual |
| **Unir PDF** | De 2 a 20 PDF, reordenamiento, progreso, cancelación y verificación de salida | — |
| **Dividir PDF** | Extracción por rangos (`1-3, 5`) y separación por página en `.ZIP` con progreso | — |
| **Comprimir PDF** | 3 niveles (`Suave` con texto seleccionable, `Equilibrada` 130 DPI y `Máxima` 96 DPI rasterizada), progreso y cancelación | Compresión vectorial sin rasterización para imágenes embebidas pesadas |
| **PDF ↔ Imágenes** | PDF a JPG/PNG (120/150/200 DPI) con cancelación y hasta 30 imágenes a PDF (`A4`/`Carta`/`Adaptado`) | — |
| **Editor PDF** | Zoom (`75%–250%`), modo mover/pan, añadir texto nuevo, lápiz/firma, resaltado, deshacer/rehacer, rotación, reordenamiento, borrado, guardia de cambios sin guardar y alineación exacta con `CropBox`/rotación | Edición o redacción segura de texto nativo ya existente |
| **Estudio de imágenes** | Redimensionar/Recortar/Comprimir con vista previa y proporción fija, `.ICO` (16–256 px), `PNG`/`JPG`/`WebP`/`BMP`, quitar fondo por tolerancia de color | Segmentación neuronal en fondos complejos multi-tono |
| **Video y música (Android)** | `ForegroundService` (`dataSync`) en segundo plano con notificación, progreso, botón cancelar, reintentos y comprobación de red/espacio | Contenido privado, DRM o eliminación garantizada de marcas de agua en todos los sitios |
| **Gestión de archivos** | Guardado por fragmentos (>1.5 MB), comprobación `StatFs`, nombres únicos, historial local con detección de archivos movidos/eliminados | — |
| **Actualizaciones** | Consulta manual en botón cabecera conectado a GitHub Releases con verificación SHA-256 opcional e instalador APK | — |
