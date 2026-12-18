@echo off
rem Double-click this file to set up Ollama + Overwatch on this computer.
rem Keep it in the same folder as install-for-someone.ps1 and "Overwatch Setup *.exe".
title Overwatch setup
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-for-someone.ps1" %*
echo.
if errorlevel 1 (
  echo Setup stopped with an error. Read the message above, fix it, and run Install.cmd again.
) else (
  echo Setup finished.
)
pause
