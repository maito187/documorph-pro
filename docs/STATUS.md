# Matriz de estado (v2.0.0)

| Módulo | Implementación actual | Alcance pendiente |
|---|---|---|
| **PDF a Word** | Conversión nativa (`pdf2docx`), réplica visual por imágenes, lotes `.ZIP` | OCR integrado sin herramientas externas |
| **Unir PDF** | De 2 a 20 PDF, reordenamiento, conserva enlaces y anotaciones | — |
| **Dividir PDF** | Extracción por rangos (`1-3, 5`) y separación por página en `.ZIP` | — |
| **Comprimir PDF** | 3 niveles (`low`, `medium`, `high`), comparación de ahorro | — |
| **PDF ↔ Imágenes** | PDF a JPG/PNG (72–300 DPI) y hasta 30 imágenes a PDF (`A4`/`Carta`/`Auto`) | — |
| **Editor PDF** | Texto, dibujo, resaltado, formas, firmas, rotación/borrado y edición/redacción real | Redistribución automática de párrafos |
| **Estudio de imágenes** | `.ICO` (16–256 px), `PNG`/`JPG`/`WebP`/`BMP`/`ICO`, quitar fondo por color/OpenCV | — |
| **Video y música (PC)** | YouTube MP4/MP3 (192 kbps + carátula), TikTok sin marca, Instagram, Facebook | Listas de reproducción y directos |
| **App Android (APK)** | Procesamiento offline en el dispositivo + conexión opcional a servidor LAN | Firma Play Store y OCR nativo MLKit |
| **Actualizaciones** | Botón único en cabecera conectado a GitHub Releases | Auto-instalación silenciosa |
