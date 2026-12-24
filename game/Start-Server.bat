@echo off
setlocal
title They Drown - Server
cd /d "%~dp0"

rem --- is the server already listening on 8901? ---
rem NOTE: /c: is required. Without it, findstr /r splits the pattern on spaces
rem and ORs the tokens (":8901" OR ".*LISTENING"), which matches every LISTENING line.
netstat -ano | findstr /r /c:":8901 .*LISTENING" >nul 2>&1
if not errorlevel 1 goto already

echo [they-drown] starting server (minimized window)...
start "they-drown-server" /min cmd /c "node server\server.js"

set /a tries=0
:waitloop
ping -n 2 127.0.0.1 >nul
netstat -ano | findstr /r /c:":8901 .*LISTENING" >nul 2>&1
if not errorlevel 1 goto up
set /a tries+=1
if %tries% lss 30 goto waitloop
echo [they-drown] ERROR: server did not start within 30s.
echo [they-drown] check the minimized "they-drown-server" window for errors.
pause
exit /b 1

:up
echo [they-drown] server is up: http://localhost:8901
start "" "http://localhost:8901/"
exit /b 0

:already
echo [they-drown] server already running: http://localhost:8901
exit /b 0