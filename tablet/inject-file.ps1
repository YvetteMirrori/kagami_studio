# Inject a file into the app's <input type=file> (automate song import).
#
# All three CDP calls must share ONE WebSocket connection: nodeId returned by
# DOM.getDocument is only valid within that session; across connections it
# fails with "Could not find node with given id".
#
# Usage:
#   .\inject-file.ps1 -Path "/sdcard/.../full_song.wav"
#   .\inject-file.ps1 -Path "/sdcard/.../lyrics.lrc" -Selector 'input[accept*=lrc]'

param(
  [Parameter(Mandatory = $true)][string]$Path,
  [string]$Selector = 'input[accept*=audio]',
  [int]$Port = 9222,
  [int]$TimeoutSec = 60
)

$ErrorActionPreference = 'Stop'

$targets = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/json" -TimeoutSec 10
$page = $targets | Where-Object { $_.type -eq 'page' } | Select-Object -First 1
if (-not $page) { throw "no page target" }

$ws = New-Object System.Net.WebSockets.ClientWebSocket
$ws.Options.KeepAliveInterval = [TimeSpan]::FromSeconds(10)
$ct = [System.Threading.CancellationTokenSource]::new([TimeSpan]::FromSeconds($TimeoutSec)).Token
$ws.ConnectAsync([Uri]$page.webSocketDebuggerUrl, $ct).GetAwaiter().GetResult() | Out-Null

$nextId = 0
function Send-Cdp([string]$method, $params) {
  $script:nextId++
  $id = $script:nextId
  $payload = @{ id = $id; method = $method; params = $params } | ConvertTo-Json -Depth 12 -Compress
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($payload)
  $ws.SendAsync(
    [System.ArraySegment[byte]]::new($bytes),
    [System.Net.WebSockets.WebSocketMessageType]::Text,
    $true, $ct
  ).GetAwaiter().GetResult() | Out-Null

  $buffer = New-Object byte[] 1048576
  for ($i = 0; $i -lt 50; $i++) {
    $sb = New-Object System.Text.StringBuilder
    do {
      $seg = [System.ArraySegment[byte]]::new($buffer)
      $res = $ws.ReceiveAsync($seg, $ct).GetAwaiter().GetResult()
      [void]$sb.Append([System.Text.Encoding]::UTF8.GetString($buffer, 0, $res.Count))
    } while (-not $res.EndOfMessage)
    $msg = $sb.ToString() | ConvertFrom-Json
    if ($msg.id -eq $id) { return $msg }
  }
  throw "no response for $method"
}

try {
  $doc = Send-Cdp 'DOM.getDocument' @{ depth = 0 }
  $rootId = $doc.result.root.nodeId

  $q = Send-Cdp 'DOM.querySelector' @{ nodeId = $rootId; selector = $Selector }
  $nodeId = $q.result.nodeId
  if (-not $nodeId -or $nodeId -eq 0) { throw "selector not found: $Selector" }

  $r = Send-Cdp 'DOM.setFileInputFiles' @{ files = @($Path); nodeId = $nodeId }
  if ($r.error) { throw "setFileInputFiles failed: $($r.error.message)" }
  Write-Output "OK nodeId=$nodeId file=$Path"
} finally {
  $ws.Dispose()
}
