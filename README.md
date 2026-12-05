<div align="center">
  <img src="assets/icon.svg" alt="DocuMorph Pro" width="76" height="76" />
  <h1>DocuMorph Pro</h1>
  <p><strong>Suite privada de PDF, Word, imÃ¡genes y descarga multimedia para Windows y Android</strong></p>

  <p>
    <img src="https://img.shields.io/badge/version-2.0.1-0078ff?style=flat-square" alt="VersiÃ³n 2.0.1" />
    <img src="https://img.shields.io/badge/Python-FastAPI%20%2B%20PyMuPDF-3776ab?style=flat-square&logo=python&logoColor=white" alt="Python + FastAPI" />
    <img src="https://img.shields.io/badge/Android-APK%20Offline-3ddc84?style=flat-square&logo=android&logoColor=white" alt="Android APK" />
    <img src="https://img.shields.io/badge/Platform-Windows%20x64%20%7C%20Android-0078d4?style=flat-square" alt="Windows x64 | Android" />
    <img src="https://img.shields.io/badge/License-Apache--2.0-61d19b?style=flat-square" alt="Apache-2.0" />
  </p>
</div>

> [!NOTE]
> **VersiÃ³n `2.0.0` para escritorio Windows, web local/Render y aplicaciÃ³n mÃ³vil Android (APK).** Procesamiento local privado sin cuentas ni telemetrÃ­a, con sesiones aisladas, pruebas unitarias reales y empaquetado reproducible. Consulta el [estado detallado](docs/STATUS.md) y el [informe de validaciÃ³n](docs/VALIDATION.md).

---

## CaracterÃ­sticas implementadas

| MÃ³dulo | Capacidad actual |
|---|---|
| **PDF a Word (DOCX)** | ConversiÃ³n nativa de texto digital con `pdf2docx` y modo **RÃ©plica visual** por imÃ¡genes, individual o por lotes en `.ZIP`. |
| **Unir y dividir PDF** | UniÃ³n de 2 a 20 PDF conservando orden/rotaciones/anotaciones, extracciÃ³n de rangos y separaciÃ³n por pÃ¡gina en `.ZIP`. |
| **Comprimir PDF** | Tres niveles de optimizaciÃ³n (`suave`, `equilibrada` y `mÃ¡xima`) con comparaciÃ³n de ahorro y verificaciÃ³n de integridad. |
| **PDF â†” ImÃ¡genes** | ExportaciÃ³n de pÃ¡ginas PDF a `JPG`/`PNG` (hasta 300 DPI) y creaciÃ³n de PDF desde hasta 30 imÃ¡genes con tamaÃ±os `A4`, `Carta` o automÃ¡tico. |
| **Editor PDF visual y texto** | AÃ±adir texto, dibujos, resaltado, firmas/sellos, girar o eliminar pÃ¡ginas, editar texto digital existente y borrado real de contenido. |
| **Estudio de imÃ¡genes** | Generador `.ICO` multi-resoluciÃ³n (`16px` a `256px`), conversor `PNG`/`JPG`/`WebP`/`BMP`/`ICO` y eliminaciÃ³n de fondo con OpenCV/color. |
| **Video y mÃºsica (PC)** | Descarga de videos pÃºblicos (`MP4`) de YouTube, TikTok sin marca (cuando estÃ¡ disponible), Instagram y Facebook, y `MP3` a 192 kbps con carÃ¡tula `1000Ã—1000`. |
| **App Android (APK)** | AplicaciÃ³n nativa Android con herramientas offline en el dispositivo (unir, dividir, comprimir, imÃ¡genes a PDF, PDF a imÃ¡genes/Word, editar imÃ¡genes) y enlace opcional a tu servidor local. |

---

## Inicio rÃ¡pido

### Windows (Instalador)

1. Descarga **`DocuMorphPro-Setup.exe`** desde [**Releases**](../../releases/latest) e instÃ¡lalo (crearÃ¡ automÃ¡ticamente el acceso directo **DocuMorph Pro** en tu Escritorio y MenÃº Inicio).
2. Ejecuta **DocuMorph Pro**. La ventana nativa inicia el servidor local aislado en `127.0.0.1` y limpia archivos temporales automÃ¡ticamente.
3. Usa el botÃ³n de versiÃ³n en la cabecera para comprobar nuevas versiones publicadas en GitHub Releases.

