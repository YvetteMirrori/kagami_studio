# Like cdp.ps1, but picks the page target by URL substring.
#
# The tablet browser hosts several tabs, so cdp.ps1 (which takes the first
# page target) can hit the wrong one. This one filters by -Url.
#
# Usage:
#   .\cdp-page.ps1 -Port 9223 -Url 5173 -Expr "document.title"
#
# Keep this file ASCII-only: PowerShell 5.1 reads .ps1 as ANSI unless there
# is a UTF-8 BOM, and non-ASCII comments break parsing.

param(
  [Parameter(Mandatory = $true)][string]$Expr,
  [int]$Port = 9222,
  [string]$Url = '',
  [int]$TimeoutSec = 30
)

$ErrorActionPreference = 'Stop'

$targets = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/json" -TimeoutSec 10
$pages = @($targets | Where-Object { $_.type -eq 'page' })
if ($Url) { $pages = @($pages | Where-Object { $_.url -like "*$Url*" }) }
$page = $pages | Select-Object -First 1
if (-not $page) {
  $seen = ($targets | ForEach-Object { "$($_.type):$($_.url)" }) -join ' | '
  throw "no matching page (filter='$Url'). available: $seen"
}

$ws = New-Object System.Net.WebSockets.ClientWebSocket
$ws.Options.KeepAliveInterval = [TimeSpan]::FromSeconds(10)
$ct = [System.Threading.CancellationTokenSource]::new([TimeSpan]::FromSeconds($TimeoutSec)).Token
$ws.ConnectAsync([Uri]$page.webSocketDebuggerUrl, $ct).GetAwaiter().GetResult() | Out-Null

$payload = @{
  id     = 1
  method = 'Runtime.evaluate'
  params = @{
    expression    = $Expr
    returnByValue = $true
    awaitPromise  = $true
    userGesture   = $true
  }
} | ConvertTo-Json -Depth 8 -Compress

$bytes = [System.Text.Encoding]::UTF8.GetBytes($payload)
$ws.SendAsync(
  [System.ArraySegment[byte]]::new($bytes),
  [System.Net.WebSockets.WebSocketMessageType]::Text,
  $true, $ct
).GetAwaiter().GetResult() | Out-Null

$buffer = New-Object byte[] 262144
$sb = New-Object System.Text.StringBuilder
try {
  do {
    $seg = [System.ArraySegment[byte]]::new($buffer)
    $res = $ws.ReceiveAsync($seg, $ct).GetAwaiter().GetResult()
    [void]$sb.Append([System.Text.Encoding]::UTF8.GetString($buffer, 0, $res.Count))
  } while (-not $res.EndOfMessage)
} finally {
  $ws.Dispose()
}

$json = $sb.ToString() | ConvertFrom-Json
if ($json.result.exceptionDetails) {
  Write-Output "EXCEPTION: $($json.result.exceptionDetails.text)"
  Write-Output $json.result.exceptionDetails.exception.description
} else {
  $v = $json.result.result.value
  if ($null -eq $v) { Write-Output "(undefined)" } else { Write-Output $v }
}
