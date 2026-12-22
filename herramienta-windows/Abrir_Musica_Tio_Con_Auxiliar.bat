@echo off
chcp 65001 >nul
cd /d "%~dp0"

REM Enlace de tu GitHub Pages:
set "APP_URL=https://joahancruz.github.io/MUSICA/"

REM Arranca el auxiliar en silencio en segundo plano
start "" wscript.exe "%~dp0iniciar_auxiliar_oculto.vbs"
timeout /t 1 >nul

REM Abre la app en Microsoft Edge en modo aplicacion
where msedge >nul 2>&1
if %errorlevel%==0 (
    start "" msedge --app="%APP_URL%"
    goto :eof
)

start "" "%APP_URL%"
