@echo off
chcp 65001 >nul
cd /d "%~dp0"

set "STARTUP_DIR=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"
set "TARGET_VBS=%~dp0iniciar_auxiliar_oculto.vbs"
set "SHORTCUT_PATH=%STARTUP_DIR%\MusicaTioAuxiliar.lnk"

powershell -NoProfile -Command "$ws = New-Object -ComObject WScript.Shell; $sc = $ws.CreateShortcut('%SHORTCUT_PATH%'); $sc.TargetPath = 'wscript.exe'; $sc.Arguments = '\"%TARGET_VBS%\"'; $sc.WorkingDirectory = '%~dp0'; $sc.Description = 'Auxiliar local de Musica Tio'; $sc.Save()"

echo.
echo Listo. El Auxiliar de Junior Sound se iniciara solo y en silencio cada vez que enciendas Windows.
echo Reiniciando el auxiliar ahora mismo...
powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort 47821 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }" >nul 2>&1
start "" wscript.exe "%TARGET_VBS%"
echo.
timeout /t 3 >nul
