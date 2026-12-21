# Exercise updater decisions and real file replacement without network or processes.
$ErrorActionPreference = 'Stop'
$program = Join-Path $PSScriptRoot '../update.ps1'
# Exercise the UTF-16LE command budget with two long paths plus launcher overhead.
$longPath = 'x'*1024
$prefix = ('$target=''{0}''; $dataDir=''{0}''; $currentVersion=''0.5.0-rc.3''; $repository=''bytexv/L-Bridge'';' -f $longPath)
$scriptText = $prefix + "`r`n" + ([IO.File]::ReadAllText($program) -replace '\r?\n',"`r`n")
$encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($scriptText))
if ($encoded.Length + 512 -gt 32767) { throw 'Encoded Windows command exceeds budget' }
$reject = @('malformed-release','invalid-pid','draft','malformed-tag','current','older','preview','missing-digest','bad-checksum','busy','wrong-owner','active-team','wrong-size','bad-url',
    'missing-manifest','missing-manifest-digest','bad-manifest-digest','bad-manifest-url','missing-entry','duplicate-entry','bad-entry','wrong-name','duplicate-manifest',
    'duplicate-exe','rc-tag','array-digest','string-size','array-url','array-owner','array-name')
$accepted = @('healthy','window-unavailable','stable-over-rc','stable-over-042')
$rollback = @('rollback','malformed-readiness','wrong-health-type','rollback-no-bak','rollback-first-run')
$stalled = @('stop-refused','wrong-stop-type','owner-change','timeout')
foreach ($scenario in ($reject + $stalled + $accepted + $rollback + @('rollback-owner','staged-tamper'))) {
  & {
    param($scenario, $program)
    $root = Join-Path ([IO.Path]::GetTempPath()) ("L-Bridge user's test "+[char]0x4F8B+' '+[guid]::NewGuid())
    New-Item -ItemType Directory -Path $root | Out-Null
    $target = Join-Path $root 'L-Bridge.exe'
    $dataDir = Join-Path $root 'data'
    New-Item -ItemType Directory -Path $dataDir | Out-Null
    [IO.File]::WriteAllText($target, 'old executable fixture')
    $saved = Join-Path $dataDir 'state.json'
    $chat = Join-Path $dataDir 'easy.json'
    $prefs = Join-Path $dataDir 'appearance.json'
    $hasState = $scenario -ne 'rollback-first-run'
    $hasBak = $hasState -and $scenario -ne 'rollback-no-bak'
    if ($hasState) { [IO.File]::WriteAllText($saved, '{"goals":[]}') }
    if ($hasState) {
      [IO.File]::WriteAllText($chat,'{"chats":["saved turn"]}')
      [IO.File]::WriteAllText($prefs,'{"theme":"light","mode":"advanced"}')
    }
    if ($hasBak) { [IO.File]::WriteAllText($saved+'.bak', '{"previous":true}') }
    [IO.File]::WriteAllText((Join-Path $dataDir 'endpoint.json'), '{"url":"http://127.0.0.1:12345","pid":999999,"token":"fixture-only"}')
    $currentVersion = if ($scenario -eq 'stable-over-rc') {'0.5.0-rc.3'} elseif ($scenario -eq 'stable-over-042') {'0.4.2'} else {'0.5.0'}
    $nextVersion = if ($scenario -in @('stable-over-rc','stable-over-042','current')) {'0.5.0'} elseif ($scenario -eq 'older') {'0.4.2'} else {'0.5.1'}
    $repository = 'bytexv/L-Bridge'
    $testState = @{starts=0; stops=0; errors=@(); scenario=$scenario}
    $newBytes = [Text.Encoding]::UTF8.GetBytes(('new fixture '+('x'*2048)))
    $epPath = Join-Path $dataDir 'endpoint.json'
    if ($scenario -eq 'invalid-pid') { [IO.File]::WriteAllText($epPath,'{"url":"http://127.0.0.1:12345","pid":"999999","token":"fixture-only"}') }
    function Digest($bytes) {
      $sha = [Security.Cryptography.SHA256]::Create()
      try { return 'sha256:'+([BitConverter]::ToString($sha.ComputeHash($bytes))).Replace('-','').ToLowerInvariant() }
      finally { $sha.Dispose() }
    }
    $digest = Digest $newBytes
    $line = $digest.Substring(7)+'  L-Bridge.exe'
    $sums = @($digest.Substring(7)+'  L-Bridge.dmg')
    switch ($scenario) {
      'missing-entry' {}
      'duplicate-entry' { $sums += @($line,$line) }
      'bad-entry' { $sums += ('0'*64)+'  L-Bridge.exe' }
      'wrong-name' { $sums += $line.ToLowerInvariant() }
      default { $sums += $line }
    }
    $manifest = [Text.Encoding]::UTF8.GetBytes(($sums -join [Environment]::NewLine)+[Environment]::NewLine)
    function Invoke-RestMethod {
      param($Uri,$Headers,$TimeoutSec,$MaximumRedirection,$Method,$ContentType,$Body)
      if ($Uri -like 'https://api.github.com/*') {
        $tag = 'v'+$nextVersion
        if ($scenario -eq 'rc-tag') { $tag += '-rc.1' }
        if ($scenario -eq 'malformed-tag') { $tag='v0.05.0' }
        $baseUrl = 'https://github.com/'+$repository+'/releases/download/'+$tag+'/'
        $exe = @{name='L-Bridge.exe';size=$newBytes.Length;digest=$digest;browser_download_url=$baseUrl+'L-Bridge.exe'}
        $list = @{name='SHA256SUMS.txt';size=$manifest.Length;digest=(Digest $manifest);browser_download_url=$baseUrl+'SHA256SUMS.txt'}
        switch ($scenario) {
          'missing-digest' { $exe.digest='' }
          'array-name' { $exe.name=@($exe.name) }
          'array-digest' { $exe.digest=@($digest) }
          'array-url' { $exe.browser_download_url=@($exe.browser_download_url) }
          'string-size' { $exe.size=[string]$exe.size }
          'bad-checksum' { $exe.digest='sha256:'+('0'*64) }
          'wrong-size' { $exe.size++ }
          'bad-url' { $exe.browser_download_url='https://example.invalid/L-Bridge.exe' }
          'bad-manifest-url' { $list.browser_download_url='https://example.invalid/SHA256SUMS.txt' }
          'missing-manifest-digest' { $list.digest='' }
          'bad-manifest-digest' { $list.digest='sha256:'+('0'*64) }
        }
        $assets = @($exe)
        if ($scenario -eq 'duplicate-exe') { $assets += $exe }
        if ($scenario -ne 'missing-manifest') { $assets += $list }
        if ($scenario -eq 'duplicate-manifest') { $assets += $list }
        if ($scenario -eq 'malformed-release') { return [pscustomobject]@{tag_name=$tag;assets=$assets} }
        return [pscustomobject]@{tag_name=$tag;draft=($scenario -eq 'draft');prerelease=($scenario -eq 'preview');assets=$assets}
      }
      if ($MaximumRedirection -ne 0 -or $Headers.Authorization -cne 'Bearer fixture-only') { throw 'Invalid local request' }
      if ($scenario -eq 'array-owner' -and $Uri -like '*/api/state') { return [pscustomobject]@{version=$currentVersion;data_dir=$dataDir;executable=@($target);busy=$false} }
      if ($Uri -like '*/api/state') { return [pscustomobject]@{version=$currentVersion;data_dir=$dataDir;executable=$(if($scenario -eq 'wrong-owner'){'other.exe'}else{$target});busy=($scenario -eq 'busy');goals=@(@{team=@{status=$(if($scenario -eq 'active-team'){'running'}else{'idle'})}})} }
      if ($Uri -eq 'http://127.0.0.1:12345/api/update-stop') {
        $req = $Body | ConvertFrom-Json
        if ($Method -ne 'POST' -or $ContentType -ne 'application/json' -or $req.pid -ne 999999 -or $req.version -cne $currentVersion) { throw 'Incorrect stop request' }
        $testState.stops++
        if ($scenario -eq 'staged-tamper') { [IO.File]::WriteAllText($testState.download,'changed after verification') }
        switch ($scenario) {
          'stop-refused' { return @{ok=$false} }
          'wrong-stop-type' { return @{ok='true'} }
          'owner-change' { [IO.File]::WriteAllText($epPath,'{"url":"http://127.0.0.1:12345","pid":999999,"token":"other"}') }
          'timeout' {}
          default { Remove-Item -LiteralPath $epPath }
        }
        return @{ok=$true}
      }
      if ($Uri -like '*/api/health') {
        if ($scenario -eq 'malformed-readiness') { return [pscustomobject]@{ready='true';version=$nextVersion} }
        if ($scenario -eq 'wrong-health-type') { return [pscustomobject]@{ready=$true;version=@($nextVersion)} }
        return [pscustomobject]@{ready=$true;version=$(if($scenario -in $rollback){'0.4.2'}else{$nextVersion})} }
      throw 'Unexpected network operation in fixture'
    }
    function Invoke-WebRequest {
      param([switch]$UseBasicParsing,$Uri,$OutFile,$TimeoutSec)
      if ($Uri -like '*/SHA256SUMS.txt') { [IO.File]::WriteAllBytes($OutFile,$manifest) }
      else { $testState.download=$OutFile; [IO.File]::WriteAllBytes($OutFile,$newBytes) }
    }
    function Start-Process {
      param($FilePath,$ArgumentList,[switch]$Wait,[switch]$PassThru)
      if ($PassThru -and (($ArgumentList -notcontains '--serve') -or ($ArgumentList -notcontains '--no-open'))) { throw 'Health check must own the service' }
      if (-not $PassThru -and (($ArgumentList -contains '--serve') -or ($ArgumentList -contains '--no-open'))) { throw 'Window must launch interactively' }
      [IO.File]::WriteAllText($epPath,'{"url":"http://127.0.0.1:12345","pid":999998,"token":"fixture-only"}')
      $testState.starts++
      if ($scenario -eq 'window-unavailable' -and -not $PassThru) { throw 'fixture window could not start' }
      if (($scenario -in $rollback -or $scenario -eq 'rollback-owner') -and $testState.starts -eq 1) {
        [IO.File]::WriteAllText($prefs, 'failed preferences')
        [IO.File]::WriteAllText($chat, 'failed chats')
        [IO.File]::WriteAllText($saved, 'failed migration')
        [IO.File]::WriteAllText($saved+'.bak', 'failed backup')
        if ($scenario -eq 'rollback-owner') { [IO.File]::WriteAllText($epPath,'{"url":"http://127.0.0.1:23456","pid":999997,"token":"other"}') }
      }
      $fake = [pscustomobject]@{Id=999998;HasExited=$false}
      $fake | Add-Member ScriptMethod Kill { $this.HasExited=$true }
      $fake | Add-Member ScriptMethod WaitForExit { return $this.HasExited }
      if ($PassThru) { return $fake }
    }
    function Stop-Process { param($Id,$ErrorAction) }
    function Start-Sleep { param($Milliseconds) }
    function Read-Host { param($Prompt) }
    function Write-Host { param($Object,$ForegroundColor) $testState.errors += [string]$Object }
    try {
      & $program
      $actual = [IO.File]::ReadAllText($target)
      if ($scenario -eq 'rollback-owner') {
        $previous = @(Get-ChildItem -LiteralPath $root -Filter '*.previous-*.exe')
        if ($testState.starts -ne 1 -or $previous.Count -ne 1 -or [IO.File]::ReadAllText($previous[0].FullName) -cne 'old executable fixture' -or
            [IO.File]::ReadAllText($saved) -cne 'failed migration' -or $actual -cne [Text.Encoding]::UTF8.GetString($newBytes) -or
            ($testState.errors -join ' ') -notmatch 'Another bridge is running') { throw 'Overwrote another owner or lost the recovery files' }
        return
      }
      $expected = if ($scenario -in $accepted) {[Text.Encoding]::UTF8.GetString($newBytes)} else {'old executable fixture'}
      if ($scenario -eq 'window-unavailable' -and ($testState.errors -join ' ') -notmatch 'Reopen L-Bridge.exe') { throw 'Missing window recovery advice' }
      if ($actual -cne $expected) { throw "$scenario changed the executable incorrectly $($testState.errors)" }
      if ((Test-Path -LiteralPath $saved) -ne $hasState -or ($hasState -and [IO.File]::ReadAllText($saved) -cne '{"goals":[]}')) { throw "$scenario changed saved goals" }
      if ((Test-Path -LiteralPath ($saved+'.bak')) -ne $hasBak -or ($hasBak -and [IO.File]::ReadAllText($saved+'.bak') -cne '{"previous":true}')) { throw "$scenario changed the previous snapshot" }
      if ((Test-Path -LiteralPath $chat) -ne $hasState -or ($hasState -and [IO.File]::ReadAllText($chat) -cne '{"chats":["saved turn"]}')) { throw "$scenario changed chat data" }
      if ((Test-Path -LiteralPath $prefs) -ne $hasState -or ($hasState -and [IO.File]::ReadAllText($prefs) -cne '{"theme":"light","mode":"advanced"}')) { throw "$scenario changed preferences" }
      if ($scenario -in $accepted -and @(Get-ChildItem -LiteralPath $dataDir -Filter '*.before-*' | Where-Object Name -ne 'state.before-update.json').Count) { throw "Unexpected temporary profile copies" }
      if ($scenario -in $rollback -and @(Get-ChildItem -LiteralPath $dataDir -Filter '*.failed-*').Count -ne 4) { throw "$scenario lost the failed snapshots" }
      if ($scenario -eq 'staged-tamper' -and ($testState.starts -ne 1 -or ($testState.errors -join ' ') -notmatch 'Replacement checksum mismatch')) { throw 'Did not detect staging change before launch' }
      if ($scenario -in @('current','older') -and ($testState.errors -join ' ') -notmatch 'Already up to date') { throw 'Failed to recognize installed stable version' }
      if ($scenario -in $reject -and ($testState.starts -or $testState.stops)) { throw "$scenario stopped or started an app" }
      if ($scenario -in $stalled -and ($testState.starts -or $testState.stops -ne 1)) { throw "$scenario failed to guard shutdown $($testState.errors)" }
      if ($scenario -in $accepted -and ($testState.starts -ne 2 -or $testState.stops -ne 1)) { throw 'Healthy update did not start the service and window' }
      if ($scenario -in $rollback -and ($testState.starts -ne 2 -or $testState.stops -ne 1)) { throw 'Rollback did not restart the previous executable' }
      if ($hasState -and ($scenario -in $accepted -or $scenario -in $rollback) -and -not (Test-Path (Join-Path $dataDir 'state.before-update.json'))) { throw 'Missing pre-update backup' }
      if (@(Get-ChildItem -LiteralPath $root -Directory -Filter '.lbridge-update-*').Count) { throw 'Staging directory leaked' }
      # The exclusive updater handle must be released on every return path.
      $probe=[IO.File]::Open((Join-Path $root '.lbridge-update.lock'),'Open','ReadWrite','None');$probe.Dispose()
    } finally { Remove-Item -LiteralPath $root -Recurse -Force }
  } $scenario $program
  Write-Output "PASS updater scenario: $scenario"
}
