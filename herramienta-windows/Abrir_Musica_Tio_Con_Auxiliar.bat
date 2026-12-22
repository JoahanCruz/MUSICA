@echo off
chcp 65001 >nul
cd /d "%~dp0"

REM Cambia esta direccion por la de tu GitHub Pages cuando la subas:
set "APP_URL=https://TU_USUARIO.github.io/musica-tio/"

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
