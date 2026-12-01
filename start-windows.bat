@echo off
chcp 65001 >nul
rem مشغّل مُستبين لنظام ويندوز: يقدّم هذا المجلد على 127.0.0.1 فقط باستخدام PowerShell المدمج. لا يحتاج تثبيتاً.
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\serve.ps1" -Root "%~dp0."
if errorlevel 1 (
  echo.
  echo تعذّر تشغيل الخادم المحلي. افتح الملف app.html بالنقر المزدوج عليه؛ التطبيق يعمل كاملاً دون خادم.
  pause
)
