@echo off
cd /d "%~dp0game"
start "" cmd /c "timeout /t 2 /nobreak >nul & start http://localhost:8901"
node server/server.js
if errorlevel 1 (
  echo.
  echo The game server stopped unexpectedly.
  pause
)