<div align="center">
  <img src="assets/icon.svg" alt="DocuMorph Pro" width="76" height="76" />
  <h1>DocuMorph Pro</h1>
  <p><strong>Suite privada de PDF, Word, imÃƒÂ¡genes y descarga multimedia para Windows y Android</strong></p>

  <p>
    <img src="https://img.shields.io/badge/version-2.0.1-0078ff?style=flat-square" alt="VersiÃƒÂ³n 2.0.1" />
    <img src="https://img.shields.io/badge/Python-FastAPI%20%2B%20PyMuPDF-3776ab?style=flat-square&logo=python&logoColor=white" alt="Python + FastAPI" />
    <img src="https://img.shields.io/badge/Android-APK%20Offline-3ddc84?style=flat-square&logo=android&logoColor=white" alt="Android APK" />
    <img src="https://img.shields.io/badge/Platform-Windows%20x64%20%7C%20Android-0078d4?style=flat-square" alt="Windows x64 | Android" />
    <img src="https://img.shields.io/badge/License-Apache--2.0-61d19b?style=flat-square" alt="Apache-2.0" />
  </p>
</div>

> [!NOTE]
> **VersiÃƒÂ³n `2.0.0` para escritorio Windows, web local/Render y aplicaciÃƒÂ³n mÃƒÂ³vil Android (APK).** Procesamiento local privado sin cuentas ni telemetrÃƒÂ­a, con sesiones aisladas, pruebas unitarias reales y empaquetado reproducible. Consulta el [estado detallado](docs/STATUS.md) y el [informe de validaciÃƒÂ³n](docs/VALIDATION.md).

---

## CaracterÃƒÂ­sticas implementadas

| MÃƒÂ³dulo | Capacidad actual |
|---|---|
| **PDF a Word (DOCX)** | ConversiÃƒÂ³n nativa de texto digital con `pdf2docx` y modo **RÃƒÂ©plica visual** por imÃƒÂ¡genes, individual o por lotes en `.ZIP`. |
| **Unir y dividir PDF** | UniÃƒÂ³n de 2 a 20 PDF conservando orden/rotaciones/anotaciones, extracciÃƒÂ³n de rangos y separaciÃƒÂ³n por pÃƒÂ¡gina en `.ZIP`. |
| **Comprimir PDF** | Tres niveles de optimizaciÃƒÂ³n (`suave`, `equilibrada` y `mÃƒÂ¡xima`) con comparaciÃƒÂ³n de ahorro y verificaciÃƒÂ³n de integridad. |
| **PDF Ã¢â€ â€ ImÃƒÂ¡genes** | ExportaciÃƒÂ³n de pÃƒÂ¡ginas PDF a `JPG`/`PNG` (hasta 300 DPI) y creaciÃƒÂ³n de PDF desde hasta 30 imÃƒÂ¡genes con tamaÃƒÂ±os `A4`, `Carta` o automÃƒÂ¡tico. |
| **Editor PDF visual y texto** | AÃƒÂ±adir texto, dibujos, resaltado, firmas/sellos, girar o eliminar pÃƒÂ¡ginas, editar texto digital existente y borrado real de contenido. |
| **Estudio de imÃƒÂ¡genes** | Generador `.ICO` multi-resoluciÃƒÂ³n (`16px` a `256px`), conversor `PNG`/`JPG`/`WebP`/`BMP`/`ICO` y eliminaciÃƒÂ³n de fondo con OpenCV/color. |
| **Video y mÃƒÂºsica (PC)** | Descarga de videos pÃƒÂºblicos (`MP4`) de YouTube, TikTok sin marca (cuando estÃƒÂ¡ disponible), Instagram y Facebook, y `MP3` a 192 kbps con carÃƒÂ¡tula `1000Ãƒâ€”1000`. |
| **App Android (APK)** | AplicaciÃƒÂ³n nativa Android con herramientas offline en el dispositivo (unir, dividir, comprimir, imÃƒÂ¡genes a PDF, PDF a imÃƒÂ¡genes/Word, editar imÃƒÂ¡genes) y enlace opcional a tu servidor local. |

---

## Inicio rÃƒÂ¡pido

### Windows (Instalador)

1. Descarga **`DocuMorphPro-Setup.exe`** desde [**Releases**](../../releases/latest) e instÃƒÂ¡lalo (crearÃƒÂ¡ automÃƒÂ¡ticamente el acceso directo **DocuMorph Pro** en tu Escritorio y MenÃƒÂº Inicio).
2. Ejecuta **DocuMorph Pro**. La ventana nativa inicia el servidor local aislado en `127.0.0.1` y limpia archivos temporales automÃƒÂ¡ticamente.
3. Usa el botÃƒÂ³n de versiÃƒÂ³n en la cabecera para comprobar nuevas versiones publicadas en GitHub Releases.

### Android (TelÃƒÂ©fonos)

1. Descarga **`DocuMorphPro-Android.apk`** desde [**Releases**](../../releases/latest).
2. En tu telÃƒÂ©fono Android, abre el APK y permite instalar desde tu navegador o gestor de archivos.
3. Usa las herramientas de PDF e imÃƒÂ¡genes directamente **sin conexiÃƒÂ³n** en el telÃƒÂ©fono, o conecta la app a la IP LAN de tu PC (`http://TU_IP:8000`) desde el ajuste de servidor para usar `pdf2docx` y descargas multimedia.

