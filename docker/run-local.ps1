$ErrorActionPreference = 'Stop'

Set-Location -Path (Split-Path -Parent $MyInvocation.MyCommand.Path)

Write-Host "[1/5] Checking Docker..." -ForegroundColor Cyan
try {
  docker info | Out-Null
} catch {
  # A common Windows issue: CLI is pointed at a non-desktop context.
  try {
    $ctx = (docker context show) 2>$null
    if ($ctx -and $ctx.Trim() -ne 'desktop-linux') {
      Write-Host "Docker context is '$ctx'. Switching to 'desktop-linux'..." -ForegroundColor Yellow
      docker context use desktop-linux | Out-Null
    }
    docker info | Out-Null
  } catch {
    Write-Host "Docker Desktop is not running (or Docker CLI can't connect). Start Docker Desktop and retry." -ForegroundColor Red
    Write-Host "Tip: Docker Desktop -> Settings -> General -> 'Use WSL 2 based engine' should be enabled." -ForegroundColor Yellow
    throw
  }
}

Write-Host "[2/5] Preparing .env, config.yaml and data folder..." -ForegroundColor Cyan

if (-not (Test-Path .\.env)) {
  Copy-Item .\.env.example .\.env
  # Fill USER_UUID if empty
  $envText = Get-Content .\.env -Raw
  if ($envText -match "(?m)^USER_UUID=\s*$") {
    $uuid = [guid]::NewGuid().ToString()
    $envText = $envText -replace "(?m)^USER_UUID=\s*$", "USER_UUID=$uuid"
    Set-Content -Path .\.env -Value $envText -NoNewline
  }
}

if (-not (Test-Path .\config.yaml)) {
  Copy-Item .\config.example.yaml .\config.yaml
}

New-Item -ItemType Directory -Force .\data | Out-Null

$envTextNow = Get-Content .\.env -Raw
if ($envTextNow -match "(?m)^OPENAI_API_KEY=\s*$") {
  Write-Host "\nNOTE: OPENAI_API_KEY is empty in docker/.env. The UI can start, but answers won't work until you set it." -ForegroundColor Yellow
  Write-Host "Edit docker/.env and set OPENAI_API_KEY=... then restart the ai service (or run this script again).\n" -ForegroundColor Yellow
}

Write-Host "[3/5] Building and starting services (local UI build enabled)..." -ForegroundColor Cyan
docker compose --env-file .env -f docker-compose.yaml -f docker-compose.local-ui.yaml up -d --build

Write-Host "[4/5] Current status:" -ForegroundColor Cyan
docker compose --env-file .env -f docker-compose.yaml -f docker-compose.local-ui.yaml ps

# Try to display the UI URL
$hostPort = "3000"
foreach ($line in (Get-Content .\.env)) {
  if ($line -match '^HOST_PORT=(\d+)$') { $hostPort = $Matches[1] }
}

Write-Host "[5/5] Open the UI: http://localhost:$hostPort" -ForegroundColor Green
