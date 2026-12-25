@echo off
title They Drown - Babylon C
cd /d "%~dp0"

rem --- is the game server already listening on 8901? ---
netstat -ano | findstr /r ":8901 .*LISTENING" >nul 2>&1
if not errorlevel 1 goto open

echo [they-drown] server not running - starting it (minimized window)...
start "they-drown-server" /min cmd /c "node server\server.js"

:waitloop
timeout /t 1 /nobreak >nul
netstat -ano | findstr /r ":8901 .*LISTENING" >nul 2>&1
if errorlevel 1 goto waitloop

:open
echo [they-drown] opening http://localhost:8901/
start "" "http://localhost:8901/"
exit /b 0