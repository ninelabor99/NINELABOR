@echo off
chcp 65001 >nul
title NINE Virtual Office
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Install the LTS version from https://nodejs.org and try again.
  pause
  exit /b 1
)

if not exist node_modules (
  echo First run: installing packages. This takes 1-2 minutes...
  call npm.cmd install
  if errorlevel 1 (
    echo Package install failed. Check the messages above.
    pause
    exit /b 1
  )
)

call npm.cmd run office
pause
