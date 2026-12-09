# Evaluate JS in the Kagami app WebView, re-establishing the adb forward first.
#
# The WebView devtools socket name contains the app pid, so the forward goes
# stale every time the app restarts. This wrapper looks up the current socket,
# (re)creates the forward, then delegates to cdp.ps1.
#
# Usage:
#   .\cdp-app.ps1 -Expr "document.title"
#
# Keep this file ASCII-only (PowerShell 5.1 reads .ps1 as ANSI without a BOM).

param(
  [Parameter(Mandatory = $true)][string]$Expr,
  [string]$Device = '7349dcb9',
  [int]$Port = 9222,
  [int]$TimeoutSec = 60
)

$ErrorActionPreference = 'Stop'

$adb = 'C:\Users\ynr\AppData\Local\Android\Sdk\platform-tools\adb.exe'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path

$lines = & $adb -s $Device shell "cat /proc/net/unix | grep webview_devtools" 2>&1
$sock = $null
foreach ($l in @($lines)) {
  if ("$l" -match '(webview_devtools_remote_\d+)') { $sock = $Matches[1]; break }
}
if (-not $sock) { throw "no webview devtools socket found (is the app running?)" }

& $adb -s $Device forward --remove tcp:$Port 2>&1 | Out-Null
& $adb -s $Device forward tcp:$Port "localabstract:$sock" 2>&1 | Out-Null
Start-Sleep -Milliseconds 700

& (Join-Path $here 'cdp.ps1') -Expr $Expr -Port $Port -TimeoutSec $TimeoutSec
