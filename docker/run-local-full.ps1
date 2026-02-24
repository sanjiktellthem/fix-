$ErrorActionPreference = "Stop"

# Run WrenAI locally on Windows (Docker Compose) with local builds (UI + AI service).
# Usage:
#   cd docker
#   .\run-local-full.ps1

Write-Host "[WrenAI] Starting local stack (UI + AI service) ..." -ForegroundColor Cyan

# Compose files expect PROJECT_DIR to resolve .env/config.yaml/data mounts.
# If not set, default to this docker folder.
if (-Not $env:PROJECT_DIR -or $env:PROJECT_DIR.Trim() -eq "") {
  $env:PROJECT_DIR = $PSScriptRoot
  Write-Host "[WrenAI] PROJECT_DIR was not set. Using: $env:PROJECT_DIR" -ForegroundColor Yellow
}

# Ensure config.yaml exists (copied from example if needed)
$configPath = Join-Path $PSScriptRoot "config.yaml"
$examplePath = Join-Path $PSScriptRoot "config.example.yaml"

if (-Not (Test-Path $configPath)) {
  if (Test-Path $examplePath) {
    Copy-Item $examplePath $configPath
    Write-Host "[WrenAI] Created docker\config.yaml from config.example.yaml" -ForegroundColor Green
  } else {
    Write-Host "[WrenAI] ERROR: config.example.yaml not found" -ForegroundColor Red
    exit 1
  }
}

docker compose -f docker-compose.yaml -f docker-compose-dev.yaml -f docker-compose.local.yaml up -d --build

Write-Host "[WrenAI] UI: http://localhost:3000" -ForegroundColor Green
Write-Host "[WrenAI] Done." -ForegroundColor Green
