# One-shot build for the Kagami Studio tablet app.
#
# Usage:
#   .\build.ps1              # build web + android debug APK
#   .\build.ps1 -Install     # build then install to the connected device
#   .\build.ps1 -Clean       # clean build (slower)
#
# Notes:
#   - The web app talks to the PC backend at VITE_KAGAMI_API (default below).
#   - If you change anything under web/src, just rerun this script;
#     it rebuilds the web bundle, syncs it into android/app/src/main/assets,
#     then rebuilds the APK.
#   - IMPORTANT: keep this file ASCII-only. PowerShell 5.1 reads .ps1 as ANSI
#     unless the file has a UTF-8 BOM, so non-ASCII comments break parsing.

param(
  [switch]$Install,
  [switch]$Clean,
  [string]$Api = 'http://localhost:18765',
  [string]$Device = ''
)

$ErrorActionPreference = 'Stop'

$root  = Split-Path -Parent $MyInvocation.MyCommand.Path
$web   = Join-Path $root '..\web'
$andrd = Join-Path $root 'android'
$adb   = 'C:\Users\ynr\AppData\Local\Android\Sdk\platform-tools\adb.exe'
$npm   = 'D:\Program Files (x86)\NodeJS\npm.cmd'
$npx   = 'D:\Program Files (x86)\NodeJS\npx.cmd'
$env:JAVA_HOME = 'C:\Program Files\Java\jdk-21.0.12.1'

function Step($text) { Write-Host "=== $text ===" -ForegroundColor Cyan }

Step "1/3 build web bundle"
Push-Location $web
$env:VITE_KAGAMI_API = $Api
& $npm run build
if ($LASTEXITCODE -ne 0) { throw "web build failed" }
Pop-Location

Step "2/3 sync into android project"
Push-Location $root
& $npx cap sync android
if ($LASTEXITCODE -ne 0) { throw "cap sync failed" }
Pop-Location

Step "3/3 build APK"
Push-Location $andrd
# Do not splat a task array here: PowerShell mangles it ("Task 's' is ambiguous").
if ($Clean) {
  & .\gradlew.bat clean assembleDebug --console=plain
} else {
  & .\gradlew.bat assembleDebug --console=plain
}
if ($LASTEXITCODE -ne 0) { throw "gradle build failed" }
Pop-Location

$apk = Join-Path $andrd 'app\build\outputs\apk\debug\app-debug.apk'
$size = [math]::Round((Get-Item $apk).Length / 1MB, 1)
Write-Host ""
Write-Host "APK: $apk  ($size MB)" -ForegroundColor Green

if ($Install) {
  Step "install"
  $target = if ($Device) { $Device } else {
    $line = (& $adb devices) | Select-String '^\S+\s+device$' | Select-Object -First 1
    if (-not $line) { throw "no device connected (adb devices)" }
    ($line -split '\s+')[0]
  }
  Write-Host "device: $target"
  & $adb -s $target install -r $apk
  if ($LASTEXITCODE -ne 0) { throw "install failed" }
  & $adb -s $target shell am force-stop studio.kagami.tablet
  & $adb -s $target shell am start -n studio.kagami.tablet/.MainActivity
  Write-Host "launched on $target" -ForegroundColor Green
}
