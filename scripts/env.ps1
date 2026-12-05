$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $PSScriptRoot
$VenvPython = Join-Path $Root ".venv\Scripts\python.exe"

if (Test-Path $VenvPython) {
    $env:DOCUMORPH_PYTHON = $VenvPython
    $VenvScripts = Split-Path -Parent $VenvPython
    if ($env:PATH -notlike "*$VenvScripts*") {
        $env:PATH = "$VenvScripts;$env:PATH"
    }
} else {
    $env:DOCUMORPH_PYTHON = "python"
}

Write-Host "[env] Python: $env:DOCUMORPH_PYTHON" -ForegroundColor Cyan
