@echo off
setlocal
title Install Holon
if not exist "%~dp0install.sh" (
  echo Extract the entire ZIP first, then open Install-Holon.cmd.
  pause
  exit /b 1
)
if not exist "%SystemRoot%\System32\wsl.exe" (
  echo Install WSL 2 and a Linux distribution, then enable Docker Desktop integration.
  pause
  exit /b 1
)
"%SystemRoot%\System32\wsl.exe" --cd "%~dp0." --exec /bin/bash ./install.sh %*
set "result=%ERRORLEVEL%"
if not "%result%"=="0" echo Setup stopped. Check the output above and your default WSL distribution.
pause
exit /b %result%
