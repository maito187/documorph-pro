@echo off
setlocal
title DocuMorph Pro
cd /d "%~dp0"

if exist "dist\DocuMorphPro\DocuMorphPro.exe" goto ejecutable
if exist ".venv\Scripts\python.exe" goto entorno_local
where py >nul 2>nul
if not errorlevel 1 goto lanzador_python
where python >nul 2>nul
if not errorlevel 1 goto python_sistema
goto sin_python

:ejecutable
start "" "dist\DocuMorphPro\DocuMorphPro.exe" %*
if errorlevel 1 goto error_ejecutable
exit /b 0

:entorno_local
if exist ".venv\Scripts\pythonw.exe" (
    start "" "%CD%\.venv\Scripts\pythonw.exe" run.py %*
    exit /b 0
)
".venv\Scripts\python.exe" run.py %*
goto resultado

:lanzador_python
where pyw >nul 2>nul
if not errorlevel 1 (
    start "" pyw -3 run.py %*
    exit /b 0
)
py -3 run.py %*
goto resultado

:python_sistema
where pythonw >nul 2>nul
if not errorlevel 1 (
    start "" pythonw run.py %*
    exit /b 0
)
python run.py %*
goto resultado

:resultado
set "APP_EXIT=%ERRORLEVEL%"
if "%APP_EXIT%"=="0" exit /b 0
echo.
echo [ERROR] No se pudo iniciar la aplicacion. Revisa el mensaje anterior.
echo Para instalar los componentes, consulta README.md.
pause
exit /b %APP_EXIT%

:error_ejecutable
echo [ERROR] No se pudo abrir dist\DocuMorphPro\DocuMorphPro.exe.
pause
exit /b 1

:sin_python
echo [ERROR] No se encontro la aplicacion compilada ni Python.
echo Usa la carpeta completa dist\DocuMorphPro o instala Python 3.12
echo y las dependencias indicadas en README.md.
pause
exit /b 1
