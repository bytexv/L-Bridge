$ErrorActionPreference = 'Stop'
$stage = $null
$backup = $null
$installed = $false
$stopped = $false
$lock = $null
$started = $null
$stateCopies = @{}
$statePath = Join-Path $dataDir 'state.json'
function Assert-Endpoint($ep) {
  if ($ep.url -isnot [string] -or $ep.token -isnot [string] -or ($ep.pid -isnot [int] -and $ep.pid -isnot [long]) -or $ep.pid -lt 1 -or $ep.url -cnotmatch '\Ahttp://127\.0\.0\.1:[1-9][0-9]{0,4}\z' -or [int]($ep.url.Split(':')[-1]) -gt 65535 -or !$ep.token -or !$ep.pid) { throw 'Invalid recorded local service.' }
}
try {
  $lockPath = Join-Path (Split-Path $target) '.lbridge-update.lock'
  $lock = [IO.File]::Open($lockPath, 'OpenOrCreate', 'ReadWrite', 'None')
  Write-Host 'Checking the official L-Bridge GitHub releases...'
  $release = Invoke-RestMethod -Uri ('https://api.github.com/repos/' + $repository + '/releases/latest') -Headers @{'User-Agent'='L-Bridge-Updater';'Accept'='application/vnd.github+json'} -TimeoutSec 30
  $next = $release.tag_name -creplace '^v',''
  if ($release.tag_name -isnot [string] -or $release.draft -isnot [bool] -or $release.prerelease -isnot [bool] -or $next -cnotmatch '\A(0|[1-9][0-9]{0,4}|100000)(\.(0|[1-9][0-9]{0,4}|100000)){2}\z' -or $release.draft -or $release.prerelease) { throw 'The release is not a supported stable version.' }
  $base = $currentVersion -creplace '-rc\.[1-9][0-9]*$',''
  if ([version]$next -lt [version]$base -or ($base -eq $currentVersion -and [version]$next -eq [version]$base)) { Write-Host ('Already up to date: '+$currentVersion); return }
  $stage = Join-Path (Split-Path $target) ('.lbridge-update-'+[guid]::NewGuid().ToString())
  New-Item -ItemType Directory -Path $stage | Out-Null
  function Get-VerifiedAsset($name,$min,$max) {
    $a = @($release.assets | Where-Object { $_.name -eq $name })
    if ($a.Count -ne 1 -or $a[0].name -isnot [string] -or $a[0].name -cne $name -or $a[0].digest -isnot [string] -or $a[0].digest -cnotmatch '\Asha256:[a-fA-F0-9]{64}\z') { throw "Missing or ambiguous asset or digest: $name" }
    $a = $a[0]
    if (($a.size -isnot [int] -and $a.size -isnot [long]) -or $a.size -lt $min -or $a.size -gt $max) { throw "Unexpected size: $name" }
    $url = 'https://github.com/'+$repository+'/releases/download/'+$release.tag_name+'/'+$name
    if ($a.browser_download_url -isnot [string] -or $a.browser_download_url -cne $url) { throw "Unexpected address: $name" }
    $file = Join-Path $stage $name
    Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $file -TimeoutSec 180
    if ((Get-Item -LiteralPath $file).Length -ne $a.size) { throw "Size mismatch: $name" }
    $hash = (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant()
    if (('sha256:'+$hash) -ne $a.digest) { throw "Checksum mismatch: $name" }
    return $hash
  }
  $null = Get-VerifiedAsset 'SHA256SUMS.txt' 1 1MB
  $lines = [IO.File]::ReadAllLines((Join-Path $stage 'SHA256SUMS.txt'))
  $entries = @($lines | Where-Object { $_ -match 'L-Bridge\.exe\s*$' })
  if ($entries.Count -ne 1 -or $entries[0] -cnotmatch '\A[a-fA-F0-9]{64}  L-Bridge\.exe\z') { throw 'Expected one exact EXE checksum entry.' }
  $hash = Get-VerifiedAsset 'L-Bridge.exe' 1024 200MB
  if ($hash -ne $entries[0].Substring(0,64)) { throw 'EXE does not match published checksums.' }
  $download = Join-Path $stage 'L-Bridge.exe'
  $endpointPath = Join-Path $dataDir 'endpoint.json'
  if (Test-Path -LiteralPath $endpointPath) {
    $ep = Get-Content -LiteralPath $endpointPath -Raw | ConvertFrom-Json
    Assert-Endpoint $ep
    $state = Invoke-RestMethod -MaximumRedirection 0 -Uri ($ep.url+'/api/state') -Headers @{Authorization=('Bearer '+$ep.token)} -TimeoutSec 5
    if ($state.executable -isnot [string] -or $state.data_dir -isnot [string] -or $state.version -isnot [string] -or $state.executable -ne $target -or $state.data_dir -ne $dataDir -or $state.version -ne $currentVersion -or $state.busy -isnot [bool]) { throw 'The running bridge does not match this installation. Stop it first.' }
    if ($state.busy -or @($state.goals | Where-Object { $_.team.status -eq 'running' }).Count) { throw 'Stop the team and wait for active tools before updating.' }
    $body = @{pid=$ep.pid;version=$currentVersion} | ConvertTo-Json -Compress
    $stop = Invoke-RestMethod -MaximumRedirection 0 -Method Post -Uri ($ep.url+'/api/update-stop') -Headers @{Authorization=('Bearer '+$ep.token)} -ContentType 'application/json' -Body $body -TimeoutSec 5
    if ($stop.ok -isnot [bool] -or !$stop.ok) { throw 'The running bridge refused to stop.' }
    for ($i=0; Test-Path -LiteralPath $endpointPath; $i++) {
      if ($i -ge 100) { throw 'The bridge did not finish stopping.' }
      try { $owner = Get-Content -LiteralPath $endpointPath -Raw | ConvertFrom-Json }
      catch { if (!(Test-Path -LiteralPath $endpointPath)) { break }; throw }
      Assert-Endpoint $owner
      if ($owner.pid -ne $ep.pid -or $owner.url -cne $ep.url -or $owner.token -cne $ep.token) { throw 'Bridge owner changed during shutdown.' }
      Start-Sleep -Milliseconds 100
    }
    $stopped = $true
  }
  foreach ($path in @($statePath, ($statePath+'.bak'), (Join-Path $dataDir 'easy.json'), (Join-Path $dataDir 'appearance.json'))) {
    $stateCopies[$path] = $null
    if (Test-Path -LiteralPath $path) {
      $copy = $path+'.before-'+[guid]::NewGuid().ToString()
      Copy-Item -LiteralPath $path -Destination $copy
      $stateCopies[$path] = $copy
      if ($path -eq $statePath) { Copy-Item -LiteralPath $copy -Destination (Join-Path $dataDir 'state.before-update.json') -Force }
    }
  }
  $backup = $target+'.previous-'+[guid]::NewGuid().ToString()+'.exe'
  # Running desktop adapters may still hold this EXE open. Give them time to close.
  for ($i=0; $i -lt 40; $i++) {
    if (Test-Path -LiteralPath $endpointPath) { $stopped = $false; throw 'Another bridge started during the update.' }
    try { Move-Item -LiteralPath $target -Destination $backup; break } catch { if ($i -eq 39) { throw 'Close the connected Claude/Codex apps and try again; the EXE is still in use.' }; Start-Sleep -Milliseconds 500 }
  }
  Move-Item -LiteralPath $download -Destination $target
  $installed = $true
  if ((Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash -ne $hash) { throw 'Replacement checksum mismatch.' }
  # Probe the service we start, then open its separate window.
  $started = Start-Process -FilePath $target -ArgumentList @('--serve','--no-open','--data-dir',('"'+$dataDir+'"')) -PassThru
  $healthy = $false
  for ($i=0; $i -lt 40; $i++) {
    Start-Sleep -Milliseconds 500
    try {
      $ep = Get-Content -LiteralPath $endpointPath -Raw | ConvertFrom-Json
      Assert-Endpoint $ep
      if ($started.HasExited -or $ep.pid -ne $started.Id) { continue }
      $health = Invoke-RestMethod -MaximumRedirection 0 -Uri ($ep.url+'/api/health') -Headers @{Authorization=('Bearer '+$ep.token)} -TimeoutSec 2
      if (!$started.HasExited -and $health.version -is [string] -and $health.version -ceq $next -and $health.ready -is [bool] -and $health.ready) { $healthy = $true; break }
    } catch {}
  }
  if (-not $healthy) { throw 'The new version did not become ready. Restoring the previous EXE.' }
  try {
    Start-Process -FilePath $target -ArgumentList @('--data-dir',('"'+$dataDir+'"'))
  } catch {
    Write-Host 'The service is ready. Reopen L-Bridge.exe to show the window.' -ForegroundColor Yellow
  }
  Write-Host ('Updated to '+$next+'. Your saved goals are ready. Use Continue task when ready.') -ForegroundColor Green
  Write-Host ('Previous executable: '+$backup)
  foreach ($copy in $stateCopies.Values) { if ($copy) { Remove-Item -LiteralPath $copy -Force -ErrorAction SilentlyContinue } }
} catch {
  Write-Host $_ -ForegroundColor Red
  if ($backup -and (Test-Path -LiteralPath $backup)) {
    try {
      if ($installed -and $started -and -not $started.HasExited) {
        $started.Kill()
        if (!$started.WaitForExit(5000)) { throw 'The replacement process did not stop.' }
      }
      if (Test-Path -LiteralPath $endpointPath) {
        $owner = Get-Content -LiteralPath $endpointPath -Raw | ConvertFrom-Json
        Assert-Endpoint $owner
        if (!$started -or $owner.pid -ne $started.Id) { throw 'Another bridge is running. Stop it before restoring either file.' }
      }
      if ($installed -and (Test-Path -LiteralPath $target)) { Remove-Item -LiteralPath $target }
      Move-Item -LiteralPath $backup -Destination $target
      if ($started) {
        foreach ($path in $stateCopies.Keys) {
          $failed = $path+'.failed-'+[guid]::NewGuid().ToString()
          if ($stateCopies[$path]) {
            if (Test-Path -LiteralPath $path) { Copy-Item -LiteralPath $path -Destination $failed }
            Copy-Item -LiteralPath $stateCopies[$path] -Destination $path -Force
          } elseif (Test-Path -LiteralPath $path) { Move-Item -LiteralPath $path -Destination $failed }
        }
      }
      Start-Process -FilePath $target -ArgumentList @('--data-dir',('"'+$dataDir+'"'))
      Write-Host 'Previous executable restored. Saved task data was retained.'
    } catch { Write-Host ('Automatic restore incomplete. Inspect '+$target+' and backup '+$backup+' before restarting. '+$_) -ForegroundColor Red }
  } elseif ($stopped) { Start-Process -FilePath $target -ArgumentList @('--data-dir',('"'+$dataDir+'"')) }
} finally {
  if ($stage -and (Test-Path -LiteralPath $stage)) { Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue }
  if ($lock) { $lock.Dispose() }
  Read-Host 'Press Enter to close'
}
