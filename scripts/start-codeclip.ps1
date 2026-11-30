# Checks the local tools, installs declared dependencies, builds, and starts CodeClip.
# It does not download Ollama or a model. Run it from anywhere.

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $Root

function Fail($Message) {
  Write-Error $Message
  exit 1
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Fail "Node.js 22.12 or newer is required. Install it, then run this script again."
}
if (-not (Get-Command npm.cmd -ErrorAction SilentlyContinue)) {
  Fail "npm.cmd was not found. Install Node.js, then run this script again."
}

function CodeClipState {
  try {
    $health = Invoke-RestMethod -Uri "http://127.0.0.1:8787/api/health" -TimeoutSec 3
    if ($health.express -eq $true) { return "running" }
    return "occupied"
  } catch {
    if ($_.Exception.Response) { return "occupied" }
    return "down"
  }
}

$AppUrl = "http://127.0.0.1:8787/CodeClip/"
$Existing = CodeClipState
if ($Existing -eq "running") {
  Write-Host "CodeClip is already running. Opening $AppUrl"
  Start-Process $AppUrl
  exit 0
}
if ($Existing -eq "occupied") {
  Fail "Port 8787 is in use, but it is not answering as CodeClip. This script did not stop that process."
}

$OllamaUp = $false
try {
  $tags = Invoke-RestMethod -Uri "http://127.0.0.1:11434/api/tags" -TimeoutSec 5
  $OllamaUp = $true
} catch {
  Write-Host "Ollama is not answering on 127.0.0.1:11434."
  if (-not (Get-Command ollama -ErrorAction SilentlyContinue)) {
    Fail "Install Ollama from its own site, run 'ollama pull qwen3-vl:4b-instruct', then start this script again. Manual transcription still works with 'npm.cmd start' after a build."
  }
  Write-Host "Starting the existing Ollama service. This does not download a model."
  Start-Process -FilePath "ollama" -ArgumentList "serve" -WindowStyle Hidden
  $deadline = (Get-Date).AddSeconds(20)
  while ((Get-Date) -lt $deadline) {
    Start-Sleep -Seconds 1
    try {
      $tags = Invoke-RestMethod -Uri "http://127.0.0.1:11434/api/tags" -TimeoutSec 3
      $OllamaUp = $true
      break
    } catch {
      $OllamaUp = $false
    }
  }
}

if (-not $OllamaUp) {
  Fail "Ollama did not start on 127.0.0.1:11434. Start the Ollama app, or run 'ollama serve' in its own terminal if nothing is already listening."
}

$names = @($tags.models | ForEach-Object { $_.name })
if ($names -notcontains "qwen3-vl:4b-instruct") {
  Fail "qwen3-vl:4b-instruct is not installed. Run 'ollama pull qwen3-vl:4b-instruct' once, then start this script again. An already installed model is not downloaded."
}

Write-Host "Installing declared dependencies..."
& npm.cmd ci
if ($LASTEXITCODE -ne 0) { Fail "npm.cmd ci failed." }

Write-Host "Building the production app..."
& npm.cmd run build
if ($LASTEXITCODE -ne 0) { Fail "npm.cmd run build failed." }

Write-Host "Starting the loopback companion and the production app at $AppUrl"
Write-Host "Cloud fallback stays off unless .env enables it. Do not publish ports 8787 or 11434."
Start-Process -FilePath "cmd.exe" -ArgumentList "/k","npm.cmd start" -WorkingDirectory $Root
$deadline = (Get-Date).AddSeconds(30)
$ready = $false
while ((Get-Date) -lt $deadline) {
  Start-Sleep -Seconds 1
  if ((CodeClipState) -eq "running") {
    $ready = $true
    break
  }
}
if (-not $ready) {
  Fail "CodeClip did not answer at $AppUrl. The companion window was left open if it started. No other process was stopped."
}
Start-Process $AppUrl
Write-Host "Opened $AppUrl"
