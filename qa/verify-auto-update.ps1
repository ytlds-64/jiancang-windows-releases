# Run only in a fresh, disposable Windows x64 desktop with WebView2.
# The only setup command below installs the previous version. The app performs the update.
$ErrorActionPreference = 'Stop'
$repo = 'ytlds-64/jiancang-windows-releases'
$oldVersion = '0.95.13'
$newVersion = '0.95.14'
$oldSetupHash = '3cacc4f298fd78ddc5e1077ce1c532ce376b1085637674129ab450d79e03358d'
$oldAppHash = '7c0a0e5da19c9fa2c5b23c39e5ee240ccfd9852fef03e35dccb7b8d6c8fd0220'
$newSetupHash = '898a56876b3399d3d827cfaedca8fac4d92c786779ff43cde379914f45bb0331'
$newAppHash = '8d76b26fc03d8d1be3c6e02cbecd7883f75718053402a21247d196a0634dca00'
if ($env:OS -ne 'Windows_NT' -or ![Environment]::Is64BitOperatingSystem) { throw 'Requires a clean Windows x64 desktop' }
$target = "$env:LOCALAPPDATA\Programs\JianCang-WebView2"
$exe = "$target\jiancang-tauri.exe"
$profile = "$env:APPDATA\com.jiancang.desktop.tauri"
$receipt = "$profile\windows-webview2-updates\install-receipt.txt"
$state = "$target\backend\install-state.json"
if ((Test-Path $target) -or (Test-Path $profile) -or (Test-Path "$env:LOCALAPPDATA\com.jiancang.desktop.tauri") -or (Get-Process jiancang-tauri -ErrorAction SilentlyContinue)) {
  throw 'Requires a clean test user. Existing installation or profile found. No changes made.'
}
$base = "https://github.com/$repo/releases/download"
$oldName = "JianCang-Windows-$oldVersion-x64-Setup.exe"
$newName = "JianCang-Windows-$newVersion-x64-Setup.exe"
$tmp = Join-Path ([IO.Path]::GetTempPath()) ("JianCang-Upgrade-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $tmp | Out-Null
function Get-ReleaseFile([string]$tag, [string]$name, [string]$path) {
  & curl.exe --fail --show-error --silent --location --retry 3 --max-time 120 --proto '=https' "$base/$tag/$name" --output $path
  if ($LASTEXITCODE) { throw "Unable to get $tag $name" }
}
try {
  Get-ReleaseFile 'tauri-windows-x64' 'jiancang-windows-webview2-x64-update.json' "$tmp\online.json"
  $feed = Get-Content "$tmp\online.json" -Raw -Encoding UTF8 | ConvertFrom-Json
  if ($feed.version -cne $newVersion -or $feed.file -cne $newName -or $feed.sha256 -notmatch '^[a-f0-9]{64}$' -or !$feed.signature) { throw 'Wrong or incomplete public update manifest' }
  if ($newSetupHash -and $feed.sha256 -ne $newSetupHash) { throw 'Published digest differs from verified setup' }
  # Exercise the fallback anonymously from the same Windows desktop before updating.
  $api = "https://api.github.com/repos/$repo/releases"
  $headers = @{ 'User-Agent' = 'JianCang-Upgrade-QA' }
  $rolling = Invoke-RestMethod -Uri "$api/tags/tauri-windows-x64" -Headers $headers -TimeoutSec 30 -MaximumRetryCount 2
  $latest = Invoke-RestMethod -Uri "$api/latest" -Headers $headers -TimeoutSec 30 -MaximumRetryCount 2
  if (!$rolling.id -or $rolling.id -ne $latest.id -or $rolling.prerelease -or $rolling.draft) { throw 'Unexpected public update route' }
  $assets = @($rolling.assets | Where-Object { $_.name -ceq 'jiancang-windows-webview2-x64-update.json' -and $_.state -eq 'uploaded' })
  if ($assets.Count -ne 1 -or !$assets[0].id) { throw 'Expected one public manifest' }
  & curl.exe --fail --show-error --silent --location --retry 3 --max-time 60 --proto '=https' -H 'Accept: application/octet-stream' "$api/assets/$($assets[0].id)" --output "$tmp\fallback.json"
  if ($LASTEXITCODE -or (Get-FileHash "$tmp\fallback.json").Hash -ne (Get-FileHash "$tmp\online.json").Hash) { throw 'Fallback differs from live update feed' }
  Write-Host "PASS anonymous API fallback $($rolling.target_commitish) release $($rolling.id) matches signed feed"
  Get-ReleaseFile "v$oldVersion" $oldName "$tmp\baseline.exe"
  if ((Get-FileHash "$tmp\baseline.exe" -Algorithm SHA256).Hash -ne $oldSetupHash) { throw 'Incorrect previous installer' }
  Write-Host "Verified $oldVersion baseline and $newVersion update feed SHA256 $($feed.sha256)"
  $install = Start-Process "$tmp\baseline.exe" -ArgumentList '/S' -PassThru
  if (!$install.WaitForExit(120000) -or $install.ExitCode -ne 0) { throw "Previous setup failed $($install.ExitCode)" }
} finally {
  Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
}
if ((Get-Content $state -Raw | ConvertFrom-Json).version -cne $oldVersion -or (Get-FileHash $exe -Algorithm SHA256).Hash -ne $oldAppHash) { throw 'Incorrect baseline installation' }
if (Test-Path $receipt) { throw 'Unexpected pre-existing receipt' }
$old = Start-Process $exe -PassThru
for ($i = 0; $i -lt 60; $i++) {
  $old.Refresh()
  if ($old.HasExited) { throw 'Previous app exited unexpectedly' }
  if ($old.MainWindowHandle -ne 0) { break }
  Start-Sleep -Milliseconds 1000
}
if (!$old.MainWindowHandle) { throw 'Previous app has no window' }
Write-Host "Running $oldVersion PID $($old.Id)"
$expected = '^' + [regex]::Escape($newVersion) + '[|]reopened[|][0-9a-f]{32}$'
for ($i = 0; $i -lt 240; $i++) {
  if ($old.HasExited -and (Test-Path $receipt) -and (Get-Content $receipt -Raw -ErrorAction SilentlyContinue) -cmatch $expected) {
    $apps = @(Get-Process jiancang-tauri -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exe -and $_.MainWindowHandle -ne 0 -and $_.Id -ne $old.Id })
    if ($apps.Count -eq 1) { break }
  }
  Start-Sleep -Milliseconds 1000
}
if ($i -eq 240) { throw "No new window with successful automatic restart receipt. Old process exited: $($old.HasExited)" }
if ((Get-Content $state -Raw | ConvertFrom-Json).version -cne $newVersion) { throw 'Incorrect upgrade version' }
$hash = (Get-FileHash $exe -Algorithm SHA256).Hash
if ($hash -eq $oldAppHash -or ($newAppHash -and $hash -ne $newAppHash)) { throw 'Unexpected executable after restart' }
Start-Sleep -Seconds 5
$app = $apps[0]
$app.Refresh()
if ($app.HasExited -or !$app.MainWindowHandle -or !$app.Responding) { throw 'Replacement app did not remain responsive' }
Write-Host "PASS live automatic upgrade $oldVersion to $newVersion, visible gallery PID $($app.Id) SHA256 $hash"
