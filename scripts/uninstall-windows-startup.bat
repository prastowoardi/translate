@echo off
setlocal

set "STARTUP_VBS=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\Translate.vbs"
if exist "%STARTUP_VBS%" (
  del /f /q "%STARTUP_VBS%"
  echo Startup Translate berhasil dihapus.
) else (
  echo Startup Translate tidak ditemukan.
)
pause
