$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$DistDir = Join-Path $Root "dist\DocuMorphPro"
$ArtifactsDir = Join-Path $Root "artifacts"

if (-not (Test-Path (Join-Path $DistDir "DocuMorphPro.exe"))) {
    throw "No se encontro dist\DocuMorphPro\DocuMorphPro.exe. Ejecuta scripts\build.ps1 primero."
}

New-Item -ItemType Directory -Force -Path $ArtifactsDir | Out-Null

$PortableZip = Join-Path $ArtifactsDir "DocuMorphPro-Portable.zip"
if (Test-Path $PortableZip) { Remove-Item $PortableZip -Force }

Write-Host "[package] Creando $PortableZip ..." -ForegroundColor Cyan
Compress-Archive -Path $DistDir -DestinationPath $PortableZip -CompressionLevel Optimal

$InnoCandidates = @(
    "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe",
    "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe",
    "$env:ProgramFiles\Inno Setup 6\ISCC.exe"
)
$InnoPath = $InnoCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if ($InnoPath) {
    Write-Host "[package] Compilando instalador con Inno Setup 6 ($InnoPath)..." -ForegroundColor Cyan
    & $InnoPath "/O$ArtifactsDir" "/FDocuMorphPro-Setup" (Join-Path $Root "installer\DocuMorphPro.iss")
    if ($LASTEXITCODE -ne 0) { throw "ISCC fallo." }
} else {
    Write-Host "[package] Inno Setup 6 no detectado; se omite el instalador .exe local." -ForegroundColor Yellow
}

$HashesFile = Join-Path $ArtifactsDir "SHA256SUMS.txt"
Get-ChildItem $ArtifactsDir -File | Where-Object { $_.Name -ne "SHA256SUMS.txt" } | ForEach-Object {
    $h = (Get-FileHash $_.FullName -Algorithm SHA256).Hash
    "$h  $($_.Name)"
} | Set-Content -Path $HashesFile -Encoding UTF8

Write-Host "[package] Artefactos listos en $ArtifactsDir" -ForegroundColor Green
