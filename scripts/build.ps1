param(
    [switch]$SkipTests
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
Push-Location $Root

try {
    . (Join-Path $PSScriptRoot "env.ps1")
    $Python = $env:DOCUMORPH_PYTHON

    if (-not $SkipTests) {
        Write-Host "[1/3] Ejecutando pruebas unitarias y de API..." -ForegroundColor Cyan
        & $Python -m unittest discover -s tests -v
        if ($LASTEXITCODE -ne 0) { throw "Las pruebas fallaron." }
    }

    Write-Host "[2/3] Compilando ejecutable con PyInstaller..." -ForegroundColor Cyan
    & $Python -m PyInstaller --noconfirm --clean DocuMorphPro.spec
    if ($LASTEXITCODE -ne 0) { throw "PyInstaller fallo." }

    Write-Host "[3/3] Empaquetando artefactos en artifacts/..." -ForegroundColor Cyan
    & (Join-Path $PSScriptRoot "package.ps1")
} finally {
    Pop-Location
}
