# Compilación y distribución

## Windows (Escritorio)

Requisitos: Windows 10/11 x64, Python 3.12+, y opcionalmente Inno Setup 6 (`ISCC.exe`) para el instalador.

```powershell
. .\scripts\env.ps1
python -m pip install -r requirements-desktop.txt -r requirements-dev.txt
python -m unittest discover -s tests -v
.\scripts\build.ps1
```

El script `scripts/build.ps1`:
1. Ejecuta PyInstaller usando `DocuMorphPro.spec` hacia `dist/DocuMorphPro/`.
2. Empaqueta la versión portable en `artifacts/DocuMorphPro-Portable.zip`.
3. Si Inno Setup 6 está instalado, genera el instalador en `artifacts/DocuMorphPro-Setup.exe`.

> [!NOTE]
> El binario auxiliar `tools/node.exe` (opcional para resolución avanzada de scripts en `yt-dlp`) está excluido de Git por tamaño; si está presente en `tools/`, PyInstaller lo incluye automáticamente.

## Android (APK)

Requisitos: JDK 17+, Android SDK (API 34 / Build-Tools 34.0.0) y Gradle.

```bash
cd android
./gradlew assembleRelease
```

El APK firmado de prueba/distribución queda en `android/app/build/outputs/apk/` (y en CI se copia automáticamente a `artifacts/DocuMorphPro-Android.apk` y a GitHub Releases).

Android 2.0.4: consulta [Android autónomo](ANDROID_OFFLINE.md). En Windows ejecuta `gradlew.bat :app:assembleRelease :app:lintRelease` desde `android/`.
