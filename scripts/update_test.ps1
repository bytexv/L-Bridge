# Exercise updater decisions and real file replacement without network or processes.
$ErrorActionPreference = 'Stop'
$program = Join-Path $PSScriptRoot '../update.ps1'
# Exercise the UTF-16LE command budget with two long paths plus launcher overhead.
$longPath = 'x'*1024
$prefix = ('$target=''{0}''; $dataDir=''{0}''; $currentVersion=''0.5.0-rc.1''; $repository=''bytexv/L-Bridge'';' -f $longPath)
$scriptText = $prefix + [Environment]::NewLine + [IO.File]::ReadAllText($program)
$encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($scriptText))
if ($encoded.Length + 512 -gt 32767) { throw 'Encoded Windows command exceeds budget' }
$reject = @('malformed-release','invalid-pid','draft','malformed-tag','current','older','preview','missing-digest','bad-checksum','busy','wrong-owner','active-team','wrong-size','bad-url',
    'missing-manifest','missing-manifest-digest','bad-manifest-digest','bad-manifest-url','missing-entry','duplicate-entry','bad-entry','wrong-name','duplicate-manifest')
foreach ($scenario in ($reject + @('stop-refused','wrong-stop-type','owner-change','timeout','healthy','window-unavailable','rollback','malformed-readiness','wrong-health-type'))) {
  & {
    param($scenario, $program)
    $root = Join-Path ([IO.Path]::GetTempPath()) ('lbridge-update-test-'+[guid]::NewGuid())
    New-Item -ItemType Directory -Path $root | Out-Null
    $target = Join-Path $root 'L-Bridge.exe'
    $dataDir = Join-Path $root 'data'
    New-Item -ItemType Directory -Path $dataDir | Out-Null
    [IO.File]::WriteAllText($target, 'old executable fixture')
    [IO.File]::WriteAllText((Join-Path $dataDir 'state.json'), '{"goals":[]}')
    [IO.File]::WriteAllText((Join-Path $dataDir 'endpoint.json'), '{"url":"http://127.0.0.1:12345","pid":999999,"token":"fixture-only"}')
    $currentVersion = if ($scenario -eq 'current') {'0.4.0'} else {'0.5.0-rc.1'}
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
    $sums = @($digest.Substring(7)+'  L-Bridge-Windows.zip')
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
        $tag = if ($scenario -in @('current','older')) {'v0.4.0'} else {'v0.5.0'}
        if ($scenario -eq 'malformed-tag') { $tag='v0.05.0' }
        $baseUrl = 'https://github.com/'+$repository+'/releases/download/'+$tag+'/'
        $exe = @{name='L-Bridge.exe';size=$newBytes.Length;digest=$digest;browser_download_url=$baseUrl+'L-Bridge.exe'}
        $list = @{name='SHA256SUMS.txt';size=$manifest.Length;digest=(Digest $manifest);browser_download_url=$baseUrl+'SHA256SUMS.txt'}
        switch ($scenario) {
          'missing-digest' { $exe.digest='' }
          'bad-checksum' { $exe.digest='sha256:'+('0'*64) }
          'wrong-size' { $exe.size++ }
          'bad-url' { $exe.browser_download_url='https://example.invalid/L-Bridge.exe' }
          'bad-manifest-url' { $list.browser_download_url='https://example.invalid/SHA256SUMS.txt' }
          'missing-manifest-digest' { $list.digest='' }
          'bad-manifest-digest' { $list.digest='sha256:'+('0'*64) }
        }
        $assets = @($exe)
        if ($scenario -ne 'missing-manifest') { $assets += $list }
        if ($scenario -eq 'duplicate-manifest') { $assets += $list }
        if ($scenario -eq 'malformed-release') { return [pscustomobject]@{tag_name=$tag;assets=$assets} }
        return [pscustomobject]@{tag_name=$tag;draft=($scenario -eq 'draft');prerelease=($scenario -eq 'preview');assets=$assets}
      }
      if ($MaximumRedirection -ne 0 -or $Headers.Authorization -cne 'Bearer fixture-only') { throw 'Invalid local request' }
      if ($Uri -like '*/api/state') { return [pscustomobject]@{version=$currentVersion;data_dir=$dataDir;executable=$(if($scenario -eq 'wrong-owner'){'other.exe'}else{$target});busy=($scenario -eq 'busy');goals=@(@{team=@{status=$(if($scenario -eq 'active-team'){'running'}else{'idle'})}})} }
      if ($Uri -eq 'http://127.0.0.1:12345/api/update-stop') {
        $req = $Body | ConvertFrom-Json
        if ($Method -ne 'POST' -or $ContentType -ne 'application/json' -or $req.pid -ne 999999 -or $req.version -cne $currentVersion) { throw 'Incorrect stop request' }
        $testState.stops++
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
        if ($scenario -eq 'malformed-readiness') { return [pscustomobject]@{ready='true';version='0.5.0'} }
        if ($scenario -eq 'wrong-health-type') { return [pscustomobject]@{ready=$true;version=@('0.5.0')} }
        return [pscustomobject]@{ready=$true;version=$(if($scenario -eq 'rollback'){'0.4.0'}else{'0.5.0'})} }
      throw 'Unexpected network operation in fixture'
    }
    function Invoke-WebRequest {
      param([switch]$UseBasicParsing,$Uri,$OutFile,$TimeoutSec)
      if ($Uri -like '*/SHA256SUMS.txt') { [IO.File]::WriteAllBytes($OutFile,$manifest) }
      else { [IO.File]::WriteAllBytes($OutFile,$newBytes) }
    }
    function Start-Process {
      param($FilePath,$ArgumentList,[switch]$Wait,[switch]$PassThru)
      if ($PassThru -and (($ArgumentList -notcontains '--serve') -or ($ArgumentList -notcontains '--no-open'))) { throw 'Health check must own the service' }
      if (-not $PassThru -and (($ArgumentList -contains '--serve') -or ($ArgumentList -contains '--no-open'))) { throw 'Window must launch interactively' }
      [IO.File]::WriteAllText($epPath,'{"url":"http://127.0.0.1:12345","pid":999998,"token":"fixture-only"}')
      $testState.starts++
      if ($scenario -eq 'window-unavailable' -and -not $PassThru) { throw 'fixture window could not start' }
      if ($scenario -in @('rollback','malformed-readiness','wrong-health-type') -and $testState.starts -eq 1) { [IO.File]::WriteAllText((Join-Path $dataDir 'state.json'), 'failed migration') }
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
      $expected = if ($scenario -in @('healthy','window-unavailable')) {[Text.Encoding]::UTF8.GetString($newBytes)} else {'old executable fixture'}
      if ($scenario -eq 'window-unavailable' -and ($testState.errors -join ' ') -notmatch 'Reopen L-Bridge.exe') { throw 'Missing window recovery advice' }
      if ($actual -cne $expected) { throw "$scenario changed the executable incorrectly $($testState.errors)" }
      if ([IO.File]::ReadAllText((Join-Path $dataDir 'state.json')) -cne '{"goals":[]}') { throw "$scenario changed saved goals" }
      if ($scenario -in $reject -and ($testState.starts -or $testState.stops)) { throw "$scenario stopped or started an app" }
      if ($scenario -in @('stop-refused','wrong-stop-type','owner-change','timeout') -and ($testState.starts -or $testState.stops -ne 1)) { throw "$scenario failed to guard shutdown $($testState.errors)" }
      if ($scenario -in @('healthy','window-unavailable') -and ($testState.starts -ne 2 -or $testState.stops -ne 1)) { throw 'Healthy update did not start the service and window' }
      if ($scenario -in @('rollback','malformed-readiness','wrong-health-type') -and ($testState.starts -ne 2 -or $testState.stops -ne 1)) { throw 'Rollback did not restart the previous executable' }
      if ($scenario -in @('healthy','window-unavailable','rollback','malformed-readiness','wrong-health-type') -and -not (Test-Path (Join-Path $dataDir 'state.before-update.json'))) { throw 'Missing pre-update backup' }
      if (@(Get-ChildItem $root -Directory -Filter '.lbridge-update-*').Count) { throw 'Staging directory leaked' }
      # The exclusive updater handle must be released on every return path.
      $probe=[IO.File]::Open((Join-Path $root '.lbridge-update.lock'),'Open','ReadWrite','None');$probe.Dispose()
    } finally { Remove-Item -LiteralPath $root -Recurse -Force }
  } $scenario $program
  Write-Output "PASS updater scenario: $scenario"
}