### Android (TelÃ©fonos)

1. Descarga **`DocuMorphPro-Android.apk`** desde [**Releases**](../../releases/latest).
2. En tu telÃ©fono Android, abre el APK y permite instalar desde tu navegador o gestor de archivos.
3. Usa las herramientas de PDF e imÃ¡genes directamente **sin conexiÃ³n** en el telÃ©fono, o conecta la app a la IP LAN de tu PC (`http://TU_IP:8000`) desde el ajuste de servidor para usar `pdf2docx` y descargas multimedia.

---

## Estructura del proyecto

```text
PROYECTO/
â”œâ”€â”€ app/
â”‚   â”œâ”€â”€ main.py                     # API FastAPI, sesiones aisladas, rutas y validaciÃ³n
â”‚   â”œâ”€â”€ converter.py                # ConversiÃ³n PDF a DOCX (nativa y rÃ©plica visual)
â”‚   â”œâ”€â”€ pdf_merge.py                # UniÃ³n atÃ³mica de documentos PDF
â”‚   â”œâ”€â”€ pdf_tools.py                # Dividir, comprimir, PDF a imÃ¡genes e imÃ¡genes a PDF
â”‚   â”œâ”€â”€ pdf_editor.py               # EdiciÃ³n de texto digital y borrado real de zonas
â”‚   â”œâ”€â”€ image_tools.py              # Iconos .ICO, conversiÃ³n de formatos y quitar fondo
â”‚   â”œâ”€â”€ media_tools.py              # Descargas MP4/MP3 con yt-dlp, FFmpeg y carÃ¡tula ID3
â”‚   â””â”€â”€ static/                     # Interfaz web responsive (escritorio y mÃ³vil)
â”œâ”€â”€ android/                        # Proyecto Android Gradle/Kotlin + motor offline JS/WebView
â”œâ”€â”€ docs/                           # GuÃ­as de usuario, compilaciÃ³n, arquitectura y pruebas
â”œâ”€â”€ scripts/                        # Entorno, empaquetado Windows y utilidades de build
â”œâ”€â”€ tests/                          # Suite de pruebas unitarias, API y regresiones
â”œâ”€â”€ run.py                          # Lanzador nativo de escritorio (pywebview / navegador)
â”œâ”€â”€ DocuMorphPro.spec               # EspecificaciÃ³n de empaquetado PyInstaller
â””â”€â”€ installer/DocuMorphPro.iss      # Script de instalador Inno Setup para Windows
```

---

## CompilaciÃ³n desde el cÃ³digo fuente

Requisitos en Windows: **Python 3.12+**, y opcionalmente **Inno Setup 6** para generar el instalador `.exe`.

```powershell
# Cargar entorno virtual (si existe) y ejecutar pruebas
. .\scripts\env.ps1
python -m pip install -r requirements-dev.txt
python -m unittest discover -s tests -v

# Iniciar aplicaciÃ³n en modo escritorio o navegador
python run.py
python run.py --browser

# Generar ejecutable y paquete portable en artifacts/
.\scripts\build.ps1
```

Para compilar el **APK de Android**, consulta [CompilaciÃ³n y distribuciÃ³n](docs/BUILD.md) (tambiÃ©n se compila automÃ¡ticamente en GitHub Actions al etiquetar una versiÃ³n).

---

## DocumentaciÃ³n

- [Manual de usuario](docs/USER_GUIDE.md)
- [CompilaciÃ³n y distribuciÃ³n](docs/BUILD.md)
- [Arquitectura y fuentes tÃ©cnicas](docs/ARCHITECTURE.md)
- [Estado de cada funcionalidad](docs/STATUS.md)
- [Seguridad y limitaciones](docs/SECURITY.md)
- [Pruebas y rendimiento](docs/VALIDATION.md)
- [Dependencias y licencias](docs/DEPENDENCIES.md)

## Alcance pendiente

OCR automÃ¡tico sobre PDF escaneados en servidor sin dependencias externas, conversiÃ³n bidireccional Office (`DOCX`/`XLSX`/`PPTX` a PDF), firma digital criptogrÃ¡fica PAdES y publicaciÃ³n directa en Google Play Store.

---

<div align="center">
  <sub>Licencia <strong>Apache-2.0</strong> para el cÃ³digo original Â· Sin cuentas ni servidores comerciales obligatorios</sub>
</div>
