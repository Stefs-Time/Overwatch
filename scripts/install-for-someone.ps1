<#
.SYNOPSIS
  Sets up Overwatch on this computer in one go.

.DESCRIPTION
  1. Installs Ollama if it is missing (winget, or the official installer as a fallback).
  2. Starts the Ollama service and waits until it answers.
  3. Downloads one or more starter models.
  4. Silently installs "Overwatch Setup *.exe" found next to this script (or -InstallerPath).

  Safe to run again: steps that are already done are skipped.

.EXAMPLE
  .\install-for-someone.ps1
.EXAMPLE
  .\install-for-someone.ps1 -Models qwen3:4b,llama3.2
.EXAMPLE
  .\install-for-someone.ps1 -SkipModels -InstallerPath 'D:\Overwatch Setup 1.1.0.exe'
#>
[CmdletBinding()]
param(
  [string[]]$Models = @('llama3.2'),
  [string]$InstallerPath = '',
  [switch]$SkipModels,
  [switch]$SkipApp
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'   # Invoke-WebRequest is much faster without the progress bar
$OllamaApi = 'http://127.0.0.1:11434'

function Write-Step($text) { Write-Host ''; Write-Host "==> $text" -ForegroundColor Cyan }
function Write-Ok($text)   { Write-Host "    $text" -ForegroundColor Green }
function Write-Note($text) { Write-Host "    $text" -ForegroundColor Yellow }

function Find-Ollama {
  $command = Get-Command ollama -ErrorAction SilentlyContinue
  if ($command) { return $command.Source }
  foreach ($candidate in @("$env:LOCALAPPDATA\Programs\Ollama\ollama.exe", "$env:ProgramFiles\Ollama\ollama.exe")) {
    if (Test-Path $candidate) { return $candidate }
  }
  return $null
}

function Test-OllamaApi {
  try { Invoke-RestMethod -Uri "$OllamaApi/api/version" -TimeoutSec 3 | Out-Null; return $true } catch { return $false }
}

function Update-SessionPath {
  $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
}

# "-Models a,b" arrives as one string when launched through Install.cmd, so split it here.
$Models = @($Models | ForEach-Object { $_ -split '[,; ]' } | ForEach-Object { $_.Trim() } | Where-Object { $_ })

Write-Host 'Overwatch setup' -ForegroundColor White
Write-Host '-----------------'
$memoryGB = [math]::Round((Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory / 1GB)
Write-Host "This computer has about $memoryGB GB of memory."
if ($memoryGB -lt 8) { Write-Note 'Under 8 GB: small models such as llama3.2:1b or qwen3:1.7b will run best.' }

# 1. Ollama ------------------------------------------------------------------
Write-Step 'Checking for Ollama'
$ollama = Find-Ollama
if (-not $ollama) {
  if (Get-Command winget -ErrorAction SilentlyContinue) {
    Write-Host '    Installing Ollama with winget...'
    winget install --id Ollama.Ollama -e --accept-source-agreements --accept-package-agreements
  } else {
    Write-Host '    winget is not available; downloading the official installer...'
    $setup = Join-Path $env:TEMP 'OllamaSetup.exe'
    Invoke-WebRequest -Uri 'https://ollama.com/download/OllamaSetup.exe' -OutFile $setup -UseBasicParsing
    # Run it only when Windows confirms it is the untouched file signed by Ollama.
    $signature = Get-AuthenticodeSignature -FilePath $setup
    if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'Ollama') {
      Remove-Item $setup -Force -ErrorAction SilentlyContinue
      throw 'The downloaded Ollama installer is not signed by Ollama, so it was not run. Download it yourself from https://ollama.com/download/windows.'
    }
    Start-Process -FilePath $setup -ArgumentList '/SILENT', '/NORESTART' -Wait
  }
  Update-SessionPath
  $ollama = Find-Ollama
  if (-not $ollama) { throw 'Ollama did not install. Download it from https://ollama.com/download/windows, install it, then run this script again.' }
}
Write-Ok "Ollama found: $ollama"

# 2. Start the service -------------------------------------------------------
Write-Step 'Starting Ollama'
if (-not (Test-OllamaApi)) {
  $trayApp = Join-Path (Split-Path $ollama) 'ollama app.exe'
  if (Test-Path $trayApp) { Start-Process -FilePath $trayApp }
  else { Start-Process -FilePath $ollama -ArgumentList 'serve' -WindowStyle Hidden }
  for ($i = 0; $i -lt 60 -and -not (Test-OllamaApi); $i++) { Start-Sleep -Milliseconds 500 }
}
if (-not (Test-OllamaApi)) { throw "Ollama did not start. Open 'Ollama' from the Start menu, then run this script again." }
Write-Ok 'Ollama is running'

# 3. Models ------------------------------------------------------------------
if ($SkipModels -or -not $Models.Count) {
  Write-Step 'Skipping model downloads'
} else {
  foreach ($model in $Models) {
    Write-Step "Downloading model $model (this can take several minutes)"
    & $ollama pull $model
    if ($LASTEXITCODE -eq 0) { Write-Ok "$model is ready" }
    else { Write-Note "Could not download $model. You can retry later in Overwatch (Models in the menu) or run: ollama pull $model" }
  }
}

# 4. Overwatch -------------------------------------------------------------
if ($SkipApp) {
  Write-Step 'Skipping the Overwatch app'
} else {
  Write-Step 'Installing Overwatch'
  if (-not $InstallerPath -and $PSScriptRoot) {
    $InstallerPath = Get-ChildItem -Path $PSScriptRoot -Filter 'Overwatch Setup*.exe' -ErrorAction SilentlyContinue |
      Sort-Object LastWriteTime -Descending | Select-Object -First 1 -ExpandProperty FullName
  }
  if ($InstallerPath -and (Test-Path $InstallerPath)) {
    Write-Host "    Running $(Split-Path $InstallerPath -Leaf) silently..."
    Start-Process -FilePath $InstallerPath -ArgumentList '/S' -Wait
    $appExe = "$env:LOCALAPPDATA\Programs\Overwatch\Overwatch.exe"
    if (Test-Path $appExe) {
      Write-Ok 'Overwatch is installed (Start menu and desktop shortcut).'
      Start-Process -FilePath $appExe
    } else {
      Write-Ok 'Installer finished. Open Overwatch from the Start menu.'
    }
  } else {
    Write-Note "No 'Overwatch Setup *.exe' was found next to this script."
    Write-Note 'Copy the setup file into this folder and run again, or pass -InstallerPath "<path to setup exe>".'
  }
}

Write-Host ''
Write-Host 'All done.' -ForegroundColor Green
Write-Host 'In Overwatch, pick a model at the top and start chatting. Models in the menu downloads more.'
