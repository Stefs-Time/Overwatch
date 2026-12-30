# Starts the app (from source) against the real Ollama on a fresh real test profile, DevTools on port 9337.
# Copies the tester folder first (tests work on the copy, never the original).
# Usage: tests\run\start-real.ps1 [-Tester <folder with your real test files and expected.json>]
# Without -Tester the copy already in %TEMP%\ollama-chat-tests\TesterFolder-copy is used as it is.
param([string]$Tester = '')
$proj = (Resolve-Path "$PSScriptRoot\..\..").Path
$sp = Join-Path $env:TEMP 'ollama-chat-tests'; New-Item -ItemType Directory -Force $sp | Out-Null
Get-Process electron -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith("$proj\", [StringComparison]::OrdinalIgnoreCase) } | Stop-Process -Force -Confirm:$false
Start-Sleep 2
$work = Join-Path $sp 'TesterFolder-copy'
if ($Tester -and (Test-Path $Tester) -and ((Resolve-Path $Tester).Path -ne $work)) {
  if (Test-Path $work) { cmd /c rmdir /s /q $work }   # does not follow links (see restart-mock.ps1)
  if (Test-Path $work) { "THE OLD COPY COULD NOT BE REMOVED: $work"; exit 1 }
  Copy-Item $Tester $work -Recurse
}
$dir = Join-Path $sp 'testdata-real-audit'
if (Test-Path $dir) { cmd /c rmdir /s /q $dir }
if (Test-Path $dir) { "THE OLD TEST PROFILE COULD NOT BE REMOVED (is the app still open on it?): $dir"; exit 1 }
Remove-Item Env:OLLAMA_HOST -ErrorAction SilentlyContinue
$env:OLLAMA_CHAT_DATA_DIR = $dir; $env:OLLAMA_CHAT_DEBUG = '1'
Start-Process (Join-Path $proj 'node_modules\electron\dist\electron.exe') -ArgumentList '.', '--remote-debugging-port=9337' -WorkingDirectory $proj -RedirectStandardOutput (Join-Path $sp 'real.log') -RedirectStandardError (Join-Path $sp 'real.err')
$ready = $false
for ($i = 0; $i -lt 40 -and -not $ready; $i++) { Start-Sleep 1; try { if ((Invoke-RestMethod http://127.0.0.1:9337/json) | Where-Object type -eq 'page') { $ready = $true } } catch {} }
if (-not $ready) { 'THE APP DID NOT START (see ' + (Join-Path $sp 'real.err') + ')'; exit 1 }
'ready'
Start-Sleep 3
exit 0
