# Starts mock Ollama and the app (from source) on a fresh mock test profile, DevTools on port 9335.
# Usage: tests\run\restart-mock.ps1 [-Exe <path to a built Overwatch.exe>] [-VoiceModels]
# -VoiceModels copies Whisper small and Kokoro from your own app profile into the test profile (a copy; your profile
# is only read). Nothing is downloaded.
param([string]$Exe = '', [switch]$VoiceModels)
$proj = (Resolve-Path "$PSScriptRoot\..\..").Path
$sp = Join-Path $env:TEMP 'ollama-chat-tests'; New-Item -ItemType Directory -Force $sp | Out-Null
Get-Process electron, 'Overwatch', 'Ollama Chat' -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith("$proj\", [StringComparison]::OrdinalIgnoreCase) } | Stop-Process -Force -Confirm:$false
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'mock-ollama' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -Confirm:$false }
Start-Sleep 2
# 4.1: a relative path, because Start-Process does not quote arguments: a project folder with a space in its name
# ("E:\My Work\...") made node look for "E:\My" and the stand-in never started, so every suite after it ran nothing.
Start-Process node -ArgumentList 'tests\mock-ollama.mjs' -WorkingDirectory $proj -WindowStyle Hidden -RedirectStandardOutput (Join-Path $sp 'mock.log') -RedirectStandardError (Join-Path $sp 'mock.err')
# 4.1: say so and stop when the stand-in is not answering; before, the suites went on and quietly checked nothing.
$up = $false; for ($i = 0; $i -lt 20 -and -not $up; $i++) { try { $null = Invoke-RestMethod http://127.0.0.1:11500/api/version -TimeoutSec 2; $up = $true } catch { Start-Sleep -Milliseconds 500 } }
if (-not $up) { 'STAND-IN OLLAMA DID NOT START (see ' + (Join-Path $sp 'mock.err') + ')'; exit 1 }
$dir = Join-Path $sp 'testdata-mock-p5'
# rmdir takes a link inside the folder away without following it. Remove-Item -Recurse in PowerShell 5.1 can follow it,
# and people link voice-models to their own profile: that would delete their real models.
if (Test-Path $dir) { cmd /c rmdir /s /q $dir }
if (Test-Path $dir) { 'THE OLD TEST PROFILE COULD NOT BE REMOVED (is the app still open on it?): ' + $dir; exit 1 }
$env:OLLAMA_HOST = '127.0.0.1:11500'; $env:OLLAMA_CHAT_DATA_DIR = $dir; $env:OLLAMA_CHAT_DEBUG = '1'; $env:OLLAMA_CHAT_TEST_FREE_GB = '24'; $env:OLLAMA_CHAT_WHATSAPP_URL = 'http://127.0.0.1:11620'; $env:OLLAMA_CHAT_FACES_URL = 'http://127.0.0.1:11623';
if ($Exe) { Start-Process $Exe -ArgumentList '--remote-debugging-port=9335' -RedirectStandardOutput (Join-Path $sp 'app.log') -RedirectStandardError (Join-Path $sp 'app.err') }
else { Start-Process (Join-Path $proj 'node_modules\electron\dist\electron.exe') -ArgumentList '.', '--remote-debugging-port=9335' -WorkingDirectory $proj -RedirectStandardOutput (Join-Path $sp 'app.log') -RedirectStandardError (Join-Path $sp 'app.err') }
$ready = $false
for ($i = 0; $i -lt 40 -and -not $ready; $i++) { Start-Sleep 1; try { if ((Invoke-RestMethod http://127.0.0.1:9335/json) | Where-Object type -eq 'page') { $ready = $true } } catch {} }
if (-not $ready) { 'THE APP DID NOT START (see ' + (Join-Path $sp 'app.err') + ')'; exit 1 }
'ready'
Start-Sleep 3
if ($VoiceModels) {
  $src = Join-Path $env:APPDATA 'ollama-chat-desktop\voice-models'
  $dst = Join-Path $sp 'testdata-mock-p5\voice-models'
  if (Test-Path "$src\Xenova\whisper-small") {
    New-Item -ItemType Directory -Force "$dst\Xenova", "$dst\onnx-community" | Out-Null
    Copy-Item "$src\Xenova\whisper-small" "$dst\Xenova\" -Recurse -Force
    Copy-Item "$src\onnx-community\Kokoro-82M-v1.0-ONNX" "$dst\onnx-community\" -Recurse -Force
    # 4.1 beta 6: Whisper large v3 turbo too, when you have downloaded it in your own app.
    if (Test-Path "$src\onnx-community\whisper-large-v3-turbo") { Copy-Item "$src\onnx-community\whisper-large-v3-turbo" "$dst\onnx-community\" -Recurse -Force }
    'voice models copied'
  } else { 'no voice models in your profile to copy' }
}
exit 0   # the scripts that call this one look at the exit code
