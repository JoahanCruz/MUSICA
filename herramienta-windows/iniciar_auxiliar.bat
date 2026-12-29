@echo off
title Auxiliar de Junior Sound (Puerto 47821)
cd /d "%~dp0"

REM Si habia una version vieja corriendo en el puerto 47821, cerrarla para arrancar la actual
powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort 47821 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }" >nul 2>&1

if exist "%~dp0portable\python\python.exe" (
    "%~dp0portable\python\python.exe" "%~dp0auxiliar_musica_tio.py"
    goto :end
)

where python >nul 2>&1
if %errorlevel%==0 (
    python "%~dp0auxiliar_musica_tio.py"
    goto :end
)

where py >nul 2>&1
if %errorlevel%==0 (
    py "%~dp0auxiliar_musica_tio.py"
    goto :end
)

echo.
echo No se encontro Python en esta computadora.
echo Ejecuta INSTALAR_TODO_AQUI.bat para preparar todo automaticamente (no usa WinGet).
pause

:end
