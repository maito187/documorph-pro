param(
    [Parameter(Mandatory = $true)]
    [ValidatePattern('^\d+\.\d+\.\d+$')]
    [string]$Version,

    [string]$Message = "Actualización de DocuMorph Pro"
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
Push-Location $Root

try {
    $parts = $Version.Split('.')
    $versionCode = ([int]$parts[0] * 100) + ([int]$parts[1] * 10) + [int]$parts[2]

    Write-Host "[1/5] Actualizando versión a $Version (versionCode $versionCode)..." -ForegroundColor Cyan
    (Get-Content "app\updater.py" -Raw) -replace 'APP_VERSION = "\d+\.\d+\.\d+"', "APP_VERSION = `"$Version`"" | Set-Content "app\updater.py" -NoNewline -Encoding UTF8
    (Get-Content "installer\DocuMorphPro.iss" -Raw) `
        -replace '#define MyAppVersion "\d+\.\d+\.\d+"', "#define MyAppVersion `"$Version`"" `
        -replace 'VersionInfoVersion=\d+\.\d+\.\d+\.\d+', "VersionInfoVersion=$Version.0" `
        -replace 'VersionInfoProductVersion=\d+\.\d+\.\d+\.\d+', "VersionInfoProductVersion=$Version.0" | Set-Content "installer\DocuMorphPro.iss" -NoNewline -Encoding UTF8
    (Get-Content "android\app\build.gradle.kts" -Raw) `
        -replace 'versionCode = \d+', "versionCode = $versionCode" `
        -replace 'versionName = "\d+\.\d+\.\d+"', "versionName = `"$Version`"" | Set-Content "android\app\build.gradle.kts" -NoNewline -Encoding UTF8
    (Get-Content "app\static\index.html" -Raw) -replace '<span class="update-label">v\d+\.\d+\.\d+</span>', "<span class=`"update-label`">v$Version</span>" | Set-Content "app\static\index.html" -NoNewline -Encoding UTF8
    (Get-Content "android\app\src\main\assets\www\index.html" -Raw) -replace '(?:Offline )?Android · v\d+\.\d+\.\d+', "Android · v$Version" | Set-Content "android\app\src\main\assets\www\index.html" -NoNewline -Encoding UTF8
    (Get-Content "README.md" -Raw) -replace 'version-\d+\.\d+\.\d+-0078ff', "version-$Version-0078ff" -replace 'Versión \d+\.\d+\.\d+', "Versión $Version" | Set-Content "README.md" -NoNewline -Encoding UTF8

    if (Test-Path "dist\DocuMorphPro") { Remove-Item "dist\DocuMorphPro" -Recurse -Force -ErrorAction SilentlyContinue }
    Write-Host "[2/5] Compilando versión Windows y ejecutando pruebas..." -ForegroundColor Cyan
    & (Join-Path $PSScriptRoot "build.ps1")

    Write-Host "[3/5] Compilando Android APK..." -ForegroundColor Cyan
    $SdkBase = Join-Path $env:LOCALAPPDATA "DocuMorphAndroidSDK"
    $JdkRoot = Join-Path $SdkBase "jdk17"
    $GradleRoot = Join-Path $SdkBase "gradle-8.7"
    $AndroidHome = Join-Path $SdkBase "android-sdk"
    if (-not (Test-Path (Join-Path $GradleRoot "bin\gradle.bat"))) {
        throw "No se encontró el SDK Android en $SdkBase."
    }
    $env:JAVA_HOME = $JdkRoot
    $env:ANDROID_HOME = $AndroidHome
    $env:ANDROID_SDK_ROOT = $AndroidHome
    $env:PATH = "$JdkRoot\bin;$GradleRoot\bin;$AndroidHome\build-tools\34.0.0;$env:PATH"

    Push-Location (Join-Path $Root "android")
    try {
        & gradle assembleRelease --no-daemon
        if ($LASTEXITCODE -ne 0) { throw "gradle assembleRelease falló." }
    } finally {
        Pop-Location
    }

    $apkOut = Join-Path $Root "artifacts\DocuMorphPro-Android.apk"
    Copy-Item (Join-Path $Root "android\app\build\outputs\apk\release\app-release.apk") $apkOut -Force
    & "$AndroidHome\build-tools\34.0.0\apksigner.bat" verify $apkOut
    if ($LASTEXITCODE -ne 0) { throw "apksigner verify falló." }

    $setupOut = Join-Path $Root "artifacts\DocuMorphPro-Setup.exe"
    if (-not (Test-Path $setupOut)) { throw "Falta $setupOut." }

    Write-Host "[4/5] Subiendo commit y tag v$Version a GitHub..." -ForegroundColor Cyan
    New-Item -ItemType Directory -Force -Path "uploads", "converted_files" | Out-Null
    Set-Content -Path "uploads\.gitkeep" -Value "" -NoNewline
    Set-Content -Path "converted_files\.gitkeep" -Value "" -NoNewline
    git add -A
    git commit -m "Release v$Version - $Message"
    git push origin main
    git tag "v$Version"
    git push origin "v$Version"

    Write-Host "[5/5] Publicando Release v$Version en GitHub..." -ForegroundColor Cyan
    $setupHash = (Get-FileHash $setupOut -Algorithm SHA256).Hash.ToLower()
    $apkHash = (Get-FileHash $apkOut -Algorithm SHA256).Hash.ToLower()
    $notes = @"
## DocuMorph Pro v$Version

### Novedades incluidas
- $Message

### Verificación
- ``python -m unittest discover -s tests -v`` — pruebas aprobadas.
- **SHA-256 (``DocuMorphPro-Setup.exe``):** ``$setupHash``
- **SHA-256 (``DocuMorphPro-Android.apk``):** ``$apkHash``
"@
    $notesFile = Join-Path $env:TEMP "dm_release_$Version.md"
    Set-Content -Path $notesFile -Value $notes -Encoding UTF8
    gh release create "v$Version" $setupOut $apkOut --title "DocuMorph Pro v$Version" --notes-file $notesFile
    Remove-Item $notesFile -Force

    Write-Host "Release v$Version publicado correctamente en GitHub." -ForegroundColor Green
} finally {
    Pop-Location
}
