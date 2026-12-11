@echo off
"%LOCALAPPDATA%\WinampForSpotify\WinampVisHelper.exe" --uninstall
taskkill /IM WinampVisHelper.exe /F >nul 2>&1
