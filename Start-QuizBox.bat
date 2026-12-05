@echo off
title QuizBox - Offline Classroom Server
cd /d "%~dp0"

where node >nul 2>nul
if %errorlevel% neq 0 (
  echo.
  echo [QuizBox] Node.js is not installed on this computer.
  echo Please install Node.js LTS from https://nodejs.org ^(one-time setup^).
  echo.
  pause
  exit /b 1
)

echo Starting QuizBox Offline Classroom Server...
echo Opening Teacher Portal in your browser...
start "" cmd /c "timeout /t 1 /nobreak >nul && start http://localhost:8080/admin"
node server.js
pause
