param(
    [Parameter(Mandatory = $true)]
    [ValidatePattern('^\d+\.\d+\.\d+$')]
    [string]$Version,

    [string]$Message = "Actualizacion de DocuMorph Pro"
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)

$ChOAcute = [char]0x00F3
$ChAAcute = [char]0x00E1
$ChEAcute = [char]0x00E9
$ChIAcute = [char]0x00ED
$ChUAcute = [char]0x00FA
$ChEmDash = [char]0x2014
$ChMidDot = [char]0x00B7

function Update-Utf8File {
    param(
        [string]$RelativePath,
        [scriptblock]$Transform
    )
    $fullPath = Join-Path $Root $RelativePath
    $content = [System.IO.File]::ReadAllText($fullPath, $Utf8NoBom)
    $updated = & $Transform $content
    [System.IO.File]::WriteAllText($fullPath, $updated, $Utf8NoBom)
}

Push-Location $Root

try {
    $parts = $Version.Split('.')
    $versionCode = ([int]$parts[0] * 100) + ([int]$parts[1] * 10) + [int]$parts[2]

    Write-Host "[1/5] Actualizando version a $Version (versionCode $versionCode)..." -ForegroundColor Cyan
    Update-Utf8File "app\updater.py" {
        param($text)
        $text -replace 'APP_VERSION = "\d+\.\d+\.\d+"', "APP_VERSION = `"$Version`""
    }
    Update-Utf8File "installer\DocuMorphPro.iss" {
        param($text)
        ($text `
            -replace '#define MyAppVersion "\d+\.\d+\.\d+"', "#define MyAppVersion `"$Version`"" `
            -replace 'VersionInfoVersion=\d+\.\d+\.\d+\.\d+', "VersionInfoVersion=$Version.0" `
            -replace 'VersionInfoProductVersion=\d+\.\d+\.\d+\.\d+', "VersionInfoProductVersion=$Version.0")
    }
    Update-Utf8File "android\app\build.gradle.kts" {
        param($text)
        ($text `
            -replace 'versionCode = \d+', "versionCode = $versionCode" `
            -replace 'versionName = "\d+\.\d+\.\d+"', "versionName = `"$Version`"")
    }
    Update-Utf8File "app\static\index.html" {
        param($text)
        $text -replace '<span class="update-label">v\d+\.\d+\.\d+</span>', "<span class=`"update-label`">v$Version</span>"
    }
    Update-Utf8File "android\app\src\main\assets\www\index.html" {
        param($text)
        $text -replace "Android aut${ChOAcute}nomo $ChMidDot v\d+\.\d+\.\d+", "Android aut${ChOAcute}nomo $ChMidDot v$Version" `
              -replace "Offline Android $ChMidDot v\d+\.\d+\.\d+", "Android aut${ChOAcute}nomo $ChMidDot v$Version"
    }
    Update-Utf8File "README.md" {
        param($text)
        ($text `
            -replace 'version-\d+\.\d+\.\d+-0078ff', "version-$Version-0078ff" `
            -replace "Versi${ChOAcute}n \d+\.\d+\.\d+", "Versi${ChOAcute}n $Version" `
            -replace "Versi${ChOAcute}n ``\d+\.\d+\.\d+``", "Versi${ChOAcute}n ``$Version``")
    }

    Write-Host "[2/5] Compilando version Windows y ejecutando pruebas..." -ForegroundColor Cyan
    & (Join-Path $PSScriptRoot "build.ps1")

    Write-Host "[3/5] Compilando Android APK..." -ForegroundColor Cyan
    $SdkBase = Join-Path $env:LOCALAPPDATA "DocuMorphAndroidSDK"
    $JdkRoot = Join-Path $SdkBase "jdk17"
    $GradleRoot = Join-Path $SdkBase "gradle-8.7"
    $AndroidHome = Join-Path $SdkBase "android-sdk"
    if (-not (Test-Path (Join-Path $GradleRoot "bin\gradle.bat"))) {
        throw "No se encontro el SDK Android en $SdkBase."
    }
    $env:JAVA_HOME = $JdkRoot
    $env:ANDROID_HOME = $AndroidHome
    $env:ANDROID_SDK_ROOT = $AndroidHome
    $env:PATH = "$JdkRoot\bin;$GradleRoot\bin;$AndroidHome\build-tools\34.0.0;$env:PATH"

    Push-Location (Join-Path $Root "android")
    try {
        & gradle assembleRelease --no-daemon
        if ($LASTEXITCODE -ne 0) { throw "gradle assembleRelease fallo." }
    } finally {
        Pop-Location
    }

    $apkOut = Join-Path $Root "artifacts\DocuMorphPro-Android.apk"
    Copy-Item (Join-Path $Root "android\app\build\outputs\apk\release\app-release.apk") $apkOut -Force
    & "$AndroidHome\build-tools\34.0.0\apksigner.bat" verify $apkOut
    if ($LASTEXITCODE -ne 0) { throw "apksigner verify fallo." }

    $setupOut = Join-Path $Root "artifacts\DocuMorphPro-Setup.exe"
    if (-not (Test-Path $setupOut)) { throw "Falta $setupOut." }

    Write-Host "[4/5] Subiendo commit y tag v$Version a GitHub..." -ForegroundColor Cyan
    git add -A
    git commit -m "Release v$Version - $Message"
    git push origin main
    git tag "v$Version"
    git push origin "v$Version"

    Write-Host "[5/5] Publicando Release v$Version en GitHub..." -ForegroundColor Cyan
    $setupHash = (Get-FileHash $setupOut -Algorithm SHA256).Hash.ToLower()
    $apkHash = (Get-FileHash $apkOut -Algorithm SHA256).Hash.ToLower()
    $setupMiB = "{0:N2} MiB" -f ((Get-Item $setupOut).Length / 1MB)
    $apkMiB = "{0:N2} MiB" -f ((Get-Item $apkOut).Length / 1MB)
    $notes = @"
### Novedades incluidas
- $Message

### Verificaci${ChOAcute}n
- ``python -m unittest discover -s tests -v`` $ChEmDash pruebas unitarias y de API aprobadas.
- ``python -m tests.check_pdf`` $ChEmDash comprobaciones funcionales aprobadas.
- ``PyInstaller`` + ``Inno Setup 6`` $ChEmDash **``DocuMorphPro-Setup.exe`` (``$setupMiB``)**.
- ``Gradle 8.7`` + ``apksigner verify`` $ChEmDash **``DocuMorphPro-Android.apk`` (``$apkMiB``, firma v2)**.
- **SHA-256 (``DocuMorphPro-Setup.exe``):** ``$setupHash``
- **SHA-256 (``DocuMorphPro-Android.apk``):** ``$apkHash``
"@
    $notesFile = Join-Path $env:TEMP "dm_release_$Version.md"
    [System.IO.File]::WriteAllText($notesFile, $notes, $Utf8NoBom)
    gh release create "v$Version" $setupOut $apkOut --title "DocuMorph Pro v$Version" --notes-file $notesFile
    Remove-Item $notesFile -Force

    Write-Host "Release v$Version publicado correctamente en GitHub." -ForegroundColor Green
} finally {
    Pop-Location
}
