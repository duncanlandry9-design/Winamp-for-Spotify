@echo off
rem Stop an older running copy so it can be replaced.
taskkill /IM WinampVisHelper.exe /F >nul 2>&1
timeout /t 1 /nobreak >nul
"%~dp0WinampVisHelper.exe" --install
