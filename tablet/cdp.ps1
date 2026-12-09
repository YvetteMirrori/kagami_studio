# 通过 Chrome DevTools 协议在平板的 WebView 里执行 JS，并输出结果。
#
# 用法：
#   .\cdp.ps1 -Expr "document.title"
#   .\cdp.ps1 -Expr "(async()=>{...})()"
#
# 前置：
#   adb forward tcp:9222 localabstract:<webview_devtools_remote_XXXX>
#   （socket 名用 adb shell cat /proc/net/unix | grep webview_devtools 查）

param(
  [Parameter(Mandatory = $true)][string]$Expr,
  [int]$Port = 9222,
  [int]$TimeoutSec = 30
)

$ErrorActionPreference = 'Stop'

$targets = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/json" -TimeoutSec 10
$page = $targets | Where-Object { $_.type -eq 'page' } | Select-Object -First 1
if (-not $page) { throw "没有找到 page 目标，实际有：$($targets | ForEach-Object { $_.type })" }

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
