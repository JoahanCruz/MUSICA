@echo off
chcp 65001 >nul
set "SHORTCUT_PATH=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\MusicaTioAuxiliar.lnk"

if exist "%SHORTCUT_PATH%" (
    del /q "%SHORTCUT_PATH%"
    echo Inicio automatico desactivado correctamente.
) else (
    echo El inicio automatico no estaba instalado.
)

pause
