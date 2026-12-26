# The full regression: every engine test, the interface tests on mock Ollama, then real files with real Ollama.
$proj = (Resolve-Path "$PSScriptRoot\..\..").Path
$sp = Join-Path $env:TEMP 'ollama-chat-tests'; New-Item -ItemType Directory -Force $sp | Out-Null
Set-Location $proj
"== ENGINE"
foreach ($f in Get-ChildItem tests\engine\*.cjs) {
  $first = Get-Content $f.FullName -TotalCount 3 | Out-String
  if ($first -match 'npx electron') { $out = cmd /c "npx electron tests\engine\$($f.Name) 2>&1" } else { $out = cmd /c "node tests\engine\$($f.Name) 2>&1" }
  $pass = ($out | Select-String '^PASS').Count; $fail = ($out | Select-String '^FAIL').Count
  "$($f.Name): $pass pass, $fail fail"
  $out | Select-String '^FAIL' | ForEach-Object { '   ' + $_.Line.Substring(0, [Math]::Min(170, $_.Line.Length)) }
}
"== STAND-IN UI"
$started = & "$PSScriptRoot\restart-mock.ps1" -VoiceModels
if ($LASTEXITCODE -or ($started -match 'DID NOT START')) { $started; "== STOPPED: nothing after this would be a real check"; exit 1 }
# Auto's picks learn from earlier answers, so its test runs first, on the fresh profile.
foreach ($t in 'settings-switches', 'auto-chat') {
  $out = (cmd /c "node tests\ui\cdp.mjs 9335 - @tests/ui/$t.js 2>&1") -join ' '
  "$t : " + ([regex]::Matches($out, 'PASS ')).Count + " pass, " + ([regex]::Matches($out, 'FAIL ')).Count + " fail"
  [regex]::Matches($out, 'FAIL [^"]*') | ForEach-Object { '   ' + $_.Value }
}
foreach ($t in 'admin', 'ask', 'mail-triage', 'mail-today', 'mail-extras', 'desks-4', 'wa-brief', 'doc-today', 'photo-shoots', 'photo-gallery', 'photo-faces', 'social', 'shell', 'visual-tour', 'safety', 'memory', 'briefing', 'home-tasks', 'hardware', 'gpu-split', 'figure-check', 'storage', 'actions', 'photos', 'sheriff-brief', 'command-center', 'reach', 'context', 'email-page', 'folders', 'images', 'github', 'audits', 'report', 'browser', 'learning', 'small-items', 'email-tidy', 'backup', 'photos-cleanup', 'photos-scale', 'tidy') {
  $extra = if ($t -in 'photos','sheriff-brief','context','folders','github','audits','report','learning','backup','photos-cleanup','photos-scale','tidy','photo-shoots','photo-gallery','photo-faces','ask') { $sp } else { '' }; $out = cmd /c "node tests\ui\$t.mjs 9335 $extra 2>&1"; $code = $LASTEXITCODE
  $n = ($out | Select-String '^(PASS|FAIL)').Count
  # 4.1: a suite that ran no checks is a problem, not a pass (it crashed before its first check); show why.
  $nf = ($out | Select-String '^FAIL').Count
  # 4.1 beta 6: a suite that stopped part-way (it ended badly with no failed check to show for it) is not a pass
  # either. Before, Admin stopped after 6 of its checks and was printed as "0 failed".
  "$t : $n checks, $nf failed" + $(if (-not $n) { '  << RAN NOTHING: ' + (($out | Select-String 'Error' | Select-Object -First 1).Line) } elseif ($code -and -not $nf) { '  << STOPPED EARLY: ' + (($out | Select-String 'Error' | Select-Object -First 1).Line) })
  $out | Select-String '^FAIL' | ForEach-Object { '   ' + $_.Line.Substring(0, [Math]::Min(170, $_.Line.Length)) }
}
cmd /c "node tests\ui\uat-sweep.mjs 9335 $sp\uat3.json 2>&1" | Select-Object -Last 1
node -e "const r=require(process.argv[1]);console.log('sweep:',r.checks.length,'checks,',r.checks.filter(x=>!/^PASS/.test(x)).length,'not passing; screens',r.screens.length,'dialogs',r.dialogs.length,'errors',r.errors.length)" "$sp\uat3.json"
"== REAL MODEL, REAL FILES"
# Needs a copy of the real test files in %TEMP%\ollama-chat-tests\TesterFolder-copy; without it the step is skipped (not failed).
if (Test-Path "$sp\TesterFolder-copy\sales_two_months.csv") {
& "$PSScriptRoot\start-real.ps1" | Out-Null
cmd /c "node tests\ui\real-files.mjs 9337 $sp\TesterFolder-copy llama3.1:8b $sp\real-16.json 2>&1" | ForEach-Object { $_.Substring(0, [Math]::Min(170, $_.Length)) }
Get-Process electron -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$proj*" } | Stop-Process -Force -Confirm:$false
} else { "SKIPPED real-files: no copy of the test files in $sp\TesterFolder-copy" }
"== FINISHED"
