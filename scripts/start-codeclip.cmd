@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-codeclip.ps1" %*
exit /b %ERRORLEVEL%
