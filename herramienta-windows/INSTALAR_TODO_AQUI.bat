@echo off
chcp 65001 >nul
title Instalador Completo - Auxiliar de Junior Sound
cd /d "%~dp0"

echo ====================================================================
echo   INSTALADOR COMPLETO - AUXILIAR DE JUNIOR SOUND (WINDOWS)
echo ====================================================================
echo.
echo Este instalador preparara automaticamente la computadora con todo
echo lo necesario para descargar musica y letras desde enlaces de YouTube:
echo   1. Python 3
echo   2. yt-dlp (descargador de audio y subtitulos)
echo   3. FFmpeg (conversor a MP3 de alta calidad)
echo   4. Inicio automatico oculto cada vez que se encienda Windows
echo.
echo IMPORTANTE:
echo   - Necesitas conexion a internet para este paso (tarda 2 a 5 minutos).
echo   - Antes de continuar, asegurate de dejar esta carpeta en un lugar
echo     fijo donde no la vayan a mover ni borrar.
echo.
pause

REM Verificar que winget exista (incluido en Windows 10/11 actualizado)
where winget >nul 2>&1
if %errorlevel% neq 0 (
    echo.
    echo [ERROR] No se encontro "winget" en esta computadora.
    echo Abre Microsoft Store, busca "Instalador de aplicacion" ^(App Installer^),
    echo actualizalo y vuelve a ejecutar este archivo.
    echo.
    pause
    exit /b 1
)

echo.
echo [1/4] Revisando Python 3...
call :has_python
if %errorlevel% neq 0 (
    echo Instalando Python 3.12...
    winget install --id Python.Python.3.12 -e --source winget --accept-package-agreements --accept-source-agreements
) else (
    echo Python ya esta instalado.
)

echo.
echo [2/4] Revisando yt-dlp...
where yt-dlp >nul 2>&1
if %errorlevel% neq 0 (
    echo Instalando yt-dlp...
    winget install --id yt-dlp.yt-dlp -e --source winget --accept-package-agreements --accept-source-agreements
) else (
    echo yt-dlp ya esta instalado. Buscando actualizacion...
    yt-dlp -U
)

echo.
echo [3/4] Revisando FFmpeg ^(conversor a MP3^)...
where ffmpeg >nul 2>&1
if %errorlevel% neq 0 (
    echo Instalando FFmpeg...
    winget install --id yt-dlp.FFmpeg -e --source winget --accept-package-agreements --accept-source-agreements
    if %errorlevel% neq 0 (
        echo Intentando instalacion alternativa de FFmpeg...
        winget install --id Gyan.FFmpeg -e --source winget --accept-package-agreements --accept-source-agreements
    )
) else (
    echo FFmpeg ya esta instalado.
)

REM Actualizar PATH en esta misma ventana para detectar recien instalados
for /f "usebackq delims=" %%P in (`powershell -NoProfile -Command "[Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')"`) do set "PATH=%%P"

echo.
echo [4/4] Configurando inicio automatico con Windows...
call "%~dp0Instalar_Inicio_Automatico.bat"

echo.
echo ====================================================================
echo   RESUMEN DE INSTALACION
echo ====================================================================
call :has_python
if %errorlevel%==0 (echo   [OK] Python 3 listo) else (echo   [!] Python 3 no detectado aun - reinicia la compu)

where yt-dlp >nul 2>&1
if %errorlevel%==0 (echo   [OK] yt-dlp listo) else (echo   [!] yt-dlp no detectado aun - reinicia la compu)

where ffmpeg >nul 2>&1
if %errorlevel%==0 (echo   [OK] FFmpeg listo) else (echo   [!] FFmpeg no detectado aun - reinicia la compu)

echo   [OK] Inicio automatico silencioso configurado
echo.
echo Si acabas de instalar Python por primera vez, REINICIA la computadora
echo una vez para que Windows active todo automaticamente.
echo Despues abre Junior Sound -> Descargar Musica y veras el aviso verde:
echo   "Auxiliar de Windows conectado (YouTube MP3 + Letra)"
echo.
pause
exit /b 0

:has_python
where python >nul 2>&1
if %errorlevel%==0 (
    python --version >nul 2>&1
    if %errorlevel%==0 exit /b 0
)
where py >nul 2>&1
if %errorlevel%==0 (
    py -3 --version >nul 2>&1
    if %errorlevel%==0 exit /b 0
)
exit /b 1
