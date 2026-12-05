<div align="center">
  <img src="assets/logo.png" alt="Kiroku" width="84" height="84" />
  <h1>Kiroku</h1>
  <p><strong>Suite privada de PDF, Word, imágenes y descarga multimedia para Windows y Android</strong></p>

  <p>
    <img src="https://img.shields.io/badge/Android-2.2.3-3ddc84?style=flat-square&logo=android&logoColor=white" alt="Android APK 2.2.3" />
    <img src="https://img.shields.io/badge/Desktop-2.1.1-0078ff?style=flat-square" alt="Desktop 2.1.1" />
    <img src="https://img.shields.io/badge/Python-FastAPI%20%2B%20PyMuPDF-3776ab?style=flat-square&logo=python&logoColor=white" alt="Python + FastAPI" />
    <img src="https://img.shields.io/badge/Platform-Windows%20x64%20%7C%20Android-0078d4?style=flat-square" alt="Windows x64 | Android" />
    <img src="https://img.shields.io/badge/License-Apache--2.0-61d19b?style=flat-square" alt="Apache-2.0" />
  </p>
</div>

> [!NOTE]
> **Aplicación móvil Android `v2.2.3` (Kiroku) y edición escritorio Windows `v2.1.1`.** Procesamiento local privado sin cuentas, telemetría ni servidores PC para documentos móviles. Consulta el [estado detallado](docs/STATUS.md), la [guía Android offline](docs/ANDROID_OFFLINE.md) y el [informe de validación](docs/VALIDATION.md).

---

## Características implementadas

| Módulo | Capacidad actual |
|---|---|
| **PDF a Word (DOCX)** | Conversión nativa de texto digital con `pdf2docx` y modo **Réplica visual** por imágenes, individual o por lotes en `.ZIP`. |
| **Unir y dividir PDF** | Unión de 2 a 20 PDF conservando orden/rotaciones/anotaciones, extracción de rangos y separación por página en `.ZIP`. |
| **Comprimir PDF** | Tres niveles de optimización (`suave`, `equilibrada` y `máxima`) con comparación de ahorro y verificación de integridad. |
| **PDF ↔ Imágenes** | Exportación de páginas PDF a `JPG`/`PNG` (hasta 300 DPI) y creación de PDF desde hasta 30 imágenes con tamaños `A4`, `Carta` o automático. |
| **Editor PDF visual y texto** | Añadir texto, dibujos, resaltado, firmas/sellos, girar o eliminar páginas, editar texto digital existente y borrado real de contenido. |
| **Estudio de imágenes** | Generador `.ICO` multi-resolución (`16px` a `256px`), conversor `PNG`/`JPG`/`WebP`/`BMP`/`ICO` y eliminación de fondo con OpenCV/color. |
| **Video y música (PC)** | Descarga de videos públicos (`MP4`) de YouTube, TikTok sin marca (cuando está disponible), Instagram y Facebook, y `MP3` a 192 kbps con carátula `1000×1000`. |
| **App Android (APK)** | PDF e imágenes sin conexión; videos y MP3 con Internet procesados directamente en el teléfono, sin servidor externo. Ver [detalles de Android](docs/ANDROID_OFFLINE.md). |

---

## Inicio rápido

### Windows (Instalador)

1. Descarga **`DocuMorphPro-Setup.exe`** desde [**Releases**](../../releases/latest) e instálalo (creará automáticamente el acceso directo **DocuMorph Pro** en tu Escritorio y Menú Inicio).
2. Ejecuta **DocuMorph Pro**. La ventana nativa inicia el servidor local aislado en `127.0.0.1` y limpia archivos temporales automáticamente.
3. Usa el botón de versión en la cabecera para comprobar nuevas versiones publicadas en GitHub Releases.

### Android (Teléfonos · Kiroku v2.2.3)

1. Descarga **`Kiroku-Android.apk`** desde [**Releases**](../../releases/latest) o copia **`artifacts/Kiroku-Android-v2.2.3.apk`** a tu teléfono (Android 7.0+ / `minSdk 24`).
2. En tu teléfono Android, abre el APK y permite instalar desde tu navegador o gestor de archivos.
3. Todas las herramientas de PDF, Word (`.docx`), **OCR local (Español/Inglés)** e imágenes funcionan **100% sin conexión desde la primera apertura**. Las descargas de video/MP3 se ejecutan directamente en Android mediante un servicio en segundo plano con notificación y cancelación.

---

## Estructura del proyecto

```text
PROYECTO/
├── app/
│   ├── main.py                     # API FastAPI, sesiones aisladas, rutas y validación
│   ├── converter.py                # Conversión PDF a DOCX (nativa y réplica visual)
│   ├── pdf_merge.py                # Unión atómica de documentos PDF
│   ├── pdf_tools.py                # Dividir, comprimir, PDF a imágenes e imágenes a PDF
│   ├── pdf_editor.py               # Edición de texto digital y borrado real de zonas
│   ├── image_tools.py              # Iconos .ICO, conversión de formatos y quitar fondo
│   ├── media_tools.py              # Descargas MP4/MP3 con yt-dlp, FFmpeg y carátula ID3
│   └── static/                     # Interfaz web responsive (escritorio y móvil)
├── android/                        # Proyecto Android Gradle/Kotlin + motor offline JS/WebView
├── docs/                           # Guías de usuario, compilación, arquitectura y pruebas
├── scripts/                        # Entorno, empaquetado Windows y utilidades de build
├── tests/                          # Suite de pruebas unitarias, API y regresiones
├── run.py                          # Lanzador nativo de escritorio (pywebview / navegador)
├── DocuMorphPro.spec               # Especificación de empaquetado PyInstaller
└── installer/DocuMorphPro.iss      # Script de instalador Inno Setup para Windows
```

---

## Compilación desde el código fuente

Requisitos en Windows: **Python 3.12+**, y opcionalmente **Inno Setup 6** para generar el instalador `.exe`.

```powershell
# Cargar entorno virtual (si existe) y ejecutar pruebas
. .\scripts\env.ps1
python -m pip install -r requirements-dev.txt
python -m unittest discover -s tests -v

# Iniciar aplicación en modo escritorio o navegador
python run.py
python run.py --browser

# Generar ejecutable y paquete portable en artifacts/
.\scripts\build.ps1
```

Para compilar el **APK de Android**, consulta [Compilación y distribución](docs/BUILD.md) (también se compila automáticamente en GitHub Actions al etiquetar una versión).

---

## Documentación

- [Manual de usuario](docs/USER_GUIDE.md)
- [Compilación y distribución](docs/BUILD.md)
- [Arquitectura y fuentes técnicas](docs/ARCHITECTURE.md)
- [Estado de cada funcionalidad](docs/STATUS.md)
- [Seguridad y limitaciones](docs/SECURITY.md)
- [Pruebas y rendimiento](docs/VALIDATION.md)
- [Dependencias y licencias](docs/DEPENDENCIES.md)

## Alcance pendiente

OCR automático sobre PDF escaneados en servidor sin dependencias externas, conversión bidireccional Office (`DOCX`/`XLSX`/`PPTX` a PDF), firma digital criptográfica PAdES y publicación directa en Google Play Store.

---

<div align="center">
  <sub>Licencia <strong>Apache-2.0</strong> para el código original · Sin cuentas ni servidores comerciales obligatorios</sub>
</div>
