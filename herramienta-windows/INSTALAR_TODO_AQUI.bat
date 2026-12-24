@echo off
chcp 65001 >nul
title Instalador Completo - Auxiliar de Junior Sound
cd /d "%~dp0"

echo ====================================================================
echo   INSTALADOR COMPLETO - AUXILIAR DE JUNIOR SOUND (WINDOWS)
echo ====================================================================
echo.
echo Funciona en CUALQUIER Windows 10 u 11 (incluido Windows 10 1909)
echo SIN necesidad de Microsoft Store ni WinGet ni reiniciar la compu.
echo.
echo Si los archivos ya vienen en la carpeta "portable\", terminara
echo en pocos segundos y ni siquiera necesitara internet.
echo.
echo IMPORTANTE:
echo   - Antes de continuar, deja esta carpeta en un lugar fijo
echo     (por ejemplo: C:\JuniorSound\herramienta-windows\).
echo.
pause

echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0instalar_portatil.ps1"
if %errorlevel% neq 0 (
    echo.
    echo [ERROR] No se pudieron preparar todos los archivos necesarios.
    echo Verifica tu conexion a internet o copia la carpeta "herramienta-windows"
    echo ya preparada desde tu otra computadora (usando PREPARAR_PARA_USB.bat).
    echo.
    pause
    exit /b 1
)

echo.
echo [4/4] Configurando inicio automatico oculto con Windows...
call "%~dp0Instalar_Inicio_Automatico.bat"

echo.
echo ====================================================================
echo   RESUMEN DE INSTALACION
echo ====================================================================
if exist "%~dp0portable\python\python.exe" (
    echo   [OK] Python 3.11.9 portatil listo
) else (
    where python >nul 2>&1 && (echo   [OK] Python del sistema listo) || (echo   [!] Python no encontrado)
)

if exist "%~dp0portable\bin\yt-dlp.exe" (
    echo   [OK] yt-dlp portatil listo
) else (
    where yt-dlp >nul 2>&1 && (echo   [OK] yt-dlp del sistema listo) || (echo   [!] yt-dlp no encontrado)
)

if exist "%~dp0portable\bin\ffmpeg.exe" (
    echo   [OK] FFmpeg portatil listo
) else (
    where ffmpeg >nul 2>&1 && (echo   [OK] FFmpeg del sistema listo) || (echo   [AVISO] Sin FFmpeg ^(modo directo m4a/mp4^))
)

echo   [OK] Inicio automatico silencioso configurado
echo.
echo NO hace falta reiniciar la computadora.
echo Ya puedes abrir Junior Sound -^> Descargar Musica y veras el aviso verde:
echo   "Auxiliar de Windows conectado (Audio MP3 y Video MP4)"
echo.
pause
exit /b 0
