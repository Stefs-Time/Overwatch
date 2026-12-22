<#
.SYNOPSIS
  Builds the Overwatch installer and packs a ready-to-share install kit.

.DESCRIPTION
  Run from anywhere on the build PC (needs Node.js LTS). Produces:
    outputs\share\Overwatch <version>\           (folder to copy to a USB drive)
    outputs\share\Overwatch-<version>-install-kit.zip
  The recipient double-clicks Install.cmd inside the kit.

.EXAMPLE
  .\scripts\build-share-bundle.ps1
.EXAMPLE
  .\scripts\build-share-bundle.ps1 -SkipBuild     # reuse the last installer build
#>
[CmdletBinding()]
param([switch]$SkipBuild)

$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw 'Node.js is not installed. Install it with:  winget install OpenJS.NodeJS.LTS   then open a new PowerShell window and run this again.'
}

$version = (Get-Content (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).version

if (-not $SkipBuild) {
  Write-Host '==> Installing dependencies' -ForegroundColor Cyan
  npm.cmd install
  if ($LASTEXITCODE -ne 0) { throw 'npm install failed.' }
  Write-Host '==> Building the Windows installer' -ForegroundColor Cyan
  npm.cmd run dist
  if ($LASTEXITCODE -ne 0) { throw 'The installer build failed.' }
}

$setup = Join-Path $root "outputs\installer\Overwatch Setup $version.exe"
if (-not (Test-Path $setup)) { throw "Installer not found: $setup. Run without -SkipBuild." }

$shareRoot = Join-Path $root 'outputs\share'
$bundle = Join-Path $shareRoot "Overwatch $version"
if (Test-Path $bundle) { Remove-Item $bundle -Recurse -Force }
New-Item -ItemType Directory -Force -Path $bundle | Out-Null

Copy-Item $setup $bundle
Copy-Item (Join-Path $PSScriptRoot 'Install.cmd') $bundle
Copy-Item (Join-Path $PSScriptRoot 'install-for-someone.ps1') $bundle
Copy-Item (Join-Path $root 'LICENSE') (Join-Path $bundle 'LICENSE.txt')
Copy-Item (Join-Path $root 'NOTICE') (Join-Path $bundle 'NOTICE.txt')
@"
Overwatch $version - install kit
==================================

On the computer you are setting up:
  1. Copy this whole folder there (or run it from a USB drive).
  2. Double-click Install.cmd.
     It installs Ollama, downloads a starter model (about 2 GB), and installs Overwatch.

Choose other models (PowerShell, in this folder):
  .\install-for-someone.ps1 -Models qwen3:4b,llama3.2

Just the app (Ollama already set up):
  Double-click "Overwatch Setup $version.exe"

Windows SmartScreen may warn because the installer is not code-signed:
click "More info" -> "Run anyway".
"@ | Set-Content -Path (Join-Path $bundle 'READ ME FIRST.txt') -Encoding UTF8

$zip = Join-Path $shareRoot "Overwatch-$version-install-kit.zip"
Compress-Archive -Path (Join-Path $bundle '*') -DestinationPath $zip -Force

Write-Host ''
Write-Host "Install kit ready:" -ForegroundColor Green
Write-Host "  Folder: $bundle"
Write-Host "  Zip:    $zip"
if (-not $env:CI) { Start-Process explorer.exe $shareRoot }
