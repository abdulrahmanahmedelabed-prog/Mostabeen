@echo off
rem Mostabeen local launcher for Windows: serves this folder on http://127.0.0.1 only, using built-in PowerShell.
rem No installation needed. You can also simply double-click app.html.
chcp 65001 >nul
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\serve.ps1" -Root "%~dp0."
if errorlevel 1 (
  echo.
  echo Could not start the local server. Double-click app.html instead: the app works fully without a server.
  pause
)