---

## Estructura del proyecto

```text
PROYECTO/
Ã¢â€Å“Ã¢â€â‚¬Ã¢â€â‚¬ app/
Ã¢â€â€š   Ã¢â€Å“Ã¢â€â‚¬Ã¢â€â‚¬ main.py                     # API FastAPI, sesiones aisladas, rutas y validaciÃƒÂ³n
Ã¢â€â€š   Ã¢â€Å“Ã¢â€â‚¬Ã¢â€â‚¬ converter.py                # ConversiÃƒÂ³n PDF a DOCX (nativa y rÃƒÂ©plica visual)
Ã¢â€â€š   Ã¢â€Å“Ã¢â€â‚¬Ã¢â€â‚¬ pdf_merge.py                # UniÃƒÂ³n atÃƒÂ³mica de documentos PDF
Ã¢â€â€š   Ã¢â€Å“Ã¢â€â‚¬Ã¢â€â‚¬ pdf_tools.py                # Dividir, comprimir, PDF a imÃƒÂ¡genes e imÃƒÂ¡genes a PDF
Ã¢â€â€š   Ã¢â€Å“Ã¢â€â‚¬Ã¢â€â‚¬ pdf_editor.py               # EdiciÃƒÂ³n de texto digital y borrado real de zonas
Ã¢â€â€š   Ã¢â€Å“Ã¢â€â‚¬Ã¢â€â‚¬ image_tools.py              # Iconos .ICO, conversiÃƒÂ³n de formatos y quitar fondo
Ã¢â€â€š   Ã¢â€Å“Ã¢â€â‚¬Ã¢â€â‚¬ media_tools.py              # Descargas MP4/MP3 con yt-dlp, FFmpeg y carÃƒÂ¡tula ID3
Ã¢â€â€š   Ã¢â€â€Ã¢â€â‚¬Ã¢â€â‚¬ static/                     # Interfaz web responsive (escritorio y mÃƒÂ³vil)
Ã¢â€Å“Ã¢â€â‚¬Ã¢â€â‚¬ android/                        # Proyecto Android Gradle/Kotlin + motor offline JS/WebView
Ã¢â€Å“Ã¢â€â‚¬Ã¢â€â‚¬ docs/                           # GuÃƒÂ­as de usuario, compilaciÃƒÂ³n, arquitectura y pruebas
Ã¢â€Å“Ã¢â€â‚¬Ã¢â€â‚¬ scripts/                        # Entorno, empaquetado Windows y utilidades de build
Ã¢â€Å“Ã¢â€â‚¬Ã¢â€â‚¬ tests/                          # Suite de pruebas unitarias, API y regresiones
Ã¢â€Å“Ã¢â€â‚¬Ã¢â€â‚¬ run.py                          # Lanzador nativo de escritorio (pywebview / navegador)
Ã¢â€Å“Ã¢â€â‚¬Ã¢â€â‚¬ DocuMorphPro.spec               # EspecificaciÃƒÂ³n de empaquetado PyInstaller
Ã¢â€â€Ã¢â€â‚¬Ã¢â€â‚¬ installer/DocuMorphPro.iss      # Script de instalador Inno Setup para Windows
```

---

## CompilaciÃƒÂ³n desde el cÃƒÂ³digo fuente

Requisitos en Windows: **Python 3.12+**, y opcionalmente **Inno Setup 6** para generar el instalador `.exe`.

```powershell
# Cargar entorno virtual (si existe) y ejecutar pruebas
. .\scripts\env.ps1
python -m pip install -r requirements-dev.txt
python -m unittest discover -s tests -v

# Iniciar aplicaciÃƒÂ³n en modo escritorio o navegador
python run.py
python run.py --browser

# Generar ejecutable y paquete portable en artifacts/
.\scripts\build.ps1
```

Para compilar el **APK de Android**, consulta [CompilaciÃƒÂ³n y distribuciÃƒÂ³n](docs/BUILD.md) (tambiÃƒÂ©n se compila automÃƒÂ¡ticamente en GitHub Actions al etiquetar una versiÃƒÂ³n).

---

## DocumentaciÃƒÂ³n

- [Manual de usuario](docs/USER_GUIDE.md)
- [CompilaciÃƒÂ³n y distribuciÃƒÂ³n](docs/BUILD.md)
- [Arquitectura y fuentes tÃƒÂ©cnicas](docs/ARCHITECTURE.md)
- [Estado de cada funcionalidad](docs/STATUS.md)
- [Seguridad y limitaciones](docs/SECURITY.md)
- [Pruebas y rendimiento](docs/VALIDATION.md)
- [Dependencias y licencias](docs/DEPENDENCIES.md)

## Alcance pendiente

OCR automÃƒÂ¡tico sobre PDF escaneados en servidor sin dependencias externas, conversiÃƒÂ³n bidireccional Office (`DOCX`/`XLSX`/`PPTX` a PDF), firma digital criptogrÃƒÂ¡fica PAdES y publicaciÃƒÂ³n directa en Google Play Store.

---

<div align="center">
  <sub>Licencia <strong>Apache-2.0</strong> para el cÃƒÂ³digo original Ã‚Â· Sin cuentas ni servidores comerciales obligatorios</sub>
</div>
