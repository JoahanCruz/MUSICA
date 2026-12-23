@echo off
title Auxiliar de Junior Sound (Puerto 47821)
cd /d "%~dp0"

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
echo Revisa el archivo INSTRUCCIONES_WINDOWS.md para instalarlo en 1 paso.
pause

:end
 