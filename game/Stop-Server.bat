@echo off
setlocal
title They Drown - Stop Server

echo [they-drown] looking for a server listening on port 8901...
powershell -NoProfile -Command "$c = Get-NetTCPConnection -LocalPort 8901 -State Listen -ErrorAction SilentlyContinue; if ($c) { $c | Select-Object -ExpandProperty OwningProcess -Unique | ForEach-Object { Write-Host ('[they-drown] stopping process ' + $_); Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue }; Write-Host '[they-drown] server stopped.' } else { Write-Host '[they-drown] no server running on port 8901.' }"
exit /b 0