@echo off
chcp 65001 >nul
title Preparar Carpeta Lista para Memoria USB - Junior Sound
cd /d "%~dp0"

echo ====================================================================
echo   PREPARAR CARPETA PORTATIL PARA MEMORIA USB - JUNIOR SOUND
echo ====================================================================
echo.
echo Este archivo descargara Python 3.11.9 portatil, yt-dlp y FFmpeg
echo dentro de la subcarpeta "portable\" para que lleves TODO listo
echo en tu memoria USB a la otra computadora (incluso Windows 10 1909
echo sin WinGet ni internet rapido).
echo.
echo No modifica el inicio automatico de ESTA computadora.
echo.
pause

echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0instalar_portatil.ps1" -SoloPreparar
if %errorlevel% neq 0 (
    echo.
    echo [ERROR] No se pudo completar la descarga. Revisa tu conexion a internet
    echo y vuelve a intentar.
    echo.
    pause
    exit /b 1
)

echo.
echo ====================================================================
echo   LISTO PARA COPIAR A TU MEMORIA USB
echo ====================================================================
echo 1. Copia TODA esta carpeta "herramienta-windows" a tu memoria USB.
echo 2. En la computadora nueva, pegala en C:\JuniorSound\herramienta-windows\
echo 3. Haz doble clic en INSTALAR_TODO_AQUI.bat ^(termina en segundos^).
echo.
pause
exit /b 0
