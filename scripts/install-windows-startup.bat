@echo off
setlocal

set "SCRIPT_DIR=%~dp0"
for %%I in ("%SCRIPT_DIR%..") do set "APP_DIR=%%~fI"
set "ELECTRON_EXE=%APP_DIR%\node_modules\electron\dist\electron.exe"
set "STARTUP_VBS=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\Translate.vbs"

if not exist "%ELECTRON_EXE%" (
  if exist "%APP_DIR%\node_modules\electron\install.js" (
    echo Mengunduh binary Electron untuk Windows...
    node "%APP_DIR%\node_modules\electron\install.js"
  )
)

if not exist "%ELECTRON_EXE%" (
  echo Electron belum terpasang. Jalankan "npm install" terlebih dahulu di %APP_DIR%.
  pause
  exit /b 1
)

(
  echo Set shell = CreateObject^("WScript.Shell"^)
  echo shell.CurrentDirectory = "%APP_DIR%"
  echo shell.Run """%ELECTRON_EXE%"" ""%APP_DIR%""", 0, False
) > "%STARTUP_VBS%"

wscript.exe "%STARTUP_VBS%"
echo Translate background service berhasil dipasang dan dijalankan di Windows!
echo File startup: "%STARTUP_VBS%"
pause
