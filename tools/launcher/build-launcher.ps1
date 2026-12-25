# Builds TheyDrown.exe (launcher) and copies it to the project root and the Desktop.
# Usage: pwsh -File build-launcher.ps1
$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$root = Resolve-Path (Join-Path $here "..\..")
$csc = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if (-not (Test-Path $csc)) { throw "csc.exe not found at $csc" }

$exe = Join-Path $here "TheyDrown.exe"
$ico = Join-Path $here "theydrown.ico"

# --- optional icon (System.Drawing); skip silently if unavailable ---
if (Test-Path $ico) {
    & $csc /nologo /target:exe "/out:$exe" "/win32icon:$ico" (Join-Path $here "TheyDrown.cs")
} else {
    & $csc /nologo /target:exe "/out:$exe" (Join-Path $here "TheyDrown.cs")
}
if ($LASTEXITCODE -ne 0) { throw "compile failed" }

# --- deploy: project root (README references it) + Desktop ---
Copy-Item $exe (Join-Path $root "TheyDrown.exe") -Force
$desktop = [Environment]::GetFolderPath("Desktop")
Copy-Item $exe (Join-Path $desktop "TheyDrown.exe") -Force
Write-Host "Built and deployed:"
Write-Host "  $exe"
Write-Host "  $(Join-Path $root 'TheyDrown.exe')"
Write-Host "  $(Join-Path $desktop 'TheyDrown.exe')"