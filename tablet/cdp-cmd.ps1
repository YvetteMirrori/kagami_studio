# 通过 Chrome DevTools 协议给平板的 WebView 发任意 CDP 命令。
#
# 和 cdp.ps1 的区别：那个只做 Runtime.evaluate，这个能发 DOM.* 等任意命令，
# 比如用 DOM.setFileInputFiles 给 <input type=file> 塞文件（自动化导入歌曲）。
#
# 用法：
#   .\cdp-cmd.ps1 -Method DOM.getDocument
#   .\cdp-cmd.ps1 -Method DOM.querySelector -Params '{"nodeId":1,"selector":"input[type=file]"}'
#   .\cdp-cmd.ps1 -Method DOM.setFileInputFiles -Params '{"files":["/sdcard/x.wav"],"nodeId":5}'

param(
  [Parameter(Mandatory = $true)][string]$Method,
  [string]$Params = '{}',
  # 复杂参数（含引号、方括号）走文件，避免 PowerShell 的命令行转义把 JSON 弄坏
  [string]$ParamsFile = '',
  [int]$Port = 9222,
  [int]$TimeoutSec = 30
)

$ErrorActionPreference = 'Stop'

if ($ParamsFile -ne '') {
  $Params = [System.IO.File]::ReadAllText($ParamsFile, [System.Text.Encoding]::UTF8)
}

$targets = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/json" -TimeoutSec 10
$page = $targets | Where-Object { $_.type -eq 'page' } | Select-Object -First 1
if (-not $page) { throw "没有找到 page 目标" }

$ws = New-Object System.Net.WebSockets.ClientWebSocket
$ws.Options.KeepAliveInterval = [TimeSpan]::FromSeconds(10)
$ct = [System.Threading.CancellationTokenSource]::new([TimeSpan]::FromSeconds($TimeoutSec)).Token
$ws.ConnectAsync([Uri]$page.webSocketDebuggerUrl, $ct).GetAwaiter().GetResult() | Out-Null

$payload = @{
  id     = 1
  method = $Method
  params = ($Params | ConvertFrom-Json)
} | ConvertTo-Json -Depth 12 -Compress

$bytes = [System.Text.Encoding]::UTF8.GetBytes($payload)
$ws.SendAsync(
  [System.ArraySegment[byte]]::new($bytes),
  [System.Net.WebSockets.WebSocketMessageType]::Text,
  $true, $ct
).GetAwaiter().GetResult() | Out-Null

$buffer = New-Object byte[] 1048576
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

$sb.ToString()
