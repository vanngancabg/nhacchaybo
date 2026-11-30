@echo off
chcp 65001 >nul
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\cap-nhat-nhac.ps1"
echo.
echo Xong! Bay gio ban co the day thu muc len GitHub.
pause
