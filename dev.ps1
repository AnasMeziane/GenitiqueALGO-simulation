<#
.SYNOPSIS
  Start a clean RouteLab dev environment: stop old instances, free the ports,
  then run the backend (uvicorn) and the frontend (Vite) together.

.EXAMPLE
  .\dev.ps1                 # backend :8000, frontend :5173
  .\dev.ps1 -Open           # ... and open the browser when ready
  .\dev.ps1 -CleanOnly      # only stop running instances and free the ports
  .\dev.ps1 -ApiPort 8010 -WebPort 5180

  Press Ctrl+C to stop both servers.
#>
param(
  [int]$ApiPort = 8000,
  [int]$WebPort = 5173,
  [switch]$Open,
  [switch]$CleanOnly
)

$ErrorActionPreference = "Stop"
$Root = $PSScriptRoot
$Backend = Join-Path $Root "backend"
$Frontend = Join-Path $Root "frontend"

function Write-Step($msg) { Write-Host "==> $msg" -ForegroundColor Cyan }

function Stop-Tree([int]$ProcessId, [string]$why) {
  $p = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue
  if (-not $p) { return }
  Write-Host "    stopping PID $ProcessId ($($p.ProcessName)) - $why" -ForegroundColor Yellow
  & taskkill.exe /PID $ProcessId /T /F *> $null
}

function Clear-DevServers {
  Write-Step "Cleaning up running RouteLab instances"
  # 1. Any uvicorn serving RouteLab, and any Vite started from this repo, whatever its port.
  $procs = Get-CimInstance Win32_Process -Filter "Name='python.exe' or Name='node.exe' or Name='pythonw.exe'"
  foreach ($p in $procs) {
    $cmd = "$($p.CommandLine)"
    if ($cmd -match "routelab\.api\.app" -or ($cmd -match "vite" -and $cmd -like "*$Frontend*")) {
      Stop-Tree $p.ProcessId "RouteLab dev server"
    }
  }
  # 2. Whatever still listens on the two ports.
  foreach ($port in $ApiPort, $WebPort) {
    Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue |
      Select-Object -ExpandProperty OwningProcess -Unique |
      Where-Object { $_ -gt 4 } |
      ForEach-Object { Stop-Tree $_ "listening on port $port" }
  }
  # 3. Wait until the ports are really free.
  foreach ($port in $ApiPort, $WebPort) {
    for ($i = 0; $i -lt 20; $i++) {
      if (-not (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue)) { break }
      Start-Sleep -Milliseconds 250
    }
    if (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue) {
      throw "Port $port is still in use; close the program using it and retry."
    }
  }
  Write-Host "    ports $ApiPort and $WebPort are free" -ForegroundColor Green
}

function Wait-Http([string]$url, [int]$seconds) {
  $deadline = (Get-Date).AddSeconds($seconds)
  while ((Get-Date) -lt $deadline) {
    try { Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 2 | Out-Null; return $true } catch { Start-Sleep -Milliseconds 500 }
  }
  return $false
}

Clear-DevServers
if ($CleanOnly) { return }

# Backend Python: prefer backend\.venv if present.
$Python = Join-Path $Backend ".venv\Scripts\python.exe"
if (-not (Test-Path $Python)) { $Python = (Get-Command python -ErrorAction Stop).Source }

if (-not (Test-Path (Join-Path $Frontend "node_modules"))) {
  Write-Step "Installing frontend dependencies (first run)"
  Push-Location $Frontend; try { & npm.cmd install } finally { Pop-Location }
}

$api = $null; $web = $null
try {
  Write-Step "Starting backend  -> http://localhost:$ApiPort"
  $api = Start-Process -FilePath $Python -ArgumentList "-m", "uvicorn", "routelab.api.app:app", "--port", "$ApiPort" `
    -WorkingDirectory $Backend -NoNewWindow -PassThru

  Write-Step "Starting frontend -> http://localhost:$WebPort"
  $env:ROUTELAB_API = "http://127.0.0.1:$ApiPort"   # Vite proxies /api here
  $web = Start-Process -FilePath "cmd.exe" -ArgumentList "/c", "npm run dev -- --port $WebPort --strictPort" `
    -WorkingDirectory $Frontend -NoNewWindow -PassThru

  $apiOk = Wait-Http "http://127.0.0.1:$ApiPort/docs" 60
  $webOk = Wait-Http "http://localhost:$WebPort" 60
  Write-Host ""
  Write-Host ("  Backend  http://localhost:$ApiPort/docs   " + $(if ($apiOk) { "ready" } else { "NOT RESPONDING" })) -ForegroundColor $(if ($apiOk) { "Green" } else { "Red" })
  Write-Host ("  Frontend http://localhost:$WebPort        " + $(if ($webOk) { "ready" } else { "NOT RESPONDING" })) -ForegroundColor $(if ($webOk) { "Green" } else { "Red" })
  Write-Host "  Press Ctrl+C to stop both." -ForegroundColor DarkGray
  Write-Host ""
  if ($Open -and $webOk) { Start-Process "http://localhost:$WebPort" }

  while (-not $api.HasExited -and -not $web.HasExited) { Start-Sleep -Seconds 1 }
  if ($api.HasExited) { Write-Host "Backend exited (code $($api.ExitCode)); stopping frontend." -ForegroundColor Red }
  if ($web.HasExited) { Write-Host "Frontend exited (code $($web.ExitCode)); stopping backend." -ForegroundColor Red }
}
finally {
  Write-Step "Stopping servers"
  if ($api) { Stop-Tree $api.Id "backend" }
  if ($web) { Stop-Tree $web.Id "frontend" }
}
